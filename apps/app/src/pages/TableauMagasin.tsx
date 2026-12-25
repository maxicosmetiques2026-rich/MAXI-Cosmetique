import { useEffect, useMemo, useState } from 'react';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { cheminBoutique, naviguer } from '../navigation';
import { FiltrePeriode, periodeMois, type Periode } from '../Periode';
import { supabase } from '../supabase';
import { avecCouts, chargerCouts } from '../couts';
import { useSession } from '../session';
import { CHAMPS_PRODUIT, type Produit } from './Stock';
import { FormReception, useArrivages } from './StockPlus';
import { toutLire } from '../lectureEntiere';

// Tableau de bord d'un magasin : un dépôt, pas une boutique.
// Ce qui compte ici : ce qu'il y a en stock et ce que ça vaut, ce qui va périmer,
// ce qui est sorti vers les boutiques, et les demandes à fournir.

interface LigneStock { produit_id: string; quantite: number; seuil_alerte: number; produit: { nom: string; variante: string | null; prix_vente: number; prix_achat: number | null } | null }
interface Mouvement { produit_id: string; type: string; quantite: number; cree_le: string; peremption: string | null }
interface Demande { id: string; numero: number; destination_id: string; statut: string; demande_le: string; destination: { nom: string } | null }

const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n));

