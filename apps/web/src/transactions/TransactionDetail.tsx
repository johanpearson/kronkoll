// Detaljsidan för en transaktion (#32): allt om den, inklusive bankens råa text som ofta förklarar
// en okänd motpart, och åtgärderna Ändra kategori, Dela upp och Räkna inte (KK-20-C, KK-39). Kategorivalet och uppdelningen öppnas i ark (#253). Räkna inte
// tar transaktionen ur budget och översikt; saldot påverkas inte eftersom det kommer från banken.
// Bankens text renderas alltid som text, aldrig som HTML (KK-30).
import { formatDateShort, formatSek } from "@kronkoll/domain";
import { useCallback, useEffect, useState } from "react";
import { field, getJson, putJson } from "../api.ts";
import { Button } from "../ui/Button.tsx";
import { Chip } from "../ui/Chip.tsx";
import { List, ListRow } from "../ui/ListRow.tsx";
import { Card, Skeleton } from "../ui/Surface.tsx";
import { signedAmount } from "./transaction.ts";
import { CategorySheet } from "./CategorySheet.tsx";
import { CategoryReason, toReason, type Reason } from "./CategoryReason.tsx";
import { INCOME_TYPES, IncomeTypePicker, incomeLabel, type IncomeType } from "./IncomeType.tsx";
import { KnownAccountLink, knownAccountLabel, toLinkedKnownAccount, type LinkedKnownAccount } from "./KnownAccountLink.tsx";
import { LoanLink, loanLabel, toLinkedLoan, type LinkedLoan } from "./LoanLink.tsx";
import { SplitEditor } from "./SplitEditor.tsx";
import { fetchCategories, NO_CATEGORIES, type Categories } from "./categories.ts";

