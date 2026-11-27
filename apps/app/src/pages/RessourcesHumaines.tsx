import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import { useLieux } from '../lieux';
import { aujourdhui, dateCourte, EnteteModule, fcfa, Kpi, libelleMois, lireMontant, moisCourant, OngletsModule, Statut, TEINTES } from '../Module';
import type { CSSProperties } from 'react';
import { naviguer, ONGLETS_RH, ongletDe } from '../navigation';
import { messageErreur, supabase } from '../supabase';
import type { Lieu as Boutique } from '../lieux';
import { useSession } from '../session';
import { ChoixCompte, useComptes, type Compte } from './Depenses';

// RESSOURCES HUMAINES (modèle La Termitière, adapté à MAXI) : employés, présences, congés,
// avances sur salaire et paie. La Directrice voit les salaires et décide ; une gérante suit
// l'équipe de ses boutiques, pointe les présences et demande congés et avances.

interface Employe {
  id: string; nom: string; prenom: string | null; telephone: string | null; poste: string; boutique_id: string | null;
  type_contrat: string; date_embauche: string; fin_contrat: string | null; actif: boolean;
  salaire_base?: number; profil_id?: string | null; note?: string | null; sortie_le?: string | null;
}
const CONTRATS: Record<string, string> = { cdi: 'CDI', cdd: 'CDD', stage: 'Stage', journalier: 'Journalier', prestataire: 'Prestataire' };
const PRESENCES: { id: string; libelle: string; ton: string }[] = [
  { id: 'present', libelle: 'Présent', ton: 'etat-ouvert' }, { id: 'retard', libelle: 'Retard', ton: 'etat-attente' },
  { id: 'absent', libelle: 'Absent', ton: 'etat-refus' }, { id: 'conge', libelle: 'Congé', ton: 'etat-info' }, { id: 'repos', libelle: 'Repos', ton: 'etat-ferme' },
];
const CONGES: Record<string, string> = { annuel: 'Congé annuel', maladie: 'Maladie', maternite: 'Maternité', sans_solde: 'Sans solde', autre: 'Autre' };
const nomComplet = (e: { nom: string; prenom: string | null } | undefined) => (e ? [e.prenom, e.nom].filter(Boolean).join(' ') : 'Employé');

/** L'équipe visible : toutes les fiches pour la Directrice, celles de ses boutiques (sans salaire) pour une gérante. */
function useEquipe(directrice: boolean) {
  const [equipe, setEquipe] = useState<Employe[] | null>(null);
  const charger = useCallback(async () => {
    const { data } = directrice
      ? await supabase.from('employes').select('*').order('actif', { ascending: false }).order('nom')
      : await supabase.rpc('equipe_rh');
    setEquipe((data as Employe[]) ?? []);
  }, [directrice]);
  useEffect(() => { void charger(); }, [charger]);
  return { equipe, recharger: charger };
}

export function RessourcesHumaines({ chemin }: { chemin: string }) {
  const { profil } = useSession();
  const directrice = profil?.role === 'super_admin';
  const onglet = ongletDe(ONGLETS_RH, chemin, directrice);
  const lieux = useLieux() ?? [];
  const nomLieu = (id: string | null) => (id ? lieux.find((l) => l.id === id)?.nom ?? 'Boutique' : 'Siège');
  const { equipe, recharger } = useEquipe(directrice);
  const actifs = (equipe ?? []).filter((e) => e.actif);
  const [bref, setBref] = useState({ pointes: 0, attente: 0 });
  useEffect(() => {
    (async () => {
      const [p, c, a] = await Promise.all([
        supabase.from('presences').select('employe_id', { count: 'exact', head: true }).eq('jour', aujourdhui()).in('statut', ['present', 'retard']),
        supabase.from('conges').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
        supabase.from('avances').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
      ]);
      setBref({ pointes: p.count ?? 0, attente: (c.count ?? 0) + (a.count ?? 0) });
    })();
  }, [chemin]);
  return (
    <div className="pile module" style={{ '--teinte': TEINTES.rh } as CSSProperties}>
      <EnteteModule teinte={TEINTES.rh} icone="equipe"
        description={directrice ? 'Le personnel du groupe : fiches, présences, congés, avances et paie.' : 'L’équipe de vos boutiques : présences, congés et avances.'}
        chiffres={[
          { libelle: 'Employés', valeur: String(actifs.length) },
          { libelle: 'Présents aujourd’hui', valeur: `${bref.pointes} / ${actifs.length}` },
          { libelle: 'À décider', valeur: String(bref.attente), alerte: bref.attente > 0 },
        ]} />
      <OngletsModule onglets={ONGLETS_RH} actif={onglet.chemin} directrice={directrice} titre="Volets des ressources humaines" />
      {equipe === null ? <p className="discret" aria-busy="true">Chargement…</p> : <>
        {onglet.chemin === '/rh' && <TableauRH directrice={directrice} equipe={actifs} />}
        {onglet.chemin === '/rh/employes' && <Employes directrice={directrice} equipe={equipe} lieux={lieux} nomLieu={nomLieu} apres={recharger} />}
        {onglet.chemin === '/rh/presences' && <Presences equipe={actifs} nomLieu={nomLieu} directrice={directrice} />}
        {onglet.chemin === '/rh/conges' && <Conges directrice={directrice} equipe={equipe} />}
        {onglet.chemin === '/rh/avances' && <Avances directrice={directrice} equipe={equipe} />}
        {onglet.chemin === '/rh/paie' && directrice && <Paie equipe={equipe} />}
      </>}
    </div>
  );
}

