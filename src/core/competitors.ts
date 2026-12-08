import { DEFAULT_FILTER_RULES } from "./filter-defaults.js";
import { filterCompetitors, mergeRules, type CompetitorCandidate } from "./competitor-filter.js";
import { redditQuery, topRedditThreads, type RedditThread } from "./reddit.js";
import type { SearchService, SearchView, SubmitOptions } from "./search-service.js";
import type { Store } from "../store/store.js";
import type { SearchRequest } from "../types.js";

export interface CompetitorsView {
  searchId: string;
  status: SearchView["status"];
  provider: string;
  cached: boolean;
  query: string;
  candidates?: CompetitorCandidate[];
  noCopycatFound?: boolean;
  dropped?: { url: string; domain: string; reason: string }[];
  reddit?: { threads: RedditThread[]; error?: string };
  error?: string;
}

export interface CompetitorOptions {
  max?: number;
  includeReddit?: boolean;
  redditLimit?: number;
}

export class CompetitorService {
  constructor(
    private search: SearchService,
    private store: Store,
    private reddit = topRedditThreads,
  ) {}

  /** Apply the filter (and Reddit lookup) to a search. Queued searches come back without candidates. */
  async fromView(v: SearchView, o: CompetitorOptions = {}): Promise<CompetitorsView> {
    const out: CompetitorsView = {
      searchId: v.id,
      status: v.status,
      provider: v.provider,
      cached: v.cached,
      query: v.request.query,
      error: v.error,
    };
    if (v.status !== "done" || !v.result) return out;
    const rules = mergeRules(DEFAULT_FILTER_RULES, await this.store.filterRules().catch(() => []));
    // Recipes-carousel entries are competing recipe pages too; add the ones not already in the web results.
    const seen = new Set(v.result.organic.map((o) => o.url));
    const pool = [...v.result.organic, ...(v.result.recipes ?? []).filter((r) => !seen.has(r.url))];
    const f = filterCompetitors(pool, {
      query: v.request.query,
      restaurant: v.request.restaurant,
      dish: v.request.dish,
      rules,
      max: o.max,
    });
    Object.assign(out, f);
    if (o.includeReddit !== false) {
      out.reddit = await this.reddit(redditQuery(v.request), o.redditLimit ?? 5);
    }
    return out;
  }

  async find(req: SearchRequest, opts: SubmitOptions = {}, o: CompetitorOptions = {}) {
    return this.fromView(await this.search.submit(req, opts), o);
  }

  async get(searchId: string, o: CompetitorOptions = {}) {
    const v = await this.search.get(searchId);
    return v ? this.fromView(v, o) : null;
  }
}
