import { useEffect, useMemo, useState } from 'react';
import { FORMATS, parPage, pdfEtiquettes, type Etiquette, type FormatEtiquette } from '../etiquettes';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { telecharger } from '../pdf';
import { messageErreur, supabase } from '../supabase';
import type { Produit } from './Stock';

// Étiquettes : choisir les produits et le nombre d'étiquettes, le format, puis
// obtenir le PDF à imprimer. Chaque impression est gardée pour être refaite.

export type OrigineEtiquettes = 'selection' | 'serie' | 'reception' | 'reimpression';
interface PrixIci { prix: number; prix_normal: number; en_promo: boolean }
interface Impression { id: string; format: FormatEtiquette; origine: OrigineEtiquettes; nb_etiquettes: number; lignes: { produit_id: string; quantite: number }[]; cree_le: string; auteur: { nom_complet: string } | null }
const ORIGINE: Record<OrigineEtiquettes, string> = { selection: 'Sélection', serie: 'Série', reception: 'Réception', reimpression: 'Réimpression' };
const CLE_FORMAT = 'maxi-format-etiquettes';
const nomProduit = (p: Produit) => [p.nom, p.variante].filter(Boolean).join(' ');

export function FenetreEtiquettes({ lieu, produits, prix, initial, origine = 'selection', reception, peutCodes, fermer, apresCodes }: {
  lieu: Lieu; produits: Produit[]; prix: Record<string, PrixIci>; initial?: Record<string, number>;
  origine?: OrigineEtiquettes; reception?: string; peutCodes: boolean; fermer: () => void; apresCodes: () => Promise<void>;
}) {
  const [onglet, setOnglet] = useState<'nouvelles' | 'historique'>('nouvelles');
  const [qte, setQte] = useState<Record<string, number>>(initial ?? {});
  const [format, setFormat] = useState<FormatEtiquette>(() => {
    try { const f = localStorage.getItem(CLE_FORMAT); if (f && f in FORMATS) return f as FormatEtiquette; } catch { /* */ }
    return 'a4_24';
  });
  const [recherche, setRecherche] = useState('');
  const [cadres, setCadres] = useState(false);
  const [erreur, setErreur] = useState('');
  const [info, setInfo] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [historique, setHistorique] = useState<Impression[] | null>(null);

  const sansCode = produits.filter((p) => !p.code_barres);
  const choisis = Object.entries(qte).filter(([, n]) => n > 0);
  const total = choisis.reduce((s, [, n]) => s + n, 0);
  const q = recherche.trim().toLowerCase();
  const visibles = useMemo(() => produits.filter((p) => !q || [p.nom, p.marque, p.variante, p.code_barres, p.reference].some((v) => v?.toLowerCase().includes(q))).slice(0, 200), [produits, q]);

  useEffect(() => {
    if (onglet !== 'historique') return;
    void supabase.from('impressions_etiquettes').select('id, format, origine, nb_etiquettes, lignes, cree_le, auteur:profils(nom_complet)')
      .eq('boutique_id', lieu.id).order('cree_le', { ascending: false }).limit(50)
      .then(({ data }) => setHistorique((data ?? []) as unknown as Impression[]));
  }, [onglet, lieu.id]);

  const etiquettesDe = (lignes: [string, number][]): Etiquette[] => lignes.flatMap(([id, n]) => {
    const p = produits.find((x) => x.id === id);
    if (!p) return [];
    const ici = prix[id];
    const e: Etiquette = { nom: nomProduit(p), detail: p.marque, prix: ici?.prix ?? p.prix_vente, prixNormal: ici?.en_promo ? ici.prix_normal : null, reference: p.reference ?? null, code: p.code_barres };
    return Array.from({ length: n }, () => e);
  });

  async function imprimer(lignes: [string, number][], orig: OrigineEtiquettes, fmt: FormatEtiquette = format) {
    setErreur(''); setInfo('');
    if (!lignes.length) return setErreur('Choisissez au moins un produit.');
    const manquants = lignes.filter(([id]) => !produits.find((p) => p.id === id)?.code_barres).length;
    setEnvoi(true);
    const { error } = await supabase.rpc('enregistrer_impression', { p_boutique: lieu.id, p_format: fmt, p_origine: orig,
      p_lignes: lignes.map(([produit_id, quantite]) => ({ produit_id, quantite })), p_reception: orig === 'reception' ? reception ?? null : null });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    try { localStorage.setItem(CLE_FORMAT, fmt); } catch { /* */ }
    telecharger(pdfEtiquettes(etiquettesDe(lignes), fmt, cadres), `etiquettes-${lieu.code}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.pdf`);
    setInfo(`PDF prêt : ${lignes.reduce((s, [, n]) => s + n, 0)} étiquette(s), ${Math.ceil(lignes.reduce((s, [, n]) => s + n, 0) / parPage(fmt))} page(s).`
      + (manquants ? ` ${manquants} produit(s) sans code-barres : étiquette sans code.` : ''));
  }

  async function attribuerCodes() {
    setErreur('');
    const { data, error } = await supabase.rpc('attribuer_codes_internes', { p_produits: null });
    if (error) return setErreur(messageErreur(error));
    setInfo(`${data as number} code(s) interne(s) attribué(s).`);
    await apresCodes();
  }

  const champQte = (id: string) => (
    <input type="number" inputMode="numeric" min={0} max={500} value={qte[id] ?? ''} placeholder="0" aria-label="Nombre d’étiquettes"
      onChange={(e) => setQte({ ...qte, [id]: Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0))) })} />
  );

  return (
    <Fenetre titre="Étiquettes" sousTitre={`${lieu.nom} : nom, prix, référence et code-barres`} icone="facture" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        {info && <p className="discret petit pied-recap" role="status">{info}</p>}
        <button className="bouton" onClick={fermer}>Fermer</button>
        {onglet === 'nouvelles' && <button className="bouton bouton-principal" disabled={envoi || !total} onClick={() => void imprimer(choisis, origine)}>
          <Icone nom="telecharger" taille={18} /> {envoi ? 'Préparation…' : `Imprimer ${total} étiquette${total > 1 ? 's' : ''}`}</button>}</>}>
      <div className="pile-serree">
        <div className="onglets" role="tablist">
          <button role="tab" aria-selected={onglet === 'nouvelles'} className="segment" onClick={() => setOnglet('nouvelles')}>Nouvelles étiquettes</button>
          <button role="tab" aria-selected={onglet === 'historique'} className="segment" onClick={() => setOnglet('historique')}>Déjà imprimées</button>
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as FormatEtiquette)}>
              {(Object.keys(FORMATS) as FormatEtiquette[]).map((f) => <option key={f} value={f}>{FORMATS[f].libelle}</option>)}
            </select></label>
          <label className="champ-case"><input type="checkbox" checked={cadres} onChange={(e) => setCadres(e.target.checked)} /> Tracer le contour (papier non prédécoupé)</label>
        </div>
        {onglet === 'nouvelles' ? (
          <>
            {peutCodes && sansCode.length > 0 && (
              <p className="alerte alerte-hors-ligne">{sansCode.length} produit(s) sans code-barres.
                <button className="bouton bouton-petit" onClick={() => void attribuerCodes()}>Leur attribuer un code interne</button></p>
            )}
            <div className="stock-filtres">
              <label className="champ champ-recherche"><span className="sr">Rechercher</span><Icone nom="recherche" taille={18} />
                <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Nom, marque, référence ou code" inputMode="search" /></label>
              {choisis.length > 0 && <button className="bouton bouton-petit" onClick={() => setQte({})}>Tout effacer</button>}
            </div>
            <p className="discret petit">{choisis.length} produit(s), {total} étiquette(s), {Math.max(1, Math.ceil(total / parPage(format)))} page(s) de {parPage(format)}.</p>
            {!produits.length ? <div className="vide"><p>Aucun produit au catalogue.</p></div> : (
              <ul className="liste liste-etiquettes">
                {visibles.map((p) => (
                  <li key={p.id} className={'ligne' + ((qte[p.id] ?? 0) > 0 ? ' ligne-choisie' : '')}>
                    <div className="ligne-principal">
                      <span className="ligne-titre">{nomProduit(p)}</span>
                      <span className="discret petit">{[p.marque, new Intl.NumberFormat('fr-FR').format(prix[p.id]?.prix ?? p.prix_vente) + ' FCFA', p.code_barres ?? 'sans code-barres', p.reference].filter(Boolean).join(' · ')}</span>
                    </div>
                    {champQte(p.id)}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : !historique ? <p className="discret" aria-busy="true">Chargement…</p> : !historique.length ? <div className="vide"><p>Aucune impression pour ce lieu.</p></div> : (
          <ul className="liste">
            {historique.map((h) => (
              <li key={h.id} className="ligne">
                <div className="ligne-principal">
                  <span className="ligne-titre">{h.nb_etiquettes} étiquette(s) · {ORIGINE[h.origine]}</span>
                  <span className="discret petit">{[new Date(h.cree_le).toLocaleString('fr-FR'), FORMATS[h.format]?.libelle, h.auteur?.nom_complet,
                    h.lignes.slice(0, 3).map((l) => { const p = produits.find((x) => x.id === l.produit_id); return p ? `${l.quantite} × ${nomProduit(p)}` : null; }).filter(Boolean).join(', ') + (h.lignes.length > 3 ? '…' : '')].filter(Boolean).join(' · ')}</span>
                </div>
                <button className="bouton bouton-petit" disabled={envoi} onClick={() => { setFormat(h.format); void imprimer(h.lignes.map((l) => [l.produit_id, l.quantite]), 'reimpression', h.format); }}>Réimprimer</button>
              </li>
            ))}
          </ul>
        )}
        <p className="discret petit">Le prix imprimé est celui appliqué aujourd’hui dans ce lieu (promotion comprise). Pensez à réimprimer après un changement de prix.</p>
      </div>
    </Fenetre>
  );
}
