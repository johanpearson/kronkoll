// Översikten (#31, KK-17, KK-7-C, KK-8-A, KK-38) i ny design (#254, KK-60): saldot överst med en kontroll för Bokfört eller Med
// preliminära, saldo per konto med roll, periodens in och ut, kvar att spendera (bara med budget, KK-17-B) och trenden för tolv
// perioder. Utan bank visas en välkomstsida. Siffrorna kommer från API:t (GET /api/overview); vyn väljer bara vilket saldo som visas.
import { formatSek, type CardSetting, type OverviewCardId } from "@kronkoll/domain";
import { Settings, SlidersHorizontal } from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { field, getJson, patchJson } from "../api.ts";
import { IconButton } from "../icon-button.tsx";
import { Link, navigate } from "../router.tsx";
import { SyncStatus } from "../sync/SyncStatus.tsx";
import { toPeriod, type Period } from "../transactions/TransactionsView.tsx";
import { CountUp } from "../ui/charts/CountUp.tsx";
import { Chip } from "../ui/Chip.tsx";
import { List, ListRow } from "../ui/ListRow.tsx";
import { SegmentedControl } from "../ui/SegmentedControl.tsx";
import { Button } from "../ui/Button.tsx";
import { Card, EmptyState, Skeleton } from "../ui/Surface.tsx";
import { BUILT_CARDS, CARD_TITLES, readCards, UPCOMING_DAYS } from "./cards.ts";
import { CategoryCard, type CategorySpend } from "./CategoryCard.tsx";
import { BufferCard, type BufferData, type BufferPeriod } from "./BufferCard.tsx";
import { Customize } from "./Customize.tsx";
import { ComparisonCard, LargestCard, UpcomingCard, type Anomaly, type Largest, type Upcoming } from "./InsightCards.tsx";
import { HistoryCard, type BalancePoint } from "./HistoryCard.tsx";
import { balanceTotals, saveBalanceMode, shownBalance, storedBalanceMode, type BalanceAccount, type BalanceMode } from "./balance.ts";

/** Bytet av saldo ska kännas direkt (KK-60-C, KK-65-B). */
const SWITCH_MS = 250;

/** Varning när samtycket har så här många dagar kvar eller färre (KK-8-A). */
const CONSENT_WARNING_DAYS = 14;

interface TrendPoint {
  readonly period: string;
  readonly incomeMinor: number;
  readonly expenseMinor: number;
}

interface Connection {
  readonly id: string;
  readonly bank: string;
  readonly consentDaysLeft: number | null;
}

interface Overview {
  readonly period: Period;
  readonly incomeMinor: number;
  readonly expenseMinor: number;
  readonly budgetMinor: number;
  readonly leftMinor: number;
  readonly perDayMinor: number | null;
  readonly daysLeft: number;
  readonly lastSyncAt: string | null;
  /** Satt när service workern visar en sparad kopia utan nät (KK-25-B). */
  readonly offlineSavedAt: string | null;
  readonly connections: readonly Connection[];
  readonly accounts: readonly BalanceAccount[];
  readonly trend: readonly TrendPoint[];
  /** Korten i användarens ordning (KK-61-A). */
  readonly cards: readonly CardSetting[];
  /** Utgifter per huvudkategori och saldo per period. Saknas när kortet är av (KK-61-D). */
  readonly spending: readonly CategorySpend[] | null;
  readonly history: readonly BalancePoint[] | null;
  readonly anomalies: readonly Anomaly[] | null;
  readonly upcoming: readonly Upcoming[] | null;
  readonly largest: Largest | null;
  readonly buffer: BufferData | null;
}

const minor = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : 0);
const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);
const str = (value: unknown) => (typeof value === "string" ? value : "");
const optionalId = (value: unknown) => (typeof value === "string" ? value : null);
const bufferPeriod = (b: unknown): BufferPeriod => ({
  period: str(field(b, "period")),
  depositedMinor: minor(field(b, "deposited_minor")),
  withdrawnMinor: minor(field(b, "withdrawn_minor")),
  withdrawalCount: minor(field(b, "withdrawal_count")),
});

