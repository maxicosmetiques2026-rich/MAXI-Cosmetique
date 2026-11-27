import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import { useLieux } from '../lieux';
import { aujourdhui, dateCourte, EnteteModule, fcfa, Kpi, libelleMois, lireMontant, moisCourant, OngletsModule, Statut, TEINTES } from '../Module';
import type { CSSProperties } from 'react';
import { naviguer, ONGLETS_DEPENSES, ongletDe } from '../navigation';
import { messageErreur, supabase } from '../supabase';
import type { Lieu as Boutique } from '../lieux';
import { useSession } from '../session';
import { DettesParFournisseur, STATUT_DETTE, type Dette } from './Dettes';
import { useFournisseurs } from './StockPlus';

// E-DÉPENSES : le centre de contrôle financier du groupe (modèle La Termitière, adapté à MAXI).
// La Directrice voit tout, approuve et paie ; une gérante demande et suit les dépenses de ses boutiques.

export const CATEGORIES = [
  { id: 'marchandises', libelle: 'Achats de marchandises' }, { id: 'salaires', libelle: 'Salaires' },
  { id: 'loyer', libelle: 'Loyer' }, { id: 'electricite', libelle: 'Électricité' }, { id: 'eau', libelle: 'Eau' },
  { id: 'transport', libelle: 'Transport et livraison' }, { id: 'carburant', libelle: 'Carburant' },
  { id: 'fournitures', libelle: 'Fournitures' }, { id: 'emballages', libelle: 'Emballages' },
  { id: 'entretien', libelle: 'Entretien et réparations' }, { id: 'communication', libelle: 'Téléphone et internet' },
  { id: 'publicite', libelle: 'Publicité' }, { id: 'impots', libelle: 'Impôts et taxes' },
  { id: 'bancaire', libelle: 'Frais bancaires' }, { id: 'restauration', libelle: 'Restauration' }, { id: 'autre', libelle: 'Autre' },
];
export const libelleCategorie = (id: string) => CATEGORIES.find((c) => c.id === id)?.libelle ?? id;
const MODES = [{ id: 'especes', libelle: 'Espèces' }, { id: 'mobile', libelle: 'Mobile Money' }, { id: 'virement', libelle: 'Virement' }, { id: 'cheque', libelle: 'Chèque' }];
const TYPES_COMPTE: Record<string, string> = { caisse: 'Caisse', banque: 'Banque', mobile: 'Mobile Money' };
const NATURES: Record<string, string> = { depot: 'Dépôt', retrait: 'Retrait', virement: 'Virement', recette: 'Recette', depense: 'Dépense', salaire: 'Salaire', avance: 'Avance', ouverture: 'Ouverture' };

interface Depense {
  id: string; numero: number; boutique_id: string | null; facture_id: string | null; categorie: string; libelle: string;
  beneficiaire: string | null; montant: number; mode: string; date_depense: string; statut: string; compte_id: string | null;
  motif_refus: string | null; note: string | null; cree_le: string;
}
export interface Compte { id: string; nom: string; type: string; boutique_id: string | null; etablissement: string | null; reference: string | null; actif: boolean; solde: number }
interface Facture { id: string; fournisseur: string; numero: string | null; objet: string | null; boutique_id: string | null; categorie: string; montant: number; date_facture: string; echeance: string | null; annulee: boolean; paye: number; reste: number }

/** Comptes de trésorerie avec leur solde (Directrice seulement). */
export function useComptes(directrice: boolean) {
  const [comptes, setComptes] = useState<Compte[]>([]);
  const charger = useCallback(async () => {
    if (!directrice) return;
    const { data } = await supabase.rpc('comptes_soldes');
    setComptes((data as Compte[]) ?? []);
  }, [directrice]);
  useEffect(() => { void charger(); }, [charger]);
  return { comptes, recharger: charger };
}

/** Choix d'un compte de trésorerie, avec son solde. */
export function ChoixCompte({ comptes, valeur, changer, libelle = 'Payer depuis', facultatif }: {
  comptes: Compte[]; valeur: string; changer: (v: string) => void; libelle?: string; facultatif?: string;
}) {
  return (
    <label className="champ"><span>{libelle}</span>
      <select value={valeur} onChange={(e) => changer(e.target.value)}>
        {facultatif !== undefined && <option value="">{facultatif}</option>}
        {comptes.filter((c) => c.actif).map((c) => <option key={c.id} value={c.id}>{c.nom} ({TYPES_COMPTE[c.type]}) : {fcfa(c.solde)} F</option>)}
      </select>
    </label>
  );
}

export function EDepenses({ chemin }: { chemin: string }) {
  const { profil } = useSession();
  const directrice = profil?.role === 'super_admin';
  const onglet = ongletDe(ONGLETS_DEPENSES, chemin, directrice);
  const lieux = useLieux();
  const nomLieu = useCallback((id: string | null) => (id ? lieux?.find((l) => l.id === id)?.nom ?? 'Boutique' : 'Groupe'), [lieux]);
  const { comptes, recharger } = useComptes(directrice);
  const [bref, setBref] = useState({ attente: 0, factures: 0 });
  useEffect(() => {
    (async () => {
      const [d, f] = await Promise.all([
        supabase.from('depenses').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
        supabase.rpc('factures_suivi'),
      ]);
      setBref({ attente: d.count ?? 0, factures: ((f.data as Facture[]) ?? []).filter((x) => !x.annulee && Number(x.reste) > 0).reduce((t, x) => t + Number(x.reste), 0) });
    })();
  }, [chemin]);
  const tresorerie = comptes.filter((c) => c.actif).reduce((t, c) => t + Number(c.solde), 0);
  return (
    <div className="pile module" style={{ '--teinte': TEINTES.depenses } as CSSProperties}>
      <EnteteModule teinte={TEINTES.depenses} icone="argent"
        description={directrice ? 'Le centre de contrôle de l’argent du groupe : dépenses, factures, banque, caisses et budgets.' : 'Demandez et suivez les dépenses de vos boutiques.'}
        chiffres={[
          ...(directrice ? [{ libelle: 'Trésorerie', valeur: fcfa(tresorerie) + ' F' }] : []),
          { libelle: 'En attente', valeur: String(bref.attente), alerte: bref.attente > 0 },
          { libelle: 'Factures à régler', valeur: fcfa(bref.factures) + ' F', alerte: bref.factures > 0 },
        ]} />
      <OngletsModule onglets={ONGLETS_DEPENSES} actif={onglet.chemin} directrice={directrice} titre="Volets d’E-Dépenses" />
      {onglet.chemin === '/depenses' && <TableauFinances directrice={directrice} comptes={comptes} />}
      {onglet.chemin === '/depenses/depenses' && <ListeDepenses directrice={directrice} lieux={lieux ?? []} nomLieu={nomLieu} comptes={comptes} apres={recharger} />}
      {onglet.chemin === '/depenses/factures' && <Factures directrice={directrice} lieux={lieux ?? []} nomLieu={nomLieu} comptes={comptes} apres={recharger} />}
      {onglet.chemin === '/depenses/tresorerie' && directrice && <Tresorerie comptes={comptes} lieux={lieux ?? []} apres={recharger} />}
      {onglet.chemin === '/depenses/budgets' && <Budgets directrice={directrice} lieux={lieux ?? []} />}
      {onglet.chemin === '/depenses/caisses' && <SortiesCaisses directrice={directrice} nomLieu={nomLieu} comptes={comptes} apres={recharger} />}
    </div>
  );
}

