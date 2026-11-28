// Kategorierna för kategorival och namn (#32, #251): namn per id, det som går att välja i användarens ordning, och det som går att budgetera.
import { sortCategories, type Category } from "@kronkoll/domain";
import { field, getJson } from "../api.ts";
import type { CategoryOption } from "./CategorySheet.tsx";

export interface Categories {
  /** Namn per id, t.ex. "Mat › Livsmedel", även för arkiverade. */
  readonly names: ReadonlyMap<string, string>;
  /** Det som går att välja: inte arkiverade, sorterade efter namn. */
  readonly options: readonly CategoryOption[];
  /** Det som går att budgetera: valbara utgiftskategorier, i samma ordning (KK-20-A). */
  readonly budgetable: readonly CategoryOption[];
  /** Huvudkategorin för varje kategori, eller null för en huvudkategori. */
  readonly parentOf: ReadonlyMap<string, string | null>;
}

export const NO_CATEGORIES: Categories = { names: new Map(), options: [], budgetable: [], parentOf: new Map() };

/** Kategorierna, eller inga om de inte går att hämta. Listan fungerar ändå. */
export async function fetchCategories(): Promise<Categories> {
  const { status, body } = await getJson("/api/categories");
  const items = field(body, "items");
  if (status !== 200 || !Array.isArray(items)) return NO_CATEGORIES;
  const all: Category[] = [];
  for (const item of items) {
    const id = field(item, "id");
    const name = field(item, "name");
    const parent = field(item, "parent_id");
    const position = field(item, "position");
    if (typeof id === "string" && typeof name === "string") {
      all.push({
        id,
        name,
        parentId: typeof parent === "string" ? parent : null,
        kind: field(item, "kind") === "expense" ? "expense" : "income",
        archived: field(item, "archived") === true,
        ...(typeof position === "number" ? { position } : {}),
      });
    }
  }
  const byId = new Map(all.map((c) => [c.id, c]));
  const names = new Map(
    all.map((c) => {
      const parentName = c.parentId === null ? undefined : byId.get(c.parentId)?.name;
      return [c.id, parentName === undefined ? c.name : `${parentName} › ${c.name}`];
    }),
  );
  // Användarens ordning (#251): huvudkategorierna i sin ordning, var och en följd av sina underkategorier.
  const sorted = sortCategories(all);
  const mains = sorted.filter((c) => c.parentId === null || !byId.has(c.parentId));
  const ordered = mains.flatMap((main) => [main, ...sorted.filter((c) => c.parentId === main.id)]);
  const options = ordered.filter((c) => !c.archived).map((c) => ({ id: c.id, label: names.get(c.id) ?? c.id }));
  const parentOf = new Map(all.map((c) => [c.id, c.parentId]));
  const expense = new Set(all.filter((c) => c.kind === "expense").map((c) => c.id));
  return { names, options, budgetable: options.filter((o) => expense.has(o.id)), parentOf };
}
