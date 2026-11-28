import { useCallback, useEffect, useMemo, useState } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import { useLieux } from '../lieux';
import { fcfa } from '../Module';
import { messageErreur, supabase } from '../supabase';
import { demanderTexte } from '../Confirmation';

// Commandes passées sur le site : l'équipe les confirme (le stock est alors retiré),
// les prépare, les livre ou les remet en boutique, enregistre les paiements.

export const STATUTS: Record<string, string> = {
  nouvelle: 'Nouvelle', en_attente_confirmation: 'En attente de confirmation', confirmee: 'Confirmée', en_attente_paiement: 'En attente de paiement',
  payee: 'Payée', en_preparation: 'En préparation', prete: 'Prête au retrait', en_livraison: 'En livraison', livree: 'Livrée / retirée',
  annulee: 'Annulée', refusee: 'Refusée', retournee: 'Retournée', remboursee: 'Remboursée', partiellement_remboursee: 'Partiellement remboursée',
};
const TON: Record<string, string> = {
  nouvelle: 'etat-attente', en_attente_confirmation: 'etat-attente', confirmee: 'etat-info', en_attente_paiement: 'etat-attente', payee: 'etat-ouvert',
  en_preparation: 'etat-info', prete: 'etat-ouvert', en_livraison: 'etat-info', livree: 'etat-ouvert', annulee: 'etat-ferme', refusee: 'etat-refus',
  retournee: 'etat-refus', remboursee: 'etat-ferme', partiellement_remboursee: 'etat-ferme',
};
const SUITES: Record<string, string[]> = {
  nouvelle: ['confirmee', 'en_attente_confirmation', 'refusee', 'annulee'], en_attente_confirmation: ['confirmee', 'refusee', 'annulee'],
  confirmee: ['en_preparation', 'en_attente_paiement', 'payee', 'annulee'], en_attente_paiement: ['payee', 'en_preparation', 'annulee'],
  payee: ['en_preparation', 'remboursee', 'annulee'], en_preparation: ['prete', 'en_livraison', 'annulee'], prete: ['livree', 'annulee'],
  en_livraison: ['livree', 'en_preparation', 'annulee'], livree: ['retournee', 'remboursee', 'partiellement_remboursee'], retournee: ['remboursee', 'partiellement_remboursee'],
};
const PAIEMENT: Record<string, string> = { livraison: 'À la livraison', retrait: 'Au retrait', tmoney: 'TMoney', flooz: 'Flooz', carte: 'Carte', especes: 'Espèces', virement: 'Virement' };
const EN_COURS = ['nouvelle', 'en_attente_confirmation', 'confirmee', 'en_attente_paiement', 'payee', 'en_preparation', 'prete', 'en_livraison'];

interface Commande {
  id: string; numero: string; nom: string; telephone: string; email: string | null; mode: 'livraison' | 'retrait'; adresse: string | null; zone_id: string | null;
  boutique_id: string | null; mode_paiement: string; instructions: string | null; sous_total: number; remise: number; frais_livraison: number; total: number;
  statut: string; stock_retire: boolean; livreur: string | null; retrait_par: string | null; motif: string | null; cree_le: string; maj_le: string;
}

