import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { DroitsCompte } from '../Robustesse';
import { Icone } from '../Icone';
import { useEnseignes } from '../lieux';
import { useSession } from '../session';
import {
  LIBELLE_ROLE, libelleCompte, messageErreur, supabase,
  type Boutique, type Profil, type RoleBoutique,
} from '../supabase';

// Écran « Équipe » : qui travaille où, création des comptes, affectations,
// désactivation et déconnexion à distance.
// Les droits affichés ici ne sont qu'un confort : la base refuse de toute façon
// ce que l'utilisateur n'a pas le droit de faire (peut_affecter, peut_gerer_profil).

interface Aff { profil_id: string; boutique_id: string; role: RoleBoutique }
interface Membre extends Profil { affectations: Aff[] }

const ROLES_BOUTIQUE: RoleBoutique[] = ['gerant', 'gestionnaire_stock', 'comptable', 'vendeur'];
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
    return { actifs: actifs.length, inactifs: visibles.length - actifs.length, gerant: nb('gerant'), superviseur: nb('superviseur'),
      directrice: filtreBoutique ? 0 : actifs.filter((m) => m.role === 'super_admin').length };
  }, [visibles, filtreBoutique]);

  const nomBoutique = (id: string) => boutiques.find((b) => b.id === id)?.nom ?? 'Boutique';
  const membreOuvert = membres.find((m) => m.id === ouvert) ?? null;

  if (chargement) return <p className="discret" aria-busy="true">Chargement…</p>;

  return (
    <div className="pile">
      <div className="rangee-actions">
        <button className="bouton bouton-principal" onClick={() => setCreation(true)} disabled={!perimetre.length && moi?.role !== 'super_admin'}>
          <Icone nom="ajouter" taille={20} /> Nouveau membre
        </button>
      </div>

      <section className="bento" aria-label="Synthèse de l'équipe">
        <div className="tuile tuile-grande">
          <span className="tuile-chiffre">{synthese.actifs}</span>
          <span className="tuile-libelle">membre{synthese.actifs > 1 ? 's' : ''} actif{synthese.actifs > 1 ? 's' : ''}</span>
          {synthese.inactifs > 0 && <span className="discret petit">{synthese.inactifs} désactivé{synthese.inactifs > 1 ? 's' : ''}</span>}
        </div>
        <div className="tuile"><span className="tuile-chiffre">{synthese.gerant}</span><span className="tuile-libelle">Gérante{synthese.gerant > 1 ? 's' : ''}</span></div>
        <div className="tuile"><span className="tuile-chiffre">{synthese.superviseur}</span><span className="tuile-libelle">Superviseur{synthese.superviseur > 1 ? 's' : ''}</span></div>
        {!filtreBoutique && <div className="tuile"><span className="tuile-chiffre">{synthese.directrice}</span><span className="tuile-libelle">Direction</span></div>}
      </section>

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
            Voir les comptes désactivés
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
            <li key={m.id}>
              <button className="ligne ligne-bouton" onClick={() => setOuvert(m.id)} aria-label={`Ouvrir la fiche de ${m.nom_complet}`}>
                <span className="avatar" aria-hidden="true">{initiales(m.nom_complet)}</span>
                <span className="ligne-principal">
                  <span className="ligne-titre">{m.nom_complet}{m.id === moi?.id && <span className="discret petit"> (vous)</span>}</span>
                  <span className="puces">
                    {m.role !== 'employe' && <span className="puce puce-forte">{libelleCompte(m)}</span>}
                    {m.affectations.map((a) => (
                      <span key={a.boutique_id} className="puce">{LIBELLE_ROLE[a.role]} · {nomBoutique(a.boutique_id)}</span>
                    ))}
                    {m.role === 'employe' && !m.affectations.length && <span className="puce puce-attention">Sans boutique</span>}
                  </span>
                </span>
                {!m.actif && <span className="etiquette">Désactivé</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      {membreOuvert && (
        <Fiche membre={membreOuvert} moi={moi!} boutiques={boutiques} perimetre={perimetre} rolesDonnables={rolesDonnables}
          nomBoutique={nomBoutique} fermer={() => setOuvert(null)} apres={charger} />
      )}
      {creation && (
        <Creation perimetre={perimetre}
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
          {membre.telephone && <div><dt>Téléphone</dt><dd><a href={`tel:${membre.telephone.replace(/\s/g, '')}`}>{membre.telephone}</a></dd></div>}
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
const AIDE_TYPE: Record<TypeCompte, string> = {
  gerante: 'Gère une boutique : ses ventes, sa caisse et son stock. Voit aussi le stock du magasin général.',
  superviseur: 'Consulte les ventes et le stock des boutiques et magasins choisis, sans rien pouvoir modifier.',
  directrice: 'Accès à toutes les fonctionnalités, sur tout le groupe.',
  assistante: 'Assistante de direction : exactement les mêmes droits que la directrice, sur tout le groupe.',
};

function Creation({ perimetre, fermer, apres }: {
  perimetre: Boutique[]; fermer: () => void; apres: () => Promise<void>;
}) {
  const enseignes = useEnseignes();
  const [enseigneGerante, setEnseigneGerante] = useState<string>(() => perimetre.find((b) => !b.magasin_general)?.enseigne_id ?? 'magasins');
  const [nom, setNom] = useState('');
  const [identifiant, setIdentifiant] = useState('');
  const [identifiantTouche, setIdentifiantTouche] = useState(false);
  const [telephone, setTelephone] = useState('');
  // Les trois rôles du groupe : gérante (une boutique), superviseur (des boutiques
  // ou magasins, en lecture seule), directrice (tout).
  const [type, setType] = useState<TypeCompte>('gerante');
  const [boutiqueGerante, setBoutiqueGerante] = useState(perimetre.find((b) => !b.magasin_general)?.id ?? perimetre[0]?.id ?? '');
  const [supervisees, setSupervisees] = useState<Set<string>>(new Set());
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [cree, setCree] = useState<{ identifiant: string; mdp: string } | null>(null);
  const [copie, setCopie] = useState(false);

  const ident = identifiantTouche ? identifiant : suggererIdentifiant(nom);
  const identValide = /^[a-z0-9._-]{3,30}$/.test(ident);
  const affectationsValides = type === 'directrice' || type === 'assistante' || (type === 'gerante' ? !!boutiqueGerante : supervisees.size > 0);
  const pret = nom.trim().length >= 2 && identValide && affectationsValides;
  const basculer = (id: string) => setSupervisees((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (!pret) return;
    setEnvoi(true); setErreur('');
    const { data, error } = await supabase.functions.invoke('creer-utilisateur', {
      body: {
        nom_complet: nom.trim(), identifiant: ident, telephone: telephone.trim() || null,
        role: type === 'directrice' || type === 'assistante' ? 'super_admin' : 'employe',
        enseigne_id: null,
        affectations: type === 'gerante' ? [{ boutique_id: boutiqueGerante, role: 'gerant' }]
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
    if (type === 'assistante' && data?.id) {
      const f = await supabase.rpc('definir_fonction', { p_profil: data.id, p_fonction: 'assistante' });
      if (f.error) setErreur('Compte créé, mais le titre d’assistante n’a pas pu être enregistré : ' + f.error.message);
    }
    setCree({ identifiant: data.identifiant, mdp: data.mot_de_passe_provisoire });
    void apres();
  }

  async function copier() {
    if (!cree) return;
    try { await navigator.clipboard.writeText(`Identifiant : ${cree.identifiant}\nMot de passe provisoire : ${cree.mdp}`); setCopie(true); }
    catch { setCopie(false); }
  }

  if (cree) {
    return (
      <Feuille titre="Compte créé" fermer={fermer}>
        <div className="pile secret-apparition">
          <p>À remettre <strong>en main propre</strong> à {nom.trim()}. À sa première connexion, l’app lui demandera de choisir son propre mot de passe.</p>
          <div className="secret">
            <div><span className="discret petit">Identifiant</span><span className="secret-valeur">{cree.identifiant}</span></div>
            <div><span className="discret petit">Mot de passe provisoire</span><span className="secret-valeur">{cree.mdp}</span></div>
          </div>
          <p className="alerte alerte-attention">Ce mot de passe ne s’affichera plus. Notez-le avant de fermer.</p>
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
      <form className="formulaire" onSubmit={soumettre} noValidate>
        <label className="champ"><span>Nom complet</span>
          <input value={nom} onChange={(e) => setNom(e.target.value)} required minLength={2} maxLength={80} autoComplete="off" placeholder="ex. Awa Kodjo" />
        </label>
        <label className="champ"><span>Identifiant de connexion</span>
          <input value={ident} onChange={(e) => { setIdentifiantTouche(true); setIdentifiant(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '')); }}
            maxLength={30} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" />
          <small className={ident && !identValide ? 'erreur-champ' : 'discret'}>
            {ident && !identValide ? '3 caractères au moins : lettres minuscules, chiffres, point, tiret.' : 'C’est ce que la personne tapera pour se connecter.'}
          </small>
        </label>
        <label className="champ"><span>Téléphone <span className="discret">(facultatif)</span></span>
          <input type="tel" inputMode="tel" value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="+228 90 00 00 00" />
        </label>

        <fieldset className="choix-segment">
          <legend>Rôle</legend>
          {(['gerante', 'superviseur', 'directrice', 'assistante'] as TypeCompte[]).map((r) => (
            <label key={r} className={type === r ? 'actif' : ''}>
              <input type="radio" name="type" value={r} checked={type === r} onChange={() => setType(r)} />
              {LIBELLE_TYPE[r]}
            </label>
          ))}
        </fieldset>
        <p className="discret petit">{AIDE_TYPE[type]}</p>

        {type === 'gerante' && (
          <>
            <label className="champ"><span>Son enseigne</span>
              <select value={enseigneGerante} onChange={(e) => { setEnseigneGerante(e.target.value); setBoutiqueGerante(perimetre.find((b) => (e.target.value === 'magasins' ? b.magasin_general : b.enseigne_id === e.target.value))?.id ?? ''); }}>
                {(enseignes ?? []).filter((en) => perimetre.some((b) => b.enseigne_id === en.id)).map((en) => <option key={en.id} value={en.id}>{en.nom}</option>)}
                {perimetre.some((b) => b.magasin_general) && <option value="magasins">Magasins</option>}
              </select>
            </label>
            <label className="champ"><span>Sa boutique</span>
              <select value={boutiqueGerante} onChange={(e) => setBoutiqueGerante(e.target.value)}>
                {perimetre.filter((b) => (enseigneGerante === 'magasins' ? b.magasin_general : b.enseigne_id === enseigneGerante))
                  .map((b) => <option key={b.id} value={b.id}>{b.nom}</option>)}
              </select>
            </label>
          </>
        )}

        {type === 'superviseur' && (
          <fieldset className="groupe-affectations">
            <legend>Boutiques et magasins qu’il supervise</legend>
            {perimetre.map((b) => (
              <label key={b.id} className="case">
                <input type="checkbox" checked={supervisees.has(b.id)} onChange={() => basculer(b.id)} />
                {b.nom}{b.magasin_general && !/magasin/i.test(b.nom) ? ' (magasin général)' : ''}
              </label>
            ))}
          </fieldset>
        )}

        {(type === 'directrice' || type === 'assistante') && (
          <p className="alerte alerte-attention">{type === 'assistante' ? 'Une assistante a les mêmes droits que la directrice' : 'Une directrice a tous les droits'} sur tout le groupe. À réserver à la direction.</p>
        )}

        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        <div className="rangee-actions">
          <button className="bouton bouton-principal" disabled={envoi || !pret}>{envoi ? 'Création…' : 'Créer le compte'}</button>
          <button type="button" className="bouton" onClick={fermer}>Annuler</button>
        </div>
      </form>
    </Feuille>
  );
}
