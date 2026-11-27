import { useState, type FormEvent } from 'react';
import { useSession } from '../session';
import { supabase } from '../supabase';

// Règles : 10 caractères, une minuscule, une majuscule, un chiffre (identiques à la configuration Supabase).
export function problemes(mdp: string) {
  const p: string[] = [];
  if (mdp.length < 10) p.push('10 caractères minimum');
  if (!/[a-z]/.test(mdp)) p.push('une minuscule');
  if (!/[A-Z]/.test(mdp)) p.push('une majuscule');
  if (!/[0-9]/.test(mdp)) p.push('un chiffre');
  return p;
}

export function NouveauMotDePasse() {
  const { recharger, deconnecter, profil } = useSession();
  const [mdp, setMdp] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const manque = problemes(mdp);

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (manque.length) return setErreur('Il manque : ' + manque.join(', ') + '.');
    if (mdp !== confirmation) return setErreur('Les deux mots de passe ne sont pas identiques.');
    setEnvoi(true); setErreur('');
    const { error } = await supabase.auth.updateUser({ password: mdp });
    if (error) { setEnvoi(false); return setErreur('Mot de passe refusé : ' + error.message); }
    await supabase.rpc('mot_de_passe_remplace');
    await recharger();
  }

  return (
    <main className="ecran-connexion">
      <div className="aurore" aria-hidden="true"><span /><span /><span /></div>
      <div className="connexion-carte verre">
        <h1>Bienvenue {profil?.nom_complet.split(' ')[0]}</h1>
        <p>Votre mot de passe actuel est provisoire. Choisissez le vôtre : personne d’autre ne doit le connaître, pas même votre gérant.</p>
        <form onSubmit={soumettre} className="formulaire" noValidate>
          <label className="champ">
            <span>Nouveau mot de passe</span>
            <input type="password" value={mdp} onChange={(e) => setMdp(e.target.value)} autoComplete="new-password" />
            <small className={manque.length ? 'discret' : 'ok'}>
              {manque.length ? 'Il faut : ' + manque.join(', ') : 'Mot de passe valable'}
            </small>
          </label>
          <label className="champ">
            <span>Confirmer</span>
            <input type="password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} autoComplete="new-password" />
          </label>
          {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
          <button className="bouton bouton-principal" disabled={envoi}>{envoi ? 'Enregistrement…' : 'Enregistrer'}</button>
          <button type="button" className="bouton" onClick={deconnecter}>Se déconnecter</button>
        </form>
      </div>
    </main>
  );
}
