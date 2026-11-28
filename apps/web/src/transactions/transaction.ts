// En rad i transaktionslistan som den kommer från API:t (GET /api/transactions), omgjord till webbens form.
import { field } from "../api.ts";

export interface Transaction {
  readonly id: string;
  readonly status: string;
  readonly transactionDate: string;
  readonly amountMinor: number;
  readonly counterparty: string;
  readonly description: string;
  readonly categoryId: string | null;
  readonly isInternalTransfer: boolean;
  /** Användarens eget val: true = räknas inte (KK-39), false = räknas, null = automatiskt. */
  readonly manualTransfer: boolean | null;
  readonly split: boolean;
  /** Dold av användaren (KK-49). */
  readonly hidden: boolean;
  /** Namnet på det kända konto överföringen hör till (KK-54-B), användarens text. Null utan koppling. */
  readonly knownAccountName: string | null;
  /** Ett uttag från sparande (KK-55), varken inkomst eller utgift. */
  readonly savingWithdrawal: boolean;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** En rad ur API:ts svar, eller null om den inte ser ut som en transaktion. */
export function toTransaction(raw: unknown): Transaction | null {
  const id = field(raw, "id");
  const date = field(raw, "transaction_date");
  const amount = field(raw, "amount_minor");
  if (typeof id !== "string" || typeof date !== "string" || typeof amount !== "number") return null;
  const category = field(raw, "category_id");
  const manual = field(raw, "manual_transfer");
  return {
    id,
    status: text(field(raw, "status")),
    transactionDate: date,
    amountMinor: amount,
    counterparty: text(field(raw, "counterparty")),
    description: text(field(raw, "description")),
    categoryId: typeof category === "string" ? category : null,
    isInternalTransfer: field(raw, "is_internal_transfer") === true,
    manualTransfer: typeof manual === "boolean" ? manual : null,
    split: field(raw, "split") === true,
    hidden: field(raw, "hidden") === true,
    knownAccountName: text(field(raw, "known_account_name")) || null,
    savingWithdrawal: field(raw, "kind") === "saving_withdrawal",
  };
}

/** Namnet på raden: motparten, annars bankens meddelande. */
export const transactionName = (t: Pick<Transaction, "counterparty" | "description">) => t.counterparty || t.description || "Okänd motpart";

/** Belopp med tecken: utgifter med minus, inkomster med plus, så att de skiljs åt även utan färg. */
export function signedAmount(amountMinor: number, format: (n: number) => string): string {
  return amountMinor > 0 ? `+${format(amountMinor)}` : format(amountMinor);
}
