// Transaktionslistan (#32, KK-4, KK-9, KK-30, #253): en budgetperiod i taget, grupperad per dag, nyast först, med gruppen
// Preliminärt överst och dess summa (KK-56-A). Bankens text renderas alltid som text, aldrig som HTML. Kategorin visas med namn,
// t.ex. "Mat › Livsmedel", och byts i ett ark med pennan i raden. Från budgeten kan listan öppnas filtrerad på en kategori med
// underkategorier (?period=…&kategori=…, KK-20). Flera rader går att välja och dölja på en gång; dolda syns inte och räknas inte,
// men finns under Visa dolda (KK-49). Listan hämtas i delar med Visa fler.
import { formatDateShort, formatSek } from "@kronkoll/domain";
import { Plus, Receipt, Search } from "lucide-react";
import { useCallback, useEffect, useState, type SyntheticEvent } from "react";
import { AccountFilter, accountParams, useAccountChoices } from "../accounts/account-filter.tsx";
import { field, getJson, postJson } from "../api.ts";
import { fetchPlanned, type Planned, type PlannedDraft } from "../planned/planned-data.ts";
import { PlannedRow } from "../planned/PlannedRows.tsx";
import { PlannedSheet } from "../planned/PlannedSheet.tsx";
import { replaceUrl } from "../router.tsx";
import { IconButton, PeriodNav } from "../icon-button.tsx";
import { SyncStatus } from "../sync/SyncStatus.tsx";
import { useToast } from "../toast.tsx";
import { Button } from "../ui/Button.tsx";
import { Card, EmptyState, Skeleton } from "../ui/Surface.tsx";
import { Switch } from "../ui/Switch.tsx";
import { fetchCategories, NO_CATEGORIES, type Categories } from "./categories.ts";
import { CategorySheet, recentCategoryIds } from "./CategorySheet.tsx";
import { toTransaction, transactionName, type Transaction } from "./transaction.ts";
import { TransactionRow } from "./TransactionRow.tsx";

export interface Period {
  readonly key: string;
  readonly start: string;
  readonly end: string;
}

/** Periodnyckeln (ÅÅÅÅ-MM) flyttad ett antal månader. */
export function shiftPeriodKey(key: string, months: number): string {
  const [year, month] = key.split("-").map(Number);
  const index = (year ?? 0) * 12 + (month ?? 1) - 1 + months;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function toPeriod(raw: unknown): Period | null {
  const key = field(raw, "key");
  const start = field(raw, "start");
  const end = field(raw, "end");
  return typeof key === "string" && typeof start === "string" && typeof end === "string" ? { key, start, end } : null;
}

type Filters = {
  readonly period: string | null;
  readonly q: string;
  readonly uncategorized: boolean;
  /** En kategori med underkategorier, t.ex. från budgeten (KK-20). */
  readonly categoryId: string | null;
  /** Bara dessa konton (KK-41-C). Tomt betyder alla. */
  readonly accountIds: readonly string[];
  /** Bara de dolda (KK-49-B). */
  readonly hidden: boolean;
};

/** Så många rader går att dölja eller visa på en gång (samma gräns som API:t). */
const MAX_SELECTED = 100;

/** Filtret ur adressen, t.ex. /transaktioner?period=2026-11&kategori=mat från en budgetrad. */
function filtersFromAddress(): Filters {
  const params = new URLSearchParams(window.location.search);
  const period = params.get("period");
  const categoryId = params.get("kategori");
  return {
    period: period !== null && /^\d{4}-\d{2}$/u.test(period) ? period : null,
    q: "",
    // Från budgetens rad med okategoriserade utgifter, så att de går att kategorisera direkt.
    uncategorized: params.get("okategoriserade") === "1",
    categoryId: categoryId === "" ? null : categoryId,
    accountIds: [],
    hidden: false,
  };
}

type ListState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly period: Period; readonly items: readonly Transaction[]; readonly nextCursor: string | null; readonly loadingMore: boolean };

function url(filters: Filters, cursor: string | null, bookedOnly: boolean): string {
  const params = new URLSearchParams();
  // De preliminära har sin egen grupp överst, så listan under visar bara de bokförda (KK-56-A).
  if (bookedOnly) params.set("status", "booked");
  if (filters.period) params.set("period", filters.period);
  if (filters.q.trim() !== "") params.set("q", filters.q.trim());
  if (filters.uncategorized) params.set("uncategorized", "true");
  if (filters.categoryId) params.set("category_id", filters.categoryId);
  if (filters.hidden) params.set("hidden", "true");
  if (cursor) params.set("cursor", cursor);
  const query = [params.toString(), accountParams(filters.accountIds)].filter((p) => p !== "").join("&");
  return query === "" ? "/api/transactions" : `/api/transactions?${query}`;
}

