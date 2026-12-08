import type { SearchRequest } from "../types.js";

// Words that don't change which pages rank for a dish, so "copycat X recipe" and "X recipe" share a search.
const FILLER = /\b(copycat|homemade|easy|best|how to make)\b/g;

export function normalizeQuery(q: string) {
  return q
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(FILLER, " ")
    .replace(/[^\p{L}\p{N}'&]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** provider + normalized query + country + location + device + language + depth. */
export function cacheKey(provider: string, req: SearchRequest) {
  return [
    provider,
    normalizeQuery(req.query),
    (req.country ?? req.restaurantCountry ?? "").toLowerCase(),
    (req.location ?? "").toLowerCase().trim(),
    req.device ?? "desktop",
    (req.language ?? "en").toLowerCase(),
    req.depth ?? 10,
  ].join("|");
}
