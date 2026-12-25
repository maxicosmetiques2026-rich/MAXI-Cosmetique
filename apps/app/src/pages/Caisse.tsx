import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { lireMontant } from '../Module';
import { rolesDansBoutique } from '../navigation';
import { pdfTexte, telecharger, type LignePdf } from '../pdf';
import { FenetreRecu, type DonneesRecu } from '../Recu';
import { memeCode } from '../etiquettes';
import { useReglages } from '../reglages';
import { avoirsEnAttente, engagementsEnAttente, erreurReseau, garderCopie, lireCopie, mettreEnFile } from '../fileVentes';
import { useEnseignes } from '../lieux';
import { estOuverteMaintenant, lireHoraires } from '../horaires';
import { bip, codeScanne, ScanCamera, useDouchette } from '../Scanner';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';
import { CHAMPS_CATEGORIE, categoriesDeLEnseigne } from '../categories';
import { ChoixClient, lireCopieClients, nomClient, type Client, type Situation } from './Clients';
import { confirmer } from '../Confirmation';
import { toutLire } from '../lectureEntiere';

// Caisse rapide : on ouvre la caisse avec un fond, on scanne ou on touche les articles,
// on encaisse en espèces, TMoney, Flooz, carte ou un mélange, la monnaie est calculée,
// le ticket sort aussitôt. Les paniers peuvent attendre, la caisse se clôture le soir.

interface Article {
  produit_id: string; nom: string; marque: string | null; variante: string | null; code_barres: string | null;
  categorie_id: string; prix: number; prix_normal: number; en_promo: boolean; quantite: number;
  vente_bloquee?: boolean; motif_blocage?: string | null; prix_minimum?: number | null; est_pack?: boolean;
}
interface Categorie { id: string; nom: string; parent_id: string | null; enseigne_id?: string | null }
interface LignePanier { pid: string; nom: string; prix: number; qte: number; remise: number; stock: number; minimum?: number | null }
interface PanierAttente { id: string; nom: string; cree_le: string; lignes: LignePanier[]; remise: RemisePanier; client: string; telephone: string; fiche?: ClientCaisse | null }
interface ClientCaisse { c: Client; s: Situation | null }
interface RemisePanier { mode: 'pct' | 'montant'; valeur: string }
interface EtatCaisse {
  ouverte: boolean; session?: string; ouverte_le?: string; ouverte_par_nom?: string; fond?: number;
  nb_ventes?: number; total?: number; especes?: number; tmoney?: number; flooz?: number; mobile_autre?: number; carte?: number;
  remises?: number; entrees?: number; retraits?: number; depenses?: number; especes_attendues?: number;
}
interface Cloture {
  id: string; cloturee_le: string; cloturee_par: string; nb_ventes: number; especes_attendues: number; especes_comptees: number;
  ecart_especes: number; mobile_attendu: number; commentaire: string | null; session_id: string | null; fond_initial: number;
  ventes_especes: number; entrees: number; sorties: number; tmoney_attendu: number; flooz_attendu: number; carte_attendue: number;
  total_ventes: number; annulee_le: string | null; motif_annulation: string | null;
}

const fcfa = (n: number | undefined | null) => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n ?? 0)));
const heure = (d?: string) => (d ? new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
const dateHeure = (d: string) => new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const nomArticle = (a: Pick<Article, 'nom' | 'variante'>) => [a.nom, a.variante].filter(Boolean).join(' ');
/** Filtre « Packs » de la caisse. */
const PACKS = '__packs';

// Le panier occupe exactement la place qui reste sous lui dans l'écran : le bouton
// « Encaisser » est donc toujours visible, sans faire défiler la page (zoom compris).
function useHauteurRestante() {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!el) return;
    const maj = () => {
      if (innerWidth <= 900) { el.style.removeProperty('max-height'); return; }
      const zoom = Number(getComputedStyle(document.documentElement).getPropertyValue('--zoom')) || 1;
      const haut = Math.max(0, el.getBoundingClientRect().top);
      el.style.setProperty('max-height', `${Math.max(320, Math.floor((innerHeight - haut - 16) / zoom))}px`, 'important');
    };
    maj();
    addEventListener('resize', maj);
    addEventListener('scroll', maj, { passive: true, capture: true });
    const ro = new ResizeObserver(maj); ro.observe(document.body);
    return () => { removeEventListener('resize', maj); removeEventListener('scroll', maj, { capture: true }); ro.disconnect(); };
  }, [el]);
  return setEl;
}

