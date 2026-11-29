// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { formatSek } from "@kronkoll/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { POLL_MS } from "../sync/SyncStatus.tsx";
import { difference } from "./InsightCards.tsx";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

/** Påhittad översikt (KK-13) i API:ts form. */
function overview(overrides: Record<string, unknown> = {}) {
  return {
    period: { key: "2026-11", start: "2026-11-01", end: "2026-11-30" },
    balance_minor: 4831240,
    balances: { booked_minor: 4831240, available_minor: 4789990, pending_minor: -41250 },
    income_minor: 4125000,
    expense_minor: 2341800,
    net_minor: 1783200,
    budget_minor: 3200000,
    left_to_spend_minor: 858200,
    left_per_day_minor: 53637,
    days_left: 16,
    over: false,
    last_sync_at: "2026-11-15T05:02:11.000Z",
    connections: [{ bank: "Skandia", status: "active", consent_expires_on: "2027-05-01", consent_days_left: 167 }],
    accounts: [
      { id: "acc_1", name: "Vardag", bank: "Skandia", role: "spending", balance_minor: 1852790, booked_minor: 1852790, available_minor: 1811540 },
      { id: "acc_2", name: "Sparkonto ••7712", bank: "Skandia", role: "buffer", balance_minor: 2978450, booked_minor: 2978450, available_minor: 2978450 },
    ],
    trend: [
      { period: "2026-10", income_minor: 3300000, expense_minor: 2900000, net_minor: 400000 },
      { period: "2026-11", income_minor: 4125000, expense_minor: 2341800, net_minor: 1783200 },
    ],
    ...overrides,
  };
}

const STARTED = "2026-11-15T10:00:00.000Z";

function api(responses: { overview?: () => [number, unknown]; sync?: [number, unknown]; progress?: () => [number, unknown]; settings?: [number, unknown] } = {}) {
  const calls: { method: string; path: string; csrf: string | null; body?: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "https://app.test");
      calls.push({ method: init?.method ?? "GET", path: url.pathname, csrf: new Headers(init?.headers).get("x-kronkoll"), ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) as unknown } : {}) });
      const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));
      if (url.pathname === "/api/overview") return json(...(responses.overview?.() ?? [200, overview()]));
      if (url.pathname === "/api/categories") {
        return json(200, {
          items: [
            { id: "mat", parent_id: null, name: "Mat", kind: "expense", archived: false },
            { id: "boende", parent_id: null, name: "Boende", kind: "expense", archived: false },
          ],
        });
      }
      if (url.pathname === "/api/accounts") return json(200, { items: [{ id: "acc_1", name: "Vardag", role: "spending" }] });
      if (url.pathname.startsWith("/api/planned/") && init?.method === "PUT") return json(201, {});
      if (url.pathname === "/api/settings" && init?.method === "PATCH") return json(...(responses.settings ?? [200, {}]));
      if (url.pathname === "/api/sync" && init?.method === "POST") return json(...(responses.sync ?? [202, { status: "started", started_at: STARTED }]));
      if (url.pathname === "/api/sync") return json(...(responses.progress?.() ?? [200, { started: 1, running: 0, done: true }]));
      return json(404, { error: "not_found" });
    }),
  );
  return calls;
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}

async function open() {
  window.history.replaceState(null, "", "/");
  await act(async () => {
    render(<App />);
    await Promise.resolve();
  });
  await settle();
}

/** Vyns text som en skärmläsare läser den: räknaren visar sitt slutvärde, inte siffran mitt i uppräkningen. */
const text = () => {
  const clone = screen.getByRole("main").cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[aria-hidden=true]").forEach((e) => { e.remove(); });
  return clone.textContent;
};

