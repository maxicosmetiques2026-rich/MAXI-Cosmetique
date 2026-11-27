import { useEffect, useState } from 'react';
import { api, lienTel, lienWhatsapp, type BoutiquePublique, type CarteProduit as Carte } from '../api';
import { CarteProduit, Squelettes } from '../CarteProduit';
import { Contacts, useInfos } from '../Coquille';
import { Icone } from '../Icone';
import { usePanier } from '../panier';
import { Lien, useTitre } from '../routeur';
import { CarteBoutique } from './Accueil';
import { FilAriane, Vide } from './Communs';

const paragraphes = (t: string) => t.split(/\n{2,}/).filter(Boolean).map((p, i) => <p key={i}>{p}</p>);

export function APropos() {
  const infos = useInfos();
  useTitre('À propos', 'Découvrez MAXI Cosmétiques : notre histoire, notre vision, nos valeurs et nos services.');
  const blocs: [string, string, string][] = [
    ['Notre vision', infos?.vision || 'Rendre la beauté accessible à toutes et à tous, avec des produits de qualité et des conseils sincères.', 'oeil'],
    ['Nos valeurs', infos?.valeurs || 'Authenticité des produits, écoute, prix justes et respect de chaque cliente.', 'coeur'],
    ['Nos services', infos?.services || 'Conseil beauté en boutique et sur WhatsApp, commande en ligne, livraison et retrait en boutique, coffrets cadeaux.', 'cadeau'],
  ];
  return (
    <div className="pile-large">
      <FilAriane etapes={[{ libelle: 'À propos' }]} />
      <section className="bento">
        <div className="bento-case bento-large verre">
          <span className="surtitre">Qui sommes-nous</span>
          <h1>{infos?.nom ?? 'MAXI Cosmétiques'}</h1>
          <div className="texte-long">{paragraphes(infos?.a_propos || 'MAXI Cosmétiques est un réseau de boutiques de beauté : maquillage, soins du visage et du corps, parfums, cheveux, hygiène et accessoires. Nos conseillères vous accueillent et vous aident à trouver les produits qui vous ressemblent.')}</div>
        </div>
        {blocs.map(([t, x, i]) => <div key={t} className="bento-case verre"><Icone nom={i} taille={26} /><h2>{t}</h2>{paragraphes(x)}</div>)}
      </section>
      <NosBoutiquesListe />
    </div>
  );
}

function NosBoutiquesListe() {
  const [b, setB] = useState<BoutiquePublique[] | null>(null);
  useEffect(() => { api.boutiques().then(setB).catch(() => setB([])); }, []);
  if (!b) return <div className="grille-boutiques"><Squelettes n={3} /></div>;
  if (!b.length) return <Vide titre="Nos boutiques seront bientôt présentées ici" />;
  return <div className="grille-boutiques">{b.map((x) => <CarteBoutique key={x.id} b={x} />)}</div>;
}

export function NosBoutiques() {
  useTitre('Nos boutiques', 'Adresses, horaires et contacts des boutiques MAXI Cosmétiques.');
  return (
    <div className="pile-large">
      <FilAriane etapes={[{ libelle: 'Nos boutiques' }]} />
      <div className="titre-page"><div><h1>Nos boutiques</h1><p className="discret">Adresses, horaires, itinéraire : venez nous voir.</p></div></div>
      <NosBoutiquesListe />
    </div>
  );
}

export function Contact() {
  const infos = useInfos();
  useTitre('Contact', 'Contactez MAXI Cosmétiques par WhatsApp, téléphone ou e-mail.');
  return (
    <div className="pile-large">
      <FilAriane etapes={[{ libelle: 'Contact' }]} />
      <section className="bento">
        <div className="bento-case bento-large verre">
          <span className="surtitre">Nous joindre</span>
          <h1>Une question, un conseil ?</h1>
          <p>Notre équipe vous répond sur WhatsApp, par téléphone ou par e-mail.</p>
          {infos && <Contacts infos={infos} />}
        </div>
        <div className="bento-case verre">
          <h2>Coordonnées</h2>
          <ul className="infos-boutique">
            {infos?.telephone && <li><Icone nom="telephone" taille={16} /><a href={lienTel(infos.telephone)}>{infos.telephone}</a></li>}
            {infos?.whatsapp && <li><Icone nom="whatsapp" taille={16} /><a href={lienWhatsapp(infos.whatsapp)} target="_blank" rel="noopener">{infos.whatsapp}</a></li>}
            {infos?.email && <li><Icone nom="courrier" taille={16} /><a href={'mailto:' + infos.email}>{infos.email}</a></li>}
            {infos?.adresse && <li><Icone nom="lieu" taille={16} />{infos.adresse}</li>}
            {infos && !infos.telephone && !infos.whatsapp && !infos.email && <li className="discret">Les coordonnées seront bientôt affichées.</li>}
          </ul>
        </div>
      </section>
      <div id="formulaire-contact" />
    </div>
  );
}

export function Favoris() {
  const { favoris } = usePanier();
  const [produits, setProduits] = useState<Carte[] | null>(null);
  useTitre('Mes favoris');
  useEffect(() => {
    if (!favoris.length) { setProduits([]); return; }
    Promise.all(favoris.map((id) => api.produit(id).catch(() => null))).then((l) => setProduits(l.filter((x): x is NonNullable<typeof x> => !!x)));
  }, [favoris.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pile-large">
      <FilAriane etapes={[{ libelle: 'Mes favoris' }]} />
      <div className="titre-page"><h1>Mes favoris</h1></div>
      {!produits ? <div className="grille-produits"><Squelettes n={4} /></div> : !produits.length ? (
        <Vide titre="Aucun favori pour l’instant" texte="Touchez le cœur d’un produit pour le retrouver ici." action={<Lien vers="/boutique" className="bouton bouton-or">Parcourir la boutique</Lien>} />
      ) : <div className="grille-produits">{produits.map((p) => <CarteProduit key={p.id} p={p} />)}</div>}
    </div>
  );
}
