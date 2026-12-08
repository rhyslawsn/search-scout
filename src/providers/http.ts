import { ProviderError } from "../types.js";

/** fetch with a timeout and one retry on 429 or 5xx. */
export async function fetchJson(
  provider: string,
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<any> {
  const { timeoutMs = 30_000, ...rest } = init;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      if (attempt === 0) continue;
      throw new ProviderError(provider, `request failed: ${e instanceof Error ? e.message : e}`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt === 0) {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    const text = await res.text();
    if (!res.ok) {
      throw new ProviderError(provider, `HTTP ${res.status}: ${text.slice(0, 300)}`, res.status === 429 || res.status >= 500);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new ProviderError(provider, `invalid JSON: ${text.slice(0, 200)}`);
    }
  }
  throw new ProviderError(provider, "request failed");
}
