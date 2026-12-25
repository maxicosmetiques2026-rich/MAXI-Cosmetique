import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { lireMontant } from '../Module';
import { pdfTexte, telecharger, type LignePdf } from '../pdf';
import { FiltrePeriode, periodeMois, type Periode } from '../Periode';
import { bip, codeScanne, ScanCamera, useDouchette } from '../Scanner';
import { messageErreur, supabase } from '../supabase';
import { useSession } from '../session';
import { avecCopie, executerOuGarder } from '../fileVentes';
import { chargerCouts } from '../couts';
import { toutLire } from '../lectureEntiere';
import { memeCode } from '../etiquettes';
import { CHAMPS_CATEGORIE, CHAMPS_PRODUIT, categoriesDeLEnseigne, FormProduit, type Categorie, type Produit } from './Stock';
import { ChoixCategorie } from './Packs';
import { confirmer } from '../Confirmation';

// Compléments du stock : fournisseurs, réceptions (avec scan, lots et corrections),
// inventaires, alertes et lots. Chaque écran lit la base avec les droits du compte ;
// toutes les écritures passent par les fonctions contrôlées de la base.

const fcfa = (n: number | string | null | undefined) => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n ?? 0)));
const jour = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const nomProduit = (p: Pick<Produit, 'nom' | 'variante'>) => [p.nom, p.variante].filter(Boolean).join(' ');
const aujourdhui = () => new Date().toLocaleDateString('en-CA');

export interface Fournisseur {
  id: string; nom: string; societe: string | null; telephone: string | null; email: string | null; adresse: string | null; note: string | null; actif: boolean;
}

export function useFournisseurs(actif = true) {
  const [liste, setListe] = useState<Fournisseur[] | null>(null);
  const charger = useCallback(async () => {
    const { data } = await avecCopie('fournisseurs', () => supabase.from('fournisseurs').select('id, nom, societe, telephone, email, adresse, note, actif').order('nom'));
    setListe((data as Fournisseur[]) ?? []);
  }, []);
  useEffect(() => { if (actif) void charger(); }, [actif, charger]);
  return { fournisseurs: liste, recharger: charger };
}

// ---- Saisie par scan (caméra, douchette) ou par recherche --------------------------------
/** Champ unique : la douchette y tape le code puis Entrée ; sinon on cherche par nom ou référence. */
export function ChampScan({ produits, surProduit, surInconnu, actif = true, placeholder = 'Scanner ou chercher un produit', boutonAjouter = false }: {
  produits: Produit[]; surProduit: (p: Produit) => void; actif?: boolean; placeholder?: string;
  /** Bouton « Ajouter » pour une saisie entièrement à la main (sans douchette ni caméra). */ boutonAjouter?: boolean;
  /** Code scanné inconnu (ou recherche sans résultat) : par exemple, créer le produit. */ surInconnu?: (code: string) => void;
}) {
  const [q, setQ] = useState('');
  const [camera, setCamera] = useState(false);
  const [erreur, setErreur] = useState('');
  const champ = useRef<HTMLInputElement>(null);
  const parCode = useCallback((code: string) => {
    const c = codeScanne(code);
    const p = produits.find((x) => memeCode(c, x.code_barres) || (x.reference && x.reference.toUpperCase() === c.toUpperCase()));
    if (!p) {
      if (surInconnu && /^[0-9]{8,14}$/.test(c)) { setErreur(''); surInconnu(c); return true; }
      setErreur(`Code ${c} inconnu : cherchez le produit par son nom.`); return false;
    }
    setErreur(''); bip(); surProduit(p); return true;
  }, [produits, surProduit, surInconnu]);
  useDouchette((c) => { parCode(c); }, actif && !camera);
  const suggestions = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return produits.filter((p) => [p.nom, p.marque, p.variante, p.code_barres, p.reference].some((v) => v?.toLowerCase().includes(t))).slice(0, 8);
  }, [q, produits]);
  function valider(e: FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    if (parCode(q)) { setQ(''); return; }
    if (suggestions.length === 1 || (boutonAjouter && suggestions.length > 1)) { setErreur(''); surProduit(suggestions[0]); setQ(''); }
    else if (!suggestions.length && surInconnu) { setErreur(''); surInconnu(q.trim()); setQ(''); }
  }
  return (
    <div className="champ-scan">
      <form className="caisse-recherche" onSubmit={valider}>
        <span className="caisse-recherche-champ">
          <Icone nom="recherche" taille={18} />
          <input ref={champ} value={q} onChange={(e) => { setQ(e.target.value); setErreur(''); }} placeholder={placeholder} aria-label={placeholder} inputMode="search" />
        </span>
        {boutonAjouter && <button type="submit" className="bouton caisse-ajouter" disabled={!q.trim()} title="Ajouter le produit tapé (le premier de la liste)"><Icone nom="ajouter" taille={18} /> Ajouter</button>}
        <button type="button" className="bouton bouton-principal caisse-scan" onClick={() => setCamera(true)}><Icone nom="oeil" taille={18} /> Scanner</button>
      </form>
      {!!suggestions.length && (
        <ul className="suggestions" role="listbox" aria-label="Produits trouvés">
          {suggestions.map((p) => (
            <li key={p.id}><button type="button" onClick={() => { surProduit(p); setQ(''); champ.current?.focus(); }}>
              <strong>{nomProduit(p)}</strong><span className="discret petit">{[p.marque, p.reference, p.code_barres].filter(Boolean).join(' · ')}</span>
            </button></li>
          ))}
        </ul>
      )}
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {camera && <ScanCamera surCode={(c) => { parCode(c); }} fermer={() => { setCamera(false); champ.current?.focus(); }} />}
    </div>
  );
}

// ---- Photo d'un produit ---------------------------------------------------------------
/** Réduit la photo (800 px, WebP) pour rester sous la limite de 2 Mo du compartiment. */
export async function compresser(fichier: File): Promise<Blob> {
  const img = await createImageBitmap(fichier);
  const echelle = Math.min(1, 800 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * echelle); c.height = Math.round(img.height * echelle);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('Image illisible'))), 'image/webp', 0.82));
}
export async function envoyerPhoto(produit: string, fichier: File) {
  const blob = await compresser(fichier);
  const chemin = `${produit}/${crypto.randomUUID()}.webp`;
  const { error } = await supabase.storage.from('produits').upload(chemin, blob, { contentType: 'image/webp', upsert: false });
  if (error) throw new Error(error.message);
  return chemin;
}
export function PhotoProduit({ chemin, nom, taille = 120 }: { chemin: string | null | undefined; nom: string; taille?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!chemin) return;
    if (/^https?:/.test(chemin)) { setUrl(chemin); return; }
    void supabase.storage.from('produits').createSignedUrl(chemin, 3600).then(({ data }) => setUrl(data?.signedUrl ?? null));
  }, [chemin]);
  if (!chemin) return <span className="photo-produit photo-vide" style={{ width: taille, height: taille }} aria-hidden="true"><Icone nom="stock" taille={Math.round(taille / 3)} /></span>;
  return url ? <img className="photo-produit" src={url} alt={nom} style={{ width: taille, height: taille }} />
    : <span className="photo-produit photo-vide" style={{ width: taille, height: taille }} aria-busy="true" />;
}

// ---- Fournisseurs ------------------------------------------------------------------------
export function Fournisseurs({ peutGerer, peutArchiver }: { peutGerer: boolean; peutArchiver: boolean }) {
  const { fournisseurs, recharger } = useFournisseurs();
  const [q, setQ] = useState('');
  const [voirArchives, setVoirArchives] = useState(false);
  const [edition, setEdition] = useState<Fournisseur | 'nouveau' | null>(null);
  const [fiche, setFiche] = useState<Fournisseur | null>(null);
  if (!fournisseurs) return <p className="discret" aria-busy="true">Chargement…</p>;
  const t = q.trim().toLowerCase();
  const visibles = fournisseurs.filter((f) => (voirArchives || f.actif)
    && (!t || [f.nom, f.societe, f.telephone, f.email].some((v) => v?.toLowerCase().includes(t))));
  return (
    <section className="pile-serree">
      <div className="stock-filtres">
        <label className="champ champ-recherche"><span className="sr">Rechercher un fournisseur</span><Icone nom="recherche" taille={18} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, société, téléphone…" inputMode="search" /></label>
        <label className="case"><input type="checkbox" checked={voirArchives} onChange={(e) => setVoirArchives(e.target.checked)} /> Archivés aussi</label>
        {peutGerer && <button className="bouton bouton-principal" onClick={() => setEdition('nouveau')}><Icone nom="ajouter" taille={18} /> Nouveau fournisseur</button>}
      </div>
      {!visibles.length ? <div className="vide"><p>{fournisseurs.length ? 'Aucun fournisseur ne correspond.' : 'Aucun fournisseur enregistré.'}</p></div> : (
        <ul className="liste">
          {visibles.map((f) => (
            <li key={f.id} className={'ligne ligne-bouton' + (f.actif ? '' : ' ligne-archivee')} role="button" tabIndex={0}
              onClick={() => setFiche(f)} onKeyDown={(e) => { if (e.key === 'Enter') setFiche(f); }}>
              <div className="ligne-principal">
                <span className="ligne-titre">{f.nom}{!f.actif && <span className="puce">Archivé</span>}</span>
                <span className="discret petit">{[f.societe, f.telephone, f.email].filter(Boolean).join(' · ')}</span>
              </div>
              <Icone nom="fleche" taille={18} />
            </li>
          ))}
        </ul>
      )}
      {edition && <FormFournisseur fournisseur={edition === 'nouveau' ? null : edition} fermer={() => setEdition(null)} apres={async () => { setEdition(null); await recharger(); }} />}
      {fiche && <FicheFournisseur f={fiche} peutGerer={peutGerer} peutArchiver={peutArchiver} fermer={() => setFiche(null)}
        modifier={() => { setEdition(fiche); setFiche(null); }} apres={async () => { setFiche(null); await recharger(); }} />}
    </section>
  );
}

