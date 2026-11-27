import { Coquille } from './Coquille';
import { configurationManquante } from './api';
import { useAdresse } from './routeur';
import { Accueil } from './pages/Accueil';
import { Catalogue, PageCategories } from './pages/Catalogue';
import { BientotDisponible, Introuvable } from './pages/Communs';
import { APropos, Contact, Favoris, NosBoutiques } from './pages/Pages';
import { Produit } from './pages/Produit';
import { Confirmation, Panier, PasserCommande, SuiviCommande } from './pages/Commande';

export function App() {
  const { chemin } = useAdresse();
  if (configurationManquante) return <p style={{ padding: 24 }}>Configuration du site incomplète (adresse du serveur manquante).</p>;
  const produit = chemin.match(/^\/produit\/([0-9a-f-]{36})$/);
  const page =
    chemin === '/' ? <Accueil />
    : chemin === '/boutique' ? <Catalogue />
    : chemin === '/promotions' ? <Catalogue mode="promotions" />
    : chemin === '/nouveautes' ? <Catalogue mode="nouveautes" />
    : chemin === '/categories' ? <PageCategories />
    : produit ? <Produit id={produit[1]} />
    : chemin === '/a-propos' ? <APropos />
    : chemin === '/nos-boutiques' ? <NosBoutiques />
    : chemin === '/contact' ? <Contact />
    : chemin === '/favoris' ? <Favoris />
    : chemin === '/panier' ? <Panier />
    : chemin === '/commande' ? <PasserCommande />
    : chemin === '/commande/confirmation' ? <Confirmation />
    : chemin === '/suivi' ? <SuiviCommande />
    : chemin === '/compte' ? <BientotDisponible titre="Mon compte" />
    : chemin === '/actualites' ? <BientotDisponible titre="Actualités" />
    : chemin === '/faq' ? <BientotDisponible titre="Questions fréquentes" />
    : chemin.startsWith('/page/') ? <BientotDisponible titre="Informations" />
    : <Introuvable />;
  return <Coquille>{page}</Coquille>;
}
