import { useState, type FormEvent } from 'react';
import { SceneBoutique } from '../Bienvenue';
import { Icone } from '../Icone';
import { Logo, salutation } from '../Marque';
import { useSession } from '../session';
import { configurationManquante, stockageBloque } from '../supabase';
import { GuirlandeNoel } from '../Noel';

declare const __VERSION_APP__: string;

// Sur l'écran de connexion aussi : un téléphone resté sur une ancienne version (copie hors connexion) peut se mettre à jour.
async function mettreAJourApp() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    reg?.waiting?.postMessage('ACTIVER_MISE_A_JOUR');
  } catch { /* hors connexion */ }
  location.reload();
}

export function Connexion() {
  const { connecter } = useSession();
  const [identifiant, setIdentifiant] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [voir, setVoir] = useState(false);
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const { mot } = salutation();

  async function soumettre(e: FormEvent) {
    e.preventDefault();
    if (!identifiant.trim() || !motDePasse) return setErreur('Saisissez votre identifiant et votre mot de passe.');
    setErreur(''); setEnvoi(true);
    const msg = await connecter(identifiant, motDePasse);
    setEnvoi(false);
    if (msg) setErreur(msg);
  }

  return (
    <main className="ecran-connexion">
      <div className="aurore" aria-hidden="true"><span /><span /><span /></div>
      <div className="connexion-carte verre">
        <GuirlandeNoel className="noel-guirlande-carte" />
        <Logo halo className="connexion-logo" />
        <div className="connexion-titre">
          <h1>{mot}</h1>
          <p className="discret">Connectez-vous à l’espace équipe du groupe.</p>
        </div>

        {configurationManquante && (
          <p className="alerte alerte-attention" role="status">
            Configuration absente : copiez <code>.env.example</code> en <code>.env.local</code> et renseignez le projet Supabase.
          </p>
        )}

        {stockageBloque && (
          <p className="alerte alerte-attention" role="status">
            Ce navigateur bloque l’enregistrement de la connexion (navigation privée ou cookies bloqués) : vous serez déconnecté en fermant la page.
            Sur iPhone : Réglages › Safari › décochez « Bloquer tous les cookies », et quittez la navigation privée.
          </p>
        )}
        <form onSubmit={soumettre} className="formulaire" noValidate>
          <label className="champ">
            <span>Identifiant</span>
            <span className="champ-icone"><Icone nom="compte" taille={18} />
            <input
              value={identifiant} onChange={(e) => setIdentifiant(e.target.value)}
              autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              enterKeyHint="next" required placeholder="ex. awa.k"
            /></span>
          </label>
          <label className="champ">
            <span>Mot de passe</span>
            <div className="champ-avec-bouton champ-icone"><Icone nom="cadenas" taille={18} />
              <input
                type={voir ? 'text' : 'password'} value={motDePasse} onChange={(e) => setMotDePasse(e.target.value)}
                autoComplete="current-password" enterKeyHint="go" required
              />
              <button type="button" className="bouton-texte" onClick={() => setVoir(!voir)} aria-pressed={voir}>
                {voir ? 'Masquer' : 'Afficher'}
              </button>
            </div>
          </label>
          {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
          <button className="bouton bouton-principal" disabled={envoi}>
            {envoi ? 'Connexion…' : <><Icone nom="fleche" taille={18} /> Se connecter</>}
          </button>
        </form>
        <p className="discret petit" style={{ textAlign: 'center' }}>
          Pas de compte ou mot de passe oublié : adressez-vous à la direction. Les comptes sont créés par la direction.
        </p>
        <div className="enseignes-bandeau" aria-label="Enseignes du groupe">
          <Logo enseigne="maxi" />
          <span className="bazar"><Logo enseigne="bazar" /></span>
        </div>
        <p className="discret petit" style={{ textAlign: 'center', margin: 0 }}>
          Version du {__VERSION_APP__} ·{' '}
          <button type="button" className="bouton-texte" onClick={() => void mettreAJourApp()}>Mettre à jour l’app</button>
        </p>
      </div>
      {/* En bas de l'écran : dans la boutique, la vendeuse accueille une cliente au comptoir */}
      <div className="connexion-scene" aria-hidden="true"><SceneBoutique ouvert /></div>
    </main>
  );
}
