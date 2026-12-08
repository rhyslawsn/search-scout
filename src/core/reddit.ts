// Top Reddit threads for a dish, via the reddit-scout MCP server.
// REDDIT_SCOUT_MCP_URL is its full connector URL, path token included (https://…/mcp/<token>).

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface RedditThread {
  title: string;
  url: string;
  subreddit: string;
  score: number;
  comments: number;
  createdAt: string;
}

export type RedditOutcome = { threads: RedditThread[] } | { threads: []; error: string };

export function redditQuery(o: { query: string; restaurant?: string; dish?: string }) {
  const base = o.dish ? `${o.restaurant ?? ""} ${o.dish}` : o.query;
  return base.replace(/\b(copycat|recipe|recipes)\b/gi, " ").replace(/\s+/g, " ").trim();
}

export async function topRedditThreads(query: string, limit = 5, url = process.env.REDDIT_SCOUT_MCP_URL): Promise<RedditOutcome> {
  if (!url) return { threads: [], error: "REDDIT_SCOUT_MCP_URL not set" };
  const client = new Client({ name: "search-scout", version: "0.2.0" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    const res: any = await client.callTool({
      name: "search_posts",
      arguments: { query, sort: "relevance", time: "all", limit: Math.min(25, limit * 3) },
    });
    const text = res?.content?.find((c: any) => c.type === "text")?.text;
    if (res?.isError) return { threads: [], error: `reddit-scout: ${text ?? "error"}` };
    const posts: any[] = JSON.parse(text ?? "[]");
    return {
      threads: posts
        .filter((p) => p.num_comments > 0)
        .sort((a, b) => b.num_comments + b.score - (a.num_comments + a.score))
        .slice(0, limit)
        .map((p) => ({
          title: p.title,
          url: p.url,
          subreddit: p.subreddit,
          score: p.score,
          comments: p.num_comments,
          createdAt: p.created_iso,
        })),
    };
  } catch (e) {
    return { threads: [], error: `reddit-scout: ${e instanceof Error ? e.message : e}` };
  } finally {
    await client.close().catch(() => {});
  }
}
