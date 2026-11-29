// Budgeten som diagram (KK-66): en ring per huvudkategori i kategorifärgerna överst, där en kontroll byter mellan hur planen
// fördelar pengarna och hur utfallet gjorde det, och under den en stapel per kategori som fylls till utfallet mot planen. Den
// preliminära delen av utfallet syns i stapeln och i siffrorna (KK-56-D). Över planen visas med färg och text. Ett tryck på en
// kategori öppnar dess transaktioner med underkategorier. Utan budget visas utfallet och Plan är avstängd (KK-66-E).
import { formatSek } from "@kronkoll/domain";
import { useState } from "react";
import type { Budget, Group } from "../budget/budget-data.ts";
import { categoryColor, CategoryDot } from "../category-color.tsx";
import { Link } from "../router.tsx";
import type { Categories } from "../transactions/categories.ts";
import { DonutChart } from "../ui/charts/Charts.tsx";
import { chartTiming, useReveal } from "../ui/charts/reveal.ts";
import { SegmentedControl } from "../ui/SegmentedControl.tsx";
import { Card } from "../ui/Surface.tsx";

type Mode = "plan" | "actual";

/** Ett belopp i procent av ett annat, högst 100. */
const share = (part: number, whole: number) => (whole > 0 ? Math.min(Math.max((part / whole) * 100, 0), 100) : 0);

function Row({ group, periodKey, categories, mode }: { group: Group; periodKey: string; categories: Categories; mode: Mode }) {
  const name = categories.names.get(group.categoryId) ?? "Kategori";
  const planned = group.budgetMinor ?? 0;
  const left = group.remainingMinor;
  const booked = group.actualMinor - group.pendingMinor;
  const parts = [`Utfall ${formatSek(group.actualMinor)}`];
  if (group.pendingMinor > 0) parts.push(`varav preliminärt ${formatSek(group.pendingMinor)}`);
  let status: string | null = null;
  if (planned > 0 && left !== null) status = group.over ? `över med ${formatSek(-left)}` : `kvar ${formatSek(left)}`;
  else if (group.actualMinor > 0) status = "ingen budget";
  return (
    <li>
      <Link to={`/transaktioner?period=${encodeURIComponent(periodKey)}&kategori=${encodeURIComponent(group.categoryId)}`} className="ui-budget-row">
        <span className="ui-budget-head">
          <span>
            <CategoryDot categoryId={group.categoryId} parentOf={categories.parentOf} />
            {name}
          </span>
          <span className="ui-amount">{mode === "plan" ? formatSek(planned) : formatSek(group.actualMinor)}</span>
        </span>
        {planned > 0 && (
          <span className={group.over ? "ui-meter ui-meter-over" : "ui-meter"} aria-hidden="true">
            <span className="ui-meter-fill" style={{ width: `${String(share(booked, planned))}%` }} />
            {group.pendingMinor > 0 && <span className="ui-meter-fill ui-meter-pending" style={{ width: `${String(share(group.actualMinor, planned) - share(booked, planned))}%` }} />}
          </span>
        )}
        <span className="ui-row-detail">
          {parts.join(" (")}
          {parts.length > 1 ? ")" : ""}
          {status !== null && " · "}
          {status !== null && <span className={group.over ? "ui-over" : undefined}>{status}</span>}
          {group.percent !== null && ` · ${String(group.percent)} %`}
        </span>
      </Link>
    </li>
  );
}

export function BudgetChart({ budget, categories }: { budget: Budget; categories: Categories }) {
  const hasPlan = budget.groups.some((g) => (g.budgetMinor ?? 0) > 0);
  const [mode, setMode] = useState<Mode>(hasPlan ? "plan" : "actual");
  const shown: Mode = hasPlan ? mode : "actual";
  const ref = useReveal<HTMLUListElement>((list) => {
    list.querySelectorAll(".ui-meter-fill").forEach((fill, i) => {
      fill.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], chartTiming(i * 30));
    });
  });

  const value = (g: Group) => (shown === "plan" ? (g.budgetMinor ?? 0) : g.actualMinor);
  const colorOf = (id: string) => categoryColor(id, categories.parentOf);
  const nameOf = (id: string) => categories.names.get(id) ?? "Kategori";
  const parts = [
    ...budget.groups.map((g) => ({ label: nameOf(g.categoryId), valueMinor: value(g), color: colorOf(g.categoryId) })),
    ...(shown === "actual" && budget.uncategorizedMinor > 0 ? [{ label: "Okategoriserat", valueMinor: budget.uncategorizedMinor, color: "grey" }] : []),
  ].sort((a, b) => b.valueMinor - a.valueMinor);

  const planned = budget.totalBudgetMinor;
  const actual = budget.totalActualMinor;
  const total = shown === "plan" ? planned : actual;
  const difference = planned - actual;
  const sub = shown === "plan" ? "planerat" : hasPlan ? (difference >= 0 ? `kvar ${formatSek(difference)}` : `över med ${formatSek(-difference)}`) : "utgifter";
  const ordered = [...budget.groups].sort((a, b) => value(b) - value(a) || b.actualMinor - a.actualMinor);

  return (
    <Card>
      <SegmentedControl
        label="Fördelning"
        options={[
          { value: "plan", label: "Plan", disabled: !hasPlan },
          { value: "actual", label: "Utfall" },
        ]}
        value={shown}
        onChange={setMode}
      />
      {!hasPlan && <p className="ui-caption">Ingen budget för perioden</p>}
      <DonutChart
        label={shown === "plan" ? "Budgeten per huvudkategori" : "Utfallet per huvudkategori"}
        parts={parts}
        center={
          <>
            <span className="ui-display ui-amount ui-donut-total">{formatSek(total)}</span>
            <span className={shown === "actual" && hasPlan && difference < 0 ? "ui-caption ui-over" : "ui-caption"}>{sub}</span>
          </>
        }
      />
      {budget.groups.length > 0 && (
        <ul ref={ref} className="ui-budget-list" aria-label="Budget per kategori">
          {ordered.map((g) => (
            <Row key={g.categoryId} group={g} periodKey={budget.period.key} categories={categories} mode={shown} />
          ))}
        </ul>
      )}
    </Card>
  );
}
