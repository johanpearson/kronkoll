/**
 * Korten på Översikt (KK-61-A): vilka som visas och i vilken ordning. Valet sparas i inställningarna så att det följer
 * med till andra enheter. Ett sparat val kan vara äldre än korten, så det normaliseras alltid vid läsning.
 */
export const OVERVIEW_CARD_IDS = ["left", "categories", "balance-history", "comparison", "upcoming", "largest", "buffer", "trend"] as const;

export type OverviewCardId = (typeof OVERVIEW_CARD_IDS)[number];

export interface CardSetting {
  readonly id: OverviewCardId;
  readonly visible: boolean;
}

const isCardId = (value: unknown): value is OverviewCardId => (OVERVIEW_CARD_IDS as readonly unknown[]).includes(value);

/** Alla kort på, i ordningen i KK-61-B. */
export function defaultCardLayout(): CardSetting[] {
  return OVERVIEW_CARD_IDS.map((id) => ({ id, visible: true }));
}

/**
 * Gör om ett sparat eller inskickat värde till en komplett lista: användarens ordning för kort som den känner till,
 * okända kort och dubbletter bort, och kort som saknas (nya sedan valet sparades) sist och på.
 */
export function normalizeCardLayout(value: unknown): CardSetting[] {
  const seen = new Set<OverviewCardId>();
  const kept: CardSetting[] = [];
  for (const item of Array.isArray(value) ? (value as unknown[]) : []) {
    if (typeof item !== "object" || item === null || !("id" in item) || !isCardId(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    kept.push({ id: item.id, visible: !("visible" in item) || item.visible !== false });
  }
  return [...kept, ...OVERVIEW_CARD_IDS.filter((id) => !seen.has(id)).map((id) => ({ id, visible: true }))];
}

/** Flyttar kortet ett steg, -1 uppåt och 1 nedåt. Står det redan i änden är listan oförändrad. */
export function moveCard(layout: readonly CardSetting[], id: OverviewCardId, step: -1 | 1): CardSetting[] {
  const from = layout.findIndex((c) => c.id === id);
  const to = from + step;
  const next = [...layout];
  const moved = next[from];
  const other = next[to];
  if (moved === undefined || other === undefined) return next;
  next[from] = other;
  next[to] = moved;
  return next;
}

/** Flyttar kortet till en plats i listan, för dra och släpp. Okänt kort eller plats utanför listan ändrar ingenting. */
export function moveCardTo(layout: readonly CardSetting[], id: OverviewCardId, index: number): CardSetting[] {
  const from = layout.findIndex((c) => c.id === id);
  const next = [...layout];
  if (from < 0 || !Number.isInteger(index) || index < 0 || index >= layout.length) return next;
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(index, 0, moved);
  return next;
}

export function setCardVisible(layout: readonly CardSetting[], id: OverviewCardId, visible: boolean): CardSetting[] {
  return layout.map((c) => (c.id === id ? { id, visible } : c));
}
