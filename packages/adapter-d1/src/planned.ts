/**
 * Egna kommande poster i D1 (KK-57). Matchningen mot bankens transaktioner görs i domänen (`suggestLinks`); här sparas posterna och
 * de banktransaktioner som kan likna dem hämtas. Texten är användarens och renderas som text (KK-30).
 */
import type { D1Database } from "@cloudflare/workers-types";
import { PLANNED_WINDOW_DAYS, addDays, type BankCandidate, type PlannedItem } from "@kronkoll/domain";
import { and, asc, between, eq, inArray, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { plannedItems, transactions } from "./schema.ts";

/** Listan med nej-sagda transaktioner ur kolumnen. En trasig lista räknas som tom. */
function parseDeclined(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

const columns = {
  id: plannedItems.id,
  accountId: plannedItems.accountId,
  date: plannedItems.date,
  amountMinor: plannedItems.amountMinor,
  categoryId: plannedItems.categoryId,
  text: plannedItems.text,
  declined: plannedItems.declined,
};

const toItem = ({ declined, ...rest }: { id: string; accountId: string; date: string; amountMinor: number; categoryId: string | null; text: string; declined: string }): PlannedItem => ({
  ...rest,
  declinedIds: parseDeclined(declined),
});

const day = sql<string>`coalesce(${transactions.bookingDate}, ${transactions.transactionDate})`;

export function plannedRepository(d1: D1Database) {
  const db = drizzle(d1);
  return {
    /** Alla poster, äldst datum först. */
    async list(): Promise<PlannedItem[]> {
      const rows = await db.select(columns).from(plannedItems).orderBy(asc(plannedItems.date), asc(plannedItems.id)).all();
      return rows.map(toItem);
    },

    async get(id: string): Promise<PlannedItem | null> {
      const [row] = await db.select(columns).from(plannedItems).where(eq(plannedItems.id, id)).all();
      return row ? toItem(row) : null;
    },

    /** Lägger till posten, eller ändrar den om id:t finns. Ändras något som avgör matchningen glöms nej-svaren. Sant om den var ny. */
    async save(item: PlannedItem): Promise<boolean> {
      const existing = await this.get(item.id);
      const fields = { accountId: item.accountId, date: item.date, amountMinor: item.amountMinor, categoryId: item.categoryId, text: item.text };
      const changed = existing !== null && (existing.date !== item.date || existing.amountMinor !== item.amountMinor || existing.accountId !== item.accountId);
      const declined = JSON.stringify(existing === null || changed ? [] : existing.declinedIds);
      await db.insert(plannedItems).values({ id: item.id, ...fields, declined }).onConflictDoUpdate({ target: plannedItems.id, set: { ...fields, declined } }).run();
      return existing === null;
    },

    /** Sant om posten fanns. */
    async remove(id: string): Promise<boolean> {
      const existing = await this.get(id);
      if (!existing) return false;
      await db.delete(plannedItems).where(eq(plannedItems.id, id)).run();
      return true;
    },

    /** Kom ihåg att användaren sagt nej till att koppla posten till transaktionen. */
    async decline(id: string, transactionId: string): Promise<boolean> {
      const existing = await this.get(id);
      if (!existing) return false;
      const declined = JSON.stringify([...new Set([...existing.declinedIds, transactionId])]);
      await db.update(plannedItems).set({ declined }).where(eq(plannedItems.id, id)).run();
      return true;
    },

    /**
     * Banktransaktioner som kan likna posterna: på samma konton, inom fönstret runt posternas datum, utan borttagna, dolda och interna.
     * Domänen väljer sedan vilken som passar.
     */
    async candidates(items: readonly PlannedItem[]): Promise<BankCandidate[]> {
      if (items.length === 0) return [];
      const dates = items.map((i) => i.date).sort();
      const from = addDays(dates[0] ?? "", -PLANNED_WINDOW_DAYS);
      const to = addDays(dates.at(-1) ?? "", PLANNED_WINDOW_DAYS);
      const accountIds = [...new Set(items.map((i) => i.accountId))];
      return db
        .select({
          id: transactions.id,
          accountId: transactions.accountId,
          date: day,
          amountMinor: transactions.amountMinor,
          categoryId: transactions.categoryId,
          counterpartyNorm: transactions.counterpartyNorm,
          description: transactions.description,
        })
        .from(transactions)
        .where(and(inArray(transactions.accountId, accountIds), ne(transactions.status, "removed"), eq(transactions.hidden, false), eq(transactions.isInternalTransfer, false), between(day, from, to)))
        .orderBy(asc(day), asc(transactions.id))
        .all();
    },
  };
}
