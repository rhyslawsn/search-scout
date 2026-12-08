// Shared shapes. Nothing outside src/providers/ knows which provider answered a search.

export interface SearchRequest {
  query: string;
  /** ISO country (gl), e.g. 'us'. Omitted unless the caller sets it. */
  country?: string;
  /** Used only when the provider needs a location and none was given. */
  restaurantCountry?: string;
  /** Language (hl). Defaults to 'en'. */
  language?: string;
  /** Free-text location, e.g. 'Toronto,Ontario,Canada'. */
  location?: string;
  device?: "desktop" | "mobile";
  /** Results wanted. Default 10. */
  depth?: number;
  /** Filter hints for find_competitors. They don't change the search or its cache key. */
  restaurant?: string;
  dish?: string;
}

export interface OrganicResult {
  position: number;
  url: string;
  domain: string;
  title: string;
  snippet?: string;
  /** Where Google showed it: the web results (default) or the Recipes carousel. */
  source?: "organic" | "recipes";
}

export interface SearchResult {
  provider: string;
  request: SearchRequest;
  fetchedAt: string;
  organic: OrganicResult[];
  /** The Recipes carousel Google shows above or among the web results. */
  recipes?: OrganicResult[];
  /** Every result block type the provider returned, in page order. For debugging coverage. */
  elementTypes?: string[];
  peopleAlsoAsk?: { question: string; url?: string }[];
  aiOverview?: { text?: string; sources: { url: string; title?: string }[] };
  relatedSearches?: string[];
  /** Provider's raw JSON, kept 14 days for debugging. Never returned to callers. */
  raw?: unknown;
}

/** A queued search the provider will finish later. */
export interface PendingSearch {
  pending: true;
  providerTaskId: string;
}

export interface ProviderCapabilities {
  googleResults: boolean;
  queued: boolean;
  live: boolean;
  peopleAlsoAsk: boolean;
  aiOverview: boolean;
  locations: "free-text" | "code" | "none";
}

export type SearchMode = "queue" | "live";

export interface SubmitContext {
  /** Our search id, echoed back by providers that support tags. */
  searchId: string;
  /** Where a queued provider should ping when done, if it supports it. */
  pingbackUrl?: string;
}

export interface SearchProvider {
  id: string;
  capabilities: ProviderCapabilities;
  /** True when the provider's credentials are set. */
  configured(): boolean;
  search(req: SearchRequest, mode: SearchMode, ctx: SubmitContext): Promise<SearchResult | PendingSearch>;
  /** Queued providers only: fetch a finished task, or still pending. */
  collect?(providerTaskId: string, req: SearchRequest): Promise<SearchResult | PendingSearch>;
  costPerSearchUsd(req: SearchRequest, mode: SearchMode): number;
}

export class ProviderError extends Error {
  constructor(
    public provider: string,
    message: string,
    /** True for errors worth trying the next provider on (timeouts, 5xx, 429). */
    public retryable = true,
  ) {
    super(`${provider}: ${message}`);
  }
}

export function isPending(r: SearchResult | PendingSearch): r is PendingSearch {
  return (r as PendingSearch).pending === true;
}
