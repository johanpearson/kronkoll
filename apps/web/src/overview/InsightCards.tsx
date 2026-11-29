// Korten som kommer från insikterna (KK-24, KK-61-B kort 4–6): jämförelse med förra perioden, kommande dragningar och de största
// utgifterna. Namn från banken och kategorier är text (KK-30).
import { formatDateShort, formatSek } from "@kronkoll/domain";
import { useState } from "react";
import { useAccountChoices } from "../accounts/account-filter.tsx";
import { CategoryDot } from "../category-color.tsx";
import type { PlannedDraft } from "../planned/planned-data.ts";
import { PlannedSheet } from "../planned/PlannedSheet.tsx";
import { Button } from "../ui/Button.tsx";
import { Chip } from "../ui/Chip.tsx";
import type { Categories } from "../transactions/categories.ts";
import { List, ListRow } from "../ui/ListRow.tsx";
import { useCategories } from "./use-categories.ts";

export interface Anomaly {
  readonly categoryId: string;
  readonly actualMinor: number;
  readonly baselineMinor: number;
  readonly diffMinor: number;
  /** Null för en kategori som inte fanns de tre föregående perioderna. */
  readonly pct: number | null;
}

export interface Upcoming {
  readonly name: string;
  readonly yearly: boolean;
  readonly amountMinor: number;
  readonly nextExpected: string;
  readonly yearlyMinor: number;
  /** En egen kommande post (KK-57), inte en återkommande dragning som insikterna hittat. */
  readonly planned: boolean;
  /** Bara för egna poster: datumet har passerat utan att någon transaktion kommit. */
  readonly overdue: boolean;
}

export interface Expense {
  readonly id: string;
  readonly name: string;
  readonly amountMinor: number;
  readonly categoryId: string | null;
  readonly split: boolean;
}

export interface Largest {
  readonly expenses: readonly Expense[];
  readonly categories: readonly { readonly categoryId: string | null; readonly amountMinor: number }[];
}

export interface Totals {
  readonly incomeMinor: number;
  readonly expenseMinor: number;
}

const sign = (minor: number) => (minor > 0 ? "+" : "");
const nameOf = (categories: Categories, id: string | null) => (id === null ? "Okategoriserat" : (categories.names.get(id) ?? "Kategori"));

/** Skillnaden mot förra perioden i kronor och procent, t.ex. "+1 200,00 kr (+10 %)". Procent saknas när förra var noll. */
export function difference(current: number, previous: number): string {
  const diff = current - previous;
  // Minustecknet är samma som i beloppen (−), inte bindestreck.
  const pct = previous === 0 ? "" : ` (${sign(diff)}${String(Math.round((diff * 100) / Math.abs(previous))).replace("-", "−")} %)`;
  return `${sign(diff)}${formatSek(diff)}${pct}`;
}

const MOST_INCREASED = 3;

/** Den här perioden mot förra: in, ut och netto, och de kategorier som ökat mest (avvikelserna, KK-24-B). */
export function ComparisonCard(props: { current: Totals; previous: Totals; anomalies: readonly Anomaly[] }) {
  const { current, previous } = props;
  const categories = useCategories();
  const net = (t: Totals) => t.incomeMinor - t.expenseMinor;
  const rows: [string, number, number][] = [
    ["In", current.incomeMinor, previous.incomeMinor],
    ["Ut", current.expenseMinor, previous.expenseMinor],
    ["Netto", net(current), net(previous)],
  ];
  const increased = props.anomalies.slice(0, MOST_INCREASED);
  return (
    <>
      <List label="Jämfört med förra perioden">
        {rows.map(([label, now, before]) => (
          <ListRow key={label} label={label} detail={`${difference(now, before)} mot förra`} value={formatSek(now)} />
        ))}
      </List>
      {increased.length === 0 ? (
        <p className="ui-caption">Ingen kategori ligger mer än 30 % och 500 kr över snittet för de tre föregående perioderna.</p>
      ) : (
        <>
          <h3 className="ui-subheading">Ökat mest mot snittet</h3>
          <List label="Kategorier som ökat mest">
            {increased.map((a) => (
              <ListRow
                key={a.categoryId}
                to={`/transaktioner?kategori=${encodeURIComponent(a.categoryId)}`}
                label={
                  <>
                    <CategoryDot categoryId={a.categoryId} parentOf={categories.parentOf} />
                    {nameOf(categories, a.categoryId)}
                  </>
                }
                detail={`${formatSek(a.actualMinor)} mot snitt ${formatSek(a.baselineMinor)}`}
                value={a.pct === null ? `Ny, +${formatSek(a.diffMinor)}` : `+${String(a.pct)} %, +${formatSek(a.diffMinor)}`}
              />
            ))}
          </List>
        </>
      )}
    </>
  );
}