function FormFournisseur({ fournisseur, fermer, apres }: { fournisseur: Fournisseur | null; fermer: () => void; apres: () => Promise<void> }) {
  const [f, setF] = useState({ nom: fournisseur?.nom ?? '', societe: fournisseur?.societe ?? '', telephone: fournisseur?.telephone ?? '',
    email: fournisseur?.email ?? '', adresse: fournisseur?.adresse ?? '', note: fournisseur?.note ?? '' });
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const champ = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  async function valider() {
    if (f.nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return setErreur('Adresse e-mail invalide.');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('enregistrer_fournisseur', { p_id: fournisseur?.id ?? null, p_nom: f.nom, p_societe: f.societe,
      p_telephone: f.telephone, p_email: f.email, p_adresse: f.adresse, p_note: f.note });
    setEnvoi(false);
    if (error) return setErreur(error.code === '23505' ? 'Un fournisseur actif porte déjà ce nom.' : messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre={fournisseur ? 'Modifier le fournisseur' : 'Nouveau fournisseur'} icone="boutiques" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
        <button type="button" className="bouton bouton-principal" disabled={envoi} onClick={valider}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button></>}>
      <div className="formulaire">
        <div className="grille-champs">
          <label className="champ"><span>Nom du contact <span className="requis">*</span></span><input {...champ('nom')} maxLength={120} autoFocus /></label>
          <label className="champ"><span>Société</span><input {...champ('societe')} maxLength={120} /></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Téléphone</span><input {...champ('telephone')} type="tel" inputMode="tel" maxLength={30} /></label>
          <label className="champ"><span>E-mail</span><input {...champ('email')} type="email" inputMode="email" maxLength={120} /></label>
        </div>
        <label className="champ"><span>Adresse</span><input {...champ('adresse')} maxLength={200} /></label>
        <label className="champ"><span>Informations complémentaires</span><textarea {...champ('note')} maxLength={500} rows={3} /></label>
      </div>
    </Fenetre>
  );
}

function FicheFournisseur({ f, peutGerer, peutArchiver, fermer, modifier, apres }: {
  f: Fournisseur; peutGerer: boolean; peutArchiver: boolean; fermer: () => void; modifier: () => void; apres: () => Promise<void>;
}) {
  const [recs, setRecs] = useState<{ id: string; recue_le: string; numero_document: string | null; nb_unites: number; montant_total: number; boutique: { nom: string } | null }[] | null>(null);
  const [produits, setProduits] = useState<{ id: string; nom: string; variante: string | null }[]>([]);
  const [erreur, setErreur] = useState('');
  useEffect(() => {
    void Promise.all([
      supabase.from('receptions').select('id, recue_le, numero_document, nb_unites, montant_total, boutique:boutiques(nom)').eq('fournisseur_id', f.id).order('recue_le', { ascending: false }).limit(200),
      supabase.from('produits').select('id, nom, variante').eq('fournisseur_id', f.id).eq('actif', true).order('nom').limit(200),
    ]).then(([r, p]) => { setRecs((r.data ?? []) as unknown as NonNullable<typeof recs>); setProduits((p.data ?? []) as typeof produits); });
  }, [f.id]);
  const total = recs?.reduce((s, r) => s + Number(r.montant_total), 0) ?? 0;
  async function archiver() {
    const { error } = await supabase.rpc('archiver_fournisseur', { p_id: f.id, p_actif: !f.actif });
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre={f.nom} sousTitre={[f.societe, f.actif ? null : 'Archivé'].filter(Boolean).join(' · ') || 'Fournisseur'} icone="boutiques" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        {peutArchiver && <button className="bouton" onClick={archiver}>{f.actif ? 'Archiver' : 'Réactiver'}</button>}
        {peutGerer && <button className="outil-rond" title="Modifier le fournisseur" aria-label="Modifier le fournisseur" onClick={modifier}><Icone nom="crayon" taille={18} /></button>}
        <button className="bouton bouton-principal" onClick={fermer}>Fermer</button></>}>
      <div className="bento-details">
        <dl className="fiche-grille">
          <div><dt>Téléphone</dt><dd>{f.telephone ?? '·'}</dd></div>
          <div><dt>E-mail</dt><dd>{f.email ?? '·'}</dd></div>
          <div><dt>Adresse</dt><dd>{f.adresse ?? '·'}</dd></div>
          <div><dt>Réceptions</dt><dd>{recs?.length ?? '…'}</dd></div>
          <div><dt>Montant des achats</dt><dd>{fcfa(total)} F</dd></div>
          <div><dt>Produits associés</dt><dd>{produits.length}</dd></div>
        </dl>
        {f.note && <p className="discret">{f.note}</p>}
        <h4>Historique des réceptions</h4>
        {!recs ? <p className="discret" aria-busy="true">Chargement…</p> : !recs.length ? <p className="discret">Aucun arrivage de ce fournisseur.</p> : (
          <ul className="liste-simple">
            {recs.map((r) => <li key={r.id}><span>{jour(r.recue_le)} · {r.boutique?.nom}{r.numero_document ? ` · ${r.numero_document}` : ''}</span><strong>{r.nb_unites} u. · {fcfa(r.montant_total)} F</strong></li>)}
          </ul>
        )}
        {!!produits.length && <><h4>Produits</h4><p className="discret petit">{produits.map((p) => nomProduit(p)).join(' · ')}</p></>}
      </div>
    </Fenetre>
  );
}

// ---- Réceptions ----------------------------------------------------------------------------
interface LigneRec { cle: number; pid: string; quantite: number; cout: string; lot: string; peremption: string; prix: string }

export interface Arrivage {
  id: string; boutique_id: string; fournisseur_id: string | null; numero: string | null; colis: string | null; recu_le: string; commentaire: string | null;
  lignes: { produit_id: string; quantite: number; cout_unitaire?: number | null; lot?: string | null; peremption?: string | null; prix?: number | null }[];
  maj_le: string;
}

/** Arrivages commencés et pas encore validés dans ce lieu (on les reprend pour scanner). */
export function useArrivages(lieu: string, actif = true) {
  const [liste, setListe] = useState<Arrivage[]>([]);
  const charger = useCallback(async () => {
    const { data } = await supabase.from('arrivages').select('*').eq('boutique_id', lieu).order('maj_le', { ascending: false });
    setListe((data ?? []) as Arrivage[]);
  }, [lieu]);
  useEffect(() => { if (actif) void charger(); }, [actif, charger]);
  return { arrivages: liste, recharger: charger };
}

