// Kategorival för en transaktion i ett ark (#253, KK-18-B, KK-47-C): sök bland kategorierna, med de senast använda överst och
// resten i användarens egen ordning (#251). Valet blir manuellt och rörs sedan aldrig av regler. Med "Gör alltid så" lärs en
// regel in: börjar med en del av namnet, eller innehåller en text, oavsett versaler. API:t tillämpar regeln direkt på tidigare
// transaktioner (KK-58-A) och svarar med hur många som fick kategorin.
import { normalizeCounterparty, patternChoices } from "@kronkoll/domain";
import { useId, useState } from "react";
import { field, patchJson } from "../api.ts";
import { Button } from "../ui/Button.tsx";
import { Sheet } from "../ui/Modal.tsx";
import { SegmentedControl } from "../ui/SegmentedControl.tsx";
import { Switch } from "../ui/Switch.tsx";

export interface CategoryOption {
  readonly id: string;
  readonly label: string;
}

/** Så många senast använda kategorier som visas överst. */
export const RECENT_COUNT = 5;

/** De senast använda kategorierna ur listan (nyast först), utan dubbletter och bara sådana som går att välja. */
export function recentCategoryIds(used: readonly (string | null)[], options: readonly CategoryOption[]): string[] {
  const valid = new Set(options.map((o) => o.id));
  const recent: string[] = [];
  for (const id of used) {
    if (id !== null && valid.has(id) && !recent.includes(id)) recent.push(id);
    if (recent.length === RECENT_COUNT) break;
  }
  return recent;
}

export function CategorySheet(props: {
  readonly transactionId: string;
  readonly name: string;
  /** Bankens text, som regeln byggs av. Samma normalisering som servern använder. */
  readonly counterparty: string;
  readonly description: string;
  readonly options: readonly CategoryOption[];
  /** Kategorier som användes nyligen, nyast först. */
  readonly recent: readonly string[];
  /** Kategorin är sparad på transaktionen. */
  readonly onSaved: (categoryId: string) => void;
  /** En regel har tillämpats på så många tidigare transaktioner, så listan behöver hämtas om. */
  readonly onApplied: (updated: number) => void;
  readonly onClose: () => void;
}) {
  const [categoryId, setCategoryId] = useState("");
  const [query, setQuery] = useState("");
  const [learn, setLearn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = patternChoices({ counterpartyNorm: normalizeCounterparty(props.counterparty), description: props.description });
  const [pattern, setPattern] = useState(choices[0] ?? "");
  /** Börjar med ett av valen, eller innehåller en text som användaren skriver. */
  const [kind, setKind] = useState<"prefix" | "contains">("prefix");
  const [contains, setContains] = useState(choices.at(-1)?.toLocaleLowerCase("sv-SE") ?? "");
  const group = useId();
  const searchId = useId();
  const patternId = useId();
  const containsId = useId();

  const needle = query.trim().toLocaleLowerCase("sv-SE");
  const matching = props.options.filter((o) => o.label.toLocaleLowerCase("sv-SE").includes(needle));
  const recentOptions = needle === "" ? props.recent.flatMap((id) => props.options.find((o) => o.id === id) ?? []) : [];

  const save = async () => {
    setBusy(true);
    setError(null);
    const rule = !learn ? {} : kind === "contains" ? { rule_contains: contains } : choices.length > 1 ? { rule_pattern: pattern } : {};
    const { status, body } = await patchJson(`/api/transactions/${encodeURIComponent(props.transactionId)}`, { category_id: categoryId, learn_rule: learn, ...rule });
    setBusy(false);
    if (status !== 200) {
      setError(field(body, "error") === "invalid_pattern" ? "Skriv en text som finns i transaktionen." : "Det gick inte att spara kategorin. Försök igen.");
      return;
    }
    props.onSaved(categoryId);
    const applied = field(body, "applied");
    if (typeof applied === "number" && applied > 0) props.onApplied(applied);
    else props.onClose();
  };

  const option = (o: CategoryOption, scope: string) => (
    <li key={`${scope}-${o.id}`}>
      <label className="ui-row cat-option">
        <input type="radio" name={group} value={o.id} checked={categoryId === o.id} onChange={() => { setCategoryId(o.id); }} />
        <span className="ui-row-text">
          <span className="ui-row-label">{o.label}</span>
        </span>
      </label>
    </li>
  );

  return (
    <Sheet open title={`Kategori för ${props.name}`} onClose={props.onClose}>
      <div className="ui-stack">
        <div className="ui-field">
          <label htmlFor={searchId} className="ui-label">
            Sök kategori
          </label>
          <input id={searchId} data-autofocus type="search" className="ui-input" value={query} onChange={(e) => { setQuery(e.target.value); }} />
        </div>
        <div role="radiogroup" aria-label="Kategorier" className="ui-stack cat-options">
          {recentOptions.length > 0 && (
            <>
              <h3 className="ui-caption">Senast använda</h3>
              <ul className="ui-list">{recentOptions.map((o) => option(o, "recent"))}</ul>
              <h3 className="ui-caption">Alla kategorier</h3>
            </>
          )}
          {matching.length === 0 ? <p className="ui-body">Ingen kategori matchar.</p> : <ul className="ui-list">{matching.map((o) => option(o, "all"))}</ul>}
        </div>
        <Switch checked={learn} onChange={setLearn}>
          {`Gör alltid så för ${props.name}`}
        </Switch>
        {learn && (
          <div className="ui-stack">
            <SegmentedControl
              label="Gäller"
              options={[
                { value: "prefix", label: "Börjar med" },
                { value: "contains", label: "Innehåller" },
              ]}
              value={kind}
              onChange={setKind}
            />
            {kind === "prefix" && choices.length > 1 && (
              <div className="ui-field">
                <label htmlFor={patternId} className="ui-label">
                  Börjar med
                </label>
                <select id={patternId} className="ui-input" value={pattern} onChange={(e) => { setPattern(e.target.value); }}>
                  {choices.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {kind === "contains" && (
              <div className="ui-field">
                <label htmlFor={containsId} className="ui-label">
                  Text
                </label>
                <input id={containsId} className="ui-input" value={contains} maxLength={60} aria-describedby={`${containsId}-hint`} onChange={(e) => { setContains(e.target.value); }} />
                <p id={`${containsId}-hint`} className="ui-caption">
                  Versaler och gemener spelar ingen roll.
                </p>
              </div>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="ui-field-error">
            {error}
          </p>
        )}
        <Button variant="primary" block busy={busy} disabled={categoryId === "" || (learn && kind === "contains" && contains.trim() === "")} onClick={() => void save()}>
          Spara
        </Button>
      </div>
    </Sheet>
  );
}
