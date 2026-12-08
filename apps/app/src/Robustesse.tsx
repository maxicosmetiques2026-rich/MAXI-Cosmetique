import { useEffect, useRef, useState } from 'react';
import { Fenetre } from './Fenetre';
import { NATURE_OPERATION, reessayer, reessayerOperation, retirerDeFile, retirerOperation, useFileVentes } from './fileVentes';
import { Icone } from './Icone';
import { telecharger } from './pdf';
import { useSession } from './session';
import { CLE_DECALAGE, messageErreur, supabase } from './supabase';
import { confirmer } from './Confirmation';

// Robustesse : droits par compte, déconnexion après inactivité, sauvegarde et
// restauration, file des ventes faites hors connexion.

export const DROITS: { cle: string; titre: string; aide: string }[] = [
  { cle: 'remises', titre: 'Faire des remises', aide: 'Remise d’article ou de panier à la caisse.' },
  { cle: 'annulations', titre: 'Annuler une vente', aide: '' },
  { cle: 'retours', titre: 'Enregistrer un retour', aide: 'Retours, échanges, avoirs.' },
  { cle: 'modification_prix', titre: 'Modifier les prix', aide: 'Prix de vente du catalogue et des boutiques.' },
  { cle: 'ajout_produits', titre: 'Ajouter des produits', aide: '' },
  { cle: 'entrees_stock', titre: 'Faire des entrées de stock', aide: 'Réceptions de marchandises.' },
  { cle: 'inventaires', titre: 'Faire des inventaires', aide: 'Lancer et valider.' },
  { cle: 'consultation_stock', titre: 'Consulter le stock', aide: 'Volet Stock, lots, historique des mouvements.' },
  { cle: 'stocks_autres_lieux', titre: 'Voir le stock des autres lieux', aide: 'Recherche de disponibilité et stock des autres boutiques et magasins.' },
  { cle: 'cloture_caisse', titre: 'Clôturer la caisse', aide: '' },
  { cle: 'depenses', titre: 'Accéder aux dépenses', aide: 'Voir et saisir des dépenses.' },
  { cle: 'rapports', titre: 'Consulter les rapports', aide: '' },
  { cle: 'benefices', titre: 'Voir les bénéfices', aide: 'Marges et bénéfices dans les rapports et le tableau de bord.' },
  { cle: 'exports', titre: 'Exporter', aide: 'PDF, Excel, CSV.' },
  { cle: 'pertes_valider', titre: 'Valider les pertes', aide: 'Le stock ne baisse qu’à la validation.' },
  { cle: 'ventes_credit', titre: 'Vendre à crédit', aide: 'Sans ce droit, la caisse refuse toute vente à crédit.' },
  { cle: 'vente_sous_minimum', titre: 'Vendre sous le prix minimal', aide: 'Réservé à la gérante ; la direction est avertie de chaque vente.' },
  { cle: 'transfert_consulter', titre: 'Consulter les transferts', aide: '' },
  { cle: 'transfert_creer', titre: 'Créer des demandes de transfert', aide: '' },
  { cle: 'transfert_valider', titre: 'Valider ou refuser les transferts', aide: '' },
  { cle: 'transfert_preparer', titre: 'Préparer les transferts', aide: '' },
  { cle: 'transfert_expedier', titre: 'Expédier les transferts', aide: 'Y compris les sorties de magasin.' },
  { cle: 'transfert_recevoir', titre: 'Réceptionner les transferts', aide: '' },
  { cle: 'transfert_ecarts', titre: 'Régler les écarts de transfert', aide: '' },
  { cle: 'transfert_annuler', titre: 'Annuler un transfert', aide: '' },
];

// ---- Mes droits retirés ---------------------------------------------------------------
// L'ensemble contient « droit » (retiré partout) et « droit@lieu » (retiré dans ce lieu).
let cacheDroits: { compte: string; promesse: Promise<Set<string>> } | null = null;
export function oublierDroits() { cacheDroits = null; cacheModules = null; }
// ---- Mes modules retirés (par la Directrice, compte par compte) -----------------------------
let cacheModules: { compte: string; promesse: Promise<Set<string>> } | null = null;
export function useModulesRetires() {
  const { profil } = useSession();
  const [retires, setRetires] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!profil) return;
    if (cacheModules?.compte !== profil.id) {
      cacheModules = { compte: profil.id, promesse: Promise.resolve(supabase.from('modules_retires').select('module').eq('profil_id', profil.id))
        .then(({ data }) => new Set(((data ?? []) as { module: string }[]).map((x) => x.module))) };
    }
    void cacheModules.promesse.then(setRetires);
  }, [profil]);
  return retires;
}
const lireRetraits = (data: unknown) => new Set(((data ?? []) as { droit: string; boutique_id: string | null }[])
  .map((x) => (x.boutique_id ? `${x.droit}@${x.boutique_id}` : x.droit)));
