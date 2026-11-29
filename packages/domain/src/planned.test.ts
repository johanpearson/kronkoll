import { describe, expect, it } from "vitest";
import { isOverdue, plannedByAccount, plannedMatches, suggestLinks, validatePlanned, type BankCandidate, type PlannedItem } from "./planned.ts";

const item = (over: Partial<PlannedItem> = {}): PlannedItem => ({
  id: "p1",
  accountId: "a1",
  date: "2026-11-28",
  amountMinor: -120000,
  categoryId: "boende-hyra",
  text: "Hyra",
  declinedIds: [],
  ...over,
});

const bank = (over: Partial<BankCandidate> = {}): BankCandidate => ({
  id: "t1",
  accountId: "a1",
  date: "2026-11-28",
  amountMinor: -120000,
  categoryId: "boende-hyra",
  counterpartyNorm: "HYRESVARDEN AB",
  description: "",
  ...over,
});

describe("liknar en banktransaktion en planerad post? (KK-57-D)", () => {
  it("samma konto, samma tecken, belopp inom ±10 %, inom ±5 dagar och samma kategori", () => {
    expect(plannedMatches(item(), bank())).toBe(true);
    expect(plannedMatches(item(), bank({ amountMinor: -132000, date: "2026-12-03" }))).toBe(true);
    expect(plannedMatches(item(), bank({ amountMinor: -108000, date: "2026-11-23" }))).toBe(true);
  });

  it("avvisar annat konto, annat tecken, för stor skillnad i belopp och för långt avstånd", () => {
    expect(plannedMatches(item(), bank({ accountId: "a2" }))).toBe(false);
    expect(plannedMatches(item(), bank({ amountMinor: 120000 }))).toBe(false);
    expect(plannedMatches(item(), bank({ amountMinor: -132001 }))).toBe(false);
    expect(plannedMatches(item(), bank({ amountMinor: -107999 }))).toBe(false);
    expect(plannedMatches(item(), bank({ date: "2026-12-04" }))).toBe(false);
    expect(plannedMatches(item(), bank({ date: "2026-11-22" }))).toBe(false);
  });

  it("kräver samma kategori eller att texterna hör ihop, och bryr sig inte om versaler eller mellanslag", () => {
    expect(plannedMatches(item({ categoryId: null, text: "hyresvärden" }), bank({ categoryId: "mat" }))).toBe(true);
    expect(plannedMatches(item({ categoryId: null, text: "hyra" }), bank({ categoryId: null, counterpartyNorm: "X", description: "Hyra  november" }))).toBe(true);
    // Extra mellanslag runt och mellan orden spelar ingen roll.
    expect(plannedMatches(item({ categoryId: null, text: "  Hyra   nov " }), bank({ categoryId: null, counterpartyNorm: "X", description: "hyra nov 2026" }))).toBe(true);
    expect(plannedMatches(item({ categoryId: "mat", text: "" }), bank({ categoryId: "boende-hyra" }))).toBe(false);
    expect(plannedMatches(item({ categoryId: null, text: "" }), bank({ categoryId: null }))).toBe(false);
    expect(plannedMatches(item({ categoryId: "mat", text: "Pizza" }), bank({ categoryId: "boende" }))).toBe(false);
  });

  it("en kategori som saknas på båda sidor räknas inte som samma kategori", () => {
    expect(plannedMatches(item({ categoryId: null, text: "" }), bank({ categoryId: null }))).toBe(false);
  });

  it("en transaktion som användaren redan sagt nej till föreslås inte igen", () => {
    expect(plannedMatches(item({ declinedIds: ["t1"] }), bank())).toBe(false);
  });
});

