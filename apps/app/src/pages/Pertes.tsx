import { useCallback, useEffect, useState } from 'react';
import { exporterExcel, exporterPdf, type Colonne } from '../exports';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { FiltrePeriode, periodeMois, type Periode } from '../Periode';
import { messageErreur, supabase } from '../supabase';
import { executerOuGarder } from '../fileVentes';
import type { Categorie, Produit } from './Stock';
import { ChampScan, compresser } from './StockPlus';

// Pertes, casses et produits retirés : toute l'équipe déclare (nature, quantité, lot,
// motif, observation, photo) ; la gérante, le gestionnaire de stock ou la direction
// valide, et c'est alors seulement que le stock baisse. Historique complet d'un produit.

export const NATURES: { cle: string; titre: string; icone: string }[] = [
  { cle: 'endommage', titre: 'Endommagé', icone: 'alerte' }, { cle: 'casse', titre: 'Cassé', icone: 'corbeille' },
  { cle: 'perime', titre: 'Périmé', icone: 'calendrier' }, { cle: 'perdu', titre: 'Perdu', icone: 'recherche' },
  { cle: 'vole', titre: 'Volé', icone: 'cadenas' }, { cle: 'demonstration', titre: 'Test ou démonstration', icone: 'oeil' },
  { cle: 'offert', titre: 'Offert', icone: 'ajouter' }, { cle: 'retire', titre: 'Retiré de la vente', icone: 'sortie' },
];
const titreNature = (c: string) => NATURES.find((n) => n.cle === c)?.titre ?? c;
const fcfa = (n: number | string | null | undefined) => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n ?? 0)));
const quand = (d: string) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const nomProduit = (p: Pick<Produit, 'nom' | 'variante'>) => [p.nom, p.variante].filter(Boolean).join(' ');

interface Perte {
  id: string; numero: number; produit_id: string; lot_id: string | null; nature: string; quantite: number; motif: string; observation: string | null;
  photo: string | null; statut: 'en_attente' | 'validee' | 'refusee'; declare_le: string; decide_le: string | null; motif_refus: string | null; valeur: number | null;
  declarant: { nom_complet: string } | null; decideur: { nom_complet: string } | null;
}