export function useDroitsRetires() {
  const { profil } = useSession();
  const [retires, setRetires] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!profil) return;
    if (cacheDroits?.compte !== profil.id) {
      cacheDroits = { compte: profil.id, promesse: Promise.resolve(supabase.from('droits_retires').select('droit, boutique_id').eq('profil_id', profil.id))
        .then(({ data }) => lireRetraits(data)) };
    }
    void cacheDroits.promesse.then(setRetires);
  }, [profil]);
  return retires;
}
/** Le droit est-il retiré (partout, ou dans ce lieu) ? */
export const estRetire = (retires: Set<string>, droit: string, lieu?: string | null) => retires.has(droit) || (!!lieu && retires.has(`${droit}@${lieu}`));
/** Volet d'une boutique fermé par un droit retiré. */
export const DROIT_DU_VOLET: Record<string, string> = { '/stock': 'consultation_stock', '/depenses': 'depenses', '/rapports': 'rapports' };

// ---- Réglage des droits d'un compte (Directrice) ----------------------------------------------
export function DroitsCompte({ profilId, nom }: { profilId: string; nom: string }) {
  const [retires, setRetires] = useState<Set<string> | null>(null);
  const [lieux, setLieux] = useState<{ id: string; nom: string }[]>([]);
  const [portee, setPortee] = useState('');
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState('');
  useEffect(() => {
    void supabase.from('droits_retires').select('droit, boutique_id').eq('profil_id', profilId).then(({ data }) => setRetires(lireRetraits(data)));
    void (async () => {
      const { data } = await supabase.from('affectations').select('boutique_id, boutique:boutiques(nom)').eq('profil_id', profilId);
      setLieux(((data ?? []) as unknown as { boutique_id: string; boutique: { nom: string } | null }[]).map((a) => ({ id: a.boutique_id, nom: a.boutique?.nom ?? 'Lieu' })));
    })();
  }, [profilId]);
  async function basculer(cle: string) {
    if (!retires) return;
    const ici = portee ? `${cle}@${portee}` : cle;
    const autoriser = retires.has(ici);
    setOccupe(cle); setErreur('');
    const { error } = await supabase.rpc('definir_droit', { p_profil: profilId, p_droit: cle, p_autorise: autoriser, p_boutique: portee || null });
    setOccupe('');
    if (error) return setErreur(messageErreur(error));
    const n = new Set(retires);
    if (!portee) [...n].filter((x) => x === cle || x.startsWith(cle + '@')).forEach((x) => n.delete(x));
    if (autoriser) n.delete(ici); else n.add(ici);
    setRetires(n);
  }
  const nomLieu = (id: string) => lieux.find((l) => l.id === id)?.nom ?? 'un lieu';
  return (
    <section className="pile-serree">
      <h3>Droits</h3>
      <p className="discret petit">Le rôle de {nom} donne ses droits. Vous pouvez en retirer certains à ce compte, partout ou dans un seul lieu ; la base les refuse alors, quel que soit l’appareil.</p>
      {lieux.length > 0 && (
        <div className="puces-filtre" role="group" aria-label="Portée des droits">
          <button type="button" className="puce puce-filtre" aria-pressed={portee === ''} onClick={() => setPortee('')}>Partout</button>
          {lieux.map((l) => <button key={l.id} type="button" className="puce puce-filtre" aria-pressed={portee === l.id} onClick={() => setPortee(l.id)}>{l.nom}</button>)}
        </div>
      )}
      {!retires ? <p className="discret" aria-busy="true">Chargement…</p> : (
        <ul className="liste-droits">
          {DROITS.map((d) => {
            const partout = retires.has(d.cle);
            const actif = portee ? !partout && !retires.has(`${d.cle}@${portee}`) : !partout;
            const ailleurs = !portee && !partout ? [...retires].filter((x) => x.startsWith(d.cle + '@')).map((x) => nomLieu(x.split('@')[1])) : [];
            const aide = portee && partout ? 'Retiré partout : rétablissez-le dans « Partout ».'
              : ailleurs.length ? `Retiré à : ${ailleurs.join(', ')}.` : d.aide;
            return (
              <li key={d.cle}>
                <span className="pile-serree" style={{ gap: 0 }}><strong>{d.titre}</strong>{aide && <small className={ailleurs.length || (portee && partout) ? 'texte-alerte' : 'discret'}>{aide}</small>}</span>
                <button type="button" role="switch" aria-checked={actif} className={'interrupteur' + (actif ? ' interrupteur-actif' : '')}
                  disabled={occupe === d.cle || (!!portee && partout)}
                  onClick={() => void basculer(d.cle)} aria-label={`${d.titre}${portee ? ' à ' + nomLieu(portee) : ' partout'} : ${actif ? 'autorisé' : 'retiré'}`}>
                  <span className="interrupteur-curseur" /><span className="interrupteur-texte">{actif ? 'Autorisé' : 'Retiré'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
    </section>
  );
}

// ---- Heure du téléphone fausse --------------------------------------------------------
// Le décalage est mesuré à chaque nouveau jeton (cf. recalerSession dans supabase.ts). Une heure fausse ne bloque plus la
// connexion, mais elle date mal les ventes et les mouvements : on demande de la corriger.
export function BandeauHorloge() {
  const { session } = useSession();
  const [ecart, setEcart] = useState(0);
  useEffect(() => {
    const lire = () => { try { setEcart(Number(localStorage.getItem(CLE_DECALAGE) ?? 0) || 0); } catch { /* stockage refusé */ } };
    lire();
    const t = setInterval(lire, 60000);
    return () => clearInterval(t);
  }, [session]);
  if (!session || Math.abs(ecart) < 300) return null;
  const minutes = Math.round(Math.abs(ecart) / 60);
  const duree = minutes >= 90 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
  return (
    <div className="bandeau-horloge" role="alert">
      <Icone nom="alerte" taille={18} />
      <span>L'heure de ce téléphone est {ecart > 0 ? 'en avance' : 'en retard'} d'environ {duree}. Réglez-la sur « automatique » (Réglages › Général › Date et heure) : sinon les ventes seront mal datées.</span>
    </div>
  );
}

// ---- Déconnexion après inactivité -------------------------------------------------------
export function SurveillanceInactivite() {
  const { session, deconnecter } = useSession();
  const [minutes, setMinutes] = useState(0);
  const [avertir, setAvertir] = useState(false);
  const derniere = useRef(Date.now());
  useEffect(() => {
    if (!session) return;
    void supabase.from('parametres').select('valeur').eq('cle', 'deconnexion_inactivite_min').maybeSingle()
      .then(({ data }) => setMinutes(Number(data?.valeur ?? 0)));
  }, [session]);
  useEffect(() => {
    if (!session || !minutes) return;
    const activite = () => { derniere.current = Date.now(); setAvertir(false); };
    const evts = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    evts.forEach((e) => addEventListener(e, activite, { passive: true }));
    const t = setInterval(() => {
      const inactif = (Date.now() - derniere.current) / 60000;
      if (inactif >= minutes) { clearInterval(t); void deconnecter(); }
      else if (inactif >= minutes - 1) setAvertir(true);
    }, 10000);
    return () => { evts.forEach((e) => removeEventListener(e, activite)); clearInterval(t); };
  }, [session, minutes, deconnecter]);
  if (!avertir) return null;
  return (
    <div className="bandeau-inactivite" role="alert">
      <Icone nom="cadenas" taille={18} /> Sans activité, vous serez déconnecté dans moins d’une minute.
      <button className="bouton bouton-petit" onClick={() => { derniere.current = Date.now(); setAvertir(false); }}>Rester connecté</button>
    </div>
  );
}

// ---- Ventes en attente d'envoi ----------------------------------------------------------
export function BandeauFileVentes() {
  const { file, operations, enLigne, envoyer } = useFileVentes();
  const [ouvert, setOuvert] = useState(false);
  if (!file.length && !operations.length && enLigne) return null;
  const conflits = [...file, ...operations].filter((v) => v.erreur);
  const nbOps = operations.length;
  return (
    <>
      <button type="button" className={'bandeau-file' + (conflits.length ? ' bandeau-file-conflit' : '')} onClick={() => setOuvert(true)}>
        <Icone nom={enLigne ? 'actualiser' : 'alerte'} taille={16} />
        {!enLigne ? 'Hors connexion' : 'Envoi en cours'}{file.length ? ` · ${file.length} vente${file.length > 1 ? 's' : ''} à envoyer` : ''}
        {nbOps ? ` · ${nbOps} opération${nbOps > 1 ? 's' : ''}` : ''}
        {conflits.length ? ` · ${conflits.length} à vérifier` : ''}
      </button>
      {ouvert && (
        <Fenetre titre="Gardé sur cet appareil" sousTitre={enLigne ? 'Tout part seul ; ce que la base refuse attend votre décision.' : 'Le réseau est coupé : tout partira à son retour.'}
          icone="caisse" fermer={() => setOuvert(false)}
          pied={<>{enLigne && <button className="bouton" onClick={() => void envoyer()}>Envoyer maintenant</button>}<button className="bouton bouton-principal" onClick={() => setOuvert(false)}>Fermer</button></>}>
          {!!operations.length && (
            <ul className="liste-simple">
              {operations.map((o) => (
                <li key={o.id} className={'ligne-attente' + (o.erreur ? ' ligne-conflit' : '')}>
                  <span className="pile-serree" style={{ gap: 0 }}>
                    <strong>{NATURE_OPERATION[o.nature]} · {o.boutique_nom}</strong>
                    <span className="discret petit">{o.libelle} · {new Date(o.creee_le).toLocaleString('fr-FR')}{o.erreur ? ` · refusée : ${o.erreur}` : ' · en attente'}</span>
                  </span>
                  {o.erreur && (
                    <span className="rangee-actions">
                      <button className="bouton bouton-petit" onClick={() => reessayerOperation(o.id)}>Réessayer</button>
                      <button className="outil-rond outil-danger" title="Abandonner cette opération" aria-label="Abandonner cette opération"
                        onClick={() => void confirmer('Abandonner cette opération ? Elle ne sera pas enregistrée.', { bouton: 'Oui, abandonner' }).then((ok) => { if (ok) retirerOperation(o.id); })}><Icone nom="corbeille" taille={16} /></button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!file.length ? (!operations.length && <p className="discret">Tout est envoyé.</p>) : (
            <ul className="liste-simple">
              {file.map((v) => (
                <li key={v.id} className={'ligne-attente' + (v.erreur ? ' ligne-conflit' : '')}>
                  <span className="pile-serree" style={{ gap: 0 }}>
                    <strong>{v.boutique_nom} · {new Intl.NumberFormat('fr-FR').format(v.total)} F</strong>
                    <span className="discret petit">{new Date(v.creee_le).toLocaleString('fr-FR')}{v.erreur ? ` · refusée : ${v.erreur}` : ' · en attente'}</span>
                  </span>
                  {v.erreur && (
                    <span className="rangee-actions">
                      <button className="bouton bouton-petit" onClick={() => reessayer(v.id)}>Réessayer</button>
                      <button className="outil-rond outil-danger" title="Abandonner cette vente" aria-label="Abandonner cette vente"
                        onClick={() => void confirmer('Abandonner cette vente ? Elle ne sera pas enregistrée.', { bouton: 'Oui, abandonner' }).then((ok) => { if (ok) retirerDeFile(v.id); })}><Icone nom="corbeille" taille={16} /></button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Fenetre>
      )}
    </>
  );
}

// ---- Sauvegarde et restauration (Paramètres, Directrice) ---------------------------------------
interface Verif { valide: boolean; avec_empreinte?: boolean; cree_le?: string; comptes?: Record<string, number>; raison?: string | null }
const NOMS: Record<string, string> = { produits: 'produits', ventes: 'ventes', clients: 'clients', mouvements_stock: 'mouvements de stock', boutiques: 'lieux', receptions: 'réceptions',
  comptes_tresorerie: 'comptes de trésorerie', mouvements_tresorerie: 'mouvements de trésorerie', factures: 'factures', depenses: 'dépenses', budgets: 'budgets',
  employes: 'employés', presences: 'présences', conges: 'congés', avances: 'avances', bulletins: 'bulletins de paie',
  routes_transfert: 'routes de transfert', etapes_transfert: 'étapes de transfert', droits_retires: 'droits retirés', pertes: 'pertes' };

// ---- Réinitialisation de boutiques et de magasins --------------------------
const PARTIES_REINIT: { cle: string; titre: string; detail: string; icone: string }[] = [
  { cle: 'ventes', titre: 'Ventes et caisse', detail: 'Ventes, tickets, caisse, clôtures, retours, crédits clients, commandes en ligne', icone: 'caisse' },
  { cle: 'stock', titre: 'Stock', detail: 'Quantités remises à zéro, lots, mouvements, arrivages, pertes, inventaires', icone: 'stock' },
  { cle: 'transferts', titre: 'Transferts', detail: 'Transferts partis de ces lieux ou arrivés dans ces lieux', icone: 'transferts' },
  { cle: 'depenses', titre: 'Dépenses', detail: 'Dépenses, factures fournisseurs, budgets, mouvements des comptes de ces lieux', icone: 'facture' },
];
const NOMS_APERCU: Record<string, string> = { ventes: 'ventes', sessions_caisse: 'journées de caisse', retours: 'retours', commandes_en_ligne: 'commandes en ligne',
  produits_en_stock: 'produits en stock', mouvements_stock: 'mouvements de stock', receptions: 'arrivages', pertes: 'pertes', inventaires: 'inventaires',
  transferts: 'transferts', depenses: 'dépenses', factures: 'factures', stocks: 'lignes de stock' };

function ReinitialiserLieux({ fermer, fait }: { fermer: () => void; fait: (texte: string) => void }) {
  type Lieu = { id: string; nom: string; enseigne_id: string | null; magasin_general: boolean };
  const [lieux, setLieux] = useState<Lieu[] | null>(null);
  const [enseignes, setEnseignes] = useState<Record<string, string>>({});
  const [choisis, setChoisis] = useState<Set<string>>(new Set());
  const [parties, setParties] = useState<Set<string>>(new Set());
  const [apercu, setApercu] = useState<Record<string, number> | null>(null);
  const [mot, setMot] = useState('');
  const [encours, setEncours] = useState(false);
  const [erreur, setErreur] = useState('');
  useEffect(() => {
    void Promise.all([
      supabase.from('boutiques').select('id, nom, enseigne_id, magasin_general').order('nom'),
      supabase.from('enseignes').select('id, nom'),
    ]).then(([b, e]) => {
      setLieux((b.data ?? []) as Lieu[]);
      setEnseignes(Object.fromEntries(((e.data ?? []) as { id: string; nom: string }[]).map((x) => [x.id, x.nom])));
    });
  }, []);
  useEffect(() => {
    setApercu(null); setMot('');
    if (!choisis.size || !parties.size) return;
    let actif = true;
    void supabase.rpc('apercu_reinitialisation', { p_lieux: [...choisis], p_parties: [...parties] })
      .then(({ data }) => { if (actif) setApercu((data ?? {}) as Record<string, number>); });
    return () => { actif = false; };
  }, [choisis, parties]);
  const basculer = (set: Set<string>, maj: (s: Set<string>) => void, v: string) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); maj(n); };
  const boutiques = (lieux ?? []).filter((l) => !l.magasin_general);
  const magasins = (lieux ?? []).filter((l) => l.magasin_general);
  const groupes = [...new Set(boutiques.map((b) => b.enseigne_id ?? ''))];
  const pret = choisis.size > 0 && parties.size > 0 && mot.trim().toUpperCase() === 'REINITIALISER' && !encours;
  const nomsChoisis = (lieux ?? []).filter((l) => choisis.has(l.id)).map((l) => l.nom);
  async function lancer() {
    setErreur(''); setEncours(true);
    const { data, error } = await supabase.rpc('reinitialiser_lieux', { p_lieux: [...choisis], p_parties: [...parties], p_confirmation: 'REINITIALISER' });
    setEncours(false);
    if (error) return setErreur(messageErreur(error));
    const r = data as Record<string, number>;
    const eff = Object.entries(r).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${NOMS_APERCU[k] ?? k.replace(/_/g, ' ')}`);
    fait(`Réinitialisation faite pour ${nomsChoisis.join(', ')}${eff.length ? ` : ${eff.join(', ')} effacés` : ' (il n’y avait rien à effacer)'}. Une copie de la base a été faite juste avant.`);
  }
  const puce = (l: Lieu, icone: string) => (
    <button key={l.id} type="button" className={'creation-lieu' + (choisis.has(l.id) ? ' actif' : '')} aria-pressed={choisis.has(l.id)}
      onClick={() => basculer(choisis, setChoisis, l.id)}>
      <Icone nom={(choisis.has(l.id) ? 'pointage' : icone) as never} taille={15} /> {l.nom}
    </button>
  );
  return (
    <Fenetre titre="Réinitialiser" sousTitre="Remettre à zéro des boutiques ou des magasins" icone="corbeille" fermer={fermer} large
      pied={<>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
        <button type="button" className="bouton bouton-danger" disabled={!pret} onClick={() => void lancer()}>
          <Icone nom="corbeille" taille={16} /> {encours ? 'Réinitialisation…' : 'Réinitialiser'}
        </button>
      </>}>
      <div className="reinit">
        <section className="creation-bloc" aria-label="Lieux">
          <span className="creation-bloc-titre"><Icone nom="boutiques" taille={17} /> 1. Quels lieux ?
            <small className="discret">{choisis.size ? `${choisis.size} choisi${choisis.size > 1 ? 's' : ''}` : 'touchez pour choisir'}</small></span>
          {!lieux ? <p className="discret" aria-busy="true">Chargement…</p> : <>
            {groupes.map((g) => (
              <div key={g} className="creation-lieux">
                <span className="creation-lieux-groupe">{enseignes[g] ?? 'Boutiques'}</span>
                {boutiques.filter((b) => (b.enseigne_id ?? '') === g).map((b) => puce(b, 'boutiques'))}
              </div>
            ))}
            {!!magasins.length && (
              <div className="creation-lieux">
                <span className="creation-lieux-groupe">Magasins</span>
                {magasins.map((m) => puce(m, 'entrepot'))}
              </div>
            )}
          </>}
        </section>

        <section className="creation-bloc" aria-label="Ce qu’il faut réinitialiser">
          <span className="creation-bloc-titre"><Icone nom="corbeille" taille={17} /> 2. Que faut-il effacer ?</span>
          <div className="reinit-parties">
            {PARTIES_REINIT.map((p) => (
              <button key={p.cle} type="button" className={'reinit-partie' + (parties.has(p.cle) ? ' actif' : '')} aria-pressed={parties.has(p.cle)}
                onClick={() => basculer(parties, setParties, p.cle)}>
                <span className="reinit-partie-icone"><Icone nom={(parties.has(p.cle) ? 'pointage' : p.icone) as never} taille={18} /></span>
                <span className="reinit-partie-texte"><strong>{p.titre}</strong><small>{p.detail}</small></span>
              </button>
            ))}
          </div>
          <small className="discret">Jamais effacés : produits, prix, clients, comptes utilisateurs, paramètres.</small>
        </section>

        {choisis.size > 0 && parties.size > 0 && (
          <section className="reinit-confirmation" aria-label="Confirmation">
            <p className="reinit-apercu">
              <Icone nom="alerte" taille={18} />
              <span>
                <strong>Sera effacé dans {nomsChoisis.join(', ')} :</strong>{' '}
                {!apercu ? 'calcul…' : Object.entries(apercu).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${NOMS_APERCU[k] ?? k}`).join(' · ') || 'rien pour l’instant (déjà vide).'}
              </span>
            </p>
            <p className="discret petit">Une copie complète de la base est faite juste avant (visible dans « Copies automatiques ») : en cas d’erreur, on peut la restaurer.</p>
            <label className="champ">
              <span>Pour confirmer, tapez <strong>REINITIALISER</strong></span>
              <input value={mot} onChange={(e) => setMot(e.target.value)} placeholder="REINITIALISER" autoComplete="off" spellCheck={false} />
            </label>
          </section>
        )}
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </div>
    </Fenetre>
  );
}

export function SectionSauvegarde() {
  const [auto, setAuto] = useState<{ id: number; cree_le: string; taille: number; empreinte: string; comptes: Record<string, number> }[] | null>(null);
  const [histo, setHisto] = useState<{ id: number; action: string; cree_le: string; acteur_id: string | null }[]>([]);
  const [etat, setEtat] = useState('');
  const [erreur, setErreur] = useState('');
  const [fichier, setFichier] = useState<{ doc: unknown; verif: Verif; nom: string } | null>(null);
  const [confirmer, setConfirmer] = useState(false);
  const [reinit, setReinit] = useState(false);
  const direction = useSession().profil?.role === 'super_admin';
  const charger = async () => {
    const [a, j] = await Promise.all([
      supabase.from('sauvegardes_auto').select('id, cree_le, taille, empreinte, comptes').order('cree_le', { ascending: false }),
      supabase.from('journal').select('id, action, cree_le, acteur_id').eq('table_nom', 'sauvegarde').order('cree_le', { ascending: false }).limit(20),
    ]);
    setAuto((a.data ?? []) as NonNullable<typeof auto>); setHisto((j.data ?? []) as typeof histo);
  };
  useEffect(() => { void charger(); }, []);
  const nomFichier = (d: string) => `sauvegarde-maxi-${d.slice(0, 16).replace(/[:T]/g, '-')}.json`;
  async function exporter() {
    setErreur(''); setEtat('Préparation de la sauvegarde…');
    const { data, error } = await supabase.rpc('exporter_sauvegarde');
    if (error) { setEtat(''); return setErreur(messageErreur(error)); }
    telecharger(new Blob([JSON.stringify(data)], { type: 'application/json' }), nomFichier(new Date().toISOString()));
    setEtat('Sauvegarde téléchargée. Gardez-la en lieu sûr (clé USB, Drive).'); await charger();
  }
  async function maintenant() {
    setErreur(''); setEtat('Sauvegarde en cours…');
    const { error } = await supabase.rpc('sauvegarder_maintenant');
    setEtat(error ? '' : 'Copie enregistrée dans la base.'); if (error) setErreur(messageErreur(error));
    await charger();
  }
  async function telechargerAuto(id: number, cree: string) {
    const { data } = await supabase.from('sauvegardes_auto').select('doc').eq('id', id).single();
    if (data) telecharger(new Blob([JSON.stringify((data as { doc: unknown }).doc)], { type: 'application/json' }), nomFichier(cree));
  }
  async function choisir(f: File | undefined) {
    setErreur(''); setFichier(null); setConfirmer(false);
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) return setErreur('Fichier trop volumineux (50 Mo au plus).');
    let doc: unknown;
    try { doc = JSON.parse(await f.text()); } catch { return setErreur('Ce fichier n’est pas lisible : ce n’est pas une sauvegarde MAXI.'); }
    const { data, error } = await supabase.rpc('verifier_sauvegarde', { p_doc: doc });
    if (error) return setErreur(messageErreur(error));
    setFichier({ doc, verif: data as Verif, nom: f.name });
  }
  async function restaurer() {
    if (!fichier) return;
    setErreur(''); setEtat('Restauration en cours…');
    const { data, error } = await supabase.rpc('restaurer_sauvegarde', { p_doc: fichier.doc });
    if (error) { setEtat(''); return setErreur(messageErreur(error)); }
    const b = data as Record<string, number>;
    const remis = Object.entries(b).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${NOMS[k] ?? k.replace(/_/g, ' ')}`);
    setEtat(remis.length ? `Restauration faite : ${remis.join(', ')} remis en place.` : 'Rien à remettre : la base contient déjà tout le contenu de cette sauvegarde.');
    setFichier(null); setConfirmer(false); await charger();
  }
  return (
    <section className="pile-serree">
      <h2 className="titre-section">Sauvegarde et restauration</h2>
      <p className="discret petit">Une copie complète est faite chaque nuit à 2 h ; les 7 dernières sont gardées. Chaque fichier porte une empreinte : un fichier modifié ou abîmé est refusé à la restauration. Une restauration n’écrase jamais rien : elle remet seulement ce qui manque.</p>
      <div className="sauvegarde-actions">
        <button type="button" className="sauvegarde-action sauvegarde-action-principale" onClick={() => void exporter()}>
          <span className="sauvegarde-action-icone"><Icone nom="telecharger" taille={22} /></span>
          <span className="sauvegarde-action-texte"><strong>Télécharger une sauvegarde</strong><small>Un fichier sur cet ordinateur, à garder sur une clé USB ou un Drive</small></span>
        </button>
        <button type="button" className="sauvegarde-action" onClick={() => void maintenant()}>
          <span className="sauvegarde-action-icone"><Icone nom="actualiser" taille={22} /></span>
          <span className="sauvegarde-action-texte"><strong>Copie dans la base maintenant</strong><small>Sans attendre la copie de 2 h, par exemple avant un inventaire</small></span>
        </button>
        <label className="sauvegarde-action">
          <span className="sauvegarde-action-icone"><Icone nom="historique" taille={22} /></span>
          <span className="sauvegarde-action-texte"><strong>Restaurer un fichier…</strong><small>Remet seulement ce qui manque, n’écrase jamais rien</small></span>
          <input type="file" accept="application/json,.json" hidden onChange={(e) => { void choisir(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {direction && (
          <button type="button" className="sauvegarde-action sauvegarde-action-danger" onClick={() => setReinit(true)}>
            <span className="sauvegarde-action-icone"><Icone nom="corbeille" taille={22} /></span>
            <span className="sauvegarde-action-texte"><strong>Réinitialiser…</strong><small>Remettre à zéro des boutiques ou des magasins choisis</small></span>
          </button>
        )}
      </div>
      {reinit && <ReinitialiserLieux fermer={() => setReinit(false)} fait={(t) => { setReinit(false); setErreur(''); setEtat(t); void charger(); }} />}
      {etat && <p className="alerte alerte-succes" role="status">{etat}</p>}
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {fichier && (
        <div className={'carte-verif ' + (fichier.verif.valide ? 'verif-ok' : 'verif-ko')}>
          <strong>{fichier.verif.valide ? 'Fichier intact' : 'Fichier refusé'}</strong>
          <span className="petit">{fichier.nom}{fichier.verif.cree_le ? ` · du ${new Date(fichier.verif.cree_le).toLocaleString('fr-FR')}` : ''}{fichier.verif.valide && !fichier.verif.avec_empreinte ? ' · ancienne sauvegarde sans empreinte' : ''}</span>
          {fichier.verif.raison && <span className="petit">{fichier.verif.raison}</span>}
          {fichier.verif.comptes && <span className="discret petit">{['produits', 'ventes', 'clients', 'mouvements_stock', 'depenses', 'employes'].filter((k) => k in (fichier.verif.comptes ?? {})).map((k) => `${fichier.verif.comptes?.[k] ?? 0} ${NOMS[k]}`).join(' · ')}</span>}
          {fichier.verif.valide && (confirmer ? (
            <span className="confirmation-ligne">
              <span className="petit">Restaurer ? Seules les données absentes de la base seront remises.</span>
              <button className="bouton bouton-principal bouton-petit" onClick={() => void restaurer()}>Oui, restaurer</button>
              <button className="bouton bouton-petit" onClick={() => setConfirmer(false)}>Non</button>
            </span>
          ) : <button className="bouton bouton-petit" onClick={() => setConfirmer(true)}>Restaurer ce fichier</button>)}
        </div>
      )}
      <h3 className="fiche-sous-titre">Copies automatiques</h3>
      {!auto ? <p className="discret" aria-busy="true">Chargement…</p> : !auto.length ? <p className="discret petit">La première copie sera faite cette nuit à 2 h.</p> : (
        <ul className="liste-simple">
          {auto.map((a) => <li key={a.id}><span>{new Date(a.cree_le).toLocaleString('fr-FR')} · {(a.taille / 1024).toFixed(0)} Ko · {a.comptes.ventes ?? 0} ventes · empreinte {a.empreinte.slice(0, 8)}</span>
            <button className="bouton bouton-petit" onClick={() => void telechargerAuto(a.id, a.cree_le)}>Télécharger</button></li>)}
        </ul>
      )}
      {!!histo.length && <>
        <h3 className="fiche-sous-titre">Historique</h3>
        <ul className="liste-simple">
          {histo.map((h) => <li key={h.id}><span>{new Date(h.cree_le).toLocaleString('fr-FR')}</span><span className="discret">{{ EXPORT: 'Téléchargement', RESTAURATION: 'Restauration', SAUVEGARDE: 'Copie automatique', REINITIALISATION: 'Réinitialisation' }[h.action] ?? h.action}</span></li>)}
        </ul>
      </>}
    </section>
  );
}
