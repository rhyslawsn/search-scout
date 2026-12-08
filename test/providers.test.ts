import { test } from "node:test";
import assert from "node:assert/strict";
import { SerperProvider } from "../src/providers/serper.js";
import { SerpApiProvider } from "../src/providers/serpapi.js";
import { providerChain } from "../src/providers/index.js";

const req = { query: "chili's skillet queso recipe", restaurant: "Chili's", dish: "skillet queso" };

test("Serper: body, cost and parse", () => {
  const s = new SerperProvider("k", 0.001);
  assert.deepEqual(s.toBody({ ...req, location: "Victoria,British Columbia,Canada", country: "uk" }), {
    q: req.query, hl: "en", num: 10, gl: "gb", location: "Victoria, British Columbia, Canada",
  });
  assert.deepEqual(s.toBody({ ...req, location: "Victoria,British Columbia,Canada" }), {
    q: req.query, hl: "en", num: 10, gl: "ca", location: "Victoria, British Columbia, Canada",
  });
  assert.equal(s.costPerSearchUsd({ query: "q", depth: 20 }, "live"), 0.002);
  const r = s.parse({
    searchParameters: { q: "x" },
    organic: [{ title: "A", link: "https://www.a.com/x", snippet: "s", position: 1 }, { title: "no link" }],
    peopleAlsoAsk: [{ question: "Q?", link: "https://b.com/q" }],
    relatedSearches: [{ query: "related one" }],
  }, req);
  assert.deepEqual(r.organic, [{ position: 1, url: "https://www.a.com/x", domain: "a.com", title: "A", snippet: "s" }]);
  assert.deepEqual(r.peopleAlsoAsk, [{ question: "Q?", url: "https://b.com/q" }]);
  assert.deepEqual(r.relatedSearches, ["related one"]);
  assert.throws(() => s.parse({ message: "Not enough credits" }, req), /Not enough credits/);
  assert.equal(new SerperProvider("", 0.001).configured(), false);
});

test("SerpApi: params and parse (organic, recipes, PAA, AI Overview)", () => {
  const s = new SerpApiProvider("k", 0.015);
  assert.deepEqual(s.toParams({ ...req, location: "Victoria,British Columbia,Canada", device: "mobile" }, true), {
    engine: "google", q: req.query, hl: "en", num: "10", device: "mobile", location: "Victoria,British Columbia,Canada", no_cache: "true",
  });
  const r = s.parse({
    search_metadata: { status: "Success" },
    organic_results: [{ position: 1, title: "A", link: "https://www.a.com/x", snippet: "s" }],
    recipes_results: [{ title: "Ours", link: "https://pekinthechef.com/a/b", source: "Pekin the Chef" }],
    related_questions: [{ question: "Q?", link: "https://b.com/q" }],
    related_searches: [{ query: "r1" }],
    ai_overview: { text_blocks: [{ type: "paragraph", snippet: "Use Velveeta." }], references: [{ title: "T", link: "https://c.com" }, { title: "T2", link: "https://c.com" }] },
  }, req);
  assert.equal(r.organic[0].domain, "a.com");
  assert.deepEqual(r.recipes?.map((x) => x.domain), ["pekinthechef.com"]);
  assert.equal(r.aiOverview?.sources.length, 1);
  assert.equal(r.aiOverview?.text, "Use Velveeta.");
  assert.equal(s.parse({ error: "Google hasn't returned any results for this query." }, req).organic.length, 0);
  assert.throws(() => s.parse({ error: "Invalid API key." }, req), /Invalid API key/);
});

test("registry knows all three providers; a named provider never falls back", () => {
  assert.deepEqual(providerChain("serper").map((p) => p.id), ["serper"]);
  assert.deepEqual(providerChain("serpapi").map((p) => p.id), ["serpapi"]);
  assert.ok(providerChain("dataforseo").length === 1);
});
