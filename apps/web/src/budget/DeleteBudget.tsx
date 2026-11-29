// Ta bort en periods budget (KK-40). Frågan säger vad som tas bort och vad som inte ändras, och
// ingenting händer förrän användaren bekräftar. Utfallet och andra perioder rörs aldrig.
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { deleteJson } from "../api.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Modal.tsx";

export function DeleteBudget(props: { periodKey: string; lineCount: number; onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    const { status } = await deleteJson(`/api/budgets/${encodeURIComponent(props.periodKey)}`);
    setBusy(false);
    if (status === 204) props.onDeleted();
    else setError("Det gick inte att ta bort budgeten. Ingenting är ändrat. Försök igen.");
  };

  const categories = `${String(props.lineCount)} ${props.lineCount === 1 ? "kategori" : "kategorier"}`;
  return (
    <>
      <Button variant="danger" icon={Trash2} onClick={() => { setAsking(true); }}>
        Ta bort budget
      </Button>
      <Dialog
        open={asking}
        title="Ta bort budgeten för perioden?"
        onClose={() => {
          setAsking(false);
        }}
        actions={
          <>
            <Button variant="quiet" disabled={busy} onClick={() => { setAsking(false); }}>
              Avbryt
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void remove()}>
              {busy ? "Tar bort…" : "Ta bort budget"}
            </Button>
          </>
        }
      >
        <p>Budgeten för {categories} tas bort. Utfallet och transaktionerna ändras inte, och andra perioder påverkas inte.</p>
        {error && <p role="alert">{error}</p>}
      </Dialog>
    </>
  );
}
