import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import { EnteteModule, fcfa, OngletsModule, TEINTES } from '../Module';
import { ONGLETS_SITE, ongletDe } from '../navigation';
import { messageErreur, supabase } from '../supabase';
import { useSession } from '../session';
import { Interrupteur } from './Parametres';
import { envoyerPhoto, PhotoProduit } from './StockPlus';
import { CommandesEnLigne, ReglagesCommande } from './CommandesEnLigne';
import { toutLire } from '../lectureEntiere';

// Module « Site web » : ce que les visiteurs voient sur la boutique en ligne.
// Tout se règle ici, sans toucher au code : produits publiés, fiche vitrine,
// boutiques et catégories visibles, coordonnées, ordre des sections de l'accueil.

export const URL_SITE = (import.meta.env.VITE_SITE_URL as string | undefined) ?? 'http://localhost:5192';

interface ProduitSite {
  id: string; nom: string; marque: string | null; variante: string | null; prix_vente: number; photo_url: string | null;
  publie: boolean; recommande: boolean; details: string | null; conseils: string | null; galerie: string[]; description: string | null;
  categorie_id: string; actif: boolean; vente_bloquee: boolean;
}

export function SiteWeb({ chemin }: { chemin: string }) {
  const { profil } = useSession();
  const directrice = profil?.role === 'super_admin';
  const onglet = ongletDe(ONGLETS_SITE, chemin, directrice);
  const [bref, setBref] = useState({ publies: 0, total: 0, vues: 0 });
  useEffect(() => {
    void (async () => {
      const [p, t, v] = await Promise.all([
        supabase.from('produits').select('id', { count: 'exact', head: true }).eq('actif', true).eq('publie', true),
        supabase.from('produits').select('id', { count: 'exact', head: true }).eq('actif', true),
        supabase.from('site_consultations').select('vues').gte('jour', new Date(Date.now() - 30 * 864e5).toLocaleDateString('en-CA')),
      ]);
      setBref({ publies: p.count ?? 0, total: t.count ?? 0, vues: ((v.data ?? []) as { vues: number }[]).reduce((s, x) => s + x.vues, 0) });
    })();
  }, [chemin]);
  return (
    <div className="pile module" style={{ '--teinte': TEINTES.site } as CSSProperties}>
      <EnteteModule teinte={TEINTES.site} icone="monde"
        description="La boutique en ligne : ce que vos clients voient, réglé d’ici, sans toucher au code."
        chiffres={[
          { libelle: 'Produits en ligne', valeur: `${bref.publies} / ${bref.total}` },
          { libelle: 'Fiches vues (30 j)', valeur: fcfa(bref.vues) },
        ]} />
      <OngletsModule onglets={ONGLETS_SITE} actif={onglet.chemin} directrice={directrice} titre="Volets du site web" />
      {onglet.chemin === '/site' && <TableauSite publies={bref.publies} total={bref.total} />}
      {onglet.chemin === '/site/commandes' && <CommandesEnLigne />}
      {onglet.chemin === '/site/produits' && <ProduitsEnLigne />}
      {onglet.chemin === '/site/vitrine' && <BoutiquesEtCategories />}
      {onglet.chemin === '/site/reglages' && <><ReglagesSite directrice={directrice} /><ReglagesCommande directrice={directrice} /></>}
    </div>
  );
}

