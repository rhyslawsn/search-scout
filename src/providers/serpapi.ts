// SerpApi Google Search. Live only, one GET per search; repeat searches within an hour are served from SerpApi's cache and not billed.
// Docs: https://serpapi.com/search-api
// Price depends on the plan; SERPAPI_COST_USD sets what we budget per search.

import { fetchJson } from "./http.js";
import { safeDomain } from "./dataforseo.js";
import {
  ProviderError,
  type PendingSearch,
  type SearchMode,
  type SearchProvider,
  type SearchRequest,
  type SearchResult,
} from "../types.js";

const URL_BASE = "https://serpapi.com/search";

export class SerpApiProvider implements SearchProvider {
  id = "serpapi";
  capabilities = {
    googleResults: true,
    queued: false,
    live: true,
    peopleAlsoAsk: true,
    aiOverview: true,
    locations: "free-text" as const,
  };

  constructor(
    private apiKey = process.env.SERPAPI_API_KEY,
    private costUsd = Number(process.env.SERPAPI_COST_USD ?? 0.015),
  ) {}

  configured() {
    return Boolean(this.apiKey);
  }

  costPerSearchUsd(_req: SearchRequest, _mode: SearchMode) {
    return this.costUsd;
  }

  /** Query-string parameters for a request, without the API key. */
  toParams(req: SearchRequest, fresh = false) {
    const country = (req.country ?? req.restaurantCountry ?? "").toLowerCase();
    const p: Record<string, string> = {
      engine: "google",
      q: req.query,
      hl: req.language ?? "en",
      num: String(req.depth ?? 10),
      device: req.device ?? "desktop",
    };
    if (country) p.gl = country === "uk" ? "gb" : country;
    if (req.location) p.location = req.location;
    if (fresh) p.no_cache = "true";
    return p;
  }

  async search(req: SearchRequest, _mode: SearchMode): Promise<SearchResult | PendingSearch> {
    if (!this.configured()) throw new ProviderError(this.id, "SERPAPI_API_KEY not set", false);
    const qs = new URLSearchParams({ ...this.toParams(req), api_key: this.apiKey! });
    const body = await fetchJson(this.id, `${URL_BASE}?${qs}`, { timeoutMs: 60_000 });
    return this.parse(body, req);
  }

  parse(body: any, req: SearchRequest): SearchResult {
    const status = body?.search_metadata?.status;
    // SerpApi answers "Google hasn't returned any results" as an error; that is an empty result.
    if (body?.error && !/hasn't returned any results/i.test(body.error)) {
      throw new ProviderError(this.id, String(body.error), false);
    }
    if (status === "Error" && !body?.error) throw new ProviderError(this.id, "search failed", true);

    const organic = (body?.organic_results ?? [])
      .filter((o: any) => o?.link)
      .map((o: any, i: number) => ({
        position: o.position ?? i + 1,
        url: o.link,
        domain: safeDomain(o.link),
        title: o.title ?? "",
        snippet: o.snippet ?? undefined,
      }));
    const out: SearchResult = { provider: this.id, request: req, fetchedAt: new Date().toISOString(), organic, raw: body };

    const recipes = (body?.recipes_results ?? [])
      .filter((r: any) => r?.link)
      .map((r: any, i: number) => ({
        position: i + 1,
        url: r.link,
        domain: safeDomain(r.link),
        title: r.title ?? "",
        source: "recipes" as const,
      }));
    if (body?.recipes_results) out.recipes = recipes;

    const paa = (body?.related_questions ?? []).filter((p: any) => p?.question);
    if (paa.length) out.peopleAlsoAsk = paa.map((p: any) => ({ question: p.question, url: p.link ?? undefined }));

    const related = (body?.related_searches ?? []).map((r: any) => r?.query).filter((q: unknown): q is string => typeof q === "string");
    if (related.length) out.relatedSearches = related;

    const ai = body?.ai_overview;
    if (ai) {
      const blocks: any[] = ai.text_blocks ?? [];
      const text = blocks.map((b) => b?.snippet).filter(Boolean).join("\n\n");
      const seen = new Set<string>();
      out.aiOverview = {
        text: text || undefined,
        sources: (ai.references ?? [])
          .filter((r: any) => r?.link && !seen.has(r.link) && seen.add(r.link))
          .map((r: any) => ({ url: r.link, title: r.title ?? undefined })),
      };
    }
    out.elementTypes = Object.keys(body ?? {}).filter((k) => !["search_metadata", "search_parameters", "search_information", "serpapi_pagination", "pagination"].includes(k));
    return out;
  }
}
