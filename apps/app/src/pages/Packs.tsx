import { useEffect, useState } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { messageErreur, supabase } from '../supabase';
import { useSession } from '../session';
import type { Categorie, Produit } from './Stock';
import { ChampScan } from './StockPlus';

// Packs : un produit du catalogue composé d'autres produits. Le stock est celui des
// composants ; vendre un pack les sort, la base vérifie qu'ils sont disponibles.

const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n));
const nomProduit = (p: Pick<Produit, 'nom' | 'variante'>) => [p.nom, p.variante].filter(Boolean).join(' ');
export interface Composant { produit_id: string; quantite: number }

export function chargerComposition(pack: string) {
  return supabase.from('composants_pack').select('composant_id, quantite').eq('pack_id', pack)
    .then(({ data }) => ((data ?? []) as { composant_id: string; quantite: number }[]).map((c) => ({ produit_id: c.composant_id, quantite: c.quantite })));
}

/** Liste des catégories avec « Créer une catégorie… » : la nouvelle catégorie est créée sur place et choisie. */
export function ChoixCategorie({ categories, valeur, onChange, chemin, videLibelle }: {
  categories: Categorie[]; valeur: string; onChange: (id: string) => void; chemin: (id: string) => string; videLibelle?: string;
}) {
  const [ajoutees, setAjoutees] = useState<Categorie[]>([]);
  const [creation, setCreation] = useState(false);
  const [nom, setNom] = useState('');
  const [parent, setParent] = useState('');
  const [erreur, setErreur] = useState('');
  const toutes = [...categories, ...ajoutees.filter((a) => !categories.some((c) => c.id === a.id))];
  const libelle = (id: string) => { const c = toutes.find((x) => x.id === id); const p = c?.parent_id ? toutes.find((x) => x.id === c.parent_id) : null; return p ? `${p.nom} › ${c!.nom}` : c?.nom ?? chemin(id); };
  // Liste qui s'ouvre au clic et se filtre dès qu'on tape (sans tenir compte des accents ni des majuscules).
  const [ouvert, setOuvert] = useState(false);
  const [q, setQ] = useState('');
  const [actif, setActif] = useState(0);
  const sansAccent = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const choix = [
    ...(videLibelle !== undefined ? [{ id: '', texte: videLibelle }] : []),
    ...toutes.filter((c) => !(videLibelle !== undefined && !c.parent_id && c.nom === 'Sans catégorie'))
      .map((c) => ({ id: c.id, texte: libelle(c.id) }))
      .sort((a, b) => a.texte.localeCompare(b.texte, 'fr')),
  ].filter((c) => !q.trim() || sansAccent(c.texte).includes(sansAccent(q.trim())));
  const choisir = (id: string) => { onChange(id); setOuvert(false); setQ(''); };
  const nouvelle = () => { setNom(q.trim()); setCreation(true); setOuvert(false); setQ(''); };
  async function creer() {
    setErreur('');
    if (nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    // Créée pour l'enseigne du lieu : la liste reçue ne contient que ses catégories (et les communes).
    const enseigne = categories.find((c) => c.enseigne_id)?.enseigne_id ?? null;
    const { data, error } = await supabase.rpc('enregistrer_categorie', { p_id: null, p_nom: nom.trim(), p_parent: parent || null, p_ordre: 0, p_enseigne: enseigne });
    if (error) return setErreur(error.code === '23505' ? 'Cette catégorie existe déjà.' : messageErreur(error));
    const c = { id: data as string, nom: nom.trim(), parent_id: parent || null, enseigne_id: enseigne };
    setAjoutees((a) => [...a, c]); onChange(c.id); setCreation(false); setNom(''); setParent('');
  }
  return (
    <div className="pile-serree" style={{ gap: 8 }}>
      <div className="combo-categorie" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { setOuvert(false); setQ(''); } }}>
        <input className="choix-categorie" role="combobox" aria-expanded={ouvert} aria-autocomplete="list" aria-label="Catégorie"
          value={ouvert ? q : (valeur ? libelle(valeur) : (videLibelle ?? ''))}
          placeholder={valeur ? libelle(valeur) : 'Tapez pour chercher une catégorie'}
          onFocus={() => { setOuvert(true); setActif(0); }} onClick={() => setOuvert(true)}
          onChange={(e) => { setQ(e.target.value); setOuvert(true); setActif(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setOuvert(true); setActif((i) => Math.min(i + 1, choix.length)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActif((i) => Math.max(i - 1, 0)); }
            else if (e.key === 'Enter' && ouvert) { e.preventDefault(); if (actif < choix.length) choisir(choix[actif].id); else nouvelle(); }
            else if (e.key === 'Escape') { setOuvert(false); setQ(''); }
          }} />
        <span className="combo-fleche" aria-hidden="true">▾</span>
        {ouvert && (
          <ul className="combo-liste" role="listbox">
            {choix.map((c, i) => (
              <li key={c.id || 'vide'}>
                <button type="button" role="option" aria-selected={c.id === valeur} className={'combo-option' + (i === actif ? ' actif' : '') + (c.id === valeur ? ' choisi' : '')}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => choisir(c.id)}>{c.texte}{c.id === valeur ? ' ✓' : ''}</button>
              </li>
            ))}
            {!choix.length && <li className="combo-vide">Aucune catégorie « {q.trim()} »</li>}
            <li>
              <button type="button" className={'combo-option combo-creer' + (actif === choix.length ? ' actif' : '')} onMouseDown={(e) => e.preventDefault()} onClick={nouvelle}>
                ＋ Créer {q.trim() ? `« ${q.trim()} »` : 'une catégorie'}…</button>
            </li>
          </ul>
        )}
      </div>
      {creation && (
        <div className="creation-categorie">
          <input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={60} placeholder="Nom de la catégorie (ex. Soins du visage)" aria-label="Nom de la nouvelle catégorie" autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void creer(); } }} />
          <select value={parent} onChange={(e) => setParent(e.target.value)} aria-label="Catégorie parente">
            <option value="">Catégorie principale</option>
            {toutes.filter((c) => !c.parent_id && c.nom !== 'Sans catégorie').map((c) => <option key={c.id} value={c.id}>Sous-catégorie de {c.nom}</option>)}
          </select>
          <span className="rangee-actions">
            <button type="button" className="bouton bouton-petit bouton-principal" onClick={() => void creer()}>Créer</button>
            <button type="button" className="bouton bouton-petit" onClick={() => { setCreation(false); setErreur(''); }}>Annuler</button>
          </span>
          {erreur && <span className="alerte alerte-erreur">{erreur}</span>}
        </div>
      )}
    </div>
  );
}

