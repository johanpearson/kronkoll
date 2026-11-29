// Egna kommande poster i gruppen Preliminärt (KK-57-B): märkta Planerad, och Försenad när datumet har passerat utan att någon
// transaktion kommit (KK-57-D). Liknar en banktransaktion en post visas frågan om de hör ihop, med knapparna Koppla och Nej. Inget
// kopplas automatiskt. Texten är användarens och renderas som text (KK-30).
import { formatDateShort, formatSek } from "@kronkoll/domain";
import type { AccountChoice } from "../accounts/account-filter.tsx";
import { postJson } from "../api.ts";
import { useToast } from "../toast.tsx";
import type { Categories } from "../transactions/categories.ts";
import { Button } from "../ui/Button.tsx";
import { Chip } from "../ui/Chip.tsx";
import type { Planned } from "./planned-data.ts";

export function PlannedRow(props: { item: Planned; accounts: readonly AccountChoice[]; categories: Categories; onOpen: () => void; onAnswered: () => void }) {
  const { item } = props;
  const toast = useToast();
  const account = props.accounts.find((a) => a.id === item.accountId)?.name;
  const category = item.categoryId === null ? null : (props.categories.names.get(item.categoryId) ?? null);
  const name = item.text === "" ? "Planerad post" : item.text;

  const answer = async (answerWith: "link" | "decline") => {
    if (!item.suggestion) return;
    const { status } = await postJson(`/api/planned/${encodeURIComponent(item.id)}/${answerWith}`, { transaction_id: item.suggestion.transactionId });
    if (status !== 200) {
      toast.problem("Det gick inte att svara. Försök igen.");
      return;
    }
    toast.done(answerWith === "link" ? "Posten är kopplad till transaktionen och borttagen." : "Okej, den frågan kommer inte igen.");
    props.onAnswered();
  };

  return (
    <li className="tx-row planned-row">
      <button type="button" className="ui-row tx-link" onClick={props.onOpen}>
        <span className="ui-row-text">
          <span className="ui-row-label">{name}</span>
          <span className="ui-row-detail tx-meta">
            <span>{formatDateShort(item.date)}</span>
            {account !== undefined && <span>{account}</span>}
            {category !== null && <span>{category}</span>}
            <Chip tone="primary">Planerad</Chip>
            {item.overdue && <Chip tone="danger">Försenad</Chip>}
          </span>
        </span>
        <span className={item.amountMinor > 0 ? "ui-row-value ui-amount ui-amount-positive" : "ui-row-value ui-amount"}>{`${item.amountMinor > 0 ? "+" : ""}${formatSek(item.amountMinor)}`}</span>
      </button>
      {item.suggestion && (
        <div className="planned-suggestion" role="group" aria-label={`Förslag för ${name}`}>
          <p className="ui-body">
            Liknar {item.suggestion.name === "" ? "en transaktion" : item.suggestion.name} den {formatDateShort(item.suggestion.date)} på {formatSek(item.suggestion.amountMinor)}. Hör de ihop?
          </p>
          <div className="ui-actions">
            <Button variant="primary" onClick={() => void answer("link")}>
              Koppla
            </Button>
            <Button variant="quiet" onClick={() => void answer("decline")}>
              Nej
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
