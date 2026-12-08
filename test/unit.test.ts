import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cacheKey, normalizeQuery } from "../src/core/cache-key.js";
import { DataForSeoProvider } from "../src/providers/dataforseo.js";
import { filterCompetitors, mergeRules } from "../src/core/competitor-filter.js";
import { DEFAULT_FILTER_RULES } from "../src/core/filter-defaults.js";
import { redditQuery } from "../src/core/reddit.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/dataforseo-task-get.json", import.meta.url), "utf8"));
const req = { query: "chili's skillet queso recipe", restaurant: "Chili's", dish: "Skillet Queso" };

test("normalizeQuery drops filler and punctuation", () => {
  assert.equal(normalizeQuery("  Copycat Chili’s  Skillet-Queso RECIPE! "), "chili's skillet queso recipe");
  assert.equal(normalizeQuery("How to make the BEST easy queso"), "the queso");
});

test("cacheKey shares a key for filler variants and splits on country", () => {
  assert.equal(cacheKey("p", { query: "copycat chili's queso" }), cacheKey("p", { query: "Chili's queso" }));
  assert.notEqual(cacheKey("p", { query: "queso", country: "us" }), cacheKey("p", { query: "queso", country: "ca" }));
  assert.notEqual(cacheKey("a", { query: "queso" }), cacheKey("b", { query: "queso" }));
  // Filter hints don't change the key.
  assert.equal(cacheKey("p", { query: "queso", restaurant: "Chili's" }), cacheKey("p", { query: "queso" }));
});

test("DataForSEO toTask: location, country, restaurant country, default", () => {
  const d = new DataForSeoProvider("l", "p");
  assert.equal(d.toTask({ query: "q", location: "Toronto,Ontario,Canada" }).location_name, "Toronto,Ontario,Canada");
  assert.equal(d.toTask({ query: "q", country: "CA" }).location_code, 2124);
  assert.equal(d.toTask({ query: "q", restaurantCountry: "ca" }).location_code, 2124);
  assert.equal(d.toTask({ query: "q", country: "us", restaurantCountry: "ca" }).location_code, 2840);
  assert.equal(d.toTask({ query: "q" }).location_code, 2840);
  assert.equal(d.toTask({ query: "q" }).language_code, "en");
  assert.throws(() => d.toTask({ query: "q", country: "zz" }), /no location code/);
});

test("DataForSEO cost by mode and depth", () => {
  const d = new DataForSeoProvider("l", "p");
  assert.equal(d.costPerSearchUsd({ query: "q" }, "queue"), 0.0006);
  assert.equal(d.costPerSearchUsd({ query: "q" }, "live"), 0.002);
  assert.equal(d.costPerSearchUsd({ query: "q", depth: 20 }, "queue"), 0.0012);
});

test("DataForSEO parse maps organic, PAA, AI Overview, related searches", () => {
  const r = new DataForSeoProvider("l", "p").parse(fixture, req);
  assert.equal(r.provider, "dataforseo");
  assert.equal(r.organic.length, 6);
  assert.deepEqual(r.organic[0], {
    position: 1,
    url: "https://copykat.com/chilis-skillet-queso/",
    domain: "copykat.com",
    title: "Chili's Skillet Queso - CopyKat Recipes",
    snippet: "Make Chili's skillet queso at home with this copycat recipe.",
  });
  assert.deepEqual(r.peopleAlsoAsk, [
    { question: "What cheese does Chili's use for queso?", url: "https://www.example.com/queso-cheese" },
    { question: "Is Chili's queso spicy?", url: undefined },
  ]);
  assert.equal(r.aiOverview?.sources.length, 2, "references de-duplicated by URL");
  assert.match(r.aiOverview?.text ?? "", /Velveeta/);
  assert.deepEqual(r.relatedSearches, ["chili's queso ingredients", "chili's white queso recipe"]);
  assert.ok(r.raw);
});

