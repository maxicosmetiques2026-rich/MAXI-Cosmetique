import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, fcfa, lienTel, lienWhatsapp, type Categorie, type InfosSite } from './api';
import { Icone } from './Icone';
import { usePanier } from './panier';
import { Lien, naviguer, useAdresse } from './routeur';

// Lien vers l'application de gestion (réservée à l'équipe, qui s'y connecte avec son identifiant).
const URL_APP = (import.meta.env.VITE_APP_URL as string | undefined) ?? 'http://localhost:5190';

export const MENU = [
  { vers: '/', libelle: 'Accueil' },
  { vers: '/a-propos', libelle: 'À propos' },
  { vers: '/boutique', libelle: 'Boutique' },
  { vers: '/categories', libelle: 'Catégories', categories: true },
  { vers: '/promotions', libelle: 'Promotions' },
  { vers: '/nouveautes', libelle: 'Nouveautés' },
  { vers: '/actualites', libelle: 'Actualités' },
  { vers: '/nos-boutiques', libelle: 'Nos boutiques' },
  { vers: '/contact', libelle: 'Contact' },
];

export function useInfos() {
  const [infos, setInfos] = useState<InfosSite | null>(null);
  useEffect(() => { api.infos().then(setInfos).catch(() => {}); }, []);
  return infos;
}
export function useCategories() {
  const [c, setC] = useState<Categorie[]>([]);
  useEffect(() => { api.categories().then(setC).catch(() => {}); }, []);
  return c;
}

function Logo() {
  return (
    <Lien vers="/" className="logo-site" aria-label="MAXI Cosmétiques, accueil">
      <span className="logo-site-rond"><img src="/marque/MAXI2.png" alt="" width="44" height="44" /></span>
      <span className="logo-site-nom">MAXI <em>Cosmétiques</em></span>
    </Lien>
  );
}

function Recherche({ auto = false, fermer }: { auto?: boolean; fermer?: () => void }) {
  const { params, chemin } = useAdresse();
  const [q, setQ] = useState(chemin === '/boutique' ? params.get('q') ?? '' : '');
  const [s, setS] = useState<Awaited<ReturnType<typeof api.suggestions>> | null>(null);
  const [ouvert, setOuvert] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (auto) ref.current?.focus(); }, [auto]);
  useEffect(() => {
    if (q.trim().length < 2) { setS(null); return; }
    const t = setTimeout(() => { api.suggestions(q).then(setS).catch(() => setS(null)); }, 220);
    return () => clearTimeout(t);
  }, [q]);
  const aller = (v: string) => { setOuvert(false); fermer?.(); naviguer(v); };
  const rien = s && !s.produits.length && !s.marques.length && !s.categories.length;
  return (
    <form className="recherche" role="search" onSubmit={(e) => { e.preventDefault(); aller('/boutique' + (q.trim() ? '?q=' + encodeURIComponent(q.trim()) : '')); }}>
      <Icone nom="recherche" taille={18} />
      <input ref={ref} type="search" value={q} placeholder="Rechercher un produit, une marque…" aria-label="Rechercher"
        onChange={(e) => { setQ(e.target.value); setOuvert(true); }} onFocus={() => setOuvert(true)}
        onBlur={() => setTimeout(() => setOuvert(false), 180)} autoComplete="off" />
      {ouvert && s && (
        <div className="suggestions" role="listbox">
          {rien && <p className="suggestion-vide">Aucun résultat pour « {q} ». Essayez un autre mot.</p>}
          {s.produits.map((p) => (
            <button type="button" key={p.id} className="suggestion" onMouseDown={() => aller('/produit/' + p.id)}>
              <span>{p.nom}{p.variante && <small> · {p.variante}</small>}</span><strong>{fcfa(p.prix)}</strong>
            </button>
          ))}
          {s.marques.map((m) => <button type="button" key={m} className="suggestion" onMouseDown={() => aller('/boutique?marque=' + encodeURIComponent(m))}><span>Marque : {m}</span></button>)}
          {s.categories.map((c) => <button type="button" key={c.id} className="suggestion" onMouseDown={() => aller('/boutique?categorie=' + c.id)}><span>Catégorie : {c.nom}</span></button>)}
        </div>
      )}
    </form>
  );
}