// Arrivage en deux temps : 1. le colis (fournisseur, bon, références), enregistré tout de suite ;
// 2. les articles, scannés maintenant ou plus tard. Un code inconnu se crée sur place.
// Prix de vente, prix d'achat et catégorie restent facultatifs. À la validation, le stock s'ajoute.
export function FormReception({ lieu, produits: produitsLieu, fermer, apres, arrivage }: {
  lieu: Lieu; produits: Produit[]; fermer: () => void; apres: () => Promise<void>; arrivage?: Arrivage;
}) {
  const { fournisseurs } = useFournisseurs();
  const { profil } = useSession();
  // Le coût d'achat ne se saisit que par la directrice et l'assistante.
  const saisitAchat = profil?.role === 'super_admin';
  // Prix de vente : la direction seulement.
  const peutPrix = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';
  const id = useRef(arrivage?.id ?? crypto.randomUUID());
  const [etape, setEtape] = useState<'colis' | 'articles' | 'paiement'>(arrivage ? 'articles' : 'colis');
  // Paiement au fournisseur : tout, une partie ou rien (à crédit).
  const [regle, setRegle] = useState<'tout' | 'partie' | 'rien'>('tout');
  const [montantTotal, setMontantTotal] = useState('');
  const [montantPaye, setMontantPaye] = useState('');
  const [modePaiement, setModePaiement] = useState('especes');
  const [echeance, setEcheance] = useState('');
  const [comptes, setComptes] = useState<{ id: string; nom: string; type: string; actif: boolean; solde: number }[]>([]);
  const [compte, setCompte] = useState('');
  const [fournisseurNom, setFournisseurNom] = useState('');
  useEffect(() => {
    if (arrivage?.fournisseur_id && fournisseurs) setFournisseurNom(fournisseurs.find((f) => f.id === arrivage.fournisseur_id)?.nom ?? '');
  }, [arrivage?.fournisseur_id, fournisseurs]);
  const [numero, setNumero] = useState(arrivage?.numero ?? '');
  const [colis, setColis] = useState(arrivage?.colis ?? '');
  const [date, setDate] = useState(arrivage?.recu_le ?? aujourdhui());
  const [commentaire, setCommentaire] = useState(arrivage?.commentaire ?? '');
  const [crees, setCrees] = useState<Produit[]>([]);
  const produits = useMemo(() => [...produitsLieu, ...crees.filter((c) => !produitsLieu.some((p) => p.id === c.id))], [produitsLieu, crees]);
  const produit = (pid: string) => produits.find((p) => p.id === pid);
  const [lignes, setLignes] = useState<LigneRec[]>(() => (arrivage?.lignes ?? []).map((l) => ({
    cle: Math.random(), pid: l.produit_id, quantite: l.quantite, cout: l.cout_unitaire != null ? String(l.cout_unitaire) : '',
    lot: l.lot ?? '', peremption: l.peremption ?? '', prix: l.prix != null ? String(l.prix) : '',
  })));
  const [categories, setCategories] = useState<Categorie[]>([]);
  // Lignes dont le produit a été supprimé du catalogue depuis le début de l'arrivage (ex. doublon supprimé) : le serveur
  // refuserait la validation (« Produit inconnu ou retiré du catalogue »). On les montre avec leur nom pour les retirer.
  const retirees = lignes.filter((l) => !produit(l.pid));
  const [nomsRetires, setNomsRetires] = useState<Record<string, string>>({});
  const clesRetirees = [...new Set(retirees.map((l) => l.pid))].sort().join(',');
  useEffect(() => {
    if (!clesRetirees) return;
    void Promise.all([supabase.from('produits').select(CHAMPS_PRODUIT + ', actif').in('id', clesRetirees.split(',')), chargerCouts()])
      .then(([{ data }, couts]) => {
        const l = (data ?? []) as unknown as (Produit & { actif: boolean })[];
        setNomsRetires(Object.fromEntries(l.map((x) => [x.id, x.variante ? `${x.nom} ${x.variante}` : x.nom])));
        // Produit remis au catalogue depuis le chargement de l'écran : il redevient utilisable sans recharger.
        const revenus = l.filter((x) => x.actif).map((x) => ({ ...x, prix_achat: couts[x.id] ?? null }));
        if (revenus.length) setCrees((c) => [...c, ...revenus.filter((x) => !c.some((y) => y.id === x.id))]);
      });
  }, [clesRetirees]);
  const messageRetirees = () => `${retirees.length} ligne${retirees.length > 1 ? 's' : ''} ${retirees.length > 1 ? 'concernent des produits supprimés' : 'concerne un produit supprimé'} du catalogue depuis le début de cet arrivage`
    + ` (${[...new Set(retirees.map((l) => nomsRetires[l.pid] ?? 'produit supprimé'))].join(', ')}) : retirez ${retirees.length > 1 ? 'ces lignes' : 'cette ligne'} et scannez le bon produit.`;
  const retirerLignesRetirees = () => setLignes((ls) => ls.filter((l) => produit(l.pid)));
  useEffect(() => { void supabase.from('categories').select(CHAMPS_CATEGORIE).eq('actif', true).order('ordre').then(({ data }) => setCategories(categoriesDeLEnseigne((data ?? []) as Categorie[], lieu.enseigne_id))); }, [lieu.enseigne_id]);
  const cheminCat = (cid: string) => { const c = categories.find((x) => x.id === cid); const p = c?.parent_id ? categories.find((x) => x.id === c.parent_id) : null; return p ? `${p.nom} › ${c!.nom}` : c?.nom ?? ''; };
  const [inconnu, setInconnu] = useState<string | null>(null);
  const cleCategorie = 'maxi-arrivage-categorie-' + id.current;
  const [categorieArrivage, setCategorieArrivage] = useState(() => { try { return localStorage.getItem(cleCategorie) ?? ''; } catch { return ''; } });
  useEffect(() => { try { if (categorieArrivage) localStorage.setItem(cleCategorie, categorieArrivage); else localStorage.removeItem(cleCategorie); } catch { /* */ } }, [categorieArrivage, cleCategorie]);
  const [erreur, setErreur] = useState('');
  const [etat, setEtat] = useState('');
  const [envoi, setEnvoi] = useState(false);

  // Dernier produit scanné : la liste défile jusqu'à lui et le met en évidence un instant.
  const [dernier, setDernier] = useState<{ pid: string; n: number } | null>(null);
  const listeArticles = useRef<HTMLElement>(null);
  const ajouter = useCallback((p: Produit) => {
    setDernier((d) => ({ pid: p.id, n: (d?.n ?? 0) + 1 }));
    setLignes((ls) => {
      const i = ls.map((l) => l.pid).lastIndexOf(p.id);
      if (i >= 0) return ls.map((l, k) => (k === i ? { ...l, quantite: l.quantite + 1 } : l));
      return [...ls, { cle: Math.random(), pid: p.id, quantite: 1, cout: p.prix_achat != null ? String(p.prix_achat) : '', lot: '', peremption: '', prix: String(p.prix_vente ?? '') }];
    });
  }, []);
  useEffect(() => {
    if (!dernier) return;
    const lignesDom = listeArticles.current?.querySelectorAll<HTMLElement>(`[data-pid="${dernier.pid}"]`);
    lignesDom?.[lignesDom.length - 1]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [dernier]);
  const maj = (cle: number, c: Partial<LigneRec>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...c } : l)));
  const total = lignes.reduce((s, l) => s + lireMontant(l.cout) * l.quantite, 0);
  const unites = lignes.reduce((s, l) => s + l.quantite, 0);
  // Lignes sans coût d'achat : elles comptent 0 F dans le total, on le signale.
  const sansCout = lignes.filter((l) => lireMontant(l.cout) <= 0).length;
  const versServeur = (ls: LigneRec[]) => ls.map((l) => ({ produit_id: l.pid, quantite: l.quantite, cout_unitaire: !saisitAchat || l.cout === '' ? null : lireMontant(l.cout),
    lot: l.lot || null, peremption: l.peremption || null, prix: l.prix === '' ? null : lireMontant(l.prix) }));
  const entete = () => ({ id: id.current, boutique: lieu.id, fournisseur_nom: fournisseurNom.trim() || null, numero, colis, date, commentaire });

  // Les articles scannés sont gardés sur le serveur au fil de l'eau : on peut fermer et reprendre plus tard.
  const premier = useRef(true);
  // Validation ou abandon lancés : plus aucun enregistrement automatique (il recréerait l'arrivage).
  const termine = useRef(false);
  const minuterie = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (etape === 'colis' || termine.current) return;
    if (premier.current) { premier.current = false; return; }
    const t = setTimeout(() => {
      if (termine.current) return;
      void supabase.rpc('enregistrer_arrivage', { p: { ...entete(), lignes: versServeur(lignes) } })
        .then(({ error }) => setEtat(error ? 'Pas de connexion : les articles restent sur cet écran.' : 'Enregistré'));
    }, 900);
    minuterie.current = t;
    return () => clearTimeout(t);
  }, [lignes, etape]); // eslint-disable-line react-hooks/exhaustive-deps

  async function enregistrerColis() {
    setErreur(''); setEnvoi(true);
    const { error } = await supabase.rpc('enregistrer_arrivage', { p: { ...entete(), lignes: versServeur(lignes) } });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    setEtape('articles'); setEtat('Arrivage enregistré : scannez les articles maintenant ou plus tard.');
  }

  function versPaiement() {
    setErreur('');
    if (!lignes.length) return setErreur('Scannez ou ajoutez au moins un produit.');
    if (retirees.length) return setErreur(messageRetirees());
    if (lignes.some((l) => !Number.isInteger(l.quantite) || l.quantite <= 0)) return setErreur('Chaque quantité doit être un nombre entier positif.');
    if (!montantTotal && saisitAchat && total > 0) setMontantTotal(String(total));
    if (saisitAchat && !comptes.length) {
      void supabase.rpc('comptes_soldes').then(({ data }) => {
        const l = ((data ?? []) as typeof comptes).filter((c) => c.actif);
        setComptes(l); setCompte((c) => c || l.find((x) => x.type === 'caisse')?.id || l[0]?.id || '');
      });
    }
    setEtape('paiement');
  }

  async function valider(noterPaiement = true) {
    setErreur('');
    if (!lignes.length) return setErreur('Scannez ou ajoutez au moins un produit.');
    if (retirees.length) return setErreur(messageRetirees());
    if (lignes.some((l) => !Number.isInteger(l.quantite) || l.quantite <= 0)) return setErreur('Chaque quantité doit être un nombre entier positif.');
    let paiement: Record<string, unknown> | null = null;
    if (noterPaiement) {
      const tot = lireMontant(montantTotal);
      const paye = regle === 'tout' ? tot : regle === 'rien' ? 0 : lireMontant(montantPaye);
      if (!fournisseurNom.trim()) return setErreur('Indiquez le fournisseur pour noter le paiement.');
      if (tot <= 0) return setErreur('Indiquez le montant total de la facture du fournisseur.');
      if (regle === 'partie' && (paye <= 0 || paye >= tot)) return setErreur('Le montant payé doit être entre 0 et le total.');
      paiement = { total: tot, paye, mode: modePaiement, echeance: regle === 'tout' ? null : echeance || null, compte: saisitAchat && paye > 0 ? compte || null : null };
    }
    setEnvoi(true);
    termine.current = true; clearTimeout(minuterie.current);
    // Prix de vente changés pendant la réception.
    if (peutPrix) {
      for (const l of lignes) {
        const p = produit(l.pid); const n = l.prix === '' ? null : lireMontant(l.prix);
        if (p && n !== null && n !== p.prix_vente && !p.est_pack) {
          const { error } = await supabase.rpc('definir_prix_vente', { p_produit: p.id, p_prix: n });
          if (error) { setEnvoi(false); termine.current = false; return setErreur(`${nomProduit(p)} : ${messageErreur(error)}`); }
        }
      }
    }
    const s = await supabase.rpc('enregistrer_arrivage', { p: { ...entete(), lignes: versServeur(lignes) } });
    if (s.error && !navigator.onLine) {
      // Hors connexion : la réception part dès le retour du réseau, jamais deux fois.
      const r = await executerOuGarder({ id: id.current, nature: 'reception', lieu, libelle: `${unites} unité(s)${numero ? ` · ${numero}` : ''}`, args: {
        boutique: lieu.id, numero, date, commentaire, lignes: versServeur(lignes) } });
      setEnvoi(false);
      if (r.erreur) return setErreur(r.erreur);
      return apres();
    }
    if (s.error) { setEnvoi(false); termine.current = false; return setErreur(messageErreur(s.error)); }
    const { error } = await supabase.rpc('valider_arrivage', { p_id: id.current, p_paiement: paiement });
    setEnvoi(false);
    if (error) { termine.current = false; return setErreur(messageErreur(error)); }
    try { localStorage.removeItem(cleCategorie); } catch { /* */ }
    await apres();
  }

  async function abandonner() {
    if (!(await confirmer('Abandonner cet arrivage ? Les articles scannés ne seront pas ajoutés au stock.', { titre: 'Abandonner l’arrivage', bouton: 'Oui, abandonner' }))) return;
    termine.current = true; clearTimeout(minuterie.current);
    await supabase.rpc('abandonner_arrivage', { p_id: id.current });
    await apres();
  }

  const nbColis = colis.split(/\n|,|;/).map((x) => x.trim()).filter(Boolean).length;
  if (etape === 'colis') return (
    <Fenetre titre="Nouvel arrivage" sousTitre={`${lieu.nom} · étape 1 sur 3 : le colis`} icone="stock" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
        <button type="button" className="bouton bouton-principal" disabled={envoi} onClick={() => void enregistrerColis()}>{envoi ? 'Enregistrement…' : 'Enregistrer et scanner les articles'}</button></>}>
      <div className="formulaire operation">
        <p className="discret petit">Tout est facultatif. Enregistrez l’arrivage dès que le colis arrive ; les articles se scannent ensuite, tout de suite ou plus tard.</p>
        <div className="grille-champs">
          <label className="champ"><span>Fournisseur</span>
            <input value={fournisseurNom} onChange={(e) => setFournisseurNom(e.target.value)} list="liste-fournisseurs" maxLength={120} placeholder="Nom du fournisseur (nouveau ou existant)" />
            <datalist id="liste-fournisseurs">{(fournisseurs ?? []).filter((f) => f.actif).map((f) => <option key={f.id} value={f.nom} />)}</datalist>
          </label>
          <label className="champ"><span>N° de facture ou de bon de livraison</span><input value={numero} onChange={(e) => setNumero(e.target.value)} maxLength={60} placeholder="ex. BL-2026-118" /></label>
        </div>
        <label className="champ"><span>Références des colis {nbColis > 0 && <span className="discret">({nbColis} colis)</span>}</span>
          <textarea value={colis} onChange={(e) => setColis(e.target.value)} maxLength={500} rows={3} placeholder={'Une référence par ligne\nex. COLIS-0412\nCOLIS-0413'} /></label>
        <label className="champ"><span>Catégorie des produits <span className="discret">(facultatif : pour un arrivage d’une seule catégorie, ex. tous les parfums)</span></span>
          <ChoixCategorie categories={categories} valeur={categorieArrivage} onChange={setCategorieArrivage} chemin={cheminCat} videLibelle="Mélangée (choisir à chaque produit)" /></label>
        <div className="grille-champs">
          <label className="champ"><span>Date de réception</span><input type="date" value={date} max={aujourdhui()} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="champ"><span>Commentaire</span><input value={commentaire} onChange={(e) => setCommentaire(e.target.value)} maxLength={500} placeholder="État du colis, remarque…" /></label>
        </div>
      </div>
    </Fenetre>
  );

  if (etape === 'paiement') {
    const tot = lireMontant(montantTotal);
    const paye = regle === 'tout' ? tot : regle === 'rien' ? 0 : lireMontant(montantPaye);
    const reste = Math.max(0, tot - paye);
    return (
      <Fenetre titre="Arrivage : le paiement" sousTitre={`${lieu.nom} · étape 3 sur 3 · ${unites} unité${unites > 1 ? 's' : ''}${fournisseurNom ? ` · ${fournisseurNom}` : ''}`} icone="argent" fermer={fermer} large
        pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
          <button type="button" className="bouton" onClick={() => setEtape('articles')}><Icone nom="retour" taille={16} /> Articles</button>
          <button type="button" className="bouton" disabled={envoi} onClick={() => void valider(false)} title="Ajouter au stock sans noter de facture">Sans paiement</button>
          <button type="button" className="bouton bouton-principal" disabled={envoi} onClick={() => void valider(true)}>{envoi ? 'Enregistrement…' : 'Valider : ajouter au stock'}</button></>}>
        <div className="formulaire operation paiement-arrivage">
          <label className="champ"><span>Fournisseur</span>
            <input value={fournisseurNom} onChange={(e) => setFournisseurNom(e.target.value)} list="liste-fournisseurs-p" maxLength={120} placeholder="Nom du fournisseur" />
            <datalist id="liste-fournisseurs-p">{(fournisseurs ?? []).filter((f) => f.actif).map((f) => <option key={f.id} value={f.nom} />)}</datalist>
          </label>
          <div className="paiement-choix" role="radiogroup" aria-label="Ce qui a été payé au fournisseur">
            {([['tout', 'pointage', 'Tout payé', 'La facture est soldée'], ['partie', 'argent', 'Payé en partie', 'Le reste devient une dette'],
              ['rien', 'calendrier', 'Rien payé', 'À crédit : tout reste à payer']] as const).map(([v, ic, t, aide]) => (
              <button key={v} type="button" role="radio" aria-checked={regle === v} className={'paiement-option' + (regle === v ? ' actif' : '')} onClick={() => setRegle(v)}>
                <span className="paiement-option-icone"><Icone nom={ic} taille={18} /></span><strong>{t}</strong><small>{aide}</small>
              </button>
            ))}
          </div>
          <div className="grille-champs">
            <label className="champ"><span>Montant total de la facture (FCFA)</span>
              <input inputMode="numeric" value={montantTotal} onChange={(e) => setMontantTotal(e.target.value)} placeholder="ex. 250 000" /></label>
            {regle === 'partie' && <label className="champ"><span>Montant payé maintenant</span>
              <input inputMode="numeric" value={montantPaye} onChange={(e) => setMontantPaye(e.target.value)} placeholder="ex. 100 000" autoFocus /></label>}
            {regle !== 'rien' && <label className="champ"><span>Mode de paiement</span>
              <select value={modePaiement} onChange={(e) => setModePaiement(e.target.value)}>
                <option value="especes">Espèces</option><option value="mobile">Mobile Money</option><option value="virement">Virement</option><option value="cheque">Chèque</option>
              </select></label>}
            {saisitAchat && regle !== 'rien' && !!comptes.length && <label className="champ"><span>Payé depuis</span>
              <select value={compte} onChange={(e) => setCompte(e.target.value)}>{comptes.map((c) => <option key={c.id} value={c.id}>{c.nom} · {fcfa(c.solde)} F</option>)}</select></label>}
            {regle !== 'tout' && <label className="champ"><span>Échéance du reste <span className="discret">(par défaut : délai des paramètres)</span></span>
              <input type="date" value={echeance} min={date} onChange={(e) => setEcheance(e.target.value)} /></label>}
          </div>
          {tot > 0 && (
            <dl className="paiement-resume">
              <div><dt>Total</dt><dd>{fcfa(tot)} F</dd></div>
              <div><dt>Payé</dt><dd>{fcfa(paye)} F</dd></div>
              <div className={reste > 0 ? 'paiement-reste' : 'paiement-solde'}><dt>Reste à payer</dt><dd>{fcfa(reste)} F</dd></div>
            </dl>
          )}
          <p className="discret petit"><Icone nom="facture" taille={14} /> La facture du fournisseur est créée dans E-Dépenses › Factures{reste > 0 ? ' ; le reste à payer y apparaît en dette et la direction est prévenue' : ''}.
            {!saisitAchat && paye > 0 ? ' Le paiement fait à la réception sera confirmé par la direction.' : ''}</p>
        </div>
      </Fenetre>
    );
  }

  return (
    <Fenetre titre="Arrivage : articles" sousTitre={`${lieu.nom} · étape 2 sur 3${fournisseurNom ? ` · ${fournisseurNom}` : ''}${numero ? ` · ${numero}` : ''}${nbColis ? ` · ${nbColis} colis` : ''}`} icone="stock" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <span className="discret petit pied-recap">{unites} unité{unites > 1 ? 's' : ''}{saisitAchat ? ` · coût d’achat ${fcfa(total)} FCFA` : ''}
          {saisitAchat && sansCout > 0 && <strong className="recap-sans-cout"> · {sansCout} ligne{sansCout > 1 ? 's' : ''} sans coût (comptée{sansCout > 1 ? 's' : ''} 0 F)</strong>}
          {etat ? ` · ${etat}` : ''}</span>
        <button type="button" className="bouton" onClick={() => void abandonner()} title="Supprimer cet arrivage">Abandonner</button>
        <button type="button" className="bouton" onClick={() => setEtape('colis')}>Modifier le colis</button>
        <button type="button" className="bouton" onClick={fermer}>Continuer plus tard</button>
        <button type="button" className="bouton bouton-principal" disabled={envoi || !lignes.length} onClick={versPaiement}>Suivant : le paiement <Icone nom="fleche" taille={16} /></button></>}>
      <div className="formulaire operation">
        {categorieArrivage && <p className="puce puce-categorie-arrivage">Nouveaux produits rangés dans : <strong>{cheminCat(categorieArrivage)}</strong></p>}
        <ChampScan produits={produits} surProduit={ajouter} surInconnu={(c) => setInconnu(c)} boutonAjouter placeholder="Scannez, ou tapez le nom puis « Ajouter »" />
        {/* Produit absent du catalogue : on le crée ici, il rejoint le catalogue et s'ajoute à l'arrivage. */}
        <button type="button" className="bouton bouton-petit" style={{ justifySelf: 'start' }} onClick={() => setInconnu('')}>
          <Icone nom="ajouter" taille={16} /> Nouveau produit (absent du catalogue)
        </button>
        {retirees.length > 0 && (
          <div className="alerte alerte-erreur alerte-lignes-retirees" role="alert">
            <span>{messageRetirees()}</span>
            <button type="button" className="bouton" onClick={retirerLignesRetirees}><Icone nom="corbeille" taille={16} /> Retirer {retirees.length > 1 ? 'ces lignes' : 'cette ligne'}</button>
          </div>
        )}
        <section className="tableau-lignes" aria-label="Articles reçus" ref={listeArticles}>
          {!!lignes.length && <div className="ligne-op ligne-op-tete ligne-op-arrivage" aria-hidden="true"><span>Article</span><span>Qté</span><span>Prix de vente</span><span>Coût unit.</span><span>Lot</span><span>Péremption</span><span /></div>}
          {lignes.map((l) => {
            const p = produit(l.pid);
            return (
              <div key={l.cle} data-pid={l.pid} className={'ligne-op ligne-op-arrivage' + (dernier?.pid === l.pid ? ' ligne-scannee' : '') + (p ? '' : ' ligne-retiree')}>
                <span className="ligne-op-nom">{p ? nomProduit(p) : <><s>{nomsRetires[l.pid] ?? 'Produit'}</s> <small className="attention">· supprimé du catalogue : retirez cette ligne</small></>}{p && p.prix_vente === 0 && !l.prix ? <small className="attention"> · prix à renseigner</small> : null}</span>
                <input type="number" className="champ-quantite" min={1} inputMode="numeric" value={l.quantite} onChange={(e) => maj(l.cle, { quantite: Math.floor(Number(e.target.value)) })} aria-label="Quantité" />
                <input type="text" className="champ-quantite" inputMode="numeric" value={l.prix} placeholder="·" disabled={!peutPrix} onChange={(e) => maj(l.cle, { prix: e.target.value })} aria-label="Prix de vente" />
                <input type="text" className={'champ-quantite' + (saisitAchat && lireMontant(l.cout) <= 0 ? ' cout-a-saisir' : '')} inputMode="numeric" value={saisitAchat ? l.cout : ''} placeholder={saisitAchat ? 'Coût ?' : '·'} disabled={!saisitAchat}
                  title={saisitAchat ? undefined : 'Réservé à la directrice et à l’assistante'} onChange={(e) => maj(l.cle, { cout: e.target.value })} aria-label="Coût d’achat unitaire" />
                <input className="champ-quantite champ-lot" value={l.lot} maxLength={60} placeholder="Lot" onChange={(e) => maj(l.cle, { lot: e.target.value })} aria-label="Numéro de lot" />
                <input type="date" className="champ-date champ-peremption" value={l.peremption} onChange={(e) => maj(l.cle, { peremption: e.target.value })} aria-label="Date de péremption" />
                <span className="rangee-actions">
                  <button type="button" className="outil-rond" title="Autre lot du même produit" aria-label="Ajouter un autre lot de ce produit"
                    onClick={() => setLignes((ls) => [...ls, { ...l, cle: Math.random(), quantite: 1, lot: '', peremption: '' }])}><Icone nom="ajouter" taille={16} /></button>
                  <button type="button" className="bouton-icone bouton-icone-danger" title="Retirer la ligne" aria-label="Retirer la ligne" onClick={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))}><Icone nom="corbeille" taille={18} /></button>
                </span>
              </div>
            );
          })}
          {!lignes.length && <p className="discret">Aucun article : scannez le premier produit reçu. Un code inconnu ouvre la création du produit.</p>}
        </section>
      </div>
      {inconnu !== null && (
        <Fenetre titre="Nouveau produit" sousTitre={/^[0-9]{8,14}$/.test(inconnu) ? `Code ${inconnu} inconnu : créez le produit, il s’ajoute à l’arrivage.` : 'Produit introuvable : créez-le, il s’ajoute à l’arrivage.'} icone="stock" fermer={() => setInconnu(null)}>
          <FormProduit categories={categories} chemin={cheminCat} codeInitial={/^[0-9]{8,14}$/.test(inconnu) ? inconnu : ''} nomInitial={/^[0-9]{8,14}$/.test(inconnu) ? '' : inconnu} categorieInitiale={categorieArrivage || undefined} fermer={() => setInconnu(null)} apres={async () => { /* le stock du lieu se recharge à la fin */ }}
            surCree={async (pid) => {
              // Le prix d'achat saisi dans la fiche se relit à part (fonction couts_produits) : la ligne de l'arrivage le reprend.
              const [{ data }, couts] = await Promise.all([
                supabase.from('produits').select('id, nom, marque, variante, code_barres, prix_vente, categorie_id, est_pack').eq('id', pid).single(),
                chargerCouts(),
              ]);
              if (data) { const p = { ...(data as Produit), prix_achat: couts[pid] ?? null }; setCrees((c) => [...c, p]); ajouter(p); }
            }} />
        </Fenetre>
      )}
    </Fenetre>
  );
}

