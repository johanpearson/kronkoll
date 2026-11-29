// Kategorierna för korten på Översikt som visar kategorinamn. Hämtas när kortet visas, och utan dem visas ett allmänt namn.
import { useEffect, useState } from "react";
import { fetchCategories, NO_CATEGORIES, type Categories } from "../transactions/categories.ts";

export function useCategories(): Categories {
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
  return categories;
}
