import { useEffect, useState } from 'react';
import { Icone } from './Icone';
import { enseigneDe } from './Marque';
import { partagerFichier, pdfTexte, telecharger, type LignePdf } from './pdf';
import { messageErreur, supabase } from './supabase';
import { chargerReglages, dateReglee, reglages } from './reglages';

// Reçu de vente (ticket de caisse 58 mm, noir et blanc), affiché à l'écran,
// imprimé par le système du téléphone ou par une imprimante thermique Bluetooth
// (ESC/POS), enregistré en PDF, ou partagé (WhatsApp et autres applications).

export interface DonneesRecu {
  numero: string; date: Date; boutique: string; code: string; enseigne: string; logo: string | null;
  adresse: string | null; telBoutique: string | null;
  caissier: string; client: string | null; telephone: string | null;
  lignes: { nom: string; quantite: number; prix: number; remise: number }[];
  sousTotal: number; remise: number; total: number;
  especes: number; mobile: number; operateur: 'tmoney' | 'flooz' | null; reference: string | null;
  carte: number; referenceCarte: string | null; recu: number | null; monnaie: number;
  credit: number; avoir: number; points: number; remiseFidelite: number;
  annulee: boolean;
  /** Vente faite hors connexion, pas encore reçue par la base. */
  provisoire?: boolean;
}

const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n)).replace(/ | /g, ' ');
const LOGOS: Record<string, string> = { maxi: '/marque/maxi-plat.png', bazar: '/marque/bazar-plat.png' };
const OPERATEUR: Record<string, string> = { tmoney: 'TMoney', flooz: 'Flooz' };
const libelleMobile = (r: DonneesRecu) => (r.operateur ? OPERATEUR[r.operateur] : 'Mobile Money');

/** Rassemble tout ce qu'il faut pour le reçu d'une vente. */
export async function chargerRecu(venteId: string): Promise<DonneesRecu> {
  await chargerReglages();
  const { data: v, error } = await supabase.from('ventes')
    .select('id, numero, boutique_id, vendeur_id, sous_total, remise, total, montant_especes, montant_mobile, reference_mobile, operateur_mobile, montant_carte, reference_carte, montant_recu, montant_credit, montant_avoir, points_utilises, remise_fidelite, realisee_le, statut, client_nom, client_telephone')
    .eq('id', venteId).single();
  if (error || !v) throw new Error(messageErreur(error));
  const [l, b, p] = await Promise.all([
    supabase.from('lignes_vente').select('quantite, prix_unitaire, remise, produit:produits(nom, variante)').eq('vente_id', venteId),
    supabase.from('boutiques').select('nom, code, adresse, telephone, enseigne:enseignes(nom)').eq('id', v.boutique_id).single(),
    supabase.from('profils').select('nom_complet').eq('id', v.vendeur_id).single(),
  ]);
  const boutique = b.data as unknown as { nom: string; code: string; adresse: string | null; telephone: string | null; enseigne: { nom: string } | null } | null;
  const enseigne = boutique?.enseigne?.nom ?? 'MAXI Cosmétique';
  const cle = enseigneDe(enseigne);
  const d = new Date(v.realisee_le);
  const jour = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return {
    numero: `${boutique?.code ?? 'V'}-${jour}-${String(v.numero).padStart(5, '0')}`,
    date: d, boutique: boutique?.nom ?? '', code: boutique?.code ?? '', enseigne, logo: cle ? LOGOS[cle] : null,
    adresse: boutique?.adresse ?? null, telBoutique: boutique?.telephone ?? null,
    caissier: (p.data as { nom_complet: string } | null)?.nom_complet ?? '',
    client: v.client_nom ?? null, telephone: v.client_telephone ?? null,
    lignes: ((l.data ?? []) as unknown as { quantite: number; prix_unitaire: number; remise: number | null; produit: { nom: string; variante: string | null } | null }[])
      .map((x) => ({ nom: [x.produit?.nom, x.produit?.variante].filter(Boolean).join(' '), quantite: x.quantite, prix: x.prix_unitaire, remise: x.remise ?? 0 })),
    sousTotal: v.sous_total, remise: v.remise, total: v.total,
    especes: v.montant_especes, mobile: v.montant_mobile, operateur: v.operateur_mobile ?? null, reference: v.reference_mobile,
    carte: v.montant_carte ?? 0, referenceCarte: v.reference_carte ?? null,
    credit: v.montant_credit ?? 0, avoir: v.montant_avoir ?? 0, points: v.points_utilises ?? 0, remiseFidelite: v.remise_fidelite ?? 0,
    recu: v.montant_recu ?? null, monnaie: Math.max(0, (v.montant_recu ?? v.montant_especes) - v.montant_especes),
    annulee: v.statut !== 'validee',
  };
}

