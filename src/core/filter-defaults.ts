// Default competitor-filter rules. Rows in the filter_rules table add to these, and a table row
// for the same domain overrides the default (e.g. action 'prefer' to keep a domain dropped here).

import type { FilterRuleRow } from "../store/store.js";

const drop = (domain: string, note: string): FilterRuleRow => ({ domain, action: "drop", note });

export const DEFAULT_FILTER_RULES: FilterRuleRow[] = [
  drop("pekinthechef.com", "our own site"),
  drop("reddit.com", "returned separately as Reddit threads"),
  // Nutrition sites (seen in the 30-query test)
  drop("eatthismuch.com", "nutrition"),
  drop("fatsecret.com", "nutrition"),
  drop("fastfoodnutrition.org", "nutrition"),
  drop("nutritionix.com", "nutrition"),
  drop("nutritionvalue.org", "nutrition"),
  // Delivery, menus and listings
  drop("doordash.com", "delivery"),
  drop("ubereats.com", "delivery"),
  drop("grubhub.com", "delivery"),
  drop("postmates.com", "delivery"),
  drop("singleplatform.com", "menu"),
  drop("menupages.com", "menu"),
  drop("allmenus.com", "menu"),
  drop("menuwithprice.com", "menu"),
  drop("yelp.com", "listing"),
  drop("tripadvisor.com", "listing"),
  // Scraper mirrors and social
  drop("blogspot.com", "scraper mirrors"),
  drop("pinterest.com", "aggregator"),
  drop("facebook.com", "social"),
  drop("instagram.com", "social"),
];
