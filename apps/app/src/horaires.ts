// Horaires d'une boutique : jours d'ouverture, heure d'ouverture et heure de fermeture,
// gardés dans la colonne « horaires » sous la forme « 08:00-20:00|123456 »
// (1 = lundi ... 7 = dimanche ; sans « |jours », tous les jours).
// La base applique la même règle (boutique_ouverte) : hors ouverture, seule la direction vend.

export interface Horaires { ouverture: string; fermeture: string; jours: number[] }

export const JOURS = [
  { n: 1, court: 'L', nom: 'lundi' }, { n: 2, court: 'M', nom: 'mardi' }, { n: 3, court: 'M', nom: 'mercredi' },
  { n: 4, court: 'J', nom: 'jeudi' }, { n: 5, court: 'V', nom: 'vendredi' }, { n: 6, court: 'S', nom: 'samedi' },
  { n: 7, court: 'D', nom: 'dimanche' },
];
const TOUS_LES_JOURS = [1, 2, 3, 4, 5, 6, 7];
const FORMAT = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)(?:\|([1-7]{1,7}))?$/;

export function lireHoraires(texte: string | null | undefined): Horaires | null {
  const m = texte?.trim().match(FORMAT);
  if (!m) return null;
  const jours = m[5] ? [...new Set(m[5].split('').map(Number))].sort() : TOUS_LES_JOURS;
  return { ouverture: `${m[1]}:${m[2]}`, fermeture: `${m[3]}:${m[4]}`, jours };
}

export const ecrireHoraires = (h: Horaires) =>
  `${h.ouverture}-${h.fermeture}` + (h.jours.length === 7 ? '' : '|' + [...h.jours].sort().join(''));

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Jour ISO : 1 = lundi ... 7 = dimanche. */
const jourIso = (d: Date) => ((d.getDay() + 6) % 7) + 1;

/** Ouverte en ce moment ? Gère une fermeture après minuit (ex. 18:00-02:00). */
export function estOuverteMaintenant(h: Horaires, maintenant = new Date()) {
  const t = maintenant.getHours() * 60 + maintenant.getMinutes();
  const o = minutes(h.ouverture), f = minutes(h.fermeture);
  let jour = jourIso(maintenant);
  if (o > f && t < f) jour = jour === 1 ? 7 : jour - 1;   // après minuit : la veille continue
  if (!h.jours.includes(jour)) return false;
  return o <= f ? t >= o && t < f : t >= o || t < f;
}

function resumeJours(jours: number[]) {
  if (jours.length === 7) return 'Tous les jours';
  if (!jours.length) return 'Aucun jour';
  // Une suite continue (ex. lundi à samedi) se lit d'un coup.
  const suite = jours.every((j, i) => i === 0 || j === jours[i - 1] + 1);
  const nom = (n: number) => JOURS[n - 1].nom;
  if (suite && jours.length > 2) return `Du ${nom(jours[0])} au ${nom(jours[jours.length - 1])}`;
  return jours.map((j) => nom(j).slice(0, 3) + '.').join(' ');
}

const heure = (hhmm: string) => hhmm.replace(':', ' h ').replace(/ h 00$/, ' h');
export const afficherHoraires = (h: Horaires) => `${resumeJours(h.jours)}, ${heure(h.ouverture)} à ${heure(h.fermeture)}`;
