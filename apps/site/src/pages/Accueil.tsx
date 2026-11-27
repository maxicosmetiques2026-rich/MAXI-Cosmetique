import { useEffect, useState, type ReactNode } from 'react';
import { api, lienWhatsapp, type Accueil as DonneesAccueil, type BoutiquePublique, type CarteProduit as Carte } from '../api';
import { CarteProduit, Squelettes } from '../CarteProduit';
import { Contacts, useCategories, useInfos } from '../Coquille';
import { Icone } from '../Icone';
import { Lien, useTitre } from '../routeur';
import { Illustration } from '../Visuel';
import { PRODUITS } from '../FondBeaute';
import { Erreur } from './Communs';

export function Rangee({ titre, sousTitre, vers, produits, chargement }: { titre: string; sousTitre?: string; vers?: string; produits: Carte[]; chargement?: boolean }) {
  if (!chargement && !produits.length) return null;
  return (
    <section className="section">
      <div className="section-tete">
        <div><h2>{titre}</h2>{sousTitre && <p className="discret">{sousTitre}</p>}</div>
        {vers && <Lien vers={vers} className="lien-fleche">Tout voir <Icone nom="fleche" taille={16} /></Lien>}
      </div>
      <div className="rail">{chargement ? <Squelettes n={4} /> : produits.map((p) => <CarteProduit key={p.id} p={p} />)}</div>
    </section>
  );
}

function Heros({ promo, nb }: { promo: number; nb: number }) {
  const infos = useInfos();
  return (
    <section className="heros">
      <div className="heros-texte">
        <span className="surtitre">{promo > 0 ? `Promotion en cours : -${promo} % sur toute la boutique` : 'Maquillage · Soins · Parfums'}</span>
        <h1>{infos?.slogan ?? 'La beauté à portée de main'}</h1>
        <p>Des produits de beauté choisis avec soin, disponibles dans nos boutiques et livrés chez vous.{nb > 0 ? ` ${nb} produits vous attendent.` : ''}</p>
        <div className="heros-actions">
          <Lien vers="/boutique" className="bouton bouton-or">Découvrir la boutique <Icone nom="fleche" taille={18} /></Lien>
          <Lien vers="/promotions" className="bouton bouton-clair"><Icone nom="cadeau" taille={18} /> Promotions</Lien>
        </div>
        <ul className="heros-atouts">
          <li><Icone nom="livraison" taille={18} /> Livraison ou retrait en boutique</li>
          <li><Icone nom="bouclier" taille={18} /> Produits authentiques</li>
          <li><Icone nom="whatsapp" taille={18} /> Conseils sur WhatsApp</li>
        </ul>
      </div>
      <div className="heros-scene" aria-hidden="true">
        <span className="heros-halo" />
        {(['parfum', 'pot', 'rouge', 'serum', 'poudrier', 'vernis'] as (keyof typeof PRODUITS)[]).map((p, i) => (
          <span key={p} className={'heros-objet heros-objet-' + i}>
            <svg viewBox="0 0 64 64" fill="none" stroke="#a9581f" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">{PRODUITS[p]}</svg>
          </span>
        ))}
      </div>
    </section>
  );
}

function Categories() {
  const cats = useCategories().filter((c) => !c.parent && c.produits > 0);
  if (!cats.length) return null;
  return (
    <section className="section">
      <div className="section-tete"><div><h2>Nos catégories</h2><p className="discret">Trouvez vite ce qu’il vous faut</p></div><Lien vers="/categories" className="lien-fleche">Toutes <Icone nom="fleche" taille={16} /></Lien></div>
      <div className="grille-categories">
        {cats.slice(0, 8).map((c, i) => (
          <Lien key={c.id} vers={`/boutique?categorie=${c.id}`} className={'carte-categorie' + (i === 0 ? ' grande' : '')}>
            <Illustration texte={c.nom} />
            <span><strong>{c.nom}</strong><small>{c.produits} produit{c.produits > 1 ? 's' : ''}</small></span>
          </Lien>
        ))}
      </div>
    </section>
  );
}

function Boutiques() {
  const [b, setB] = useState<BoutiquePublique[]>([]);
  useEffect(() => { api.boutiques().then(setB).catch(() => {}); }, []);
  if (!b.length) return null;
  return (
    <section className="section">
      <div className="section-tete"><div><h2>Nos boutiques</h2><p className="discret">Venez nous rendre visite</p></div><Lien vers="/nos-boutiques" className="lien-fleche">Toutes <Icone nom="fleche" taille={16} /></Lien></div>
      <div className="grille-boutiques">{b.slice(0, 3).map((x) => <CarteBoutique key={x.id} b={x} />)}</div>
    </section>
  );
}

