import { useEffect, useRef, useState } from 'react';
import { Fenetre } from './Fenetre';
import { Icone } from './Icone';

// Lecture des codes-barres, de trois façons :
// 1. la caméra du téléphone (détecteur intégré du navigateur, sinon ZXing chargé à la demande) ;
// 2. une douchette USB ou Bluetooth : elle « tape » le code très vite puis Entrée ;
// 3. la saisie à la main, toujours possible quand le scan échoue.

/** Petit bip et vibration : le scan est confirmé sans regarder l'écran. */
export function bip() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = 1250; g.gain.value = 0.06;
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.08);
    o.onended = () => { void ctx.close(); };
  } catch { /* son indisponible */ }
  navigator.vibrate?.(35);
}

/**
 * Code tapé par une douchette réglée en clavier américain sur un PC en clavier français (AZERTY) :
 * les chiffres arrivent en « &é"'(-è_çà ». On les remet en chiffres ; un code normal ne change pas.
 */
const AZERTY: Record<string, string> = { '&': '1', 'é': '2', '"': '3', "'": '4', '(': '5', '-': '6', 'è': '7', '_': '8', 'ç': '9', 'à': '0' };
export function codeScanne(brut: string) {
  const s = brut.trim();
  if (s.length >= 6 && [...s].every((c) => c in AZERTY || /[0-9]/.test(c)) && [...s].some((c) => c in AZERTY)) {
    return [...s].map((c) => AZERTY[c] ?? c).join('');
  }
  return s;
}

/**
 * Douchette : écoute le clavier hors des champs de saisie. Une suite de caractères tapés
 * à moins de 60 ms d'intervalle et terminée par Entrée est un code scanné.
 */
export function useDouchette(surCode: (code: string) => void, actif = true) {
  const rappel = useRef(surCode);
  rappel.current = surCode;
  useEffect(() => {
    if (!actif) return;
    let tampon = ''; let dernier = 0;
    const touche = (e: KeyboardEvent) => {
      const cible = e.target;
      if (cible instanceof Element && cible.closest('input, textarea, select, [contenteditable="true"]')) return;
      const t = performance.now();
      if (t - dernier > 60) tampon = '';
      dernier = t;
      if (e.key === 'Enter') {
        if (tampon.length >= 4) { e.preventDefault(); rappel.current(codeScanne(tampon)); }
        tampon = '';
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) tampon += e.key;
    };
    addEventListener('keydown', touche, true);
    return () => removeEventListener('keydown', touche, true);
  }, [actif]);
}

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code'];

/** Fenêtre de scan par la caméra. En mode continu, elle reste ouverte pour enchaîner les articles. */
export function ScanCamera({ surCode, fermer, continu = true, titre = 'Scanner un code-barres' }: {
  surCode: (code: string) => void; fermer: () => void; continu?: boolean; titre?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const rappel = useRef(surCode);
  rappel.current = surCode;
  const quitter = useRef(fermer);
  quitter.current = fermer;
  const [erreur, setErreur] = useState('');
  const [dernier, setDernier] = useState('');
  const [pret, setPret] = useState(false);

  useEffect(() => {
    let arret = false;
    let flux: MediaStream | null = null;
    let controles: { stop: () => void } | null = null;
    // Anti double scan : un même code n'est repris qu'après 1,5 seconde.
    const vus = new Map<string, number>();
    const trouve = (code: string) => {
      const t = Date.now();
      if ((vus.get(code) ?? 0) > t - 1500) return;
      vus.set(code, t);
      bip(); setDernier(code); rappel.current(code);
      if (!continu) quitter.current();
    };
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('caméra'), { name: 'NotFoundError' });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const Detecteur = (window as any).BarcodeDetector;
        if (Detecteur) {
          const dispo: string[] = (await Detecteur.getSupportedFormats?.()) ?? FORMATS;
          const detecteur = new Detecteur({ formats: FORMATS.filter((f) => dispo.includes(f)) });
          flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          if (arret || !video.current) return;
          video.current.srcObject = flux; await video.current.play(); setPret(true);
          const boucle = async () => {
            if (arret || !video.current) return;
            try { const r = await detecteur.detect(video.current); if (r[0]?.rawValue) trouve(String(r[0].rawValue)); } catch { /* image suivante */ }
            setTimeout(boucle, 150);
          };
          void boucle();
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          if (arret || !video.current) return;
          const lecteur = new BrowserMultiFormatReader();
          controles = await lecteur.decodeFromConstraints({ video: { facingMode: 'environment' }, audio: false }, video.current,
            (resultat) => { if (resultat) trouve(resultat.getText()); });
          setPret(true);
          if (arret) controles.stop();
        }
      } catch (e) {
        const nom = (e as Error).name;
        setErreur(nom === 'NotAllowedError' ? 'Accès à la caméra refusé : autorisez la caméra dans les réglages du navigateur, puis réessayez.'
          : nom === 'NotFoundError' ? 'Aucune caméra disponible sur cet appareil. Utilisez une douchette ou la recherche.'
          : 'Caméra indisponible : ' + (e as Error).message);
      }
    })();
    return () => { arret = true; controles?.stop(); flux?.getTracks().forEach((t) => t.stop()); };
  }, [continu]);

  return (
    <Fenetre titre={titre} sousTitre="Placez le code-barres dans le cadre." icone="recherche" fermer={fermer}
      pied={<button type="button" className="bouton" onClick={fermer}>Terminer</button>}>
      <div className="scan-zone">
        <video ref={video} className="scan-video" muted playsInline aria-label="Image de la caméra" />
        <span className="scan-cadre" aria-hidden="true" />
        {!pret && !erreur && <p className="scan-attente" aria-busy="true">Ouverture de la caméra…</p>}
      </div>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {dernier && <p className="alerte alerte-succes" role="status"><Icone nom="pointage" taille={16} /> Dernier code lu : {dernier}</p>}
    </Fenetre>
  );
}
