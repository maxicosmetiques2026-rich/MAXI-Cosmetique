import { useCallback, useEffect, useState } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { pdfTexte, telecharger, type LignePdf } from '../pdf';
import { messageErreur, supabase } from '../supabase';

// Dettes fournisseurs et crédits clients : relevés PDF, crédits en cours,
// échéances et reports. Les calculs (restes, retards, statuts) sont faits par la base.

const fcfa = (n: number | string | null | undefined) => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n ?? 0)));
const jour = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
const LARGEUR = 64;
const col = (g: string, d: string, l = LARGEUR) => { const gauche = g.slice(0, l - d.length - 1); return gauche + ' '.repeat(Math.max(1, l - gauche.length - d.length)) + d; };
const trait = (c = '-') => ({ t: c.repeat(LARGEUR) });
const nomFichier = (t: string) => t.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'releve';

export const STATUT_DETTE: Record<string, { libelle: string; classe: string }> = {
  soldee: { libelle: 'Soldée', classe: 'etat-ouvert' },
  echue: { libelle: 'Échue', classe: 'etat-refus' },
  bientot: { libelle: 'Bientôt due', classe: 'etat-attente' },
  en_cours: { libelle: 'En cours', classe: 'etat-attente' },
};

export interface Dette {
  id: string; fournisseur_id: string | null; fournisseur: string; numero: string | null; boutique: string | null; montant: number; paye: number; reste: number;
  date_facture: string; echeance: string | null; jours_retard: number; statut: keyof typeof STATUT_DETTE;
}

// ---- Relevé d'un fournisseur ----------------------------------------------------------------
interface ReleveFournisseur {
  fournisseur: { nom: string; societe: string | null; telephone: string | null; email: string | null; adresse: string | null };
  factures: { numero: string | null; objet: string | null; boutique: string | null; montant: number; paye: number; reste: number; date: string; echeance: string | null; jours_retard: number; statut: string;
    paiements: { date: string; montant: number; mode: string; numero: number }[] }[];
  total: number; paye: number; reste: number; echu: number; edite_le: string;
}
const MODE_PAIEMENT: Record<string, string> = { especes: 'espèces', mobile: 'Mobile Money', virement: 'virement', cheque: 'chèque' };

export async function releveFournisseurPdf(fournisseurId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('releve_fournisseur', { p_fournisseur: fournisseurId });
  if (error) return messageErreur(error);
  const r = data as ReleveFournisseur;
  const f = r.fournisseur;
  const lignes: LignePdf[] = [
    { t: 'MAXI COSMÉTIQUE', gras: true, centre: true }, { t: 'RELEVÉ FOURNISSEUR', gras: true, centre: true }, trait('='),
    { t: f.societe ? `${f.societe} (${f.nom})` : f.nom, gras: true },
    ...[f.telephone, f.email, f.adresse].filter(Boolean).map((t) => ({ t: t as string })),
    { t: `Édité le ${new Date(r.edite_le).toLocaleString('fr-FR')}` }, trait(),
  ];
  if (!r.factures.length) lignes.push({ t: 'Aucune facture enregistrée pour ce fournisseur.' });
  for (const x of r.factures) {
    const etat = STATUT_DETTE[x.statut]?.libelle ?? x.statut;
    lignes.push({ t: col(`${jour(x.date)}  Facture ${x.numero ?? 'sans n°'}`, `${fcfa(x.montant)} F`), gras: true });
    if (x.objet) lignes.push({ t: '  ' + x.objet.slice(0, LARGEUR - 2) });
    lignes.push({ t: `  ${[x.boutique, x.echeance ? 'échéance ' + jour(x.echeance) : 'sans échéance', etat + (x.jours_retard ? ` depuis ${x.jours_retard} j` : '')].filter(Boolean).join(' · ')}` });
    for (const p of x.paiements) lignes.push({ t: col(`  ${jour(p.date)}  Paiement n° ${p.numero} (${MODE_PAIEMENT[p.mode] ?? p.mode})`, `-${fcfa(p.montant)} F`) });
    lignes.push({ t: col('  Reste à payer', `${fcfa(x.reste)} F`) });
  }
  lignes.push(trait('='), { t: col('Total facturé', `${fcfa(r.total)} F`) }, { t: col('Total payé', `${fcfa(r.paye)} F`) },
    { t: col('RESTE À PAYER', `${fcfa(r.reste)} F`), gras: true }, { t: col('dont échu', `${fcfa(r.echu)} F`), gras: r.echu > 0 });
  telecharger(pdfTexte(lignes, LARGEUR), `releve-fournisseur-${nomFichier(f.societe || f.nom)}-${new Date().toLocaleDateString('en-CA')}.pdf`);
  return null;
}

