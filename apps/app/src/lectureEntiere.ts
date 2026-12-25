// Le serveur ne renvoie jamais plus de 1 000 lignes par lecture, quel que soit le `.limit()` demandé, et il ne le
// signale pas : au-delà, des produits semblaient sans prix d'achat, sans stock, ou absents de la caisse (décembre 2026).
// `toutLire` demande les pages l'une après l'autre jusqu'à la dernière.

const TAILLE_PAGE = 1000;

interface ErreurLecture { message?: string; code?: string }
interface Page<T> { data: T[] | null; error: ErreurLecture | null }

/**
 * Lit une liste en entier. La requête doit être triée sur une clé unique (sinon une ligne peut être
 * sautée ou lue deux fois entre deux pages) et appliquer `.range(de, a)`.
 * Une page en erreur fait échouer toute la lecture : mieux vaut une erreur visible qu'une liste incomplète.
 */
export async function toutLire<T>(lirePage: (de: number, a: number) => PromiseLike<Page<T>>): Promise<Page<T>> {
  let lignes: T[] = [];
  for (let de = 0; ; de += TAILLE_PAGE) {
    const { data, error } = await lirePage(de, de + TAILLE_PAGE - 1);
    if (error) return { data: null, error };
    lignes = [...lignes, ...(data ?? [])];
    if ((data?.length ?? 0) < TAILLE_PAGE) return { data: lignes, error: null };
  }
}
