import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { useLieux } from '../lieux';
import { cheminBoutique, naviguer } from '../navigation';
import { FiltrePeriode, periodeJour, type Periode } from '../Periode';
import { FenetreRecu } from '../Recu';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';
import { FormRetour } from './Clients';
import { confirmer, demanderTexte } from '../Confirmation';
import { exporterCsv, exporterExcel, type Colonne } from '../exports';
import { estRetire, useDroitsRetires } from '../Robustesse';

// Facturation : les ventes de la période, leurs indicateurs, le détail de chaque vente,
// sa facture (reçu) à voir et à imprimer. Une nouvelle vente produit son reçu aussitôt.

/** Vente enregistrée après coup (oubliée la veille, ou envoyée au retour du réseau) : on montre quand elle a été saisie. */
const saisieTardive = (v: { realisee_le: string; recue_le?: string }) =>
  v.recue_le && new Date(v.recue_le).getTime() - new Date(v.realisee_le).getTime() > 2 * 3600_000
    ? `saisie le ${new Date(v.recue_le).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : null;

interface Vente {
  id: string; numero: number; boutique_id: string; vendeur_id: string; sous_total: number; remise: number; total: number;
  montant_especes: number; montant_mobile: number; reference_mobile: string | null; realisee_le: string; statut: string;
  montant_carte?: number; montant_credit?: number; montant_avoir?: number; operateur_mobile?: string | null; client_nom?: string | null;
  cloture_id?: string | null; motif_annulation?: string | null; recue_le?: string;
}
const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n));

export function Facturation({ lieu }: { lieu?: Lieu }) {
  const { profil, affectations } = useSession();
  const lieux = useLieux();
  const [periode, setPeriode] = useState<Periode>(() => periodeJour());
  const [ventes, setVentes] = useState<Vente[] | null>(null);
  const [noms, setNoms] = useState<Record<string, string>>({});
  const [erreur, setErreur] = useState('');
  const [detail, setDetail] = useState<Vente | null>(null);
  // Un toucher sur un indicateur montre les ventes qui le composent.
  type Filtre = 'toutes' | 'especes' | 'mobile' | 'remises' | 'annulees';
  const [filtre, setFiltre] = useState<Filtre>('toutes');
  const choisir = (f: Filtre) => {
    setFiltre((x) => (x === f ? 'toutes' : f));
    setTimeout(() => document.getElementById('liste-ventes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const [recu, setRecu] = useState<string | null>(null);
  const [vendeurF, setVendeurF] = useState('');
  const [modeF, setModeF] = useState('');
  const [rechercheF, setRechercheF] = useState('');
  const sansExport = estRetire(useDroitsRetires(), 'exports', lieu?.id);

  const direction = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';
  const roleIci = lieu ? affectations.find((a) => a.boutique_id === lieu.id)?.role : undefined;
  const peutVendre = !!lieu && (direction || roleIci === 'gerant' || roleIci === 'vendeur');

  const charger = useCallback(async () => {
    setVentes(null);
    let q = supabase.from('ventes')
      .select('id, numero, boutique_id, vendeur_id, sous_total, remise, total, montant_especes, montant_mobile, reference_mobile, realisee_le, recue_le, statut, montant_carte, montant_credit, montant_avoir, operateur_mobile, client_nom, cloture_id, motif_annulation')
      .gte('realisee_le', periode.debut.toISOString()).lt('realisee_le', periode.fin.toISOString())
      .order('realisee_le', { ascending: false }).limit(2000);
    if (lieu) q = q.eq('boutique_id', lieu.id);
    const { data, error } = await q;
    if (error) setErreur(messageErreur(error));
    const liste = (data as Vente[]) ?? [];
    setVentes(liste);
    const ids = [...new Set(liste.map((v) => v.vendeur_id))];
    if (ids.length) {
      const p = await supabase.from('profils').select('id, nom_complet').in('id', ids);
      setNoms(Object.fromEntries(((p.data ?? []) as { id: string; nom_complet: string }[]).map((x) => [x.id, x.nom_complet])));
    }
  }, [periode, lieu]);
  useEffect(() => { void charger(); }, [charger]);

  const kpi = useMemo(() => {
    const valides = (ventes ?? []).filter((v) => v.statut === 'validee');
    const ca = valides.reduce((s, v) => s + v.total, 0);
    return {
      ca, nb: valides.length, panier: valides.length ? ca / valides.length : 0,
      especes: valides.reduce((s, v) => s + v.montant_especes, 0), mobile: valides.reduce((s, v) => s + v.montant_mobile, 0),
      remises: valides.reduce((s, v) => s + v.remise, 0), annulees: (ventes ?? []).length - valides.length,
    };
  }, [ventes]);
  const visibles = (ventes ?? []).filter((v) => filtre === 'toutes' ? true
    : filtre === 'especes' ? v.statut === 'validee' && v.montant_especes > 0
    : filtre === 'mobile' ? v.statut === 'validee' && v.montant_mobile > 0
    : filtre === 'remises' ? v.statut === 'validee' && v.remise > 0
    : v.statut !== 'validee')
    .filter((v) => (!vendeurF || v.vendeur_id === vendeurF)
      && (!modeF || (modeF === 'especes' ? v.montant_especes > 0 : modeF === 'tmoney' ? v.montant_mobile > 0 && v.operateur_mobile !== 'flooz'
        : modeF === 'flooz' ? v.montant_mobile > 0 && v.operateur_mobile === 'flooz' : modeF === 'carte' ? (v.montant_carte ?? 0) > 0
        : modeF === 'credit' ? (v.montant_credit ?? 0) > 0 : (v.montant_avoir ?? 0) > 0))
      && (!rechercheF.trim() || String(v.numero).includes(rechercheF.trim()) || (v.client_nom ?? '').toLowerCase().includes(rechercheF.trim().toLowerCase())));
  const colonnesExport: Colonne[] = [{ cle: 'ticket', titre: 'Ticket' }, { cle: 'date', titre: 'Date' }, { cle: 'vendeur', titre: 'Vendeur' }, { cle: 'client', titre: 'Client' },
    { cle: 'total', titre: 'Total', nombre: true }, { cle: 'especes', titre: 'Espèces', nombre: true }, { cle: 'mobile', titre: 'Mobile Money', nombre: true },
    { cle: 'carte', titre: 'Carte', nombre: true }, { cle: 'credit', titre: 'Crédit', nombre: true }, { cle: 'remise', titre: 'Remise', nombre: true }, { cle: 'statut', titre: 'Statut' }];
  const nomLieu = (id: string) => lieux?.find((l) => l.id === id)?.nom ?? '';
  const ticket = (v: Vente) => `${lieux?.find((l) => l.id === v.boutique_id)?.code ?? 'V'}-${String(v.numero).padStart(5, '0')}`;
  const lignesExport = () => visibles.map((v) => ({ ticket: ticket(v), date: new Date(v.realisee_le).toLocaleString('fr-FR'), vendeur: noms[v.vendeur_id] ?? '',
    client: v.client_nom ?? '', total: v.total, especes: v.montant_especes, mobile: v.montant_mobile, carte: v.montant_carte ?? 0, credit: v.montant_credit ?? 0,
    remise: v.remise, statut: v.statut === 'validee' ? 'Payée' : 'Annulée' }));
  const nomExport = `ventes-${(lieu?.code ?? 'groupe').toLowerCase()}-${periode.debut.toLocaleDateString('en-CA')}`;

  return (
    <div className="pile">
      <div className="rangee-actions">
        {/* Toutes les ventes passent par la caisse : elles y sont rattachées à la caisse ouverte (espèces attendues justes à la clôture). */}
        {peutVendre && lieu && <button className="bouton bouton-principal" onClick={() => naviguer(cheminBoutique(lieu.id, '/caisse'))}><Icone nom="caisse" taille={20} /> Ouvrir la caisse</button>}
      </div>

      <FiltrePeriode valeur={periode} onChange={setPeriode} />

      <section className="kpis" aria-label="Indicateurs de vente">
        <Kpi titre="Chiffre d’affaires" valeur={`${fcfa(kpi.ca)} F`} fort choisi={filtre === 'toutes'} onClick={() => choisir('toutes')} />
        <Kpi titre="Ventes" valeur={String(kpi.nb)} choisi={false} onClick={() => choisir('toutes')} />
        <Kpi titre="Espèces" valeur={`${fcfa(kpi.especes)} F`} choisi={filtre === 'especes'} onClick={() => choisir('especes')} />
        <Kpi titre="Mobile Money" valeur={`${fcfa(kpi.mobile)} F`} choisi={filtre === 'mobile'} onClick={() => choisir('mobile')} />
        <Kpi titre="Remises" valeur={`${fcfa(kpi.remises)} F`} choisi={filtre === 'remises'} onClick={() => choisir('remises')} />
        {kpi.annulees > 0 && <Kpi titre="Annulées" valeur={String(kpi.annulees)} alerte choisi={filtre === 'annulees'} onClick={() => choisir('annulees')} />}
      </section>

      <div className="stock-filtres">
        <label className="champ champ-recherche"><span className="sr">Rechercher une vente</span><Icone nom="recherche" taille={18} />
          <input value={rechercheF} onChange={(e) => setRechercheF(e.target.value)} placeholder="N° de ticket ou client" inputMode="search" /></label>
        <select value={vendeurF} onChange={(e) => setVendeurF(e.target.value)} aria-label="Filtrer par vendeur">
          <option value="">Tous les vendeurs</option>{Object.entries(noms).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
        <select value={modeF} onChange={(e) => setModeF(e.target.value)} aria-label="Filtrer par moyen de paiement">
          <option value="">Tous les paiements</option><option value="especes">Espèces</option><option value="tmoney">TMoney</option><option value="flooz">Flooz</option>
          <option value="carte">Carte</option><option value="credit">Crédit</option><option value="avoir">Avoir</option></select>
        <button className="bouton bouton-petit" disabled={!visibles.length || sansExport} onClick={() => exporterExcel(nomExport, 'Ventes', colonnesExport, lignesExport())}><Icone nom="tableau" taille={16} /> Excel</button>
        <button className="bouton bouton-petit" disabled={!visibles.length || sansExport} onClick={() => exporterCsv(nomExport, colonnesExport, lignesExport())}><Icone nom="copier" taille={16} /> CSV</button>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <section className="pile-serree" aria-label="Ventes" id="liste-ventes">
        <div className="section-tete">
          <h2 className="titre-section">{TITRE_FILTRE[filtre]} · {periode.libelle}</h2>
          {filtre !== 'toutes' && <button className="lien-discret" onClick={() => setFiltre('toutes')}>Voir toutes les ventes</button>}
        </div>
        {!ventes && <p className="discret" aria-busy="true">Chargement…</p>}
        {ventes && !visibles.length && <div className="vide"><p>{filtre === 'toutes' ? 'Aucune vente sur cette période.' : 'Aucune vente de ce type sur cette période.'}</p></div>}
        {!!visibles.length && (
          <ul className="liste">
            {visibles.map((v) => (
              <li key={v.id} className={'ligne ligne-bouton' + (v.statut !== 'validee' ? ' vente-annulee' : '')} role="button" tabIndex={0}
                onClick={() => setDetail(v)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetail(v); } }}>
                <div className="ligne-principal">
                  <span className="ligne-titre">Ticket {ticket(v)}</span>
                  <span className="discret petit">{[
                    new Date(v.realisee_le).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
                    !lieu ? nomLieu(v.boutique_id) : null, noms[v.vendeur_id],
                    v.client_nom, [v.montant_especes > 0 && 'Espèces', v.montant_mobile > 0 && (v.operateur_mobile === 'flooz' ? 'Flooz' : v.operateur_mobile === 'tmoney' ? 'TMoney' : 'Mobile Money'),
                      (v.montant_carte ?? 0) > 0 && 'Carte', (v.montant_credit ?? 0) > 0 && 'Crédit', (v.montant_avoir ?? 0) > 0 && 'Avoir'].filter(Boolean).join(' + '),
                    v.statut !== 'validee' ? 'Annulée' : null, saisieTardive(v),
                  ].filter(Boolean).join(' · ')}</span>
                </div>
                <strong className="montant">{fcfa(v.total)} F</strong>
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail && <DetailVente vente={detail} ticket={ticket(detail)} lieu={nomLieu(detail.boutique_id)} vendeur={noms[detail.vendeur_id] ?? ''}
        fermer={() => setDetail(null)} voirRecu={() => { setRecu(detail.id); setDetail(null); }} peutRetour={!!lieu && (direction || roleIci === 'gerant')} apres={charger} />}
      {recu && <FenetreRecu venteId={recu} fermer={() => setRecu(null)} />}
    </div>
  );
}

const TITRE_FILTRE = { toutes: 'Ventes', especes: 'Ventes payées en espèces', mobile: 'Ventes payées en Mobile Money', remises: 'Ventes avec remise', annulees: 'Ventes annulées' } as const;

/** Indicateur ; cliquable quand il ouvre le détail des ventes qui le composent. */
function Kpi({ titre, valeur, fort, alerte, choisi, onClick }: { titre: string; valeur: string; fort?: boolean; alerte?: boolean; choisi?: boolean; onClick?: () => void }) {
  const classe = 'kpi' + (fort ? ' kpi-fort' : '') + (alerte ? ' kpi-alerte' : '') + (onClick ? ' kpi-bouton' : '') + (choisi && !fort ? ' kpi-choisi' : '');
  const contenu = <><span className="kpi-titre">{titre}</span><span className="kpi-valeur">{valeur}</span></>;
  return onClick
    ? <button type="button" className={classe} onClick={onClick} aria-pressed={!!choisi} title={'Voir le détail : ' + titre}>{contenu}</button>
    : <div className={classe}>{contenu}</div>;
}

/** Détail d'une vente : articles, paiement, vendeur ; accès à la facture. */
function DetailVente({ vente, ticket, lieu, vendeur, fermer, voirRecu, peutRetour = false, apres }: {
  vente: Vente; ticket: string; lieu: string; vendeur: string; fermer: () => void; voirRecu: () => void; peutRetour?: boolean; apres?: () => Promise<void>;
}) {
  const [retour, setRetour] = useState(false);
  const [erreurAnnul, setErreurAnnul] = useState('');
  // Annuler une vente : la Directrice et l'Assistante seulement.
  const peutAnnuler = useSession().profil?.role === 'super_admin';
  const [annulation, setAnnulation] = useState(false);
  // Annuler la vente : les articles reviennent en stock ; impossible une fois la caisse clôturée (passer par un retour).
  async function annuler() {
    setErreurAnnul('');
    const motif = await demanderTexte('Motif de l’annulation (obligatoire)', '', { titre: `Annuler la vente ${ticket}`, bouton: 'Annuler la vente', danger: true });
    if (motif === null) return;
    if (motif.trim().length < 3) return setErreurAnnul('Indiquez un motif (3 caractères au moins), par exemple « Vente test ».');
    setAnnulation(true);
    const { error } = await supabase.rpc('annuler_vente', { p_vente: vente.id, p_motif: motif.trim() });
    setAnnulation(false);
    if (error) return setErreurAnnul(messageErreur(error));
    await apres?.(); fermer();
  }
  // Effacer une vente annulée (vente test, erreur) : elle quitte la liste, le stock ne bouge pas.
  async function effacer() {
    setErreurAnnul('');
    if (!(await confirmer(`Effacer définitivement le ticket ${ticket} ? Il disparaît de la liste des ventes ; le stock ne change pas. Cette action ne se défait pas.`,
      { titre: 'Effacer la vente', bouton: 'Oui, effacer' }))) return;
    setAnnulation(true);
    const { error } = await supabase.rpc('effacer_vente_annulee', { p_vente: vente.id });
    setAnnulation(false);
    if (error) return setErreurAnnul(messageErreur(error));
    await apres?.(); fermer();
  }
  const [lignes, setLignes] = useState<{ nom: string; quantite: number; prix: number }[] | null>(null);
  useEffect(() => {
    void supabase.from('lignes_vente').select('quantite, prix_unitaire, produit:produits(nom, variante)').eq('vente_id', vente.id)
      .then(({ data }) => setLignes(((data ?? []) as unknown as { quantite: number; prix_unitaire: number; produit: { nom: string; variante: string | null } | null }[])
        .map((x) => ({ nom: [x.produit?.nom, x.produit?.variante].filter(Boolean).join(' '), quantite: x.quantite, prix: x.prix_unitaire }))));
  }, [vente.id]);
  return (
    <div className="voile" onClick={fermer}>
      <div className="feuille fiche-produit" role="dialog" aria-label={'Vente ' + ticket} onClick={(e) => e.stopPropagation()}>
        <div className="chat-liste-tete">
          <div className="pile-serree" style={{ gap: 2 }}>
            <strong className="fiche-titre">Ticket {ticket}</strong>
            <span className="discret petit">{[lieu, vendeur, new Date(vente.realisee_le).toLocaleString('fr-FR'), saisieTardive(vente)].filter(Boolean).join(' · ')}</span>
          </div>
          <button className="bouton-icone" aria-label="Fermer" onClick={fermer}><Icone nom="fermer" taille={20} /></button>
        </div>
        {!lignes && <p className="discret" aria-busy="true">Chargement…</p>}
        {lignes && (
          <ul className="liste">
            {lignes.map((l, i) => (
              <li key={i} className="ligne">
                <div className="ligne-principal"><span className="ligne-titre">{l.nom}</span><span className="discret petit">{l.quantite} × {fcfa(l.prix)} F</span></div>
                <strong className="montant">{fcfa(l.quantite * l.prix)} F</strong>
              </li>
            ))}
          </ul>
        )}
        <dl className="fiche-grille">
          <div><dt>Sous-total</dt><dd>{fcfa(vente.sous_total)} F</dd></div>
          <div><dt>Remise</dt><dd>{fcfa(vente.remise)} F</dd></div>
          <div><dt>Total</dt><dd>{fcfa(vente.total)} F</dd></div>
          <div><dt>Paiement</dt><dd>{[vente.montant_especes > 0 && 'Espèces', vente.montant_mobile > 0 && `${vente.operateur_mobile === 'tmoney' ? 'TMoney' : vente.operateur_mobile === 'flooz' ? 'Flooz' : 'Mobile Money'}${vente.reference_mobile ? ' · ' + vente.reference_mobile : ''}`,
            (vente.montant_carte ?? 0) > 0 && 'Carte', (vente.montant_credit ?? 0) > 0 && `Crédit ${fcfa(vente.montant_credit ?? 0)} F`, (vente.montant_avoir ?? 0) > 0 && 'Avoir'].filter(Boolean).join(' + ') || 'Espèces'}</dd></div>
          {vente.client_nom && <div><dt>Client</dt><dd>{vente.client_nom}</dd></div>}
          <div><dt>Statut</dt><dd className={vente.statut !== 'validee' ? 'attention' : ''}>{vente.statut === 'validee' ? 'Payée' : 'Annulée'}</dd></div>
          {vente.statut !== 'validee' && vente.motif_annulation && <div><dt>Motif</dt><dd>{vente.motif_annulation}</dd></div>}
        </dl>
        <div className="rangee-actions">
          <button className="bouton bouton-principal" onClick={voirRecu}><Icone nom="historique" taille={18} /> Voir la facture et imprimer</button>
          {peutRetour && vente.statut === 'validee' && <button className="bouton" onClick={() => setRetour(true)}><Icone nom="retour" taille={18} /> Retour ou échange</button>}
          {peutAnnuler && vente.statut === 'annulee' && (
            <button className="bouton bouton-danger" disabled={annulation} onClick={() => void effacer()}><Icone nom="corbeille" taille={18} /> {annulation ? 'Effacement…' : 'Effacer la vente'}</button>
          )}
          {peutAnnuler && vente.statut === 'validee' && (
            <button className="bouton bouton-danger" disabled={annulation} onClick={() => void annuler()}><Icone nom="corbeille" taille={18} /> {annulation ? 'Annulation…' : 'Annuler la vente'}</button>
          )}
        </div>
        {peutAnnuler && vente.statut === 'validee' && vente.cloture_id && (
          <p className="discret petit">Caisse déjà clôturée : l’annulation remet les articles en stock, mais le rapport de clôture garde ses chiffres.</p>
        )}
        {erreurAnnul && <p className="alerte alerte-erreur" role="alert">{erreurAnnul}</p>}
        {retour && <FormRetour venteId={vente.id} ticket={ticket} credit={(vente.montant_credit ?? 0) > 0} fermer={() => setRetour(false)} apres={async () => { await apres?.(); }} />}
      </div>
    </div>
  );
}

/** Nouvelle vente depuis la facturation : charge le catalogue et le stock du lieu, puis ouvre le reçu. */
