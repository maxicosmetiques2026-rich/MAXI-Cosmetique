import { useCallback, useEffect, useMemo, useState } from 'react';
import { exporterExcel, exporterPdf, type Colonne } from '../exports';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { useLieux } from '../lieux';
import { pdfTexte, telecharger, type LignePdf } from '../pdf';
import { FiltrePeriode, periodeMois, type Periode } from '../Periode';
import { bip } from '../Scanner';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';
import { avecCouts, chargerCouts } from '../couts';
import type { Produit } from './Stock';
import { ChampScan } from './StockPlus';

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
  brouillon: { libelle: 'Brouillon', classe: 'statut-annule' }, demande: { libelle: 'En attente', classe: 'statut-attente' },
  valide: { libelle: 'Validé', classe: 'statut-attente' }, prepare: { libelle: 'Préparé', classe: 'statut-attente' },
  expedie: { libelle: 'En transit', classe: 'statut-route' }, partiel: { libelle: 'Reçu en partie', classe: 'statut-route' },
  ecart: { libelle: 'Écart à régler', classe: 'statut-ecart' }, recu: { libelle: 'Reçu', classe: 'statut-recu' },
  refuse: { libelle: 'Refusé', classe: 'statut-refuse' }, annule: { libelle: 'Annulé', classe: 'statut-annule' },
};
const ETAPES: Record<string, string> = {
  brouillon: 'Brouillon enregistré', demande: 'Demande envoyée', validation: 'Validation', refus: 'Refus', annulation: 'Annulation',
  preparation: 'Préparation', expedition: 'Expédition', reception_partielle: 'Réception partielle', reception: 'Réception', regularisation: 'Écarts réglés',
};
const MOTIFS = ['Réassort', 'Rupture', 'Équilibrage des stocks', 'Retour au magasin', 'Ouverture d’une boutique', 'Autre'];
const quand = (d: string | null) => (d ? new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const nomP = (p: { nom: string; variante: string | null } | null) => (p ? [p.nom, p.variante].filter(Boolean).join(' ') : 'Produit');
const reste = (l: LigneT) => Math.max(0, (l.quantite_expediee ?? 0) - (l.quantite_recue ?? 0) - l.quantite_endommagee - l.quantite_regularisee);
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
  const lieux = useLieux();
  const d = useDroitsLieux();
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [liste, setListe] = useState<Transfert[] | null>(null);
  const [transit, setTransit] = useState<{ transfert_id: string; numero: number; source: string; destination: string; produit: string; quantite: number }[]>([]);
  const [erreur, setErreur] = useState('');
  const [ouvert, setOuvert] = useState<string | null>(() => location.pathname.match(/\/transferts\/([0-9a-f-]{36})/i)?.[1] ?? null);
  const [nouveau, setNouveau] = useState(false);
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
      {nouveau && <NouveauTransfert lieu={lieu} fermer={() => setNouveau(false)} apres={async (id) => { setNouveau(false); await charger(); setOuvert(id); }} />}
      {ouvert && <DetailTransfert id={ouvert} fermer={() => setOuvert(null)} apres={charger} />}
    </div>
  );
}

