import type { D1Database } from "@cloudflare/workers-types";
import { migratedDb } from "@kronkoll/adapter-d1/test-support";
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
  key = await createTestKey("planned-key");
  const { fetchImpl } = jwksFetch(key);
  guardDeps = {
    verifierFor: () => cachedVerifier({ issuer: ISSUER, audience: AUD, allowedEmails: [INVITED], appOrigin: ORIGIN }, fetchImpl),
    logger: captureLogs().logger,
  };
});
afterAll(async () => {
  await dispose();
});

/** Påhittade konton och transaktioner (KK-13). Idag är 2026-11-29. */
beforeEach(async () => {
  await db.batch([
    db.prepare(`DELETE FROM bank_connections`),
    db.prepare(`DELETE FROM planned_items`),
    db.prepare(`INSERT INTO bank_connections (id, provider, status) VALUES ('c1', 'enablebanking', 'active')`),
    db.prepare(`INSERT INTO accounts (id, connection_id, display_name, type) VALUES ('a1', 'c1', 'Privatkonto', 'checking')`),
    db.prepare(`INSERT INTO accounts (id, connection_id, display_name, type, role) VALUES ('ex', 'c1', 'Utesluten', 'savings', 'excluded')`),
  ]);
});

async function call(method: string, path: string, body?: unknown, env: Partial<Env> = {}, csrf = true) {
  const context: RouteContext = {
    waitUntil: () => undefined,
    sync: { logger: captureLogs().logger, clock: fixedClock("2026-11-29T10:00:00.000Z"), newId: () => "x", providerFor: () => null },
    connectorFor: () => null,
  };
  const headers = new Headers({ "cf-access-jwt-assertion": await signToken(key), "content-type": "application/json" });
  if (method !== "GET" && csrf) {
    headers.set("origin", ORIGIN);
    headers.set("x-kronkoll", "1");
  }
  const init = { method, headers, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) };
  return handle(new Request(`${ORIGIN}${path}`, init), configuredEnv({ DB: db, ...env }), guardDeps, context);
}

const RENT = { account_id: "a1", date: "2026-11-28", amount_minor: -120000, category_id: "boende", text: "Hyra" };

interface Item {
  id: string;
  overdue: boolean;
  text: string;
  suggestion: { transaction_id: string; name: string } | null;
}
const list = async () => (await (await call("GET", "/api/planned")).json<{ items: Item[] }>()).items;

