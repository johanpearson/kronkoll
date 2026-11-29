// Inkomst per månad och typ (#40, KK-22-B): GET /api/income?from=ÅÅÅÅ-MM&to=ÅÅÅÅ-MM, och posterna bakom en
// månads belopp (KK-46): GET /api/income/ÅÅÅÅ-MM. Utan parametrar ges de
// senaste 12 kalendermånaderna, den pågående inräknad. Högst 24 månader. Månader utan inkomst ges som noll,
// så att diagrammet alltid har en stapel per månad. Inbetalningarna klassas i synken (sync.ts).
import { incomeRepository } from "@kronkoll/adapter-d1";
import { addDays, addMonths, excludedAccountSources, todayInStockholm, TRANSFER_WINDOW_DAYS, yearMonthOf, type YearMonth } from "@kronkoll/domain";
import type { SyncDeps } from "./sync.ts";

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/u;
const DEFAULT_MONTHS = 12;
const MAX_MONTHS = 24;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

const key = (ym: YearMonth) => `${String(ym.year)}-${String(ym.month).padStart(2, "0")}`;
const index = (ym: YearMonth) => ym.year * 12 + ym.month;

function parseMonth(value: string | null): YearMonth | null {
  const match = value === null ? null : MONTH.exec(value);
  return match ? { year: Number(match[1]), month: Number(match[2]) } : null;
}

/** Inbetalningarna som räknas som inkomst en månad, med samma urval som månadens summa (KK-46-A). */
export async function getIncomeMonth(period: string, env: { DB: D1Database }): Promise<Response> {
  if (!MONTH.test(period)) return json({ error: "invalid_request" }, 400);
  try {
    const repo = incomeRepository(env.DB);
    const items = await repo.items(period);
    // Uttag från uteslutna konton runt månaden, så att en överföring därifrån får sitt kontonamn (KK-53).
    const first = `${period}-01`;
    const next = addMonths({ year: Number(period.slice(0, 4)), month: Number(period.slice(5, 7)) }, 1);
    const nextFirst = `${key(next)}-01`;
    const outgoing = items.length === 0 ? [] : await repo.excludedOutgoing(addDays(first, -TRANSFER_WINDOW_DAYS), addDays(nextFirst, TRANSFER_WINDOW_DAYS - 1));
    const excluded = excludedAccountSources(items.map((i) => ({ id: i.id, transactionDate: i.transactionDate, amountMinor: i.amountMinor })), outgoing);
    return json(
      {
        period,
        items: items.map((i) => ({
          id: i.id,
          date: i.date,
          amount_minor: i.amountMinor,
          counterparty: i.counterparty,
          description: i.description,
          income_type: i.incomeType,
          income_source: i.incomeSource,
          status: i.status,
          // Var pengarna kom ifrån: ett känt konto (KK-54) eller ett uteslutet konto (KK-53), annars null.
          from_known_account: i.knownAccountName,
          from_excluded_account: excluded.get(i.id) ?? null,
        })),
      },
      200,
    );
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}

export async function getIncome(request: Request, env: { DB: D1Database }, sync: SyncDeps): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const now = yearMonthOf(todayInStockholm(sync.clock));
  const rawFrom = params.get("from");
  const rawTo = params.get("to");
  const to = rawTo === null ? now : parseMonth(rawTo);
  const from = rawFrom === null ? (to && addMonths(to, 1 - DEFAULT_MONTHS)) : parseMonth(rawFrom);
  if (!from || !to || index(from) > index(to) || index(to) - index(from) >= MAX_MONTHS) return json({ error: "invalid_request" }, 400);
  try {
    const rows = new Map((await incomeRepository(env.DB).monthly(key(from), key(to))).map((m) => [m.month, m]));
    const months = Array.from({ length: index(to) - index(from) + 1 }, (_, i) => {
      const period = key(addMonths(from, i));
      const row = rows.get(period);
      return { period, salary_minor: row?.salaryMinor ?? 0, parental_benefit_minor: row?.parentalBenefitMinor ?? 0, other_minor: row?.otherMinor ?? 0 };
    });
    return json({ months }, 200);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
