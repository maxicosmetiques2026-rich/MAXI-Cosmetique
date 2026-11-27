// Petit générateur de PDF texte (une page, police à chasse fixe), sans bibliothèque :
// assez pour un ticket de caisse ou un rapport de clôture. Les accents passent
// (codage WinAnsi) ; les caractères hors Latin-1 sont remplacés.

export interface LignePdf { t: string; gras?: boolean; centre?: boolean }

const TAILLE = 9;            // corps du texte en points
const CHASSE = TAILLE * 0.6; // largeur d'un caractère Courier
const INTERLIGNE = 12;
const MARGE = 14;

const latin1 = (t: string) => {
  const octets: number[] = [];
  for (const c of t.replace(/[‘’]/g, "'").replace(/[“”«»]/g, '"').replace(/[–—]/g, '-').replace(/ | /g, ' ')) {
    const n = c.charCodeAt(0);
    octets.push(n < 256 ? n : 63);
  }
  return octets;
};
const echapper = (t: string) => t.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** Construit le PDF. `colonnes` : nombre de caractères par ligne (largeur de la page). */
const PAR_PAGE = 80;   // lignes par page : un ticket tient sur une page, un rapport en prend plusieurs

export function pdfTexte(lignes: LignePdf[], colonnes = 40): Blob {
  const largeur = Math.ceil(colonnes * CHASSE + MARGE * 2);
  const pages: LignePdf[][] = [];
  for (let i = 0; i < Math.max(lignes.length, 1); i += PAR_PAGE) pages.push(lignes.slice(i, i + PAR_PAGE));

  // Objets : 1 catalogue, 2 pages, 3 et 4 polices, puis pour chaque page : la page et son contenu.
  const objets: number[][] = [
    latin1('<< /Type /Catalog /Pages 2 0 R >>'),
    latin1(`<< /Type /Pages /Kids [${pages.map((_, k) => `${5 + k * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`),
    latin1('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>'),
    latin1('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>'),
  ];
  pages.forEach((page, k) => {
    const hauteur = Math.ceil((pages.length > 1 ? PAR_PAGE : page.length) * INTERLIGNE + MARGE * 2 + (pages.length > 1 ? INTERLIGNE : 0));
    let flux = 'BT\n';
    page.forEach((l, i) => {
      const texte = l.t.slice(0, colonnes);
      const x = l.centre ? MARGE + ((colonnes - texte.length) * CHASSE) / 2 : MARGE;
      const y = hauteur - MARGE - TAILLE - i * INTERLIGNE;
      flux += `/${l.gras ? 'F2' : 'F1'} ${TAILLE} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${echapper(texte)}) Tj\n`;
    });
    if (pages.length > 1) flux += `/F1 ${TAILLE} Tf 1 0 0 1 ${MARGE} ${MARGE / 2} Tm (${echapper(`Page ${k + 1} / ${pages.length}`)}) Tj\n`;
    flux += 'ET';
    const contenu = latin1(flux);
    objets.push(latin1(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${largeur} ${hauteur}] /Contents ${6 + k * 2} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`));
    objets.push(ajouter(ajouter(latin1(`<< /Length ${contenu.length} >>\nstream\n`), contenu), latin1('\nendstream')));
  });
  const sortie: number[] = latin1('%PDF-1.4\n');
  const positions: number[] = [];
  objets.forEach((o, i) => {
    positions.push(sortie.length);
    ajouter(sortie, latin1(`${i + 1} 0 obj\n`)); ajouter(sortie, o); ajouter(sortie, latin1('\nendobj\n'));
  });
  const xref = sortie.length;
  ajouter(sortie, latin1(`xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`));
  for (const p of positions) ajouter(sortie, latin1(`${String(p).padStart(10, '0')} 00000 n \n`));
  ajouter(sortie, latin1(`trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`));
  return new Blob([new Uint8Array(sortie)], { type: 'application/pdf' });
}

/** Ajoute octet par octet (un étalement « ... » casse la pile sur un gros rapport). */
function ajouter(cible: number[], source: number[]) { for (const b of source) cible.push(b); return cible; }

/** Télécharge un fichier sur l'appareil. */
export function telecharger(fichier: Blob, nom: string) {
  const url = URL.createObjectURL(fichier);
  const a = document.createElement('a');
  a.href = url; a.download = nom; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Partage par les moyens de l'appareil (WhatsApp, e-mail…), sinon téléchargement. */
export async function partagerFichier(fichier: Blob, nom: string, titre: string) {
  const f = new File([fichier], nom, { type: fichier.type });
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: titre }); return 'partage'; }
    catch (e) { if ((e as Error).name === 'AbortError') return 'annule'; }
  }
  telecharger(fichier, nom);
  return 'telecharge';
}