const dateTicket = (d: Date) => dateReglee(d);
const lignesDe = (t: string) => t.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

/** Le ticket en lignes de texte : sert au PDF, à WhatsApp et à l'imprimante Bluetooth. */
export function lignesTicket(r: DonneesRecu, largeur = 40): LignePdf[] {
  const col = (g: string, d: string) => g + ' '.repeat(Math.max(1, largeur - g.length - d.length)) + d;
  const trait = { t: '-'.repeat(largeur) };
  const sortie: LignePdf[] = [{ t: r.enseigne.toUpperCase(), gras: true, centre: true }, { t: r.boutique, centre: true }];
  if (r.adresse) sortie.push({ t: r.adresse, centre: true });
  if (r.telBoutique) sortie.push({ t: 'Tél. ' + r.telBoutique, centre: true });
  for (const x of lignesDe(reglages().ticket_entete)) sortie.push({ t: x, centre: true });
  sortie.push(trait, { t: 'Ticket : ' + r.numero }, { t: 'Date : ' + dateTicket(r.date) });
  if (reglages().ticket_afficher_caissier) sortie.push({ t: 'Caissier : ' + r.caissier });
  if (r.client) sortie.push({ t: 'Client : ' + r.client + (r.telephone ? ' ' + r.telephone : '') });
  sortie.push(trait);
  for (const l of r.lignes) {
    sortie.push({ t: l.nom });
    sortie.push({ t: col('', `${l.quantite} x ${fcfa(l.prix)} = ${fcfa(l.prix * l.quantite)}`) });
    if (l.remise > 0) sortie.push({ t: col('  Remise article', '-' + fcfa(l.remise)) });
  }
  sortie.push(trait, { t: col('Sous-total', fcfa(r.sousTotal) + ' FCFA') });
  if (r.remise > 0) sortie.push({ t: col('Remises', '-' + fcfa(r.remise) + ' FCFA') });
  if (r.points > 0) sortie.push({ t: col(`  dont ${r.points} point(s) fidélité`, '-' + fcfa(r.remiseFidelite)) });
  sortie.push({ t: col('TOTAL', fcfa(r.total) + ' FCFA'), gras: true }, trait);
  if (r.especes > 0) sortie.push({ t: col('Espèces', fcfa(r.especes) + ' FCFA') });
  if (r.mobile > 0) sortie.push({ t: col(libelleMobile(r), fcfa(r.mobile) + ' FCFA') }, ...(r.reference ? [{ t: col('  Réf.', r.reference) }] : []));
  if (r.credit > 0) sortie.push({ t: col('À crédit', fcfa(r.credit) + ' FCFA'), gras: true });
  if (r.avoir > 0) sortie.push({ t: col('Avoir', fcfa(r.avoir) + ' FCFA') });
  if (r.carte > 0) sortie.push({ t: col('Carte bancaire', fcfa(r.carte) + ' FCFA') }, ...(r.referenceCarte ? [{ t: col('  Autorisation', r.referenceCarte) }] : []));
  if (r.especes > 0 && r.recu != null) {
    sortie.push({ t: col('Montant reçu', fcfa(r.recu) + ' FCFA') }, { t: col('Monnaie rendue', fcfa(r.monnaie) + ' FCFA'), gras: true });
  }
  if (r.provisoire) sortie.push({ t: 'TICKET PROVISOIRE (hors connexion)', gras: true });
  sortie.push({ t: 'STATUT : ' + (r.annulee ? 'ANNULÉE' : r.credit > 0 ? 'PAYÉ EN PARTIE À CRÉDIT' : 'PAYÉ') }, trait);
  for (const x of lignesDe(reglages().ticket_pied)) sortie.push({ t: x, centre: true });
  for (const x of lignesDe(reglages().ticket_mentions)) sortie.push({ t: x, centre: true });
  return sortie;
}

