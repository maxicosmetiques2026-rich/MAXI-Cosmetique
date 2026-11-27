import { fcfa, type CarteProduit as Carte, type Disponibilite } from './api';
import { Icone } from './Icone';
import { annoncer, favoris, panier, usePanier } from './panier';
import { Lien } from './routeur';
import { Visuel } from './Visuel';

export const LIBELLE_DISPO: Record<Disponibilite, string> = {
  disponible: 'En stock', limite: 'Stock limité', rupture: 'Rupture de stock', indisponible: 'Indisponible',
};

export function Pastilles({ p }: { p: Carte }) {
  const remise = p.promo ? Math.round((1 - p.prix / p.prix_normal) * 100) : 0;
  return (
    <span className="pastilles">
      {p.promo && <span className="pastille pastille-promo">-{remise} %</span>}
      {p.nouveau && <span className="pastille pastille-nouveau">Nouveau</span>}
      {p.pack && <span className="pastille">Coffret</span>}
    </span>
  );
}

export function Prix({ p, grand = false }: { p: Pick<Carte, 'prix' | 'prix_normal' | 'promo'>; grand?: boolean }) {
  return (
    <span className={'prix' + (grand ? ' prix-grand' : '')}>
      <strong>{fcfa(p.prix)}</strong>
      {p.promo && <s>{fcfa(p.prix_normal)}</s>}
    </span>
  );
}

export function Dispo({ d, quantite }: { d: Disponibilite; quantite?: number | null }) {
  return <span className={'dispo dispo-' + d}><i aria-hidden="true" />{LIBELLE_DISPO[d]}{quantite != null && d !== 'rupture' && d !== 'indisponible' ? ` · ${quantite}` : ''}</span>;
}

export function CarteProduit({ p, liste = false }: { p: Carte; liste?: boolean }) {
  const { favoris: favs } = usePanier();
  const fav = favs.includes(p.id);
  const achetable = p.disponibilite === 'disponible' || p.disponibilite === 'limite';
  const nom = [p.nom, p.variante].filter(Boolean).join(' · ');
  return (
    <article className={'carte-produit' + (liste ? ' en-liste' : '') + (achetable ? '' : ' epuise')}>
      <Lien vers={`/produit/${p.id}`} className="carte-produit-image" aria-label={nom}>
        <Visuel chemin={p.photo} texte={p.nom + ' ' + (p.variante ?? '')} alt={nom} />
        <Pastilles p={p} />
      </Lien>
      <button type="button" className={'bouton-favori' + (fav ? ' actif' : '')} aria-pressed={fav}
        aria-label={fav ? `Retirer ${p.nom} des favoris` : `Ajouter ${p.nom} aux favoris`}
        onClick={() => { favoris.basculer(p.id); annoncer(fav ? 'Retiré des favoris' : 'Ajouté aux favoris'); }}>
        <Icone nom="coeur" taille={18} />
      </button>
      <div className="carte-produit-corps">
        {p.marque && <span className="marque-produit">{p.marque}</span>}
        <Lien vers={`/produit/${p.id}`} className="nom-produit">{p.nom}{p.variante && <small> · {p.variante}</small>}</Lien>
        <Dispo d={p.disponibilite} quantite={p.quantite} />
        <div className="carte-produit-pied">
          <Prix p={p} />
          <button type="button" className="bouton-panier" disabled={!achetable} aria-label={`Ajouter ${nom} au panier`}
            onClick={() => { panier.ajouter(p); annoncer(`${p.nom} ajouté au panier`); }}>
            <Icone nom="panier" taille={18} />
          </button>
        </div>
      </div>
    </article>
  );
}

export function Squelettes({ n = 8 }: { n?: number }) {
  return <>{Array.from({ length: n }, (_, i) => <div key={i} className="carte-produit squelette" aria-hidden="true"><span /><span /><span /></div>)}</>;
}
