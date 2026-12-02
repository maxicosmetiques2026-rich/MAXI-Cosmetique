import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { DroitsCompte } from '../Robustesse';
import { Icone } from '../Icone';
import { useEnseignes } from '../lieux';
import { entreesPour, MODULES_GROUPE, voletsPour } from '../navigation';
import { useSession } from '../session';
import { problemes } from './NouveauMotDePasse';
import { confirmer } from '../Confirmation';
import {
  LIBELLE_ROLE, libelleCompte, messageErreur, supabase,
  type Boutique, type Profil, type Role, type RoleBoutique,
} from '../supabase';

// Écran « Équipe » : qui travaille où, création des comptes, affectations,
// désactivation et déconnexion à distance.
// Les droits affichés ici ne sont qu'un confort : la base refuse de toute façon
// ce que l'utilisateur n'a pas le droit de faire (peut_affecter, peut_gerer_profil).

interface Aff { profil_id: string; boutique_id: string; role: RoleBoutique }
interface Membre extends Profil { affectations: Aff[] }

const ROLES_BOUTIQUE: RoleBoutique[] = ['gerant', 'gestionnaire_stock', 'comptable', 'vendeur'];
/** Postes proposés (fonction dans l'entreprise) ; complétés par ceux déjà saisis. */
const POSTES = ['Gérante', 'Assistante de direction', 'Caissière', 'Vendeuse', 'Magasinier', 'Comptable', 'Superviseur', 'Livreur', 'Agent d’entretien'];
const ORDRE: Record<string, number> = { super_admin: 0, responsable_enseigne: 1, gerant: 2, gestionnaire_stock: 3, comptable: 4, vendeur: 5 };

/** Identifiant proposé à partir du nom : « Awa Kodjo » donne « awa.k ». */
function suggererIdentifiant(nom: string) {
  const mots = nom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s-]/g, '').trim().split(/\s+/).filter(Boolean);
  if (!mots.length) return '';
  return (mots.length > 1 ? `${mots[0]}.${mots[mots.length - 1][0]}` : mots[0]).slice(0, 30);
}

