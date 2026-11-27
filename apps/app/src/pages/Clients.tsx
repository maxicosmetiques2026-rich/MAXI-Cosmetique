import { useCallback, useEffect, useMemo, useState } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { lireMontant } from '../Module';
import { rolesDansBoutique } from '../navigation';
import { FiltrePeriode, periodeMois, type Periode } from '../Periode';
import { FenetreRecu } from '../Recu';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';
import { executerOuGarder, lireCopie } from '../fileVentes';
import { CreditsClient, CreditsEnCours } from './Dettes';

// Fichier clients du groupe : fiche, historique d'achats, crédit et remboursements,
// points de fidélité ; retours d'articles et avoirs (échanges).

const fcfa = (n: number | string | null | undefined) => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n ?? 0)));
const jour = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export interface Client { id: string; nom: string; prenom: string | null; telephone: string | null; note: string | null; plafond_credit: number; actif: boolean; cree_le: string }
export interface Situation { solde_credit: number; points: number; valeur_point: number; nb_achats: number; total_achats: number; derniere_visite: string | null;
  frequents: { produit: string; quantite: number; fois: number }[]; credit_echu?: number; copie?: boolean }
/** Copie des clients gardée par la caisse d'un lieu, pour vendre sans réseau. */
export interface CopieClients {
  clients: (Client & { solde_credit: number; credit_echu: number; points: number })[];
  avoirs: { id: string; numero: number; restant: number }[];
  valeur_point: number; bloquer_si_echu: boolean; ventes_credit: boolean; copie_le: string;
}
export const lireCopieClients = (lieu: string) => lireCopie<CopieClients>(lieu + '-clients')?.donnees ?? null;
export const nomClient = (c: Pick<Client, 'nom' | 'prenom'>) => [c.nom, c.prenom].filter(Boolean).join(' ');