interface Reception {
  id: string; recue_le: string; numero_document: string | null; provenance: string | null; commentaire: string | null; nb_lignes: number; nb_unites: number;
  montant_total: number; corrigee_le: string | null; cree_le: string; auteur: { nom_complet: string } | null; fournisseur: { nom: string } | null;
}

export function Receptions({ lieu, produits, peutCorriger, nouvelle, etiquettes }: { lieu: Lieu; produits: Produit[]; peutCorriger: boolean; nouvelle?: () => void; etiquettes?: (lignes: Record<string, number>, reception: string) => void }) {
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [liste, setListe] = useState<Reception[] | null>(null);
  const [detail, setDetail] = useState<Reception | null>(null);
  const charger = useCallback(async () => {
    setListe(null);
    const { data } = await supabase.from('receptions')
      .select('id, recue_le, numero_document, provenance, commentaire, nb_lignes, nb_unites, montant_total, corrigee_le, cree_le, auteur:profils!receptions_auteur_id_fkey(nom_complet), fournisseur:fournisseurs(nom)')
      .eq('boutique_id', lieu.id).gte('recue_le', periode.debut.toLocaleDateString('en-CA')).lt('recue_le', periode.fin.toLocaleDateString('en-CA'))
      .order('recue_le', { ascending: false }).order('cree_le', { ascending: false }).limit(300);
    setListe((data ?? []) as unknown as Reception[]);
  }, [lieu.id, periode]);
  useEffect(() => { void charger(); }, [charger]);
  const montant = liste?.reduce((s, r) => s + Number(r.montant_total), 0) ?? 0;
  const unites = liste?.reduce((s, r) => s + r.nb_unites, 0) ?? 0;
  function recap() {
    if (!liste) return;
    const col = (g: string, d: string) => g.slice(0, 40 - d.length - 1) + ' '.repeat(Math.max(1, 40 - Math.min(g.length, 40 - d.length - 1) - d.length)) + d;
    const lignes: LignePdf[] = [{ t: 'RÉCAPITULATIF DES ARRIVAGES', gras: true, centre: true }, { t: lieu.nom, centre: true }, { t: periode.libelle, centre: true }, { t: '-'.repeat(40) },
      ...liste.flatMap((r) => [{ t: col(`${jour(r.recue_le)} ${r.fournisseur?.nom ?? r.provenance ?? ''}`, fcfa(r.montant_total) + ' F') }, { t: `  ${r.numero_document ?? 'sans n°'} · ${r.nb_unites} unités${r.corrigee_le ? ' · corrigée' : ''}` }]),
      { t: '-'.repeat(40) }, { t: col(`${liste.length} arrivages, ${unites} unités`, fcfa(montant) + ' F'), gras: true }];
    telecharger(pdfTexte(lignes, 40), `arrivages-${lieu.code}-${periode.debut.toLocaleDateString('en-CA')}.pdf`);
  }
  return (
    <section className="pile-serree">
      <div className="stock-filtres">
        <FiltrePeriode valeur={periode} onChange={setPeriode} />
        {nouvelle && <button className="bouton bouton-principal" onClick={nouvelle}><Icone nom="ajouter" taille={18} /> Nouvel arrivage</button>}
      </div>
      <section className="kpis" aria-label="Récapitulatif">
        <div className="kpi"><span className="kpi-titre">Arrivages</span><span className="kpi-valeur">{liste?.length ?? '…'}</span></div>
        <div className="kpi"><span className="kpi-titre">Unités reçues</span><span className="kpi-valeur">{fcfa(unites)}</span></div>
        <div className="kpi"><span className="kpi-titre">Montant des achats</span><span className="kpi-valeur">{fcfa(montant)} F</span></div>
      </section>
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !liste.length ? <div className="vide"><p>Aucun arrivage sur cette période.</p></div> : (
        <>
          <button className="bouton bouton-petit" style={{ justifySelf: 'start' }} onClick={recap}><Icone nom="facture" taille={16} /> Récapitulatif PDF</button>
          <ul className="liste">
            {liste.map((r) => (
              <li key={r.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setDetail(r)} onKeyDown={(e) => { if (e.key === 'Enter') setDetail(r); }}>
                <div className="ligne-principal">
                  <span className="ligne-titre">{r.fournisseur?.nom ?? r.provenance ?? 'Réception'}{r.corrigee_le && <span className="puce">Corrigée</span>}</span>
                  <span className="discret petit">{[jour(r.recue_le), r.numero_document, `${r.nb_unites} unités`, r.auteur?.nom_complet].filter(Boolean).join(' · ')}</span>
                </div>
                <strong>{fcfa(r.montant_total)} F</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {detail && <DetailReception r={detail} produits={produits} peutCorriger={peutCorriger} fermer={() => setDetail(null)} apres={async () => { setDetail(null); await charger(); }}
        etiquettes={etiquettes ? (l) => { setDetail(null); etiquettes(l, detail.id); } : undefined} />}
    </section>
  );
}

function DetailReception({ r, produits, peutCorriger, fermer, apres, etiquettes }: { r: Reception; produits: Produit[]; peutCorriger: boolean; fermer: () => void; apres: () => Promise<void>; etiquettes?: (lignes: Record<string, number>) => void }) {
  const [mvts, setMvts] = useState<{ produit_id: string; type: string; quantite: number; cout_unitaire: number | null; numero_lot: string | null; peremption: string | null; motif: string | null; cree_le: string }[] | null>(null);
  const [correction, setCorrection] = useState<Record<string, string> | null>(null);
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState('');
  useEffect(() => {
    void supabase.from('mouvements_stock').select('produit_id, type, quantite, cout_unitaire, numero_lot, peremption, motif, cree_le').eq('reference', r.id).order('id')
      .then(({ data }) => setMvts((data ?? []) as NonNullable<typeof mvts>));
  }, [r.id]);
  const nom = (id: string) => { const p = produits.find((x) => x.id === id); return p ? nomProduit(p) : 'Produit'; };
  const nets = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of mvts ?? []) m.set(x.produit_id, (m.get(x.produit_id) ?? 0) + x.quantite);
    return m;
  }, [mvts]);
  async function corriger() {
    if (!correction) return;
    setErreur('');
    const lignes = [...nets.keys()].filter((pid) => correction[pid] !== undefined && Number(correction[pid]) !== nets.get(pid))
      .map((pid) => ({ produit_id: pid, quantite: Math.floor(Number(correction[pid])) }));
    if (!lignes.length) return setErreur('Aucune quantité modifiée.');
    if (motif.trim().length < 3) return setErreur('Indiquez le motif de la correction.');
    const { error } = await supabase.rpc('corriger_reception', { p_reception: r.id, p_lignes: lignes, p_motif: motif.trim() });
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre={r.fournisseur?.nom ?? r.provenance ?? 'Réception'} sousTitre={[jour(r.recue_le), r.numero_document, r.auteur?.nom_complet].filter(Boolean).join(' · ')} icone="stock" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        {peutCorriger && !correction && <button className="bouton" onClick={() => setCorrection(Object.fromEntries([...nets.entries()].map(([k, v]) => [k, String(v)])))}><Icone nom="crayon" taille={16} /> Corriger</button>}
        {correction && <button className="bouton" onClick={() => setCorrection(null)}>Annuler la correction</button>}
        {correction && <button className="bouton bouton-principal" onClick={corriger}>Enregistrer la correction</button>}
        {!correction && etiquettes && <button className="bouton" disabled={!nets.size} onClick={() => etiquettes(Object.fromEntries([...nets.entries()].filter(([, n]) => n > 0)))}><Icone nom="facture" taille={16} /> Étiquettes</button>}
        {!correction && <button className="bouton bouton-principal" onClick={fermer}>Fermer</button>}</>}>
      {r.commentaire && <p className="discret">{r.commentaire}</p>}
      {r.corrigee_le && <p className="alerte">Corrigée le {jour(r.corrigee_le)}. Chaque correction figure ci-dessous avec son motif.</p>}
      {!mvts ? <p className="discret" aria-busy="true">Chargement…</p> : (
        <ul className="liste-simple">
          {mvts.map((m, i) => (
            <li key={i}>
              <span>{nom(m.produit_id)}{m.type === 'inventaire' ? ` · ${m.motif}` : [m.numero_lot && ` · lot ${m.numero_lot}`, m.peremption && ` · périme le ${jour(m.peremption)}`].filter(Boolean).join('')}</span>
              <strong>{m.quantite > 0 ? '+' : ''}{m.quantite}{m.cout_unitaire != null ? ` × ${fcfa(m.cout_unitaire)} F` : ''}</strong>
            </li>
          ))}
        </ul>
      )}
      {correction && (
        <div className="formulaire rouvrir">
          <p className="petit">Saisissez la quantité réellement reçue pour chaque produit. L’écart devient un mouvement tracé.</p>
          {[...nets.keys()].map((pid) => (
            <label key={pid} className="champ champ-ligne"><span>{nom(pid)}</span>
              <input type="number" min={0} inputMode="numeric" value={correction[pid]} onChange={(e) => setCorrection({ ...correction, [pid]: e.target.value })} /></label>
          ))}
          <label className="champ"><span>Motif <span className="requis">*</span></span><input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={160} placeholder="ex. Deux flacons manquaient au déballage" /></label>
        </div>
      )}
    </Fenetre>
  );
}

