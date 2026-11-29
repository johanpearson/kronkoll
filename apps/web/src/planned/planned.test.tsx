// @vitest-environment jsdom
// Egna kommande poster i Transaktioner (KK-57): gruppen Preliminärt med Planerad och Försenad, frågan om en koppling, och arket där
// en post läggs till, ändras och tas bort.
import { formatSek } from "@kronkoll/domain";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const NOVEMBER = { key: "2026-11", start: "2026-11-01", end: "2026-11-30" };

/** Påhittade poster (KK-13) i API:ts form. */
const RENT = { id: "p1", account_id: "acc_1", date: "2026-11-28", amount_minor: -120000, category_id: "mat", text: "Hyra", overdue: true, suggestion: null };
const SALARY = { id: "p2", account_id: "acc_2", date: "2026-12-05", amount_minor: 3361000, category_id: null, text: "", overdue: false, suggestion: null };
const SUGGESTED = {
  ...RENT,
  id: "p3",
  text: "Gym",
  overdue: false,
  suggestion: { transaction_id: "t9", date: "2026-11-27", amount_minor: -29900, name: "GYM AB", category_id: null },
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function api(planned: unknown[], options: { putStatus?: number; deleteStatus?: number; answerStatus?: number; plannedStatus?: number } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "https://app.test");
      const json = (status: number, body: unknown) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }));
      const method = init?.method ?? "GET";
      calls.push({ method, path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      if (url.pathname === "/api/categories") return json(200, { items: [{ id: "mat", parent_id: null, name: "Mat", kind: "expense", archived: false }] });
      if (url.pathname === "/api/accounts") {
        return json(200, {
          items: [
            { id: "acc_1", name: "Vardag", role: "spending" },
            { id: "acc_2", name: "Lönekonto", role: "spending" },
            { id: "acc_x", name: "Utesluten", role: "excluded" },
          ],
        });
      }
      if (url.pathname === "/api/transactions/pending") return json(200, { items: [], total_minor: 0, count: 0 });
      if (url.pathname === "/api/planned" && method === "GET") return json(options.plannedStatus ?? 200, { items: planned });
      if (url.pathname.startsWith("/api/planned/") && method === "PUT") return json(options.putStatus ?? 201, {});
      if (url.pathname.startsWith("/api/planned/") && method === "DELETE") return json(options.deleteStatus ?? 204, {});
      if (url.pathname.startsWith("/api/planned/") && method === "POST") return json(options.answerStatus ?? 200, {});
      if (url.pathname === "/api/transactions") return json(200, { period: NOVEMBER, items: [], next_cursor: null });
      return json(404, { error: "not_found" });
    }),
  );
  return calls;
}

