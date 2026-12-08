// Postgres store. Tables are created by the Prisma migrations in prisma/migrations.

import pg from "pg";
import type { FilterRuleRow, SearchRow, Store, UsageRow } from "./store.js";

const num = (v: unknown) => (v == null ? 0 : Number(v));

function toRow(r: any): SearchRow {
  return {
    id: r.id,
    cacheKey: r.cacheKey,
    provider: r.provider,
    request: r.request,
    status: r.status,
    providerTaskId: r.providerTaskId,
    result: r.result,
    costUsd: num(r.costUsd),
    createdAt: r.createdAt,
    completedAt: r.completedAt,
    expiresAt: r.expiresAt,
  };
}

const COLS: Record<keyof Omit<SearchRow, "id">, string> = {
  cacheKey: '"cacheKey"',
  provider: '"provider"',
  request: '"request"',
  status: '"status"',
  providerTaskId: '"providerTaskId"',
  result: '"result"',
  costUsd: '"costUsd"',
  createdAt: '"createdAt"',
  completedAt: '"completedAt"',
  expiresAt: '"expiresAt"',
};

const jsonish = (k: string, v: unknown) => (k === "request" || k === "result") && v != null ? JSON.stringify(v) : v;

export class PgStore implements Store {
  private pool: pg.Pool;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    this.pool = new pg.Pool({ connectionString, max: 5 });
  }

  async close() {
    await this.pool.end();
  }

  async insertSearch(row: SearchRow) {
    const keys = Object.keys(COLS) as (keyof typeof COLS)[];
    const cols = ['"id"', ...keys.map((k) => COLS[k])].join(", ");
    const params = ["$1", ...keys.map((_, i) => `$${i + 2}`)].join(", ");
    await this.pool.query(`INSERT INTO "searches" (${cols}) VALUES (${params})`, [
      row.id,
      ...keys.map((k) => jsonish(k, row[k])),
    ]);
  }

  async updateSearch(id: string, patch: Partial<Omit<SearchRow, "id">>) {
    const entries = Object.entries(patch).filter(([k]) => k in COLS) as [keyof typeof COLS, unknown][];
    if (!entries.length) return;
    const sets = entries.map(([k], i) => `${COLS[k]} = $${i + 2}`).join(", ");
    await this.pool.query(`UPDATE "searches" SET ${sets} WHERE "id" = $1`, [id, ...entries.map(([k, v]) => jsonish(k, v))]);
  }

  async getSearch(id: string) {
    const { rows } = await this.pool.query(`SELECT * FROM "searches" WHERE "id" = $1`, [id]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  async getByProviderTaskId(providerTaskId: string) {
    const { rows } = await this.pool.query(`SELECT * FROM "searches" WHERE "providerTaskId" = $1 LIMIT 1`, [providerTaskId]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  async findCached(cacheKey: string, now: Date) {
    const { rows } = await this.pool.query(
      `SELECT * FROM "searches" WHERE "cacheKey" = $1 AND "status" = 'done' AND "expiresAt" > $2
       ORDER BY "completedAt" DESC LIMIT 1`,
      [cacheKey, now],
    );
    return rows[0] ? toRow(rows[0]) : null;
  }

  async findInFlight(cacheKey: string) {
    const { rows } = await this.pool.query(
      `SELECT * FROM "searches" WHERE "cacheKey" = $1 AND "status" = 'queued' ORDER BY "createdAt" DESC LIMIT 1`,
      [cacheKey],
    );
    return rows[0] ? toRow(rows[0]) : null;
  }

  async listQueued(createdBefore: Date, limit: number) {
    const { rows } = await this.pool.query(
      `SELECT * FROM "searches" WHERE "status" = 'queued' AND "createdAt" < $1 ORDER BY "createdAt" LIMIT $2`,
      [createdBefore, limit],
    );
    return rows.map(toRow);
  }

  async addUsage(date: string, provider: string, d: { searches?: number; cacheHits?: number; costUsd?: number }) {
    await this.pool.query(
      `INSERT INTO "usage_daily" ("date", "provider", "searches", "cacheHits", "costUsd")
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ("date", "provider") DO UPDATE SET
         "searches" = "usage_daily"."searches" + EXCLUDED."searches",
         "cacheHits" = "usage_daily"."cacheHits" + EXCLUDED."cacheHits",
         "costUsd" = "usage_daily"."costUsd" + EXCLUDED."costUsd"`,
      [date, provider, d.searches ?? 0, d.cacheHits ?? 0, d.costUsd ?? 0],
    );
  }

  async spendSince(from: string) {
    const { rows } = await this.pool.query(`SELECT COALESCE(SUM("costUsd"), 0) AS s FROM "usage_daily" WHERE "date" >= $1`, [from]);
    return num(rows[0]?.s);
  }

  async usageSince(from: string): Promise<UsageRow[]> {
    const { rows } = await this.pool.query(
      `SELECT to_char("date", 'YYYY-MM-DD') AS date, "provider", "searches", "cacheHits", "costUsd"
       FROM "usage_daily" WHERE "date" >= $1 ORDER BY "date", "provider"`,
      [from],
    );
    return rows.map((r) => ({ date: r.date, provider: r.provider, searches: r.searches, cacheHits: r.cacheHits, costUsd: num(r.costUsd) }));
  }

  async filterRules(): Promise<FilterRuleRow[]> {
    const { rows } = await this.pool.query(`SELECT "domain", "action", "note" FROM "filter_rules"`);
    return rows;
  }

  async trimRaw(before: Date) {
    const res = await this.pool.query(
      `UPDATE "searches" SET "result" = "result" - 'raw'
       WHERE "completedAt" < $1 AND "result" IS NOT NULL AND "result" ? 'raw'`,
      [before],
    );
    return res.rowCount ?? 0;
  }
}
