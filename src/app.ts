import { Hono, type Context } from "hono";
import { bearerOk, pingbackSecret, safeEqual } from "./auth.js";
import { BadRequestError, BudgetExceededError, type SearchService, type SubmitOptions } from "./core/search-service.js";
import type { CompetitorService } from "./core/competitors.js";
import { providers, defaultProviderId } from "./providers/index.js";
import { ProviderError, type SearchRequest } from "./types.js";
import type { Store } from "./store/store.js";
import { handleMcp } from "./mcp.js";

export interface AppDeps {
  search: SearchService;
  competitors: CompetitorService;
  store: Store;
}

function errorResponse(c: Context, e: unknown) {
  if (e instanceof BudgetExceededError) return c.json({ error: "budget_exceeded", message: e.message }, 402);
  if (e instanceof BadRequestError) return c.json({ error: "bad_request", message: e.message }, 400);
  if (e instanceof ProviderError) return c.json({ error: "provider_error", message: e.message }, 502);
  console.error(e);
  return c.json({ error: "internal", message: e instanceof Error ? e.message : String(e) }, 500);
}

function submitOptions(body: any): SubmitOptions {
  const mode = body?.mode;
  if (mode !== undefined && mode !== "queue" && mode !== "live") throw new BadRequestError("mode must be queue or live");
  return { provider: body?.provider, mode, fresh: body?.fresh === true };
}

export function listProviders() {
  return [...providers.values()].map((p) => ({
    id: p.id,
    default: p.id === defaultProviderId(),
    configured: p.configured(),
    capabilities: p.capabilities,
    costPer1000Usd: { queue: +(p.costPerSearchUsd({ query: "x" }, "queue") * 1000).toFixed(2), live: +(p.costPerSearchUsd({ query: "x" }, "live") * 1000).toFixed(2) },
  }));
}

export async function usageReport(deps: AppDeps) {
  const monthStart = new Date().toISOString().slice(0, 8) + "01";
  const rows = await deps.store.usageSince(monthStart);
  const byProvider: Record<string, { searches: number; cacheHits: number; costUsd: number }> = {};
  for (const r of rows) {
    const p = (byProvider[r.provider] ??= { searches: 0, cacheHits: 0, costUsd: 0 });
    p.searches += r.searches;
    p.cacheHits += r.cacheHits;
    p.costUsd += r.costUsd;
  }
  return { month: monthStart.slice(0, 7), ...(await deps.search.budgetStatus()), byProvider };
}

export function buildApp(deps: AppDeps) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  // DataForSEO GETs this when a queued task finishes. Auth: a secret derived from SEARCH_SCOUT_TOKEN in the path.
  app.get("/pingback/dataforseo/:secret", async (c) => {
    const expected = pingbackSecret();
    if (!expected || !safeEqual(c.req.param("secret"), expected)) return c.body(null, 404);
    try {
      await deps.search.onPingback(c.req.query("id"), c.req.query("tag"));
    } catch (e) {
      console.error("pingback", e);
    }
    return c.json({ ok: true });
  });

  // MCP: bearer header, or the token in the path for clients that can't set headers (claude.ai connectors).
  app.all("/mcp", (c) => (bearerOk(c.req.header("authorization")) ? handleMcp(c.req.raw, deps) : c.json({ error: "unauthorized" }, 401)));
  app.all("/mcp/:token", (c) => {
    const token = process.env.SEARCH_SCOUT_TOKEN;
    if (!token || !safeEqual(c.req.param("token"), token)) return c.body(null, 404);
    return handleMcp(c.req.raw, deps);
  });

  const v1 = new Hono();
  v1.use("*", async (c, next) => {
    if (!bearerOk(c.req.header("authorization"))) return c.json({ error: "unauthorized" }, 401);
    await next();
  });

  /** Body: { requests: SearchRequest[] (≤100) } or a single SearchRequest, plus mode/provider/fresh. */
  v1.post("/searches", async (c) => {
    try {
      const body = await c.req.json().catch(() => {
        throw new BadRequestError("body must be JSON");
      });
      const requests: SearchRequest[] = Array.isArray(body?.requests) ? body.requests : [body];
      if (requests.length > 100) throw new BadRequestError("at most 100 requests per call");
      const opts = submitOptions(body);
      const results = [];
      for (const r of requests) {
        try {
          results.push(await deps.search.submit(r, opts));
        } catch (e) {
          if (e instanceof BudgetExceededError) {
            results.push({ status: "failed", error: "budget_exceeded", request: r });
            continue;
          }
          if (e instanceof BadRequestError || e instanceof ProviderError) {
            results.push({ status: "failed", error: e.message, request: r });
            continue;
          }
          throw e;
        }
      }
      return c.json({ results });
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  v1.get("/searches/:id", async (c) => {
    try {
      const v = await deps.search.get(c.req.param("id"));
      return v ? c.json(v) : c.json({ error: "not_found" }, 404);
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  /** Body: SearchRequest (+ restaurant, dish) plus mode/provider/fresh/max/includeReddit. */
  v1.post("/competitors", async (c) => {
    try {
      const body = await c.req.json().catch(() => {
        throw new BadRequestError("body must be JSON");
      });
      return c.json(
        await deps.competitors.find(body, submitOptions(body), { max: body?.max, includeReddit: body?.includeReddit }),
      );
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  /** Filtered view of an earlier search, once it's done. */
  v1.get("/competitors/:searchId", async (c) => {
    try {
      const v = await deps.competitors.get(c.req.param("searchId"), { includeReddit: c.req.query("includeReddit") !== "false" });
      return v ? c.json(v) : c.json({ error: "not_found" }, 404);
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  v1.get("/providers", (c) => c.json(listProviders()));

  v1.get("/usage", async (c) => {
    try {
      return c.json(await usageReport(deps));
    } catch (e) {
      return errorResponse(c, e);
    }
  });

  app.route("/v1", v1);
  return app;
}
