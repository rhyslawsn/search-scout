import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildApp } from "../src/app.js";
import { pingbackSecret } from "../src/auth.js";
import { CompetitorService } from "../src/core/competitors.js";
import { SearchService } from "../src/core/search-service.js";
import { MemoryStore } from "../src/store/memory.js";
import { FakeProvider, installFakes } from "./helpers.js";

const TOKEN = "test-token-0123456789abcdef";
let server: ServerType;
let base: string;
const fake = new FakeProvider();
const auth = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };

before(async () => {
  process.env.SEARCH_SCOUT_TOKEN = TOKEN;
  installFakes(fake);
  const store = new MemoryStore();
  const search = new SearchService({ store });
  const reddit = async () => ({ threads: [{ title: "Chili's queso dupe?", url: "https://reddit.com/r/x/1", subreddit: "x", score: 10, comments: 5, createdAt: "2026-01-01T00:00:00Z" }] });
  const competitors = new CompetitorService(search, store, reddit);
  const app = buildApp({ search, competitors, store });
  await new Promise<void>((resolve) => {
    server = serve({ fetch: app.fetch, port: 0 }, () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

test("health is open; /v1 and /mcp need the token", async () => {
  assert.equal((await fetch(`${base}/health`)).status, 200);
  assert.equal((await fetch(`${base}/v1/providers`)).status, 401);
  assert.equal((await fetch(`${base}/v1/providers`, { headers: { authorization: "Bearer wrong" } })).status, 401);
  assert.equal((await fetch(`${base}/mcp`, { method: "POST" })).status, 401);
  assert.equal((await fetch(`${base}/mcp/wrong`, { method: "POST" })).status, 404);
  assert.equal((await fetch(`${base}/pingback/dataforseo/wrong`)).status, 404);
});

test("POST /v1/searches batch, then GET by id", async () => {
  const res = await fetch(`${base}/v1/searches`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ requests: [{ query: "queso" }, { query: "" }], mode: "live" }),
  });
  assert.equal(res.status, 200);
  const { results } = await res.json();
  assert.equal(results[0].status, "done");
  assert.equal(results[1].status, "failed");
  const one = await (await fetch(`${base}/v1/searches/${results[0].id}`, { headers: auth })).json();
  assert.equal(one.result.organic.length, 2);
  assert.equal((await fetch(`${base}/v1/searches/nope`, { headers: auth })).status, 404);
});

test("POST /v1/competitors filters and adds Reddit; queued then GET once done", async () => {
  const live = await (
    await fetch(`${base}/v1/competitors`, { method: "POST", headers: auth, body: JSON.stringify({ query: "chili's skillet queso", restaurant: "Chili's", dish: "Skillet Queso", mode: "live" }) })
  ).json();
  assert.equal(live.status, "done");
  assert.deepEqual(live.candidates.map((c: any) => c.domain), ["copykat.com"]);
  assert.equal(live.reddit.threads.length, 1);

  const queued = await (
    await fetch(`${base}/v1/competitors`, { method: "POST", headers: auth, body: JSON.stringify({ query: "some other dish recipe" }) })
  ).json();
  assert.equal(queued.status, "queued");
  assert.equal(queued.candidates, undefined);
  // Pingback with the derived secret completes it.
  const ping = await fetch(`${base}/pingback/dataforseo/${pingbackSecret()}?id=x&tag=${queued.searchId}`);
  assert.equal(ping.status, 200);
  const later = await (await fetch(`${base}/v1/competitors/${queued.searchId}`, { headers: auth })).json();
  assert.equal(later.status, "done");
});

test("GET /v1/providers and /v1/usage", async () => {
  const p = await (await fetch(`${base}/v1/providers`, { headers: auth })).json();
  assert.ok(p.some((x: any) => x.id === "dataforseo" && x.capabilities.googleResults));
  assert.ok(p.some((x: any) => x.id === "fake" && x.default));
  const u = await (await fetch(`${base}/v1/usage`, { headers: auth })).json();
  assert.ok(u.byProvider.fake.searches >= 2);
  assert.equal(typeof u.remainingUsd, "number");
});

for (const [label, mkTransport] of [
  ["bearer header", () => new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${TOKEN}` } } })],
  ["path token", () => new StreamableHTTPClientTransport(new URL(`${base}/mcp/${TOKEN}`))],
] as const) {
  test(`MCP over ${label}: lists tools and runs find_competitors`, async () => {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(mkTransport());
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["find_competitors", "get_search", "get_usage", "list_providers", "search_google"]);
    const res: any = await client.callTool({ name: "find_competitors", arguments: { query: "chili's skillet queso", restaurant: "Chili's", dish: "Skillet Queso" } });
    const body = JSON.parse(res.content[0].text);
    assert.equal(body.status, "done");
    assert.equal(body.candidates[0].domain, "copykat.com");
    assert.equal(body.reddit.threads.length, 1);
    const usage: any = await client.callTool({ name: "get_usage", arguments: {} });
    assert.ok(JSON.parse(usage.content[0].text).byProvider);
    await client.close();
  });
}
