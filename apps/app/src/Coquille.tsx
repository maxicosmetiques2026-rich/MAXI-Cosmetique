import type React from 'react';
// Coquille : entête, barre latérale (générale ou propre au module ouvert), bouton retour.
import { useCallback, useEffect, useState, type ReactNode, Suspense } from 'react';
import { Cloche } from './Cloche';
import { BoutonsZoom } from './Zoom';
import { Icone } from './Icone';
import { dateDuJour, LogoRond } from './Marque';
import { BonnetLogo, DecorEntete, HouxNoel, NeigePosee, SapinAttente } from './Noel';
import { useEnseignes, useLieux, type Lieu } from './lieux';
import { autorise, cheminBoutique, cheminEnseigne, ENTREES, MODULES_GROUPE, POLES, moduleDe, naviguer, ONGLETS_DEPENSES, ONGLETS_RH, ONGLETS_SITE, rolesDansBoutique, voletsPour, type Entree } from './navigation';
import { useSession } from './session';
import { LIBELLE_ROLE, libelleCompte } from './supabase';
import { useTheme } from './theme';
import { TEINTES } from './Module';

/** L'heure qui passe : la salutation et la date se mettent à jour d'elles-mêmes. */
function useMinute() {
  const [maintenant, setMaintenant] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setMaintenant(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return maintenant;
}

/**
 * Deux niveaux de navigation :
 * - le groupe (accueil) : les volets de pilotage, puis la liste des boutiques accessibles ;
 * - une boutique (`boutique` fourni) : son tableau de bord et ses volets d'opérations.
 */
import { BandeauFileVentes, BandeauHorloge, DROIT_DU_VOLET, estRetire, SurveillanceInactivite, useDroitsRetires, useModulesRetires } from './Robustesse';
import { useNonLus } from './nonLus';

export function Coquille({ chemin, titre, boutique = null, children }: { chemin: string; titre: string; boutique?: Lieu | null; children: ReactNode }) {
  const { profil, affectations, roles, deconnecter } = useSession();
  const retires = useDroitsRetires();
  const modulesRetires = useModulesRetires();
  const lieux = useLieux();
  const enseignes = useEnseignes();
  const directrice = profil?.role === 'super_admin';
  const { affiche, basculer } = useTheme();
  const [menu, setMenu] = useState(false);
  const [sortie, setSortie] = useState(false);
  // Fermer le tiroir : il glisse et le logo se referme, puis il disparaît.
  const fermerMenu = useCallback(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setMenu(false); return; }
    setSortie(true);
    setTimeout(() => { setMenu(false); setSortie(false); }, 260);
  }, []);
  const [majEnCours, setMajEnCours] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape') fermerMenu(); };
    addEventListener('keydown', echap);
    const avant = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { removeEventListener('keydown', echap); document.body.style.overflow = avant; };
  }, [menu, fermerMenu]);
  const maintenant = useMinute();
  // Actions des autres pas encore vues : une pastille rouge par rubrique ; ouvrir la page les marque vues.
  const { compter, marquerVues } = useNonLus(!!profil);
  useEffect(() => { void marquerVues(chemin); }, [chemin, marquerVues]);

  // « Mettre à jour » : cherche une nouvelle version de l'app, l'active, puis recharge.
  async function mettreAJour() {
    setMajEnCours(true);
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      await reg?.update();
      reg?.waiting?.postMessage('ACTIVER_MISE_A_JOUR');
    } catch { /* hors connexion : on recharge quand même la version en cache */ }
    location.reload();
  }
  if (!profil) return null;

  // Au niveau d'une boutique, les volets dépendent du rôle tenu dans CETTE boutique.
  const voletsBoutique = boutique
    ? voletsPour(rolesDansBoutique(profil, affectations, boutique.id), boutique.magasin_general).toutes
        .filter((e: Entree) => !(DROIT_DU_VOLET[e.chemin] && estRetire(retires, DROIT_DU_VOLET[e.chemin], boutique.id)) && !modulesRetires.has(e.chemin))
        .map((e: Entree) => ({ ...e, chemin: cheminBoutique(boutique.id, e.chemin) }))
    : [];
  const module = moduleDe(chemin);
  const moduleOuvert = MODULES_GROUPE.find((m) => m.id === module);
  // Dans un module, l'élément actif de la barre prend la couleur du module (comme à La Termitière).
  const teinteModule = (module ? { '--teinte': TEINTES[module] } : undefined) as React.CSSProperties | undefined;
  const entree = (c: string) => ENTREES.find((e) => e.chemin === c && autorise(e, roles) && !modulesRetires.has(e.chemin));
  // Le tableau de bord d'un module ou d'une boutique n'est actif que sur sa propre adresse.
  const exacts = ['/depenses', '/rh', '/site', '/enseignes', ...(boutique ? [cheminBoutique(boutique.id)] : [])];
  const actif = (c: string) => (c === '/' || exacts.includes(c) ? chemin === c : chemin === c || chemin.startsWith(c + '/'));
  // Retour en arrière : on remonte d'un niveau (volet de boutique → tableau de bord de la boutique
  // → accueil ; volet du groupe → accueil). Rien sur l'accueil lui-même.
  const accueilBoutique = boutique ? cheminBoutique(boutique.id) : null;
  const enseigneIci = boutique?.enseigne_id ? enseignes?.find((e) => e.id === boutique.enseigne_id) : undefined;
  const parent = chemin === '/' ? null
    : boutique && chemin !== accueilBoutique ? { chemin: accueilBoutique!, libelle: boutique.nom }
    : boutique && enseigneIci ? { chemin: cheminEnseigne(enseigneIci.id), libelle: enseigneIci.nom }
    : boutique || chemin.startsWith('/enseigne/') ? { chemin: '/enseignes', libelle: 'Boutiques et magasins' }
    : chemin.startsWith('/depenses/') ? { chemin: '/depenses', libelle: 'E-Dépenses' }
    : chemin.startsWith('/rh/') ? { chemin: '/rh', libelle: 'Ressources humaines' }
    : chemin.startsWith('/site/') ? { chemin: '/site', libelle: 'Site web' }
    : { chemin: '/', libelle: 'Accueil' };
  const aller = (c: string) => { if (menu) fermerMenu(); naviguer(c); };
  // Barre de navigation mobile : les volets les plus utilisés de l'écran où l'on se trouve, puis « Menu ».
  const estDirectrice = profil.role === 'super_admin';
  const navMobile: { chemin: string; libelle: string; icone: string }[] = (() => {
    if (boutique) {
      const ordre = boutique.magasin_general ? ['', '/stock', '/transferts', '/ventes', '/messages'] : ['', '/caisse', '/stock', '/ventes', '/messages'];
      return ordre.map((v) => voletsBoutique.find((e) => e.chemin === cheminBoutique(boutique.id, v))).filter(Boolean).slice(0, 4)
        .map((e) => ({ chemin: e!.chemin, libelle: e!.court ?? e!.libelle, icone: e!.icone }));
    }
    const onglets = module === 'depenses' ? ONGLETS_DEPENSES : module === 'rh' ? ONGLETS_RH : module === 'site' ? ONGLETS_SITE : null;
    if (onglets) return onglets.filter((o) => !o.directrice || estDirectrice).slice(0, 4).map((o) => ({ chemin: o.chemin, libelle: o.court ?? o.libelle, icone: o.icone }));
    return ['/', '/enseignes', '/messages', '/tableau', '/compte'].map((c) => entree(c)).filter(Boolean).slice(0, 4)
      .map((e) => ({ chemin: e!.chemin, libelle: e!.court ?? e!.libelle, icone: e!.icone }));
  })();
  const role = profil.role !== 'employe' ? libelleCompte(profil)
    : affectations.length === 1 ? `${LIBELLE_ROLE[affectations[0].role]} · ${affectations[0].boutique.nom}`
    : affectations.length > 1 ? `${affectations.length} boutiques` : LIBELLE_ROLE.employe;
  const initiales = profil.nom_complet.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('');

  const boutonTheme = (
    <button className="bouton-icone" onClick={basculer} aria-label={affiche === 'sombre' ? 'Passer en thème clair' : 'Passer en thème sombre'}>
      <Icone nom={affiche === 'sombre' ? 'soleil' : 'lune'} taille={22} />
    </button>
  );

  const nouveaux = (c: string) => (actif(c) ? 0 : compter(c, /^\/boutique\/[^/]+$/.test(c)));
  const lien = (e: { chemin: string; libelle: string; icone: string }, module = false, compte?: number) => (
    <button key={e.chemin} className={'menu-lien' + (module ? ' menu-lien-module' : '')}
      aria-current={actif(e.chemin) ? 'page' : undefined} onClick={() => aller(e.chemin)}>
      <span className="menu-icone-pastille"><Icone nom={e.icone} taille={20} />{nouveaux(e.chemin) > 0 && <span className="pastille-nouveaux" aria-hidden="true">{nouveaux(e.chemin) > 99 ? '99+' : nouveaux(e.chemin)}</span>}</span>
      <span className="menu-lien-texte">{e.libelle}</span>
      {nouveaux(e.chemin) > 0 && <span className="sr">{nouveaux(e.chemin)} nouvelle(s) action(s)</span>}
      {compte !== undefined && <span className="menu-compte">{compte}</span>}
    </button>
  );
  const titreGroupe = (t: string) => <span className="menu-groupe-titre">{t}</span>;
  // Toujours en tête : l'accueil et, pour la Directrice, le tableau de bord global.
  const tete = [entree('/'), entree('/tableau')].filter(Boolean).map((e) => lien(e!));
  const liensMenu = boutique ? (
    <>
      <div className="menu-groupe" role="group" aria-label="Général">{tete}</div>
      <div className="menu-groupe" role="group" aria-label={boutique.nom}>
        <span className="menu-groupe-titre menu-boutique-titre">
          <span>{boutique.nom}</span>
          <span className="code">{boutique.code}</span>
        </span>
        <button className="menu-lien menu-retour" onClick={() => aller('/enseignes')}>
          <Icone nom="retour" taille={18} /> <span>Changer de boutique</span>
        </button>
        {voletsBoutique.map((e) => lien(e, true))}
      </div>
    </>
  ) : module === 'boutiques' ? (
    <>
      <div className="menu-groupe" role="group" aria-label="Général">{tete}</div>
      <div className="menu-groupe" role="group" aria-label="Boutiques">
        {titreGroupe('Boutiques')}
        {lien({ chemin: '/enseignes', libelle: 'Enseignes', icone: 'enseigne' })}
        {(enseignes ?? []).filter((e) => directrice || lieux?.some((l) => !l.magasin_general && l.enseigne_id === e.id)).map((e) =>
          lien({ chemin: cheminEnseigne(e.id), libelle: e.nom, icone: 'boutiques' }, true, lieux?.filter((l) => !l.magasin_general && l.enseigne_id === e.id).length ?? 0))}
        {[entree('/analyses'), entree('/boutiques')].filter(Boolean).map((e) => lien(e!))}
      </div>
      {(directrice || lieux?.some((l) => l.magasin_general)) && (
        <div className="menu-groupe" role="group" aria-label="Magasins">
          {titreGroupe('Magasins')}
          {directrice && lien({ chemin: '/magasins', libelle: 'Tous les magasins', icone: 'tableau' })}
          {(lieux ?? []).filter((l) => l.magasin_general).map((l) => (
            <button key={l.id} className="menu-lien menu-lien-module" onClick={() => aller(cheminBoutique(l.id))}>
              <Icone nom="entrepot" taille={20} /> <span className="menu-lien-texte">{l.nom}</span>
              {!l.actif && <span className="etat etat-ferme">Fermé</span>}
            </button>
          ))}
        </div>
      )}
    </>
  ) : module && moduleOuvert ? (
    <>
      <div className="menu-groupe" role="group" aria-label="Général">{tete}</div>
      <div className="menu-groupe" role="group" aria-label={moduleOuvert.nom}>
        {titreGroupe(moduleOuvert.nom)}
        {(module === 'depenses' ? ONGLETS_DEPENSES : module === 'site' ? ONGLETS_SITE : ONGLETS_RH).filter((o) => directrice || !o.directrice).map((o) => lien(o))}
      </div>
    </>
  ) : (
    <>
      <div className="menu-groupe" role="group" aria-label="Général">
        {tete}
        {['/equipe', '/messages', '/compte', '/parametres'].map(entree).filter(Boolean)
          .map((e) => lien(e!.chemin === '/messages' ? { ...e!, libelle: 'Messages' } : e!))}
      </div>
      <span className="menu-section">Espaces de gestion</span>
      {POLES.map((pole) => {
        const liste = MODULES_GROUPE.filter((m) => m.pole === pole && entree(m.chemin));
        if (!liste.length) return null;
        return (
          <div key={pole} className="menu-groupe menu-pole" role="group" aria-label={pole}>
            {titreGroupe(pole)}
            {liste.map((m) => lien({ chemin: m.chemin, libelle: m.nom, icone: m.icone }))}
          </div>
        );
      })}
    </>
  );
  const piedMenu = (
    <div className="menu-pied carte-posee carte-posee-lente">
      <div className="menu-qui">
        <span className="menu-avatar" aria-hidden="true">{initiales}</span>
        <span className="menu-qui-texte">
          <span className="menu-nom">{profil.nom_complet}</span>
          <span className="menu-role">{role}</span>
        </span>
        <button className="menu-maj" onClick={mettreAJour} disabled={majEnCours}
          aria-label={majEnCours ? 'Mise à jour en cours' : 'Mettre à jour l’application'} title="Mettre à jour">
          <Icone nom="actualiser" taille={18} />
        </button>
      </div>
      <button className="menu-sortie" onClick={deconnecter}>
        <Icone nom="sortie" taille={18} /> Déconnexion
      </button>
    </div>
  );

  return (
    <div className={'coquille' + (chemin === '/' ? ' lateral-fixe' : '')}>
      <SurveillanceInactivite />
      <BandeauHorloge />
      <div className="bandeaux-fixes"><BandeauFileVentes /></div>
      <aside className="lateral" aria-label="Navigation">
        <div className="lateral-panneau verre menu-ecrin" data-module={module ?? undefined} style={teinteModule}>
          <button className="lateral-logo" onClick={() => aller('/')} aria-label="Tableau de bord">
            <span className="marque-posee verre"><span className="marque-posee-icone"><LogoRond taille={46} /></span><span className="marque-posee-nom">MAXI <em>Cosmétique</em><small className="marque-posee-sous">{boutique ? boutique.nom : moduleOuvert ? moduleOuvert.nom : 'Le groupe'}</small></span></span>
          </button>
          <nav className="menu-nav" aria-label="Navigation principale">{liensMenu}</nav>
          {piedMenu}
        </div>
      </aside>

      <div className="colonne">
        <header className="entete">
          <div className="entete-barre verre">
            <DecorEntete />
            <button className="bouton-icone bouton-menu" aria-label="Ouvrir le menu" aria-expanded={menu} aria-controls="tiroir-menu"
              onClick={() => setMenu(true)}>
              <Icone nom="menu" taille={24} />
            </button>
            <LogoRond taille={44} className="entete-logo-rond" />
            <div className="entete-texte">
              <span className="salut nom-appli">MAXI <em>Cosmétique</em></span>
              <span className="entete-sous">{titre}{boutique ? ` · ${boutique.nom}` : ''}</span>
            </div>
            <div className="entete-actions">
              <BoutonsZoom />
              <Cloche profilId={profil.id} />
              {boutonTheme}
              <span className="avatar-bonnet"><span className="avatar-moi" title={`${profil.nom_complet} · ${role}`} aria-hidden="true">{initiales}</span><BonnetLogo /></span>
            </div>
          </div>
        </header>

        <main className="contenu">
          {parent && (
            <button className="bouton-retour" onClick={() => aller(parent.chemin)}>
              <Icone nom="retour" taille={18} /> {parent.libelle}
            </button>
          )}
          {chemin !== '/' && <div className="titre-page">
            <p className="discret petit">{dateDuJour(maintenant)}</p>
            <h1>{titre}<HouxNoel /></h1>
            {boutique && (
              <p className="titre-boutique">
                <Icone nom={boutique.magasin_general ? 'stock' : 'boutiques'} taille={16} />
                {boutique.nom} <span className="code">{boutique.code}</span>
              </p>
            )}
          </div>}
          <Suspense fallback={<p className="discret chargement-ecran" aria-busy="true"><SapinAttente />Chargement…</p>}>{children}</Suspense>
        </main>
        <nav className="nav-mobile" aria-label="Navigation rapide" style={teinteModule}>
          <NeigePosee className="noel-tas-nav" />
          {navMobile.map((e) => (
            <button key={e.chemin} type="button" className="nav-mobile-lien" aria-current={actif(e.chemin) ? 'page' : undefined} onClick={() => aller(e.chemin)}>
              <span className="nav-mobile-icone"><Icone nom={e.icone} taille={20} />
                {nouveaux(e.chemin) > 0 && <span className="pastille-nouveaux" aria-hidden="true">{nouveaux(e.chemin) > 99 ? '99+' : nouveaux(e.chemin)}</span>}</span>
              <span className="nav-mobile-texte">{e.libelle}</span>
            </button>
          ))}
          <button type="button" className="nav-mobile-lien" onClick={() => setMenu(true)} aria-label="Ouvrir le menu complet">
            <span className="nav-mobile-icone"><Icone nom="menu" taille={20} /></span><span className="nav-mobile-texte">Menu</span>
          </button>
        </nav>
      </div>

      {menu && (
        <div className={'voile voile-tiroir' + (sortie ? ' tiroir-sortie' : '')} onClick={fermerMenu}>
          <div id="tiroir-menu" className="tiroir menu-ecrin" data-module={module ?? undefined} style={teinteModule} role="dialog" aria-modal="true" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
            <div className="tiroir-tete">
              <span className="marque-posee verre tiroir-marque"><span className="marque-posee-icone"><LogoRond taille={46} /></span><span className="marque-posee-nom">MAXI <em>Cosmétique</em><small className="marque-posee-sous">{boutique ? boutique.nom : moduleOuvert ? moduleOuvert.nom : 'Le groupe'}</small></span></span>
              <button className="bouton-icone menu-fermer" aria-label="Fermer le menu" onClick={fermerMenu}><Icone nom="fermer" taille={22} /></button>
            </div>
            <nav className="menu-nav" aria-label="Toutes les rubriques">{liensMenu}</nav>
            {piedMenu}
          </div>
        </div>
      )}

    </div>
  );
}