function Entete({ infos }: { infos: InfosSite | null }) {
  const { chemin } = useAdresse();
  const { nombre, favoris } = usePanier();
  const categories = useCategories();
  const [tiroir, setTiroir] = useState(false);
  const [cats, setCats] = useState(false);
  const [defile, setDefile] = useState(false);
  useEffect(() => { setTiroir(false); setCats(false); }, [chemin]);
  useEffect(() => {
    const f = () => setDefile(scrollY > 12);
    addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f);
  }, []);
  const actif = (v: string) => (v === '/' ? chemin === '/' : chemin.startsWith(v));
  const racines = categories.filter((c) => !c.parent);
  return (
    <header className={'entete' + (defile ? ' defile' : '')}>
      <div className="entete-barre">
        <button type="button" className="bouton-rond menu-mobile" aria-label="Ouvrir le menu" aria-expanded={tiroir} onClick={() => setTiroir(true)}><Icone nom="menu" taille={22} /></button>
        <Logo />
        <div className="entete-recherche"><Recherche /></div>
        <nav className="entete-actions" aria-label="Accès rapides">
          {infos?.whatsapp && <a className="bouton-rond cache-mobile" href={lienWhatsapp(infos.whatsapp, 'Bonjour MAXI Cosmétiques !')} target="_blank" rel="noopener" aria-label="Nous écrire sur WhatsApp"><Icone nom="whatsapp" taille={20} /></a>}
          <Lien vers="/favoris" className="bouton-rond" aria-label={`Favoris (${favoris.length})`}><Icone nom="coeur" taille={20} />{favoris.length > 0 && <span className="compteur">{favoris.length}</span>}</Lien>
          <Lien vers="/compte" className="bouton-rond" aria-label="Mon compte"><Icone nom="compte" taille={20} /></Lien>
          <Lien vers="/panier" className="bouton-rond bouton-panier-entete" aria-label={`Panier (${nombre} article${nombre > 1 ? 's' : ''})`}><Icone nom="panier" taille={20} />{nombre > 0 && <span className="compteur">{nombre}</span>}</Lien>
        </nav>
      </div>
      <nav className="menu-principal" aria-label="Menu principal">
        {MENU.map((m) => m.categories ? (
          <div key={m.vers} className="menu-deroulant" onMouseEnter={() => setCats(true)} onMouseLeave={() => setCats(false)}>
            <button type="button" className={'menu-lien' + (actif('/boutique') && chemin !== '/boutique' ? '' : '')} aria-expanded={cats} onClick={() => setCats((x) => !x)}>
              {m.libelle} <span aria-hidden="true">▾</span>
            </button>
            {cats && racines.length > 0 && (
              <div className="menu-categories">
                {racines.map((c) => (
                  <div key={c.id} className="menu-categorie">
                    <Lien vers={`/boutique?categorie=${c.id}`} className="menu-categorie-titre">{c.nom}</Lien>
                    {categories.filter((s) => s.parent === c.id).map((s) => <Lien key={s.id} vers={`/boutique?categorie=${s.id}`}>{s.nom}</Lien>)}
                  </div>
                ))}
                <Lien vers="/categories" className="menu-categorie-tout">Toutes les catégories →</Lien>
              </div>
            )}
          </div>
        ) : (
          <Lien key={m.vers} vers={m.vers} className={'menu-lien' + (actif(m.vers) ? ' actif' : '')} aria-current={actif(m.vers) ? 'page' : undefined}>{m.libelle}</Lien>
        ))}
      </nav>
      {tiroir && (
        <div className="voile" onClick={() => setTiroir(false)}>
          <div className="tiroir" role="dialog" aria-modal="true" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
            <div className="tiroir-tete"><Logo /><button type="button" className="bouton-rond" aria-label="Fermer le menu" onClick={() => setTiroir(false)}><Icone nom="fermer" taille={20} /></button></div>
            <Recherche fermer={() => setTiroir(false)} />
            <nav className="tiroir-liens">
              {MENU.map((m) => <Lien key={m.vers} vers={m.vers} className={'tiroir-lien' + (actif(m.vers) ? ' actif' : '')}>{m.libelle}</Lien>)}
              <Lien vers="/compte" className="tiroir-lien">Mon compte</Lien>
              <Lien vers="/favoris" className="tiroir-lien">Mes favoris</Lien>
              <Lien vers="/panier" className="tiroir-lien">Panier{nombre ? ` (${nombre})` : ''}</Lien>
              <Lien vers="/suivi" className="tiroir-lien">Suivre une commande</Lien>
            </nav>
            {infos && <Contacts infos={infos} />}
          </div>
        </div>
      )}
    </header>
  );
}

