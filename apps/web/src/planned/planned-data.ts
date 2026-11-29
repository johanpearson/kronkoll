// Egna kommande poster (KK-57) som API:t ger dem: GET /api/planned. Svaret behandlas som okänd indata, och texten är användarens och visas
// som text (KK-30).
import { field, getJson } from "../api.ts";

export interface Suggestion {
  readonly transactionId: string;
  readonly date: string;
  readonly amountMinor: number;
  readonly name: string;
}

export interface Planned {
  readonly id: string;
  readonly accountId: string;
  readonly date: string;
  /** Positivt för en inkomst, negativt för en utgift. */
  readonly amountMinor: number;
  readonly categoryId: string | null;
  readonly text: string;
  /** Datumet har passerat utan att någon transaktion kopplats (KK-57-D). */
  readonly overdue: boolean;
  /** En banktransaktion som liknar posten, och som användaren ska svara på. Aldrig automatisk (KK-57-D). */
  readonly suggestion: Suggestion | null;
}

/** Det som går att ändra på en post. Utan id är det en ny post. */
export interface PlannedDraft {
  readonly id?: string;
  readonly accountId?: string;
  readonly date?: string;
  readonly amountMinor?: number;
  readonly categoryId?: string | null;
  readonly text?: string;
}

function toSuggestion(raw: unknown): Suggestion | null {
  const transactionId = field(raw, "transaction_id");
  const date = field(raw, "date");
  const amount = field(raw, "amount_minor");
  const name = field(raw, "name");
  if (typeof transactionId !== "string" || typeof date !== "string" || !Number.isSafeInteger(amount)) return null;
  return { transactionId, date, amountMinor: amount as number, name: typeof name === "string" ? name : "" };
}

function toPlanned(raw: unknown): Planned | null {
  const id = field(raw, "id");
  const accountId = field(raw, "account_id");
  const date = field(raw, "date");
  const amount = field(raw, "amount_minor");
  if (typeof id !== "string" || typeof accountId !== "string" || typeof date !== "string" || !Number.isSafeInteger(amount)) return null;
  const categoryId = field(raw, "category_id");
  const text = field(raw, "text");
  return {
    id,
    accountId,
    date,
    amountMinor: amount as number,
    categoryId: typeof categoryId === "string" ? categoryId : null,
    text: typeof text === "string" ? text : "",
    overdue: field(raw, "overdue") === true,
    suggestion: toSuggestion(field(raw, "suggestion")),
  };
}

/** Posterna äldst först, eller null om de inte går att hämta. Listan fungerar ändå utan dem. */
export async function fetchPlanned(): Promise<Planned[] | null> {
  const { status, body } = await getJson("/api/planned");
  const items = field(body, "items");
  if (status !== 200 || !Array.isArray(items)) return null;
  return items.map(toPlanned).filter((p): p is Planned => p !== null);
}
