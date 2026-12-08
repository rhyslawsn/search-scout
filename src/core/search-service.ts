import { randomUUID } from "node:crypto";
import { cacheKey } from "./cache-key.js";
import { providerChain, getProvider } from "../providers/index.js";
import {
  isPending,
  ProviderError,
  type SearchMode,
  type SearchProvider,
  type SearchRequest,
  type SearchResult,
} from "../types.js";
import type { SearchRow, Store } from "../store/store.js";

export class BudgetExceededError extends Error {
  code = "budget_exceeded";
  constructor(public spentUsd: number, public budgetUsd: number) {
    super(`monthly budget of $${budgetUsd} reached ($${spentUsd.toFixed(4)} spent); cached results still work`);
  }
}

export class BadRequestError extends Error {
  code = "bad_request";
}

export interface SubmitOptions {
  /** Force one provider. Default: SEARCH_PROVIDER then SEARCH_FALLBACK. */
  provider?: string;
  /** 'queue' is cheap and slow (minutes); 'live' answers in seconds at ~3x the price. */
  mode?: SearchMode;
  /** Skip the cache. */
  fresh?: boolean;
}

export interface SearchView {
  id: string;
  status: SearchRow["status"];
  provider: string;
  cached: boolean;
  request: SearchRequest;
  result?: Omit<SearchResult, "raw">;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

export interface ServiceOptions {
  store: Store;
  ttlDays?: number;
  monthlyBudgetUsd?: number;
  /** Base URL DataForSEO pings when a queued task finishes, e.g. https://x.up.railway.app/pingback/dataforseo/<secret> */
  pingbackBase?: string;
  alert?: (text: string) => Promise<void>;
  now?: () => Date;
}

const DAY = 86_400_000;
const STALE_QUEUED_MS = 24 * 60 * 60 * 1000;

export class SearchService {
  private store: Store;
  private ttlDays: number;
  private budget: number;
  private pingbackBase?: string;
  private alert: (t: string) => Promise<void>;
  private now: () => Date;
  private alertedMonth?: string;

  constructor(o: ServiceOptions) {
    this.store = o.store;
    this.ttlDays = o.ttlDays ?? 60;
    this.budget = o.monthlyBudgetUsd ?? 25;
    this.pingbackBase = o.pingbackBase;
    this.alert = o.alert ?? (async () => {});
    this.now = o.now ?? (() => new Date());
  }

  private today() {
    return this.now().toISOString().slice(0, 10);
  }
  private monthStart() {
    return this.today().slice(0, 8) + "01";
  }

  static validate(req: SearchRequest): SearchRequest {
    if (!req || typeof req.query !== "string" || !req.query.trim()) throw new BadRequestError("query is required");
    if (req.query.length > 700) throw new BadRequestError("query is longer than 700 characters");
    const depth = req.depth ?? 10;
    if (!Number.isInteger(depth) || depth < 1 || depth > 100) throw new BadRequestError("depth must be 1–100");
    if (req.device && req.device !== "desktop" && req.device !== "mobile") throw new BadRequestError("device must be desktop or mobile");
    return { ...req, query: req.query.trim() };
  }

  view(row: SearchRow, cached = false): SearchView {
    const v: SearchView = {
      id: row.id,
      status: row.status,
      provider: row.provider,
      cached,
      request: row.request,
      createdAt: row.createdAt.toISOString(),
      completedAt: row.completedAt?.toISOString(),
    };
    if (row.result && "error" in row.result && row.result.error) v.error = row.result.error;
    else if (row.result) {
      const { raw: _raw, ...rest } = row.result as SearchResult;
      v.result = rest;
    }
    return v;
  }

  async budgetStatus() {
    const spent = await this.store.spendSince(this.monthStart());
    return { spentUsd: spent, budgetUsd: this.budget, remainingUsd: Math.max(0, this.budget - spent) };
  }

  private async checkBudget(cost: number) {
    const { spentUsd } = await this.budgetStatus();
    if (spentUsd + cost > this.budget) {
      const month = this.monthStart();
      if (this.alertedMonth !== month) {
        this.alertedMonth = month;
        await this.alert(`monthly budget $${this.budget} reached ($${spentUsd.toFixed(2)} spent). New searches are refused until next month or MONTHLY_BUDGET_USD is raised.`);
      }
      throw new BudgetExceededError(spentUsd, this.budget);
    }
  }

