// Migreringen som tar bort preliminära och borttagna transaktioner körs på gammal data (preliminära hämtas inte längre).
import type { D1Database } from "@cloudflare/workers-types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigration, migratedDb } from "./test-support.ts";

const MIGRATION = "0032_drop_pending_transactions.sql";
let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ db, dispose } = await migratedDb({ before: MIGRATION }));
  const row = (id: string, status: string) =>
    db
      .prepare(
        `INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, amount_minor)
         VALUES (?, 'acc_1', ?, ?, '2026-11-01T06:00:00Z', '2026-11-01', -12500)`,
      )
      .bind(id, id, status);
  await db.batch([
    db.prepare(`INSERT INTO bank_connections (id, provider, status) VALUES ('c1', 'enablebanking', 'active')`),
    db.prepare(`INSERT INTO accounts (id, connection_id, display_name, type) VALUES ('acc_1', 'c1', 'Konto ••0000', 'checking')`),
    row("bokford", "booked"),
    row("preliminar", "pending"),
    row("borttagen", "removed"),
    db.prepare(`INSERT INTO transaction_splits (id, transaction_id, category_id, amount_minor) VALUES ('s1', 'preliminar', 'mat-livsmedel', -12500)`),
  ]);
  await applyMigration(db, MIGRATION);
});
afterAll(async () => {
  await dispose();
});

describe("migreringen som tar bort preliminära transaktioner", () => {
  it("behåller bokförda och tar bort preliminära och borttagna rader", async () => {
    const rows = await db.prepare(`SELECT id, status FROM transactions ORDER BY id`).all<{ id: string; status: string }>();
    expect(rows.results).toEqual([{ id: "bokford", status: "booked" }]);
  });

  it("tar uppdelningarna med sig via kaskaden och lämnar kontot orört", async () => {
    expect(await db.prepare(`SELECT count(*) AS n FROM transaction_splits`).first("n")).toBe(0);
    expect(await db.prepare(`SELECT count(*) AS n FROM accounts`).first("n")).toBe(1);
  });
});
