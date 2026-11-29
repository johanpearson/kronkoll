// Översikten (#31, KK-17, KK-38): GET /api/overview?period=ÅÅÅÅ-MM. Saldo över valda konton och per konto, periodens in, ut
// och netto, kvar att spendera med kvar per dag, trenden för de 12 senaste perioderna och
// kopplingarnas status. Allt räknas i domänen (`domain/overview`) med samma regler som budgeten:
// interna överföringar räknas varken som in eller ut.
import { budgetRepository, categoryRepository, overviewRepository, plannedRepository, settingsRepository } from "@kronkoll/adapter-d1";
import {
  addDays,
  bufferTotals,
  bufferTrend,
  budgetByMainCategory,
  budgetPeriodForKey,
  currentBudgetPeriod,
  daysBetween,
  leftToSpend,
  plannedByAccount,
  suggestLinks,
  periodTotals,
  recentPeriods,
  todayInStockholm,
  accountBalances,
  balanceHistory,
  spendingByMainCategory,
  totalBalance,
  totalBalances,
  trend,
  type BudgetPeriod,
  type BufferTotals,
  type OverviewCardId,
} from "@kronkoll/domain";
import { computeInsights } from "./insights.ts";
import type { SyncDeps } from "./sync.ts";

/** Så många dagar framåt visas kommande dragningar (KK-61-B kort 5). */
export const UPCOMING_DAYS = 30;

/** Antal perioder i trenden (KK-17-C). */
export const TREND_PERIODS = 12;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

const bufferJson = (b: BufferTotals) => ({ period: b.period, deposited_minor: b.depositedMinor, withdrawn_minor: b.withdrawnMinor, withdrawal_count: b.withdrawalCount });

