// @vitest-environment jsdom
// Diagrammet överst i Budget (KK-66): ring per huvudkategori för plan eller utfall, och en stapel per kategori som fylls till utfallet
// mot planen, med den preliminära delen och över-budget i text.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { formatSek } from "@kronkoll/domain";
import { afterEach, describe, expect, it } from "vitest";
import type { Budget, Group } from "../budget/budget-data.ts";
import type { Categories } from "../transactions/categories.ts";
import { BudgetChart } from "./BudgetChart.tsx";

afterEach(cleanup);

const CATEGORIES: Categories = {
  names: new Map([
    ["mat", "Mat"],
    ["boende", "Boende"],
    ["fritid", "Fritid"],
  ]),
  options: [],
  budgetable: [],
  parentOf: new Map([
    ["mat", null],
    ["boende", null],
    ["fritid", null],
  ]),
};

const group = (categoryId: string, budgetMinor: number | null, actualMinor: number, pendingMinor = 0): Group => ({
  categoryId,
  budgetMinor,
  actualMinor,
  pendingMinor,
  remainingMinor: budgetMinor === null ? null : budgetMinor - actualMinor,
  percent: budgetMinor === null || budgetMinor === 0 ? null : Math.round((actualMinor * 100) / budgetMinor),
  over: budgetMinor !== null && actualMinor > budgetMinor,
  subcategories: [],
});

function budget(groups: Group[], extra: Partial<Budget> = {}): Budget {
  return {
    period: { key: "2026-11", start: "2026-11-01", end: "2026-11-30" },
    lines: [],
    groups,
    uncategorizedMinor: 0,
    uncategorizedPendingMinor: 0,
    totalBudgetMinor: groups.reduce((s, g) => s + (g.budgetMinor ?? 0), 0),
    totalActualMinor: groups.reduce((s, g) => s + g.actualMinor, 0),
    excludedInternalMinor: 0,
    ...extra,
  };
}

const sek = (minor: number) => formatSek(minor).replace(/\s/gu, " ");
const flat = (el: Element | null) => (el?.textContent ?? "").replace(/\s/gu, " ");
const WITH_PLAN = budget([group("boende", 900000, 900000), group("mat", 600000, 700000, 41250), group("fritid", 100000, 30000)]);

describe("diagrammet i Budget (KK-66)", () => {
  it("börjar med planen: ringen fördelar budgeten och mitten visar summan (KK-66-A)", () => {
    render(<BudgetChart budget={WITH_PLAN} categories={CATEGORIES} />);
    expect(screen.getByRole("radio", { name: "Plan" }).getAttribute("aria-checked")).toBe("true");
    const chart = screen.getByRole("img", { name: "Budgeten per huvudkategori" });
    expect([...chart.querySelectorAll(".ui-donut-segment")].map((s) => s.getAttribute("class"))).toEqual([
      "ui-donut-segment cat-blue",
      "ui-donut-segment cat-green",
      "ui-donut-segment cat-olive",
    ]);
    expect(flat(document.querySelector(".ui-donut-center"))).toContain(`${sek(1600000)}planerat`);
  });

  it("Utfall byter fördelningen och visar vad som är över mot planen i mitten", () => {
    render(<BudgetChart budget={WITH_PLAN} categories={CATEGORIES} />);
    fireEvent.click(screen.getByRole("radio", { name: "Utfall" }));
    expect(screen.getByRole("img", { name: "Utfallet per huvudkategori" })).toBeTruthy();
    // Utfall 16 300 kr mot plan 16 000 kr.
    expect(flat(document.querySelector(".ui-donut-center"))).toContain(`${sek(1630000)}över med ${sek(30000)}`);
    expect(document.querySelector(".ui-donut-center .ui-over")?.textContent).toContain("över med");
  });

  it("varje kategori har en länk till sina transaktioner, med stapel, preliminär del och över-text (KK-66-B, C, D)", () => {
    render(<BudgetChart budget={WITH_PLAN} categories={CATEGORIES} />);
    const rows = within(screen.getByRole("list", { name: "Budget per kategori" })).getAllByRole("listitem");
    expect(rows.map((r) => within(r).getByRole("link").getAttribute("href"))).toEqual([
      "/transaktioner?period=2026-11&kategori=boende",
      "/transaktioner?period=2026-11&kategori=mat",
      "/transaktioner?period=2026-11&kategori=fritid",
    ]);
    const mat = rows[1] as HTMLElement;
    expect(flat(mat)).toContain(`Utfall ${sek(700000)} (varav preliminärt ${sek(41250)}) · över med ${sek(100000)} · 117 %`);
    expect(mat.querySelector(".ui-meter")?.className).toContain("ui-meter-over");
    expect(mat.querySelector(".ui-meter-pending")).toBeTruthy();
    expect(flat(mat.querySelector(".ui-over"))).toBe(`över med ${sek(100000)}`);
    // Utan över eller preliminärt: ingen över-text och ingen randig del.
    const fritid = rows[2] as HTMLElement;
    expect(flat(fritid)).toContain(`Utfall ${sek(30000)} · kvar ${sek(70000)} · 30 %`);
    expect(fritid.querySelector(".ui-meter-pending")).toBeNull();
    expect(fritid.querySelector(".ui-meter")?.className).toBe("ui-meter");
    // Värdet till höger följer valet.
    expect(flat(fritid.querySelector(".ui-budget-head"))).toContain(sek(100000));
    fireEvent.click(screen.getByRole("radio", { name: "Utfall" }));
    expect(flat(within(screen.getByRole("list", { name: "Budget per kategori" })).getAllByRole("listitem")[0]?.querySelector(".ui-budget-head") ?? null)).toContain(sek(900000));
  });

  it("utan budget visar diagrammet utfallet, Plan är avstängd och det står i text (KK-66-E)", () => {
    render(<BudgetChart budget={budget([group("mat", null, 250000), group("fritid", null, 50000)], { uncategorizedMinor: 10000 })} categories={CATEGORIES} />);
    expect(screen.getByRole("radio", { name: "Plan" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("radio", { name: "Utfall" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Ingen budget för perioden")).toBeTruthy();
    expect(flat(document.querySelector(".ui-donut-center"))).toContain(`${sek(300000)}utgifter`);
    const rows = within(screen.getByRole("list", { name: "Budget per kategori" })).getAllByRole("listitem");
    expect(flat(rows[0] ?? null)).toContain("ingen budget");
    expect(rows[0]?.querySelector(".ui-meter")).toBeNull();
    // Okategoriserat är en egen grå del av utfallet.
    expect(screen.getByRole("img", { name: "Utfallet per huvudkategori" }).querySelector(".cat-grey.ui-donut-segment")).toBeTruthy();
  });

  it("har en textsammanfattning för skärmläsare och ett okänt kategorinamn blir Kategori (KK-66-F)", () => {
    render(<BudgetChart budget={budget([group("okand", 1000, 500)])} categories={CATEGORIES} />);
    const values = screen.getByRole("list", { name: "Budgeten per huvudkategori" });
    expect(flat(values)).toContain(`Kategori: ${sek(1000)}`);
  });
});
