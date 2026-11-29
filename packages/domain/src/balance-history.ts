/**
 * Saldo över tid (KK-61-B, kortet Saldo över tid). D1 sparar inga saldon från förr, så saldot vid slutet av varje period räknas
 * bakåt från dagens bokförda saldo: det är dagens saldo minus allt som bokförts efter periodens sista dag. Det är uträknat och
 * stämmer bara om transaktionerna är kompletta, vilket kortet också säger.
 */
import { assertMinor, sumMinor } from "./money.ts";
import type { BudgetPeriod } from "./period.ts";

/** Summan av kontonas bokförda belopp en dag. */
export interface DailyFlow {
  readonly date: string;
  readonly amountMinor: number;
}

export interface BalancePoint {
  readonly period: string;
  readonly balanceMinor: number;
}

/**
 * Saldot vid slutet av varje period som har börjat. Den pågående perioden slutar med dagens saldo, och perioder som börjar efter
 * idag får ingen punkt. Rörelser efter idag ingår redan inte i dagens saldo och räknas inte. Datumen är ÅÅÅÅ-MM-DD och jämförs som text.
 */
export function balanceHistory(currentMinor: number, flows: readonly DailyFlow[], periods: readonly BudgetPeriod[], today: string): BalancePoint[] {
  assertMinor(currentMinor);
  for (const flow of flows) assertMinor(flow.amountMinor);
  return periods
    .filter((period) => period.start <= today)
    .map((period) => {
      const cutoff = period.end < today ? period.end : today;
      const after = sumMinor(flows.filter((f) => f.date > cutoff && f.date <= today).map((f) => f.amountMinor));
      return { period: period.key, balanceMinor: currentMinor - after };
    });
}
