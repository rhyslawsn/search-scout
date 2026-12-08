import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { SearchService, BudgetExceededError } from "../src/core/search-service.js";
import { MemoryStore } from "../src/store/memory.js";
import { ProviderError } from "../src/types.js";
import { FakeProvider, installFakes } from "./helpers.js";

let store: MemoryStore;
let fake: FakeProvider;
let clock: Date;
let svc: SearchService;

beforeEach(() => {
  store = new MemoryStore();
  fake = new FakeProvider();
  installFakes(fake);
  clock = new Date("2026-12-08T12:00:00Z");
  svc = new SearchService({ store, monthlyBudgetUsd: 1, now: () => clock, pingbackBase: "https://x/pingback/dataforseo/s" });
});

test("queue: submit queues, collect finishes, repeat is a cache hit", async () => {
  const q = await svc.submit({ query: "Chili's queso" });
  assert.equal(q.status, "queued");
  assert.equal(q.cached, false);

  // A second submission while in flight joins the first; no second charge.
  const again = await svc.submit({ query: "copycat chili's queso" });
  assert.equal(again.id, q.id);
  assert.equal(fake.calls.filter((c) => c.startsWith("search")).length, 1);

  clock = new Date(clock.getTime() + 61_000);
  const done = await svc.get(q.id);
  assert.equal(done?.status, "done");
  assert.equal(done?.result?.organic.length, 2);
  assert.equal((done?.result as any).raw, undefined, "raw never returned");

  const hit = await svc.submit({ query: "chili's queso" });
  assert.equal(hit.cached, true);
  assert.equal(hit.id, q.id);
  const usage = await store.usageSince("2026-12-01");
  assert.equal(usage[0].searches, 1);
  assert.equal(usage[0].cacheHits, 1);
  assert.equal(usage[0].costUsd, 0.0006);
});

test("live mode answers at once; fresh skips the cache", async () => {
  const a = await svc.searchNow({ query: "queso" });
  assert.equal(a.status, "done");
  const b = await svc.searchNow({ query: "queso" });
  assert.equal(b.cached, true);
  const c = await svc.searchNow({ query: "queso" }, { fresh: true });
  assert.equal(c.cached, false);
  assert.notEqual(c.id, a.id);
});

test("cache expires after the TTL", async () => {
  const s = new SearchService({ store, ttlDays: 1, now: () => clock });
  await s.searchNow({ query: "queso" });
  clock = new Date(clock.getTime() + 2 * 86_400_000);
  assert.equal((await s.searchNow({ query: "queso" })).cached, false);
});

test("budget: refuses new searches past the cap, cached answers still work", async () => {
  const s = new SearchService({ store, monthlyBudgetUsd: 0.003, now: () => clock, alert: async (t) => void alerts.push(t) });
  const alerts: string[] = [];
  await s.searchNow({ query: "a" }); // 0.002
  await assert.rejects(s.searchNow({ query: "b" }), BudgetExceededError); // would be 0.004
  assert.equal((await s.searchNow({ query: "a" })).cached, true);
  await assert.rejects(s.searchNow({ query: "c" }), BudgetExceededError);
  assert.equal(alerts.length, 1, "one alert per month");
});

test("fallback: a retryable error moves to the next provider and the result names it", async () => {
  const second = new FakeProvider("fake2");
  installFakes(fake, second);
  fake.failNext = new ProviderError("fake", "HTTP 503", true);
  const r = await svc.searchNow({ query: "queso" });
  assert.equal(r.provider, "fake2");
  const failedRow = [...store.searches.values()].find((x) => x.provider === "fake");
  assert.equal(failedRow?.status, "failed");
  assert.equal(failedRow?.costUsd, 0);
});

test("a non-retryable error does not fall back; an explicit provider never falls back", async () => {
  const second = new FakeProvider("fake2");
  installFakes(fake, second);
  fake.failNext = new ProviderError("fake", "bad location", false);
  await assert.rejects(svc.searchNow({ query: "queso" }), /bad location/);
  fake.failNext = new ProviderError("fake", "HTTP 503", true);
  await assert.rejects(svc.searchNow({ query: "queso2" }, { provider: "fake" }), /503/);
  assert.equal(second.calls.length, 0);
});

test("pingback finds the row by tag and collects; poller handles the rest", async () => {
  const a = await svc.submit({ query: "one" });
  const b = await svc.submit({ query: "two" });
  await svc.onPingback("ignored", a.id);
  assert.equal((await store.getSearch(a.id))?.status, "done");
  fake.pendingCollects = 1;
  clock = new Date(clock.getTime() + 31_000);
  assert.deepEqual(await svc.pollQueued(), { checked: 1, finished: 0 });
  assert.deepEqual(await svc.pollQueued(), { checked: 1, finished: 1 });
  assert.equal((await store.getSearch(b.id))?.status, "done");
});

test("validation", async () => {
  await assert.rejects(svc.submit({ query: " " }), /query is required/);
  await assert.rejects(svc.submit({ query: "q", depth: 0 }), /depth/);
  await assert.rejects(svc.submit({ query: "q" }, { provider: "nope" }), /no such provider/);
});

test("trimRaw removes raw JSON from old results", async () => {
  await svc.searchNow({ query: "queso" });
  clock = new Date(clock.getTime() + 15 * 86_400_000);
  assert.equal(await svc.trimRaw(14), 1);
});
