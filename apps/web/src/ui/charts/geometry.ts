// Geometrin i diagrammen: från belopp till koordinater i SVG. Ren matematik, så att den testas utan DOM.

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Staplar nerifrån och upp. Max är det största värdet om inget annat anges, t.ex. budgeten. */
export function barRects(values: readonly number[], box: { width: number; height: number; gap: number; max?: number | undefined }): Rect[] {
  if (values.length === 0) return [];
  const max = box.max ?? Math.max(0, ...values);
  const width = (box.width - box.gap * (values.length - 1)) / values.length;
  return values.map((value, i) => {
    const share = max > 0 ? Math.min(Math.max(value, 0) / max, 1) : 0;
    const height = round(share * box.height);
    return { x: round(i * (width + box.gap)), y: round(box.height - height), width: round(width), height };
  });
}

/** Hur mycket av ringens omkrets som ska vara tom: hela vid noll, ingen när målet är nått eller passerat. */
export function ringOffset(value: number, total: number, circumference: number): number {
  const share = total > 0 ? Math.min(Math.max(value / total, 0), 1) : 0;
  return round(circumference * (1 - share));
}

/**
 * Staplade staplar: varje kolumn är flera delar som ligger ovanpå varandra nerifrån och upp. Alla kolumner skalas mot den största
 * summan, om inget annat anges. Negativa delar och nollor blir tomma.
 */
export function stackedRects(columns: readonly (readonly number[])[], box: { width: number; height: number; gap: number; max?: number | undefined }): Rect[][] {
  const totals = columns.map((c) => c.reduce((sum, v) => sum + Math.max(v, 0), 0));
  const max = box.max ?? Math.max(0, ...totals);
  const slots = barRects(totals, { ...box, max });
  return columns.map((column, i) => {
    let top = box.height;
    return column.map((value) => {
      const height = max > 0 ? round((Math.max(value, 0) / max) * box.height) : 0;
      top = round(top - height);
      return { x: slots[i]?.x ?? 0, y: top, width: slots[i]?.width ?? 0, height };
    });
  });
}

export interface DonutSegment {
  /** Hur långt streckets synliga del är, i samma enhet som omkretsen. */
  readonly length: number;
  /** Var segmentet börjar längs omkretsen, så att en negativ offset flyttar det framåt. */
  readonly offset: number;
}

/**
 * Segmenten i en ring: lika långa som deras andel av summan, med ett litet mellanrum emellan. Negativa värden och nollor
 * får inget segment. Ger inga segment alls när summan är noll.
 */
export function donutSegments(values: readonly number[], circumference: number, gap: number): DonutSegment[] {
  const parts = values.map((v) => Math.max(v, 0));
  const total = parts.reduce((sum, v) => sum + v, 0);
  if (total <= 0) return [];
  const visible = parts.filter((v) => v > 0).length;
  // Med bara ett segment behövs inget mellanrum.
  const space = visible > 1 ? gap : 0;
  let start = 0;
  const result: DonutSegment[] = [];
  for (const part of parts) {
    if (part <= 0) continue;
    const share = (part / total) * circumference;
    result.push({ length: round(Math.max(share - space, 0)), offset: start === 0 ? 0 : round(-start) });
    start += share;
  }
  return result;
}

/** Punkterna till en <polyline>: jämnt över bredden, och y vänt så att större värden står högre. */
export function linePoints(values: readonly number[], box: { width: number; height: number }): string {
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const step = values.length > 1 ? box.width / (values.length - 1) : 0;
  return values
    .map((value, i) => {
      const x = values.length > 1 ? i * step : box.width / 2;
      const y = span > 0 ? box.height - ((value - min) / span) * box.height : box.height / 2;
      return `${String(round(x))},${String(round(y))}`;
    })
    .join(" ");
}
