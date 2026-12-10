import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Icone } from '../Icone';
import { oublierLieux } from '../lieux';
import { afficherHoraires, ecrireHoraires, estOuverteMaintenant, JOURS, lireHoraires } from '../horaires';
import { naviguer } from '../navigation';
import { messageErreur, supabase, type Boutique, type Enseigne } from '../supabase';

// Paramètres : le centre de contrôle de la Directrice. Tout se règle d'ici :
// ouverture et fiche de chaque boutique, magasin général, enseignes, plafonds de remise.
// La base revérifie chaque droit (fonctions réservées à la direction).

interface Reglage { cle: string; valeur: unknown }
const LIBELLE_REGLAGE: Record<string, { titre: string; aide: string; unite: string; max: number }> = {
  seuil_critique_defaut: { titre: 'Seuil critique', aide: 'Un produit qui descend à ce nombre d’unités ou moins déclenche une alerte. 0 : seule la rupture alerte.', unite: 'unités', max: 100000 },
  remise_max_pct_gerant: { titre: 'Remise maximale d’une gérante', aide: 'En pourcentage du prix, de 0 à 100.', unite: '%', max: 100 },
  remise_max_pct_vendeur: { titre: 'Remise maximale d’un vendeur', aide: 'En pourcentage du prix, de 0 à 100.', unite: '%', max: 100 },
  fidelite_points_par_1000: { titre: 'Points de fidélité gagnés', aide: 'Points accordés au client pour chaque tranche de 1 000 FCFA payés. 0 : pas de points.', unite: 'points', max: 10000 },
  fidelite_points_par_passage: { titre: 'Points par passage', aide: 'Points gagnés par le client à chaque passage en boutique (chaque vente où il est indiqué). 0 : pas de points.', unite: 'points', max: 10000 },
  fidelite_seuil_remise: { titre: 'Remise proposée à partir de', aide: 'Dès que les points du client valent ce montant, la caisse affiche sa remise avec le bouton « Appliquer ».', unite: 'FCFA', max: 10000 },
  fidelite_valeur_point: { titre: 'Valeur d’un point', aide: 'Remise en FCFA accordée pour un point utilisé à la caisse.', unite: 'FCFA', max: 10000 },
  credit_delai_jours: { titre: 'Délai de paiement d’un crédit client', aide: 'Échéance d’une vente à crédit, en jours. La gérante peut reporter une échéance, avec un motif.', unite: 'jours', max: 365 },
  fournisseur_delai_jours: { titre: 'Délai de paiement d’une facture fournisseur', aide: 'Échéance proposée pour une facture liée à une fiche fournisseur, en jours.', unite: 'jours', max: 365 },
  marge_minimale_pct: { titre: 'Marge minimale', aide: 'Part du prix de vente à garder au-dessus du prix d’achat. Une promotion ne descend jamais en dessous ; une vente plus basse demande la gérante. 0 : aucune.', unite: '%', max: 90 },
  alerte_variation_prix_pct: { titre: 'Alerte de changement de prix', aide: 'Un prix de vente qui monte ou baisse d’au moins ce pourcentage prévient la direction. 0 : jamais.', unite: '%', max: 90 },
  seuil_depense_importante: { titre: 'Seuil d’une dépense importante', aide: 'Une dépense de ce montant ou plus prévient la direction (voir les notifications).', unite: 'FCFA', max: 100000000 },
  retour_delai_jours: { titre: 'Délai de retour', aide: 'Nombre de jours après la vente pendant lesquels un retour est accepté ; au-delà, seule la direction l’enregistre. 0 : sans limite.', unite: 'jours', max: 365 },
  cloture_ecart_tolere: { titre: 'Écart de caisse toléré', aide: 'En dessous, une clôture avec écart reste une simple information ; au-delà, l’alerte est urgente.', unite: 'FCFA', max: 100000000 },
  deconnexion_inactivite_min: { titre: 'Déconnexion automatique', aide: 'Après ce nombre de minutes sans activité, l’appareil se déconnecte. 0 : jamais.', unite: 'minutes', max: 1440 },
};
/** Les réglages rangés par thème. */
const GROUPES_REGLAGES: { titre: string; icone: string; aide: string; cles: string[] }[] = [
  { titre: 'Remises à la caisse', icone: 'caisse', aide: 'La remise la plus forte que la gérante peut accorder sur un article ou un panier.', cles: ['remise_max_pct_gerant'] },
  { titre: 'Fidélité des clients', icone: 'compte', aide: 'Le client gagne des points à chaque achat, puis les utilise comme remise.', cles: ['fidelite_points_par_passage', 'fidelite_valeur_point', 'fidelite_seuil_remise'] },
  { titre: 'Prix et marges', icone: 'tendance', aide: 'Protéger les marges et surveiller les changements de prix.', cles: ['marge_minimale_pct', 'alerte_variation_prix_pct'] },
  { titre: 'Stock', icone: 'stock', aide: 'Quand un produit est considéré comme presque épuisé.', cles: ['seuil_critique_defaut'] },
  { titre: 'Échéances et retours', icone: 'calendrier', aide: 'Délais de paiement et de retour des articles.', cles: ['credit_delai_jours', 'fournisseur_delai_jours', 'retour_delai_jours'] },
  { titre: 'Contrôle et sécurité', icone: 'cadenas', aide: 'Alertes d’argent et sécurité des appareils.', cles: ['cloture_ecart_tolere', 'seuil_depense_importante', 'deconnexion_inactivite_min'] },
];

import { SectionSauvegarde } from '../Robustesse';
import { RoutesTransfert } from './Transferts';
import { ReglesNotifications } from './ReglesNotifications';
import { chargerReglages } from '../reglages';
import { ChampHoraires } from '../ChampHoraires';
import { confirmer } from '../Confirmation';
import { FusionDoublons } from './Doublons';