// ---- Inventaires -------------------------------------------------------------------------
interface Inventaire {
  id: string; portee: 'general' | 'partiel' | 'categorie' | 'emplacement'; categorie_id: string | null; emplacement: string | null; note: string | null;
  statut: 'en_cours' | 'valide' | 'annule'; ouvert_le: string; clos_le: string | null; observations: string | null; nb_ecarts: number | null; valeur_ecart: number | null;
}
interface LigneEtat { produit_id: string; produit: string; categorie: string; prix_achat: number | null; theorique: number; comptee: number | null; ecart: number | null; compte: boolean; observation: string | null }
const PORTEE: Record<Inventaire['portee'], string> = { general: 'Inventaire général', partiel: 'Inventaire partiel', categorie: 'Par catégorie', emplacement: 'Par rayon' };
const STATUT_INV: Record<Inventaire['statut'], string> = { en_cours: 'En cours', valide: 'Validé', annule: 'Annulé' };

export function Inventaires({ lieu, produits, categories, peutLancer, peutValider }: {
  lieu: Lieu; produits: Produit[]; categories: Categorie[]; peutLancer: boolean; peutValider: boolean;
}) {
  const [liste, setListe] = useState<Inventaire[] | null>(null);
  const [ouvert, setOuvert] = useState<Inventaire | null>(null);
  const [lancer, setLancer] = useState(false);
  const charger = useCallback(async () => {
    const { data } = await avecCopie(`inventaires-${lieu.id}`, () => supabase.from('inventaires').select('*').eq('boutique_id', lieu.id).order('ouvert_le', { ascending: false }).limit(50));
    const l = (data ?? []) as Inventaire[];
    setListe(l);
    return l;
  }, [lieu.id]);
  useEffect(() => { void charger(); }, [charger]);
  const enCours = liste?.find((i) => i.statut === 'en_cours');
  const nomCat = (id: string | null) => categories.find((c) => c.id === id)?.nom ?? '';
  if (!liste) return <p className="discret" aria-busy="true">Chargement…</p>;
  if (ouvert) return <EcranInventaire inv={ouvert} lieu={lieu} produits={produits} categories={categories} peutValider={peutValider} peutAnnuler={peutLancer}
    retour={async () => { setOuvert(null); await charger(); }} />;
  return (
    <section className="pile-serree">
      {enCours ? (
        <button className="carte-inventaire-encours verre" onClick={() => setOuvert(enCours)}>
          <span className="caisse-voyant" aria-hidden="true" />
          <span className="pile-serree" style={{ gap: 2 }}><strong>{PORTEE[enCours.portee]} en cours</strong>
            <span className="discret petit">Commencé le {jour(enCours.ouvert_le)}{enCours.categorie_id ? ` · ${nomCat(enCours.categorie_id)}` : ''}{enCours.emplacement ? ` · ${enCours.emplacement}` : ''}</span></span>
          <span className="bouton bouton-principal bouton-petit">Continuer le comptage</span>
        </button>
      ) : peutLancer && <button className="bouton bouton-principal" style={{ justifySelf: 'start' }} onClick={() => setLancer(true)}><Icone nom="pointage" taille={18} /> Lancer un inventaire</button>}
      {!liste.length ? <div className="vide"><p>Aucun inventaire pour l’instant.</p></div> : (
        <ul className="liste">
          {liste.filter((i) => i.statut !== 'en_cours').map((i) => (
            <li key={i.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setOuvert(i)} onKeyDown={(e) => { if (e.key === 'Enter') setOuvert(i); }}>
              <div className="ligne-principal">
                <span className="ligne-titre">{PORTEE[i.portee]}{i.categorie_id ? ` · ${nomCat(i.categorie_id)}` : ''}{i.emplacement ? ` · ${i.emplacement}` : ''}</span>
                <span className="discret petit">{jour(i.ouvert_le)} · {STATUT_INV[i.statut]}{i.statut === 'valide' ? ` · ${i.nb_ecarts ?? 0} écart(s) · ${fcfa(i.valeur_ecart)} F` : ''}</span>
              </div>
              <Icone nom="fleche" taille={18} />
            </li>
          ))}
        </ul>
      )}
      {lancer && <LancerInventaire lieu={lieu} categories={categories} fermer={() => setLancer(false)}
        apres={async (id) => { setLancer(false); const l = await charger(); setOuvert(l.find((i) => i.id === id) ?? null); }} />}
    </section>
  );
}