async function fetchOverview(): Promise<Overview | null> {
  const { status, body } = await getJson("/api/overview");
  const period = toPeriod(field(body, "period"));
  if (status !== 200 || !period) return null;
  const perDay = field(body, "left_per_day_minor");
  const lastSync = field(body, "last_sync_at");
  const offline = field(body, "offline_saved_at");
  return {
    period,
    cards: readCards(field(body, "cards")),
    spending: Array.isArray(field(body, "spending_by_category"))
      ? list(field(body, "spending_by_category")).map((c) => {
          const id = field(c, "category_id");
          return { categoryId: typeof id === "string" ? id : null, amountMinor: minor(field(c, "amount_minor")) };
        })
      : null,
    history: Array.isArray(field(body, "balance_history"))
      ? list(field(body, "balance_history")).map((b) => {
          const period = field(b, "period");
          return { period: typeof period === "string" ? period : "", balanceMinor: minor(field(b, "balance_minor")) };
        })
      : null,
    incomeMinor: minor(field(body, "income_minor")),
    expenseMinor: minor(field(body, "expense_minor")),
    budgetMinor: minor(field(body, "budget_minor")),
    leftMinor: minor(field(body, "left_to_spend_minor")),
    perDayMinor: typeof perDay === "number" ? perDay : null,
    daysLeft: minor(field(body, "days_left")),
    lastSyncAt: typeof lastSync === "string" ? lastSync : null,
    offlineSavedAt: typeof offline === "string" ? offline : null,
    connections: list(field(body, "connections")).map((c) => {
      const days = field(c, "consent_days_left");
      const bank = field(c, "bank");
      const id = field(c, "id");
      return { id: typeof id === "string" ? id : "", bank: typeof bank === "string" ? bank : "Banken", consentDaysLeft: typeof days === "number" ? days : null };
    }),
    accounts: list(field(body, "accounts")).map((a): BalanceAccount => {
      const id = field(a, "id");
      const name = field(a, "name");
      const bank = field(a, "bank");
      const balance = field(a, "balance_minor");
      const booked = field(a, "booked_minor");
      const available = field(a, "available_minor");
      const role = field(a, "role");
      const fallback = Number.isSafeInteger(balance) ? (balance as number) : null;
      return {
        id: typeof id === "string" ? id : "",
        name: typeof name === "string" ? name : "Konto",
        bank: typeof bank === "string" ? bank : null,
        role: role === "buffer" ? "buffer" : "spending",
        // En sparad kopia från före #252 har bara balance_minor. Då visas det för båda lägena.
        bookedMinor: Number.isSafeInteger(booked) ? (booked as number) : fallback,
        availableMinor: Number.isSafeInteger(available) ? (available as number) : fallback,
        plannedMinor: minor(field(a, "planned_minor")),
      };
    }),
    anomalies: Array.isArray(field(body, "anomalies"))
      ? list(field(body, "anomalies")).map((a) => ({
          categoryId: str(field(a, "category_id")),
          actualMinor: minor(field(a, "actual_minor")),
          baselineMinor: minor(field(a, "baseline_minor")),
          diffMinor: minor(field(a, "diff_minor")),
          pct: Number.isSafeInteger(field(a, "pct")) ? (field(a, "pct") as number) : null,
        }))
      : null,
    upcoming: Array.isArray(field(body, "upcoming"))
      ? list(field(body, "upcoming")).map((u) => ({
          name: str(field(u, "name")),
          yearly: field(u, "interval") === "yearly",
          amountMinor: minor(field(u, "amount_minor")),
          nextExpected: str(field(u, "next_expected")),
          yearlyMinor: minor(field(u, "yearly_minor")),
          planned: field(u, "planned") === true,
          overdue: field(u, "overdue") === true,
        }))
      : null,
    largest: field(body, "largest") === undefined || field(body, "largest") === null
      ? null
      : {
          expenses: list(field(field(body, "largest"), "expenses")).map((e) => ({
            id: str(field(e, "id")),
            name: str(field(e, "name")),
            amountMinor: minor(field(e, "amount_minor")),
            categoryId: optionalId(field(e, "category_id")),
            split: field(e, "split") === true,
          })),
          categories: list(field(field(body, "largest"), "categories")).map((c) => ({ categoryId: optionalId(field(c, "category_id")), amountMinor: minor(field(c, "amount_minor")) })),
        },
    buffer: field(body, "buffer") === undefined || field(body, "buffer") === null ? null : { ...bufferPeriod(field(body, "buffer")), trend: list(field(field(body, "buffer"), "trend")).map(bufferPeriod) },
    trend: list(field(body, "trend")).map((t) => {
      const period = field(t, "period");
      return { period: typeof period === "string" ? period : "", incomeMinor: minor(field(t, "income_minor")), expenseMinor: minor(field(t, "expense_minor")) };
    }),
  };
}

