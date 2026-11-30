import { describe, expect, it } from "vitest";
import { balanceTotals, type BalanceAccount } from "./balance.ts";

const account = (over: Partial<BalanceAccount>): BalanceAccount => ({
  id: "a",
  name: "Vardag",
  bank: null,
  role: "spending",
  balanceMinor: 100_000,
  ...over,
});

describe("saldot i översikten (KK-60)", () => {
  it("summerar Inkomst/Utgift och Buffert var för sig (KK-60-A)", () => {
    const accounts = [account({ id: "1" }), account({ id: "2", balanceMinor: 50_000 }), account({ id: "3", role: "buffer", balanceMinor: 700_000 })];
    expect(balanceTotals(accounts)).toEqual({ spendingMinor: 150_000, bufferMinor: 700_000, hasBuffer: true, counted: 3, missing: 0 });
  });

  it("räknar inte konton utan saldo, och säger hur många som saknas (KK-60-D)", () => {
    const totals = balanceTotals([account({}), account({ id: "2", balanceMinor: null })]);
    expect(totals).toMatchObject({ spendingMinor: 100_000, counted: 1, missing: 1, hasBuffer: false });
  });

  it("utan buffertkonto finns ingen buffert att visa", () => {
    expect(balanceTotals([])).toEqual({ spendingMinor: 0, bufferMinor: 0, hasBuffer: false, counted: 0, missing: 0 });
  });
});
