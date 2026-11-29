// Korten på Översikt (KK-61): namn, vilka som finns i appen än och hur ordningen läses ur API:t. Ett kort som API:t känner till men
// som inte är byggt i webben än (nyare API) ritas inte och visas inte i Anpassa.
import { normalizeCardLayout, OVERVIEW_CARD_IDS, type CardSetting, type OverviewCardId } from "@kronkoll/domain";

export const CARD_TITLES: Record<OverviewCardId, string> = {
  left: "Kvar att spendera",
  categories: "Utgifter per kategori",
  "balance-history": "Saldo över tid",
  comparison: "Jämfört med förra perioden",
  upcoming: "Kommande dragningar",
  largest: "Största utgifterna",
  buffer: "Buffert",
  trend: "Trend in och ut",
};

/** Korten som webben kan rita. Alla kort i domänen är byggda. */
export const BUILT_CARDS: ReadonlySet<OverviewCardId> = new Set<OverviewCardId>(OVERVIEW_CARD_IDS);

export const readCards = (value: unknown): CardSetting[] => normalizeCardLayout(value);

/** Så många dagar framåt kommande dragningar visas, som i API:t. */
export const UPCOMING_DAYS = 30;