// Les paramètres, rangés par catégorie : un onglet par sujet.
const ONGLETS_PARAMETRES = [
  { id: 'boutiques', libelle: 'Boutiques', icone: 'boutiques' },
  { id: 'promotions', libelle: 'Promotions', icone: 'tendance' },
  { id: 'categories', libelle: 'Catégories', icone: 'stock' },
  { id: 'doublons', libelle: 'Doublons', icone: 'recherche' },
  { id: 'caisse', libelle: 'Caisse et ticket', icone: 'caisse' },
  { id: 'regles', libelle: 'Remises et règles', icone: 'reglages' },
  { id: 'notifications', libelle: 'Notifications', icone: 'cloche' },
  { id: 'transferts', libelle: 'Transferts', icone: 'transferts' },
  { id: 'sauvegarde', libelle: 'Sauvegarde', icone: 'telecharger' },
  { id: 'raccourcis', libelle: 'Accès rapides', icone: 'modules' },
] as const;
type OngletParametres = (typeof ONGLETS_PARAMETRES)[number]['id'];

export function Parametres() {
  const [onglet, setOnglet] = useState<OngletParametres>(() => {
    const o = new URLSearchParams(location.search).get('onglet');
    return (ONGLETS_PARAMETRES.some((x) => x.id === o) ? o : 'boutiques') as OngletParametres;
  });
  const choisir = (o: OngletParametres) => { setOnglet(o); history.replaceState(null, '', '/parametres?onglet=' + o); };
  const [boutiques, setBoutiques] = useState<Boutique[]>([]);
  const [enseignes, setEnseignes] = useState<Enseigne[]>([]);
  const [reglages, setReglages] = useState<Reglage[]>([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [enCours, setEnCours] = useState<string | null>(null);

  const charger = useCallback(async () => {
    const [b, e, p] = await Promise.all([
      supabase.from('boutiques').select('*').order('nom'),
      supabase.from('enseignes').select('*').order('nom'),
      supabase.from('parametres').select('cle, valeur').order('cle'),
    ]);
    if (b.error || e.error || p.error) setErreur(messageErreur(b.error ?? e.error ?? p.error));
    setBoutiques((b.data as Boutique[]) ?? []);
    setEnseignes((e.data as Enseigne[]) ?? []);
    setReglages((p.data as Reglage[]) ?? []);
    setChargement(false);
  }, []);
  useEffect(() => { void charger(); }, [charger]);

  async function enregistrerLieu(b: Boutique, maj: Partial<Boutique>) {
    const n = { ...b, ...maj };
    const { error } = await supabase.rpc('modifier_boutique', {
      p_boutique: n.id, p_nom: n.nom, p_adresse: n.adresse ?? '', p_telephone: n.telephone ?? '', p_actif: n.actif,
      p_ville: n.ville, p_horaires: n.horaires, p_description: n.description, p_couleur: n.couleur, p_logo_url: n.logo_url,
    });
    if (error) throw new Error(messageErreur(error));
    oublierLieux();
    setBoutiques((l) => l.map((x) => (x.id === n.id ? n : x)));
  }

  async function enregistrerEnseigne(e: Enseigne, maj: Partial<Enseigne>) {
    const n = { ...e, ...maj };
    const { error } = await supabase.rpc('modifier_enseigne', { p_enseigne: n.id, p_nom: n.nom, p_couleur: n.couleur, p_actif: n.actif });
    if (error) throw new Error(messageErreur(error));
    setEnseignes((l) => l.map((x) => (x.id === n.id ? n : x)));
  }

  async function basculerEnseigne(e: Enseigne) {
    setEnCours(e.id); setErreur('');
    try { await enregistrerEnseigne(e, { actif: !e.actif }); } catch (x) { setErreur((x as Error).message); }
    setEnCours(null);
  }

  if (chargement) return <p className="discret" aria-busy="true">Chargement…</p>;
  const lesBoutiques = boutiques.filter((b) => !b.magasin_general);
  const magasins = boutiques.filter((b) => b.magasin_general);
  const ouvertes = lesBoutiques.filter((b) => { const h = lireHoraires(b.horaires); return b.actif && (!h || estOuverteMaintenant(h)); }).length;
  const basculerFiche = (id: string) => setOuvert((o) => (o === id ? null : id));

  return (
    <div className="pile">
      <nav className="onglets-parametres" role="tablist" aria-label="Catégories de paramètres">
        {ONGLETS_PARAMETRES.map((o) => (
          <button key={o.id} type="button" role="tab" aria-selected={onglet === o.id} className="onglet-parametre" onClick={() => choisir(o.id)}>
            <Icone nom={o.icone} taille={17} /><span>{o.libelle}</span>
          </button>
        ))}
      </nav>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}

      <div className="volet-parametres" key={onglet}>
      {onglet === 'boutiques' && <>
      <section className="pile-serree">
        <div className="section-tete">
          <h2 className="titre-section">Boutiques</h2>
          <span className="puce puce-forte">{ouvertes} ouverte{ouvertes > 1 ? 's' : ''} sur {lesBoutiques.length}</span>
        </div>
        <p className="discret petit">Pour chaque boutique : les jours d’ouverture, l’heure d’ouverture et l’heure de fermeture. Hors de ces horaires, la boutique est fermée pour son équipe (plus de vente) ; ces horaires ne s’appliquent pas à la Directrice.</p>
        <ul className="liste">
          {lesBoutiques.map((b) => (
            <LigneHoraires key={b.id} boutique={b} enseigne={enseignes.find((e) => e.id === b.enseigne_id)?.nom ?? ''}
              enregistrer={(horaires) => enregistrerLieu(b, { horaires })} />
          ))}
        </ul>
        {!lesBoutiques.length && <div className="vide"><p>Aucune boutique pour l’instant.</p></div>}
      </section>

      <section className="pile-serree">
        <div className="section-tete">
          <h2 className="titre-section">Magasins</h2>
          <button className="lien-discret" onClick={() => naviguer('/magasins')}>Voir et ajouter des magasins</button>
        </div>
        <ul className="liste">
          {magasins.map((m) => (
            <li key={m.id} className="ligne-reglage">
              <div className="ligne">
                <span className="carte-icone"><Icone nom="stock" /></span>
                <div className="ligne-principal">
                  <span className="ligne-titre">{m.nom} <span className="code">{m.code}</span></span>
                  <span className="discret petit">{[m.ville, m.adresse, m.telephone].filter(Boolean).join(' · ') || 'Pas d’adresse renseignée'}</span>
                </div>
                <button className="bouton-icone bouton-icone-action" aria-expanded={ouvert === m.id} onClick={() => basculerFiche(m.id)}
                  title={ouvert === m.id ? 'Fermer' : 'Modifier ' + m.nom} aria-label={ouvert === m.id ? 'Fermer' : 'Modifier ' + m.nom}>
                  <Icone nom={ouvert === m.id ? 'fermer' : 'crayon'} taille={18} />
                </button>
              </div>
              {ouvert === m.id && <FicheLieu lieu={m} enregistrer={(x) => enregistrerLieu(m, x)} fermer={() => setOuvert(null)} />}
            </li>
          ))}
        </ul>
      </section>

      <section className="pile-serree">
        <h2 className="titre-section">Enseignes</h2>
        <ul className="liste">
          {enseignes.map((e) => (
            <li key={e.id} className="ligne-reglage">
              <div className="ligne">
                <span className="pastille" style={{ background: e.couleur ?? 'var(--or)' }} aria-hidden="true" />
                <div className="ligne-principal">
                  <span className="ligne-titre">{e.nom}</span>
                  <span className="discret petit">{lesBoutiques.filter((b) => b.enseigne_id === e.id).length} boutique(s)</span>
                </div>
                <Interrupteur actif={e.actif} oui="Active" non="Inactive" occupe={enCours === e.id}
                  libelle={(e.actif ? 'Désactiver ' : 'Activer ') + e.nom} onChange={() => basculerEnseigne(e)} />
                <button className="bouton-icone bouton-icone-action" aria-expanded={ouvert === e.id} onClick={() => basculerFiche(e.id)}
                  title={ouvert === e.id ? 'Fermer' : 'Modifier ' + e.nom} aria-label={ouvert === e.id ? 'Fermer' : 'Modifier ' + e.nom}>
                  <Icone nom={ouvert === e.id ? 'fermer' : 'crayon'} taille={18} />
                </button>
              </div>
              {ouvert === e.id && <FicheEnseigne enseigne={e} enregistrer={(m) => enregistrerEnseigne(e, m)} fermer={() => setOuvert(null)} />}
            </li>
          ))}
        </ul>
      </section>

      </>}

      {onglet === 'promotions' && <>
        {reglages.some((r) => r.cle === 'promo_globale_pct')
          ? <PromotionGlobale reglages={reglages} apres={(cle, v) => setReglages((l) => l.map((x) => (x.cle === cle ? { ...x, valeur: v } : x)))} />
          : <div className="vide"><p>Aucune promotion générale n’est disponible.</p></div>}
        <PromotionsCategories />
      </>}

      {onglet === 'categories' && <CategoriesParEnseigne enseignes={enseignes} />}

      {onglet === 'doublons' && <FusionDoublons />}

      {onglet === 'caisse' && <TicketEtPaiements reglages={reglages} apres={(cle, v) => setReglages((l) => l.map((x) => (x.cle === cle ? { ...x, valeur: v } : x)))} />}

      {onglet === 'notifications' && <ReglesNotifications lieux={boutiques.map((b) => ({ id: b.id, nom: b.nom }))} />}

      {onglet === 'regles' && (() => {
        const maj = (cle: string, v: unknown) => setReglages((l) => l.map((x) => (x.cle === cle ? { ...x, valeur: v } : x)));
        return (
          <section className="pile-serree reglages-groupes">
            <h2 className="titre-section">Remises et règles du groupe</h2>
            <p className="discret petit">Ces règles valent pour toutes les boutiques. Chaque changement est inscrit au journal.</p>
            {GROUPES_REGLAGES.map((g) => {
              const lignes = g.cles.map((c) => reglages.find((x) => x.cle === c)).filter(Boolean) as Reglage[];
              if (!lignes.length) return null;
              return (
                <div key={g.titre} className="groupe-reglages">
                  <div className="groupe-reglages-tete">
                    <span className="groupe-reglages-icone"><Icone nom={g.icone} taille={20} /></span>
                    <span><strong>{g.titre}</strong><small className="discret">{g.aide}</small></span>
                  </div>
                  <ul className="liste">
                    {lignes.map((rg) => {
                      const cleActive = rg.cle.replace('remise_max_pct_', 'remise_active_');
                      const active = rg.cle.startsWith('remise_max_pct_') ? reglages.find((x) => x.cle === cleActive) : undefined;
                      return <LigneReglage key={rg.cle} reglage={rg} active={active ? active.valeur !== false : undefined}
                        cleActive={active ? cleActive : undefined} apres={(cle, v) => maj(cle, v)} />;
                    })}
                    {g.titre === 'Échéances et retours' && reglages.filter((x) => x.cle === 'credit_bloquer_si_echu').map((x) => (
                      <LigneBascule key={x.cle} cle={x.cle} actif={x.valeur !== false} titre="Bloquer le crédit d’un client en retard"
                        aide="Un client qui a un crédit échu ne peut plus acheter à crédit tant qu’il n’a pas réglé ou obtenu un report."
                        apres={(v) => maj(x.cle, v)} />
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>
        );
      })()}

      {onglet === 'transferts' && <RoutesTransfert />}

      {onglet === 'sauvegarde' && <SectionSauvegarde />}

      {onglet === 'raccourcis' && <section className="pile-serree">
        <h2 className="titre-section">Accès rapides</h2>
        <div className="grille-raccourcis">
          {[
            { chemin: '/boutiques', icone: 'ajouter', titre: 'Créer une boutique', texte: 'Ou une nouvelle enseigne' },
            { chemin: '/equipe', icone: 'equipe', titre: 'Équipe', texte: 'Gérantes, superviseurs, accès' },
            { chemin: '/compte', icone: 'compte', titre: 'Mon compte', texte: 'Mon profil, mon mot de passe' },
          ].map((x) => (
            <button key={x.chemin} type="button" className="carte carte-action raccourci" onClick={() => naviguer(x.chemin)}>
              <span className="carte-icone"><Icone nom={x.icone} /></span>
              <span className="pile-serree" style={{ gap: 2 }}><strong>{x.titre}</strong><span className="discret petit">{x.texte}</span></span>
            </button>
          ))}
        </div>
      </section>}
      </div>
    </div>
  );
}

export function Interrupteur({ actif, oui, non, occupe, libelle, onChange }: {
  actif: boolean; oui: string; non: string; occupe: boolean; libelle: string; onChange: () => void;
}) {
  return (
    <label className="interrupteur">
      <span className={'etat ' + (actif ? 'etat-ouvert' : 'etat-ferme')}>{actif ? oui : non}</span>
      <input type="checkbox" role="switch" checked={actif} disabled={occupe} onChange={onChange} aria-label={libelle} />
      <span className="interrupteur-piste" aria-hidden="true"><span /></span>
    </label>
  );
}

/** Fiche d'une boutique ou du magasin général. Le code ne change pas : il est imprimé sur les tickets. */
export function FicheLieu({ lieu, enregistrer, fermer }: { lieu: Boutique; enregistrer: (m: Partial<Boutique>) => Promise<void>; fermer: () => void }) {
  const [f, setF] = useState({
    nom: lieu.nom, ville: lieu.ville ?? '', adresse: lieu.adresse ?? '', telephone: lieu.telephone ?? '',
    horaires: lieu.horaires ?? '', description: lieu.description ?? '',
  });
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const champ = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (f.nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    setEnvoi(true); setErreur('');
    try {
      await enregistrer({
        nom: f.nom.trim(), ville: f.ville.trim() || null, adresse: f.adresse.trim() || null, telephone: f.telephone.trim() || null,
        horaires: f.horaires.trim() || null, description: f.description.trim() || null,
      });
      fermer();
    } catch (x) { setErreur((x as Error).message); setEnvoi(false); }
  }

  return (
    <form className="fiche-reglage formulaire" onSubmit={soumettre}>
      <label className="champ"><span>Nom</span><input {...champ('nom')} required maxLength={80} /></label>
      <div className="grille-champs">
        <label className="champ"><span>Ville</span><input {...champ('ville')} maxLength={80} placeholder="ex. Lomé" /></label>
        <label className="champ"><span>Téléphone</span><input {...champ('telephone')} type="tel" inputMode="tel" placeholder="+228 90 00 00 00" /></label>
      </div>
      <label className="champ"><span>Adresse</span><input {...champ('adresse')} maxLength={200} /></label>
      {!lieu.magasin_general && <ChampHoraires valeur={f.horaires} changer={(horaires) => setF((x) => ({ ...x, horaires }))} />}
      <label className="champ"><span>Description <span className="discret">(facultatif)</span></span><input {...champ('description')} maxLength={300} /></label>
      <p className="discret petit">Le code <span className="code">{lieu.code}</span> ne change pas : il figure sur les tickets et les étiquettes.</p>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="rangee-actions">
        <button className="bouton bouton-principal" disabled={envoi}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
      </div>
    </form>
  );
}

export function FicheEnseigne({ enseigne, enregistrer, fermer }: { enseigne: Enseigne; enregistrer: (m: Partial<Enseigne>) => Promise<void>; fermer: () => void }) {
  const [nom, setNom] = useState(enseigne.nom);
  const [couleur, setCouleur] = useState(enseigne.couleur ?? '#d4a537');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    setEnvoi(true); setErreur('');
    try { await enregistrer({ nom: nom.trim(), couleur }); fermer(); }
    catch (x) { setErreur((x as Error).message); setEnvoi(false); }
  }

  return (
    <form className="fiche-reglage formulaire" onSubmit={soumettre}>
      <div className="grille-champs">
        <label className="champ"><span>Nom</span><input value={nom} onChange={(e) => setNom(e.target.value)} required maxLength={80} /></label>
        <label className="champ"><span>Couleur</span><input type="color" value={couleur} onChange={(e) => setCouleur(e.target.value)} /></label>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="rangee-actions">
        <button className="bouton bouton-principal" disabled={envoi}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
      </div>
    </form>
  );
}

/** Promotion sur tous les produits : un pourcentage, et des dates de début et de fin facultatives. */
function PromotionGlobale({ reglages, apres }: { reglages: Reglage[]; apres: (cle: string, v: unknown) => void }) {
  const val = (cle: string) => reglages.find((r) => r.cle === cle)?.valeur;
  const versChamp = (v: unknown) => (typeof v === 'string' && v ? new Date(new Date(v).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
  const active = val('promo_globale_active') === true;
  const [pct, setPct] = useState(String(val('promo_globale_pct') ?? 0));
  const [debut, setDebut] = useState(versChamp(val('promo_globale_debut')));
  const [fin, setFin] = useState(versChamp(val('promo_globale_fin')));
  const [etat, setEtat] = useState('');
  const n = Number(pct);
  const valide = Number.isInteger(n) && n >= 0 && n <= 90 && (!debut || !fin || fin > debut);
  const maintenant = Date.now();
  const enCours = active && n > 0 && (!debut || new Date(debut).getTime() <= maintenant) && (!fin || new Date(fin).getTime() > maintenant);
  const statut = !active || n === 0 ? 'Aucune promotion générale en cours.'
    : fin && new Date(fin).getTime() <= maintenant ? 'Promotion terminée : elle ne s’applique plus.'
    : debut && new Date(debut).getTime() > maintenant ? `Programmée : ${n} % à partir du ${new Date(debut).toLocaleString('fr-FR')}.`
    : `En cours : ${n} % sur tous les produits${fin ? ` jusqu’au ${new Date(fin).toLocaleString('fr-FR')}` : ''}.`;
  async function regler(cle: string, v: unknown) {
    const { error } = await supabase.rpc('modifier_parametre', { p_cle: cle, p_valeur: v });
    if (error) throw new Error(messageErreur(error));
    apres(cle, v);
  }
  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    if (!valide) return setEtat('Un pourcentage entier de 0 à 90, et une fin après le début.');
    setEtat('envoi');
    try {
      // La fin d'abord vidée, pour que l'ordre des dates reste toujours cohérent.
      await regler('promo_globale_fin', '');
      await regler('promo_globale_debut', debut ? new Date(debut).toISOString() : '');
      await regler('promo_globale_fin', fin ? new Date(fin).toISOString() : '');
      await regler('promo_globale_pct', n);
      setEtat('Enregistré.');
    } catch (x) { setEtat((x as Error).message); }
  }
  async function basculer() {
    setEtat('envoi');
    try { await regler('promo_globale_active', !active); setEtat(''); } catch (x) { setEtat((x as Error).message); }
  }
  return (
    <section className="pile-serree promo-globale">
      <h2 className="titre-section">Promotion sur tout le magasin</h2>
      <form className={'carte formulaire' + (enCours ? ' carte-promo-active' : '')} onSubmit={enregistrer}>
        <div className="ligne">
          <div className="ligne-principal">
            <span className="ligne-titre">Réduction sur tous les produits</span>
            <span className="discret petit">{statut} La caisse applique le prix le plus bas entre cette réduction et la promotion propre d’un produit.</span>
          </div>
          <Interrupteur actif={active} oui="Activée" non="Désactivée" occupe={etat === 'envoi'} libelle={active ? 'Désactiver la promotion générale' : 'Activer la promotion générale'} onChange={basculer} />
        </div>
        <div className="grille-champs">
          <label className="champ"><span>Réduction (%)</span><input type="number" inputMode="numeric" min={0} max={90} step={1} value={pct} onChange={(e) => { setPct(e.target.value); setEtat(''); }} /></label>
          <label className="champ"><span>Début <span className="discret">(facultatif)</span></span><input type="datetime-local" value={debut} onChange={(e) => { setDebut(e.target.value); setEtat(''); }} /></label>
          <label className="champ"><span>Fin <span className="discret">(facultatif)</span></span><input type="datetime-local" value={fin} min={debut || undefined} onChange={(e) => { setFin(e.target.value); setEtat(''); }} /></label>
        </div>
        {n > 0 && <p className="discret petit">Exemple : un produit à 10 000 F passe à {new Intl.NumberFormat('fr-FR').format(Math.round(10000 * (100 - n) / 100))} F.</p>}
        <div className="rangee-actions">
          <button className="bouton bouton-principal" disabled={!valide || etat === 'envoi'}>{etat === 'envoi' ? 'Enregistrement…' : 'Enregistrer la promotion'}</button>
          {etat && etat !== 'envoi' && <span className={etat === 'Enregistré.' ? 'discret petit' : 'alerte alerte-erreur petit'}>{etat}</span>}
        </div>
      </form>
    </section>
  );
}

/** Ticket de caisse, format de date, modes de paiement, justification des écarts de caisse. */
function TicketEtPaiements({ reglages, apres }: { reglages: Reglage[]; apres: (cle: string, v: unknown) => void }) {
  const val = (cle: string) => reglages.find((r) => r.cle === cle)?.valeur;
  const [textes, setTextes] = useState({ ticket_entete: String(val('ticket_entete') ?? ''), ticket_pied: String(val('ticket_pied') ?? ''), ticket_mentions: String(val('ticket_mentions') ?? '') });
  const [etat, setEtat] = useState('');
  if (!reglages.some((r) => r.cle === 'ticket_pied')) return null;
  async function regler(cle: string, v: unknown) {
    setEtat('envoi');
    const { error } = await supabase.rpc('modifier_parametre', { p_cle: cle, p_valeur: v });
    if (error) { setEtat(messageErreur(error)); return false; }
    apres(cle, v); void chargerReglages(true); setEtat('Enregistré.');
    return true;
  }
  async function enregistrerTextes(e: FormEvent) {
    e.preventDefault();
    for (const [cle, v] of Object.entries(textes)) if (v !== String(val(cle) ?? '') && !(await regler(cle, v))) return;
    setEtat('Enregistré.');
  }
  const bascules: [string, string, string][] = [
    ['ticket_afficher_caissier', 'Nom du caissier sur le ticket', ''],
    ['paiement_tmoney_actif', 'TMoney', 'Paiement accepté à la caisse.'], ['paiement_flooz_actif', 'Flooz', 'Paiement accepté à la caisse.'],
    ['paiement_carte_actif', 'Carte bancaire', 'Paiement accepté à la caisse.'], ['paiement_credit_actif', 'Vente à crédit', 'Pour tous les lieux ; le droit par compte reste valable.'],
    ['cloture_justifier_ecart', 'Justifier les écarts de caisse', 'Au-delà de l’écart toléré, la clôture exige un commentaire.'],
  ];
  return (
    <section className="pile-serree">
      <h2 className="titre-section">Ticket et paiements</h2>
      <form className="carte formulaire" onSubmit={enregistrerTextes}>
        <label className="champ"><span>En-tête du ticket <span className="discret">(sous le nom du lieu)</span></span>
          <textarea rows={2} maxLength={300} value={textes.ticket_entete} onChange={(e) => setTextes({ ...textes, ticket_entete: e.target.value })} placeholder="ex. Votre beauté, notre passion" /></label>
        <label className="champ"><span>Pied du ticket</span>
          <textarea rows={2} maxLength={300} value={textes.ticket_pied} onChange={(e) => setTextes({ ...textes, ticket_pied: e.target.value })} /></label>
        <label className="champ"><span>Mentions <span className="discret">(NIF, RCCM, conditions d’échange…)</span></span>
          <textarea rows={2} maxLength={300} value={textes.ticket_mentions} onChange={(e) => setTextes({ ...textes, ticket_mentions: e.target.value })} /></label>
        <div className="grille-champs">
          <label className="champ"><span>Format de la date</span>
            <select value={String(val('format_date') ?? 'court')} onChange={(e) => void regler('format_date', e.target.value)}>
              <option value="court">26/11/2026 14:05</option><option value="long">26 novembre 2026 à 14:05</option>
            </select></label>
          <span className="rangee-actions"><button className="bouton bouton-principal" disabled={etat === 'envoi'}><Icone nom="pointage" taille={17} /> Enregistrer</button></span>
        </div>
      </form>
      <ul className="liste">
        {bascules.map(([cle, titre, aide]) => {
          const actif = val(cle) !== false;
          return (
            <li key={cle} className="ligne-reglage"><div className="ligne">
              <div className="ligne-principal"><span className="ligne-titre">{titre}</span>{aide && <span className="discret petit">{aide}</span>}</div>
              <Interrupteur actif={actif} oui="Activé" non="Désactivé" occupe={etat === 'envoi'} libelle={(actif ? 'Désactiver : ' : 'Activer : ') + titre} onChange={() => void regler(cle, !actif)} />
            </div></li>
          );
        })}
      </ul>
      {etat && etat !== 'envoi' && <p className={etat === 'Enregistré.' ? 'discret petit' : 'alerte alerte-erreur'} role="status">{etat}</p>}
    </section>
  );
}

function LigneBascule({ cle, actif, titre, aide, apres }: { cle: string; actif: boolean; titre: string; aide: string; apres: (v: boolean) => void }) {
  const [etat, setEtat] = useState('');
  async function basculer() {
    setEtat('envoi');
    const { error } = await supabase.rpc('modifier_parametre', { p_cle: cle, p_valeur: !actif });
    if (error) return setEtat(messageErreur(error));
    apres(!actif); setEtat('');
  }
  return (
    <li className="ligne-reglage">
      <div className="ligne">
        <div className="ligne-principal"><span className="ligne-titre">{titre}</span><span className="discret petit">{etat && etat !== 'envoi' ? etat : aide}</span></div>
        <Interrupteur actif={actif} oui="Activé" non="Désactivé" occupe={etat === 'envoi'} libelle={(actif ? 'Désactiver : ' : 'Activer : ') + titre.toLowerCase()} onChange={basculer} />
      </div>
    </li>
  );
}

function LigneReglage({ reglage, active, cleActive, apres }: {
  reglage: Reglage; active?: boolean; cleActive?: string; apres: (cle: string, v: unknown) => void;
}) {
  const info = LIBELLE_REGLAGE[reglage.cle] ?? { titre: reglage.cle, aide: '', unite: '', max: 100 };
  const initial = Number(reglage.valeur);
  const [valeur, setValeur] = useState(String(initial));
  const [etat, setEtat] = useState<'' | 'envoi' | 'ok' | string>('');
  const n = Number(valeur);
  const valide = valeur !== '' && Number.isInteger(n) && n >= 0 && n <= info.max;
  const coupee = active === false;

  async function basculer() {
    if (!cleActive) return;
    setEtat('envoi');
    const { error } = await supabase.rpc('modifier_parametre', { p_cle: cleActive, p_valeur: !active });
    if (error) return setEtat(messageErreur(error));
    apres(cleActive, !active); setEtat(active ? 'Remise désactivée : aucune remise possible en caisse.' : 'Remise réactivée.');
  }

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (!valide) return setEtat(`Entrez un nombre entier entre 0 et ${info.max}.`);
    setEtat('envoi');
    const { error } = await supabase.rpc('modifier_parametre', { p_cle: reglage.cle, p_valeur: n });
    if (error) return setEtat(messageErreur(error));
    apres(reglage.cle, n); setEtat('ok');
  }

  return (
    <li className={'ligne-reglage' + (coupee ? ' reglage-coupe' : '')}>
      <form className="ligne" onSubmit={soumettre}>
        <div className="ligne-principal">
          <span className="ligne-titre">{info.titre}</span>
          <span className="discret petit reglage-aide">{coupee ? 'Désactivée : aucune remise possible en caisse.' : info.aide}</span>
          {(etat === 'ok' || (etat && etat !== 'envoi')) && <span className={'reglage-etat' + (etat === 'ok' ? ' ok' : '')}>{etat === 'ok' ? '✓ Enregistré' : etat}</span>}
        </div>
        {active !== undefined && (
          <Interrupteur actif={active} oui="Activée" non="Désactivée" occupe={etat === 'envoi'}
            libelle={(active ? 'Désactiver la ' : 'Activer la ') + info.titre.toLowerCase()} onChange={basculer} />
        )}
        <label className="champ-pourcent">
          <input type="number" inputMode="numeric" min={0} max={info.max} step={1} value={valeur} disabled={coupee}
            onChange={(e) => { setValeur(e.target.value); setEtat(''); }} aria-label={info.titre} />
          <span aria-hidden="true">{info.unite}</span>
        </label>
        <button className={'bouton bouton-petit bouton-reglage' + (valide && n !== initial ? ' a-enregistrer' : '')} disabled={coupee || !valide || n === initial || etat === 'envoi'}
          title={n === initial ? 'Modifiez la valeur pour enregistrer' : 'Enregistrer'}><Icone nom="pointage" taille={15} /> {etat === 'envoi' ? '…' : 'Enregistrer'}</button>
      </form>
    </li>
  );
}

/** Une boutique : son heure d'ouverture et son heure de fermeture, et rien d'autre. */
function LigneHoraires({ boutique, enseigne, enregistrer }: {
  boutique: Boutique; enseigne: string; enregistrer: (horaires: string) => Promise<void>;
}) {
  const actuel = lireHoraires(boutique.horaires);
  const [ouverture, setOuverture] = useState(actuel?.ouverture ?? '08:00');
  const [fermeture, setFermeture] = useState(actuel?.fermeture ?? '20:00');
  const [jours, setJours] = useState<number[]>(actuel?.jours ?? [1, 2, 3, 4, 5, 6]);
  const basculerJour = (n: number) => { setJours((j) => (j.includes(n) ? j.filter((x) => x !== n) : [...j, n].sort())); setEtat(''); };
  const [etat, setEtat] = useState('');
  const change = !actuel || actuel.ouverture !== ouverture || actuel.fermeture !== fermeture || actuel.jours.join() !== [...jours].sort().join();
  const valide = !!ouverture && !!fermeture && ouverture !== fermeture && jours.length > 0;
  const ouverteMaintenant = actuel ? estOuverteMaintenant(actuel) : null;

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (!jours.length) return setEtat('Choisissez au moins un jour d’ouverture.');
    if (!valide) return setEtat('L’ouverture et la fermeture doivent être deux heures différentes.');
    setEtat('envoi');
    try { await enregistrer(ecrireHoraires({ ouverture, fermeture, jours })); setEtat('ok'); }
    catch (x) { setEtat((x as Error).message); }
  }

  return (
    <li className="ligne-reglage">
      <form className="ligne ligne-horaires" onSubmit={soumettre}>
        <div className="ligne-principal">
          <span className="ligne-titre">{boutique.nom} <span className="code">{boutique.code}</span></span>
          <span className="discret petit">
            {etat === 'ok' ? 'Horaires enregistrés.' : etat && etat !== 'envoi' ? etat
              : [enseigne, actuel ? afficherHoraires(actuel) : 'Horaires pas encore réglés'].filter(Boolean).join(' · ')}
          </span>
        </div>
        {ouverteMaintenant !== null && (
          <span className={'etat ' + (ouverteMaintenant ? 'etat-ouvert' : 'etat-ferme')}>{ouverteMaintenant ? 'Ouverte' : 'Fermée'}</span>
        )}
        <div className="jours" role="group" aria-label={'Jours d’ouverture de ' + boutique.nom}>
          {JOURS.map((j) => (
            <button key={j.n} type="button" className="jour" aria-pressed={jours.includes(j.n)} aria-label={j.nom} title={j.nom}
              onClick={() => basculerJour(j.n)}>{j.court}</button>
          ))}
        </div>
        <div className="champs-heures">
          <label className="champ-heure"><span>Ouverture</span>
            <input type="time" value={ouverture} onChange={(e) => { setOuverture(e.target.value); setEtat(''); }} required />
          </label>
          <label className="champ-heure"><span>Fermeture</span>
            <input type="time" value={fermeture} onChange={(e) => { setFermeture(e.target.value); setEtat(''); }} required />
          </label>
          <button className="bouton bouton-petit bouton-principal" disabled={!valide || !change || etat === 'envoi'}>
            {etat === 'envoi' ? '…' : 'Enregistrer'}
          </button>
        </div>
      </form>
    </li>
  );
}

// ---- Réductions par catégorie --------------------------------------------------------------
interface PromoCategorie { id: string; categorie_id: string; pct: number; debut: string | null; fin: string | null; actif: boolean }
const dateCourteHeure = (d: string) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Réductions sur une ou plusieurs catégories (une catégorie principale couvre ses sous-catégories). */
function PromotionsCategories() {
  const [categories, setCategories] = useState<{ id: string; nom: string; parent_id: string | null }[]>([]);
  const [promos, setPromos] = useState<PromoCategorie[] | null>(null);
  const [choisies, setChoisies] = useState<Set<string>>(new Set());
  const [pct, setPct] = useState('');
  const [debut, setDebut] = useState('');
  const [fin, setFin] = useState('');
  const [erreur, setErreur] = useState('');
  const [etat, setEtat] = useState('');
  const [occupe, setOccupe] = useState(false);
  const charger = useCallback(async () => {
    const [c, p] = await Promise.all([
      supabase.from('categories').select('id, nom, parent_id').eq('actif', true).order('ordre'),
      supabase.from('promotions_categories').select('id, categorie_id, pct, debut, fin, actif').order('cree_le', { ascending: false }),
    ]);
    setCategories((c.data ?? []) as typeof categories);
    setPromos((p.data ?? []) as PromoCategorie[]);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  const nom = (id: string) => { const c = categories.find((x) => x.id === id); const pa = c?.parent_id ? categories.find((x) => x.id === c.parent_id) : null; return pa ? `${pa.nom} › ${c!.nom}` : c?.nom ?? 'Catégorie'; };
  const principales = categories.filter((c) => !c.parent_id);
  const basculer = (id: string) => setChoisies((s0) => { const n = new Set(s0); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const statut = (x: PromoCategorie) => {
    const t = Date.now();
    if (!x.actif) return { libelle: 'Arrêtée', classe: 'etat-ferme' };
    if (x.debut && new Date(x.debut).getTime() > t) return { libelle: 'Programmée', classe: 'etat-attente' };
    if (x.fin && new Date(x.fin).getTime() <= t) return { libelle: 'Terminée', classe: 'etat-ferme' };
    return { libelle: 'En cours', classe: 'etat-ouvert' };
  };
  async function ajouter(e: FormEvent) {
    e.preventDefault(); setErreur(''); setEtat('');
    const n = Math.floor(Number(pct));
    if (!choisies.size) return setErreur('Choisissez au moins une catégorie.');
    if (!n || n < 1 || n > 90) return setErreur('La réduction va de 1 à 90 %.');
    setOccupe(true);
    for (const id of choisies) {
      const { error } = await supabase.rpc('enregistrer_promo_categorie', { p_id: null, p_categorie: id, p_pct: n,
        p_debut: debut ? new Date(debut).toISOString() : null, p_fin: fin ? new Date(fin).toISOString() : null, p_actif: true });
      if (error) { setOccupe(false); return setErreur(messageErreur(error)); }
    }
    setOccupe(false);
    setEtat(`Réduction de ${n} % ajoutée sur ${choisies.size} catégorie${choisies.size > 1 ? 's' : ''}.`);
    setChoisies(new Set()); setPct(''); setDebut(''); setFin('');
    await charger();
  }
  async function arreter(x: PromoCategorie) {
    const { error } = await supabase.rpc('enregistrer_promo_categorie', { p_id: x.id, p_categorie: x.categorie_id, p_pct: x.pct, p_debut: x.debut, p_fin: x.fin, p_actif: !x.actif });
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  async function supprimer(x: PromoCategorie) {
    if (!(await confirmer(`Supprimer la réduction de ${x.pct} % sur « ${nom(x.categorie_id)} » ?`, { titre: 'Supprimer la réduction', bouton: 'Oui, supprimer' }))) return;
    const { error } = await supabase.rpc('supprimer_promo_categorie', { p_id: x.id });
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  return (
    <section className="pile-serree promos-categories">
      <h2 className="titre-section">Réductions par catégorie</h2>
      <p className="discret petit">Choisissez une ou plusieurs catégories et leur réduction : la caisse et le site l’appliquent automatiquement à tous leurs produits.
        Une catégorie principale couvre ses sous-catégories. Si un produit a plusieurs réductions (générale ou de catégorie), c’est la plus forte qui s’applique, jamais sous le prix minimal.</p>
      <form className="carte formulaire" onSubmit={ajouter}>
        <span className="promo-etape"><span>1</span> Catégories concernées {choisies.size > 0 && <small className="discret">· {choisies.size} choisie{choisies.size > 1 ? 's' : ''}</small>}</span>
        <div className="promo-categories" role="group" aria-label="Catégories">
          {principales.map((c) => (
            <div key={c.id} className="promo-groupe">
              <button type="button" className={'promo-cat promo-cat-principale' + (choisies.has(c.id) ? ' actif' : '')} aria-pressed={choisies.has(c.id)} onClick={() => basculer(c.id)}>
                <Icone nom={choisies.has(c.id) ? 'pointage' : 'modules'} taille={15} />{c.nom}
              </button>
              {categories.filter((x) => x.parent_id === c.id).map((x) => (
                <button key={x.id} type="button" className={'promo-cat' + (choisies.has(x.id) ? ' actif' : '')} aria-pressed={choisies.has(x.id)} disabled={choisies.has(c.id)}
                  title={choisies.has(c.id) ? 'Déjà comprise dans la catégorie principale' : undefined} onClick={() => basculer(x.id)}>
                  {choisies.has(x.id) && <Icone nom="pointage" taille={13} />}{x.nom}
                </button>
              ))}
            </div>
          ))}
          {!principales.length && <p className="discret petit">Aucune catégorie : créez-les dans le Stock.</p>}
        </div>
        <span className="promo-etape"><span>2</span> Réduction et période</span>
        <div className="grille-champs">
          <label className="champ"><span>Réduction (%)</span><input type="number" inputMode="numeric" min={1} max={90} value={pct} onChange={(e) => setPct(e.target.value)} placeholder="ex. 15" /></label>
          <label className="champ"><span>Début <span className="discret">(facultatif)</span></span><input type="datetime-local" value={debut} onChange={(e) => setDebut(e.target.value)} /></label>
          <label className="champ"><span>Fin <span className="discret">(facultatif)</span></span><input type="datetime-local" value={fin} min={debut || undefined} onChange={(e) => setFin(e.target.value)} /></label>
        </div>
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        {etat && <p className="alerte alerte-succes" role="status">{etat}</p>}
        <div className="rangee-actions"><button className="bouton bouton-principal" disabled={occupe}><Icone nom="ajouter" taille={17} /> {occupe ? 'Enregistrement…' : 'Ajouter la réduction'}</button></div>
      </form>
      {promos && promos.length > 0 && (
        <ul className="promos-liste">
          {promos.map((x) => {
            const st = statut(x);
            return (
              <li key={x.id} className="promo-ligne">
                <span className="promo-pct">-{x.pct} %</span>
                <span className="promo-texte"><strong>{nom(x.categorie_id)}</strong>
                  <small className="discret">{x.debut ? `du ${dateCourteHeure(x.debut)}` : 'dès maintenant'}{x.fin ? ` au ${dateCourteHeure(x.fin)}` : ', sans fin'}</small></span>
                <span className={'etat ' + st.classe}>{st.libelle}</span>
                <button type="button" className="bouton-icone" title={x.actif ? 'Arrêter' : 'Reprendre'} aria-label={x.actif ? 'Arrêter la réduction' : 'Reprendre la réduction'} onClick={() => void arreter(x)}>
                  <Icone nom={x.actif ? 'fermer' : 'actualiser'} taille={17} /></button>
                <button type="button" className="bouton-icone bouton-icone-danger" title="Supprimer" aria-label="Supprimer la réduction" onClick={() => void supprimer(x)}><Icone nom="corbeille" taille={17} /></button>
              </li>
            );
          })}
        </ul>
      )}
      {promos && !promos.length && <p className="discret petit">Aucune réduction par catégorie pour l’instant.</p>}
    </section>
  );
}

/** Enseigne de chaque catégorie principale (ses sous-catégories suivent) : une boutique ne montre que les catégories de son
 *  enseigne, plus les catégories communes. Ainsi le Bazar ne mélange pas ses articles avec ceux de MAXI Cosmétique. */
function CategoriesParEnseigne({ enseignes }: { enseignes: Enseigne[] }) {
  const [categories, setCategories] = useState<{ id: string; nom: string; parent_id: string | null; enseigne_id: string | null }[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [enCours, setEnCours] = useState<string | null>(null);
  const charger = useCallback(async () => {
    const { data, error } = await supabase.from('categories').select('id, nom, parent_id, enseigne_id').eq('actif', true).order('nom');
    if (error) setErreur(messageErreur(error));
    setCategories((data ?? []) as NonNullable<typeof categories>);
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  async function changer(id: string, enseigne: string) {
    setErreur(''); setEnCours(id);
    const { error } = await supabase.rpc('changer_enseigne_categorie', { p_categorie: id, p_enseigne: enseigne || null });
    setEnCours(null);
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  if (!categories) return <p className="discret">Chargement…</p>;
  const principales = categories.filter((c) => !c.parent_id);
  const groupes = [...enseignes.map((e) => ({ id: e.id, nom: e.nom })), { id: '', nom: 'Communes à toutes les enseignes' }];
  return (
    <section className="pile-serree">
      <h2 className="titre-section">Catégories par enseigne</h2>
      <p className="discret petit">Chaque boutique ne voit que les catégories de son enseigne (stock, caisse, arrivages, inventaires), plus les catégories communes.
        Une sous-catégorie suit toujours sa catégorie principale. Une catégorie créée depuis une boutique appartient à l’enseigne de cette boutique.</p>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      {groupes.map((g) => {
        const liste = principales.filter((c) => (c.enseigne_id ?? '') === g.id);
        if (!liste.length && !g.id) return null;
        return (
          <div key={g.id || 'communes'} className="carte pile-serree">
            <h3>{g.nom} <small className="discret">· {liste.length} catégorie{liste.length > 1 ? 's' : ''}</small></h3>
            {!liste.length && <p className="discret petit">Aucune catégorie.</p>}
            <ul className="liste-categories-enseigne">
              {liste.map((c) => {
                const sous = categories.filter((x) => x.parent_id === c.id).map((x) => x.nom);
                return (
                  <li key={c.id}>
                    <span><strong>{c.nom}</strong>{sous.length > 0 && <small className="discret"> · {sous.join(', ')}</small>}</span>
                    <select aria-label={`Enseigne de ${c.nom}`} value={c.enseigne_id ?? ''} disabled={enCours === c.id || c.nom === 'Sans catégorie'}
                      onChange={(e) => void changer(c.id, e.target.value)}>
                      {enseignes.map((e) => <option key={e.id} value={e.id}>{e.nom}</option>)}
                      <option value="">Commune</option>
                    </select>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