  /** Submit one search. Returns at once: a cache hit, a finished live result, or a queued id. */
  async submit(input: SearchRequest, opts: SubmitOptions = {}): Promise<SearchView> {
    const req = SearchService.validate(input);
    const mode = opts.mode ?? "queue";
    const chain = providerChain(opts.provider);
    if (!chain.length) throw new BadRequestError(`no such provider '${opts.provider ?? process.env.SEARCH_PROVIDER}'`);

    const errors: string[] = [];
    for (let i = 0; i < chain.length; i++) {
      const provider = chain[i];
      const key = cacheKey(provider.id, req);

      if (!opts.fresh) {
        const hit = await this.store.findCached(key, this.now());
        if (hit) {
          await this.store.addUsage(this.today(), provider.id, { cacheHits: 1 });
          return this.view(hit, true);
        }
        if (mode === "queue") {
          const inflight = await this.store.findInFlight(key);
          if (inflight) return this.view(inflight);
        }
      }

      // Google results only: a non-Google index never answers silently.
      if (!provider.capabilities.googleResults) {
        errors.push(`${provider.id}: not Google results`);
        continue;
      }
      if (!provider.configured()) {
        errors.push(`${provider.id}: not configured`);
        continue;
      }
      const effMode: SearchMode = mode === "queue" && provider.capabilities.queued ? "queue" : "live";
      if (effMode === "live" && !provider.capabilities.live && provider.capabilities.queued) {
        errors.push(`${provider.id}: no live mode`);
        continue;
      }

      const cost = provider.costPerSearchUsd(req, effMode);
      await this.checkBudget(cost);

      const row: SearchRow = {
        id: randomUUID(),
        cacheKey: key,
        provider: provider.id,
        request: req,
        status: "queued",
        providerTaskId: null,
        result: null,
        costUsd: cost,
        createdAt: this.now(),
        completedAt: null,
        expiresAt: null,
      };
      await this.store.insertSearch(row);

      try {
        const out = await provider.search(req, effMode, {
          searchId: row.id,
          pingbackUrl: this.pingbackBase ? `${this.pingbackBase}?id=$id&tag=$tag` : undefined,
        });
        await this.store.addUsage(this.today(), provider.id, { searches: 1, costUsd: cost });
        if (isPending(out)) {
          await this.store.updateSearch(row.id, { providerTaskId: out.providerTaskId });
          return this.view({ ...row, providerTaskId: out.providerTaskId });
        }
        const done = this.doneRow(row, out);
        await this.store.updateSearch(row.id, done);
        return this.view({ ...row, ...done });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await this.store.updateSearch(row.id, { status: "failed", result: { error: msg }, completedAt: this.now(), costUsd: 0 });
        errors.push(msg);
        const retryable = e instanceof ProviderError ? e.retryable : true;
        if (retryable && i < chain.length - 1) continue;
        throw new ProviderError(provider.id, errors.join("; "), retryable);
      }
    }
    throw new ProviderError("search-scout", `no provider could run this search: ${errors.join("; ")}`, false);
  }

  private doneRow(row: SearchRow, result: SearchResult) {
    return {
      status: "done" as const,
      result,
      completedAt: this.now(),
      expiresAt: new Date(this.now().getTime() + this.ttlDays * DAY),
    };
  }

  /** Ask the provider whether a queued search has finished. */
  async collect(row: SearchRow): Promise<SearchRow> {
    if (row.status !== "queued" || !row.providerTaskId) return row;
    const provider: SearchProvider = getProvider(row.provider);
    if (!provider.collect) return row;
    try {
      const out = await provider.collect(row.providerTaskId, row.request);
      if (isPending(out)) {
        if (this.now().getTime() - row.createdAt.getTime() > STALE_QUEUED_MS) {
          const failed = { status: "failed" as const, result: { error: "provider did not finish within 24 hours" }, completedAt: this.now() };
          await this.store.updateSearch(row.id, failed);
          return { ...row, ...failed };
        }
        return row;
      }
      const done = this.doneRow(row, out);
      await this.store.updateSearch(row.id, done);
      return { ...row, ...done };
    } catch (e) {
      if (e instanceof ProviderError && e.retryable) return row; // try again on the next poll
      const failed = { status: "failed" as const, result: { error: e instanceof Error ? e.message : String(e) }, completedAt: this.now() };
      await this.store.updateSearch(row.id, failed);
      return { ...row, ...failed };
    }
  }

  async get(id: string): Promise<SearchView | null> {
    let row = await this.store.getSearch(id);
    if (!row) return null;
    // Older than a minute and still queued: ask the provider directly rather than wait for the poller.
    if (row.status === "queued" && this.now().getTime() - row.createdAt.getTime() > 60_000) row = await this.collect(row);
    return this.view(row);
  }

  /** Pingback from a provider: find the row by our tag or their task id, then collect. */
  async onPingback(providerTaskId?: string, tag?: string) {
    const row = (tag && (await this.store.getSearch(tag))) || (providerTaskId && (await this.store.getByProviderTaskId(providerTaskId)));
    if (!row) return null;
    if (!row.providerTaskId && providerTaskId) row.providerTaskId = providerTaskId;
    return this.collect(row);
  }

  /** Poller backstop: collect queued searches older than 30 s. */
  async pollQueued(limit = 50) {
    const rows = await this.store.listQueued(new Date(this.now().getTime() - 30_000), limit);
    let done = 0;
    for (const r of rows) {
      const after = await this.collect(r);
      if (after.status !== "queued") done++;
    }
    return { checked: rows.length, finished: done };
  }

  /** For interactive callers (MCP): cached, else live. */
  async searchNow(req: SearchRequest, opts: Omit<SubmitOptions, "mode"> = {}): Promise<SearchView> {
    return this.submit(req, { ...opts, mode: "live" });
  }

  async trimRaw(days = 14) {
    return this.store.trimRaw(new Date(this.now().getTime() - days * DAY));
  }
}