export function TableauMagasin({ lieu }: { lieu: Lieu }) {
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [stock, setStock] = useState<LigneStock[] | null>(null);
  const [seuilDefaut, setSeuilDefaut] = useState(0);
  const [mouvements, setMouvements] = useState<Mouvement[] | null>(null);
  const [peremptions, setPeremptions] = useState<{ produit_id: string; peremption: string }[]>([]);
  const [demandes, setDemandes] = useState<Demande[]>([]);
  const [sorties, setSorties] = useState<Demande[]>([]);
  const [arrivage, setArrivage] = useState(false);
  const [produits, setProduits] = useState<Produit[] | null>(null);
  const [recharge, setRecharge] = useState(0);
  const { profil, affectations } = useSession();
  const role = affectations.find((a) => a.boutique_id === lieu.id)?.role;
  const gereStock = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne' || role === 'gerant' || role === 'gestionnaire_stock';
  const { recharger: rechargerArrivages } = useArrivages(lieu.id, gereStock);
  async function ouvrirArrivage() {
    setArrivage(true);
    if (!produits) {
      const [p, couts] = await Promise.all([toutLire((de, a) => supabase.from('produits').select(CHAMPS_PRODUIT).eq('actif', true).order('nom').order('id').range(de, a)), chargerCouts()]);
      setProduits(avecCouts((p.data ?? []) as unknown as Produit[], couts));
    }
  }

  // Stock, péremptions et demandes : indépendants de la période.
  useEffect(() => {
    const aujourdhui = new Date().toISOString().slice(0, 10);
    const dans60 = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
    void Promise.all([
      toutLire((de, a) => supabase.from('stocks').select('produit_id, quantite, seuil_alerte, produit:produits(nom, variante, prix_vente)').eq('boutique_id', lieu.id).order('produit_id').range(de, a)),
      supabase.from('parametres').select('valeur').eq('cle', 'seuil_critique_defaut').maybeSingle(),
      supabase.from('mouvements_stock').select('produit_id, peremption').eq('boutique_id', lieu.id).not('peremption', 'is', null).gte('peremption', aujourdhui).lte('peremption', dans60).order('peremption'),
      supabase.from('transferts').select('id, numero, destination_id, statut, demande_le, destination:boutiques!transferts_destination_id_fkey(nom)').eq('source_id', lieu.id).eq('statut', 'demande').order('demande_le'),
      chargerCouts(),
    ]).then(([s, p, pe, d, couts]) => {
      setStock(((s.data ?? []) as unknown as LigneStock[]).map((l) => (l.produit ? { ...l, produit: { ...l.produit, prix_achat: couts[l.produit_id] ?? null } } : l)));
      setSeuilDefaut(Number(p.data?.valeur ?? 0));
      setPeremptions((pe.data ?? []) as { produit_id: string; peremption: string }[]);
      setDemandes((d.data ?? []) as unknown as Demande[]);
    });
  }, [lieu.id, recharge]);

  // Entrées et sorties de la période.
  useEffect(() => {
    setMouvements(null);
    void Promise.all([
      supabase.from('mouvements_stock').select('produit_id, type, quantite, cree_le, peremption').eq('boutique_id', lieu.id)
        .gte('cree_le', periode.debut.toISOString()).lt('cree_le', periode.fin.toISOString()).limit(5000),
      supabase.from('transferts').select('id, numero, destination_id, statut, demande_le, destination:boutiques!transferts_destination_id_fkey(nom)')
        .eq('source_id', lieu.id).in('statut', ['expedie', 'recu']).gte('demande_le', periode.debut.toISOString()).lt('demande_le', periode.fin.toISOString())
        .order('demande_le', { ascending: false }).limit(200),
    ]).then(([m, t]) => { setMouvements((m.data ?? []) as Mouvement[]); setSorties((t.data ?? []) as unknown as Demande[]); });
  }, [lieu.id, periode]);

  const chiffres = useMemo(() => {
    if (!stock) return null;
    const enStock = stock.filter((l) => l.quantite > 0);
    const seuil = (l: LigneStock) => l.seuil_alerte || seuilDefaut;
    return {
      produits: enStock.length,
      unites: enStock.reduce((s, l) => s + l.quantite, 0),
      valeurAchat: enStock.reduce((s, l) => s + l.quantite * (l.produit?.prix_achat ?? 0), 0),
      valeurVente: enStock.reduce((s, l) => s + l.quantite * (l.produit?.prix_vente ?? 0), 0),
      critiques: stock.filter((l) => l.quantite <= 0 || (seuil(l) > 0 && l.quantite <= seuil(l))),
      nom: (id: string) => { const l = stock.find((x) => x.produit_id === id); return [l?.produit?.nom, l?.produit?.variante].filter(Boolean).join(' ') || 'Produit'; },
    };
  }, [stock, seuilDefaut]);
  const flux = useMemo(() => {
    const m = mouvements ?? [];
    const somme = (types: string[]) => m.filter((x) => types.includes(x.type)).reduce((s, x) => s + Math.abs(x.quantite), 0);
    return { entrees: somme(['reception', 'transfert_entree']), sorties: somme(['transfert_sortie']), ventes: somme(['vente']), pertes: somme(['perte']) };
  }, [mouvements]);
  const versStock = () => naviguer(cheminBoutique(lieu.id, '/stock'));
  const versSorties = () => naviguer(cheminBoutique(lieu.id, '/transferts'));

  return (
    <div className="pile">
      <div className="rangee-actions actions-stock actions-magasin">
        {gereStock && <button className="bouton" onClick={() => void ouvrirArrivage()}><Icone nom="ajouter" taille={20} /> Nouvel arrivage</button>}
        <button className="bouton" onClick={() => naviguer(cheminBoutique(lieu.id, '/transferts') + '?nouveau=1')}><Icone nom="transferts" taille={20} /> Transfert</button>
        <button className="bouton" onClick={versStock}><Icone nom="stock" taille={20} /> Produits disponibles</button>
      </div>
      {arrivage && produits && <FormReception lieu={lieu} produits={produits}
        fermer={() => { setArrivage(false); void rechargerArrivages(); }}
        apres={async () => { setArrivage(false); await rechargerArrivages(); setRecharge((x) => x + 1); }} />}
      {!!demandes.length && (
        <section className="alerte-stock" role="status">
          <span className="alerte-stock-icone"><Icone nom="transferts" taille={24} /></span>
          <div className="pile-serree" style={{ gap: 6 }}>
            <strong>{demandes.length} demande{demandes.length > 1 ? 's' : ''} de boutique à fournir</strong>
            <ul className="alerte-stock-liste">
              {demandes.slice(0, 4).map((d) => (
                <li key={d.id}><span>N° {d.numero} · {d.destination?.nom}</span><span className="discret">{new Date(d.demande_le).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span></li>
              ))}
            </ul>
          </div>
          <button className="bouton bouton-petit" onClick={versSorties}>Traiter</button>
        </section>
      )}

      <section className="kpis" aria-label="Stock du magasin">
        <div className="kpi kpi-fort"><span className="kpi-titre">Valeur du stock (prix de vente)</span><span className="kpi-valeur">{chiffres ? fcfa(chiffres.valeurVente) : '·'} F</span></div>
        <div className="kpi"><span className="kpi-titre">Valeur d’achat</span><span className="kpi-valeur">{chiffres ? fcfa(chiffres.valeurAchat) : '·'} F</span></div>
        <div className="kpi"><span className="kpi-titre">Produits en stock</span><span className="kpi-valeur">{chiffres?.produits ?? '·'}</span></div>
        <div className="kpi"><span className="kpi-titre">Unités</span><span className="kpi-valeur">{chiffres ? fcfa(chiffres.unites) : '·'}</span></div>
        <button className={'kpi kpi-bouton' + (chiffres?.critiques.length ? ' kpi-alerte' : '')} onClick={versStock}>
          <span className="kpi-titre">Sous le seuil ou épuisés</span><span className="kpi-valeur">{chiffres?.critiques.length ?? '·'}</span>
        </button>
        <button className={'kpi kpi-bouton' + (peremptions.length ? ' kpi-alerte' : '')} onClick={versStock}>
          <span className="kpi-titre">Péremption sous 60 jours</span><span className="kpi-valeur">{new Set(peremptions.map((p) => p.produit_id)).size}</span>
        </button>
      </section>

      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      <section className="kpis" aria-label="Mouvements de la période">
        <div className="kpi"><span className="kpi-titre">Entrées · {periode.libelle}</span><span className="kpi-valeur mouvement-plus">+{fcfa(flux.entrees)}</span></div>
        <button className="kpi kpi-bouton" onClick={versSorties}><span className="kpi-titre">Sorties vers les boutiques</span><span className="kpi-valeur mouvement-moins">-{fcfa(flux.sorties)}</span></button>
        <div className="kpi"><span className="kpi-titre">Ventes directes</span><span className="kpi-valeur">{fcfa(flux.ventes)}</span></div>
        <div className="kpi"><span className="kpi-titre">Pertes</span><span className="kpi-valeur">{fcfa(flux.pertes)}</span></div>
      </section>

      <div className="grille-magasin">
        <section className="carte" aria-label="Dernières sorties">
          <h3 className="graphe-titre">Dernières sorties vers les boutiques</h3>
          {!sorties.length ? <p className="discret petit">Aucune sortie sur cette période.</p> : (
            <ul className="liste-simple">
              {sorties.slice(0, 8).map((t) => (
                <li key={t.id}><span>N° {t.numero} → {t.destination?.nom}</span>
                  <span className={'statut ' + (t.statut === 'recu' ? 'statut-recu' : 'statut-route')}>{t.statut === 'recu' ? 'Reçu' : 'En route'}</span></li>
              ))}
            </ul>
          )}
        </section>
        <section className="carte" aria-label="À surveiller">
          <h3 className="graphe-titre">À surveiller</h3>
          {!chiffres?.critiques.length && !peremptions.length ? <p className="discret petit">Rien à signaler : aucun produit sous le seuil, aucune péremption proche.</p> : (
            <ul className="liste-simple">
              {chiffres?.critiques.slice(0, 5).map((l) => (
                <li key={'c' + l.produit_id}><span>{chiffres.nom(l.produit_id)}</span><strong className="mouvement-moins">{Math.max(0, l.quantite)} en stock</strong></li>
              ))}
              {peremptions.slice(0, 5).map((p, i) => (
                <li key={'p' + i}><span>{chiffres?.nom(p.produit_id)}</span><strong className="mouvement-moins">périme le {new Date(p.peremption).toLocaleDateString('fr-FR')}</strong></li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