const syncTime = new Intl.DateTimeFormat("sv-SE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Stockholm" });
const monthName = new Intl.DateTimeFormat("sv-SE", { month: "long", timeZone: "UTC" });
const monthShort = new Intl.DateTimeFormat("sv-SE", { month: "narrow", timeZone: "UTC" });
const monthOf = (key: string, format: Intl.DateTimeFormat) => format.format(new Date(`${key}-01T00:00:00Z`));

/** In och ut per period som staplar. Samma siffror finns i textform för skärmläsare (KK-17-C). */
function TrendChart({ trend }: { trend: readonly TrendPoint[] }) {
  const max = Math.max(1, ...trend.flatMap((t) => [t.incomeMinor, t.expenseMinor]));
  const height = 80;
  const bar = (value: number) => Math.round((value / max) * height);
  return (
    <figure className="trend">
      <figcaption>
        In och ut, {trend.length} perioder
        <span className="legend" aria-hidden="true">
          <span className="in">In</span> <span className="out">Ut</span>
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${String(trend.length * 24)} ${String(height + 14)}`} aria-hidden="true">
        {trend.map((t, i) => (
          <g key={t.period} transform={`translate(${String(i * 24)} 0)`}>
            <rect className="in" x="3" y={height - bar(t.incomeMinor)} width="8" height={bar(t.incomeMinor)} rx="2" />
            <rect className="out" x="12" y={height - bar(t.expenseMinor)} width="8" height={bar(t.expenseMinor)} rx="2" />
            <text x="12" y={height + 12} textAnchor="middle">
              {monthOf(t.period, monthShort).toUpperCase()}
            </text>
          </g>
        ))}
      </svg>
      <ul className="visually-hidden">
        {trend.map((t) => (
          <li key={t.period}>
            {monthOf(t.period, monthName)}: in {formatSek(t.incomeMinor)}, ut {formatSek(t.expenseMinor)}
          </li>
        ))}
      </ul>
    </figure>
  );
}

const ROLE_LABEL = { spending: "Inkomst/Utgift", buffer: "Buffert" } as const;

function AccountList({ accounts, mode }: { accounts: readonly BalanceAccount[]; mode: BalanceMode }) {
  return (
    <Card title="Konton">
      <List label="Konton">
        {accounts.map((a) => {
          const value = shownBalance(a, mode);
          return (
            <ListRow
              key={a.id}
              label={a.name}
              detail={
                <>
                  {a.bank !== null && <>{a.bank} </>}
                  <Chip tone={a.role === "buffer" ? "primary" : "neutral"}>{ROLE_LABEL[a.role]}</Chip>
                </>
              }
              value={value === null ? "Saldo saknas" : formatSek(value)}
            />
          );
        })}
      </List>
    </Card>
  );
}

/** Saldot överst (KK-60-A): Inkomst/Utgift stort, Buffert under, och skillnaden mot bokfört i text när preliminära ingår. */
function BalanceCard({ accounts, mode, onMode }: { accounts: readonly BalanceAccount[]; mode: BalanceMode; onMode: (mode: BalanceMode) => void }) {
  const totals = balanceTotals(accounts, mode);
  let pending = "";
  if (mode === "available") {
    pending = totals.pendingMinor === 0 ? "Inga preliminära just nu" : `${totals.pendingMinor > 0 ? "+" : ""}${formatSek(totals.pendingMinor)} preliminärt`;
    // Egna kommande poster ingår i skillnaden, och det står i text (KK-57-C).
    if (totals.plannedMinor !== 0) pending += `, varav planerat ${totals.plannedMinor > 0 ? "+" : ""}${formatSek(totals.plannedMinor)}`;
  }
  return (
    <Card>
      <SegmentedControl
        label="Saldo"
        options={[
          { value: "booked", label: "Bokfört" },
          { value: "available", label: "Med preliminära" },
        ]}
        value={mode}
        onChange={onMode}
      />
      <div>
        <p className="ui-caption">Inkomst/Utgift</p>
        <p className="ui-display">
          <CountUp valueMinor={totals.spendingMinor} className="ui-amount" durationMs={SWITCH_MS} />
        </p>
        {pending !== "" && <p className="ui-body">{pending}</p>}
      </div>
      {totals.hasBuffer && (
        <p className="ui-body">
          Buffert <CountUp valueMinor={totals.bufferMinor} durationMs={SWITCH_MS} />
        </p>
      )}
      {totals.missing > 0 && (
        <p className="ui-caption">
          Saldo saknas för {String(totals.missing)} av {String(accounts.length)} konton, som inte ingår i summorna.
        </p>
      )}
    </Card>
  );
}

function SyncRow({ lastSyncAt }: { lastSyncAt: string | null }) {
  return (
    <div className="sync">
      <p>{lastSyncAt === null ? "Inte synkad än" : `Senast synkad ${syncTime.format(new Date(lastSyncAt))}`}</p>
    </div>
  );
}

/**
 * Rubriken med kugghjulet till Inställningar, som inte har någon egen flik (planens meny), och synkstatusen
 * (KK-64-A) när det finns något att synka.
 */
function Header({ title, sync }: { title: string; sync?: ReactNode }) {
  return (
    <div className="page-header">
      <h1>{title}</h1>
      <div className="page-header-actions">
        {sync}
        <IconButton label="Inställningar" icon={Settings} onClick={() => { navigate("/installningar"); }} />
      </div>
    </div>
  );
}

function Welcome() {
  return (
    <main>
      <Header title="Välkommen till Kronkoll" />
      <EmptyState title="Koppla ditt första konto" action={<Link to="/koppla">Koppla bank</Link>}>
        Då ser du saldo, budget och trender. Kronkoll kan bara läsa, aldrig betala.
      </EmptyState>
    </main>
  );
}

type State = { readonly kind: "loading" } | { readonly kind: "error" } | { readonly kind: "ready"; readonly overview: Overview };

export function OverviewView() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const [mode, setMode] = useState<BalanceMode>(storedBalanceMode);
  // Ordningen på korten medan den sparas, och efteråt tills översikten hämtas om (KK-61-A).
  const [layout, setLayout] = useState<CardSetting[] | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const chooseMode = (next: BalanceMode) => {
    setMode(next);
    saveBalanceMode(next);
  };

  useEffect(() => {
    let current = true;
    void fetchOverview().then((overview) => {
      if (current) setState(overview ? { kind: "ready", overview } : { kind: "error" });
    });
    return () => {
      current = false;
    };
  }, [reload]);

  const saveCards = (next: CardSetting[], previous: readonly CardSetting[]) => {
    setLayout(next);
    setSaveFailed(false);
    void patchJson("/api/settings", { overview_cards: next }).then(({ status }) => {
      if (status === 200) return;
      setLayout([...previous]);
      setSaveFailed(true);
    });
  };

  if (state.kind === "loading") return <main><Header title="Översikt" /><Skeleton lines={3} /></main>;
  if (state.kind === "error") return <main><Header title="Översikt" /><p role="alert">Det gick inte att hämta översikten. Försök igen om en stund.</p></main>;
  const o = state.overview;
  if (o.connections.length === 0) return <Welcome />;

  const used = o.budgetMinor === 0 ? 0 : Math.round((o.expenseMinor * 100) / o.budgetMinor);
  const cards = layout ?? o.cards;
  // Perioden som pågår och förra, ur trenden (KK-24-B). Utan två perioder finns inget att jämföra.
  const toTotals = (t: TrendPoint | undefined) => (t === undefined ? undefined : { incomeMinor: t.incomeMinor, expenseMinor: t.expenseMinor });
  const currentPeriod = toTotals(o.trend.at(-1));
  const previousPeriod = toTotals(o.trend.at(-2));
  // Kortet Buffert visas bara när det finns ett buffertkonto (KK-53).
  const hasBuffer = o.accounts.some((a) => a.role === "buffer");
  const cardNodes: Partial<Record<OverviewCardId, ReactNode>> = {
    left: o.budgetMinor !== 0 ? (
        <Card title={CARD_TITLES.left}>
          <p className={o.leftMinor < 0 ? "big-number over" : "big-number"}>
            {o.leftMinor < 0 ? `Över budget med ${formatSek(-o.leftMinor)}` : formatSek(o.leftMinor)}
          </p>
          {o.perDayMinor !== null && o.leftMinor > 0 && (
            <p>
              ≈ {formatSek(o.perDayMinor)} per dag i {String(o.daysLeft)} dagar
            </p>
          )}
          <progress className="budget-bar" aria-hidden="true" max={o.budgetMinor} value={Math.min(o.expenseMinor, o.budgetMinor)} />
          <small>{String(used)} % av periodens budget är använd</small>
        </Card>
    ) : null,
    categories: o.spending !== null ? (
      <Card title={CARD_TITLES.categories}>
        <CategoryCard spending={o.spending} />
      </Card>
    ) : null,
    "balance-history": o.history !== null ? (
      <Card title={CARD_TITLES["balance-history"]}>
        <HistoryCard points={o.history} />
      </Card>
    ) : null,
    comparison:
      o.anomalies !== null && previousPeriod !== undefined && currentPeriod !== undefined ? (
        <Card title={CARD_TITLES.comparison}>
          <ComparisonCard current={currentPeriod} previous={previousPeriod} anomalies={o.anomalies} />
        </Card>
      ) : null,
    upcoming: o.upcoming !== null ? (
      <Card title={CARD_TITLES.upcoming}>
        <UpcomingCard upcoming={o.upcoming} days={UPCOMING_DAYS} onChanged={() => { setReload((n) => n + 1); }} />
      </Card>
    ) : null,
    largest: o.largest !== null ? (
      <Card title={CARD_TITLES.largest}>
        <LargestCard largest={o.largest} />
      </Card>
    ) : null,
    buffer: o.buffer !== null && hasBuffer ? (
      <Card title={CARD_TITLES.buffer}>
        <BufferCard buffer={o.buffer} />
      </Card>
    ) : null,
    trend: o.trend.length > 0 ? (
        <Card title={CARD_TITLES.trend}>
          <TrendChart trend={o.trend} />
        </Card>
    ) : null,
  };
  const cardOrder = cards.filter((c) => c.visible && BUILT_CARDS.has(c.id));
  const expiring = o.connections.filter((c) => c.consentDaysLeft !== null && c.consentDaysLeft <= CONSENT_WARNING_DAYS);

  return (
    <main>
      <Header title="Översikt" sync={<SyncStatus lastSyncAt={o.lastSyncAt} onDone={() => { setReload((n) => n + 1); }} />} />
      <p>{monthOf(o.period.key, monthName).replace(/^./u, (c) => c.toUpperCase())}</p>
      {o.offlineSavedAt && (
        <p className="note" role="note">
          Offline – visar data från {syncTime.format(new Date(o.offlineSavedAt))}.
        </p>
      )}
      <SyncRow lastSyncAt={o.lastSyncAt} />
      {expiring.map((c) => (
        <p key={c.id} role="alert">
          {(c.consentDaysLeft ?? 0) < 0
            ? `Samtycket för ${c.bank} har gått ut, så inget nytt hämtas. `
            : `Kopplingen till ${c.bank} går ut om ${String(c.consentDaysLeft)} dagar. `}
          <Link to={`/installningar/koppling/${encodeURIComponent(c.id)}`}>Förnya med BankID</Link>
        </p>
      ))}
      <BalanceCard accounts={o.accounts} mode={mode} onMode={chooseMode} />
      <Card title="Den här perioden">
        <List label="Periodens in och ut">
          <ListRow label="In" value={formatSek(o.incomeMinor)} />
          <ListRow label="Ut" value={formatSek(o.expenseMinor)} />
        </List>
      </Card>
      {o.accounts.length > 0 && <AccountList accounts={o.accounts} mode={mode} />}
      {cardOrder.map((card) => (
        <Fragment key={card.id}>{cardNodes[card.id]}</Fragment>
      ))}
      <p>
        <Button variant="secondary" icon={SlidersHorizontal} onClick={() => { setCustomizing(true); }}>
          Anpassa
        </Button>
      </p>
      <Customize open={customizing} cards={cards} error={saveFailed} onChange={(next) => { saveCards(next, cards); }} onClose={() => { setCustomizing(false); }} />
    </main>
  );
}
