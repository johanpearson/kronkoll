// Inkomsthistorik (#40, KK-22-B) i ny design (#258): netto per månad de senaste tolv månaderna, uppdelat på lön,
// föräldrapenning och övrigt, som staplat diagram och som lista, nyast först. Klassningen görs i synken
// (#198). Ett tryck på en månad visar inbetalningarna som räknas som inkomst den månaden (KK-46), med var pengarna kom ifrån
// (känt eller uteslutet konto, KK-54, KK-53), och ett tryck på en inbetalning öppnar ett ark där inkomsttypen ändras.
import { formatDateShort, formatSek } from "@kronkoll/domain";
import { useEffect, useState } from "react";
import { field, getJson } from "../api.ts";
import { Link } from "../router.tsx";
import { IncomeTypePicker, incomeLabel, type IncomeType } from "../transactions/IncomeType.tsx";
import { Button } from "../ui/Button.tsx";
import { StackedBarChart } from "../ui/charts/Charts.tsx";
import { Chip } from "../ui/Chip.tsx";
import { List, ListRow } from "../ui/ListRow.tsx";
import { Sheet } from "../ui/Modal.tsx";
import { Card, Skeleton } from "../ui/Surface.tsx";

export interface IncomeMonth {
  readonly period: string;
  readonly salaryMinor: number;
  readonly benefitMinor: number;
  readonly otherMinor: number;
}

const int = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : 0);

export function toIncomeMonths(body: unknown): IncomeMonth[] | null {
  const months = field(body, "months");
  if (!Array.isArray(months)) return null;
  return months
    .flatMap((m) => {
      const period = field(m, "period");
      return typeof period === "string"
        ? [{ period, salaryMinor: int(field(m, "salary_minor")), benefitMinor: int(field(m, "parental_benefit_minor")), otherMinor: int(field(m, "other_minor")) }]
        : [];
    })
    .sort((a, b) => b.period.localeCompare(a.period));
}

const MONTH = new Intl.DateTimeFormat("sv-SE", { month: "long", year: "numeric", timeZone: "UTC" });
const monthName = (period: string) => MONTH.format(new Date(`${period}-01T00:00:00Z`)).replace(/^./u, (c) => c.toUpperCase());

interface IncomeItem {
  readonly id: string;
  readonly date: string;
  readonly amountMinor: number;
  readonly name: string;
  readonly type: IncomeType | null;
  readonly source: string;
  readonly pending: boolean;
  /** Det kända kontot inbetalningen kommer från (KK-54). */
  readonly knownAccount: string | null;
  /** Det uteslutna kontot inbetalningen kommer från (KK-53). */
  readonly excludedAccount: string | null;
}

const TYPES = new Set<unknown>(["salary", "parental_benefit", "other"]);
const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null);

/** Posterna bakom en månad. Banktexterna är opålitlig indata och visas bara som text (KK-30). */
function toItems(body: unknown): IncomeItem[] | null {
  const items = field(body, "items");
  if (!Array.isArray(items)) return null;
  return items.flatMap((raw): IncomeItem[] => {
    const id = field(raw, "id");
    const date = field(raw, "date");
    const amount = field(raw, "amount_minor");
    if (typeof id !== "string" || typeof date !== "string" || !Number.isSafeInteger(amount)) return [];
    const type = field(raw, "income_type");
    const source = field(raw, "income_source");
    const name = text(field(raw, "counterparty")) ?? text(field(raw, "description")) ?? "Okänd avsändare";
    return [
      {
        id,
        date,
        amountMinor: amount as number,
        name,
        type: TYPES.has(type) ? (type as IncomeType) : null,
        source: typeof source === "string" ? source : "",
        pending: field(raw, "status") === "pending",
        knownAccount: text(field(raw, "from_known_account")),
        excludedAccount: text(field(raw, "from_excluded_account")),
      },
    ];
  });
}

type ItemsState = { readonly kind: "loading" } | { readonly kind: "error" } | { readonly kind: "ready"; readonly items: readonly IncomeItem[] };

/** Arket för en inbetalning: inkomsttypen ändras här, som på transaktionens sida, och därifrån går det att öppna transaktionen. */
function ItemSheet({ item, onClose, onChanged }: { item: IncomeItem | null; onClose: () => void; onChanged: () => void }) {
  return (
    <Sheet open={item !== null} title={item?.name ?? ""} onClose={onClose}>
      {item && (
        <>
          <p className="ui-body">
            {formatSek(item.amountMinor)} · {formatDateShort(item.date)}
          </p>
          <IncomeTypePicker transactionId={item.id} value={item.type} onSaved={onChanged} />
          <p>
            <Link to={`/transaktioner/${encodeURIComponent(item.id)}`}>Öppna transaktionen</Link>
          </p>
        </>
      )}
    </Sheet>
  );
}

