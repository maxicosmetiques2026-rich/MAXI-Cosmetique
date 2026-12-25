import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import { oublierLieux } from '../lieux';
import { cheminBoutique, naviguer } from '../navigation';
import { messageErreur, supabase, type Boutique } from '../supabase';
import { useSession } from '../session';
import { toutLire } from '../lectureEntiere';

// Magasins : les dépôts du groupe. Chaque boutique a son propre stock ; les magasins
// gardent le stock commun à toutes les boutiques. Seule la Directrice en crée.
export function Magasins() {
  const [magasins, setMagasins] = useState<Boutique[]>([]);
  const [stock, setStock] = useState<Record<string, { produits: number; unites: number }>>({});
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');
  const [ajout, setAjout] = useState(false);
  const [suppression, setSuppression] = useState<string | null>(null);
  const { profil } = useSession();
  const directrice = profil?.role === 'super_admin';
  async function supprimer(id: string) {
    setErreur('');
    const { error } = await supabase.rpc('supprimer_boutique', { p_boutique: id });
    setSuppression(null);
    if (error) return setErreur(messageErreur(error));
    oublierLieux(); await charger();
  }

  const charger = useCallback(async () => {
    const m = await supabase.from('boutiques').select('*').eq('magasin_general', true).order('nom');
    if (m.error) setErreur(messageErreur(m.error));
    const liste = (m.data as Boutique[]) ?? [];
    setMagasins(liste);
    if (liste.length) {
      const s = await toutLire((de, a) => supabase.from('stocks').select('boutique_id, quantite').in('boutique_id', liste.map((x) => x.id)).order('boutique_id').order('produit_id').range(de, a));
      const parMagasin: Record<string, { produits: number; unites: number }> = {};
      for (const l of (s.data ?? []) as { boutique_id: string; quantite: number }[]) {
        const c = (parMagasin[l.boutique_id] ??= { produits: 0, unites: 0 });
        if (l.quantite > 0) { c.produits++; c.unites += l.quantite; }
      }
      setStock(parMagasin);
    }
    setChargement(false);
  }, []);
  useEffect(() => { void charger(); }, [charger]);

  if (chargement) return <p className="discret" aria-busy="true">Chargement…</p>;

  return (
    <div className="pile">
      <p className="discret">Chaque boutique a son propre stock. Les magasins gardent le stock commun du groupe : toutes les boutiques le voient et s’y approvisionnent.</p>
      <section className="kpis" aria-label="Résumé des magasins">
        <div className="kpi"><span className="kpi-titre">Magasins</span><span className="kpi-valeur">{magasins.length}</span></div>
        <div className="kpi"><span className="kpi-titre">Produits en stock</span><span className="kpi-valeur">{Object.values(stock).reduce((s, c) => s + c.produits, 0)}</span></div>
        <div className="kpi"><span className="kpi-titre">Unités en stock</span><span className="kpi-valeur">{new Intl.NumberFormat('fr-FR').format(Object.values(stock).reduce((s, c) => s + c.unites, 0))}</span></div>
      </section>
      <div className="rangee-actions">
        <button className="bouton bouton-principal" onClick={() => setAjout(true)} disabled={ajout}>
          <Icone nom="ajouter" taille={20} /> Ajouter un magasin
        </button>
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {ajout && <Fenetre titre="Nouveau magasin" icone="entrepot" fermer={() => setAjout(false)}><FormMagasin fermer={() => setAjout(false)} apres={async () => { oublierLieux(); await charger(); }} /></Fenetre>}

      {!magasins.length && !ajout && <div className="vide"><p>Aucun magasin pour l’instant.</p></div>}
      <div className="grille-boutiques">
        {magasins.map((m, k) => (
          <article key={m.id} className="carte-boutique carte-cliquable" style={{ ['--i' as string]: k }}
            role="link" tabIndex={0} aria-label={`Ouvrir ${m.nom}`} onClick={() => naviguer(cheminBoutique(m.id))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); naviguer(cheminBoutique(m.id)); } }}>
            <div className="carte-boutique-tete">
              <span className="carte-icone"><Icone nom="entrepot" /></span>
              <span className="carte-boutique-etat">
                <span className="code">{m.code}</span>
                {directrice && (
                  <button className="bouton-icone bouton-icone-action bouton-icone-danger" title={'Supprimer ' + m.nom} aria-label={'Supprimer ' + m.nom}
                    onClick={(e) => { e.stopPropagation(); setSuppression(m.id); }}><Icone nom="corbeille" taille={18} /></button>
                )}
              </span>
            </div>
            <div className="pile-serree" style={{ gap: 2 }}>
              <h3 className="carte-boutique-nom">{m.nom}</h3>
              <span className="discret petit">{[m.ville, m.adresse, m.telephone].filter(Boolean).join(' · ') || 'Pas d’adresse renseignée'}</span>
            </div>
            <dl className="carte-boutique-chiffres">
              <div><dt>Produits en stock</dt><dd>{stock[m.id]?.produits ?? 0}</dd></div>
              <div><dt>Unités</dt><dd>{new Intl.NumberFormat('fr-FR').format(stock[m.id]?.unites ?? 0)}</dd></div>
            </dl>
            {suppression === m.id && (
              <span className="confirmation-ligne" onClick={(e) => e.stopPropagation()}>
                <span className="petit">Supprimer {m.nom} ? Il disparaît des listes ; son historique reste.</span>
                <button className="bouton bouton-petit bouton-danger" onClick={() => supprimer(m.id)}>Oui, supprimer</button>
                <button className="bouton bouton-petit" onClick={() => setSuppression(null)}>Non</button>
              </span>
            )}
            <span className="carte-boutique-ouvrir" aria-hidden="true">Ouvrir le magasin <Icone nom="fleche" taille={16} /></span>
          </article>
        ))}
      </div>
    </div>
  );
}

function FormMagasin({ fermer, apres }: { fermer: () => void; apres: () => Promise<void> }) {
  const [nom, setNom] = useState('');
  const [code, setCode] = useState('');
  const [adresse, setAdresse] = useState('');
  const [telephone, setTelephone] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const codeValide = /^[A-Z0-9]{2,10}$/.test(code);

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    if (!codeValide) return setErreur('Le code fait 2 à 10 lettres majuscules ou chiffres, sans espace.');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('creer_magasin_general', { p_nom: nom, p_code: code, p_adresse: adresse, p_telephone: telephone });
    setEnvoi(false);
    if (error) return setErreur(error.code === '23505' ? 'Ce code ou ce nom est déjà pris.' : messageErreur(error));
    await apres(); fermer();
  }

  return (
    <form className="carte formulaire" onSubmit={soumettre}>
      <h3>Nouveau magasin</h3>
      <div className="grille-champs">
        <label className="champ"><span>Nom</span><input value={nom} onChange={(e) => setNom(e.target.value)} required maxLength={80} placeholder="ex. Magasin de Bè" /></label>
        <label className="champ"><span>Code court</span>
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} maxLength={10}
            autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="ex. MAG02" />
        </label>
      </div>
      <label className="champ"><span>Adresse <span className="discret">(facultatif)</span></span><input value={adresse} onChange={(e) => setAdresse(e.target.value)} maxLength={200} /></label>
      <label className="champ"><span>Téléphone <span className="discret">(facultatif)</span></span><input type="tel" inputMode="tel" value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="+228 90 00 00 00" /></label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="rangee-actions">
        <button className="bouton bouton-principal" disabled={envoi}>{envoi ? 'Création…' : 'Créer le magasin'}</button>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
      </div>
    </form>
  );
}
