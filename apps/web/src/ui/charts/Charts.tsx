// Diagram i designsystemet (KK-65-B): staplar, ring och linje i egen SVG, utan bibliotek, så att de
// fungerar med den strikta CSP:n. Varje diagram är en bild med namn för skärmläsare och har en dold
// lista med värdena, eftersom en bild inte går att läsa siffra för siffra.
import { formatSek } from "@kronkoll/domain";
import type { ReactNode } from "react";
import { barRects, donutSegments, linePoints, ringOffset, stackedRects } from "./geometry.ts";
import { chartTiming, useReveal } from "./reveal.ts";

interface Point {
  readonly label: string;
  readonly valueMinor: number;
}

function Values(props: { label: string; points: readonly Point[] }) {
  return (
    <ul className="ui-visually-hidden" aria-label={props.label}>
      {props.points.map((p) => (
        <li key={p.label}>{`${p.label}: ${formatSek(p.valueMinor)}`}</li>
      ))}
    </ul>
  );
}

const W = 320;
const H = 120;

/** Staplar, t.ex. utgifter per period. Max kan sättas till budgeten så att staplarna jämförs mot den. */
export function BarChart(props: { label: string; bars: readonly Point[]; maxMinor?: number }) {
  const ref = useReveal<SVGSVGElement>((svg) => {
    svg.querySelectorAll("rect").forEach((rect, i) => {
      rect.animate([{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], chartTiming(i * 30));
    });
  });
  const rects = barRects(
    props.bars.map((b) => b.valueMinor),
    { width: W, height: H, gap: 6, max: props.maxMinor },
  );
  return (
    <figure className="ui-chart">
      <svg ref={ref} className="ui-bars" viewBox={`0 0 ${String(W)} ${String(H)}`} role="img" aria-label={props.label}>
        {rects.map((r, i) => (
          <rect key={props.bars[i]?.label ?? i} x={r.x} y={r.y} width={r.width} height={r.height} rx={4} />
        ))}
      </svg>
      <div className="ui-chart-labels" aria-hidden="true">
        {props.bars.map((b) => (
          <span key={b.label}>{b.label}</span>
        ))}
      </div>
      <Values label={props.label} points={props.bars} />
    </figure>
  );
}

export interface StackedPart {
  readonly label: string;
  readonly valueMinor: number;
  /** Kategorifärgens namn (klassen cat-<namn> sätter färgen), samma för samma sorts del i alla kolumner. */
  readonly color: string;
}

export interface StackedColumn {
  readonly label: string;
  /** Delarna nerifrån och upp. */
  readonly parts: readonly StackedPart[];
}

/**
 * Staplar där varje stapel är flera delar ovanpå varandra, t.ex. inkomst per månad uppdelad på lön, föräldrapenning och övrigt. Färgen
 * är aldrig det enda som skiljer delarna åt: förklaringen under diagrammet och den dolda listan har namnen. Staplarna växer fram från
 * botten första gången de syns.
 */
export function StackedBarChart(props: { label: string; columns: readonly StackedColumn[] }) {
  const ref = useReveal<SVGSVGElement>((svg) => {
    svg.querySelectorAll("rect").forEach((rect, i) => {
      rect.animate([{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], chartTiming(i * 12));
    });
  });
  const rects = stackedRects(
    props.columns.map((c) => c.parts.map((p) => p.valueMinor)),
    { width: W, height: H, gap: 6 },
  );
  const legend = [...new Map(props.columns.flatMap((c) => c.parts).map((p) => [p.label, p.color])).entries()];
  return (
    <figure className="ui-chart">
      <svg ref={ref} className="ui-bars ui-stacked" viewBox={`0 0 ${String(W)} ${String(H)}`} role="img" aria-label={props.label}>
        {props.columns.map((column, i) =>
          column.parts.map((part, j) => {
            const r = rects[i]?.[j];
            return r === undefined || r.height === 0 ? null : <rect key={`${column.label}-${part.label}`} className={`cat-${part.color}`} x={r.x} y={r.y} width={r.width} height={r.height} />;
          }),
        )}
      </svg>
      <div className="ui-chart-labels" aria-hidden="true">
        {props.columns.map((c) => (
          <span key={c.label}>{c.label}</span>
        ))}
      </div>
      <ul className="ui-legend" aria-hidden="true">
        {legend.map(([label, color]) => (
          <li key={label}>
            <span className={`cat-dot cat-${color}`} />
            {label}
          </li>
        ))}
      </ul>
      <ul className="ui-visually-hidden" aria-label={props.label}>
        {props.columns.map((c) => (
          <li key={c.label}>{`${c.label}: ${c.parts.filter((p) => p.valueMinor !== 0).map((p) => `${p.label} ${formatSek(p.valueMinor)}`).join(", ") || "ingen inkomst"}`}</li>
        ))}
      </ul>
    </figure>
  );
}

const R = 52;
const C = Math.round(2 * Math.PI * R * 100) / 100;

/** En ring som fylls mot ett mål, t.ex. hur mycket av budgeten som är använd. Röd när målet är passerat. */
export function RingChart(props: { label: string; valueMinor: number; totalMinor: number; center?: string }) {
  const offset = ringOffset(props.valueMinor, props.totalMinor, C);
  const ref = useReveal<SVGSVGElement>((svg) => {
    svg.querySelector(".ui-ring-value")?.animate([{ strokeDashoffset: C }, { strokeDashoffset: offset }], chartTiming());
  });
  const over = props.valueMinor > props.totalMinor;
  return (
    <figure className="ui-chart ui-ring">
      <svg ref={ref} viewBox="0 0 120 120" role="img" aria-label={`${props.label}: ${formatSek(props.valueMinor)} av ${formatSek(props.totalMinor)}`}>
        <circle className="ui-ring-track" cx={60} cy={60} r={R} />
        <circle className={over ? "ui-ring-value ui-ring-over" : "ui-ring-value"} cx={60} cy={60} r={R} strokeDasharray={C} strokeDashoffset={offset} />
      </svg>
      {props.center !== undefined && (
        <span className="ui-ring-center" aria-hidden="true">
          {props.center}
        </span>
      )}
    </figure>
  );
}

export interface DonutPart {
  readonly label: string;
  readonly valueMinor: number;
  /** Kategorifärgens namn, t.ex. "green" (klassen cat-green sätter färgen). */
  readonly color: string;
}

/** Mellanrummet mellan segmenten, i samma enhet som omkretsen. */
const DONUT_GAP = 2;

/**
 * En ring i flera färger, ett segment per del i förhållande till summan, t.ex. budgeten per kategori. Mitten kan ha text.
 * Segmenten ritas i sitt slutläge och växer fram vid första visningen. Siffrorna finns också som dold lista.
 */
export function DonutChart(props: { label: string; parts: readonly DonutPart[]; center?: ReactNode }) {
  const ref = useReveal<SVGSVGElement>((svg) => {
    svg.querySelectorAll<SVGCircleElement>(".ui-donut-segment").forEach((circle, i) => {
      const length = circle.getAttribute("data-length") ?? "0";
      circle.animate([{ strokeDasharray: `0 ${String(C)}` }, { strokeDasharray: `${length} ${String(C)}` }], chartTiming(i * 40));
    });
  });
  const shown = props.parts.filter((p) => p.valueMinor > 0);
  const segments = donutSegments(
    shown.map((p) => p.valueMinor),
    C,
    DONUT_GAP,
  );
  return (
    <figure className="ui-chart ui-donut">
      <svg ref={ref} viewBox="0 0 120 120" role="img" aria-label={props.label}>
        <circle className="ui-ring-track" cx={60} cy={60} r={R} />
        {segments.map((s, i) => (
          <circle
            key={shown[i]?.label ?? i}
            className={`ui-donut-segment cat-${shown[i]?.color ?? "grey"}`}
            cx={60}
            cy={60}
            r={R}
            data-length={s.length}
            strokeDasharray={`${String(s.length)} ${String(C)}`}
            strokeDashoffset={s.offset}
          />
        ))}
      </svg>
      {props.center !== undefined && <span className="ui-donut-center">{props.center}</span>}
      <Values label={props.label} points={shown.map((p) => ({ label: p.label, valueMinor: p.valueMinor }))} />
    </figure>
  );
}

/** En linje genom punkterna, t.ex. saldot över tid. Ritas fram från vänster. */
export function LineChart(props: { label: string; points: readonly Point[] }) {
  const ref = useReveal<SVGSVGElement>((svg) => {
    svg.querySelector("polyline")?.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], chartTiming());
  });
  const points = linePoints(
    props.points.map((p) => p.valueMinor),
    { width: W, height: H - 8 },
  );
  return (
    <figure className="ui-chart">
      <svg ref={ref} className="ui-line" viewBox={`0 -4 ${String(W)} ${String(H)}`} role="img" aria-label={props.label}>
        <polyline points={points} pathLength={1} strokeDasharray={1} />
      </svg>
      <Values label={props.label} points={props.points} />
    </figure>
  );
}
