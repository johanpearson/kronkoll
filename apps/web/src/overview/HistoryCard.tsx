// Saldo över tid (KK-61-B kort 3): saldot vid slutet av varje period som linje. D1 sparar inga saldon från förr, så saldot är
// uträknat bakåt från dagens bokförda saldo och transaktionerna, och kortet säger det.
import { formatSek } from "@kronkoll/domain";
import { LineChart } from "../ui/charts/Charts.tsx";

export interface BalancePoint {
  readonly period: string;
  readonly balanceMinor: number;
}

const month = new Intl.DateTimeFormat("sv-SE", { month: "long", year: "numeric", timeZone: "UTC" });

export function HistoryCard({ points }: { points: readonly BalancePoint[] }) {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) return <p className="ui-body">Saldot över tid saknas än.</p>;
  const label = (key: string) => month.format(new Date(`${key}-01T00:00:00Z`));
  return (
    <>
      <LineChart label="Saldo vid periodens slut" points={points.map((p) => ({ label: label(p.period), valueMinor: p.balanceMinor }))} />
      <p className="ui-caption">
        Från {formatSek(first.balanceMinor)} i {label(first.period)} till {formatSek(last.balanceMinor)} nu. Uträknat bakåt från dagens bokförda saldo och transaktionerna.
      </p>
    </>
  );
}
