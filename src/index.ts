import { serve } from "@hono/node-server";
import { buildApp } from "./app.js";
import { pingbackSecret } from "./auth.js";
import { slackAlert } from "./core/alerts.js";
import { CompetitorService } from "./core/competitors.js";
import { SearchService } from "./core/search-service.js";
import { PgStore } from "./store/pg.js";

const store = new PgStore();

// Railway sets RAILWAY_PUBLIC_DOMAIN; PUBLIC_URL overrides it.
const publicUrl = process.env.PUBLIC_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : undefined);
const secret = pingbackSecret();

const search = new SearchService({
  store,
  ttlDays: Number(process.env.CACHE_TTL_DAYS ?? 60),
  monthlyBudgetUsd: Number(process.env.MONTHLY_BUDGET_USD ?? 25),
  pingbackBase: publicUrl && secret ? `${publicUrl}/pingback/dataforseo/${secret}` : undefined,
  alert: slackAlert,
});
const competitors = new CompetitorService(search, store);
const app = buildApp({ search, competitors, store });

if (!process.env.SEARCH_SCOUT_TOKEN) console.warn("SEARCH_SCOUT_TOKEN is not set: /v1 and /mcp will refuse every request");
if (!publicUrl) console.warn("No PUBLIC_URL or RAILWAY_PUBLIC_DOMAIN: queued searches rely on polling only");

// Poller backstop for pingbacks, every 60 s.
setInterval(() => {
  search.pollQueued().catch((e) => console.error("poll", e));
}, 60_000).unref();

// Trim raw provider JSON older than 14 days, hourly.
setInterval(() => {
  search.trimRaw(14).catch((e) => console.error("trim", e));
}, 3_600_000).unref();

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port });
console.log(`search-scout listening on :${port}`);
