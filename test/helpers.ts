import { providers } from "../src/providers/index.js";
import { ProviderError, type SearchProvider, type SearchRequest, type SearchResult } from "../src/types.js";

export function fakeResult(req: SearchRequest, provider = "fake"): SearchResult {
  return {
    provider,
    request: req,
    fetchedAt: new Date().toISOString(),
    organic: [
      { position: 1, url: "https://copykat.com/chilis-skillet-queso/", domain: "copykat.com", title: "Chili's Skillet Queso copycat recipe" },
      { position: 2, url: "https://pekinthechef.com/chilis/skillet-queso", domain: "pekinthechef.com", title: "Chili's Skillet Queso Recipe" },
    ],
    raw: { big: true },
  };
}

export class FakeProvider implements SearchProvider {
  calls: string[] = [];
  pendingCollects = 0;
  failNext: ProviderError | null = null;
  capabilities = { googleResults: true, queued: true, live: true, peopleAlsoAsk: false, aiOverview: false, locations: "code" as const };
  constructor(public id = "fake") {}
  configured() {
    return true;
  }
  costPerSearchUsd(_req: SearchRequest, mode: "queue" | "live") {
    return mode === "queue" ? 0.0006 : 0.002;
  }
  async search(req: SearchRequest, mode: "queue" | "live") {
    this.calls.push(`search:${mode}:${req.query}`);
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    if (mode === "queue") return { pending: true as const, providerTaskId: `task-${this.calls.length}` };
    return fakeResult(req, this.id);
  }
  async collect(taskId: string, req: SearchRequest) {
    this.calls.push(`collect:${taskId}`);
    if (this.pendingCollects > 0) {
      this.pendingCollects--;
      return { pending: true as const, providerTaskId: taskId };
    }
    return fakeResult(req, this.id);
  }
}

/** Install fake providers into the registry and point SEARCH_PROVIDER/SEARCH_FALLBACK at them. */
export function installFakes(...fakes: FakeProvider[]) {
  for (const f of fakes) providers.set(f.id, f);
  process.env.SEARCH_PROVIDER = fakes[0].id;
  process.env.SEARCH_FALLBACK = fakes.map((f) => f.id).join(",");
}