describe("egna kommande poster (KK-57)", () => {
  it("lägger till en post, ändrar den och listar den, äldst datum först (KK-57-A)", async () => {
    const created = await call("PUT", "/api/planned/p1", RENT);
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "p1", account_id: "a1", date: "2026-11-28", amount_minor: -120000, category_id: "boende", text: "Hyra", overdue: true, suggestion: null });
    expect((await call("PUT", "/api/planned/p0", { ...RENT, date: "2026-12-05", amount_minor: 3361000, category_id: null, text: "Lön" })).status).toBe(201);
    const changed = await call("PUT", "/api/planned/p1", { ...RENT, text: "  Hyra december  " });
    expect(changed.status).toBe(200);
    expect((await list()).map((i) => [i.id, i.text])).toEqual([
      ["p1", "Hyra december"],
      ["p0", "Lön"],
    ]);
  });

  it("en post är försenad när datumet har passerat och ingen transaktion kommit (KK-57-D)", async () => {
    await call("PUT", "/api/planned/forsenad", RENT);
    await call("PUT", "/api/planned/idag", { ...RENT, date: "2026-11-29" });
    await call("PUT", "/api/planned/senare", { ...RENT, date: "2026-12-01" });
    const by = Object.fromEntries((await list()).map((i) => [i.id, i.overdue]));
    expect(by).toEqual({ forsenad: true, idag: false, senare: false });
  });

  it.each([
    ["ett belopp på noll", { amount_minor: 0 }],
    ["ett belopp med decimaler", { amount_minor: 10.5 }],
    ["ett belopp som text", { amount_minor: "100" }],
    ["ett datum som inte finns", { date: "2026-02-30" }],
    ["ett okänt konto", { account_id: "okant" }],
    ["ett uteslutet konto", { account_id: "ex" }],
    ["en okänd kategori", { category_id: "finns-inte" }],
    ["en för lång text", { text: "x".repeat(81) }],
    ["en text som inte är text", { text: 5 }],
    ["ett konto som inte är text", { account_id: 1 }],
  ])("avvisar %s och sparar ingenting", async (_, change) => {
    const res = await call("PUT", "/api/planned/p1", { ...RENT, ...change });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
    expect(await list()).toEqual([]);
  });

  it("avvisar en begäran som inte är JSON", async () => {
    expect((await call("PUT", "/api/planned/p1", "{")).status).toBe(400);
  });

  it("föreslår en koppling till en banktransaktion som liknar posten, men kopplar aldrig själv (KK-57-D)", async () => {
    await call("PUT", "/api/planned/p1", RENT);
    await db
      .prepare(`INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, amount_minor, counterparty_norm, category_id, category_source) VALUES ('t1', 'a1', 'fp', 'booked', '2026-11-29', '2026-11-29', -121500, 'HYRESVARDEN AB', 'boende', 'template')`)
      .run();
    const [item] = await list();
    expect(item?.suggestion).toMatchObject({ transaction_id: "t1", name: "HYRESVARDEN AB", amount_minor: -121500 });
    // Posten finns kvar tills användaren godkänner.
    expect(await list()).toHaveLength(1);
  });

  it("Koppla tar bort posten när transaktionen liknar den, och annars blir det 409 (KK-57-D)", async () => {
    await call("PUT", "/api/planned/p1", RENT);
    await db
      .prepare(`INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, amount_minor, category_id, category_source) VALUES ('ok', 'a1', 'fp', 'booked', '2026-11-29', '2026-11-29', -120000, 'boende', 'template'), ('fel', 'a1', 'fp', 'booked', '2026-11-29', '2026-11-29', -999, 'mat', 'template')`)
      .run();
    const wrong = await call("POST", "/api/planned/p1/link", { transaction_id: "fel" });
    expect(wrong.status).toBe(409);
    expect(await wrong.json()).toEqual({ error: "no_match" });
    expect((await call("POST", "/api/planned/p1/link", { transaction_id: "finns-inte" })).status).toBe(409);
    expect(await list()).toHaveLength(1);
    const ok = await call("POST", "/api/planned/p1/link", { transaction_id: "ok" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ linked: true });
    expect(await list()).toEqual([]);
    expect((await call("POST", "/api/planned/p1/link", { transaction_id: "ok" })).status).toBe(404);
  });

  it("Nej kommer ihåg svaret, så att förslaget inte kommer tillbaka", async () => {
    await call("PUT", "/api/planned/p1", RENT);
    await db
      .prepare(`INSERT INTO transactions (id, account_id, fingerprint, status, last_seen_at, transaction_date, amount_minor, category_id, category_source) VALUES ('t1', 'a1', 'fp', 'booked', '2026-11-29', '2026-11-29', -120000, 'boende', 'template')`)
      .run();
    expect((await list())[0]?.suggestion?.transaction_id).toBe("t1");
    const declined = await call("POST", "/api/planned/p1/decline", { transaction_id: "t1" });
    expect(await declined.json()).toEqual({ declined: true });
    expect((await list())[0]?.suggestion).toBeNull();
    expect((await call("POST", "/api/planned/saknas/decline", { transaction_id: "t1" })).status).toBe(404);
    expect((await call("POST", "/api/planned/p1/decline", {})).status).toBe(400);
    expect((await call("POST", "/api/planned/p1/link", { transaction_id: 5 })).status).toBe(400);
  });

  it("tar bort en post, och en okänd post ger 404", async () => {
    await call("PUT", "/api/planned/p1", RENT);
    expect((await call("DELETE", "/api/planned/p1")).status).toBe(204);
    expect((await call("DELETE", "/api/planned/p1")).status).toBe(404);
    expect(await list()).toEqual([]);
  });

  it("kräver CSRF-skydd på skrivande anrop, och andra metoder ger 405", async () => {
    expect((await call("PUT", "/api/planned/p1", RENT, {}, false)).status).toBe(403);
    expect((await call("POST", "/api/planned", {})).status).toBe(405);
    const put = await call("PATCH", "/api/planned/p1", {});
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toBe("PUT, DELETE");
    const answer = await call("GET", "/api/planned/p1/link");
    expect(answer.status).toBe(405);
    expect(answer.headers.get("allow")).toBe("POST");
  });

  it("svarar 503 utan detaljer när databasen inte svarar", async () => {
    const broken = { prepare: () => { throw new Error("D1 nere"); } } as unknown as D1Database;
    for (const [method, path, body] of [
      ["GET", "/api/planned", undefined],
      ["PUT", "/api/planned/p1", RENT],
      ["DELETE", "/api/planned/p1", undefined],
      ["POST", "/api/planned/p1/decline", { transaction_id: "t" }],
    ] as const) {
      const res = await call(method, path, body, { DB: broken });
      expect([res.status, await res.json()]).toEqual([503, { error: "unavailable" }]);
    }
  });
});