function MonthItems({ period, reload, onChanged }: { period: string; reload: number; onChanged: () => void }) {
  const [state, setState] = useState<ItemsState>({ kind: "loading" });
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void getJson(`/api/income/${encodeURIComponent(period)}`).then(({ status, body }) => {
      const items = status === 200 ? toItems(body) : null;
      if (current) setState(items ? { kind: "ready", items } : { kind: "error" });
    });
    return () => {
      current = false;
    };
  }, [period, reload]);
  if (state.kind === "loading") return <Skeleton lines={2} />;
  if (state.kind === "error") return <p role="alert">Det gick inte att hämta inbetalningarna. Försök igen om en stund.</p>;
  if (state.items.length === 0) return <p className="ui-body">Inga inbetalningar räknas som inkomst den månaden.</p>;
  const item = state.items.find((i) => i.id === editing) ?? null;
  return (
    <>
      <List label={`Inbetalningar ${monthName(period)}`}>
        {state.items.map((i) => (
          <ListRow
            key={i.id}
            label={i.name}
            detail={
              <>
                {formatDateShort(i.date)} · {incomeLabel(i.type, i.source)}
                {i.knownAccount !== null && <Chip tone="primary">{`Från ${i.knownAccount}`}</Chip>}
                {i.excludedAccount !== null && <Chip>{`Från ${i.excludedAccount} (uteslutet)`}</Chip>}
                {i.pending && <Chip tone="warning">Preliminär – väntar på bokföring</Chip>}
              </>
            }
            value={formatSek(i.amountMinor)}
            onClick={() => {
              setEditing(i.id);
            }}
          />
        ))}
      </List>
      <ItemSheet
        item={item}
        onClose={() => {
          setEditing(null);
        }}
        onChanged={() => {
          setEditing(null);
          onChanged();
        }}
      />
    </>
  );
}

function MonthRow({ m, reload, onChanged }: { m: IncomeMonth; reload: number; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const parts = [
    ["Lön", m.salaryMinor],
    ["Föräldrapenning", m.benefitMinor],
    ["Övrigt", m.otherMinor],
  ].filter(([, amount]) => amount !== 0) as [string, number][];
  const name = monthName(m.period);
  return (
    <li className="ui-income-month">
      <div className="ui-income-head">
        <span className="ui-row-label">{name}</span>
        <span className="ui-row-value ui-amount">{formatSek(m.salaryMinor + m.benefitMinor + m.otherMinor)}</span>
      </div>
      <span className="ui-row-detail">{parts.length === 0 ? "Ingen inkomst" : parts.map(([label, amount]) => `${label} ${formatSek(amount)}`).join(" · ")}</span>
      {parts.length > 0 && (
        <div>
          <Button
            variant="quiet"
            onClick={() => {
              setOpen(!open);
            }}
            expanded={open}
          >
            {open ? `Dölj det som räknas i ${name.toLowerCase()}` : `Visa det som räknas i ${name.toLowerCase()}`}
          </Button>
        </div>
      )}
      {open && <MonthItems period={m.period} reload={reload} onChanged={onChanged} />}
    </li>
  );
}

type State = { readonly kind: "loading" } | { readonly kind: "error" } | { readonly kind: "ready"; readonly months: readonly IncomeMonth[] };

const SHORT = new Intl.DateTimeFormat("sv-SE", { month: "short", timeZone: "UTC" });
const short = (period: string) => SHORT.format(new Date(`${period}-01T00:00:00Z`)).replace(".", "").toUpperCase();

/** Lön, föräldrapenning och övrigt, äldst till vänster (KK-22-B). Färgen är aldrig det enda: förklaringen och listan har namnen. */
export function IncomeChart({ months }: { months: readonly IncomeMonth[] }) {
  const columns = [...months].reverse().map((m) => ({
    label: short(m.period),
    parts: [
      { label: "Lön", valueMinor: m.salaryMinor, color: "blue" },
      { label: "Föräldrapenning", valueMinor: m.benefitMinor, color: "green" },
      { label: "Övrigt", valueMinor: m.otherMinor, color: "gold" },
    ],
  }));
  return <StackedBarChart label="Netto per månad" columns={columns} />;
}

export function IncomeHistory() {
  const [state, setState] = useState<State>({ kind: "loading" });
  // Räknas upp när en inkomsttyp ändrats, så att månaderna och posterna hämtas om.
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    void getJson("/api/income").then(({ status, body }) => {
      const months = status === 200 ? toIncomeMonths(body) : null;
      if (current) setState(months ? { kind: "ready", months } : { kind: "error" });
    });
    return () => {
      current = false;
    };
  }, [reload]);

  return (
    <div className="ui-stack">
      {state.kind === "loading" && <Skeleton lines={4} />}
      {state.kind === "error" && <p role="alert">Det gick inte att hämta inkomsterna. Försök igen om en stund.</p>}
      {state.kind === "ready" && (
        <>
          {state.months.some((m) => m.salaryMinor + m.benefitMinor + m.otherMinor > 0) && (
            <Card title="Netto per månad">
              <IncomeChart months={state.months} />
            </Card>
          )}
          <Card title="Historik">
            <ul aria-label="Inkomst per månad" className="ui-income-list">
              {state.months.map((m) => (
                <MonthRow
                  key={m.period}
                  m={m}
                  reload={reload}
                  onChanged={() => {
                    setReload((n) => n + 1);
                  }}
                />
              ))}
            </ul>
            <p className="ui-caption">Netto efter skatt, så som det kommer in på kontot.</p>
          </Card>
        </>
      )}
    </div>
  );
}