export function Equipe() {
  const { profil: moi, affectations: mesAffs } = useSession();
  const [membres, setMembres] = useState<Membre[]>([]);
  const [boutiques, setBoutiques] = useState<Boutique[]>([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');
  const [recherche, setRecherche] = useState('');
  const [filtreBoutique, setFiltreBoutique] = useState('');
  const [voirInactifs, setVoirInactifs] = useState(false);
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [creation, setCreation] = useState(false);
  const [edition, setEdition] = useState<Membre | null>(null);
  const [aSupprimer, setASupprimer] = useState<Membre | null>(null);
  const [occupe, setOccupe] = useState('');

  const charger = useCallback(async () => {
    const [p, a, b] = await Promise.all([
      supabase.from('profils').select('*').order('nom_complet'),
      supabase.from('affectations').select('profil_id, boutique_id, role'),
      supabase.from('boutiques').select('*').order('nom'),
    ]);
    const err = p.error ?? a.error ?? b.error;
    if (err) setErreur(messageErreur(err));
    const affs = (a.data ?? []) as Aff[];
    setMembres(((p.data ?? []) as Profil[]).map((x) => ({ ...x, affectations: affs.filter((y) => y.profil_id === x.id) })));
    setBoutiques((b.data ?? []) as Boutique[]);
    setChargement(false);
  }, []);
  useEffect(() => { void charger(); }, [charger]);

  // Périmètre : les boutiques que je gère, et les rôles que j'y donne (miroir de peut_affecter).
  const rolesDonnables = useCallback((boutiqueId: string): RoleBoutique[] => {
    if (!moi) return [];
    if (moi.role === 'super_admin') return ROLES_BOUTIQUE;
    if (moi.role === 'responsable_enseigne') {
      return boutiques.find((b) => b.id === boutiqueId)?.enseigne_id === moi.enseigne_id ? ROLES_BOUTIQUE : [];
    }
    return mesAffs.some((a) => a.boutique_id === boutiqueId && a.role === 'gerant') ? ['vendeur', 'gestionnaire_stock'] : [];
  }, [moi, boutiques, mesAffs]);
  const perimetre = useMemo(() => boutiques.filter((b) => b.actif && rolesDonnables(b.id).length > 0), [boutiques, rolesDonnables]);
  const ids = useMemo(() => new Set(perimetre.map((b) => b.id)), [perimetre]);

  // La direction voit tout le monde ; les autres, les membres de leurs boutiques.
  const visibles = useMemo(() => membres.filter((m) => moi?.role === 'super_admin'
    || m.id === moi?.id || m.affectations.some((a) => ids.has(a.boutique_id))), [membres, moi, ids]);

  const filtres = useMemo(() => {
    const q = recherche.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    return visibles
      .filter((m) => voirInactifs || m.actif)
      .filter((m) => !filtreBoutique || m.affectations.some((a) => a.boutique_id === filtreBoutique))
      .filter((m) => !q || `${m.nom_complet} ${m.identifiant} ${m.telephone ?? ''}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q))
      .sort((x, y) => rangDe(x) - rangDe(y) || x.nom_complet.localeCompare(y.nom_complet));
  }, [visibles, recherche, filtreBoutique, voirInactifs]);

  const synthese = useMemo(() => {
    const actifs = visibles.filter((m) => m.actif);
    const nb = (r: RoleBoutique) => actifs.filter((m) => m.affectations.some((a) => a.role === r && (!filtreBoutique || a.boutique_id === filtreBoutique))).length;
    return { comptes: actifs.length, actifs: actifs.length, inactifs: visibles.length - actifs.length, gerant: nb('gerant'), superviseur: nb('superviseur'),
      lecture: actifs.filter((m) => m.role === 'employe' && m.affectations.length > 0 && m.affectations.every((a) => a.role === 'superviseur')).length,
      directrice: filtreBoutique ? 0 : actifs.filter((m) => m.role === 'super_admin').length };
  }, [visibles, filtreBoutique]);

  const nomBoutique = (id: string) => boutiques.find((b) => b.id === id)?.nom ?? 'Boutique';
  const gerable = (m: Membre) => !!moi && m.id !== moi.id && (moi.role === 'super_admin'
    || (m.role === 'employe' && m.affectations.length > 0 && m.affectations.every((a) => rolesDonnables(a.boutique_id).includes(a.role))));
  const postes = useMemo(() => [...new Set([...POSTES, ...membres.map((m) => m.poste).filter(Boolean) as string[]])].sort((a, b) => a.localeCompare(b)), [membres]);

  async function basculerActif(m: Membre) {
    if (m.actif && !(await confirmer(`Désactiver le compte de ${m.nom_complet} ? Cette personne ne pourra plus se connecter.`, { titre: 'Désactiver le compte', bouton: 'Oui, désactiver' }))) return;
    setOccupe(m.id); setErreur('');
    const { error } = await supabase.rpc('modifier_compte', { p_profil: m.id, p_role: m.role, p_enseigne: m.enseigne_id, p_actif: !m.actif });
    setOccupe('');
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  async function supprimer(m: Membre) {
    setOccupe(m.id); setErreur('');
    for (const a of m.affectations) {
      const { error } = await supabase.rpc('retirer_affectation', { p_profil: m.id, p_boutique: a.boutique_id });
      if (error) { setOccupe(''); return setErreur(messageErreur(error)); }
    }
    const { error } = await supabase.rpc('modifier_compte', { p_profil: m.id, p_role: m.role, p_enseigne: m.enseigne_id, p_actif: false });
    setOccupe(''); setASupprimer(null);
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  const membreOuvert = membres.find((m) => m.id === ouvert) ?? null;

  if (chargement) return <p className="discret" aria-busy="true">Chargement…</p>;

  return (
    <div className="pile">
      <div className="rangee-actions">
        <button className="bouton bouton-principal" onClick={() => setCreation(true)} disabled={!perimetre.length && moi?.role !== 'super_admin'}>
          <Icone nom="ajouter" taille={20} /> Nouveau membre
        </button>
      </div>

      <section className="kpis equipe-kpis" aria-label="Synthèse des comptes">
        <button className="kpi kpi-bouton" onClick={() => setVoirInactifs(false)} title="Comptes en service"><span className="kpi-titre"><Icone nom="equipe" taille={16} /> Comptes actifs</span><span className="kpi-valeur">{synthese.comptes}</span></button>
        <button className="kpi kpi-bouton" onClick={() => setVoirInactifs(true)} title="Supprimés ou désactivés : plus aucun accès, leur historique reste"><span className="kpi-titre"><Icone nom="fermer" taille={16} /> Supprimés ou désactivés</span><span className="kpi-valeur">{synthese.inactifs}</span></button>
        <div className="kpi"><span className="kpi-titre"><Icone nom="cadenas" taille={16} /> Lecture seule</span><span className="kpi-valeur">{synthese.lecture}</span></div>
        <div className="kpi"><span className="kpi-titre"><Icone nom="boutiques" taille={16} /> Gérantes</span><span className="kpi-valeur">{synthese.gerant}</span></div>
        {!filtreBoutique && <div className="kpi"><span className="kpi-titre"><Icone nom="compte" taille={16} /> Direction</span><span className="kpi-valeur">{synthese.directrice}</span></div>}
      </section>
      <p className="discret petit">Cliquez sur un compte pour voir ses boutiques, ses modules et régler ses droits.</p>

      {!perimetre.length && moi?.role === 'super_admin' && (
        <p className="alerte alerte-attention">Aucune boutique ouverte : créez d’abord une boutique (onglet Boutiques) pour y affecter des employés.</p>
      )}
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}

      <div className="filtres">
        <label className="champ champ-recherche">
          <span className="sr">Rechercher</span>
          <Icone nom="recherche" taille={20} />
          <input type="search" value={recherche} onChange={(e) => setRecherche(e.target.value)}
            placeholder="Nom, identifiant, téléphone" autoComplete="off" enterKeyHint="search" />
        </label>
        {perimetre.length > 1 && (
          <label className="champ"><span className="sr">Boutique</span>
            <select value={filtreBoutique} onChange={(e) => setFiltreBoutique(e.target.value)}>
              <option value="">Toutes les boutiques</option>
              {perimetre.map((b) => <option key={b.id} value={b.id}>{b.nom}</option>)}
            </select>
          </label>
        )}
        {synthese.inactifs > 0 && (
          <label className="case">
            <input type="checkbox" checked={voirInactifs} onChange={(e) => setVoirInactifs(e.target.checked)} />
            Voir les comptes supprimés ou désactivés
          </label>
        )}
      </div>

      {filtres.length === 0 ? (
        <div className="vide">
          <p>{recherche || filtreBoutique ? 'Personne ne correspond.' : 'Aucun membre pour l’instant.'}</p>
          {!recherche && !filtreBoutique && <p className="discret">Créez le premier compte avec « Nouveau membre ».</p>}
        </div>
      ) : (
        <ul className="liste" aria-label="Membres">
          {filtres.map((m) => (
            <li key={m.id} className="ligne ligne-compte">
              <button className="ligne-compte-corps" onClick={() => setOuvert(m.id)} aria-label={`Ouvrir la fiche de ${m.nom_complet}`}>
                <span className="avatar" aria-hidden="true">{initiales(m.nom_complet)}</span>
                <span className="ligne-principal">
                  <span className="ligne-titre">{m.nom_complet}{m.id === moi?.id && <span className="discret petit"> (vous)</span>}
                    <span className="code ligne-identifiant">{m.identifiant}</span></span>
                  {m.poste && <span className="discret petit">{m.poste}</span>}
                  <span className="puces">
                    {m.role !== 'employe' && <span className="puce puce-forte">{libelleCompte(m)}</span>}
                    {m.affectations.map((a) => (
                      <span key={a.boutique_id} className="puce">{LIBELLE_ROLE[a.role]} · {nomBoutique(a.boutique_id)}</span>
                    ))}
                    {m.role === 'employe' && !m.affectations.length && <span className="puce puce-attention">Sans boutique</span>}
                  </span>
                </span>
              </button>
              <span className="ligne-compte-actions">
                <button type="button" role="switch" aria-checked={m.actif} className={'interrupteur-statut' + (m.actif ? ' actif' : '')}
                  disabled={!gerable(m) || occupe === m.id} onClick={() => void basculerActif(m)}
                  title={!gerable(m) ? (m.id === moi?.id ? 'Vous ne pouvez pas désactiver votre propre compte' : 'Compte géré par un niveau supérieur') : m.actif ? 'Désactiver le compte' : 'Réactiver le compte'}>
                  <span className="interrupteur-rail"><span /></span>{m.actif ? 'Actif' : 'Inactif'}
                </button>
                <button type="button" className="bouton-icone" title="Voir la fiche et les accès" aria-label={`Voir la fiche de ${m.nom_complet}`} onClick={() => setOuvert(m.id)}><Icone nom="oeil" taille={18} /></button>
                <button type="button" className="bouton-icone" title="Modifier" aria-label={`Modifier ${m.nom_complet}`} disabled={!gerable(m) && m.id !== moi?.id} onClick={() => setEdition(m)}><Icone nom="crayon" taille={18} /></button>
                <button type="button" className="bouton-icone bouton-icone-danger" title="Supprimer" aria-label={`Supprimer ${m.nom_complet}`} disabled={!gerable(m)} onClick={() => setASupprimer(m)}><Icone nom="corbeille" taille={18} /></button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {membreOuvert && (
        <Fiche membre={membreOuvert} moi={moi!} boutiques={boutiques} perimetre={perimetre} rolesDonnables={rolesDonnables}
          nomBoutique={nomBoutique} fermer={() => setOuvert(null)} apres={charger} />
      )}
      {edition && <ModifierCompte membre={edition} soiMeme={edition.id === moi?.id} postes={postes} fermer={() => setEdition(null)} apres={charger} />}
      {aSupprimer && (
        <Feuille titre="Supprimer le compte" fermer={() => setASupprimer(null)}>
          <div className="pile">
            <p>Supprimer le compte de <strong>{aSupprimer.nom_complet}</strong> ? Il perd tout accès et disparaît de l’équipe active ; ses ventes et messages passés restent.</p>
            <div className="rangee-actions">
              <button className="bouton bouton-danger" disabled={occupe === aSupprimer.id} onClick={() => void supprimer(aSupprimer)}><Icone nom="corbeille" taille={18} /> Oui, supprimer</button>
              <button className="bouton" onClick={() => setASupprimer(null)}>Annuler</button>
            </div>
          </div>
        </Feuille>
      )}
      {creation && (
        <Creation perimetre={perimetre} postes={postes}
          fermer={() => setCreation(false)} apres={charger} />
      )}
    </div>
  );
}

const rangDe = (m: Membre) => Math.min(ORDRE[m.role] ?? 9, ...m.affectations.map((a) => ORDRE[a.role] ?? 9));
const initiales = (nom: string) => nom.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('') || '?';

// ---------------------------------------------------------------------------
// Feuille commune : fond voilé, fermeture par Échap ou en touchant le voile.
function Feuille({ titre, fermer, children }: { titre: string; fermer: () => void; children: ReactNode }) {
  useEffect(() => {
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape') fermer(); };
    addEventListener('keydown', echap);
    const avant = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { removeEventListener('keydown', echap); document.body.style.overflow = avant; };
  }, [fermer]);
  return (
    <div className="voile" onClick={fermer}>
      <div className="feuille feuille-haute" role="dialog" aria-modal="true" aria-label={titre} onClick={(e) => e.stopPropagation()}>
        <div className="feuille-poignee" aria-hidden="true" />
        <div className="feuille-entete">
          <h2>{titre}</h2>
          <button className="bouton-icone" onClick={fermer} aria-label="Fermer"><Icone nom="fermer" taille={22} /></button>
        </div>
        <div className="feuille-corps">{children}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
function Fiche({ membre, moi, boutiques, perimetre, rolesDonnables, nomBoutique, fermer, apres }: {
  membre: Membre; moi: Profil; boutiques: Boutique[]; perimetre: Boutique[];
  rolesDonnables: (b: string) => RoleBoutique[]; nomBoutique: (id: string) => string;
  fermer: () => void; apres: () => Promise<void>;
}) {
  const [gerable, setGerable] = useState(false);
  const [erreur, setErreur] = useState('');
  const [info, setInfo] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [confirmer, setConfirmer] = useState<'desactiver' | 'deconnecter' | 'supprimer' | null>(null);
  const [nouvelle, setNouvelle] = useState({ boutique: '', role: '' as RoleBoutique | '' });
  const soiMeme = membre.id === moi.id;

  useEffect(() => {
    if (soiMeme) return;
    supabase.rpc('peut_gerer_profil', { p_profil: membre.id }).then(({ data }) => setGerable(data === true));
  }, [membre.id, soiMeme]);

  async function action(f: () => PromiseLike<{ error: { message?: string; code?: string } | null }>, succes: string) {
    setEnvoi(true); setErreur(''); setInfo('');
    const { error } = await f();
    setEnvoi(false); setConfirmer(null);
    if (error) return setErreur(messageErreur(error));
    setInfo(succes);
    await apres();
  }

  const ajoutables = perimetre.filter((b) => !membre.affectations.some((a) => a.boutique_id === b.id));
  const enseignesFiche = useEnseignes();
  // Supprimer le compte : il perd tout accès (affectations retirées, compte fermé) ; son historique reste.
  async function supprimerCompte() {
    setEnvoi(true); setErreur(''); setInfo('');
    for (const a of membre.affectations) {
      const { error } = await supabase.rpc('retirer_affectation', { p_profil: membre.id, p_boutique: a.boutique_id });
      if (error) { setEnvoi(false); return setErreur(messageErreur(error)); }
    }
    const { error } = await supabase.rpc('modifier_compte', { p_profil: membre.id, p_role: membre.role, p_enseigne: membre.enseigne_id, p_actif: false });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  const rolesPourNouvelle = nouvelle.boutique ? rolesDonnables(nouvelle.boutique) : [];

  return (
    <Feuille titre={membre.nom_complet} fermer={fermer}>
      <div className="pile">
        <dl className="details">
          <div><dt>Identifiant</dt><dd><span className="code">{membre.identifiant}</span></dd></div>
          {membre.poste && <div><dt>Poste</dt><dd>{membre.poste}</dd></div>}
          {membre.telephone && <div><dt>Téléphone</dt><dd><a href={`tel:${membre.telephone.replace(/\s/g, '')}`}>{membre.telephone}</a></dd></div>}
          {membre.email && <div><dt>E-mail</dt><dd><a href={`mailto:${membre.email}`}>{membre.email}</a></dd></div>}
          <div><dt>Compte</dt><dd>{libelleCompte(membre)}{!membre.actif && <span className="etiquette"> Désactivé</span>}</dd></div>
          {membre.mdp_provisoire && <div><dt>Mot de passe</dt><dd className="discret">Provisoire, pas encore changé</dd></div>}
        </dl>

        {membre.role === 'employe' && (
          <section className="pile-serree">
            <h3>Boutiques</h3>
            {!membre.affectations.length && <p className="discret petit">Aucune boutique : ce compte ne peut rien faire pour l’instant.</p>}
            <ul className="liste">
              {membre.affectations.map((a) => {
                const roles = rolesDonnables(a.boutique_id);
                const modifiable = !soiMeme && roles.includes(a.role);
                return (
                  <li key={a.boutique_id} className="ligne">
                    <span className="ligne-principal">
                      <span className="ligne-titre">{nomBoutique(a.boutique_id)}</span>
                      {!modifiable && <span className="discret petit">{LIBELLE_ROLE[a.role]}</span>}
                    </span>
                    {modifiable && (
                      <>
                        <select className="choix-compact" value={a.role} disabled={envoi} aria-label={`Rôle à ${nomBoutique(a.boutique_id)}`}
                          onChange={(e) => action(() => supabase.rpc('affecter', { p_profil: membre.id, p_boutique: a.boutique_id, p_role: e.target.value }),
                            'Rôle modifié.')}>
                          {roles.map((r) => <option key={r} value={r}>{LIBELLE_ROLE[r]}</option>)}
                        </select>
                        <button className="bouton-icone bouton-icone-danger" disabled={envoi} title={`Retirer de ${nomBoutique(a.boutique_id)}`} aria-label={`Retirer de ${nomBoutique(a.boutique_id)}`}
                          onClick={() => action(() => supabase.rpc('retirer_affectation', { p_profil: membre.id, p_boutique: a.boutique_id }),
                            `Retiré de ${nomBoutique(a.boutique_id)}.`)}><Icone nom="corbeille" taille={18} /></button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>

            {!soiMeme && ajoutables.length > 0 && (
              <form className="ajout-affectation" onSubmit={(e) => {
                e.preventDefault();
                if (!nouvelle.boutique || !nouvelle.role) return;
                void action(() => supabase.rpc('affecter', { p_profil: membre.id, p_boutique: nouvelle.boutique, p_role: nouvelle.role }),
                  `Affecté à ${nomBoutique(nouvelle.boutique)}.`).then(() => setNouvelle({ boutique: '', role: '' }));
              }}>
                <select value={nouvelle.boutique} onChange={(e) => setNouvelle({ boutique: e.target.value, role: rolesDonnables(e.target.value)[0] ?? '' })} aria-label="Boutique à ajouter">
                  <option value="">Ajouter une boutique…</option>
                  {[...new Set(ajoutables.map((b) => b.enseigne_id ?? 'magasins'))].map((k) => (
                    <optgroup key={k} label={k === 'magasins' ? 'Magasins' : (enseignesFiche?.find((e) => e.id === k)?.nom ?? 'Enseigne')}>
                      {ajoutables.filter((b) => (b.enseigne_id ?? 'magasins') === k).map((b) => <option key={b.id} value={b.id}>{b.nom}</option>)}
                    </optgroup>
                  ))}
                </select>
                {nouvelle.boutique && (
                  <select value={nouvelle.role} onChange={(e) => setNouvelle({ ...nouvelle, role: e.target.value as RoleBoutique })} aria-label="Rôle dans cette boutique">
                    {rolesPourNouvelle.map((r) => <option key={r} value={r}>{LIBELLE_ROLE[r]}</option>)}
                  </select>
                )}
                {nouvelle.boutique && <button className="bouton" disabled={envoi || !nouvelle.role}>Affecter</button>}
              </form>
            )}
          </section>
        )}

        {moi.role === 'super_admin' && membre.role !== 'super_admin' && <AccesModules membre={membre} />}
        {moi.role === 'super_admin' && membre.role !== 'super_admin' && <DroitsCompte profilId={membre.id} nom={membre.nom_complet} />}

        {info && <p className="alerte alerte-succes" role="status">{info}</p>}
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}

        {(gerable || soiMeme) && (
          <section className="pile-serree">
            <h3>Sécurité</h3>
            {confirmer === 'deconnecter' ? (
              <div className="confirmation">
                <p>{soiMeme ? 'Tous vos appareils' : `Tous les appareils de ${membre.nom_complet}`} seront déconnectés et ne recevront plus de notifications.</p>
                <div className="rangee-actions">
                  <button className="bouton bouton-danger" disabled={envoi}
                    onClick={() => action(() => supabase.rpc('deconnecter_appareils', { p_profil: membre.id }), 'Appareils déconnectés.')}>Déconnecter</button>
                  <button className="bouton" onClick={() => setConfirmer(null)}>Annuler</button>
                </div>
              </div>
            ) : (
              <button className="bouton" onClick={() => setConfirmer('deconnecter')} disabled={envoi}>
                Déconnecter tous {soiMeme ? 'mes' : 'ses'} appareils
              </button>
            )}

            {gerable && !soiMeme && (confirmer === 'desactiver' ? (
              <div className="confirmation">
                <p>{membre.actif
                  ? `${membre.nom_complet} n’aura plus accès à l’application, immédiatement. Son historique est conservé.`
                  : `${membre.nom_complet} retrouvera l’accès avec son mot de passe actuel.`}</p>
                <div className="rangee-actions">
                  <button className={membre.actif ? 'bouton bouton-danger' : 'bouton bouton-principal'} disabled={envoi}
                    onClick={() => action(() => supabase.rpc('modifier_compte', { p_profil: membre.id, p_role: membre.role, p_enseigne: membre.enseigne_id, p_actif: !membre.actif }),
                      membre.actif ? 'Compte désactivé.' : 'Compte réactivé.')}>{membre.actif ? 'Désactiver' : 'Réactiver'}</button>
                  <button className="bouton" onClick={() => setConfirmer(null)}>Annuler</button>
                </div>
              </div>
            ) : (
              <button className={membre.actif ? 'bouton bouton-danger-doux' : 'bouton'} onClick={() => setConfirmer('desactiver')} disabled={envoi}>
                {membre.actif ? 'Désactiver le compte' : 'Réactiver le compte'}
              </button>
            ))}
          </section>
        )}
        {gerable && !soiMeme && (confirmer === 'supprimer' ? (
          <div className="confirmation">
            <p>Supprimer le compte de {membre.nom_complet} ? Il perd tout accès et disparaît de l’équipe active ; ses ventes et messages passés restent.</p>
            <div className="rangee-actions">
              <button className="bouton bouton-danger" disabled={envoi} onClick={supprimerCompte}>Oui, supprimer</button>
              <button className="bouton" onClick={() => setConfirmer(null)}>Annuler</button>
            </div>
          </div>
        ) : (
          <div className="rangee-actions">
            <button className="bouton-icone bouton-icone-danger" title="Supprimer le compte" aria-label="Supprimer le compte" onClick={() => setConfirmer('supprimer')} disabled={envoi}>
              <Icone nom="corbeille" taille={20} />
            </button>
          </div>
        ))}
        {!gerable && !soiMeme && boutiques.length > 0 && (
          <p className="discret petit">Vous ne pouvez pas modifier ce compte : il dépend d’un niveau supérieur ou d’autres boutiques.</p>
        )}
      </div>
    </Feuille>
  );
}

// ---------------------------------------------------------------------------
type TypeCompte = 'gerante' | 'superviseur' | 'directrice' | 'assistante';
const LIBELLE_TYPE: Record<TypeCompte, string> = { gerante: 'Gérante', superviseur: 'Superviseur', directrice: 'Directrice', assistante: 'Assistante' };
const ICONE_TYPE: Record<TypeCompte, string> = { gerante: 'boutiques', superviseur: 'oeil', directrice: 'compte', assistante: 'equipe' };
const AIDE_COURTE: Record<TypeCompte, string> = { gerante: 'Une boutique', superviseur: 'Lecture seule', directrice: 'Tout le groupe', assistante: 'Comme la directrice' };
const AIDE_TYPE: Record<TypeCompte, string> = {
  gerante: 'Gère une boutique : ses ventes, sa caisse et son stock. Voit aussi le stock du magasin général.',
  superviseur: 'Consulte les ventes et le stock des boutiques et magasins choisis, sans rien pouvoir modifier.',
  directrice: 'Accès à toutes les fonctionnalités, sur tout le groupe.',
  assistante: 'Assistante de direction : exactement les mêmes droits que la directrice, sur tout le groupe.',
};

function Creation({ perimetre, postes, fermer, apres }: {
  perimetre: Boutique[]; postes: string[]; fermer: () => void; apres: () => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const [poste, setPoste] = useState('');
  const enseignes = useEnseignes();
  const [nom, setNom] = useState('');
  const [identifiant, setIdentifiant] = useState('');
  const [identifiantTouche, setIdentifiantTouche] = useState(false);
  const [telephone, setTelephone] = useState('');
  // Mot de passe choisi par la personne elle-même, saisi par celle qui crée le compte.
  const [motDePasse, setMotDePasse] = useState('');
  const [voirMdp, setVoirMdp] = useState(false);
  const manqueMdp = problemes(motDePasse);
  // Les trois rôles du groupe : gérante (une boutique), superviseur (des boutiques
  // ou magasins, en lecture seule), directrice (tout).
  const [type, setType] = useState<TypeCompte>('gerante');
  // Lieux confiés (boutiques et magasins, plusieurs possibles) et modules auxquels il a accès.
  const [supervisees, setSupervisees] = useState<Set<string>>(new Set());
  const [modulesOff, setModulesOff] = useState<Set<string>>(new Set());
  const direction = useSession().profil?.role === 'super_admin';
  useEffect(() => { setModulesOff(new Set()); }, [type]);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [cree, setCree] = useState<{ identifiant: string; mdp: string } | null>(null);
  const [copie, setCopie] = useState(false);

  const ident = identifiantTouche ? identifiant : suggererIdentifiant(nom);
  const identValide = /^[a-z0-9._-]{3,30}$/.test(ident);
  const affectationsValides = type === 'directrice' || type === 'assistante' || supervisees.size > 0;
  const rolesCompte = (type === 'gerante' ? ['gerant'] : ['superviseur']) as Role[];
  const modulesDuRole = type === 'directrice' || type === 'assistante' ? [] : [...new Map([
    ...entreesPour(rolesCompte).toutes, ...voletsPour(rolesCompte, false).toutes, ...voletsPour(rolesCompte, true).toutes,
  ].filter((e) => e.chemin !== '' && e.chemin !== '/' && e.chemin !== '/compte').map((e) => [e.chemin, e])).values()];
  const basculerModule = (c: string) => setModulesOff((m) => { const n = new Set(m); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const pret = nom.trim().length >= 2 && identValide && affectationsValides && manqueMdp.length === 0;
  const basculer = (id: string) => setSupervisees((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (!pret) return;
    setEnvoi(true); setErreur('');
    const { data, error } = await supabase.functions.invoke('creer-utilisateur', {
      body: {
        nom_complet: nom.trim(), identifiant: ident, telephone: telephone.trim() || null, mot_de_passe: motDePasse,
        role: type === 'directrice' || type === 'assistante' ? 'super_admin' : 'employe',
        enseigne_id: null,
        affectations: type === 'gerante' ? [...supervisees].map((id) => ({ boutique_id: id, role: 'gerant' }))
          : type === 'superviseur' ? [...supervisees].map((id) => ({ boutique_id: id, role: 'superviseur' })) : [],
      },
    });
    setEnvoi(false);
    if (error) {
      // La fonction renvoie un message clair en JSON : on le montre tel quel.
      let message = 'Création impossible. Vérifiez la connexion.';
      try { message = (await (error as { context?: Response }).context?.json())?.erreur ?? message; } catch { /* réponse illisible */ }
      return setErreur(message);
    }
    if (data?.id && (email.trim() || poste.trim())) {
      const f = await supabase.rpc('modifier_fiche_compte', { p_profil: data.id, p_nom: nom.trim(), p_telephone: telephone.trim() || null, p_email: email.trim() || null, p_poste: poste.trim() || null });
      if (f.error) setErreur('Compte créé, mais l’e-mail ou le poste n’a pas pu être enregistré : ' + messageErreur(f.error));
    }
    // Modules retirés dès la création (la direction seulement).
    if (data?.id && direction) {
      for (const c of modulesOff) {
        const f = await supabase.rpc('definir_module', { p_profil: data.id, p_module: c, p_autorise: false });
        if (f.error) { setErreur('Compte créé, mais un accès n’a pas pu être retiré : ' + messageErreur(f.error)); break; }
      }
    }
    if (type === 'assistante' && data?.id) {
      const f = await supabase.rpc('definir_fonction', { p_profil: data.id, p_fonction: 'assistante' });
      if (f.error) setErreur('Compte créé, mais le titre d’assistante n’a pas pu être enregistré : ' + f.error.message);
    }
    setCree({ identifiant: data.identifiant, mdp: data.mot_de_passe_provisoire ?? '' });
    void apres();
  }

  async function copier() {
    if (!cree) return;
    try { await navigator.clipboard.writeText(cree.mdp ? `Identifiant : ${cree.identifiant}\nMot de passe provisoire : ${cree.mdp}` : `Identifiant : ${cree.identifiant}`); setCopie(true); }
    catch { setCopie(false); }
  }

  if (cree) {
    return (
      <Feuille titre="Compte créé" fermer={fermer}>
        <div className="pile secret-apparition">
          {cree.mdp
            ? <p>À remettre <strong>en main propre</strong> à {nom.trim()}. À sa première connexion, l’app lui demandera de choisir son propre mot de passe.</p>
            : <p>{nom.trim()} peut se connecter dès maintenant avec cet identifiant et <strong>le mot de passe choisi</strong>.</p>}
          <div className="secret">
            <div><span className="discret petit">Identifiant</span><span className="secret-valeur">{cree.identifiant}</span></div>
            {cree.mdp && <div><span className="discret petit">Mot de passe provisoire</span><span className="secret-valeur">{cree.mdp}</span></div>}
          </div>
          {cree.mdp && <p className="alerte alerte-attention">Ce mot de passe ne s’affichera plus. Notez-le avant de fermer.</p>}
          <div className="rangee-actions">
            <button className="bouton" onClick={copier}><Icone nom="copier" taille={20} /> {copie ? 'Copié' : 'Copier'}</button>
            <button className="bouton bouton-principal" onClick={fermer}>C’est noté</button>
          </div>
        </div>
      </Feuille>
    );
  }

  return (
    <Feuille titre="Nouveau membre" fermer={fermer}>
      <form className="formulaire creation-membre" onSubmit={soumettre} noValidate>
        <p className="creation-intro"><Icone nom="cadenas" taille={18} /><span>Le mot de passe choisi par la personne se saisit <strong>en bas</strong> du formulaire.</span></p>
        <label className="champ"><span>Nom complet</span>
          <span className="champ-icone"><Icone nom="compte" taille={18} />
          <input value={nom} onChange={(e) => setNom(e.target.value)} required minLength={2} maxLength={80} autoComplete="off" placeholder="ex. Awa Kodjo" /></span>
        </label>
        <label className="champ"><span>Identifiant de connexion</span>
          <span className="champ-icone"><Icone nom="cadenas" taille={18} />
          <input value={ident} onChange={(e) => { setIdentifiantTouche(true); setIdentifiant(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '')); }}
            maxLength={30} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" /></span>
          <small className={ident && !identValide ? 'erreur-champ' : 'discret'}>
            {ident && !identValide ? '3 caractères au moins : lettres minuscules, chiffres, point, tiret.' : 'C’est ce que la personne tapera pour se connecter.'}
          </small>
        </label>
        <label className="champ"><span>Téléphone <span className="discret">(facultatif)</span></span>
          <span className="champ-icone"><Icone nom="cloche" taille={18} /><input type="tel" inputMode="tel" value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="+228 90 00 00 00" /></span>
        </label>
        <label className="champ"><span>Adresse e-mail <span className="discret">(facultatif)</span></span>
          <span className="champ-icone"><Icone nom="messages" taille={18} /><input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value.trim())} maxLength={120} placeholder="nom@exemple.com" autoComplete="off" /></span>
        </label>
        <label className="champ"><span>Poste <span className="discret">(fonction dans l’entreprise)</span></span>
          <span className="champ-icone"><Icone nom="pointage" taille={18} /><input value={poste} onChange={(e) => setPoste(e.target.value)} list="liste-postes" maxLength={60} placeholder="ex. Caissière" /></span>
          <datalist id="liste-postes">{postes.map((x) => <option key={x} value={x} />)}</datalist>
        </label>

        <fieldset className="roles-cartes">
          <legend>Rôle</legend>
          {(['gerante', 'superviseur', 'directrice', 'assistante'] as TypeCompte[]).map((r) => (
            <label key={r} className={'role-carte' + (type === r ? ' actif' : '')}>
              <input type="radio" name="type" value={r} checked={type === r} onChange={() => setType(r)} />
              <span className="role-carte-icone"><Icone nom={ICONE_TYPE[r] as never} taille={18} /></span>
              <span className="role-carte-texte"><strong>{LIBELLE_TYPE[r]}</strong><small>{AIDE_COURTE[r]}</small></span>
            </label>
          ))}
        </fieldset>
        <p className="role-aide" key={type}><Icone nom="alerte" taille={15} /> {AIDE_TYPE[type]}</p>

        {(type === 'gerante' || type === 'superviseur') && (
          <section className="creation-bloc" aria-label="Lieux">
            <span className="creation-bloc-titre"><Icone nom="boutiques" taille={17} /> {type === 'gerante' ? 'Les lieux qu’elle gère' : 'Les lieux qu’il supervise'}
              <small className="discret">{supervisees.size ? `${supervisees.size} choisi${supervisees.size > 1 ? 's' : ''}` : 'touchez pour choisir'}</small></span>
            {[...new Set(perimetre.filter((b) => !b.magasin_general).map((b) => b.enseigne_id ?? ''))].map((en) => (
              <div key={en} className="creation-lieux">
                <span className="creation-lieux-groupe">{enseignes?.find((x) => x.id === en)?.nom ?? 'Boutiques'}</span>
                {perimetre.filter((b) => !b.magasin_general && (b.enseigne_id ?? '') === en).map((b) => (
                  <button key={b.id} type="button" className={'creation-lieu' + (supervisees.has(b.id) ? ' actif' : '')} aria-pressed={supervisees.has(b.id)} onClick={() => basculer(b.id)}>
                    <Icone nom={supervisees.has(b.id) ? 'pointage' : 'boutiques'} taille={15} /> {b.nom}
                  </button>
                ))}
              </div>
            ))}
            {perimetre.some((b) => b.magasin_general) && (
              <div className="creation-lieux">
                <span className="creation-lieux-groupe">Magasins</span>
                {perimetre.filter((b) => b.magasin_general).map((b) => (
                  <button key={b.id} type="button" className={'creation-lieu' + (supervisees.has(b.id) ? ' actif' : '')} aria-pressed={supervisees.has(b.id)} onClick={() => basculer(b.id)}>
                    <Icone nom={supervisees.has(b.id) ? 'pointage' : 'entrepot'} taille={15} /> {b.nom}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {direction && (type === 'gerante' || type === 'superviseur') && (() => {
          // Les grands modules de l'application (E-Dépenses, RH…) d'abord, puis les volets des boutiques.
          const permis = new Set(modulesDuRole.map((m) => m.chemin));
          const modulesApp = MODULES_GROUPE.map((m) => ({ ...m, permis: permis.has(m.chemin) || m.chemin === '/enseignes' }));
          const voletsBoutique = modulesDuRole.filter((m) => !MODULES_GROUPE.some((g) => g.chemin === m.chemin));
          const interrupteur = (chemin: string, libelle: string, icone: string) => {
            const ouvert = !modulesOff.has(chemin);
            return (
              <button key={chemin} type="button" role="switch" aria-checked={ouvert} className={'acces-module' + (ouvert ? ' actif' : '')} onClick={() => basculerModule(chemin)}>
                <Icone nom={icone as never} taille={16} /><span>{libelle}</span><span className="interrupteur-rail"><span /></span>
              </button>
            );
          };
          return (
            <>
              <section className="creation-bloc" aria-label="Modules de l'application">
                <span className="creation-bloc-titre"><Icone nom="modules" taille={17} /> Les modules de l’application
                  <small className="discret">touchez pour ouvrir ou fermer</small></span>
                <div className="acces-modules">
                  {modulesApp.filter((m) => m.permis).map((m) => interrupteur(m.chemin, m.nom, m.icone))}
                </div>
                {modulesApp.some((m) => !m.permis) && (
                  <small className="discret">Hors de ce rôle : {modulesApp.filter((m) => !m.permis).map((m) => m.nom).join(', ')}{type === 'superviseur' ? ' (un superviseur consulte seulement)' : ' (réservé à la direction)'}.</small>
                )}
              </section>
              {voletsBoutique.length > 0 && (
                <section className="creation-bloc" aria-label="Volets des boutiques">
                  <span className="creation-bloc-titre"><Icone nom="boutiques" taille={17} /> Les volets dans {type === 'gerante' ? 'ses' : 'ses'} boutiques
                    <small className="discret">{voletsBoutique.filter((m) => !modulesOff.has(m.chemin)).length} sur {voletsBoutique.length}</small></span>
                  <div className="acces-modules">
                    {voletsBoutique.map((m) => interrupteur(m.chemin, m.libelle, m.icone))}
                  </div>
                  <small className="discret">Tout est ouvert par défaut. Touchez pour retirer ; vous pourrez le rendre plus tard depuis sa fiche.</small>
                </section>
              )}
            </>
          );
        })()}

        {(type === 'directrice' || type === 'assistante') && (
          <p className="alerte alerte-attention">{type === 'assistante' ? 'Une assistante a les mêmes droits que la directrice' : 'Une directrice a tous les droits'} sur tout le groupe. À réserver à la direction.</p>
        )}

        <section className="creation-bloc creation-mdp" aria-label="Mot de passe">
          <span className="creation-bloc-titre"><Icone nom="cadenas" taille={17} /> Son mot de passe
            <small className="discret">choisi par la personne</small></span>
          <div className="champ-avec-bouton champ-icone"><Icone nom="cadenas" taille={18} />
            {/* Champ texte masqué (et non « mot de passe ») : sinon Safari sur iPhone propose, voire remplit tout seul,
                un « mot de passe fort » inconnu de la personne, qui ne peut ensuite plus se connecter. */}
            <input type="text" value={motDePasse} onChange={(e) => setMotDePasse(e.target.value)} name="mdp-membre"
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-1p-ignore data-lpignore="true"
              style={voirMdp ? undefined : ({ WebkitTextSecurity: 'disc' } as CSSProperties)}
              aria-label="Mot de passe du nouveau membre" maxLength={72} placeholder="Le mot de passe que la personne vous donne" />
            <button type="button" className="bouton-texte" onClick={() => setVoirMdp(!voirMdp)} aria-pressed={voirMdp}>{voirMdp ? 'Masquer' : 'Afficher'}</button>
          </div>
          <small className={motDePasse && manqueMdp.length ? 'erreur-champ' : manqueMdp.length ? 'discret' : 'ok'}>
            {manqueMdp.length ? 'Il faut : ' + manqueMdp.join(', ') + '.' : 'Mot de passe valable. La personne se connectera directement avec.'}
          </small>
        </section>

        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        <div className="rangee-actions">
          <button className="bouton bouton-principal" disabled={envoi || !pret}><Icone nom="ajouter" taille={18} /> {envoi ? 'Création…' : 'Créer le compte'}</button>
          <button type="button" className="bouton" onClick={fermer}>Annuler</button>
        </div>
      </form>
    </Feuille>
  );
}

// ---------------------------------------------------------------------------
// Modifier un compte : nom, téléphone, e-mail, poste ; réinitialiser le mot de passe.
function ModifierCompte({ membre, soiMeme, postes, fermer, apres }: {
  membre: Membre; soiMeme: boolean; postes: string[]; fermer: () => void; apres: () => Promise<void>;
}) {
  const [v, setV] = useState({ nom: membre.nom_complet, telephone: membre.telephone ?? '', email: membre.email ?? '', poste: membre.poste ?? '' });
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [mdp, setMdp] = useState<string | null>(null);
  const [copie, setCopie] = useState(false);
  const maj = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('modifier_fiche_compte', { p_profil: membre.id, p_nom: v.nom, p_telephone: v.telephone || null, p_email: v.email || null, p_poste: v.poste || null });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  async function reinitialiser() {
    if (!(await confirmer(`Donner un nouveau mot de passe provisoire à ${membre.nom_complet} ? L’ancien ne marchera plus.`, { titre: 'Réinitialiser le mot de passe', bouton: 'Oui, réinitialiser' }))) return;
    setEnvoi(true); setErreur('');
    const { data, error } = await supabase.functions.invoke('creer-utilisateur', { body: { action: 'reinitialiser', profil_id: membre.id } });
    setEnvoi(false);
    if (error) {
      let message = 'Réinitialisation impossible. Vérifiez la connexion.';
      try { message = (await (error as { context?: Response }).context?.json())?.erreur ?? message; } catch { /* réponse illisible */ }
      return setErreur(message);
    }
    setMdp((data as { mot_de_passe_provisoire: string }).mot_de_passe_provisoire);
  }
  return (
    <Feuille titre={`Modifier : ${membre.nom_complet}`} fermer={fermer}>
      <form className="formulaire" onSubmit={enregistrer} noValidate>
        <label className="champ"><span>Nom complet</span><input value={v.nom} onChange={maj('nom')} required minLength={2} maxLength={80} /></label>
        <label className="champ"><span>Identifiant</span><input value={membre.identifiant} disabled /><small className="discret">L’identifiant de connexion ne change pas.</small></label>
        <div className="grille-champs">
          <label className="champ"><span>Téléphone</span><input type="tel" inputMode="tel" value={v.telephone} onChange={maj('telephone')} placeholder="+228 90 00 00 00" /></label>
          <label className="champ"><span>Adresse e-mail</span><input type="email" inputMode="email" value={v.email} onChange={maj('email')} maxLength={120} placeholder="nom@exemple.com" /></label>
        </div>
        <label className="champ"><span>Poste <span className="discret">(fonction dans l’entreprise)</span></span>
          <input value={v.poste} onChange={maj('poste')} list="liste-postes-modif" maxLength={60} placeholder="ex. Caissière" />
          <datalist id="liste-postes-modif">{postes.map((x) => <option key={x} value={x} />)}</datalist>
        </label>
        {!soiMeme && (
          <section className="pile-serree">
            <h3>Mot de passe</h3>
            {mdp ? (
              <div className="pile-serree secret-apparition">
                <div className="secret"><div><span className="discret petit">Nouveau mot de passe provisoire</span><span className="secret-valeur">{mdp}</span></div></div>
                <p className="alerte alerte-attention">À remettre en main propre ; il ne s’affichera plus. La personne choisira le sien à la connexion.</p>
                <button type="button" className="bouton" onClick={async () => { try { await navigator.clipboard.writeText(mdp); setCopie(true); } catch { setCopie(false); } }}>
                  <Icone nom="copier" taille={18} /> {copie ? 'Copié' : 'Copier'}</button>
              </div>
            ) : (
              <button type="button" className="bouton" disabled={envoi} onClick={() => void reinitialiser()}><Icone nom="cadenas" taille={18} /> Réinitialiser le mot de passe</button>
            )}
          </section>
        )}
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        <div className="rangee-actions">
          <button className="bouton bouton-principal" disabled={envoi || v.nom.trim().length < 2}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button>
          <button type="button" className="bouton" onClick={fermer}>Fermer</button>
        </div>
      </form>
    </Feuille>
  );
}

// ---------------------------------------------------------------------------
// Accès aux modules : la Directrice retire ou rend, compte par compte, un module ou un volet.
function AccesModules({ membre }: { membre: Membre }) {
  const [retires, setRetires] = useState<Set<string> | null>(null);
  const [occupe, setOccupe] = useState('');
  const [erreur, setErreur] = useState('');
  useEffect(() => {
    void supabase.from('modules_retires').select('module').eq('profil_id', membre.id)
      .then(({ data }) => setRetires(new Set(((data ?? []) as { module: string }[]).map((x) => x.module))));
  }, [membre.id]);
  const roles = (membre.role === 'employe' ? [...new Set(membre.affectations.map((a) => a.role))] : [membre.role]) as Role[];
  const groupe = entreesPour(roles).toutes.filter((e) => e.chemin !== '/' && e.chemin !== '/compte');
  const volets = [...voletsPour(roles, false).toutes, ...voletsPour(roles, true).toutes].filter((e) => e.chemin !== '');
  const modules = [...new Map([...groupe, ...volets].map((e) => [e.chemin, e])).values()];
  async function basculer(chemin: string) {
    if (!retires) return;
    const autoriser = retires.has(chemin);
    setOccupe(chemin); setErreur('');
    const { error } = await supabase.rpc('definir_module', { p_profil: membre.id, p_module: chemin, p_autorise: autoriser });
    setOccupe('');
    if (error) return setErreur(messageErreur(error));
    const n = new Set(retires); if (autoriser) n.delete(chemin); else n.add(chemin); setRetires(n);
  }
  return (
    <section className="pile-serree">
      <h3>Accès aux modules</h3>
      <p className="discret petit">Les modules de son rôle. Retirez-en un : il disparaît de son menu et ne s’ouvre plus, même par l’adresse.</p>
      {!retires ? <p className="discret petit" aria-busy="true">Chargement…</p> : (
        <div className="acces-modules">
          {modules.map((m) => {
            const ouvert = !retires.has(m.chemin);
            return (
              <button key={m.chemin} type="button" role="switch" aria-checked={ouvert} disabled={occupe === m.chemin}
                className={'acces-module' + (ouvert ? ' actif' : '')} onClick={() => void basculer(m.chemin)}>
                <Icone nom={m.icone as never} taille={16} /><span>{m.libelle}</span>
                <span className="interrupteur-rail"><span /></span>
              </button>
            );
          })}
        </div>
      )}
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
    </section>
  );
}
