// Serper.dev Google Search. Live only (about 1-2 s), one POST per search.
// Docs: https://serper.dev  (endpoint, X-API-KEY header and body fields as documented there)
// Price: from $0.30 per 1,000 queries on the biggest plans; SERPER_COST_USD sets what we budget per search.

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

const URL = "https://google.serper.dev/search";

// Serper reads "Victoria,British Columbia,Canada" (no spaces) as a different Victoria (US results),
// so we send ", " separators and, when no country was given, take gl from the last location part.
const COUNTRY_CODES: Record<string, string> = {
  canada: "ca", "united states": "us", usa: "us", "united kingdom": "gb", uk: "gb", england: "gb",
  australia: "au", ireland: "ie", "new zealand": "nz", india: "in", singapore: "sg",
};
const normalizeLocation = (loc: string) => loc.split(",").map((p) => p.trim()).filter(Boolean).join(", ");
const countryFromLocation = (loc: string) => COUNTRY_CODES[normalizeLocation(loc).split(", ").pop()!.toLowerCase()] ?? "";

export class SerperProvider implements SearchProvider {
  id = "serper";
  capabilities = {
    googleResults: true,
    queued: false,
    live: true,
    peopleAlsoAsk: true,
    aiOverview: false,
    locations: "free-text" as const,
  };

  constructor(
    private apiKey = process.env.SERPER_API_KEY,
    private costUsd = Number(process.env.SERPER_COST_USD ?? 0.001),
  ) {}

  configured() {
    return Boolean(this.apiKey);
  }

  costPerSearchUsd(req: SearchRequest, _mode: SearchMode) {
    // Serper bills 1 credit per 10 results, 2 credits above that, up to 100.
    const credits = (req.depth ?? 10) > 10 ? 2 : 1;
    return this.costUsd * credits;
  }

  /** Map our request to a Serper body. Serper has no device option. */
  toBody(req: SearchRequest) {
    const country = (req.country ?? (req.location ? countryFromLocation(req.location) : "") ?? "").toLowerCase()
      || (req.restaurantCountry ?? "").toLowerCase();
    return {
      q: req.query,
      hl: req.language ?? "en",
      num: req.depth ?? 10,
      ...(country ? { gl: country === "uk" ? "gb" : country } : {}),
      ...(req.location ? { location: normalizeLocation(req.location) } : {}),
    };
  }

  async search(req: SearchRequest, _mode: SearchMode): Promise<SearchResult | PendingSearch> {
    if (!this.configured()) throw new ProviderError(this.id, "SERPER_API_KEY not set", false);
    const body = await fetchJson(this.id, URL, {
      method: "POST",
      headers: { "X-API-KEY": this.apiKey!, "Content-Type": "application/json" },
      body: JSON.stringify(this.toBody(req)),
      timeoutMs: 30_000,
    });
    return this.parse(body, req);
  }

  parse(body: any, req: SearchRequest): SearchResult {
    if (body?.message && !body?.organic) throw new ProviderError(this.id, String(body.message), false);
    const organic = (body?.organic ?? [])
      .filter((o: any) => o?.link)
      .map((o: any, i: number) => ({
        position: o.position ?? i + 1,
        url: o.link,
        domain: safeDomain(o.link),
        title: o.title ?? "",
        snippet: o.snippet ?? undefined,
      }));
    const out: SearchResult = { provider: this.id, request: req, fetchedAt: new Date().toISOString(), organic, raw: body };
    const paa = (body?.peopleAlsoAsk ?? []).filter((p: any) => p?.question);
    if (paa.length) out.peopleAlsoAsk = paa.map((p: any) => ({ question: p.question, url: p.link ?? undefined }));
    const related = (body?.relatedSearches ?? []).map((r: any) => r?.query).filter((q: unknown): q is string => typeof q === "string");
    if (related.length) out.relatedSearches = related;
    out.elementTypes = Object.keys(body ?? {}).filter((k) => !["searchParameters", "credits"].includes(k));
    return out;
  }
}
