// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { formatSek } from "@kronkoll/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { POLL_MS } from "../sync/SyncStatus.tsx";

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
    for (let i = 0; i < 3; i++) fireEvent.click(within(sheet).getByRole("button", { name: "Flytta Trend in och ut upp" }));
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
    fireEvent.dragStart(rows[3] as HTMLElement);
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
    expect(names).toEqual(["Kvar att spendera", "Utgifter per kategori", "Saldo över tid", "Trend in och ut"]);
  });
});
