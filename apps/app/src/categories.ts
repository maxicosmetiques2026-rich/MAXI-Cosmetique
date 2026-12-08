// Catégories rangées par enseigne (migration 00070) : le Bazar et MAXI Cosmétique ont chacun les leurs.
export const CHAMPS_CATEGORIE = 'id, nom, parent_id, enseigne_id';
/** Catégories d'une enseigne : les siennes et les communes (enseigne_id vide, ex. « Sans catégorie »). Le Bazar ne voit
 *  pas les catégories de MAXI Cosmétique, et inversement. Sans enseigne connue (lieu sans enseigne), tout reste visible. */
export function categoriesDeLEnseigne<C extends { enseigne_id?: string | null }>(categories: C[], enseigne: string | null | undefined): C[] {
  return enseigne ? categories.filter((c) => !c.enseigne_id || c.enseigne_id === enseigne) : categories;
}