// ---- Relevé d'un client -------------------------------------------------------------------------
interface ReleveClient {
  client: { nom: string; prenom: string | null; telephone: string | null; plafond: number };
  mouvements: { date: string; nature: string; montant: number; mode: string | null; reference: string | null; boutique: string; vente: number | null; echeance: string | null; auteur: string | null; solde: number }[];
  credits: CreditRestant[]; solde: number; echu: number; edite_le: string;
}
export interface CreditRestant { id: number; date: string; montant: number; reste: number; echeance: string | null; boutique: string; vente: number | null; jours_retard: number; echu: boolean }
const NATURE_CREDIT: Record<string, string> = { credit: 'Achat à crédit', remboursement: 'Remboursement', annulation: 'Annulation ou retour' };

export async function chargerReleveClient(id: string) {
  const { data, error } = await supabase.rpc('releve_client', { p_client: id });
  return { releve: (data as ReleveClient | null) ?? null, erreur: error ? messageErreur(error) : '' };
}

export function releveClientPdf(r: ReleveClient) {
  const c = r.client;
  const nom = [c.nom, c.prenom].filter(Boolean).join(' ');
  const lignes: LignePdf[] = [
    { t: 'MAXI COSMÉTIQUE', gras: true, centre: true }, { t: 'RELEVÉ DE COMPTE CLIENT', gras: true, centre: true }, trait('='),
    { t: nom, gras: true }, ...(c.telephone ? [{ t: c.telephone }] : []),
    { t: `Plafond de crédit : ${fcfa(c.plafond)} F` }, { t: `Édité le ${new Date(r.edite_le).toLocaleString('fr-FR')}` }, trait(),
    { t: col('Date       Opération', 'Montant      Solde') }, trait(),
  ];
  if (!r.mouvements.length) lignes.push({ t: 'Aucun mouvement de crédit.' });
  for (const m of r.mouvements) {
    const signe = m.nature === 'credit' ? '+' : '-';
    const libelle = `${jour(m.date)} ${NATURE_CREDIT[m.nature] ?? m.nature}${m.vente ? ` (ticket ${m.vente})` : ''}`;
    lignes.push({ t: col(libelle, `${signe}${fcfa(m.montant)} F  ${fcfa(m.solde).padStart(9)} F`) });
    const detail = [m.boutique, m.echeance ? 'échéance ' + jour(m.echeance) : null, m.mode && m.mode !== 'retour' ? m.mode : null, m.reference].filter(Boolean).join(' · ');
    if (detail) lignes.push({ t: '  ' + detail.slice(0, LARGEUR - 2) });
  }
  lignes.push(trait());
  if (r.credits.length) {
    lignes.push({ t: 'CRÉDITS NON RÉGLÉS', gras: true });
    for (const x of r.credits) lignes.push({ t: col(`${jour(x.date)} ${x.boutique}${x.echeance ? ' · échéance ' + jour(x.echeance) : ''}${x.echu ? ` · ÉCHU ${x.jours_retard} j` : ''}`, `${fcfa(x.reste)} F`) });
    lignes.push(trait());
  }
  lignes.push({ t: col('RESTE DÛ', `${fcfa(r.solde)} F`), gras: true }, { t: col('dont échu', `${fcfa(r.echu)} F`), gras: r.echu > 0 });
  telecharger(pdfTexte(lignes, LARGEUR), `releve-client-${nomFichier(nom)}-${new Date().toLocaleDateString('en-CA')}.pdf`);
}