test("DataForSEO parse keeps the Recipes carousel apart from organic results", () => {
  const body = {
    tasks: [
      {
        id: "x",
        status_code: 20000,
        result: [
          {
            items: [
              { type: "recipes", items: [{ title: "Our dip", url: "https://pekinthechef.com/a/b" }, { title: "Theirs", url: "https://www.hotcooking.co.uk/r" }, { title: "No link" }] },
              { type: "organic", rank_group: 1, url: "https://example.com/x", domain: "example.com", title: "X" },
            ],
          },
        ],
      },
    ],
  };
  const r = new DataForSeoProvider("l", "p").parse(body, req);
  assert.deepEqual(r.elementTypes, ["recipes", "organic"]);
  assert.equal(r.organic.length, 1);
  assert.deepEqual(r.recipes?.map((x) => [x.position, x.domain, x.source]), [[1, "pekinthechef.com", "recipes"], [2, "hotcooking.co.uk", "recipes"]]);
});

test("DataForSEO parse: no results is an empty result, errors throw", () => {
  const d = new DataForSeoProvider("l", "p");
  const none = d.parse({ tasks: [{ id: "x", status_code: 40102, status_message: "No Search Results." }] }, req);
  assert.equal(none.organic.length, 0);
  assert.throws(() => d.parse({ tasks: [{ id: "x", status_code: 40501, status_message: "Invalid Field" }] }, req), /40501/);
});

test("competitor filter drops our site, nutrition, non-recipe pages; prefers named pages", () => {
  const r = new DataForSeoProvider("l", "p").parse(fixture, req);
  const out = filterCompetitors(r.organic, { ...req, rules: mergeRules(DEFAULT_FILTER_RULES, []) });
  assert.deepEqual(
    out.candidates.map((c) => c.domain),
    ["copykat.com", "food.com", "allrecipes.com"],
  );
  assert.equal(out.candidates[2].namesDishOrRestaurant, false, "generic queso dip ranks last");
  assert.equal(out.noCopycatFound, false);
  const reasons = Object.fromEntries(out.dropped.map((d) => [d.domain, d.reason]));
  assert.equal(reasons["pekinthechef.com"], "our own site");
  assert.equal(reasons["fastfoodnutrition.org"], "nutrition");
  assert.equal(reasons["chilis.com"], "not a recipe page");
});

test("competitor filter: table rules override defaults; nothing left means noCopycatFound", () => {
  const rules = mergeRules(DEFAULT_FILTER_RULES, [
    { domain: "copykat.com", action: "drop", note: "test" },
    { domain: "food.com", action: "prefer", note: null },
  ]);
  const organic = new DataForSeoProvider("l", "p").parse(fixture, req).organic;
  const out = filterCompetitors(organic, { ...req, rules });
  assert.equal(out.candidates[0].domain, "food.com");
  assert.ok(!out.candidates.some((c) => c.domain === "copykat.com"));

  const none = filterCompetitors(organic.filter((o) => o.domain.includes("pekin")), { ...req, rules });
  assert.equal(none.noCopycatFound, true);
});

test("DataForSEO asks for resolved goto URLs; filter drops any left unresolved", () => {
  const d = new DataForSeoProvider("l", "p");
  assert.equal(d.toTask({ query: "q" }).resolve_goto_urls, true);
  const out = filterCompetitors(
    [
      { position: 1, url: "https://google.com/goto?url=CAES123&gsessionid=x", domain: "google.com", title: "Chili's Queso Copycat Recipe" },
      { position: 2, url: "https://copykat.com/chilis-queso/", domain: "copykat.com", title: "Chili's Skillet Queso copycat recipe" },
    ],
    { ...req, rules: DEFAULT_FILTER_RULES },
  );
  assert.deepEqual(out.candidates.map((c) => c.domain), ["copykat.com"]);
  assert.equal(out.dropped[0].reason, "unresolved Google redirect");
});

test("redditQuery strips recipe words", () => {
  assert.equal(redditQuery({ query: "copycat chili's queso recipe" }), "chili's queso");
  assert.equal(redditQuery({ query: "x", restaurant: "Chili's", dish: "Skillet Queso" }), "Chili's Skillet Queso");
});
