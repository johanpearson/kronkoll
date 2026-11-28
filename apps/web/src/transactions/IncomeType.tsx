// Inkomsttyp för en inbetalning (#40, KK-22-A): lön, föräldrapenning eller övrigt. Ett val sparas direkt
// med PATCH /api/transactions/{id} och lär appen en regel som också gäller tidigare inbetalningar från
// samma avsändare.
import { useState } from "react";
import { field, patchJson } from "../api.ts";
import { useToast } from "../toast.tsx";
import { Button } from "../ui/Button.tsx";
import { Card } from "../ui/Surface.tsx";

export type IncomeType = "salary" | "parental_benefit" | "other";

export const INCOME_TYPES: readonly { value: IncomeType; label: string }[] = [
  { value: "salary", label: "Lön" },
  { value: "parental_benefit", label: "Föräldrapenning" },
  { value: "other", label: "Övrigt" },
];

const SOURCE: Record<string, string> = { template: "mall", learned: "inlärd regel", manual: "vald av dig", none: "automatiskt" };

/** "Lön (vald av dig)", eller "Inte klassad". */
export function incomeLabel(type: IncomeType | null, source: string): string {
  const label = INCOME_TYPES.find((t) => t.value === type)?.label;
  return label === undefined ? "Inte klassad" : `${label} (${SOURCE[source] ?? "okänd källa"})`;
}

export function IncomeTypePicker(props: { transactionId: string; value: IncomeType | null; onSaved: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  // Valet syns direkt och går tillbaka om det inte går att spara.
  const [selected, setSelected] = useState<IncomeType | null>(props.value);
  // Ett fel visas vid valet och ligger kvar med Försök igen (KK-64-D).
  const [failed, setFailed] = useState<IncomeType | null>(null);

  const choose = async (type: IncomeType) => {
    const before = selected;
    setSelected(type);
    setFailed(null);
    setBusy(true);
    const { status, body } = await patchJson(`/api/transactions/${encodeURIComponent(props.transactionId)}`, { income_type: type });
    setBusy(false);
    if (status !== 200) {
      setSelected(before);
      setFailed(type);
      return;
    }
    const updated = field(body, "updated");
    const others = typeof updated === "number" && updated > 0 ? ` ${String(updated)} tidigare inbetalningar fick samma typ.` : "";
    toast.done(`Inkomsttypen är sparad.${others}`);
    props.onSaved();
  };

  return (
    <Card title="Inkomsttyp">
      <fieldset className="ui-stack income-types" disabled={busy}>
        <legend className="ui-visually-hidden">Inkomsttyp</legend>
        <ul className="ui-list">
          {INCOME_TYPES.map((t) => (
            <li key={t.value}>
              <label className="ui-row cat-option">
                <input type="radio" name="income-type" checked={selected === t.value} onChange={() => void choose(t.value)} />
                <span className="ui-row-text">
                  <span className="ui-row-label">{t.label}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className="ui-caption">Valet gäller även tidigare och kommande inbetalningar från samma avsändare.</p>
        {failed !== null && (
          <p role="alert" className="ui-field-error">
            Det gick inte att spara inkomsttypen.{" "}
            <Button variant="quiet" onClick={() => void choose(failed)}>
              Försök igen
            </Button>
          </p>
        )}
      </fieldset>
    </Card>
  );
}