// ---- Tableau de bord RH ------------------------------------------------------------------
function TableauRH({ directrice, equipe }: { directrice: boolean; equipe: Employe[] }) {
  const [jour, setJour] = useState<{ employe_id: string; statut: string }[]>([]);
  const [attente, setAttente] = useState({ conges: 0, avances: 0 });
  useEffect(() => {
    (async () => {
      const [p, c, a] = await Promise.all([
        supabase.from('presences').select('employe_id, statut').eq('jour', aujourdhui()),
        supabase.from('conges').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
        supabase.from('avances').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
      ]);
      setJour((p.data as never) ?? []); setAttente({ conges: c.count ?? 0, avances: a.count ?? 0 });
    })();
  }, []);
  const compte = (s: string) => jour.filter((p) => p.statut === s).length;
  const masse = equipe.reduce((t, e) => t + Number(e.salaire_base ?? 0), 0);
  const finProche = equipe.filter((e) => e.fin_contrat && e.fin_contrat >= aujourdhui() && e.fin_contrat <= new Date(Date.now() + 30 * 864e5).toLocaleDateString('en-CA'));
  return (
    <>
      <section className="kpis" aria-label="L’équipe aujourd’hui">
        <Kpi fort icone="equipe" titre="Employés" valeur={equipe.length} onClick={() => naviguer('/rh/employes')} />
        <Kpi icone="pointage" titre="Présents aujourd’hui" valeur={compte('present') + compte('retard')} onClick={() => naviguer('/rh/presences')} />
        <Kpi icone="alerte" titre="Absents" valeur={compte('absent')} alerte={compte('absent') > 0} onClick={() => naviguer('/rh/presences')} />
        <Kpi icone="historique" titre="Pas encore pointés" valeur={Math.max(0, equipe.length - jour.length)} alerte={equipe.length > jour.length} onClick={() => naviguer('/rh/presences')} />
        <Kpi icone="calendrier" titre="Congés à décider" valeur={attente.conges} alerte={attente.conges > 0} onClick={() => naviguer('/rh/conges')} />
        <Kpi icone="argent" titre="Avances à décider" valeur={attente.avances} alerte={attente.avances > 0} onClick={() => naviguer('/rh/avances')} />
        {directrice && <Kpi icone="paie" titre="Masse salariale" valeur={fcfa(masse)} unite="F / mois" onClick={() => naviguer('/rh/paie')} />}
      </section>
      {!!finProche.length && (
        <section className="carte pile-serree" aria-labelledby="t-fin">
          <h3 id="t-fin">Contrats qui se terminent dans les 30 jours</h3>
          <ul className="liste liste-nue">
            {finProche.map((e) => <li key={e.id} className="ligne"><div className="ligne-principal"><span className="ligne-titre">{nomComplet(e)}</span><span className="discret petit">{e.poste} · {CONTRATS[e.type_contrat]}</span></div><span className="etat etat-attente">{dateCourte(e.fin_contrat)}</span></li>)}
          </ul>
        </section>
      )}
      {!equipe.length && <div className="vide"><p>Aucun employé enregistré.</p>{directrice && <p className="discret">Ajoutez votre personnel dans l’onglet Employés.</p>}</div>}
    </>
  );
}

