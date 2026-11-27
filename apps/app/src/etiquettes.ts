// Étiquettes produits en PDF, sans bibliothèque : nom, prix, référence et code-barres
// dessiné (EAN-13, EAN-8, sinon Interleaved 2 of 5 pour les autres codes numériques).

export type FormatEtiquette = 'a4_24' | 'a4_40' | 'a4_14' | 'rouleau_50x30' | 'rouleau_40x25';
interface Gabarit { libelle: string; page: [number, number]; colonnes: number; lignes: number; etiquette: [number, number]; marge: [number, number] }
// Dimensions en millimètres.
export const FORMATS: Record<FormatEtiquette, Gabarit> = {
  a4_24: { libelle: 'Planche A4 de 24 (70 × 37 mm)', page: [210, 297], colonnes: 3, lignes: 8, etiquette: [70, 37.1], marge: [0, 0] },
  a4_40: { libelle: 'Planche A4 de 40 (52,5 × 29,7 mm)', page: [210, 297], colonnes: 4, lignes: 10, etiquette: [52.5, 29.7], marge: [0, 0] },
  a4_14: { libelle: 'Planche A4 de 14 (105 × 42 mm)', page: [210, 297], colonnes: 2, lignes: 7, etiquette: [105, 42], marge: [0, 1.5] },
  rouleau_50x30: { libelle: 'Rouleau thermique 50 × 30 mm', page: [50, 30], colonnes: 1, lignes: 1, etiquette: [50, 30], marge: [0, 0] },
  rouleau_40x25: { libelle: 'Rouleau thermique 40 × 25 mm', page: [40, 25], colonnes: 1, lignes: 1, etiquette: [40, 25], marge: [0, 0] },
};
export const parPage = (f: FormatEtiquette) => FORMATS[f].colonnes * FORMATS[f].lignes;

export interface Etiquette { nom: string; detail?: string | null; prix: number; prixNormal?: number | null; reference?: string | null; code?: string | null }

// ---- Codes-barres : suite de modules (1 = barre, 0 = espace) --------------------------------
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARITE = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const cleEan = (corps: string) => {
  let s = 0;
  for (let i = 0; i < corps.length; i++) s += Number(corps[corps.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return String((10 - (s % 10)) % 10);
};
const eanValide = (c: string) => /^\d+$/.test(c) && cleEan(c.slice(0, -1)) === c.slice(-1);

function ean13(c: string) {
  const p = PARITE[Number(c[0])];
  let m = '101';
  for (let i = 1; i <= 6; i++) m += (p[i - 1] === 'L' ? L : G)[Number(c[i])];
  m += '01010';
  for (let i = 7; i <= 12; i++) m += R[Number(c[i])];
  return m + '101';
}
function ean8(c: string) {
  let m = '101';
  for (let i = 0; i < 4; i++) m += L[Number(c[i])];
  m += '01010';
  for (let i = 4; i < 8; i++) m += R[Number(c[i])];
  return m + '101';
}
// Interleaved 2 of 5 : étroit = 1 module, large = 3 modules.
const ITF = ['nnwwn', 'wnnnw', 'nwnnw', 'wwnnn', 'nnwnw', 'wnwnn', 'nwwnn', 'nnnww', 'wnnwn', 'nwnwn'];
function itf(c: string) {
  const d = c.length % 2 ? '0' + c : c;
  const w = (x: string) => (x === 'w' ? 3 : 1);
  let m = '1010';
  for (let i = 0; i < d.length; i += 2) {
    const a = ITF[Number(d[i])], b = ITF[Number(d[i + 1])];
    for (let k = 0; k < 5; k++) m += '1'.repeat(w(a[k])) + '0'.repeat(w(b[k]));
  }
  return m + '111' + '0' + '1';
}
/** Modules du code et texte lisible dessous. */
export function modulesCode(code: string): { modules: string; texte: string } | null {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6,20}$/.test(c)) return null;
  if (c.length === 13 && eanValide(c)) return { modules: ean13(c), texte: c };
  if (c.length === 12 && eanValide('0' + c)) return { modules: ean13('0' + c), texte: c };
  if (c.length === 8 && eanValide(c)) return { modules: ean8(c), texte: c };
  return { modules: itf(c), texte: c };
}

// ---- Écriture du PDF ----------------------------------------------------------------------------
const MM = 72 / 25.4;
const octets = (t: string) => {
  const r: number[] = [];
  for (const ch of t.replace(/[‘’]/g, "'").replace(/[“”«»]/g, '"').replace(/[–—]/g, '-').replace(/[  ]/g, ' ')) {
    const n = ch.charCodeAt(0); r.push(n < 256 ? n : 63);
  }
  return r;
};
const echap = (t: string) => t.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const prixTexte = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n)).replace(/\s/g, ' ') + ' FCFA';
// Largeur approximative d'un texte Helvetica (en points) pour couper proprement.
const largeur = (t: string, taille: number, gras = false) => t.length * taille * (gras ? 0.56 : 0.52);
const couper = (t: string, max: number, taille: number, gras = false) => {
  if (largeur(t, taille, gras) <= max) return t;
  let s = t;
  while (s.length > 1 && largeur(s + '…', taille, gras) > max) s = s.slice(0, -1);
  return s.trimEnd() + '…';
};

