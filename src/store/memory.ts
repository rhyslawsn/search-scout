// In-memory store for tests and local runs without a database.

import type { FilterRuleRow, SearchRow, Store, UsageRow } from "./store.js";

export class MemoryStore implements Store {
  searches = new Map<string, SearchRow>();
  usage = new Map<string, UsageRow>();
  rules: FilterRuleRow[] = [];

  async insertSearch(row: SearchRow) {
    this.searches.set(row.id, structuredClone(row));
  }
  async updateSearch(id: string, patch: Partial<Omit<SearchRow, "id">>) {
    const r = this.searches.get(id);
    if (r) this.searches.set(id, { ...r, ...structuredClone(patch) });
  }
  async getSearch(id: string) {
    return this.searches.get(id) ?? null;
  }
  async getByProviderTaskId(t: string) {
    return [...this.searches.values()].find((r) => r.providerTaskId === t) ?? null;
  }
  async findCached(key: string, now: Date) {
    return (
      [...this.searches.values()]
        .filter((r) => r.cacheKey === key && r.status === "done" && r.expiresAt && r.expiresAt > now)
        .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))[0] ?? null
    );
  }
  async findInFlight(key: string) {
    return [...this.searches.values()].find((r) => r.cacheKey === key && r.status === "queued") ?? null;
  }
  async listQueued(before: Date, limit: number) {
    return [...this.searches.values()].filter((r) => r.status === "queued" && r.createdAt < before).slice(0, limit);
  }
  async addUsage(date: string, provider: string, d: { searches?: number; cacheHits?: number; costUsd?: number }) {
    const k = `${date}|${provider}`;
    const u = this.usage.get(k) ?? { date, provider, searches: 0, cacheHits: 0, costUsd: 0 };
    u.searches += d.searches ?? 0;
    u.cacheHits += d.cacheHits ?? 0;
    u.costUsd += d.costUsd ?? 0;
    this.usage.set(k, u);
  }
  async spendSince(from: string) {
    return [...this.usage.values()].filter((u) => u.date >= from).reduce((s, u) => s + u.costUsd, 0);
  }
  async usageSince(from: string) {
    return [...this.usage.values()].filter((u) => u.date >= from);
  }
  async filterRules() {
    return this.rules;
  }
  async trimRaw(before: Date) {
    let n = 0;
    for (const r of this.searches.values()) {
      if (r.completedAt && r.completedAt < before && r.result && "raw" in r.result) {
        delete (r.result as any).raw;
        n++;
      }
    }
    return n;
  }
}
