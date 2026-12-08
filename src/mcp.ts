// MCP server over Streamable HTTP (stateless: a fresh server per request).
// Tools call the same core as the REST API, so both share the cache, budget and usage log.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { AppDeps } from "./app.js";
import { listProviders, usageReport } from "./app.js";

const asText = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const asError = (e: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }],
});

// Some MCP clients send booleans as "true"/"false" strings; accept both.
const flag = () => z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean()).optional();

const searchShape = {
  query: z.string().describe("Search query, e.g. 'chili's queso recipe'"),
  country: z.string().optional().describe("ISO country (gl), e.g. 'us'. Leave out unless the user asked for one."),
  restaurant_country: z.string().optional().describe("The restaurant's country; used only if the provider needs a location"),
  location: z.string().optional().describe("Free-text location, e.g. 'Toronto,Ontario,Canada'"),
  language: z.string().optional().describe("Language (hl), default 'en'"),
  device: z.enum(["desktop", "mobile"]).optional(),
  depth: z.number().int().min(1).max(100).optional().describe("Results wanted, default 10"),
  provider: z.string().optional().describe("Force a provider; see list_providers"),
  fresh: flag().describe("Skip the cache"),
};

/** Short form for bulk checks: organic results plus counts of the other result types. */
export function compactView(v: any) {
  const r = v.result;
  return {
    id: v.id,
    status: v.status,
    provider: v.provider,
    cached: v.cached,
    query: v.request?.query,
    error: v.error,
    seconds: v.completedAt ? Math.round((Date.parse(v.completedAt) - Date.parse(v.createdAt)) / 1000) : undefined,
    organic: r?.organic?.map((o: any) => ({ position: o.position, domain: o.domain, url: o.url, title: o.title })),
    recipes: r?.recipes?.map((o: any) => ({ position: o.position, domain: o.domain, url: o.url, title: o.title })),
    elementTypes: r?.elementTypes,
    peopleAlsoAsk: r?.peopleAlsoAsk?.map((p: any) => p.question),
    aiOverviewSources: r?.aiOverview?.sources?.length ?? 0,
    relatedSearches: r?.relatedSearches,
  };
}

function toRequest(a: any) {
  return {
    query: a.query,
    country: a.country,
    restaurantCountry: a.restaurant_country,
    location: a.location,
    language: a.language,
    device: a.device,
    depth: a.depth,
    restaurant: a.restaurant,
    dish: a.dish,
  };
}

export function buildMcpServer(deps: AppDeps) {
  const server = new McpServer({ name: "search-scout", version: "0.2.0" });

  server.registerTool(
    "search_google",
    {
      description:
        "Google results for a query: organic results, People also ask and the AI Overview when the provider has them. Answers from the cache when it can; otherwise runs a live search (a few seconds). Each result names the provider that answered.",
      inputSchema: {
        ...searchShape,
        compact: flag().describe("Return organic results and counts only, without snippets or the AI Overview text"),
      },
    },
    async (a) => {
      try {
        const v = await deps.search.searchNow(toRequest(a), { provider: a.provider, fresh: a.fresh });
        return asText(a.compact ? compactView(v) : v);
      } catch (e) {
        return asError(e);
      }
    },
  );

  server.registerTool(
    "find_competitors",
    {
      description:
        "Competing copycat recipe pages for a Pekin recipe: a Google search with our own site, nutrition, delivery, menu and scraper pages removed, pages naming the restaurant or dish first, plus the top Reddit threads about the dish. noCopycatFound=true means no competing recipe page ranks. Use for recipe audits instead of web search.",
      inputSchema: {
        ...searchShape,
        restaurant: z.string().optional().describe("Restaurant name, e.g. \"Chili's\""),
        dish: z.string().optional().describe("Dish name, e.g. 'skillet queso'"),
        max: z.number().int().min(1).max(10).optional().describe("Candidate pages to return, default 5"),
        include_reddit: flag().describe("Default true"),
      },
    },
    async (a) => {
      try {
        return asText(
          await deps.competitors.find(toRequest(a), { provider: a.provider, fresh: a.fresh, mode: "live" }, { max: a.max, includeReddit: a.include_reddit }),
        );
      } catch (e) {
        return asError(e);
      }
    },
  );

  server.registerTool(
    "get_search",
    {
      description: "Fetch an earlier search by id, e.g. one the worker queued. Returns its status and, when done, its results.",
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      try {
        const v = await deps.search.get(id);
        return v ? asText(v) : asError(`no search with id ${id}`);
      } catch (e) {
        return asError(e);
      }
    },
  );

  server.registerTool(
    "list_providers",
    { description: "Search providers, their capabilities and prices, and which one is the default.", inputSchema: {} },
    async () => asText(listProviders()),
  );

  server.registerTool(
    "get_usage",
    { description: "Searches, cache hits and spend this month per provider, against the monthly budget.", inputSchema: {} },
    async () => {
      try {
        return asText(await usageReport(deps));
      } catch (e) {
        return asError(e);
      }
    },
  );

  return server;
}

export async function handleMcp(req: Request, deps: AppDeps): Promise<Response> {
  const server = buildMcpServer(deps);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // Stateless: the response body is fully built (JSON mode) before we close.
    void transport.close().catch(() => {});
    void server.close().catch(() => {});
  }
}
