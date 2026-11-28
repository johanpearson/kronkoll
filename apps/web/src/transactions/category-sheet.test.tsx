// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";
import { recentCategoryIds } from "./CategorySheet.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const NOVEMBER = { key: "2026-11", start: "2026-11-01", end: "2026-11-30" };
const CATEGORIES = {
  items: [
    { id: "mat", parent_id: null, name: "Mat", kind: "expense", archived: false },
    { id: "mat-livsmedel", parent_id: "mat", name: "Livsmedel", kind: "expense", archived: false },
    { id: "hushall", parent_id: null, name: "Hushåll", kind: "expense", archived: false, position: 0 },
    { id: "hushall-forbrukning", parent_id: "hushall", name: "Förbrukning", kind: "expense", archived: false },
    { id: "gammal", parent_id: null, name: "Gammal", kind: "expense", archived: true },
  ],
};

/** Påhittade transaktioner (KK-13) i API:ts form. */
const tx = (overrides: Record<string, unknown>) => ({
  id: "t1",
  account_id: "acc_1",
  status: "booked",
  transaction_date: "2026-11-01",
  booking_date: "2026-11-01",
  amount_minor: -41250,
  counterparty: "ICA Nära Sofo",
  description: "",
  category_id: null,
  category_source: "none",
  is_internal_transfer: false,
  split: false,
  ...overrides,
});

type Call = { method: string; path: string; body: unknown; csrf: string | null };

/** Ett API som svarar per metod och sökväg och minns alla anrop. */
function api(answers: { patch?: [number, unknown]; items?: unknown[] } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "https://app.test");
      const method = init?.method ?? "GET";
      calls.push({ method, path: url.pathname, body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null, csrf: new Headers(init?.headers).get("x-kronkoll") });
      const respond = ([status, body]: [number, unknown]) => Promise.resolve(new Response(JSON.stringify(body), { status }));
      if (url.pathname === "/api/categories") return respond([200, CATEGORIES]);
      if (url.pathname === "/api/transactions/pending") return respond([200, { items: [], total_minor: 0, count: 0 }]);
      if (method === "PATCH") return respond(answers.patch ?? [200, {}]);
      return respond([200, { period: NOVEMBER, items: answers.items ?? [tx({})], next_cursor: null }]);
    }),
  );
  return calls;
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function openSheet() {
  window.history.replaceState(null, "", "/transaktioner");
  await act(async () => {
    render(<App />);
    await Promise.resolve();
  });
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Ändra kategori för ICA Nära Sofo" }));
}

const choose = (label: string) => fireEvent.click(screen.getByRole("radio", { name: label }));
const save = () => fireEvent.click(screen.getByRole("button", { name: "Spara" }));
const learn = () => fireEvent.click(screen.getByRole("switch", { name: "Gör alltid så för ICA Nära Sofo" }));
const saved = (applied: number): [number, unknown] => [200, { transaction: { id: "t1", category_id: "hushall-forbrukning", category_source: "manual" }, rule: { id: "r-1" }, applied, retroactive_candidates: 0, protected_manual: 0 }];