function LancerInventaire({ lieu, categories, fermer, apres }: { lieu: Lieu; categories: Categorie[]; fermer: () => void; apres: (id: string) => Promise<void> }) {
  const [portee, setPortee] = useState<Inventaire['portee']>('general');
  const [categorie, setCategorie] = useState('');
  const [emplacement, setEmplacement] = useState('');
  const [note, setNote] = useState('');
  const [erreur, setErreur] = useState('');
  async function valider() {
    setErreur('');
    if (portee === 'categorie' && !categorie) return setErreur('Choisissez la catégorie.');
    if (portee === 'emplacement' && emplacement.trim().length < 1) return setErreur('Indiquez le rayon.');
    const { data, error } = await supabase.rpc('ouvrir_inventaire', { p_boutique: lieu.id, p_portee: portee, p_categorie: categorie || null, p_emplacement: emplacement || null, p_note: note || null });
    if (error) return setErreur(messageErreur(error));
    await apres(data as string);
  }
  return (
    <Fenetre titre="Lancer un inventaire" sousTitre={lieu.nom} icone="pointage" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button><button className="bouton bouton-principal" onClick={valider}>Commencer</button></>}>
      <div className="formulaire">
        <div className="puces-categories" role="group" aria-label="Type d’inventaire">
          {(Object.keys(PORTEE) as Inventaire['portee'][]).map((k) => <button key={k} type="button" className="puce-categorie" aria-pressed={portee === k} onClick={() => setPortee(k)}>{PORTEE[k]}</button>)}
        </div>
        <p className="discret petit">{portee === 'general' ? 'Tous les produits du lieu. Ceux qui ne sont pas comptés apparaissent comme manquants possibles.'
          : portee === 'partiel' ? 'Seulement les produits que vous comptez.' : portee === 'categorie' ? 'Les produits d’une catégorie et de ses sous-catégories.' : 'Les produits d’un rayon ou d’un emplacement.'}</p>
        {portee === 'categorie' && <label className="champ"><span>Catégorie</span><select value={categorie} onChange={(e) => setCategorie(e.target.value)}>
          <option value="">Choisir…</option>{categories.filter((c) => !c.parent_id).map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}</select></label>}
        {portee === 'emplacement' && <label className="champ"><span>Rayon ou emplacement</span><input value={emplacement} onChange={(e) => setEmplacement(e.target.value)} maxLength={60} placeholder="ex. Rayon soins, étagère 3" /></label>}
        <label className="champ"><span>Note <span className="discret">(facultatif)</span></span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
      </div>
    </Fenetre>
  );
}