describe("förslag på kopplingar", () => {
  it("föreslår den närmaste transaktionen, och en transaktion hör bara till en post", () => {
    const items = [item({ id: "p1", date: "2026-11-28" }), item({ id: "p2", date: "2026-11-29" })];
    const candidates = [bank({ id: "far", date: "2026-12-02" }), bank({ id: "near", date: "2026-11-28" })];
    const result = suggestLinks(items, candidates);
    // p1 går först och tar den närmaste. p2 får den som är kvar.
    expect([...result]).toEqual([
      ["p1", "near"],
      ["p2", "far"],
    ]);
  });

  it("vid lika avstånd vinner det närmaste beloppet, sedan lägst id, och ingen träff ger inget förslag", () => {
    const items = [item()];
    const result = suggestLinks(items, [bank({ id: "a", amountMinor: -125000 }), bank({ id: "z", amountMinor: -121000 })]);
    // Närmast i belopp vinner över lägre id.
    expect(result.get("p1")).toBe("z");
    expect(suggestLinks(items, [bank({ id: "z" }), bank({ id: "y" })]).get("p1")).toBe("y");
    expect(suggestLinks(items, []).size).toBe(0);
    expect(suggestLinks([], [bank()]).size).toBe(0);
  });

  it("två poster samma dag får transaktionerna i id-ordning", () => {
    const result = suggestLinks([item({ id: "b" }), item({ id: "a" })], [bank({ id: "t" })]);
    expect([...result]).toEqual([["a", "t"]]);
  });

  it("ordningen på indata ändrar inte resultatet", () => {
    const items = [item({ id: "p2", date: "2026-11-29" }), item({ id: "p1" })];
    const candidates = [bank({ id: "far", date: "2026-12-02" }), bank({ id: "near" })];
    expect([...suggestLinks(items, candidates)].sort()).toEqual([...suggestLinks([...items].reverse(), [...candidates].reverse())].sort());
  });
});

describe("försenad (KK-57-D)", () => {
  it("är en post vars datum har passerat", () => {
    expect(isOverdue(item({ date: "2026-11-28" }), "2026-11-29")).toBe(true);
    expect(isOverdue(item({ date: "2026-11-28" }), "2026-11-28")).toBe(false);
    expect(isOverdue(item({ date: "2026-11-28" }), "2026-11-01")).toBe(false);
  });
});

describe("en planerad post kontrolleras (KK-57-A)", () => {
  const ok = { id: "p1", accountId: "a1", date: "2026-11-28", amountMinor: -50000, categoryId: null, text: "  Räkning  " };
  it("rensar texten och ger tom deklinerad lista", () => {
    expect(validatePlanned(ok)).toEqual({ ...ok, text: "Räkning", declinedIds: [] });
  });

  it.each([
    ["inget belopp", { amountMinor: 0 }, "Beloppet måste vara större än noll och rimligt"],
    ["ett belopp i ören med decimaler", { amountMinor: 10.5 }, "Belopp måste vara ett heltal i öre"],
    ["ett för stort belopp", { amountMinor: 10 ** 11 + 1 }, "Beloppet måste vara större än noll och rimligt"],
    ["ett för stort negativt belopp", { amountMinor: -(10 ** 11) - 1 }, "Beloppet måste vara större än noll och rimligt"],
    ["ett ogiltigt datum", { date: "2026-02-30" }, "Ogiltigt datum: 2026-02-30"],
    ["ett datum i fel form", { date: "28/11/2026" }, "Datumet ska vara ÅÅÅÅ-MM-DD"],
    ["ett konto utan id", { accountId: "" }, "Kontot saknas"],
    ["en för lång text", { text: "x".repeat(81) }, "Texten är för lång"],
  ])("avvisar %s", (_, change, message) => {
    expect(() => validatePlanned({ ...ok, ...change })).toThrow(message);
    expect(() => validatePlanned({ ...ok, ...change })).toThrow(RangeError);
  });

  it("tar emot gränsvärdena: högsta belopp åt båda håll och en text på exakt 80 tecken", () => {
    expect(validatePlanned({ ...ok, amountMinor: 10 ** 11 }).amountMinor).toBe(10 ** 11);
    expect(validatePlanned({ ...ok, amountMinor: -(10 ** 11) }).amountMinor).toBe(-(10 ** 11));
    expect(validatePlanned({ ...ok, text: "x".repeat(80) }).text).toHaveLength(80);
  });
});

describe("planerat i saldot (KK-57-C)", () => {
  it("summerar posterna per konto, in som plus och ut som minus", () => {
    const sums = plannedByAccount(
      [item({ id: "a", amountMinor: -120000 }), item({ id: "b", amountMinor: 3361000 }), item({ id: "c", accountId: "a2", amountMinor: -5000 })],
      new Map(),
    );
    expect([...sums]).toEqual([
      ["a1", 3241000],
      ["a2", -5000],
    ]);
  });

  it("räknar inte en post som banken redan visar, eftersom transaktionen då redan är med i saldot", () => {
    const sums = plannedByAccount([item({ id: "a", amountMinor: -120000 }), item({ id: "b", amountMinor: -30000 })], new Map([["a", "t1"]]));
    expect([...sums]).toEqual([["a1", -30000]]);
    expect(plannedByAccount([], new Map()).size).toBe(0);
  });
});
