// Application : routes du groupe, des enseignes, des boutiques et des magasins.
import { lazy } from 'react';
import { Coquille } from './Coquille';
import { EcranChargement } from './Marque';
import { useLieux } from './lieux';
import { autorise, cheminBoutique, entreeDe, lireCheminBoutique, lireCheminEnseigne, naviguer, rolesDansBoutique, useChemin, voletsDuLieu } from './navigation';
import { Connexion } from './pages/Connexion';
import { estOuverteMaintenant, lireHoraires } from './horaires';
import { NouveauMotDePasse } from './pages/NouveauMotDePasse';
import { useSession } from './session';
import { DROIT_DU_VOLET, estRetire, useDroitsRetires, useModulesRetires } from './Robustesse';

// Écrans chargés à la demande : l'application démarre vite, chaque écran arrive quand on l'ouvre.
const Accueil = lazy(() => import('./pages/Accueil').then((m) => ({ default: m.Accueil })));
const Boutiques = lazy(() => import('./pages/Boutiques').then((m) => ({ default: m.Boutiques })));
const Compte = lazy(() => import('./pages/Compte').then((m) => ({ default: m.Compte })));
const Parametres = lazy(() => import('./pages/Parametres').then((m) => ({ default: m.Parametres })));
const Equipe = lazy(() => import('./pages/Equipe').then((m) => ({ default: m.Equipe })));
const Magasins = lazy(() => import('./pages/Magasins').then((m) => ({ default: m.Magasins })));
const Chat = lazy(() => import('./pages/Chat').then((m) => ({ default: m.Chat })));
const Stock = lazy(() => import('./pages/Stock').then((m) => ({ default: m.Stock })));
const Recherche = lazy(() => import('./pages/Recherche').then((m) => ({ default: m.Recherche })));
const Facturation = lazy(() => import('./pages/Facturation').then((m) => ({ default: m.Facturation })));
const Analyses = lazy(() => import('./pages/Analyses').then((m) => ({ default: m.Analyses })));
const Transferts = lazy(() => import('./pages/Transferts').then((m) => ({ default: m.Transferts })));
const TableauMagasin = lazy(() => import('./pages/TableauMagasin').then((m) => ({ default: m.TableauMagasin })));
const RecapBoutique = lazy(() => import('./pages/RecapBoutique').then((m) => ({ default: m.RecapBoutique })));
const Modules = lazy(() => import('./pages/Modules').then((m) => ({ default: m.Modules })));
const DepensesLieu = lazy(() => import('./pages/Depenses').then((m) => ({ default: m.DepensesLieu })));
const EDepenses = lazy(() => import('./pages/Depenses').then((m) => ({ default: m.EDepenses })));
const RessourcesHumaines = lazy(() => import('./pages/RessourcesHumaines').then((m) => ({ default: m.RessourcesHumaines })));
const Caisse = lazy(() => import('./pages/Caisse').then((m) => ({ default: m.Caisse })));
const Clients = lazy(() => import('./pages/Clients').then((m) => ({ default: m.Clients })));
const Journal = lazy(() => import('./pages/Pilotage').then((m) => ({ default: m.Journal })));
const PagePilotage = lazy(() => import('./pages/Pilotage').then((m) => ({ default: m.PagePilotage })));
const Rapports = lazy(() => import('./pages/Pilotage').then((m) => ({ default: m.Rapports })));
const SiteWeb = lazy(() => import('./pages/SiteWeb').then((m) => ({ default: m.SiteWeb })));
const CommandesEnLigne = lazy(() => import('./pages/CommandesEnLigne').then((m) => ({ default: m.CommandesEnLigne })));