export function CarteBoutique({ b }: { b: BoutiquePublique }) {
  return (
    <article className="carte-boutique verre">
      <div className="carte-boutique-tete">
        <span className="carte-boutique-icone" style={{ background: b.couleur ?? undefined }}><Icone nom="boutiques" taille={22} /></span>
        <div><h3>{b.nom}</h3>{b.enseigne && <small className="discret">{b.enseigne}</small>}</div>
      </div>
      {b.description && <p className="discret">{b.description}</p>}
      <ul className="infos-boutique">
        {(b.adresse || b.ville) && <li><Icone nom="lieu" taille={16} />{[b.adresse, b.ville].filter(Boolean).join(', ')}</li>}
        {b.horaires && <li><Icone nom="horloge" taille={16} />{b.horaires}</li>}
        {b.telephone && <li><Icone nom="telephone" taille={16} />{b.telephone}</li>}
      </ul>
      <div className="carte-boutique-actions">
        {b.carte && <a className="bouton bouton-clair petit" href={b.carte} target="_blank" rel="noopener"><Icone nom="lieu" taille={16} /> Itinéraire</a>}
        {b.telephone && <a className="bouton bouton-clair petit" href={'tel:' + b.telephone.replace(/\s/g, '')}><Icone nom="telephone" taille={16} /> Appeler</a>}
        {b.whatsapp && <a className="bouton bouton-whatsapp petit" href={lienWhatsapp(b.whatsapp, `Bonjour ${b.nom} !`)} target="_blank" rel="noopener"><Icone nom="whatsapp" taille={16} /> WhatsApp</a>}
      </div>
    </article>
  );
}

function APropos() {
  const infos = useInfos();
  return (
    <section className="section bento">
      <div className="bento-case bento-large verre">
        <span className="surtitre">MAXI Cosmétiques</span>
        <h2>Votre beauté, notre métier</h2>
        <p>{infos?.a_propos || 'MAXI Cosmétiques réunit le meilleur du maquillage, des soins et des parfums dans des boutiques où l’on prend le temps de vous conseiller.'}</p>
        <Lien vers="/a-propos" className="lien-fleche">Notre histoire <Icone nom="fleche" taille={16} /></Lien>
      </div>
      <div className="bento-case verre"><Icone nom="feuille" taille={26} /><h3>Produits choisis</h3><p className="discret">Des marques sélectionnées et des produits authentiques.</p></div>
      <div className="bento-case verre"><Icone nom="livraison" taille={26} /><h3>Livraison ou retrait</h3><p className="discret">Faites-vous livrer ou passez prendre votre commande en boutique.</p></div>
      <div className="bento-case bento-contact verre">
        <h3>Besoin d’un conseil ?</h3><p className="discret">Notre équipe vous répond.</p>
        {infos && <Contacts infos={infos} />}
      </div>
    </section>
  );
}

export function Accueil() {
  useTitre('', 'MAXI Cosmétiques : maquillage, soins, parfums. Commandez en ligne, livraison ou retrait en boutique.');
  const infos = useInfos();
  const [d, setD] = useState<DonneesAccueil | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const charger = () => { setErr(null); api.accueil().then(setD).catch((e: Error) => setErr(e.message)); };
  useEffect(charger, []);
  const sections = infos?.sections ?? ['promotions', 'nouveautes', 'meilleures_ventes', 'categories', 'recommandes', 'plus_consultes', 'boutiques', 'a_propos'];
  const c = !d && !err;
  const blocs: Record<string, ReactNode> = {
    promotions: <Rangee titre="Promotions" sousTitre="Les bonnes affaires du moment" vers="/promotions" produits={d?.promotions ?? []} chargement={c} />,
    nouveautes: <Rangee titre="Nouveautés" sousTitre="Fraîchement arrivés" vers="/nouveautes" produits={d?.nouveautes ?? []} chargement={c} />,
    meilleures_ventes: <Rangee titre="Les plus vendus" vers="/boutique?tri=ventes" produits={d?.meilleures_ventes ?? []} />,
    recommandes: <Rangee titre="Nos coups de cœur" sousTitre="Sélectionnés par nos conseillères" produits={d?.recommandes ?? []} />,
    plus_consultes: <Rangee titre="Les plus regardés" vers="/boutique?tri=consultes" produits={d?.plus_consultes ?? []} />,
    disponibles: <Rangee titre="Disponibles tout de suite" vers="/boutique?disponible=1" produits={d?.disponibles ?? []} />,
    categories: <Categories />,
    boutiques: <Boutiques />,
    a_propos: <APropos />,
  };
  return (
    <>
      <Heros promo={infos?.promo_pct ?? 0} nb={d?.nb_produits ?? 0} />
      {err && <Erreur message={err} reessayer={charger} />}
      {d && d.nb_produits === 0 && (
        <section className="section vide verre">
          <Illustration texte="crème" />
          <h2>La boutique en ligne ouvre bientôt</h2>
          <p className="discret">Nos produits arrivent sur le site. En attendant, passez nous voir ou écrivez-nous.</p>
          {infos && <Contacts infos={infos} />}
        </section>
      )}
      {sections.map((s) => <div key={s}>{blocs[s] ?? null}</div>)}
    </>
  );
}
