import { useCallback, useEffect, useState } from 'react';
import { messageErreur, supabase } from '../supabase';

// Qui reçoit quelle alerte : une règle pour tout le groupe, et au besoin une
// règle propre à un lieu (autres rôles, ou alerte coupée dans ce lieu).

const EVENEMENTS: { cle: string; titre: string; aide: string }[] = [
  { cle: 'reception', titre: 'Réception de marchandises', aide: 'Quand un arrivage est enregistré.' },
  { cle: 'ecart_inventaire', titre: 'Écart d’inventaire', aide: 'Quand un inventaire validé montre des écarts.' },
  { cle: 'cloture_caisse', titre: 'Clôture de caisse', aide: 'À chaque clôture ; en cas d’écart, la direction est toujours prévenue.' },
  { cle: 'depense_importante', titre: 'Dépense importante', aide: 'Au-delà du seuil réglé plus bas.' },
  { cle: 'connexion_inhabituelle', titre: 'Connexion inhabituelle', aide: 'Nouvel appareil pour un compte, ou connexion entre 22 h et 5 h.' },
  { cle: 'rapport_semaine', titre: 'Rapport de la semaine', aide: 'Chaque lundi à 7 h, les chiffres des 7 derniers jours.' },
];
// Les rôles utilisés dans le groupe (la gérante vend elle-même : pas de vendeur, de comptable ni de gestionnaire de stock à part).
const ROLES: { cle: string; titre: string }[] = [
  { cle: 'direction', titre: 'Direction' }, { cle: 'gerant', titre: 'Gérante' }, { cle: 'superviseur', titre: 'Superviseur' },
];
interface Regle { evenement: string; boutique_id: string | null; roles: string[]; actif: boolean }

export function ReglesNotifications({ lieux }: { lieux: { id: string; nom: string }[] }) {
  const [regles, setRegles] = useState<Regle[] | null>(null);
  const [lieu, setLieu] = useState('');
  const [etat, setEtat] = useState('');
  const charger = useCallback(async () => {
    const { data } = await supabase.from('regles_notifications').select('evenement, boutique_id, roles, actif');
    setRegles((data as Regle[]) ?? []);
  }, []);
  useEffect(() => { void charger(); }, [charger]);

  const regle = (evt: string, b: string | null) => regles?.find((r) => r.evenement === evt && r.boutique_id === b);
  const effective = (evt: string) => (lieu ? regle(evt, lieu) : undefined) ?? regle(evt, null);
  async function definir(evt: string, roles: string[], actif: boolean) {
    setEtat('');
    const { error } = await supabase.rpc('definir_regle_notification', { p_evenement: evt, p_boutique: lieu || null, p_roles: roles, p_actif: actif });
    if (error) return setEtat(messageErreur(error));
    await charger();
  }
  async function oublier(evt: string) {
    const { error } = await supabase.rpc('oublier_regle_notification', { p_evenement: evt, p_boutique: lieu });
    if (error) return setEtat(messageErreur(error));
    await charger();
  }

  return (
    <section className="pile-serree">
      <h2 className="titre-section">Notifications : qui est prévenu</h2>
      <p className="discret petit">Chaque compte peut en plus rendre muettes certaines catégories dans son propre profil. Les autres alertes (stock, transferts, crédits, dettes, prix) vont aux responsables du lieu et à la direction.</p>
      <label className="champ"><span>Règle</span>
        <select value={lieu} onChange={(e) => setLieu(e.target.value)}>
          <option value="">Pour tout le groupe</option>
          {lieux.map((l) => <option key={l.id} value={l.id}>Seulement à {l.nom}</option>)}
        </select></label>
      {!regles ? <p className="discret" aria-busy="true">Chargement…</p> : (
        <ul className="liste-droits">
          {EVENEMENTS.map((e) => {
            const r = effective(e.cle);
            const propre = !!lieu && !!regle(e.cle, lieu);
            const roles = r?.roles ?? [];
            const actif = r?.actif ?? true;
            return (
              <li key={e.cle} className="regle-notification">
                <span className="pile-serree" style={{ gap: 2 }}>
                  <strong>{e.titre}</strong>
                  <small className="discret">{e.aide}{lieu ? (propre ? ' Règle propre à ce lieu.' : ' Ce lieu suit la règle du groupe.') : ''}</small>
                  <span className="puces-filtre" role="group" aria-label={`Destinataires : ${e.titre}`}>
                    {ROLES.map((ro) => (
                      <button key={ro.cle} type="button" className="puce puce-filtre" aria-pressed={roles.includes(ro.cle)} disabled={!actif}
                        onClick={() => void definir(e.cle, roles.includes(ro.cle) ? roles.filter((x) => x !== ro.cle) : [...roles, ro.cle], actif)}>{ro.titre}</button>
                    ))}
                  </span>
                  {propre && <button type="button" className="caisse-lien" onClick={() => void oublier(e.cle)}>Revenir à la règle du groupe</button>}
                </span>
                <button type="button" role="switch" aria-checked={actif} className={'interrupteur' + (actif ? ' interrupteur-actif' : '')}
                  onClick={() => void definir(e.cle, roles, !actif)} aria-label={`${e.titre} : ${actif ? 'active' : 'coupée'}`}>
                  <span className="interrupteur-curseur" /><span className="interrupteur-texte">{actif ? 'Active' : 'Coupée'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {etat && <p className="alerte alerte-erreur" role="alert">{etat}</p>}
    </section>
  );
}
