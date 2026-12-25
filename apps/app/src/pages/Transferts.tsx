import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exporterExcel, exporterPdf, type Colonne } from '../exports';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { useLieux, useTousLesLieux } from '../lieux';
import { pdfTexte, telecharger, type LignePdf } from '../pdf';
import { FiltrePeriode, periodeMois, type Periode } from '../Periode';
import { bip } from '../Scanner';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';
import { avecCouts, chargerCouts } from '../couts';
import type { Produit } from './Stock';
import { ChampScan } from './StockPlus';
import { confirmer } from '../Confirmation';
import { SortiesMarche } from './Marche';
import { toutLire } from '../lectureEntiere';

// Transferts entre boutiques, magasins et entrepôts.
// Brouillon → demande → validation → préparation → expédition (en transit) → réception
// (partielle possible) → écarts réglés → reçu. La base revérifie chaque étape
// (rôle dans le lieu, droits du compte, routes autorisées) et garde un journal d'étapes.

type Statut = 'brouillon' | 'demande' | 'valide' | 'prepare' | 'expedie' | 'partiel' | 'ecart' | 'recu' | 'refuse' | 'annule';
interface Transfert {
  id: string; numero: number; source_id: string; destination_id: string; statut: Statut; note: string | null; motif: string | null;
  demande_par: string; demande_le: string; valide_le: string | null; prepare_le: string | null; expedie_le: string | null; recu_le: string | null;
  clos_le: string | null; traite_le: string | null; transporteur: string | null; motif_refus: string | null; commentaire_validation: string | null;
  observation_preparation: string | null; observation_expedition: string | null; observation_reception: string | null;
  lignes?: { produit_id: string; quantite_demandee: number; produit: { nom: string; variante: string | null } | null }[];
}
interface LigneT {
  produit_id: string; quantite_demandee: number; quantite_validee: number | null; quantite_preparee: number | null; quantite_expediee: number | null;
  quantite_recue: number | null; quantite_endommagee: number; quantite_regularisee: number; decision: string | null; motif_ecart: string | null;
  produit: { nom: string; variante: string | null; code_barres: string | null; reference: string | null } | null;
}
interface Etape { id: number; etape: string; par: string | null; le: string; observation: string | null }

