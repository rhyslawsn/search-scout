import { serve } from "@hono/node-server";
import { Hono } from "hono";

const app = new Hono();

// Railway health check. No auth.
app.get("/health", (c) => c.json({ ok: true }));

// Bearer auth for the REST API and, later, the MCP endpoint.
const requireToken = async (
  c: Parameters<Parameters<typeof app.use>[1]>[0],
  next: () => Promise<void>,
) => {
  const token = process.env.SEARCH_SCOUT_TOKEN;
  if (!token || c.req.header("authorization") !== `Bearer ${token}`) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
};
app.use("/v1/*", requireToken);
app.use("/mcp", requireToken);

// Placeholder until the provider registry lands.
app.get("/v1/providers", (c) =>
  c.json({ default: process.env.SEARCH_PROVIDER ?? null, providers: [] }),
);

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port });
console.log(`search-scout listening on :${port}`);