/**
 * Dragningar som väntas de närmaste dagarna: återkommande dragningar med nästa datum och årskostnad (KK-24-A), och egna kommande poster
 * märkta Planerad, eller Försenad när datumet har passerat (KK-57). En återkommande dragning kan göras till en egen kommande post med ett
 * tryck (KK-57-E): arket öppnas med dragningens text, belopp och datum, och användaren väljer konto.
 */
export function UpcomingCard(props: { upcoming: readonly Upcoming[]; days: number; onChanged: () => void }) {
  const [draft, setDraft] = useState<PlannedDraft | null>(null);
  const accounts = useAccountChoices();
  const categories = useCategories();
  if (props.upcoming.length === 0) return <p className="ui-body">Inga återkommande dragningar väntas de närmaste {String(props.days)} dagarna.</p>;
  const total = props.upcoming.reduce((sum, u) => sum + u.amountMinor, 0);
  return (
    <>
      <p className="ui-body">
        Ungefär {formatSek(total)} de närmaste {String(props.days)} dagarna.
      </p>
      <List label="Kommande dragningar">
        {props.upcoming.map((u) => (
          <ListRow
            key={`${u.planned ? "p" : "r"}-${u.name}-${u.nextExpected}`}
            label={u.name}
            detail={
              u.planned ? (
                <>
                  Nästa ≈ {formatDateShort(u.nextExpected)} <Chip tone="primary">Planerad</Chip>
                  {u.overdue && <Chip tone="danger">Försenad</Chip>}
                </>
              ) : (
                <>
                  {`${u.yearly ? "Årsvis" : "Månadsvis"} · nästa ≈ ${formatDateShort(u.nextExpected)} · ${formatSek(u.yearlyMinor)} per år`}{" "}
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setDraft({ text: u.name.slice(0, 80), amountMinor: -u.amountMinor, date: u.nextExpected });
                    }}
                  >
                    {`Gör ${u.name} till kommande post`}
                  </Button>
                </>
              )
            }
            value={formatSek(u.amountMinor)}
          />
        ))}
      </List>
      <PlannedSheet
        draft={draft}
        accounts={accounts}
        categories={categories}
        onClose={() => {
          setDraft(null);
        }}
        onSaved={() => {
          setDraft(null);
          props.onChanged();
        }}
      />
    </>
  );
}

/** Periodens fem största utgifter och fem största kategorier (KK-24-C). */
export function LargestCard(props: { largest: Largest }) {
  const { expenses, categories: top } = props.largest;
  const categories = useCategories();
  if (expenses.length === 0) return <p className="ui-body">Inga utgifter den här perioden än.</p>;
  return (
    <>
      <h3 className="ui-subheading">Poster</h3>
      <List label="Största utgifter">
        {expenses.map((e) => (
          <ListRow
            key={e.id}
            to={`/transaktioner/${encodeURIComponent(e.id)}`}
            label={e.name === "" ? "Okänd mottagare" : e.name}
            detail={e.split ? `Uppdelad, mest ${nameOf(categories, e.categoryId)}` : nameOf(categories, e.categoryId)}
            value={formatSek(e.amountMinor)}
          />
        ))}
      </List>
      <h3 className="ui-subheading">Kategorier</h3>
      <List label="Största kategorier">
        {top.map((c) => (
          <ListRow
            key={c.categoryId ?? "none"}
            label={
              <>
                {c.categoryId !== null && <CategoryDot categoryId={c.categoryId} parentOf={categories.parentOf} />}
                {nameOf(categories, c.categoryId)}
              </>
            }
            value={formatSek(c.amountMinor)}
          />
        ))}
      </List>
    </>
  );
}
