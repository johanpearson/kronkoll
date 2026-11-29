// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { balanceTotals, saveBalanceMode, shownBalance, storedBalanceMode, type BalanceAccount } from "./balance.ts";

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const account = (over: Partial<BalanceAccount>): BalanceAccount => ({
  id: "a",
  name: "Vardag",
  bank: null,
  role: "spending",
  bookedMinor: 100_000,
  availableMinor: 90_000,
  plannedMinor: 0,
  ...over,
});

describe("saldo med och utan preliminära (KK-60)", () => {
  it("visar bokfört eller disponibelt per konto, och null när saldo saknas", () => {
    expect(shownBalance(account({}), "booked")).toBe(100_000);
    expect(shownBalance(account({}), "available")).toBe(90_000);
    expect(shownBalance(account({ bookedMinor: null, availableMinor: null }), "available")).toBeNull();
  });

  it("summerar Inkomst/Utgift och Buffert var för sig, och skillnaden är de preliminära (KK-60-A)", () => {
    const accounts = [
      account({ id: "1" }),
      account({ id: "2", bookedMinor: 50_000, availableMinor: 55_000 }),
      account({ id: "3", role: "buffer", bookedMinor: 700_000, availableMinor: 700_000 }),
    ];
    expect(balanceTotals(accounts, "booked")).toEqual({ spendingMinor: 150_000, bufferMinor: 700_000, hasBuffer: true, pendingMinor: -5_000, plannedMinor: 0, counted: 3, missing: 0 });
    expect(balanceTotals(accounts, "available")).toMatchObject({ spendingMinor: 145_000, bufferMinor: 700_000 });
  });

  it("säger hur mycket av skillnaden som är egna kommande poster, men bara för konton som har saldo (KK-57-C)", () => {
    const accounts = [
      account({ id: "1", availableMinor: 90_000 - 120_000, plannedMinor: -120_000 }),
      account({ id: "2", availableMinor: 100_000, plannedMinor: 40_000 }),
      account({ id: "3", bookedMinor: null, availableMinor: null, plannedMinor: 0 }),
    ];
    expect(balanceTotals(accounts, "available")).toMatchObject({ pendingMinor: -120_000 - 10_000 + 0, plannedMinor: -80_000 });
  });

  it("räknar inte konton utan saldo, och säger hur många som saknas (KK-60-D)", () => {
    const totals = balanceTotals([account({}), account({ id: "2", bookedMinor: null, availableMinor: null })], "booked");
    expect(totals).toMatchObject({ spendingMinor: 100_000, counted: 1, missing: 1, hasBuffer: false });
  });

  it("utan buffertkonto finns ingen buffert att visa", () => {
    expect(balanceTotals([], "booked")).toEqual({ spendingMinor: 0, bufferMinor: 0, hasBuffer: false, pendingMinor: 0, plannedMinor: 0, counted: 0, missing: 0 });
  });

  it("sparar valet på enheten och faller tillbaka på Bokfört", () => {
    expect(storedBalanceMode()).toBe("booked");
    saveBalanceMode("available");
    expect(storedBalanceMode()).toBe("available");
    window.localStorage.setItem("kronkoll.balance", "skräp");
    expect(storedBalanceMode()).toBe("booked");
  });

  it("fungerar när lagringen är avstängd", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("nekad");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("nekad");
    });
    expect(storedBalanceMode()).toBe("booked");
    expect(() => {
      saveBalanceMode("available");
    }).not.toThrow();
  });
});
