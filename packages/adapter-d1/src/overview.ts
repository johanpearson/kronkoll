/**
 * Det översikten (KK-17) och Inställningar (#34) behöver utöver transaktionerna: kontonas saldon och
 * kopplingarnas status. Inget krypterat läses, så inga nycklar behövs. Transaktionerna hämtas med
 * `budgetRepository`.
 */
import type { D1Database } from "@cloudflare/workers-types";
import type { AccountRole, BalanceAccount, DailyFlow, OverviewAccount } from "@kronkoll/domain";
import { and, asc, desc, eq, gte, isNotNull, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { accounts, bankConnections, syncRuns, transactions } from "./schema.ts";

export interface OverviewAccountRow extends OverviewAccount, BalanceAccount {
  readonly id: string;
  /** Eget namn om det finns, annars bankens maskerade (KK-37). */
  readonly name: string;
  readonly bank: string | null;
  /** Kontots roll (KK-53). Uteslutna konton räknas inte in i saldot (KK-53-D). */
  readonly role: AccountRole;
}

export interface OverviewConnection {
  readonly id: string;
  readonly bank: string | null;
  readonly status: (typeof bankConnections.$inferSelect)["status"];
  readonly consentExpiresOn: string | null;
  /** ISO-tid för senaste lyckade synk, eller null. */
  readonly lastSuccessAt: string | null;
  /** Misslyckade synkar i rad sedan den senaste lyckade. */
  readonly consecutiveFailures: number;
  readonly accountCount: number;
}

export function overviewRepository(d1: D1Database) {
  const db = drizzle(d1);
  return {
    /**
     * Kontona med namn som de visas, bank, saldo (null om banken inte har lämnat något) med saldotyp, summan av
     * kontots preliminära, roll och om de räknas in (KK-38, KK-53-D, KK-56-F).
     */
    async accounts(): Promise<OverviewAccountRow[]> {
      const name = sql<string>`coalesce(${accounts.nickname}, ${accounts.displayName})`;
      // Tabellnamnen skrivs ut, eftersom Drizzle annars lämnar "id" okvalificerat i underfrågan.
      const pendingMinor = sql<number>`(SELECT coalesce(sum(amount_minor), 0) FROM transactions WHERE transactions.account_id = accounts.id AND transactions.status = 'pending')`.mapWith(Number);
      return db
        .select({
          id: accounts.id,
          name,
          bank: bankConnections.aspspName,
          balanceMinor: accounts.balanceMinor,
          balanceType: accounts.balanceType,
          pendingMinor,
          included: sql<boolean>`${accounts.role} <> 'excluded'`.mapWith(Boolean),
          role: accounts.role,
        })
        .from(accounts)
        .innerJoin(bankConnections, eq(accounts.connectionId, bankConnections.id))
        .orderBy(asc(bankConnections.aspspName), asc(name), asc(accounts.id))
        .all();
    },

    /**
     * Summan av de bokförda beloppen per dag från och med `from`, för konton som räknas med och har saldo (KK-60-D, KK-61-B).
     * Dagen är bokföringsdagen. Underlag för saldot över tid, som räknas bakåt från dagens saldo.
     */
    async dailyFlow(from: string): Promise<DailyFlow[]> {
      const date = sql<string>`coalesce(transactions.booking_date, transactions.transaction_date)`;
      return db
        .select({ date, amountMinor: sql<number>`sum(transactions.amount_minor)`.mapWith(Number) })
        .from(transactions)
        .innerJoin(accounts, eq(transactions.accountId, accounts.id))
        .where(and(eq(transactions.status, "booked"), ne(accounts.role, "excluded"), isNotNull(accounts.balanceMinor), gte(date, from)))
        .groupBy(date)
        .orderBy(asc(date))
        .all();
    },

    async connections(): Promise<OverviewConnection[]> {
      return db
        .select({
          id: bankConnections.id,
          bank: bankConnections.aspspName,
          status: bankConnections.status,
          consentExpiresOn: bankConnections.consentExpiresOn,
          lastSuccessAt: bankConnections.lastSuccessAt,
          consecutiveFailures: bankConnections.consecutiveFailures,
          // Kolumnerna skrivs med tabellnamn, eftersom Drizzle annars lämnar "id" okvalificerat i underfrågan.
          accountCount: sql<number>`(SELECT count(*) FROM accounts WHERE accounts.connection_id = bank_connections.id)`,
        })
        .from(bankConnections)
        .orderBy(asc(bankConnections.id))
        .all();
    },

    /** En kopplings konton med namn som de visas, typ och saldo, för sidan om kopplingen. */
    async connectionAccounts(connectionId: string): Promise<ConnectionAccount[]> {
      return db
        .select({
          id: accounts.id,
          name: sql<string>`coalesce(${accounts.nickname}, ${accounts.displayName})`,
          type: accounts.type,
          balanceMinor: accounts.balanceMinor,
        })
        .from(accounts)
        .where(eq(accounts.connectionId, connectionId))
        .orderBy(asc(accounts.displayName), asc(accounts.id))
        .all();
    },

    /** De senaste synkkörningarna för en koppling, nyast först (KK-7-A). Bara status och antal, ingen bankdata. */
    async syncRuns(connectionId: string, limit: number): Promise<SyncRunRow[]> {
      return db
        .select({
          kind: syncRuns.kind,
          status: syncRuns.status,
          startedAt: syncRuns.startedAt,
          finishedAt: syncRuns.finishedAt,
          newCount: syncRuns.newCount,
          updatedCount: syncRuns.updatedCount,
          errorCode: syncRuns.errorCode,
        })
        .from(syncRuns)
        .where(eq(syncRuns.connectionId, connectionId))
        .orderBy(desc(syncRuns.startedAt))
        .limit(limit)
        .all();
    },
  };
}

export interface ConnectionAccount {
  readonly id: string;
  /** Eget namn om det finns, annars bankens maskerade (KK-37). */
  readonly name: string;
  readonly type: (typeof accounts.$inferSelect)["type"];
  readonly balanceMinor: number | null;
}

export type SyncRunRow = Pick<
  typeof syncRuns.$inferSelect,
  "kind" | "status" | "startedAt" | "finishedAt" | "newCount" | "updatedCount" | "errorCode"
>;