function TableauSite({ publies, total }: { publies: number; total: number }) {
  const [top, setTop] = useState<{ nom: string; vues: number }[]>([]);
  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('site_consultations').select('vues, produit:produits(nom, variante)')
        .gte('jour', new Date(Date.now() - 30 * 864e5).toLocaleDateString('en-CA'));
      const m = new Map<string, number>();
      for (const r of (data ?? []) as unknown as { vues: number; produit: { nom: string; variante: string | null } | null }[]) {
        const n = [r.produit?.nom, r.produit?.variante].filter(Boolean).join(' · ') || 'Produit';
        m.set(n, (m.get(n) ?? 0) + r.vues);
      }
      setTop([...m.entries()].map(([nom, vues]) => ({ nom, vues })).sort((a, b) => b.vues - a.vues).slice(0, 8));
    })();
  }, []);
  return (
    <div className="pile">
      <section className="carte pile-serree">
        <h2 className="titre-section">Votre boutique en ligne</h2>
        <p className="discret">{publies === 0
          ? 'Aucun produit n’est encore publié : le site affiche « La boutique en ligne ouvre bientôt ». Publiez vos produits dans « Produits en ligne ».'
          : `${publies} produit${publies > 1 ? 's' : ''} sur ${total} sont visibles par les clients. Les prix, promotions et disponibilités viennent directement de la caisse et des stocks.`}</p>
        <div className="rangee-actions">
          <a className="bouton bouton-principal" href={URL_SITE} target="_blank" rel="noopener"><Icone nom="monde" taille={18} /> Ouvrir le site</a>
        </div>
      </section>
      <section className="carte pile-serree">
        <h2 className="titre-section">Fiches les plus consultées (30 jours)</h2>
        {!top.length ? <p className="discret">Pas encore de visite enregistrée.</p> : (
          <ul className="liste-simple">{top.map((t) => <li key={t.nom}><span>{t.nom}</span><strong>{t.vues} vue{t.vues > 1 ? 's' : ''}</strong></li>)}</ul>
        )}
      </section>
    </div>
  );
}

