import type { SearchRequest, SearchResult } from "../types.js";

export type SearchStatus = "queued" | "done" | "failed";

export interface SearchRow {
  id: string;
  cacheKey: string;
  provider: string;
  request: SearchRequest;
  status: SearchStatus;
  providerTaskId: string | null;
  /** SearchResult when done; { error } when failed. */
  result: (SearchResult & { error?: undefined }) | { error: string } | null;
  costUsd: number;
  createdAt: Date;
  completedAt: Date | null;
  expiresAt: Date | null;
}

export interface UsageRow {
  date: string; // YYYY-MM-DD
  provider: string;
  searches: number;
  cacheHits: number;
  costUsd: number;
}

export interface FilterRuleRow {
  domain: string;
  action: "drop" | "prefer";
  note: string | null;
}

export interface Store {
  insertSearch(row: SearchRow): Promise<void>;
  updateSearch(id: string, patch: Partial<Omit<SearchRow, "id">>): Promise<void>;
  getSearch(id: string): Promise<SearchRow | null>;
  getByProviderTaskId(providerTaskId: string): Promise<SearchRow | null>;
  /** Newest done, unexpired row for this key. */
  findCached(cacheKey: string, now: Date): Promise<SearchRow | null>;
  /** A queued row for this key, so a repeat submission joins it instead of paying again. */
  findInFlight(cacheKey: string): Promise<SearchRow | null>;
  listQueued(createdBefore: Date, limit: number): Promise<SearchRow[]>;
  addUsage(date: string, provider: string, delta: { searches?: number; cacheHits?: number; costUsd?: number }): Promise<void>;
  /** Total spend since `from` (inclusive), all providers. */
  spendSince(from: string): Promise<number>;
  usageSince(from: string): Promise<UsageRow[]>;
  filterRules(): Promise<FilterRuleRow[]>;
  /** Drop raw provider JSON from results completed before `before`. Returns rows changed. */
  trimRaw(before: Date): Promise<number>;
}
