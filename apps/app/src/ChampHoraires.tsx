import { useEffect, useState } from 'react';
import { ecrireHoraires, JOURS, lireHoraires } from './horaires';

/** Horaires propres à une boutique : jours d'ouverture, heure d'ouverture, heure de fermeture.
 *  Renvoie le texte au format lu par l'application (« 08:00-20:00|123456 »). */
export function ChampHoraires({ valeur, changer }: { valeur: string; changer: (horaires: string) => void }) {
  const actuel = lireHoraires(valeur);
  const [ouverture, setOuverture] = useState(actuel?.ouverture ?? '08:00');
  const [fermeture, setFermeture] = useState(actuel?.fermeture ?? '20:00');
  const [jours, setJours] = useState<number[]>(actuel?.jours ?? [1, 2, 3, 4, 5, 6]);
  const publier = (o: string, f: string, j: number[]) => changer(o && f && o !== f && j.length ? ecrireHoraires({ ouverture: o, fermeture: f, jours: j }) : '');
  // Horaires absents ou illisibles : les valeurs proposées à l'écran sont celles enregistrées.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!actuel) publier(ouverture, fermeture, jours); }, []);
  return (
    <fieldset className="champ champ-horaires">
      <legend>Horaires de cette boutique</legend>
      <div className="jours" role="group" aria-label="Jours d’ouverture">
        {JOURS.map((j) => (
          <button key={j.n} type="button" className="jour" aria-pressed={jours.includes(j.n)} aria-label={j.nom} title={j.nom}
            onClick={() => { const n = jours.includes(j.n) ? jours.filter((x) => x !== j.n) : [...jours, j.n].sort(); setJours(n); publier(ouverture, fermeture, n); }}>{j.court}</button>
        ))}
      </div>
      <div className="champs-heures">
        <label className="champ-heure"><span>Ouverture</span>
          <input type="time" value={ouverture} onChange={(e) => { setOuverture(e.target.value); publier(e.target.value, fermeture, jours); }} /></label>
        <label className="champ-heure"><span>Fermeture</span>
          <input type="time" value={fermeture} onChange={(e) => { setFermeture(e.target.value); publier(ouverture, e.target.value, jours); }} /></label>
      </div>
      {!jours.length && <span className="discret petit">Choisissez au moins un jour.</span>}
    </fieldset>
  );
}
