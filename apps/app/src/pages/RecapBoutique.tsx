import { useEffect, useState } from 'react';
import type { Lieu } from '../lieux';
import { periodeMois } from '../Periode';
import { supabase } from '../supabase';
import { Barres, Repartition } from './Analyses';

// Récapitulatif de la boutique en graphiques (mois en cours) : ce qui se vend le mieux
// et comment les clients paient. S'ajoute au tableau de bord de la boutique.
const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n));

export function RecapBoutique({ lieu }: { lieu: Lieu }) {
  const [donnees, setDonnees] = useState<{ top: { nom: string; quantite: number; montant: number }[]; especes: number; mobile: number } | null>(null);
  useEffect(() => {
    let vivant = true;
    const p = periodeMois();
    (async () => {
      const v = await supabase.from('ventes').select('id, montant_especes, montant_mobile').eq('boutique_id', lieu.id).eq('statut', 'validee')
        .gte('realisee_le', p.debut.toISOString()).lt('realisee_le', p.fin.toISOString()).limit(5000);
      const ventes = (v.data ?? []) as { id: string; montant_especes: number; montant_mobile: number }[];
      const cumul = new Map<string, { nom: string; quantite: number; montant: number }>();
      for (let i = 0; i < ventes.length && i < 3000; i += 300) {
        const l = await supabase.from('lignes_vente').select('quantite, prix_unitaire, produit_id, produit:produits(nom, variante)').in('vente_id', ventes.slice(i, i + 300).map((x) => x.id));
        for (const x of (l.data ?? []) as unknown as { quantite: number; prix_unitaire: number; produit_id: string; produit: { nom: string; variante: string | null } | null }[]) {
          const c = cumul.get(x.produit_id) ?? { nom: [x.produit?.nom, x.produit?.variante].filter(Boolean).join(' '), quantite: 0, montant: 0 };
          c.quantite += x.quantite; c.montant += x.quantite * x.prix_unitaire; cumul.set(x.produit_id, c);
        }
      }
      if (vivant) setDonnees({
        top: [...cumul.values()].sort((a, b) => b.quantite - a.quantite).slice(0, 6),
        especes: ventes.reduce((t, x) => t + x.montant_especes, 0), mobile: ventes.reduce((t, x) => t + x.montant_mobile, 0),
      });
    })();
    return () => { vivant = false; };
  }, [lieu.id]);

  return (
    <section className="carte graphe" aria-label="Récapitulatif de la boutique" style={{ marginTop: 12 }}>
      <h3 className="graphe-titre">Récapitulatif du mois · {lieu.nom}</h3>
      {!donnees ? <p className="discret" aria-busy="true">Calcul…</p> : (
        <div className="grille-magasin">
          <div className="pile-serree">
            <span className="kpi-titre">Produits les plus vendus</span>
            {donnees.top.length ? <Barres lignes={donnees.top.map((t) => ({ nom: t.nom, valeur: t.quantite, texte: `${t.quantite} vendu${t.quantite > 1 ? 's' : ''} · ${fcfa(t.montant)} F` }))} />
              : <p className="discret petit">Aucun produit vendu ce mois-ci.</p>}
          </div>
          <div className="pile-serree">
            <span className="kpi-titre">Paiements</span>
            {donnees.especes + donnees.mobile > 0 ? <Repartition especes={donnees.especes} mobile={donnees.mobile} /> : <p className="discret petit">Aucun paiement ce mois-ci.</p>}
          </div>
        </div>
      )}
    </section>
  );
}
