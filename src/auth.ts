import { createHmac, timingSafeEqual } from "node:crypto";

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function bearerOk(header: string | undefined, token = process.env.SEARCH_SCOUT_TOKEN) {
  if (!token || !header?.startsWith("Bearer ")) return false;
  return safeEqual(header.slice(7), token);
}

/** Secret for provider pingback URLs, derived so the main token never appears in a provider's logs. */
export function pingbackSecret(token = process.env.SEARCH_SCOUT_TOKEN) {
  if (!token) return undefined;
  return createHmac("sha256", token).update("pingback").digest("hex").slice(0, 32);
}
