/**
 * Var en inkomst kom ifrån (KK-53, KK-41-A): en inbetalning på ett konto som räknas med kan vara en överföring från ett uteslutet
 * konto, t.ex. en partners. Det uteslutna kontots egen rad räknas aldrig, så inbetalningen är inkomst, men användaren ska se var den
 * kom ifrån. Den kopplas till ett uttag med motsatt belopp på ett uteslutet konto inom samma fönster som överföringspar.
 */
import { daysBetween } from "./calendar.ts";
import { TRANSFER_WINDOW_DAYS } from "./transfers.ts";

export interface IncomeSourceCandidate {
  readonly id: string;
  /** Köpdagen, ÅÅÅÅ-MM-DD, som i överföringspar. */
  readonly transactionDate: string;
  readonly amountMinor: number;
}

export interface ExcludedOutgoing {
  readonly id: string;
  readonly accountName: string;
  readonly transactionDate: string;
  /** Negativt belopp. */
  readonly amountMinor: number;
}

/** Id på inbetalningen → namnet på det uteslutna kontot den kom från. Varje uttag används högst en gång, närmast i datum först. */
export function excludedAccountSources(items: readonly IncomeSourceCandidate[], outgoing: readonly ExcludedOutgoing[]): Map<string, string> {
  const result = new Map<string, string>();
  const used = new Set<string>();
  const byDateThenId = (a: IncomeSourceCandidate, b: IncomeSourceCandidate) => a.transactionDate.localeCompare(b.transactionDate) || a.id.localeCompare(b.id);
  for (const item of [...items].filter((i) => i.amountMinor > 0).sort(byDateThenId)) {
    const match = outgoing
      .filter((o) => !used.has(o.id) && o.amountMinor === -item.amountMinor && Math.abs(daysBetween(o.transactionDate, item.transactionDate)) <= TRANSFER_WINDOW_DAYS)
      .sort((a, b) => Math.abs(daysBetween(a.transactionDate, item.transactionDate)) - Math.abs(daysBetween(b.transactionDate, item.transactionDate)) || a.id.localeCompare(b.id))[0];
    if (match) {
      used.add(match.id);
      result.set(item.id, match.accountName);
    }
  }
  return result;
}