// ---- Dettes par fournisseur (E-Dépenses) ---------------------------------------------------------
export function DettesParFournisseur({ dettes, fermer }: { dettes: Dette[]; fermer: () => void }) {
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState('');
  const groupes = Object.values(dettes.filter((d) => d.fournisseur_id).reduce<Record<string, { id: string; nom: string; reste: number; echu: number; nb: number; retard: number }>>((acc, d) => {
    const g = acc[d.fournisseur_id as string] ??= { id: d.fournisseur_id as string, nom: d.fournisseur, reste: 0, echu: 0, nb: 0, retard: 0 };
    g.reste += Number(d.reste); g.nb += 1;
    if (d.statut === 'echue') { g.echu += Number(d.reste); g.retard = Math.max(g.retard, d.jours_retard); }
    return acc;
  }, {})).sort((a, b) => b.echu - a.echu || b.reste - a.reste);
  const sansFiche = dettes.filter((d) => !d.fournisseur_id && Number(d.reste) > 0).length;
  async function releve(id: string) {
    setEnvoi(id); setErreur('');
    const e = await releveFournisseurPdf(id);
    setEnvoi('');
    if (e) setErreur(e);
  }
  return (
    <Fenetre titre="Dettes par fournisseur" sousTitre="Ce que le groupe doit à chacun, et le relevé à lui remettre" icone="facture" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}<button className="bouton bouton-principal" onClick={fermer}>Fermer</button></>}>
      {!groupes.length ? <div className="vide"><p>Aucune facture liée à une fiche fournisseur.</p></div> : (
        <ul className="liste">
          {groupes.map((g) => (
            <li key={g.id} className={'ligne ligne-dette' + (g.echu > 0 ? ' dette-echue' : '')}>
              <div className="ligne-principal">
                <span className="ligne-titre">{g.nom}</span>
                <span className="discret petit">{g.nb} facture(s){g.echu > 0 ? ` · ${fcfa(g.echu)} F échus, jusqu’à ${g.retard} j de retard` : ''}</span>
              </div>
              <strong className="montant">{g.reste > 0 ? `${fcfa(g.reste)} F` : 'Soldé'}</strong>
              <button className="outil-rond" title="Relevé du fournisseur (PDF)" aria-label={`Relevé de ${g.nom} en PDF`} disabled={envoi === g.id} onClick={() => void releve(g.id)}>
                <Icone nom="telecharger" taille={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {sansFiche > 0 && <p className="discret petit">{sansFiche} facture(s) à régler sans fiche fournisseur : leur relevé n’est pas disponible.</p>}
    </Fenetre>
  );
}

// ---- Crédits clients en cours (volet Clients) ----------------------------------------------------
export interface CreditEnCours { client_id: string; client: string; telephone: string | null; boutique_id: string; boutique: string; du: number; echu: number;
  prochaine_echeance: string | null; plus_ancienne_echeance: string | null; jours_retard: number; nb_credits: number }

export function CreditsEnCours({ lieu, ouvrir }: { lieu: Lieu; ouvrir: (clientId: string) => void }) {
  const [liste, setListe] = useState<CreditEnCours[] | null>(null);
  const [voir, setVoir] = useState<'tous' | 'echus'>('tous');
  useEffect(() => {
    void supabase.rpc('credits_en_cours', { p_boutique: lieu.id }).then(({ data }) => setListe((data as CreditEnCours[]) ?? []));
  }, [lieu.id]);
  const visibles = (liste ?? []).filter((c) => voir === 'tous' || c.echu > 0);
  const du = (liste ?? []).reduce((s, c) => s + c.du, 0);
  const echu = (liste ?? []).reduce((s, c) => s + c.echu, 0);
  return (
    <section className="pile-serree">
      <section className="kpis" aria-label="Crédits">
        <div className="kpi"><span className="kpi-titre">Clients à crédit</span><span className="kpi-valeur">{liste?.length ?? '…'}</span></div>
        <div className="kpi"><span className="kpi-titre">Crédits non réglés</span><span className="kpi-valeur">{fcfa(du)} F</span></div>
        <div className={'kpi' + (echu ? ' kpi-alerte' : '')}><span className="kpi-titre">Dont échus</span><span className="kpi-valeur">{fcfa(echu)} F</span></div>
      </section>
      <div className="puces-filtre" role="group" aria-label="Filtrer les crédits">
        <button className="puce puce-filtre" aria-pressed={voir === 'tous'} onClick={() => setVoir('tous')}>Tous les crédits</button>
        <button className="puce puce-filtre" aria-pressed={voir === 'echus'} onClick={() => setVoir('echus')}>Échus seulement</button>
      </div>
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !visibles.length ? <div className="vide"><p>{voir === 'echus' ? 'Aucun crédit échu : tout est à jour.' : 'Aucun crédit en cours dans cette boutique.'}</p></div> : (
        <ul className="liste">
          {visibles.map((c) => (
            <li key={c.client_id} className={'ligne ligne-bouton ligne-dette' + (c.echu > 0 ? ' dette-echue' : '')} role="button" tabIndex={0}
              onClick={() => ouvrir(c.client_id)} onKeyDown={(e) => { if (e.key === 'Enter') ouvrir(c.client_id); }}>
              <span className="avatar">{c.client.slice(0, 1)}</span>
              <div className="ligne-principal">
                <span className="ligne-titre">{c.client}</span>
                <span className="discret petit">{[c.telephone, `${c.nb_credits} crédit(s)`,
                  c.echu > 0 ? `échu depuis ${c.jours_retard} j` : c.prochaine_echeance ? `prochaine échéance le ${jour(c.prochaine_echeance)}` : null].filter(Boolean).join(' · ')}</span>
              </div>
              {c.echu > 0 && <span className="etat etat-refus">Échu {fcfa(c.echu)} F</span>}
              <strong className="montant">{fcfa(c.du)} F</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---- Fiche client : crédits non réglés, échéances, relevé ----------------------------------------
export function CreditsClient({ clientId, gerante, rafraichir }: { clientId: string; gerante: boolean; rafraichir: number }) {
  const [r, setR] = useState<ReleveClient | null>(null);
  const [erreur, setErreur] = useState('');
  const [report, setReport] = useState<CreditRestant | null>(null);
  const charger = useCallback(async () => {
    const x = await chargerReleveClient(clientId);
    setR(x.releve); setErreur(x.erreur);
  }, [clientId]);
  useEffect(() => { void charger(); }, [charger, rafraichir]);
  if (erreur) return <p className="alerte alerte-erreur" role="alert">{erreur}</p>;
  if (!r || (!r.credits.length && !r.mouvements.length)) return null;
  return (
    <>
      <div className="rangee-actions rangee-entre">
        <h4 className="fiche-sous-titre">Crédits non réglés{r.echu > 0 ? ` · ${fcfa(r.echu)} F échus` : ''}</h4>
        <button className="bouton bouton-petit" onClick={() => releveClientPdf(r)}><Icone nom="telecharger" taille={16} /> Relevé PDF</button>
      </div>
      {!r.credits.length ? <p className="discret">Tous les crédits sont réglés.</p> : (
        <ul className="liste-simple">
          {r.credits.map((c) => (
            <li key={c.id} className={c.echu ? 'credit-echu' : undefined}>
              <span>{jour(c.date)}{c.vente ? ` · ticket ${c.vente}` : ''} · {c.boutique}
                <span className="discret petit"> · {c.echeance ? (c.echu ? `échu depuis ${c.jours_retard} j (le ${jour(c.echeance)})` : `échéance le ${jour(c.echeance)}`) : 'sans échéance'}</span></span>
              <span className="rangee-actions">
                <strong className={c.echu ? 'rouge' : undefined}>{fcfa(c.reste)} F{c.reste < c.montant ? <small className="discret"> sur {fcfa(c.montant)}</small> : null}</strong>
                {gerante && <button className="outil-rond" title="Reporter l’échéance" aria-label="Reporter l’échéance" onClick={() => setReport(c)}><Icone nom="calendrier" taille={16} /></button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {report && <ReporterEcheance credit={report} fermer={() => setReport(null)} apres={async () => { setReport(null); await charger(); }} />}
    </>
  );
}

function ReporterEcheance({ credit, fermer, apres }: { credit: CreditRestant; fermer: () => void; apres: () => Promise<void> }) {
  const demain = new Date(Date.now() + 864e5).toLocaleDateString('en-CA');
  const [date, setDate] = useState(() => new Date(Date.now() + 15 * 864e5).toLocaleDateString('en-CA'));
  const [motif, setMotif] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  async function valider() {
    if (motif.trim().length < 3) return setErreur('Indiquez le motif du report.');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('reporter_echeance_credit', { p_mouvement: credit.id, p_echeance: date, p_motif: motif.trim() });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre="Reporter l’échéance" sousTitre={`Crédit du ${jour(credit.date)} : ${fcfa(credit.reste)} F restants`} icone="calendrier" fermer={fermer}
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button>
        <button className="bouton bouton-principal" disabled={envoi} onClick={valider}>{envoi ? 'Enregistrement…' : 'Reporter'}</button></>}>
      <div className="formulaire">
        <label className="champ"><span>Nouvelle échéance</span><input type="date" value={date} min={demain} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="champ"><span>Motif <span className="requis">*</span></span><input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={200} placeholder="ex. Promesse de paiement fin du mois" autoFocus /></label>
        <p className="discret petit">Le report est inscrit au journal avec votre nom.</p>
      </div>
    </Fenetre>
  );
}