export function Contacts({ infos }: { infos: InfosSite }) {
  return (
    <div className="contacts-rapides">
      {infos.whatsapp && <a className="bouton bouton-whatsapp" href={lienWhatsapp(infos.whatsapp, 'Bonjour MAXI Cosmétiques !')} target="_blank" rel="noopener"><Icone nom="whatsapp" taille={18} /> WhatsApp</a>}
      {infos.telephone && <a className="bouton bouton-clair" href={lienTel(infos.telephone)}><Icone nom="telephone" taille={18} /> Appeler</a>}
    </div>
  );
}

function Pied({ infos }: { infos: InfosSite | null }) {
  const reseaux = infos ? ([['facebook', infos.facebook], ['instagram', infos.instagram], ['tiktok', infos.tiktok]] as const).filter(([, u]) => u) : [];
  return (
    <footer className="pied">
      <div className="pied-grille">
        <div className="pile">
          <Logo />
          <p className="discret">{infos?.slogan ?? 'La beauté à portée de main'}</p>
          {reseaux.length > 0 && <div className="reseaux">{reseaux.map(([n, u]) => <a key={n} href={u!} target="_blank" rel="noopener" className="bouton-rond" aria-label={n}><Icone nom={n} taille={18} /></a>)}</div>}
        </div>
        <div className="pile"><h3>Boutique</h3><Lien vers="/boutique">Tous les produits</Lien><Lien vers="/promotions">Promotions</Lien><Lien vers="/nouveautes">Nouveautés</Lien><Lien vers="/categories">Catégories</Lien></div>
        <div className="pile"><h3>MAXI Cosmétiques</h3><Lien vers="/a-propos">À propos</Lien><Lien vers="/nos-boutiques">Nos boutiques</Lien><Lien vers="/actualites">Actualités</Lien><Lien vers="/faq">Questions fréquentes</Lien></div>
        <div className="pile">
          <h3>Nous joindre</h3>
          {infos?.telephone && <a href={lienTel(infos.telephone)}>{infos.telephone}</a>}
          {infos?.email && <a href={'mailto:' + infos.email}>{infos.email}</a>}
          {infos?.adresse && <span className="discret">{infos.adresse}</span>}
          <Lien vers="/contact">Formulaire de contact</Lien>
        </div>
      </div>
      <div className="pied-bas">
        <span>© {new Date().getFullYear()} MAXI Cosmétiques</span>
        <span className="pied-liens"><Lien vers="/suivi">Suivre une commande</Lien><Lien vers="/page/conditions-de-vente">Conditions de vente</Lien><Lien vers="/page/confidentialite">Confidentialité</Lien><a href={URL_APP} rel="noopener">Espace équipe</a></span>
      </div>
    </footer>
  );
}

function Toast() {
  const [t, setT] = useState<{ texte: string; n: number } | null>(null);
  useEffect(() => {
    let minut: ReturnType<typeof setTimeout>;
    const f = (e: Event) => { setT({ texte: (e as CustomEvent<string>).detail, n: Date.now() }); clearTimeout(minut); minut = setTimeout(() => setT(null), 2600); };
    addEventListener('maxi-toast', f); return () => removeEventListener('maxi-toast', f);
  }, []);
  return <div className="toast-zone" role="status" aria-live="polite">{t && <div key={t.n} className="toast"><Icone nom="verifie" taille={18} />{t.texte}</div>}</div>;
}

export function Coquille({ children }: { children: ReactNode }) {
  const infos = useInfos();
  return (
    <>
      <a className="aller-contenu" href="#contenu">Aller au contenu</a>
      <Entete infos={infos} />
      <main id="contenu" className="contenu">{children}</main>
      <Pied infos={infos} />
      {infos?.whatsapp && (
        <a className="whatsapp-flottant" href={lienWhatsapp(infos.whatsapp, 'Bonjour MAXI Cosmétiques !')} target="_blank" rel="noopener" aria-label="Discuter sur WhatsApp">
          <Icone nom="whatsapp" taille={26} />
        </a>
      )}
      <Toast />
    </>
  );
}