function ProduitsEnLigne() {
  const [liste, setListe] = useState<ProduitSite[] | null>(null);
  const [cats, setCats] = useState<{ id: string; nom: string }[]>([]);
  const [q, setQ] = useState('');
  const [filtre, setFiltre] = useState<'tous' | 'publies' | 'caches'>('tous');
  const [choix, setChoix] = useState<Set<string>>(new Set());
  const [fiche, setFiche] = useState<ProduitSite | null>(null);
  const [message, setMessage] = useState('');
  const [occupe, setOccupe] = useState(false);
  const charger = useCallback(async () => {
    const [p, c] = await Promise.all([
      toutLire((de, a) => supabase.from('produits').select('id, nom, marque, variante, prix_vente, photo_url, publie, recommande, details, conseils, galerie, description, categorie_id, actif, vente_bloquee')
        .eq('actif', true).order('nom').order('id').range(de, a)),
      supabase.from('categories').select('id, nom'),
    ]);
    if (p.error) setMessage(messageErreur(p.error));
    setListe((p.data ?? []) as ProduitSite[]); setCats((c.data ?? []) as { id: string; nom: string }[]);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  const visibles = useMemo(() => (liste ?? []).filter((p) =>
    (filtre === 'tous' || (filtre === 'publies' ? p.publie : !p.publie))
    && (!q.trim() || [p.nom, p.marque, p.variante].join(' ').toLowerCase().includes(q.trim().toLowerCase()))), [liste, filtre, q]);
  async function publier(ids: string[], etat: boolean) {
    setOccupe(true); setMessage('');
    const { data, error } = await supabase.rpc('publier_produits', { p_produits: ids, p_publie: etat });
    setOccupe(false);
    if (error) return setMessage(messageErreur(error));
    const n = Number(data), s = n > 1 ? 's' : '';
    setMessage(etat ? `${n} produit${s} publié${s} sur le site.` : `${n} produit${s} retiré${s} du site.`);
    setChoix(new Set()); await charger();
  }
  const nomCat = (id: string) => cats.find((c) => c.id === id)?.nom ?? '';
  const tousCoches = visibles.length > 0 && visibles.every((p) => choix.has(p.id));
  return (
    <section className="carte pile-serree">
      <div className="section-tete"><h2 className="titre-section">Produits en ligne</h2>
        <span className="discret petit">{(liste ?? []).filter((p) => p.publie).length} publiés sur {(liste ?? []).length}</span></div>
      <p className="discret petit">Un produit publié apparaît sur le site avec son prix de caisse (promotion générale comprise) et sa disponibilité dans les boutiques. Le prix d’achat n’est jamais montré.</p>
      <div className="grille-champs">
        <label className="champ"><span>Rechercher</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, marque, variante" /></label>
        <label className="champ"><span>Afficher</span>
          <select value={filtre} onChange={(e) => setFiltre(e.target.value as typeof filtre)}>
            <option value="tous">Tous les produits</option><option value="publies">Publiés</option><option value="caches">Non publiés</option>
          </select></label>
      </div>
      <div className="rangee-actions">
        <label className="case-a-cocher"><input type="checkbox" checked={tousCoches} onChange={() => setChoix(tousCoches ? new Set() : new Set(visibles.map((p) => p.id)))} /> Tout sélectionner ({visibles.length})</label>
        <button className="bouton bouton-principal" disabled={!choix.size || occupe} onClick={() => void publier([...choix], true)}>Publier la sélection</button>
        <button className="bouton" disabled={!choix.size || occupe} onClick={() => void publier([...choix], false)}>Retirer du site</button>
      </div>
      {message && <p className="discret" role="status">{message}</p>}
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !visibles.length ? <p className="discret">Aucun produit.</p> : (
        <ul className="liste">
          {visibles.slice(0, 300).map((p) => (
            <li key={p.id} className="ligne-reglage">
              <div className="ligne">
                <input type="checkbox" aria-label={`Sélectionner ${p.nom}`} checked={choix.has(p.id)} onChange={() => setChoix((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })} />
                <PhotoProduit chemin={p.photo_url} nom={p.nom} taille={44} />
                <div className="ligne-principal">
                  <span className="ligne-titre">{p.nom}{p.variante && <span className="discret"> · {p.variante}</span>} {p.recommande && <span className="etat etat-info">Coup de cœur</span>}</span>
                  <span className="discret petit">{[p.marque, nomCat(p.categorie_id), fcfa(p.prix_vente) + ' F'].filter(Boolean).join(' · ')}{!p.photo_url && ' · sans photo'}{p.vente_bloquee && ' · retiré de la vente'}</span>
                </div>
                <button className="bouton-icone bouton-icone-action" aria-label={`Fiche vitrine de ${p.nom}`} onClick={() => setFiche(p)}><Icone nom="crayon" taille={18} /></button>
                <Interrupteur actif={p.publie} oui="En ligne" non="Caché" occupe={occupe} libelle={`Publier ${p.nom}`} onChange={() => void publier([p.id], !p.publie)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {fiche && <FicheVitrine p={fiche} fermer={() => setFiche(null)} apres={charger} />}
    </section>
  );
}

function FicheVitrine({ p, fermer, apres }: { p: ProduitSite; fermer: () => void; apres: () => Promise<void> }) {
  const [details, setDetails] = useState(p.details ?? '');
  const [conseils, setConseils] = useState(p.conseils ?? '');
  const [recommande, setRecommande] = useState(p.recommande);
  const [galerie, setGalerie] = useState<string[]>(p.galerie ?? []);
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  async function ajouterPhotos(fichiers: FileList | null) {
    if (!fichiers) return;
    setOccupe(true); setErreur('');
    try {
      const nouveaux: string[] = [];
      for (const f of [...fichiers].slice(0, 8 - galerie.length)) nouveaux.push(await envoyerPhoto(p.id, f));
      setGalerie((g) => [...g, ...nouveaux]);
    } catch (e) { setErreur((e as Error).message); }
    setOccupe(false);
  }
  async function enregistrer() {
    setOccupe(true); setErreur('');
    const { error } = await supabase.rpc('vitrine_produit', { p_produit: p.id, p_details: details, p_conseils: conseils, p_galerie: galerie, p_recommande: recommande });
    setOccupe(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <Fenetre titre="Fiche vitrine" sousTitre={[p.nom, p.variante].filter(Boolean).join(' · ')} icone="monde" fermer={fermer} large
      pied={<div className="rangee-actions"><button className="bouton" onClick={fermer}>Annuler</button><button className="bouton bouton-principal" disabled={occupe} onClick={() => void enregistrer()}>Enregistrer</button></div>}>
      <div className="pile-serree">
        <p className="discret petit">Le nom, le prix, la photo principale et la description courte se changent dans la fiche du produit (volet Stock).</p>
        <label className="champ"><span>Description détaillée</span><textarea rows={5} maxLength={4000} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Composition, bienfaits, notes olfactives…" /></label>
        <label className="champ"><span>Conseils d’utilisation</span><textarea rows={3} maxLength={2000} value={conseils} onChange={(e) => setConseils(e.target.value)} placeholder="Comment l’appliquer, à quel moment…" /></label>
        <label className="case-a-cocher"><input type="checkbox" checked={recommande} onChange={(e) => setRecommande(e.target.checked)} /> Mettre en avant (« Nos coups de cœur » sur l’accueil)</label>
        <h3 className="fiche-sous-titre">Galerie ({galerie.length} / 8)</h3>
        <div className="rangee-actions" style={{ flexWrap: 'wrap' }}>
          {galerie.map((g) => (
            <span key={g} style={{ position: 'relative' }}>
              <PhotoProduit chemin={g} nom="" taille={72} />
              <button className="outil-rond" style={{ position: 'absolute', top: -6, right: -6 }} aria-label="Retirer la photo" onClick={() => setGalerie((l) => l.filter((x) => x !== g))}><Icone nom="fermer" taille={14} /></button>
            </span>
          ))}
          {galerie.length < 8 && <label className="bouton"><Icone nom="ajouter" taille={16} /> Ajouter des photos<input type="file" accept="image/*" multiple hidden onChange={(e) => void ajouterPhotos(e.target.files)} /></label>}
        </div>
        {erreur && <p className="alerte alerte-erreur">{erreur}</p>}
      </div>
    </Fenetre>
  );
}

function BoutiquesEtCategories() {
  const [boutiques, setBoutiques] = useState<{ id: string; nom: string; visible_site: boolean; whatsapp: string | null; lien_carte: string | null; magasin_general: boolean }[] | null>(null);
  const [cats, setCats] = useState<{ id: string; nom: string; parent_id: string | null; visible_site: boolean; description: string | null }[]>([]);
  const [message, setMessage] = useState('');
  const charger = useCallback(async () => {
    const [b, c] = await Promise.all([
      supabase.from('boutiques').select('id, nom, visible_site, whatsapp, lien_carte, magasin_general').eq('actif', true).is('supprimee_le', null).order('nom'),
      supabase.from('categories').select('id, nom, parent_id, visible_site, description').eq('actif', true).order('ordre'),
    ]);
    setBoutiques(((b.data ?? []) as NonNullable<typeof boutiques>).filter((x) => !x.magasin_general)); setCats((c.data ?? []) as typeof cats);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  async function boutique(id: string, visible: boolean, whatsapp: string | null, carte: string | null) {
    setMessage('');
    const { error } = await supabase.rpc('vitrine_boutique', { p_boutique: id, p_visible: visible, p_whatsapp: whatsapp ?? '', p_lien_carte: carte ?? '' });
    if (error) return setMessage(messageErreur(error));
    await charger();
  }
  async function categorie(id: string, visible: boolean, description: string | null) {
    setMessage('');
    const { error } = await supabase.rpc('vitrine_categorie', { p_categorie: id, p_visible: visible, p_description: description ?? '' });
    if (error) return setMessage(messageErreur(error));
    await charger();
  }
  return (
    <div className="pile">
      {message && <p className="alerte alerte-erreur">{message}</p>}
      <section className="carte pile-serree">
        <h2 className="titre-section">Boutiques présentées sur le site</h2>
        <p className="discret petit">Adresse, téléphone, horaires et description viennent de la fiche de la boutique. Ajoutez ici le WhatsApp et le lien Google Maps (bouton « Itinéraire »).</p>
        {!boutiques ? <p className="discret">Chargement…</p> : (
          <ul className="liste">{boutiques.map((b) => (
            <li key={b.id} className="ligne-reglage pile-serree">
              <div className="ligne">
                <span className="carte-icone"><Icone nom="boutiques" /></span>
                <div className="ligne-principal"><span className="ligne-titre">{b.nom}</span></div>
                <Interrupteur actif={b.visible_site} oui="Visible" non="Cachée" occupe={false} libelle={`Montrer ${b.nom} sur le site`} onChange={() => void boutique(b.id, !b.visible_site, b.whatsapp, b.lien_carte)} />
              </div>
              <div className="grille-champs">
                <label className="champ"><span>WhatsApp</span><input defaultValue={b.whatsapp ?? ''} placeholder="+228 90 00 00 00" onBlur={(e) => e.target.value !== (b.whatsapp ?? '') && void boutique(b.id, b.visible_site, e.target.value, b.lien_carte)} /></label>
                <label className="champ"><span>Lien de la carte</span><input defaultValue={b.lien_carte ?? ''} placeholder="https://maps.app.goo.gl/…" onBlur={(e) => e.target.value !== (b.lien_carte ?? '') && void boutique(b.id, b.visible_site, b.whatsapp, e.target.value)} /></label>
              </div>
            </li>
          ))}</ul>
        )}
      </section>
      <section className="carte pile-serree">
        <h2 className="titre-section">Catégories visibles</h2>
        <p className="discret petit">Une catégorie cachée masque aussi ses produits et ses sous-catégories.</p>
        <ul className="liste">{cats.filter((c) => !c.parent_id).flatMap((c) => [c, ...cats.filter((s) => s.parent_id === c.id)]).map((c) => (
          <li key={c.id} className="ligne-reglage pile-serree">
            <div className="ligne">
              <div className="ligne-principal"><span className="ligne-titre">{c.parent_id ? '› ' : ''}{c.nom}</span></div>
              <Interrupteur actif={c.visible_site} oui="Visible" non="Cachée" occupe={false} libelle={`Montrer ${c.nom}`} onChange={() => void categorie(c.id, !c.visible_site, c.description)} />
            </div>
            <label className="champ"><span>Description sur le site</span><input defaultValue={c.description ?? ''} maxLength={300} placeholder="Une phrase qui présente la catégorie"
              onBlur={(e) => e.target.value !== (c.description ?? '') && void categorie(c.id, c.visible_site, e.target.value)} /></label>
          </li>
        ))}</ul>
      </section>
    </div>
  );
}

const SECTIONS: [string, string][] = [
  ['bannieres', 'Bannières'], ['annonces', 'Annonces importantes'], ['promotions', 'Promotions'], ['nouveautes', 'Nouveautés'],
  ['meilleures_ventes', 'Les plus vendus'], ['categories', 'Catégories'], ['recommandes', 'Coups de cœur'], ['plus_consultes', 'Les plus regardés'],
  ['disponibles', 'Disponibles tout de suite'], ['evenements', 'Événements à venir'], ['actualites', 'Dernières actualités'],
  ['boutiques', 'Nos boutiques'], ['a_propos', 'Présentation de MAXI'],
];
type Reglages = Record<string, string | number | boolean | string[] | null>;

function ReglagesSite({ directrice }: { directrice: boolean }) {
  const [r, setR] = useState<Reglages | null>(null);
  const [etat, setEtat] = useState('');
  const [occupe, setOccupe] = useState(false);
  useEffect(() => { void supabase.from('site_reglages').select('*').single().then(({ data }) => setR(data as Reglages)); }, []);
  if (!r) return <p className="discret" aria-busy="true">Chargement…</p>;
  const maj = (cle: string, v: Reglages[string]) => setR((x) => ({ ...x!, [cle]: v }));
  const sections = (r.sections_accueil as string[]) ?? [];
  const deplacer = (s: string, d: number) => { const l = [...sections]; const i = l.indexOf(s); const j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; maj('sections_accueil', l); };
  async function enregistrer() {
    setOccupe(true); setEtat('');
    const cles = ['nom', 'slogan', 'a_propos', 'vision', 'valeurs', 'services', 'telephone', 'whatsapp', 'email', 'adresse', 'facebook', 'instagram', 'tiktok',
      'afficher_ruptures', 'afficher_quantites', 'seuil_stock_limite', 'jours_nouveaute', 'sections_accueil'];
    const p = Object.fromEntries(cles.map((k) => [k, r![k] ?? '']));
    const { error } = await supabase.rpc('enregistrer_site_reglages', { p });
    setOccupe(false);
    setEtat(error ? messageErreur(error) : 'Réglages enregistrés : le site les affiche tout de suite.');
  }
  const texte = (cle: string, libelle: string, aide?: string, lignes = 0, max = 200) => (
    <label className="champ"><span>{libelle}</span>
      {lignes ? <textarea rows={lignes} maxLength={max} value={(r[cle] as string) ?? ''} onChange={(e) => maj(cle, e.target.value)} disabled={!directrice} />
        : <input value={(r[cle] as string) ?? ''} maxLength={max} onChange={(e) => maj(cle, e.target.value)} disabled={!directrice} placeholder={aide} />}
    </label>
  );
  return (
    <div className="pile">
      {!directrice && <p className="discret">Seule la direction modifie ces réglages.</p>}
      <section className="carte pile-serree">
        <h2 className="titre-section">Identité et présentation</h2>
        <div className="grille-champs">{texte('nom', 'Nom affiché', '', 0, 80)}{texte('slogan', 'Slogan', '', 0, 160)}</div>
        {texte('a_propos', 'À propos de MAXI (page À propos et accueil)', '', 5, 4000)}
        <div className="grille-champs">{texte('vision', 'Notre vision', '', 3, 1500)}{texte('valeurs', 'Nos valeurs', '', 3, 1500)}</div>
        {texte('services', 'Nos services', '', 3, 1500)}
      </section>
      <section className="carte pile-serree">
        <h2 className="titre-section">Coordonnées et réseaux sociaux</h2>
        <div className="grille-champs">
          {texte('telephone', 'Téléphone', '+228 90 00 00 00')}{texte('whatsapp', 'WhatsApp (bouton flottant)', '+228 90 00 00 00')}
          {texte('email', 'E-mail', 'contact@…')}{texte('adresse', 'Adresse')}
          {texte('facebook', 'Page Facebook', 'https://facebook.com/…')}{texte('instagram', 'Instagram', 'https://instagram.com/…')}{texte('tiktok', 'TikTok', 'https://tiktok.com/@…')}
        </div>
      </section>
      <section className="carte pile-serree">
        <h2 className="titre-section">Affichage des produits</h2>
        <label className="case-a-cocher"><input type="checkbox" disabled={!directrice} checked={!!r.afficher_ruptures} onChange={(e) => maj('afficher_ruptures', e.target.checked)} /> Montrer les produits en rupture de stock</label>
        <label className="case-a-cocher"><input type="checkbox" disabled={!directrice} checked={!!r.afficher_quantites} onChange={(e) => maj('afficher_quantites', e.target.checked)} /> Montrer le nombre exact d’articles en stock</label>
        <div className="grille-champs">
          <label className="champ"><span>« Stock limité » à partir de</span><input type="number" min={0} max={1000} disabled={!directrice} value={Number(r.seuil_stock_limite)} onChange={(e) => maj('seuil_stock_limite', Number(e.target.value))} /></label>
          <label className="champ"><span>Un produit reste « Nouveau » pendant (jours)</span><input type="number" min={1} max={365} disabled={!directrice} value={Number(r.jours_nouveaute)} onChange={(e) => maj('jours_nouveaute', Number(e.target.value))} /></label>
        </div>
      </section>
      <section className="carte pile-serree">
        <h2 className="titre-section">Sections de la page d’accueil</h2>
        <p className="discret petit">Cochez les sections à afficher et rangez-les dans l’ordre voulu. Une section sans contenu ne s’affiche pas.</p>
        <ul className="liste">
          {[...sections, ...SECTIONS.map(([k]) => k).filter((k) => !sections.includes(k))].map((k) => {
            const on = sections.includes(k);
            return (
              <li key={k} className="ligne-reglage"><div className="ligne">
                <label className="case-a-cocher ligne-principal"><input type="checkbox" disabled={!directrice} checked={on} onChange={() => maj('sections_accueil', on ? sections.filter((x) => x !== k) : [...sections, k])} /> {SECTIONS.find(([x]) => x === k)?.[1] ?? k}</label>
                {on && directrice && <><button className="outil-rond" aria-label="Monter" onClick={() => deplacer(k, -1)}>↑</button><button className="outil-rond" aria-label="Descendre" onClick={() => deplacer(k, 1)}>↓</button></>}
              </div></li>
            );
          })}
        </ul>
      </section>
      {directrice && <div className="rangee-actions"><button className="bouton bouton-principal" disabled={occupe} onClick={() => void enregistrer()}>Enregistrer les réglages</button>{etat && <span className="discret" role="status">{etat}</span>}</div>}
    </div>
  );
}
