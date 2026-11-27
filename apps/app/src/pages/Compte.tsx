import { useState, type FormEvent } from 'react';
import { Icone } from '../Icone';
import { useSession } from '../session';
import { LIBELLE_ROLE, libelleCompte, messageErreur, supabase } from '../supabase';
import { useTheme } from '../theme';
import { problemes } from './NouveauMotDePasse';

// Mon compte : qui je suis, où je travaille, et mon mot de passe.
export function Compte() {
  const { profil, affectations } = useSession();
  const { affiche, basculer } = useTheme();
  const [edition, setEdition] = useState(false);
  if (!profil) return null;
  const initiales = profil.nom_complet.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join('');

  return (
    <div className="pile">
      <section className="carte compte-identite">
        <span className="compte-avatar" aria-hidden="true">{initiales}</span>
        <div className="pile-serree" style={{ gap: 2 }}>
          <h2 className="titre-section">{profil.nom_complet}</h2>
          <span className="discret">{libelleCompte(profil)}</span>
        </div>
        {!edition && <button className="bouton bouton-petit compte-modifier" onClick={() => setEdition(true)}>Modifier</button>}
        <dl className="compte-infos">
          <div><dt>Identifiant</dt><dd>{profil.identifiant}</dd></div>
          {profil.telephone && <div><dt>Téléphone</dt><dd>{profil.telephone}</dd></div>}
          {profil.role === 'super_admin'
            ? <div><dt>Accès</dt><dd>Toutes les boutiques du groupe</dd></div>
            : <div><dt>Boutiques</dt><dd>{affectations.length ? affectations.map((a) => `${a.boutique.nom} (${LIBELLE_ROLE[a.role]})`).join(', ') : 'Aucune pour l’instant'}</dd></div>}
        </dl>
        {edition && <MonProfil fermer={() => setEdition(false)} />}
      </section>

      <MotDePasse />

      <section className="carte">
        <h3 className="titre-section">Apparence</h3>
        <div className="rangee-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="discret">Thème {affiche === 'sombre' ? 'sombre' : 'clair'}</span>
          <button className="bouton" onClick={basculer}>
            <Icone nom={affiche === 'sombre' ? 'soleil' : 'lune'} taille={20} /> Passer en thème {affiche === 'sombre' ? 'clair' : 'sombre'}
          </button>
        </div>
      </section>
    </div>
  );
}

function MotDePasse() {
  const [mdp, setMdp] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState('');
  const [fait, setFait] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const manque = problemes(mdp);

  async function soumettre(e: FormEvent) {
    e.preventDefault(); setFait(false);
    if (manque.length) return setErreur('Il manque : ' + manque.join(', ') + '.');
    if (mdp !== confirmation) return setErreur('Les deux mots de passe ne sont pas identiques.');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.auth.updateUser({ password: mdp });
    setEnvoi(false);
    if (error) return setErreur(error.message.includes('different') ? 'Choisissez un mot de passe différent de l’actuel.' : 'Mot de passe refusé : ' + error.message);
    setMdp(''); setConfirmation(''); setFait(true);
  }

  return (
    <form className="carte formulaire" onSubmit={soumettre} noValidate>
      <div className="pile-serree" style={{ gap: 4 }}>
        <h3 className="titre-section"><Icone nom="cadenas" taille={20} /> Mot de passe</h3>
        <p className="discret petit">Changez-le quand vous voulez, ou réinitialisez-le si vous pensez que quelqu’un le connaît. Personne d’autre ne doit le connaître, pas même la direction.</p>
      </div>
      <label className="champ">
        <span>Nouveau mot de passe</span>
        <input type="password" value={mdp} onChange={(e) => setMdp(e.target.value)} autoComplete="new-password" />
        {mdp && <small className={manque.length ? 'discret' : 'ok'}>{manque.length ? 'Il faut : ' + manque.join(', ') : 'Mot de passe valable'}</small>}
      </label>
      <label className="champ">
        <span>Confirmer</span>
        <input type="password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} autoComplete="new-password" />
      </label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {fait && <p className="alerte alerte-succes" role="status">Mot de passe changé. Il servira à votre prochaine connexion.</p>}
      <button className="bouton bouton-principal" disabled={envoi || !mdp}>{envoi ? 'Enregistrement…' : 'Enregistrer le nouveau mot de passe'}</button>
    </form>
  );
}

/** Nom et téléphone : chacun les tient à jour lui-même. L'identifiant, lui, ne change pas. */
function MonProfil({ fermer }: { fermer: () => void }) {
  const { profil, recharger } = useSession();
  const [nom, setNom] = useState(profil?.nom_complet ?? '');
  const [telephone, setTelephone] = useState(profil?.telephone ?? '');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (nom.trim().length < 2) return setErreur('Le nom fait au moins 2 caractères.');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.rpc('modifier_mon_profil', { p_nom: nom, p_telephone: telephone });
    if (error) { setEnvoi(false); return setErreur(messageErreur(error)); }
    await recharger();
    fermer();
  }

  return (
    <form className="formulaire compte-edition" onSubmit={soumettre}>
      <label className="champ"><span>Nom complet</span><input value={nom} onChange={(e) => setNom(e.target.value)} required maxLength={80} autoComplete="name" /></label>
      <label className="champ"><span>Téléphone</span><input type="tel" inputMode="tel" value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="+228 90 00 00 00" autoComplete="tel" /></label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      <div className="rangee-actions">
        <button className="bouton bouton-principal" disabled={envoi}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button>
        <button type="button" className="bouton" onClick={fermer}>Annuler</button>
      </div>
    </form>
  );
}
