import type { D1Database } from "@cloudflare/workers-types";
import { accountRepository, budgetRepository, connectionRepository, deriveKeys, settingsRepository } from "@kronkoll/adapter-d1";
import { migratedDb, randomSecret } from "@kronkoll/adapter-d1/test-support";
import { fixedClock } from "@kronkoll/domain";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cachedVerifier, type GuardDeps } from "./access.ts";
import { handle, type Env, type RouteContext } from "./index.ts";
import { AUD, INVITED, ISSUER, ORIGIN, captureLogs, configuredEnv, createTestKey, jwksFetch, signToken, type TestKey } from "./test-support.ts";

let db: D1Database;
let dispose: () => Promise<void>;
let key: TestKey;
let guardDeps: GuardDeps;

beforeAll(async () => {
  ({ db, dispose } = await migratedDb());
  const keys = await deriveKeys(randomSecret());
  key = await createTestKey("overview-key");
  const { fetchImpl } = jwksFetch(key);
  guardDeps = {
    verifierFor: () => cachedVerifier({ issuer: ISSUER, audience: AUD, allowedEmails: [INVITED], appOrigin: ORIGIN }, fetchImpl),
    logger: captureLogs().logger,
  };
  // Påhittade kopplingar, konton och transaktioner (KK-13).
  const connections = connectionRepository(db, keys);
  await connections.create({ id: "c1", provider: "enablebanking", aspspName: "Skandia" });
  await connections.activate("c1", { sessionId: "3f1d2c4b-0000-4000-8000-00000000abcd", consentExpiresOn: "2027-05-01" });
  await connections.recordSyncOutcome("c1", "ok", "2026-11-15T05:02:11.000Z");
  await connections.create({ id: "c2", provider: "enablebanking", aspspName: "SBAB" });
  const accounts = accountRepository(db, keys);
  await accounts.upsertFromBank({ connectionId: "c1", providerUid: "u1", iban: null, name: "Privatkonto", type: "checking", balanceMinor: 4831240 }, () => "acc_1");
  await accounts.upsertFromBank({ connectionId: "c1", providerUid: "u2", iban: null, name: "Spar", type: "savings", balanceMinor: 7400000 }, () => "acc_2");
  await accounts.upsertFromBank({ connectionId: "c1", providerUid: "u3", iban: null, name: "Kort", type: "credit_card", balanceMinor: null }, () => "acc_3");
  await db.prepare(`INSERT INTO accounts (id, connection_id, display_name, type, balance_minor, role) VALUES ('acc_4', 'c1', 'Lån', 'loan', -200000000, 'excluded')`).run();
  await db.prepare(`UPDATE accounts SET nickname = 'Vardag' WHERE id = 'acc_1'`).run();
  const rows: [string, string, number, string | null, number][] = [
    ["lon", "2026-11-01", 4125000, "inkomst-lon", 0],
    ["ica", "2026-11-03", -41250, "mat-livsmedel", 0],
    ["okat", "2026-11-04", -10000, null, 0],
    ["intern", "2026-11-10", -500000, null, 1],
    ["okt", "2026-10-12", -300000, "mat-livsmedel", 0],
    ["gammal", "2025-11-30", -99900, "mat-livsmedel", 0],
  ];
  await db.batch(
    rows.map(([id, date, amount, category, internal]) =>
      db
        .prepare(
          `INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, booking_date, amount_minor, category_id, category_source, is_internal_transfer)
           VALUES (?, 'acc_1', 'fp', 'booked', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, date, date, date, amount, category, category === null ? "none" : "template", internal),
    ),
  );
  await budgetRepository(db).replace("2026-11", [{ categoryId: "mat", amountMinor: 600000 }, { categoryId: "boende", amountMinor: 400000 }], "manual");
});
afterAll(async () => {
  await dispose();
});
beforeEach(async () => {
  await settingsRepository(db).setBudgetPeriodStartDay(1);
});

async function call(path: string, env: Partial<Env> = {}, method = "GET") {
  const context: RouteContext = {
    waitUntil: () => undefined,
    sync: { logger: captureLogs().logger, clock: fixedClock("2026-11-15T10:00:00.000Z"), newId: () => "x", providerFor: () => null },
    connectorFor: () => null,
  };
  const headers = new Headers({ "cf-access-jwt-assertion": await signToken(key), origin: ORIGIN, "x-kronkoll": "1" });
  return handle(new Request(`${ORIGIN}${path}`, { method, headers }), configuredEnv({ DB: db, ...env }), guardDeps, context);
}

type Overview = Record<string, unknown> & { trend: { period: string; income_minor: number; expense_minor: number; net_minor: number }[] };

describe("GET /api/overview (KK-17)", () => {
  it("ger korten på översikten i användarens ordning, standard tills de ändrats (KK-61-A)", async () => {
    const standard = (await (await call("/api/overview")).json<{ cards: { id: string; visible: boolean }[] }>()).cards;
    expect(standard.map((c) => c.id)).toEqual(["left", "categories", "balance-history", "comparison", "upcoming", "largest", "buffer", "trend"]);
    await settingsRepository(db).setOverviewCards([{ id: "trend", visible: false }]);
    const changed = (await (await call("/api/overview")).json<{ cards: { id: string; visible: boolean }[] }>()).cards;
    expect(changed[0]).toEqual({ id: "trend", visible: false });
    await settingsRepository(db).setOverviewCards([]);
  });

  it("ger utgifter per huvudkategori och saldot för varje period räknat bakåt när korten visas (KK-61-B)", async () => {
    const body = await (await call("/api/overview")).json<{
      spending_by_category: { category_id: string | null; amount_minor: number }[];
      balance_history: { period: string; balance_minor: number }[];
    }>();
    expect(body.spending_by_category).toEqual([
      { category_id: "mat", amount_minor: 41250 },
      { category_id: null, amount_minor: 10000 },
    ]);
    const history = Object.fromEntries(body.balance_history.map((b) => [b.period, b.balance_minor]));
    expect(body.balance_history).toHaveLength(12);
    expect(history["2026-11"]).toBe(12231240);
    // Efter oktober hände lönen, två köp och en överföring (netto +3 573 750), efter september även oktoberköpet.
    expect(history["2026-10"]).toBe(12231240 - 3573750);
    expect(history["2026-09"]).toBe(12231240 - 3573750 + 300000);
    expect(history["2025-12"]).toBe(12231240 - 3573750 + 300000);
  });

  it("ger insikterna som korten Jämförelse, Kommande dragningar och Största utgifterna behöver (KK-24, KK-61-B)", async () => {
    // Netflix varje månad: nästa dragning väntas 19 nov, inom 30 dagar från 15 nov. Ett årligt abonnemang längre fram räknas inte.
    const rows: [string, string, string, number][] = [
      ["nf8", "2026-08-19", "Netflix", -14900],
      ["nf9", "2026-09-19", "Netflix", -14900],
      ["nf10", "2026-10-19", "Netflix", -14900],
      ["yr1", "2025-03-01", "Försäkringen", -120000],
      ["yr2", "2026-03-01", "Försäkringen", -120000],
    ];
    await db.batch(
      rows.map(([id, date, name, amount]) =>
        db
          .prepare(`INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, booking_date, amount_minor, counterparty, counterparty_norm, category_source, is_internal_transfer) VALUES (?, 'acc_1', 'fp', 'booked', ?, ?, ?, ?, ?, ?, 'none', 0)`)
          .bind(id, date, date, date, amount, name, name.toLowerCase()),
      ),
    );
    const body = await (await call("/api/overview")).json<{
      anomalies: { category_id: string }[];
      upcoming: { name: string; next_expected: string; interval: string }[];
      largest: { expenses: { id: string; amount_minor: number }[]; categories: { category_id: string | null }[] };
    }>();
    expect(body.upcoming.map((u) => [u.name, u.next_expected, u.interval])).toEqual([["Netflix", "2026-11-19", "monthly"]]);
    expect(body.largest.expenses[0]).toMatchObject({ id: "ica", amount_minor: 41250 });
    expect(body.largest.expenses).toHaveLength(2);
    expect(body.largest.categories.map((c) => c.category_id)).toEqual(["mat", null]);
    expect(Array.isArray(body.anomalies)).toBe(true);
    await db.prepare(`DELETE FROM transactions WHERE id IN ('nf8','nf9','nf10','yr1','yr2')`).run();
  });

  it("räknar in egna kommande poster i saldot Med preliminära och i Kommande dragningar, men inte de som banken redan visar (KK-57-C)", async () => {
    await db.batch([
      // En hyra som inte kommit än, en lön, och en post som banken redan visar (ica den 3 nov, 412,50 kr).
      db.prepare(`INSERT INTO planned_items (id, account_id, date, amount_minor, text) VALUES ('hyra', 'acc_1', '2026-11-28', -120000, 'Hyra')`),
      db.prepare(`INSERT INTO planned_items (id, account_id, date, amount_minor, text) VALUES ('lon', 'acc_1', '2026-11-20', 3000000, 'Lön')`),
      db.prepare(`INSERT INTO planned_items (id, account_id, date, amount_minor, category_id) VALUES ('ica', 'acc_1', '2026-11-04', -41000, 'mat-livsmedel')`),
      db.prepare(`INSERT INTO planned_items (id, account_id, date, amount_minor, text) VALUES ('for-sent', 'acc_1', '2026-12-31', -999, 'Långt fram')`),
      db.prepare(`INSERT INTO planned_items (id, account_id, date, amount_minor, text) VALUES ('konto-utan-saldo', 'acc_3', '2026-11-25', -5000, 'Kort')`),
    ]);
    const body = await (await call("/api/overview")).json<{
      balances: { booked_minor: number; available_minor: number; planned_minor: number };
      accounts: { id: string; available_minor: number | null; planned_minor: number | null }[];
      upcoming: { name: string; planned: boolean; overdue: boolean; amount_minor: number; next_expected: string; interval: string }[];
    }>();
    // Hyran och lönen räknas, ica gör det inte eftersom banken redan visar den, och kontot utan saldo räknas inte.
    expect(body.balances.planned_minor).toBe(-120000 + 3000000 - 999);
    expect(body.balances.available_minor).toBe(12231240 - 120000 + 3000000 - 999);
    expect(body.accounts.find((a) => a.id === "acc_1")).toMatchObject({ planned_minor: -120000 + 3000000 - 999, available_minor: 4831240 - 120000 + 3000000 - 999 });
    expect(body.accounts.find((a) => a.id === "acc_3")).toMatchObject({ planned_minor: null, available_minor: null });
    // Bara utgifter, inom 30 dagar och som banken inte visat, i datumordning. Ingen av dem är försenad idag (15 nov). Ett konto utan
    // saldo hör till listan även om det inte räknas i saldot.
    expect(body.upcoming.filter((u) => u.planned)).toEqual([
      { name: "Kort", interval: "once", amount_minor: 5000, next_expected: "2026-11-25", yearly_minor: 0, planned: true, overdue: false },
      { name: "Hyra", interval: "once", amount_minor: 120000, next_expected: "2026-11-28", yearly_minor: 0, planned: true, overdue: false },
    ]);
    await db.prepare(`DELETE FROM planned_items`).run();
  });

  it("en försenad planerad utgift visas först i Kommande dragningar och är markerad", async () => {
    await db.prepare(`INSERT INTO planned_items (id, account_id, date, amount_minor, text) VALUES ('sen', 'acc_1', '2026-11-10', -7000, '')`).run();
    const { upcoming } = await (await call("/api/overview")).json<{ upcoming: { name: string; overdue: boolean; next_expected: string }[] }>();
    expect(upcoming[0]).toMatchObject({ name: "Planerad post", overdue: true, next_expected: "2026-11-10" });
    await db.prepare(`DELETE FROM planned_items`).run();
  });

  it("räknar inte insikterna när inget av korten som behöver dem visas (KK-61-D)", async () => {
    const standard = (await settingsRepository(db).get()).overviewCards;
    await settingsRepository(db).setOverviewCards(standard.map((c) => (["comparison", "upcoming", "largest"].includes(c.id) ? { ...c, visible: false } : c)));
    const body = await (await call("/api/overview")).json<Record<string, unknown>>();
    for (const key of ["anomalies", "upcoming", "largest"]) expect(body).not.toHaveProperty(key);
    await settingsRepository(db).setOverviewCards([]);
  });

  it("räknar inte korten som är avslagna och utelämnar deras fält (KK-61-D)", async () => {
    const standard = (await settingsRepository(db).get()).overviewCards;
    await settingsRepository(db).setOverviewCards(standard.map((c) => (c.id === "categories" || c.id === "balance-history" ? { ...c, visible: false } : c)));
    const body = await (await call("/api/overview")).json<Record<string, unknown>>();
    expect(body).not.toHaveProperty("spending_by_category");
    expect(body).not.toHaveProperty("balance_history");
    expect(body).toHaveProperty("buffer");
    await settingsRepository(db).setOverviewCards([]);
  });

  it("ger saldo, periodens in och ut, kvar att spendera och kopplingarnas status", async () => {
    const res = await call("/api/overview");
    expect(res.status).toBe(200);
    const body = await res.json<Overview>();
    expect({ ...body, trend: undefined, accounts: undefined, buffer: undefined, cards: undefined, spending_by_category: undefined, balance_history: undefined, anomalies: undefined, upcoming: undefined, largest: undefined }).toEqual({
      period: { key: "2026-11", start: "2026-11-01", end: "2026-11-30" },
      balance_minor: 12231240,
      balances: { booked_minor: 12231240, available_minor: 12231240, pending_minor: 0, planned_minor: 0 },
      income_minor: 4125000,
      expense_minor: 51250,
      net_minor: 4073750,
      budget_minor: 1000000,
      left_to_spend_minor: 948750,
      // 16 dagar kvar, 15–30 november: 948 750 / 16 = 59 296,875 → 59 296 öre.
      left_per_day_minor: 59296,
      days_left: 16,
      over: false,
      last_sync_at: "2026-11-15T05:02:11.000Z",
      connections: [{ id: "c1", bank: "Skandia", status: "active", consent_expires_on: "2027-05-01", consent_days_left: 167 }],
      trend: undefined,
      accounts: undefined,
      buffer: undefined,
    });
  });

  it("ger kortet Buffert: insatt, uttaget och antal uttag i perioden och för de 12 senaste (KK-55-A, V-i-roles)", async () => {
    const insert = (id: string, account: string, date: string, amount: number, kind: string, internal: number) =>
      db
        .prepare(
          `INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, booking_date, amount_minor, is_internal_transfer, saving_kind)
           VALUES (?, ?, ?, 'booked', '2026-11-15', ?, ?, ?, ?, ?)`,
        )
        .bind(id, account, id, date, date, amount, internal, kind);
    await db.batch([
      insert("b-spar", "acc_1", "2026-11-03", -200000, "saving", 0),
      insert("b-uttag", "acc_1", "2026-11-05", 150000, "saving_withdrawal", 1),
      insert("b-okt", "acc_1", "2026-10-10", 40000, "saving_withdrawal", 1),
    ]);
    const body = await (await call("/api/overview")).json<Overview & { buffer: { trend: unknown[] } & Record<string, unknown> }>();
    await db.prepare(`DELETE FROM transactions WHERE id LIKE 'b-%'`).run();
    expect({ ...body.buffer, trend: undefined }).toEqual({ period: "2026-11", deposited_minor: 200000, withdrawn_minor: 150000, withdrawal_count: 1, trend: undefined });
    expect(body.buffer.trend).toHaveLength(12);
    expect(body.buffer.trend.slice(-2)).toEqual([
      { period: "2026-10", deposited_minor: 0, withdrawn_minor: 40000, withdrawal_count: 1 },
      { period: "2026-11", deposited_minor: 200000, withdrawn_minor: 150000, withdrawal_count: 1 },
    ]);
    // Uttaget räknas inte som inkomst (KK-55-B).
    expect(body["income_minor"]).toBe(4125000);
  });

  it("listar varje konto som inte är uteslutet med namn, bank, roll och saldo, och totalen omfattar bufferten (KK-38, KK-53-D)", async () => {
    await db.prepare(`UPDATE accounts SET role = 'buffer' WHERE id = 'acc_2'`).run();
    const body = await (await call("/api/overview")).json<Overview>();
    await db.prepare(`UPDATE accounts SET role = 'spending' WHERE id = 'acc_2'`).run();
    expect(body.accounts).toEqual([
      { id: "acc_3", name: "Kort", bank: "Skandia", role: "spending", balance_minor: null, booked_minor: null, available_minor: null, planned_minor: null },
      { id: "acc_2", name: "Spar", bank: "Skandia", role: "buffer", balance_minor: 7400000, booked_minor: 7400000, available_minor: 7400000, planned_minor: 0 },
      { id: "acc_1", name: "Vardag", bank: "Skandia", role: "spending", balance_minor: 4831240, booked_minor: 4831240, available_minor: 4831240, planned_minor: 0 },
    ]);
    expect(body.balance_minor).toBe(7400000 + 4831240);
  });

  it("ger saldot bokfört och disponibelt, totalt och per konto, med bankens saldotyp (KK-56-F, KK-60-A)", async () => {
    const pending = (id: string, account: string, amount: number) =>
      db
        .prepare(`INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, amount_minor) VALUES (?, ?, ?, 'pending', '2026-11-15', '2026-11-14', ?)`)
        .bind(id, account, id, amount);
    // Vardag har ett bokfört saldo och Spar ett där banken redan räknat med de preliminära.
    // Kortet saknar saldo och Lånet är uteslutet: deras preliminära räknas inte i totalen (KK-60-D).
    await db.batch([
      pending("p-ica", "acc_1", -41250),
      pending("p-swish", "acc_1", 20000),
      pending("p-spar", "acc_2", -100000),
      pending("p-kort", "acc_3", -5000),
      pending("p-lan", "acc_4", -1000),
      db.prepare(`UPDATE accounts SET balance_type = CASE id WHEN 'acc_1' THEN 'CLBD' WHEN 'acc_2' THEN 'XPCD' END`),
    ]);
    const body = await (await call("/api/overview")).json<Overview & { accounts: Record<string, unknown>[] }>();
    await db.batch([db.prepare(`DELETE FROM transactions WHERE id LIKE 'p-%'`), db.prepare(`UPDATE accounts SET balance_type = NULL`)]);
    expect(body["balances"]).toEqual({ booked_minor: 4831240 + 7500000, available_minor: 4809990 + 7400000, pending_minor: -121250, planned_minor: 0 });
    expect(body.accounts.map(({ id, booked_minor, available_minor }) => ({ id, booked_minor, available_minor }))).toEqual([
      { id: "acc_3", booked_minor: null, available_minor: null },
      { id: "acc_2", booked_minor: 7500000, available_minor: 7400000 },
      { id: "acc_1", booked_minor: 4831240, available_minor: 4809990 },
    ]);
    // Bankens saldo som förut, för appar i telefonens cache.
    expect(body["balance_minor"]).toBe(12231240);
  });

  it("har trenden för de 12 senaste perioderna, äldst först (KK-17-C)", async () => {
    const { trend } = await (await call("/api/overview")).json<Overview>();
    expect(trend.map((t) => t.period)).toEqual(["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(trend[10]).toEqual({ period: "2026-10", income_minor: 0, expense_minor: 300000, net_minor: -300000 });
    expect(trend[11]).toMatchObject({ income_minor: 4125000, expense_minor: 51250 });
  });

  it("budget både på en huvudkategori och dess underkategori räknas en gång (KK-20-A)", async () => {
    const lines = [{ categoryId: "mat", amountMinor: 600000 }, { categoryId: "mat-livsmedel", amountMinor: 300000 }, { categoryId: "boende", amountMinor: 400000 }];
    await budgetRepository(db).replace("2026-11", lines, "manual");
    expect(await (await call("/api/overview")).json()).toMatchObject({ budget_minor: 1000000 });
    await budgetRepository(db).replace("2026-11", [{ categoryId: "mat", amountMinor: 600000 }, { categoryId: "boende", amountMinor: 400000 }], "manual");
  });

  it("en äldre period ger dess siffror, utan budget och utan dagar kvar", async () => {
    const body = await (await call("/api/overview?period=2026-10")).json<Overview>();
    expect(body).toMatchObject({ expense_minor: 300000, budget_minor: 0, left_to_spend_minor: -300000, left_per_day_minor: null, days_left: 0, over: true });
  });

  it("följer startdagen för budgetperioden (KK-34)", async () => {
    await settingsRepository(db).setBudgetPeriodStartDay(25);
    const body = await (await call("/api/overview")).json<Overview>();
    expect(body.period).toEqual({ key: "2026-11", start: "2026-10-23", end: "2026-11-24" });
  });

  it.each(["2026-13", "november"])("perioden %s ger 400", async (period) => {
    const res = await call(`/api/overview?period=${period}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
  });

  it("svarar 503 utan detaljer när databasen inte går att läsa", async () => {
    const broken = { prepare: () => { throw new Error("D1 nere"); } } as unknown as D1Database;
    const res = await call("/api/overview", { DB: broken });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
  });

  it("andra metoder ger 405", async () => {
    const res = await call("/api/overview", {}, "POST");
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET");
  });
});
