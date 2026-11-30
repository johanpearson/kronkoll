// Saldot i översikten (KK-60): bokfört saldo, totalt per roll (KK-53-D) och per konto. Summorna räknas här av kontoraderna
// från API:t, och konton utan saldo räknas inte med (KK-60-D).
export type AccountRole = "spending" | "buffer";

/** Ett konto som räknas med. Saldot är null när banken inte har lämnat något (KK-38-B). */
export interface BalanceAccount {
  readonly id: string;
  readonly name: string;
  readonly bank: string | null;
  readonly role: AccountRole;
  readonly balanceMinor: number | null;
}

export interface BalanceTotals {
  /** Konton för inkomster och utgifter. */
  readonly spendingMinor: number;
  readonly bufferMinor: number;
  readonly hasBuffer: boolean;
  readonly counted: number;
  readonly missing: number;
}

export function balanceTotals(accounts: readonly BalanceAccount[]): BalanceTotals {
  let spendingMinor = 0;
  let bufferMinor = 0;
  let counted = 0;
  for (const account of accounts) {
    if (account.balanceMinor === null) continue;
    counted += 1;
    if (account.role === "buffer") bufferMinor += account.balanceMinor;
    else spendingMinor += account.balanceMinor;
  }
  return {
    spendingMinor,
    bufferMinor,
    hasBuffer: accounts.some((a) => a.role === "buffer"),
    counted,
    missing: accounts.length - counted,
  };
}
