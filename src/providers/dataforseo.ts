// DataForSEO Google Organic SERP.
// Docs: https://docs.dataforseo.com/v3/serp/google/organic/task_post/
// Prices (Dec 2026): standard queue $0.0006, priority $0.0012, live $0.002 per 10-result page.

import { fetchJson } from "./http.js";
import {
  ProviderError,
  type PendingSearch,
  type SearchMode,
  type SearchProvider,
  type SearchRequest,
  type SearchResult,
  type SubmitContext,
} from "../types.js";

const BASE = "https://api.dataforseo.com/v3/serp/google/organic";
const PRICE = { queue: 0.0006, live: 0.002 };

// DataForSEO location codes for the countries Pekin covers. Others need `location`.
const LOCATION_CODES: Record<string, number> = {
  us: 2840,
  ca: 2124,
  gb: 2826,
  uk: 2826,
  au: 2036,
  nz: 2554,
  ie: 2372,
};

const STATUS_OK = 20000;
const STATUS_CREATED = 20100;
const STATUS_NO_RESULTS = 40102;
const STATUS_PENDING = new Set([40601, 40602]);
// Account-level problems (paused for unusual activity, payment required): worth trying the fallback provider.
const STATUS_ACCOUNT = new Set([40201, 40200]);

export class DataForSeoProvider implements SearchProvider {
  id = "dataforseo";
  capabilities = {
    googleResults: true,
    queued: true,
    live: true,
    peopleAlsoAsk: true,
    aiOverview: true,
    locations: "free-text" as const,
  };

  constructor(
    private login = process.env.DATAFORSEO_LOGIN,
    private password = process.env.DATAFORSEO_PASSWORD,
  ) {}

  configured() {
    return Boolean(this.login && this.password);
  }

  costPerSearchUsd(req: SearchRequest, mode: SearchMode) {
    const pages = Math.max(1, Math.ceil((req.depth ?? 10) / 10));
    return PRICE[mode] * pages;
  }

  private headers() {
    const auth = Buffer.from(`${this.login}:${this.password}`).toString("base64");
    return { Authorization: `Basic ${auth}`, "Content-Type": "application/json" };
  }

  /** Map our request to a DataForSEO task. Location is required by DataForSEO. */
  toTask(req: SearchRequest) {
    const task: Record<string, unknown> = {
      keyword: req.query,
      language_code: req.language ?? "en",
      device: req.device ?? "desktop",
      depth: req.depth ?? 10,
      // Google now serves many organic links as google.com/goto redirects; ask DataForSEO for the real URLs.
      resolve_goto_urls: true,
    };
    if (req.location) {
      task.location_name = req.location;
    } else {
      const country = (req.country ?? req.restaurantCountry ?? "us").toLowerCase();
      const code = LOCATION_CODES[country];
      if (!code) throw new ProviderError(this.id, `no location code for country '${country}'; pass location`, false);
      task.location_code = code;
    }
    return task;
  }

  async search(req: SearchRequest, mode: SearchMode, ctx: SubmitContext): Promise<SearchResult | PendingSearch> {
    if (!this.configured()) throw new ProviderError(this.id, "DATAFORSEO_LOGIN/PASSWORD not set", false);
    const task = this.toTask(req);

    if (mode === "live") {
      const body = await fetchJson(this.id, `${BASE}/live/advanced`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify([task]),
        timeoutMs: 120_000,
      });
      return this.parse(body, req);
    }

    const queued = { ...task, tag: ctx.searchId, ...(ctx.pingbackUrl ? { pingback_url: ctx.pingbackUrl } : {}) };
    const body = await fetchJson(this.id, `${BASE}/task_post`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify([queued]),
    });
    const t = body?.tasks?.[0];
    if (!t || t.status_code !== STATUS_CREATED || !t.id) {
      throw new ProviderError(this.id, `task_post failed: ${t?.status_code ?? body?.status_code} ${t?.status_message ?? body?.status_message}`);
    }
    return { pending: true, providerTaskId: t.id };
  }

  async collect(providerTaskId: string, req: SearchRequest): Promise<SearchResult | PendingSearch> {
    const body = await fetchJson(this.id, `${BASE}/task_get/advanced/${encodeURIComponent(providerTaskId)}?resolve_goto_urls=true`, {
      headers: this.headers(),
    });
    const t = body?.tasks?.[0];
    if (t && STATUS_PENDING.has(t.status_code)) return { pending: true, providerTaskId };
    return this.parse(body, req);
  }

  /** Turn a task_get/live advanced response into a SearchResult. */
  parse(body: any, req: SearchRequest): SearchResult {
    const t = body?.tasks?.[0];
    if (!t) throw new ProviderError(this.id, `empty response: ${body?.status_message ?? "no tasks"}`);
    const base: SearchResult = { provider: this.id, request: req, fetchedAt: new Date().toISOString(), organic: [], raw: body };
    if (t.status_code === STATUS_NO_RESULTS) return base;
    if (t.status_code !== STATUS_OK) {
      throw new ProviderError(this.id, `task ${t.id}: ${t.status_code} ${t.status_message}`, t.status_code >= 50000 || STATUS_ACCOUNT.has(t.status_code));
    }
    const items: any[] = t.result?.[0]?.items ?? [];

    base.organic = items
      .filter((i) => i.type === "organic" && i.url)
      .map((i) => ({
        position: i.rank_group ?? i.rank_absolute,
        url: i.url,
        // Trust the URL over DataForSEO's domain field, which reads google.com for unresolved redirects.
        domain: safeDomain(i.url) || i.domain,
        title: i.title ?? "",
        snippet: i.description ?? undefined,
      }));

    base.elementTypes = items.map((i) => i.type).filter((t: unknown): t is string => typeof t === "string");

    // The Recipes carousel is a separate block from the organic list; our own pages often sit there.
    const recipeEls = items.filter((i) => i.type === "recipes");
    const recipes = recipeEls
      .flatMap((r) => (Array.isArray(r.items) && r.items.length ? r.items : [r]))
      .map((e: any, idx: number) => {
        const url = e?.url ?? e?.link;
        return url ? { position: idx + 1, url, domain: safeDomain(url) || e.domain || "", title: e.title ?? "", source: "recipes" as const } : null;
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);
    if (recipeEls.length) base.recipes = recipes;

    const paa = items.filter((i) => i.type === "people_also_ask").flatMap((i) => i.items ?? []);
    if (paa.length) {
      base.peopleAlsoAsk = paa
        .filter((e: any) => e?.title)
        .map((e: any) => ({ question: e.title, url: e.expanded_element?.find((x: any) => x?.url)?.url }));
    }

    const ai = items.find((i) => i.type === "ai_overview");
    if (ai) {
      const parts: any[] = ai.items ?? [];
      const refs: any[] = [...(ai.references ?? []), ...parts.flatMap((p) => p.references ?? [])];
      const seen = new Set<string>();
      base.aiOverview = {
        text: parts.map((p) => p.text).filter(Boolean).join("\n\n") || undefined,
        sources: refs
          .filter((r) => r?.url && !seen.has(r.url) && seen.add(r.url))
          .map((r) => ({ url: r.url, title: r.title ?? undefined })),
      };
    }

    const related = items.filter((i) => i.type === "related_searches").flatMap((i) => i.items ?? []);
    if (related.length) {
      base.relatedSearches = related
        .map((r: any) => (typeof r === "string" ? r : r?.title))
        .filter((s: unknown): s is string => typeof s === "string");
    }
    return base;
  }
}

export function safeDomain(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
