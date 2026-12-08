// Provider registry. Adding a provider = one adapter file + one line here + its env vars.

import { DataForSeoProvider } from "./dataforseo.js";
import { SerpApiProvider } from "./serpapi.js";
import { SerperProvider } from "./serper.js";
import type { SearchProvider } from "../types.js";

const all: SearchProvider[] = [new DataForSeoProvider(), new SerperProvider(), new SerpApiProvider()];

export const providers = new Map(all.map((p) => [p.id, p]));

export function getProvider(id: string): SearchProvider {
  const p = providers.get(id);
  if (!p) throw new Error(`unknown provider '${id}' (known: ${[...providers.keys()].join(", ")})`);
  return p;
}

export function defaultProviderId() {
  return process.env.SEARCH_PROVIDER ?? "dataforseo";
}

/** Providers to try in order: the requested/default one, then SEARCH_FALLBACK, de-duplicated. */
export function providerChain(requested?: string): SearchProvider[] {
  const ids = [requested ?? defaultProviderId(), ...(process.env.SEARCH_FALLBACK ?? "").split(",")]
    .map((s) => s.trim())
    .filter(Boolean);
  // An explicit per-request provider is honoured alone: no silent switching.
  const chain = requested ? [requested] : [...new Set(ids)];
  return chain.filter((id) => providers.has(id)).map(getProvider);
}
