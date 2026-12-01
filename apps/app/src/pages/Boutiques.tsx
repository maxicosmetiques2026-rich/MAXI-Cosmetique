import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Fenetre } from '../Fenetre';
import { Icone } from '../Icone';
import { enseigneDe, Logo } from '../Marque';
import { oublierLieux } from '../lieux';
import { FicheEnseigne, FicheLieu } from './Parametres';
import { useSession } from '../session';
import { LIBELLE_ROLE, messageErreur, supabase, type Boutique, type Enseigne } from '../supabase';

export function Boutiques() {
  const { profil, affectations } = useSession();
  const [enseignes, setEnseignes] = useState<Enseigne[]>([]);
  const [boutiques, setBoutiques] = useState<Boutique[]>([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');
  const [formulaire, setFormulaire] = useState<'boutique' | 'enseigne' | null>(null);
  // Modifier / supprimer : la Directrice seule (la base le refuse aux autres).
  const [edition, setEdition] = useState<string | null>(null);
  const [suppression, setSuppression] = useState<string | null>(null);
  const directrice = profil?.role === 'super_admin';

  async function enregistrerLieu(b: Boutique, maj: Partial<Boutique>) {
    const n = { ...b, ...maj };
    const { error } = await supabase.rpc('modifier_boutique', {
      p_boutique: n.id, p_nom: n.nom, p_adresse: n.adresse ?? '', p_telephone: n.telephone ?? '', p_actif: n.actif,
      p_ville: n.ville, p_horaires: n.horaires, p_description: n.description, p_couleur: n.couleur, p_logo_url: n.logo_url,
    });
    if (error) throw new Error(messageErreur(error));
    await charger();
  }
  async function enregistrerEnseigne(e: Enseigne, maj: Partial<Enseigne>) {
    const n = { ...e, ...maj };
    const { error } = await supabase.rpc('modifier_enseigne', { p_enseigne: n.id, p_nom: n.nom, p_couleur: n.couleur, p_actif: n.actif });
    if (error) throw new Error(messageErreur(error));
    await charger();
  }
  async function supprimer(type: 'boutique' | 'enseigne', id: string) {
    setErreur('');
    const { error } = await supabase.rpc(type === 'boutique' ? 'supprimer_boutique' : 'supprimer_enseigne', type === 'boutique' ? { p_boutique: id } : { p_enseigne: id });
    setSuppression(null);
    if (error) return setErreur(messageErreur(error));
    await charger();
  }
  // Boutons Modifier / Supprimer, et confirmation avant de supprimer.
  const actions = (id: string, type: 'boutique' | 'enseigne', nom: string) => !directrice ? null : suppression === id ? (
    <span className="confirmation-ligne">
      <span className="petit">{type === 'boutique' ? `Supprimer ${nom} ? Elle disparaît des listes ; ses ventes passées restent.` : `Supprimer l’enseigne ${nom} ?`}</span>
      <button className="bouton bouton-petit bouton-danger" onClick={() => supprimer(type, id)}>Oui, supprimer</button>
      <button className="bouton bouton-petit" onClick={() => setSuppression(null)}>Non</button>
    </span>
  ) : (
    <span className="actions-ligne">
      <button className="bouton-icone bouton-icone-action" aria-expanded={edition === id} onClick={() => setEdition(edition === id ? null : id)}
        title={edition === id ? 'Fermer' : 'Modifier ' + nom} aria-label={edition === id ? 'Fermer' : 'Modifier ' + nom}>
        <Icone nom={edition === id ? 'fermer' : 'crayon'} taille={18} />
      </button>
      <button className="bouton-icone bouton-icone-action bouton-icone-danger" onClick={() => setSuppression(id)} title={'Supprimer ' + nom} aria-label={'Supprimer ' + nom}>
        <Icone nom="corbeille" taille={18} />
      </button>
    </span>
  );

  const charger = useCallback(async () => {
    oublierLieux();
    const [e, b] = await Promise.all([
      supabase.from('enseignes').select('*').order('nom'),
      supabase.from('boutiques').select('*').order('nom'),
    ]);
    if (e.error || b.error) setErreur(messageErreur(e.error ?? b.error));
    setEnseignes((e.data as Enseigne[]) ?? []);
    setBoutiques((b.data as Boutique[]) ?? []);
    setChargement(false);
  }, []);
  useEffect(() => { void charger(); }, [charger]);

  // Un responsable ne voit en gestion que son enseigne.
  const gerables = useMemo(
    () => (profil?.role === 'super_admin' ? enseignes : enseignes.filter((e) => e.id === profil?.enseigne_id)),
    [enseignes, profil],
  );

  if (chargement) return <p className="discret" aria-busy="true">Chargement…</p>;

  // Gérante, superviseur : sa ou ses boutiques et le magasin général, en lecture.
  if (profil?.role !== 'super_admin' && profil?.role !== 'responsable_enseigne') {
    const miennes = affectations.map((a) => ({ b: boutiques.find((x) => x.id === a.boutique_id) ?? a.boutique, role: a.role }));
    const magasin = boutiques.find((b) => b.magasin_general);
    return (
      <div className="pile">
        {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
        {!miennes.length && <div className="vide"><p>Aucune boutique ne vous est encore confiée.</p><p className="discret">La direction vous affectera à une boutique.</p></div>}
        {!!miennes.length && (
          <ul className="liste">
            {miennes.map(({ b, role }) => (
              <li key={b.id} className="ligne">
                <div className="ligne-principal">
                  <span className="ligne-titre nom-boutique">{b.nom}</span>
                  <span className="discret petit">{[LIBELLE_ROLE[role], b.ville, b.adresse, b.horaires, b.telephone].filter(Boolean).join(' · ')}</span>
                </div>
                <span className={'etat ' + (b.actif ? 'etat-ouvert' : 'etat-ferme')}>{b.actif ? 'Ouverte' : 'Fermée'}</span>
                <span className="code">{b.code}</span>
              </li>
            ))}
          </ul>
        )}
        {magasin && !miennes.some((m) => m.b.id === magasin.id) && (
          <section className="groupe">
            <h3 className="groupe-titre">Magasin général <span className="discret petit">dépôt central</span></h3>
            <ul className="liste">
              <li className="ligne">
                <div className="ligne-principal">
                  <span className="ligne-titre">{magasin.nom}</span>
                  <span className="discret petit">{[magasin.ville, magasin.adresse, magasin.telephone].filter(Boolean).join(' · ') || 'Pas d’adresse'}</span>
                </div>
                <span className="code">{magasin.code}</span>
              </li>
            </ul>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="pile">
      <div className="rangee-actions">
        <button className="bouton bouton-principal bouton-anime" onClick={() => setFormulaire('boutique')} disabled={!gerables.length}>
          <span className="bouton-anime-icone"><Icone nom="boutiques" taille={18} /><span className="bouton-anime-plus" aria-hidden="true">+</span></span> Ajouter une boutique
        </button>
        {profil?.role === 'super_admin' && (
          <button className="bouton bouton-anime" onClick={() => setFormulaire('enseigne')}>
            <span className="bouton-anime-icone"><Icone nom="enseigne" taille={18} /><span className="bouton-anime-plus" aria-hidden="true">+</span></span> Nouvelle enseigne
          </button>
        )}
      </div>

      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {formulaire === 'enseigne' && <Fenetre titre="Nouvelle enseigne" icone="enseigne" fermer={() => setFormulaire(null)}><FormEnseigne fermer={() => setFormulaire(null)} apres={charger} /></Fenetre>}
      {formulaire === 'boutique' && <Fenetre titre="Nouvelle boutique" icone="boutiques" fermer={() => setFormulaire(null)}><FormBoutique enseignes={gerables} fermer={() => setFormulaire(null)} apres={charger} /></Fenetre>}

      {!enseignes.length && (
        <div className="vide">
          <p>Aucune enseigne pour l’instant.</p>
          <p className="discret">Commencez par créer « MAXI Cosmétique », puis ses boutiques.</p>
        </div>
      )}

      {boutiques.filter((b) => b.magasin_general).map((b) => (
        <section key={b.id} className="groupe">
          <h3 className="groupe-titre">Magasin <span className="discret petit">dépôt, il approvisionne les boutiques</span></h3>
          <ul className="liste">
            <li className="ligne-reglage">
              <div className="ligne">
                <div className="ligne-principal">
                  <span className="ligne-titre nom-boutique">{b.nom}</span>
                  <span className="discret petit">{[b.ville, b.adresse, b.telephone].filter(Boolean).join(' · ') || 'Pas d’adresse'}</span>
                </div>
                <span className="code">{b.code}</span>
                {actions(b.id, 'boutique', b.nom)}
              </div>
              {edition === b.id && <FicheLieu lieu={b} enregistrer={(m) => enregistrerLieu(b, m)} fermer={() => setEdition(null)} />}
            </li>
          </ul>
        </section>
      ))}

      {gerables.map((e) => {
        const liste = boutiques.filter((b) => b.enseigne_id === e.id);
        return (
          <section key={e.id} className="groupe">
            <div className="groupe-tete">
              <h3 className="groupe-titre">
                <span className="pastille" style={{ background: e.couleur ?? 'var(--accent)' }} aria-hidden="true" />
                {e.nom} <span className="discret petit">{liste.length} boutique{liste.length > 1 ? 's' : ''}</span>
              </h3>
              {actions(e.id, 'enseigne', e.nom)}
            </div>
            {edition === e.id && <div className="carte"><FicheEnseigne enseigne={e} enregistrer={(m) => enregistrerEnseigne(e, m)} fermer={() => setEdition(null)} /></div>}
            {liste.length === 0 && <p className="discret petit">Aucune boutique dans cette enseigne.</p>}
            <ul className="liste">
              {liste.map((b) => (
                <li key={b.id} className="ligne-reglage">
                  <div className="ligne">
                    <div className="ligne-principal">
                      <span className="ligne-titre nom-boutique">{b.nom}</span>
                      <span className="discret petit">{[b.ville, b.adresse, b.telephone].filter(Boolean).join(' · ') || 'Pas d’adresse'}</span>
                    </div>
                    <span className="code">{b.code}</span>
                    {!b.actif && <span className="etiquette">Fermée</span>}
                    {actions(b.id, 'boutique', b.nom)}
                  </div>
                  {edition === b.id && <FicheLieu lieu={b} enregistrer={(m) => enregistrerLieu(b, m)} fermer={() => setEdition(null)} />}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function FormEnseigne({ fermer, apres }: { fermer: () => void; apres: () => Promise<void> }) {
  const [nom, setNom] = useState('');
  const [couleur, setCouleur] = useState('#b3245a');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);

  async function soumettre(ev: FormEvent) {
    ev.preventDefault(); setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('creer_enseigne', { p_nom: nom, p_couleur: couleur });
    setEnvoi(false);
    if (error) return setErreur(messageErreur(error));
    await apres(); fermer();
  }
  return (
    <form className="carte formulaire" onSubmit={soumettre}>
      <h3>Nouvelle enseigne</h3>
      <label className="champ"><span>Nom</span>
        <input value={nom} onChange={(e) => setNom(e.target.value)} required minLength={2} maxLength={80} placeholder="ex. MAXI Cosmétique" />
      </label>
      <label className="champ"><span>Couleur</span>
        <input type="color" value={couleur} onChange={(e) => setCouleur(e.target.value)} />
      </label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="rangee-actions">
        <button className="bouton bouton-principal" disabled={envoi || nom.trim().length < 2}>{envoi ? 'Création…' : 'Créer'}</button>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
      </div>
    </form>
  );
}

export function FormBoutique({ enseignes, fermer, apres }: { enseignes: Enseigne[]; fermer: () => void; apres: () => Promise<void> }) {
  const [enseigne, setEnseigne] = useState(enseignes[0]?.id ?? '');
  const [nom, setNom] = useState('');
  const [code, setCode] = useState('');
  const [adresse, setAdresse] = useState('');
  const [ville, setVille] = useState('');
  const [telephone, setTelephone] = useState('');
  const [horaires, setHoraires] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const codeValide = /^[A-Z0-9]{2,10}$/.test(code);
  // La boutique physique porte le nom de l'enseigne suivi de son lieu : « MAXI Cosmétique Tazo ».
  const nomEnseigne = enseignes.find((e) => e.id === enseigne)?.nom ?? '';
  const nomComplet = [nomEnseigne, nom.trim()].filter(Boolean).join(' ');
  const logo = enseigneDe(nomEnseigne);

  async function soumettre(ev: FormEvent) {
    ev.preventDefault();
    if (!codeValide) return setErreur('Le code fait 2 à 10 lettres majuscules ou chiffres, sans espace.');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('creer_boutique', {
      p_enseigne: enseigne, p_nom: nomComplet, p_code: code, p_adresse: adresse, p_telephone: telephone,
      p_ville: ville, p_horaires: horaires,
    });
    setEnvoi(false);
    if (error) return setErreur(error.code === '23505' ? 'Ce code ou ce nom de boutique est déjà pris.' : messageErreur(error));
    await apres(); fermer();
  }

  return (
    <form className="carte formulaire" onSubmit={soumettre}>
      <h3>Nouvelle boutique</h3>
      {enseignes.length > 1 && (
        <label className="champ"><span>Enseigne</span>
          <select value={enseigne} onChange={(e) => setEnseigne(e.target.value)}>
            {enseignes.map((e) => <option key={e.id} value={e.id}>{e.nom}</option>)}
          </select>
        </label>
      )}
      <label className="champ"><span>Nom du lieu</span>
        <input value={nom} onChange={(e) => setNom(e.target.value)} required maxLength={60} placeholder="ex. Tazo, Amadinta" />
      </label>
      {nomEnseigne && (
        <div className="apercu-boutique">
          {logo && <span className="apercu-logo"><Logo enseigne={logo} decoratif /></span>}
          <span className="pile-serree" style={{ gap: 0 }}>
            <span className="discret petit">La boutique s’appellera</span>
            <strong>{nomComplet || nomEnseigne + ' …'}</strong>
          </span>
        </div>
      )}
      <label className="champ"><span>Code court</span>
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          maxLength={10} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="ex. MCV" />
        <small className="discret">Sert sur les tickets et les étiquettes. Il ne change plus ensuite.</small>
      </label>
      <label className="champ"><span>Adresse <span className="discret">(facultatif)</span></span>
        <input value={adresse} onChange={(e) => setAdresse(e.target.value)} maxLength={200} />
      </label>
      <label className="champ"><span>Ville <span className="discret">(facultatif)</span></span>
        <input value={ville} onChange={(e) => setVille(e.target.value)} maxLength={80} placeholder="ex. Lomé" />
      </label>
      <label className="champ"><span>Téléphone <span className="discret">(facultatif)</span></span>
        <input type="tel" inputMode="tel" value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="+228 90 00 00 00" />
      </label>
      <label className="champ"><span>Horaires <span className="discret">(facultatif)</span></span>
        <input value={horaires} onChange={(e) => setHoraires(e.target.value)} maxLength={200} placeholder="ex. Lun-Sam 8 h-20 h" />
      </label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="rangee-actions">
        <button className="bouton bouton-principal" disabled={envoi || nom.trim().length < 2 || !enseigne}>{envoi ? 'Création…' : 'Créer la boutique'}</button>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
      </div>
    </form>
  );
}
