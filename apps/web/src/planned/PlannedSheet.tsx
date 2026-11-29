// Lägg till eller ändra en egen kommande post (KK-57-A) i ett ark: utgift eller inkomst, belopp, datum, konto, kategori och en text.
// Posten sparas med PUT /api/planned/{id} och gäller en gång. En post som ändras kan tas bort. Texten är användarens och renderas
// som text (KK-30).
import { useId, useState, type SyntheticEvent } from "react";
import type { AccountChoice } from "../accounts/account-filter.tsx";
import { deleteJson, putJson } from "../api.ts";
import { parseKronor, toText } from "../kronor.ts";
import { useToast } from "../toast.tsx";
import type { Categories } from "../transactions/categories.ts";
import { Button } from "../ui/Button.tsx";
import { Sheet } from "../ui/Modal.tsx";
import { SegmentedControl } from "../ui/SegmentedControl.tsx";
import type { PlannedDraft } from "./planned-data.ts";

type Kind = "out" | "in";

/** Idag som ÅÅÅÅ-MM-DD på svensk tid, som förslag på datum. */
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());

const MAX_TEXT = 80;

function Form(props: { draft: PlannedDraft; accounts: readonly AccountChoice[]; categories: Categories; onSaved: () => void; onClose: () => void }) {
  const toast = useToast();
  const d = props.draft;
  const ids = { date: useId(), account: useId(), category: useId(), text: useId() };
  const [kind, setKind] = useState<Kind>(d.amountMinor !== undefined && d.amountMinor > 0 ? "in" : "out");
  const [amount, setAmount] = useState(d.amountMinor === undefined ? "" : toText(Math.abs(d.amountMinor)));
  const [date, setDate] = useState(d.date ?? today());
  const [accountId, setAccountId] = useState(d.accountId ?? props.accounts[0]?.id ?? "");
  const [categoryId, setCategoryId] = useState(d.categoryId ?? "");
  const [text, setText] = useState(d.text ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (event: SyntheticEvent) => {
    event.preventDefault();
    const ore = parseKronor(amount);
    if (ore === null || ore === 0) {
      setError("Skriv ett belopp i kronor, till exempel 1 250,50.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
      setError("Välj ett datum.");
      return;
    }
    if (accountId === "") {
      setError("Välj ett konto.");
      return;
    }
    setError(null);
    setBusy(true);
    const id = d.id ?? crypto.randomUUID();
    const { status } = await putJson(`/api/planned/${encodeURIComponent(id)}`, {
      account_id: accountId,
      date,
      amount_minor: kind === "in" ? ore : -ore,
      category_id: categoryId === "" ? null : categoryId,
      text: text.trim(),
    });
    setBusy(false);
    if (status !== 200 && status !== 201) {
      setError("Det gick inte att spara posten. Försök igen.");
      return;
    }
    toast.done("Den kommande posten är sparad.");
    props.onSaved();
  };

  const remove = async () => {
    if (d.id === undefined) return;
    setBusy(true);
    const { status } = await deleteJson(`/api/planned/${encodeURIComponent(d.id)}`);
    setBusy(false);
    if (status !== 204) {
      setError("Det gick inte att ta bort posten. Försök igen.");
      return;
    }
    toast.done("Den kommande posten är borttagen.");
    props.onSaved();
  };

  return (
    <form className="ui-stack" aria-label="Kommande post" onSubmit={(e) => void save(e)}>
      <SegmentedControl
        label="Typ"
        options={[
          { value: "out", label: "Utgift" },
          { value: "in", label: "Inkomst" },
        ]}
        value={kind}
        onChange={setKind}
      />
      <div className="ui-field">
        <label htmlFor={`${ids.text}-amount`} className="ui-label">
          Belopp
        </label>
        <div className="ui-amount-input">
          <input id={`${ids.text}-amount`} inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => { setAmount(e.target.value); }} />
          <span aria-hidden="true">kr</span>
        </div>
      </div>
      <div className="ui-field">
        <label htmlFor={ids.date} className="ui-label">
          Datum
        </label>
        <input id={ids.date} className="ui-input" type="date" value={date} onChange={(e) => { setDate(e.target.value); }} />
      </div>
      <div className="ui-field">
        <label htmlFor={ids.account} className="ui-label">
          Konto
        </label>
        <select id={ids.account} className="ui-input" value={accountId} onChange={(e) => { setAccountId(e.target.value); }}>
          {props.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      <div className="ui-field">
        <label htmlFor={ids.category} className="ui-label">
          Kategori (valfritt)
        </label>
        <select id={ids.category} className="ui-input" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); }}>
          <option value="">Ingen kategori</option>
          {props.categories.options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      <div className="ui-field">
        <label htmlFor={ids.text} className="ui-label">
          Text (valfritt)
        </label>
        <input id={ids.text} className="ui-input" maxLength={MAX_TEXT} placeholder="t.ex. Hyra" value={text} onChange={(e) => { setText(e.target.value); }} />
        <p className="ui-caption">Posten gäller en gång. När banken visar en transaktion som liknar den får du frågan om de hör ihop.</p>
      </div>
      {error && <p role="alert" className="ui-field-error">{error}</p>}
      <Button type="submit" variant="primary" block busy={busy}>
        Spara
      </Button>
      {d.id !== undefined && (
        <Button variant="danger" block disabled={busy} onClick={() => void remove()}>
          Ta bort
        </Button>
      )}
    </form>
  );
}

/** `draft` null håller arket stängt. Formuläret byggs om för varje post, så att fälten alltid börjar med postens värden. */
export function PlannedSheet(props: { draft: PlannedDraft | null; accounts: readonly AccountChoice[]; categories: Categories; onSaved: () => void; onClose: () => void }) {
  const { draft } = props;
  return (
    <Sheet open={draft !== null} title={draft?.id === undefined ? "Ny kommande post" : "Ändra kommande post"} onClose={props.onClose}>
      {draft && <Form key={draft.id ?? "ny"} draft={draft} accounts={props.accounts} categories={props.categories} onSaved={props.onSaved} onClose={props.onClose} />}
    </Sheet>
  );
}