export function useClients() {
  const [liste, setListe] = useState<Client[] | null>(null);
  const charger = useCallback(async () => {
    const { data } = await supabase.from('clients').select('id, nom, prenom, telephone, note, plafond_credit, actif, cree_le').order('nom').limit(5000);
    setListe((data as Client[]) ?? []);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  return { clients: liste, recharger: charger };
}

export async function chargerSituation(id: string) {
  const { data } = await supabase.rpc('situation_client', { p_client: id });
  return data as Situation | null;
}

// ---- Choisir un client (caisse) ----------------------------------------------------------
export function ChoixClient({ choisi, choisir, lieuCopie }: { choisi: Client | null; choisir: (c: Client | null, s: Situation | null) => void; lieuCopie?: string }) {
  const { clients: enLigne, recharger } = useClients();
  // Sans réseau, la caisse cherche dans sa copie des clients.
  const copie = lieuCopie && (!navigator.onLine || !enLigne?.length) ? lireCopieClients(lieuCopie) : null;
  const clients = copie && (!navigator.onLine || !enLigne?.length) ? copie.clients : enLigne;
  const [q, setQ] = useState('');
  const [nouveau, setNouveau] = useState(false);
  const [ouvert, setOuvert] = useState(false);
  const [sel, setSel] = useState(0);
  // Recherche dès la première lettre, sans tenir compte des accents ni de l'ordre nom / prénom.
  const sansAccent = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const t = sansAccent(q.trim());
  const chiffres = t.replace(/[^0-9]/g, '');
  const trouves = useMemo(() => {
    if (!t) return [];
    const mots = t.split(/\s+/).filter((m) => !/^[0-9+ ]+$/.test(m));
    return (clients ?? []).filter((c) => c.actif && (
      (mots.length > 0 && mots.every((m) => sansAccent(nomClient(c)).includes(m)))
      || (chiffres.length >= 2 && (c.telephone ?? '').replace(/[^0-9]/g, '').includes(chiffres))))
      .sort((a, b) => Number(sansAccent(nomClient(b)).startsWith(t)) - Number(sansAccent(nomClient(a)).startsWith(t)))
      .slice(0, 8);
  }, [clients, t, chiffres]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSel(0); }, [t]);
  const initiales = (c: Client) => [c.nom, c.prenom].filter(Boolean).map((x) => x![0]).join('').slice(0, 2).toUpperCase() || '?';
  function touche(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOuvert(true); setSel((i) => Math.min(i + 1, trouves.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (trouves[sel]) void prendre(trouves[sel]); else if (t) setNouveau(true); }
    else if (e.key === 'Escape') { setOuvert(false); }
  }
  async function prendre(c: Client) {
    setQ('');
    const s = navigator.onLine ? await chargerSituation(c.id).catch(() => null) : null;
    const x = copie?.clients.find((k) => k.id === c.id);
    choisir(c, s ?? (x && copie ? { solde_credit: x.solde_credit, points: x.points, valeur_point: copie.valeur_point, nb_achats: 0, total_achats: 0,
      derniere_visite: null, frequents: [], credit_echu: x.credit_echu, copie: true } : null));
  }
  if (choisi) return null;
  return (
    <div className="champ-scan choix-client">
      <span className="caisse-recherche-champ">
        <Icone nom="compte" taille={18} />
        <input value={q} onChange={(e) => { setQ(e.target.value); setOuvert(true); }} onFocus={() => setOuvert(true)} onBlur={() => setTimeout(() => setOuvert(false), 180)}
          onKeyDown={touche} placeholder="Client : nom ou téléphone (facultatif)" aria-label="Rechercher un client"
          role="combobox" aria-expanded={ouvert && !!t} aria-autocomplete="list" autoComplete="off" />
        <button type="button" className="caisse-lien" onClick={() => setNouveau(true)}>Nouveau</button>
      </span>
      {ouvert && !!t && (
        <ul className="suggestions" role="listbox" aria-label="Clients trouvés">
          {trouves.map((c, i) => (
            <li key={c.id}><button type="button" className={i === sel ? 'actif' : ''} role="option" aria-selected={i === sel}
              onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setSel(i)} onClick={() => void prendre(c)}>
              <span className="client-initiales" aria-hidden="true">{initiales(c)}</span>
              <span className="client-ligne"><strong>{nomClient(c)}</strong><span className="discret petit">{c.telephone ?? 'sans téléphone'}</span></span>
            </button></li>
          ))}
          <li><button type="button" className={'suggestion-creer' + (sel === trouves.length ? ' actif' : '')} onMouseDown={(e) => e.preventDefault()} onClick={() => setNouveau(true)}>
            <span className="client-initiales" aria-hidden="true">+</span>
            <span className="client-ligne"><strong>{trouves.length ? 'Nouveau client' : `Aucun client trouvé : créer « ${q.trim()} »`}</strong></span>
          </button></li>
        </ul>
      )}
      {nouveau && <FormClient client={null} initial={q} fermer={() => setNouveau(false)} apres={async (id) => {
        setNouveau(false); await recharger();
        const { data } = await supabase.from('clients').select('id, nom, prenom, telephone, note, plafond_credit, actif, cree_le').eq('id', id).single();
        if (data) await prendre(data as Client);
      }} />}
    </div>
  );
}

// ---- Volet Clients -------------------------------------------------------------------------
export function Clients({ lieu }: { lieu: Lieu }) {
  const { profil, affectations } = useSession();
  const roles = profil ? rolesDansBoutique(profil, affectations, lieu.id) : [];
  const gerante = roles.some((r) => r === 'gerant' || r === 'super_admin' || r === 'responsable_enseigne');
  const direction = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';
  const [onglet, setOnglet] = useState<'clients' | 'credits' | 'retours'>('clients');
  const { clients, recharger } = useClients();
  const [q, setQ] = useState('');
  const [voir, setVoir] = useState<'tous' | 'credit' | 'archives'>('tous');
  const [fiche, setFiche] = useState<Client | null>(null);
  const [edition, setEdition] = useState<Client | 'nouveau' | null>(null);
  const [dettes, setDettes] = useState<Record<string, number>>({});
  // Fidélité : passages en boutique (ventes validées) et points de chaque client.
  const [fid, setFid] = useState<{ passages: Record<string, number>; points: Record<string, number>; valeur: number; seuil: number }>({ passages: {}, points: {}, valeur: 10, seuil: 100 });
  useEffect(() => {
    void Promise.all([
      supabase.from('ventes').select('client_id').eq('statut', 'validee').not('client_id', 'is', null).limit(20000),
      supabase.from('mouvements_points').select('client_id, points').limit(20000),
      supabase.from('parametres').select('cle, valeur').in('cle', ['fidelite_valeur_point', 'fidelite_seuil_remise']),
    ]).then(([v, m, p]) => {
      const passages: Record<string, number> = {}; const points: Record<string, number> = {};
      for (const x of (v.data ?? []) as { client_id: string }[]) passages[x.client_id] = (passages[x.client_id] ?? 0) + 1;
      for (const x of (m.data ?? []) as { client_id: string; points: number }[]) points[x.client_id] = (points[x.client_id] ?? 0) + x.points;
      const reg = Object.fromEntries(((p.data ?? []) as { cle: string; valeur: unknown }[]).map((x) => [x.cle, Number(x.valeur)]));
      setFid({ passages, points, valeur: reg.fidelite_valeur_point ?? 10, seuil: reg.fidelite_seuil_remise ?? 100 });
    });
  }, [clients]);
  useEffect(() => {
    void supabase.from('mouvements_credit').select('client_id, nature, montant').limit(10000).then(({ data }) => {
      const m: Record<string, number> = {};
      for (const x of (data ?? []) as { client_id: string; nature: string; montant: number }[]) m[x.client_id] = (m[x.client_id] ?? 0) + (x.nature === 'credit' ? x.montant : -x.montant);
      setDettes(m);
    });
  }, [clients]);
  const t = q.trim().toLowerCase();
  const visibles = (clients ?? []).filter((c) => (voir === 'archives' ? !c.actif : c.actif) && (voir !== 'credit' || (dettes[c.id] ?? 0) > 0)
    && (!t || [nomClient(c), c.telephone].some((v) => v?.toLowerCase().includes(t))));
  const totalDu = Object.values(dettes).reduce((s, x) => s + Math.max(0, x), 0);

  return (
    <div className="pile">
      <div className="onglets" role="tablist">
        <button role="tab" aria-selected={onglet === 'clients'} className="segment" onClick={() => setOnglet('clients')}>Clients</button>
        <button role="tab" aria-selected={onglet === 'credits'} className="segment" onClick={() => setOnglet('credits')}>Crédits</button>
        <button role="tab" aria-selected={onglet === 'retours'} className="segment" onClick={() => setOnglet('retours')}>Retours et avoirs</button>
      </div>
      {onglet === 'retours' ? <Retours lieu={lieu} /> : onglet === 'credits' ? (
        <CreditsEnCours key={String(fiche === null)} lieu={lieu} ouvrir={(id) => { const c = clients?.find((x) => x.id === id); if (c) setFiche(c); }} />
      ) : (
        <>
          <section className="kpis" aria-label="Résumé">
            <div className="kpi"><span className="kpi-titre">Clients</span><span className="kpi-valeur">{clients?.filter((c) => c.actif).length ?? '…'}</span></div>
            <div className="kpi"><span className="kpi-titre">Clients à crédit</span><span className="kpi-valeur">{Object.values(dettes).filter((x) => x > 0).length}</span></div>
            <div className={'kpi' + (totalDu ? ' kpi-alerte' : '')}><span className="kpi-titre">Crédit à recouvrer (vos boutiques)</span><span className="kpi-valeur">{fcfa(totalDu)} F</span></div>
          </section>
          <div className="stock-filtres">
            <label className="champ champ-recherche"><span className="sr">Rechercher un client</span><Icone nom="recherche" taille={18} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou téléphone" inputMode="search" /></label>
            <select value={voir} onChange={(e) => setVoir(e.target.value as typeof voir)} aria-label="Filtrer les clients">
              <option value="tous">Clients actifs</option><option value="credit">Avec un crédit en cours</option><option value="archives">Archivés</option>
            </select>
            <button className="bouton bouton-principal" onClick={() => setEdition('nouveau')}><Icone nom="ajouter" taille={18} /> Nouveau client</button>
          </div>
          {!clients ? <p className="discret" aria-busy="true">Chargement…</p> : !visibles.length ? <div className="vide"><p>{clients.length ? 'Aucun client ne correspond.' : 'Aucun client enregistré.'}</p></div> : (
            <ul className="liste">
              {visibles.map((c) => (
                <li key={c.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setFiche(c)} onKeyDown={(e) => { if (e.key === 'Enter') setFiche(c); }}>
                  <span className="avatar">{c.nom.slice(0, 1)}</span>
                  <div className="ligne-principal">
                    <span className="ligne-titre">{nomClient(c)}</span>
                    <span className="discret petit">{[c.telephone, `client depuis le ${jour(c.cree_le)}`].filter(Boolean).join(' · ')}</span>
                  </div>
                  {(() => {
                    const pas = fid.passages[c.id] ?? 0, pts = Math.max(0, fid.points[c.id] ?? 0), val = pts * fid.valeur;
                    const pret = val > 0 && val >= fid.seuil;
                    return (
                      <span className={'client-fidelite' + (pret ? ' pret' : '')} title={`${pas} passage(s) · ${pts} point(s)`}>
                        <span className="client-fidelite-passages"><Icone nom="boutiques" taille={14} /> {pas} passage{pas > 1 ? 's' : ''}</span>
                        {val > 0 && <span className="client-fidelite-valeur">{pret ? <Icone nom="pointage" taille={13} /> : null} {fcfa(val)} F</span>}
                      </span>
                    );
                  })()}
                  {(dettes[c.id] ?? 0) > 0 && <span className="puce puce-alerte">Doit {fcfa(dettes[c.id])} F</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {edition && <FormClient client={edition === 'nouveau' ? null : edition} fermer={() => setEdition(null)} apres={async () => { setEdition(null); await recharger(); }} />}
      {fiche && <FicheClient c={fiche} lieu={lieu} gerante={gerante} direction={direction} fermer={() => setFiche(null)}
        modifier={() => { setEdition(fiche); setFiche(null); }} apres={async () => { await recharger(); }} />}
    </div>
  );
}

function FormClient({ client, initial = '', fermer, apres }: { client: Client | null; initial?: string; fermer: () => void; apres: (id: string) => Promise<void> }) {
  const chiffres = /^[0-9 +]+$/.test(initial.trim());
  const [f, setF] = useState({ nom: client?.nom ?? (chiffres ? '' : initial), prenom: client?.prenom ?? '', telephone: client?.telephone ?? (chiffres ? initial : ''), note: client?.note ?? '' });
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const champ = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  async function valider() {
    if (f.nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    if (f.telephone && !/^\+?[0-9 ]{8,20}$/.test(f.telephone.trim())) return setErreur('Téléphone : 8 à 20 chiffres.');
    setEnvoi(true); setErreur('');
    const { data, error } = await supabase.rpc('enregistrer_client', { p_id: client?.id ?? null, p_nom: f.nom, p_prenom: f.prenom, p_telephone: f.telephone, p_note: f.note });
    setEnvoi(false);
    if (error) return setErreur(error.code === '23505' ? 'Un client porte déjà ce numéro de téléphone.' : messageErreur(error));
    await apres(data as string);
  }
  return (
    <Fenetre titre={client ? 'Modifier le client' : 'Nouveau client'} icone="compte" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button>
        <button className="bouton bouton-principal" disabled={envoi} onClick={valider}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button></>}>
      <div className="formulaire">
        <div className="grille-champs">
          <label className="champ"><span>Nom <span className="requis">*</span></span><input {...champ('nom')} maxLength={80} autoFocus /></label>
          <label className="champ"><span>Prénom</span><input {...champ('prenom')} maxLength={80} /></label>
        </div>
        <label className="champ"><span>Téléphone</span><input {...champ('telephone')} type="tel" inputMode="tel" maxLength={20} placeholder="+228 90 00 00 00" /></label>
        <label className="champ"><span>Informations complémentaires</span><textarea {...champ('note')} maxLength={500} rows={2} placeholder="Type de peau, préférences…" /></label>
      </div>
    </Fenetre>
  );
}

function FicheClient({ c, lieu, gerante, direction, fermer, modifier, apres }: {
  c: Client; lieu: Lieu; gerante: boolean; direction: boolean; fermer: () => void; modifier: () => void; apres: () => Promise<void>;
}) {
  const [s, setS] = useState<Situation | null>(null);
  const [ventes, setVentes] = useState<{ id: string; numero: number; realisee_le: string; total: number; montant_credit: number; statut: string }[] | null>(null);
  const [credits, setCredits] = useState<{ id: number; nature: string; montant: number; mode: string | null; cree_le: string }[]>([]);
  const [action, setAction] = useState<null | 'rembourser' | 'plafond' | 'points'>(null);
  const [recu, setRecu] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  const [tour, setTour] = useState(0);
  const charger = useCallback(async () => {
    setTour((t) => t + 1);
    setS(await chargerSituation(c.id));
    const [v, m] = await Promise.all([
      supabase.from('ventes').select('id, numero, realisee_le, total, montant_credit, statut').eq('client_id', c.id).order('realisee_le', { ascending: false }).limit(100),
      supabase.from('mouvements_credit').select('id, nature, montant, mode, cree_le').eq('client_id', c.id).order('id', { ascending: false }).limit(100),
    ]);
    setVentes((v.data ?? []) as NonNullable<typeof ventes>);
    setCredits((m.data ?? []) as typeof credits);
  }, [c.id]);
  useEffect(() => { void charger(); }, [charger]);
  async function archiver() {
    const { error } = await supabase.rpc('regler_client', { p_client: c.id, p_plafond: null, p_actif: !c.actif });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  const NATURE: Record<string, string> = { credit: 'Achat à crédit', remboursement: 'Remboursement', annulation: 'Annulation ou retour' };
  return (
    <Fenetre titre={nomClient(c)} sousTitre={[c.telephone, `client depuis le ${jour(c.cree_le)}`, c.actif ? null : 'archivé'].filter(Boolean).join(' · ')} icone="compte" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        {gerante && <button className="bouton" onClick={archiver}>{c.actif ? 'Archiver' : 'Réactiver'}</button>}
        <button className="outil-rond" title="Modifier le client" aria-label="Modifier le client" onClick={modifier}><Icone nom="crayon" taille={18} /></button>
        <button className="bouton bouton-principal" onClick={fermer}>Fermer</button></>}>
      {!s ? <p className="discret" aria-busy="true">Chargement…</p> : (
        <div className="pile-serree">
          <section className="bento-client">
            <div className="tuile"><span className="tuile-libelle">Total des achats</span><span className="tuile-chiffre">{fcfa(s.total_achats)} <small>F</small></span><span className="discret petit">{s.nb_achats} achat(s){s.derniere_visite ? ` · dernier le ${jour(s.derniere_visite)}` : ''}</span></div>
            <div className={'tuile' + (s.solde_credit > 0 ? ' tuile-alerte' : '')}><span className="tuile-libelle">Reste dû</span><span className="tuile-chiffre">{fcfa(s.solde_credit)} <small>F</small></span><span className="discret petit">Plafond : {fcfa(c.plafond_credit)} F</span>
              <span className="rangee-actions">
                {s.solde_credit > 0 && <button className="bouton bouton-petit bouton-principal" onClick={() => setAction('rembourser')}>Encaisser un remboursement</button>}
                {gerante && <button className="bouton bouton-petit" onClick={() => setAction('plafond')}>Plafond</button>}
              </span></div>
            <div className="tuile"><span className="tuile-libelle">Points de fidélité</span><span className="tuile-chiffre">{s.points}</span><span className="discret petit">Valeur : {fcfa(s.points * s.valeur_point)} F de remise</span>
              {direction && <button className="bouton bouton-petit" onClick={() => setAction('points')}>Ajuster</button>}</div>
          </section>
          {c.note && <p className="discret">{c.note}</p>}
          <CreditsClient clientId={c.id} gerante={gerante} rafraichir={tour} />
          {!!s.frequents.length && <>
            <h4 className="fiche-sous-titre">Achète régulièrement</h4>
            <div className="puces-categories">{s.frequents.map((f) => <span key={f.produit} className="puce">{f.produit} · {f.fois} fois</span>)}</div>
          </>}
          <h4 className="fiche-sous-titre">Historique des achats</h4>
          {!ventes ? <p className="discret" aria-busy="true">Chargement…</p> : !ventes.length ? <p className="discret">Aucun achat enregistré à son nom.</p> : (
            <ul className="liste-simple">
              {ventes.map((v) => <li key={v.id}><button type="button" className="ligne-cloture-corps" onClick={() => setRecu(v.id)}>
                <span>Ticket n° {v.numero} · {jour(v.realisee_le)}{v.statut !== 'validee' ? ' · annulée' : ''}{v.montant_credit ? ` · ${fcfa(v.montant_credit)} F à crédit` : ''}</span></button>
                <strong>{fcfa(v.total)} F</strong></li>)}
            </ul>
          )}
          {!!credits.length && <>
            <h4 className="fiche-sous-titre">Crédit : mouvements</h4>
            <ul className="liste-simple">
              {credits.map((m) => <li key={m.id}><span>{jour(m.cree_le)} · {NATURE[m.nature]}{m.mode && m.mode !== 'retour' ? ` (${m.mode})` : ''}</span>
                <strong className={m.nature === 'credit' ? 'rouge' : 'vert'}>{m.nature === 'credit' ? '+' : '-'}{fcfa(m.montant)} F</strong></li>)}
            </ul>
          </>}
        </div>
      )}
      {action === 'rembourser' && s && <Rembourser c={c} lieu={lieu} du={s.solde_credit} fermer={() => setAction(null)} apres={async () => { setAction(null); await charger(); }} />}
      {action === 'plafond' && <Plafond c={c} fermer={() => setAction(null)} apres={async () => { setAction(null); await apres(); await charger(); }} />}
      {action === 'points' && <AjusterPoints c={c} fermer={() => setAction(null)} apres={async () => { setAction(null); await charger(); }} />}
      {recu && <FenetreRecu venteId={recu} fermer={() => setRecu(null)} />}
    </Fenetre>
  );
}

function Rembourser({ c, lieu, du, fermer, apres }: { c: Client; lieu: Lieu; du: number; fermer: () => void; apres: () => Promise<void> }) {
  const [montant, setMontant] = useState(String(du));
  const [mode, setMode] = useState<'especes' | 'tmoney' | 'flooz' | 'carte'>('especes');
  const [ref, setRef] = useState('');
  const [erreur, setErreur] = useState('');
  async function go() {
    setErreur('');
    const m = lireMontant(montant);
    if (m <= 0 || m > du) return setErreur(`Le montant va de 1 à ${fcfa(du)} FCFA.`);
    const r = await executerOuGarder({ nature: 'remboursement', lieu, libelle: `${nomClient(c)} : ${fcfa(m)} F`,
      args: { client: c.id, boutique: lieu.id, montant: m, mode, reference: ref || null } });
    const error = r.erreur ? { message: r.erreur } : null;
    if (r.enAttente) { setErreur('Sans réseau : le remboursement est gardé sur cet appareil et partira tout seul au retour du réseau.'); return; }
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre="Remboursement de crédit" sousTitre={`${nomClient(c)} doit ${fcfa(du)} FCFA`} icone="argent" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button><button className="bouton bouton-principal" onClick={go}>Encaisser</button></>}>
      <div className="formulaire">
        <label className="champ"><span>Montant (FCFA)</span><input inputMode="numeric" value={montant} onChange={(e) => setMontant(e.target.value)} autoFocus /></label>
        <div className="segments-mini" role="group" aria-label="Mode de paiement">
          {(['especes', 'tmoney', 'flooz', 'carte'] as const).map((k) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}>{{ especes: 'Espèces', tmoney: 'TMoney', flooz: 'Flooz', carte: 'Carte' }[k]}</button>)}
        </div>
        {mode !== 'especes' && <label className="champ"><span>Référence de la transaction</span><input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={40} /></label>}
        {mode === 'especes' && <p className="discret petit">Les espèces entrent dans la caisse ouverte de {lieu.nom}.</p>}
      </div>
    </Fenetre>
  );
}

function Plafond({ c, fermer, apres }: { c: Client; fermer: () => void; apres: () => Promise<void> }) {
  const [v, setV] = useState(String(c.plafond_credit));
  const [erreur, setErreur] = useState('');
  async function go() {
    const { error } = await supabase.rpc('regler_client', { p_client: c.id, p_plafond: lireMontant(v), p_actif: null });
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre="Plafond de crédit" sousTitre={nomClient(c)} icone="cadenas" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button><button className="bouton bouton-principal" onClick={go}>Enregistrer</button></>}>
      <div className="formulaire">
        <label className="champ"><span>Crédit maximal autorisé (FCFA)</span><input inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} autoFocus /></label>
        <p className="discret petit">0 : ce client ne peut pas acheter à crédit. Au-delà du plafond, la caisse refuse la vente.</p>
      </div>
    </Fenetre>
  );
}

function AjusterPoints({ c, fermer, apres }: { c: Client; fermer: () => void; apres: () => Promise<void> }) {
  const [points, setPoints] = useState('');
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState('');
  async function go() {
    const { error } = await supabase.rpc('ajuster_points', { p_client: c.id, p_points: Math.trunc(Number(points)), p_motif: motif.trim() });
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre="Ajuster les points" sousTitre={nomClient(c)} icone="tendance" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button><button className="bouton bouton-principal" disabled={!Number(points) || motif.trim().length < 3} onClick={go}>Enregistrer</button></>}>
      <div className="formulaire">
        <label className="champ"><span>Points (négatif pour en retirer)</span><input type="number" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} autoFocus /></label>
        <label className="champ"><span>Motif</span><input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={200} placeholder="ex. Cadeau d’anniversaire" /></label>
      </div>
    </Fenetre>
  );
}

// ---- Retour d'articles ------------------------------------------------------------------
const MODES_RETOUR = { avoir: 'Avoir (échange)', especes: 'Espèces', tmoney: 'TMoney', flooz: 'Flooz', carte: 'Carte', credit: 'Sur le crédit du client' } as const;
type ModeRetour = keyof typeof MODES_RETOUR;

export function FormRetour({ venteId, ticket, credit, fermer, apres }: { venteId: string; ticket: string; credit: boolean; fermer: () => void; apres: () => Promise<void> }) {
  const [lignes, setLignes] = useState<{ produit_id: string; nom: string; vendu: number; deja: number; prix: number; qte: number; revendable: boolean }[] | null>(null);
  const [motif, setMotif] = useState('');
  const [mode, setMode] = useState<ModeRetour>('avoir');
  const [ref, setRef] = useState('');
  const [erreur, setErreur] = useState('');
  const [resultat, setResultat] = useState<{ numero: number; montant: number } | null>(null);
  useEffect(() => {
    void Promise.all([
      supabase.from('lignes_vente').select('produit_id, quantite, prix_unitaire, remise, produit:produits(nom, variante)').eq('vente_id', venteId),
      supabase.from('retours').select('id, lignes:lignes_retour(produit_id, quantite)').eq('vente_id', venteId),
    ]).then(([l, r]) => {
      const deja: Record<string, number> = {};
      for (const x of (r.data ?? []) as unknown as { lignes: { produit_id: string; quantite: number }[] }[]) for (const y of x.lignes) deja[y.produit_id] = (deja[y.produit_id] ?? 0) + y.quantite;
      setLignes(((l.data ?? []) as unknown as { produit_id: string; quantite: number; prix_unitaire: number; remise: number; produit: { nom: string; variante: string | null } | null }[])
        .map((x) => ({ produit_id: x.produit_id, nom: [x.produit?.nom, x.produit?.variante].filter(Boolean).join(' '), vendu: x.quantite, deja: deja[x.produit_id] ?? 0,
          prix: (x.prix_unitaire * x.quantite - x.remise) / x.quantite, qte: 0, revendable: true })));
    });
  }, [venteId]);
  const choisies = lignes?.filter((l) => l.qte > 0) ?? [];
  const estimation = choisies.reduce((s, l) => s + l.prix * l.qte, 0);
  async function go() {
    setErreur('');
    if (!choisies.length) return setErreur('Indiquez la quantité retournée.');
    if (motif.trim().length < 3) return setErreur('Indiquez le motif du retour.');
    const { data, error } = await supabase.rpc('enregistrer_retour', { p: { vente: venteId, motif: motif.trim(), mode, reference: ref || null,
      lignes: choisies.map((l) => ({ produit_id: l.produit_id, quantite: l.qte, revendable: l.revendable })) } });
    if (error) return setErreur(messageErreur(error));
    setResultat(data as { numero: number; montant: number });
    await apres();
  }
  if (resultat) return (
    <Fenetre titre="Retour enregistré" icone="pointage" fermer={fermer} pied={<button className="bouton bouton-principal" onClick={fermer}>Terminer</button>}>
      <p>Retour n° <strong>{resultat.numero}</strong> : <strong>{fcfa(resultat.montant)} FCFA</strong> {mode === 'avoir' ? 'en avoir.' : 'remboursés.'}</p>
      {mode === 'avoir' && <p className="alerte">Donnez au client le numéro d’avoir <strong>{resultat.numero}</strong> : il le dépense à la caisse (échange immédiat ou plus tard).</p>}
    </Fenetre>
  );
  return (
    <Fenetre titre={`Retour ou échange · ticket ${ticket}`} sousTitre="Articles revendables : retour en stock. Abîmés : exclus du stock vendable." icone="retour" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <span className="discret petit pied-recap">Environ {fcfa(estimation)} FCFA</span>
        <button className="bouton" onClick={fermer}>Annuler</button><button className="bouton bouton-principal" onClick={go}>Enregistrer le retour</button></>}>
      {!lignes ? <p className="discret" aria-busy="true">Chargement…</p> : (
        <div className="formulaire">
          {lignes.map((l, i) => {
            const reste = l.vendu - l.deja;
            return (
              <div key={l.produit_id} className="ligne-retour">
                <span className="pile-serree" style={{ gap: 0 }}><strong>{l.nom}</strong><span className="discret petit">{l.vendu} vendu(s){l.deja ? `, ${l.deja} déjà rendu(s)` : ''} · {fcfa(l.prix)} F l’unité payée</span></span>
                <input type="number" className="champ-quantite" min={0} max={reste} inputMode="numeric" value={l.qte} disabled={!reste} aria-label={'Quantité retournée de ' + l.nom}
                  onChange={(e) => setLignes((ls) => ls!.map((x, k) => (k === i ? { ...x, qte: Math.max(0, Math.min(reste, Math.floor(Number(e.target.value) || 0))) } : x)))} />
                <label className="case"><input type="checkbox" checked={l.revendable} onChange={(e) => setLignes((ls) => ls!.map((x, k) => (k === i ? { ...x, revendable: e.target.checked } : x)))} /> Revendable</label>
              </div>
            );
          })}
          <label className="champ"><span>Motif <span className="requis">*</span></span><input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={200} placeholder="ex. Ne convient pas, produit abîmé" /></label>
          <div className="puces-categories" role="group" aria-label="Remboursement">
            {(Object.keys(MODES_RETOUR) as ModeRetour[]).filter((k) => k !== 'credit' || credit).map((k) =>
              <button key={k} type="button" className="puce-categorie" aria-pressed={mode === k} onClick={() => setMode(k)}>{MODES_RETOUR[k]}</button>)}
          </div>
          {(mode === 'tmoney' || mode === 'flooz' || mode === 'carte') && <label className="champ"><span>Référence du remboursement</span><input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={40} /></label>}
          {mode === 'especes' && <p className="discret petit">Les espèces sortent de la caisse ouverte.</p>}
        </div>
      )}
    </Fenetre>
  );
}

// ---- Liste des retours et avoirs ---------------------------------------------------------
function Retours({ lieu }: { lieu: Lieu }) {
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [liste, setListe] = useState<{ id: string; numero: number; cree_le: string; motif: string; montant: number; mode: ModeRetour; avoir_restant: number;
    vente: { numero: number } | null; auteur: { nom_complet: string } | null; lignes: { quantite: number; revendable: boolean; produit: { nom: string } | null }[] }[] | null>(null);
  useEffect(() => {
    setListe(null);
    void supabase.from('retours').select('id, numero, cree_le, motif, montant, mode, avoir_restant, vente:ventes(numero), auteur:profils(nom_complet), lignes:lignes_retour(quantite, revendable, produit:produits(nom))')
      .eq('boutique_id', lieu.id).gte('cree_le', periode.debut.toISOString()).lt('cree_le', periode.fin.toISOString()).order('cree_le', { ascending: false }).limit(300)
      .then(({ data }) => setListe((data ?? []) as unknown as NonNullable<typeof liste>));
  }, [lieu.id, periode]);
  const total = liste?.reduce((s, r) => s + r.montant, 0) ?? 0;
  const avoirs = liste?.filter((r) => r.avoir_restant > 0).reduce((s, r) => s + r.avoir_restant, 0) ?? 0;
  return (
    <section className="pile-serree">
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      <section className="kpis" aria-label="Résumé des retours">
        <div className="kpi"><span className="kpi-titre">Retours</span><span className="kpi-valeur">{liste?.length ?? '…'}</span></div>
        <div className="kpi"><span className="kpi-titre">Montant rendu</span><span className="kpi-valeur">{fcfa(total)} F</span></div>
        <div className="kpi"><span className="kpi-titre">Avoirs à utiliser</span><span className="kpi-valeur">{fcfa(avoirs)} F</span></div>
      </section>
      <p className="discret petit">Pour enregistrer un retour : volet Facturation, ouvrez la vente, puis « Retour ou échange ».</p>
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !liste.length ? <div className="vide"><p>Aucun retour sur cette période.</p></div> : (
        <ul className="liste">
          {liste.map((r) => (
            <li key={r.id} className="ligne">
              <div className="ligne-principal">
                <span className="ligne-titre">Retour n° {r.numero} · ticket {r.vente?.numero}{r.avoir_restant > 0 && <span className="puce puce-ok">Avoir : {fcfa(r.avoir_restant)} F</span>}</span>
                <span className="discret petit">{[jour(r.cree_le), MODES_RETOUR[r.mode], r.motif, r.auteur?.nom_complet,
                  r.lignes.map((l) => `${l.quantite} ${l.produit?.nom ?? ''}${l.revendable ? '' : ' (abîmé)'}`).join(', ')].filter(Boolean).join(' · ')}</span>
              </div>
              <strong>{fcfa(r.montant)} F</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
