import { useEffect, useMemo, useState } from 'react';
import { exporterCsv, exporterExcel, exporterPdf, type Colonne, type Ligne } from '../exports';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { useLieux } from '../lieux';
import { FiltrePeriode, periodeMois, type Periode } from '../Periode';
import { FenetreRecu } from '../Recu';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';
import { Barres, Courbe } from './Analyses';
import { estRetire, useDroitsRetires } from '../Robustesse';

// Pilotage : les indicateurs du tableau de bord, les rapports exportables et le journal
// des activités. Les calculs se font en base (tableau_bord, rapport) avec les droits du
// compte : sans accès aux finances, seuls les indicateurs de stock s'affichent.

const fcfa = (n: number | string | null | undefined) => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n ?? 0)));
const jour = (d: string) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Tableau {
  finances: boolean;
  stock: { disponibles: number; ruptures: number; faibles: number; unites: number; valeur_vente: number; valeur_achat: number | null; peremptions: number };
  periode?: { ca: number; nb_ventes: number; remises: number; retours: number; benefice: number; unites: number };
  precedente?: { ca: number; nb_ventes: number; benefice: number };
  fenetres?: { jour: number; semaine: number; mois: number; annee: number };
  depenses?: { jour: number; mois: number; periode: number };
  paiements?: Record<'especes' | 'tmoney' | 'flooz' | 'mobile' | 'carte' | 'credit' | 'avoir', number>;
  courbe?: { jour: string; ca: number; nb: number }[];
  categories?: { categorie: string; ca: number; unites: number }[];
  top?: { produit: string; unites: number; ca: number; marge: number }[];
  flop?: { produit: string; unites: number; en_stock: number }[];
  dernieres?: { id: string; numero: number; realisee_le: string; total: number; client_nom: string | null; statut: string; vendeur: string; boutique: string }[];
}

/** Variation en % par rapport à la période précédente, avec son sens. */
function Variation({ maintenant, avant }: { maintenant: number; avant: number }) {
  if (!avant && !maintenant) return null;
  if (!avant) return <span className="variation variation-hausse">nouveau</span>;
  const pct = Math.round(((maintenant - avant) / Math.abs(avant)) * 100);
  return <span className={'variation ' + (pct > 0 ? 'variation-hausse' : pct < 0 ? 'variation-baisse' : '')} title="Par rapport à la période précédente de même durée">
    {pct > 0 ? '▲' : pct < 0 ? '▼' : '='} {Math.abs(pct)} %</span>;
}

