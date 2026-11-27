import { useEffect, useState } from 'react';
import { api, lienWhatsapp, type FicheProduit } from '../api';
import { Dispo, Pastilles, Prix } from '../CarteProduit';
import { useInfos } from '../Coquille';
import { Icone } from '../Icone';
import { annoncer, favoris, panier, usePanier } from '../panier';
import { naviguer, useTitre } from '../routeur';
import { Visuel } from '../Visuel';
import { Rangee } from './Accueil';
import { Erreur, FilAriane, Introuvable } from './Communs';

export function Produit({ id }: { id: string }) {
  const [p, setP] = useState<FicheProduit | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [image, setImage] = useState(0);
  const [qte, setQte] = useState(1);
  const infos = useInfos();
  const { favoris: favs } = usePanier();
  const charger = () => { setErr(null); setP(undefined); api.produit(id).then(setP).catch((e: Error) => setErr(e.message)); };
  useEffect(() => { charger(); setImage(0); setQte(1); api.vue(id); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const nom = p ? [p.nom, p.variante].filter(Boolean).join(' · ') : '';
  useTitre(nom, p?.description ?? (p ? `${nom}${p.marque ? ' de ' + p.marque : ''} chez MAXI Cosmétiques.` : undefined));

  if (err) return <Erreur message={err} reessayer={charger} />;
  if (p === null) return <Introuvable />;
  if (!p) return <div className="fiche squelette-fiche" aria-busy="true"><span /><span /></div>;

  const images = [p.photo, ...p.galerie].filter((x): x is string => !!x);
  const achetable = p.disponibilite === 'disponible' || p.disponibilite === 'limite';
  const max = p.quantite ?? 99;
  const fav = favs.includes(p.id);
  const partager = async () => {
    const url = location.href;
    try {
      if (navigator.share) await navigator.share({ title: nom, text: `${nom} chez MAXI Cosmétiques`, url });
      else { await navigator.clipboard.writeText(url); annoncer('Lien copié'); }
    } catch { /* partage annulé */ }
  };
  const ajouter = () => { panier.ajouter(p, qte); annoncer(`${p.nom} ajouté au panier`); };

  return (
    <div className="pile-large">
      <FilAriane etapes={[
        { libelle: 'Boutique', vers: '/boutique' },
        ...(p.categorie_racine !== p.categorie ? [{ libelle: p.categorie_racine_nom, vers: '/boutique?categorie=' + p.categorie_racine }] : []),
        { libelle: p.categorie_nom, vers: '/boutique?categorie=' + p.categorie },
        { libelle: p.nom },
      ]} />
      <article className="fiche">
        <div className="fiche-galerie">
          <div className="fiche-image verre">
            <Visuel chemin={images[image] ?? null} texte={p.nom + ' ' + (p.variante ?? '')} alt={nom} />
            <Pastilles p={p} />
          </div>
          {images.length > 1 && (
            <div className="vignettes">{images.map((im, i) => (
              <button type="button" key={im} className={i === image ? 'actif' : ''} onClick={() => setImage(i)} aria-label={`Photo ${i + 1}`}>
                <Visuel chemin={im} texte={p.nom} alt="" />
              </button>
            ))}</div>
          )}
        </div>
        <div className="fiche-infos">
          {p.marque && <a className="marque-produit" href={'/boutique?marque=' + encodeURIComponent(p.marque)} onClick={(e) => { e.preventDefault(); naviguer('/boutique?marque=' + encodeURIComponent(p.marque!)); }}>{p.marque}</a>}
          <h1>{p.nom}</h1>
          {p.description && <p className="fiche-accroche">{p.description}</p>}
          <Prix p={p} grand />
          <Dispo d={p.disponibilite} quantite={p.quantite} />
          {p.variantes.length > 1 && (
            <div className="variantes" role="group" aria-label="Choisir une variante">
              <span className="etiquette">Variante</span>
              <div className="puces-defilantes">
                {p.variantes.map((v) => (
                  <button type="button" key={v.id} className={'puce' + (v.id === p.id ? ' puce-active' : '') + (v.disponibilite === 'rupture' ? ' barree' : '')}
                    aria-pressed={v.id === p.id} onClick={() => naviguer('/produit/' + v.id, true)}>
                    {v.variante ?? 'Standard'}{v.prix !== p.prix && <small> · {new Intl.NumberFormat('fr-FR').format(v.prix)} F</small>}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="fiche-achat">
            <div className="quantite" aria-label="Quantité">
              <button type="button" onClick={() => setQte((q) => Math.max(1, q - 1))} aria-label="Moins" disabled={!achetable}>−</button>
              <output aria-live="polite">{qte}</output>
              <button type="button" onClick={() => setQte((q) => Math.min(max, q + 1))} aria-label="Plus" disabled={!achetable || qte >= max}>+</button>
            </div>
            <button type="button" className="bouton bouton-or" disabled={!achetable} onClick={ajouter}><Icone nom="panier" taille={18} /> Ajouter au panier</button>
            <button type="button" className="bouton bouton-sombre" disabled={!achetable} onClick={() => { ajouter(); naviguer('/panier'); }}>Acheter</button>
          </div>
          {!achetable && <p className="discret">{p.disponibilite === 'indisponible' ? 'Ce produit n’est pas proposé à la vente pour le moment.' : 'Ce produit est épuisé. Écrivez-nous pour savoir quand il revient.'}</p>}
          <div className="fiche-actions">
            <button type="button" className={'bouton bouton-clair petit' + (fav ? ' actif' : '')} aria-pressed={fav} onClick={() => { favoris.basculer(p.id); annoncer(fav ? 'Retiré des favoris' : 'Ajouté aux favoris'); }}>
              <Icone nom="coeur" taille={16} /> {fav ? 'Dans vos favoris' : 'Ajouter aux favoris'}
            </button>
            <button type="button" className="bouton bouton-clair petit" onClick={partager}><Icone nom="partager" taille={16} /> Partager</button>
            {infos?.whatsapp && <a className="bouton bouton-whatsapp petit" target="_blank" rel="noopener" href={lienWhatsapp(infos.whatsapp, `Bonjour, je suis intéressé(e) par « ${nom} » : ${location.href}`)}><Icone nom="whatsapp" taille={16} /> Commander sur WhatsApp</a>}
          </div>
          {p.boutiques.length > 0 && (
            <details className="volet" open>
              <summary>Disponibilité en boutique</summary>
              <ul className="dispo-boutiques">{p.boutiques.map((b) => (
                <li key={b.id}><span>{b.nom}{b.ville && <small className="discret"> · {b.ville}</small>}</span>
                  <span className={'dispo ' + (b.disponible ? 'dispo-disponible' : 'dispo-rupture')}><i aria-hidden="true" />{b.disponible ? (b.quantite != null ? `${b.quantite} en stock` : 'En stock') : 'Épuisé'}</span></li>
              ))}</ul>
            </details>
          )}
          {p.details && <details className="volet" open><summary>Description</summary><p className="texte-long">{p.details}</p></details>}
          {p.conseils && <details className="volet"><summary>Conseils d’utilisation</summary><p className="texte-long">{p.conseils}</p></details>}
          <details className="volet"><summary>Informations</summary>
            <dl className="fiche-dl">
              <div><dt>Catégorie</dt><dd>{p.categorie_nom}</dd></div>
              {p.marque && <div><dt>Marque</dt><dd>{p.marque}</dd></div>}
              {p.variante && <div><dt>Variante</dt><dd>{p.variante}</dd></div>}
              {p.reference && <div><dt>Référence</dt><dd>{p.reference}</dd></div>}
              {p.code_barres && <div><dt>Code-barres</dt><dd>{p.code_barres}</dd></div>}
            </dl>
          </details>
        </div>
      </article>
      <Rangee titre="Produits similaires" produits={p.similaires} />
      <Rangee titre="Pour compléter votre routine" produits={p.complementaires} />
    </div>
  );
}
