import type { OrganicResult } from "../types.js";
import type { FilterRuleRow } from "../store/store.js";

export interface CompetitorCandidate extends OrganicResult {
  namesDishOrRestaurant: boolean;
  preferredDomain: boolean;
}

export interface FilterOutcome {
  candidates: CompetitorCandidate[];
  noCopycatFound: boolean;
  dropped: { url: string; domain: string; reason: string }[];
}

/** Merge defaults with table rows; a table row for a domain wins. */
export function mergeRules(defaults: FilterRuleRow[], table: FilterRuleRow[]) {
  const m = new Map(defaults.map((r) => [r.domain.toLowerCase(), r]));
  for (const r of table) m.set(r.domain.toLowerCase(), r);
  return [...m.values()];
}

function matchRule(domain: string, rules: FilterRuleRow[]) {
  const d = domain.toLowerCase().replace(/^www\./, "");
  return rules.find((r) => d === r.domain || d.endsWith(`.${r.domain}`));
}

const STOP = new Set(["the", "and", "a", "of", "recipe", "copycat", "with", "&", "s"]);
const tokens = (s?: string) =>
  (s ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1 && !STOP.has(t));

export function isGoogleRedirect(url: string) {
  try {
    const u = new URL(url);
    return /(^|\.)google\.[a-z.]+$/.test(u.hostname) && (u.pathname === "/goto" || u.pathname === "/url");
  } catch {
    return false;
  }
}

const RECIPE_HINT = /\b(recipes?|copycat|copy cat|how to make|homemade)\b/i;

/**
 * Keep recipe pages that compete with ours, in Google order: pages naming the restaurant or the
 * dish first. Drops our own site, nutrition, delivery, menu, listing and scraper pages.
 */
export function filterCompetitors(
  organic: OrganicResult[],
  opts: { restaurant?: string; dish?: string; query: string; rules: FilterRuleRow[]; max?: number },
): FilterOutcome {
  const max = opts.max ?? 5;
  const dropped: FilterOutcome["dropped"] = [];
  const restaurantTokens = tokens(opts.restaurant);
  const dishTokens = tokens(opts.dish ?? opts.query);

  const kept: CompetitorCandidate[] = [];
  for (const r of organic) {
    if (isGoogleRedirect(r.url)) {
      dropped.push({ url: r.url, domain: r.domain, reason: "unresolved Google redirect" });
      continue;
    }
    const rule = matchRule(r.domain, opts.rules);
    if (rule?.action === "drop") {
      dropped.push({ url: r.url, domain: r.domain, reason: rule.note ?? "dropped domain" });
      continue;
    }
    const text = `${r.title} ${r.snippet ?? ""} ${r.url}`.toLowerCase();
    if (!RECIPE_HINT.test(text)) {
      dropped.push({ url: r.url, domain: r.domain, reason: "not a recipe page" });
      continue;
    }
    // Restaurant: every word. Dish: at least three quarters of its words, so "queso dip" doesn't pass for "skillet queso".
    const hits = (ts: string[], share: number) => ts.length > 0 && ts.filter((t) => text.includes(t)).length >= Math.ceil(ts.length * share);
    kept.push({
      ...r,
      namesDishOrRestaurant: hits(restaurantTokens, 1) || hits(dishTokens, 0.75),
      preferredDomain: rule?.action === "prefer",
    });
  }

  const rank = (c: CompetitorCandidate) => (c.preferredDomain ? 0 : 2) + (c.namesDishOrRestaurant ? 0 : 1);
  const candidates = kept
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => c)
    .slice(0, max);

  return { candidates, noCopycatFound: candidates.length === 0, dropped };
}