describe("översikten (#31, KK-17)", () => {
  it("visar periodens namn, saldot och periodens in och ut (KK-17-A)", async () => {
    api();
    await open();
    expect(screen.getByRole("heading", { name: "Översikt" })).toBeTruthy();
    expect(text()).toContain("November");
    const period = within(screen.getByRole("list", { name: "Periodens in och ut" })).getAllByRole("listitem");
    expect(period.map((r) => r.textContent)).toEqual([`In${formatSek(4125000)}`, `Ut${formatSek(2341800)}`]);
  });

  it("visar Inkomst/Utgift stort och Buffert under, bokfört först (KK-60-A)", async () => {
    api();
    await open();
    const balance = screen.getByRole("radiogroup", { name: "Saldo" });
    expect(within(balance).getByRole("radio", { name: "Bokfört" }).getAttribute("aria-checked")).toBe("true");
    expect(text()).toContain(`Inkomst/Utgift${formatSek(1852790)}`);
    expect(text()).toContain(`Buffert ${formatSek(2978450)}`);
    expect(text()).not.toContain("preliminärt");
  });

  it("Med preliminära räknar om saldot, visar skillnaden i text och sparar valet (KK-60-A, KK-60-B)", async () => {
    api();
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Med preliminära" }));
    expect(text()).toContain(`Inkomst/Utgift${formatSek(1811540)}`);
    expect(text()).toContain(`${formatSek(-41250)} preliminärt`);
    expect(window.localStorage.getItem("kronkoll.balance")).toBe("available");
    // Saldot per konto följer valet.
    const rows = within(screen.getByRole("list", { name: "Konton" })).getAllByRole("listitem");
    expect(rows[0]?.textContent).toContain(formatSek(1811540));
    // Valet finns kvar nästa gång appen öppnas.
    cleanup();
    await open();
    expect(screen.getByRole("radio", { name: "Med preliminära" }).getAttribute("aria-checked")).toBe("true");
  });

  it("säger när det inte finns några preliminära, och visar ingen buffert utan buffertkonto", async () => {
    const accounts = [{ id: "acc_1", name: "Vardag", bank: "Skandia", role: "spending", balance_minor: 100000, booked_minor: 100000, available_minor: 100000 }];
    api({ overview: () => [200, overview({ accounts })] });
    window.localStorage.setItem("kronkoll.balance", "available");
    await open();
    expect(text()).toContain("Inga preliminära just nu");
    expect(text()).not.toContain("Buffert ");
  });

  it("visar kvar att spendera, per dag och hur mycket av budgeten som är använd (KK-17-B)", async () => {
    api();
    await open();
    expect(text()).toContain(formatSek(858200));
    expect(text()).toContain(`≈ ${formatSek(53637)} per dag i 16 dagar`);
    expect(text()).toContain("73 % av periodens budget är använd");
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("säger tydligt när siffrorna är en sparad kopia utan nät, och från när (KK-25-B)", async () => {
    api({ overview: () => [200, overview({ offline_saved_at: "2026-11-15T05:02:00.000Z" })] });
    await open();
    expect(screen.getByRole("note").textContent).toBe("Offline – visar data från 15 nov. 06:02.");
    expect(text()).toContain(formatSek(858200));
  });

  it("över budget står i text", async () => {
    api({ overview: () => [200, overview({ left_to_spend_minor: -25200, left_per_day_minor: 0 })] });
    await open();
    expect(text()).toContain(`Över budget med ${formatSek(25200)}`);
    expect(text()).not.toContain("per dag");
  });

  it("utan budget visas inte kortet Kvar att spendera alls (KK-17-B)", async () => {
    api({ overview: () => [200, overview({ budget_minor: 0 })] });
    await open();
    expect(screen.queryByRole("heading", { name: "Kvar att spendera" })).toBeNull();
    expect(text()).not.toContain("budget");
    expect(screen.queryByRole("link", { name: "Sätt budget" })).toBeNull();
  });

  it("listar varje konto med namn, bank, roll och saldo (KK-38-A, KK-60-B)", async () => {
    api();
    await open();
    const rows = within(screen.getByRole("list", { name: "Konton" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      `VardagSkandia Inkomst/Utgift${formatSek(1852790)}`,
      `Sparkonto ••7712Skandia Buffert${formatSek(2978450)}`,
    ]);
  });

  it("ett konto utan saldo visar Saldo saknas och räknas inte med, vilket står i text (KK-38-B, KK-60-D)", async () => {
    const accounts = [
      { id: "acc_1", name: "Vardag", bank: "Skandia", balance_minor: 1852790, booked_minor: 1852790, available_minor: 1852790 },
      { id: "acc_3", name: "Privat kort", bank: null, balance_minor: null, booked_minor: null, available_minor: null },
    ];
    api({ overview: () => [200, overview({ accounts })] });
    await open();
    const rows = within(screen.getByRole("list", { name: "Konton" })).getAllByRole("listitem");
    expect(rows[1]?.textContent).toBe("Privat kortInkomst/UtgiftSaldo saknas");
    expect(text()).toContain("Saldo saknas för 1 av 2 konton, som inte ingår i summorna.");
    expect(text()).toContain(`Inkomst/Utgift${formatSek(1852790)}`);
  });

  it("en sparad kopia utan bokfört och disponibelt visar balance_minor i båda lägena", async () => {
    const accounts = [{ id: "acc_1", name: "Vardag", bank: "Skandia", balance_minor: 1852790 }];
    api({ overview: () => [200, overview({ accounts })] });
    await open();
    expect(text()).toContain(`Inkomst/Utgift${formatSek(1852790)}`);
    fireEvent.click(screen.getByRole("radio", { name: "Med preliminära" }));
    expect(text()).toContain(`Inkomst/Utgift${formatSek(1852790)}`);
  });

  it("visar trenden som diagram och samma siffror som text för skärmläsare (KK-17-C)", async () => {
    api();
    await open();
    expect(document.querySelectorAll(".trend rect")).toHaveLength(4);
    expect(text()).toContain(`oktober: in ${formatSek(3300000)}, ut ${formatSek(2900000)}`);
  });

  it("synkstatusen sitter i sidhuvudet, och översikten hämtas om när synken är klar (KK-7-C, KK-64-A)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let fetched = 0;
    const calls = api({ overview: () => [200, overview({ accounts: [{ id: "a", name: "Vardag", bank: null, role: "spending", balance_minor: 1, booked_minor: ++fetched === 1 ? 4831240 : 5000000, available_minor: 1 }] })] });
    await open();
    expect(text()).toContain("Senast synkad 15 nov. 06:02");
    fireEvent.click(screen.getByRole("button", { name: "Synkstatus" }));
    fireEvent.click(screen.getByRole("button", { name: "Synka nu" }));
    await settle();
    expect(calls.find((c) => c.method === "POST")).toMatchObject({ method: "POST", path: "/api/sync", csrf: "1" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    });
    await settle();
    expect(screen.getByRole("button", { name: "Synken är klar" })).toBeTruthy();
    // Ingen notis för synken (KK-64-A).
    expect(screen.queryByRole("status")).toBeNull();
    expect(text()).toContain(`Inkomst/Utgift${formatSek(5000000)}`);
  });

  it("varnar när samtycket snart går ut, med både bank och dagar (KK-8-A)", async () => {
    api({ overview: () => [200, overview({ last_sync_at: null, connections: [{ bank: "Skandia", status: "active", consent_expires_on: "2026-11-25", consent_days_left: 10 }] })] });
    await open();
    expect(screen.getByRole("alert").textContent).toContain("Kopplingen till Skandia går ut om 10 dagar.");
    expect(text()).toContain("Inte synkad än");
  });

  it("utan bank visas en välkomstsida med länk till Koppla bank", async () => {
    api({ overview: () => [200, overview({ connections: [] })] });
    await open();
    expect(screen.getByRole("heading", { name: "Välkommen till Kronkoll" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Koppla ditt första konto" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Koppla bank" }).getAttribute("href")).toBe("/koppla");
  });

  it("säger till när översikten inte går att hämta", async () => {
    api({ overview: () => [503, { error: "unavailable" }] });
    await open();
    expect(screen.getByRole("alert").textContent).toContain("Det gick inte att hämta översikten");
  });
});

const card = (id: string, visible = true) => ({ id, visible });
const headings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);

describe("kort som kan döljas och flyttas (KK-61-A)", () => {
  it("visar korten i den ordning API:t ger, och inte de som är avslagna", async () => {
    api({ overview: () => [200, overview({ cards: [card("trend"), card("left", false)] })] });
    await open();
    expect(headings().filter((h) => h === "Trend in och ut" || h === "Kvar att spendera")).toEqual(["Trend in och ut"]);
    cleanup();
    api({ overview: () => [200, overview({ cards: [card("trend"), card("left")] })] });
    await open();
    expect(headings().filter((h) => h === "Trend in och ut" || h === "Kvar att spendera")).toEqual(["Trend in och ut", "Kvar att spendera"]);
  });

  it("utan sparat val visas alla kort i standardordningen", async () => {
    api();
    await open();
    expect(headings().filter((h) => h === "Trend in och ut" || h === "Kvar att spendera")).toEqual(["Kvar att spendera", "Trend in och ut"]);
  });

  it("Anpassa listar korten, slår av ett och sparar det direkt", async () => {
    const calls = api();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Anpassa" }));
    const sheet = screen.getByRole("dialog");
    const left = within(sheet).getByRole("switch", { name: "Kvar att spendera" });
    expect(left.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(left);
    await settle();
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch).toMatchObject({ path: "/api/settings", csrf: "1" });
    expect((patch?.body as { overview_cards: { id: string; visible: boolean }[] }).overview_cards[0]).toEqual({ id: "left", visible: false });
    expect(headings()).not.toContain("Kvar att spendera");
  });

  it("knapparna flyttar ett kort upp och ner, och de yttersta kan inte flyttas ut", async () => {
    const calls = api();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Anpassa" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByRole<HTMLButtonElement>("button", { name: "Flytta Kvar att spendera upp" }).disabled).toBe(true);
    expect(within(sheet).getByRole<HTMLButtonElement>("button", { name: "Flytta Trend in och ut ned" }).disabled).toBe(true);
    for (let i = 0; i < 7; i++) fireEvent.click(within(sheet).getByRole("button", { name: "Flytta Trend in och ut upp" }));
    await settle();
    const ids = (calls.filter((c) => c.method === "PATCH").at(-1)?.body as { overview_cards: { id: string }[] }).overview_cards.map((c) => c.id);
    // Går förbi korten som inte är byggda än.
    expect(ids.indexOf("trend")).toBeLessThan(ids.indexOf("left"));
    expect(headings().filter((h) => h === "Trend in och ut" || h === "Kvar att spendera")).toEqual(["Trend in och ut", "Kvar att spendera"]);
  });

  it("ett kort kan dras till en ny plats", async () => {
    const calls = api();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Anpassa" }));
    const rows = within(screen.getByRole("list", { name: "Kort" })).getAllByRole("listitem");
    fireEvent.dragStart(rows[7] as HTMLElement);
    fireEvent.drop(rows[0] as HTMLElement);
    fireEvent.dragOver(rows[0] as HTMLElement);
    await settle();
    const ids = (calls.find((c) => c.method === "PATCH")?.body as { overview_cards: { id: string }[] }).overview_cards.map((c) => c.id);
    expect(ids[0]).toBe("trend");
    // Att släppa ett kort på sig självt eller utan att ha dragit ändrar ingenting.
    const before = calls.filter((c) => c.method === "PATCH").length;
    fireEvent.dragStart(rows[0] as HTMLElement);
    fireEvent.drop(rows[0] as HTMLElement);
    fireEvent.dragEnd(rows[0] as HTMLElement);
    fireEvent.drop(rows[1] as HTMLElement);
    await settle();
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(before);
  });

  it("misslyckas sparandet återgår ordningen och det står i arket", async () => {
    api({ settings: [503, { error: "unavailable" }] });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Anpassa" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("switch", { name: "Kvar att spendera" }));
    await settle();
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Det gick inte att spara. Försök igen.");
    expect(within(screen.getByRole("dialog")).getByRole("switch", { name: "Kvar att spendera" }).getAttribute("aria-checked")).toBe("true");
  });
});

describe("kort: utgifter per kategori och saldo över tid (KK-61-B)", () => {
  const cards = [card("categories"), card("balance-history")];
  const spending = [
    { category_id: "mat", amount_minor: 600000 },
    { category_id: "boende", amount_minor: 300000 },
    { category_id: null, amount_minor: 100000 },
  ];

  it("visar utgifter per kategori som rader med andel och belopp, och ett tryck öppnar Transaktioner filtrerad på kategorin", async () => {
    api({ overview: () => [200, overview({ cards, spending_by_category: spending })] });
    await open();
    await settle();
    const rows = within(screen.getByRole("list", { name: "Utgifter per kategori" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent.replace(/\s/gu, " "))).toEqual([
      `Mat60 %${formatSek(600000)}`.replace(/\s/gu, " "),
      `Boende30 %${formatSek(300000)}`.replace(/\s/gu, " "),
      `Okategoriserat10 %${formatSek(100000)}`.replace(/\s/gu, " "),
    ]);
    expect(within(rows[0] as HTMLElement).getByRole("link").getAttribute("href")).toBe("/transaktioner?kategori=mat");
    expect(within(rows[2] as HTMLElement).getByRole("link").getAttribute("href")).toBe("/transaktioner?okategoriserade=1");
    // Diagrammet är bara en bild av samma rader.
    expect(document.querySelector(".ui-share-bar")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("lägger kategorierna efter de sex största på en rad som inte går att trycka på", async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ category_id: `k${String(i)}`, amount_minor: 1000 * (8 - i) }));
    api({ overview: () => [200, overview({ cards, spending_by_category: many })] });
    await open();
    const rows = within(screen.getByRole("list", { name: "Utgifter per kategori" })).getAllByRole("listitem");
    expect(rows).toHaveLength(7);
    expect(rows[6]?.textContent).toContain("Övriga kategorier");
    expect(within(rows[6] as HTMLElement).queryByRole("link")).toBeNull();
    expect(rows[0]?.textContent).toContain("Kategori");
  });

  it("säger att det inte finns några utgifter när summan är noll", async () => {
    api({ overview: () => [200, overview({ cards, spending_by_category: [] })] });
    await open();
    expect(text()).toContain("Inga utgifter den här perioden än.");
  });

  it("visar saldo över tid som linje med siffrorna som text och säger att det är uträknat", async () => {
    const history = [
      { period: "2026-09", balance_minor: 4000000 },
      { period: "2026-10", balance_minor: 4500000 },
      { period: "2026-11", balance_minor: 4831240 },
    ];
    api({ overview: () => [200, overview({ cards, balance_history: history })] });
    await open();
    expect(document.querySelector("polyline")?.getAttribute("points")).toBeTruthy();
    expect(text()).toContain("Uträknat bakåt från dagens bokförda saldo");
    expect(text()).toContain(`${formatSek(4000000)} i september 2026 till ${formatSek(4831240)} nu`);
  });

  it("visar inga kort som saknar underlag från API:t, och en tom historik säger det", async () => {
    api({ overview: () => [200, overview({ cards })] });
    await open();
    expect(headings()).not.toContain("Utgifter per kategori");
    expect(headings()).not.toContain("Saldo över tid");
    cleanup();
    api({ overview: () => [200, overview({ cards, balance_history: [] })] });
    await open();
    expect(text()).toContain("Saldot över tid saknas än.");
  });

  it("de nya korten finns i Anpassa", async () => {
    api();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Anpassa" }));
    const names = within(screen.getByRole("list", { name: "Kort" })).getAllByRole("switch").map((s) => s.textContent);
    expect(names).toEqual([
      "Kvar att spendera",
      "Utgifter per kategori",
      "Saldo över tid",
      "Jämfört med förra perioden",
      "Kommande dragningar",
      "Största utgifterna",
      "Buffert",
      "Trend in och ut",
    ]);
  });
});

describe("kort från insikterna och bufferten (KK-24, KK-55-A, KK-61-B)", () => {
  const all = ["comparison", "upcoming", "largest", "buffer"].map((id) => card(id));
  const insights = {
    anomalies: [
      { category_id: "mat", actual_minor: 400000, baseline_minor: 250000, diff_minor: 150000, pct: 60 },
      { category_id: "ny", actual_minor: 90000, baseline_minor: 0, diff_minor: 90000, pct: null },
    ],
    upcoming: [{ name: "Netflix", interval: "monthly", amount_minor: 14900, next_expected: "2026-11-19", yearly_minor: 178800 }],
    largest: {
      expenses: [
        { id: "tx1", name: "Hyresvärden AB", amount_minor: 890000, category_id: "boende", split: false },
        { id: "tx2", name: "", amount_minor: 50000, category_id: null, split: true },
      ],
      categories: [{ category_id: "boende", amount_minor: 890000 }, { category_id: null, amount_minor: 50000 }],
    },
    buffer: {
      period: "2026-11",
      deposited_minor: 200000,
      withdrawn_minor: 150000,
      withdrawal_count: 1,
      trend: [
        { period: "2026-10", deposited_minor: 100000, withdrawn_minor: 0, withdrawal_count: 0 },
        { period: "2026-11", deposited_minor: 200000, withdrawn_minor: 150000, withdrawal_count: 1 },
      ],
    },
  };
  const withAll = () => api({ overview: () => [200, overview({ cards: all, ...insights })] });

  it("jämför perioden med förra i kronor och procent, och visar kategorierna som ökat mest", async () => {
    withAll();
    await open();
    await settle();
    const rows = within(screen.getByRole("list", { name: "Jämfört med förra perioden" })).getAllByRole("listitem");
    // Trenden i fixturen: förra 33 000 in och 29 000 ut, nu 41 250 in och 23 418 ut.
    expect(rows[0]?.textContent).toContain(`+${formatSek(825000)} (+25 %) mot förra`);
    expect(rows[1]?.textContent).toContain(`${formatSek(-558200)} (−19 %) mot förra`);
    const increased = within(screen.getByRole("list", { name: "Kategorier som ökat mest" })).getAllByRole("listitem");
    expect(increased[0]?.textContent).toContain("Mat");
    expect(increased[0]?.textContent).toContain(`+60 %, +${formatSek(150000)}`);
    expect(increased[1]?.textContent).toContain(`Ny, +${formatSek(90000)}`);
    expect(within(increased[0] as HTMLElement).getByRole("link").getAttribute("href")).toBe("/transaktioner?kategori=mat");
  });

  it("säger när ingen kategori avviker", async () => {
    api({ overview: () => [200, overview({ cards: all, ...insights, anomalies: [] })] });
    await open();
    expect(text()).toContain("Ingen kategori ligger mer än 30 % och 500 kr över snittet");
  });

  it("jämförelsen kräver två perioder", async () => {
    api({ overview: () => [200, overview({ cards: all, ...insights, trend: [{ period: "2026-11", income_minor: 1, expense_minor: 1, net_minor: 0 }] })] });
    await open();
    expect(headings()).not.toContain("Jämfört med förra perioden");
  });

  it("listar kommande dragningar med nästa datum och årskostnad, och säger när inga väntas", async () => {
    withAll();
    await open();
    const rows = within(screen.getByRole("list", { name: "Kommande dragningar" })).getAllByRole("listitem");
    expect(rows[0]?.textContent).toContain("Netflix");
    expect(rows[0]?.textContent).toContain("Månadsvis · nästa ≈ 19 nov. 2026");
    expect(rows[0]?.textContent).toContain(`${formatSek(178800)} per år`);
    expect(text()).toContain(`Ungefär ${formatSek(14900)} de närmaste 30 dagarna.`);
    cleanup();
    api({ overview: () => [200, overview({ cards: all, ...insights, upcoming: [] })] });
    await open();
    expect(text()).toContain("Inga återkommande dragningar väntas de närmaste 30 dagarna.");
  });

  it("visar de största utgifterna med länk till transaktionen och de största kategorierna", async () => {
    withAll();
    await open();
    const expenses = within(screen.getByRole("list", { name: "Största utgifter" })).getAllByRole("listitem");
    expect(within(expenses[0] as HTMLElement).getByRole("link").getAttribute("href")).toBe("/transaktioner/tx1");
    expect(expenses[1]?.textContent).toContain("Okänd mottagare");
    expect(expenses[1]?.textContent).toContain("Uppdelad, mest Okategoriserat");
    const top = within(screen.getByRole("list", { name: "Största kategorier" })).getAllByRole("listitem");
    expect(top).toHaveLength(2);
    cleanup();
    api({ overview: () => [200, overview({ cards: all, ...insights, largest: { expenses: [], categories: [] } })] });
    await open();
    expect(text()).toContain("Inga utgifter den här perioden än.");
  });

  it("visar bufferten: insatt, uttaget, antal uttag och insatt per period (KK-55-A)", async () => {
    withAll();
    await open();
    const rows = within(screen.getByRole("list", { name: "Buffert den här perioden" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([`Insatt${formatSek(200000)}`, `Uttaget1 uttag${formatSek(150000)}`]);
    expect(screen.getByRole("img", { name: "Insatt på bufferten per period" })).toBeTruthy();
  });

  it("visar inte bufferten utan buffertkonto, eller korten utan underlag", async () => {
    const accounts = [{ id: "a", name: "Vardag", bank: null, role: "spending", balance_minor: 1, booked_minor: 1, available_minor: 1 }];
    api({ overview: () => [200, overview({ cards: all, ...insights, accounts })] });
    await open();
    expect(headings()).not.toContain("Buffert");
    cleanup();
    api({ overview: () => [200, overview({ cards: all })] });
    await open();
    for (const title of ["Jämfört med förra perioden", "Kommande dragningar", "Största utgifterna", "Buffert"]) expect(headings()).not.toContain(title);
  });
});

describe("skillnad mot förra perioden", () => {
  it("anger kronor och procent med riktigt minustecken, och utelämnar procent när förra var noll", () => {
    expect(difference(125, 100)).toBe(`+${formatSek(25)} (+25 %)`);
    expect(difference(75, 100)).toBe(`${formatSek(-25)} (−25 %)`);
    expect(difference(100, 100)).toBe(`${formatSek(0)} (0 %)`);
    expect(difference(50, 0)).toBe(`+${formatSek(50)}`);
    // Procent räknas mot beloppets storlek även när förra var negativ.
    expect(difference(-50, -100)).toBe(`+${formatSek(50)} (+50 %)`);
  });
});

describe("egna kommande poster på översikten (KK-57-C, KK-57-E)", () => {
  const upcomingCards = [card("upcoming")];
  const UPCOMING = [
    { name: "Hyra", interval: "once", amount_minor: 120000, next_expected: "2026-11-10", yearly_minor: 0, planned: true, overdue: true },
    { name: "Netflix", interval: "monthly", amount_minor: 14900, next_expected: "2026-11-19", yearly_minor: 178800, planned: false, overdue: false },
    { name: "Tandläkare", interval: "once", amount_minor: 50000, next_expected: "2026-11-25", yearly_minor: 0, planned: true, overdue: false },
  ];

  it("märker egna poster Planerad och Försenad i Kommande dragningar, och en återkommande dragning har sin vanliga rad", async () => {
    api({ overview: () => [200, overview({ cards: upcomingCards, upcoming: UPCOMING })] });
    await open();
    const rows = within(screen.getByRole("list", { name: "Kommande dragningar" })).getAllByRole("listitem");
    const chips = (li: HTMLElement | undefined) => [...(li?.querySelectorAll(".ui-chip") ?? [])].map((c) => c.textContent);
    expect(chips(rows[0])).toEqual(["Planerad", "Försenad"]);
    expect(chips(rows[1])).toEqual([]);
    expect(rows[1]?.textContent).toContain(`Månadsvis · nästa ≈ 19 nov. 2026 · ${formatSek(178800)} per år`);
    expect(chips(rows[2])).toEqual(["Planerad"]);
    expect(rows[2]?.textContent).not.toContain("per år");
  });

  it("saldot Med preliminära säger hur mycket av skillnaden som är planerat", async () => {
    const accounts = [{ id: "acc_1", name: "Vardag", bank: "Skandia", role: "spending", balance_minor: 100000, booked_minor: 100000, available_minor: 100000 - 20000 - 120000, planned_minor: -120000 }];
    api({ overview: () => [200, overview({ accounts })] });
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Med preliminära" }));
    expect(text()).toContain(`${formatSek(-140000)} preliminärt, varav planerat ${formatSek(-120000)}`);
    cleanup();
    window.localStorage.setItem("kronkoll.balance", "available");
    api({ overview: () => [200, overview({ accounts: [{ ...accounts[0], available_minor: 100000 - 20000, planned_minor: 0 }] })] });
    await open();
    expect(text()).toContain(`${formatSek(-20000)} preliminärt`);
    expect(text()).not.toContain("varav planerat");
  });

  it("Gör till kommande post öppnar arket med dragningens text, belopp och datum, och sparar posten (KK-57-E)", async () => {
    const calls = api({ overview: () => [200, overview({ cards: upcomingCards, upcoming: UPCOMING })] });
    await open();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Gör Netflix till kommande post" }));
    await settle();
    const sheet = screen.getByRole("dialog", { name: "Ny kommande post" });
    expect(within(sheet).getByRole<HTMLInputElement>("textbox", { name: "Text (valfritt)" }).value).toBe("Netflix");
    expect(within(sheet).getByLabelText<HTMLInputElement>("Belopp").value).toBe("149");
    expect(within(sheet).getByLabelText<HTMLInputElement>("Datum").value).toBe("2026-11-19");
    expect(within(sheet).getByRole("radio", { name: "Utgift" }).getAttribute("aria-checked")).toBe("true");
    const before = calls.filter((c) => c.path === "/api/overview").length;
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Spara" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.path).toMatch(/^\/api\/planned\//u);
    expect(put?.body).toEqual({ account_id: "acc_1", date: "2026-11-19", amount_minor: -14900, category_id: null, text: "Netflix" });
    // Översikten hämtas om, så att posten syns som Planerad.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls.filter((c) => c.path === "/api/overview").length).toBe(before + 1);
  });

  it("egna poster har ingen knapp Gör till kommande post, och en tom lista säger det", async () => {
    api({ overview: () => [200, overview({ cards: upcomingCards, upcoming: UPCOMING })] });
    await open();
    expect(screen.getAllByRole("button", { name: /till kommande post/u })).toHaveLength(1);
    cleanup();
    api({ overview: () => [200, overview({ cards: upcomingCards, upcoming: [] })] });
    await open();
    expect(text()).toContain("Inga återkommande dragningar väntas de närmaste 30 dagarna.");
  });
});
