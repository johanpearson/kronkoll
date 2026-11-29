import { describe, expect, it } from "vitest";
import { balanceHistory } from "./balance-history.ts";
import type { BudgetPeriod } from "./period.ts";

const p = (key: string, start: string, end: string): BudgetPeriod => ({ key, start, end });
const PERIODS = [p("2026-09", "2026-09-01", "2026-09-30"), p("2026-10", "2026-10-01", "2026-10-31"), p("2026-11", "2026-11-01", "2026-11-30")];
const FLOWS = [
  { date: "2026-09-15", amountMinor: 100_000 },
  { date: "2026-10-05", amountMinor: -30_000 },
  { date: "2026-11-02", amountMinor: 50_000 },
  { date: "2026-11-10", amountMinor: -20_000 },
];

describe("saldo över tid, uträknat bakåt (KK-61-B)", () => {
  it("saldot vid periodens slut är dagens saldo minus allt som hänt efter den", () => {
    // Idag 2026-11-15 och saldot 500 000. Efter oktober hände +50 000 och −20 000, efter september även −30 000.
    expect(balanceHistory(500_000, FLOWS, PERIODS, "2026-11-15")).toEqual([
      { period: "2026-09", balanceMinor: 500_000 },
      { period: "2026-10", balanceMinor: 470_000 },
      { period: "2026-11", balanceMinor: 500_000 },
    ]);
  });

  it("perioden som pågår slutar med dagens saldo, och det som hänt efter idag räknas inte", () => {
    const withFuture = [...FLOWS, { date: "2026-11-20", amountMinor: 999 }];
    expect(balanceHistory(500_000, withFuture, PERIODS, "2026-11-15").at(-1)).toEqual({ period: "2026-11", balanceMinor: 500_000 });
    expect(balanceHistory(500_000, withFuture, PERIODS, "2026-11-15")[1]?.balanceMinor).toBe(470_000);
  });

  it("en period som slutar samma dag som idag räknas som den pågående, och en period efter idag ger inget saldo", () => {
    const periods = [...PERIODS, p("2026-12", "2026-12-01", "2026-12-31")];
    const result = balanceHistory(500_000, FLOWS, periods, "2026-11-30");
    expect(result.map((r) => r.period)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(result[2]?.balanceMinor).toBe(500_000);
  });

  it("utan rörelser är saldot detsamma i alla perioder, och utan perioder blir listan tom", () => {
    expect(balanceHistory(123, [], PERIODS, "2026-11-15").map((r) => r.balanceMinor)).toEqual([123, 123, 123]);
    expect(balanceHistory(123, FLOWS, [], "2026-11-15")).toEqual([]);
  });

  it("avvisar belopp som inte är hela ören", () => {
    expect(() => balanceHistory(1.5, [], PERIODS, "2026-11-15")).toThrow();
    expect(() => balanceHistory(1, [{ date: "2026-11-01", amountMinor: 0.5 }], PERIODS, "2026-11-15")).toThrow();
  });
});
