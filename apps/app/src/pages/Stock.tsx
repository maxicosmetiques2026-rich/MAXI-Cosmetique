import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import { cheminBoutique, naviguer } from '../navigation';
import { FenetreRecu } from '../Recu';
import type { Lieu } from '../lieux';
import { useLieux } from '../lieux';
import { FiltrePeriode, periodeJour, type Periode } from '../Periode';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';
import { avecCopie } from '../fileVentes';
import { avecCouts, chargerCouts } from '../couts';
import { exporterCsv, exporterExcel, type Colonne } from '../exports';
import { estRetire, useDroitsRetires } from '../Robustesse';
import { HistoriqueProduit, libelleMouvement, Pertes } from './Pertes';
import { FenetreEtiquettes, type OrigineEtiquettes } from './Etiquettes';
import { ChoixCategorie, DetailPack, FormPack } from './Packs';
import { CHAMPS_CATEGORIE, categoriesDeLEnseigne } from '../categories';
import { prochesDe, type ProduitCompare } from '../doublons';
import { ReceptionsTransferts } from './Transferts';
export { CHAMPS_CATEGORIE, categoriesDeLEnseigne };
import { Alertes, envoyerPhoto, FormReception, Fournisseurs, Inventaires, LotsProduit, PhotoProduit, Receptions, useArrivages, useFournisseurs, type Arrivage } from './StockPlus';
import { toutLire } from '../lectureEntiere';

// Stock d'une boutique ou d'un magasin : les produits par catégorie, la quantité de chacun,
// la recherche, et l'historique des mouvements filtré par date.
// Au magasin : sortie d'un produit ou d'un lot vers une boutique, ou vente directe.

export interface Categorie { id: string; nom: string; parent_id: string | null; enseigne_id?: string | null }
export interface Produit {
  id: string; nom: string; marque: string | null; variante: string | null; code_barres: string | null; prix_vente: number; prix_achat: number | null; categorie_id: string;
  reference?: string | null; description?: string | null; fournisseur_id?: string | null; photo_url?: string | null; prix_minimum?: number | null; est_pack?: boolean;
}
export const CHAMPS_PRODUIT = 'id, nom, marque, variante, code_barres, prix_vente, prix_minimum, est_pack, categorie_id, reference, description, fournisseur_id, photo_url';
type Operation = 'entree' | 'sortie' | 'vente';

const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n));
const nomProduit = (p: Produit) => [p.nom, p.variante].filter(Boolean).join(' ');
/** Prix appliqué dans ce lieu (promotions comprises) et disponibilité à la vente. */
interface Ici { prix: number; prix_normal: number; en_promo: boolean; vente_bloquee: boolean; motif_blocage: string | null; quantite?: number }
/** Marge d'une vente au prix donné : montant et taux (part du prix de vente). */
export const margeDe = (prix: number, achat: number | null | undefined) =>
  achat == null || !prix ? null : { montant: prix - achat, taux: Math.round(((prix - achat) / prix) * 1000) / 10 };
const SEUIL_MARGE_FAIBLE = 15;
const pct = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