async function fetchPage(filters: Filters, cursor: string | null, bookedOnly: boolean) {
  const { status, body } = await getJson(url(filters, cursor, bookedOnly));
  const period = toPeriod(field(body, "period"));
  const rawItems = field(body, "items");
  if (status !== 200 || !period || !Array.isArray(rawItems)) return null;
  const items = rawItems.map(toTransaction).filter((t): t is Transaction => t !== null);
  const next = field(body, "next_cursor");
  return { period, items, nextCursor: typeof next === "string" ? next : null };
}

function groupByDay(items: readonly Transaction[]): [string, Transaction[]][] {
  const days = new Map<string, Transaction[]>();
  for (const item of items) days.set(item.transactionDate, [...(days.get(item.transactionDate) ?? []), item]);
  return [...days];
}

/** Gruppen Preliminärt visas bara i den vanliga listan, inte i en sökning, ett filter eller bland de dolda. */
const showsPending = (f: Filters) => !f.hidden && f.q.trim() === "" && !f.uncategorized && f.categoryId === null;

interface Pending {
  readonly items: readonly Transaction[];
  readonly totalMinor: number;
}

/** De egna kommande posterna som hör till kontofiltret (KK-57-B). Tomt filter betyder alla konton. */
const plannedFor = (items: readonly Planned[], accountIds: readonly string[]) => (accountIds.length === 0 ? items : items.filter((p) => accountIds.includes(p.accountId)));

async function fetchPending(filters: Filters): Promise<Pending | null> {
  const { status, body } = await getJson(`/api/transactions/pending${filters.accountIds.length > 0 ? `?${accountParams(filters.accountIds)}` : ""}`);
  const raw = field(body, "items");
  const total = field(body, "total_minor");
  if (status !== 200 || !Array.isArray(raw) || typeof total !== "number") return null;
  return { items: raw.map(toTransaction).filter((t): t is Transaction => t !== null), totalMinor: total };
}

