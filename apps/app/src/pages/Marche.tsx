import { useCallback, useEffect, useMemo, useState } from 'react';
import { confirmer } from '../Confirmation';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import type { Lieu } from '../lieux';
import { useLieux } from '../lieux';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';
import type { Produit } from './Stock';
import { ChampScan } from './StockPlus';
import { toutLire } from '../lectureEntiere';

// Ventes au marché : un agent commercial part avec des articles (moto tricycle), revient,
// on compte ce qu'il rapporte. Vendu = emporté − rapporté ; la base enregistre la vente
// (au prix de la boutique), remet les invendus en stock et garde l'écart d'argent.

interface Tournee {
  id: string; numero: number; boutique_id: string; agent_nom: string; vehicule: string | null; destination: string | null;
  statut: 'en_cours' | 'cloturee' | 'annulee'; sortie_le: string; retour_le: string | null;
  valeur_vendue: number | null; montant_remis: number | null; ecart: number | null; note: string | null;
  lignes: { produit_id: string; quantite_sortie: number; quantite_retour: number | null; prix_unitaire: number | null; produit: { nom: string; variante: string | null } | null }[];
}
interface Article { produit_id: string; nom: string; marque: string | null; variante: string | null; code_barres: string | null; categorie_id: string; prix: number; quantite: number }