// ---- Tableau de bord ---------------------------------------------------------------
function TableauFinances({ directrice, comptes }: { directrice: boolean; comptes: Compte[] }) {
  const [mois, setMois] = useState(moisCourant());
  const [s, setS] = useState<Record<string, number> & { par_categorie?: { categorie: string; montant: number }[] } | null>(null);
  const [miennes, setMiennes] = useState<Depense[]>([]);
  useEffect(() => {
    (async () => {
      if (directrice) {
        const { data } = await supabase.rpc('synthese_finances', { p_mois: mois + '-01' });
        setS(data as never);
      } else {
        const { data } = await supabase.from('depenses').select('*').gte('date_depense', mois + '-01').order('cree_le', { ascending: false }).limit(200);
        setMiennes((data as Depense[]) ?? []);
      }
    })();
  }, [directrice, mois]);

  const filtreMois = <label className="champ champ-mois"><span>Mois</span><input type="month" value={mois} max={moisCourant()} onChange={(e) => e.target.value && setMois(e.target.value)} /></label>;

  if (!directrice) {
    const somme = (st: string) => miennes.filter((d) => d.statut === st).reduce((t, d) => t + Number(d.montant), 0);
    return (
      <>
        {filtreMois}
        <section className="kpis" aria-label="Mes dépenses">
          <Kpi icone="historique" titre="En attente" valeur={fcfa(somme('en_attente'))} unite="F" onClick={() => naviguer('/depenses/depenses')} />
          <Kpi icone="pointage" titre="Approuvées" valeur={fcfa(somme('approuvee'))} unite="F" />
          <Kpi icone="argent" titre="Payées" valeur={fcfa(somme('payee'))} unite="F" />
          <Kpi icone="fermer" titre="Refusées" valeur={miennes.filter((d) => d.statut === 'refusee').length} alerte={miennes.some((d) => d.statut === 'refusee')} />
        </section>
        <p className="discret">Vous demandez les dépenses de vos boutiques ; la Directrice les approuve et les paie.</p>
      </>
    );
  }
  if (!s) return <p className="discret" aria-busy="true">Chargement…</p>;
  const resultat = Number(s.ventes) - Number(s.depenses) - Number(s.salaires);
  const conso = Number(s.budget) ? Math.round((Number(s.depenses) / Number(s.budget)) * 100) : null;
  const max = Math.max(1, ...(s.par_categorie ?? []).map((c) => Number(c.montant)));
  return (
    <>
      {Number(s.factures_reste) > 0 && (
        <section className="alerte-factures" role="status">
          <span className="alerte-factures-icone"><Icone nom="alerte" taille={22} /></span>
          <span className="alerte-factures-texte"><strong>Factures fournisseurs non réglées : {fcfa(s.factures_reste)} F</strong>
            <small>Des arrivages restent à payer. Réglez-les depuis le volet Factures.</small></span>
          <button className="bouton bouton-petit bouton-payer" onClick={() => naviguer('/depenses/factures')}><Icone nom="argent" taille={16} /> Payer</button>
        </section>
      )}
      {filtreMois}
      <section className="kpis" aria-label={'Finances de ' + libelleMois(mois)}>
        <Kpi icone="tendance" titre="Ventes du mois" valeur={fcfa(s.ventes)} unite="F" />
        <Kpi icone="argent" titre="Dépenses payées" valeur={fcfa(s.depenses)} unite="F" />
        <Kpi icone="paie" titre="Salaires payés" valeur={fcfa(s.salaires)} unite="F" />
        <Kpi fort icone="budget" titre="Résultat" valeur={fcfa(resultat)} unite="F" alerte={resultat < 0} />
        <Kpi icone="banque" titre="Trésorerie" valeur={fcfa(s.tresorerie)} unite="F" onClick={() => naviguer('/depenses/tresorerie')} />
        <Kpi icone="historique" titre="Demandes en attente" valeur={s.en_attente} alerte={Number(s.en_attente) > 0} onClick={() => naviguer('/depenses/depenses')} />
        <Kpi icone="pointage" titre="Approuvées à payer" valeur={fcfa(s.a_payer)} unite="F" onClick={() => naviguer('/depenses/depenses')} />
        <Kpi icone="facture" titre="Factures à régler" valeur={fcfa(s.factures_reste)} unite="F" alerte={Number(s.factures_reste) > 0} onClick={() => naviguer('/depenses/factures')} />
        {conso !== null && <Kpi icone="budget" titre="Budget consommé" valeur={conso + ' %'} alerte={conso > 100} onClick={() => naviguer('/depenses/budgets')} />}
      </section>
      <div className="grille-deux">
        <section className="carte pile-serree" aria-labelledby="t-cat">
          <h3 id="t-cat">Dépenses par catégorie</h3>
          {!(s.par_categorie ?? []).length && <p className="discret">Aucune dépense payée ce mois-ci.</p>}
          {(s.par_categorie ?? []).map((c) => (
            <div key={c.categorie} className="barre-ligne">
              <span className="barre-ligne-nom">{libelleCategorie(c.categorie)}</span>
              <span className="barre-ligne-piste"><span style={{ width: (Number(c.montant) / max) * 100 + '%' }} /></span>
              <strong className="montant">{fcfa(c.montant)} F</strong>
            </div>
          ))}
        </section>
        <section className="carte pile-serree" aria-labelledby="t-comptes">
          <h3 id="t-comptes">Banque et caisses</h3>
          {!comptes.length && <p className="discret">Aucun compte. Créez vos caisses et comptes bancaires dans « Banque et caisses ».</p>}
          <ul className="liste liste-nue">
            {comptes.filter((c) => c.actif).map((c) => (
              <li key={c.id} className="ligne"><span className="carte-icone"><Icone nom={c.type === 'banque' ? 'banque' : c.type === 'mobile' ? 'messages' : 'caisse'} /></span>
                <div className="ligne-principal"><span className="ligne-titre">{c.nom}</span><span className="discret petit">{TYPES_COMPTE[c.type]}{c.etablissement ? ' · ' + c.etablissement : ''}</span></div>
                <strong className="montant">{fcfa(c.solde)} F</strong></li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

// ---- Dépenses -------------------------------------------------------------------------
function ListeDepenses({ directrice, lieux, nomLieu, comptes, apres, lieuFixe }: {
  directrice: boolean; lieux: Boutique[]; nomLieu: (id: string | null) => string; comptes: Compte[]; apres: () => Promise<void>; lieuFixe?: string;
}) {
  const [liste, setListe] = useState<Depense[] | null>(null);
  const [filtre, setFiltre] = useState('tout');
  const [nouvelle, setNouvelle] = useState(false);
  const [detail, setDetail] = useState<Depense | null>(null);
  const [erreur, setErreur] = useState('');
  const charger = useCallback(async () => {
    let q = supabase.from('depenses').select('*').order('cree_le', { ascending: false }).limit(300);
    if (lieuFixe) q = q.eq('boutique_id', lieuFixe);
    const { data, error } = await q;
    if (error) setErreur(messageErreur(error));
    setListe((data as Depense[]) ?? []);
  }, [lieuFixe]);
  useEffect(() => { void charger(); }, [charger]);
  const apresAction = async () => { await charger(); await apres(); };
  const visibles = (liste ?? []).filter((d) => filtre === 'tout' || d.statut === filtre);
  const compter = (st: string) => (liste ?? []).filter((d) => d.statut === st).length;

  return (
    <>
      <div className="rangee-actions rangee-entre">
        <div className="puces-filtre" role="group" aria-label="Filtrer par statut">
          {[['tout', 'Toutes'], ['en_attente', 'En attente'], ['approuvee', 'À payer'], ['payee', 'Payées'], ['refusee', 'Refusées']].map(([v, l]) => (
            <button key={v} className="puce puce-filtre" aria-pressed={filtre === v} onClick={() => setFiltre(v)}>
              {l}{v !== 'tout' && compter(v) ? ` (${compter(v)})` : ''}
            </button>
          ))}
        </div>
        <button className="bouton bouton-principal" onClick={() => setNouvelle(true)}><Icone nom="ajouter" taille={20} /> {directrice ? 'Nouvelle dépense' : 'Demander une dépense'}</button>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {liste === null ? <p className="discret" aria-busy="true">Chargement…</p>
        : !visibles.length ? <div className="vide"><p>Aucune dépense {filtre !== 'tout' ? 'dans ce filtre' : 'pour l’instant'}.</p></div>
        : (
          <ul className="liste">
            {visibles.map((d) => (
              <li key={d.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setDetail(d)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetail(d); } }}>
                <div className="ligne-principal">
                  <span className="ligne-titre">{d.libelle}</span>
                  <span className="discret petit">{[`N° ${d.numero}`, dateCourte(d.date_depense), nomLieu(d.boutique_id), libelleCategorie(d.categorie)].join(' · ')}</span>
                </div>
                <Statut statut={d.statut} />
                <strong className="montant">{fcfa(d.montant)} F</strong>
              </li>
            ))}
          </ul>
        )}
      {nouvelle && <FormDepense directrice={directrice} lieux={lieux} comptes={comptes} lieuFixe={lieuFixe} fermer={() => setNouvelle(false)} apres={apresAction} />}
      {detail && <DetailDepense depense={detail} directrice={directrice} nomLieu={nomLieu} comptes={comptes} fermer={() => setDetail(null)} apres={apresAction} />}
    </>
  );
}

function FormDepense({ directrice, lieux, comptes, fermer, apres, lieuFixe }: { directrice: boolean; lieux: Boutique[]; comptes: Compte[]; fermer: () => void; apres: () => Promise<void>; lieuFixe?: string }) {
  const [lieu, setLieu] = useState(lieuFixe ?? (directrice ? '' : lieux.find((l) => !l.magasin_general)?.id ?? ''));
  const [categorie, setCategorie] = useState('marchandises');
  const [libelle, setLibelle] = useState('');
  const [montant, setMontant] = useState('');
  const [beneficiaire, setBeneficiaire] = useState('');
  const [mode, setMode] = useState('especes');
  const [date, setDate] = useState(aujourdhui());
  const [note, setNote] = useState('');
  const [compte, setCompte] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (libelle.trim().length < 2) return setErreur('Décrivez la dépense.');
    if (lireMontant(montant) <= 0) return setErreur('Indiquez le montant.');
    if (!directrice && !lieu) return setErreur('Choisissez la boutique.');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('demander_depense', {
      p_boutique: lieu || null, p_categorie: categorie, p_libelle: libelle, p_montant: lireMontant(montant),
      p_beneficiaire: beneficiaire || null, p_mode: mode, p_date: date, p_note: note || null, p_compte: compte || null,
    });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <Fenetre titre={directrice ? 'Nouvelle dépense' : 'Demander une dépense'} sousTitre={directrice ? 'Payée aussitôt si vous choisissez un compte' : 'La Directrice l’approuvera puis la paiera'} icone="argent" fermer={fermer}
      pied={<><button className="bouton bouton-principal" form="form-depense" disabled={envoi}>{envoi ? 'Envoi…' : directrice && compte ? 'Enregistrer et payer' : 'Envoyer'}</button><button className="bouton" onClick={fermer}>Annuler</button></>}>
      <form id="form-depense" className="formulaire" onSubmit={soumettre}>
        <div className="grille-champs">
          <label className="champ"><span>Pour</span>
            <select value={lieu} onChange={(e) => setLieu(e.target.value)} disabled={!!lieuFixe}>
              {directrice && <option value="">Le groupe (siège)</option>}
              {lieux.map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}
            </select>
          </label>
          <label className="champ"><span>Catégorie</span>
            <select value={categorie} onChange={(e) => setCategorie(e.target.value)}>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.libelle}</option>)}</select>
          </label>
        </div>
        <label className="champ"><span>Description</span><input value={libelle} onChange={(e) => setLibelle(e.target.value)} maxLength={200} required placeholder="ex. Achat de cartons d’emballage" /></label>
        <div className="grille-champs">
          <label className="champ"><span>Montant (FCFA)</span><input inputMode="numeric" value={montant} onChange={(e) => setMontant(e.target.value)} placeholder="0" required /></label>
          <label className="champ"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Bénéficiaire <span className="discret">(facultatif)</span></span><input value={beneficiaire} onChange={(e) => setBeneficiaire(e.target.value)} maxLength={120} /></label>
          <label className="champ"><span>Mode de paiement</span>
            <select value={mode} onChange={(e) => setMode(e.target.value)}>{MODES.map((m) => <option key={m.id} value={m.id}>{m.libelle}</option>)}</select>
          </label>
        </div>
        {directrice && <ChoixCompte comptes={comptes} valeur={compte} changer={setCompte} facultatif="Ne pas payer maintenant" />}
        <label className="champ"><span>Note <span className="discret">(facultatif)</span></span><textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} /></label>
        {montant && <p className="recap-total"><span>Montant</span><strong>{fcfa(lireMontant(montant))} FCFA</strong></p>}
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </form>
    </Fenetre>
  );
}

