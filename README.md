# search-scout

Provider-agnostic Google SERP service for Pekin the Chef: a REST API for the recipe enrichment worker and an MCP server for Claude skills. Design doc: https://claude.ai/artifact/9YddAhkL34BNYxQNVfX4py

This commit is the deployable scaffold only: `/health`, bearer auth on `/v1/*` and `/mcp`, and the Prisma schema with its first migration. Providers, caching, the competitor filter and MCP tools come next.

## Run locally

```sh
npm install
DATABASE_URL=postgres://... npx prisma migrate deploy
SEARCH_SCOUT_TOKEN=dev npm run dev
curl localhost:8080/health
```

## Railway

- Pre-deploy: `npx prisma migrate deploy`
- Health check: `/health`
- Variables: `DATABASE_URL`, `SEARCH_SCOUT_TOKEN`, `SEARCH_PROVIDER`, `SEARCH_FALLBACK`, `CACHE_TTL_DAYS`, `MONTHLY_BUDGET_USD`, `PORT`, plus provider keys and `SLACK_WEBHOOK_URL`.