export function IndicateursPilotage({ boutique, periode }: { boutique?: string; periode: Periode }) {
  const [t, setT] = useState<Tableau | null>(null);
  const [erreur, setErreur] = useState('');
  const [recu, setRecu] = useState<string | null>(null);
  useEffect(() => {
    setT(null); setErreur('');
    void supabase.rpc('tableau_bord', { p_boutique: boutique ?? null, p_debut: periode.debut.toISOString(), p_fin: periode.fin.toISOString() })
      .then(({ data, error }) => { if (error) setErreur(messageErreur(error)); else setT(data as Tableau); });
  }, [boutique, periode]);
  if (erreur) return <p className="alerte alerte-erreur" role="alert">{erreur}</p>;
  if (!t) return <p className="discret" aria-busy="true">Calcul des indicateurs…</p>;
  const s = t.stock;
  const stock = (
    <>
      <div className="indic"><span className="indic-titre">Produits disponibles</span><span className="indic-valeur">{s.disponibles}</span><span className="indic-pied">{fcfa(s.unites)} unités</span></div>
      <div className={'indic' + (s.ruptures ? ' indic-alerte' : '')}><span className="indic-titre">En rupture</span><span className="indic-valeur">{s.ruptures}</span></div>
      <div className={'indic' + (s.faibles ? ' indic-attention' : '')}><span className="indic-titre">Stock faible</span><span className="indic-valeur">{s.faibles}</span></div>
      <div className={'indic' + (s.peremptions ? ' indic-attention' : '')}><span className="indic-titre">Lots à péremption proche</span><span className="indic-valeur">{s.peremptions}</span><span className="indic-pied">60 jours ou moins</span></div>
      <div className="indic"><span className="indic-titre">Valeur du stock (vente)</span><span className="indic-valeur">{fcfa(s.valeur_vente)} <small>F</small></span>
        {s.valeur_achat != null && <span className="indic-pied">{fcfa(s.valeur_achat)} F à l’achat</span>}</div>
    </>
  );
  if (!t.finances || !t.periode || !t.precedente) {
    return <section className="pilotage" aria-label="Indicateurs du stock"><h2 className="titre-section">Stock</h2><div className="indics">{stock}</div></section>;
  }
  const p = t.periode, a = t.precedente, f = t.fenetres!, dep = t.depenses!, pay = t.paiements!;
  const panier = p.nb_ventes ? p.ca / p.nb_ventes : 0;
  const modes = [['Espèces', pay.especes], ['TMoney', pay.tmoney], ['Flooz', pay.flooz], ['Mobile Money', pay.mobile], ['Carte', pay.carte], ['Crédit', pay.credit], ['Avoir', pay.avoir]] as const;
  const totalPay = Math.max(1, modes.reduce((x, [, v]) => x + v, 0));
  return (
    <section className="pilotage" aria-label="Indicateurs de pilotage">
      <h2 className="titre-section">Pilotage · {periode.libelle}</h2>
      <div className="indics indics-forts">
        <div className="indic indic-fort"><span className="indic-titre">Chiffre d’affaires net</span><span className="indic-valeur">{fcfa(p.ca)} <small>F</small></span>
          <span className="indic-pied">{(p.ca || a.ca) ? <><Variation maintenant={p.ca} avant={a.ca} /> · </> : null}avant : {fcfa(a.ca)} F</span></div>
        <div className="indic"><span className="indic-titre">Ventes</span><span className="indic-valeur">{p.nb_ventes}</span>
          <span className="indic-pied">{(p.nb_ventes || a.nb_ventes) ? <><Variation maintenant={p.nb_ventes} avant={a.nb_ventes} /> · </> : null}panier moyen {fcfa(panier)} F</span></div>
        <div className="indic"><span className="indic-titre">Bénéfice brut estimé</span><span className="indic-valeur">{fcfa(p.benefice)} <small>F</small></span>
          <span className="indic-pied">{(p.benefice || a.benefice) ? <><Variation maintenant={p.benefice} avant={a.benefice} /> · </> : null}aux prix d’achat actuels</span></div>
        <div className="indic"><span className="indic-titre">Dépenses de la période</span><span className="indic-valeur">{fcfa(dep.periode)} <small>F</small></span>
          <span className="indic-pied">Aujourd’hui {fcfa(dep.jour)} F · ce mois {fcfa(dep.mois)} F</span></div>
        <div className={'indic' + (p.benefice - dep.periode < 0 ? ' indic-alerte' : '')}><span className="indic-titre">Résultat estimé</span><span className="indic-valeur">{fcfa(p.benefice - dep.periode)} <small>F</small></span>
          <span className="indic-pied">Bénéfice brut moins dépenses</span></div>
        <div className="indic"><span className="indic-titre">Remises et retours</span><span className="indic-valeur">{fcfa(p.remises + p.retours)} <small>F</small></span>
          <span className="indic-pied">{fcfa(p.remises)} F remisés · {fcfa(p.retours)} F rendus</span></div>
      </div>
      <div className="indics indics-fenetres" aria-label="Chiffre d’affaires par période">
        <div className="indic"><span className="indic-titre">Aujourd’hui</span><span className="indic-valeur">{fcfa(f.jour)} <small>F</small></span></div>
        <div className="indic"><span className="indic-titre">Cette semaine</span><span className="indic-valeur">{fcfa(f.semaine)} <small>F</small></span></div>
        <div className="indic"><span className="indic-titre">Ce mois</span><span className="indic-valeur">{fcfa(f.mois)} <small>F</small></span></div>
        <div className="indic"><span className="indic-titre">Cette année</span><span className="indic-valeur">{fcfa(f.annee)} <small>F</small></span></div>
      </div>
      <div className="indics">{stock}</div>

      <div className="pilotage-bento">
        <div className="tuile tuile-large">
          <h3 className="tuile-titre"><Icone nom="tendance" taille={18} /> Évolution du chiffre d’affaires</h3>
          {t.courbe?.length ? <Courbe points={t.courbe.map((x) => ({ date: new Date(x.jour), total: Number(x.ca), nb: Number(x.nb) }))} /> : <p className="discret">Aucune vente sur la période.</p>}
        </div>
        <div className="tuile">
          <h3 className="tuile-titre"><Icone nom="argent" taille={18} /> Répartition des paiements</h3>
          <Barres lignes={modes.filter(([, v]) => v > 0).map(([nom, v]) => ({ nom, valeur: v, texte: `${fcfa(v)} F · ${Math.round((v / totalPay) * 100)} %` }))} />
          {!modes.some(([, v]) => v > 0) && <p className="discret">Aucun paiement.</p>}
        </div>
        <div className="tuile">
          <h3 className="tuile-titre"><Icone nom="modules" taille={18} /> Ventes par catégorie</h3>
          {t.categories?.length ? <Barres lignes={t.categories.map((c) => ({ nom: c.categorie, valeur: Number(c.ca), texte: `${fcfa(c.ca)} F` }))} /> : <p className="discret">Aucune vente.</p>}
        </div>
        <div className="tuile">
          <h3 className="tuile-titre"><Icone nom="tendance" taille={18} /> Les plus vendus</h3>
          {t.top?.length ? <ol className="palmares">{t.top.map((x) => <li key={x.produit}><span>{x.produit}</span><strong>{x.unites} u.</strong><small>{fcfa(x.ca)} F</small></li>)}</ol> : <p className="discret">Aucune vente.</p>}
        </div>
        <div className="tuile">
          <h3 className="tuile-titre"><Icone nom="alerte" taille={18} /> Les moins vendus (en stock)</h3>
          {t.flop?.length ? <ol className="palmares">{t.flop.map((x) => <li key={x.produit}><span>{x.produit}</span><strong>{x.unites} u.</strong><small>{x.en_stock} en stock</small></li>)}</ol> : <p className="discret">Aucun produit en stock.</p>}
        </div>
        <div className="tuile tuile-large">
          <h3 className="tuile-titre"><Icone nom="historique" taille={18} /> Dernières ventes</h3>
          {t.dernieres?.length ? (
            <ul className="liste-simple">
              {t.dernieres.map((v) => <li key={v.id}><button type="button" className="ligne-cloture-corps" onClick={() => setRecu(v.id)}>
                <span>Ticket n° {v.numero} · {jour(v.realisee_le)} · {v.vendeur}{boutique ? '' : ` · ${v.boutique}`}{v.client_nom ? ` · ${v.client_nom}` : ''}{v.statut !== 'validee' ? ' · annulée' : ''}</span></button>
                <strong>{fcfa(v.total)} F</strong></li>)}
            </ul>
          ) : <p className="discret">Aucune vente enregistrée.</p>}
        </div>
      </div>
      {recu && <FenetreRecu venteId={recu} fermer={() => setRecu(null)} />}
    </section>
  );
}