export async function getOverview(request: Request, env: { DB: D1Database }, sync: SyncDeps): Promise<Response> {
  const key = new URL(request.url).searchParams.get("period") ?? "current";
  try {
    const { budgetPeriodStartDay: startDay, overviewCards } = await settingsRepository(env.DB).get();
    // Bara det som kort som visas behöver räknas (KK-61-D).
    const shows = (id: OverviewCardId) => overviewCards.some((c) => c.id === id && c.visible);
    let period: BudgetPeriod;
    try {
      period = key === "current" ? currentBudgetPeriod(sync.clock, startDay) : budgetPeriodForKey(key, startDay);
    } catch {
      return json({ error: "invalid_request" }, 400);
    }
    const periods = recentPeriods(period, startDay, TREND_PERIODS);
    const firstStart = periods[0]?.start ?? period.start;
    const budget = budgetRepository(env.DB);
    const overview = overviewRepository(env.DB);
    // Alla tolv perioders transaktioner i en hämtning, och domänen delar upp dem per period.
    const today = todayInStockholm(sync.clock);
    const needsInsights = shows("comparison") || shows("upcoming") || shows("largest");
    const [{ transactions, splits }, lines, categories, accounts, allConnections, flows, insights] = await Promise.all([
      budget.actuals({ key: period.key, start: firstStart, end: period.end }),
      budget.lines(period.key),
      categoryRepository(env.DB).list(),
      overview.accounts(),
      overview.connections(),
      shows("balance-history") ? overview.dailyFlow(firstStart) : Promise.resolve([]),
      needsInsights ? computeInsights(env.DB, period, startDay, today, undefined) : Promise.resolve(null),
    ]);
    // Egna kommande poster (KK-57-C): de som banken inte visat än räknas in i saldot Med preliminära och i Kommande dragningar.
    const planned = plannedRepository(env.DB);
    const plannedItems = await planned.list();
    const links = suggestLinks(plannedItems, await planned.candidates(plannedItems));
    const plannedSums = plannedByAccount(plannedItems, links);
    const input = { transactions, splits, categories };
    const totals = periodTotals({ ...input, period });
    // Varje huvudkategori räknas en gång, även när både den och underkategorier har budget.
    const { totalBudgetMinor: budgetMinor } = budgetByMainCategory({ ...input, period, lines });
    const left = leftToSpend({ period, today, budgetMinor, actualMinor: totals.expenseMinor });
    // En koppling som aldrig blev klar (avbruten med BankID) är ingen bank att visa.
    const connections = allConnections.filter((c) => c.status !== "pending_auth");
    const balances = totalBalances(accounts);
    // Planerat räknas bara på konton som räknas med och har saldo, som resten av totalen.
    const plannedTotal = accounts.reduce((sum, a) => (a.included && a.balanceMinor !== null ? sum + (plannedSums.get(a.id) ?? 0) : sum), 0);
    const syncs = connections.flatMap((c) => (c.lastSuccessAt === null ? [] : [c.lastSuccessAt])).sort();
    return json(
      {
        period,
        // Korten på översikten i användarens ordning (KK-61-A).
        cards: overviewCards,
        balance_minor: totalBalance(accounts),
        // Bokfört och disponibelt (med preliminära) för valet i översikten (KK-56-F, KK-60-A).
        balances: {
          booked_minor: balances.bookedMinor,
          available_minor: balances.availableMinor + plannedTotal,
          pending_minor: balances.pendingMinor,
          planned_minor: plannedTotal,
        },
        income_minor: totals.incomeMinor,
        expense_minor: totals.expenseMinor,
        net_minor: totals.netMinor,
        budget_minor: budgetMinor,
        left_to_spend_minor: left.leftMinor,
        left_per_day_minor: left.perDayMinor,
        days_left: left.daysLeft,
        over: left.over,
        last_sync_at: syncs.at(-1) ?? null,
        // Kortet Buffert (KK-55-A): insatt, uttaget och antal uttag i perioden, och samma för de 12 senaste.
        // Utgifter per huvudkategori (KK-61-B kort 2) och saldot för varje period räknat bakåt (kort 3). Utelämnas när kortet är av.
        ...(shows("categories") ? { spending_by_category: spendingByMainCategory({ ...input, period }).map((c) => ({ category_id: c.categoryId, amount_minor: c.amountMinor })) } : {}),
        ...(shows("balance-history")
          ? { balance_history: balanceHistory(balances.bookedMinor, flows, periods, today).map((b) => ({ period: b.period, balance_minor: b.balanceMinor })) }
          : {}),
        // Insikterna som korten Jämförelse, Kommande dragningar och Största utgifterna behöver (KK-24, KK-61-B), bara de som visas.
        ...(insights !== null && shows("comparison") ? { anomalies: insights.anomalies } : {}),
        ...(insights !== null && shows("upcoming")
          ? {
              upcoming: [
                ...insights.recurring
                  .filter((r) => r.next_expected >= today && r.next_expected <= addDays(today, UPCOMING_DAYS))
                  .map((r) => ({ name: r.name, interval: r.interval, amount_minor: r.amount_minor, next_expected: r.next_expected, yearly_minor: r.yearly_minor, planned: false, overdue: false })),
                // Egna kommande utgifter som banken inte visat än, även de som är försenade (KK-57-C).
                ...plannedItems
                  .filter((i) => i.amountMinor < 0 && !links.has(i.id) && i.date <= addDays(today, UPCOMING_DAYS))
                  .map((i) => ({ name: i.text === "" ? "Planerad post" : i.text, interval: "once", amount_minor: -i.amountMinor, next_expected: i.date, yearly_minor: 0, planned: true, overdue: i.date < today })),
              ].sort((a, b) => a.next_expected.localeCompare(b.next_expected) || a.name.localeCompare(b.name, "sv")),
            }
          : {}),
        ...(insights !== null && shows("largest") ? { largest: { expenses: insights.top_expenses, categories: insights.top_categories.slice(0, 5) } } : {}),
        buffer: { ...bufferJson(bufferTotals(transactions, period)), trend: bufferTrend(transactions, periods).map(bufferJson) },
        // Uteslutna konton listas inte, så listan summerar till saldot (KK-38-A, KK-53-D). Rollen visar bufferten för sig.
        accounts: accounts.filter((a) => a.included).map((a) => {
          const own = a.balanceMinor === null ? null : accountBalances({ amountMinor: a.balanceMinor, type: a.balanceType }, [a.pendingMinor]);
          const plannedMinor = plannedSums.get(a.id) ?? 0;
          return {
            id: a.id,
            name: a.name,
            bank: a.bank,
            role: a.role,
            balance_minor: a.balanceMinor,
            booked_minor: own?.bookedMinor ?? null,
            available_minor: own === null ? null : own.availableMinor + plannedMinor,
            planned_minor: own === null ? null : plannedMinor,
          };
        }),
        connections: connections.map((c) => ({
          id: c.id,
          bank: c.bank,
          status: c.status,
          consent_expires_on: c.consentExpiresOn,
          consent_days_left: c.consentExpiresOn === null ? null : daysBetween(today, c.consentExpiresOn),
        })),
        trend: trend({ ...input, periods }).map((t) => ({ period: t.period, income_minor: t.incomeMinor, expense_minor: t.expenseMinor, net_minor: t.netMinor })),
      },
      200,
    );
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