describe("byta kategori i ett ark (#253, KK-18-B, KK-18-C)", () => {
  it("visar kategorierna i användarens ordning, med huvudkategori och utan arkiverade", async () => {
    api();
    await openSheet();
    const group = screen.getByRole("radiogroup", { name: "Kategorier" });
    // Hushåll har plats 0 och kommer före Mat, som saknar plats. Underkategorierna följer sin huvudkategori.
    expect(within(group).getAllByRole("radio").map((r) => r.closest("label")?.textContent)).toEqual(["Hushåll", "Hushåll › Förbrukning", "Mat", "Mat › Livsmedel"]);
    expect(screen.getByRole("dialog", { name: "Kategori för ICA Nära Sofo" })).toBeDefined();
  });

  it("sökningen filtrerar kategorierna på text, oavsett versaler", async () => {
    api();
    await openSheet();
    fireEvent.change(screen.getByRole("searchbox", { name: "Sök kategori" }), { target: { value: "LIVS" } });
    expect(screen.getAllByRole("radio").map((r) => r.closest("label")?.textContent)).toEqual(["Mat › Livsmedel"]);
    fireEvent.change(screen.getByRole("searchbox", { name: "Sök kategori" }), { target: { value: "finns inte" } });
    expect(screen.getByText("Ingen kategori matchar.")).toBeDefined();
  });

  it("de senast använda kategorierna ligger överst, utan dubbletter", async () => {
    api({ items: [tx({ id: "a", counterparty: "A", category_id: "mat-livsmedel" }), tx({ id: "b", counterparty: "B", category_id: "mat-livsmedel" }), tx({ id: "c", counterparty: "C", category_id: "hushall" }), tx({ id: "t1", counterparty: "ICA Nära Sofo", category_id: "mat" })] });
    await openSheet();
    expect(screen.getByRole("heading", { name: "Senast använda" })).toBeDefined();
    const recent = screen.getByRole("heading", { name: "Senast använda" }).nextElementSibling as HTMLElement;
    // Transaktionens egen kategori räknas inte som senast använd.
    expect([...recent.querySelectorAll("label")].map((l) => l.textContent)).toEqual(["Mat › Livsmedel", "Hushåll"]);
  });

  it("sparar en manuell kategori med CSRF-header och visar den nya kategorin i listan", async () => {
    const calls = api({ patch: [200, {}] });
    await openSheet();
    choose("Hushåll › Förbrukning");
    save();
    await settle();
    expect(calls.find((c) => c.method === "PATCH")).toEqual({ method: "PATCH", path: "/api/transactions/t1", body: { category_id: "hushall-forbrukning", learn_rule: false }, csrf: "1" });
    expect(screen.getByText("ICA Nära Sofo").closest("li")?.textContent).toContain("Hushåll › Förbrukning");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Gör alltid så berättar hur många tidigare transaktioner som fick kategorin, utan att fråga (KK-58-A)", async () => {
    const calls = api({ patch: saved(4) });
    await openSheet();
    choose("Hushåll › Förbrukning");
    learn();
    save();
    await settle();
    // Hela namnet är förvalt.
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ category_id: "hushall-forbrukning", learn_rule: true, rule_pattern: "ICA NÄRA SOFO" });
    expect(screen.getByRole("status").textContent).toContain("4 transaktioner fick den nya kategorin.");
    expect(calls.some((c) => c.path.endsWith("/apply"))).toBe(false);
  });

  it("med Gör alltid så går det att välja en kortare början av namnet, så att regeln gäller hela kedjan", async () => {
    const calls = api({ patch: saved(0) });
    await openSheet();
    expect(screen.queryByRole("radiogroup", { name: "Gäller" })).toBeNull();
    choose("Mat › Livsmedel");
    learn();
    const prefix = screen.getByRole<HTMLSelectElement>("combobox", { name: "Börjar med" });
    expect([...prefix.options].map((o) => o.textContent)).toEqual(["ICA NÄRA SOFO", "ICA NÄRA", "ICA"]);
    fireEvent.change(prefix, { target: { value: "ICA" } });
    save();
    await settle();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ category_id: "mat-livsmedel", learn_rule: true, rule_pattern: "ICA" });
  });

  it("med Gör alltid så går det att välja att namnet innehåller en text, oavsett versaler (KK-47)", async () => {
    const calls = api({ patch: saved(0) });
    await openSheet();
    choose("Mat › Livsmedel");
    learn();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Gäller" })).getByRole("radio", { name: "Innehåller" }));
    const text = screen.getByLabelText<HTMLInputElement>("Text");
    expect(text.value).toBe("ica");
    expect(screen.getByText("Versaler och gemener spelar ingen roll.")).toBeTruthy();
    fireEvent.change(text, { target: { value: "Nära" } });
    save();
    await settle();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ category_id: "mat-livsmedel", learn_rule: true, rule_contains: "Nära" });
  });

  it("en tom text går inte att spara, och servern kan neka en text som inte finns i transaktionen (KK-47)", async () => {
    api({ patch: [400, { error: "invalid_pattern" }] });
    await openSheet();
    choose("Mat › Livsmedel");
    learn();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Gäller" })).getByRole("radio", { name: "Innehåller" }));
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: " " } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Spara" }).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "amazon" } });
    save();
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("Skriv en text som finns i transaktionen.");
  });

  it("Spara går inte att trycka utan vald kategori, och Stäng lämnar arket utan att spara", async () => {
    const calls = api();
    await openSheet();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Spara" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("visar ett fel när kategorin inte går att spara, och listan är oförändrad", async () => {
    api({ patch: [503, { error: "unavailable" }] });
    await openSheet();
    choose("Hushåll › Förbrukning");
    save();
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("Det gick inte att spara kategorin. Försök igen.");
    expect(screen.getByText("ICA Nära Sofo").closest("li")?.textContent).toContain("Okategoriserad");
  });
});

describe("recentCategoryIds", () => {
  const options = ["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ id, label: id }));

  it("tar högst fem, hoppar över tomma, okända och dubbletter, och behåller ordningen", () => {
    expect(recentCategoryIds([null, "c", "x", "c", "a", "b", "d", "e", "f", "g"], options)).toEqual(["c", "a", "b", "d", "e"]);
  });

  it("ger inget när inget är kategoriserat", () => {
    expect(recentCategoryIds([null, null], options)).toEqual([]);
  });
});