interface Detail {
  readonly id: string;
  readonly accountName: string;
  readonly status: string;
  readonly transactionDate: string;
  readonly bookingDate: string | null;
  readonly amountMinor: number;
  readonly counterparty: string;
  readonly counterpartyNorm: string;
  readonly description: string;
  readonly categoryId: string | null;
  readonly categorySource: string;
  readonly internal: boolean;
  readonly manualTransfer: boolean | null;
  readonly incomeType: IncomeType | null;
  readonly incomeSource: string;
  readonly pair: { accountName: string; amountMinor: number; transactionDate: string } | null;
  readonly splits: readonly { categoryId: string; amountMinor: number }[];
  /** Lånet betalningen är kopplad till (KK-59-B). */
  readonly loan: LinkedLoan | null;
  /** Det kända konto överföringen är kopplad till (KK-54-B). */
  readonly knownAccount: LinkedKnownAccount | null;
  /** Varför kategorin är vad den är (KK-58-D). */
  readonly reason: Reason | null;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

function toDetail(body: unknown): Detail | null {
  const id = field(body, "id");
  const date = field(body, "transaction_date");
  const amount = field(body, "amount_minor");
  if (typeof id !== "string" || typeof date !== "string" || typeof amount !== "number") return null;
  const pair = field(body, "transfer_pair");
  const pairAmount = field(pair, "amount_minor");
  const splits = field(body, "splits");
  const booking = field(body, "booking_date");
  const category = field(body, "category_id");
  const manual = field(body, "manual_transfer");
  return {
    id,
    accountName: text(field(field(body, "account"), "name")),
    status: text(field(body, "status")),
    transactionDate: date,
    bookingDate: typeof booking === "string" ? booking : null,
    amountMinor: amount,
    counterparty: text(field(body, "counterparty")),
    counterpartyNorm: text(field(body, "counterparty_norm")),
    description: text(field(body, "description")),
    categoryId: typeof category === "string" ? category : null,
    categorySource: text(field(body, "category_source")),
    internal: field(body, "is_internal_transfer") === true,
    manualTransfer: typeof manual === "boolean" ? manual : null,
    incomeType: INCOME_TYPES.find((t) => t.value === field(body, "income_type"))?.value ?? null,
    incomeSource: text(field(body, "income_source")),
    pair: typeof pairAmount === "number" ? { accountName: text(field(pair, "account_name")), amountMinor: pairAmount, transactionDate: text(field(pair, "transaction_date")) } : null,
    splits: Array.isArray(splits)
      ? splits.flatMap((p) => {
          const c = field(p, "category_id");
          const a = field(p, "amount_minor");
          return typeof c === "string" && typeof a === "number" ? [{ categoryId: c, amountMinor: a }] : [];
        })
      : [],
    loan: toLinkedLoan(field(body, "loan")),
    knownAccount: toLinkedKnownAccount(field(body, "known_account")),
    reason: toReason(field(body, "category_reason")),
  };
}

const SOURCE: Record<string, string> = { template: "mall", learned: "inlärd regel", manual: "vald av dig" };

function counting(d: Detail): string {
  if (d.manualTransfer === true) return "Nej (vald av dig)";
  if (d.manualTransfer === false) return "Ja (vald av dig)";
  return d.internal ? "Nej – intern överföring (automatiskt)" : "Ja";
}

type State = { kind: "loading" } | { kind: "missing" } | { kind: "error" } | { kind: "ready"; detail: Detail };

export function TransactionDetail({ id }: { id: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [categories, setCategories] = useState<Categories>(NO_CATEGORIES);
  const [mode, setMode] = useState<"category" | "split" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = `/api/transactions/${encodeURIComponent(id)}`;

  const load = useCallback(async () => {
    const { status, body } = await getJson(path);
    const detail = status === 200 ? toDetail(body) : null;
    setState(detail ? { kind: "ready", detail } : status === 404 ? { kind: "missing" } : { kind: "error" });
  }, [path]);

  useEffect(() => {
    void load();
    void fetchCategories().then(setCategories);
  }, [load]);

  const setTransfer = async (internal: boolean | null) => {
    setBusy(true);
    setError(null);
    const { status } = await putJson(`${path}/transfer`, { internal });
    setBusy(false);
    if (status === 200) await load();
    else setError("Det gick inte att spara. Försök igen.");
  };

  if (state.kind === "loading") return <main><Skeleton lines={4} /></main>;
  if (state.kind !== "ready") {
    return (
      <main>
        <p role="alert">{state.kind === "missing" ? "Transaktionen finns inte." : "Det gick inte att hämta transaktionen. Försök igen om en stund."}</p>
      </main>
    );
  }

  const d = state.detail;
  const name = (id: string | null) => (id === null ? null : (categories.names.get(id) ?? id));
  const category = d.splits.length > 0 ? "Uppdelad" : d.categoryId === null ? "Okategoriserad" : `${name(d.categoryId) ?? ""} (${SOURCE[d.categorySource] ?? "okänd källa"})`;
  const close = () => {
    setMode(null);
    void load();
  };
  // Bara inbetalningar som inte är interna överföringar har en inkomsttyp (KK-22).
  const income = d.amountMinor > 0 && !d.internal;

  return (
    <main>
      <div className="ui-stack">
        <header className="tx-detail-head">
          <h1 className="ui-title">{d.counterparty || d.description || "Okänd motpart"}</h1>
          <p className={d.amountMinor > 0 ? "ui-display ui-amount ui-amount-positive" : "ui-display ui-amount"}>{signedAmount(d.amountMinor, formatSek)}</p>
          {d.status === "pending" && <Chip tone="warning">Preliminär</Chip>}
        </header>
        <Card>
          <List label="Om transaktionen">
            <ListRow label="Datum" value={formatDateShort(d.transactionDate)} />
            <ListRow label="Status" value={d.status === "pending" ? "Preliminär – väntar på bokföring" : `Bokförd ${formatDateShort(d.bookingDate ?? d.transactionDate)}`} />
            <ListRow label="Konto" value={d.accountName} />
            <ListRow label="Kategori" value={category} />
            <ListRow label="Räknas" value={counting(d)} />
            {d.loan && <ListRow label="Lån" value={loanLabel(d.loan)} />}
            {d.knownAccount && <ListRow label="Känt konto" value={`${d.amountMinor > 0 ? "Från" : "Till"}: ${knownAccountLabel(d.knownAccount)}`} />}
            {income && <ListRow label="Inkomsttyp" value={incomeLabel(d.incomeType, d.incomeSource)} />}
            {d.pair && <ListRow label="Motpost" value={`${d.pair.accountName} · ${formatSek(d.pair.amountMinor)} · ${formatDateShort(d.pair.transactionDate)}`} />}
          </List>
        </Card>

        {d.splits.length > 0 && (
          <Card title="Uppdelning">
            <List label="Uppdelning">
              {d.splits.map((p, i) => (
                <ListRow key={`${p.categoryId}-${String(i)}`} label={name(p.categoryId) ?? p.categoryId} value={formatSek(p.amountMinor)} />
              ))}
            </List>
          </Card>
        )}

        {error && (
          <p role="alert" className="ui-field-error">
            {error}
          </p>
        )}
        <div className="ui-stack tx-actions-new">
          <Button variant="primary" block onClick={() => { setMode("category"); }}>
            Ändra kategori
          </Button>
          <Button block onClick={() => { setMode("split"); }}>
            Dela upp
          </Button>
          {!d.internal && (
            <Button block busy={busy} onClick={() => void setTransfer(true)}>
              Räkna inte
            </Button>
          )}
          {d.internal && (
            <Button block busy={busy} onClick={() => void setTransfer(false)}>
              Räkna med
            </Button>
          )}
          {d.manualTransfer !== null && (
            <Button variant="quiet" block busy={busy} onClick={() => void setTransfer(null)}>
              Låt Kronkoll avgöra
            </Button>
          )}
          {/* Varför kategorin är vad den är (KK-58-D). En uppdelad transaktion har flera kategorier. */}
          {d.reason !== null && d.splits.length === 0 && <CategoryReason reason={d.reason} names={categories.names} />}
        </div>
        {/* En lånebetalning är en utgift, men en som redan är kopplad kan alltid kopplas loss. */}
        {(d.loan !== null || d.amountMinor < 0) && <LoanLink transactionId={d.id} loan={d.loan} onSaved={() => void load()} />}
        <KnownAccountLink transactionId={d.id} account={d.knownAccount} onSaved={() => void load()} />
        {income && <IncomeTypePicker transactionId={d.id} value={d.incomeType} onSaved={() => void load()} />}

        <Card title="Från banken">
          <List label="Från banken">
            <ListRow label="Motpart" value={d.counterparty || "–"} />
            <ListRow label="Meddelande" value={d.description || "–"} />
            <ListRow label="Matchas som" value={d.counterpartyNorm || "–"} />
          </List>
        </Card>
      </div>
      {mode === "category" && (
        <CategorySheet
          transactionId={d.id}
          name={d.counterparty || d.description || "motparten"}
          counterparty={d.counterparty}
          description={d.description}
          options={categories.options}
          recent={[]}
          onSaved={() => undefined}
          onApplied={close}
          onClose={close}
        />
      )}
      {mode === "split" && <SplitEditor transactionId={d.id} amountMinor={d.amountMinor} options={categories.options} onSaved={() => undefined} onClose={close} />}
    </main>
  );
}