export function TransactionsView() {
  const [filters, setFilters] = useState<Filters>(filtersFromAddress);
  const [search, setSearch] = useState("");
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const [pending, setPending] = useState<Pending | null>(null);
  const [planned, setPlanned] = useState<readonly Planned[]>([]);
  /** Posten som läggs till (utan id) eller ändras i arket, annars null (KK-57-A). */
  const [plannedDraft, setPlannedDraft] = useState<PlannedDraft | null>(null);
  const [categories, setCategories] = useState<Categories>(NO_CATEGORIES);
  const [editing, setEditing] = useState<string | null>(null);
  /** Valda rader när flerval är på (KK-49), annars null. */
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  const [busy, setBusy] = useState(false);
  /** Döljandet som misslyckades, så att Försök igen kan göra om det (KK-64-D). */
  const [hideFailed, setHideFailed] = useState<boolean | null>(null);
  const accounts = useAccountChoices();
  const toast = useToast();
  const withPending = showsPending(filters);

  useEffect(() => {
    let current = true;
    void fetchCategories().then((loaded) => {
      if (current) setCategories(loaded);
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    setState({ kind: "loading" });
    void Promise.all([fetchPage(filters, null, withPending), withPending ? fetchPending(filters) : Promise.resolve(null), withPending ? fetchPlanned() : Promise.resolve(null)]).then(([page, pendingGroup, plannedItems]) => {
      if (!current) return;
      setPending(pendingGroup);
      setPlanned(plannedItems === null ? [] : plannedFor(plannedItems, filters.accountIds));
      setState(page ? { kind: "ready", ...page, loadingMore: false } : { kind: "error" });
    });
    return () => {
      current = false;
    };
  }, [filters, withPending]);

  const loadMore = useCallback(async () => {
    if (state.kind !== "ready" || state.nextCursor === null) return;
    setState({ ...state, loadingMore: true });
    const page = await fetchPage(filters, state.nextCursor, withPending);
    setState(page ? { ...state, items: [...state.items, ...page.items], nextCursor: page.nextCursor, loadingMore: false } : { kind: "error" });
  }, [filters, state, withPending]);

  const period = state.kind === "ready" ? state.period : null;
  const everything = [...(pending?.items ?? []), ...(state.kind === "ready" ? state.items : [])];
  const update = (id: string, change: Partial<Transaction>) => {
    if (state.kind === "ready") setState({ ...state, items: state.items.map((t) => (t.id === id ? { ...t, ...change } : t)) });
    setPending((p) => (p === null ? p : { ...p, items: p.items.map((t) => (t.id === id ? { ...t, ...change } : t)) }));
  };
  // Hämtar om samma period, så att transaktioner som regeln ändrade visar sin nya kategori.
  const applied = (updated: number) => {
    toast.done(`${String(updated)} transaktioner fick den nya kategorin.`);
    setEditing(null);
    setFilters({ ...filters, period: period?.key ?? filters.period });
  };
  const toggle = (id: string) => {
    if (selected === null) return;
    const next = new Set(selected);
    if (!next.delete(id)) {
      // Gränsen syns i urvalet i stället för som en notis (KK-64-D).
      if (next.size >= MAX_SELECTED) return;
      next.add(id);
    }
    setHideFailed(null);
    setSelected(next);
  };
  /** Döljer eller visar de valda och hämtar om listan, så att de byter plats (KK-49). */
  const setHidden = async (hidden: boolean) => {
    if (selected === null || selected.size === 0) return;
    const ids = [...selected];
    setHideFailed(null);
    setBusy(true);
    const { status, body } = await postJson("/api/transactions/hide", { ids, hidden });
    setBusy(false);
    const updated = field(body, "updated");
    if (status !== 200 || typeof updated !== "number") {
      setHideFailed(hidden);
      return;
    }
    // Ångra gör det motsatta med samma transaktioner och hämtar om listan (KK-64-F).
    const undo = async () => {
      const result = await postJson("/api/transactions/hide", { ids, hidden: !hidden });
      if (result.status !== 200) {
        toast.problem("Det gick inte att ångra. Försök igen.");
        return;
      }
      setFilters((current) => ({ ...current }));
    };
    toast.done(
      hidden ? `${String(updated)} ${updated === 1 ? "transaktion är dold" : "transaktioner är dolda"}. De finns under Visa dolda.` : `${String(updated)} ${updated === 1 ? "transaktion visas" : "transaktioner visas"} igen.`,
      { undo: () => void undo() },
    );
    setSelected(null);
    setFilters({ ...filters, period: period?.key ?? filters.period });
  };
  const go = (months: number) => {
    if (period) setFilters({ ...filters, period: shiftPeriodKey(period.key, months) });
  };
  const onSearch = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilters({ ...filters, period: period?.key ?? filters.period, q: search });
  };
  const keep = { period: period?.key ?? filters.period };
  const editingTransaction = editing === null ? undefined : everything.find((t) => t.id === editing);
  const row = (t: Transaction) => (
    <TransactionRow
      key={t.id}
      transaction={t}
      categories={categories}
      selection={selected === null ? null : { selected: selected.has(t.id), onToggle: () => { toggle(t.id); } }}
      onEditCategory={() => { setEditing(t.id); }}
    />
  );
  const empty = state.kind === "ready" && state.items.length === 0 && (pending?.items.length ?? 0) === 0 && planned.length === 0;
  const refresh = () => { setFilters((current) => ({ ...current })); };
  // Det som banken redan visar räknas inte med i summan, eftersom transaktionen då redan är med (KK-57-C).
  const plannedTotal = planned.filter((p) => p.suggestion === null).reduce((sum, p) => sum + p.amountMinor, 0);

  return (
    <main>
      <div className="page-header">
        <h1>Transaktioner</h1>
        {/* Synkstatus här också, så att det går att synka härifrån (KK-64-A). */}
        <SyncStatus onDone={() => { setFilters((current) => ({ ...current })); }} />
      </div>
      <div className="ui-stack">
        {filters.categoryId && (
          <p className="ui-body" role="note">
            Visar {categories.names.get(filters.categoryId) ?? filters.categoryId} med underkategorier.{" "}
            <Button
              variant="quiet"
              onClick={() => {
                replaceUrl("/transaktioner");
                setFilters({ ...filters, ...keep, categoryId: null });
              }}
            >
              Visa alla
            </Button>
          </p>
        )}
        <PeriodNav period={period} onGo={go} />
        <AccountFilter choices={accounts} selected={filters.accountIds} onChange={(accountIds) => { setFilters({ ...filters, ...keep, accountIds }); }} />
        <form role="search" className="tx-search" onSubmit={onSearch}>
          <input type="search" className="ui-input" aria-label="Sök" placeholder="Sök motpart eller beskrivning" value={search} onChange={(e) => { setSearch(e.target.value); }} />
          <IconButton type="submit" label="Sök" icon={Search} />
        </form>
        <Switch
          checked={filters.hidden}
          onChange={(hidden) => {
            setSelected(null);
            setFilters({ ...filters, ...keep, hidden });
          }}
        >
          Visa dolda
        </Switch>
        <Switch checked={filters.uncategorized} onChange={(uncategorized) => { setFilters({ ...filters, ...keep, uncategorized }); }}>
          Bara okategoriserade
        </Switch>
        <Button icon={Plus} onClick={() => { setPlannedDraft({}); }}>
          Lägg till kommande post
        </Button>
        {selected === null ? (
          <Button onClick={() => { setSelected(new Set()); setEditing(null); }}>Välj flera</Button>
        ) : (
          <Card title="Valda transaktioner">
            <div className="ui-stack">
              <p className="ui-body">{selected.size === 0 ? "Välj transaktioner i listan." : `${String(selected.size)} valda`}</p>
              {selected.size >= MAX_SELECTED && <p className="ui-caption">Du kan välja högst {MAX_SELECTED} transaktioner åt gången.</p>}
              {hideFailed !== null && (
                <p role="alert" className="ui-field-error">
                  Det gick inte att ändra. Ingenting är ändrat.{" "}
                  <Button variant="quiet" busy={busy} onClick={() => void setHidden(hideFailed)}>
                    Försök igen
                  </Button>
                </p>
              )}
              <Button variant="primary" block busy={busy} disabled={selected.size === 0} onClick={() => void setHidden(!filters.hidden)}>
                {filters.hidden ? "Visa igen" : "Dölj"}
              </Button>
              <Button variant="quiet" block disabled={busy} onClick={() => { setSelected(null); }}>
                Avbryt
              </Button>
              {!filters.hidden && <p className="ui-caption">Dolda syns inte i listan och räknas inte i budget, översikt, insikter eller inkomst.</p>}
            </div>
          </Card>
        )}
      </div>

      {state.kind === "loading" && <Skeleton lines={6} />}
      {state.kind === "error" && <p role="alert">Det gick inte att hämta transaktionerna. Försök igen om en stund.</p>}
      {empty && (
        <EmptyState title={filters.hidden ? "Inga dolda transaktioner i perioden" : "Inga transaktioner i perioden"} icon={Receipt}>
          Byt period eller ta bort filtren för att se fler.
        </EmptyState>
      )}
      {state.kind === "ready" && ((pending?.items.length ?? 0) > 0 || planned.length > 0) && (
        <section className="tx-group" aria-label="Preliminärt">
          <h2 className="ui-caption tx-day">
            <span>Preliminärt</span>
            <span className="ui-amount">{`${String((pending?.items.length ?? 0) + planned.length)} · ${formatSek((pending?.totalMinor ?? 0) + plannedTotal)}`}</span>
          </h2>
          <ul className="ui-list">
            {(pending?.items ?? []).map(row)}
            {planned.map((p) => (
              <PlannedRow key={p.id} item={p} accounts={accounts} categories={categories} onOpen={() => { setPlannedDraft(p); }} onAnswered={refresh} />
            ))}
          </ul>
        </section>
      )}
      {state.kind === "ready" && state.items.length > 0 && (
        <ul className="tx-days">
          {groupByDay(state.items).map(([day, items]) => (
            <li key={day} data-day={day}>
              <h2 className="ui-caption tx-day">{formatDateShort(day)}</h2>
              <ul className="ui-list">{items.map(row)}</ul>
            </li>
          ))}
        </ul>
      )}
      {state.kind === "ready" && state.nextCursor !== null && (
        <Button block busy={state.loadingMore} onClick={() => void loadMore()}>
          {state.loadingMore ? "Hämtar…" : "Visa fler"}
        </Button>
      )}
      <PlannedSheet
        draft={plannedDraft}
        accounts={accounts}
        categories={categories}
        onClose={() => { setPlannedDraft(null); }}
        onSaved={() => {
          setPlannedDraft(null);
          refresh();
        }}
      />
      {editingTransaction && (
        <CategorySheet
          transactionId={editingTransaction.id}
          name={transactionName(editingTransaction)}
          counterparty={editingTransaction.counterparty}
          description={editingTransaction.description}
          options={categories.options}
          recent={recentCategoryIds(everything.filter((t) => t.id !== editingTransaction.id).map((t) => t.categoryId), categories.options)}
          onSaved={(categoryId) => { update(editingTransaction.id, { categoryId }); }}
          onApplied={applied}
          onClose={() => { setEditing(null); }}
        />
      )}
    </main>
  );
}