export const STATUT: Record<Statut, { libelle: string; classe: string }> = {
  brouillon: { libelle: 'Brouillon', classe: 'statut-annule' }, demande: { libelle: 'À autoriser', classe: 'statut-attente' },
  valide: { libelle: 'Autorisé', classe: 'statut-attente' }, prepare: { libelle: 'Préparé', classe: 'statut-attente' },
  expedie: { libelle: 'En transit', classe: 'statut-route' }, partiel: { libelle: 'Reçu en partie', classe: 'statut-route' },
  ecart: { libelle: 'Écart à régler', classe: 'statut-ecart' }, recu: { libelle: 'Reçu', classe: 'statut-recu' },
  refuse: { libelle: 'Refusé', classe: 'statut-refuse' }, annule: { libelle: 'Annulé', classe: 'statut-annule' },
};
const ETAPES: Record<string, string> = {
  brouillon: 'Brouillon enregistré', demande: 'Demande envoyée', validation: 'Autorisation', refus: 'Refus', annulation: 'Annulation',
  preparation: 'Préparation', expedition: 'Expédition', reception_partielle: 'Réception partielle', reception: 'Réception', regularisation: 'Écarts réglés',
};
const MOTIFS = ['Réassort', 'Rupture', 'Équilibrage des stocks', 'Retour au magasin', 'Ouverture d’une boutique', 'Autre'];
const quand = (d: string | null) => (d ? new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const nomP = (p: { nom: string; variante: string | null } | null) => (p ? [p.nom, p.variante].filter(Boolean).join(' ') : 'Produit');
const reste = (l: LigneT) => Math.max(0, (l.quantite_expediee ?? 0) - (l.quantite_recue ?? 0) - l.quantite_endommagee - l.quantite_regularisee);
/** Marchandise partie mais pas encore comptée à l'arrivée : elle se réceptionne, même après un écart (réception validée à 0 par erreur). */
const resteARecevoir = (t: { statut: Statut }, lignes: LigneT[]) =>
  ['expedie', 'partiel'].includes(t.statut) || (t.statut === 'ecart' && lignes.some((l) => reste(l) > 0));
const surplus = (l: LigneT) => Math.max(0, (l.quantite_recue ?? 0) - (l.quantite_expediee ?? 0));

function useDroitsLieux() {
  const { profil, affectations } = useSession();
  const direction = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';
  const role = (id: string) => affectations.find((a) => a.boutique_id === id)?.role;
  return {
    moi: profil?.id ?? '',
    direction,
    gere: (id: string) => direction || role(id) === 'gerant',
    stock: (id: string) => direction || role(id) === 'gerant' || role(id) === 'gestionnaire_stock',
    agit: (id: string) => direction || (!!role(id) && role(id) !== 'superviseur'),
  };
}

// ---- Écran principal -------------------------------------------------------------------------
export function Transferts({ lieu }: { lieu?: Lieu }) {
  const lieux = useTousLesLieux();
  const d = useDroitsLieux();
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [liste, setListe] = useState<Transfert[] | null>(null);
  const [transit, setTransit] = useState<{ transfert_id: string; numero: number; source: string; destination: string; produit: string; quantite: number }[]>([]);
  const [erreur, setErreur] = useState('');
  const [ouvert, setOuvert] = useState<string | null>(() => location.pathname.match(/\/transferts\/([0-9a-f-]{36})/i)?.[1] ?? null);
  const [nouveau, setNouveau] = useState(() => new URLSearchParams(location.search).has('nouveau'));
  const [marche, setMarche] = useState(false);
  const { affectations } = useSession();
  const peutMarche = lieu ? !lieu.magasin_general && d.stock(lieu.id) : d.direction || affectations.some((a) => a.role === 'gerant' || a.role === 'gestionnaire_stock');
  const [statutF, setStatutF] = useState<'' | Statut | 'actifs'>('');
  const [recherche, setRecherche] = useState('');
  const [departF, setDepartF] = useState('');
  const [arriveeF, setArriveeF] = useState('');
  const nom = (id: string) => lieux?.find((l) => l.id === id)?.nom ?? 'Lieu';

  const charger = useCallback(async () => {
    let q = supabase.from('transferts')
      .select('*, lignes:lignes_transfert(produit_id, quantite_demandee, produit:produits(nom, variante))')
      .gte('demande_le', periode.debut.toISOString()).lt('demande_le', periode.fin.toISOString())
      .order('demande_le', { ascending: false }).limit(1000);
    if (lieu) q = q.or(`source_id.eq.${lieu.id},destination_id.eq.${lieu.id}`);
    const [r, tr] = await Promise.all([q, supabase.rpc('stock_en_transit', { p_lieu: lieu?.id ?? null })]);
    if (r.error) setErreur(messageErreur(r.error)); else setErreur('');
    setListe((r.data as unknown as Transfert[]) ?? []);
    setTransit((tr.data ?? []) as typeof transit);
  }, [periode, lieu]);
  useEffect(() => { void charger(); }, [charger]);

  const n = (f: (t: Transfert) => boolean) => (liste ?? []).filter(f).length;
  const aTraiter = n((t) => ['demande', 'valide', 'prepare'].includes(t.statut) && (!lieu || t.source_id === lieu.id));
  const aRecevoir = n((t) => ['expedie', 'partiel'].includes(t.statut) && (!lieu || t.destination_id === lieu.id));
  const ecarts = n((t) => t.statut === 'ecart');
  const brouillons = n((t) => t.statut === 'brouillon' && t.demande_par === d.moi);
  const r = recherche.trim().toLowerCase();
  const visibles = (liste ?? []).filter((t) => (!statutF || (statutF === 'actifs' ? !['recu', 'refuse', 'annule'].includes(t.statut) : t.statut === statutF))
    && (!departF || t.source_id === departF) && (!arriveeF || t.destination_id === arriveeF)
    && (!r || String(t.numero).includes(r) || (t.lignes ?? []).some((l) => nomP(l.produit).toLowerCase().includes(r))));
  const unitesTransit = transit.reduce((s, x) => s + x.quantite, 0);

  async function rapport(format: 'pdf' | 'excel') {
    const { data, error } = await supabase.rpc('rapport', { p_type: 'transferts', p_boutique: lieu?.id ?? null, p_debut: periode.debut.toISOString(), p_fin: periode.fin.toISOString() });
    if (error) return setErreur(messageErreur(error));
    const colonnes: Colonne[] = [{ cle: 'numero', titre: 'N°', nombre: true }, { cle: 'date', titre: 'Date' }, { cle: 'depart', titre: 'Départ' }, { cle: 'arrivee', titre: 'Arrivée' },
      { cle: 'statut', titre: 'Statut' }, { cle: 'demandees', titre: 'Demandées', nombre: true }, { cle: 'expediees', titre: 'Expédiées', nombre: true },
      { cle: 'recues', titre: 'Reçues', nombre: true }, { cle: 'endommagees', titre: 'Abîmées', nombre: true }, { cle: 'ecart', titre: 'Écart', nombre: true }, { cle: 'transporteur', titre: 'Transport' }];
    const lignes = ((data ?? []) as Record<string, unknown>[]).map((x) => ({ ...x, statut: STATUT[x.statut as Statut]?.libelle ?? x.statut }));
    const fichier = `transferts-${(lieu?.code ?? 'groupe').toLowerCase()}-${periode.debut.toLocaleDateString('en-CA')}`;
    if (format === 'pdf') exporterPdf(fichier, 'Rapport des transferts', `${lieu?.nom ?? 'Tout le groupe'} · ${periode.libelle}`, colonnes, lignes);
    else exporterExcel(fichier, 'Transferts', colonnes, lignes);
  }

  return (
    <div className="pile">
      <div className="rangee-actions">
        {(lieu ? d.agit(lieu.id) : d.direction) && <button className="bouton bouton-principal" onClick={() => setNouveau(true)}><Icone nom="ajouter" taille={20} /> Nouveau transfert</button>}
        {peutMarche && <button className="bouton" onClick={() => setMarche(true)}><Icone nom="transferts" taille={18} /> Sortie au marché</button>}
        <button className="bouton" onClick={() => void rapport('pdf')}><Icone nom="facture" taille={18} /> Rapport PDF</button>
        <button className="bouton" onClick={() => void rapport('excel')}><Icone nom="tableau" taille={18} /> Excel</button>
      </div>
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      <section className="kpis" aria-label="Indicateurs des transferts">
        <button className={'kpi kpi-bouton' + (aTraiter ? ' kpi-alerte' : '')} onClick={() => setStatutF('actifs')}><span className="kpi-titre">À traiter{lieu ? ` par ${lieu.nom}` : ''}</span><span className="kpi-valeur">{aTraiter}</span></button>
        <button className="kpi kpi-bouton" onClick={() => setStatutF('expedie')}><span className="kpi-titre">À recevoir</span><span className="kpi-valeur">{aRecevoir}</span></button>
        <div className="kpi"><span className="kpi-titre">Unités en transit</span><span className="kpi-valeur">{unitesTransit}</span></div>
        <button className={'kpi kpi-bouton' + (ecarts ? ' kpi-alerte' : '')} onClick={() => setStatutF('ecart')}><span className="kpi-titre">Écarts à régler</span><span className="kpi-valeur">{ecarts}</span></button>
        {brouillons > 0 && <button className="kpi kpi-bouton" onClick={() => setStatutF('brouillon')}><span className="kpi-titre">Mes brouillons</span><span className="kpi-valeur">{brouillons}</span></button>}
      </section>

      <SortiesMarche lieu={lieu} nouvelle={marche} fermerNouvelle={() => setMarche(false)} />

      {!!transit.length && (
        <details className="carte-transit verre">
          <summary><Icone nom="transferts" taille={18} /> Marchandises en transit : {unitesTransit} unité{unitesTransit > 1 ? 's' : ''}</summary>
          <ul className="liste-simple">
            {transit.map((x, i) => <li key={i}><button type="button" className="ligne-cloture-corps" onClick={() => setOuvert(x.transfert_id)}>
              <span>N° {x.numero} · {x.produit} · {x.source} → {x.destination}</span></button><strong>{x.quantite}</strong></li>)}
          </ul>
        </details>
      )}

      <div className="stock-filtres">
        <label className="champ champ-recherche"><span className="sr">Rechercher</span><Icone nom="recherche" taille={18} />
          <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="N° de transfert ou produit" inputMode="search" /></label>
        <select value={statutF} onChange={(e) => setStatutF(e.target.value as typeof statutF)} aria-label="Filtrer par statut">
          <option value="">Tous les statuts</option><option value="actifs">En cours</option>
          {(Object.keys(STATUT) as Statut[]).map((s) => <option key={s} value={s}>{STATUT[s].libelle}</option>)}
        </select>
        <select value={departF} onChange={(e) => setDepartF(e.target.value)} aria-label="Lieu de départ">
          <option value="">Tous les départs</option>{(lieux ?? []).map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select>
        <select value={arriveeF} onChange={(e) => setArriveeF(e.target.value)} aria-label="Lieu d’arrivée">
          <option value="">Toutes les arrivées</option>{(lieux ?? []).map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select>
      </div>

      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !visibles.length ? <div className="vide"><p>Aucun transfert pour ces filtres.</p></div> : (
        <ul className="liste">
          {visibles.map((t) => (
            <li key={t.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setOuvert(t.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOuvert(t.id); }}>
              <div className="ligne-principal">
                <span className="ligne-titre">N° {t.numero} · {nom(t.source_id)} → {nom(t.destination_id)}</span>
                <span className="discret petit">{[quand(t.demande_le), t.motif, `${(t.lignes ?? []).length} produit${(t.lignes ?? []).length > 1 ? 's' : ''}`,
                  t.transporteur && `transport : ${t.transporteur}`].filter(Boolean).join(' · ')}</span>
              </div>
              <span className={'statut ' + STATUT[t.statut].classe}>{STATUT[t.statut].libelle}</span>
            </li>
          ))}
        </ul>
      )}
      {nouveau && <NouveauTransfert lieu={lieu} fermer={() => { setNouveau(false); void charger(); }} apres={async (id) => { setNouveau(false); await charger(); setOuvert(id); }} />}
      {ouvert && <DetailTransfert id={ouvert} fermer={() => setOuvert(null)} apres={charger} />}
    </div>
  );
}

// ---- Nouveau transfert ------------------------------------------------------------------------
type Genre = 'boutique' | 'magasin';
type TypeT = 'bb' | 'mb' | 'mm' | 'bm';
const TYPES: { id: TypeT; depart: Genre; arrivee: Genre; titre: string; aide: string }[] = [
  { id: 'bb', depart: 'boutique', arrivee: 'boutique', titre: 'Boutique → Boutique', aide: 'D’une boutique à une autre' },
  { id: 'mb', depart: 'magasin', arrivee: 'boutique', titre: 'Magasin → Boutique', aide: 'Réassort depuis un magasin' },
  { id: 'mm', depart: 'magasin', arrivee: 'magasin', titre: 'Magasin → Magasin', aide: 'D’un magasin à un autre' },
  { id: 'bm', depart: 'boutique', arrivee: 'magasin', titre: 'Boutique → Magasin', aide: 'Retour au magasin' },
];
const ICONE_GENRE: Record<Genre, 'boutiques' | 'entrepot'> = { boutique: 'boutiques', magasin: 'entrepot' };
const typeDe = (d: Genre, a: Genre): TypeT => TYPES.find((t) => t.depart === d && t.arrivee === a)!.id;

/** Choix d'un lieu parmi ceux qui existent : des pastilles, la choisie en couleur ; aucune ne disparaît. */
function ChoixLieu({ titre, genre, lieux, valeur, interdit, refuse, choisir }: {
  titre: string; genre: Genre; lieux: Lieu[]; valeur: string; interdit?: string; refuse?: (id: string) => boolean; choisir: (id: string) => void;
}) {
  const [filtre, setFiltre] = useState('');
  const f = filtre.trim().toLowerCase();
  const visibles = lieux.filter((l) => !f || l.nom.toLowerCase().includes(f) || l.code.toLowerCase().includes(f) || l.id === valeur);
  return (
    <div className="transfert-lieu">
      <div className="transfert-lieu-tete">
        <span className="transfert-lieu-titre"><Icone nom={ICONE_GENRE[genre]} taille={16} /> {titre}</span>
        {lieux.length > 6 && <input className="transfert-lieu-filtre" value={filtre} onChange={(e) => setFiltre(e.target.value)} placeholder="Chercher…" aria-label={`Chercher ${titre.toLowerCase()}`} />}
      </div>
      <div className="transfert-pastilles" role="radiogroup" aria-label={titre}>
        {visibles.map((l) => {
          const bloque = l.id === interdit || !!refuse?.(l.id);
          return (
            <button key={l.id} type="button" role="radio" aria-checked={l.id === valeur} disabled={bloque}
              className={'transfert-pastille' + (l.id === valeur ? ' actif' : '')} onClick={() => choisir(l.id === valeur ? '' : l.id)}
              title={l.id === interdit ? 'Déjà choisi de l’autre côté' : bloque ? 'Transfert non autorisé vers ce lieu' : l.nom}>
              <Icone nom={l.id === valeur ? 'pointage' : ICONE_GENRE[genre]} taille={14} />
              <span>{l.nom}</span>
            </button>
          );
        })}
        {!visibles.length && <span className="discret petit">{lieux.length ? 'Aucun lieu ne correspond.' : `Aucun ${genre} pour l’instant.`}</span>}
      </div>
    </div>
  );
}

function NouveauTransfert({ lieu, fermer, apres, brouillon }: { lieu?: Lieu; fermer: () => void; apres: (id: string) => Promise<void>; brouillon?: Transfert & { lignesDetail: LigneT[] } }) {
  // Tous les lieux du groupe sont proposés (on peut envoyer vers une boutique qui n'est pas la sienne) ;
  // il faut seulement que le départ ou l'arrivée soit un de ses lieux.
  const mesLieux = useLieux();
  const lieux = useTousLesLieux();
  const estAMoi = (id: string) => !!mesLieux?.some((l) => l.id === id);
  const moi = useSession().profil;
  const direction = moi?.role === 'super_admin';
  // Saisie en cours gardée sur l'appareil (nouveau transfert) : rien n'est perdu si la fenêtre se ferme.
  const cleSaisie = `maxi-transfert-saisie-${moi?.id ?? ''}`;
  const [saisie] = useState(() => {
    if (brouillon) return null;
    try { return JSON.parse(localStorage.getItem(cleSaisie) ?? 'null') as { type: TypeT | null; depart: string; arrivee: string; lignes: { pid: string; qte: number }[]; motif: string; commentaire: string } | null; }
    catch { return null; }
  });
  const genre = (id: string): Genre | null => { const l = lieux?.find((x) => x.id === id); return l ? (l.magasin_general ? 'magasin' : 'boutique') : null; };
  const [typeChoisi, setTypeChoisi] = useState<TypeT | null>(saisie?.type ?? null);
  const [depart, setDepart] = useState(brouillon?.source_id ?? saisie?.depart ?? (lieu?.magasin_general ? lieu.id : ''));
  const [arrivee, setArrivee] = useState(brouillon?.destination_id ?? saisie?.arrivee ?? (lieu && !lieu.magasin_general ? lieu.id : ''));
  const typeParDefaut: TypeT = brouillon && genre(brouillon.source_id) && genre(brouillon.destination_id)
    ? typeDe(genre(brouillon.source_id)!, genre(brouillon.destination_id)!) : lieu?.magasin_general ? 'mb' : 'bb';
  const type = TYPES.find((t) => t.id === (typeChoisi ?? typeParDefaut))!;
  const [produits, setProduits] = useState<Produit[]>([]);
  const [stockSrc, setStockSrc] = useState<Record<string, number>>({});
  const [routes, setRoutes] = useState<{ source_id: string; destination_id: string }[]>([]);
  const [lignes, setLignes] = useState<{ pid: string; qte: number }[]>(() => brouillon?.lignesDetail.map((l) => ({ pid: l.produit_id, qte: l.quantite_demandee })) ?? saisie?.lignes ?? []);
  const [motif, setMotif] = useState(brouillon?.motif ?? saisie?.motif ?? 'Réassort');
  const [commentaire, setCommentaire] = useState(brouillon?.note ?? saisie?.commentaire ?? '');
  const termine = useRef(false);
  useEffect(() => {
    if (brouillon || termine.current) return;
    try {
      if (lignes.length) localStorage.setItem(cleSaisie, JSON.stringify({ type: typeChoisi, depart, arrivee, lignes, motif, commentaire }));
      else localStorage.removeItem(cleSaisie);
    } catch { /* stockage plein ou bloqué */ }
  }, [brouillon, cleSaisie, typeChoisi, depart, arrivee, lignes, motif, commentaire]);
  /** Fermeture (croix, clic à côté, Échap, bouton) : ce qui est saisi part en brouillon, jamais perdu. */
  async function quitter() {
    if (!termine.current && lignes.length && depart && arrivee && lignes.every((l) => Number.isInteger(l.qte) && l.qte > 0)) {
      termine.current = true;
      const { error } = await supabase.rpc('creer_transfert', { p: { id: brouillon?.id ?? null, source: depart, destination: arrivee, motif, commentaire, brouillon: true,
        lignes: lignes.map((l) => ({ produit_id: l.pid, quantite: l.qte })) } });
      if (!error) { try { localStorage.removeItem(cleSaisie); } catch { /* */ } }
      else termine.current = false;   // la copie sur l'appareil reste : la saisie reviendra au prochain transfert
    }
    fermer();
  }
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const source = depart;
  const destination = arrivee;
  useEffect(() => {
    void Promise.all([
      toutLire((de, a) => supabase.from('produits').select('id, nom, marque, variante, code_barres, prix_vente, categorie_id, reference').eq('actif', true).order('nom').order('id').range(de, a)),
      chargerCouts(),
      supabase.from('routes_transfert').select('source_id, destination_id'),
    ]).then(([p, couts, ro]) => { setProduits(avecCouts((p.data ?? []) as Produit[], couts)); setRoutes((ro.data ?? []) as typeof routes); });
  }, []);
  useEffect(() => {
    if (!source) { setStockSrc({}); return; }
    void toutLire((de, a) => supabase.from('stocks').select('produit_id, quantite').eq('boutique_id', source).order('produit_id').range(de, a))
      .then(({ data }) => setStockSrc(Object.fromEntries(((data ?? []) as { produit_id: string; quantite: number }[]).map((x) => [x.produit_id, x.quantite]))));
  }, [source]);
  const routeOk = (s: string, t: string) => !routes.some((r) => r.source_id === s) || routes.some((r) => r.source_id === s && r.destination_id === t);
  const duGenre = (g: Genre) => (lieux ?? []).filter((l) => l.actif && (g === 'magasin') === l.magasin_general);
  function choisirType(t: TypeT) {
    const k = TYPES.find((x) => x.id === t)!;
    setTypeChoisi(t);
    const d = genre(depart) === k.depart ? depart : '';
    const a = genre(arrivee) === k.arrivee ? arrivee : '';
    const g = lieu ? (lieu.magasin_general ? 'magasin' : 'boutique') : null;
    setDepart(d || (!a && lieu && g === k.depart && g !== k.arrivee ? lieu.id : ''));
    setArrivee(a || (!d && lieu && g === k.arrivee ? lieu.id : ''));
  }
  function inverser() {
    setTypeChoisi(typeDe(type.arrivee, type.depart));
    setDepart(arrivee); setArrivee(depart);
  }
  const ajouter = useCallback((p: Produit) => setLignes((ls) => (ls.some((l) => l.pid === p.id) ? ls.map((l) => (l.pid === p.id ? { ...l, qte: l.qte + 1 } : l)) : [...ls, { pid: p.id, qte: 1 }])), []);
  const produit = (id: string) => produits.find((p) => p.id === id);
  const depasse = lignes.filter((l) => l.qte > (stockSrc[l.pid] ?? 0));
  const unites = lignes.reduce((x, l) => x + (Number.isFinite(l.qte) ? l.qte : 0), 0);

  async function enregistrer(enBrouillon: boolean) {
    setErreur('');
    if (!source || !destination) return setErreur('Choisissez le lieu de départ et le lieu d’arrivée.');
    if (!lignes.length) return setErreur('Scannez ou ajoutez au moins un produit.');
    if (lignes.some((l) => !Number.isInteger(l.qte) || l.qte <= 0)) return setErreur('Chaque quantité est un nombre entier positif.');
    setEnvoi(true);
    const { data, error } = await supabase.rpc('creer_transfert', { p: { id: brouillon?.id ?? null, source, destination, motif, commentaire, brouillon: enBrouillon,
      lignes: lignes.map((l) => ({ produit_id: l.pid, quantite: l.qte })) } });
    if (!error && !enBrouillon && direction) {
      // La direction autorise elle-même son transfert ; si le stock manque, il reste en attente.
      await supabase.rpc('valider_transfert', { p_transfert: data as string });
    }
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    termine.current = true;
    try { localStorage.removeItem(cleSaisie); } catch { /* */ }
    await apres(data as string);
  }
  return (
    <Fenetre titre={brouillon ? `Brouillon n° ${brouillon.numero}` : 'Nouveau transfert'} sousTitre="Choisissez le type, le trajet, puis scannez les produits. Fermer garde la saisie en brouillon." icone="transferts" fermer={() => void quitter()} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <span className="transfert-pied">
          <button className="bouton" onClick={() => void quitter()}><Icone nom="fermer" taille={16} /> Fermer</button>
          <button className="bouton" disabled={envoi} onClick={() => void enregistrer(true)}><Icone nom="historique" taille={16} /> Brouillon</button>
          <button className="bouton bouton-principal" disabled={envoi} onClick={() => void enregistrer(false)}>
            <Icone nom={direction ? 'pointage' : 'cadenas'} taille={16} /> {direction ? 'Envoyer et autoriser' : 'Demander l’autorisation'}</button>
        </span></>}>
      <div className="formulaire operation transfert-form">
        {saisie && !brouillon && (
          <p className="alerte" role="status"><Icone nom="historique" taille={16} /> Votre saisie précédente a été reprise ({saisie.lignes.length} produit{saisie.lignes.length > 1 ? 's' : ''}).{' '}
            <button type="button" className="lien" onClick={() => { termine.current = false; setLignes([]); setCommentaire(''); }}>Tout effacer</button></p>
        )}
        <section className="transfert-etape" aria-label="Type de transfert">
          <h4 className="transfert-etape-titre"><span>1</span> Type de transfert</h4>
          <div className="transfert-types" role="radiogroup" aria-label="Type de transfert">
            {TYPES.map((t) => (
              <button key={t.id} type="button" role="radio" aria-checked={type.id === t.id} className={'transfert-type' + (type.id === t.id ? ' actif' : '')} onClick={() => choisirType(t.id)}>
                <span className="transfert-type-icones"><Icone nom={ICONE_GENRE[t.depart]} taille={16} /><Icone nom="fleche" taille={12} /><Icone nom={ICONE_GENRE[t.arrivee]} taille={16} /></span>
                <strong>{t.titre}</strong><small>{t.aide}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="transfert-etape" aria-label="Trajet">
          <h4 className="transfert-etape-titre"><span>2</span> Trajet</h4>
          <div className="transfert-trajet">
            <ChoixLieu titre={type.depart === 'magasin' ? 'Magasin de départ' : 'Boutique de départ'} genre={type.depart} lieux={duGenre(type.depart)}
              valeur={depart} interdit={arrivee} choisir={setDepart} />
            <button type="button" className="transfert-inverser" onClick={inverser} title="Inverser départ et arrivée" aria-label="Inverser départ et arrivée"><Icone nom="transferts" taille={18} /></button>
            <ChoixLieu titre={type.arrivee === 'magasin' ? 'Magasin d’arrivée' : 'Boutique d’arrivée'} genre={type.arrivee} lieux={duGenre(type.arrivee)}
              valeur={arrivee} interdit={depart} refuse={(id) => (!!depart && !routeOk(depart, id)) || (!!depart && !estAMoi(depart) && !estAMoi(id))} choisir={setArrivee} />
          </div>
        </section>

        <section className="transfert-etape" aria-label="Produits à transférer">
          <h4 className="transfert-etape-titre"><span>3</span> Produits {lignes.length > 0 && <small className="discret">{lignes.length} produit{lignes.length > 1 ? 's' : ''} · {unites} unité{unites > 1 ? 's' : ''}</small>}</h4>
          <ChampScan produits={produits} surProduit={ajouter} />
          <div className="tableau-lignes">
            {lignes.map((l) => {
              const p = produit(l.pid); const dispo = stockSrc[l.pid] ?? 0;
              return (
                <div key={l.pid} className="ligne-transfert">
                  <span className="pile-serree" style={{ gap: 0, minWidth: 0 }}><strong>{p ? [p.nom, p.variante].filter(Boolean).join(' ') : 'Produit'}</strong>
                    <small className={dispo < l.qte ? 'rouge' : 'discret'}>{source ? `${dispo} disponible${dispo > 1 ? 's' : ''} au départ` : 'Choisissez le départ'}</small></span>
                  <input type="number" min={1} inputMode="numeric" className="champ-quantite" value={l.qte} aria-label="Quantité"
                    onChange={(e) => setLignes((ls) => ls.map((x) => (x.pid === l.pid ? { ...x, qte: Math.floor(Number(e.target.value)) } : x)))} />
                  <button type="button" className="bouton-icone bouton-icone-danger" aria-label="Retirer" title="Retirer" onClick={() => setLignes((ls) => ls.filter((x) => x.pid !== l.pid))}><Icone nom="corbeille" taille={18} /></button>
                </div>
              );
            })}
            {!lignes.length && <p className="transfert-vide"><Icone nom="stock" taille={18} /> Aucun produit : scannez le premier.</p>}
            {source && depasse.length > 0 && <p className="alerte">{depasse.length} produit(s) dépassent le stock du lieu de départ : l’autorisation sera refusée tant que le stock ne suffit pas.</p>}
          </div>
        </section>

        <section className="transfert-etape" aria-label="Motif">
          <h4 className="transfert-etape-titre"><span>4</span> Motif</h4>
          <div className="grille-champs">
            <label className="champ"><span>Motif</span><select value={motif} onChange={(e) => setMotif(e.target.value)}>{MOTIFS.map((m) => <option key={m}>{m}</option>)}</select></label>
            <label className="champ"><span>Commentaire</span><input value={commentaire} onChange={(e) => setCommentaire(e.target.value)} maxLength={300} placeholder="ex. Pour le week-end" /></label>
          </div>
        </section>

        <p className="transfert-autorisation"><Icone nom="cadenas" taille={18} />
          <span>{direction
            ? 'Vous êtes la direction : votre envoi vaut autorisation, le départ peut préparer et expédier.'
            : 'Ce transfert part chez la Directrice ou l’Assistante pour autorisation. Il ne se prépare et ne s’expédie qu’une fois autorisé.'}</span></p>
      </div>
    </Fenetre>
  );
}

// ---- Détail et étapes -------------------------------------------------------------------------
function DetailTransfert({ id, fermer, apres }: { id: string; fermer: () => void; apres: () => Promise<void> }) {
  const lieux = useTousLesLieux();
  const d = useDroitsLieux();
  const [t, setT] = useState<Transfert | null>(null);
  const [lignes, setLignes] = useState<LigneT[]>([]);
  const [etapes, setEtapes] = useState<Etape[]>([]);
  const [noms, setNoms] = useState<Record<string, string>>({});
  const [action, setAction] = useState<null | 'valider' | 'refuser' | 'preparer' | 'expedier' | 'recevoir' | 'regulariser' | 'modifier'>(null);
  const [erreur, setErreur] = useState('');
  const nom = (x: string) => lieux?.find((l) => l.id === x)?.nom ?? 'Lieu';
  const autorise = useSession().profil?.role === 'super_admin';
  const charger = useCallback(async () => {
    const [a, b, c] = await Promise.all([
      supabase.from('transferts').select('*').eq('id', id).maybeSingle(),
      supabase.from('lignes_transfert').select('*, produit:produits(nom, variante, code_barres, reference)').eq('transfert_id', id),
      supabase.from('etapes_transfert').select('id, etape, par, le, observation').eq('transfert_id', id).order('id'),
    ]);
    if (!a.data) { setErreur('Transfert introuvable ou non visible.'); return; }
    setT(a.data as Transfert); setLignes((b.data ?? []) as LigneT[]); setEtapes((c.data ?? []) as Etape[]);
    const ids = [...new Set([...(c.data ?? []).map((e: Etape) => e.par), (a.data as Transfert).demande_par].filter(Boolean) as string[])];
    if (ids.length) {
      const p = await supabase.from('profils').select('id, nom_complet').in('id', ids);
      setNoms(Object.fromEntries(((p.data ?? []) as { id: string; nom_complet: string }[]).map((x) => [x.id, x.nom_complet])));
    }
  }, [id]);
  useEffect(() => { void charger(); }, [charger]);
  const fini = async () => { setAction(null); await charger(); await apres(); };
  async function simple(fn: string, args: Record<string, unknown>) {
    setErreur('');
    const { error } = await supabase.rpc(fn, args);
    if (error) return setErreur(messageErreur(error));
    await fini();
  }
  /** Direction : le brouillon part et il est autorisé dans la foulée (s'il manque du stock, il reste « À autoriser »). */
  async function envoyerEtAutoriser() {
    setErreur('');
    const e1 = (await supabase.rpc('soumettre_transfert', { p_transfert: id })).error;
    if (e1) return setErreur(messageErreur(e1));
    const e2 = (await supabase.rpc('valider_transfert', { p_transfert: id })).error;
    if (e2) setErreur('Demande envoyée, mais pas encore autorisée : ' + messageErreur(e2));
    await charger(); await apres();
  }
  if (!t) return <Fenetre titre="Transfert" icone="transferts" fermer={fermer}>{erreur ? <p className="alerte alerte-erreur">{erreur}</p> : <p className="discret" aria-busy="true">Chargement…</p>}</Fenetre>;
  const s = t.statut;
  const auteur = t.demande_par === d.moi;
  const enEcart = lignes.some((l) => reste(l) > 0 || surplus(l) > 0 || l.quantite_endommagee > 0);

  function bon() {
    if (!t) return;
    const lp: LignePdf[] = [{ t: 'BON DE TRANSFERT', gras: true, centre: true }, { t: `N° ${t.numero}`, gras: true, centre: true }, { t: '' },
      { t: `Départ  : ${nom(t.source_id)}` }, { t: `Arrivée : ${nom(t.destination_id)}` }, { t: `Motif   : ${t.motif ?? ''}` },
      { t: `Demandé le ${quand(t.demande_le)} par ${noms[t.demande_par] ?? ''}` },
      ...(t.expedie_le ? [{ t: `Expédié le ${quand(t.expedie_le)}${t.transporteur ? ' · transport : ' + t.transporteur : ''}` }] : []),
      { t: '-'.repeat(60) }, { t: 'Produit'.padEnd(36) + 'Dem.'.padStart(6) + 'Exp.'.padStart(6) + 'Reçu'.padStart(6) + ' Abîmé'.padStart(6), gras: true }, { t: '-'.repeat(60) },
      ...lignes.map((l) => ({ t: nomP(l.produit).slice(0, 35).padEnd(36) + String(l.quantite_validee ?? l.quantite_demandee).padStart(6) + String(l.quantite_expediee ?? '').padStart(6)
        + String(l.quantite_recue ?? '').padStart(6) + String(l.quantite_endommagee || '').padStart(6) })),
      { t: '-'.repeat(60) }, { t: `Total expédié : ${lignes.reduce((x, l) => x + (l.quantite_expediee ?? 0), 0)} unité(s)` },
      ...(t.observation_expedition ? [{ t: 'Observation : ' + t.observation_expedition }] : []), { t: '' },
      { t: 'Signature de l’expéditeur :               Signature du réceptionnaire :' }, { t: '' }, { t: '' }];
    telecharger(pdfTexte(lp, 60), `bon-transfert-${t.numero}.pdf`);
  }

  return (
    <Fenetre titre={`Transfert n° ${t.numero}`} sousTitre={`${nom(t.source_id)} → ${nom(t.destination_id)}${t.motif ? ' · ' + t.motif : ''}`} icone="transferts" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={bon}><Icone nom="facture" taille={16} /> Bon de transfert</button>
        {s === 'brouillon' && (auteur || autorise || d.stock(t.source_id) || d.stock(t.destination_id)) && <><button className="bouton" onClick={() => setAction('modifier')}>Modifier</button>{autorise
          ? <button className="bouton bouton-principal" onClick={() => void envoyerEtAutoriser()}><Icone nom="pointage" taille={16} /> Envoyer et autoriser</button>
          : <button className="bouton bouton-principal" onClick={() => void simple('soumettre_transfert', { p_transfert: t.id })}>Envoyer la demande</button>}</>}
        {s === 'demande' && autorise && <button className="bouton bouton-principal" onClick={() => setAction('valider')}><Icone nom="pointage" taille={16} /> Autoriser</button>}
        {['demande', 'valide', 'prepare'].includes(s) && d.stock(t.source_id) && <button className="bouton" onClick={() => setAction('refuser')}>Refuser</button>}
        {(s === 'valide' || (s === 'demande' && autorise)) && d.stock(t.source_id) && <button className="bouton" onClick={() => setAction('preparer')}>Préparer</button>}
        {(['valide', 'prepare'].includes(s) || (s === 'demande' && autorise)) && d.stock(t.source_id) && <button className="bouton bouton-principal" onClick={() => setAction('expedier')}>Expédier</button>}
        {resteARecevoir(t, lignes) && d.agit(t.destination_id) && <button className="bouton bouton-principal" onClick={() => setAction('recevoir')}>Réceptionner</button>}
        {(s === 'ecart' || (s === 'partiel' && enEcart)) && (d.gere(t.source_id) || d.gere(t.destination_id)) && <button className="bouton bouton-principal" onClick={() => setAction('regulariser')}>Régler les écarts</button>}
        {['brouillon', 'demande', 'valide', 'prepare'].includes(s) && (auteur || d.gere(t.source_id) || d.gere(t.destination_id)) &&
          <button className="bouton bouton-danger-doux" onClick={() => void confirmer('Annuler ce transfert ?', { titre: 'Annuler le transfert', bouton: 'Oui, annuler' }).then((ok) => { if (ok) void simple('annuler_transfert', { p_transfert: t.id }); })}>Annuler le transfert</button>}
      </>}>
      <div className="pile-serree">
        <div className="rangee-actions"><span className={'statut ' + STATUT[s].classe}>{STATUT[s].libelle}</span>
          {s === 'demande' && <span className="puce puce-alerte"><Icone nom="cadenas" taille={14} /> En attente de l’autorisation de la Directrice ou de l’Assistante</span>}
          {t.transporteur && <span className="puce">Transport : {t.transporteur}</span>}{t.motif_refus && <span className="puce puce-alerte">Refus : {t.motif_refus}</span>}</div>
        {t.note && <p className="discret">{t.note}</p>}
        <div className="table-rapport-zone">
          <table className="table-rapport">
            <thead><tr><th>Produit</th><th className="nombre">Demandé</th><th className="nombre">Validé</th><th className="nombre">Préparé</th><th className="nombre">Expédié</th><th className="nombre">Reçu</th><th className="nombre">Abîmé</th><th className="nombre">En transit</th><th>Écart</th></tr></thead>
            <tbody>{lignes.map((l) => (
              <tr key={l.produit_id} className={reste(l) || surplus(l) || l.quantite_endommagee ? 'tr-ecart' : ''}>
                <td>{nomP(l.produit)}</td><td className="nombre">{l.quantite_demandee}</td><td className="nombre">{l.quantite_validee ?? '·'}</td><td className="nombre">{l.quantite_preparee ?? '·'}</td>
                <td className="nombre">{l.quantite_expediee ?? '·'}</td><td className="nombre">{l.quantite_recue ?? '·'}</td><td className="nombre">{l.quantite_endommagee || '·'}</td>
                <td className="nombre">{['expedie', 'partiel', 'ecart'].includes(s) ? reste(l) || '·' : '·'}</td>
                <td>{surplus(l) ? `+${surplus(l)} en trop` : ''}{l.decision ? ` ${{ perte: 'perte', retour_source: 'retour au départ', accepter_surplus: 'surplus retenu', annuler_surplus: 'surplus non retenu' }[l.decision] ?? ''}${l.motif_ecart ? ' : ' + l.motif_ecart : ''}` : ''}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <h4 className="fiche-sous-titre">Étapes</h4>
        <ol className="frise-etapes">
          {etapes.map((e) => <li key={e.id}><strong>{ETAPES[e.etape] ?? e.etape}</strong><span className="discret petit">{quand(e.le)} · {e.par ? noms[e.par] ?? 'Utilisateur' : 'Système'}{e.observation ? ` · ${e.observation}` : ''}</span></li>)}
          {!etapes.length && <li><strong>Demande</strong><span className="discret petit">{quand(t.demande_le)} · {noms[t.demande_par] ?? ''}</span></li>}
        </ol>
      </div>
      {action === 'modifier' && <NouveauTransfert lieu={lieux?.find((l) => l.id === t.destination_id || l.id === t.source_id)} brouillon={{ ...t, lignesDetail: lignes }} fermer={() => void fini()} apres={fini} />}
      {action === 'valider' && <FormQuantites titre="Autoriser le transfert" aide="Ajustez si besoin ; un changement demande un commentaire." lignes={lignes}
        defaut={(l) => l.quantite_demandee} commentaireRequisSiChange bouton="Autoriser" fermer={() => setAction(null)}
        envoyer={(q, c) => supabase.rpc('valider_transfert', { p_transfert: t.id, p_lignes: q, p_commentaire: c || null })} fait={fini} />}
      {action === 'refuser' && <FormMotif titre="Refuser la demande" bouton="Refuser" fermer={() => setAction(null)} envoyer={(m) => supabase.rpc('refuser_transfert', { p_transfert: t.id, p_motif: m })} fait={fini} />}
      {action === 'preparer' && <FormScan titre="Préparer la marchandise" aide="Scannez chaque article prélevé ; un produit qui n’est pas demandé est signalé." lignes={lignes}
        cible={(l) => l.quantite_validee ?? l.quantite_demandee} bouton="Valider la préparation" fermer={() => setAction(null)}
        envoyer={(q, obs) => supabase.rpc('preparer_transfert', { p_transfert: t.id, p_lignes: q.map((x) => ({ produit_id: x.produit_id, quantite: x.recue })), p_observation: obs || null })} fait={fini} />}
      {action === 'expedier' && <FormExpedier t={t} lignes={lignes} fermer={() => setAction(null)} fait={fini} />}
      {action === 'recevoir' && <FormScan titre={`Réception du transfert N° ${t.numero}`} aide="Vous enregistrez un transfert reçu : scannez chaque article, indiquez les articles abîmés. Une réception partielle laisse le reste en transit." lignes={lignes}
        cible={(l) => reste(l)} reception bouton="Valider la réception" fermer={() => setAction(null)}
        envoyer={(q, obs, partielle) => supabase.rpc('receptionner_transfert', { p_transfert: t.id, p_lignes: q, p_partielle: !!partielle, p_observation: obs || null })} fait={fini} />}
      {action === 'regulariser' && <FormRegulariser t={t} lignes={lignes} fermer={() => setAction(null)} fait={fini} />}
    </Fenetre>
  );
}

type Envoi = PromiseLike<{ error: { message?: string; code?: string } | null }>;

function FormMotif({ titre, bouton, fermer, envoyer, fait }: { titre: string; bouton: string; fermer: () => void; envoyer: (m: string) => Envoi; fait: () => Promise<void> }) {
  const [m, setM] = useState('');
  const [erreur, setErreur] = useState('');
  return (
    <Fenetre titre={titre} icone="transferts" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur">{erreur}</p>}<button className="bouton" onClick={fermer}>Retour</button>
        <button className="bouton bouton-danger" disabled={m.trim().length < 3} onClick={async () => { const { error } = await envoyer(m.trim()); if (error) setErreur(messageErreur(error)); else await fait(); }}>{bouton}</button></>}>
      <label className="champ"><span>Motif</span><input value={m} onChange={(e) => setM(e.target.value)} maxLength={200} autoFocus placeholder="ex. Stock réservé pour une commande" /></label>
    </Fenetre>
  );
}

function FormQuantites({ titre, aide, lignes, defaut, bouton, commentaireRequisSiChange, fermer, envoyer, fait }: {
  titre: string; aide: string; lignes: LigneT[]; defaut: (l: LigneT) => number; bouton: string; commentaireRequisSiChange?: boolean;
  fermer: () => void; envoyer: (q: { produit_id: string; quantite: number }[], commentaire: string) => Envoi; fait: () => Promise<void>;
}) {
  const [q, setQ] = useState<Record<string, number>>(() => Object.fromEntries(lignes.map((l) => [l.produit_id, defaut(l)])));
  const [c, setC] = useState('');
  const [erreur, setErreur] = useState('');
  const change = lignes.some((l) => q[l.produit_id] !== defaut(l));
  return (
    <Fenetre titre={titre} sousTitre={aide} icone="pointage" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur">{erreur}</p>}<button className="bouton" onClick={fermer}>Retour</button>
        <button className="bouton bouton-principal" disabled={commentaireRequisSiChange && change && c.trim().length < 3} onClick={async () => {
          const { error } = await envoyer(lignes.map((l) => ({ produit_id: l.produit_id, quantite: q[l.produit_id] ?? 0 })), c.trim());
          if (error) setErreur(messageErreur(error)); else await fait();
        }}>{bouton}</button></>}>
      <div className="formulaire">
        {lignes.map((l) => <label key={l.produit_id} className="champ champ-ligne"><span>{nomP(l.produit)} <small className="discret">(demandé {l.quantite_demandee})</small></span>
          <input type="number" min={0} inputMode="numeric" value={q[l.produit_id]} onChange={(e) => setQ({ ...q, [l.produit_id]: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></label>)}
        <label className="champ"><span>Commentaire {commentaireRequisSiChange && change && <span className="requis">*</span>}</span><input value={c} onChange={(e) => setC(e.target.value)} maxLength={300} /></label>
      </div>
    </Fenetre>
  );
}

/** Préparation ou réception par scan : chaque scan ajoute 1 au bon produit, un produit hors liste est signalé. */
function FormScan({ titre, aide, lignes, cible, bouton, reception, fermer, envoyer, fait }: {
  titre: string; aide: string; lignes: LigneT[]; cible: (l: LigneT) => number; bouton: string; reception?: boolean;
  fermer: () => void; envoyer: (q: { produit_id: string; recue: number; endommagee: number }[], obs: string, partielle?: boolean) => Envoi; fait: () => Promise<void>;
}) {
  const [q, setQ] = useState<Record<string, { recue: number; endommagee: number }>>(() => Object.fromEntries(lignes.map((l) => [l.produit_id, { recue: 0, endommagee: 0 }])));
  const [obs, setObs] = useState('');
  const [partielle, setPartielle] = useState(false);
  const [erreur, setErreur] = useState('');
  const [alerte, setAlerte] = useState('');
  const produits = useMemo(() => lignes.map((l) => ({ id: l.produit_id, nom: l.produit?.nom ?? 'Produit', marque: null, variante: l.produit?.variante ?? null,
    code_barres: l.produit?.code_barres ?? null, reference: l.produit?.reference ?? null, prix_vente: 0, prix_achat: null, categorie_id: '' }) as Produit), [lignes]);
  const scan = useCallback((p: Produit) => {
    const l = lignes.find((x) => x.produit_id === p.id);
    if (!l) { setAlerte('Ce produit ne fait pas partie du transfert.'); return; }
    setAlerte(''); bip();
    setQ((x) => ({ ...x, [p.id]: { ...x[p.id], recue: x[p.id].recue + 1 } }));
  }, [lignes]);
  const manques = lignes.filter((l) => (q[l.produit_id]?.recue ?? 0) + (q[l.produit_id]?.endommagee ?? 0) < cible(l));
  const trop = lignes.filter((l) => (q[l.produit_id]?.recue ?? 0) + (q[l.produit_id]?.endommagee ?? 0) > cible(l));
  return (
    <Fenetre titre={titre} sousTitre={aide} icone="pointage" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur">{erreur}</p>}<button className="bouton" onClick={fermer}>Retour</button>
        <button className="bouton" onClick={() => setQ(Object.fromEntries(lignes.map((l) => [l.produit_id, { recue: cible(l), endommagee: 0 }])))}>Tout conforme</button>
        <button className="bouton bouton-principal" onClick={async () => {
          const rienCompte = lignes.every((l) => !q[l.produit_id].recue && !q[l.produit_id].endommagee);
          if (reception && rienCompte && !(await confirmer('Toutes les quantités sont à 0 : aucun produit n’entrera dans le stock. Si tout est arrivé, revenez et touchez « Tout conforme ».',
            { titre: 'Rien n’a été compté', bouton: 'Rien n’est arrivé' }))) return;
          const { error } = await envoyer(lignes.map((l) => ({ produit_id: l.produit_id, recue: q[l.produit_id].recue, endommagee: q[l.produit_id].endommagee })), obs, partielle);
          if (error) setErreur(messageErreur(error)); else await fait();
        }}>{bouton}</button></>}>
      <div className="formulaire">
        {/* Un produit scanné qui n'est pas dans la liste est refusé par ChampScan (code inconnu) ou signalé ici. */}
        {reception && <p className="alerte alerte-info petit">Seuls les produits de ce transfert peuvent être reçus ici. Un produit absent du catalogue ne vient pas d’un transfert :
          enregistrez-le par un <strong>arrivage</strong> (Stock › Arrivages › Nouvel arrivage).</p>}
        <ChampScan produits={produits} surProduit={scan} placeholder="Scanner chaque article (+1)"
          surInconnu={reception ? (c) => setAlerte(`Code ${c} : ce produit ne fait pas partie de ce transfert. S’il n’existe pas au catalogue, enregistrez-le par un arrivage (Stock › Arrivages), pas par une réception.`) : undefined} />
        {alerte && <p className="alerte alerte-erreur" role="alert">{alerte}</p>}
        <div className="table-rapport-zone">
          <table className="table-rapport">
            <thead><tr><th>Produit</th><th className="nombre">Attendu</th><th className="nombre">{reception ? 'Reçu en bon état' : 'Préparé'}</th>{reception && <th className="nombre">Abîmé</th>}<th /></tr></thead>
            <tbody>{lignes.map((l) => {
              const v = q[l.produit_id]; const tot = v.recue + v.endommagee;
              return (
                <tr key={l.produit_id} className={tot === cible(l) ? 'tr-ok' : tot ? 'tr-ecart' : ''}>
                  <td>{nomP(l.produit)}</td><td className="nombre">{cible(l)}</td>
                  <td className="nombre"><input type="number" min={0} inputMode="numeric" className="champ-quantite" value={v.recue} aria-label={'Quantité de ' + nomP(l.produit)}
                    onChange={(e) => setQ({ ...q, [l.produit_id]: { ...v, recue: Math.max(0, Math.floor(Number(e.target.value) || 0)) } })} /></td>
                  {reception && <td className="nombre"><input type="number" min={0} inputMode="numeric" className="champ-quantite" value={v.endommagee} aria-label={'Abîmés de ' + nomP(l.produit)}
                    onChange={(e) => setQ({ ...q, [l.produit_id]: { ...v, endommagee: Math.max(0, Math.floor(Number(e.target.value) || 0)) } })} /></td>}
                  <td>{tot < cible(l) ? <span className="rouge petit">manque {cible(l) - tot}</span> : tot > cible(l) ? <span className="petit">+{tot - cible(l)} en trop</span> : <span className="vert petit">conforme</span>}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
        {(manques.length > 0 || trop.length > 0) && <p className="alerte">{manques.length ? `${manques.length} produit(s) incomplet(s)` : ''}{manques.length && trop.length ? ', ' : ''}{trop.length ? `${trop.length} en surplus` : ''}.
          {reception ? ' Sans réception partielle, l’écart sera à régler par un responsable.' : ' Le manque sera signalé.'}</p>}
        {reception && manques.length > 0 && <label className="case"><input type="checkbox" checked={partielle} onChange={(e) => setPartielle(e.target.checked)} /> Réception partielle : le reste arrive plus tard (il reste en transit)</label>}
        <label className="champ"><span>Observation</span><textarea value={obs} onChange={(e) => setObs(e.target.value)} maxLength={300} rows={2} /></label>
      </div>
    </Fenetre>
  );
}

function FormExpedier({ t, lignes, fermer, fait }: { t: Transfert; lignes: LigneT[]; fermer: () => void; fait: () => Promise<void> }) {
  const max = (l: LigneT) => l.quantite_preparee ?? l.quantite_validee ?? l.quantite_demandee;
  const [q, setQ] = useState<Record<string, number>>(() => Object.fromEntries(lignes.map((l) => [l.produit_id, max(l)])));
  const [transporteur, setTransporteur] = useState('');
  const [obs, setObs] = useState('');
  const [erreur, setErreur] = useState('');
  return (
    <Fenetre titre={`Expédier le transfert n° ${t.numero}`} sousTitre="Le stock de départ baisse maintenant ; la marchandise passe en transit jusqu’à la réception." icone="transferts" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur">{erreur}</p>}<button className="bouton" onClick={fermer}>Retour</button>
        <button className="bouton bouton-principal" onClick={async () => {
          const { error } = await supabase.rpc('expedier_transfert_complet', { p_transfert: t.id, p_lignes: lignes.map((l) => ({ produit_id: l.produit_id, quantite: q[l.produit_id] })),
            p_transporteur: transporteur || null, p_observation: obs || null });
          if (error) setErreur(messageErreur(error)); else await fait();
        }}>Expédier</button></>}>
      <div className="formulaire">
        {lignes.map((l) => <label key={l.produit_id} className="champ champ-ligne"><span>{nomP(l.produit)} <small className="discret">({max(l)} au plus)</small></span>
          <input type="number" min={0} max={max(l)} inputMode="numeric" value={q[l.produit_id]} onChange={(e) => setQ({ ...q, [l.produit_id]: Math.max(0, Math.min(max(l), Math.floor(Number(e.target.value) || 0))) })} /></label>)}
        <label className="champ"><span>Transporteur ou personne chargée du transport</span><input value={transporteur} onChange={(e) => setTransporteur(e.target.value)} maxLength={120} placeholder="ex. Taxi-moto de Kodjo, 90 00 00 00" /></label>
        <label className="champ"><span>Observation</span><input value={obs} onChange={(e) => setObs(e.target.value)} maxLength={300} placeholder="ex. Deux cartons scellés" /></label>
      </div>
    </Fenetre>
  );
}

function FormRegulariser({ t, lignes, fermer, fait }: { t: Transfert; lignes: LigneT[]; fermer: () => void; fait: () => Promise<void> }) {
  const concernees = lignes.filter((l) => reste(l) > 0 || surplus(l) > 0 || l.quantite_endommagee > 0);
  const [dec, setDec] = useState<Record<string, { decision: string; motif: string }>>(() => Object.fromEntries(concernees.map((l) => [l.produit_id, { decision: surplus(l) ? 'accepter_surplus' : 'perte', motif: '' }])));
  const [obs, setObs] = useState('');
  const [erreur, setErreur] = useState('');
  function rapportEcart() {
    const lp: LignePdf[] = [{ t: 'RAPPORT D’ÉCART DE TRANSFERT', gras: true, centre: true }, { t: `Transfert n° ${t.numero}`, centre: true }, { t: '-'.repeat(60) },
      ...concernees.map((l) => ({ t: `${nomP(l.produit).slice(0, 30).padEnd(31)} exp. ${l.quantite_expediee ?? 0}  reçu ${l.quantite_recue ?? 0}  abîmé ${l.quantite_endommagee}  ${reste(l) ? 'manque ' + reste(l) : surplus(l) ? 'surplus ' + surplus(l) : ''}` }))];
    telecharger(pdfTexte(lp, 60), `ecart-transfert-${t.numero}.pdf`);
  }
  return (
    <Fenetre titre="Régler les écarts" sousTitre="Une décision et un motif par produit ; tout est inscrit au journal." icone="alerte" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur">{erreur}</p>}
        <button className="bouton" onClick={rapportEcart}><Icone nom="facture" taille={16} /> Rapport d’écart</button>
        <button className="bouton" onClick={fermer}>Retour</button>
        <button className="bouton bouton-principal" onClick={async () => {
          const { error } = await supabase.rpc('regulariser_transfert', { p_transfert: t.id, p_decisions: concernees.map((l) => ({ produit_id: l.produit_id, ...dec[l.produit_id] })), p_observation: obs || null });
          if (error) setErreur(messageErreur(error)); else await fait();
        }}>Valider les décisions</button></>}>
      <div className="formulaire">
        {concernees.some((l) => reste(l) > 0) && <p className="alerte alerte-info petit">Les produits sont bien arrivés ? Ne les déclarez pas en perte : revenez et touchez <strong>Réceptionner</strong>, ils entreront dans le stock.</p>}
        {concernees.map((l) => {
          const v = dec[l.produit_id];
          return (
            <div key={l.produit_id} className="ligne-retour">
              <span className="pile-serree" style={{ gap: 0 }}><strong>{nomP(l.produit)}</strong>
                <small className="discret">expédié {l.quantite_expediee ?? 0} · reçu {l.quantite_recue ?? 0} · abîmé {l.quantite_endommagee}{reste(l) ? ` · manque ${reste(l)}` : ''}{surplus(l) ? ` · surplus ${surplus(l)}` : ''}</small></span>
              <select value={v.decision} onChange={(e) => setDec({ ...dec, [l.produit_id]: { ...v, decision: e.target.value } })} aria-label="Décision">
                {surplus(l) ? <><option value="accepter_surplus">Retenir le surplus</option><option value="annuler_surplus">Ne pas le retenir</option></>
                  : <><option value="perte">Perte (rien ne revient)</option><option value="retour_source">Retour au stock de départ</option></>}
              </select>
              <input value={v.motif} onChange={(e) => setDec({ ...dec, [l.produit_id]: { ...v, motif: e.target.value } })} maxLength={200} placeholder="Motif" aria-label="Motif de l’écart" />
            </div>
          );
        })}
        <label className="champ"><span>Observation</span><input value={obs} onChange={(e) => setObs(e.target.value)} maxLength={300} /></label>
      </div>
    </Fenetre>
  );
}

// ---- Routes autorisées (Paramètres, Directrice) -----------------------------------------------
export function RoutesTransfert() {
  const lieux = useLieux();
  const [routes, setRoutes] = useState<{ source_id: string; destination_id: string }[] | null>(null);
  const [ouvert, setOuvert] = useState('');
  const [occupe, setOccupe] = useState('');
  const [erreur, setErreur] = useState('');
  const charger = async () => { const { data } = await supabase.from('routes_transfert').select('source_id, destination_id'); setRoutes((data ?? []) as NonNullable<typeof routes>); };
  useEffect(() => { void charger(); }, []);
  async function definir(src: string, destinations: string[]) {
    setOccupe(src); setErreur('');
    const { error } = await supabase.rpc('definir_routes', { p_source: src, p_destinations: destinations });
    setOccupe('');
    if (error) setErreur(messageErreur(error)); else await charger();
  }
  const basculer = (src: string, dst: string, actuelles: string[]) => definir(src, actuelles.includes(dst) ? actuelles.filter((x) => x !== dst) : [...actuelles, dst]);
  if (!lieux || !routes) return null;
  const icone = (l: Lieu) => (l.magasin_general ? 'entrepot' : 'boutiques');
  return (
    <section className="pile-serree routes">
      <h2 className="titre-section">Transferts autorisés</h2>
      <div className="routes-aide">
        <Icone nom="transferts" taille={20} />
        <p>Choisissez, pour chaque lieu, <strong>vers où il a le droit d’envoyer de la marchandise</strong>.
          « Vers tous les lieux » : aucune limite. « Seulement vers… » : il n’envoie qu’aux lieux cochés ; les autres sont grisés dans « Nouveau transfert » et refusés par la base.
          Chaque transfert reste ensuite à autoriser par la direction.</p>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <ul className="routes-liste">
        {lieux.map((src) => {
          const dest = routes.filter((r) => r.source_id === src.id).map((r) => r.destination_id);
          const autres = lieux.filter((l) => l.id !== src.id);
          const limite = dest.length > 0;
          const deplie = ouvert === src.id;
          return (
            <li key={src.id} className={'route-carte' + (deplie ? ' ouverte' : '')}>
              <button type="button" className="route-tete" aria-expanded={deplie} onClick={() => setOuvert(deplie ? '' : src.id)}>
                <span className="route-icone"><Icone nom={icone(src)} taille={20} /></span>
                <span className="route-texte">
                  <strong>{src.nom}{src.magasin_general && <small className="discret"> · magasin</small>}</strong>
                  <span className="route-resume">
                    {limite
                      ? <>Envoie seulement vers {dest.map((x) => <span key={x} className="route-puce">{lieux.find((l) => l.id === x)?.nom ?? 'Lieu'}</span>)}</>
                      : <span className="route-libre"><Icone nom="pointage" taille={14} /> Vers tous les lieux</span>}
                  </span>
                </span>
                <span className="route-modifier">{deplie ? 'Fermer' : <><Icone nom="crayon" taille={15} /> Régler</>}</span>
              </button>
              {deplie && (
                <div className="route-reglage">
                  <div className="route-mode" role="radiogroup" aria-label={`Envois de ${src.nom}`}>
                    <button type="button" role="radio" aria-checked={!limite} className={'route-mode-choix' + (!limite ? ' actif' : '')} disabled={occupe === src.id}
                      onClick={() => { if (limite) void definir(src.id, []); }}>
                      <Icone nom="monde" taille={16} /> Vers tous les lieux
                    </button>
                    <button type="button" role="radio" aria-checked={limite} className={'route-mode-choix' + (limite ? ' actif' : '')} disabled={occupe === src.id}
                      onClick={() => { if (!limite && autres[0]) void definir(src.id, [autres.find((l) => l.magasin_general)?.id ?? autres[0].id]); }}>
                      <Icone nom="cadenas" taille={16} /> Seulement vers…
                    </button>
                  </div>
                  {limite && (
                    <>
                      <p className="discret petit">Touchez un lieu pour l’autoriser ou le retirer :</p>
                      <div className="route-lieux">
                        {autres.map((l) => {
                          const ok = dest.includes(l.id);
                          return (
                            <button key={l.id} type="button" className={'route-lieu' + (ok ? ' actif' : '')} aria-pressed={ok} disabled={occupe === src.id || (ok && dest.length === 1)}
                              title={ok && dest.length === 1 ? 'Au moins un lieu : sinon choisissez « Vers tous les lieux »' : undefined}
                              onClick={() => void basculer(src.id, l.id, dest)}>
                              <Icone nom={ok ? 'pointage' : icone(l)} taille={16} /><span>{l.nom}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---- Réceptions d'un lieu (onglet du Stock) ---------------------------------------------------
// Une réception = des produits arrivés par TRANSFERT depuis une autre boutique ou un magasin : ils existent déjà au
// catalogue et ont été déduits du lieu de départ à l'expédition. (Les achats chez un fournisseur, eux, sont des
// arrivages : ils peuvent créer des produits.) On montre ce qui est en route vers ce lieu, puis l'historique.
export function ReceptionsTransferts({ lieu, versArrivages }: { lieu: Lieu; versArrivages?: () => void }) {
  const lieux = useTousLesLieux();
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [enRoute, setEnRoute] = useState<Transfert[] | null>(null);
  const [recus, setRecus] = useState<Transfert[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [ouvert, setOuvert] = useState<string | null>(null);
  const nom = (id: string) => lieux?.find((l) => l.id === id)?.nom ?? 'Lieu';
  const champs = '*, lignes:lignes_transfert(produit_id, quantite_demandee, quantite_expediee, quantite_recue, quantite_endommagee, quantite_regularisee, produit:produits(nom, variante))';

  const charger = useCallback(async () => {
    const [a, b] = await Promise.all([
      // En route : sans limite de période, un envoi ancien pas encore reçu doit rester visible.
      supabase.from('transferts').select(champs).eq('destination_id', lieu.id).in('statut', ['expedie', 'partiel', 'ecart'])
        .order('expedie_le', { ascending: false }).limit(200),
      supabase.from('transferts').select(champs).eq('destination_id', lieu.id).in('statut', ['recu', 'ecart'])
        .gte('recu_le', periode.debut.toISOString()).lt('recu_le', periode.fin.toISOString())
        .order('recu_le', { ascending: false }).limit(300),
    ]);
    const e = a.error ?? b.error;
    setErreur(e ? messageErreur(e) : '');
    const aRecevoir = (t: Transfert) => resteARecevoir(t, (t.lignes ?? []) as unknown as LigneT[]);
    setEnRoute(((a.data as unknown as Transfert[]) ?? []).filter(aRecevoir));
    setRecus(((b.data as unknown as Transfert[]) ?? []).filter((t) => !aRecevoir(t)));
  }, [lieu.id, periode]);
  useEffect(() => { void charger(); }, [charger]);

  const unites = (t: Transfert, champ: 'quantite_expediee' | 'quantite_recue') =>
    ((t.lignes ?? []) as unknown as Record<string, number | null>[]).reduce((s, l) => s + (l[champ] ?? 0), 0);
  const ligne = (t: Transfert, aRecevoir: boolean) => (
    <li key={t.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setOuvert(t.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOuvert(t.id); }}>
      <div className="ligne-principal">
        <span className="ligne-titre">N° {t.numero} · depuis {nom(t.source_id)}</span>
        <span className="discret petit">{[aRecevoir ? `envoyé le ${quand(t.expedie_le)}` : `reçu le ${quand(t.recu_le)}`, `${(t.lignes ?? []).length} produit${(t.lignes ?? []).length > 1 ? 's' : ''}`,
          aRecevoir ? `${unites(t, 'quantite_expediee')} unités envoyées` : `${unites(t, 'quantite_recue')} unités reçues`,
          t.transporteur && `transport : ${t.transporteur}`].filter(Boolean).join(' · ')}</span>
      </div>
      {aRecevoir ? <span className="bouton bouton-principal bouton-petit">Réceptionner</span> : <span className={'statut ' + STATUT[t.statut].classe}>{STATUT[t.statut].libelle}</span>}
    </li>
  );

  return (
    <section className="pile-serree">
      <div className="encart-reception">
        <span className="encart-reception-icone" aria-hidden="true"><Icone nom="transferts" taille={20} /></span>
        <div className="encart-reception-texte">
          <strong>Réception d’un transfert</strong>
          <span>Produits envoyés par une autre boutique ou un magasin.</span>
        </div>
        <div className="encart-reception-renvoi">
          <span>Nouveau produit ou fournisseur ?</span>
          {versArrivages
            ? <button type="button" className="bouton bouton-petit" onClick={versArrivages}><Icone nom="ajouter" taille={16} /> Faire un arrivage</button>
            : <strong>Faites un arrivage</strong>}
        </div>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <h3 className="titre-section">À réceptionner{enRoute?.length ? ` (${enRoute.length})` : ''}</h3>
      {!enRoute ? <p className="discret" aria-busy="true">Chargement…</p> : !enRoute.length
        ? <div className="vide"><p>Aucun transfert en route vers {lieu.nom}.</p></div>
        : <ul className="liste">{enRoute.map((t) => ligne(t, true))}</ul>}
      <h3 className="titre-section">Déjà reçus</h3>
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      {!recus ? <p className="discret" aria-busy="true">Chargement…</p> : !recus.length
        ? <div className="vide"><p>Aucune réception sur cette période.</p></div>
        : <ul className="liste">{recus.map((t) => ligne(t, false))}</ul>}
      {ouvert && <DetailTransfert id={ouvert} fermer={() => setOuvert(null)} apres={charger} />}
    </section>
  );
}
