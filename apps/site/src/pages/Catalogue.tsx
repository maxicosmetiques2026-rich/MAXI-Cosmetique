import { useEffect, useMemo, useState } from 'react';
import { api, type CarteProduit as Carte, type Filtres } from '../api';
import { CarteProduit, Squelettes } from '../CarteProduit';
import { useCategories } from '../Coquille';
import { Icone } from '../Icone';
import { naviguer, useAdresse, useTitre } from '../routeur';
import { Erreur, FilAriane, Vide } from './Communs';

const TRIS: [string, string][] = [
  ['pertinence', 'Pertinence'], ['nouveautes', 'Nouveautés'], ['prix_asc', 'Prix croissant'], ['prix_desc', 'Prix décroissant'],
  ['ventes', 'Meilleures ventes'], ['popularite', 'Popularité'], ['promotions', 'Promotions'], ['consultes', 'Les plus consultés'],
];

export function Catalogue({ mode = 'boutique' }: { mode?: 'boutique' | 'promotions' | 'nouveautes' }) {
  const { params, chemin } = useAdresse();
  const categories = useCategories();
  const [marques, setMarques] = useState<string[]>([]);
  useEffect(() => { api.marques().then(setMarques).catch(() => {}); }, []);
  const f: Filtres = useMemo(() => ({
    recherche: params.get('q') ?? undefined, categorie: params.get('categorie') ?? undefined, marque: params.get('marque') ?? undefined,
    prixMin: params.get('min') ? Number(params.get('min')) : undefined, prixMax: params.get('max') ? Number(params.get('max')) : undefined,
    disponible: params.get('disponible') === '1', promo: mode === 'promotions' || params.get('promo') === '1',
    nouveau: mode === 'nouveautes' || params.get('nouveau') === '1', variante: params.get('variante') ?? undefined,
    tri: params.get('tri') ?? (mode === 'nouveautes' ? 'nouveautes' : mode === 'promotions' ? 'promotions' : 'pertinence'),
  }), [params.toString(), mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const [produits, setProduits] = useState<Carte[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [etat, setEtat] = useState<'chargement' | 'pret' | 'suite' | 'erreur'>('chargement');
  const [erreur, setErreur] = useState('');
  const [filtresOuverts, setFiltresOuverts] = useState(false);
  const [vue, setVue] = useState<'grille' | 'liste'>(() => { try { return (localStorage.getItem('maxi-site-vue') as 'liste') ?? 'grille'; } catch { return 'grille'; } });
  const cle = JSON.stringify(f);

  const charger = (p: number) => {
    setEtat(p === 1 ? 'chargement' : 'suite');
    api.catalogue({ ...f, page: p }).then((r) => {
      setTotal(r.total); setPage(p);
      setProduits((x) => (p === 1 ? r.produits : [...x, ...r.produits.filter((n) => !x.some((y) => y.id === n.id))]));
      setEtat('pret');
    }).catch((e: Error) => { setErreur(e.message); setEtat('erreur'); });
  };
  useEffect(() => { charger(1); }, [cle]); // eslint-disable-line react-hooks/exhaustive-deps

  const cat = categories.find((c) => c.id === f.categorie);
  const parent = cat?.parent ? categories.find((c) => c.id === cat.parent) : undefined;
  const titre = mode === 'promotions' ? 'Promotions' : mode === 'nouveautes' ? 'Nouveautés' : f.recherche ? `Résultats pour « ${f.recherche} »` : cat?.nom ?? 'Tous nos produits';
  useTitre(titre, cat?.description ?? `${titre} : maquillage, soins, parfums chez MAXI Cosmétiques.`);

  const regler = (cle: string, valeur: string | null) => {
    const p = new URLSearchParams(params);
    if (valeur === null || valeur === '') p.delete(cle); else p.set(cle, valeur);
    const q = p.toString();
    naviguer(chemin + (q ? '?' + q : ''), true);
  };
  const actifs = [
    f.categorie && cat && { cle: 'categorie', libelle: cat.nom },
    f.marque && { cle: 'marque', libelle: f.marque },
    f.prixMin != null && { cle: 'min', libelle: `≥ ${f.prixMin} F` },
    f.prixMax != null && { cle: 'max', libelle: `≤ ${f.prixMax} F` },
    f.disponible && { cle: 'disponible', libelle: 'En stock' },
    mode !== 'promotions' && f.promo && { cle: 'promo', libelle: 'En promotion' },
    mode !== 'nouveautes' && f.nouveau && { cle: 'nouveau', libelle: 'Nouveautés' },
    f.variante && { cle: 'variante', libelle: f.variante },
    f.recherche && { cle: 'q', libelle: `« ${f.recherche} »` },
  ].filter(Boolean) as { cle: string; libelle: string }[];
  const changerVue = (v: 'grille' | 'liste') => { setVue(v); try { localStorage.setItem('maxi-site-vue', v); } catch { /* */ } };

  const panneau = (
    <div className="filtres verre">
      <div className="filtres-tete"><h2>Filtrer</h2><button type="button" className="bouton-rond cache-bureau" aria-label="Fermer les filtres" onClick={() => setFiltresOuverts(false)}><Icone nom="fermer" taille={18} /></button></div>
      <label className="champ"><span>Catégorie</span>
        <select value={f.categorie ?? ''} onChange={(e) => regler('categorie', e.target.value)}>
          <option value="">Toutes</option>
          {categories.filter((c) => !c.parent).map((c) => [
            <option key={c.id} value={c.id}>{c.nom}</option>,
            ...categories.filter((s) => s.parent === c.id).map((s) => <option key={s.id} value={s.id}>   › {s.nom}</option>),
          ])}
        </select>
      </label>
      {marques.length > 0 && (
        <label className="champ"><span>Marque</span>
          <select value={f.marque ?? ''} onChange={(e) => regler('marque', e.target.value)}>
            <option value="">Toutes</option>{marques.map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
      )}
      <fieldset className="champ"><legend>Prix (FCFA)</legend>
        <div className="deux-champs">
          <input type="number" inputMode="numeric" min={0} placeholder="Min" defaultValue={f.prixMin} aria-label="Prix minimum" onBlur={(e) => regler('min', e.target.value)} />
          <input type="number" inputMode="numeric" min={0} placeholder="Max" defaultValue={f.prixMax} aria-label="Prix maximum" onBlur={(e) => regler('max', e.target.value)} />
        </div>
      </fieldset>
      <label className="champ"><span>Couleur, taille, format, volume</span>
        <input type="text" placeholder="Ex. 50 ml, rouge, beige" defaultValue={f.variante} onBlur={(e) => regler('variante', e.target.value.trim())} />
      </label>
      <label className="case"><input type="checkbox" checked={!!f.disponible} onChange={(e) => regler('disponible', e.target.checked ? '1' : null)} /> En stock uniquement</label>
      {mode !== 'promotions' && <label className="case"><input type="checkbox" checked={!!f.promo} onChange={(e) => regler('promo', e.target.checked ? '1' : null)} /> En promotion</label>}
      {mode !== 'nouveautes' && <label className="case"><input type="checkbox" checked={!!f.nouveau} onChange={(e) => regler('nouveau', e.target.checked ? '1' : null)} /> Nouveautés</label>}
      {actifs.length > 0 && <button type="button" className="bouton bouton-clair petit" onClick={() => naviguer(chemin, true)}>Effacer les filtres</button>}
    </div>
  );

  return (
    <div className="page-catalogue">
      <FilAriane etapes={[
        ...(mode === 'boutique' ? [{ libelle: 'Boutique', vers: cat || f.recherche ? '/boutique' : undefined }] : [{ libelle: titre }]),
        ...(parent ? [{ libelle: parent.nom, vers: '/boutique?categorie=' + parent.id }] : []),
        ...(cat ? [{ libelle: cat.nom }] : []),
      ]} />
      <div className="titre-page">
        <div><h1>{titre}</h1>{cat?.description && <p className="discret">{cat.description}</p>}</div>
        <span className="discret">{etat === 'chargement' ? 'Recherche…' : `${total} produit${total > 1 ? 's' : ''}`}</span>
      </div>
      {cat && !cat.parent && categories.some((s) => s.parent === cat.id) && (
        <div className="puces-defilantes">{categories.filter((s) => s.parent === cat.id).map((s) => <button type="button" key={s.id} className="puce" onClick={() => regler('categorie', s.id)}>{s.nom}</button>)}</div>
      )}
      <div className="catalogue">
        <aside className={'colonne-filtres' + (filtresOuverts ? ' ouverte' : '')} onClick={(e) => e.target === e.currentTarget && setFiltresOuverts(false)}>{panneau}</aside>
        <div className="pile">
          <div className="barre-outils">
            <button type="button" className="bouton bouton-clair petit cache-bureau" onClick={() => setFiltresOuverts(true)}><Icone nom="filtre" taille={16} /> Filtres{actifs.length ? ` (${actifs.length})` : ''}</button>
            <div className="filtres-actifs">{actifs.map((a) => <button type="button" key={a.cle} className="puce puce-active" onClick={() => regler(a.cle, null)} aria-label={`Retirer le filtre ${a.libelle}`}>{a.libelle} <Icone nom="fermer" taille={12} /></button>)}</div>
            <label className="tri"><span className="sr">Trier par</span>
              <select value={f.tri} onChange={(e) => regler('tri', e.target.value)}>{TRIS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </label>
            <div className="choix-vue" role="group" aria-label="Affichage">
              <button type="button" aria-pressed={vue === 'grille'} onClick={() => changerVue('grille')} aria-label="Grille"><Icone nom="grille" taille={16} /></button>
              <button type="button" aria-pressed={vue === 'liste'} onClick={() => changerVue('liste')} aria-label="Liste"><Icone nom="liste" taille={16} /></button>
            </div>
          </div>
          {etat === 'erreur' && <Erreur message={erreur} reessayer={() => charger(1)} />}
          {etat !== 'erreur' && (
            <div className={'grille-produits' + (vue === 'liste' ? ' liste' : '')}>
              {etat === 'chargement' ? <Squelettes /> : produits.map((p) => <CarteProduit key={p.id} p={p} liste={vue === 'liste'} />)}
            </div>
          )}
          {etat === 'pret' && !produits.length && (
            <Vide titre={f.recherche ? 'Aucun produit ne correspond' : 'Aucun produit ici pour le moment'}
              texte={f.recherche ? 'Vérifiez l’orthographe ou essayez un mot plus court. Vous pouvez aussi nous demander sur WhatsApp.' : 'Essayez une autre catégorie ou retirez des filtres.'}
              action={actifs.length ? <button type="button" className="bouton bouton-clair" onClick={() => naviguer(chemin, true)}>Effacer les filtres</button> : undefined} />
          )}
          {produits.length < total && etat !== 'chargement' && (
            <div className="pagination">
              <span className="discret">{produits.length} sur {total}</span>
              <button type="button" className="bouton bouton-clair" disabled={etat === 'suite'} onClick={() => charger(page + 1)}>{etat === 'suite' ? 'Chargement…' : 'Voir plus de produits'}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function PageCategories() {
  const categories = useCategories();
  useTitre('Catégories', 'Toutes les catégories de produits MAXI Cosmétiques : maquillage, soins, parfums, cheveux, hygiène, accessoires.');
  const racines = categories.filter((c) => !c.parent);
  return (
    <div className="pile-large">
      <FilAriane etapes={[{ libelle: 'Catégories' }]} />
      <div className="titre-page"><h1>Catégories</h1></div>
      {!racines.length ? <Squelettes n={4} /> : (
        <div className="grille-categories grandes">
          {racines.map((c) => (
            <div key={c.id} className="bloc-categorie verre">
              <a href={`/boutique?categorie=${c.id}`} onClick={(e) => { e.preventDefault(); naviguer(`/boutique?categorie=${c.id}`); }} className="bloc-categorie-tete">
                <span><strong>{c.nom}</strong><small className="discret">{c.produits} produit{c.produits > 1 ? 's' : ''}</small></span><Icone nom="fleche" taille={18} />
              </a>
              {c.description && <p className="discret">{c.description}</p>}
              <div className="puces-defilantes">{categories.filter((s) => s.parent === c.id).map((s) => <button type="button" key={s.id} className="puce" onClick={() => naviguer(`/boutique?categorie=${s.id}`)}>{s.nom}</button>)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