/** Création d'un pack, ou modification de sa composition. */
export function FormPack({ pack, produits, categories, chemin, voitMarges, fermer, apres }: {
  pack?: Produit; produits: Produit[]; categories: Categorie[]; chemin: (id: string) => string; voitMarges: boolean;
  fermer: () => void; apres: () => Promise<void>;
}) {
  const [nom, setNom] = useState(pack?.nom ?? '');
  const [categorie, setCategorie] = useState(pack?.categorie_id ?? '');
  const sansCategorie = categories.find((c) => !c.parent_id && c.nom === 'Sans catégorie')?.id ?? '';
  const [prix, setPrix] = useState(pack ? String(pack.prix_vente) : '');
  // Prix du pack : fixé par la direction ; une gérante crée le pack, la direction lui donne son prix.
  const fixePrix = ['super_admin', 'responsable_enseigne'].includes(useSession().profil?.role ?? '');
  const [code, setCode] = useState(pack?.code_barres ?? '');
  const [lignes, setLignes] = useState<Composant[]>([]);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  useEffect(() => { if (pack) void chargerComposition(pack.id).then(setLignes); }, [pack]);
  const simples = produits.filter((p) => !p.est_pack && p.id !== pack?.id);
  const produit = (id: string) => produits.find((p) => p.id === id);
  const cout = lignes.every((l) => produit(l.produit_id)?.prix_achat != null) ? lignes.reduce((s, l) => s + (produit(l.produit_id)?.prix_achat ?? 0) * l.quantite, 0) : null;
  const valeurSeparee = lignes.reduce((s, l) => s + (produit(l.produit_id)?.prix_vente ?? 0) * l.quantite, 0);
  const p = Math.floor(Number(prix) || 0);
  const ajouter = (x: Produit) => setLignes((ls) => (ls.some((l) => l.produit_id === x.id) ? ls.map((l) => (l.produit_id === x.id ? { ...l, quantite: l.quantite + 1 } : l)) : [...ls, { produit_id: x.id, quantite: 1 }]));

  async function enregistrer() {
    setErreur('');
    if (!pack && nom.trim().length < 2) return setErreur('Donnez un nom au pack.');
    if (fixePrix && !pack && (!p || p <= 0)) return setErreur('Indiquez le prix du pack.');
    if (lignes.length < 2) return setErreur('Un pack compte au moins deux produits.');
    setEnvoi(true);
    let id = pack?.id ?? null;
    if (!id) {
      const { data, error } = await supabase.rpc('enregistrer_produit', { p_id: null, p_categorie: categorie || sansCategorie, p_nom: nom.trim(), p_marque: null, p_variante: null,
        p_code_barres: code.trim() || null, p_prix: p, p_prix_achat: null });
      if (error) { setEnvoi(false); return setErreur(error.code === '23505' ? 'Ce code-barres existe déjà.' : messageErreur(error)); }
      id = data as string;
    }
    const { error } = await supabase.rpc('definir_pack', { p_pack: id, p_composants: lignes });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }

  return (
    <Fenetre titre={pack ? `Composition : ${nomProduit(pack)}` : 'Nouveau pack'} sousTitre="Plusieurs produits vendus sous une seule offre ; le stock est celui des produits qui le composent." icone="boutiques" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button>
        <button className="bouton bouton-principal" disabled={envoi} onClick={() => void enregistrer()}>{envoi ? 'Enregistrement…' : pack ? 'Enregistrer la composition' : 'Créer le pack'}</button></>}>
      <div className="formulaire">
        {!pack && (
          <div className="grille-champs">
            <label className="champ"><span>Nom du pack <span className="requis">*</span></span><input value={nom} onChange={(e) => setNom(e.target.value)} maxLength={120} placeholder="ex. Coffret éclat" autoFocus /></label>
            <label className="champ"><span>Prix du pack (FCFA) {fixePrix ? <span className="requis">*</span> : <span className="discret">(fixé par la direction)</span>}</span><input type="number" inputMode="numeric" min={0} value={prix} disabled={!fixePrix} onChange={(e) => setPrix(e.target.value)} placeholder={valeurSeparee ? `vendus séparément : ${fcfa(valeurSeparee)}` : ''} /></label>
          </div>
        )}
        <section className="bloc-articles-pack">
          <div className="rangee-actions rangee-entre">
            <h4 className="fiche-sous-titre">Articles du pack</h4>
            <span className="puce">{lignes.reduce((s2, l) => s2 + l.quantite, 0)} article{lignes.reduce((s2, l) => s2 + l.quantite, 0) > 1 ? 's' : ''}</span>
          </div>
          <ChampScan produits={simples} surProduit={ajouter} boutonAjouter placeholder="Scannez, ou tapez le nom puis « Ajouter »" />
          {!lignes.length ? <p className="discret petit">Scannez chaque article, ou tapez son nom puis touchez « Ajouter » (ou choisissez-le dans la liste). Au moins deux articles ; ajouter deux fois le même augmente sa quantité.</p> : (
            <ul className="articles-pack">
              {lignes.map((l) => {
                const x = produit(l.produit_id);
                return (
                  <li key={l.produit_id}>
                    <span className="articles-pack-nom"><strong>{x ? nomProduit(x) : 'Produit'}</strong>
                      <small className="discret">{x ? `${fcfa(x.prix_vente)} F` : ''}{voitMarges && x?.prix_achat != null ? ` · coût ${fcfa(x.prix_achat)} F` : ''}</small></span>
                    <span className="quantite-pack" aria-label={`Quantité de ${x ? nomProduit(x) : 'ce produit'}`}>
                      <button type="button" aria-label="Moins" disabled={l.quantite <= 1} onClick={() => setLignes((ls) => ls.map((y) => (y.produit_id === l.produit_id ? { ...y, quantite: Math.max(1, y.quantite - 1) } : y)))}>−</button>
                      <output>{l.quantite}</output>
                      <button type="button" aria-label="Plus" onClick={() => setLignes((ls) => ls.map((y) => (y.produit_id === l.produit_id ? { ...y, quantite: Math.min(100, y.quantite + 1) } : y)))}>+</button>
                    </span>
                    <button type="button" className="retirer-article" title="Retirer (erreur de scan)" aria-label={`Retirer ${x ? nomProduit(x) : 'ce produit'} du pack`}
                      onClick={() => setLignes((ls) => ls.filter((y) => y.produit_id !== l.produit_id))}><Icone nom="fermer" taille={16} /></button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {!pack && (
          <div className="grille-champs">
            <label className="champ"><span>Catégorie <span className="discret">(facultatif)</span></span>
              <ChoixCategorie categories={categories} valeur={categorie} onChange={setCategorie} chemin={chemin} videLibelle="Sans catégorie" /></label>
            <label className="champ"><span>Code-barres <span className="discret">(facultatif : un code interne sera créé)</span></span><input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={14} /></label>
          </div>
        )}
        {lignes.length > 0 && (
          <dl className="fiche-grille">
            <div><dt>Vendus séparément</dt><dd>{fcfa(valeurSeparee)} F</dd></div>
            {(pack ? pack.prix_vente : p) > 0 && <div><dt>Prix du pack</dt><dd>{fcfa(pack ? pack.prix_vente : p)} F{valeurSeparee > (pack ? pack.prix_vente : p) ? <small className="discret"> (économie {fcfa(valeurSeparee - (pack ? pack.prix_vente : p))} F)</small> : null}</dd></div>}
            {voitMarges && <div><dt>Coût estimé</dt><dd>{cout != null ? fcfa(cout) + ' F' : 'Un coût d’achat manque'}</dd></div>}
            {voitMarges && cout != null && (pack ? pack.prix_vente : p) > 0 && <div><dt>Marge estimée</dt><dd>{fcfa((pack ? pack.prix_vente : p) - cout)} F · {(Math.round((((pack ? pack.prix_vente : p) - cout) / (pack ? pack.prix_vente : p)) * 1000) / 10).toLocaleString('fr-FR')} %</dd></div>}
          </dl>
        )}
      </div>
    </Fenetre>
  );
}

/** Composition d'un pack et ses ventes, dans la fiche produit. */
export function DetailPack({ pack, lieu, produits, disponibles, voitMarges, modifier }: {
  pack: Produit; lieu: Lieu; produits: Produit[]; disponibles: number; voitMarges: boolean; modifier?: () => void;
}) {
  const [lignes, setLignes] = useState<Composant[] | null>(null);
  const [ventes, setVentes] = useState<{ unites: number; chiffre_affaires: number; marge: number | null } | null>(null);
  useEffect(() => {
    void chargerComposition(pack.id).then(setLignes);
    const fin = new Date(), debut = new Date(Date.now() - 30 * 864e5);
    void supabase.rpc('ventes_packs', { p_boutique: lieu.id, p_debut: debut.toISOString(), p_fin: fin.toISOString() })
      .then(({ data }) => { const x = ((data ?? []) as { pack_id: string; unites: number; chiffre_affaires: number; marge: number | null }[]).find((v) => v.pack_id === pack.id); setVentes(x ?? { unites: 0, chiffre_affaires: 0, marge: null }); });
  }, [pack.id, lieu.id]);
  const produit = (id: string) => produits.find((p) => p.id === id);
  return (
    <section className="carte-pack">
      <div className="rangee-actions rangee-entre">
        <h4 className="fiche-sous-titre">Pack : {disponibles} disponible{disponibles > 1 ? 's' : ''} ici</h4>
        {modifier && <button className="outil-rond" title="Modifier la composition" aria-label="Modifier la composition" onClick={modifier}><Icone nom="crayon" taille={16} /></button>}
      </div>
      {!lignes ? <p className="discret" aria-busy="true">Chargement…</p> : (
        <ul className="liste-simple">
          {lignes.map((l) => <li key={l.produit_id}><span>{l.quantite} × {produit(l.produit_id) ? nomProduit(produit(l.produit_id)!) : 'Produit'}</span></li>)}
        </ul>
      )}
      {ventes && <p className="discret petit">30 derniers jours : {Number(ventes.unites)} pack(s) vendu(s), {fcfa(Number(ventes.chiffre_affaires))} F{voitMarges && ventes.marge != null ? `, marge ${fcfa(Number(ventes.marge))} F` : ''}.</p>}
    </section>
  );
}
