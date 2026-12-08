// Runs only with TEST_DATABASE_URL set (a scratch database with the migrations applied).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { PgStore } from "../src/store/pg.js";
import { SearchService } from "../src/core/search-service.js";
import { FakeProvider, installFakes } from "./helpers.js";

const url = process.env.TEST_DATABASE_URL;
const store = url ? new PgStore(url) : null;
after(async () => store?.close());

test("PgStore end to end through SearchService", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const fake = new FakeProvider();
  installFakes(fake);
  let clock = new Date("2026-12-08T12:00:00Z");
  const svc = new SearchService({ store: store!, monthlyBudgetUsd: 5, now: () => clock });

  const q = await svc.submit({ query: `pg test ${Date.now()}`, country: "ca" });
  assert.equal(q.status, "queued");
  assert.equal((await store!.getByProviderTaskId("task-1"))?.id, q.id);
  assert.equal((await store!.findInFlight((await store!.getSearch(q.id))!.cacheKey))?.id, q.id);

  clock = new Date(clock.getTime() + 61_000);
  const done = await svc.get(q.id);
  assert.equal(done?.status, "done");
  assert.equal(done?.request.country, "ca");
  assert.equal(done?.result?.organic[0].domain, "copykat.com");

  const hit = await svc.submit({ query: q.request.query, country: "ca" });
  assert.equal(hit.cached, true);

  const spend = await store!.spendSince("2026-12-01");
  assert.ok(Math.abs(spend - 0.0006) < 1e-9, `spend ${spend}`);
  const usage = await store!.usageSince("2026-12-01");
  assert.equal(usage[0].date, "2026-12-08");
  assert.equal(usage[0].cacheHits, 1);

  clock = new Date(clock.getTime() + 15 * 86_400_000);
  assert.equal(await svc.trimRaw(14), 1);
  const row = await store!.getSearch(q.id);
  assert.equal((row?.result as any).raw, undefined);
  assert.equal((row?.result as any).organic.length, 2);

  assert.deepEqual(await store!.filterRules(), []);
});
