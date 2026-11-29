// Inställningar (#34, KK-34): GET och PATCH /api/settings. Just nu dagen budgetperioden börjar, 1–28,
// där 1 är kalendermånaden och t.ex. 25 är lönedagen. Svaret har också perioden som pågår med den
// startdagen, så att appen kan visa vad valet betyder. Också korten på Översikt (KK-61-A): vilka som visas och i
// vilken ordning, alltid kompletta, och PATCH tar en lista som normaliseras (okända kort bort, saknade sist).
import { settingsRepository } from "@kronkoll/adapter-d1";
import { currentBudgetPeriod, normalizeCardLayout, type CardSetting } from "@kronkoll/domain";
import type { SyncDeps } from "./sync.ts";

const MAX_START_DAY = 28;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

const view = (startDay: number, cards: readonly CardSetting[], sync: SyncDeps) => ({
  budget_period_start_day: startDay,
  current_period: currentBudgetPeriod(sync.clock, startDay),
  overview_cards: cards,
});

export async function getSettings(env: { DB: D1Database }, sync: SyncDeps): Promise<Response> {
  try {
    const { budgetPeriodStartDay, overviewCards } = await settingsRepository(env.DB).get();
    return json(view(budgetPeriodStartDay, overviewCards, sync), 200);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}

interface Changes {
  readonly day?: number;
  readonly cards?: readonly CardSetting[];
}

/** Ändringarna ur begäran, eller null om inget kan ändras eller något är ogiltigt. */
async function readChanges(request: Request): Promise<Changes | null> {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) return null;
  const changes: { day?: number; cards?: readonly CardSetting[] } = {};
  if ("budget_period_start_day" in body) {
    const day = body.budget_period_start_day;
    if (!Number.isInteger(day) || (day as number) < 1 || (day as number) > MAX_START_DAY) return null;
    changes.day = day as number;
  }
  if ("overview_cards" in body) {
    if (!Array.isArray(body.overview_cards)) return null;
    changes.cards = normalizeCardLayout(body.overview_cards);
  }
  return changes.day === undefined && changes.cards === undefined ? null : changes;
}

export async function patchSettings(request: Request, env: { DB: D1Database }, sync: SyncDeps): Promise<Response> {
  const changes = await readChanges(request);
  if (changes === null) return json({ error: "invalid_request" }, 400);
  try {
    const repo = settingsRepository(env.DB);
    if (changes.day !== undefined) await repo.setBudgetPeriodStartDay(changes.day);
    if (changes.cards !== undefined) await repo.setOverviewCards(changes.cards);
    const { budgetPeriodStartDay, overviewCards } = await repo.get();
    return json(view(budgetPeriodStartDay, overviewCards, sync), 200);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