export function Caisse({ lieu }: { lieu: Lieu }) {
  const refPanier = useHauteurRestante();
  const { profil, affectations } = useSession();
  const roles = profil ? rolesDansBoutique(profil, affectations, lieu.id) : [];
  const gerante = roles.some((r) => r === 'gerant' || r === 'super_admin' || r === 'responsable_enseigne');

  const [etat, setEtat] = useState<EtatCaisse | null>(null);
  const [articles, setArticles] = useState<Article[] | null>(null);
  const [categories, setCategories] = useState<Categorie[]>([]);
  const [erreurChargement, setErreurChargement] = useState('');
  const [panier, setPanier] = useState<LignePanier[]>([]);
  const [remise, setRemise] = useState<RemisePanier>({ mode: 'pct', valeur: '' });
  const [client, setClient] = useState('');
  const [fiche, setFiche] = useState<ClientCaisse | null>(null);
  // Fidélité : points appliqués d'un clic quand la remise atteint le seuil des Paramètres.
  const [pointsAppliques, setPointsAppliques] = useState(0);
  const [seuilFidelite, setSeuilFidelite] = useState(100);
  useEffect(() => {
    void supabase.from('parametres').select('valeur').eq('cle', 'fidelite_seuil_remise').maybeSingle()
      .then(({ data }) => { const n = Number(data?.valeur); if (Number.isFinite(n) && n >= 0) setSeuilFidelite(n); });
  }, []);
  useEffect(() => { setPointsAppliques(0); }, [fiche?.c.id]);
  const [telephone, setTelephone] = useState('');
  const [recherche, setRecherche] = useState('');
  const [categorie, setCategorie] = useState('');
  // Par défaut la caisse ne montre que ce qui est en stock ; « Tous » montre aussi les ruptures.
  const [toutVoir, setToutVoir] = useState(false);
  const [message, setMessage] = useState<{ texte: string; erreur?: boolean } | null>(null);
  const [fenetre, setFenetre] = useState<null | 'paiement' | 'scan' | 'attente' | 'mouvement' | 'cloture' | 'clotures'>(null);
  const [recu, setRecu] = useState<string | null>(null);
  const [recuLocal, setRecuLocal] = useState<DonneesRecu | undefined>(undefined);
  const [horsLigne, setHorsLigne] = useState(!navigator.onLine);
  const enseignes = useEnseignes();
  const nomEnseigne = enseignes?.find((x) => x.id === lieu.enseigne_id)?.nom ?? 'MAXI Cosmétique';
  const [remiseLigne, setRemiseLigne] = useState<string | null>(null);
  // Prix négocié sur une ligne : il devient une remise ; il peut aussi devenir le prix par défaut du produit.
  const [prixLigne, setPrixLigne] = useState<{ pid: string; valeur: string; defaut: boolean } | null>(null);
  // Seule la direction fixe un prix de vente (la gérante applique une remise dans la limite des Paramètres).
  const peutPrixDefaut = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';
  const nbPacks = (articles ?? []).filter((a) => a.est_pack).length;
  // Composition des packs du panier : leurs articles s'affichent sous la ligne.
  const [compositions, setCompositions] = useState<Record<string, { composant_id: string; quantite: number }[]>>({});
  const packsPanier = panier.filter((l) => articles?.find((a) => a.produit_id === l.pid)?.est_pack && !compositions[l.pid]).map((l) => l.pid).join(',');
  useEffect(() => {
    if (!packsPanier) return;
    void supabase.from('composants_pack').select('pack_id, composant_id, quantite').in('pack_id', packsPanier.split(',')).then(({ data }) => {
      const m: Record<string, { composant_id: string; quantite: number }[]> = {};
      for (const c of (data ?? []) as { pack_id: string; composant_id: string; quantite: number }[]) (m[c.pack_id] ??= []).push({ composant_id: c.composant_id, quantite: c.quantite });
      setCompositions((x) => ({ ...x, ...m }));
    });
  }, [packsPanier]);
  // Venue du tableau de bord (« Vendre » sur un pack) : le pack est mis dans le panier.
  const packDemande = useRef(new URLSearchParams(location.search).get('pack'));
  useEffect(() => {
    if (!articles || !packDemande.current) return;
    const a = articles.find((x) => x.produit_id === packDemande.current);
    packDemande.current = null;
    history.replaceState(null, '', location.pathname);
    if (a) { ajouter(a); dire(`${nomArticle(a)} ajouté au panier.`); }
  }, [articles]); // eslint-disable-line react-hooks/exhaustive-deps
  async function appliquerPrix(l: LignePanier) {
    if (!prixLigne) return;
    const n = lireMontant(prixLigne.valeur);
    if (!prixLigne.valeur.trim() || n <= 0) { setPrixLigne(null); return; }
    if (prixLigne.defaut) {
      const { error } = await supabase.rpc('definir_prix_vente', { p_produit: l.pid, p_prix: n });
      if (error) { dire(messageErreur(error), true); return; }
      setPanier((p) => p.map((x) => (x.pid === l.pid ? { ...x, prix: n, remise: 0 } : x)));
      dire(`Nouveau prix de ${l.nom} : ${fcfa(n)} F (pour toutes les prochaines ventes).`);
      void chargerArticles();
    } else {
      if (n > l.prix) { dire('Pour un prix plus élevé que le prix affiché, cochez « prix par défaut ».', true); return; }
      setPanier((p) => p.map((x) => (x.pid === l.pid ? { ...x, remise: (x.prix - n) * x.qte } : x)));
    }
    setPrixLigne(null);
  }
  const champRecherche = useRef<HTMLInputElement>(null);

  const cleAttente = `maxi-paniers-attente-${lieu.id}`;
  const [attente, setAttente] = useState<PanierAttente[]>(() => {
    try { return JSON.parse(localStorage.getItem(cleAttente) ?? '[]') as PanierAttente[]; } catch { return []; }
  });
  const sauverAttente = (liste: PanierAttente[]) => {
    setAttente(liste);
    try { localStorage.setItem(cleAttente, JSON.stringify(liste)); } catch { /* stockage indisponible */ }
  };

  const chargerEtat = useCallback(async () => {
    const { data, error } = await supabase.rpc('etat_caisse', { p_boutique: lieu.id });
    if (error) {
      // Sans réseau : on reprend le dernier état connu de la caisse.
      const copie = erreurReseau(error) ? lireCopie<EtatCaisse>(lieu.id + '-etat') : null;
      if (copie) { setEtat(copie.donnees); setHorsLigne(true); return; }
      setErreurChargement(messageErreur(error)); return;
    }
    setEtat(data as EtatCaisse); setHorsLigne(false);
    garderCopie(lieu.id + '-etat', data);
  }, [lieu.id]);
  const chargerArticles = useCallback(async () => {
    const [c, k] = await Promise.all([
      toutLire((de, a) => supabase.rpc('catalogue_boutique', { p_boutique: lieu.id }).order('nom').order('produit_id').range(de, a)),
      supabase.from('categories').select(CHAMPS_CATEGORIE).eq('actif', true).order('ordre').order('nom'),
    ]);
    if (c.error) {
      const copie = erreurReseau(c.error) ? lireCopie<{ articles: Article[]; categories: Categorie[] }>(lieu.id + '-articles') : null;
      if (copie) { setArticles(copie.donnees.articles); setCategories(copie.donnees.categories); setHorsLigne(true); return; }
      setErreurChargement(messageErreur(c.error)); return;
    }
    // Caisse du Bazar : seulement ses catégories et ses articles (pas ceux de MAXI Cosmétique), et inversement.
    // Un article d'une catégorie commune (« Sans catégorie ») n'apparaît que s'il a du stock ici.
    const toutes = (k.data as Categorie[]) ?? [];
    const cats = categoriesDeLEnseigne(toutes, lieu.enseigne_id);
    const autres = new Set(toutes.filter((x) => !cats.includes(x)).map((x) => x.id));
    const communes = new Set(cats.filter((x) => !x.enseigne_id).map((x) => x.id));
    const arts = ((c.data as Article[]) ?? []).filter((a) => !autres.has(a.categorie_id)
      && !(lieu.enseigne_id && communes.has(a.categorie_id) && !a.est_pack && a.quantite <= 0));
    setArticles(arts);
    setCategories(cats);
    garderCopie(lieu.id + '-articles', { articles: arts, categories: cats });
  }, [lieu.id, lieu.enseigne_id]);
  useEffect(() => { void chargerEtat(); void chargerArticles(); }, [chargerEtat, chargerArticles]);
  // Copie des clients (soldes, points, avoirs) pour vendre à crédit sans réseau.
  useEffect(() => {
    if (!navigator.onLine) return;
    void supabase.rpc('copie_clients_caisse', { p_boutique: lieu.id }).then(({ data, error }) => { if (!error && data) garderCopie(lieu.id + '-clients', data); });
  }, [lieu.id, recu]);

  const dire = (texte: string, erreur = false) => { setMessage({ texte, erreur }); if (!erreur) setTimeout(() => setMessage((m) => (m?.texte === texte ? null : m)), 2500); };

  // ---- Panier ----------------------------------------------------------------
  const ajouter = useCallback((a: Article, n = 1) => {
    if (a.vente_bloquee) { dire(`${nomArticle(a)} n’est pas disponible à la vente${a.motif_blocage ? ` : ${a.motif_blocage}` : ''}.`, true); return; }
    setPanier((p) => {
      const l = p.find((x) => x.pid === a.produit_id);
      const deja = l?.qte ?? 0;
      if (deja + n > a.quantite) {
        dire(a.quantite <= 0 ? `${nomArticle(a)} : rupture de stock.` : `${nomArticle(a)} : il n’en reste que ${a.quantite}.`, true);
        return p;
      }
      if (l) return p.map((x) => (x.pid === a.produit_id ? { ...x, qte: x.qte + n } : x));
      return [...p, { pid: a.produit_id, nom: nomArticle(a), prix: a.prix, qte: n, remise: 0, stock: a.quantite, minimum: a.prix_minimum ?? null }];
    });
  }, []);
  const parCode = useCallback((code: string) => {
    code = codeScanne(code);
    const a = articles?.find((x) => memeCode(code, x.code_barres));
    if (!a) { dire(`Code ${code} inconnu dans cette boutique. Cherchez le produit par son nom.`, true); return; }
    bip(); ajouter(a); dire(`${nomArticle(a)} ajouté.`);
  }, [articles, ajouter]);
  useDouchette(parCode, !!etat?.ouverte && fenetre === null);

  const changerQte = (pid: string, qte: number) => setPanier((p) => p.flatMap((x) => {
    if (x.pid !== pid) return [x];
    if (qte <= 0) return [];
    if (qte > x.stock) { dire(`Il n’en reste que ${x.stock} en stock.`, true); return [x]; }
    return [{ ...x, qte, remise: Math.min(x.remise, x.prix * qte) }];
  }));
  const vider = () => { setPanier([]); setRemise({ mode: 'pct', valeur: '' }); setClient(''); setTelephone(''); setFiche(null); setPointsAppliques(0); };

  const sousTotal = panier.reduce((s, l) => s + l.prix * l.qte, 0);
  const remisesLignes = panier.reduce((s, l) => s + l.remise, 0);
  const base = sousTotal - remisesLignes;
  const v = lireMontant(remise.valeur);
  const remisePanier = Math.min(base, remise.mode === 'pct' ? Math.round((base * Math.min(100, v)) / 100) : v);
  const total = base - remisePanier;
  const unites = panier.reduce((s, l) => s + l.qte, 0);

  // ---- Catalogue filtré ---------------------------------------------------------
  const parents = categories.filter((c) => !c.parent_id);
  const racine = (id: string): string => { const c = categories.find((x) => x.id === id); return c?.parent_id ? racine(c.parent_id) : id; };
  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return (articles ?? []).filter((a) => (toutVoir || q || (a.quantite > 0 && !a.vente_bloquee))
      && (!categorie || (categorie === PACKS ? !!a.est_pack : racine(a.categorie_id) === categorie))
      && (!q || [a.nom, a.marque, a.variante, a.code_barres].some((x) => x?.toLowerCase().includes(q))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [articles, recherche, categorie, categories, toutVoir]);

  function validerRecherche(e: FormEvent) {
    e.preventDefault();
    const q = recherche.trim();
    if (!q) return;
    const exact = articles?.find((a) => memeCode(codeScanne(q), a.code_barres));
    if (exact) { parCode(q); setRecherche(''); return; }
    if (visibles.length === 1) { ajouter(visibles[0]); setRecherche(''); return; }
    dire(visibles.length ? 'Plusieurs produits correspondent : touchez le bon.' : 'Aucun produit ne correspond.', !visibles.length);
  }

  function mettreEnAttente() {
    if (!panier.length) return;
    const nom = (fiche ? nomClient(fiche.c) : client.trim()) || `Panier ${attente.length + 1}`;
    sauverAttente([...attente, { id: crypto.randomUUID(), nom, cree_le: new Date().toISOString(), lignes: panier, remise, client, telephone, fiche }]);
    vider(); dire(`« ${nom} » mis en attente.`);
  }
  function reprendre(p: PanierAttente) {
    if (panier.length) { dire('Encaissez ou mettez en attente le panier en cours avant d’en reprendre un autre.', true); return; }
    setPanier(p.lignes); setRemise(p.remise); setClient(p.client); setTelephone(p.telephone); setFiche(p.fiche ?? null);
    sauverAttente(attente.filter((x) => x.id !== p.id)); setFenetre(null);
  }

  // ---- Après un encaissement ------------------------------------------------------
  async function venteFaite(id: string, local?: DonneesRecu) {
    setArticles((liste) => {
      const maj = liste?.map((a) => {
        const l = panier.find((x) => x.pid === a.produit_id);
        return l ? { ...a, quantite: a.quantite - l.qte } : a;
      }) ?? null;
      if (maj) garderCopie(lieu.id + '-articles', { articles: maj, categories });
      return maj;
    });
    vider(); setFenetre(null); setRecuLocal(local); setRecu(id);
    if (local) { setHorsLigne(true); return; }
    await chargerEtat();
    champRecherche.current?.focus();
  }

  if (erreurChargement) return <p className="alerte alerte-erreur" role="alert">{erreurChargement}</p>;
  if (!etat || !articles) return <p className="discret" aria-busy="true">Chargement de la caisse…</p>;

  if (!etat.ouverte) {
    return (
      <div className="pile">
        <OuvertureCaisse lieu={lieu} ouverte={chargerEtat} />
        {gerante && <button className="bouton" onClick={() => setFenetre('clotures')}><Icone nom="historique" taille={18} /> Clôtures précédentes</button>}
        {fenetre === 'clotures' && <ListeClotures lieu={lieu} gerante={gerante} fermer={() => setFenetre(null)} rouverte={async () => { setFenetre(null); await chargerEtat(); }} />}
      </div>
    );
  }

  return (
    <div className="caisse">
      {/* Rappel de clôture : l'heure de fermeture en permanence, une alerte 15 minutes avant. */}
      <RappelCloture lieu={lieu} peutCloturer={gerante} cloturer={() => setFenetre('cloture')} />
      {/* Bandeau : état de la caisse en un coup d'œil */}
      <section className="caisse-bandeau verre" aria-label="État de la caisse">
        <div className="caisse-etat">
          <span className="caisse-voyant" aria-hidden="true" />
          <span><strong>Caisse ouverte</strong> <span className="discret petit">par {etat.ouverte_par_nom} à {heure(etat.ouverte_le)}</span></span>
        </div>
        <dl className="caisse-chiffres">
          <div><span className="caisse-chiffre-icone" aria-hidden="true"><Icone nom="caisse" taille={18} /></span><dt>Ventes</dt><dd>{etat.nb_ventes}</dd></div>
          <div><span className="caisse-chiffre-icone" aria-hidden="true"><Icone nom="tendance" taille={18} /></span><dt>Encaissé</dt><dd>{fcfa(etat.total)} <small>F</small></dd></div>
          <div><span className="caisse-chiffre-icone" aria-hidden="true"><Icone nom="argent" taille={18} /></span><dt>Espèces en caisse</dt><dd>{fcfa(etat.especes_attendues)} <small>F</small></dd></div>
        </dl>
        <div className="caisse-outils">
          <button className="bouton bouton-petit" onClick={() => setFenetre('attente')} title="Paniers en attente">
            <Icone nom="historique" taille={17} /> En attente{attente.length ? ` (${attente.length})` : ''}
          </button>
          <button className="bouton bouton-petit" onClick={() => setFenetre('mouvement')}><Icone nom="argent" taille={17} /> Entrée / retrait</button>
          {gerante && <button className="bouton bouton-petit" onClick={() => setFenetre('cloture')}><Icone nom="cadenas" taille={17} /> Clôturer</button>}
          {gerante && <button className="outil-rond" title="Clôtures précédentes" aria-label="Clôtures précédentes" onClick={() => setFenetre('clotures')}><Icone nom="calendrier" taille={17} /></button>}
        </div>
      </section>

      {horsLigne && <p className="alerte alerte-hors-ligne" role="status"><Icone nom="alerte" taille={16} /> Hors connexion : les ventes sont gardées sur cet appareil et partiront d’elles-mêmes au retour du réseau. Crédit, points et avoirs restent possibles d’après la copie de la caisse, revérifiée à l’envoi.</p>}
      {message && <p className={'alerte caisse-message ' + (message.erreur ? 'alerte-erreur' : 'alerte-succes')} role={message.erreur ? 'alert' : 'status'}>{message.texte}</p>}

      <div className="caisse-grille">
        {/* Catalogue : recherche, scan, catégories, tuiles produits */}
        <section className="caisse-catalogue verre" aria-label="Produits">
          <form className="caisse-recherche" onSubmit={validerRecherche}>
            <span className="caisse-recherche-champ">
              <Icone nom="recherche" taille={18} />
              <input ref={champRecherche} value={recherche} onChange={(e) => setRecherche(e.target.value)} autoFocus
                placeholder="Nom, marque ou code-barres (douchette)" aria-label="Rechercher un produit ou saisir un code-barres" inputMode="search" />
            </span>
            <button type="button" className="bouton bouton-principal caisse-scan" onClick={() => setFenetre('scan')}>
              <Icone nom="oeil" taille={18} /> Scanner
            </button>
          </form>
          <div className="puces-categories caisse-categories" role="group" aria-label="Catégories">
            <button type="button" className="puce-categorie" aria-pressed={!categorie && !toutVoir} onClick={() => { setCategorie(''); setToutVoir(false); }}>En stock</button>
            <button type="button" className="puce-categorie" aria-pressed={!categorie && toutVoir} onClick={() => { setCategorie(''); setToutVoir(true); }}>Tous</button>
            {nbPacks > 0 && <button type="button" className="puce-categorie puce-packs" aria-pressed={categorie === PACKS} onClick={() => { setCategorie(PACKS); setToutVoir(false); }}>
              <Icone nom="boutiques" taille={15} /> Packs <span className="puce-compte">{nbPacks}</span></button>}
            {parents.filter((c) => (articles ?? []).some((a) => racine(a.categorie_id) === c.id)).map((c) => <button key={c.id} type="button" className="puce-categorie" aria-pressed={categorie === c.id} onClick={() => { setCategorie(c.id); setToutVoir(false); }}>{c.nom}</button>)}
          </div>
          <div className="caisse-produits">
            {visibles.slice(0, 80).map((a) => {
              const dansPanier = panier.find((l) => l.pid === a.produit_id)?.qte ?? 0;
              return (
                <button key={a.produit_id} type="button" className={'caisse-produit' + (a.quantite <= 0 ? ' caisse-rupture' : '') + (a.vente_bloquee ? ' caisse-indisponible' : '')}
                  onClick={() => ajouter(a)} disabled={a.quantite <= 0 && !a.vente_bloquee}
                  aria-label={a.vente_bloquee ? `${nomArticle(a)} : non disponible à la vente` : `Ajouter ${nomArticle(a)}, ${fcfa(a.prix)} francs`}>
                  {dansPanier > 0 && <span className="caisse-produit-badge">{dansPanier}</span>}
                  <span className="caisse-produit-nom">{nomArticle(a)}</span>
                  {(a.marque || a.est_pack) && <span className="caisse-produit-marque">{a.est_pack ? 'Pack' : a.marque}</span>}
                  <span className="caisse-produit-pied">
                    <strong>{fcfa(a.prix)} F</strong>
                    {a.en_promo && <s className="discret petit">{fcfa(a.prix_normal)}</s>}
                    <span className={'caisse-produit-stock' + (a.quantite <= 0 || a.vente_bloquee ? ' rouge' : '')}>{a.vente_bloquee ? 'Indisponible à la vente' : a.quantite <= 0 ? 'Rupture' : `${a.quantite} en stock`}</span>
                  </span>
                </button>
              );
            })}
            {!visibles.length && <p className="discret">Aucun produit ne correspond.</p>}
            {visibles.length > 80 && <p className="discret petit">{visibles.length - 80} autres produits : affinez la recherche.</p>}
          </div>
        </section>

        {/* Panier */}
        <section className="caisse-panier verre" aria-label="Panier" ref={refPanier}>
          <div className="caisse-panier-tete">
            <strong>Panier</strong>
            <span className="discret petit">{unites} article{unites > 1 ? 's' : ''}</span>
          </div>
          {!panier.length ? (
            <div className="caisse-vide">
              <Icone nom="caisse" taille={28} />
              <p>Scannez un article ou touchez un produit.</p>
            </div>
          ) : (
            <ul className="caisse-lignes">
              {panier.map((l) => (
                <li key={l.pid} className="caisse-ligne">
                  <div className="caisse-ligne-haut">
                    <span className="caisse-ligne-nom">{l.nom}</span>
                    <button type="button" className="bouton-icone bouton-icone-danger" title={'Retirer ' + l.nom} aria-label={'Retirer ' + l.nom} onClick={() => changerQte(l.pid, 0)}>
                      <Icone nom="corbeille" taille={17} />
                    </button>
                  </div>
                  <div className="caisse-ligne-bas">
                    <span className="caisse-qte" role="group" aria-label={'Quantité de ' + l.nom}>
                      <button type="button" onClick={() => changerQte(l.pid, l.qte - 1)} aria-label="Un de moins">−</button>
                      <input type="number" inputMode="numeric" min={1} max={l.stock} value={l.qte} aria-label="Quantité"
                        onChange={(e) => changerQte(l.pid, Math.floor(Number(e.target.value) || 0))} />
                      <button type="button" onClick={() => changerQte(l.pid, l.qte + 1)} aria-label="Un de plus">+</button>
                    </span>
                    <button type="button" className="caisse-prix-ligne" title="Changer le prix (prix négocié)" onClick={() => setPrixLigne({ pid: l.pid, valeur: String(l.qte ? Math.round((l.prix * l.qte - l.remise) / l.qte) : l.prix), defaut: false })}>
                      × {fcfa(l.prix)}{l.remise > 0 && <> → <strong>{fcfa(Math.round((l.prix * l.qte - l.remise) / l.qte))}</strong></>} <Icone nom="crayon" taille={12} />
                    </button>
                    <strong className="caisse-ligne-total">{fcfa(l.prix * l.qte - l.remise)} F</strong>
                  </div>
                  {compositions[l.pid] && (
                    <ul className="caisse-pack-contenu" aria-label={`Contenu de ${l.nom}`}>
                      {compositions[l.pid].map((c) => {
                        const a = articles?.find((x) => x.produit_id === c.composant_id);
                        return <li key={c.composant_id}>{c.quantite * l.qte} × {a ? nomArticle(a) : 'Article'}</li>;
                      })}
                    </ul>
                  )}
                  {prixLigne?.pid === l.pid && (
                    <div className="caisse-prix-edition">
                      <label className="caisse-remise-ligne"><span className="petit">Prix unitaire convenu (FCFA)</span>
                        <input type="text" inputMode="numeric" autoFocus value={prixLigne.valeur} onChange={(e) => setPrixLigne({ ...prixLigne, valeur: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void appliquerPrix(l); } if (e.key === 'Escape') setPrixLigne(null); }} /></label>
                      {peutPrixDefaut && (
                        <label className="case-a-cocher petit"><input type="checkbox" checked={prixLigne.defaut} onChange={(e) => setPrixLigne({ ...prixLigne, defaut: e.target.checked })} />
                          Prix par défaut pour ce produit (toutes les prochaines ventes)</label>
                      )}
                      <span className="rangee-actions">
                        <button type="button" className="bouton bouton-petit bouton-principal" onClick={() => void appliquerPrix(l)}>Appliquer</button>
                        <button type="button" className="bouton bouton-petit" onClick={() => setPrixLigne(null)}>Annuler</button>
                      </span>
                    </div>
                  )}
                  {!!l.minimum && (l.prix * l.qte - l.remise) / l.qte < l.minimum && (
                    <p className="alerte alerte-erreur petit caisse-sous-minimum" role="alert">
                      Sous le prix minimal ({fcfa(l.minimum)} F l’unité) : {gerante ? 'vous pouvez l’accorder, la direction en sera avertie.' : 'seule la gérante peut valider ce prix.'}
                    </p>
                  )}
                  {remiseLigne === l.pid ? (
                    <label className="caisse-remise-ligne">
                      <span className="petit">Remise sur l’article (FCFA)</span>
                      <input type="text" inputMode="numeric" autoFocus value={l.remise ? String(l.remise) : ''} placeholder="0"
                        onChange={(e) => setPanier((p) => p.map((x) => (x.pid === l.pid ? { ...x, remise: Math.min(x.prix * x.qte, lireMontant(e.target.value)) } : x)))}
                        onBlur={() => setRemiseLigne(null)} />
                    </label>
                  ) : (
                    <button type="button" className="caisse-lien" onClick={() => setRemiseLigne(l.pid)}>
                      {l.remise ? `Remise : -${fcfa(l.remise)} F` : 'Ajouter une remise'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="caisse-pied">
            <div className="caisse-client">
              {fiche ? (
                <div className="client-choisi">
                  <span className="avatar">{fiche.c.nom.slice(0, 1)}</span>
                  <span className="pile-serree" style={{ gap: 0, minWidth: 0 }}>
                    <strong>{nomClient(fiche.c)}</strong>
                    <small className="discret">{[fiche.c.telephone, fiche.s && `${fiche.s.points} point${fiche.s.points > 1 ? 's' : ''}`,
                      fiche.s && fiche.s.solde_credit > 0 && `doit ${fcfa(fiche.s.solde_credit)} F`].filter(Boolean).join(' · ')}</small>
                  </span>
                  <button type="button" className="outil-rond" title="Retirer le client" aria-label="Retirer le client" onClick={() => setFiche(null)}><Icone nom="fermer" taille={16} /></button>
                </div>
              ) : <ChoixClient choisi={null} lieuCopie={lieu.id} choisir={(c, si) => { if (c) setFiche({ c, s: si }); }} />}
              {fiche?.s && (() => {
                const vp = fiche.s.valeur_point || 0;
                const valeur = (fiche.s.points ?? 0) * vp;
                if (!vp || valeur < Math.max(1, seuilFidelite)) return null;
                const applique = pointsAppliques > 0;
                return (
                  <div className={'fidelite-caisse' + (applique ? ' appliquee' : '')} role="status">
                    <span className="fidelite-caisse-icone"><Icone nom={applique ? 'pointage' : 'tendance'} taille={18} /></span>
                    <span className="fidelite-caisse-texte">
                      <strong>{applique ? `Remise fidélité appliquée : −${fcfa(pointsAppliques * vp)} F` : `${nomClient(fiche.c)} a ${fcfa(valeur)} F de remise fidélité`}</strong>
                      <small>{fiche.s.nb_achats} passage{fiche.s.nb_achats > 1 ? 's' : ''} · {fiche.s.points} point{fiche.s.points > 1 ? 's' : ''}</small>
                    </span>
                    {applique
                      ? <button type="button" className="bouton bouton-petit" onClick={() => setPointsAppliques(0)}>Retirer</button>
                      : <button type="button" className="bouton bouton-petit bouton-principal" disabled={!panier.length}
                          title={panier.length ? undefined : 'Ajoutez d’abord des articles'}
                          onClick={() => setPointsAppliques(Math.min(fiche.s!.points, Math.floor(total / vp)))}>Appliquer</button>}
                  </div>
                );
              })()}
            </div>
            <div className="caisse-remise">
              <span className="petit">Remise sur le panier</span>
              <span className="caisse-remise-saisie">
                <input type="text" inputMode="numeric" value={remise.valeur} placeholder="0" aria-label="Remise sur le panier"
                  onChange={(e) => setRemise((r) => ({ ...r, valeur: e.target.value }))} />
                <span className="segments-mini" role="group" aria-label="Type de remise">
                  <button type="button" aria-pressed={remise.mode === 'pct'} onClick={() => setRemise((r) => ({ ...r, mode: 'pct' }))}>%</button>
                  <button type="button" aria-pressed={remise.mode === 'montant'} onClick={() => setRemise((r) => ({ ...r, mode: 'montant' }))}>F</button>
                </span>
              </span>
            </div>
            <dl className="caisse-totaux">
              <div><dt>Sous-total</dt><dd>{fcfa(sousTotal)} F</dd></div>
              {remisesLignes + remisePanier > 0 && <div><dt>Remises</dt><dd>-{fcfa(remisesLignes + remisePanier)} F</dd></div>}
              {pointsAppliques > 0 && fiche?.s && <div className="caisse-ligne-fidelite"><dt>Fidélité ({pointsAppliques} pt{pointsAppliques > 1 ? 's' : ''})</dt><dd>-{fcfa(pointsAppliques * fiche.s.valeur_point)} F</dd></div>}
              <div className="caisse-total"><dt>Total</dt><dd>{fcfa(Math.max(0, total - (fiche?.s ? pointsAppliques * fiche.s.valeur_point : 0)))} <small>FCFA</small></dd></div>
            </dl>
            <div className="caisse-actions">
              <button type="button" className="outil-rond" title="Vider le panier" aria-label="Vider le panier" disabled={!panier.length}
                onClick={() => void confirmer('Vider le panier ? Tous les articles seront retirés.', { titre: 'Vider le panier', bouton: 'Oui, vider' }).then((ok) => { if (ok) vider(); })}><Icone nom="corbeille" taille={18} /></button>
              <button type="button" className="bouton" disabled={!panier.length} onClick={mettreEnAttente}><Icone nom="historique" taille={18} /> Attente</button>
              <button type="button" className="bouton bouton-principal caisse-encaisser" disabled={!panier.length} onClick={() => setFenetre('paiement')}>
                Encaisser {fcfa(Math.max(0, total - (fiche?.s ? pointsAppliques * fiche.s.valeur_point : 0)))} F
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Raccourci collant sur téléphone */}
      {panier.length > 0 && fenetre === null && (
        <button type="button" className="caisse-barre-mobile" onClick={() => setFenetre('paiement')}>
          <span>{unites} article{unites > 1 ? 's' : ''}</span><strong>Encaisser {fcfa(Math.max(0, total - (fiche?.s ? pointsAppliques * fiche.s.valeur_point : 0)))} F</strong>
        </button>
      )}

      {fenetre === 'scan' && <ScanCamera surCode={parCode} fermer={() => { setFenetre(null); champRecherche.current?.focus(); }} />}
      {fenetre === 'paiement' && (
        <Paiement lieu={lieu} total={total} panier={panier} remisePanier={remisePanier} client={client} telephone={telephone} fiche={fiche} pointsInitiaux={pointsAppliques}
          fermer={() => setFenetre(null)} fait={venteFaite} nomEnseigne={nomEnseigne} />
      )}
      {fenetre === 'attente' && (
        <Fenetre titre="Paniers en attente" icone="historique" fermer={() => setFenetre(null)}
          sousTitre="Gardés sur cet appareil jusqu’à leur reprise.">
          {!attente.length ? <p className="discret">Aucun panier en attente.</p> : (
            <ul className="liste-simple">
              {attente.map((p) => (
                <li key={p.id} className="ligne-attente">
                  <span className="pile-serree" style={{ gap: 0 }}>
                    <strong>{p.nom}</strong>
                    <span className="discret petit">{p.lignes.reduce((s, l) => s + l.qte, 0)} articles · {fcfa(p.lignes.reduce((s, l) => s + l.prix * l.qte - l.remise, 0))} F · {heure(p.cree_le)}</span>
                  </span>
                  <span className="rangee-actions">
                    <button className="bouton bouton-petit bouton-principal" onClick={() => reprendre(p)}>Reprendre</button>
                    <button className="outil-rond outil-danger" title={'Supprimer ' + p.nom} aria-label={'Supprimer ' + p.nom}
                      onClick={() => void confirmer(`Supprimer « ${p.nom} » des paniers en attente ?`, { titre: 'Panier en attente', bouton: 'Oui, supprimer' }).then((ok) => { if (ok) sauverAttente(attente.filter((x) => x.id !== p.id)); })}><Icone nom="corbeille" taille={16} /></button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Fenetre>
      )}
      {fenetre === 'mouvement' && <MouvementCaisse lieu={lieu} gerante={gerante} etat={etat} fermer={() => setFenetre(null)} fait={async () => { setFenetre(null); await chargerEtat(); dire('Mouvement enregistré.'); }} />}
      {fenetre === 'cloture' && <ClotureCaisse lieu={lieu} etat={etat} fermer={() => setFenetre(null)} fait={async () => { await chargerEtat(); }} />}
      {fenetre === 'clotures' && <ListeClotures lieu={lieu} gerante={gerante} fermer={() => setFenetre(null)} rouverte={async () => { setFenetre(null); await chargerEtat(); }} />}
      {recu && <FenetreRecu venteId={recu} donnees={recuLocal} fermer={() => { setRecu(null); setRecuLocal(undefined); champRecherche.current?.focus(); }} />}
    </div>
  );
}

// ---- Ouverture -------------------------------------------------------------------
function OuvertureCaisse({ lieu, ouverte }: { lieu: Lieu; ouverte: () => Promise<void> }) {
  const [fond, setFond] = useState('');
  const [note, setNote] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  async function ouvrir(e: FormEvent) {
    e.preventDefault(); setErreur(''); setEnvoi(true);
    const { error } = await supabase.rpc('ouvrir_caisse', { p_boutique: lieu.id, p_fond: lireMontant(fond), p_note: note || null });
    setEnvoi(false);
    if (error) { setErreur(messageErreur(error)); return; }
    await ouverte();
  }
  return (
    <form className="caisse-ouverture verre" onSubmit={ouvrir}>
      <span className="caisse-ouverture-icone"><Icone nom="caisse" taille={30} /></span>
      <h2>Ouvrir la caisse</h2>
      <p className="discret">Comptez les espèces présentes dans le tiroir avant la première vente : c’est le fond de caisse.</p>
      <label className="champ"><span>Fond de caisse (FCFA)</span>
        <input type="text" inputMode="numeric" value={fond} onChange={(e) => setFond(e.target.value)} placeholder="0" autoFocus /></label>
      <label className="champ"><span>Note <span className="discret">(facultatif)</span></span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="ex. Billets de 1 000 et pièces" /></label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <button className="bouton bouton-principal" disabled={envoi}>{envoi ? 'Ouverture…' : `Ouvrir avec ${fcfa(lireMontant(fond))} FCFA`}</button>
    </form>
  );
}

// ---- Paiement ----------------------------------------------------------------------
function Paiement({ lieu, total: brut, panier, remisePanier, client, telephone, fiche, fermer, fait, nomEnseigne, pointsInitiaux = 0 }: {
  lieu: Lieu; total: number; panier: LignePanier[]; remisePanier: number; client: string; telephone: string; fiche: ClientCaisse | null; pointsInitiaux?: number;
  fermer: () => void; fait: (id: string, local?: DonneesRecu) => Promise<void>; nomEnseigne: string;
}) {
  const { profil } = useSession();
  const modes = useReglages();
  const horsLigne = !navigator.onLine;
  // Points de fidélité : une remise de plus ; crédit et avoir : deux moyens de paiement de plus.
  const [pointsS, setPointsS] = useState(pointsInitiaux > 0 ? String(pointsInitiaux) : '');
  const [creditS, setCreditS] = useState('');
  const [avoirNum, setAvoirNum] = useState('');
  const [avoir, setAvoir] = useState<{ id: string; restant: number } | null>(null);
  const [avoirS, setAvoirS] = useState('');
  // Ce que le client a déjà engagé dans des ventes pas encore envoyées compte aussi.
  const copie = horsLigne ? lireCopieClients(lieu.id) : null;
  const engage = fiche ? engagementsEnAttente(fiche.c.id) : { credit: 0, points: 0, avoirs: {} };
  const valeurPoint = fiche?.s?.valeur_point ?? 0;
  const pointsDispo = Math.max(0, (fiche?.s?.points ?? 0) - engage.points);
  const pts = Math.min(lireMontant(pointsS), pointsDispo, valeurPoint ? Math.floor(brut / valeurPoint) : 0);
  const total = brut - pts * valeurPoint;
  const creditBloque = horsLigne && (!copie || !copie.ventes_credit ? 'Sans réseau, le crédit n’est possible qu’avec la copie à jour de la caisse.'
    : copie.bloquer_si_echu && (fiche?.s?.credit_echu ?? 0) > 0 ? `Crédit bloqué : ${fcfa(fiche?.s?.credit_echu ?? 0)} F échus à régler.` : '');
  const dispoCredit = fiche && !creditBloque ? Math.max(0, fiche.c.plafond_credit - (fiche.s?.solde_credit ?? 0) - engage.credit) : 0;
  async function chercherAvoir() {
    setAvoir(null);
    let x: { id: string; avoir_restant: number; mode: string } | null = null;
    if (horsLigne) {
      const a = lireCopieClients(lieu.id)?.avoirs.find((k) => k.numero === Number(avoirNum));
      if (a) x = { id: a.id, avoir_restant: a.restant, mode: 'avoir' };
    } else {
      const { data } = await supabase.from('retours').select('id, avoir_restant, mode').eq('boutique_id', lieu.id).eq('numero', Number(avoirNum)).maybeSingle();
      x = data as typeof x;
    }
    const restant = x ? x.avoir_restant - (avoirsEnAttente()[x.id] ?? 0) : 0;
    if (!x || x.mode !== 'avoir' || restant <= 0) { setErreurAvoir('Avoir introuvable ou déjà utilisé.'); return; }
    setErreurAvoir(''); setAvoir({ id: x.id, restant }); setAvoirS(String(Math.min(restant, total)));
  }
  const [erreurAvoir, setErreurAvoir] = useState('');
  const [especes, setEspeces] = useState(String(total));
  const [mobile, setMobile] = useState('');
  const [operateur, setOperateur] = useState<'tmoney' | 'flooz'>(() => (modes.paiement_tmoney_actif ? 'tmoney' : 'flooz'));
  const [refMobile, setRefMobile] = useState('');
  const [carte, setCarte] = useState('');
  const [refCarte, setRefCarte] = useState('');
  const [recu, setRecu] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const idVente = useRef(crypto.randomUUID());   // même identifiant si l'envoi est rejoué : jamais de doublon
  // Vente oubliée la veille : on l'enregistre datée d'hier, à l'heure indiquée (dans les horaires de la boutique).
  // La base garde aussi l'heure réelle de saisie.
  const [hier, setHier] = useState(false);
  const [heureHier, setHeureHier] = useState(() => {
    const h = lireHoraires(lieu.horaires);
    if (!h) return '18:00';
    const f = Number(h.fermeture.slice(0, 2)) * 60 + Number(h.fermeture.slice(3, 5)) - 30;
    return f > 0 ? `${String(Math.floor(f / 60)).padStart(2, '0')}:${String(f % 60).padStart(2, '0')}` : '18:00';
  });
  const dateHier = (() => { const d = new Date(); d.setDate(d.getDate() - 1); const [hh, mm] = heureHier.split(':').map(Number); d.setHours(hh || 0, mm || 0, 0, 0); return d; })();

  const e = lireMontant(especes), m = lireMontant(mobile), c = lireMontant(carte);
  const cr = lireMontant(creditS), av = avoir ? Math.min(lireMontant(avoirS), avoir.restant) : 0;
  const reste = total - e - m - c - cr - av;
  const montantRecu = recu === '' ? e : lireMontant(recu);
  const monnaie = montantRecu - e;
  const tout = (mode: 'especes' | 'tmoney' | 'flooz' | 'carte') => {
    const r0 = total - cr - av;
    setEspeces(mode === 'especes' ? String(r0) : ''); setMobile(mode === 'tmoney' || mode === 'flooz' ? String(r0) : '');
    setCarte(mode === 'carte' ? String(r0) : ''); setRecu('');
    if (mode === 'tmoney' || mode === 'flooz') setOperateur(mode);
  };
  const billets = [...new Set([e, Math.ceil(e / 500) * 500, Math.ceil(e / 1000) * 1000, Math.ceil(e / 5000) * 5000, Math.ceil(e / 10000) * 10000])].filter((x) => x >= e && x > 0).slice(0, 5);

  async function valider() {
    setErreur('');
    if (reste !== 0) { setErreur(reste > 0 ? `Il manque ${fcfa(reste)} FCFA.` : `Le paiement dépasse le total de ${fcfa(-reste)} FCFA.`); return; }
    if (m > 0 && refMobile.trim().length < 4) { setErreur(`Saisissez la référence de la transaction ${operateur === 'tmoney' ? 'TMoney' : 'Flooz'}.`); return; }
    if (c > 0 && refCarte.trim().length < 4) { setErreur('Saisissez le numéro d’autorisation de la carte.'); return; }
    if (e > 0 && montantRecu < e) { setErreur('Le montant reçu ne couvre pas la part en espèces.'); return; }
    if (cr > dispoCredit) { setErreur(`Crédit possible pour ce client : ${fcfa(dispoCredit)} FCFA au plus.`); return; }
    if (hier && !/^\d{2}:\d{2}$/.test(heureHier)) { setErreur('Indiquez l’heure de la vente d’hier.'); return; }
    const payload = {
      id: idVente.current, boutique: lieu.id, realisee_le: (hier ? dateHier : new Date()).toISOString(),
      lignes: panier.map((l) => ({ produit_id: l.pid, quantite: l.qte, remise: l.remise })),
      remise_panier: remisePanier, especes: e, mobile: m, operateur: m > 0 ? operateur : null,
      reference_mobile: m > 0 ? refMobile.trim() : null, carte: c, reference_carte: c > 0 ? refCarte.trim() : null,
      recu: e > 0 ? montantRecu : null, client_nom: (fiche ? nomClient(fiche.c) : client.trim()) || null, client_telephone: (fiche?.c.telephone ?? telephone.trim()) || null,
      client_id: fiche?.c.id ?? null, credit: cr, points: pts, avoir: av, avoir_retour: av > 0 ? avoir?.id : null,
    };
    // Hors connexion (ou réseau perdu pendant l'envoi) : la vente est gardée et un ticket provisoire sort.
    const garder = async () => {
      mettreEnFile({ id: payload.id, boutique: lieu.id, boutique_nom: lieu.nom, creee_le: payload.realisee_le, payload, total });
      const local: DonneesRecu = {
        numero: 'HL-' + payload.id.slice(0, 8).toUpperCase(), date: new Date(payload.realisee_le), boutique: lieu.nom, code: lieu.code, enseigne: nomEnseigne, logo: null,
        adresse: null, telBoutique: null, caissier: profil?.nom_complet ?? '', client: payload.client_nom, telephone: payload.client_telephone,
        lignes: panier.map((l) => ({ nom: l.nom, quantite: l.qte, prix: l.prix, remise: l.remise })),
        sousTotal: panier.reduce((x, l) => x + l.prix * l.qte, 0), remise: panier.reduce((x, l) => x + l.remise, 0) + remisePanier,
        total, especes: e, mobile: m, operateur: m > 0 ? operateur : null, reference: m > 0 ? refMobile.trim() : null,
        carte: c, referenceCarte: c > 0 ? refCarte.trim() : null, recu: e > 0 ? montantRecu : null, monnaie: Math.max(0, montantRecu - e),
        credit: cr, avoir: av, points: pts, remiseFidelite: pts * valeurPoint, annulee: false, provisoire: true,
      };
      await fait(payload.id, local);
    };
    setEnvoi(true);
    if (horsLigne) { setEnvoi(false); await garder(); return; }
    const { data, error } = await supabase.rpc('encaisser', { p_vente: payload });
    setEnvoi(false);
    if (error) { if (erreurReseau(error)) { await garder(); return; } setErreur(messageErreur(error)); return; }
    await fait((data as { id: string }).id);
  }

  return (
    <Fenetre titre={`Encaisser ${fcfa(total)} FCFA`} sousTitre="Un seul moyen ou plusieurs : le total doit être couvert." icone="caisse" fermer={fermer} large
      pied={<>
        {erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button type="button" className="bouton" onClick={fermer}>Retour</button>
        <button type="button" className={'bouton bouton-hier' + (hier ? ' actif' : '')} aria-pressed={hier} onClick={() => setHier((x) => !x)}
          title="Vente oubliée hier : l’enregistrer à la date d’hier"><Icone nom="historique" taille={16} /> Vente d’hier</button>
        <button type="button" className="bouton bouton-principal" disabled={envoi || reste !== 0} onClick={valider}>
          {envoi ? 'Encaissement…' : hier ? 'Enregistrer pour hier' : 'Valider la vente'}
        </button>
      </>}>
      {hier && (
        <div className="vente-hier" role="status">
          <Icone nom="historique" taille={18} />
          <span>Cette vente sera datée d’<strong>hier, {dateHier.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</strong>, à</span>
          <input type="time" value={heureHier} onChange={(x) => setHeureHier(x.target.value)} aria-label="Heure de la vente d’hier" />
          <button type="button" className="bouton-icone" aria-label="Revenir à une vente d’aujourd’hui" title="Revenir à aujourd’hui" onClick={() => setHier(false)}><Icone nom="fermer" taille={16} /></button>
        </div>
      )}
      <div className="paiement">
        <div className="puces-categories" role="group" aria-label="Tout payer en">
          <button type="button" className="puce-categorie" onClick={() => tout('especes')}>Tout en espèces</button>
          {modes.paiement_tmoney_actif && <button type="button" className="puce-categorie" onClick={() => tout('tmoney')}>Tout en TMoney</button>}
          {modes.paiement_flooz_actif && <button type="button" className="puce-categorie" onClick={() => tout('flooz')}>Tout en Flooz</button>}
          {modes.paiement_carte_actif && <button type="button" className="puce-categorie" onClick={() => tout('carte')}>Tout par carte</button>}
        </div>

        <div className="paiement-modes">
          <fieldset className="paiement-mode">
            <legend><Icone nom="argent" taille={18} /> Espèces</legend>
            <input type="text" inputMode="numeric" value={especes} onChange={(x) => setEspeces(x.target.value)} placeholder="0" aria-label="Montant en espèces" />
            {e > 0 && <>
              <label className="champ"><span>Montant remis par le client</span>
                <input type="text" inputMode="numeric" value={recu} onChange={(x) => setRecu(x.target.value)} placeholder={fcfa(e)} /></label>
              <div className="puces-categories" role="group" aria-label="Billets reçus">
                {billets.map((b) => <button key={b} type="button" className="puce-categorie" aria-pressed={montantRecu === b} onClick={() => setRecu(String(b))}>{fcfa(b)}</button>)}
              </div>
            </>}
          </fieldset>

          {(modes.paiement_tmoney_actif || modes.paiement_flooz_actif) && <fieldset className="paiement-mode">
            <legend><Icone nom="messages" taille={18} /> Mobile Money</legend>
            <div className="segments-mini" role="group" aria-label="Opérateur">
              {modes.paiement_tmoney_actif && <button type="button" aria-pressed={operateur === 'tmoney'} onClick={() => setOperateur('tmoney')}>TMoney</button>}
              {modes.paiement_flooz_actif && <button type="button" aria-pressed={operateur === 'flooz'} onClick={() => setOperateur('flooz')}>Flooz</button>}
            </div>
            <input type="text" inputMode="numeric" value={mobile} onChange={(x) => setMobile(x.target.value)} placeholder="0" aria-label="Montant Mobile Money" />
            {m > 0 && <input value={refMobile} onChange={(x) => setRefMobile(x.target.value)} maxLength={40} placeholder="Référence de la transaction" aria-label="Référence Mobile Money" />}
          </fieldset>}

          {modes.paiement_carte_actif && <fieldset className="paiement-mode">
            <legend><Icone nom="paie" taille={18} /> Carte bancaire</legend>
            <input type="text" inputMode="numeric" value={carte} onChange={(x) => setCarte(x.target.value)} placeholder="0" aria-label="Montant par carte" />
            {c > 0 && <input value={refCarte} onChange={(x) => setRefCarte(x.target.value)} maxLength={40} placeholder="N° d’autorisation du terminal" aria-label="Numéro d’autorisation" />}
          </fieldset>}
        </div>

        {(
          <div className="paiement-modes paiement-modes-plus">
            {fiche && pointsDispo > 0 && valeurPoint > 0 && (
              <fieldset className="paiement-mode">
                <legend><Icone nom="tendance" taille={18} /> Points de fidélité</legend>
                <input type="text" inputMode="numeric" value={pointsS} onChange={(x) => setPointsS(x.target.value)} placeholder="0" aria-label="Points utilisés" />
                <span className="discret petit">{pointsDispo} disponibles · 1 point = {fcfa(valeurPoint)} F{pts ? ` · remise ${fcfa(pts * valeurPoint)} F` : ''}</span>
              </fieldset>
            )}
            {fiche && creditBloque && <p className="discret petit paiement-note">{creditBloque}</p>}
            {fiche && dispoCredit > 0 && modes.paiement_credit_actif && (
              <fieldset className="paiement-mode">
                <legend><Icone nom="cadenas" taille={18} /> À crédit</legend>
                <input type="text" inputMode="numeric" value={creditS} onChange={(x) => setCreditS(x.target.value)} placeholder="0" aria-label="Montant à crédit" />
                <span className="discret petit">Jusqu’à {fcfa(dispoCredit)} F pour {nomClient(fiche.c)}{horsLigne ? ' (copie de la caisse, revérifiée à l’envoi)' : ''}</span>
              </fieldset>
            )}
            {<fieldset className="paiement-mode">
              <legend><Icone nom="retour" taille={18} /> Avoir (échange)</legend>
              {!avoir ? (
                <span className="caisse-remise-saisie">
                  <input type="text" inputMode="numeric" value={avoirNum} onChange={(x) => setAvoirNum(x.target.value)} placeholder="N° d’avoir" aria-label="Numéro d’avoir" />
                  <button type="button" className="bouton bouton-petit" disabled={!avoirNum} onClick={() => void chercherAvoir()}>Utiliser</button>
                </span>
              ) : (
                <>
                  <input type="text" inputMode="numeric" value={avoirS} onChange={(x) => setAvoirS(x.target.value)} aria-label="Montant pris sur l’avoir" />
                  <span className="discret petit">Avoir n° {avoirNum} : {fcfa(avoir.restant)} F disponibles</span>
                </>
              )}
              {erreurAvoir && <span className="alerte alerte-erreur petit">{erreurAvoir}</span>}
            </fieldset>}
          </div>
        )}
        <div className="paiement-recap">
          <div><span>{pts ? `Total après ${pts} point(s)` : 'Total'}</span><strong>{fcfa(total)} F</strong></div>
          <div className={reste === 0 ? 'ok' : 'manque'}><span>{reste >= 0 ? 'Reste à payer' : 'Trop perçu'}</span><strong>{fcfa(Math.abs(reste))} F</strong></div>
          {e > 0 && <div className="paiement-monnaie"><span>Monnaie à rendre</span><strong>{fcfa(Math.max(0, monnaie))} F</strong></div>}
        </div>
      </div>
    </Fenetre>
  );
}

// ---- Entrées et retraits d'espèces ---------------------------------------------------
function MouvementCaisse({ lieu, gerante, etat, fermer, fait }: { lieu: Lieu; gerante: boolean; etat: EtatCaisse; fermer: () => void; fait: () => Promise<void> }) {
  const [type, setType] = useState<'entree' | 'retrait' | 'depense'>('entree');
  const [montant, setMontant] = useState('');
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  async function valider() {
    setErreur('');
    if (lireMontant(montant) <= 0) { setErreur('Saisissez un montant.'); return; }
    if (motif.trim().length < 3) { setErreur('Indiquez le motif.'); return; }
    setEnvoi(true);
    const { error } = await supabase.rpc('mouvement_caisse', { p_boutique: lieu.id, p_type: type, p_montant: lireMontant(montant), p_motif: motif.trim() });
    setEnvoi(false);
    if (error) { setErreur(messageErreur(error)); return; }
    await fait();
  }
  return (
    <Fenetre titre="Entrée ou retrait d’espèces" sousTitre={`Espèces en caisse : ${fcfa(etat.especes_attendues)} FCFA`} icone="argent" fermer={fermer}
      pied={<>
        {erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
        <button type="button" className="bouton bouton-principal" disabled={envoi} onClick={valider}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button>
      </>}>
      <div className="formulaire">
        <div className="puces-categories" role="group" aria-label="Type de mouvement">
          <button type="button" className="puce-categorie" aria-pressed={type === 'entree'} onClick={() => setType('entree')}>Entrée (appoint)</button>
          {gerante && <button type="button" className="puce-categorie" aria-pressed={type === 'retrait'} onClick={() => setType('retrait')}>Retrait (banque, coffre)</button>}
          {gerante && <button type="button" className="puce-categorie" aria-pressed={type === 'depense'} onClick={() => setType('depense')}>Dépense payée en caisse</button>}
        </div>
        {type !== 'entree' && <p className="discret petit"><Icone nom="argent" taille={14} /> {type === 'retrait' ? 'Ce retrait arrive dans E-Dépenses (Sorties des caisses) : la direction confirme ensuite sur quel compte l’argent est arrivé.' : 'Cette dépense est enregistrée dans E-Dépenses comme dépense payée en espèces.'}</p>}
        {!gerante && <p className="discret petit">Seule la gérante sort de l’argent de la caisse.</p>}
        <label className="champ"><span>Montant (FCFA)</span><input type="text" inputMode="numeric" value={montant} onChange={(e) => setMontant(e.target.value)} placeholder="0" autoFocus /></label>
        <label className="champ"><span>Motif</span><input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={200}
          placeholder={type === 'entree' ? 'ex. Monnaie apportée par la gérante' : type === 'retrait' ? 'ex. Dépôt à la banque' : 'ex. Transport de marchandises'} /></label>
      </div>
    </Fenetre>
  );
}

// ---- Clôture ------------------------------------------------------------------------
function ClotureCaisse({ lieu, etat, fermer, fait }: { lieu: Lieu; etat: EtatCaisse; fermer: () => void; fait: () => Promise<void> }) {
  const [compte, setCompte] = useState('');
  const [commentaire, setCommentaire] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [resultat, setResultat] = useState<Cloture | null>(null);
  const attendu = etat.especes_attendues ?? 0;
  const ecart = lireMontant(compte) - attendu;
  async function valider() {
    setErreur('');
    if (compte.trim() === '') { setErreur('Comptez les espèces du tiroir et saisissez le montant.'); return; }
    if (ecart !== 0 && commentaire.trim().length < 3) { setErreur('Il y a un écart : expliquez-le dans le commentaire.'); return; }
    setEnvoi(true);
    const { data, error } = await supabase.rpc('cloturer_caisse', { p_boutique: lieu.id, p_especes_comptees: lireMontant(compte), p_commentaire: commentaire.trim() || null });
    setEnvoi(false);
    if (error) { setErreur(messageErreur(error)); return; }
    setResultat(data as Cloture);
    await fait();
  }
  if (resultat) return <RapportCloture lieu={lieu} c={resultat} fermer={fermer} />;
  return (
    <Fenetre titre="Clôturer la caisse" sousTitre={`Ouverte à ${heure(etat.ouverte_le)} par ${etat.ouverte_par_nom}`} icone="cadenas" fermer={fermer} large
      pied={<>
        {erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
        <button type="button" className="bouton bouton-principal" disabled={envoi} onClick={valider}>{envoi ? 'Clôture…' : 'Clôturer la caisse'}</button>
      </>}>
      <div className="cloture">
        <dl className="cloture-detail">
          <div><dt>Fond de caisse</dt><dd>{fcfa(etat.fond)} F</dd></div>
          <div><dt>Ventes en espèces</dt><dd>+{fcfa(etat.especes)} F</dd></div>
          <div><dt>Entrées</dt><dd>+{fcfa(etat.entrees)} F</dd></div>
          <div><dt>Retraits et dépenses</dt><dd>-{fcfa((etat.retraits ?? 0) + (etat.depenses ?? 0))} F</dd></div>
          <div className="cloture-fort"><dt>Espèces attendues</dt><dd>{fcfa(attendu)} F</dd></div>
          <div><dt>TMoney</dt><dd>{fcfa(etat.tmoney)} F</dd></div>
          <div><dt>Flooz</dt><dd>{fcfa(etat.flooz)} F</dd></div>
          {(etat.mobile_autre ?? 0) > 0 && <div><dt>Mobile Money (autre)</dt><dd>{fcfa(etat.mobile_autre)} F</dd></div>}
          <div><dt>Carte</dt><dd>{fcfa(etat.carte)} F</dd></div>
          <div><dt>{etat.nb_ventes} vente{(etat.nb_ventes ?? 0) > 1 ? 's' : ''}</dt><dd>{fcfa(etat.total)} F</dd></div>
        </dl>
        <div className="formulaire">
          <label className="champ"><span>Espèces comptées dans le tiroir (FCFA)</span>
            <input type="text" inputMode="numeric" value={compte} onChange={(e) => setCompte(e.target.value)} placeholder="0" autoFocus /></label>
          {compte !== '' && (
            <p className={'cloture-ecart ' + (ecart === 0 ? 'ok' : 'manque')} role="status">
              {ecart === 0 ? 'Caisse juste : aucun écart.' : ecart < 0 ? `Il manque ${fcfa(-ecart)} FCFA.` : `Excédent de ${fcfa(ecart)} FCFA.`}
            </p>
          )}
          <label className="champ"><span>Commentaire {ecart !== 0 && compte !== '' ? <span className="requis">*</span> : <span className="discret">(facultatif)</span>}</span>
            <textarea value={commentaire} onChange={(e) => setCommentaire(e.target.value)} maxLength={300} rows={2} /></label>
        </div>
      </div>
    </Fenetre>
  );
}

/** Lignes du rapport de clôture : à l'écran, à l'impression et en PDF. */
function lignesRapport(lieu: Lieu, c: Cloture): LignePdf[] {
  const col = (g: string, d: string) => g + ' '.repeat(Math.max(1, 40 - g.length - d.length)) + d;
  return [
    { t: 'RAPPORT DE CLÔTURE DE CAISSE', gras: true, centre: true }, { t: lieu.nom, centre: true },
    { t: new Date(c.cloturee_le).toLocaleString('fr-FR'), centre: true }, { t: '-'.repeat(40) },
    { t: col('Ventes', String(c.nb_ventes)) }, { t: col('Total encaissé', fcfa(c.total_ventes) + ' F') },
    { t: '-'.repeat(40) }, { t: col('Fond de caisse', fcfa(c.fond_initial) + ' F') },
    { t: col('Ventes en espèces', '+' + fcfa(c.ventes_especes) + ' F') }, { t: col('Entrées', '+' + fcfa(c.entrees) + ' F') },
    { t: col('Retraits et dépenses', '-' + fcfa(c.sorties) + ' F') }, { t: col('Espèces attendues', fcfa(c.especes_attendues) + ' F'), gras: true },
    { t: col('Espèces comptées', fcfa(c.especes_comptees) + ' F'), gras: true }, { t: col('Écart', (c.ecart_especes > 0 ? '+' : '') + fcfa(c.ecart_especes) + ' F'), gras: true },
    { t: '-'.repeat(40) }, { t: col('TMoney', fcfa(c.tmoney_attendu) + ' F') }, { t: col('Flooz', fcfa(c.flooz_attendu) + ' F') },
    { t: col('Carte', fcfa(c.carte_attendue) + ' F') },
    ...(c.commentaire ? [{ t: '-'.repeat(40) }, { t: 'Commentaire : ' + c.commentaire }] : []),
    ...(c.annulee_le ? [{ t: '-'.repeat(40) }, { t: 'ROUVERTE le ' + new Date(c.annulee_le).toLocaleString('fr-FR'), gras: true }, { t: 'Motif : ' + (c.motif_annulation ?? '') }] : []),
  ];
}

function RapportCloture({ lieu, c, fermer }: { lieu: Lieu; c: Cloture; fermer: () => void }) {
  const lignes = lignesRapport(lieu, c);
  const nom = `cloture-${lieu.code}-${c.cloturee_le.slice(0, 10)}.pdf`;
  return (
    <Fenetre titre="Rapport de clôture" sousTitre={dateHeure(c.cloturee_le)} icone="facture" fermer={fermer}
      pied={<>
        <button type="button" className="bouton" onClick={() => window.print()}>Imprimer</button>
        <button type="button" className="bouton" onClick={() => telecharger(pdfTexte(lignes, 40), nom)}>PDF</button>
        <button type="button" className="bouton bouton-principal" onClick={fermer}>Terminer</button>
      </>}>
      <div className="zone-impression">
        <pre className="rapport-texte">{lignes.map((l) => (l.centre ? l.t.padStart(Math.floor((40 + l.t.length) / 2)) : l.t)).join('\n')}</pre>
      </div>
    </Fenetre>
  );
}

// ---- Clôtures précédentes et réouverture ----------------------------------------------
function ListeClotures({ lieu, gerante, fermer, rouverte }: { lieu: Lieu; gerante: boolean; fermer: () => void; rouverte: () => Promise<void> }) {
  const [liste, setListe] = useState<Cloture[] | null>(null);
  const [vue, setVue] = useState<Cloture | null>(null);
  const [aRouvrir, setARouvrir] = useState<Cloture | null>(null);
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState('');
  useEffect(() => {
    void supabase.from('clotures_caisse').select('*').eq('boutique_id', lieu.id).order('cloturee_le', { ascending: false }).limit(40)
      .then(({ data, error }) => { if (error) setErreur(messageErreur(error)); setListe((data as Cloture[]) ?? []); });
  }, [lieu.id]);
  const derniere = liste?.find((c) => !c.annulee_le);
  async function rouvrir() {
    if (!aRouvrir) return;
    setErreur('');
    const { error } = await supabase.rpc('rouvrir_caisse', { p_cloture: aRouvrir.id, p_motif: motif.trim() });
    if (error) { setErreur(messageErreur(error)); return; }
    await rouverte();
  }
  if (vue) return <RapportCloture lieu={lieu} c={vue} fermer={() => setVue(null)} />;
  return (
    <Fenetre titre="Clôtures de caisse" sousTitre={lieu.nom} icone="calendrier" fermer={fermer} large>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !liste.length ? <p className="discret">Aucune clôture pour l’instant.</p> : (
        <ul className="liste-simple">
          {liste.map((c) => (
            <li key={c.id} className={'ligne-cloture' + (c.annulee_le ? ' ligne-cloture-annulee' : '')}>
              <button type="button" className="ligne-cloture-corps" onClick={() => setVue(c)}>
                <strong>{dateHeure(c.cloturee_le)}</strong>
                <span className="discret petit">{c.nb_ventes} ventes · {fcfa(c.total_ventes)} F{c.annulee_le ? ' · rouverte' : ''}</span>
              </button>
              <span className={'puce ' + (c.ecart_especes === 0 ? 'puce-ok' : 'puce-alerte')}>{c.ecart_especes === 0 ? 'Juste' : `${c.ecart_especes > 0 ? '+' : ''}${fcfa(c.ecart_especes)} F`}</span>
              {gerante && c.id === derniere?.id && c.session_id && (
                <button type="button" className="outil-rond" title="Rouvrir cette caisse" aria-label="Rouvrir cette caisse" onClick={() => { setARouvrir(c); setMotif(''); }}>
                  <Icone nom="actualiser" taille={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {aRouvrir && (
        <div className="confirmation-ligne rouvrir">
          <label className="champ"><span>Motif de la réouverture (inscrit au journal)</span>
            <input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={200} placeholder="ex. Vente oubliée, erreur de comptage" autoFocus /></label>
          <span className="rangee-actions">
            <button className="bouton bouton-petit" onClick={() => setARouvrir(null)}>Annuler</button>
            <button className="bouton bouton-petit bouton-principal" disabled={motif.trim().length < 3} onClick={rouvrir}>Rouvrir la caisse</button>
          </span>
        </div>
      )}
    </Fenetre>
  );
}

/** Rappel de clôture en haut de la caisse : heure de fermeture affichée en permanence ;
 *  15 minutes avant, l'alerte passe au rouge, sonne et s'ouvre une fois par jour. */
function RappelCloture({ lieu, peutCloturer, cloturer }: { lieu: Lieu; peutCloturer: boolean; cloturer: () => void }) {
  const h = lireHoraires(lieu.horaires);
  const [maintenant, setMaintenant] = useState(() => new Date());
  const [fenetre, setFenetre] = useState(false);
  useEffect(() => { const t = setInterval(() => setMaintenant(new Date()), 20000); return () => clearInterval(t); }, []);
  const mn = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
  const t = maintenant.getHours() * 60 + maintenant.getMinutes();
  let reste: number | null = null;
  let fermee = false;
  if (h) {
    const o = mn(h.ouverture), f = mn(h.fermeture);
    reste = f - t;
    if (o > f && t >= o) reste += 1440;               // fermeture après minuit
    // Fermée parce que l'heure de fermeture est passée (pas le matin avant l'ouverture).
    fermee = !estOuverteMaintenant(h, maintenant) && (o <= f ? t >= f : t >= f && t < o);
  }
  const urgent = !!h && (fermee || (reste !== null && reste <= 15));
  const cle = `maxi-rappel-cloture-${lieu.id}-${maintenant.toLocaleDateString('en-CA')}`;
  useEffect(() => {
    if (!urgent) return;
    let deja = false;
    try { deja = !!localStorage.getItem(cle); localStorage.setItem(cle, '1'); } catch { /* */ }
    if (!deja) { bip(); setFenetre(true); }
  }, [urgent, cle]);
  const heureF = h ? h.fermeture.replace(':', ' h ') : '';
  const texte = !h ? 'Heure de fermeture non réglée : renseignez les horaires de la boutique pour recevoir le rappel de clôture.'
    : fermee ? `La boutique est fermée (fermeture à ${heureF}) : clôturez la caisse et comptez les espèces.`
    : urgent ? `Fermeture dans ${Math.max(0, reste ?? 0)} min (à ${heureF}) : clôturez la caisse.`
    : `Fermeture à ${heureF} · un rappel s’affichera 15 minutes avant pour clôturer la caisse.`;
  return (
    <>
      <section className={'rappel-cloture' + (urgent ? ' rappel-cloture-urgent' : '') + (!h ? ' rappel-cloture-vide' : '')} role={urgent ? 'alert' : 'status'}>
        <span className="rappel-cloture-icone"><Icone nom={urgent ? 'alerte' : 'cadenas'} taille={18} /></span>
        <span className="rappel-cloture-texte">{texte}</span>
        {urgent && peutCloturer && <button className="bouton bouton-petit bouton-principal" onClick={cloturer}><Icone nom="cadenas" taille={16} /> Clôturer</button>}
      </section>
      {fenetre && (
        <Fenetre titre="Clôturez la caisse" sousTitre={texte} icone="cadenas" fermer={() => setFenetre(false)}
          pied={<><button className="bouton" onClick={() => setFenetre(false)}>Plus tard</button>
            {peutCloturer && <button className="bouton bouton-principal" onClick={() => { setFenetre(false); cloturer(); }}><Icone nom="cadenas" taille={16} /> Clôturer maintenant</button>}</>}>
          <p>Avant de partir : comptez les espèces, vérifiez les paiements Mobile Money, puis clôturez la caisse.{!peutCloturer ? ' Prévenez la gérante si vous ne pouvez pas clôturer vous-même.' : ''}</p>
        </Fenetre>
      )}
    </>
  );
}
