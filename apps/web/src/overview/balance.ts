// Saldot i översikten (KK-60): bokfört eller med preliminära, totalt per roll (KK-53-D) och per konto. Valet sparas på
// enheten som en bekvämlighet. Summorna räknas här av kontoraderna från API:t, och konton utan saldo räknas inte med (KK-60-D).
export type BalanceMode = "booked" | "available";

export const BALANCE_MODE_KEY = "kronkoll.balance";

export function storedBalanceMode(): BalanceMode {
  try {
    return window.localStorage.getItem(BALANCE_MODE_KEY) === "available" ? "available" : "booked";
  } catch {
    return "booked";
  }
}

export function saveBalanceMode(mode: BalanceMode): void {
  try {
    window.localStorage.setItem(BALANCE_MODE_KEY, mode);
  } catch {
    // Valet gäller ändå tills sidan laddas om.
  }
}

export type AccountRole = "spending" | "buffer";

/** Ett konto som räknas med. Alla tre belopp är null när banken inte har lämnat något saldo (KK-38-B). */
export interface BalanceAccount {
  readonly id: string;
  readonly name: string;
  readonly bank: string | null;
  readonly role: AccountRole;
  readonly bookedMinor: number | null;
  /** Med preliminära och egna kommande poster (KK-57-C). */
  readonly availableMinor: number | null;
  /** Den del av `availableMinor` som är egna kommande poster som banken inte visat än (KK-57-C). */
  readonly plannedMinor: number;
}

/** Kontots belopp i valt läge, eller null när saldo saknas. */
export function shownBalance(account: BalanceAccount, mode: BalanceMode): number | null {
  return mode === "booked" ? account.bookedMinor : account.availableMinor;
}

export interface BalanceTotals {
  /** Konton för inkomster och utgifter. */
  readonly spendingMinor: number;
  readonly bufferMinor: number;
  readonly hasBuffer: boolean;
  /** Skillnaden mellan med och utan preliminära, över alla konton som har saldo. */
  readonly pendingMinor: number;
  /** Hur mycket av skillnaden som är egna kommande poster (KK-57-C). */
  readonly plannedMinor: number;
  readonly counted: number;
  readonly missing: number;
}

export function balanceTotals(accounts: readonly BalanceAccount[], mode: BalanceMode): BalanceTotals {
  let spendingMinor = 0;
  let bufferMinor = 0;
  let pendingMinor = 0;
  let plannedMinor = 0;
  let counted = 0;
  for (const account of accounts) {
    const value = shownBalance(account, mode);
    if (value === null || account.bookedMinor === null || account.availableMinor === null) continue;
    counted += 1;
    pendingMinor += account.availableMinor - account.bookedMinor;
    plannedMinor += account.plannedMinor;
    if (account.role === "buffer") bufferMinor += value;
    else spendingMinor += value;
  }
  return {
    spendingMinor,
    bufferMinor,
    hasBuffer: accounts.some((a) => a.role === "buffer"),
    pendingMinor,
    plannedMinor,
    counted,
    missing: accounts.length - counted,
  };
}
