import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icone } from '../Icone';
import { estOuverteMaintenant, lireHoraires, afficherHoraires } from '../horaires';
import { enseigneDe, Logo } from '../Marque';
import { autorise, cheminBoutique, cheminEnseigne, ENTREES, naviguer } from '../navigation';
import { useSession } from '../session';
import { LIBELLE_ROLE, supabase } from '../supabase';
import { Fenetre } from '../Fenetre';
import { FenetreDetails } from '../Details';
import { oublierLieux } from '../lieux';
import { FormBoutique, FormEnseigne } from './Boutiques';
import { FicheEnseigne, FicheLieu } from './Parametres';
import type { Boutique, Enseigne } from '../supabase';
import { messageErreur } from '../supabase';
import { FiltrePeriode, joursDe, periodeJour, type Periode } from '../Periode';
import { VueGlobale } from './TableauGlobal';
import { toutLire } from '../lectureEntiere';

// Tableau de bord : uniquement des données réelles, lues sous les règles d'accès
// de chacun (un vendeur voit ses ventes, la direction tout le groupe).


interface Donnees {
  jours: { cle: string; libelle: string; total: number }[];
  ventesJour: number; nbVentesJour: number;
  critiques: { produit: string; boutique: string; quantite: number; seuil: number }[];
  transferts: number; boutiques: number; membres: number;
  enseignes: { id: string; nom: string; boutiques: number }[];
  listeBoutiques: BoutiqueAccueil[];
  /** Encaissé (hors crédit) et dépenses de la période. */
  recettes: number; credit: number; depenses: number | null;
  categories: { nom: string; ca: number; unites: number }[];
  journee: { premiere: string | null; derniere: string | null; heurePointe: number | null; clients: number; articles: number;
    parHeure: number[]; paiements: { mode: string; montant: number }[]; produits: { nom: string; unites: number; ca: number }[] };
}

interface BoutiqueAccueil {
  id: string; nom: string; code: string; enseigne_id: string; enseigne: string;
  ville: string | null; adresse: string | null; telephone: string | null; horaires: string | null;
  ventesJour: number; nbVentes: number; critiques: number; actif: boolean; magasin_general: boolean;
}

const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n));
const heure = (d: string) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const cleJour = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Chiffre qui défile jusqu'à sa valeur (immédiat si l'appareil demande moins de mouvement). */
function Compteur({ valeur, format = fcfa }: { valeur: number; format?: (n: number) => string }) {
  const [affiche, setAffiche] = useState(0);
  const depart = useRef(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setAffiche(valeur); return; }
    const de = depart.current, t0 = performance.now(), duree = 900;
    let id = 0;
    const pas = (t: number) => {
      const p = Math.min(1, (t - t0) / duree), e = 1 - Math.pow(1 - p, 4);
      setAffiche(de + (valeur - de) * e);
      if (p < 1) id = requestAnimationFrame(pas); else depart.current = valeur;
    };
    id = requestAnimationFrame(pas);
    return () => cancelAnimationFrame(id);
  }, [valeur]);
  return <>{format(affiche)}</>;
}

/**
 * « accueil » : les boutiques auxquelles on a accès ; un toucher ouvre la boutique.
 * « tableau » : le tableau de bord du groupe, ou d'une seule boutique si `boutique` est donné.
 */