export function Pertes({ lieu, produits, categories, peutValider }: { lieu: Lieu; produits: Produit[]; categories: Categorie[]; peutValider: boolean }) {
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [liste, setListe] = useState<Perte[] | null>(null);
  const [statut, setStatut] = useState('');
  const [nature, setNature] = useState('');
  const [categorie, setCategorie] = useState('');
  const [declarer, setDeclarer] = useState(false);
  const [refus, setRefus] = useState<Perte | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  const charger = useCallback(async () => {
    const { data, error } = await supabase.from('pertes')
      .select('*, declarant:profils!pertes_declare_par_fkey(nom_complet), decideur:profils!pertes_decide_par_fkey(nom_complet)')
      .eq('boutique_id', lieu.id).gte('declare_le', periode.debut.toISOString()).lt('declare_le', periode.fin.toISOString())
      .order('declare_le', { ascending: false }).limit(500);
    if (error) setErreur(messageErreur(error));
    setListe((data ?? []) as unknown as Perte[]);
  }, [lieu.id, periode]);
  useEffect(() => { void charger(); }, [charger]);
  const produit = (id: string) => produits.find((p) => p.id === id);
  const racine = (id?: string) => { const c = categories.find((x) => x.id === id); return c?.parent_id ?? c?.id; };
  const visibles = (liste ?? []).filter((p) => (!statut || p.statut === statut) && (!nature || p.nature === nature)
    && (!categorie || racine(produit(p.produit_id)?.categorie_id) === categorie));
  const validees = visibles.filter((p) => p.statut === 'validee');
  const aValider = (liste ?? []).filter((p) => p.statut === 'en_attente').length;
  async function decider(p: Perte, ok: boolean, motif?: string) {
    setErreur('');
    const { error } = await supabase.rpc('decider_perte', { p_perte: p.id, p_valider: ok, p_motif: motif ?? null });
    if (error) return setErreur(messageErreur(error));
    setRefus(null); await charger();
  }
  async function voirPhoto(chemin: string) {
    const { data } = await supabase.storage.from('pertes').createSignedUrl(chemin, 600);
    setPhoto(data?.signedUrl ?? null);
  }
  async function rapport(format: 'pdf' | 'excel') {
    const { data, error } = await supabase.rpc('rapport', { p_type: 'pertes', p_boutique: lieu.id, p_debut: periode.debut.toISOString(), p_fin: periode.fin.toISOString() });
    if (error) return setErreur(messageErreur(error));
    const colonnes: Colonne[] = [{ cle: 'numero', titre: 'N°', nombre: true }, { cle: 'date', titre: 'Date' }, { cle: 'produit', titre: 'Produit' }, { cle: 'categorie', titre: 'Catégorie' },
      { cle: 'nature', titre: 'Nature' }, { cle: 'quantite', titre: 'Qté', nombre: true }, { cle: 'valeur', titre: 'Valeur', nombre: true }, { cle: 'statut', titre: 'Statut' }, { cle: 'motif', titre: 'Motif' }];
    const lignes = (data ?? []) as Record<string, unknown>[];
    const nom = `pertes-${lieu.code.toLowerCase()}-${periode.debut.toLocaleDateString('en-CA')}`;
    const cols = lignes.length && !('valeur' in lignes[0]) ? colonnes.filter((c) => c.cle !== 'valeur') : colonnes;
    if (format === 'pdf') exporterPdf(nom, 'Rapport des pertes', `${lieu.nom} · ${periode.libelle}`, cols, lignes,
      { numero: '', date: 'Total', quantite: lignes.reduce((s, l) => s + Number(l.quantite ?? 0), 0), valeur: lignes.reduce((s, l) => s + Number(l.valeur ?? 0), 0) });
    else exporterExcel(nom, 'Pertes', cols, lignes);
  }
  return (
    <section className="pile-serree">
      <div className="rangee-actions">
        <button className="bouton bouton-principal" onClick={() => setDeclarer(true)}><Icone nom="alerte" taille={18} /> Déclarer une perte</button>
        {peutValider && <><button className="bouton" onClick={() => void rapport('pdf')}><Icone nom="facture" taille={16} /> Rapport PDF</button>
          <button className="bouton" onClick={() => void rapport('excel')}><Icone nom="tableau" taille={16} /> Excel</button></>}
      </div>
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      <section className="kpis" aria-label="Résumé des pertes">
        <button className={'kpi kpi-bouton' + (aValider ? ' kpi-alerte' : '')} onClick={() => setStatut(statut === 'en_attente' ? '' : 'en_attente')}><span className="kpi-titre">À valider</span><span className="kpi-valeur">{aValider}</span></button>
        <div className="kpi"><span className="kpi-titre">Unités perdues (validées)</span><span className="kpi-valeur">{validees.reduce((s, p) => s + p.quantite, 0)}</span></div>
        <div className="kpi"><span className="kpi-titre">Valeur au prix d’achat</span><span className="kpi-valeur">{fcfa(validees.reduce((s, p) => s + Number(p.valeur ?? 0), 0))} F</span></div>
      </section>
      <div className="stock-filtres">
        <select value={statut} onChange={(e) => setStatut(e.target.value)} aria-label="Statut"><option value="">Tous les statuts</option><option value="en_attente">À valider</option><option value="validee">Validées</option><option value="refusee">Refusées</option></select>
        <select value={nature} onChange={(e) => setNature(e.target.value)} aria-label="Nature"><option value="">Toutes les natures</option>{NATURES.map((n) => <option key={n.cle} value={n.cle}>{n.titre}</option>)}</select>
        <select value={categorie} onChange={(e) => setCategorie(e.target.value)} aria-label="Catégorie"><option value="">Toutes les catégories</option>{categories.filter((c) => !c.parent_id).map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}</select>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {!liste ? <p className="discret" aria-busy="true">Chargement…</p> : !visibles.length ? <div className="vide"><p>Aucune perte sur cette période.</p></div> : (
        <ul className="liste">
          {visibles.map((p) => {
            const pr = produit(p.produit_id);
            return (
              <li key={p.id} className={'ligne ligne-perte perte-' + p.statut}>
                <div className="ligne-principal">
                  <span className="ligne-titre">{pr ? nomProduit(pr) : 'Produit'} · {p.quantite} u. <span className="puce">{titreNature(p.nature)}</span></span>
                  <span className="discret petit">{[`n° ${p.numero}`, quand(p.declare_le), p.declarant?.nom_complet, p.motif, p.observation,
                    p.statut === 'validee' ? `validée par ${p.decideur?.nom_complet ?? ''}${p.valeur != null ? ` · ${fcfa(p.valeur)} F` : ''}` : p.statut === 'refusee' ? `refusée : ${p.motif_refus}` : 'à valider'].filter(Boolean).join(' · ')}</span>
                </div>
                <span className="rangee-actions">
                  {p.photo && <button className="outil-rond" title="Voir la photo" aria-label="Voir la photo" onClick={() => void voirPhoto(p.photo!)}><Icone nom="oeil" taille={16} /></button>}
                  {p.statut === 'en_attente' && peutValider && <>
                    <button className="bouton bouton-petit bouton-principal" onClick={() => void decider(p, true)}>Valider</button>
                    <button className="bouton bouton-petit" onClick={() => setRefus(p)}>Refuser</button>
                  </>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {declarer && <FormPerte lieu={lieu} produits={produits} peutValider={peutValider} fermer={() => setDeclarer(false)} apres={async () => { setDeclarer(false); await charger(); }} />}
      {refus && <RefusPerte fermer={() => setRefus(null)} envoyer={(m) => decider(refus, false, m)} />}
      {photo && <Fenetre titre="Photo justificative" icone="oeil" fermer={() => setPhoto(null)}><img src={photo} alt="Photo de la perte" className="photo-perte" /></Fenetre>}
    </section>
  );
}

function RefusPerte({ fermer, envoyer }: { fermer: () => void; envoyer: (m: string) => Promise<void> }) {
  const [m, setM] = useState('');
  return (
    <Fenetre titre="Refuser la déclaration" icone="alerte" fermer={fermer}
      pied={<><button className="bouton" onClick={fermer}>Retour</button><button className="bouton bouton-danger" disabled={m.trim().length < 3} onClick={() => void envoyer(m.trim())}>Refuser</button></>}>
      <label className="champ"><span>Motif du refus</span><input value={m} onChange={(e) => setM(e.target.value)} maxLength={200} autoFocus placeholder="ex. Produit retrouvé en réserve" /></label>
    </Fenetre>
  );
}

function FormPerte({ lieu, produits, peutValider, fermer, apres }: { lieu: Lieu; produits: Produit[]; peutValider: boolean; fermer: () => void; apres: () => Promise<void> }) {
  const [p, setP] = useState<Produit | null>(null);
  const [nature, setNature] = useState('casse');
  const [quantite, setQuantite] = useState('1');
  const [lot, setLot] = useState('');
  const [lots, setLots] = useState<{ id: string; numero_lot: string | null; peremption: string | null; quantite_restante: number }[]>([]);
  const [stock, setStock] = useState<number | null>(null);
  const [motif, setMotif] = useState('');
  const [observation, setObservation] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [valider, setValider] = useState(peutValider);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  useEffect(() => {
    setLots([]); setLot(''); setStock(null);
    if (!p) return;
    void Promise.all([
      supabase.from('lots').select('id, numero_lot, peremption, quantite_restante').eq('boutique_id', lieu.id).eq('produit_id', p.id).gt('quantite_restante', 0).order('peremption'),
      supabase.from('stocks').select('quantite').eq('boutique_id', lieu.id).eq('produit_id', p.id).maybeSingle(),
    ]).then(([l, s]) => { setLots((l.data ?? []) as typeof lots); setStock((s.data as { quantite: number } | null)?.quantite ?? 0); });
  }, [p, lieu.id]);
  async function envoyer() {
    setErreur('');
    if (!p) return setErreur('Scannez ou choisissez le produit.');
    const q = Math.floor(Number(quantite));
    if (!q || q <= 0) return setErreur('La quantité est un nombre entier positif.');
    if (motif.trim().length < 3) return setErreur('Indiquez le motif.');
    if (photo && !navigator.onLine) return setErreur('Sans réseau, la photo ne peut pas partir : retirez-la pour déclarer la perte maintenant, ou attendez le réseau.');
    setEnvoi(true);
    let chemin: string | null = null;
    if (photo) {
      try {
        const blob = await compresser(photo);
        chemin = `${lieu.id}/${crypto.randomUUID()}.webp`;
        const { error } = await supabase.storage.from('pertes').upload(chemin, blob, { contentType: 'image/webp' });
        if (error) throw new Error(error.message);
      } catch (e) { setEnvoi(false); return setErreur('Photo non envoyée : ' + (e as Error).message); }
    }
    const args = { boutique: lieu.id, produit: p.id, quantite: q, nature, motif: motif.trim(), observation: observation.trim() || null, lot: lot || null, valider: peutValider && valider };
    // Avec une photo, l'envoi est direct ; sans photo, la perte peut être gardée si le réseau manque.
    const { error } = chemin
      ? await supabase.rpc('declarer_perte_detaillee', { p: { ...args, photo: chemin } })
      : await executerOuGarder({ nature: 'perte', lieu, libelle: `${q} × ${nomProduit(p)} (${motif.trim()})`, args }).then((r) => ({ error: r.erreur ? { message: r.erreur } : null }));
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  return (
    <Fenetre titre="Déclarer une perte" sousTitre={peutValider ? 'Validée tout de suite si vous le cochez.' : 'Une responsable la validera ; le stock ne baisse qu’à ce moment-là.'} icone="alerte" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <button className="bouton" onClick={fermer}>Annuler</button>
        <button className="bouton bouton-principal" disabled={envoi} onClick={() => void envoyer()}>{envoi ? 'Envoi…' : peutValider && valider ? 'Déclarer et valider' : 'Déclarer'}</button></>}>
      <div className="formulaire">
        {p ? (
          <div className="client-choisi"><span className="pile-serree" style={{ gap: 0 }}><strong>{nomProduit(p)}</strong><small className="discret">{stock ?? '…'} en stock ici</small></span>
            <button type="button" className="outil-rond" title="Changer de produit" aria-label="Changer de produit" onClick={() => setP(null)}><Icone nom="fermer" taille={16} /></button></div>
        ) : <ChampScan produits={produits} surProduit={setP} />}
        <div className="puces-categories" role="group" aria-label="Nature de la perte">
          {NATURES.map((n) => <button key={n.cle} type="button" className="puce-categorie" aria-pressed={nature === n.cle} onClick={() => setNature(n.cle)}>{n.titre}</button>)}
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Quantité</span><input type="number" min={1} inputMode="numeric" value={quantite} onChange={(e) => setQuantite(e.target.value)} /></label>
          {!!lots.length && <label className="champ"><span>Lot <span className="discret">(facultatif)</span></span>
            <select value={lot} onChange={(e) => setLot(e.target.value)}><option value="">Le plus proche de sa péremption</option>
              {lots.map((l) => <option key={l.id} value={l.id}>Lot {l.numero_lot ?? 'sans n°'}{l.peremption ? ` · ${new Date(l.peremption).toLocaleDateString('fr-FR')}` : ''} · {l.quantite_restante} u.</option>)}</select></label>}
        </div>
        <label className="champ"><span>Motif <span className="requis">*</span></span><input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={200} placeholder="ex. Tombé du présentoir" /></label>
        <label className="champ"><span>Observation</span><textarea value={observation} onChange={(e) => setObservation(e.target.value)} maxLength={500} rows={2} /></label>
        <label className="champ"><span>Photo justificative <span className="discret">(facultatif)</span></span>
          <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} /></label>
        {peutValider && <label className="case"><input type="checkbox" checked={valider} onChange={(e) => setValider(e.target.checked)} /> Valider tout de suite (le stock baisse maintenant)</label>}
      </div>
    </Fenetre>
  );
}

// ---- Historique complet d'un produit -----------------------------------------------------------
export const LIBELLE_TYPE: Record<string, string> = {
  reception: 'Achat (réception)', vente: 'Vente', annulation_vente: 'Vente annulée', retour_client: 'Retour client',
  transfert_sortie: 'Transfert envoyé', transfert_entree: 'Transfert reçu', inventaire: 'Correction', perte: 'Perte',
  offert: 'Offert', demonstration: 'Démonstration',
};
export const libelleMouvement = (type: string, quantite: number) =>
  type === 'inventaire' ? (quantite > 0 ? 'Correction en plus' : 'Correction en moins') : LIBELLE_TYPE[type] ?? type;

export function HistoriqueProduit({ produit, lieu }: { produit: string; lieu?: string }) {
  const [tout, setTout] = useState(!lieu);
  const [lignes, setLignes] = useState<{ id: number; cree_le: string; lieu: string; type: string; quantite: number; stock_apres: number; motif: string | null; auteur: string | null; numero_lot: string | null }[] | null>(null);
  useEffect(() => {
    setLignes(null);
    void supabase.rpc('historique_produit', { p_produit: produit, p_lieu: tout ? null : lieu ?? null })
      .then(({ data }) => setLignes((data ?? []) as NonNullable<typeof lignes>));
  }, [produit, lieu, tout]);
  return (
    <div className="pile-serree">
      {lieu && <label className="case"><input type="checkbox" checked={tout} onChange={(e) => setTout(e.target.checked)} /> Tous les lieux que je vois</label>}
      {!lignes ? <p className="discret" aria-busy="true">Chargement…</p> : !lignes.length ? <p className="discret petit">Aucun mouvement.</p> : (
        <ul className="liste-simple historique-produit">
          {lignes.map((l) => (
            <li key={l.id}>
              <span className="pile-serree" style={{ gap: 0 }}><strong>{libelleMouvement(l.type, l.quantite)}</strong>
                <small className="discret">{[quand(l.cree_le), tout ? l.lieu : null, l.auteur, l.motif, l.numero_lot && `lot ${l.numero_lot}`].filter(Boolean).join(' · ')}</small></span>
              <span className="pile-serree" style={{ gap: 0, textAlign: 'right' }}><strong className={l.quantite > 0 ? 'vert' : 'rouge'}>{l.quantite > 0 ? '+' : ''}{l.quantite}</strong><small className="discret">stock {l.stock_apres}</small></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