// ---- Rapports -------------------------------------------------------------------------------
const N = true;
const RAPPORTS: { cle: string; titre: string; stock?: boolean; colonnes: Colonne[] }[] = [
  { cle: 'ventes_jour', titre: 'Ventes jour par jour', colonnes: [{ cle: 'jour', titre: 'Jour' }, { cle: 'ventes', titre: 'Ventes', nombre: N }, { cle: 'chiffre_affaires', titre: 'Chiffre d’affaires', nombre: N }, { cle: 'remises', titre: 'Remises', nombre: N }, { cle: 'panier_moyen', titre: 'Panier moyen', nombre: N }, { cle: 'benefice_estime', titre: 'Bénéfice estimé', nombre: N }] },
  { cle: 'ventes', titre: 'Détail des ventes', colonnes: [{ cle: 'numero', titre: 'N°', nombre: N }, { cle: 'date', titre: 'Date' }, { cle: 'boutique', titre: 'Boutique' }, { cle: 'vendeur', titre: 'Vendeur' }, { cle: 'client', titre: 'Client' }, { cle: 'total', titre: 'Total', nombre: N }, { cle: 'especes', titre: 'Espèces', nombre: N }, { cle: 'tmoney', titre: 'TMoney', nombre: N }, { cle: 'flooz', titre: 'Flooz', nombre: N }, { cle: 'carte', titre: 'Carte', nombre: N }, { cle: 'credit', titre: 'Crédit', nombre: N }, { cle: 'avoir', titre: 'Avoir', nombre: N }, { cle: 'remise', titre: 'Remise', nombre: N }, { cle: 'statut', titre: 'Statut' }] },
  { cle: 'ventes_produit', titre: 'Ventes par produit', colonnes: [{ cle: 'produit', titre: 'Produit' }, { cle: 'categorie', titre: 'Catégorie' }, { cle: 'unites', titre: 'Unités', nombre: N }, { cle: 'chiffre_affaires', titre: 'Chiffre d’affaires', nombre: N }] },
  { cle: 'benefices', titre: 'Bénéfices et marges', colonnes: [{ cle: 'produit', titre: 'Produit' }, { cle: 'unites', titre: 'Unités', nombre: N }, { cle: 'chiffre_affaires', titre: 'Chiffre d’affaires', nombre: N }, { cle: 'cout_achat', titre: 'Coût d’achat', nombre: N }, { cle: 'marge', titre: 'Marge', nombre: N }, { cle: 'marge_pct', titre: 'Marge %', nombre: N }] },
  { cle: 'ventes_categorie', titre: 'Ventes par catégorie', colonnes: [{ cle: 'categorie', titre: 'Catégorie' }, { cle: 'unites', titre: 'Unités', nombre: N }, { cle: 'chiffre_affaires', titre: 'Chiffre d’affaires', nombre: N }, { cle: 'marge', titre: 'Marge', nombre: N }] },
  { cle: 'ventes_vendeur', titre: 'Ventes par vendeur', colonnes: [{ cle: 'vendeur', titre: 'Vendeur' }, { cle: 'ventes', titre: 'Ventes', nombre: N }, { cle: 'chiffre_affaires', titre: 'Chiffre d’affaires', nombre: N }, { cle: 'remises', titre: 'Remises', nombre: N }, { cle: 'annulees', titre: 'Annulées', nombre: N }] },
  { cle: 'paiements', titre: 'Paiements par mode', colonnes: [{ cle: 'mode', titre: 'Mode de paiement' }, { cle: 'montant', titre: 'Montant', nombre: N }] },
  { cle: 'stock', titre: 'État du stock', stock: true, colonnes: [{ cle: 'produit', titre: 'Produit' }, { cle: 'categorie', titre: 'Catégorie' }, { cle: 'lieu', titre: 'Lieu' }, { cle: 'quantite', titre: 'Quantité', nombre: N }, { cle: 'seuil', titre: 'Seuil', nombre: N }, { cle: 'valeur_achat', titre: 'Valeur achat', nombre: N }, { cle: 'valeur_vente', titre: 'Valeur vente', nombre: N }] },
  { cle: 'inventaires', titre: 'Inventaires', stock: true, colonnes: [{ cle: 'date', titre: 'Date' }, { cle: 'lieu', titre: 'Lieu' }, { cle: 'portee', titre: 'Type' }, { cle: 'statut', titre: 'Statut' }, { cle: 'produits_comptes', titre: 'Comptés', nombre: N }, { cle: 'ecarts', titre: 'Écarts', nombre: N }, { cle: 'valeur_ecart', titre: 'Valeur écarts', nombre: N }] },
  { cle: 'depenses', titre: 'Dépenses', colonnes: [{ cle: 'numero', titre: 'N°', nombre: N }, { cle: 'date', titre: 'Date' }, { cle: 'lieu', titre: 'Lieu' }, { cle: 'categorie', titre: 'Catégorie' }, { cle: 'libelle', titre: 'Libellé' }, { cle: 'montant', titre: 'Montant', nombre: N }, { cle: 'mode', titre: 'Paiement' }, { cle: 'statut', titre: 'Statut' }] },
  { cle: 'caisse', titre: 'Clôtures de caisse', colonnes: [{ cle: 'date', titre: 'Date' }, { cle: 'boutique', titre: 'Boutique' }, { cle: 'par', titre: 'Par' }, { cle: 'nb_ventes', titre: 'Ventes', nombre: N }, { cle: 'total_ventes', titre: 'Encaissé', nombre: N }, { cle: 'especes_attendues', titre: 'Espèces attendues', nombre: N }, { cle: 'especes_comptees', titre: 'Comptées', nombre: N }, { cle: 'ecart', titre: 'Écart', nombre: N }, { cle: 'tmoney', titre: 'TMoney', nombre: N }, { cle: 'flooz', titre: 'Flooz', nombre: N }, { cle: 'statut', titre: 'Statut' }] },
  { cle: 'retours', titre: 'Retours', colonnes: [{ cle: 'numero', titre: 'N°', nombre: N }, { cle: 'date', titre: 'Date' }, { cle: 'boutique', titre: 'Boutique' }, { cle: 'ticket', titre: 'Ticket', nombre: N }, { cle: 'articles', titre: 'Articles' }, { cle: 'motif', titre: 'Motif' }, { cle: 'mode', titre: 'Remboursement' }, { cle: 'montant', titre: 'Montant', nombre: N }] },
  { cle: 'pertes', titre: 'Pertes et produits retirés', stock: true, colonnes: [{ cle: 'numero', titre: 'N°', nombre: N }, { cle: 'date', titre: 'Date' }, { cle: 'lieu', titre: 'Lieu' }, { cle: 'produit', titre: 'Produit' }, { cle: 'categorie', titre: 'Catégorie' }, { cle: 'nature', titre: 'Nature' }, { cle: 'quantite', titre: 'Qté', nombre: N }, { cle: 'valeur', titre: 'Valeur', nombre: N }, { cle: 'statut', titre: 'Statut' }, { cle: 'motif', titre: 'Motif' }] },
  { cle: 'dettes_fournisseurs', titre: 'Dettes fournisseurs', colonnes: [{ cle: 'fournisseur', titre: 'Fournisseur' }, { cle: 'numero', titre: 'Facture' }, { cle: 'lieu', titre: 'Lieu' }, { cle: 'date', titre: 'Date' }, { cle: 'echeance', titre: 'Échéance' }, { cle: 'montant', titre: 'Montant', nombre: N }, { cle: 'paye', titre: 'Payé', nombre: N }, { cle: 'reste', titre: 'Reste', nombre: N }, { cle: 'jours_retard', titre: 'Retard (j)', nombre: N }, { cle: 'statut', titre: 'Statut' }] },
  { cle: 'credits_clients', titre: 'Crédits clients', colonnes: [{ cle: 'client', titre: 'Client' }, { cle: 'telephone', titre: 'Téléphone' }, { cle: 'lieu', titre: 'Lieu' }, { cle: 'credits', titre: 'Crédits', nombre: N }, { cle: 'du', titre: 'Dû', nombre: N }, { cle: 'echu', titre: 'Échu', nombre: N }, { cle: 'echeance', titre: 'Plus ancienne échéance' }, { cle: 'jours_retard', titre: 'Retard (j)', nombre: N }] },
  { cle: 'transferts', titre: 'Transferts', stock: true, colonnes: [{ cle: 'numero', titre: 'N°', nombre: N }, { cle: 'date', titre: 'Date' }, { cle: 'depart', titre: 'Départ' }, { cle: 'arrivee', titre: 'Arrivée' }, { cle: 'statut', titre: 'Statut' }, { cle: 'demandees', titre: 'Demandées', nombre: N }, { cle: 'expediees', titre: 'Expédiées', nombre: N }, { cle: 'recues', titre: 'Reçues', nombre: N }, { cle: 'endommagees', titre: 'Abîmées', nombre: N }, { cle: 'ecart', titre: 'Écart', nombre: N }, { cle: 'transporteur', titre: 'Transport' }] },
  { cle: 'fournisseurs', titre: 'Achats par fournisseur', colonnes: [{ cle: 'fournisseur', titre: 'Fournisseur' }, { cle: 'receptions', titre: 'Réceptions', nombre: N }, { cle: 'unites', titre: 'Unités', nombre: N }, { cle: 'montant', titre: 'Montant', nombre: N }] },
];
const SANS_TOTAL = new Set(['numero', 'ticket', 'seuil', 'marge_pct', 'panier_moyen']);