/** Messages non lus (notifications de chat) : urgents d'abord. Dans une boutique, seulement les siens. */
function MessagesRecus({ boutique }: { boutique?: string }) {
  const [liste, setListe] = useState<{ id: number; titre: string; corps: string; niveau: string; lien: string; cree_le: string }[] | null>(null);
  useEffect(() => {
    let q = supabase.from('notifications').select('id, titre, corps, niveau, lien, cree_le')
      .eq('categorie', 'message').is('lu_le', null).is('archive_le', null).order('cree_le', { ascending: false }).limit(20);
    if (boutique) q = q.like('lien', `/boutique/${boutique}/%`);
    void q.then(({ data }) => setListe(((data ?? []) as NonNullable<typeof liste>)
      .sort((a, b) => Number(b.niveau === 'urgent') - Number(a.niveau === 'urgent')).slice(0, 5)));
  }, [boutique]);
  if (!liste?.length) return null;
  return (
    <section className="messages-recus" aria-label="Messages reçus">
      <div className="section-tete">
        <h2 className="titre-section">Messages reçus</h2>
        <button className="lien-discret" onClick={() => naviguer(boutique ? cheminBoutique(boutique, '/messages') : '/messages')}>Ouvrir le chat</button>
      </div>
      <div className="messages-recus-liste">
        {liste.map((n) => (
          <button key={n.id} className={'message-recu' + (n.niveau === 'urgent' ? ' message-urgent' : '')} onClick={() => naviguer(n.lien)}>
            <span className="message-recu-icone"><Icone nom={n.niveau === 'urgent' ? 'alerte' : 'messages'} taille={20} /></span>
            <span className="notif-texte"><span className="notif-titre">{n.titre}</span><span className="notif-corps">{n.corps}</span></span>
            <span className="notif-quand">{new Date(n.cree_le).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Accueil({ vue, boutique, enseigne }: { vue: 'accueil' | 'tableau'; boutique?: string; enseigne?: string }) {
  const { profil, affectations, roles } = useSession();
  const [d, setD] = useState<Donnees | null>(null);
  // Gestion des boutiques depuis la page d'une enseigne (Directrice seule).
  const [version, setVersion] = useState(0);
  const recharger = async () => { oublierLieux(); setVersion((v) => v + 1); };
  const directrice = profil?.role === 'super_admin';
  const [ajout, setAjout] = useState(false);
  const [edition, setEdition] = useState<Boutique | null>(null);
  const [suppression, setSuppression] = useState<string | null>(null);
  const [erreurGestion, setErreurGestion] = useState('');
  const [detail, setDetail] = useState<BoutiqueAccueil | null>(null);
  async function ouvrirEdition(id: string) {
    const { data } = await supabase.from('boutiques').select('*').eq('id', id).single();
    if (data) setEdition(data as Boutique);
  }
  async function enregistrerLieu(b: Boutique, maj: Partial<Boutique>) {
    const n = { ...b, ...maj };
    const { error } = await supabase.rpc('modifier_boutique', {
      p_boutique: n.id, p_nom: n.nom, p_adresse: n.adresse ?? '', p_telephone: n.telephone ?? '', p_actif: n.actif,
      p_ville: n.ville, p_horaires: n.horaires, p_description: n.description, p_couleur: n.couleur, p_logo_url: n.logo_url,
    });
    if (error) throw new Error(messageErreur(error));
    await recharger();
  }
  async function supprimerBoutique(id: string) {
    setErreurGestion('');
    const { error } = await supabase.rpc('supprimer_boutique', { p_boutique: id });
    setSuppression(null);
    if (error) return setErreurGestion(messageErreur(error));
    await recharger();
  }
  const [periode, setPeriode] = useState<Periode>(() => periodeJour());
  const [journee, setJournee] = useState(false);
  const peut = (chemin: string) => { const e = ENTREES.find((x) => x.chemin === chemin); return !!e && autorise(e, roles); };
  const direction = profil?.role === 'super_admin' || profil?.role === 'responsable_enseigne';


  useEffect(() => {
    let vivant = true;
    (async () => {
      // Ventes de la période choisie. Pour un seul jour, le graphique montre les 7 jours qui y mènent.
      const joursPeriode = joursDe(periode);
      const debut = joursPeriode.length > 1 ? new Date(periode.debut) : (() => { const x = new Date(periode.debut); x.setDate(x.getDate() - 6); return x; })();
      const fin = periode.fin;
      // Une boutique précise : chaque chiffre est restreint à elle seule.
      let qVentes = supabase.from('ventes').select('id, total, realisee_le, boutique_id, client_id, montant_credit, montant_especes, montant_mobile, montant_carte, operateur_mobile').eq('statut', 'validee').gte('realisee_le', debut.toISOString()).lt('realisee_le', fin.toISOString()).limit(10000);
      let qTransferts = supabase.from('transferts').select('id', { count: 'exact', head: true }).eq('statut', 'demande');
      if (boutique) {
        qVentes = qVentes.eq('boutique_id', boutique);
        qTransferts = qTransferts.or(`source_id.eq.${boutique},destination_id.eq.${boutique}`);
      }
      const qMembres = boutique
        ? supabase.from('affectations').select('profil_id', { count: 'exact', head: true }).eq('boutique_id', boutique)
        : supabase.from('profils').select('id', { count: 'exact', head: true }).eq('actif', true);
      const [ventes, stocks, transferts, boutiques, membres, enseignes] = await Promise.all([
        qVentes,
        // Produits sous leur seuil critique (seuil du produit, sinon seuil par défaut des Paramètres).
        supabase.rpc('stocks_critiques'),
        qTransferts,
        supabase.from('boutiques').select('id, nom, code, enseigne_id, ville, adresse, telephone, horaires, actif, magasin_general').order('magasin_general', { ascending: false }).order('nom'),
        qMembres,
        supabase.from('enseignes').select('id, nom').eq('actif', true).order('nom'),
      ]);
      if (!vivant) return;
      // Détail de la période : catégories et produits vendus, dépenses, déroulé de la journée.
      type V = { id: string; total: number; realisee_le: string; boutique_id: string; client_id: string | null; montant_credit: number | null;
        montant_especes: number | null; montant_mobile: number | null; montant_carte: number | null; operateur_mobile: string | null };
      const dansLaPeriode = ((ventes.data ?? []) as V[]).filter((v) => { const x = new Date(v.realisee_le); return x >= periode.debut && x < periode.fin; });
      const ids = dansLaPeriode.map((v) => v.id);
      const lignes: { vente_id: string; quantite: number; prix_unitaire: number; remise: number; produit: { nom: string; variante: string | null; categorie_id: string } | null }[] = [];
      for (let i = 0; i < ids.length; i += 300) {
        const r = await supabase.from('lignes_vente').select('vente_id, quantite, prix_unitaire, remise, produit:produits(nom, variante, categorie_id)').in('vente_id', ids.slice(i, i + 300));
        lignes.push(...((r.data ?? []) as unknown as typeof lignes));
      }
      const [cats, deps] = await Promise.all([
        supabase.from('categories').select('id, nom, parent_id'),
        (() => { let q = supabase.from('depenses').select('montant, statut').neq('statut', 'refusee')
          .gte('date_depense', periode.debut.toLocaleDateString('en-CA')).lt('date_depense', periode.fin.toLocaleDateString('en-CA'));
          if (boutique) q = q.eq('boutique_id', boutique); return q; })(),
      ]);
      if (!vivant) return;
      const listeCats = (cats.data ?? []) as { id: string; nom: string; parent_id: string | null }[];
      const racine = (id: string) => { let c = listeCats.find((x) => x.id === id); while (c?.parent_id) c = listeCats.find((x) => x.id === c!.parent_id) ?? c; return c?.nom ?? 'Autre'; };
      const parCat = new Map<string, { ca: number; unites: number }>(), parProduit = new Map<string, { unites: number; ca: number }>();
      for (const l of lignes) {
        const net = l.prix_unitaire * l.quantite - (l.remise ?? 0);
        const k = l.produit ? racine(l.produit.categorie_id) : 'Autre';
        const c = parCat.get(k) ?? { ca: 0, unites: 0 }; c.ca += net; c.unites += l.quantite; parCat.set(k, c);
        const n = l.produit ? [l.produit.nom, l.produit.variante].filter(Boolean).join(' ') : 'Produit';
        const p = parProduit.get(n) ?? { unites: 0, ca: 0 }; p.unites += l.quantite; p.ca += net; parProduit.set(n, p);
      }
      const heures = Array.from({ length: 24 }, () => 0);
      for (const v of dansLaPeriode) heures[new Date(v.realisee_le).getHours()] += v.total;
      const tries = [...dansLaPeriode].sort((a, b) => a.realisee_le.localeCompare(b.realisee_le));
      const somme = (f: (v: V) => number) => dansLaPeriode.reduce((x, v) => x + f(v), 0);
      const credit = somme((v) => v.montant_credit ?? 0);
      const pointe = heures.some((h) => h > 0) ? heures.indexOf(Math.max(...heures)) : null;
      const journee = {
        premiere: tries[0]?.realisee_le ?? null, derniere: tries[tries.length - 1]?.realisee_le ?? null, heurePointe: pointe,
        clients: new Set(dansLaPeriode.map((v) => v.client_id).filter(Boolean)).size, articles: lignes.reduce((x, l) => x + l.quantite, 0), parHeure: heures,
        paiements: [
          { mode: 'Espèces', montant: somme((v) => v.montant_especes ?? 0) },
          { mode: 'TMoney', montant: somme((v) => (v.operateur_mobile === 'tmoney' ? v.montant_mobile ?? 0 : 0)) },
          { mode: 'Flooz', montant: somme((v) => (v.operateur_mobile === 'flooz' ? v.montant_mobile ?? 0 : 0)) },
          { mode: 'Mobile Money', montant: somme((v) => (v.operateur_mobile !== 'tmoney' && v.operateur_mobile !== 'flooz' ? v.montant_mobile ?? 0 : 0)) },
          { mode: 'Carte', montant: somme((v) => v.montant_carte ?? 0) },
          { mode: 'Crédit', montant: credit },
        ].filter((x) => x.montant > 0),
        produits: [...parProduit.entries()].map(([nom, x]) => ({ nom, ...x })).sort((a, b) => b.ca - a.ca).slice(0, 5),
      };
      const nbJours = Math.max(1, Math.round((fin.getTime() - debut.getTime()) / 86400000));
      const jours = Array.from({ length: Math.min(nbJours, 93) }, (_, i) => {
        const j = new Date(debut); j.setDate(debut.getDate() + i);
        return { cle: cleJour(j), libelle: nbJours <= 7 ? j.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '') : String(j.getDate()), total: 0 };
      });
      const dansPeriode = (x: Date) => x >= periode.debut && x < periode.fin;
      let nbJour = 0;
      const aujourdhui = cleJour(new Date());
      const parBoutique = new Map<string, { total: number; nb: number }>();
      for (const v of (ventes.data ?? []) as { total: number; realisee_le: string; boutique_id: string }[]) {
        const k = cleJour(new Date(v.realisee_le));
        const j = jours.find((x) => x.cle === k);
        if (j) j.total += v.total;
        if (vue === 'tableau' ? dansPeriode(new Date(v.realisee_le)) : k === aujourdhui) {
          nbJour++;
          const b = parBoutique.get(v.boutique_id) ?? { total: 0, nb: 0 };
          b.total += v.total; b.nb++; parBoutique.set(v.boutique_id, b);
        }
      }
      const stocksBruts = ((stocks.data ?? []) as { boutique_id: string; boutique: string; produit: string; quantite: number; seuil: number }[])
        .filter((x) => !boutique || x.boutique_id === boutique);
      const listeEnseignes = (enseignes.data ?? []) as { id: string; nom: string }[];
      type Brute = Omit<BoutiqueAccueil, 'enseigne' | 'ventesJour' | 'nbVentes' | 'critiques'>;
      // L'accueil ne montre que les boutiques auxquelles on a accès.
      const accessibles = ((boutiques.data ?? []) as Brute[])
        .filter((b) => direction || affectations.some((a) => a.boutique_id === b.id));
      const listeBoutiques: BoutiqueAccueil[] = accessibles.map((b) => ({
        ...b,
        // Une boutique est ouverte si elle est en service et que l'heure est dans ses horaires.
        actif: b.actif && (() => { const h = lireHoraires(b.horaires); return !h || estOuverteMaintenant(h); })(),
        horaires: (() => { const h = lireHoraires(b.horaires); return h ? afficherHoraires(h) : b.horaires; })(),
        enseigne: listeEnseignes.find((e) => e.id === b.enseigne_id)?.nom ?? '',
        ventesJour: parBoutique.get(b.id)?.total ?? 0,
        nbVentes: parBoutique.get(b.id)?.nb ?? 0,
        critiques: stocksBruts.filter((x) => x.boutique_id === b.id).length,
      }));
      setD({
        jours, ventesJour: [...parBoutique.values()].reduce((s, b) => s + b.total, 0), nbVentesJour: nbJour,
        critiques: stocksBruts.map((s) => ({ produit: s.produit, boutique: s.boutique, quantite: s.quantite, seuil: s.seuil })),
        transferts: transferts.count ?? 0,
        boutiques: listeBoutiques.filter((b) => b.actif && !b.magasin_general).length,
        membres: membres.count ?? 0,
        enseignes: listeEnseignes.map((e) => ({ ...e, boutiques: listeBoutiques.filter((b) => b.enseigne_id === e.id && b.actif).length })),
        listeBoutiques,
        recettes: somme((v) => v.total) - credit, credit,
        depenses: deps.error ? null : ((deps.data ?? []) as { montant: number }[]).reduce((x, y) => x + Number(y.montant), 0),
        categories: [...parCat.entries()].map(([nom, x]) => ({ nom, ...x })).sort((a, b) => b.ca - a.ca),
        journee,
      });
    })();
    return () => { vivant = false; };
  }, [boutique, direction, affectations, periode, vue, version]);

  const max = useMemo(() => Math.max(1, ...(d?.jours.map((j) => j.total) ?? [1])), [d]);
  const ici = boutique ? d?.listeBoutiques.find((b) => b.id === boutique) : undefined;
  const logoIci = ici ? enseigneDe(ici.enseigne) : null;
  const ouvrir = (id: string) => naviguer(cheminBoutique(id));
  const versStock = boutique ? () => naviguer(cheminBoutique(boutique, '/stock')) : undefined;
  const portee = boutique ? [ici?.nom, affectations.find((a) => a.boutique_id === boutique) ? LIBELLE_ROLE[affectations.find((a) => a.boutique_id === boutique)!.role] : 'Directrice'].filter(Boolean).join(' · ')
    : profil?.role === 'super_admin' ? 'Tout le groupe'
    : profil?.role === 'responsable_enseigne' ? 'Votre enseigne'
    : affectations.map((a) => `${a.boutique.nom} · ${LIBELLE_ROLE[a.role]}`).join('  ·  ') || 'Aucune boutique pour l’instant';
  let i = 0; const ordre = () => ({ ['--i' as string]: i++ });

  return (
    <div className="pile">
      <MessagesRecus boutique={boutique} />
      {boutique && ici && !ici.actif && !ici.magasin_general && (
        <section className="alerte-stock alerte-fermee" role="status">
          <span className="alerte-stock-icone"><Icone nom="historique" taille={24} /></span>
          <div className="pile-serree" style={{ gap: 4 }}>
            <strong>{ici.nom} est fermée en ce moment</strong>
            <span className="petit">{ici.horaires ? `Horaires : ${ici.horaires}.` : 'Elle n’est plus en service.'} {direction ? 'En tant que Directrice, vous gardez l’accès à tout.' : 'Les volets rouvrent aux heures d’ouverture.'}</span>
          </div>
        </section>
      )}

      {vue === 'tableau' && d && d.critiques.length > 0 && (
        <section className="alerte-stock" role="alert" aria-label="Alerte de stock critique">
          <span className="alerte-stock-icone"><Icone nom="alerte" taille={24} /></span>
          <div className="pile-serree" style={{ gap: 6 }}>
            <strong>{d.critiques.length} produit{d.critiques.length > 1 ? 's' : ''} sous le seuil critique</strong>
            <ul className="alerte-stock-liste">
              {d.critiques.slice(0, 4).map((c, k) => (
                <li key={k}><span>{c.produit} <span className="discret">· {c.boutique}</span></span>
                  <strong>{Math.max(0, c.quantite)} <small>/ {c.seuil}</small></strong></li>
              ))}
            </ul>
            {d.critiques.length > 4 && <span className="petit discret">Et {d.critiques.length - 4} autre{d.critiques.length - 4 > 1 ? 's' : ''}.</span>}
          </div>
          {versStock && <button className="bouton bouton-petit" onClick={versStock}>Voir le stock</button>}
        </section>
      )}

      {vue === 'tableau' && <FiltrePeriode valeur={periode} onChange={setPeriode} />}

      {vue === 'tableau' && <section className="tableau" aria-label="Tableau de bord">
        <div className="tuile tuile-accueil case-ventes" style={ordre()}>
          {/* La tuile reste noire dans les deux thèmes : le logo à plat y garde tout son éclat. */}
          {!boutique ? (
            // Tout le groupe : les logos de toutes les enseignes, pas seulement MAXI.
            <span className="accueil-logos-groupe" aria-hidden="true">
              <img className="accueil-logo" src="/marque/maxi-plat.png" alt="" width={180} height={65} />
              <img className="accueil-logo accueil-logo-carre" src="/marque/bazar-plat.png" alt="" width={72} height={77} />
            </span>
          ) : logoIci === 'bazar'
            ? <img className="accueil-logo accueil-logo-carre" src="/marque/bazar-plat.png" alt="" aria-hidden="true" width={72} height={77} />
            : <img className="accueil-logo" src="/marque/maxi-plat.png" alt="" aria-hidden="true" width={180} height={65} />}
          <div className="pile-serree">
            <span className="accueil-libelle">{boutique ? 'Ventes' : 'Ventes de toutes les boutiques'} · {periode.libelle}</span>
            <div className="ventes-jour">
              <span className="tuile-chiffre">{d ? <Compteur valeur={d.ventesJour} /> : '·'}<small style={{ color: '#cfc2a3' }}>FCFA</small></span>
              {d && <span className="puce puce-forte">{d.nbVentesJour} vente{d.nbVentesJour > 1 ? 's' : ''}</span>}
            </div>
            {!boutique && d && (() => {
              // Part de chaque enseigne dans le total : on voit d'un coup d'œil que tout le groupe est compté.
              const parts = d.enseignes.map((e) => ({ nom: e.nom, ca: d.listeBoutiques.filter((b) => b.enseigne_id === e.id).reduce((x, b) => x + b.ventesJour, 0) }));
              const magasins = d.listeBoutiques.filter((b) => b.magasin_general);
              const caMag = magasins.reduce((x, b) => x + b.ventesJour, 0);
              return (
                <span className="accueil-parts">
                  {parts.map((p) => <span key={p.nom} className="accueil-part">{p.nom} <strong>{fcfa(p.ca)} F</strong></span>)}
                  {magasins.length > 0 && <span className="accueil-part">Magasins <strong>{fcfa(caMag)} F</strong></span>}
                </span>
              );
            })()}
            <span className="petit" style={{ color: '#cfc2a3' }}>{!boutique && d ? `Tout le groupe · ${d.listeBoutiques.filter((b) => !b.magasin_general).length} boutiques${(() => { const m = d.listeBoutiques.filter((b) => b.magasin_general).length; return m ? `, ${m} magasin${m > 1 ? 's' : ''}` : ''; })()}` : portee}{boutique && ici ? ` · ${ici.actif ? 'Ouverte' : 'Fermée'}${ici.horaires ? ` · ${ici.horaires}` : ''}` : ''}</span>
          </div>
        </div>

        <Tuile titre="Stock critique" icone="alerte" style={ordre()} className={d?.critiques.length ? 'tuile-alerte case-stock' : 'case-stock'}
          onClick={versStock}>
          <span className="tuile-chiffre">{d ? <Compteur valeur={d.critiques.length} /> : '·'}</span>
          {d && (d.critiques.length ? (
            <ul className="mini-liste">
              {d.critiques.slice(0, 3).map((c, k) => (
                <li key={k}><span>{c.produit} <span className="discret">· {c.boutique}</span></span><strong>{Math.max(0, c.quantite)}</strong></li>
              ))}
            </ul>
          ) : <span className="vide-tuile">Aucun produit sous son seuil d’alerte.</span>)}
        </Tuile>

        <Tuile titre="Transferts en attente" icone="transferts" style={ordre()}
          onClick={boutique ? () => naviguer(cheminBoutique(boutique, '/transferts')) : undefined}>
          <span className="tuile-chiffre">{d ? <Compteur valeur={d.transferts} /> : '·'}</span>
          <span className="tuile-pied">{d?.transferts ? (boutique ? 'Demandés ou à fournir' : 'À traiter entre boutiques') : 'Aucune demande en cours'}</span>
        </Tuile>

        {boutique ? (
          <TuilePacks boutique={boutique} style={ordre()} />
        ) : (
          <Tuile titre="Boutiques ouvertes" icone="boutiques" style={ordre()} onClick={() => naviguer('/')}>
            <span className="tuile-chiffre">{d ? <Compteur valeur={d.boutiques} /> : '·'}{d && <small> / {d.listeBoutiques.filter((b) => !b.magasin_general).length}</small>}</span>
            <span className="tuile-pied">{d?.listeBoutiques.length ? 'Ouvertes maintenant, sur toutes les boutiques du groupe' : 'Créez la première boutique'}</span>
          </Tuile>
        )}

        <Tuile titre={periode.mode === 'jour' ? 'Ventes des 7 jours' : 'Ventes jour par jour'} icone="tendance" className="case-graphe" style={ordre()}>
          {d && (
            <>
              <div className="barres" role="img" aria-label={`Ventes des 7 derniers jours : ${d.jours.map((j) => `${j.libelle} ${fcfa(j.total)} FCFA`).join(', ')}`}>
                {d.jours.map((j, k) => (
                  <div key={j.cle} className="barre" title={`${fcfa(j.total)} FCFA`}>
                    <span className={`barre-col${k === d.jours.length - 1 ? ' aujourdhui' : ''}`} style={{ height: `${Math.max(4, (j.total / max) * 100)}%`, ['--i' as string]: k }} />
                    <small>{j.libelle}</small>
                  </div>
                ))}
              </div>
              <span className="tuile-pied">Total : {fcfa(d.jours.reduce((s, j) => s + j.total, 0))} FCFA{d.jours.every((j) => !j.total) ? ' · pas encore de vente enregistrée' : ''}</span>
            </>
          )}
        </Tuile>

        <Tuile titre="Catégories vendues" icone="modules" className="case-categories" style={ordre()}>
          {!d ? null : !d.categories.length ? <span className="vide-tuile">Aucune vente sur la période.</span> : (
            <ul className="mini-barres">
              {d.categories.slice(0, 5).map((c) => {
                const plus = Math.max(1, d.categories[0].ca);
                return (
                  <li key={c.nom}><span className="mini-barres-nom">{c.nom}</span>
                    <span className="mini-barres-piste"><span style={{ width: `${Math.max(4, (c.ca / plus) * 100)}%` }} /></span>
                    <strong>{fcfa(c.ca)}</strong></li>
                );
              })}
            </ul>
          )}
        </Tuile>

        <Tuile titre="Recettes et dépenses" icone="argent" className="case-recettes" style={ordre()}
          onClick={peut('/depenses') ? () => naviguer(boutique ? cheminBoutique(boutique, '/depenses') : '/depenses') : undefined}>
          {d && (
            <div className="recettes-depenses">
              <div><span className="tuile-pied">Recettes encaissées</span><strong className="montant-recette">{fcfa(d.recettes)} <small>F</small></strong>
                {d.credit > 0 && <span className="petit discret">+ {fcfa(d.credit)} F à crédit</span>}</div>
              <div><span className="tuile-pied">Dépenses</span><strong className="montant-depense">{d.depenses === null ? '·' : <>{fcfa(d.depenses)} <small>F</small></>}</strong></div>
              {d.depenses !== null && <div className={'recettes-solde' + (d.recettes - d.depenses < 0 ? ' negatif' : '')}><span className="tuile-pied">Reste</span><strong>{fcfa(d.recettes - d.depenses)} <small>F</small></strong></div>}
            </div>
          )}
        </Tuile>

        <Tuile titre={periode.mode === 'jour' ? 'La journée' : 'La période'} icone="historique" className="case-journee" style={ordre()} onClick={d ? () => setJournee(true) : undefined}>
          {d && (d.nbVentesJour ? (
            <div className="journee-faits">
              <span><small>Première vente</small><strong>{d.journee.premiere ? heure(d.journee.premiere) : '·'}</strong></span>
              <span><small>Dernière vente</small><strong>{d.journee.derniere ? heure(d.journee.derniere) : '·'}</strong></span>
              <span><small>Heure de pointe</small><strong>{d.journee.heurePointe !== null ? `${d.journee.heurePointe} h` : '·'}</strong></span>
              <span><small>Panier moyen</small><strong>{fcfa(d.ventesJour / Math.max(1, d.nbVentesJour))} F</strong></span>
              <span><small>Articles vendus</small><strong>{d.journee.articles}</strong></span>
              <span><small>Clients enregistrés</small><strong>{d.journee.clients}</strong></span>
            </div>
          ) : <span className="vide-tuile">Pas encore de vente : la journée commence.</span>)}
          {d && <span className="tuile-pied">Toucher pour la vue d’ensemble</span>}
        </Tuile>

        {!boutique && (() => {
          // Classement des boutiques sur la période : qui vend le plus, d'un coup d'œil.
          const liste = (d?.listeBoutiques ?? []).filter((b) => !b.magasin_general).sort((a, b) => b.ventesJour - a.ventesJour);
          const plus = Math.max(1, ...liste.map((b) => b.ventesJour));
          return (
            <Tuile titre="Ventes par boutique" icone="boutiques" className="case-pleine case-classement" style={ordre()}>
              {!liste.length ? <span className="vide-tuile">Aucune boutique pour l’instant.</span> : (
                <ol className="classement">
                  {liste.map((b, k) => {
                    const logo = enseigneDe(b.enseigne);
                    return (
                      <li key={b.id}>
                        <button className="classement-ligne" onClick={() => naviguer(cheminBoutique(b.id))}>
                          <span className="classement-rang">{k + 1}</span>
                          <span className="classement-logo">{logo ? <Logo enseigne={logo} decoratif /> : <span className="avatar">{b.nom.slice(0, 1)}</span>}</span>
                          <span className="classement-nom"><strong>{b.nom}</strong><small>{b.enseigne}{b.critiques ? ` · ${b.critiques} en stock critique` : ''}</small></span>
                          <span className="classement-barre" aria-hidden="true"><span style={{ width: `${(b.ventesJour / plus) * 100}%` }} /></span>
                          <span className="classement-montant"><strong>{fcfa(b.ventesJour)}</strong> <small>FCFA · {b.nbVentes} vente{b.nbVentes > 1 ? 's' : ''}</small></span>
                          <span className={'classement-etat' + (b.actif ? ' classement-ouverte' : '')} title={b.actif ? 'Ouverte' : 'Fermée'}><span className="point-etat" aria-hidden="true" /></span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </Tuile>
          );
        })()}
        {/* Directrice : chiffre d'affaires par enseigne et résumé de tous les modules. */}
        {!boutique && direction && d && <VueGlobale periode={periode} lieux={d.listeBoutiques} />}
      </section>}
      {journee && d && (
        <Fenetre titre={periode.mode === 'jour' ? 'Vue d’ensemble de la journée' : 'Vue d’ensemble de la période'} sousTitre={`${portee} · ${periode.libelle}`} icone="historique" fermer={() => setJournee(false)} large>
          <div className="pile-serree">
            <dl className="fiche-grille">
              <div><dt>Ventes</dt><dd>{fcfa(d.ventesJour)} F · {d.nbVentesJour} ticket{d.nbVentesJour > 1 ? 's' : ''}</dd></div>
              <div><dt>Recettes encaissées</dt><dd>{fcfa(d.recettes)} F</dd></div>
              <div><dt>Dépenses</dt><dd>{d.depenses === null ? 'Non visibles pour ce compte' : `${fcfa(d.depenses)} F`}</dd></div>
              <div><dt>Panier moyen</dt><dd>{fcfa(d.ventesJour / Math.max(1, d.nbVentesJour))} F</dd></div>
              <div><dt>Articles vendus</dt><dd>{d.journee.articles}</dd></div>
              <div><dt>Heure de pointe</dt><dd>{d.journee.heurePointe !== null ? `${d.journee.heurePointe} h` : '·'}</dd></div>
            </dl>
            <h4 className="fiche-sous-titre">Ventes heure par heure</h4>
            {(() => {
              const h = d.journee.parHeure, debut = Math.min(8, ...h.map((v, i) => (v ? i : 24))), fin = Math.max(20, ...h.map((v, i) => (v ? i : 0)));
              const plage = h.slice(debut, fin + 1), plus = Math.max(1, ...plage);
              return (
                <div className="barres barres-heures" role="img" aria-label={plage.map((v, i) => `${debut + i} h : ${fcfa(v)} FCFA`).join(', ')}>
                  {plage.map((v, i) => (
                    <div key={i} className="barre" title={`${debut + i} h : ${fcfa(v)} FCFA`}>
                      <span className={'barre-col' + (debut + i === d.journee.heurePointe ? ' aujourdhui' : '')} style={{ height: `${Math.max(3, (v / plus) * 100)}%` }} />
                      <small>{debut + i}h</small>
                    </div>
                  ))}
                </div>
              );
            })()}
            <div className="grille-deux">
              <div className="pile-serree">
                <h4 className="fiche-sous-titre">Paiements</h4>
                {!d.journee.paiements.length ? <p className="discret">Aucun paiement.</p> : (
                  <ul className="liste-simple">{d.journee.paiements.map((p) => <li key={p.mode}><span>{p.mode}</span><strong>{fcfa(p.montant)} F</strong></li>)}</ul>
                )}
              </div>
              <div className="pile-serree">
                <h4 className="fiche-sous-titre">Produits les plus vendus</h4>
                {!d.journee.produits.length ? <p className="discret">Aucun produit vendu.</p> : (
                  <ul className="liste-simple">{d.journee.produits.map((p) => <li key={p.nom}><span>{p.nom} <span className="discret">· {p.unites} u.</span></span><strong>{fcfa(p.ca)} F</strong></li>)}</ul>
                )}
              </div>
            </div>
          </div>
        </Fenetre>
      )}

      {vue === 'accueil' && !enseigne && d && <EnseignesAccueil d={d} directrice={directrice} apres={recharger} />}
      {ajout && enseigne && d && (
        <Fenetre titre="Ajouter une boutique" icone="boutiques" fermer={() => setAjout(false)}>
          <FormBoutique enseignes={d.enseignes.filter((e) => e.id === enseigne).map((e) => ({ id: e.id, nom: e.nom, couleur: null, actif: true }) as Enseigne)}
            fermer={() => setAjout(false)} apres={recharger} />
        </Fenetre>
      )}
      {detail && (
        <FenetreDetails titre={detail.nom} sousTitre={[detail.enseigne, detail.code].join(' · ')} icone="boutiques" fermer={() => setDetail(null)}
          visuel={enseigneDe(detail.enseigne) ? <Logo enseigne={enseigneDe(detail.enseigne)!} decoratif /> : undefined}
          tuiles={[
            { libelle: 'Ventes du jour', valeur: <>{fcfa(detail.ventesJour)} <small>FCFA</small></>, icone: 'tendance', forte: true, large: true },
            { libelle: 'Tickets du jour', valeur: detail.nbVentes, icone: 'historique' },
            { libelle: 'Stock critique', valeur: detail.critiques, icone: 'alerte', alerte: detail.critiques > 0 },
            { libelle: 'Statut', valeur: detail.actif ? 'Ouverte' : 'Fermée', icone: 'cadenas' },
            { libelle: 'Ville', valeur: detail.ville || '—', icone: 'enseigne' },
            { libelle: 'Adresse', valeur: detail.adresse || '—', icone: 'boutiques', large: true },
            { libelle: 'Téléphone', valeur: detail.telephone ? <a href={'tel:' + detail.telephone.split(' ').join('')}>{detail.telephone}</a> : '—', icone: 'messages' },
            { libelle: 'Horaires', valeur: detail.horaires || '—', icone: 'historique' },
          ]}
          actions={<><button className="bouton bouton-principal" onClick={() => { setDetail(null); ouvrir(detail.id); }}><Icone nom="fleche" taille={18} /> Ouvrir la boutique</button>
            <button className="bouton" onClick={() => setDetail(null)}>Fermer</button></>} />
      )}
      {edition && (
        <Fenetre titre={'Modifier ' + edition.nom} icone="crayon" fermer={() => setEdition(null)}>
          <FicheLieu lieu={edition} enregistrer={(m) => enregistrerLieu(edition, m)} fermer={() => setEdition(null)} />
        </Fenetre>
      )}

      {vue === 'accueil' && enseigne && <section id="boutiques-disponibles" className="pile-serree boutiques-accueil" aria-labelledby="titre-boutiques">
        {(() => {
          const sesBoutiques = (d?.listeBoutiques ?? []).filter((b) => !b.magasin_general && b.enseigne_id === enseigne);
          const nomEnseigne = d?.enseignes.find((e) => e.id === enseigne)?.nom ?? 'Enseigne';
          const logoEns = enseigneDe(nomEnseigne);
          const ouvertes = sesBoutiques.filter((b) => b.actif).length;
          return (
            <div className="enseigne-hero" style={{ ['--accent' as string]: logoEns === 'bazar' ? '#ef7d1a' : logoEns === 'maxi' ? '#c67b5c' : '#FF7A00' }}>
              <span className="enseigne-hero-logo">{logoEns ? <Logo enseigne={logoEns} decoratif /> : <span className="avatar">{nomEnseigne.slice(0, 1)}</span>}</span>
              <div className="enseigne-hero-texte">
                <span className="enseigne-hero-sur">Enseigne</span>
                <h2 id="titre-boutiques" className="enseigne-hero-nom">{nomEnseigne}</h2>
                <div className="enseigne-hero-chiffres">
                  <span><strong>{sesBoutiques.length}</strong> boutique{sesBoutiques.length > 1 ? 's' : ''}</span>
                  <span><strong>{ouvertes}</strong> ouverte{ouvertes > 1 ? 's' : ''}</span>
                  <span><strong>{fcfa(sesBoutiques.reduce((t, b) => t + b.ventesJour, 0))}</strong> FCFA aujourd’hui</span>
                </div>
              </div>
              {directrice && <button className="bouton bouton-principal enseigne-hero-ajout" onClick={() => setAjout(true)}><Icone nom="ajouter" taille={18} /> Ajouter une boutique</button>}
            </div>
          );
        })()}
        {erreurGestion && <p className="alerte alerte-erreur" role="alert">{erreurGestion}</p>}
        {d && (d.listeBoutiques.some((b) => !b.magasin_general && b.enseigne_id === enseigne) ? (
          <div className="grille-boutiques">
            {d.listeBoutiques.filter((b) => !b.magasin_general && (!enseigne || b.enseigne_id === enseigne))
              .sort((a, b2) => a.enseigne.localeCompare(b2.enseigne) || a.nom.localeCompare(b2.nom)).map((b, k) => {
              const logo = enseigneDe(b.enseigne);
              return (
                <Fragment key={b.id}>
                <article key={b.id} className={'carte-boutique carte-boutique-v3 carte-cliquable' + (b.actif ? '' : ' carte-boutique-fermee')} style={{ ['--i' as string]: k }}
                  role="link" tabIndex={0} aria-label={`Ouvrir ${b.nom}`} onClick={() => ouvrir(b.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ouvrir(b.id); } }}>
                  <div className="carte-boutique-tete">
                    <span className="cb3-logo">{logo ? <Logo enseigne={logo} decoratif /> : <span className="avatar">{b.nom.slice(0, 1)}</span>}</span>
                    <span className="carte-boutique-etat">
                      <span className={'etat ' + (b.actif ? 'etat-ouvert' : 'etat-ferme')}>{b.actif ? 'Ouverte' : 'Fermée'}</span>
                      <span className="code">{b.code}</span>
                    </span>
                  </div>
                  <div className="pile-serree" style={{ gap: 2 }}>
                    <h3 className="carte-boutique-nom">{b.nom}</h3>
                    <span className="discret petit">{[b.enseigne, b.ville].filter(Boolean).join(' · ')}</span>
                  </div>
                  <dl className="carte-boutique-chiffres">
                    <div><dt>Ventes du jour</dt><dd>{fcfa(b.ventesJour)} <small>FCFA</small></dd></div>
                    <div className={b.critiques ? 'attention' : ''}><dt>Stock critique</dt><dd>{b.critiques}</dd></div>
                  </dl>
                  {directrice && suppression === b.id ? (
                    <span className="confirmation-ligne" onClick={(e) => e.stopPropagation()}>
                      <span className="petit">Supprimer {b.nom} ? Elle disparaît des listes ; ses ventes passées restent.</span>
                      <button className="bouton bouton-petit bouton-danger" onClick={() => supprimerBoutique(b.id)}>Oui, supprimer</button>
                      <button className="bouton bouton-petit" onClick={() => setSuppression(null)}>Non</button>
                    </span>
                  ) : (
                    <div className="cb3-pied" onClick={(e) => e.stopPropagation()}>
                      <button className="cb3-details" onClick={() => setDetail(b)}><Icone nom="oeil" taille={16} /> Détails</button>
                      {directrice && <button className="outil-rond" title={'Modifier ' + b.nom} aria-label={'Modifier ' + b.nom} onClick={() => ouvrirEdition(b.id)}><Icone nom="crayon" taille={17} /></button>}
                      {directrice && <button className="outil-rond outil-danger" title={'Supprimer ' + b.nom} aria-label={'Supprimer ' + b.nom} onClick={() => setSuppression(b.id)}><Icone nom="corbeille" taille={17} /></button>}
                      <button className="cb3-ouvrir" onClick={() => ouvrir(b.id)}>Ouvrir la boutique <Icone nom="fleche" taille={16} /></button>
                    </div>
                  )}
                </article>
                </Fragment>
              );
            })}
          </div>
        ) : (
          <div className="vide">
            <p>{direction ? 'Aucune boutique dans cette enseigne pour l’instant.' : 'Aucune boutique ne vous est encore confiée.'}</p>
            {directrice && <p className="discret">Ajoutez vos boutiques : leur nom commencera par celui de l’enseigne, avec son logo.</p>}
            {peut('/boutiques')
              ? <button className="bouton bouton-principal" style={{ justifySelf: 'center' }} onClick={() => naviguer('/boutiques')}>Créer la première boutique</button>
              : <p className="discret">La direction ajoutera les boutiques du groupe.</p>}
          </div>
        ))}
      </section>}

    </div>
  );
}

function Tuile({ titre, icone, children, onClick, className = '', style, id }: {
  titre: string; icone: string; children: ReactNode; onClick?: () => void; className?: string; style?: CSSProperties; id?: string;
}) {
  const contenu = (
    <>
      <span className="tuile-tete">
        <span className="tuile-titre">{titre}</span>
        <span className="tuile-icone"><Icone nom={icone} taille={22} /></span>
      </span>
      <span className="pile-serree">{children}</span>
    </>
  );
  return onClick
    ? <button type="button" className={`tuile ${className}`} style={style} onClick={onClick}>{contenu}</button>
    : <div className={`tuile ${className}`} style={style} id={id} tabIndex={id ? -1 : undefined}>{contenu}</div>;
}

/** Accueil : les enseignes du groupe (MAXI Cosmétique, Bazar…). Un toucher ouvre leurs boutiques. */
function EnseignesAccueil({ d, directrice, apres }: { d: Donnees; directrice: boolean; apres: () => Promise<void> }) {
  const [nouvelle, setNouvelle] = useState(false);
  const [detailEnseigne, setDetailEnseigne] = useState<string | null>(null);
  const [edition, setEdition] = useState<Enseigne | null>(null);
  const [suppression, setSuppression] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  async function ouvrirEdition(id: string) {
    const { data } = await supabase.from('enseignes').select('*').eq('id', id).single();
    if (data) setEdition(data as Enseigne);
  }
  async function supprimer(id: string) {
    setErreur('');
    const { error } = await supabase.rpc('supprimer_enseigne', { p_enseigne: id });
    setSuppression(null);
    if (error) return setErreur(messageErreur(error));
    await apres();
  }
  const boutiques = d.listeBoutiques.filter((b) => !b.magasin_general);
  const avecBoutiques = d.enseignes
    .map((e) => {
      const siennes = boutiques.filter((b) => b.enseigne_id === e.id);
      return { ...e, siennes, ouvertes: siennes.filter((b) => b.actif).length,
        ventes: siennes.reduce((t, b) => t + b.ventesJour, 0), critiques: siennes.reduce((t, b) => t + b.critiques, 0) };
    })
    // La Directrice voit toutes les enseignes, même sans boutique (elle y ajoute les siennes).
    .filter((e) => directrice || e.siennes.length);
  const magasins = d.listeBoutiques.filter((b) => b.magasin_general);
  return (
    <section className="pile-serree" aria-labelledby="titre-enseignes">
      <div className="section-tete">
        <h2 id="titre-enseignes" className="titre-section">Nos enseignes</h2>
        <span className="actions-ligne">
          <span className="puce puce-forte">{boutiques.length} boutique{boutiques.length > 1 ? 's' : ''}</span>
          {directrice && <button className="bouton bouton-petit bouton-anime" onClick={() => setNouvelle(true)}><span className="bouton-anime-icone"><Icone nom="enseigne" taille={16} /><span className="bouton-anime-plus" aria-hidden="true">+</span></span> Nouvelle enseigne</button>}
        </span>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {nouvelle && <Fenetre titre="Nouvelle enseigne" icone="enseigne" fermer={() => setNouvelle(false)}><FormEnseigne fermer={() => setNouvelle(false)} apres={apres} /></Fenetre>}
      {edition && (
        <Fenetre titre={'Modifier ' + edition.nom} icone="crayon" fermer={() => setEdition(null)}>
          <FicheEnseigne enseigne={edition} fermer={() => setEdition(null)} enregistrer={async (m) => {
            const n = { ...edition, ...m };
            const { error } = await supabase.rpc('modifier_enseigne', { p_enseigne: n.id, p_nom: n.nom, p_couleur: n.couleur, p_actif: n.actif });
            if (error) throw new Error(messageErreur(error));
            await apres();
          }} />
        </Fenetre>
      )}
      {(() => {
        const e = avecBoutiques.find((x) => x.id === detailEnseigne);
        if (!e) return null;
        const logo = enseigneDe(e.nom);
        return (
          <FenetreDetails titre={e.nom} sousTitre="Enseigne" icone="enseigne" fermer={() => setDetailEnseigne(null)}
            visuel={logo ? <Logo enseigne={logo} decoratif /> : undefined}
            tuiles={[
              { libelle: 'Ventes du jour', valeur: <>{fcfa(e.ventes)} <small>FCFA</small></>, icone: 'tendance', forte: true, large: true },
              { libelle: 'Boutiques', valeur: e.siennes.length, icone: 'boutiques' },
              { libelle: 'Ouvertes', valeur: e.ouvertes, icone: 'cadenas' },
              { libelle: 'Stock critique', valeur: e.critiques, icone: 'alerte', alerte: e.critiques > 0 },
              ...e.siennes.map((b) => ({ libelle: b.nom, valeur: <>{fcfa(b.ventesJour)} <small>FCFA</small></>, icone: 'fleche',
                onClick: () => { setDetailEnseigne(null); naviguer(cheminBoutique(b.id)); } })),
            ]}
            actions={<><button className="bouton bouton-principal" onClick={() => { setDetailEnseigne(null); naviguer(cheminEnseigne(e.id)); }}><Icone nom="fleche" taille={18} /> Voir les boutiques</button>
              <button className="bouton" onClick={() => setDetailEnseigne(null)}>Fermer</button></>} />
        );
      })()}
      {!avecBoutiques.length && <div className="vide"><p>{directrice ? 'Aucune enseigne pour l’instant : créez-en une.' : 'Aucune boutique ne vous est encore confiée.'}</p></div>}
      <div className="grille-boutiques">
        {avecBoutiques.map((e, k) => {
          const logo = enseigneDe(e.nom);
          const ouvrir = () => naviguer(cheminEnseigne(e.id));
          return (
            <article key={e.id} className="carte-enseigne-v2 carte-cliquable"
              style={{ ['--i' as string]: k, ['--accent' as string]: logo === 'bazar' ? '#ef7d1a' : logo === 'maxi' ? '#c67b5c' : '#FF7A00' }}
              role="link" tabIndex={0} aria-label={`Voir les boutiques ${e.nom}`} onClick={ouvrir}
              onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ouvrir(); } }}>
              {/* Vitrine : le logo posé sur un petit podium, dans un écrin chaud teinté de la couleur de l'enseigne */}
              <div className="vitrine-enseigne">
                <span className="vitrine-podium" aria-hidden="true" />
                <span className="vitrine-logo">{logo ? <Logo enseigne={logo} decoratif /> : <span className="avatar">{e.nom.slice(0, 1)}</span>}</span>
              </div>
              {/* Une enseigne ne porte pas de récapitulatif chiffré : il est sur chacune de ses boutiques. */}
              <div className="enseigne-corps">
                <h3 className="enseigne-nom">{e.nom}</h3>
                <p className="enseigne-ligne">
                  <span>{e.siennes.length} boutique{e.siennes.length > 1 ? 's' : ''}</span>
                  <span className="enseigne-sep" aria-hidden="true">·</span>
                  <span className={e.ouvertes ? 'enseigne-ouvertes' : ''}><span className="point-etat" aria-hidden="true" /> {e.ouvertes} ouverte{e.ouvertes > 1 ? 's' : ''}</span>
                </p>
              </div>
              {directrice && suppression === e.id ? (
                <span className="confirmation-ligne" onClick={(ev) => ev.stopPropagation()}>
                  <span className="petit">Supprimer l’enseigne {e.nom} ?{e.siennes.length ? ' Supprimez d’abord ses boutiques.' : ''}</span>
                  <button className="bouton bouton-petit bouton-danger" onClick={() => supprimer(e.id)}>Oui, supprimer</button>
                  <button className="bouton bouton-petit" onClick={() => setSuppression(null)}>Non</button>
                </span>
              ) : (
                <div className="enseigne-pied" onClick={(ev) => ev.stopPropagation()}>
                  <span className="enseigne-outils">
                    <button className="outil-rond" title={'Détails de ' + e.nom} aria-label={'Détails de ' + e.nom} onClick={() => setDetailEnseigne(e.id)}><Icone nom="oeil" taille={18} /></button>
                    {directrice && <button className="outil-rond" title={'Modifier ' + e.nom} aria-label={'Modifier ' + e.nom} onClick={() => ouvrirEdition(e.id)}><Icone nom="crayon" taille={18} /></button>}
                    {directrice && <button className="outil-rond outil-danger" title={'Supprimer ' + e.nom} aria-label={'Supprimer ' + e.nom} onClick={() => setSuppression(e.id)}><Icone nom="corbeille" taille={18} /></button>}
                  </span>
                  <button className="enseigne-ouvrir" onClick={ouvrir}>
                    {e.siennes.length ? 'Voir les boutiques' : 'Ajouter des boutiques'} <Icone nom="fleche" taille={16} />
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {!!magasins.length && (
        <>
          <div className="section-tete"><h2 className="titre-section">Magasins</h2></div>
          <div className="grille-boutiques">
            {magasins.map((m) => (
              <article key={m.id} className="carte carte-magasin carte-cliquable" role="link" tabIndex={0} aria-label={`Ouvrir ${m.nom}`}
                onClick={() => naviguer(cheminBoutique(m.id))}
                onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); naviguer(cheminBoutique(m.id)); } }}>
                <span className="carte-icone"><Icone nom="entrepot" /></span>
                <div className="pile-serree" style={{ gap: 2 }}><strong>{m.nom} <span className="code">{m.code}</span></strong>
                  <span className="discret petit">Stock commun des boutiques</span></div>
                <div className={'carte-magasin-chiffre' + (m.critiques ? ' attention' : '')}><span className="discret petit">Stock critique</span><strong>{m.critiques}</strong></div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** Packs de la boutique : combien, lesquels sont disponibles, et « Vendre » ouvre la caisse avec le pack. */
function TuilePacks({ boutique, style }: { boutique: string; style?: CSSProperties }) {
  const [packs, setPacks] = useState<{ produit_id: string; nom: string; variante: string | null; prix: number; quantite: number; vente_bloquee?: boolean }[] | null>(null);
  const [ouvert, setOuvert] = useState(false);
  useEffect(() => {
    void toutLire((de, a) => supabase.rpc('catalogue_boutique', { p_boutique: boutique }).order('nom').order('produit_id').range(de, a)).then(({ data }) =>
      setPacks(((data ?? []) as { produit_id: string; nom: string; variante: string | null; prix: number; quantite: number; est_pack?: boolean; vente_bloquee?: boolean }[]).filter((a) => a.est_pack)));
  }, [boutique]);
  const dispo = (packs ?? []).filter((p) => p.quantite > 0 && !p.vente_bloquee).length;
  const vendre = (id: string) => naviguer(cheminBoutique(boutique, '/caisse') + '?pack=' + id);
  return (
    <>
      <Tuile titre="Packs" icone="boutiques" style={style} onClick={packs?.length ? () => setOuvert(true) : undefined}>
        <span className="tuile-chiffre">{packs ? <Compteur valeur={packs.length} /> : '·'}</span>
        <span className="tuile-pied">{!packs ? '' : !packs.length ? 'Aucun pack : créez-en dans le Stock' : `${dispo} disponible${dispo > 1 ? 's' : ''} à la vente · toucher pour vendre`}</span>
      </Tuile>
      {ouvert && packs && (
        <Fenetre titre="Packs de la boutique" sousTitre="« Vendre » ouvre la caisse avec le pack dans le panier." icone="boutiques" fermer={() => setOuvert(false)}>
          <ul className="liste">
            {packs.map((p) => (
              <li key={p.produit_id} className="ligne-reglage"><div className="ligne">
                <span className="carte-icone"><Icone nom="boutiques" /></span>
                <div className="ligne-principal"><span className="ligne-titre">{[p.nom, p.variante].filter(Boolean).join(' ')}</span>
                  <span className="discret petit">{fcfa(p.prix)} F · {p.vente_bloquee ? 'retiré de la vente' : p.quantite > 0 ? `${p.quantite} disponible${p.quantite > 1 ? 's' : ''}` : 'un article manque en stock'}</span></div>
                <button className="bouton bouton-principal bouton-petit" disabled={p.quantite <= 0 || p.vente_bloquee} onClick={() => vendre(p.produit_id)}><Icone nom="caisse" taille={16} /> Vendre</button>
              </div></li>
            ))}
          </ul>
        </Fenetre>
      )}
    </>
  );
}
