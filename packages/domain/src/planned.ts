/**
 * Egna kommande poster (KK-57): något användaren vet kommer men som banken inte har visat än, t.ex. en räkning som dras den 28:e
 * eller en lön på fredag. En post gäller en gång (ägarens svar 2026-11-27). När banken visar en transaktion som liknar den föreslås
 * en koppling, som alltid frågar först (KK-57-D), och posten försvinner när kopplingen godkänns. En post vars datum har passerat
 * utan någon transaktion är försenad. Texten är användarens och renderas som text (KK-30).
 */
import { daysBetween, parseDate } from "./calendar.ts";
import { assertMinor, sumMinor } from "./money.ts";

/** Så många procent av postens belopp en transaktion får avvika och ändå likna den. */
export const PLANNED_AMOUNT_TOLERANCE_PERCENT = 10;
/** Så många dagar från postens datum en transaktion får ligga och ändå likna den. */
export const PLANNED_WINDOW_DAYS = 5;
const MAX_TEXT = 80;
const MAX_AMOUNT_MINOR = 10 ** 11;

export interface PlannedItem {
  readonly id: string;
  readonly accountId: string;
  /** ÅÅÅÅ-MM-DD. */
  readonly date: string;
  /** Positivt för en inkomst, negativt för en utgift. */
  readonly amountMinor: number;
  readonly categoryId: string | null;
  readonly text: string;
  /** Transaktioner som användaren sagt nej till som koppling. */
  readonly declinedIds: readonly string[];
}

export interface BankCandidate {
  readonly id: string;
  readonly accountId: string;
  readonly date: string;
  readonly amountMinor: number;
  readonly categoryId: string | null;
  readonly counterpartyNorm: string;
  readonly description: string;
}

/** Versaler, ett mellanslag mellan orden och utan accenter och prickar, så att "Hyresvärden" träffar bankens "HYRESVARDEN". */
const normalize = (text: string) => text.trim().replace(/\s+/gu, " ").normalize("NFD").replace(/\p{M}/gu, "").toLocaleUpperCase("sv-SE");

function textMatches(plannedText: string, tx: BankCandidate): boolean {
  const planned = normalize(plannedText);
  if (planned === "") return false;
  const haystack = [normalize(tx.counterpartyNorm), normalize(tx.description)];
  return haystack.some((h) => h !== "" && (h.includes(planned) || planned.includes(h)));
}

/**
 * Liknar transaktionen posten: samma konto, belopp ±10 %, inom ±5 dagar, och samma kategori eller text (KK-57-D). Ett annat tecken
 * ryms aldrig inom ±10 %, så in och ut förväxlas inte.
 */
export function plannedMatches(item: PlannedItem, tx: BankCandidate): boolean {
  if (item.declinedIds.includes(tx.id) || item.accountId !== tx.accountId) return false;
  if (Math.abs(tx.amountMinor - item.amountMinor) * 100 > Math.abs(item.amountMinor) * PLANNED_AMOUNT_TOLERANCE_PERCENT) return false;
  if (Math.abs(daysBetween(item.date, tx.date)) > PLANNED_WINDOW_DAYS) return false;
  const sameCategory = item.categoryId !== null && item.categoryId === tx.categoryId;
  return sameCategory || textMatches(item.text, tx);
}

/**
 * Ett förslag per post: den transaktion som ligger närmast i datum, sedan närmast i belopp, sedan lägst id. En transaktion föreslås
 * för högst en post, och posterna går i datumordning så att resultatet inte beror på ordningen på indata.
 */
export function suggestLinks(items: readonly PlannedItem[], candidates: readonly BankCandidate[]): Map<string, string> {
  const result = new Map<string, string>();
  const used = new Set<string>();
  for (const item of [...items].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const best = candidates
      .filter((tx) => !used.has(tx.id) && plannedMatches(item, tx))
      .sort(
        (a, b) =>
          Math.abs(daysBetween(item.date, a.date)) - Math.abs(daysBetween(item.date, b.date)) ||
          Math.abs(a.amountMinor - item.amountMinor) - Math.abs(b.amountMinor - item.amountMinor) ||
          a.id.localeCompare(b.id),
      )[0];
    if (best) {
      used.add(best.id);
      result.set(item.id, best.id);
    }
  }
  return result;
}

/** En post vars datum har passerat utan att någon transaktion kopplats är försenad (KK-57-D). */
export function isOverdue(item: PlannedItem, today: string): boolean {
  return item.date < today;
}

/** Kontrollerar en post från användaren och rensar texten. Kastar RangeError om något är fel (KK-57-A). */
export function validatePlanned(input: Omit<PlannedItem, "declinedIds">): PlannedItem {
  if (input.accountId === "") throw new RangeError("Kontot saknas");
  assertMinor(input.amountMinor);
  if (input.amountMinor === 0 || Math.abs(input.amountMinor) > MAX_AMOUNT_MINOR) throw new RangeError("Beloppet måste vara större än noll och rimligt");
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(input.date)) throw new RangeError("Datumet ska vara ÅÅÅÅ-MM-DD");
  parseDate(input.date);
  const text = input.text.trim();
  if (text.length > MAX_TEXT) throw new RangeError("Texten är för lång");
  return { ...input, text, declinedIds: [] };
}

/**
 * Summan av posterna per konto som räknas in i saldot Med preliminära (KK-57-C). En post som banken redan visar, alltså som har ett
 * förslag på koppling, räknas inte: transaktionen är då redan med i saldot, och posten skulle räknas två gånger.
 */
export function plannedByAccount(items: readonly PlannedItem[], suggestions: ReadonlyMap<string, string>): Map<string, number> {
  const sums = new Map<string, number>();
  for (const item of items) {
    if (suggestions.has(item.id)) continue;
    sums.set(item.accountId, sumMinor([sums.get(item.accountId) ?? 0, item.amountMinor]));
  }
  return sums;
}