// ---- Employés -----------------------------------------------------------------------------
function Employes({ directrice, equipe, lieux, nomLieu, apres }: { directrice: boolean; equipe: Employe[]; lieux: Boutique[]; nomLieu: (id: string | null) => string; apres: () => Promise<void> }) {
  const [recherche, setRecherche] = useState('');
  const [lieu, setLieu] = useState('');
  const [voirSortis, setVoirSortis] = useState(false);
  const [fiche, setFiche] = useState<Employe | 'nouveau' | null>(null);
  const q = recherche.trim().toLowerCase();
  const visibles = equipe.filter((e) => (voirSortis || e.actif) && (!lieu || (lieu === 'siege' ? !e.boutique_id : e.boutique_id === lieu))
    && (!q || `${e.nom} ${e.prenom ?? ''} ${e.poste} ${e.telephone ?? ''}`.toLowerCase().includes(q)));
  return (
    <>
      <div className="rangee-actions rangee-entre">
        <div className="rangee-actions">
          <label className="champ champ-recherche"><span className="sr-only">Rechercher</span><input type="search" value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher un employé" /></label>
          <label className="champ"><span className="sr-only">Lieu</span>
            <select value={lieu} onChange={(e) => setLieu(e.target.value)}><option value="">Tous les lieux</option>{directrice && <option value="siege">Siège</option>}{lieux.map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select>
          </label>
          {directrice && <button className="puce puce-filtre" aria-pressed={voirSortis} onClick={() => setVoirSortis(!voirSortis)}>Anciens employés</button>}
        </div>
        {directrice && <button className="bouton bouton-principal" onClick={() => setFiche('nouveau')}><Icone nom="ajouter" taille={20} /> Nouvel employé</button>}
      </div>
      {!visibles.length ? <div className="vide"><p>Aucun employé ici.</p></div> : (
        <ul className="liste">
          {visibles.map((e) => (
            <li key={e.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setFiche(e)}
              onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setFiche(e); } }}>
              <span className="menu-avatar" aria-hidden="true">{(e.prenom?.[0] ?? '') + e.nom[0]}</span>
              <div className="ligne-principal">
                <span className="ligne-titre">{nomComplet(e)}</span>
                <span className="discret petit">{[e.poste, nomLieu(e.boutique_id), CONTRATS[e.type_contrat], e.telephone].filter(Boolean).join(' · ')}</span>
              </div>
              {!e.actif ? <span className="etat etat-ferme">Sorti</span> : directrice && e.salaire_base !== undefined && <strong className="montant">{fcfa(e.salaire_base)} F</strong>}
            </li>
          ))}
        </ul>
      )}
      {fiche && <FicheEmploye employe={fiche === 'nouveau' ? null : fiche} directrice={directrice} lieux={lieux} nomLieu={nomLieu} fermer={() => setFiche(null)} apres={apres} />}
    </>
  );
}

