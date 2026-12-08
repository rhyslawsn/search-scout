# search-scout

Provider-agnostic Google SERP service for Pekin the Chef. The recipe enrichment worker uses the REST API; Claude skills use the MCP server. Both share one cache, one monthly budget and one usage log. Design doc: https://claude.ai/artifact/9YddAhkL34BNYxQNVfX4py

## Providers

| Provider | Modes | Notes |
| --- | --- | --- |
| `dataforseo` (default) | queue ($0.60/1K, minutes), live ($2/1K, seconds) | Queue uses a pingback, with a 60 s poller as backstop |
| `serper` | live only (1-2 s); budgeted at `SERPER_COST_USD` per search | `SERPER_API_KEY`. Organic, People also ask, related searches. No AI Overview, no device option |
| `serpapi` | live only; budgeted at `SERPAPI_COST_USD` per search | `SERPAPI_API_KEY`. Organic, Recipes carousel, People also ask, related searches, AI Overview references. Repeats within an hour come from SerpApi's cache |

Adding a provider: one adapter in `src/providers/` implementing `SearchProvider`, one line in `src/providers/index.ts`, its env vars, and fixture tests. `SEARCH_PROVIDER` picks the default; `SEARCH_FALLBACK` (comma-separated) is tried in order on timeouts, 429s, 5xx and account problems such as DataForSEO's paused-account error (40201). Providers without a queue (`serper`, `serpapi`) always run live. A request that names a `provider` never falls back. Every result says which provider answered.

## REST API

All `/v1` routes need `Authorization: Bearer $SEARCH_SCOUT_TOKEN`.

| Route | What it does |
| --- | --- |
| `POST /v1/searches` | `{ requests: SearchRequest[] (≤100), mode?: "queue" \| "live", provider?, fresh? }`, or one `SearchRequest`. Cache hits and live results come back done; queued ones come back with an id. |
| `GET /v1/searches/:id` | `queued`, `done` with the result, or `failed` with an error |
| `POST /v1/competitors` | A search plus the competitor filter and the top Reddit threads. Pass `restaurant` and `dish` to rank pages that name them first. |
| `GET /v1/competitors/:searchId` | The filtered view of an earlier (queued) search once it's done |
| `GET /v1/providers` | Providers, capabilities, prices, which is default |
| `GET /v1/usage` | This month's searches, cache hits and spend per provider, against the budget |

`SearchRequest`: `{ query, country?, restaurantCountry?, location?, language?, device?, depth?, restaurant?, dish? }`. Country is left out unless the caller sets it; if the provider needs a location and none is given, `restaurantCountry` is used, then `us`.

Worker pattern: submit the week's queries with `mode: "queue"` in batches of 100, do other work, then `GET /v1/competitors/:searchId` until each is done.

Budget: past `MONTHLY_BUDGET_USD`, new searches fail with `budget_exceeded` (HTTP 402, or a failed entry in a batch). Cached answers still work. One Slack alert per month.

## MCP

Streamable HTTP at `/mcp` (bearer header) or `/mcp/<SEARCH_SCOUT_TOKEN>` (for claude.ai custom connectors, which can't set headers). Tools: `search_google`, `find_competitors`, `get_search`, `list_providers`, `get_usage`. MCP calls answer from the cache or run a live search.

## Competitor filter

Drops our own site, nutrition, delivery, menu, listing, scraper and social domains (`src/core/filter-defaults.ts`) and pages that aren't recipes, then puts pages naming the restaurant or dish first, in Google order. Rows in the `filter_rules` table add to the defaults and override them per domain (`action` = `drop` or `prefer`). No candidates left → `noCopycatFound: true`.

## Run locally

```sh
npm install
cp .env.example .env   # fill in
npx prisma migrate deploy
npm run dev
npm test               # no database or provider calls needed
```

## Railway

Pushes to `main` deploy. Pre-deploy: `npx prisma migrate deploy`. Health check: `/health`.