/** Le ticket tel qu'il sortira de l'imprimante (aperçu à l'écran et impression système). */
export function Ticket({ r }: { r: DonneesRecu }) {
  return (
    <div className="ticket" aria-label={'Reçu ' + r.numero}>
      {r.logo && <img className="ticket-logo" src={r.logo} alt="" />}
      <p className="ticket-enseigne">{r.enseigne.toUpperCase()}</p>
      <p className="ticket-centre">{r.boutique}</p>
      {r.adresse && <p className="ticket-centre">{r.adresse}</p>}
      {r.telBoutique && <p className="ticket-centre">Tél. {r.telBoutique}</p>}
      {lignesDe(reglages().ticket_entete).map((x, i) => <p key={'e' + i} className="ticket-centre">{x}</p>)}
      <hr />
      <p>Ticket : {r.numero}</p>
      <p>Date : {dateTicket(r.date)}</p>
      {reglages().ticket_afficher_caissier && <p>Caissier : {r.caissier}</p>}
      {r.client && <p>Client : {r.client}{r.telephone ? ` · ${r.telephone}` : ''}</p>}
      <hr />
      <table>
        <thead><tr><th>Article</th><th>Qté</th><th>P.U</th><th>Tot</th></tr></thead>
        <tbody>
          {r.lignes.map((l, i) => (
            <tr key={i}>
              <td>{l.nom}{l.remise > 0 && <><br /><small>Remise -{fcfa(l.remise)}</small></>}</td>
              <td>{l.quantite}</td><td>{fcfa(l.prix)}</td><td>{fcfa(l.prix * l.quantite - l.remise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr />
      <p className="ticket-droite">Sous-total : {fcfa(r.sousTotal)} FCFA</p>
      {r.remise > 0 && <p className="ticket-droite">Remises : -{fcfa(r.remise)} FCFA{r.points > 0 ? ` (dont ${r.points} point(s))` : ''}</p>}
      <p className="ticket-droite ticket-total">TOTAL : {fcfa(r.total)} FCFA</p>
      <hr />
      {r.especes > 0 && <p className="ticket-droite">Espèces : {fcfa(r.especes)} FCFA</p>}
      {r.mobile > 0 && <p className="ticket-droite">{libelleMobile(r)} : {fcfa(r.mobile)} FCFA{r.reference ? ` (réf. ${r.reference})` : ''}</p>}
      {r.credit > 0 && <p className="ticket-droite ticket-total">À crédit : {fcfa(r.credit)} FCFA</p>}
      {r.avoir > 0 && <p className="ticket-droite">Avoir : {fcfa(r.avoir)} FCFA</p>}
      {r.carte > 0 && <p className="ticket-droite">Carte : {fcfa(r.carte)} FCFA{r.referenceCarte ? ` (aut. ${r.referenceCarte})` : ''}</p>}
      {r.especes > 0 && r.recu != null && <>
        <p className="ticket-droite">Montant reçu : {fcfa(r.recu)} FCFA</p>
        <p className="ticket-droite ticket-total">Monnaie rendue : {fcfa(r.monnaie)} FCFA</p>
      </>}
      {r.provisoire && <p className="ticket-centre ticket-total">TICKET PROVISOIRE (hors connexion)</p>}
      <p className="ticket-droite">STATUT : {r.annulee ? 'ANNULÉE' : r.credit > 0 ? 'PAYÉ EN PARTIE À CRÉDIT' : 'PAYÉ'}</p>
      <hr />
      {lignesDe(reglages().ticket_pied).map((x, i) => <p key={'p' + i} className="ticket-centre">{x}</p>)}
      {lignesDe(reglages().ticket_mentions).map((x, i) => <p key={'m' + i} className="ticket-centre petit">{x}</p>)}
    </div>
  );
}

// ---- Impression Bluetooth (ESC/POS) -------------------------------------------
// Services des imprimantes thermiques Bluetooth basse consommation les plus courantes.
const SERVICES = ['000018f0-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', '0000ff00-0000-1000-8000-00805f9b34fb'];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let caracteristique: any = null;

export const bluetoothDisponible = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

// Les petites imprimantes ne connaissent pas les accents : on les retire.
const ascii = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E\n]/g, '');

/** Logo en image tramée noir et blanc (commande GS v 0), 192 points de large. */
async function logoRaster(url: string): Promise<Uint8Array | null> {
  try {
    const img = new Image(); img.src = url; await img.decode();
    const w = 192, h = Math.round((img.height / img.width) * w);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data, octets = w / 8, sortie = new Uint8Array(8 + octets * h);
    sortie.set([0x1d, 0x76, 0x30, 0, octets & 0xff, octets >> 8, h & 0xff, h >> 8]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, gris = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
      if (gris < 200) sortie[8 + y * octets + (x >> 3)] |= 0x80 >> (x & 7);
    }
    return sortie;
  } catch { return null; }
}

async function octetsTicket(r: DonneesRecu) {
  const enc = new TextEncoder();
  const morceaux: Uint8Array[] = [];
  const brut = (...b: number[]) => morceaux.push(new Uint8Array(b));
  brut(0x1b, 0x40);                              // initialisation
  if (r.logo) { brut(0x1b, 0x61, 1); const l = await logoRaster(r.logo); if (l) morceaux.push(l, enc.encode('\n')); }
  for (const l of lignesTicket(r, 32)) {
    brut(0x1b, 0x61, l.centre ? 1 : 0, 0x1b, 0x45, l.gras ? 1 : 0);
    morceaux.push(enc.encode(ascii(l.t) + '\n'));
  }
  brut(0x1b, 0x45, 0); morceaux.push(enc.encode('\n\n\n'));
  brut(0x1d, 0x56, 0x42, 0);                     // coupe (ignorée si l'imprimante n'en a pas)
  const total = morceaux.reduce((s, m) => s + m.length, 0), tout = new Uint8Array(total);
  let i = 0; for (const m of morceaux) { tout.set(m, i); i += m.length; }
  return tout;
}

/** Envoie le ticket à l'imprimante Bluetooth (la demande d'appairage ne s'affiche qu'au premier envoi). */
export async function imprimerBluetooth(r: DonneesRecu) {
  if (!bluetoothDisponible()) throw new Error('Ce navigateur ne gère pas le Bluetooth : utilisez Chrome sur Android, ou « Imprimer ».');
  if (!caracteristique?.service?.device?.gatt?.connected) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const appareil = await (navigator as any).bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
    const serveur = await appareil.gatt.connect();
    caracteristique = null;
    for (const uuid of SERVICES) {
      try {
        const service = await serveur.getPrimaryService(uuid);
        for (const c of await service.getCharacteristics()) {
          if (c.properties.write || c.properties.writeWithoutResponse) { caracteristique = c; break; }
        }
      } catch { /* service absent sur cette imprimante */ }
      if (caracteristique) break;
    }
    if (!caracteristique) throw new Error('Imprimante non reconnue : essayez « Imprimer » avec l’appli de l’imprimante.');
  }
  const donnees = await octetsTicket(r);
  for (let i = 0; i < donnees.length; i += 100) {
    const bloc = donnees.slice(i, i + 100);
    if (caracteristique.properties.writeWithoutResponse) await caracteristique.writeValueWithoutResponse(bloc);
    else await caracteristique.writeValue(bloc);
  }
}

// ---- PDF et WhatsApp ----------------------------------------------------------
export const pdfRecu = (r: DonneesRecu) => pdfTexte(lignesTicket(r, 40), 40);

/** Numéro WhatsApp au format international (Togo par défaut pour un numéro à 8 chiffres). */
export function numeroWhatsapp(tel: string | null) {
  const chiffres = (tel ?? '').replace(/[^0-9]/g, '').replace(/^00/, '');
  if (!chiffres) return '';
  return chiffres.length === 8 ? '228' + chiffres : chiffres;
}

/** Fenêtre du reçu : aperçu, impression, PDF, partage. */
export function FenetreRecu({ venteId, fermer, donnees }: { venteId: string; fermer: () => void; donnees?: DonneesRecu }) {
  const [r, setR] = useState<DonneesRecu | null>(donnees ?? null);
  const [erreur, setErreur] = useState('');
  const [etat, setEtat] = useState('');
  useEffect(() => { if (!donnees) chargerRecu(venteId).then(setR).catch((e) => setErreur(e.message)); }, [venteId, donnees]);

  async function bluetooth() {
    if (!r) return;
    setEtat('Envoi à l’imprimante…'); setErreur('');
    try { await imprimerBluetooth(r); setEtat('Reçu imprimé.'); }
    catch (e) { setEtat(''); setErreur((e as Error).message.includes('cancelled') ? 'Aucune imprimante choisie.' : (e as Error).message); }
  }
  async function partager() {
    if (!r) return;
    const resultat = await partagerFichier(pdfRecu(r), `ticket-${r.numero}.pdf`, 'Ticket ' + r.numero);
    if (resultat === 'telecharge') setEtat('Ce navigateur ne partage pas de fichier : le PDF a été téléchargé.');
  }
  function whatsapp() {
    if (!r) return;
    const texte = lignesTicket(r, 32).map((l) => l.t).join('\n');
    const numero = numeroWhatsapp(r.telephone);
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(texte)}`, '_blank', 'noopener');
  }

  return (
    <div className="voile" onClick={fermer}>
      <div className="feuille fenetre-recu" role="dialog" aria-label="Reçu" onClick={(e) => e.stopPropagation()}>
        <div className="chat-liste-tete">
          <strong>Reçu</strong>
          <button className="bouton-icone" aria-label="Fermer" onClick={fermer}><Icone nom="fermer" taille={20} /></button>
        </div>
        {!r && !erreur && <p className="discret" aria-busy="true">Préparation du reçu…</p>}
        {r && <div className="zone-impression"><Ticket r={r} /></div>}
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        {etat && <p className="alerte alerte-succes" role="status">{etat}</p>}
        {r && (
          <div className="rangee-actions recu-actions">
            {bluetoothDisponible() && <button className="bouton bouton-principal" onClick={bluetooth}><Icone nom="caisse" taille={18} /> Imprimer en Bluetooth</button>}
            <button className="bouton" onClick={() => window.print()}><Icone nom="caisse" taille={18} /> Imprimer</button>
            <button className="bouton" onClick={() => telecharger(pdfRecu(r), `ticket-${r.numero}.pdf`)}><Icone nom="facture" taille={18} /> PDF</button>
            <button className="bouton" onClick={whatsapp}><Icone nom="messages" taille={18} /> WhatsApp{r.telephone ? '' : '…'}</button>
            <button className="bouton" onClick={partager}><Icone nom="sortie" taille={18} /> Partager</button>
          </div>
        )}
      </div>
    </div>
  );
}