export function CommandesEnLigne({ boutique }: { boutique?: string }) {
  const lieux = useLieux();
  const [liste, setListe] = useState<Commande[] | null>(null);
  const [filtre, setFiltre] = useState<'en_cours' | 'toutes' | string>('en_cours');
  const [q, setQ] = useState('');
  const [ouverte, setOuverte] = useState<Commande | null>(null);
  const charger = useCallback(async () => {
    let r = supabase.from('commandes_en_ligne').select('*').order('cree_le', { ascending: false }).limit(300);
    if (boutique) r = r.eq('boutique_id', boutique);
    const { data } = await r;
    setListe((data ?? []) as Commande[]);
  }, [boutique]);
  useEffect(() => { void charger(); const t = setInterval(() => void charger(), 60_000); return () => clearInterval(t); }, [charger]);
  const visibles = useMemo(() => (liste ?? []).filter((c) => (filtre === 'toutes' || (filtre === 'en_cours' ? EN_COURS.includes(c.statut) : c.statut === filtre))
    && (!q.trim() || [c.numero, c.nom, c.telephone].join(' ').toLowerCase().includes(q.trim().toLowerCase()))), [liste, filtre, q]);
  const nouvelles = (liste ?? []).filter((c) => c.statut === 'nouvelle').length;
  const nomLieu = (id: string | null) => (id ? lieux?.find((l) => l.id === id)?.nom ?? 'Boutique' : 'À attribuer');
  return (
    <section className="carte pile-serree">
      <div className="section-tete"><h2 className="titre-section">Commandes en ligne</h2>
        {nouvelles > 0 && <span className="etat etat-attente">{nouvelles} nouvelle{nouvelles > 1 ? 's' : ''}</span>}</div>
      <div className="grille-champs">
        <label className="champ"><span>Rechercher</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Numéro, nom, téléphone" /></label>
        <label className="champ"><span>Afficher</span>
          <select value={filtre} onChange={(e) => setFiltre(e.target.value)}>
            <option value="en_cours">En cours</option><option value="toutes">Toutes</option>
            {Object.entries(STATUTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></label>
      </div>
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !visibles.length ? <p className="discret">Aucune commande.</p> : (
        <ul className="liste">
          {visibles.map((c) => (
            <li key={c.id}>
              <button className="ligne ligne-bouton" onClick={() => setOuverte(c)}>
                <span className="carte-icone"><Icone nom={c.mode === 'livraison' ? 'transferts' : 'boutiques'} /></span>
                <span className="ligne-principal">
                  <span className="ligne-titre">{c.numero} · {c.nom}</span>
                  <span className="discret petit">{new Date(c.cree_le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · {c.mode === 'livraison' ? 'Livraison' : 'Retrait'} · {nomLieu(c.boutique_id)} · {PAIEMENT[c.mode_paiement]}</span>
                </span>
                <span className="pile-serree" style={{ justifyItems: 'end', gap: 2 }}><strong>{fcfa(c.total)} F</strong><span className={'etat ' + (TON[c.statut] ?? '')}>{STATUTS[c.statut]}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {ouverte && <FicheCommande c={ouverte} nomLieu={nomLieu} lieux={(lieux ?? []).filter((l) => !l.magasin_general)} fermer={() => setOuverte(null)} apres={async () => { await charger(); }} />}
    </section>
  );
}

function FicheCommande({ c, nomLieu, lieux, fermer, apres }: { c: Commande; nomLieu: (id: string | null) => string; lieux: { id: string; nom: string }[]; fermer: () => void; apres: () => Promise<void> }) {
  const [cmd, setCmd] = useState(c);
  const [lignes, setLignes] = useState<{ produit_id: string; nom: string; variante: string | null; prix_unitaire: number; quantite: number }[]>([]);
  const [histo, setHisto] = useState<{ statut: string; note: string | null; cree_le: string }[]>([]);
  const [paiements, setPaiements] = useState<{ id: string; mode: string; montant: number; reference: string | null; statut: string; cree_le: string }[]>([]);
  const [suite, setSuite] = useState('');
  const [note, setNote] = useState('');
  const [boutique, setBoutique] = useState(c.boutique_id ?? '');
  const [livreur, setLivreur] = useState(c.livreur ?? '');
  const [retraitPar, setRetraitPar] = useState('');
  const [pMode, setPMode] = useState(c.mode_paiement === 'livraison' || c.mode_paiement === 'retrait' ? 'especes' : c.mode_paiement);
  const [pMontant, setPMontant] = useState('');
  const [pRef, setPRef] = useState('');
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  const recharger = useCallback(async () => {
    const [cc, l, h, p] = await Promise.all([
      supabase.from('commandes_en_ligne').select('*').eq('id', c.id).single(),
      supabase.from('lignes_commande_en_ligne').select('produit_id, nom, variante, prix_unitaire, quantite').eq('commande_id', c.id),
      supabase.from('historique_commandes').select('statut, note, cree_le').eq('commande_id', c.id).order('cree_le'),
      supabase.from('paiements_commandes').select('id, mode, montant, reference, statut, cree_le').eq('commande_id', c.id).order('cree_le'),
    ]);
    if (cc.data) setCmd(cc.data as Commande);
    setLignes((l.data ?? []) as typeof lignes); setHisto((h.data ?? []) as typeof histo); setPaiements((p.data ?? []) as typeof paiements);
  }, [c.id]);
  useEffect(() => { void recharger(); }, [recharger]);
  const paye = paiements.filter((p) => p.statut === 'confirme').reduce((s, p) => s + p.montant, 0);
  const suites = (SUITES[cmd.statut] ?? []).filter((s) => !(s === 'prete' && cmd.mode !== 'retrait') && !(s === 'en_livraison' && cmd.mode !== 'livraison'));
  async function changer() {
    if (!suite) return;
    setOccupe(true); setErreur('');
    const { error } = await supabase.rpc('commande_changer_statut', { p_commande: cmd.id, p_statut: suite, p_note: note || null,
      p_details: { boutique: boutique || null, livreur: livreur || null, retrait_par: retraitPar || null } });
    setOccupe(false);
    if (error) return setErreur(messageErreur(error));
    setSuite(''); setNote(''); await recharger(); await apres();
  }
  async function payer() {
    setOccupe(true); setErreur('');
    const { error } = await supabase.rpc('commande_enregistrer_paiement', { p_commande: cmd.id, p_mode: pMode, p_montant: Number(pMontant.replace(/[^0-9-]/g, '')), p_reference: pRef || null });
    setOccupe(false);
    if (error) return setErreur(messageErreur(error));
    setPMontant(''); setPRef(''); await recharger(); await apres();
  }
  async function valider(id: string, statut: string) {
    let ref = '';
    if (statut === 'confirme') {
      const t = await demanderTexte('Référence de la transaction (facultatif)', '', { titre: 'Confirmer le paiement', bouton: 'Confirmer' });
      if (t === null) return;
      ref = t;
    }
    setErreur('');
    const { error } = await supabase.rpc('commande_valider_paiement', { p_paiement: id, p_statut: statut, p_reference: ref || null });
    if (error) return setErreur(messageErreur(error));
    await recharger(); await apres();
  }
  const tel = cmd.telephone.replace(/[^0-9+]/g, '');
  return (
    <Fenetre titre={`Commande ${cmd.numero}`} sousTitre={`${STATUTS[cmd.statut]} · ${new Date(cmd.cree_le).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}`} icone="monde" fermer={fermer} large>
      <div className="pile-serree">
        <dl className="fiche-grille">
          <div><dt>Client</dt><dd>{cmd.nom}</dd></div>
          <div><dt>Téléphone</dt><dd><a href={'tel:' + tel}>{cmd.telephone}</a> · <a href={`https://wa.me/${tel.replace('+', '')}`} target="_blank" rel="noopener">WhatsApp</a></dd></div>
          {cmd.email && <div><dt>E-mail</dt><dd>{cmd.email}</dd></div>}
          <div><dt>Réception</dt><dd>{cmd.mode === 'livraison' ? `Livraison : ${cmd.adresse}` : `Retrait à ${nomLieu(cmd.boutique_id)}`}</dd></div>
          <div><dt>Boutique qui prépare</dt><dd>{nomLieu(cmd.boutique_id)}{cmd.stock_retire ? ' · stock retiré' : ''}</dd></div>
          <div><dt>Paiement prévu</dt><dd>{PAIEMENT[cmd.mode_paiement]}</dd></div>
          {cmd.instructions && <div><dt>Instructions</dt><dd>{cmd.instructions}</dd></div>}
          {cmd.livreur && <div><dt>Livreur</dt><dd>{cmd.livreur}</dd></div>}
          {cmd.retrait_par && <div><dt>Retirée par</dt><dd>{cmd.retrait_par}</dd></div>}
          {cmd.motif && <div><dt>Motif</dt><dd>{cmd.motif}</dd></div>}
        </dl>
        <h3 className="fiche-sous-titre">Articles</h3>
        <ul className="liste-simple">
          {lignes.map((l) => <li key={l.produit_id}><span>{l.quantite} × {l.nom}{l.variante ? ` · ${l.variante}` : ''}</span><strong>{fcfa(l.prix_unitaire * l.quantite)} F</strong></li>)}
          {cmd.frais_livraison > 0 && <li><span>Livraison</span><strong>{fcfa(cmd.frais_livraison)} F</strong></li>}
          {cmd.remise > 0 && <li><span>Réduction</span><strong>-{fcfa(cmd.remise)} F</strong></li>}
          <li><span><strong>Total</strong></span><strong>{fcfa(cmd.total)} F</strong></li>
          <li><span>Déjà payé</span><strong>{fcfa(paye)} F</strong></li>
        </ul>

        {suites.length > 0 && (
          <>
            <h3 className="fiche-sous-titre">Étape suivante</h3>
            <div className="rangee-actions" style={{ flexWrap: 'wrap' }}>
              {suites.map((s) => <button key={s} className={'bouton' + (suite === s ? ' bouton-principal' : '')} onClick={() => setSuite(s)}>{STATUTS[s]}</button>)}
            </div>
            {suite && (
              <div className="pile-serree">
                {suite === 'confirmee' && !cmd.stock_retire && (
                  <label className="champ"><span>Boutique qui prépare (le stock y sera retiré)</span>
                    <select value={boutique} onChange={(e) => setBoutique(e.target.value)}>
                      <option value="">Choisir…</option>{lieux.map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}
                    </select></label>
                )}
                {suite === 'en_livraison' && <label className="champ"><span>Livreur</span><input value={livreur} onChange={(e) => setLivreur(e.target.value)} maxLength={80} /></label>}
                {suite === 'livree' && cmd.mode === 'retrait' && <label className="champ"><span>Retirée par</span><input value={retraitPar} onChange={(e) => setRetraitPar(e.target.value)} placeholder={cmd.nom} maxLength={80} /></label>}
                <label className="champ"><span>{['annulee', 'refusee', 'retournee'].includes(suite) ? 'Motif (obligatoire)' : 'Note (facultatif)'}</span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
                <div className="rangee-actions"><button className="bouton bouton-principal" disabled={occupe} onClick={() => void changer()}>Passer à « {STATUTS[suite]} »</button></div>
              </div>
            )}
          </>
        )}

        <h3 className="fiche-sous-titre">Paiements</h3>
        {!paiements.length ? <p className="discret petit">Aucun paiement enregistré.</p> : (
          <ul className="liste-simple">{paiements.map((p) => (
            <li key={p.id}><span>{PAIEMENT[p.mode] ?? p.mode} · {new Date(p.cree_le).toLocaleDateString('fr-FR')}{p.reference ? ` · réf. ${p.reference}` : ''} · <em>{p.statut === 'en_attente' ? 'en attente' : p.statut === 'confirme' ? 'confirmé' : p.statut}</em></span>
              <span className="rangee-actions"><strong>{fcfa(p.montant)} F</strong>
                {p.statut === 'en_attente' && <><button className="bouton" onClick={() => void valider(p.id, 'confirme')}>Confirmer</button><button className="bouton" onClick={() => void valider(p.id, 'echoue')}>Échoué</button></>}
              </span></li>
          ))}</ul>
        )}
        {!['annulee', 'refusee'].includes(cmd.statut) && (
          <div className="grille-champs">
            <label className="champ"><span>Mode</span><select value={pMode} onChange={(e) => setPMode(e.target.value)}>{['especes', 'tmoney', 'flooz', 'carte', 'virement'].map((m) => <option key={m} value={m}>{PAIEMENT[m]}</option>)}</select></label>
            <label className="champ"><span>Montant (négatif : remboursement)</span><input inputMode="numeric" value={pMontant} onChange={(e) => setPMontant(e.target.value)} placeholder={String(Math.max(0, cmd.total - paye))} /></label>
            <label className="champ"><span>Référence</span><input value={pRef} onChange={(e) => setPRef(e.target.value)} maxLength={80} /></label>
            <div className="champ"><span>&nbsp;</span><button className="bouton" disabled={occupe || !pMontant} onClick={() => void payer()}>Enregistrer le paiement</button></div>
          </div>
        )}
        {erreur && <p className="alerte alerte-erreur">{erreur}</p>}

        <h3 className="fiche-sous-titre">Historique</h3>
        <ol className="liste-simple">{histo.map((h, i) => <li key={i}><span>{STATUTS[h.statut] ?? h.statut}{h.note ? ` · ${h.note}` : ''}</span><span className="discret petit">{new Date(h.cree_le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span></li>)}</ol>
      </div>
    </Fenetre>
  );
}

// ---- Réglages de commande : zones de livraison, modes de paiement ----------------
export function ReglagesCommande({ directrice }: { directrice: boolean }) {
  const [zones, setZones] = useState<{ id: string; nom: string; frais: number; delai: string | null; actif: boolean; ordre: number }[]>([]);
  const [r, setR] = useState<{ livraison_active: boolean; retrait_actif: boolean; paiements_site: string[]; commande_minimum: number; message_commande: string } | null>(null);
  const [nouv, setNouv] = useState({ nom: '', frais: '', delai: '' });
  const [etat, setEtat] = useState('');
  const charger = useCallback(async () => {
    const [z, s] = await Promise.all([
      supabase.from('zones_livraison').select('*').order('ordre').order('nom'),
      supabase.from('site_reglages').select('livraison_active, retrait_actif, paiements_site, commande_minimum, message_commande').single(),
    ]);
    setZones((z.data ?? []) as typeof zones); setR(s.data as typeof r);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  async function zone(id: string | null, nom: string, frais: number, delai: string | null, actif: boolean) {
    setEtat('');
    const { error } = await supabase.rpc('enregistrer_zone_livraison', { p_id: id, p_nom: nom, p_frais: frais, p_delai: delai ?? '', p_actif: actif });
    if (error) return setEtat(messageErreur(error));
    await charger();
  }
  async function enregistrer() {
    if (!r) return;
    setEtat('');
    const { error } = await supabase.rpc('enregistrer_site_reglages', { p: r });
    setEtat(error ? messageErreur(error) : 'Réglages de commande enregistrés.');
  }
  if (!r) return null;
  const bascule = (m: string) => setR({ ...r, paiements_site: r.paiements_site.includes(m) ? r.paiements_site.filter((x) => x !== m) : [...r.paiements_site, m] });
  return (
    <section className="carte pile-serree">
      <h2 className="titre-section">Commandes en ligne</h2>
      <label className="case-a-cocher"><input type="checkbox" disabled={!directrice} checked={r.livraison_active} onChange={(e) => setR({ ...r, livraison_active: e.target.checked })} /> Livraison à domicile</label>
      <label className="case-a-cocher"><input type="checkbox" disabled={!directrice} checked={r.retrait_actif} onChange={(e) => setR({ ...r, retrait_actif: e.target.checked })} /> Retrait en boutique</label>
      <h3 className="fiche-sous-titre">Moyens de paiement proposés</h3>
      {(['livraison', 'retrait', 'tmoney', 'flooz', 'carte'] as const).map((m) => (
        <label key={m} className="case-a-cocher"><input type="checkbox" disabled={!directrice} checked={r.paiements_site.includes(m)} onChange={() => bascule(m)} /> {PAIEMENT[m]}{['tmoney', 'flooz', 'carte'].includes(m) && <span className="discret petit"> · l’équipe vérifie le paiement et saisit sa référence (paiement automatique : intégration du prestataire à prévoir)</span>}</label>
      ))}
      <div className="grille-champs">
        <label className="champ"><span>Commande minimum (FCFA)</span><input type="number" min={0} disabled={!directrice} value={r.commande_minimum} onChange={(e) => setR({ ...r, commande_minimum: Number(e.target.value) })} /></label>
        <label className="champ"><span>Message après la commande</span><input maxLength={300} disabled={!directrice} value={r.message_commande} onChange={(e) => setR({ ...r, message_commande: e.target.value })} /></label>
      </div>
      {directrice && <div className="rangee-actions"><button className="bouton bouton-principal" onClick={() => void enregistrer()}>Enregistrer</button></div>}
      <h3 className="fiche-sous-titre">Zones et frais de livraison</h3>
      <ul className="liste">{zones.map((z) => (
        <li key={z.id} className="ligne-reglage"><div className="ligne">
          <div className="ligne-principal"><span className="ligne-titre">{z.nom}</span><span className="discret petit">{z.frais ? fcfa(z.frais) + ' F' : 'Gratuit'}{z.delai ? ` · ${z.delai}` : ''}</span></div>
          {directrice && <button className="bouton" onClick={() => void zone(z.id, z.nom, z.frais, z.delai, !z.actif)}>{z.actif ? 'Désactiver' : 'Activer'}</button>}
        </div></li>
      ))}</ul>
      {directrice && (
        <div className="grille-champs">
          <label className="champ"><span>Nouvelle zone</span><input value={nouv.nom} onChange={(e) => setNouv({ ...nouv, nom: e.target.value })} placeholder="Ex. Lomé centre" /></label>
          <label className="champ"><span>Frais (FCFA)</span><input inputMode="numeric" value={nouv.frais} onChange={(e) => setNouv({ ...nouv, frais: e.target.value })} /></label>
          <label className="champ"><span>Délai</span><input value={nouv.delai} onChange={(e) => setNouv({ ...nouv, delai: e.target.value })} placeholder="24 h" /></label>
          <div className="champ"><span>&nbsp;</span><button className="bouton" disabled={nouv.nom.trim().length < 2} onClick={async () => { await zone(null, nouv.nom, Number(nouv.frais) || 0, nouv.delai, true); setNouv({ nom: '', frais: '', delai: '' }); }}>Ajouter la zone</button></div>
        </div>
      )}
      {etat && <p className="discret" role="status">{etat}</p>}
    </section>
  );
}
