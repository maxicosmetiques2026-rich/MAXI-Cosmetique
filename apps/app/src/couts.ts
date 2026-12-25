import { avecCopie } from './fileVentes';
import { supabase } from './supabase';
import { toutLire } from './lectureEntiere';

// Prix d'achat : la base ne les donne qu'à la direction, aux gérantes, comptables et
// gestionnaires de stock (fonction couts_produits). Pour les autres, la liste est vide.

export async function chargerCouts(): Promise<Record<string, number>> {
  const { data } = await avecCopie('couts-produits', () => toutLire<{ produit_id: string; prix_achat: number }>((de, a) => supabase.rpc('couts_produits').order('produit_id').range(de, a)));
  return Object.fromEntries(((data ?? []) as { produit_id: string; prix_achat: number }[]).map((c) => [c.produit_id, c.prix_achat]));
}

/** Ajoute le prix d'achat connu à chaque produit (null s'il n'est pas visible). */
export function avecCouts<T extends { id: string }>(produits: T[], couts: Record<string, number>): (T & { prix_achat: number | null })[] {
  return produits.map((p) => ({ ...p, prix_achat: couts[p.id] ?? null }));
}
