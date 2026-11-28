// En rad i transaktionslistan (#253): motpart, etiketter i text, kategori och belopp med tecken. Hela raden leder till
// detaljsidan; kategorin byts med pennan i raden. I flerval (KK-49) finns en kryssruta i stället för pennan.
// Banktexter (motpart, meddelande) och kontonamn är användarens text och renderas som text (KK-30).
import { formatSek } from "@kronkoll/domain";
import { Pencil } from "lucide-react";
import { CategoryDot } from "../category-color.tsx";
import { Link } from "../router.tsx";
import { IconButton } from "../ui/Button.tsx";
import { Chip, type Tone } from "../ui/Chip.tsx";
import { signedAmount, transactionName, type Transaction } from "./transaction.ts";
import type { Categories } from "./categories.ts";

/** Etiketterna för en transaktion, som text och inte bara färg (KK-56, KK-39, KK-49, KK-55, KK-54). */
export function labelsOf(t: Transaction): { text: string; tone: Tone }[] {
  const labels: { text: string; tone: Tone }[] = [];
  if (t.status === "pending") labels.push({ text: "Preliminär", tone: "warning" });
  if (t.hidden) labels.push({ text: "Dold", tone: "neutral" });
  if (t.savingWithdrawal) labels.push({ text: "Uttag från sparande", tone: "primary" });
  if (!t.hidden) {
    if (t.manualTransfer === true) labels.push({ text: "Räknas inte", tone: "neutral" });
    else if (t.isInternalTransfer && !t.savingWithdrawal) labels.push({ text: "Intern överföring – räknas inte", tone: "neutral" });
  }
  if (t.knownAccountName !== null) labels.push({ text: `${t.amountMinor > 0 ? "Från" : "Till"}: ${t.knownAccountName}`, tone: "neutral" });
  if (t.split) labels.push({ text: "Uppdelad", tone: "neutral" });
  return labels;
}

export function TransactionRow(props: {
  transaction: Transaction;
  categories: Categories;
  /** Visas i flerval: en kryssruta i stället för pennan. */
  selection: { selected: boolean; onToggle: () => void } | null;
  onEditCategory: () => void;
}) {
  const { transaction: t, categories } = props;
  const name = transactionName(t);
  const category = t.categoryId === null ? null : (categories.names.get(t.categoryId) ?? null);
  const labels = labelsOf(t);
  const uncategorized = t.categoryId === null && !t.split;
  return (
    <li className={t.isInternalTransfer ? "tx-row tx-row-internal" : "tx-row"}>
      {props.selection && (
        <input type="checkbox" className="tx-check" aria-label={`Välj ${name}`} checked={props.selection.selected} onChange={props.selection.onToggle} />
      )}
      <Link to={`/transaktioner/${encodeURIComponent(t.id)}`} className="ui-row tx-link">
        <span className="ui-row-text">
          <span className="ui-row-label">{name}</span>
          <span className="ui-row-detail tx-meta">
            {t.categoryId !== null && category !== null && <CategoryDot categoryId={t.categoryId} parentOf={categories.parentOf} />}
            {category !== null && <span>{category}</span>}
            {uncategorized && <span>Okategoriserad</span>}
            {labels.map((l) => (
              <Chip key={l.text} tone={l.tone}>
                {l.text}
              </Chip>
            ))}
          </span>
        </span>
        <span className={t.amountMinor > 0 ? "ui-row-value ui-amount ui-amount-positive" : "ui-row-value ui-amount"}>{signedAmount(t.amountMinor, formatSek)}</span>
      </Link>
      {props.selection === null && !t.split && <IconButton label={`Ändra kategori för ${name}`} icon={Pencil} onClick={props.onEditCategory} />}
    </li>
  );
}