function DetailDepense({ depense: d, directrice, nomLieu, comptes, fermer, apres }: {
  depense: Depense; directrice: boolean; nomLieu: (id: string | null) => string; comptes: Compte[]; fermer: () => void; apres: () => Promise<void>;
}) {
  const [compte, setCompte] = useState(comptes.find((c) => c.actif)?.id ?? '');
  const [refus, setRefus] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  async function agir(f: string, args: Record<string, unknown>) {
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc(f, args);
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  const peutPayer = directrice && (d.statut === 'en_attente' || d.statut === 'approuvee');
  return (
    <Fenetre titre={`Dépense n° ${d.numero}`} sousTitre={d.libelle} icone="argent" fermer={fermer}
      pied={directrice && d.statut !== 'payee' && d.statut !== 'refusee' ? (
        refus !== null ? <>
          <button className="bouton bouton-danger" disabled={envoi} onClick={() => agir('decider_depense', { p_depense: d.id, p_approuver: false, p_motif: refus })}>Confirmer le refus</button>
          <button className="bouton" onClick={() => setRefus(null)}>Retour</button>
        </> : <>
          {peutPayer && <button className="bouton bouton-principal" disabled={envoi || !compte} onClick={() => agir('payer_depense', { p_depense: d.id, p_compte: compte })}>Payer maintenant</button>}
          {d.statut === 'en_attente' && <button className="bouton" disabled={envoi} onClick={() => agir('decider_depense', { p_depense: d.id, p_approuver: true })}>Approuver sans payer</button>}
          {d.statut === 'en_attente' && <button className="bouton bouton-danger" onClick={() => setRefus('')}>Refuser</button>}
        </>
      ) : undefined}>
      <div className="pile">
        <dl className="fiche-grille">
          <div><dt>Montant</dt><dd>{fcfa(d.montant)} F</dd></div>
          <div><dt>Statut</dt><dd><Statut statut={d.statut} /></dd></div>
          <div><dt>Pour</dt><dd>{nomLieu(d.boutique_id)}</dd></div>
          <div><dt>Catégorie</dt><dd>{libelleCategorie(d.categorie)}</dd></div>
          <div><dt>Date</dt><dd>{dateCourte(d.date_depense)}</dd></div>
          <div><dt>Paiement</dt><dd>{MODES.find((m) => m.id === d.mode)?.libelle}</dd></div>
          {d.beneficiaire && <div><dt>Bénéficiaire</dt><dd>{d.beneficiaire}</dd></div>}
          {d.compte_id && <div><dt>Payée depuis</dt><dd>{comptes.find((c) => c.id === d.compte_id)?.nom ?? 'Compte'}</dd></div>}
        </dl>
        {d.note && <p className="discret">{d.note}</p>}
        {d.motif_refus && <p className="alerte alerte-erreur">Refusée : {d.motif_refus}</p>}
        {peutPayer && refus === null && <ChoixCompte comptes={comptes} valeur={compte} changer={setCompte} />}
        {refus !== null && <label className="champ"><span>Motif du refus</span><textarea value={refus} onChange={(e) => setRefus(e.target.value)} rows={2} maxLength={300} autoFocus /></label>}
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </div>
    </Fenetre>
  );
}

// ---- Factures fournisseurs -----------------------------------------------------------
function Factures({ directrice, lieux, nomLieu, comptes, apres }: {
  directrice: boolean; lieux: Boutique[]; nomLieu: (id: string | null) => string; comptes: Compte[]; apres: () => Promise<void>;
}) {
  const [liste, setListe] = useState<Facture[] | null>(null);
  const [nouvelle, setNouvelle] = useState(false);
  const [detail, setDetail] = useState<Facture | null>(null);
  const [filtre, setFiltre] = useState<'a_regler' | 'echues' | 'reglees' | 'toutes'>('a_regler');
  const [dettes, setDettes] = useState<Dette[]>([]);
  const [parFournisseur, setParFournisseur] = useState(false);
  const charger = useCallback(async () => {
    const [f, d] = await Promise.all([supabase.rpc('factures_suivi'), supabase.rpc('dettes_fournisseurs')]);
    setListe((f.data as Facture[]) ?? []);
    setDettes((d.data as Dette[]) ?? []);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  const dette = (f: Facture) => dettes.find((d) => d.id === f.id);
  const enRetard = (f: Facture) => dette(f)?.statut === 'echue';
  const visibles = (liste ?? []).filter((f) => filtre === 'toutes' || (filtre === 'a_regler' ? !f.annulee && Number(f.reste) > 0
    : filtre === 'echues' ? enRetard(f) : Number(f.reste) <= 0 || f.annulee));
  const totalReste = (liste ?? []).filter((f) => !f.annulee).reduce((t, f) => t + Math.max(0, Number(f.reste)), 0);
  const totalEchu = dettes.filter((d) => d.statut === 'echue').reduce((t, d) => t + Number(d.reste), 0);
  const bientot = dettes.filter((d) => d.statut === 'bientot').reduce((t, d) => t + Number(d.reste), 0);
  return (
    <>
      <section className="kpis" aria-label="Résumé des factures">
        <Kpi icone="facture" titre="Reste à régler" valeur={fcfa(totalReste)} unite="F" alerte={totalReste > 0} />
        <Kpi icone="alerte" titre="Dettes échues" valeur={fcfa(totalEchu)} unite="F" alerte={totalEchu > 0} onClick={() => setFiltre('echues')} />
        <Kpi icone="calendrier" titre="Dues sous 7 jours" valeur={fcfa(bientot)} unite="F" alerte={bientot > 0} />
      </section>
      {(() => {
        const nonReglees = (liste ?? []).filter((f) => !f.annulee && Number(f.reste) > 0);
        if (!nonReglees.length) return null;
        const echues = nonReglees.filter(enRetard).length;
        return (
          <section className={'alerte-factures' + (echues ? ' alerte-factures-echue' : '')} role="status">
            <span className="alerte-factures-icone"><Icone nom="alerte" taille={22} /></span>
            <span className="alerte-factures-texte">
              <strong>{nonReglees.length} facture{nonReglees.length > 1 ? 's' : ''} non réglée{nonReglees.length > 1 ? 's' : ''} · {fcfa(totalReste)} F à payer</strong>
              <small>{echues ? `${echues} échue${echues > 1 ? 's' : ''} : ${fcfa(totalEchu)} F en retard. ` : ''}{bientot ? `${fcfa(bientot)} F à payer sous 7 jours.` : ''}</small>
            </span>
            {filtre !== 'a_regler' && <button className="bouton bouton-petit" onClick={() => setFiltre('a_regler')}>Voir</button>}
          </section>
        );
      })()}
      <div className="rangee-actions rangee-entre">
        <div className="puces-filtre" role="group" aria-label="Filtrer">
          {([['a_regler', 'À régler'], ['echues', 'Échues'], ['reglees', 'Réglées'], ['toutes', 'Toutes']] as const).map(([v, l]) => (
            <button key={v} className="puce puce-filtre" aria-pressed={filtre === v} onClick={() => setFiltre(v)}>{l}</button>
          ))}
        </div>
        <span className="rangee-actions">
          <button className="bouton" onClick={() => setParFournisseur(true)} disabled={!dettes.length}><Icone nom="facture" taille={20} /> Par fournisseur</button>
          {directrice && <button className="bouton bouton-principal" onClick={() => setNouvelle(true)}><Icone nom="ajouter" taille={20} /> Nouvelle facture</button>}
        </span>
      </div>
      {liste === null ? <p className="discret" aria-busy="true">Chargement…</p>
        : !visibles.length ? <div className="vide"><p>Aucune facture ici.</p></div>
        : (
          <ul className="liste">
            {visibles.map((f) => (
              <li key={f.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setDetail(f)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetail(f); } }}>
                <div className="ligne-principal">
                  <span className="ligne-titre">{f.fournisseur}{f.numero ? ` · ${f.numero}` : ''}</span>
                  <span className="discret petit">{[dateCourte(f.date_facture), nomLieu(f.boutique_id), f.echeance ? 'Échéance ' + dateCourte(f.echeance) : null].filter(Boolean).join(' · ')}</span>
                </div>
                {f.annulee ? <span className="etat etat-ferme">Annulée</span> : Number(f.reste) <= 0 ? <span className="etat etat-ouvert">Réglée</span>
                  : enRetard(f) ? <span className="etat etat-refus">Échue depuis {dette(f)?.jours_retard} j · reste {fcfa(f.reste)} F</span>
                  : <span className="etat etat-attente">{dette(f)?.statut === 'bientot' ? STATUT_DETTE.bientot.libelle + ' · ' : ''}Reste {fcfa(f.reste)} F</span>}
                <strong className="montant">{fcfa(f.montant)} F</strong>
                {directrice && !f.annulee && Number(f.reste) > 0 && (
                  <button className="bouton bouton-petit bouton-payer" onClick={(e) => { e.stopPropagation(); setDetail(f); }} aria-label={`Payer la facture ${f.fournisseur}`}>
                    <Icone nom="argent" taille={16} /> Payer
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      {nouvelle && <FormFacture lieux={lieux} fermer={() => setNouvelle(false)} apres={charger} />}
      {parFournisseur && <DettesParFournisseur dettes={dettes} fermer={() => setParFournisseur(false)} />}
      {detail && <DetailFacture facture={detail} directrice={directrice} comptes={comptes} fermer={() => setDetail(null)} apres={async () => { await charger(); await apres(); }} />}
    </>
  );
}

function FormFacture({ lieux, fermer, apres }: { lieux: Boutique[]; fermer: () => void; apres: () => Promise<void> }) {
  const [v, setV] = useState({ fiche: '', fournisseur: '', reception: '', numero: '', objet: '', lieu: '', categorie: 'marchandises', montant: '', date: aujourdhui(), echeance: '' });
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const { fournisseurs } = useFournisseurs();
  const [receptions, setReceptions] = useState<{ id: string; boutique_id: string; recue_le: string; numero_document: string | null; montant_total: number }[]>([]);
  useEffect(() => {
    if (!v.fiche) { setReceptions([]); return; }
    void (async () => {
      const [r, f] = await Promise.all([
        supabase.from('receptions').select('id, boutique_id, recue_le, numero_document, montant_total').eq('fournisseur_id', v.fiche).order('recue_le', { ascending: false }).limit(50),
        supabase.from('factures').select('reception_id').eq('fournisseur_id', v.fiche).eq('annulee', false).not('reception_id', 'is', null),
      ]);
      const deja = new Set(((f.data ?? []) as { reception_id: string }[]).map((x) => x.reception_id));
      setReceptions(((r.data ?? []) as typeof receptions).filter((x) => !deja.has(x.id)));
    })();
  }, [v.fiche]);
  const maj = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  function choisirReception(id: string) {
    const r = receptions.find((x) => x.id === id);
    setV({ ...v, reception: id, ...(r ? { lieu: r.boutique_id, date: r.recue_le, montant: r.montant_total ? String(r.montant_total) : v.montant } : {}) });
  }
  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (!v.fiche && v.fournisseur.trim().length < 2) return setErreur('Choisissez ou indiquez le fournisseur.');
    if (!v.reception && lireMontant(v.montant) <= 0) return setErreur('Indiquez le montant.');
    setEnvoi(true); setErreur('');
    const { error } = v.fiche
      ? await supabase.rpc('enregistrer_facture_fournisseur', { p: {
          fournisseur_id: v.fiche, reception_id: v.reception || null, montant: lireMontant(v.montant) || null, numero: v.numero || null, objet: v.objet || null,
          boutique: v.lieu || null, categorie: v.categorie, date: v.date, echeance: v.echeance || null } })
      : await supabase.rpc('enregistrer_facture', {
          p_fournisseur: v.fournisseur, p_montant: lireMontant(v.montant), p_numero: v.numero || null, p_objet: v.objet || null,
          p_boutique: v.lieu || null, p_categorie: v.categorie, p_date: v.date, p_echeance: v.echeance || null,
        });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <Fenetre titre="Nouvelle facture" sousTitre="Facture d’un fournisseur, réglée en une ou plusieurs fois" icone="facture" fermer={fermer}
      pied={<><button className="bouton bouton-principal" form="form-facture" disabled={envoi}>{envoi ? 'Enregistrement…' : 'Enregistrer la facture'}</button><button className="bouton" onClick={fermer}>Annuler</button></>}>
      <form id="form-facture" className="formulaire" onSubmit={soumettre}>
        <div className="grille-champs">
          <label className="champ"><span>Fournisseur</span>
            <select value={v.fiche} onChange={(e) => setV({ ...v, fiche: e.target.value, reception: '' })}>
              <option value="">Autre (sans fiche)</option>
              {(fournisseurs ?? []).filter((f) => f.actif).map((f) => <option key={f.id} value={f.id}>{f.societe ? `${f.societe} (${f.nom})` : f.nom}</option>)}
            </select></label>
          {v.fiche ? (
            <label className="champ"><span>Achat à crédit <span className="discret">(réception)</span></span>
              <select value={v.reception} onChange={(e) => choisirReception(e.target.value)}>
                <option value="">Aucune réception liée</option>
                {receptions.map((r) => <option key={r.id} value={r.id}>{dateCourte(r.recue_le)} · {r.numero_document ?? 'sans n°'} · {fcfa(r.montant_total)} F</option>)}
              </select></label>
          ) : <label className="champ"><span>Nom du fournisseur</span><input value={v.fournisseur} onChange={maj('fournisseur')} maxLength={120} required /></label>}
        </div>
        <label className="champ"><span>Numéro de facture <span className="discret">(facultatif)</span></span><input value={v.numero} onChange={maj('numero')} maxLength={60} /></label>
        <label className="champ"><span>Objet <span className="discret">(facultatif)</span></span><input value={v.objet} onChange={maj('objet')} maxLength={200} placeholder="ex. Arrivage de crèmes et savons" /></label>
        <div className="grille-champs">
          <label className="champ"><span>Pour</span><select value={v.lieu} onChange={maj('lieu')}><option value="">Le groupe (siège)</option>{lieux.map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></label>
          <label className="champ"><span>Catégorie</span><select value={v.categorie} onChange={maj('categorie')}>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.libelle}</option>)}</select></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Montant (FCFA)</span><input inputMode="numeric" value={v.montant} onChange={maj('montant')} required /></label>
          <label className="champ"><span>Date de la facture</span><input type="date" value={v.date} onChange={maj('date')} /></label>
        </div>
        <label className="champ"><span>Échéance <span className="discret">{v.fiche ? '(par défaut : délai réglé dans les paramètres)' : '(facultatif)'}</span></span><input type="date" value={v.echeance} min={v.date} onChange={maj('echeance')} /></label>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </form>
    </Fenetre>
  );
}

function DetailFacture({ facture: f, directrice, comptes, fermer, apres }: { facture: Facture; directrice: boolean; comptes: Compte[]; fermer: () => void; apres: () => Promise<void> }) {
  const [paiements, setPaiements] = useState<Depense[]>([]);
  const [montant, setMontant] = useState(String(Math.max(0, Number(f.reste))));
  const [compte, setCompte] = useState(comptes.find((c) => c.actif)?.id ?? '');
  const [mode, setMode] = useState('virement');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  useEffect(() => { void supabase.from('depenses').select('*').eq('facture_id', f.id).order('cree_le').then(({ data }) => setPaiements((data as Depense[]) ?? [])); }, [f.id]);
  async function regler() {
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('demander_depense', {
      p_boutique: f.boutique_id, p_categorie: f.categorie, p_libelle: `Facture ${f.fournisseur}${f.numero ? ' ' + f.numero : ''}`,
      p_montant: lireMontant(montant), p_beneficiaire: f.fournisseur, p_mode: mode, p_date: aujourdhui(), p_note: null, p_compte: compte, p_facture: f.id,
    });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  async function annuler() {
    const { error } = await supabase.rpc('annuler_facture', { p_facture: f.id });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  const aRegler = directrice && !f.annulee && Number(f.reste) > 0;
  return (
    <Fenetre titre={f.fournisseur} sousTitre={[f.numero, f.objet].filter(Boolean).join(' · ') || 'Facture fournisseur'} icone="facture" fermer={fermer}
      pied={aRegler ? <>
        <button className="bouton bouton-principal" disabled={envoi || !compte || lireMontant(montant) <= 0} onClick={regler}>{envoi ? 'Paiement…' : `Régler ${fcfa(lireMontant(montant))} F`}</button>
        {!paiements.some((p) => p.statut === 'payee') && <button className="bouton bouton-danger" onClick={annuler}>Annuler la facture</button>}
      </> : undefined}>
      <div className="pile">
        <dl className="fiche-grille">
          <div><dt>Montant</dt><dd>{fcfa(f.montant)} F</dd></div>
          <div><dt>Payé</dt><dd>{fcfa(f.paye)} F</dd></div>
          <div><dt>Reste</dt><dd>{fcfa(Math.max(0, Number(f.reste)))} F</dd></div>
          <div><dt>Échéance</dt><dd>{f.echeance ? dateCourte(f.echeance) : '—'}</dd></div>
        </dl>
        <h4>Paiements</h4>
        {!paiements.length ? <p className="discret">Aucun paiement pour l’instant.</p> : (
          <ul className="liste liste-nue">
            {paiements.map((p) => <li key={p.id} className="ligne"><div className="ligne-principal"><span className="ligne-titre">{dateCourte(p.date_depense)}</span><span className="discret petit">{MODES.find((m) => m.id === p.mode)?.libelle}</span></div><Statut statut={p.statut} /><strong className="montant">{fcfa(p.montant)} F</strong></li>)}
          </ul>
        )}
        {aRegler && (
          <div className="grille-champs">
            <label className="champ"><span>Montant à régler</span><input inputMode="numeric" value={montant} onChange={(e) => setMontant(e.target.value)} /></label>
            <label className="champ"><span>Mode</span><select value={mode} onChange={(e) => setMode(e.target.value)}>{MODES.map((m) => <option key={m.id} value={m.id}>{m.libelle}</option>)}</select></label>
          </div>
        )}
        {aRegler && <ChoixCompte comptes={comptes} valeur={compte} changer={setCompte} />}
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </div>
    </Fenetre>
  );
}

// ---- Banque et caisses ---------------------------------------------------------------
interface Mouvement { id: number; compte_id: string; nature: string; montant: number; libelle: string; reference: string | null; date_operation: string }

function Tresorerie({ comptes, lieux, apres }: { comptes: Compte[]; lieux: Boutique[]; apres: () => Promise<void> }) {
  const [mouvements, setMouvements] = useState<Mouvement[]>([]);
  const [compteVu, setCompteVu] = useState('');
  const [fenetre, setFenetre] = useState<null | 'compte' | 'operation'>(null);
  const charger = useCallback(async () => {
    let q = supabase.from('mouvements_tresorerie').select('*').order('id', { ascending: false }).limit(200);
    if (compteVu) q = q.eq('compte_id', compteVu);
    const { data } = await q;
    setMouvements((data as Mouvement[]) ?? []);
  }, [compteVu]);
  useEffect(() => { void charger(); }, [charger]);
  const total = (t: string) => comptes.filter((c) => c.actif && c.type === t).reduce((s, c) => s + Number(c.solde), 0);
  const nomCompte = (id: string) => comptes.find((c) => c.id === id)?.nom ?? 'Compte';
  return (
    <>
      <section className="kpis" aria-label="Soldes">
        <Kpi icone="caisse" titre="Caisses" valeur={fcfa(total('caisse'))} unite="F" />
        <Kpi icone="banque" titre="Banques" valeur={fcfa(total('banque'))} unite="F" />
        <Kpi icone="messages" titre="Mobile Money" valeur={fcfa(total('mobile'))} unite="F" />
        <Kpi fort icone="argent" titre="Total" valeur={fcfa(total('caisse') + total('banque') + total('mobile'))} unite="F" />
      </section>
      <div className="rangee-actions">
        <button className="bouton bouton-principal" onClick={() => setFenetre('operation')} disabled={!comptes.length}><Icone nom="transferts" taille={20} /> Dépôt, retrait ou virement</button>
        <button className="bouton" onClick={() => setFenetre('compte')}><Icone nom="ajouter" taille={20} /> Nouveau compte</button>
      </div>
      <div className="grille-comptes">
        {comptes.map((c) => (
          <button key={c.id} className={'carte carte-compte' + (compteVu === c.id ? ' carte-compte-active' : '')} aria-pressed={compteVu === c.id}
            onClick={() => setCompteVu(compteVu === c.id ? '' : c.id)}>
            <span className="carte-icone"><Icone nom={c.type === 'banque' ? 'banque' : c.type === 'mobile' ? 'messages' : 'caisse'} /></span>
            <span className="pile-serree" style={{ gap: 0, minWidth: 0 }}>
              <strong>{c.nom}</strong>
              <span className="discret petit">{[TYPES_COMPTE[c.type], c.etablissement, c.reference ? '…' + c.reference : null, c.boutique_id ? lieux.find((l) => l.id === c.boutique_id)?.nom : null, !c.actif ? 'Fermé' : null].filter(Boolean).join(' · ')}</span>
            </span>
            <strong className="montant">{fcfa(c.solde)} F</strong>
          </button>
        ))}
      </div>
      <section className="pile-serree" aria-labelledby="t-mvt">
        <h3 id="t-mvt" className="titre-section">Mouvements{compteVu ? ' : ' + nomCompte(compteVu) : ''}</h3>
        {!mouvements.length ? <div className="vide"><p>Aucun mouvement.</p></div> : (
          <ul className="liste">
            {mouvements.map((m) => (
              <li key={m.id} className="ligne">
                <div className="ligne-principal">
                  <span className="ligne-titre">{m.libelle}</span>
                  <span className="discret petit">{[dateCourte(m.date_operation), NATURES[m.nature], !compteVu ? nomCompte(m.compte_id) : null, m.reference].filter(Boolean).join(' · ')}</span>
                </div>
                <strong className={'montant ' + (Number(m.montant) < 0 ? 'montant-sortie' : 'montant-entree')}>{Number(m.montant) > 0 ? '+' : ''}{fcfa(m.montant)} F</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
      {fenetre === 'compte' && <FormCompte lieux={lieux} fermer={() => setFenetre(null)} apres={async () => { await apres(); await charger(); }} />}
      {fenetre === 'operation' && <FormOperation comptes={comptes} fermer={() => setFenetre(null)} apres={async () => { await apres(); await charger(); }} />}
    </>
  );
}

function FormCompte({ lieux, fermer, apres }: { lieux: Boutique[]; fermer: () => void; apres: () => Promise<void> }) {
  const [v, setV] = useState({ nom: '', type: 'banque', lieu: '', etablissement: '', reference: '', solde: '' });
  const [erreur, setErreur] = useState('');
  const maj = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (v.nom.trim().length < 2) return setErreur('Donnez un nom au compte.');
    const { error } = await supabase.rpc('creer_compte_tresorerie', {
      p_nom: v.nom, p_type: v.type, p_boutique: v.lieu || null, p_etablissement: v.etablissement || null, p_reference: v.reference || null, p_solde_initial: lireMontant(v.solde),
    });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <Fenetre titre="Nouveau compte" sousTitre="Caisse, compte bancaire ou Mobile Money" icone="banque" fermer={fermer}
      pied={<><button className="bouton bouton-principal" form="form-compte">Créer le compte</button><button className="bouton" onClick={fermer}>Annuler</button></>}>
      <form id="form-compte" className="formulaire" onSubmit={soumettre}>
        <div className="grille-champs">
          <label className="champ"><span>Nom</span><input value={v.nom} onChange={maj('nom')} maxLength={80} required placeholder="ex. Caisse Tazo, Ecobank…" /></label>
          <label className="champ"><span>Type</span><select value={v.type} onChange={maj('type')}><option value="caisse">Caisse</option><option value="banque">Banque</option><option value="mobile">Mobile Money</option></select></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>{v.type === 'mobile' ? 'Opérateur' : v.type === 'banque' ? 'Banque' : 'Établissement'} <span className="discret">(facultatif)</span></span><input value={v.etablissement} onChange={maj('etablissement')} maxLength={80} /></label>
          <label className="champ"><span>Référence <span className="discret">(4 derniers chiffres)</span></span><input value={v.reference} onChange={maj('reference')} maxLength={40} /></label>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Rattaché à</span><select value={v.lieu} onChange={maj('lieu')}><option value="">Le groupe (siège)</option>{lieux.map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}</select></label>
          <label className="champ"><span>Solde actuel (FCFA)</span><input inputMode="numeric" value={v.solde} onChange={maj('solde')} placeholder="0" /></label>
        </div>
        <p className="discret petit">Pour votre sécurité, n’inscrivez jamais un numéro de compte complet ni un code.</p>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </form>
    </Fenetre>
  );
}

function FormOperation({ comptes, fermer, apres }: { comptes: Compte[]; fermer: () => void; apres: () => Promise<void> }) {
  const actifs = comptes.filter((c) => c.actif);
  const banque = actifs.find((c) => c.type === 'banque');
  const caisse = actifs.find((c) => c.type === 'caisse');
  const [type, setType] = useState<'virement' | 'depot' | 'retrait'>('virement');
  const [source, setSource] = useState(caisse?.id ?? actifs[0]?.id ?? '');
  const [destination, setDestination] = useState(banque?.id ?? actifs[1]?.id ?? '');
  const [montant, setMontant] = useState('');
  const [libelle, setLibelle] = useState('');
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(aujourdhui());
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const libelleDefaut = useMemo(() => type === 'virement' ? `Dépôt de ${actifs.find((c) => c.id === source)?.nom ?? ''} vers ${actifs.find((c) => c.id === destination)?.nom ?? ''}`
    : type === 'depot' ? 'Apport sur le compte' : 'Retrait', [type, source, destination, actifs]);
  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (lireMontant(montant) <= 0) return setErreur('Indiquez le montant.');
    setEnvoi(true); setErreur('');
    const lib = libelle.trim() || libelleDefaut;
    const { error } = type === 'virement'
      ? await supabase.rpc('virer', { p_source: source, p_destination: destination, p_montant: lireMontant(montant), p_libelle: lib, p_reference: reference || null, p_date: date })
      : await supabase.rpc('mouvement_tresorerie', { p_compte: source, p_nature: type, p_montant: lireMontant(montant), p_libelle: lib, p_reference: reference || null, p_date: date });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <Fenetre titre="Mouvement d’argent" sousTitre="Dépôt à la banque, retrait, apport" icone="transferts" fermer={fermer}
      pied={<><button className="bouton bouton-principal" form="form-operation" disabled={envoi}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button><button className="bouton" onClick={fermer}>Annuler</button></>}>
      <form id="form-operation" className="formulaire" onSubmit={soumettre}>
        <div className="puces-filtre" role="radiogroup" aria-label="Type de mouvement">
          {([['virement', 'Dépôt / virement entre comptes'], ['depot', 'Entrée d’argent'], ['retrait', 'Retrait']] as const).map(([v, l]) => (
            <button key={v} type="button" role="radio" aria-checked={type === v} className="puce puce-filtre" aria-pressed={type === v} onClick={() => setType(v)}>{l}</button>
          ))}
        </div>
        <div className="grille-champs">
          <ChoixCompte comptes={comptes} valeur={source} changer={setSource} libelle={type === 'virement' ? 'Depuis' : type === 'depot' ? 'Sur le compte' : 'Depuis le compte'} />
          {type === 'virement' && <ChoixCompte comptes={comptes} valeur={destination} changer={setDestination} libelle="Vers" />}
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Montant (FCFA)</span><input inputMode="numeric" value={montant} onChange={(e) => setMontant(e.target.value)} required /></label>
          <label className="champ"><span>Date</span><input type="date" value={date} max={aujourdhui()} onChange={(e) => setDate(e.target.value)} /></label>
        </div>
        <label className="champ"><span>Libellé</span><input value={libelle} onChange={(e) => setLibelle(e.target.value)} maxLength={200} placeholder={libelleDefaut} /></label>
        <label className="champ"><span>Référence <span className="discret">(bordereau, chèque…)</span></span><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} /></label>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      </form>
    </Fenetre>
  );
}

// ---- Budgets --------------------------------------------------------------------------
function Budgets({ directrice, lieux }: { directrice: boolean; lieux: Boutique[] }) {
  const [mois, setMois] = useState(moisCourant());
  const [budgets, setBudgets] = useState<{ boutique_id: string | null; montant: number }[]>([]);
  const [depenses, setDepenses] = useState<{ boutique_id: string | null; montant: number }[]>([]);
  const [edition, setEdition] = useState<{ lieu: string | null; nom: string; montant: string } | null>(null);
  const [erreur, setErreur] = useState('');
  const charger = useCallback(async () => {
    const debut = mois + '-01';
    const fin = new Date(new Date(debut + 'T12:00:00').getFullYear(), new Date(debut + 'T12:00:00').getMonth() + 1, 1).toLocaleDateString('en-CA');
    const [b, d] = await Promise.all([
      supabase.from('budgets').select('boutique_id, montant').eq('mois', debut),
      supabase.from('depenses').select('boutique_id, montant').eq('statut', 'payee').gte('date_depense', debut).lt('date_depense', fin),
    ]);
    setBudgets((b.data as never) ?? []); setDepenses((d.data as never) ?? []);
  }, [mois]);
  useEffect(() => { void charger(); }, [charger]);
  const lignes = [...(directrice ? [{ id: null as string | null, nom: 'Groupe (siège)' }] : []), ...lieux.map((l) => ({ id: l.id as string | null, nom: l.nom }))];
  async function enregistrer() {
    if (!edition) return;
    const { error } = await supabase.rpc('definir_budget', { p_mois: mois + '-01', p_boutique: edition.lieu, p_montant: lireMontant(edition.montant) });
    if (error) return setErreur(messageErreur(error));
    setEdition(null); await charger();
  }
  return (
    <>
      <label className="champ champ-mois"><span>Mois</span><input type="month" value={mois} onChange={(e) => e.target.value && setMois(e.target.value)} /></label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <ul className="liste">
        {lignes.map((l) => {
          const budget = Number(budgets.find((b) => b.boutique_id === l.id)?.montant ?? 0);
          const depense = depenses.filter((d) => d.boutique_id === l.id).reduce((s, d) => s + Number(d.montant), 0);
          const pct = budget ? Math.round((depense / budget) * 100) : 0;
          return (
            <li key={l.id ?? 'groupe'} className="ligne ligne-budget">
              <div className="ligne-principal">
                <span className="ligne-titre">{l.nom}</span>
                <span className="discret petit">{budget ? `${fcfa(depense)} F dépensés sur ${fcfa(budget)} F` : `${fcfa(depense)} F dépensés · pas de budget`}</span>
                {budget > 0 && <span className={'jauge' + (pct > 100 ? ' jauge-depassee' : pct > 80 ? ' jauge-proche' : '')}><span style={{ width: Math.min(100, pct) + '%' }} /></span>}
              </div>
              {budget > 0 && <strong className="montant">{pct} %</strong>}
              {directrice && <button className="bouton-icone bouton-icone-action" title={'Budget de ' + l.nom} aria-label={'Définir le budget de ' + l.nom}
                onClick={() => setEdition({ lieu: l.id, nom: l.nom, montant: budget ? String(budget) : '' })}><Icone nom="crayon" taille={18} /></button>}
            </li>
          );
        })}
      </ul>
      {edition && (
        <Fenetre titre={'Budget : ' + edition.nom} sousTitre={libelleMois(mois)} icone="budget" fermer={() => setEdition(null)}
          pied={<><button className="bouton bouton-principal" onClick={enregistrer}>Enregistrer</button><button className="bouton" onClick={() => setEdition(null)}>Annuler</button></>}>
          <label className="champ"><span>Budget du mois (FCFA)</span><input inputMode="numeric" value={edition.montant} autoFocus onChange={(e) => setEdition({ ...edition, montant: e.target.value })} /></label>
        </Fenetre>
      )}
    </>
  );
}

// ---- Volet « Dépenses » d'une boutique ou d'un magasin -----------------------------------
/** Les dépenses d'un seul lieu : le mois en cours, son budget, et la liste filtrée sur ce lieu. */
export function DepensesLieu({ lieu }: { lieu: Boutique }) {
  const { profil } = useSession();
  const directrice = profil?.role === 'super_admin';
  const lieux = useLieux() ?? [];
  const { comptes, recharger } = useComptes(directrice);
  const [mois, setMois] = useState<{ payees: number; attente: number; budget: number } | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    (async () => {
      const debut = moisCourant() + '-01';
      const [d, b] = await Promise.all([
        supabase.from('depenses').select('montant, statut, date_depense').eq('boutique_id', lieu.id).gte('date_depense', debut),
        supabase.from('budgets').select('montant').eq('boutique_id', lieu.id).eq('mois', debut),
      ]);
      const lignes = (d.data as { montant: number; statut: string }[]) ?? [];
      setMois({
        payees: lignes.filter((x) => x.statut === 'payee').reduce((t, x) => t + Number(x.montant), 0),
        attente: lignes.filter((x) => x.statut === 'en_attente').length,
        budget: Number((b.data as { montant: number }[] | null)?.[0]?.montant ?? 0),
      });
    })();
  }, [lieu.id, version]);
  const pct = mois?.budget ? Math.round((mois.payees / mois.budget) * 100) : null;
  return (
    <div className="pile module" style={{ '--teinte': TEINTES.depenses } as CSSProperties}>
      <section className="kpis" aria-label={'Dépenses de ' + lieu.nom}>
        <Kpi fort icone="argent" titre="Payées ce mois" valeur={fcfa(mois?.payees ?? 0)} unite="F" />
        <Kpi icone="historique" titre="En attente" valeur={mois?.attente ?? 0} alerte={!!mois?.attente} />
        <Kpi icone="budget" titre="Budget du mois" valeur={mois?.budget ? fcfa(mois.budget) : '—'} unite={mois?.budget ? 'F' : undefined} />
        {pct !== null && <Kpi icone="budget" titre="Budget consommé" valeur={pct + ' %'} alerte={pct > 100} />}
      </section>
      <ListeDepenses directrice={directrice} lieux={lieux} nomLieu={(id) => (id ? lieux.find((l) => l.id === id)?.nom ?? lieu.nom : 'Groupe')}
        comptes={comptes} lieuFixe={lieu.id} apres={async () => { await recharger(); setVersion((v) => v + 1); }} />
      <button className="lien-discret" onClick={() => naviguer('/depenses')}>Ouvrir E-Dépenses pour tout le groupe</button>
    </div>
  );
}

// ---- Sorties des caisses ----------------------------------------------------------------
// Tout l'argent qui sort de la caisse d'une boutique arrive ici : retraits (à confirmer
// sur un compte quand l'argent arrive à la banque ou au coffre), dépenses payées en
// caisse (déjà comptées dans les dépenses), et entrées d'appoint pour mémoire.
interface SortieCaisse {
  id: string; boutique_id: string; type: 'entree' | 'retrait' | 'depense'; montant: number; motif: string; sortie_le: string;
  statut: 'a_recevoir' | 'recue' | 'depense' | 'entree'; compte_id: string | null; recue_le: string | null; auteur: { nom_complet: string } | null;
}
const LIBELLE_SORTIE: Record<string, string> = { a_recevoir: 'À recevoir', recue: 'Reçue', depense: 'Dépense payée', entree: 'Entrée (appoint)' };
const TON_SORTIE: Record<string, string> = { a_recevoir: 'etat-attente', recue: 'etat-ouvert', depense: 'etat-info', entree: 'etat-ferme' };

function SortiesCaisses({ directrice, nomLieu, comptes, apres }: { directrice: boolean; nomLieu: (id: string | null) => string; comptes: Compte[]; apres: () => Promise<void> }) {
  const [liste, setListe] = useState<SortieCaisse[] | null>(null);
  const [mois, setMois] = useState(moisCourant());
  const [filtre, setFiltre] = useState<'tout' | 'a_recevoir' | 'retrait' | 'depense' | 'entree'>('tout');
  const [recevoir, setRecevoir] = useState<SortieCaisse | null>(null);
  const charger = useCallback(async () => {
    const debut = mois + '-01', fin = new Date(new Date(debut + 'T12:00:00').setMonth(new Date(debut + 'T12:00:00').getMonth() + 1)).toLocaleDateString('en-CA');
    const { data } = await supabase.from('sorties_caisse').select('id, boutique_id, type, montant, motif, sortie_le, statut, compte_id, recue_le, auteur:profils!sorties_caisse_auteur_id_fkey(nom_complet)')
      .or(`statut.eq.a_recevoir,and(sortie_le.gte.${debut},sortie_le.lt.${fin})`).order('sortie_le', { ascending: false }).limit(500);
    setListe((data ?? []) as unknown as SortieCaisse[]);
  }, [mois]);
  useEffect(() => { void charger(); }, [charger]);
  const dansMois = (liste ?? []).filter((x) => x.sortie_le.slice(0, 7) === mois);
  const visibles = (liste ?? []).filter((x) => (filtre === 'tout' ? x.sortie_le.slice(0, 7) === mois || x.statut === 'a_recevoir'
    : filtre === 'a_recevoir' ? x.statut === 'a_recevoir' : x.type === filtre && x.sortie_le.slice(0, 7) === mois));
  const somme = (f: (x: SortieCaisse) => boolean) => dansMois.filter(f).reduce((s, x) => s + x.montant, 0);
  const aRecevoir = (liste ?? []).filter((x) => x.statut === 'a_recevoir');
  return (
    <div className="pile">
      <section className="kpis">
        <Kpi titre="À recevoir (tous mois)" valeur={`${fcfa(aRecevoir.reduce((s, x) => s + x.montant, 0))} F`} icone="alerte" alerte={aRecevoir.length > 0} onClick={() => setFiltre('a_recevoir')} />
        <Kpi titre={`Retraits · ${libelleMois(mois)}`} valeur={`${fcfa(somme((x) => x.type === 'retrait'))} F`} icone="banque" onClick={() => setFiltre('retrait')} />
        <Kpi titre="Dépenses payées en caisse" valeur={`${fcfa(somme((x) => x.type === 'depense'))} F`} icone="argent" onClick={() => setFiltre('depense')} />
        <Kpi titre="Entrées d’appoint" valeur={`${fcfa(somme((x) => x.type === 'entree'))} F`} icone="ajouter" onClick={() => setFiltre('entree')} />
      </section>
      <div className="stock-filtres">
        <label className="champ"><span className="sr">Mois</span><input type="month" value={mois} max={moisCourant()} onChange={(e) => e.target.value && setMois(e.target.value)} /></label>
        <select value={filtre} onChange={(e) => setFiltre(e.target.value as typeof filtre)} aria-label="Type">
          <option value="tout">Tous les mouvements</option><option value="a_recevoir">À recevoir</option><option value="retrait">Retraits</option>
          <option value="depense">Dépenses payées en caisse</option><option value="entree">Entrées d’appoint</option>
        </select>
      </div>
      <section className="carte pile-serree">
        <h2 className="titre-section">Argent sorti des caisses</h2>
        <p className="discret petit">Chaque retrait fait à la caisse d’une boutique attend ici jusqu’à son arrivée : {directrice ? 'confirmez sur quel compte il est arrivé (banque, coffre…), le compte est alors crédité.' : 'la direction confirme son arrivée sur un compte.'} Les dépenses payées en caisse sont déjà comptées dans les dépenses.</p>
        {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !visibles.length ? <p className="discret">Aucun mouvement.</p> : (
          <ul className="liste">
            {visibles.map((x) => (
              <li key={x.id} className="ligne-reglage"><div className="ligne">
                <span className="carte-icone"><Icone nom={x.type === 'retrait' ? 'banque' : x.type === 'depense' ? 'argent' : 'ajouter'} /></span>
                <div className="ligne-principal">
                  <span className="ligne-titre">{x.motif}</span>
                  <span className="discret petit">{nomLieu(x.boutique_id)} · {new Date(x.sortie_le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}{x.auteur ? ` · ${x.auteur.nom_complet}` : ''}
                    {x.statut === 'recue' && x.compte_id ? ` · arrivé sur ${comptes.find((c) => c.id === x.compte_id)?.nom ?? 'un compte'}` : ''}</span>
                </div>
                <span className="pile-serree" style={{ justifyItems: 'end', gap: 4 }}>
                  <strong>{x.type === 'entree' ? '+' : '-'}{fcfa(x.montant)} F</strong>
                  <span className={'etat ' + TON_SORTIE[x.statut]}>{LIBELLE_SORTIE[x.statut]}</span>
                </span>
                {directrice && x.statut === 'a_recevoir' && <button className="bouton bouton-petit bouton-principal" onClick={() => setRecevoir(x)}>Confirmer l’arrivée</button>}
              </div></li>
            ))}
          </ul>
        )}
      </section>
      {recevoir && <RecevoirSortie sortie={recevoir} comptes={comptes.filter((c) => c.actif)} nomLieu={nomLieu} fermer={() => setRecevoir(null)} apres={async () => { setRecevoir(null); await charger(); await apres(); }} />}
    </div>
  );
}

function RecevoirSortie({ sortie, comptes, nomLieu, fermer, apres }: { sortie: SortieCaisse; comptes: Compte[]; nomLieu: (id: string | null) => string; fermer: () => void; apres: () => Promise<void> }) {
  const [compte, setCompte] = useState(comptes.find((c) => c.type === 'banque')?.id ?? comptes[0]?.id ?? '');
  const [reference, setReference] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  async function valider() {
    if (!compte) return setErreur('Créez d’abord un compte (onglet Banque et caisses).');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('recevoir_sortie_caisse', { p_sortie: sortie.id, p_compte: compte, p_reference: reference || null });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre="Confirmer l’arrivée de l’argent" sousTitre={`${fcfa(sortie.montant)} F · ${nomLieu(sortie.boutique_id)} · ${sortie.motif}`} icone="banque" fermer={fermer}
      pied={<><button className="bouton" onClick={fermer}>Annuler</button><button className="bouton bouton-principal" disabled={envoi} onClick={() => void valider()}>Confirmer</button></>}>
      <div className="formulaire">
        <label className="champ"><span>Arrivé sur le compte</span>
          <select value={compte} onChange={(e) => setCompte(e.target.value)}>
            {!comptes.length && <option value="">Aucun compte</option>}
            {comptes.map((c) => <option key={c.id} value={c.id}>{c.nom}{c.etablissement ? ` · ${c.etablissement}` : ''}</option>)}
          </select></label>
        <label className="champ"><span>Référence <span className="discret">(bordereau de dépôt, facultatif)</span></span><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} /></label>
        {erreur && <p className="alerte alerte-erreur">{erreur}</p>}
      </div>
    </Fenetre>
  );
}