async function open() {
  window.history.replaceState(null, "", "/transaktioner");
  await act(async () => {
    render(<App />);
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
const group = () => screen.getByRole("region", { name: "Preliminärt" });
const rows = () => within(group()).getAllByRole("listitem");
const toast = () => document.querySelector(".ui-toasts")?.textContent ?? "";
const flat = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s/gu, " ");
const sek = (minor: number) => formatSek(minor).replace(/\s/gu, " ");

describe("kommande poster i Preliminärt (KK-57-B)", () => {
  it("visas i gruppen Preliminärt märkta Planerad, och Försenad när datumet har passerat, med summan", async () => {
    api([RENT, SALARY]);
    await open();
    const [rent, salary] = rows();
    expect(flat(rent)).toContain("Hyra");
    expect(flat(rent)).toContain("Planerad");
    expect(flat(rent)).toContain("Försenad");
    expect(flat(rent)).toContain("Vardag");
    expect(flat(rent)).toContain("Mat");
    expect(flat(rent)).toContain(sek(-120000));
    // En post utan text heter Planerad post, och en inkomst har ett plus.
    expect(flat(salary)).toContain("Planerad post");
    expect(flat(salary)).not.toContain("Försenad");
    expect(flat(salary)).toContain(`+${sek(3361000)}`);
    expect(flat(group().querySelector("h2"))).toContain(`2 · ${sek(3361000 - 120000)}`);
  });

  it("utan egna poster är gruppen borta, och en post som inte går att hämta lämnar listan som den var", async () => {
    api([]);
    await open();
    expect(screen.queryByRole("region", { name: "Preliminärt" })).toBeNull();
    cleanup();
    api([RENT], { plannedStatus: 503 });
    await open();
    expect(screen.queryByRole("region", { name: "Preliminärt" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("en post som banken redan visar ingår inte i summan, och frågan om koppling visas under raden", async () => {
    api([RENT, SUGGESTED]);
    await open();
    expect(flat(group().querySelector("h2"))).toContain(`2 · ${sek(-120000)}`);
    const ask = within(group()).getByRole("group", { name: "Förslag för Gym" });
    expect(flat(ask)).toContain(`Liknar GYM AB den`);
    expect(flat(ask)).toContain(sek(-29900));
  });

  it("Koppla svarar ja och hämtar om listan, utan att något kopplas av sig självt (KK-57-D)", async () => {
    const calls = api([SUGGESTED]);
    await open();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await act(async () => {
      fireEvent.click(within(screen.getByRole("group", { name: "Förslag för Gym" })).getByRole("button", { name: "Koppla" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(calls.find((c) => c.method === "POST")).toEqual({ method: "POST", path: "/api/planned/p3/link", body: { transaction_id: "t9" } });
    expect(toast()).toContain("Posten är kopplad till transaktionen och borttagen.");
    expect(calls.filter((c) => c.method === "GET" && c.path === "/api/planned")).toHaveLength(2);
  });

  it("Nej svarar nej, och ett fel står i en notis", async () => {
    const calls = api([SUGGESTED]);
    await open();
    await act(async () => {
      fireEvent.click(within(screen.getByRole("group", { name: "Förslag för Gym" })).getByRole("button", { name: "Nej" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(calls.find((c) => c.method === "POST")?.path).toBe("/api/planned/p3/decline");
    expect(toast()).toContain("Okej, den frågan kommer inte igen.");
    cleanup();
    api([SUGGESTED], { answerStatus: 409 });
    await open();
    await act(async () => {
      fireEvent.click(within(screen.getByRole("group", { name: "Förslag för Gym" })).getByRole("button", { name: "Koppla" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(toast()).toContain("Det gick inte att svara. Försök igen.");
  });
});

describe("lägga till, ändra och ta bort en kommande post (KK-57-A)", () => {
  const field = (label: string) => within(screen.getByRole("dialog")).getByLabelText(label);

  async function add() {
    fireEvent.click(screen.getByRole("button", { name: "Lägg till kommande post" }));
    await settle();
  }

  it("sparar en utgift med belopp, datum, konto, kategori och text, och hämtar om listan", async () => {
    const calls = api([]);
    await open();
    await add();
    // Bara konton som räknas med går att välja.
    expect([...(field("Konto") as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["Vardag", "Lönekonto"]);
    fireEvent.change(field("Belopp"), { target: { value: "1 200,50" } });
    fireEvent.change(field("Datum"), { target: { value: "2026-11-28" } });
    fireEvent.change(field("Konto"), { target: { value: "acc_2" } });
    fireEvent.change(field("Kategori (valfritt)"), { target: { value: "mat" } });
    fireEvent.change(field("Text (valfritt)"), { target: { value: "  Hyra  " } });
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Spara" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.path).toMatch(/^\/api\/planned\/[0-9a-f-]{36}$/u);
    expect(put?.body).toEqual({ account_id: "acc_2", date: "2026-11-28", amount_minor: -120050, category_id: "mat", text: "Hyra" });
    expect(toast()).toContain("Den kommande posten är sparad.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls.filter((c) => c.method === "GET" && c.path === "/api/planned")).toHaveLength(2);
  });

  it("en inkomst sparas med positivt belopp, och en tom kategori blir ingen kategori", async () => {
    const calls = api([]);
    await open();
    await add();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("radio", { name: "Inkomst" }));
    fireEvent.change(field("Belopp"), { target: { value: "33610" } });
    fireEvent.change(field("Datum"), { target: { value: "2026-12-05" } });
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Spara" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ account_id: "acc_1", date: "2026-12-05", amount_minor: 3361000, category_id: null, text: "" });
  });

  it("säger vad som är fel och sparar ingenting: belopp, datum, konto och ett fel från servern", async () => {
    const calls = api([], { putStatus: 503 });
    await open();
    await add();
    const save = () =>
      act(async () => {
        fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Spara" }));
        for (let i = 0; i < 6; i++) await Promise.resolve();
      });
    await save();
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Skriv ett belopp i kronor, till exempel 1 250,50.");
    fireEvent.change(field("Belopp"), { target: { value: "100" } });
    fireEvent.change(field("Datum"), { target: { value: "" } });
    await save();
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Välj ett datum.");
    fireEvent.change(field("Datum"), { target: { value: "2026-11-28" } });
    await save();
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Det gick inte att spara posten. Försök igen.");
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });

  it("utan konton att välja går det inte att spara", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "https://app.test");
        const body = url.pathname === "/api/transactions" ? { period: NOVEMBER, items: [], next_cursor: null } : url.pathname === "/api/transactions/pending" ? { items: [], total_minor: 0, count: 0 } : { items: [] };
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      }),
    );
    await open();
    await add();
    fireEvent.change(field("Belopp"), { target: { value: "100" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Spara" }));
    await settle();
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Välj ett konto.");
  });

  it("ett tryck på en post öppnar den med sina värden, och sparar under samma id", async () => {
    const calls = api([RENT]);
    await open();
    fireEvent.click(within(group()).getByRole("button", { name: /Hyra/u }));
    await settle();
    expect(screen.getByRole("dialog", { name: "Ändra kommande post" })).toBeTruthy();
    expect((field("Belopp") as HTMLInputElement).value).toBe("1200");
    expect((field("Konto") as HTMLSelectElement).value).toBe("acc_1");
    expect((field("Text (valfritt)") as HTMLInputElement).value).toBe("Hyra");
    expect(within(screen.getByRole("dialog")).getByRole("radio", { name: "Utgift" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.change(field("Belopp"), { target: { value: "1300" } });
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Spara" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(calls.find((c) => c.method === "PUT")).toMatchObject({ path: "/api/planned/p1", body: { amount_minor: -130000 } });
  });

  it("en post går att ta bort, och ett fel står i arket", async () => {
    const calls = api([SALARY]);
    await open();
    fireEvent.click(within(group()).getByRole("button", { name: /Planerad post/u }));
    await settle();
    expect(within(screen.getByRole("dialog")).getByRole("radio", { name: "Inkomst" }).getAttribute("aria-checked")).toBe("true");
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Ta bort" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(calls.find((c) => c.method === "DELETE")?.path).toBe("/api/planned/p2");
    expect(toast()).toContain("Den kommande posten är borttagen.");
    cleanup();
    api([SALARY], { deleteStatus: 500 });
    await open();
    fireEvent.click(within(group()).getByRole("button", { name: /Planerad post/u }));
    await settle();
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Ta bort" }));
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Det gick inte att ta bort posten. Försök igen.");
  });

  it("en ny post har inte Ta bort", async () => {
    api([]);
    await open();
    await add();
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "Ta bort" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Ny kommande post" })).toBeTruthy();
  });
});