function EcranInventaire({ inv, lieu, produits, categories, peutValider, peutAnnuler, retour }: {
  inv: Inventaire; lieu: Lieu; produits: Produit[]; categories: Categorie[]; peutValider: boolean; peutAnnuler: boolean; retour: () => Promise<void>;
}) {
  const [etat, setEtat] = useState<LigneEtat[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');
  const [valider, setValider] = useState(false);
  const [filtre, setFiltre] = useState<'tous' | 'ecarts' | 'manquants'>('tous');
  const enCours = inv.statut === 'en_cours';
  const charger = useCallback(async () => {
    const { data, error, copie } = await avecCopie(`inventaire-${inv.id}`, () => toutLire((de, a) => supabase.rpc('etat_inventaire', { p_inventaire: inv.id }).order('compte', { ascending: false }).order('categorie').order('produit').order('produit_id').range(de, a)));
    if (error) setErreur(messageErreur(error));
    if (copie) setMessage('Hors connexion : les comptages sont gardés sur cet appareil et partiront au retour du réseau.');
    setEtat((data as LigneEtat[]) ?? []);
  }, [inv.id]);
  useEffect(() => { void charger(); }, [charger]);
  const dansPortee = useMemo(() => {
    if (inv.portee !== 'categorie') return produits;
    const ids = new Set(categories.filter((c) => c.id === inv.categorie_id || c.parent_id === inv.categorie_id).map((c) => c.id));
    return produits.filter((p) => ids.has(p.categorie_id));
  }, [produits, categories, inv]);

  async function compter(produit_id: string, quantite: number | null, cumuler: boolean) {
    setErreur('');
    const p = produits.find((x) => x.id === produit_id);
    const r = await executerOuGarder({ nature: 'comptage', lieu, libelle: `${p ? p.nom : 'Produit'} : ${quantite ?? 'effacé'}${cumuler ? ' (ajouté)' : ''}`,
      args: { inventaire: inv.id, lignes: [{ produit_id, quantite, cumuler }] } });
    if (r.erreur) { setErreur(r.erreur); return; }
    if (!r.enAttente) { await charger(); return; }
    // Gardé sur l'appareil : le comptage s'affiche tout de suite.
    setEtat((ls) => {
      const liste = ls ?? [];
      const ancien = liste.find((l) => l.produit_id === produit_id);
      const comptee = quantite === null ? null : cumuler ? (ancien?.comptee ?? 0) + quantite : quantite;
      const ligne: LigneEtat = { produit_id, produit: ancien?.produit ?? (p ? p.nom : 'Produit'), categorie: ancien?.categorie ?? '', prix_achat: ancien?.prix_achat ?? p?.prix_achat ?? null,
        theorique: ancien?.theorique ?? 0, comptee, ecart: comptee === null ? null : comptee - (ancien?.theorique ?? 0), compte: comptee !== null, observation: ancien?.observation ?? null };
      return ancien ? liste.map((l) => (l.produit_id === produit_id ? ligne : l)) : [...liste, ligne];
    });
    setMessage('Comptage gardé sur cet appareil : il partira au retour du réseau.');
  }
  const comptes = etat?.filter((l) => l.compte) ?? [];
  const manquants = etat?.filter((l) => !l.compte) ?? [];
  const ecarts = comptes.filter((l) => (l.ecart ?? 0) !== 0);
  const valeur = ecarts.reduce((s, l) => s + (l.ecart ?? 0) * (l.prix_achat ?? 0), 0);
  const visibles = filtre === 'ecarts' ? ecarts : filtre === 'manquants' ? manquants : etat ?? [];

  function rapport() {
    if (!etat) return;
    const col = (g: string, d: string) => g.slice(0, 40 - d.length - 1).padEnd(40 - d.length) + d;
    const lignes: LignePdf[] = [{ t: 'RAPPORT D’INVENTAIRE', gras: true, centre: true }, { t: lieu.nom, centre: true },
      { t: `${PORTEE[inv.portee]} · ${STATUT_INV[inv.statut]}`, centre: true }, { t: `Du ${jour(inv.ouvert_le)}${inv.clos_le ? ' au ' + jour(inv.clos_le) : ''}`, centre: true },
      { t: '-'.repeat(40) }, { t: col('Produit', 'Théo. Compté Écart') }, { t: '-'.repeat(40) },
      ...etat.map((l) => ({ t: col(l.produit, `${String(l.theorique).padStart(5)} ${String(l.comptee ?? '·').padStart(6)} ${String(l.ecart ?? '·').padStart(5)}`) })),
      { t: '-'.repeat(40) }, { t: col('Produits comptés', String(comptes.length)) }, { t: col('Écarts', String(ecarts.length)), gras: true },
      { t: col('Valeur des écarts (achat)', fcfa(inv.valeur_ecart ?? valeur) + ' F'), gras: true },
      ...(inv.observations ? [{ t: '-'.repeat(40) }, { t: 'Observations : ' + inv.observations }] : [])];
    telecharger(pdfTexte(lignes, 40), `inventaire-${lieu.code}-${inv.ouvert_le.slice(0, 10)}.pdf`);
  }

  return (
    <section className="pile-serree">
      <div className="rangee-actions">
        <button className="bouton bouton-petit" onClick={() => void retour()}><Icone nom="retour" taille={16} /> Inventaires</button>
        <strong>{PORTEE[inv.portee]}</strong><span className="puce">{STATUT_INV[inv.statut]}</span>
        <span className="discret petit">depuis le {jour(inv.ouvert_le)}{inv.emplacement ? ` · ${inv.emplacement}` : ''}</span>
      </div>
      <section className="kpis" aria-label="Avancement">
        <div className="kpi"><span className="kpi-titre">Produits comptés</span><span className="kpi-valeur">{comptes.length}</span></div>
        <div className={'kpi' + (ecarts.length ? ' kpi-alerte' : '')}><span className="kpi-titre">Écarts</span><span className="kpi-valeur">{ecarts.length}</span></div>
        <div className="kpi"><span className="kpi-titre">{enCours ? 'Non comptés (en stock)' : 'Valeur des écarts'}</span><span className="kpi-valeur">{enCours ? manquants.length : `${fcfa(inv.valeur_ecart)} F`}</span></div>
      </section>
      {enCours && <ChampScan produits={dansPortee} surProduit={(p) => { void compter(p.id, 1, true).then(() => setMessage(`${nomProduit(p)} : +1`)); }} placeholder="Scanner chaque article (+1) ou chercher" />}
      {message && <p className="alerte alerte-succes" role="status">{message}</p>}
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="puces-categories" role="group" aria-label="Filtrer">
        <button className="puce-categorie" aria-pressed={filtre === 'tous'} onClick={() => setFiltre('tous')}>Tout</button>
        <button className="puce-categorie" aria-pressed={filtre === 'ecarts'} onClick={() => setFiltre('ecarts')}>Écarts ({ecarts.length})</button>
        {enCours && inv.portee !== 'partiel' && inv.portee !== 'emplacement' && <button className="puce-categorie" aria-pressed={filtre === 'manquants'} onClick={() => setFiltre('manquants')}>Non comptés ({manquants.length})</button>}
      </div>
      {!etat ? <p className="discret" aria-busy="true">Chargement…</p> : !visibles.length ? <div className="vide"><p>{enCours ? 'Scannez le premier article pour commencer.' : 'Rien à afficher.'}</p></div> : (
        <div className="table-inventaire" role="table" aria-label="Comptage">
          <div className="ti-ligne ti-tete" role="row"><span>Produit</span><span>Théorique</span><span>Compté</span><span>Écart</span></div>
          {visibles.map((l) => (
            <div key={l.produit_id} className={'ti-ligne' + (!l.compte ? ' ti-manquant' : (l.ecart ?? 0) !== 0 ? ' ti-ecart' : '')} role="row">
              <span className="ti-produit"><strong>{l.produit}</strong><small className="discret">{l.categorie}{l.observation ? ` · ${l.observation}` : ''}</small></span>
              <span>{l.theorique}</span>
              <span>{enCours ? (
                <input type="number" min={0} inputMode="numeric" className="champ-quantite" defaultValue={l.comptee ?? ''} placeholder="·" aria-label={'Quantité comptée de ' + l.produit}
                  onBlur={(e) => { const v = e.target.value; if (v === '' ? l.compte : Number(v) !== l.comptee) void compter(l.produit_id, v === '' ? null : Math.max(0, Math.floor(Number(v))), false); }} />
              ) : l.comptee ?? '·'}</span>
              <span className={(l.ecart ?? 0) < 0 ? 'rouge' : (l.ecart ?? 0) > 0 ? 'vert' : ''}>{l.ecart == null ? '·' : (l.ecart > 0 ? '+' : '') + l.ecart}</span>
            </div>
          ))}
        </div>
      )}
      <div className="rangee-actions">
        <button className="bouton" onClick={rapport}><Icone nom="facture" taille={16} /> Rapport PDF</button>
        {enCours && peutValider && <button className="bouton bouton-principal" disabled={!comptes.length} onClick={() => setValider(true)}>Valider l’inventaire</button>}
        {enCours && !peutValider && <span className="discret petit">La gérante ou la direction validera les corrections.</span>}
        {enCours && peutAnnuler && <AnnulerInventaire id={inv.id} apres={retour} />}
      </div>
      {valider && <ValiderInventaire inv={inv} ecarts={ecarts.length} manquants={manquants.length} valeur={valeur} fermer={() => setValider(false)} apres={retour} />}
    </section>
  );
}

function ValiderInventaire({ inv, ecarts, manquants, valeur, fermer, apres }: { inv: Inventaire; ecarts: number; manquants: number; valeur: number; fermer: () => void; apres: () => Promise<void> }) {
  const [observations, setObservations] = useState('');
  const [zero, setZero] = useState(false);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  async function go() {
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('valider_inventaire', { p_inventaire: inv.id, p_observations: observations || null, p_mise_a_zero: zero });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre="Valider l’inventaire" sousTitre="Le stock prendra les quantités comptées. Cette opération est inscrite au journal." icone="pointage" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button>
        <button className="bouton bouton-principal" disabled={envoi} onClick={go}>{envoi ? 'Validation…' : 'Valider et corriger le stock'}</button></>}>
      <div className="formulaire">
        <p><strong>{ecarts}</strong> écart(s), d’une valeur d’achat de <strong>{fcfa(valeur)} F</strong>.</p>
        {manquants > 0 && inv.portee !== 'partiel' && inv.portee !== 'emplacement' && (
          <label className="case"><input type="checkbox" checked={zero} onChange={(e) => setZero(e.target.checked)} />
            Mettre à zéro les {manquants} produit(s) en stock qui n’ont pas été comptés (introuvables)</label>
        )}
        <label className="champ"><span>Observations</span><textarea value={observations} onChange={(e) => setObservations(e.target.value)} maxLength={500} rows={3} /></label>
      </div>
    </Fenetre>
  );
}

