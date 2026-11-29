// Egna kommande poster (KK-57): GET /api/planned, PUT och DELETE /api/planned/{id}, och POST /api/planned/{id}/link och /decline.
// En post har datum, belopp (positivt in, negativt ut), konto, kategori och en text, och gäller en gång. Svaret säger om posten är
// försenad och om en banktransaktion liknar den (KK-57-D). Kopplingen görs aldrig automatiskt: den föreslås, och när användaren
// godkänner den tas posten bort. Texten är användarens och renderas som text (KK-30).
import { categoryRepository, overviewRepository, plannedRepository } from "@kronkoll/adapter-d1";
import { isOverdue, plannedMatches, suggestLinks, todayInStockholm, validatePlanned, type BankCandidate, type PlannedItem } from "@kronkoll/domain";
import type { SyncDeps } from "./sync.ts";

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

const readBody = async (request: Request): Promise<Record<string, unknown> | null> => {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
};

const view = (item: PlannedItem, today: string, suggestion: BankCandidate | null) => ({
  id: item.id,
  account_id: item.accountId,
  date: item.date,
  amount_minor: item.amountMinor,
  category_id: item.categoryId,
  text: item.text,
  overdue: isOverdue(item, today),
  suggestion:
    suggestion === null
      ? null
      : {
          transaction_id: suggestion.id,
          date: suggestion.date,
          amount_minor: suggestion.amountMinor,
          name: suggestion.counterpartyNorm !== "" ? suggestion.counterpartyNorm : suggestion.description,
          category_id: suggestion.categoryId,
        },
});

export async function listPlanned(env: { DB: D1Database }, sync: SyncDeps): Promise<Response> {
  try {
    const repo = plannedRepository(env.DB);
    const items = await repo.list();
    const candidates = await repo.candidates(items);
    const links = suggestLinks(items, candidates);
    const byId = new Map(candidates.map((c) => [c.id, c]));
    const today = todayInStockholm(sync.clock);
    return json({ items: items.map((i) => view(i, today, byId.get(links.get(i.id) ?? "") ?? null)) }, 200);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}

/** PUT: lägger till posten med det id appen valt, eller ändrar den. 201 för en ny post, 200 för en ändrad (KK-57-A). */
export async function putPlanned(request: Request, env: { DB: D1Database }, sync: SyncDeps, id: string): Promise<Response> {
  const body = await readBody(request);
  const accountId = body?.["account_id"];
  const date = body?.["date"];
  const amount = body?.["amount_minor"];
  const categoryId = body?.["category_id"] ?? null;
  const text = body?.["text"] ?? "";
  if (typeof accountId !== "string" || typeof date !== "string" || !Number.isSafeInteger(amount) || typeof text !== "string" || (categoryId !== null && typeof categoryId !== "string")) {
    return json({ error: "invalid_request" }, 400);
  }
  let item: PlannedItem;
  try {
    item = validatePlanned({ id, accountId, date, amountMinor: amount as number, categoryId: categoryId === "" ? null : categoryId, text });
  } catch (error) {
    if (error instanceof RangeError) return json({ error: "invalid_request" }, 400);
    throw error;
  }
  try {
    const accountKnown = (await overviewRepository(env.DB).accounts()).some((a) => a.id === item.accountId && a.included);
    const categoryKnown = item.categoryId === null || (await categoryRepository(env.DB).list()).some((c) => c.id === item.categoryId);
    if (!accountKnown || !categoryKnown) return json({ error: "invalid_request" }, 400);
    const created = await plannedRepository(env.DB).save(item);
    return json(view((await plannedRepository(env.DB).get(id)) ?? item, todayInStockholm(sync.clock), null), created ? 201 : 200);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}

export async function deletePlanned(env: { DB: D1Database }, id: string): Promise<Response> {
  try {
    return (await plannedRepository(env.DB).remove(id)) ? new Response(null, { status: 204 }) : json({ error: "not_found" }, 404);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}

/**
 * POST .../link: användaren godkänner att banktransaktionen är posten. Transaktionen måste likna posten (KK-57-D), annars
 * 409, och posten försvinner. POST .../decline: användaren säger nej, och förslaget kommer inte igen.
 */
export async function answerSuggestion(request: Request, env: { DB: D1Database }, id: string, answer: "link" | "decline"): Promise<Response> {
  const body = await readBody(request);
  const transactionId = body?.["transaction_id"];
  if (typeof transactionId !== "string" || transactionId === "" || transactionId.length > 64) return json({ error: "invalid_request" }, 400);
  try {
    const repo = plannedRepository(env.DB);
    const item = await repo.get(id);
    if (!item) return json({ error: "not_found" }, 404);
    if (answer === "decline") {
      await repo.decline(id, transactionId);
      return json({ declined: true }, 200);
    }
    const tx = (await repo.candidates([item])).find((c) => c.id === transactionId);
    if (!tx || !plannedMatches(item, tx)) return json({ error: "no_match" }, 409);
    await repo.remove(id);
    return json({ linked: true }, 200);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}
