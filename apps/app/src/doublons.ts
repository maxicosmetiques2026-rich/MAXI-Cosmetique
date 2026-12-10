// Repérage des produits probablement en double (même article saisi sous deux noms).
// Comparaison sur une « clé » : minuscules, sans accents, sans espaces ni ponctuation.

export interface ProduitCompare { id: string; nom: string; variante: string | null; prix_vente?: number; categorie?: string }

export const cleProduit = (nom: string, variante?: string | null) =>
  `${nom} ${variante ?? ''}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Distance d'édition bornée : renvoie max + 1 dès que l'écart dépasse max (rapide sur un gros catalogue). */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prec = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cour = [i];
    let mini = i;
    for (let j = 1; j <= b.length; j++) {
      cour[j] = Math.min(prec[j] + 1, cour[j - 1] + 1, prec[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      mini = Math.min(mini, cour[j]);
    }
    if (mini > max) return max + 1;
    prec = cour;
  }
  return prec[b.length];
}

/** Deux clés désignent probablement le même article. */
export function semblables(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  // Les nombres (contenance, prix, taille) doivent être identiques : « Savon 500 » ≠ « Savon 1500 ».
  if (a.replace(/[^0-9]/g, '') !== b.replace(/[^0-9]/g, '')) return false;
  const court = a.length <= b.length ? a : b;
  // Fautes de frappe : 1 lettre d'écart pour un nom court, 2 au-delà de 10 lettres.
  const tolere = court.length >= 10 ? 2 : court.length >= 6 ? 1 : 0;
  return tolere > 0 && distance(a, b, tolere) <= tolere;
}

/** Groupes de produits semblables (2 ou plus), les plus gros d'abord. */
export function groupesDoublons<T extends ProduitCompare>(produits: T[]): T[][] {
  const cles = produits.map((p) => cleProduit(p.nom, p.variante));
  const parent = produits.map((_, i) => i);
  const racine = (i: number): number => (parent[i] === i ? i : (parent[i] = racine(parent[i])));
  for (let i = 0; i < produits.length; i++) {
    for (let j = i + 1; j < produits.length; j++) {
      // Même article = même prix de vente (sauf fiche sans prix) : des prix différents signalent des tailles différentes.
      const pi = produits[i].prix_vente ?? 0, pj = produits[j].prix_vente ?? 0;
      // Même rayon aussi (« Sans catégorie » = rayon pas encore choisi) : « NEOCELL » gel ≠ « NEOCELL » pommade.
      const ci = produits[i].categorie ?? '', cj = produits[j].categorie ?? '';
      const memeRayon = ci === cj || !ci || !cj || ci === 'Sans catégorie' || cj === 'Sans catégorie';
      if ((pi === pj || !pi || !pj) && memeRayon && semblables(cles[i], cles[j])) parent[racine(j)] = racine(i);
    }
  }
  const groupes = new Map<number, T[]>();
  produits.forEach((p, i) => { const r = racine(i); groupes.set(r, [...(groupes.get(r) ?? []), p]); });
  return [...groupes.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
}

/** Produits existants au nom proche de celui qu'on s'apprête à créer. */
export function prochesDe<T extends ProduitCompare>(nom: string, variante: string, produits: T[], sauf?: string): T[] {
  const cle = cleProduit(nom, variante);
  if (cle.length < 4) return [];
  return produits.filter((p) => p.id !== sauf && semblables(cle, cleProduit(p.nom, p.variante))).slice(0, 3);
}