// ---- Nouveau transfert ------------------------------------------------------------------------
function NouveauTransfert({ lieu, fermer, apres, brouillon }: { lieu?: Lieu; fermer: () => void; apres: (id: string) => Promise<void>; brouillon?: Transfert & { lignesDetail: LigneT[] } }) {
  const lieux = useLieux();
  const d = useDroitsLieux();
  const [sens, setSens] = useState<'demander' | 'envoyer'>(brouillon && lieu && brouillon.source_id === lieu.id ? 'envoyer' : 'demander');
  const [autre, setAutre] = useState(brouillon ? (lieu && brouillon.source_id === lieu.id ? brouillon.destination_id : brouillon.source_id) : '');
  const [depart, setDepart] = useState(brouillon?.source_id ?? '');
  const [arrivee, setArrivee] = useState(brouillon?.destination_id ?? '');
  const [produits, setProduits] = useState<Produit[]>([]);
  const [stockSrc, setStockSrc] = useState<Record<string, number>>({});
  const [routes, setRoutes] = useState<{ source_id: string; destination_id: string }[]>([]);
  const [lignes, setLignes] = useState<{ pid: string; qte: number }[]>(() => brouillon?.lignesDetail.map((l) => ({ pid: l.produit_id, qte: l.quantite_demandee })) ?? []);
  const [motif, setMotif] = useState(brouillon?.motif ?? 'Réassort');
  const [commentaire, setCommentaire] = useState(brouillon?.note ?? '');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const source = lieu ? (sens === 'demander' ? autre : lieu.id) : depart;
  const destination = lieu ? (sens === 'demander' ? lieu.id : autre) : arrivee;
  useEffect(() => {
    void Promise.all([
      supabase.from('produits').select('id, nom, marque, variante, code_barres, prix_vente, categorie_id, reference').eq('actif', true).order('nom').limit(5000),
      chargerCouts(),
      supabase.from('routes_transfert').select('source_id, destination_id'),
    ]).then(([p, couts, ro]) => { setProduits(avecCouts((p.data ?? []) as Produit[], couts)); setRoutes((ro.data ?? []) as typeof routes); });
  }, []);
  useEffect(() => {
    if (!source) { setStockSrc({}); return; }
    void supabase.from('stocks').select('produit_id, quantite').eq('boutique_id', source)
      .then(({ data }) => setStockSrc(Object.fromEntries(((data ?? []) as { produit_id: string; quantite: number }[]).map((x) => [x.produit_id, x.quantite]))));
  }, [source]);
  const routeOk = (s: string, t: string) => !routes.some((r) => r.source_id === s) || routes.some((r) => r.source_id === s && r.destination_id === t);
  const autres = (lieux ?? []).filter((l) => l.id !== lieu?.id && l.actif && (sens === 'demander' ? routeOk(l.id, lieu?.id ?? '') : routeOk(lieu?.id ?? '', l.id)));
  const ajouter = useCallback((p: Produit) => setLignes((ls) => (ls.some((l) => l.pid === p.id) ? ls.map((l) => (l.pid === p.id ? { ...l, qte: l.qte + 1 } : l)) : [...ls, { pid: p.id, qte: 1 }])), []);
  const produit = (id: string) => produits.find((p) => p.id === id);
  const depasse = lignes.filter((l) => l.qte > (stockSrc[l.pid] ?? 0));

  async function enregistrer(enBrouillon: boolean) {
    setErreur('');
    if (!source || !destination) return setErreur('Choisissez le lieu de départ et le lieu d’arrivée.');
    if (!lignes.length) return setErreur('Scannez ou ajoutez au moins un produit.');
    if (lignes.some((l) => !Number.isInteger(l.qte) || l.qte <= 0)) return setErreur('Chaque quantité est un nombre entier positif.');
    setEnvoi(true);
    const { data, error } = await supabase.rpc('creer_transfert', { p: { id: brouillon?.id ?? null, source, destination, motif, commentaire, brouillon: enBrouillon,
      lignes: lignes.map((l) => ({ produit_id: l.pid, quantite: l.qte })) } });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(data as string);
  }
  return (
    <Fenetre titre={brouillon ? `Brouillon n° ${brouillon.numero}` : 'Nouveau transfert'} sousTitre="Scannez ou cherchez les produits ; le stock du lieu de départ s’affiche." icone="transferts" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button>
        <button className="bouton" disabled={envoi} onClick={() => void enregistrer(true)}>Enregistrer en brouillon</button>
        <button className="bouton bouton-principal" disabled={envoi} onClick={() => void enregistrer(false)}>Envoyer la demande</button></>}>
      <div className="formulaire operation">
        {lieu ? (
          <div className="grille-champs">
            <div className="segments-mini" role="group" aria-label="Sens du transfert">
              <button type="button" aria-pressed={sens === 'demander'} onClick={() => setSens('demander')}>Demander à</button>
              <button type="button" aria-pressed={sens === 'envoyer'} onClick={() => setSens('envoyer')} disabled={!d.stock(lieu.id)}>Envoyer vers</button>
            </div>
            <label className="champ"><span>{sens === 'demander' ? 'Lieu qui fournit' : 'Lieu qui reçoit'}</span>
              <select value={autre} onChange={(e) => setAutre(e.target.value)}><option value="">Choisir…</option>{autres.map((l) => <option key={l.id} value={l.id}>{l.nom}{l.magasin_general ? ' (magasin)' : ''}</option>)}</select></label>
          </div>
        ) : (
          <div className="grille-champs">
            <label className="champ"><span>Départ</span><select value={depart} onChange={(e) => setDepart(e.target.value)}><option value="">Choisir…</option>{(lieux ?? []).map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></label>
            <label className="champ"><span>Arrivée</span><select value={arrivee} onChange={(e) => setArrivee(e.target.value)}><option value="">Choisir…</option>{(lieux ?? []).filter((l) => l.id !== depart && routeOk(depart, l.id)).map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></label>
          </div>
        )}
        <ChampScan produits={produits} surProduit={ajouter} />
        <section className="tableau-lignes" aria-label="Produits à transférer">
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
          {!lignes.length && <p className="discret">Aucun produit : scannez le premier.</p>}
          {source && depasse.length > 0 && <p className="alerte">{depasse.length} produit(s) dépassent le stock du lieu de départ : la validation sera refusée tant que le stock ne suffit pas.</p>}
        </section>
        <div className="grille-champs">
          <label className="champ"><span>Motif</span><select value={motif} onChange={(e) => setMotif(e.target.value)}>{MOTIFS.map((m) => <option key={m}>{m}</option>)}</select></label>
          <label className="champ"><span>Commentaire</span><input value={commentaire} onChange={(e) => setCommentaire(e.target.value)} maxLength={300} placeholder="ex. Pour le week-end" /></label>
        </div>
      </div>
    </Fenetre>
  );
}

// ---- Détail et étapes -------------------------------------------------------------------------
function DetailTransfert({ id, fermer, apres }: { id: string; fermer: () => void; apres: () => Promise<void> }) {
  const lieux = useLieux();
  const d = useDroitsLieux();
  const [t, setT] = useState<Transfert | null>(null);
  const [lignes, setLignes] = useState<LigneT[]>([]);
  const [etapes, setEtapes] = useState<Etape[]>([]);
  const [noms, setNoms] = useState<Record<string, string>>({});
  const [action, setAction] = useState<null | 'valider' | 'refuser' | 'preparer' | 'expedier' | 'recevoir' | 'regulariser' | 'modifier'>(null);
  const [erreur, setErreur] = useState('');
  const nom = (x: string) => lieux?.find((l) => l.id === x)?.nom ?? 'Lieu';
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
        {s === 'brouillon' && auteur && <><button className="bouton" onClick={() => setAction('modifier')}>Modifier</button><button className="bouton bouton-principal" onClick={() => void simple('soumettre_transfert', { p_transfert: t.id })}>Envoyer la demande</button></>}
        {s === 'demande' && d.gere(t.source_id) && <button className="bouton bouton-principal" onClick={() => setAction('valider')}>Valider</button>}
        {['demande', 'valide', 'prepare'].includes(s) && d.stock(t.source_id) && <button className="bouton" onClick={() => setAction('refuser')}>Refuser</button>}
        {['demande', 'valide'].includes(s) && d.stock(t.source_id) && <button className="bouton" onClick={() => setAction('preparer')}>Préparer</button>}
        {['demande', 'valide', 'prepare'].includes(s) && d.stock(t.source_id) && <button className="bouton bouton-principal" onClick={() => setAction('expedier')}>Expédier</button>}
        {['expedie', 'partiel'].includes(s) && d.agit(t.destination_id) && <button className="bouton bouton-principal" onClick={() => setAction('recevoir')}>Réceptionner</button>}
        {(s === 'ecart' || (s === 'partiel' && enEcart)) && (d.gere(t.source_id) || d.gere(t.destination_id)) && <button className="bouton bouton-principal" onClick={() => setAction('regulariser')}>Régler les écarts</button>}
        {['brouillon', 'demande', 'valide', 'prepare'].includes(s) && (auteur || d.gere(t.source_id) || d.gere(t.destination_id)) &&
          <button className="bouton bouton-danger-doux" onClick={() => { if (confirm('Annuler ce transfert ?')) void simple('annuler_transfert', { p_transfert: t.id }); }}>Annuler le transfert</button>}
      </>}>
      <div className="pile-serree">
        <div className="rangee-actions"><span className={'statut ' + STATUT[s].classe}>{STATUT[s].libelle}</span>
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
      {action === 'modifier' && <NouveauTransfert lieu={lieux?.find((l) => l.id === t.destination_id || l.id === t.source_id)} brouillon={{ ...t, lignesDetail: lignes }} fermer={() => setAction(null)} apres={fini} />}
      {action === 'valider' && <FormQuantites titre="Valider la demande" aide="Ajustez si besoin ; un changement demande un commentaire." lignes={lignes}
        defaut={(l) => l.quantite_demandee} commentaireRequisSiChange bouton="Valider" fermer={() => setAction(null)}
        envoyer={(q, c) => supabase.rpc('valider_transfert', { p_transfert: t.id, p_lignes: q, p_commentaire: c || null })} fait={fini} />}
      {action === 'refuser' && <FormMotif titre="Refuser la demande" bouton="Refuser" fermer={() => setAction(null)} envoyer={(m) => supabase.rpc('refuser_transfert', { p_transfert: t.id, p_motif: m })} fait={fini} />}
      {action === 'preparer' && <FormScan titre="Préparer la marchandise" aide="Scannez chaque article prélevé ; un produit qui n’est pas demandé est signalé." lignes={lignes}
        cible={(l) => l.quantite_validee ?? l.quantite_demandee} bouton="Valider la préparation" fermer={() => setAction(null)}
        envoyer={(q, obs) => supabase.rpc('preparer_transfert', { p_transfert: t.id, p_lignes: q.map((x) => ({ produit_id: x.produit_id, quantite: x.recue })), p_observation: obs || null })} fait={fini} />}
      {action === 'expedier' && <FormExpedier t={t} lignes={lignes} fermer={() => setAction(null)} fait={fini} />}
      {action === 'recevoir' && <FormScan titre="Réceptionner" aide="Scannez chaque article reçu ; indiquez les articles abîmés. Une réception partielle laisse le reste en transit." lignes={lignes}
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
          const { error } = await envoyer(lignes.map((l) => ({ produit_id: l.produit_id, recue: q[l.produit_id].recue, endommagee: q[l.produit_id].endommagee })), obs, partielle);
          if (error) setErreur(messageErreur(error)); else await fait();
        }}>{bouton}</button></>}>
      <div className="formulaire">
        {/* Un produit scanné qui n'est pas dans la liste est refusé par ChampScan (code inconnu) ou signalé ici. */}
        <ChampScan produits={produits} surProduit={scan} placeholder="Scanner chaque article (+1)" />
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
  const [erreur, setErreur] = useState('');
  const charger = async () => { const { data } = await supabase.from('routes_transfert').select('source_id, destination_id'); setRoutes((data ?? []) as NonNullable<typeof routes>); };
  useEffect(() => { void charger(); }, []);
  async function basculer(src: string, dst: string) {
    const actuelles = (routes ?? []).filter((r) => r.source_id === src).map((r) => r.destination_id);
    const nouvelles = actuelles.includes(dst) ? actuelles.filter((x) => x !== dst) : [...actuelles, dst];
    const { error } = await supabase.rpc('definir_routes', { p_source: src, p_destinations: nouvelles });
    if (error) setErreur(messageErreur(error)); else await charger();
  }
  if (!lieux || !routes) return null;
  return (
    <section className="pile-serree">
      <h2 className="titre-section">Transferts autorisés</h2>
      <p className="discret petit">Par défaut, un lieu peut envoyer vers tous les autres. Cochez des destinations pour un lieu : seules celles-ci lui seront permises.</p>
      {erreur && <p className="alerte alerte-erreur">{erreur}</p>}
      <ul className="liste-simple">
        {lieux.map((src) => {
          const dest = routes.filter((r) => r.source_id === src.id).map((r) => r.destination_id);
          return (
            <li key={src.id} className="ligne-routes">
              <button type="button" className="ligne-cloture-corps" onClick={() => setOuvert(ouvert === src.id ? '' : src.id)}>
                <strong>{src.nom}</strong><span className="discret petit">{dest.length ? `vers ${dest.map((x) => lieux.find((l) => l.id === x)?.nom).join(', ')} seulement` : 'vers tous les lieux'}</span></button>
              {ouvert === src.id && (
                <span className="puces-categories">
                  {lieux.filter((l) => l.id !== src.id).map((l) => <button key={l.id} type="button" className="puce-categorie" aria-pressed={dest.includes(l.id)} onClick={() => void basculer(src.id, l.id)}>{l.nom}</button>)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
