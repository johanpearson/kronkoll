import type { D1Database } from "@cloudflare/workers-types";
import type { PlannedItem } from "@kronkoll/domain";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { plannedRepository } from "./planned.ts";
import { migratedDb } from "./test-support.ts";

let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ db, dispose } = await migratedDb());
});
afterAll(async () => {
  await dispose();
});

/** Påhittade konton och transaktioner (KK-13). */
beforeEach(async () => {
  await db.batch([
    db.prepare(`DELETE FROM bank_connections`),
    db.prepare(`INSERT INTO bank_connections (id, provider, status) VALUES ('c1', 'enablebanking', 'active')`),
    db.prepare(`INSERT INTO accounts (id, connection_id, display_name, type) VALUES ('a1', 'c1', 'Privatkonto', 'checking')`),
    db.prepare(`INSERT INTO accounts (id, connection_id, display_name, type) VALUES ('a2', 'c1', 'Sparkonto', 'savings')`),
  ]);
});

const item = (over: Partial<PlannedItem> = {}): PlannedItem => ({
  id: "p1",
  accountId: "a1",
  date: "2026-11-28",
  amountMinor: -120000,
  categoryId: "mat-livsmedel",
  text: "Hyra",
  declinedIds: [],
  ...over,
});

describe("egna kommande poster i D1 (KK-57)", () => {
  it("sparar och läser poster, äldst datum först, och säger om posten var ny", async () => {
    const repo = plannedRepository(db);
    expect(await repo.save(item({ id: "sen", date: "2026-12-05" }))).toBe(true);
    expect(await repo.save(item({ id: "tidig", date: "2026-11-20", categoryId: null, text: "" }))).toBe(true);
    expect((await repo.list()).map((i) => i.id)).toEqual(["tidig", "sen"]);
    expect(await repo.get("sen")).toEqual(item({ id: "sen", date: "2026-12-05" }));
    expect(await repo.get("finns-inte")).toBeNull();
    expect(await repo.save(item({ id: "sen", date: "2026-12-05", text: "Ändrad" }))).toBe(false);
    expect((await repo.get("sen"))?.text).toBe("Ändrad");
  });

  it("nej-svar sparas, och glöms när posten flyttas eller får ett nytt belopp men inte när bara texten ändras", async () => {
    const repo = plannedRepository(db);
    await repo.save(item());
    expect(await repo.decline("p1", "t1")).toBe(true);
    expect(await repo.decline("p1", "t1")).toBe(true);
    expect(await repo.decline("saknas", "t1")).toBe(false);
    expect((await repo.get("p1"))?.declinedIds).toEqual(["t1"]);
    await repo.save(item({ text: "Hyra november" }));
    expect((await repo.get("p1"))?.declinedIds).toEqual(["t1"]);
    await repo.save(item({ date: "2026-11-29" }));
    expect((await repo.get("p1"))?.declinedIds).toEqual([]);
    await repo.decline("p1", "t2");
    await repo.save(item({ date: "2026-11-29", amountMinor: -130000 }));
    expect((await repo.get("p1"))?.declinedIds).toEqual([]);
  });

  it("en trasig nej-lista räknas som tom", async () => {
    const repo = plannedRepository(db);
    await repo.save(item());
    await db.prepare(`UPDATE planned_items SET declined = 'inte json'`).run();
    expect((await repo.get("p1"))?.declinedIds).toEqual([]);
    await db.prepare(`UPDATE planned_items SET declined = '{"a":1}'`).run();
    expect((await repo.get("p1"))?.declinedIds).toEqual([]);
  });

  it("tar bort en post, och säger om den fanns", async () => {
    const repo = plannedRepository(db);
    await repo.save(item());
    expect(await repo.remove("p1")).toBe(true);
    expect(await repo.remove("p1")).toBe(false);
    expect(await repo.list()).toEqual([]);
  });

  it("databasen vägrar belopp noll, ogiltigt datum och för lång text, och posterna följer kontot när det tas bort", async () => {
    const bad = (sql: string) => db.prepare(sql).run().then(() => false, () => true);
    expect(await bad(`INSERT INTO planned_items (id, account_id, date, amount_minor) VALUES ('x', 'a1', '2026-11-28', 0)`)).toBe(true);
    expect(await bad(`INSERT INTO planned_items (id, account_id, date, amount_minor) VALUES ('x', 'a1', 'imorgon', 5)`)).toBe(true);
    expect(await bad(`INSERT INTO planned_items (id, account_id, date, amount_minor, text) VALUES ('x', 'a1', '2026-11-28', 5, '${"y".repeat(81)}')`)).toBe(true);
    await plannedRepository(db).save(item());
    await db.prepare(`DELETE FROM accounts WHERE id = 'a1'`).run();
    expect(await plannedRepository(db).list()).toEqual([]);
  });

  it("hämtar banktransaktioner som kan likna posterna: samma konto, inom fönstret, utan borttagna, dolda och interna", async () => {
    const put = (id: string, account: string, date: string, flags: { hidden?: number; internal?: number; status?: string } = {}) =>
      db
        .prepare(
          `INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, amount_minor, counterparty_norm, description, hidden, is_internal_transfer)
           VALUES (?, ?, ?, ?, ?, ?, -100, 'HYRA AB', 'Hyra', ?, ?)`,
        )
        .bind(id, account, id, flags.status ?? "booked", date, date, flags.hidden ?? 0, flags.internal ?? 0)
        .run();
    await put("t-ok", "a1", "2026-11-26");
    await put("t-kant", "a1", "2026-12-03");
    await put("t-annat-konto", "a2", "2026-11-28");
    await put("t-for-tidigt", "a1", "2026-11-22");
    await put("t-dold", "a1", "2026-11-28", { hidden: 1 });
    await put("t-intern", "a1", "2026-11-28", { internal: 1 });
    await put("t-borta", "a1", "2026-11-28", { status: "removed" });
    const repo = plannedRepository(db);
    const found = await repo.candidates([item()]);
    expect(found.map((t) => t.id)).toEqual(["t-ok", "t-kant"]);
    expect(found[0]).toEqual({ id: "t-ok", accountId: "a1", date: "2026-11-26", amountMinor: -100, categoryId: null, counterpartyNorm: "HYRA AB", description: "Hyra" });
    expect(await repo.candidates([])).toEqual([]);
  });
});
