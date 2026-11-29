// Buffert (KK-55-A, KK-61-B kort 7): vad som satts in på bufferten och tagits ut den här perioden, antal uttag och insatt per period
// för de tolv senaste. Uttag är varken inkomst eller utgift, men syns här så att de inte glöms.
import { formatSek } from "@kronkoll/domain";
import { BarChart } from "../ui/charts/Charts.tsx";
import { List, ListRow } from "../ui/ListRow.tsx";

export interface BufferPeriod {
  readonly period: string;
  readonly depositedMinor: number;
  readonly withdrawnMinor: number;
  readonly withdrawalCount: number;
}

export interface BufferData extends BufferPeriod {
  readonly trend: readonly BufferPeriod[];
}

const monthShort = new Intl.DateTimeFormat("sv-SE", { month: "short", timeZone: "UTC" });

export function BufferCard({ buffer }: { buffer: BufferData }) {
  return (
    <>
      <List label="Buffert den här perioden">
        <ListRow label="Insatt" value={formatSek(buffer.depositedMinor)} />
        <ListRow label="Uttaget" detail={`${String(buffer.withdrawalCount)} uttag`} value={formatSek(buffer.withdrawnMinor)} />
      </List>
      {buffer.trend.length > 0 && (
        <BarChart
          label="Insatt på bufferten per period"
          bars={buffer.trend.map((t) => ({ label: monthShort.format(new Date(`${t.period}-01T00:00:00Z`)), valueMinor: t.depositedMinor }))}
        />
      )}
    </>
  );
}