function FicheEmploye({ employe, directrice, lieux, nomLieu, fermer, apres }: { employe: Employe | null; directrice: boolean; lieux: Boutique[]; nomLieu: (id: string | null) => string; fermer: () => void; apres: () => Promise<void> }) {
  const [edition, setEdition] = useState(!employe);
  const [v, setV] = useState({
    nom: employe?.nom ?? '', prenom: employe?.prenom ?? '', telephone: employe?.telephone ?? '', poste: employe?.poste ?? '',
    lieu: employe?.boutique_id ?? '', contrat: employe?.type_contrat ?? 'cdi', embauche: employe?.date_embauche ?? aujourdhui(),
    fin: employe?.fin_contrat ?? '', salaire: employe?.salaire_base ? String(employe.salaire_base) : '', note: employe?.note ?? '',
  });
  const [sortie, setSortie] = useState(false);
  const [erreur, setErreur] = useState('');
  const maj = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  // Comptes de l'application sans fiche RH : proposés à l'ajout d'un employé (créés dans Utilisateurs).
  const [comptes, setComptes] = useState<{ id: string; nom_complet: string; telephone: string | null; poste: string | null; boutique: string | null; role: string }[]>([]);
  const [profilLie, setProfilLie] = useState<string | null>(employe?.profil_id ?? null);
  const [chercheCompte, setChercheCompte] = useState('');
  useEffect(() => {
    if (employe) return;
    void Promise.all([
      supabase.from('profils').select('id, nom_complet, telephone, poste, role').eq('actif', true).order('nom_complet'),
      supabase.from('affectations').select('profil_id, boutique_id, role'),
      supabase.from('employes').select('profil_id').not('profil_id', 'is', null),
    ]).then(([p, a, e]) => {
      const lies = new Set(((e.data ?? []) as { profil_id: string }[]).map((x) => x.profil_id));
      const affs = (a.data ?? []) as { profil_id: string; boutique_id: string; role: string }[];
      setComptes(((p.data ?? []) as { id: string; nom_complet: string; telephone: string | null; poste: string | null; role: string }[])
        .filter((x) => !lies.has(x.id))
        .map((x) => { const af = affs.find((y) => y.profil_id === x.id); return { ...x, boutique: af?.boutique_id ?? null, role: af?.role ?? x.role }; }));
    });
  }, [employe]);
  const POSTE_ROLE: Record<string, string> = { gerant: 'Gérante', superviseur: 'Superviseur', vendeur: 'Vendeuse', gestionnaire_stock: 'Magasinier', comptable: 'Comptable', super_admin: 'Direction' };
  function choisirCompte(c: (typeof comptes)[number]) {
    const mots = c.nom_complet.trim().split(/\s+/);
    setProfilLie(c.id);
    setV({ ...v, nom: mots.length > 1 ? mots.slice(1).join(' ') : mots[0], prenom: mots.length > 1 ? mots[0] : '', telephone: c.telephone ?? v.telephone,
      poste: c.poste ?? POSTE_ROLE[c.role] ?? v.poste, lieu: c.boutique ?? v.lieu });
  }
  const comptesVus = comptes.filter((c) => !chercheCompte.trim() || c.nom_complet.toLowerCase().includes(chercheCompte.trim().toLowerCase()));
  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (v.nom.trim().length < 2 || v.poste.trim().length < 2) return setErreur('Le nom et le poste sont obligatoires.');
    const { error } = await supabase.rpc('enregistrer_employe', {
      p_id: employe?.id ?? null, p_nom: v.nom, p_prenom: v.prenom || null, p_telephone: v.telephone || null, p_poste: v.poste,
      p_boutique: v.lieu || null, p_type_contrat: v.contrat, p_date_embauche: v.embauche, p_fin_contrat: v.fin || null,
      p_salaire_base: lireMontant(v.salaire), p_profil: profilLie, p_note: v.note || null,
    });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  async function sortir() {
    const { error } = await supabase.rpc('sortie_employe', { p_employe: employe!.id, p_date: aujourdhui() });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  if (!edition && employe) {
    return (
      <Fenetre titre={nomComplet(employe)} sousTitre={employe.poste} icone="compte" fermer={fermer}
        pied={directrice && employe.actif ? (sortie ? <>
          <button className="bouton bouton-danger" onClick={sortir}>Confirmer le départ</button><button className="bouton" onClick={() => setSortie(false)}>Retour</button>
        </> : <>
          <button className="bouton bouton-principal" onClick={() => setEdition(true)}><Icone nom="crayon" taille={18} /> Modifier</button>
          <button className="bouton bouton-danger" onClick={() => setSortie(true)}>Enregistrer un départ</button>
        </>) : undefined}>
        <div className="pile">
          <dl className="fiche-grille">
            <div><dt>Lieu de travail</dt><dd>{nomLieu(employe.boutique_id)}</dd></div>
            <div><dt>Contrat</dt><dd>{CONTRATS[employe.type_contrat]}</dd></div>
            <div><dt>Embauche</dt><dd>{dateCourte(employe.date_embauche)}</dd></div>
            <div><dt>Fin de contrat</dt><dd>{employe.fin_contrat ? dateCourte(employe.fin_contrat) : '—'}</dd></div>
            {employe.telephone && <div><dt>Téléphone</dt><dd><a href={'tel:' + employe.telephone.replace(/\s/g, '')}>{employe.telephone}</a></dd></div>}
            {directrice && <div><dt>Salaire de base</dt><dd>{fcfa(employe.salaire_base)} F</dd></div>}
            {employe.sortie_le && <div><dt>Départ</dt><dd>{dateCourte(employe.sortie_le)}</dd></div>}
          </dl>
          {employe.note && <p className="discret">{employe.note}</p>}
          {sortie && <p className="alerte">L’employé quitte l’équipe. Sa fiche et son historique de paie restent consultables.</p>}
          {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        </div>
      </Fenetre>
    );
  }
  return (
    <Fenetre titre={employe ? 'Modifier ' + nomComplet(employe) : 'Nouvel employé'} icone="equipe" fermer={fermer}
      pied={<><button className="bouton bouton-principal" form="form-employe">Enregistrer</button><button className="bouton" onClick={fermer}>Annuler</button></>}>
      <form id="form-employe" className="formulaire" onSubmit={soumettre}>
        {!employe && comptes.length > 0 && (
          <section className="comptes-proposes" aria-label="Comptes de l’application">
            <span className="comptes-proposes-titre"><Icone nom="compte" taille={16} /> Comptes de l’application sans fiche RH : choisissez-en un pour remplir la fiche</span>
            {comptes.length > 6 && <input className="comptes-proposes-recherche" value={chercheCompte} onChange={(e) => setChercheCompte(e.target.value)} placeholder="Chercher un compte…" aria-label="Chercher un compte" />}
            <div className="comptes-proposes-liste">
              {comptesVus.map((c) => (
                <button key={c.id} type="button" className={'compte-propose' + (profilLie === c.id ? ' actif' : '')} aria-pressed={profilLie === c.id}
                  onClick={() => (profilLie === c.id ? setProfilLie(null) : choisirCompte(c))}>
                  <span className="compte-propose-avatar">{c.nom_complet.split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('')}</span>
                  <span className="compte-propose-texte"><strong>{c.nom_complet}</strong><small>{c.poste ?? POSTE_ROLE[c.role] ?? ''}{c.boutique ? ` · ${nomLieu(c.boutique)}` : ''}</small></span>
                </button>
              ))}
            </div>
            {profilLie && <small className="discret">La fiche sera liée à ce compte de l’application.</small>}
          </section>
        )}
        <div className="grille-champs">
          <label className="champ"><span>Nom</span><input value={v.nom} onChange={maj('nom')} maxLength={80} required /></label>
          <label className="champ"><span>Prénom</span><input value={v.prenom} onChange={maj('prenom')} maxLength={80} /></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Poste</span><input value={v.poste} onChange={maj('poste')} maxLength={80} required placeholder="ex. Vendeuse, Caissière, Gardien" /></label>
          <label className="champ"><span>Téléphone</span><input type="tel" inputMode="tel" value={v.telephone} onChange={maj('telephone')} maxLength={30} placeholder="+228 90 00 00 00" /></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Lieu de travail</span><select value={v.lieu} onChange={maj('lieu')}><option value="">Siège</option>{lieux.map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></label>
          <label className="champ"><span>Contrat</span><select value={v.contrat} onChange={maj('contrat')}>{Object.entries(CONTRATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Date d’embauche</span><input type="date" value={v.embauche} onChange={maj('embauche')} /></label>
          <label className="champ"><span>Fin de contrat <span className="discret">(facultatif)</span></span><input type="date" value={v.fin} min={v.embauche} onChange={maj('fin')} /></label>
        </div>
        <label className="champ"><span>Salaire de base mensuel (FCFA)</span><input inputMode="numeric" value={v.salaire} onChange={maj('salaire')} placeholder="0" /></label>
        <label className="champ"><span>Note <span className="discret">(facultatif)</span></span><textarea value={v.note} onChange={maj('note')} rows={2} maxLength={300} /></label>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </form>
    </Fenetre>
  );
}

// ---- Présences ----------------------------------------------------------------------------
function Presences({ equipe, nomLieu, directrice }: { equipe: Employe[]; nomLieu: (id: string | null) => string; directrice: boolean }) {
  const [jour, setJour] = useState(aujourdhui());
  const [pointages, setPointages] = useState<Record<string, { statut: string; arrivee: string | null }>>({});
  const [erreur, setErreur] = useState('');
  const min = directrice ? undefined : new Date(Date.now() - 7 * 864e5).toLocaleDateString('en-CA');
  const charger = useCallback(async () => {
    const { data } = await supabase.from('presences').select('employe_id, statut, arrivee').eq('jour', jour);
    setPointages(Object.fromEntries(((data as { employe_id: string; statut: string; arrivee: string | null }[]) ?? []).map((p) => [p.employe_id, p])));
  }, [jour]);
  useEffect(() => { void charger(); }, [charger]);
  async function pointer(employe: string, statut: string) {
    setErreur('');
    const arrivee = statut === 'retard' ? new Date().toTimeString().slice(0, 5) : null;
    setPointages((p) => ({ ...p, [employe]: { statut, arrivee } }));
    const { error } = await supabase.rpc('pointer', { p_employe: employe, p_jour: jour, p_statut: statut, p_arrivee: jour === aujourdhui() ? arrivee : null });
    if (error) { setErreur(messageErreur(error)); await charger(); }
  }
  async function tousPresents() {
    for (const e of equipe.filter((x) => !pointages[x.id])) await pointer(e.id, 'present');
  }
  return (
    <>
      <div className="rangee-actions rangee-entre">
        <label className="champ champ-mois"><span>Jour</span><input type="date" value={jour} min={min} max={aujourdhui()} onChange={(e) => e.target.value && setJour(e.target.value)} /></label>
        <button className="bouton" onClick={tousPresents} disabled={equipe.every((e) => pointages[e.id])}><Icone nom="pointage" taille={20} /> Les autres sont présents</button>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {!equipe.length ? <div className="vide"><p>Aucun employé à pointer.</p></div> : (
        <ul className="liste">
          {equipe.map((e) => (
            <li key={e.id} className="ligne ligne-pointage">
              <div className="ligne-principal">
                <span className="ligne-titre">{nomComplet(e)}</span>
                <span className="discret petit">{e.poste} · {nomLieu(e.boutique_id)}{pointages[e.id]?.arrivee ? ` · arrivée ${pointages[e.id].arrivee!.slice(0, 5)}` : ''}</span>
              </div>
              <div className="choix-presence" role="radiogroup" aria-label={'Présence de ' + nomComplet(e)}>
                {PRESENCES.map((p) => (
                  <button key={p.id} role="radio" aria-checked={pointages[e.id]?.statut === p.id} className={'puce puce-presence ' + (pointages[e.id]?.statut === p.id ? p.ton : '')}
                    onClick={() => pointer(e.id, p.id)}>{p.libelle}</button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---- Congés ---------------------------------------------------------------------------------
interface Conge { id: string; employe_id: string; type: string; debut: string; fin: string; motif: string | null; statut: string; cree_le: string }
function Conges({ directrice, equipe }: { directrice: boolean; equipe: Employe[] }) {
  const [liste, setListe] = useState<Conge[] | null>(null);
  const [nouveau, setNouveau] = useState(false);
  const [erreur, setErreur] = useState('');
  const charger = useCallback(async () => {
    const { data } = await supabase.from('conges').select('*').order('debut', { ascending: false }).limit(200);
    setListe((data as Conge[]) ?? []);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  async function decider(id: string, ok: boolean) {
    const { error } = await supabase.rpc('decider_conge', { p_conge: id, p_approuver: ok });
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  const emp = (id: string) => equipe.find((e) => e.id === id);
  const jours = (c: Conge) => Math.round((new Date(c.fin).getTime() - new Date(c.debut).getTime()) / 864e5) + 1;
  return (
    <>
      <div className="rangee-actions"><button className="bouton bouton-principal" onClick={() => setNouveau(true)} disabled={!equipe.some((e) => e.actif)}><Icone nom="ajouter" taille={20} /> {directrice ? 'Accorder un congé' : 'Demander un congé'}</button></div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {liste === null ? <p className="discret" aria-busy="true">Chargement…</p> : !liste.length ? <div className="vide"><p>Aucun congé enregistré.</p></div> : (
        <ul className="liste">
          {liste.map((c) => (
            <li key={c.id} className="ligne">
              <div className="ligne-principal">
                <span className="ligne-titre">{nomComplet(emp(c.employe_id))}</span>
                <span className="discret petit">{[CONGES[c.type], `${dateCourte(c.debut)} → ${dateCourte(c.fin)}`, `${jours(c)} jour${jours(c) > 1 ? 's' : ''}`, c.motif].filter(Boolean).join(' · ')}</span>
              </div>
              <Statut statut={c.statut} />
              {directrice && c.statut === 'en_attente' && (
                <span className="actions-ligne">
                  <button className="bouton bouton-petit bouton-principal" onClick={() => decider(c.id, true)}>Accorder</button>
                  <button className="bouton bouton-petit bouton-danger" onClick={() => decider(c.id, false)}>Refuser</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {nouveau && <FormConge equipe={equipe.filter((e) => e.actif)} directrice={directrice} fermer={() => setNouveau(false)} apres={charger} />}
    </>
  );
}

function FormConge({ equipe, directrice, fermer, apres }: { equipe: Employe[]; directrice: boolean; fermer: () => void; apres: () => Promise<void> }) {
  const [v, setV] = useState({ employe: equipe[0]?.id ?? '', type: 'annuel', debut: aujourdhui(), fin: aujourdhui(), motif: '' });
  const [erreur, setErreur] = useState('');
  const maj = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  async function soumettre(e: FormEvent) {
    e.preventDefault();
    const { error } = await supabase.rpc('demander_conge', { p_employe: v.employe, p_type: v.type, p_debut: v.debut, p_fin: v.fin, p_motif: v.motif || null });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <Fenetre titre={directrice ? 'Accorder un congé' : 'Demander un congé'} sousTitre={directrice ? undefined : 'La Directrice décidera'} icone="calendrier" fermer={fermer}
      pied={<><button className="bouton bouton-principal" form="form-conge">Enregistrer</button><button className="bouton" onClick={fermer}>Annuler</button></>}>
      <form id="form-conge" className="formulaire" onSubmit={soumettre}>
        <div className="grille-champs">
          <label className="champ"><span>Employé</span><select value={v.employe} onChange={maj('employe')}>{equipe.map((e) => <option key={e.id} value={e.id}>{nomComplet(e)}</option>)}</select></label>
          <label className="champ"><span>Type</span><select value={v.type} onChange={maj('type')}>{Object.entries(CONGES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Du</span><input type="date" value={v.debut} onChange={(e) => setV({ ...v, debut: e.target.value, fin: v.fin < e.target.value ? e.target.value : v.fin })} /></label>
          <label className="champ"><span>Au</span><input type="date" value={v.fin} min={v.debut} onChange={maj('fin')} /></label>
        </div>
        <label className="champ"><span>Motif <span className="discret">(facultatif)</span></span><textarea value={v.motif} onChange={maj('motif')} rows={2} maxLength={300} /></label>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </form>
    </Fenetre>
  );
}

// ---- Avances sur salaire --------------------------------------------------------------------
interface Avance { id: string; employe_id: string; montant: number; motif: string | null; statut: string; cree_le: string; versee_le: string | null }
function Avances({ directrice, equipe }: { directrice: boolean; equipe: Employe[] }) {
  const [liste, setListe] = useState<Avance[] | null>(null);
  const [nouvelle, setNouvelle] = useState(false);
  const [decision, setDecision] = useState<Avance | null>(null);
  const { comptes, recharger } = useComptes(directrice);
  const charger = useCallback(async () => {
    const { data } = await supabase.from('avances').select('*').order('cree_le', { ascending: false }).limit(200);
    setListe((data as Avance[]) ?? []);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  const emp = (id: string) => equipe.find((e) => e.id === id);
  return (
    <>
      <div className="rangee-actions"><button className="bouton bouton-principal" onClick={() => setNouvelle(true)} disabled={!equipe.some((e) => e.actif)}><Icone nom="ajouter" taille={20} /> {directrice ? 'Nouvelle avance' : 'Demander une avance'}</button></div>
      <p className="discret petit">Une avance versée est retenue automatiquement sur le prochain salaire.</p>
      {liste === null ? <p className="discret" aria-busy="true">Chargement…</p> : !liste.length ? <div className="vide"><p>Aucune avance.</p></div> : (
        <ul className="liste">
          {liste.map((a) => (
            <li key={a.id} className={'ligne' + (directrice && (a.statut === 'en_attente' || a.statut === 'approuvee') ? ' ligne-bouton' : '')}
              onClick={() => directrice && (a.statut === 'en_attente' || a.statut === 'approuvee') && setDecision(a)}>
              <div className="ligne-principal">
                <span className="ligne-titre">{nomComplet(emp(a.employe_id))}</span>
                <span className="discret petit">{[dateCourte(a.cree_le), a.motif].filter(Boolean).join(' · ')}</span>
              </div>
              <Statut statut={a.statut} />
              <strong className="montant">{fcfa(a.montant)} F</strong>
            </li>
          ))}
        </ul>
      )}
      {nouvelle && <FormAvance equipe={equipe.filter((e) => e.actif)} directrice={directrice} fermer={() => setNouvelle(false)} apres={charger} />}
      {decision && <DecisionAvance avance={decision} nom={nomComplet(emp(decision.employe_id))} comptes={comptes} fermer={() => setDecision(null)} apres={async () => { await charger(); await recharger(); }} />}
    </>
  );
}

function FormAvance({ equipe, directrice, fermer, apres }: { equipe: Employe[]; directrice: boolean; fermer: () => void; apres: () => Promise<void> }) {
  const [employe, setEmploye] = useState(equipe[0]?.id ?? '');
  const [montant, setMontant] = useState('');
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState('');
  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (lireMontant(montant) <= 0) return setErreur('Indiquez le montant.');
    const { error } = await supabase.rpc('demander_avance', { p_employe: employe, p_montant: lireMontant(montant), p_motif: motif || null });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <Fenetre titre={directrice ? 'Nouvelle avance' : 'Demander une avance'} sousTitre={directrice ? 'Vous la verserez ensuite depuis un compte' : 'La Directrice décidera'} icone="argent" fermer={fermer}
      pied={<><button className="bouton bouton-principal" form="form-avance">Enregistrer</button><button className="bouton" onClick={fermer}>Annuler</button></>}>
      <form id="form-avance" className="formulaire" onSubmit={soumettre}>
        <label className="champ"><span>Employé</span><select value={employe} onChange={(e) => setEmploye(e.target.value)}>{equipe.map((e) => <option key={e.id} value={e.id}>{nomComplet(e)}</option>)}</select></label>
        <label className="champ"><span>Montant (FCFA)</span><input inputMode="numeric" value={montant} onChange={(e) => setMontant(e.target.value)} required /></label>
        <label className="champ"><span>Motif <span className="discret">(facultatif)</span></span><textarea value={motif} onChange={(e) => setMotif(e.target.value)} rows={2} maxLength={300} /></label>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </form>
    </Fenetre>
  );
}

function DecisionAvance({ avance, nom, comptes, fermer, apres }: { avance: Avance; nom: string; comptes: Compte[]; fermer: () => void; apres: () => Promise<void> }) {
  const [compte, setCompte] = useState(comptes.find((c) => c.actif)?.id ?? '');
  const [erreur, setErreur] = useState('');
  async function decider(ok: boolean, verser: boolean) {
    const { error } = await supabase.rpc('decider_avance', { p_avance: avance.id, p_approuver: ok, p_compte: verser ? compte : null });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <Fenetre titre={`Avance de ${fcfa(avance.montant)} F`} sousTitre={nom} icone="argent" fermer={fermer}
      pied={<>
        <button className="bouton bouton-principal" disabled={!compte} onClick={() => decider(true, true)}>Accorder et verser</button>
        {avance.statut === 'en_attente' && <button className="bouton" onClick={() => decider(true, false)}>Accorder sans verser</button>}
        {avance.statut === 'en_attente' && <button className="bouton bouton-danger" onClick={() => decider(false, false)}>Refuser</button>}
      </>}>
      <div className="pile">
        {avance.motif && <p>{avance.motif}</p>}
        <ChoixCompte comptes={comptes} valeur={compte} changer={setCompte} libelle="Verser depuis" />
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </div>
    </Fenetre>
  );
}

// ---- Paie (Directrice) ----------------------------------------------------------------------
interface Bulletin { id: string; employe_id: string; mois: string; salaire_base: number; primes: number; retenues: number; avances: number; net: number; jours_absence: number; note: string | null; statut: string }
function Paie({ equipe }: { equipe: Employe[] }) {
  const [mois, setMois] = useState(moisCourant());
  const [bulletins, setBulletins] = useState<Bulletin[] | null>(null);
  const [edition, setEdition] = useState<Bulletin | null>(null);
  const [erreur, setErreur] = useState('');
  const { comptes, recharger } = useComptes(true);
  const charger = useCallback(async () => {
    const { data } = await supabase.from('bulletins').select('*').eq('mois', mois + '-01');
    setBulletins((data as Bulletin[]) ?? []);
  }, [mois]);
  useEffect(() => { void charger(); }, [charger]);
  async function preparer() {
    setErreur('');
    const { error } = await supabase.rpc('preparer_paie', { p_mois: mois + '-01' });
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  const emp = (id: string) => equipe.find((e) => e.id === id);
  const total = (k: 'net' | 'salaire_base') => (bulletins ?? []).reduce((t, b) => t + Number(b[k]), 0);
  const aPayer = (bulletins ?? []).filter((b) => b.statut === 'brouillon');
  return (
    <>
      <div className="rangee-actions rangee-entre">
        <label className="champ champ-mois"><span>Mois de paie</span><input type="month" value={mois} onChange={(e) => e.target.value && setMois(e.target.value)} /></label>
        <button className="bouton bouton-principal" onClick={preparer}><Icone nom="actualiser" taille={20} /> {bulletins?.length ? 'Mettre à jour les bulletins' : 'Préparer la paie de ' + libelleMois(mois)}</button>
      </div>
      <section className="kpis" aria-label="Résumé de la paie">
        <Kpi icone="facture" titre="Bulletins" valeur={(bulletins ?? []).length} />
        <Kpi fort icone="paie" titre="Net total" valeur={fcfa(total('net'))} unite="F" />
        <Kpi icone="argent" titre="Restant à payer" valeur={fcfa(aPayer.reduce((t, b) => t + Number(b.net), 0))} unite="F" alerte={aPayer.length > 0} />
      </section>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {bulletins === null ? <p className="discret" aria-busy="true">Chargement…</p> : !bulletins.length ? <div className="vide"><p>Aucun bulletin pour {libelleMois(mois)}.</p><p className="discret">« Préparer la paie » crée un bulletin par employé actif, avec son salaire de base et ses avances.</p></div> : (
        <ul className="liste">
          {bulletins.map((b) => (
            <li key={b.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setEdition(b)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEdition(b); } }}>
              <div className="ligne-principal">
                <span className="ligne-titre">{nomComplet(emp(b.employe_id))}</span>
                <span className="discret petit">{[`Base ${fcfa(b.salaire_base)}`, Number(b.primes) ? `+ primes ${fcfa(b.primes)}` : null, Number(b.retenues) ? `− retenues ${fcfa(b.retenues)}` : null, Number(b.avances) ? `− avances ${fcfa(b.avances)}` : null, b.jours_absence ? `${b.jours_absence} absence${b.jours_absence > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ')}</span>
              </div>
              <Statut statut={b.statut} />
              <strong className="montant">{fcfa(b.net)} F</strong>
            </li>
          ))}
        </ul>
      )}
      {edition && <FenetreBulletin bulletin={edition} nom={nomComplet(emp(edition.employe_id))} comptes={comptes} fermer={() => setEdition(null)} apres={async () => { await charger(); await recharger(); }} />}
    </>
  );
}

function FenetreBulletin({ bulletin: b, nom, comptes, fermer, apres }: { bulletin: Bulletin; nom: string; comptes: Compte[]; fermer: () => void; apres: () => Promise<void> }) {
  const [primes, setPrimes] = useState(String(b.primes || ''));
  const [retenues, setRetenues] = useState(String(b.retenues || ''));
  const [note, setNote] = useState(b.note ?? '');
  const [compte, setCompte] = useState(comptes.find((c) => c.actif)?.id ?? '');
  const [erreur, setErreur] = useState('');
  const brouillon = b.statut === 'brouillon';
  const net = Number(b.salaire_base) + lireMontant(primes) - lireMontant(retenues) - Number(b.avances);
  async function enregistrer(payer: boolean) {
    setErreur('');
    const m = await supabase.rpc('modifier_bulletin', { p_bulletin: b.id, p_primes: lireMontant(primes), p_retenues: lireMontant(retenues), p_note: note || null });
    if (m.error) return setErreur(messageErreur(m.error));
    if (payer) {
      const p = await supabase.rpc('payer_bulletin', { p_bulletin: b.id, p_compte: compte });
      if (p.error) { await apres(); return setErreur(messageErreur(p.error)); }
    }
    await apres(); fermer();
  }
  return (
    <Fenetre titre={'Bulletin : ' + nom} sousTitre={libelleMois(b.mois.slice(0, 7))} icone="paie" fermer={fermer}
      pied={brouillon ? <>
        <button className="bouton bouton-principal" disabled={!compte || net < 0} onClick={() => enregistrer(true)}>Payer {fcfa(net)} F</button>
        <button className="bouton" onClick={() => enregistrer(false)}>Enregistrer sans payer</button>
      </> : undefined}>
      <div className="pile">
        <dl className="fiche-grille">
          <div><dt>Salaire de base</dt><dd>{fcfa(b.salaire_base)} F</dd></div>
          <div><dt>Avances retenues</dt><dd>{fcfa(b.avances)} F</dd></div>
          <div><dt>Absences relevées</dt><dd>{b.jours_absence} jour{b.jours_absence > 1 ? 's' : ''}</dd></div>
          <div><dt>Statut</dt><dd><Statut statut={b.statut} /></dd></div>
        </dl>
        {brouillon ? <>
          <div className="grille-champs">
            <label className="champ"><span>Primes (FCFA)</span><input inputMode="numeric" value={primes} onChange={(e) => setPrimes(e.target.value)} placeholder="0" /></label>
            <label className="champ"><span>Retenues (FCFA)</span><input inputMode="numeric" value={retenues} onChange={(e) => setRetenues(e.target.value)} placeholder="0" /></label>
          </div>
          <label className="champ"><span>Note <span className="discret">(motif des primes ou retenues)</span></span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
          <ChoixCompte comptes={comptes} valeur={compte} changer={setCompte} />
        </> : b.note && <p className="discret">{b.note}</p>}
        <p className="recap-total"><span>Net à payer</span><strong>{fcfa(brouillon ? net : b.net)} FCFA</strong></p>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </div>
    </Fenetre>
  );
}