function dessinerEtiquette(e: Etiquette, x: number, y: number, l: number, h: number): string {
  // x, y : coin bas gauche (points) ; l, h : taille (points).
  const m = Math.min(l, h) * 0.07;
  const interieur = l - 2 * m;
  const petit = h < 26 * MM;
  const tNom = Math.max(5.5, Math.min(9, h * 0.12)), tPrix = Math.max(7, Math.min(13, h * 0.17)), tPetit = Math.max(4.5, tNom * 0.72);
  let o = '';
  const texte = (t: string, tx: number, ty: number, taille: number, gras = false) => {
    o += `BT /${gras ? 'F2' : 'F1'} ${taille.toFixed(2)} Tf ${tx.toFixed(2)} ${ty.toFixed(2)} Td (${echap(t)}) Tj ET\n`;
  };
  let haut = y + h - m - tNom;
  texte(couper(e.nom, interieur, tNom, true), x + m, haut, tNom, true);
  if (e.detail && !petit) { haut -= tPetit + 1; texte(couper(e.detail, interieur, tPetit), x + m, haut, tPetit); }
  haut -= tPrix + 1.5;
  texte(couper(prixTexte(e.prix), interieur * 0.65, tPrix, true), x + m, haut, tPrix, true);
  if (e.prixNormal && e.prixNormal > e.prix) {
    const t = prixTexte(e.prixNormal), lx = x + l - m - largeur(t, tPetit);
    texte(t, lx, haut + 1, tPetit);
    o += `0.4 w ${lx.toFixed(2)} ${(haut + 1 + tPetit * 0.35).toFixed(2)} m ${(lx + largeur(t, tPetit)).toFixed(2)} ${(haut + 1 + tPetit * 0.35).toFixed(2)} l S\n`;
  } else if (e.reference && !petit) {
    const t = couper('Réf. ' + e.reference, interieur * 0.35, tPetit), lx = x + l - m - largeur(t, tPetit);
    texte(t, lx, haut + 1, tPetit);
  }
  // Code-barres : sur la place qui reste en bas.
  const code = e.code ? modulesCode(e.code) : null;
  if (code) {
    const bas = y + m + tPetit + 1;
    const hauteur = Math.max(4 * MM, haut - 2 - bas);
    const module = Math.min(interieur / (code.modules.length + 10), 0.5 * MM);
    const debut = x + (l - module * code.modules.length) / 2;
    let i = 0;
    while (i < code.modules.length) {
      if (code.modules[i] === '1') {
        let j = i; while (j < code.modules.length && code.modules[j] === '1') j++;
        o += `${(debut + i * module).toFixed(3)} ${bas.toFixed(2)} ${((j - i) * module).toFixed(3)} ${hauteur.toFixed(2)} re f\n`;
        i = j;
      } else i++;
    }
    const t = code.texte;
    texte(t, x + (l - largeur(t, tPetit) * 0.95) / 2, y + m, tPetit);
  } else if (e.reference) {
    texte(couper('Réf. ' + e.reference, interieur, tPetit), x + m, y + m, tPetit);
  }
  return o;
}

/** Construit le PDF des étiquettes (dans l'ordre donné), page après page. */
export function pdfEtiquettes(etiquettes: Etiquette[], format: FormatEtiquette, cadres = false): Blob {
  const g = FORMATS[format];
  const [pl, ph] = [g.page[0] * MM, g.page[1] * MM];
  const [el, eh] = [g.etiquette[0] * MM, g.etiquette[1] * MM];
  const n = parPage(format);
  const pages: string[] = [];
  for (let p = 0; p < Math.max(1, Math.ceil(etiquettes.length / n)); p++) {
    let contenu = '0 g\n';
    etiquettes.slice(p * n, p * n + n).forEach((e, k) => {
      const col = k % g.colonnes, lig = Math.floor(k / g.colonnes);
      const x = g.marge[0] * MM + col * el, y = ph - g.marge[1] * MM - (lig + 1) * eh;
      if (cadres) contenu += `0.2 w 0.7 G ${x.toFixed(2)} ${y.toFixed(2)} ${el.toFixed(2)} ${eh.toFixed(2)} re S 0 G\n`;
      contenu += dessinerEtiquette(e, x, y, el, eh);
    });
    pages.push(contenu);
  }
  // Objets : 1 catalogue, 2 pages, 3 et 4 polices, puis page et contenu pour chaque page.
  const objets: (string | number[])[] = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
  objets.push('<< /Type /Catalog /Pages 2 0 R >>');
  objets.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objets.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objets.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  pages.forEach((c, i) => {
    objets.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pl.toFixed(2)} ${ph.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    const b = octets(c);
    objets.push([...octets(`<< /Length ${b.length} >>\nstream\n`), ...b, ...octets('\nendstream')]);
  });
  const sortie: number[] = [...octets('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
  const positions: number[] = [];
  objets.forEach((o, i) => {
    positions.push(sortie.length);
    sortie.push(...octets(`${i + 1} 0 obj\n`));
    if (typeof o === 'string') sortie.push(...octets(o)); else sortie.push(...o);
    sortie.push(...octets('\nendobj\n'));
  });
  const xref = sortie.length;
  let table = `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  for (const p of positions) table += `${String(p).padStart(10, '0')} 00000 n \n`;
  table += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  sortie.push(...octets(table));
  return new Blob([new Uint8Array(sortie)], { type: 'application/pdf' });
}

/** Un code lu correspond-il à ce code produit ? (le format ITF ajoute un 0 devant un code de longueur impaire) */
export const memeCode = (lu: string, code: string | null | undefined) => !!code && (lu === code || (lu.length === code.length + 1 && lu === '0' + code));