function AnnulerInventaire({ id, apres }: { id: string; apres: () => Promise<void> }) {
  const [ouvert, setOuvert] = useState(false);
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState('');
  if (!ouvert) return <button className="bouton bouton-danger bouton-petit" onClick={() => setOuvert(true)}>Annuler l’inventaire</button>;
  return (
    <span className="confirmation-ligne">
      <input value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Motif de l’annulation" maxLength={200} aria-label="Motif de l’annulation" />
      <button className="bouton bouton-danger bouton-petit" disabled={motif.trim().length < 3} onClick={async () => {
        const { error } = await supabase.rpc('annuler_inventaire', { p_inventaire: id, p_motif: motif.trim() });
        if (error) setErreur(messageErreur(error)); else await apres();
      }}>Confirmer</button>
      <button className="bouton bouton-petit" onClick={() => setOuvert(false)}>Non</button>
      {erreur && <span className="alerte alerte-erreur">{erreur}</span>}
    </span>
  );
}

// ---- Alertes ---------------------------------------------------------------------------------
interface Alerte { genre: 'rupture' | 'faible' | 'surstock' | 'perime' | 'peremption_proche'; produit_id: string; produit: string; categorie_id: string; categorie: string;
  quantite: number; seuil: number | null; lot_id: string | null; numero_lot: string | null; peremption: string | null; suggestion: number | null }
const GENRES: { cle: Alerte['genre']; titre: string; aide: string }[] = [
  { cle: 'perime', titre: 'Lots périmés', aide: 'À retirer de la vente.' },
  { cle: 'rupture', titre: 'Ruptures', aide: 'Plus aucune unité en stock.' },
  { cle: 'faible', titre: 'Stock faible', aide: 'Sous le seuil critique.' },
  { cle: 'peremption_proche', titre: 'Bientôt périmés', aide: 'À vendre en priorité.' },
  { cle: 'surstock', titre: 'Surstock', aide: 'Plus de dix fois le seuil.' },
];

export function Alertes({ lieu, categories, peutRetirer }: { lieu: Lieu; categories: Categorie[]; peutRetirer: boolean }) {
  const [jours, setJours] = useState(60);
  const [liste, setListe] = useState<Alerte[] | null>(null);
  const [categorie, setCategorie] = useState('');
  const [genre, setGenre] = useState<Alerte['genre'] | ''>('');
  const [retrait, setRetrait] = useState<Alerte | null>(null);
  const [erreur, setErreur] = useState('');
  const charger = useCallback(async () => {
    const { data, error } = await supabase.rpc('alertes_stock', { p_boutique: lieu.id, p_jours: jours });
    if (error) setErreur(messageErreur(error));
    setListe((data as Alerte[]) ?? []);
  }, [lieu.id, jours]);
  useEffect(() => { void charger(); }, [charger]);
  if (!liste) return <p className="discret" aria-busy="true">Chargement…</p>;
  const racine = (id: string) => { const c = categories.find((x) => x.id === id); return c?.parent_id ?? id; };
  const filtrees = liste.filter((a) => (!categorie || racine(a.categorie_id) === categorie) && (!genre || a.genre === genre));
  const reappro = liste.filter((a) => a.genre === 'rupture' || a.genre === 'faible');
  function pdfReappro() {
    const lignes: LignePdf[] = [{ t: 'À RÉAPPROVISIONNER', gras: true, centre: true }, { t: lieu.nom, centre: true }, { t: new Date().toLocaleDateString('fr-FR'), centre: true }, { t: '-'.repeat(40) },
      ...reappro.map((a) => ({ t: a.produit.slice(0, 28).padEnd(29) + `${a.quantite}`.padStart(4) + ` +${a.suggestion}`.padStart(7) })),
      { t: '-'.repeat(40) }, { t: 'Colonnes : en stock, quantité suggérée' }];
    telecharger(pdfTexte(lignes, 40), `reappro-${lieu.code}.pdf`);
  }
  return (
    <section className="pile-serree">
      <section className="bento bento-alertes" aria-label="Résumé des alertes">
        {GENRES.map((g) => {
          const n = liste.filter((a) => a.genre === g.cle).length;
          return (
            <button key={g.cle} className={'tuile tuile-alerte-' + g.cle + (genre === g.cle ? ' tuile-choisie' : '')} aria-pressed={genre === g.cle} onClick={() => setGenre(genre === g.cle ? '' : g.cle)}>
              <span className="tuile-chiffre">{n}</span><span className="tuile-libelle">{g.titre}</span><span className="discret petit">{g.aide}</span>
            </button>
          );
        })}
      </section>
      <div className="stock-filtres">
        <label className="champ"><span>Catégorie</span><select value={categorie} onChange={(e) => setCategorie(e.target.value)}>
          <option value="">Toutes</option>{categories.filter((c) => !c.parent_id).map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}</select></label>
        <label className="champ"><span>Péremption à moins de</span><select value={jours} onChange={(e) => setJours(Number(e.target.value))}>
          {[15, 30, 60, 90, 180].map((j) => <option key={j} value={j}>{j} jours</option>)}</select></label>
        {!!reappro.length && <button className="bouton" onClick={pdfReappro}><Icone nom="facture" taille={16} /> Liste de réapprovisionnement</button>}
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {!filtrees.length ? <div className="vide"><p>Aucune alerte{genre || categorie ? ' pour ce filtre' : ''}. Tout va bien.</p></div> : (
        <ul className="liste">
          {filtrees.sort((a, b) => (a.peremption ?? '9999').localeCompare(b.peremption ?? '9999')).map((a, i) => (
            <li key={a.produit_id + (a.lot_id ?? '') + i} className={'ligne alerte-' + a.genre}>
              <div className="ligne-principal">
                <span className="ligne-titre">{a.produit}</span>
                <span className="discret petit">{[GENRES.find((g) => g.cle === a.genre)?.titre, a.categorie,
                  a.numero_lot && `lot ${a.numero_lot}`, a.peremption && `périme le ${jour(a.peremption)}`,
                  a.suggestion != null && `commander ${a.suggestion}`].filter(Boolean).join(' · ')}</span>
              </div>
              <strong className={'quantite' + (a.genre === 'rupture' || a.genre === 'perime' ? ' quantite-critique' : '')}>{a.quantite}<small> u.</small></strong>
              {a.lot_id && peutRetirer && (
                <button className="outil-rond outil-danger" title="Retirer ce lot de la vente" aria-label={'Retirer le lot de ' + a.produit} onClick={() => setRetrait(a)}><Icone nom="corbeille" taille={16} /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {retrait && <RetirerLot a={retrait} fermer={() => setRetrait(null)} apres={async () => { setRetrait(null); await charger(); }} />}
    </section>
  );
}

function RetirerLot({ a, fermer, apres }: { a: Alerte; fermer: () => void; apres: () => Promise<void> }) {
  const [quantite, setQuantite] = useState(String(a.quantite));
  const [motif, setMotif] = useState(a.genre === 'perime' ? 'Périmé' : '');
  const [erreur, setErreur] = useState('');
  async function go() {
    setErreur('');
    const { error } = await supabase.rpc('retirer_lot', { p_lot: a.lot_id, p_motif: motif.trim(), p_quantite: Math.floor(Number(quantite)) });
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre="Retirer un lot de la vente" sousTitre={`${a.produit}${a.numero_lot ? ' · lot ' + a.numero_lot : ''}`} icone="corbeille" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button>
        <button className="bouton bouton-danger" disabled={motif.trim().length < 3} onClick={go}>Retirer du stock vendable</button></>}>
      <div className="formulaire">
        <p className="discret">Les unités sortent du stock comme une perte, tracée avec son motif. Elles ne seront plus vendues.</p>
        <label className="champ"><span>Quantité (il en reste {a.quantite})</span><input type="number" min={1} max={a.quantite} inputMode="numeric" value={quantite} onChange={(e) => setQuantite(e.target.value)} /></label>
        <label className="champ"><span>Motif</span><input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={170} placeholder="ex. Périmé, emballage abîmé" /></label>
      </div>
    </Fenetre>
  );
}

// ---- Lots d'un produit (fiche produit) -------------------------------------------------------
export function LotsProduit({ lieu, produit }: { lieu: string; produit: string }) {
  const [lots, setLots] = useState<{ id: string; numero_lot: string | null; peremption: string | null; quantite_initiale: number; quantite_restante: number; recu_le: string }[] | null>(null);
  useEffect(() => {
    void supabase.from('lots').select('id, numero_lot, peremption, quantite_initiale, quantite_restante, recu_le').eq('boutique_id', lieu).eq('produit_id', produit)
      .order('peremption', { ascending: true, nullsFirst: false }).limit(50).then(({ data }) => setLots((data ?? []) as NonNullable<typeof lots>));
  }, [lieu, produit]);
  if (!lots) return null;
  if (!lots.length) return <p className="discret petit">Aucun lot suivi pour ce produit ici.</p>;
  const auj = aujourdhui();
  return (
    <ul className="liste-simple lots-produit">
      {lots.map((l) => (
        <li key={l.id} className={l.quantite_restante === 0 ? 'lot-epuise' : l.peremption && l.peremption < auj ? 'lot-perime' : ''}>
          <span>Lot {l.numero_lot ?? 'sans n°'}{l.peremption ? ` · périme le ${jour(l.peremption)}` : ''} · reçu le {jour(l.recu_le)}</span>
          <strong>{l.quantite_restante} / {l.quantite_initiale}</strong>
        </li>
      ))}
    </ul>
  );
}