export function App() {
  const { chargement, session, profil, affectations, roles, refuse, deconnecter } = useSession();
  const chemin = useChemin();
  const lieux = useLieux();
  const retires = useDroitsRetires();
  const modulesRetires = useModulesRetires();

  if (chargement) return <EcranChargement />;
  if (!session) return <Connexion />;
  if (refuse) {
    return (
      <main className="ecran-connexion">
        <div className="aurore" aria-hidden="true"><span /><span /><span /></div>
        <div className="connexion-carte verre">
          <h1>Compte désactivé</h1>
          <p>Ce compte n’a plus accès à l’application. Rapprochez-vous de votre gérant.</p>
          <button className="bouton" onClick={deconnecter}>Se déconnecter</button>
        </div>
      </main>
    );
  }
  if (!profil) return <EcranChargement />;
  if (profil.mdp_provisoire) return <NouveauMotDePasse />;

  // ---- Page d'une enseigne : ses boutiques ----
  const enEnseigne = lireCheminEnseigne(chemin);
  if (enEnseigne) {
    return <Coquille chemin={chemin} titre="Boutiques de l’enseigne"><Accueil vue="accueil" enseigne={enEnseigne} /></Coquille>;
  }

  // ---- Niveau d'une boutique : /boutique/<id>/<volet> ----
  const enBoutique = lireCheminBoutique(chemin);
  if (enBoutique) {
    if (!lieux) return <Coquille chemin={chemin} titre="Boutique"><p className="discret" aria-busy="true">Chargement…</p></Coquille>;
    const lieu = lieux.find((l) => l.id === enBoutique.id);
    // Boutique inconnue ou non confiée : retour à l'accueil.
    if (!lieu) { queueMicrotask(() => naviguer('/')); return <Coquille chemin="/" titre="Accueil"><Accueil vue="accueil" /></Coquille>; }
    const volet = voletsDuLieu(lieu.magasin_general).find((v) => v.chemin === enBoutique.volet);
    const rolesIci = rolesDansBoutique(profil, affectations, lieu.id);
    if (!volet || !autorise(volet, rolesIci) || (DROIT_DU_VOLET[volet.chemin] && estRetire(retires, DROIT_DU_VOLET[volet.chemin], lieu.id)) || modulesRetires.has(volet.chemin)) {
      queueMicrotask(() => naviguer(cheminBoutique(lieu.id)));
      return <Coquille chemin={cheminBoutique(lieu.id)} titre={lieu.magasin_general ? 'Tableau du magasin' : 'Tableau de bord'} boutique={lieu}>
        {lieu.magasin_general ? <TableauMagasin lieu={lieu} /> : <><Accueil vue="tableau" boutique={lieu.id} /><RecapBoutique lieu={lieu} /></>}</Coquille>;
    }
    // Hors des jours et heures d'ouverture, l'équipe ne voit que le tableau de bord ;
    // la Directrice garde tout. (La base refuse aussi la vente : boutique_ouverte.)
    const direction = profil.role === 'super_admin' || profil.role === 'responsable_enseigne';
    const h = lireHoraires(lieu.horaires);
    const fermee = !lieu.magasin_general && (!lieu.actif || (!!h && !estOuverteMaintenant(h)));
    if (fermee && !direction && volet.chemin !== '') {
      return (
        <Coquille chemin={chemin} titre={volet.libelle} boutique={lieu}>
          <div className="vide"><p>{lieu.nom} est fermée en ce moment.</p><p className="discret">Ce volet rouvrira aux heures d’ouverture.</p></div>
        </Coquille>
      );
    }
    return (
      <Coquille chemin={chemin} titre={volet.libelle} boutique={lieu}>
        {volet.chemin === '' ? (lieu.magasin_general ? <TableauMagasin lieu={lieu} /> : <><Accueil vue="tableau" boutique={lieu.id} /><RecapBoutique lieu={lieu} /></>)
          : volet.chemin === '/messages' ? <Chat key={location.search} boutique={lieu.id} />
          : volet.chemin === '/stock' ? <Stock lieu={lieu} />
          : volet.chemin === '/recherche' ? <Recherche boutique={lieu.id} />
          : volet.chemin === '/ventes' ? <Facturation lieu={lieu} />
          : volet.chemin === '/analyses' ? <Analyses lieu={lieu} />
          : volet.chemin === '/transferts' ? <Transferts lieu={lieu} />
          : volet.chemin === '/depenses' ? <DepensesLieu lieu={lieu} />
          : volet.chemin === '/caisse' ? <Caisse lieu={lieu} />
          : volet.chemin === '/clients' ? <Clients lieu={lieu} />
          : volet.chemin === '/rapports' ? <Rapports lieu={lieu} />
          : volet.chemin === '/pilotage' ? <PagePilotage lieu={lieu} />
          : volet.chemin === '/commandes' ? <CommandesEnLigne boutique={lieu.id} />
          : <div className="vide"><p>Cet écran arrive avec le {volet.lot}.</p><p className="discret">Il montrera les données de {lieu.nom} uniquement.</p></div>}
      </Coquille>
    );
  }

  // Un écran réservé à un autre rôle ne s'affiche pas, même par l'adresse.
  // (La vraie protection est en base : les règles d'accès refusent les données.)
  const entree = entreeDe(chemin);
  if (!entree || !autorise(entree, roles) || modulesRetires.has(entree.chemin)) {
    if (chemin !== '/') queueMicrotask(() => naviguer('/'));
    return <Coquille chemin="/" titre="Accueil"><Modules /></Coquille>;
  }

  return (
    <Coquille chemin={chemin} titre={entree.libelle}>
      {entree.chemin === '/' && <Modules />}
      {entree.chemin === '/enseignes' && <Accueil vue="accueil" />}
      {entree.chemin === '/depenses' && <EDepenses chemin={chemin} />}
      {entree.chemin === '/rh' && <RessourcesHumaines chemin={chemin} />}
      {entree.chemin === '/site' && <SiteWeb chemin={chemin} />}
      {entree.chemin === '/tableau' && <Accueil vue="tableau" />}
      {entree.chemin === '/compte' && <Compte />}
      {entree.chemin === '/parametres' && <Parametres />}
      {entree.chemin === '/boutiques' && <Boutiques />}
      {entree.chemin === '/equipe' && <Equipe />}
      {entree.chemin === '/magasins' && <Magasins />}
      {entree.chemin === '/messages' && <Chat key={location.search} />}
      {entree.chemin === '/recherche' && <Recherche />}
      {entree.chemin === '/facturation' && <Facturation />}
      {entree.chemin === '/analyses' && <Analyses />}
      {entree.chemin === '/rapports' && <Rapports />}
      {entree.chemin === '/pilotage' && <PagePilotage />}
      {entree.chemin === '/journal' && <Journal />}
      {entree.chemin === '/transferts' && <Transferts />}
      {entree.lot && (
        <div className="vide">
          <p>Cet écran arrive avec le {entree.lot}.</p>
        </div>
      )}
    </Coquille>
  );
}