export function Stock({ lieu }: { lieu: Lieu }) {
  const { profil, affectations } = useSession();
  const [categories, setCategories] = useState<Categorie[]>([]);
  const [produits, setProduits] = useState<Produit[]>([]);
  const [stocks, setStocks] = useState<Record<string, { quantite: number; seuil: number }>>({});
  const [ici, setIci] = useState<Record<string, Ici>>({});
  const retires = useDroitsRetires();
  const [seuilDefaut, setSeuilDefaut] = useState(0);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');
  const [recherche, setRecherche] = useState('');
  const [categorie, setCategorie] = useState<string>('');
  const [dispo, setDispo] = useState<'tous' | 'stock' | 'rupture' | 'faible' | 'marge' | 'indisponibles'>('stock');   // Par défaut : seulement ce qui est en stock ici.
  const [marque, setMarque] = useState('');
  const [onglet, setOnglet] = useState<'produits' | 'mouvements' | 'arrivages' | 'receptions' | 'inventaires' | 'alertes' | 'fournisseurs' | 'pertes'>('produits');
  const [reception, setReception] = useState(false);
  const [reprise, setReprise] = useState<Arrivage | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [formulaire, setFormulaire] = useState<'produit' | 'categorie' | null>(null);
  const [fiche, setFiche] = useState<Produit | null>(null);
  const [recu, setRecu] = useState<string | null>(null);
  const [edition, setEdition] = useState<Produit | null>(null);
  const [formPack, setFormPack] = useState<Produit | 'nouveau' | null>(null);
  const [renseigner, setRenseigner] = useState(false);
  const { arrivages, recharger: rechargerArrivages } = useArrivages(lieu.id);
  const [etiquettes, setEtiquettes] = useState<{ initial: Record<string, number>; origine: OrigineEtiquettes; reception?: string } | null>(null);

  const direction = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';
  const roleIci = affectations.find((a) => a.boutique_id === lieu.id)?.role;
  const peutGererStock = direction || roleIci === 'gerant' || roleIci === 'gestionnaire_stock';
  const peutCatalogue = direction || affectations.some((a) => a.role === 'gerant' || a.role === 'gestionnaire_stock');
  const peutVendre = direction || roleIci === 'gerant' || roleIci === 'vendeur';
  // Retirer un produit du catalogue : direction et gérantes seulement.
  // Supprimer un produit : la direction seulement (Directrice, Assistante, responsable d'enseigne).
  const peutRetirer = direction;
  const peutArchiverFournisseur = direction || affectations.some((a) => a.role === 'gerant');
  const [aSupprimer, setASupprimer] = useState<Produit | null>(null);
  const [suppression, setSuppression] = useState(false);
  async function supprimerProduit(p: Produit) {
    setSuppression(true);
    const { error } = await supabase.rpc('retirer_produit', { p_produit: p.id });
    setSuppression(false); setASupprimer(null);
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  const gerante = direction || roleIci === 'gerant';
  const voitFournisseurs = direction || affectations.some((a) => a.role === 'gerant' || a.role === 'gestionnaire_stock' || a.role === 'comptable');

  const [copieDu, setCopieDu] = useState<string | null>(null);
  // Affichage par morceaux : 80 produits d'abord, la suite en faisant défiler (liste longue = page lente).
  const [limite, setLimite] = useState(80);
  const observateur = useRef<IntersectionObserver | null>(null);
  const sentinelle = useCallback((el: HTMLDivElement | null) => {
    observateur.current?.disconnect(); observateur.current = null;
    if (!el) return;
    observateur.current = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) setLimite((l) => l + 120); }, { rootMargin: '600px' });
    observateur.current.observe(el);
  }, []);
  const charger = useCallback(async () => {
    // Chaque lecture est gardée sur l'appareil : sans réseau, la dernière copie sert.
    // Les plus longues d'abord : le navigateur n'ouvre que quelques connexions à la fois.
    const [k, p, couts, s, c, r] = await Promise.all([
      avecCopie(`stock-prix-${lieu.id}`, () => toutLire((de, a) => supabase.rpc('catalogue_boutique', { p_boutique: lieu.id }).order('nom').order('produit_id').range(de, a))),
      avecCopie('stock-produits', () => toutLire((de, a) => supabase.from('produits').select(CHAMPS_PRODUIT).eq('actif', true).order('nom').order('id').range(de, a))),
      chargerCouts(),
      avecCopie(`stock-${lieu.id}`, () => toutLire((de, a) => supabase.from('stocks').select('produit_id, quantite, seuil_alerte').eq('boutique_id', lieu.id).order('produit_id').range(de, a))),
      avecCopie('stock-categories-v2', () => supabase.from('categories').select(CHAMPS_CATEGORIE).eq('actif', true).order('ordre').order('nom')),
      avecCopie('stock-seuil', () => supabase.from('parametres').select('valeur').eq('cle', 'seuil_critique_defaut').maybeSingle()),
    ]);
    const mi: Record<string, Ici> = {};
    for (const x of ((k.data ?? []) as (Ici & { produit_id: string })[])) mi[x.produit_id] = x;
    setIci(mi);
    const err = c.error ?? p.error ?? s.error;
    if (err) setErreur(messageErreur(err));
    setCopieDu(s.copie ?? null);
    // Seules les catégories de l'enseigne de ce lieu (et les communes) : le Bazar ne mélange pas les produits de MAXI.
    const toutes = (c.data as Categorie[]) ?? [];
    const cats = categoriesDeLEnseigne(toutes, lieu.enseigne_id);
    const autres = new Set(toutes.filter((x) => !cats.includes(x)).map((x) => x.id));
    setCategories(cats);
    setProduits(avecCouts(((p.data ?? []) as Omit<Produit, 'prix_achat'>[]) as Produit[], couts).filter((x) => !autres.has(x.categorie_id)));
    const m: Record<string, { quantite: number; seuil: number }> = {};
    for (const x of (s.data ?? []) as { produit_id: string; quantite: number; seuil_alerte: number }[]) m[x.produit_id] = { quantite: x.quantite, seuil: x.seuil_alerte };
    setStocks(m);
    setSeuilDefaut(Number((r.data as { valeur?: unknown } | null)?.valeur ?? 0));
    setChargement(false);
  }, [lieu.id, lieu.enseigne_id]);
  useEffect(() => { void charger(); }, [charger]);

  const parents = categories.filter((c) => !c.parent_id);
  const cheminCategorie = useCallback((id: string) => {
    const c = categories.find((x) => x.id === id);
    if (!c) return 'Sans catégorie';
    const p = c.parent_id ? categories.find((x) => x.id === c.parent_id) : null;
    return p ? `${p.nom} › ${c.nom}` : c.nom;
  }, [categories]);
  const qte = (id: string) => stocks[id]?.quantite ?? 0;
  // Marges : direction, gérante, comptable et gestionnaire de stock, avec le droit « bénéfices ».
  const voitMarges = (direction || roleIci === 'gerant' || roleIci === 'comptable' || roleIci === 'gestionnaire_stock') && !estRetire(retires, 'benefices', lieu.id);
  const prixIci = (p: Produit) => ici[p.id]?.prix ?? p.prix_vente;
  const margeIci = (p: Produit) => margeDe(prixIci(p), p.prix_achat);
  const seuil = (id: string) => (stocks[id]?.seuil || seuilDefaut);

  // Recherche (nom, marque, variante, code-barres) et catégorie (une catégorie inclut ses sous-catégories).
  // Nouveau filtre ou recherche : on repart des 80 premiers.
  useEffect(() => { setLimite(80); }, [recherche, categorie, dispo, marque]);
  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return produits.filter((p) => {
      // Produit d'une catégorie commune (« Sans catégorie ») : affiché seulement s'il a déjà du stock dans ce lieu,
      // sinon les produits sans catégorie de l'autre enseigne s'y mêleraient.
      if (lieu.enseigne_id && !stocks[p.id] && !categories.find((x) => x.id === p.categorie_id)?.enseigne_id) return false;
      if (dispo === 'stock' && qte(p.id) <= 0) return false;
      if (dispo === 'rupture' && qte(p.id) > 0) return false;
      if (dispo === 'faible' && !(qte(p.id) > 0 && seuil(p.id) > 0 && qte(p.id) <= seuil(p.id))) return false;
      if (dispo === 'marge') { const m = margeIci(p); if (!m || m.taux >= SEUIL_MARGE_FAIBLE) return false; }
      if (dispo === 'indisponibles' && !ici[p.id]?.vente_bloquee) return false;
      if (marque && (p.marque ?? '') !== marque) return false;
      if (categorie) {
        const c = categories.find((x) => x.id === p.categorie_id);
        if (p.categorie_id !== categorie && c?.parent_id !== categorie) return false;
      }
      return !q || [p.nom, p.marque, p.variante, p.code_barres, p.reference].some((v) => v?.toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [produits, recherche, categorie, dispo, marque, categories, stocks, ici]);
  const marques = useMemo(() => [...new Set(produits.map((p) => p.marque).filter((m): m is string => !!m))].sort((a, b) => a.localeCompare(b)), [produits]);
  const groupes = useMemo(() => {
    const g = new Map<string, Produit[]>();
    for (const p of visibles) { const k = cheminCategorie(p.categorie_id); g.set(k, [...(g.get(k) ?? []), p]); }
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visibles, cheminCategorie]);
  const totalUnites = Object.values(stocks).reduce((s, x) => s + Math.max(0, x.quantite), 0);
  const valeurVente = produits.reduce((s2, p) => s2 + Math.max(0, qte(p.id)) * prixIci(p), 0);
  const valeurVenteCoutee = produits.reduce((s2, p) => s2 + (p.prix_achat != null ? Math.max(0, qte(p.id)) * prixIci(p) : 0), 0);
  const valeurAchat = produits.reduce((s2, p) => s2 + Math.max(0, qte(p.id)) * (p.prix_achat ?? 0), 0);
  // Produits dont le coût manque (ceux en stock d'abord) : la marge ne peut pas être calculée.
  const sansCout = produits.filter((p) => p.prix_achat == null && !p.est_pack).sort((a, b) => qte(b.id) - qte(a.id));
  const nbCritiques = produits.filter((p) => stocks[p.id] && qte(p.id) <= seuil(p.id) && seuil(p.id) > 0).length;

  if (chargement) return <p className="discret" aria-busy="true">Chargement…</p>;

  return (
    <div className="pile">
      {aSupprimer && (
        <Fenetre titre="Supprimer le produit" sousTitre={nomProduit(aSupprimer)} icone="corbeille" fermer={() => setASupprimer(null)}
          pied={<>
            <button type="button" className="bouton" onClick={() => setASupprimer(null)}>Annuler</button>
            <button type="button" className="bouton bouton-danger" disabled={suppression} autoFocus onClick={() => void supprimerProduit(aSupprimer)}>
              <Icone nom="corbeille" taille={16} /> {suppression ? 'Suppression…' : 'Oui, supprimer'}</button>
          </>}>
          <p>Supprimer <strong>{nomProduit(aSupprimer)}</strong> du catalogue ? Il n’apparaîtra plus à la vente ni dans le stock ; son historique (ventes, mouvements) reste.</p>
        </Fenetre>
      )}
      <section className="bento stock-chiffres" aria-label="Résumé du stock">
        <div className="tuile"><span className="tuile-chiffre">{produits.filter((p) => qte(p.id) > 0).length}</span><span className="tuile-libelle">produits en stock</span></div>
        <div className="tuile"><span className="tuile-chiffre">{fcfa(totalUnites)}</span><span className="tuile-libelle">unités</span></div>
        <div className={'tuile' + (nbCritiques ? ' tuile-alerte' : '')}><span className="tuile-chiffre">{nbCritiques}</span><span className="tuile-libelle">sous le seuil critique</span></div>
      </section>
      {voitMarges ? (
        <section className="kpis" aria-label="Valeur et marge du stock">
          <div className="kpi"><span className="kpi-titre">Valeur d’achat du stock</span><span className="kpi-valeur">{fcfa(valeurAchat)} F</span></div>
          <div className="kpi"><span className="kpi-titre">Valeur de vente du stock</span><span className="kpi-valeur">{fcfa(valeurVente)} F</span></div>
          <div className="kpi"><span className="kpi-titre">Marge potentielle</span><span className="kpi-valeur">{fcfa(valeurVenteCoutee - valeurAchat)} F</span>
            <span className="discret petit">{valeurVenteCoutee ? `soit ${pct(Math.round(((valeurVenteCoutee - valeurAchat) / valeurVenteCoutee) * 1000) / 10)} % du prix de vente` : 'prix d’achat à renseigner'}</span>
            {sansCout.length > 0 && (profil?.role === 'super_admin'
              ? <button type="button" className="lien-discret kpi-lien" onClick={() => setRenseigner(true)}>{sansCout.length} produit{sansCout.length > 1 ? 's' : ''} sans prix d’achat · Renseigner</button>
              : <span className="discret petit">{sansCout.length} sans prix d’achat (à renseigner par la direction)</span>)}</div>
          <button type="button" className={'kpi kpi-bouton' + (produits.some((p) => { const m = margeIci(p); return m && m.taux < SEUIL_MARGE_FAIBLE; }) ? ' kpi-alerte' : '')} onClick={() => setDispo('marge')}>
            <span className="kpi-titre">Marge faible ou négative</span>
            <span className="kpi-valeur">{produits.filter((p) => { const m = margeIci(p); return m && m.taux < SEUIL_MARGE_FAIBLE; }).length}</span>
            <span className="discret petit">moins de {SEUIL_MARGE_FAIBLE} % du prix de vente</span></button>
        </section>
      ) : (
        <section className="kpis" aria-label="Valeur du stock">
          <div className="kpi"><span className="kpi-titre">Valeur de vente du stock</span><span className="kpi-valeur">{fcfa(valeurVente)} F</span></div>
        </section>
      )}

      <div className="rangee-actions actions-stock">
        {lieu.magasin_general && peutGererStock && (
          <button className="bouton" onClick={() => setOperation('sortie')}><Icone nom="sortie" taille={20} /> Sortie vers une boutique</button>
        )}
        <button className="bouton" onClick={() => naviguer(cheminBoutique(lieu.id, '/transferts') + '?nouveau=1')}><Icone nom="transferts" taille={20} /> Transfert</button>
        {lieu.magasin_general && peutVendre && (
          <button className="bouton" onClick={() => setOperation('vente')}><Icone nom="caisse" taille={20} /> Vente directe</button>
        )}
        {peutGererStock && <button className="bouton" onClick={() => setReception(true)}><Icone nom="ajouter" taille={20} /> Nouvel arrivage</button>}
        {(peutGererStock || gerante) && <button className="bouton" onClick={() => setEtiquettes({ initial: {}, origine: 'selection' })}><Icone nom="facture" taille={20} /> Étiquettes</button>}
        {peutCatalogue && <button className="bouton" onClick={() => setFormulaire('produit')}><Icone nom="stock" taille={20} /> Nouveau produit</button>}
        {peutCatalogue && <button className="bouton" onClick={() => setFormPack('nouveau')}><Icone nom="boutiques" taille={20} /> Nouveau pack</button>}
        {direction && <button className="bouton" onClick={() => setFormulaire('categorie')}><Icone nom="modules" taille={20} /> Nouvelle catégorie</button>}
      </div>

      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {copieDu && <p className="alerte alerte-hors-ligne" role="status"><Icone nom="alerte" taille={16} /> Hors connexion : stock tel qu’il était le {new Date(copieDu).toLocaleString('fr-FR')}. Réceptions, comptages et pertes sont gardés sur cet appareil et partiront au retour du réseau.</p>}
      {formulaire === 'categorie' && <Fenetre titre="Nouvelle catégorie" icone="ajouter" fermer={() => setFormulaire(null)}><FormCategorie parents={parents} enseigne={lieu.enseigne_id} fermer={() => setFormulaire(null)} apres={charger} /></Fenetre>}
      {formulaire === 'produit' && <Fenetre titre="Nouveau produit" icone="stock" fermer={() => setFormulaire(null)}><FormProduit categories={categories} chemin={cheminCategorie} fermer={() => setFormulaire(null)} apres={charger} /></Fenetre>}
      {edition && <Fenetre titre="Modifier le produit" icone="crayon" fermer={() => setEdition(null)}><FormProduit produit={edition} categories={categories} chemin={cheminCategorie} fermer={() => setEdition(null)} apres={charger}
        stockIci={peutGererStock && !edition.est_pack ? { lieu, quantite: qte(edition.id) } : undefined} /></Fenetre>}
      {recu && <FenetreRecu venteId={recu} fermer={() => setRecu(null)} />}
      {formPack && <FormPack pack={formPack === 'nouveau' ? undefined : formPack} produits={produits} categories={categories} chemin={cheminCategorie}
        voitMarges={voitMarges} fermer={() => setFormPack(null)} apres={charger} />}
      {etiquettes && <FenetreEtiquettes lieu={lieu} produits={produits} prix={ici} initial={etiquettes.initial} origine={etiquettes.origine} reception={etiquettes.reception}
        peutCodes={peutCatalogue} fermer={() => setEtiquettes(null)} apresCodes={charger} />}
      {peutGererStock && arrivages.length > 0 && (
        <section className="carte pile-serree arrivages-en-cours" aria-label="Arrivages en cours">
          <h2 className="titre-section"><Icone nom="stock" taille={18} /> Arrivages en cours</h2>
          {arrivages.map((a) => (
            <button key={a.id} className="ligne ligne-bouton" onClick={() => setReprise(a)}>
              <span className="ligne-principal">
                <span className="ligne-titre">{a.numero || 'Arrivage sans numéro'}{a.colis ? ` · ${a.colis.split(/\n|,|;/).filter((x) => x.trim()).length} colis` : ''}</span>
                <span className="discret petit">{a.lignes.length} article{a.lignes.length > 1 ? 's' : ''} scanné{a.lignes.length > 1 ? 's' : ''} · reçu le {new Date(a.recu_le + 'T12:00:00').toLocaleDateString('fr-FR')}</span>
              </span>
              <span className="bouton bouton-petit">Reprendre</span>
            </button>
          ))}
        </section>
      )}
      {(reception || reprise) && <FormReception key={reprise?.id ?? 'nouvel'} lieu={lieu} produits={produits} arrivage={reprise ?? undefined}
        fermer={() => { setReception(false); setReprise(null); void rechargerArrivages(); }}
        apres={async () => { setReception(false); setReprise(null); await charger(); await rechargerArrivages(); }} />}
      {renseigner && <RenseignerPrixAchat produits={sansCout} qte={qte} fermer={() => setRenseigner(false)} apres={charger} />}
      {fiche && (
        <FicheProduit produit={fiche} lieu={lieu} quantite={qte(fiche.id)} seuil={seuil(fiche.id)} chemin={cheminCategorie}
          peutModifier={peutCatalogue} peutRetirer={peutRetirer} ici={ici[fiche.id]} voitMarges={voitMarges}
          peutBloquerIci={gerante} peutBloquerPartout={direction} apresBlocage={charger}
          etiquettes={peutGererStock || gerante ? () => { setEtiquettes({ initial: { [fiche.id]: 1 }, origine: 'serie' }); setFiche(null); } : undefined}
          pack={fiche.est_pack ? <DetailPack pack={fiche} lieu={lieu} produits={produits} disponibles={ici[fiche.id]?.quantite ?? 0} voitMarges={voitMarges}
            modifier={peutCatalogue ? () => { setFormPack(fiche); setFiche(null); } : undefined} /> : undefined}
          fermer={() => setFiche(null)}
          modifier={() => { setEdition(fiche); setFiche(null); }}
          retire={async () => { setFiche(null); await charger(); }} />
      )}
      {operation && (
        <OperationStock type={operation} lieu={lieu} produits={produits} qte={qte} chemin={cheminCategorie}
          fermer={() => setOperation(null)} apres={async () => { setOperation(null); await charger(); }} onVente={setRecu} />
      )}

      <div className="onglets" role="tablist">
        <button role="tab" aria-selected={onglet === 'produits'} className="segment" onClick={() => setOnglet('produits')}>Produits</button>
        <button role="tab" aria-selected={onglet === 'mouvements'} className="segment" onClick={() => setOnglet('mouvements')}>Mouvements</button>
        {(peutGererStock || voitFournisseurs) && <button role="tab" aria-selected={onglet === 'arrivages'} className="segment" onClick={() => setOnglet('arrivages')}>Arrivages</button>}
        {peutGererStock && <button role="tab" aria-selected={onglet === 'receptions'} className="segment" onClick={() => setOnglet('receptions')}>Réceptions</button>}
        <button role="tab" aria-selected={onglet === 'inventaires'} className="segment" onClick={() => setOnglet('inventaires')}>Inventaires</button>
        <button role="tab" aria-selected={onglet === 'alertes'} className="segment" onClick={() => setOnglet('alertes')}>Alertes</button>
        <button role="tab" aria-selected={onglet === 'pertes'} className="segment" onClick={() => setOnglet('pertes')}>Pertes</button>
        {voitFournisseurs && <button role="tab" aria-selected={onglet === 'fournisseurs'} className="segment" onClick={() => setOnglet('fournisseurs')}>Fournisseurs</button>}
      </div>

      {onglet === 'produits' ? (
        <>
          <div className="stock-filtres">
            <label className="champ champ-recherche"><span className="sr">Rechercher un produit</span>
              <Icone nom="recherche" taille={18} />
              <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Nom, marque, code-barres…" inputMode="search" />
            </label>
            <label className="champ"><span className="sr">Disponibilité</span>
              <select value={dispo} onChange={(e) => setDispo(e.target.value as typeof dispo)} aria-label="Disponibilité">
                <option value="tous">Tous les produits</option><option value="stock">En stock</option>
                <option value="faible">Stock faible</option>
            <option value="indisponibles">Retirés de la vente</option>{voitMarges && <option value="marge">Marge faible ou négative</option>}<option value="rupture">En rupture</option>
              </select></label>
            {/* Catégories déjà créées (et leurs sous-catégories), avec le nombre de produits. */}
            {!!categories.length && <label className="champ"><span className="sr">Catégorie</span>
              <select value={categorie} onChange={(e) => setCategorie(e.target.value)} aria-label="Catégorie">
                <option value="">Toutes les catégories ({produits.length})</option>
                {parents.map((c) => {
                  const sous = categories.filter((x) => x.parent_id === c.id);
                  const n = produits.filter((pr) => pr.categorie_id === c.id || sous.some((x) => x.id === pr.categorie_id)).length;
                  return [
                    <option key={c.id} value={c.id}>{c.nom} ({n})</option>,
                    ...sous.map((x) => <option key={x.id} value={x.id}>{'\u00a0\u00a0\u00a0↳ '}{x.nom} ({produits.filter((pr) => pr.categorie_id === x.id).length})</option>),
                  ];
                })}
              </select></label>}
            {!!marques.length && <label className="champ"><span className="sr">Marque</span>
              <select value={marque} onChange={(e) => setMarque(e.target.value)} aria-label="Marque">
                <option value="">Toutes les marques</option>{marques.map((m) => <option key={m} value={m}>{m}</option>)}
              </select></label>}
          </div>

          {!produits.length ? (
            <div className="vide">
              <p>Le catalogue est vide.</p>
              <p className="discret">{direction ? 'Créez d’abord une catégorie, puis les produits.' : 'La direction ajoutera les produits du catalogue.'}</p>
            </div>
          ) : !visibles.length ? (
            <div className="vide"><p>Aucun produit ne correspond.</p></div>
          ) : <>{(() => {
            // On ne dessine que les « limite » premiers produits, groupe par groupe.
            let reste = limite;
            return groupes.map(([nom, tous]) => {
              if (reste <= 0) return null;
              const liste = tous.slice(0, reste); reste -= liste.length;
              return (
            <section key={nom} className="groupe">
              <h3 className="groupe-titre">{nom} <span className="discret petit">{tous.length}</span></h3>
              <ul className="liste">
                {liste.map((p) => {
                  const q = qte(p.id), s = seuil(p.id), critique = q <= 0 || (s > 0 && q <= s);
                  return (
                    <li key={p.id} className="ligne ligne-bouton ligne-produit" role="button" tabIndex={0}
                      onClick={() => setFiche(p)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFiche(p); } }}>
                      <PhotoProduit chemin={p.photo_url} nom={nomProduit(p)} taille={44} />
                      <div className="ligne-principal">
                        <span className="ligne-titre">{nomProduit(p)}</span>
                        <span className="discret petit">{[p.marque, `${fcfa(prixIci(p))} FCFA`, p.reference, p.code_barres].filter(Boolean).join(' · ')}</span>
                      </div>
                      {ici[p.id]?.vente_bloquee && <span className="etat etat-refus" title={ici[p.id]?.motif_blocage ?? undefined}>Indisponible à la vente</span>}
                      {voitMarges && (() => { const m = margeIci(p); return m ? <span className={'puce-marge' + (m.taux < 0 ? ' marge-negative' : m.taux < SEUIL_MARGE_FAIBLE ? ' marge-faible' : '')}
                        title={`Marge : ${fcfa(m.montant)} F par unité`}>{pct(m.taux)} %</span> : null; })()}
                      {p.est_pack ? (
                        <span className="quantite" title="Selon le stock des produits qui le composent"><span className="puce puce-pack">Pack</span> {ici[p.id]?.quantite ?? 0}<small> dispo.</small></span>
                      ) : (
                      <span className={'quantite' + (critique ? ' quantite-critique' : '')} title={s ? `Seuil critique : ${s}` : undefined}>
                        {q}<small> {q > 1 ? 'unités' : 'unité'}</small>
                      </span>
                      )}
                      {(peutCatalogue || peutRetirer) && (
                        <span className="ligne-produit-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                          {peutCatalogue && <button type="button" className="bouton-icone" title="Modifier le produit" aria-label={`Modifier ${nomProduit(p)}`}
                            onClick={() => (p.est_pack ? setFormPack(p) : setEdition(p))}><Icone nom="crayon" taille={17} /></button>}
                          {peutRetirer && <button type="button" className="bouton-icone bouton-icone-danger" title="Supprimer le produit" aria-label={`Supprimer ${nomProduit(p)}`}
                            onClick={() => setASupprimer(p)}><Icone nom="corbeille" taille={17} /></button>}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
              );
            });
          })()}
          {visibles.length > limite && <div ref={sentinelle} className="discret petit" style={{ textAlign: 'center', padding: 12 }}>Chargement des produits suivants…</div>}
          </>}
        </>
      ) : onglet === 'mouvements' ? <Mouvements lieu={lieu.id} produits={produits} />
        : onglet === 'receptions' ? <ReceptionsTransferts lieu={lieu} versArrivages={peutGererStock || voitFournisseurs ? () => setOnglet('arrivages') : undefined} />
        : onglet === 'arrivages' ? <Receptions lieu={lieu} produits={produits} peutCorriger={gerante} nouvelle={peutGererStock ? () => setReception(true) : undefined}
            etiquettes={peutGererStock || gerante ? (l, r) => setEtiquettes({ initial: l, origine: 'reception', reception: r }) : undefined} />
        : onglet === 'inventaires' ? <Inventaires lieu={lieu} produits={produits} categories={categories} peutLancer={peutGererStock} peutValider={gerante} />
        : onglet === 'alertes' ? <Alertes lieu={lieu} categories={categories} peutRetirer={peutGererStock} />
        : onglet === 'pertes' ? <Pertes lieu={lieu} produits={produits} categories={categories} peutValider={peutGererStock} />
        : <Fournisseurs peutGerer={peutCatalogue} peutArchiver={peutArchiverFournisseur} />}
    </div>
  );
}

/** Historique des mouvements du lieu, filtré par jour, mois ou plage de dates. */
function Mouvements({ lieu, produits }: { lieu: string; produits: Produit[] }) {
  const [periode, setPeriode] = useState<Periode>(() => periodeJour());
  const [type, setType] = useState('');
  const [produitF, setProduitF] = useState('');
  const [liste, setListe] = useState<{ id: number; produit_id: string; type: string; quantite: number; motif: string | null; cree_le: string; numero_lot: string | null; auteur: { nom_complet: string } | null }[] | null>(null);
  useEffect(() => {
    setListe(null);
    let q = supabase.from('mouvements_stock').select('id, produit_id, type, quantite, motif, cree_le, numero_lot, auteur:profils(nom_complet)')
      .eq('boutique_id', lieu).gte('cree_le', periode.debut.toISOString()).lt('cree_le', periode.fin.toISOString())
      .order('cree_le', { ascending: false }).limit(1000);
    if (type === 'correction_plus') q = q.eq('type', 'inventaire').gt('quantite', 0);
    else if (type === 'correction_moins') q = q.eq('type', 'inventaire').lt('quantite', 0);
    else if (type) q = q.eq('type', type);
    if (produitF) q = q.eq('produit_id', produitF);
    void q.then(({ data }) => setListe((data ?? []) as unknown as NonNullable<typeof liste>));
  }, [lieu, periode, type, produitF]);
  const nom = (id: string) => { const p = produits.find((x) => x.id === id); return p ? nomProduit(p) : 'Produit'; };
  const entrees = liste?.filter((m) => m.quantite > 0).reduce((s, m) => s + m.quantite, 0) ?? 0;
  const sorties = liste?.filter((m) => m.quantite < 0).reduce((s, m) => s - m.quantite, 0) ?? 0;
  const sansExport = estRetire(useDroitsRetires(), 'exports', lieu);
  function exporter(format: 'excel' | 'csv') {
    if (!liste) return;
    const cols: Colonne[] = [{ cle: 'date', titre: 'Date et heure' }, { cle: 'produit', titre: 'Produit' }, { cle: 'type', titre: 'Mouvement' },
      { cle: 'quantite', titre: 'Quantité', nombre: true }, { cle: 'lot', titre: 'Lot' }, { cle: 'motif', titre: 'Motif' }, { cle: 'auteur', titre: 'Par' }];
    const lignes = liste.map((m) => ({ date: new Date(m.cree_le).toLocaleString('fr-FR'), produit: nom(m.produit_id), type: libelleMouvement(m.type, m.quantite),
      quantite: m.quantite, lot: m.numero_lot ?? '', motif: m.motif ?? '', auteur: m.auteur?.nom_complet ?? '' }));
    const fichier = `mouvements-${periode.debut.toLocaleDateString('en-CA')}`;
    if (format === 'csv') exporterCsv(fichier, cols, lignes); else exporterExcel(fichier, 'Mouvements de stock', cols, lignes);
  }

  return (
    <section className="pile-serree">
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      <div className="stock-filtres">
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type de mouvement">
          <option value="">Tous les mouvements</option>
          <optgroup label="Entrées"><option value="reception">Achats (réceptions)</option><option value="retour_client">Retours clients</option>
            <option value="transfert_entree">Transferts reçus</option><option value="correction_plus">Corrections en plus</option><option value="annulation_vente">Ventes annulées</option></optgroup>
          <optgroup label="Sorties"><option value="vente">Ventes</option><option value="transfert_sortie">Transferts envoyés</option><option value="perte">Pertes</option>
            <option value="offert">Offerts</option><option value="demonstration">Démonstrations</option><option value="correction_moins">Corrections en moins</option></optgroup>
        </select>
        <select value={produitF} onChange={(e) => setProduitF(e.target.value)} aria-label="Produit">
          <option value="">Tous les produits</option>{produits.map((p) => <option key={p.id} value={p.id}>{nomProduit(p)}</option>)}
        </select>
      </div>
      <div className="rangee-actions rangee-entre">
        <p className="discret petit">Période : {periode.libelle} · {entrees} unité(s) entrée(s), {sorties} sortie(s).</p>
        {!!liste?.length && !sansExport && <span className="rangee-actions">
          <button className="bouton bouton-petit" onClick={() => exporter('excel')}>Excel</button>
          <button className="bouton bouton-petit" onClick={() => exporter('csv')}>CSV</button>
        </span>}
      </div>
      {!liste && <p className="discret" aria-busy="true">Chargement…</p>}
      {liste && !liste.length && <div className="vide"><p>Aucun mouvement pour ces filtres.</p></div>}
      {!!liste?.length && (
        <ul className="liste">
          {liste.map((m) => (
            <li key={m.id} className="ligne">
              <div className="ligne-principal">
                <span className="ligne-titre">{nom(m.produit_id)}</span>
                <span className="discret petit">{[libelleMouvement(m.type, m.quantite), m.motif, m.numero_lot && `lot ${m.numero_lot}`, m.auteur?.nom_complet,
                  new Date(m.cree_le).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')}</span>
              </div>
              <strong className={m.quantite > 0 ? 'mouvement-plus' : 'mouvement-moins'}>{m.quantite > 0 ? '+' : ''}{m.quantite}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Entrée de stock, sortie de magasin vers une boutique, ou vente directe : un produit ou un lot. */
export function OperationStock({ type, lieu, produits, qte, chemin, fermer, apres, onVente }: {
  type: Operation; lieu: Lieu; produits: Produit[]; qte: (id: string) => number; chemin: (id: string) => string;
  fermer: () => void; apres: () => Promise<void>; onVente?: (id: string) => void;
}) {
  const lieux = useLieux();
  const saisitAchat = useSession().profil?.role === 'super_admin';
  // Une ligne : un produit choisi, sa quantité, et pour une entrée son coût, son lot et sa péremption.
  type LigneOp = { cle: number; pid: string; quantite: number; cout: string; lot: string; peremption: string };
  const nouvelle = (): LigneOp => ({ cle: Math.random(), pid: '', quantite: 1, cout: '', lot: '', peremption: '' });
  const [lignes, setLignes] = useState<LigneOp[]>(() => [nouvelle()]);
  const [destination, setDestination] = useState('');
  const [note, setNote] = useState('');
  const [provenance, setProvenance] = useState('');
  const [client, setClient] = useState('');
  const [telephone, setTelephone] = useState('');
  const [remisePct, setRemisePct] = useState('0');
  const [paiement, setPaiement] = useState<'especes' | 'mobile'>('especes');
  const [reference, setReference] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const limite = type !== 'entree';
  const boutiques = (lieux ?? []).filter((l) => !l.magasin_general && l.actif && l.id !== lieu.id);
  const produit = (id: string) => produits.find((p) => p.id === id);
  const choisissables = produits.filter((p) => !limite || qte(p.id) > 0);
  const maj = (cle: number, champ: Partial<LigneOp>) => setLignes((l) => l.map((x) => (x.cle === cle ? { ...x, ...champ } : x)));
  const remplies = lignes.filter((l) => l.pid);

  // Cumuls calculés à chaque changement.
  const sousTotal = remplies.reduce((s, l) => s + (produit(l.pid)?.prix_vente ?? 0) * l.quantite, 0);
  const pct = Math.min(100, Math.max(0, Number(remisePct) || 0));
  const remise = Math.round((sousTotal * pct) / 100);
  const total = sousTotal - remise;
  const coutTotal = remplies.reduce((s, l) => s + (Number(l.cout) || 0) * l.quantite, 0);
  const unites = remplies.reduce((s, l) => s + l.quantite, 0);

  async function valider(e?: FormEvent) {
    e?.preventDefault(); setErreur('');
    if (!remplies.length) return setErreur('Choisissez au moins un produit.');
    if (new Set(remplies.map((l) => l.pid)).size !== remplies.length) return setErreur('Un même produit apparaît sur deux lignes : regroupez-les.');
    if (remplies.some((l) => !Number.isInteger(l.quantite) || l.quantite <= 0)) return setErreur('Chaque quantité doit être un nombre entier positif.');
    if (limite && remplies.some((l) => l.quantite > qte(l.pid))) return setErreur('Une quantité dépasse le stock disponible.');
    if (type === 'sortie' && !destination) return setErreur('Choisissez la boutique qui reçoit.');
    if (type === 'vente' && client.trim().length < 2) return setErreur('Saisissez le nom du client.');
    if (type === 'vente' && paiement === 'mobile' && !reference.trim()) return setErreur('Saisissez la référence Mobile Money.');
    if (type === 'entree' && remplies.some((l) => l.cout !== '' && (!Number.isInteger(Number(l.cout)) || Number(l.cout) < 0))) return setErreur('Le coût d’achat est un nombre entier de FCFA.');
    const p_lignes = remplies.map((l) => ({
      produit_id: l.pid, quantite: l.quantite,
      ...(type === 'entree' ? { cout_unitaire: !saisitAchat || l.cout === '' ? null : Number(l.cout), lot: l.lot || null, peremption: l.peremption || null } : {}),
    }));
    setEnvoi(true);
    const venteId = crypto.randomUUID();
    const { error } = type === 'entree'
      ? await supabase.rpc('receptionner', { p_boutique: lieu.id, p_lignes, p_motif: note.trim() || 'Arrivage', p_provenance: provenance })
      : type === 'sortie'
        ? await supabase.rpc('sortir_magasin', { p_magasin: lieu.id, p_destination: destination, p_lignes, p_note: note })
        : await supabase.rpc('enregistrer_vente', {
            p_id: venteId, p_boutique: lieu.id, p_lignes, p_remise: remise,
            p_especes: paiement === 'especes' ? total : 0, p_mobile: paiement === 'mobile' ? total : 0,
            p_reference_mobile: paiement === 'mobile' ? reference.trim() : null, p_realisee_le: new Date().toISOString(),
            p_client_nom: client, p_client_telephone: telephone,
          });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres();
    if (type === 'vente') onVente?.(venteId);
  }

  const titre = type === 'entree' ? 'Nouvelle entrée de stock' : type === 'sortie' ? 'Sortie vers une boutique' : 'Nouvelle vente';
  const sousTitre = type === 'entree' ? `Arrivage à ${lieu.nom} : produits, quantités, coût d’achat, provenance.`
    : type === 'sortie' ? (saisitAchat ? `Depuis ${lieu.nom} : les produits partent tout de suite.` : `Depuis ${lieu.nom} : la sortie part après l’autorisation de la Directrice ou de l’Assistante.`) : `${lieu.nom} : client, articles, remise. Le reçu s’ouvre après l’encaissement.`;
  // Options du sélecteur, rangées par catégorie.
  const options = (courant: string) => {
    const groupes = new Map<string, Produit[]>();
    for (const p of choisissables) { const k = chemin(p.categorie_id); groupes.set(k, [...(groupes.get(k) ?? []), p]); }
    return [...groupes.entries()].map(([g, ps]) => (
      <optgroup key={g} label={g}>
        {ps.map((p) => <option key={p.id} value={p.id} disabled={p.id !== courant && lignes.some((l) => l.pid === p.id)}>
          {nomProduit(p)}{limite ? ` (${qte(p.id)})` : ''}</option>)}
      </optgroup>
    ));
  };

  return (
    <Fenetre titre={titre} sousTitre={sousTitre} icone={type === 'vente' ? 'caisse' : type === 'sortie' ? 'transferts' : 'stock'} fermer={fermer} large
      pied={<>
        {erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
        <button type="button" className="bouton bouton-principal" disabled={envoi || !remplies.length} onClick={() => valider()}>
          {envoi ? 'Enregistrement…' : type === 'entree' ? 'Enregistrer l’entrée' : type === 'sortie' ? 'Faire sortir' : `Encaisser ${fcfa(total)} FCFA`}
        </button>
      </>}>
      <form className="formulaire operation" onSubmit={valider}>
        {type === 'vente' && (
          <div className="grille-champs">
            <label className="champ"><span>Client <span className="requis">*</span></span><input value={client} onChange={(e) => setClient(e.target.value)} maxLength={80} placeholder="Nom du client" autoFocus /></label>
            <label className="champ"><span>Téléphone <span className="discret">(facultatif)</span></span><input type="tel" inputMode="tel" value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="+228 90 00 00 00" /></label>
          </div>
        )}
        {type === 'sortie' && (
          <label className="champ"><span>Boutique qui reçoit</span>
            <select value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="">Choisir…</option>
              {boutiques.map((b) => <option key={b.id} value={b.id}>{b.nom}</option>)}
            </select>
          </label>
        )}
        {type === 'entree' && (
          <div className="grille-champs">
            <label className="champ"><span>Provenance <span className="discret">(fournisseur, lieu)</span></span><input value={provenance} onChange={(e) => setProvenance(e.target.value)} maxLength={120} placeholder="ex. Grossiste Assigamé" /></label>
            <label className="champ"><span>Référence <span className="discret">(bon de livraison, facture)</span></span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="ex. BL-2026-118" /></label>
          </div>
        )}

        <section className="tableau-lignes" aria-label="Articles">
          <div className={'ligne-op ligne-op-tete' + (type === 'entree' ? ' ligne-op-entree' : '')} aria-hidden="true">
            <span>Article</span><span>Qté</span>
            {type === 'entree' ? <><span>Coût unit.</span><span>Lot</span><span>Péremption</span></> : <span>Prix unit.</span>}
            <span>Total</span><span />
          </div>
          {lignes.map((l) => {
            const p = produit(l.pid);
            const prix = type === 'entree' ? Number(l.cout) || 0 : p?.prix_vente ?? 0;
            return (
              <div key={l.cle} className={'ligne-op' + (type === 'entree' ? ' ligne-op-entree' : '')}>
                <select value={l.pid} onChange={(e) => maj(l.cle, { pid: e.target.value, cout: l.cout || String(produit(e.target.value)?.prix_achat ?? '') })} aria-label="Article">
                  <option value="">Choisir un produit…</option>
                  {options(l.pid)}
                </select>
                <input type="number" className="champ-quantite" min={1} max={limite && l.pid ? qte(l.pid) : undefined} inputMode="numeric" value={l.quantite}
                  onChange={(e) => maj(l.cle, { quantite: Number(e.target.value) })} aria-label="Quantité" />
                {type === 'entree' ? (
                  <>
                    <input type="number" className="champ-quantite" min={0} inputMode="numeric" value={saisitAchat ? l.cout : ''} placeholder={saisitAchat ? '0' : '·'} disabled={!saisitAchat}
                      title={saisitAchat ? undefined : 'Réservé à la directrice et à l’assistante'} onChange={(e) => maj(l.cle, { cout: e.target.value })} aria-label="Coût d’achat unitaire" />
                    <input className="champ-quantite champ-lot" value={l.lot} maxLength={60} placeholder="Lot" onChange={(e) => maj(l.cle, { lot: e.target.value })} aria-label="Numéro de lot" />
                    <input type="date" className="champ-date champ-peremption" value={l.peremption} onChange={(e) => maj(l.cle, { peremption: e.target.value })} aria-label="Date de péremption" />
                  </>
                ) : <span className="ligne-op-prix">{p ? fcfa(prix) : '·'}</span>}
                <strong className="ligne-op-total">{p ? fcfa(prix * l.quantite) : '0'} F</strong>
                <button type="button" className="bouton-icone bouton-icone-danger" title="Retirer la ligne" aria-label="Retirer la ligne"
                  onClick={() => setLignes((ls) => (ls.length > 1 ? ls.filter((x) => x.cle !== l.cle) : [nouvelle()]))}><Icone nom="corbeille" taille={18} /></button>
              </div>
            );
          })}
          <button type="button" className="bouton bouton-petit bouton-ajout-ligne" onClick={() => setLignes((l) => [...l, nouvelle()])}><Icone nom="ajouter" taille={18} /> Ajouter une ligne</button>
        </section>

        {type === 'vente' && (
          <div className="totaux-vente">
            <label className="champ champ-remise"><span>Remise</span>
              <span className="champ-pourcent"><input type="number" min={0} max={100} step={1} inputMode="numeric" value={remisePct} onChange={(e) => setRemisePct(e.target.value)} aria-label="Remise en pourcentage" /> %</span>
            </label>
            <div className="paiement-choix">
              <span className="kpi-titre">Paiement</span>
              <div className="puces-categories" role="group" aria-label="Paiement">
                <button type="button" className="puce-categorie" aria-pressed={paiement === 'especes'} onClick={() => setPaiement('especes')}>Espèces</button>
                <button type="button" className="puce-categorie" aria-pressed={paiement === 'mobile'} onClick={() => setPaiement('mobile')}>Mobile Money</button>
              </div>
              {paiement === 'mobile' && <input className="champ-date" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={40} placeholder="Référence de la transaction" aria-label="Référence Mobile Money" />}
            </div>
            <div className="recap-total">
              <span>Sous-total : <strong>{fcfa(sousTotal)} F</strong></span>
              <span>Remise ({pct} %) : <strong>-{fcfa(remise)} F</strong></span>
              <span className="recap-total-ttc">Total</span>
              <strong className="recap-total-valeur">{fcfa(total)} FCFA</strong>
              <span className="discret petit">{unites} article{unites > 1 ? 's' : ''}</span>
            </div>
          </div>
        )}
        {type === 'entree' && (
          <div className="recap-total recap-total-seul">
            <span>{unites} unité{unites > 1 ? 's' : ''} arrivée{unites > 1 ? 's' : ''} · {remplies.length} produit{remplies.length > 1 ? 's' : ''}</span>
            <span className="recap-total-ttc">Coût total de l’arrivage</span>
            <strong className="recap-total-valeur">{fcfa(coutTotal)} FCFA</strong>
          </div>
        )}
        {type === 'sortie' && (
          <>
            <label className="champ"><span>Note <span className="discret">(facultatif)</span></span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="ex. Réassort de la semaine" /></label>
            <div className="recap-total recap-total-seul"><span className="recap-total-ttc">Unités qui sortent</span><strong className="recap-total-valeur">{unites}</strong></div>
          </>
        )}
      </form>
    </Fenetre>
  );
}

function FormCategorie({ parents, enseigne, fermer, apres }: { parents: Categorie[]; enseigne: string | null; fermer: () => void; apres: () => Promise<void> }) {
  // « Sans catégorie » est une catégorie d'attente : on n'y range pas de sous-catégorie.
  const principales = parents.filter((c) => c.nom !== 'Sans catégorie');
  const [nom, setNom] = useState('');
  const [genre, setGenre] = useState<'principale' | 'sous'>('principale');
  const [parent, setParent] = useState('');
  const [erreur, setErreur] = useState('');
  async function valider(e: FormEvent) {
    e.preventDefault();
    if (nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    if (genre === 'sous' && !parent) return setErreur('Choisissez la catégorie qui contiendra cette sous-catégorie.');
    const { error } = await supabase.rpc('enregistrer_categorie', { p_id: null, p_nom: nom.trim(), p_parent: genre === 'sous' ? parent : null, p_ordre: 0, p_enseigne: enseigne });
    if (error) return setErreur(error.code === '23505' ? 'Cette catégorie existe déjà.' : messageErreur(error));
    await apres(); fermer();
  }
  const dans = principales.find((c) => c.id === parent)?.nom;
  return (
    <form className="carte formulaire" onSubmit={valider}>
      <h3>Nouvelle catégorie</h3>
      <p className="discret petit">Les catégories rangent les produits (à la caisse, dans le stock et sur le site). Une sous-catégorie précise une catégorie : par exemple « Rouges à lèvres » dans « Maquillage ».</p>
      <label className="champ"><span>Nom <span className="requis">*</span></span><input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={60} placeholder="ex. Maquillage, Parfums, Rouges à lèvres" autoFocus /></label>
      <div className="choix-type-categorie" role="radiogroup" aria-label="Type">
        <label className={genre === 'principale' ? 'actif' : ''}><input type="radio" name="genre" checked={genre === 'principale'} onChange={() => setGenre('principale')} />
          <span><strong>Catégorie principale</strong><small>ex. Maquillage, Soins du corps</small></span></label>
        <label className={genre === 'sous' ? 'actif' : ''}><input type="radio" name="genre" checked={genre === 'sous'} disabled={!principales.length} onChange={() => setGenre('sous')} />
          <span><strong>Sous-catégorie</strong><small>{principales.length ? 'ex. Rouges à lèvres dans Maquillage' : 'créez d’abord une catégorie principale'}</small></span></label>
      </div>
      {genre === 'sous' && (
        <label className="champ"><span>Elle se range dans</span>
          <select className="choix-categorie" value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">Choisir la catégorie principale…</option>
            {principales.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
          </select>
        </label>
      )}
      {nom.trim().length >= 2 && <p className="discret petit">Résultat : {genre === 'sous' && dans ? <><strong>{dans}</strong> › <strong>{nom.trim()}</strong></> : <strong>{nom.trim()}</strong>}</p>}
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="rangee-actions">
        <button className="bouton bouton-principal">Créer la catégorie</button>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
      </div>
    </form>
  );
}

export function FormProduit({ produit, categories, chemin, fermer, apres, codeInitial, nomInitial, categorieInitiale, surCree, stockIci }: {
  produit?: Produit; categories: Categorie[]; chemin: (id: string) => string; fermer: () => void; apres: () => Promise<void>;
  /** Modification : corriger aussi la quantité en stock dans ce lieu (mouvement tracé avec son motif). */
  stockIci?: { lieu: Lieu; quantite: number };
  /** Code scanné à la réception : le produit se crée avec ce code. */ codeInitial?: string;
  /** Catégorie choisie pour tout un arrivage (par exemple « Parfums »). */ categorieInitiale?: string;
  /** Nom tapé à la réception sans résultat. */ nomInitial?: string;
  /** Appelé avec le nouveau produit (pour l'ajouter tout de suite à la réception). */ surCree?: (id: string) => void;
}) {
  // Sans catégorie choisie, le produit va dans « Sans catégorie » ; on la change plus tard.
  const sansCategorie = categories.find((c) => !c.parent_id && c.nom === 'Sans catégorie')?.id ?? '';
  const [f, setF] = useState({
    categorie: produit?.categorie_id ?? categorieInitiale ?? '', nom: produit?.nom ?? nomInitial ?? '', marque: produit?.marque ?? '', variante: produit?.variante ?? '',
    code: produit?.code_barres ?? codeInitial ?? '', prix: produit ? String(produit.prix_vente) : '', achat: produit?.prix_achat != null ? String(produit.prix_achat) : '',
    reference: produit?.reference ?? '', description: produit?.description ?? '', fournisseur: produit?.fournisseur_id ?? '',
  });
  const [photo, setPhoto] = useState<File | null>(null);
  // Création : on charge les noms du catalogue pour prévenir d'un doublon (même article déjà saisi sous un nom proche).
  const [catalogue, setCatalogue] = useState<ProduitCompare[]>([]);
  useEffect(() => {
    if (produit) return;
    void toutLire((de, a) => supabase.from('produits').select('id, nom, variante').eq('actif', true).order('id').range(de, a))
      .then(({ data }) => setCatalogue((data ?? []) as ProduitCompare[]));
  }, [produit]);
  const proches = useMemo(() => (produit ? [] : prochesDe(f.nom, f.variante, catalogue)), [produit, f.nom, f.variante, catalogue]);
  const [quantite, setQuantite] = useState(stockIci ? String(stockIci.quantite) : '');
  const [motifStock, setMotifStock] = useState('');
  const stockChange = !!stockIci && quantite.trim() !== '' && Number(quantite) !== stockIci.quantite;
  const { fournisseurs } = useFournisseurs();
  const saisitAchat = useSession().profil?.role === 'super_admin';
  const fixePrix = ['super_admin', 'responsable_enseigne'].includes(useSession().profil?.role ?? '');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const champ = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  async function valider(e: FormEvent) {
    e.preventDefault();
    const categorie = f.categorie || sansCategorie;
    if (!categorie) return setErreur('Choisissez une catégorie.');
    if (f.nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    const prix = f.prix.trim() === '' ? 0 : Number(f.prix);
    if (!Number.isInteger(prix) || prix < 0) return setErreur('Le prix est un nombre entier de FCFA.');
    const achat = f.achat === '' ? null : Number(f.achat);
    if (achat !== null && (!Number.isInteger(achat) || achat < 0)) return setErreur('Le prix d’achat est un nombre entier de FCFA.');
    if (f.code && !/^[0-9]{8,14}$/.test(f.code.replace(/\s/g, ''))) return setErreur('Le code-barres fait 8 à 14 chiffres (ou laissez vide : un code sera créé).');
    if (f.reference && !/^[A-Za-z0-9._/-]{2,40}$/.test(f.reference.trim())) return setErreur('La référence interne : 2 à 40 lettres, chiffres, points, tirets.');
    if (photo && photo.size > 15 * 1024 * 1024) return setErreur('Photo trop lourde.');
    if (stockChange && (!Number.isInteger(Number(quantite)) || Number(quantite) < 0)) return setErreur('La quantité en stock est un nombre entier, 0 ou plus.');
    if (stockChange && motifStock.trim().length < 3) return setErreur('Indiquez pourquoi vous corrigez le stock (ex. erreur de saisie à l’arrivage).');
    setEnvoi(true); setErreur('');
    const { data: idProduit, error } = await supabase.rpc('enregistrer_produit', {
      p_id: produit?.id ?? null, p_categorie: categorie, p_nom: f.nom, p_marque: f.marque, p_variante: f.variante, p_code_barres: f.code, p_prix: prix,
      p_prix_achat: achat,
    });
    if (error) { setEnvoi(false); return setErreur(error.code === '23505' ? 'Ce code-barres existe déjà.' : messageErreur(error)); }
    // Détails : description, référence, fournisseur et photo (envoyée dans le dossier du produit).
    let chemin: string | null = null;
    try { if (photo) chemin = await envoyerPhoto(idProduit as string, photo); }
    catch (e) { setEnvoi(false); return setErreur('Photo non envoyée : ' + (e as Error).message); }
    const d = await supabase.rpc('detailler_produit', { p_produit: idProduit, p_description: f.description, p_reference: f.reference,
      p_fournisseur: f.fournisseur || null, p_photo: chemin });
    if (d.error) { setEnvoi(false); return setErreur(d.error.code === '23505' ? 'Cette référence interne est déjà utilisée.' : messageErreur(d.error)); }
    // Correction du stock dans ce lieu : la base calcule l'écart et le trace (motif, auteur, heure).
    if (stockChange && stockIci) {
      const st = await supabase.rpc('inventorier', { p_boutique: stockIci.lieu.id, p_lignes: [{ produit_id: idProduit, quantite_comptee: Number(quantite) }],
        p_motif: 'Correction du stock : ' + motifStock.trim() });
      if (st.error) { setEnvoi(false); await apres(); return setErreur('Produit enregistré, mais le stock n’a pas été corrigé : ' + messageErreur(st.error)); }
    }
    setEnvoi(false);
    await apres(); surCree?.(idProduit as string); fermer();
  }
  return (
    <form className="carte formulaire formulaire-produit" onSubmit={valider}>
      <h3>{produit ? 'Modifier le produit' : 'Nouveau produit'}</h3>
      <label className="champ"><span>Catégorie <span className="discret">(facultatif : « Sans catégorie » par défaut)</span></span>
        <ChoixCategorie categories={categories} valeur={f.categorie} onChange={(v) => setF((x) => ({ ...x, categorie: v }))} chemin={chemin} videLibelle="Sans catégorie" />
      </label>
      <label className="champ"><span>Nom <span className="requis">*</span></span><input {...champ('nom')} maxLength={120} placeholder="ex. Crème hydratante" /></label>
      {proches.length > 0 && (
        <div className="alerte alerte-attention petit" role="status">
          <strong>Déjà au catalogue sous un nom proche :</strong>
          <ul className="liste-proches">
            {proches.map((p) => (
              <li key={p.id}><span>{[p.nom, p.variante].filter(Boolean).join(' ')}</span>
                {surCree && <button type="button" className="bouton bouton-petit" onClick={() => { surCree(p.id); fermer(); }}>Utiliser celui-ci</button>}</li>
            ))}
          </ul>
          <span>Vérifiez avant de créer : un doublon se fusionne ensuite dans Paramètres › Doublons.</span>
        </div>
      )}
      <div className="grille-champs">
        <label className="champ"><span>Marque <span className="discret">(facultatif)</span></span><input {...champ('marque')} maxLength={60} /></label>
        <label className="champ"><span>Variante <span className="discret">(teinte, contenance)</span></span><input {...champ('variante')} maxLength={60} placeholder="ex. 250 ml" /></label>
      </div>
      <div className="grille-champs">
        {saisitAchat && <label className="champ"><span>Prix d’achat (FCFA) <span className="discret">(facultatif, modifiable plus tard)</span></span><input {...champ('achat')} type="number" inputMode="numeric" min={0} /></label>}
        <label className="champ"><span>Prix de vente (FCFA) <span className="discret">{fixePrix ? '(facultatif)' : '(fixé par la direction)'}</span></span><input {...champ('prix')} type="number" inputMode="numeric" min={0} placeholder="À renseigner" disabled={!fixePrix} /></label>
      </div>
      {stockIci && (
        <div className="grille-champs">
          <label className="champ"><span>Stock à {stockIci.lieu.nom} <span className="discret">(actuellement {stockIci.quantite})</span></span>
            <input type="number" inputMode="numeric" min={0} value={quantite} onChange={(e) => setQuantite(e.target.value)} /></label>
          {stockChange && <label className="champ"><span>Motif de la correction <span className="requis">*</span></span>
            <input value={motifStock} onChange={(e) => setMotifStock(e.target.value)} maxLength={140} placeholder="ex. Erreur de quantité à l’arrivage" /></label>}
        </div>
      )}
      <div className="grille-champs">
        <label className="champ"><span>Code-barres <span className="discret">(facultatif)</span></span><input {...champ('code')} inputMode="numeric" maxLength={14} /></label>
        <label className="champ"><span>Référence interne (SKU)</span><input {...champ('reference')} maxLength={40} placeholder="ex. NIV-CR-50" /></label>
      </div>
      <label className="champ"><span>Fournisseur habituel</span>
        <select {...champ('fournisseur')}>
          <option value="">Aucun</option>
          {(fournisseurs ?? []).filter((x) => x.actif || x.id === f.fournisseur).map((x) => <option key={x.id} value={x.id}>{x.nom}</option>)}
        </select>
      </label>
      <label className="champ"><span>Description</span><textarea {...champ('description')} maxLength={1000} rows={3} placeholder="Composition, conseils d’utilisation…" /></label>
      <label className="champ"><span>Photo {produit?.photo_url ? <span className="discret">(remplace l’actuelle)</span> : <span className="discret">(facultatif)</span>}</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} /></label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="rangee-actions">
        <button className="bouton bouton-principal" disabled={envoi}>{envoi ? 'Enregistrement…' : produit ? 'Enregistrer' : 'Créer le produit'}</button>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
      </div>
    </form>
  );
}

/** Fiche d'un produit dans ce lieu : prix, valeurs, durée en stock, péremption, ventes. */
function FicheProduit({ produit, lieu, quantite, seuil, chemin, peutModifier, peutRetirer, fermer, modifier, retire, ici, voitMarges, peutBloquerIci, peutBloquerPartout, apresBlocage, etiquettes, pack }: {
  produit: Produit; lieu: Lieu; quantite: number; seuil: number; chemin: (id: string) => string;
  peutModifier: boolean; peutRetirer: boolean; fermer: () => void; modifier: () => void; retire: () => Promise<void>;
  ici?: Ici; voitMarges: boolean; peutBloquerIci: boolean; peutBloquerPartout: boolean; apresBlocage: () => Promise<void>; etiquettes?: () => void; pack?: ReactNode;
}) {
  const [blocage, setBlocage] = useState<null | 'ici' | 'partout'>(null);
  const [editionMin, setEditionMin] = useState(false);
  const [minActuel, setMinActuel] = useState<number | null>(produit.prix_minimum ?? null);
  const [minimum, setMinimum] = useState(String(produit.prix_minimum ?? ''));
  async function enregistrerMinimum() {
    setErreur('');
    const n = minimum.trim() === '' ? null : Math.floor(Number(minimum));
    const { error } = await supabase.rpc('definir_prix_minimum', { p_produit: produit.id, p_minimum: n });
    if (error) return setErreur(messageErreur(error));
    setMinActuel(n || null); setEditionMin(false); await apresBlocage();
  }
  const [motifBlocage, setMotifBlocage] = useState('');
  const [bloque, setBloque] = useState(ici?.vente_bloquee ?? false);
  const [motifActuel, setMotifActuel] = useState(ici?.motif_blocage ?? null);
  async function changerBlocage(portee: 'ici' | 'partout', etat: boolean) {
    setErreur('');
    const { error } = await supabase.rpc('bloquer_vente', { p_produit: produit.id, p_boutique: portee === 'ici' ? lieu.id : null, p_bloque: etat, p_motif: etat ? motifBlocage.trim() : null });
    if (error) return setErreur(messageErreur(error));
    setBloque(etat); setMotifActuel(etat ? motifBlocage.trim() : null); setBlocage(null); setMotifBlocage('');
    await apresBlocage();
  }
  const [info, setInfo] = useState<{ premiere: string | null; peremption: string | null; vendus: number; entrees: number } | null>(null);
  const [confirmer, setConfirmer] = useState(false);
  const [erreur, setErreur] = useState('');
  useEffect(() => {
    void supabase.from('mouvements_stock').select('type, quantite, cree_le, peremption')
      .eq('boutique_id', lieu.id).eq('produit_id', produit.id).order('cree_le').limit(2000)
      .then(({ data }) => {
        const l = (data ?? []) as { type: string; quantite: number; cree_le: string; peremption: string | null }[];
        const aujourdhui = new Date().toISOString().slice(0, 10);
        const entrees = l.filter((m) => m.quantite > 0);
        const peremptions = l.map((m) => m.peremption).filter((d): d is string => !!d).sort();
        setInfo({
          premiere: entrees[0]?.cree_le ?? null,
          peremption: peremptions.find((d) => d >= aujourdhui) ?? peremptions[peremptions.length - 1] ?? null,
          vendus: -l.filter((m) => m.type === 'vente').reduce((s2, m) => s2 + m.quantite, 0),
          entrees: entrees.reduce((s2, m) => s2 + m.quantite, 0),
        });
      });
  }, [lieu.id, produit.id]);

  async function retirer() {
    const { error } = await supabase.rpc('retirer_produit', { p_produit: produit.id });
    if (error) return setErreur(messageErreur(error));
    await retire();
  }
  const jours = info?.premiere ? Math.floor((Date.now() - new Date(info.premiere).getTime()) / 86400000) : null;
  const perime = info?.peremption && info.peremption < new Date().toISOString().slice(0, 10);
  const bientot = info?.peremption && !perime && (new Date(info.peremption).getTime() - Date.now()) < 30 * 86400000;
  const prixIci = ici?.prix ?? produit.prix_vente;
  const marge = margeDe(prixIci, produit.prix_achat);
  const margeNormale = ici?.en_promo ? margeDe(ici.prix_normal, produit.prix_achat) : null;
  const { fournisseurs } = useFournisseurs();
  const fournisseur = fournisseurs?.find((x) => x.id === produit.fournisseur_id);

  return (
    <div className="voile" onClick={fermer}>
      <div className="feuille fiche-produit" role="dialog" aria-label={'Fiche de ' + nomProduit(produit)} onClick={(e) => e.stopPropagation()}>
        <div className="chat-liste-tete">
          <div className="pile-serree" style={{ gap: 2, minWidth: 0 }}>
            <strong className="fiche-titre">{nomProduit(produit)}</strong>
            <span className="discret petit">{[produit.marque, chemin(produit.categorie_id), produit.code_barres].filter(Boolean).join(' · ')}</span>
          </div>
          <button className="bouton-icone" aria-label="Fermer" onClick={fermer}><Icone nom="fermer" taille={20} /></button>
        </div>
        <div className="fiche-entete">
          <PhotoProduit chemin={produit.photo_url} nom={nomProduit(produit)} taille={96} />
          <div className="pile-serree" style={{ gap: 4, minWidth: 0 }}>
            {produit.reference && <span className="petit">Réf. <strong>{produit.reference}</strong></span>}
            {fournisseur && <span className="petit">Fournisseur : <strong>{fournisseur.nom}</strong></span>}
            {produit.description && <p className="discret petit" style={{ margin: 0 }}>{produit.description}</p>}
          </div>
        </div>
        <dl className="fiche-grille">
          <div><dt>En stock ici</dt><dd className={quantite <= seuil && seuil > 0 ? 'attention' : ''}>{quantite}</dd></div>
          <div><dt>Seuil critique</dt><dd>{seuil || '·'}</dd></div>
          {voitMarges && <div><dt>Prix d’achat</dt><dd><PrixAchat produit={produit} apres={apresBlocage} /></dd></div>}
          <div><dt>Prix de vente ici</dt><dd>{fcfa(prixIci)} F{ici?.en_promo ? <small className="discret"> (promotion, au lieu de {fcfa(ici.prix_normal)} F)</small> : null}</dd></div>
          {voitMarges && <div><dt>Marge par unité</dt><dd className={marge && marge.taux < 0 ? 'attention' : marge && marge.taux < SEUIL_MARGE_FAIBLE ? 'attention-douce' : ''}>
            {marge ? `${fcfa(marge.montant)} F · ${pct(marge.taux)} %` : 'Prix d’achat à renseigner'}
            {margeNormale && <small className="discret"> (hors promotion : {fcfa(margeNormale.montant)} F · {pct(margeNormale.taux)} %)</small>}</dd></div>}
          {voitMarges && <div><dt>Valeur d’achat du stock</dt><dd>{produit.prix_achat != null ? fcfa(Math.max(0, quantite) * produit.prix_achat) + ' F' : '·'}</dd></div>}
          <div><dt>Valeur de vente du stock</dt><dd>{fcfa(Math.max(0, quantite) * prixIci)} F</dd></div>
          {voitMarges && marge && <div><dt>Marge du stock</dt><dd>{fcfa(Math.max(0, quantite) * marge.montant)} F</dd></div>}
          {(voitMarges || peutBloquerPartout) && <div><dt>Prix minimal de vente</dt><dd>
            {editionMin ? (
              <span className="caisse-remise-saisie">
                <input type="number" inputMode="numeric" min={0} max={produit.prix_vente} value={minimum} onChange={(e) => setMinimum(e.target.value)} aria-label="Prix minimal" autoFocus />
                <button className="bouton bouton-petit bouton-principal" onClick={() => void enregistrerMinimum()}>OK</button>
              </span>
            ) : <>{minActuel ? fcfa(minActuel) + ' F' : 'Aucun'}{peutBloquerPartout && <button className="outil-rond" title="Fixer le prix minimal" aria-label="Fixer le prix minimal" onClick={() => setEditionMin(true)}><Icone nom="crayon" taille={14} /></button>}</>}
          </dd></div>}
          <div><dt>Durée en stock</dt><dd>{jours === null ? (info ? 'Jamais entré' : '…') : jours === 0 ? 'Entré aujourd’hui' : `${jours} jour${jours > 1 ? 's' : ''}`}</dd></div>
          <div><dt>Date de péremption</dt><dd className={perime ? 'attention' : bientot ? 'attention-douce' : ''}>
            {info?.peremption ? new Date(info.peremption).toLocaleDateString('fr-FR') + (perime ? ' (dépassée)' : bientot ? ' (bientôt)' : '') : info ? 'Non renseignée' : '…'}</dd></div>
          <div><dt>Entrés / vendus ici</dt><dd>{info ? `${info.entrees} / ${info.vendus}` : '…'}</dd></div>
        </dl>
        {pack}
        {bloque && <p className="alerte alerte-erreur" role="status"><Icone nom="cadenas" taille={16} /> Indisponible à la vente{motifActuel ? ` : ${motifActuel}` : ''}. La caisse refuse ce produit.</p>}
        {(peutBloquerIci || peutBloquerPartout) && (blocage ? (
          <div className="formulaire carte-blocage">
            <label className="champ"><span>Pourquoi le retirer de la vente {blocage === 'ici' ? `à ${lieu.nom}` : 'dans tous les lieux'} ?</span>
              <input value={motifBlocage} onChange={(e) => setMotifBlocage(e.target.value)} maxLength={200} placeholder="ex. Lot rappelé, prix à revoir, produit abîmé" autoFocus /></label>
            <div className="rangee-actions">
              <button className="bouton bouton-danger" disabled={motifBlocage.trim().length < 3} onClick={() => void changerBlocage(blocage, true)}>Retirer de la vente</button>
              <button className="bouton" onClick={() => setBlocage(null)}>Annuler</button>
            </div>
          </div>
        ) : (
          <div className="rangee-actions">
            {bloque ? (
              <>
                {peutBloquerIci && <button className="bouton" onClick={() => void changerBlocage('ici', false)}>Remettre en vente ici</button>}
                {peutBloquerPartout && <button className="bouton" onClick={() => void changerBlocage('partout', false)}>Remettre en vente partout</button>}
              </>
            ) : (
              <>
                {peutBloquerIci && <button className="bouton" onClick={() => setBlocage('ici')}><Icone nom="cadenas" taille={18} /> Retirer de la vente ici</button>}
                {peutBloquerPartout && <button className="bouton" onClick={() => setBlocage('partout')}><Icone nom="cadenas" taille={18} /> Retirer de la vente partout</button>}
              </>
            )}
          </div>
        ))}
        {voitMarges && <details className="historique-repli"><summary className="fiche-sous-titre">Historique des prix</summary><HistoriquePrix produit={produit.id} /></details>}
        <details className="historique-repli"><summary className="fiche-sous-titre">Historique complet du produit</summary><HistoriqueProduit produit={produit.id} lieu={lieu.id} /></details>
        <h4 className="fiche-sous-titre">Lots ici</h4>
        <LotsProduit lieu={lieu.id} produit={produit.id} />
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        {(peutModifier || peutRetirer || etiquettes) && (
          <div className="rangee-actions">
            {etiquettes && !confirmer && <button className="bouton" onClick={etiquettes}><Icone nom="facture" taille={18} /> Étiquettes</button>}
            {peutModifier && !confirmer && <button className="bouton-icone bouton-icone-action" onClick={modifier} title="Modifier le produit" aria-label="Modifier le produit"><Icone nom="crayon" taille={20} /></button>}
            {peutRetirer && !confirmer && <button className="bouton-icone bouton-icone-action bouton-icone-danger" onClick={() => setConfirmer(true)} title="Supprimer le produit" aria-label="Supprimer le produit"><Icone nom="corbeille" taille={20} /></button>}
            {confirmer && (
              <span className="confirmation-ligne">
                <span className="petit">Retirer ce produit du catalogue ? Son historique reste.</span>
                <button className="bouton bouton-danger" onClick={retirer}>Oui, retirer</button>
                <button className="bouton" onClick={() => setConfirmer(false)}>Non</button>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---- Historique des prix d'un produit (direction, gérante, comptable, stock) ---------------
const CHAMP_PRIX: Record<string, string> = { prix_vente: 'Prix de vente', prix_achat: 'Prix d’achat', prix_minimum: 'Prix minimal', prix_promo: 'Prix promotionnel' };
function HistoriquePrix({ produit }: { produit: string }) {
  const [liste, setListe] = useState<{ id: number; champ: string; ancien: number | null; nouveau: number | null; le: string; auteur: { nom_complet: string } | null; boutique: { nom: string } | null }[] | null>(null);
  useEffect(() => {
    void supabase.from('historique_prix').select('id, champ, ancien, nouveau, le, auteur:profils(nom_complet), boutique:boutiques(nom)')
      .eq('produit_id', produit).order('le', { ascending: false }).limit(200)
      .then(({ data }) => setListe((data ?? []) as unknown as NonNullable<typeof liste>));
  }, [produit]);
  if (!liste) return <p className="discret" aria-busy="true">Chargement…</p>;
  if (!liste.length) return <p className="discret petit">Aucun changement de prix enregistré depuis la mise en place de l’historique.</p>;
  const f = (n: number | null) => (n == null ? 'aucun' : fcfa(n) + ' F');
  return (
    <ul className="liste-simple historique-produit">
      {liste.map((h) => (
        <li key={h.id}>
          <span>{CHAMP_PRIX[h.champ] ?? h.champ}{h.boutique ? ` (${h.boutique.nom})` : ''} : {f(h.ancien)} → <strong>{f(h.nouveau)}</strong>
            <span className="discret petit"> · {new Date(h.le).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}{h.auteur ? ` · ${h.auteur.nom_complet}` : ''}</span></span>
        </li>
      ))}
    </ul>
  );
}


// ---- Prix d'achat : la directrice et l'assistante le renseignent à tout moment ----------
function PrixAchat({ produit, apres }: { produit: Produit; apres: () => Promise<void> }) {
  const { profil } = useSession();
  const [edition, setEdition] = useState(false);
  const [valeur, setValeur] = useState(produit.prix_achat != null ? String(produit.prix_achat) : '');
  const [actuel, setActuel] = useState(produit.prix_achat ?? null);
  const [erreur, setErreur] = useState('');
  const peut = profil?.role === 'super_admin' && !produit.est_pack;
  async function enregistrer() {
    const n = valeur.trim() === '' ? null : Number(valeur.replace(/[^0-9]/g, ''));
    setErreur('');
    const { error } = await supabase.rpc('definir_prix_achat', { p_produit: produit.id, p_prix: n });
    if (error) return setErreur(messageErreur(error));
    setActuel(n); setEdition(false); await apres();
  }
  if (edition) return (
    <span className="rangee-actions" style={{ flexWrap: 'wrap' }}>
      <input className="champ-quantite" inputMode="numeric" value={valeur} onChange={(e) => setValeur(e.target.value)} placeholder="Prix d’achat" aria-label="Prix d’achat" autoFocus />
      <button className="bouton bouton-petit bouton-principal" onClick={() => void enregistrer()}>Enregistrer</button>
      <button className="bouton bouton-petit" onClick={() => setEdition(false)}>Annuler</button>
      {erreur && <span className="alerte alerte-erreur">{erreur}</span>}
    </span>
  );
  return (
    <span>{actuel != null ? fcfa(actuel) + ' F' : 'Non renseigné'}
      {peut && <> · <button type="button" className="lien-discret" onClick={() => setEdition(true)}>{actuel != null ? 'Modifier' : 'Renseigner'}</button></>}</span>
  );
}

function RenseignerPrixAchat({ produits, qte, fermer, apres }: { produits: Produit[]; qte: (id: string) => number; fermer: () => void; apres: () => Promise<void> }) {
  const [valeurs, setValeurs] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [etat, setEtat] = useState('');
  const [occupe, setOccupe] = useState(false);
  const visibles = produits.filter((p) => !q.trim() || [p.nom, p.marque, p.variante, p.code_barres].join(' ').toLowerCase().includes(q.trim().toLowerCase())).slice(0, 200);
  const remplis = Object.entries(valeurs).filter(([, v]) => v.trim() !== '');
  async function enregistrer() {
    setOccupe(true); setEtat('');
    let ok = 0; const erreurs: string[] = [];
    for (const [id, v] of remplis) {
      const { error } = await supabase.rpc('definir_prix_achat', { p_produit: id, p_prix: Number(v.replace(/[^0-9]/g, '')) });
      if (error) erreurs.push(messageErreur(error)); else ok++;
    }
    setOccupe(false);
    await apres();
    if (erreurs.length) setEtat(`${ok} enregistré(s), ${erreurs.length} erreur(s) : ${erreurs[0]}`);
    else fermer();
  }
  return (
    <Fenetre titre="Renseigner les prix d’achat" sousTitre={`${produits.length} produit${produits.length > 1 ? 's' : ''} sans prix d’achat · ceux en stock d’abord`} icone="argent" fermer={fermer} large
      pied={<>{etat && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{etat}</p>}<div className="rangee-actions"><button className="bouton" onClick={fermer}>Fermer</button>
        <button className="bouton bouton-principal" disabled={occupe || !remplis.length} onClick={() => void enregistrer()}>Enregistrer {remplis.length || ''}</button></div></>}>
      <div className="pile-serree">
        <p className="discret petit">Le prix d’achat reste confidentiel : il sert aux marges et à la valeur du stock. Seules la directrice et l’assistante le saisissent.</p>
        <label className="champ"><span>Rechercher</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, marque ou code-barres" /></label>
        <ul className="liste">{visibles.map((p) => (
          <li key={p.id} className="ligne-reglage"><div className="ligne">
            <div className="ligne-principal"><span className="ligne-titre">{p.nom}{p.variante && <span className="discret"> · {p.variante}</span>}</span>
              <span className="discret petit">{[p.marque, `vendu ${fcfa(p.prix_vente)} F`, `${qte(p.id)} en stock`].filter(Boolean).join(' · ')}</span></div>
            <input className="champ-quantite" inputMode="numeric" style={{ width: 120 }} placeholder="Prix d’achat" aria-label={`Prix d’achat de ${p.nom}`}
              value={valeurs[p.id] ?? ''} onChange={(e) => setValeurs((v) => ({ ...v, [p.id]: e.target.value }))} />
          </div></li>
        ))}</ul>
      </div>
    </Fenetre>
  );
}