const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n)) + ' F';
const quand = (d: string | null) => (d ? new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const nomP = (p: { nom: string; variante: string | null } | null) => (p ? [p.nom, p.variante].filter(Boolean).join(' ') : 'Produit');

/** Lieux où le compte peut faire sortir de la marchandise (gérante, gestionnaire de stock, direction). */
function useLieuxStock() {
  const { profil, affectations } = useSession();
  const lieux = useLieux();
  const direction = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';
  return (lieux ?? []).filter((l) => l.actif && (direction || ['gerant', 'gestionnaire_stock'].includes(affectations.find((a) => a.boutique_id === l.id)?.role ?? '')));
}

/** Catalogue d'une boutique (prix de la boutique et stock), au format attendu par le champ de scan. */
function useCatalogue(boutique: string) {
  const [articles, setArticles] = useState<Article[]>([]);
  useEffect(() => {
    if (!boutique) { setArticles([]); return; }
    void toutLire((de, a) => supabase.rpc('catalogue_boutique', { p_boutique: boutique }).order('nom').order('produit_id').range(de, a)).then(({ data }) => setArticles((data ?? []) as Article[]));
  }, [boutique]);
  const produits = useMemo(() => articles.filter((a) => a.quantite > 0).map((a) => ({
    id: a.produit_id, nom: a.nom, marque: a.marque, variante: a.variante, code_barres: a.code_barres, prix_vente: a.prix, prix_achat: null, categorie_id: a.categorie_id,
  }) as Produit), [articles]);
  return { articles, produits };
}

// ---- Bloc affiché dans l'écran des transferts ---------------------------------------------------
export function SortiesMarche({ lieu, nouvelle, fermerNouvelle }: { lieu?: Lieu; nouvelle: boolean; fermerNouvelle: () => void }) {
  const [liste, setListe] = useState<Tournee[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [ouverte, setOuverte] = useState<Tournee | null>(null);
  const charger = useCallback(async () => {
    let q = supabase.from('tournees')
      .select('*, lignes:lignes_tournee(produit_id, quantite_sortie, quantite_retour, prix_unitaire, produit:produits(nom, variante))')
      .order('sortie_le', { ascending: false }).limit(30);
    if (lieu) q = q.eq('boutique_id', lieu.id);
    const { data, error } = await q;
    setErreur(error ? messageErreur(error) : '');
    setListe((data ?? []) as unknown as Tournee[]);
  }, [lieu]);
  useEffect(() => { void charger(); }, [charger]);

  const enCours = (liste ?? []).filter((t) => t.statut === 'en_cours');
  const closes = (liste ?? []).filter((t) => t.statut !== 'en_cours');
  const unites = (t: Tournee) => t.lignes.reduce((s, l) => s + l.quantite_sortie, 0);
  if (!liste?.length && !nouvelle && !erreur) return null;

  return (
    <section className="carte-marche verre" aria-label="Ventes au marché">
      <h3 className="marche-titre"><Icone nom="transferts" taille={18} /> Ventes au marché
        {enCours.length > 0 && <span className="statut statut-route">{enCours.length} agent{enCours.length > 1 ? 's' : ''} dehors</span>}</h3>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {enCours.length > 0 && (
        <ul className="liste">
          {enCours.map((t) => (
            <li key={t.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setOuverte(t)} onKeyDown={(e) => { if (e.key === 'Enter') setOuverte(t); }}>
              <div className="ligne-principal">
                <span className="ligne-titre">{t.agent_nom}{t.destination ? ` · ${t.destination}` : ''}</span>
                <span className="discret petit">{[`parti ${quand(t.sortie_le)}`, t.vehicule, `${unites(t)} article${unites(t) > 1 ? 's' : ''} emporté${unites(t) > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</span>
              </div>
              <span className="bouton bouton-principal bouton-petit"><Icone nom="pointage" taille={16} /> Faire les comptes</span>
            </li>
          ))}
        </ul>
      )}
      {closes.length > 0 && (
        <details>
          <summary className="discret">Sorties terminées ({closes.length})</summary>
          <ul className="liste">
            {closes.map((t) => (
              <li key={t.id} className="ligne ligne-bouton" role="button" tabIndex={0} onClick={() => setOuverte(t)} onKeyDown={(e) => { if (e.key === 'Enter') setOuverte(t); }}>
                <div className="ligne-principal">
                  <span className="ligne-titre">N° {t.numero} · {t.agent_nom}{t.destination ? ` · ${t.destination}` : ''}</span>
                  <span className="discret petit">{t.statut === 'annulee' ? `Annulée ${quand(t.retour_le)}`
                    : `Rentré ${quand(t.retour_le)} · vendu ${fcfa(t.valeur_vendue ?? 0)} · remis ${fcfa(t.montant_remis ?? 0)}`}</span>
                </div>
                {t.statut === 'annulee' ? <span className="statut statut-annule">Annulée</span>
                  : (t.ecart ?? 0) < 0 ? <span className="statut statut-refuse">Manque {fcfa(-(t.ecart ?? 0))}</span>
                  : <span className="statut statut-recu">Comptes justes</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {nouvelle && <NouvelleSortie lieu={lieu} fermer={fermerNouvelle} apres={async () => { fermerNouvelle(); await charger(); }} />}
      {ouverte && (ouverte.statut === 'en_cours'
        ? <RetourMarche t={ouverte} fermer={() => setOuverte(null)} apres={async () => { await charger(); }} />
        : <BilanMarche t={ouverte} fermer={() => setOuverte(null)} />)}
    </section>
  );
}

// ---- Départ ----------------------------------------------------------------------------------
function NouvelleSortie({ lieu, fermer, apres }: { lieu?: Lieu; fermer: () => void; apres: () => Promise<void> }) {
  const possibles = useLieuxStock().filter((l) => !l.magasin_general);
  const [boutique, setBoutique] = useState(lieu?.id ?? '');
  useEffect(() => { if (!boutique && possibles.length === 1) setBoutique(possibles[0].id); }, [boutique, possibles]);
  const { articles, produits } = useCatalogue(boutique);
  const [agent, setAgent] = useState('');
  const [vehicule, setVehicule] = useState('Moto tricycle');
  const [destination, setDestination] = useState('');
  const [lignes, setLignes] = useState<{ pid: string; qte: number }[]>([]);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const article = (id: string) => articles.find((a) => a.produit_id === id);
  const ajouter = useCallback((p: Produit) => setLignes((ls) => (ls.some((l) => l.pid === p.id) ? ls.map((l) => (l.pid === p.id ? { ...l, qte: l.qte + 1 } : l)) : [{ pid: p.id, qte: 1 }, ...ls])), []);
  const unites = lignes.reduce((s, l) => s + (Number.isFinite(l.qte) ? l.qte : 0), 0);
  const valeur = lignes.reduce((s, l) => s + (Number.isFinite(l.qte) ? l.qte : 0) * (article(l.pid)?.prix ?? 0), 0);

  async function partir() {
    setErreur('');
    if (!boutique) return setErreur('Choisissez la boutique d’où partent les articles.');
    if (agent.trim().length < 2) return setErreur('Indiquez le nom de l’agent commercial.');
    if (!lignes.length) return setErreur('Scannez ou ajoutez au moins un article.');
    if (lignes.some((l) => !Number.isInteger(l.qte) || l.qte <= 0)) return setErreur('Chaque quantité est un nombre entier positif.');
    const trop = lignes.find((l) => l.qte > (article(l.pid)?.quantite ?? 0));
    if (trop) return setErreur(`Pas assez de stock pour ${nomP(article(trop.pid) ?? null)}.`);
    setEnvoi(true);
    const { error } = await supabase.rpc('ouvrir_tournee', { p: { boutique, agent_nom: agent.trim(), vehicule, destination,
      lignes: lignes.map((l) => ({ produit_id: l.pid, quantite: l.qte })) } });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres();
  }

  return (
    <Fenetre titre="Sortie au marché" sousTitre="L’agent emporte ces articles ; le stock de la boutique baisse jusqu’à son retour." icone="transferts" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <span className="transfert-pied">
          <button className="bouton" onClick={fermer}><Icone nom="fermer" taille={16} /> Annuler</button>
          <button className="bouton bouton-principal" disabled={envoi} onClick={() => void partir()}><Icone nom="transferts" taille={16} /> Faire partir ({unites})</button>
        </span></>}>
      <div className="formulaire operation">
        <div className="grille-champs">
          {!lieu && (
            <label className="champ"><span>Boutique de départ</span>
              <select value={boutique} onChange={(e) => { setBoutique(e.target.value); setLignes([]); }}>
                <option value="">Choisir…</option>{possibles.map((l) => <option key={l.id} value={l.id}>{l.nom}</option>)}
              </select></label>
          )}
          <label className="champ"><span>Agent commercial</span><input value={agent} onChange={(e) => setAgent(e.target.value)} maxLength={80} placeholder="Nom de l’agent" autoComplete="off" /></label>
          <label className="champ"><span>Véhicule</span><input value={vehicule} onChange={(e) => setVehicule(e.target.value)} maxLength={60} /></label>
          <label className="champ"><span>Marché</span><input value={destination} onChange={(e) => setDestination(e.target.value)} maxLength={120} placeholder="ex. Marché de Tokoin" /></label>
        </div>
        {boutique ? <ChampScan produits={produits} surProduit={ajouter} /> : <p className="discret">Choisissez d’abord la boutique.</p>}
        <div className="tableau-lignes">
          {lignes.map((l) => {
            const a = article(l.pid); const dispo = a?.quantite ?? 0;
            return (
              <div key={l.pid} className="ligne-transfert">
                <span className="pile-serree" style={{ gap: 0, minWidth: 0 }}><strong>{nomP(a ?? null)}</strong>
                  <small className={dispo < l.qte ? 'rouge' : 'discret'}>{dispo} en stock · {fcfa(a?.prix ?? 0)}</small></span>
                <input type="number" min={1} inputMode="numeric" className="champ-quantite" value={l.qte} aria-label="Quantité emportée"
                  onChange={(e) => setLignes((ls) => ls.map((x) => (x.pid === l.pid ? { ...x, qte: Math.floor(Number(e.target.value)) } : x)))} />
                <button type="button" className="bouton-icone bouton-icone-danger" aria-label="Retirer" title="Retirer" onClick={() => setLignes((ls) => ls.filter((x) => x.pid !== l.pid))}><Icone nom="corbeille" taille={18} /></button>
              </div>
            );
          })}
          {!lignes.length && <p className="transfert-vide"><Icone nom="stock" taille={18} /> Aucun article : scannez le premier.</p>}
        </div>
        {lignes.length > 0 && <p className="marche-total">{unites} article{unites > 1 ? 's' : ''} emporté{unites > 1 ? 's' : ''} · valeur {fcfa(valeur)}</p>}
      </div>
    </Fenetre>
  );
}

// ---- Retour et comptes -----------------------------------------------------------------------
function RetourMarche({ t, fermer, apres }: { t: Tournee; fermer: () => void; apres: () => Promise<void> }) {
  const { articles } = useCatalogue(t.boutique_id);
  const prix = (id: string) => articles.find((a) => a.produit_id === id)?.prix ?? 0;
  const [retours, setRetours] = useState<Record<string, string>>({});
  const [remis, setRemis] = useState('');
  const [note, setNote] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [bilan, setBilan] = useState<{ vendus: number; valeur: number; remis: number; ecart: number } | null>(null);
  const ret = (id: string) => { const v = Math.floor(Number(retours[id] || 0)); return Number.isFinite(v) ? v : 0; };
  const vendu = (l: Tournee['lignes'][number]) => l.quantite_sortie - ret(l.produit_id);
  const valeur = t.lignes.reduce((s, l) => s + Math.max(0, vendu(l)) * prix(l.produit_id), 0);
  const vendus = t.lignes.reduce((s, l) => s + Math.max(0, vendu(l)), 0);
  const argent = remis === '' ? null : Math.floor(Number(remis));
  const ecart = argent === null ? null : argent - valeur;

  async function valider() {
    setErreur('');
    const faux = t.lignes.find((l) => ret(l.produit_id) < 0 || ret(l.produit_id) > l.quantite_sortie);
    if (faux) return setErreur(`Retour impossible pour ${nomP(faux.produit)} : ${faux.quantite_sortie} emporté(s).`);
    if (argent === null || !Number.isFinite(argent) || argent < 0) return setErreur('Indiquez l’argent remis par l’agent (0 s’il n’a rien vendu).');
    if (ecart !== null && ecart < 0 && !(await confirmer(`Il manque ${fcfa(-ecart)} par rapport aux articles vendus. Enregistrer quand même ce manque ?`, { titre: 'Argent manquant', bouton: 'Enregistrer le manque', danger: true }))) return;
    setEnvoi(true);
    const { data, error } = await supabase.rpc('cloturer_tournee', { p_tournee: t.id, p_retours: t.lignes.map((l) => ({ produit_id: l.produit_id, quantite: ret(l.produit_id) })), p_remis: argent, p_note: note });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    setBilan(data as typeof bilan);
    await apres();
  }
  async function annuler() {
    if (!(await confirmer('Tous les articles emportés reviennent en stock et rien n’est vendu.', { titre: 'Annuler la sortie au marché', bouton: 'Annuler la sortie', danger: true }))) return;
    const { error } = await supabase.rpc('annuler_tournee', { p_tournee: t.id });
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }

  if (bilan) return (
    <Fenetre titre="Comptes enregistrés" sousTitre={`${t.agent_nom}${t.destination ? ` · ${t.destination}` : ''}`} icone="pointage" fermer={fermer}
      pied={<span className="transfert-pied"><button className="bouton bouton-principal" onClick={fermer}>Terminé</button></span>}>
      <div className="kpis">
        <div className="kpi"><span className="kpi-titre">Articles vendus</span><span className="kpi-valeur">{bilan.vendus}</span></div>
        <div className="kpi"><span className="kpi-titre">Valeur vendue</span><span className="kpi-valeur">{fcfa(bilan.valeur)}</span></div>
        <div className="kpi"><span className="kpi-titre">Argent remis</span><span className="kpi-valeur">{fcfa(bilan.remis)}</span></div>
        <div className={'kpi' + (bilan.ecart < 0 ? ' kpi-alerte' : '')}><span className="kpi-titre">{bilan.ecart < 0 ? 'Manque' : bilan.ecart > 0 ? 'Surplus' : 'Écart'}</span><span className="kpi-valeur">{fcfa(Math.abs(bilan.ecart))}</span></div>
      </div>
      <p className="discret">La vente est enregistrée dans le chiffre d’affaires de la boutique et les invendus sont revenus en stock.</p>
    </Fenetre>
  );

  return (
    <Fenetre titre={`Retour du marché · ${t.agent_nom}`} sousTitre="Comptez ce que l’agent rapporte : le reste est vendu." icone="transferts" fermer={fermer} large
      pied={<>{erreur && <p className="alerte alerte-erreur fenetre-erreur" role="alert">{erreur}</p>}
        <span className="transfert-pied">
          <button className="bouton bouton-danger" disabled={envoi} onClick={() => void annuler()}><Icone nom="corbeille" taille={16} /> Annuler la sortie</button>
          <button className="bouton bouton-principal" disabled={envoi} onClick={() => void valider()}><Icone nom="pointage" taille={16} /> Valider les comptes</button>
        </span></>}>
      <div className="formulaire operation">
        <p className="discret petit">{[`Parti ${quand(t.sortie_le)}`, t.vehicule, t.destination].filter(Boolean).join(' · ')}</p>
        <div className="marche-lignes">
          <div className="marche-ligne marche-entete"><span>Article</span><span>Emporté</span><span>Rapporté</span><span>Vendu</span><span>Montant</span></div>
          {t.lignes.map((l) => {
            const v = vendu(l);
            return (
              <div key={l.produit_id} className="marche-ligne">
                <span><strong>{nomP(l.produit)}</strong><small className="discret"> · {fcfa(prix(l.produit_id))}</small></span>
                <span data-titre="Emporté">{l.quantite_sortie}</span>
                <span data-titre="Rapporté"><input type="number" min={0} max={l.quantite_sortie} inputMode="numeric" className="champ-quantite" placeholder="0"
                  value={retours[l.produit_id] ?? ''} aria-label={`Rapporté : ${nomP(l.produit)}`}
                  onChange={(e) => setRetours((r) => ({ ...r, [l.produit_id]: e.target.value }))} /></span>
                <span data-titre="Vendu" className={v < 0 ? 'rouge' : ''}><strong>{v}</strong></span>
                <span data-titre="Montant">{fcfa(Math.max(0, v) * prix(l.produit_id))}</span>
              </div>
            );
          })}
        </div>
        <p className="marche-total">{vendus} article{vendus > 1 ? 's' : ''} vendu{vendus > 1 ? 's' : ''} · à remettre <strong>{fcfa(valeur)}</strong></p>
        <div className="grille-champs">
          <label className="champ"><span>Argent remis par l’agent</span>
            <input type="number" min={0} inputMode="numeric" value={remis} onChange={(e) => setRemis(e.target.value)} placeholder={String(valeur)} /></label>
          <label className="champ"><span>Remarque</span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="ex. 2 savons abîmés" /></label>
        </div>
        {ecart !== null && Number.isFinite(ecart) && (
          <p className={'alerte' + (ecart < 0 ? ' alerte-erreur' : '')}>{ecart === 0 ? 'Les comptes sont justes.' : ecart < 0 ? `Il manque ${fcfa(-ecart)}.` : `Surplus de ${fcfa(ecart)}.`}</p>
        )}
      </div>
    </Fenetre>
  );
}

// ---- Bilan d'une sortie terminée --------------------------------------------------------------
function BilanMarche({ t, fermer }: { t: Tournee; fermer: () => void }) {
  return (
    <Fenetre titre={`Sortie au marché n° ${t.numero}`} sousTitre={[t.agent_nom, t.destination, t.vehicule].filter(Boolean).join(' · ')} icone="transferts" fermer={fermer} large>
      <p className="discret petit">Partie {quand(t.sortie_le)} · {t.statut === 'annulee' ? 'annulée' : 'rentrée'} {quand(t.retour_le)}</p>
      {t.statut === 'cloturee' && (
        <div className="kpis">
          <div className="kpi"><span className="kpi-titre">Valeur vendue</span><span className="kpi-valeur">{fcfa(t.valeur_vendue ?? 0)}</span></div>
          <div className="kpi"><span className="kpi-titre">Argent remis</span><span className="kpi-valeur">{fcfa(t.montant_remis ?? 0)}</span></div>
          <div className={'kpi' + ((t.ecart ?? 0) < 0 ? ' kpi-alerte' : '')}><span className="kpi-titre">{(t.ecart ?? 0) < 0 ? 'Manque' : 'Écart'}</span><span className="kpi-valeur">{fcfa(Math.abs(t.ecart ?? 0))}</span></div>
        </div>
      )}
      <div className="marche-lignes">
        <div className="marche-ligne marche-entete"><span>Article</span><span>Emporté</span><span>Rapporté</span><span>Vendu</span><span>Montant</span></div>
        {t.lignes.map((l) => {
          const v = t.statut === 'cloturee' ? l.quantite_sortie - (l.quantite_retour ?? 0) : 0;
          return (
            <div key={l.produit_id} className="marche-ligne">
              <span><strong>{nomP(l.produit)}</strong></span>
              <span data-titre="Emporté">{l.quantite_sortie}</span>
              <span data-titre="Rapporté">{t.statut === 'cloturee' ? l.quantite_retour ?? 0 : l.quantite_sortie}</span>
              <span data-titre="Vendu"><strong>{v}</strong></span>
              <span data-titre="Montant">{fcfa(v * (l.prix_unitaire ?? 0))}</span>
            </div>
          );
        })}
      </div>
      {t.note && <p className="discret">Remarque : {t.note}</p>}
    </Fenetre>
  );
}