export function Rapports({ lieu }: { lieu?: Lieu }) {
  const { profil, affectations } = useSession();
  const lieux = useLieux();
  const direction = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';
  const roleIci = lieu ? affectations.find((a) => a.boutique_id === lieu.id)?.role : undefined;
  const finances = direction || roleIci === 'gerant' || roleIci === 'comptable';
  const disponibles = RAPPORTS.filter((r) => finances || r.stock);
  const sansExport = estRetire(useDroitsRetires(), 'exports', lieu?.id);
  const [type, setType] = useState(disponibles[0]?.cle ?? 'stock');
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [lieuChoisi, setLieuChoisi] = useState<string>(lieu?.id ?? '');
  const [lignes, setLignes] = useState<Ligne[] | null>(null);
  const [erreur, setErreur] = useState('');
  const def = RAPPORTS.find((r) => r.cle === type)!;
  useEffect(() => {
    setLignes(null); setErreur('');
    void supabase.rpc('rapport', { p_type: type, p_boutique: lieuChoisi || null, p_debut: periode.debut.toISOString(), p_fin: periode.fin.toISOString() })
      .then(({ data, error }) => { if (error) { setErreur(messageErreur(error)); setLignes([]); } else setLignes((data as Ligne[]) ?? []); });
  }, [type, periode, lieuChoisi]);
  const totaux = useMemo(() => {
    if (!lignes?.length) return undefined;
    const t: Ligne = { [def.colonnes[0].cle]: 'Total' };
    for (const c of def.colonnes) if (c.nombre && !SANS_TOTAL.has(c.cle)) t[c.cle] = lignes.reduce((s, l) => s + (Number(l[c.cle]) || 0), 0);
    return t;
  }, [lignes, def]);
  const nomLieu = lieuChoisi ? lieux?.find((l) => l.id === lieuChoisi)?.nom ?? '' : 'Tout le groupe';
  const nomFichier = `${type}-${(lieux?.find((l) => l.id === lieuChoisi)?.code ?? 'groupe').toLowerCase()}-${periode.debut.toLocaleDateString('en-CA')}`;
  const sousTitre = `${nomLieu} · ${periode.libelle}`;
  return (
    <section className="pile">
      <div className="stock-filtres">
        <label className="champ"><span>Rapport</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>{disponibles.map((r) => <option key={r.cle} value={r.cle}>{r.titre}</option>)}</select></label>
        {!lieu && <label className="champ"><span>Lieu</span>
          <select value={lieuChoisi} onChange={(e) => setLieuChoisi(e.target.value)}>
            <option value="">Tout le groupe</option>{(lieux ?? []).map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></label>}
      </div>
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      <div className="rangee-actions">
        <button className="bouton" disabled={!lignes?.length || sansExport} onClick={() => exporterPdf(nomFichier, def.titre, sousTitre, def.colonnes, lignes!, totaux)}><Icone nom="facture" taille={16} /> PDF</button>
        <button className="bouton" disabled={!lignes?.length || sansExport} onClick={() => exporterExcel(nomFichier, def.titre, def.colonnes, totaux ? [...lignes!, totaux] : lignes!)}><Icone nom="tableau" taille={16} /> Excel</button>
        <button className="bouton" disabled={!lignes?.length || sansExport} onClick={() => exporterCsv(nomFichier, def.colonnes, lignes!)}><Icone nom="copier" taille={16} /> CSV</button>
        <span className="discret petit">{lignes ? `${lignes.length} ligne${lignes.length > 1 ? 's' : ''}` : ''}</span>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {!lignes ? <p className="discret" aria-busy="true">Calcul du rapport…</p> : !lignes.length ? <div className="vide"><p>Rien à afficher pour cette période.</p></div> : (
        <div className="table-rapport-zone verre">
          <table className="table-rapport">
            <thead><tr>{def.colonnes.map((c) => <th key={c.cle} className={c.nombre ? 'nombre' : ''}>{c.titre}</th>)}</tr></thead>
            <tbody>{lignes.slice(0, 500).map((l, i) => <tr key={i}>{def.colonnes.map((c) => <td key={c.cle} className={c.nombre ? 'nombre' : ''}>{c.nombre && l[c.cle] != null ? fcfa(l[c.cle] as number) : String(l[c.cle] ?? '')}</td>)}</tr>)}</tbody>
            {totaux && <tfoot><tr>{def.colonnes.map((c) => <td key={c.cle} className={c.nombre ? 'nombre' : ''}>{c.nombre && totaux[c.cle] != null ? fcfa(totaux[c.cle] as number) : String(totaux[c.cle] ?? '')}</td>)}</tr></tfoot>}
          </table>
          {lignes.length > 500 && <p className="discret petit">500 premières lignes affichées ; les exports contiennent tout.</p>}
        </div>
      )}
    </section>
  );
}

// ---- Journal des activités ----------------------------------------------------------------------
const TABLES: Record<string, string> = {
  session: 'Connexion', sauvegarde: 'Sauvegarde', produits: 'Produit', categories: 'Catégorie', parametres: 'Réglage', profils: 'Compte',
  affectations: 'Affectation', boutiques: 'Boutique', enseignes: 'Enseigne', ventes: 'Vente', clotures_caisse: 'Clôture de caisse',
  sessions_caisse: 'Caisse', mouvements_caisse: 'Mouvement de caisse', transferts: 'Transfert', depenses: 'Dépense', factures: 'Facture',
  budgets: 'Budget', comptes_tresorerie: 'Compte de trésorerie', employes: 'Employé', conges: 'Congé', avances: 'Avance', bulletins: 'Bulletin de paie',
  fournisseurs: 'Fournisseur', receptions: 'Réception', inventaires: 'Inventaire', clients: 'Client', retours: 'Retour', produits_boutique: 'Prix en boutique',
};
const ACTIONS: Record<string, string> = { INSERT: 'Création', UPDATE: 'Modification', DELETE: 'Suppression', CONNEXION: 'Connexion', DECONNEXION: 'Déconnexion', EXPORT: 'Export', RESTAURATION: 'Restauration' };
interface EntreeJournal { id: number; acteur_id: string | null; action: string; table_nom: string; cible_id: string | null; avant: Record<string, unknown> | null; apres: Record<string, unknown> | null; cree_le: string }

const court = (v: unknown) => { const t = typeof v === 'object' ? JSON.stringify(v) : String(v); return t.length > 60 ? t.slice(0, 57) + '…' : t; };
function resume(e: EntreeJournal) {
  if (e.action === 'UPDATE' && e.apres) return Object.keys(e.apres).filter((k) => k !== 'maj_le').map((k) => `${k} : ${court(e.avant?.[k] ?? '·')} → ${court(e.apres?.[k])}`).join(' ; ');
  const src = e.apres ?? e.avant ?? {};
  const nom = (src as Record<string, unknown>).nom ?? (src as Record<string, unknown>).libelle ?? (src as Record<string, unknown>).nom_complet ?? (src as Record<string, unknown>).appareil;
  return nom ? String(nom) : '';
}

export function Journal() {
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [action, setAction] = useState('');
  const [table, setTable] = useState('');
  const [acteur, setActeur] = useState('');
  const [liste, setListe] = useState<EntreeJournal[] | null>(null);
  const [noms, setNoms] = useState<Record<string, string>>({});
  const [ouvert, setOuvert] = useState<number | null>(null);
  useEffect(() => {
    void supabase.from('profils').select('id, nom_complet').then(({ data }) => setNoms(Object.fromEntries(((data ?? []) as { id: string; nom_complet: string }[]).map((p) => [p.id, p.nom_complet]))));
  }, []);
  useEffect(() => {
    setListe(null);
    let q = supabase.from('journal').select('*').gte('cree_le', periode.debut.toISOString()).lt('cree_le', periode.fin.toISOString()).order('cree_le', { ascending: false }).limit(500);
    if (action) q = q.eq('action', action);
    if (table) q = q.eq('table_nom', table);
    if (acteur) q = q.eq('acteur_id', acteur);
    void q.then(({ data }) => setListe((data ?? []) as EntreeJournal[]));
  }, [periode, action, table, acteur]);
  const colonnes: Colonne[] = [{ cle: 'date', titre: 'Date' }, { cle: 'qui', titre: 'Utilisateur' }, { cle: 'action', titre: 'Opération' }, { cle: 'element', titre: 'Élément' }, { cle: 'detail', titre: 'Détail' }];
  const enLignes = () => (liste ?? []).map((e) => ({ date: new Date(e.cree_le).toLocaleString('fr-FR'), qui: e.acteur_id ? noms[e.acteur_id] ?? e.acteur_id : 'Système',
    action: ACTIONS[e.action] ?? e.action, element: TABLES[e.table_nom] ?? e.table_nom, detail: resume(e) }));
  return (
    <section className="pile">
      <p className="discret">Chaque opération sensible est inscrite ici, avec l’utilisateur, l’heure et les valeurs avant et après. Le journal ne se modifie pas.</p>
      <div className="stock-filtres">
        <label className="champ"><span>Opération</span><select value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">Toutes</option>{Object.entries(ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="champ"><span>Élément</span><select value={table} onChange={(e) => setTable(e.target.value)}>
          <option value="">Tous</option>{Object.entries(TABLES).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="champ"><span>Utilisateur</span><select value={acteur} onChange={(e) => setActeur(e.target.value)}>
          <option value="">Tous</option>{Object.entries(noms).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      <div className="rangee-actions">
        <button className="bouton" disabled={!liste?.length} onClick={() => exporterCsv(`journal-${periode.debut.toLocaleDateString('en-CA')}`, colonnes, enLignes())}><Icone nom="copier" taille={16} /> CSV</button>
        <button className="bouton" disabled={!liste?.length} onClick={() => exporterPdf(`journal-${periode.debut.toLocaleDateString('en-CA')}`, 'Journal des activités', periode.libelle, colonnes, enLignes())}><Icone nom="facture" taille={16} /> PDF</button>
        <span className="discret petit">{liste ? `${liste.length} opération${liste.length > 1 ? 's' : ''}${liste.length === 500 ? ' (500 au plus : affinez les filtres)' : ''}` : ''}</span>
      </div>
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !liste.length ? <div className="vide"><p>Aucune opération sur cette période.</p></div> : (
        <ul className="liste">
          {liste.map((e) => (
            <li key={e.id} className="ligne ligne-bouton ligne-journal" role="button" tabIndex={0} onClick={() => setOuvert(ouvert === e.id ? null : e.id)} onKeyDown={(k) => { if (k.key === 'Enter') setOuvert(ouvert === e.id ? null : e.id); }}>
              <div className="ligne-principal">
                <span className="ligne-titre">{ACTIONS[e.action] ?? e.action} · {TABLES[e.table_nom] ?? e.table_nom}</span>
                <span className="discret petit">{[new Date(e.cree_le).toLocaleString('fr-FR'), e.acteur_id ? noms[e.acteur_id] ?? 'Utilisateur' : 'Système', resume(e)].filter(Boolean).join(' · ')}</span>
                {ouvert === e.id && (e.avant || e.apres) && (
                  <div className="journal-detail">
                    {e.avant && <div><strong>Avant</strong><pre>{JSON.stringify(e.avant, null, 1)}</pre></div>}
                    {e.apres && <div><strong>Après</strong><pre>{JSON.stringify(e.apres, null, 1)}</pre></div>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---- Volet Pilotage : peu de chiffres, surtout des graphiques ----------------------------
const COULEURS_PAIEMENT: Record<string, string> = { 'Espèces': '#d9661a', TMoney: '#f2a65e', Flooz: '#7a3b69', 'Mobile Money': '#c98aa0', Carte: '#3f6b8f', 'Crédit': '#a3261b', Avoir: '#0f9b77' };

/** Anneau : chaque part libellée en clair dans la légende (jamais la couleur seule). */
function Anneau({ parts, centre, unite = 'FCFA' }: { parts: { nom: string; valeur: number; couleur: string }[]; centre: string; unite?: string }) {
  const total = parts.reduce((x, p) => x + p.valeur, 0);
  const R = 52, C = 2 * Math.PI * R;
  let cumul = 0;
  return (
    <div className="anneau">
      <svg viewBox="0 0 140 140" role="img" aria-label={parts.map((p) => `${p.nom} ${Math.round((p.valeur / (total || 1)) * 100)} %`).join(', ')}>
        <circle cx="70" cy="70" r={R} className="anneau-fond" />
        {total > 0 && parts.filter((p) => p.valeur > 0).map((p) => {
          const part = (p.valeur / total) * C, debut = cumul; cumul += part;
          return <circle key={p.nom} cx="70" cy="70" r={R} fill="none" stroke={p.couleur} strokeWidth="18" strokeDasharray={`${part} ${C - part}`}
            strokeDashoffset={-debut} transform="rotate(-90 70 70)" className="anneau-part" />;
        })}
        <text x="70" y="66" textAnchor="middle" className="anneau-centre">{centre}</text>
        <text x="70" y="84" textAnchor="middle" className="anneau-sous">{unite}</text>
      </svg>
      <ul className="legende-anneau">
        {parts.filter((p) => p.valeur > 0).map((p) => (
          <li key={p.nom}><span className="pastille-couleur" style={{ background: p.couleur }} aria-hidden="true" />{p.nom}<strong>{Math.round((p.valeur / (total || 1)) * 100)} %</strong></li>
        ))}
      </ul>
    </div>
  );
}

export function PagePilotage({ lieu }: { lieu?: Lieu }) {
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [t, setT] = useState<Tableau | null>(null);
  const [erreur, setErreur] = useState('');
  const [parBoutique, setParBoutique] = useState<{ nom: string; ca: number }[] | null>(null);
  const lieux = useLieux();
  useEffect(() => {
    setT(null); setErreur('');
    void supabase.rpc('tableau_bord', { p_boutique: lieu?.id ?? null, p_debut: periode.debut.toISOString(), p_fin: periode.fin.toISOString() })
      .then(({ data, error }) => { if (error) setErreur(messageErreur(error)); else setT(data as Tableau); });
  }, [lieu?.id, periode]);
  // Au niveau du groupe : la comparaison des boutiques sur la même période.
  useEffect(() => {
    if (lieu || !lieux) return;
    const boutiques = lieux.filter((l) => !l.magasin_general);
    setParBoutique(null);
    void Promise.all(boutiques.map((b) => supabase.rpc('tableau_bord', { p_boutique: b.id, p_debut: periode.debut.toISOString(), p_fin: periode.fin.toISOString() })
      .then(({ data }) => ({ nom: b.nom, ca: Number((data as Tableau | null)?.periode?.ca ?? 0) }))))
      .then((l) => setParBoutique(l.sort((a, b) => b.ca - a.ca)));
  }, [lieu, lieux, periode]);

  const entete = (
    <div className="rangee-actions rangee-entre pilotage-entete">
      <h2 className="titre-section">{lieu ? lieu.nom : 'Tout le groupe'}</h2>
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
    </div>
  );
  if (erreur) return <div className="pile">{entete}<p className="alerte alerte-erreur" role="alert">{erreur}</p></div>;
  if (!t) return <div className="pile">{entete}<p className="discret" aria-busy="true">Calcul…</p></div>;
  const s = t.stock;
  const stockParts = [
    { nom: 'Disponibles', valeur: Math.max(0, s.disponibles - s.faibles), couleur: '#0f9b77' },
    { nom: 'Stock faible', valeur: s.faibles, couleur: '#f2a65e' },
    { nom: 'En rupture', valeur: s.ruptures, couleur: '#a3261b' },
  ];
  const tuileStock = (
    <div className="tuile pilotage-graphe">
      <h3 className="tuile-titre"><Icone nom="stock" taille={18} /> État du stock</h3>
      <Anneau parts={stockParts} centre={String(s.disponibles + s.ruptures)} unite="produits" />
    </div>
  );
  if (!t.finances || !t.periode || !t.precedente) {
    return <div className="pile">{entete}<div className="pilotage-graphes">{tuileStock}</div>
      <p className="discret petit">Les graphiques des ventes sont réservés aux comptes qui suivent les finances.</p></div>;
  }
  const p = t.periode, a = t.precedente, pay = t.paiements!, dep = t.depenses!;
  const panier = p.nb_ventes ? p.ca / p.nb_ventes : 0;
  const paiements = (['Espèces', 'TMoney', 'Flooz', 'Mobile Money', 'Carte', 'Crédit', 'Avoir'] as const).map((nom, i) => ({
    nom, couleur: COULEURS_PAIEMENT[nom], valeur: Number([pay.especes, pay.tmoney, pay.flooz, pay.mobile, pay.carte, pay.credit, pay.avoir][i] ?? 0) }));
  const totalPay = paiements.reduce((x, q) => x + q.valeur, 0);
  return (
    <div className="pile">
      {entete}
      <section className="indics pilotage-kpis" aria-label="Chiffres clés">
        <div className="indic indic-fort"><span className="indic-titre">Chiffre d’affaires</span><span className="indic-valeur">{fcfa(p.ca)} <small>F</small></span>
          <span className="indic-pied"><Variation maintenant={p.ca} avant={a.ca} /></span></div>
        <div className="indic"><span className="indic-titre">Ventes</span><span className="indic-valeur">{p.nb_ventes}</span><span className="indic-pied">panier moyen {fcfa(panier)} F</span></div>
        <div className="indic"><span className="indic-titre">Bénéfice brut</span><span className="indic-valeur">{fcfa(p.benefice)} <small>F</small></span>
          <span className="indic-pied"><Variation maintenant={p.benefice} avant={a.benefice} /></span></div>
        <div className={'indic' + (p.benefice - dep.periode < 0 ? ' indic-alerte' : '')}><span className="indic-titre">Résultat estimé</span>
          <span className="indic-valeur">{fcfa(p.benefice - dep.periode)} <small>F</small></span><span className="indic-pied">après {fcfa(dep.periode)} F de dépenses</span></div>
      </section>
      <section className="pilotage-graphes" aria-label="Graphiques">
        <div className="tuile pilotage-graphe pilotage-large">
          <h3 className="tuile-titre"><Icone nom="tendance" taille={18} /> Évolution du chiffre d’affaires</h3>
          {t.courbe?.length ? <Courbe points={t.courbe.map((x) => ({ date: new Date(x.jour), total: Number(x.ca), nb: Number(x.nb) }))} /> : <p className="discret">Aucune vente sur la période.</p>}
        </div>
        <div className="tuile pilotage-graphe">
          <h3 className="tuile-titre"><Icone nom="argent" taille={18} /> Paiements</h3>
          {totalPay ? <Anneau parts={paiements} centre={fcfa(totalPay)} /> : <p className="discret">Aucun paiement.</p>}
        </div>
        <div className="tuile pilotage-graphe">
          <h3 className="tuile-titre"><Icone nom="modules" taille={18} /> Ventes par catégorie</h3>
          {t.categories?.length ? <Barres lignes={t.categories.map((c) => ({ nom: c.categorie, valeur: Number(c.ca), texte: `${fcfa(c.ca)} F` }))} /> : <p className="discret">Aucune vente.</p>}
        </div>
        <div className="tuile pilotage-graphe">
          <h3 className="tuile-titre"><Icone nom="tendance" taille={18} /> Produits les plus vendus</h3>
          {t.top?.length ? <Barres lignes={t.top.map((x) => ({ nom: x.produit, valeur: Number(x.ca), texte: `${x.unites} u. · ${fcfa(x.ca)} F` }))} /> : <p className="discret">Aucune vente.</p>}
        </div>
        {tuileStock}
        {!lieu && (
          <div className="tuile pilotage-graphe pilotage-large">
            <h3 className="tuile-titre"><Icone nom="boutiques" taille={18} /> Chiffre d’affaires par boutique</h3>
            {!parBoutique ? <p className="discret" aria-busy="true">Calcul…</p> : parBoutique.some((b) => b.ca > 0)
              ? <Barres lignes={parBoutique.map((b) => ({ nom: b.nom, valeur: b.ca, texte: `${fcfa(b.ca)} F` }))} /> : <p className="discret">Aucune vente sur la période.</p>}
          </div>
        )}
      </section>
    </div>
  );
}

