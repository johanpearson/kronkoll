// Utgifter per kategori den här perioden (KK-61-B kort 2): ett stapeldiagram i kategorifärgerna som visar hur utgifterna fördelar sig
// och en rad per huvudkategori. Ett tryck på en rad öppnar Transaktioner filtrerad på kategorin. Raderna är samma uppgifter som
// diagrammet i text, så diagrammet är dolt för skärmläsare. Kategorinamn är användarens egna och visas som text (KK-30).
import { formatSek } from "@kronkoll/domain";
import { useEffect, useState } from "react";
import { categoryColor, CategoryDot } from "../category-color.tsx";
import { fetchCategories, NO_CATEGORIES, type Categories } from "../transactions/categories.ts";
import { chartTiming, useReveal } from "../ui/charts/reveal.ts";
import { List, ListRow } from "../ui/ListRow.tsx";

export interface CategorySpend {
  /** Null för utgifter utan kategori. */
  readonly categoryId: string | null;
  readonly amountMinor: number;
}

/** Så många kategorier visas för sig. Resten läggs ihop på en rad. */
const SHOWN = 6;

export function CategoryCard({ spending }: { spending: readonly CategorySpend[] }) {
  const [categories, setCategories] = useState<Categories>(NO_CATEGORIES);
  useEffect(() => {
    let current = true;
    void fetchCategories().then((fetched) => {
      if (current) setCategories(fetched);
    });
    return () => {
      current = false;
    };
  }, []);
  const ref = useReveal<HTMLDivElement>((bar) => {
    for (const [i, segment] of [...bar.children].entries()) {
      segment.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], chartTiming(i * 40));
    }
  });

  const total = spending.reduce((sum, s) => sum + s.amountMinor, 0);
  if (total <= 0) return <p className="ui-body">Inga utgifter den här perioden än.</p>;
  const shown = spending.slice(0, SHOWN);
  const restMinor = spending.slice(SHOWN).reduce((sum, s) => sum + s.amountMinor, 0);
  const percent = (amountMinor: number) => `${String(Math.round((amountMinor * 100) / total))} %`;
  const color = (id: string | null) => (id === null ? "grey" : categoryColor(id, categories.parentOf));
  const name = (id: string | null) => (id === null ? "Okategoriserat" : (categories.names.get(id) ?? "Kategori"));

  return (
    <>
      <div ref={ref} className="ui-share-bar" aria-hidden="true">
        {shown.map((s) => (
          <span key={s.categoryId ?? "none"} className={`cat-${color(s.categoryId)}`} style={{ flexGrow: s.amountMinor }} />
        ))}
        {restMinor > 0 && <span className="cat-grey" style={{ flexGrow: restMinor }} />}
      </div>
      <List label="Utgifter per kategori">
        {shown.map((s) => (
          <ListRow
            key={s.categoryId ?? "none"}
            to={s.categoryId === null ? "/transaktioner?okategoriserade=1" : `/transaktioner?kategori=${encodeURIComponent(s.categoryId)}`}
            label={
              <>
                {s.categoryId === null ? <span className="cat-dot cat-grey" aria-hidden="true" /> : <CategoryDot categoryId={s.categoryId} parentOf={categories.parentOf} />}
                {name(s.categoryId)}
              </>
            }
            detail={percent(s.amountMinor)}
            value={formatSek(s.amountMinor)}
          />
        ))}
        {restMinor > 0 && <ListRow label="Övriga kategorier" detail={percent(restMinor)} value={formatSek(restMinor)} />}
      </List>
    </>
  );
}
