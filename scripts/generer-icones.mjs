// Génère les icônes PNG de l'app (sans dépendance) : un carré framboise
// arrondi portant un « M » blanc. À relancer si la couleur change.
//   node scripts/generer-icones.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const FOND = [0xb3, 0x24, 0x5a];
const SORTIE = new URL('../apps/app/public/icones/', import.meta.url);
mkdirSync(SORTIE, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const bloc = (type, data) => {
  const t = Buffer.from(type); const l = Buffer.alloc(4); l.writeUInt32BE(data.length);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]);
};
function png(taille, pixel) {
  const brut = Buffer.alloc((taille * 4 + 1) * taille);
  for (let y = 0; y < taille; y++) {
    brut[y * (taille * 4 + 1)] = 0;
    for (let x = 0; x < taille; x++) brut.set(pixel(x + 0.5, y + 0.5), y * (taille * 4 + 1) + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(taille, 0); ihdr.writeUInt32BE(taille, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloc('IHDR', ihdr), bloc('IDAT', deflateSync(brut)), bloc('IEND', Buffer.alloc(0))]);
}

// « M » en coordonnées 0..1 : deux jambages et deux diagonales qui se rejoignent au centre.
const segments = [[0.3, 0.7, 0.3, 0.32], [0.3, 0.32, 0.5, 0.55], [0.5, 0.55, 0.7, 0.32], [0.7, 0.32, 0.7, 0.7]];
const distSeg = (px, py, [ax, ay, bx, by]) => {
  const dx = bx - ax, dy = by - ay; const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
function icone(taille, { arrondi, echelle = 1, transparent = true, monochrome = false }) {
  const r = arrondi * taille; const ep = 0.055 * echelle;
  return png(taille, (x, y) => {
    // fond arrondi (anticrénelé)
    const qx = Math.max(Math.abs(x - taille / 2) - (taille / 2 - r), 0), qy = Math.max(Math.abs(y - taille / 2) - (taille / 2 - r), 0);
    const dFond = Math.hypot(qx, qy) - r;
    const aFond = transparent ? Math.max(0, Math.min(1, 0.5 - dFond)) : 1;
    const ux = 0.5 + (x / taille - 0.5) / echelle, uy = 0.5 + (y / taille - 0.5) / echelle;
    const d = Math.min(...segments.map((s) => distSeg(ux, uy, s))) * echelle * taille;
    const aM = Math.max(0, Math.min(1, ep * taille - d + 0.5));
    if (monochrome) return [255, 255, 255, Math.round(aM * 255)];
    const c = FOND.map((v) => Math.round(v * (1 - aM) + 255 * aM));
    return [...c, Math.round(aFond * 255)];
  });
}

writeFileSync(new URL('icone-192.png', SORTIE), icone(192, { arrondi: 0.22 }));
writeFileSync(new URL('icone-512.png', SORTIE), icone(512, { arrondi: 0.22 }));
// Masquable : Android découpe lui-même la forme, le motif reste dans la zone sûre (80 %).
writeFileSync(new URL('icone-512-masquable.png', SORTIE), icone(512, { arrondi: 0, echelle: 0.8, transparent: false }));
// iPhone : fond plein, iOS arrondit lui-même.
writeFileSync(new URL('apple-touch-icon.png', SORTIE), icone(180, { arrondi: 0, transparent: false }));
// Badge de notification Android : silhouette blanche sur fond transparent.
writeFileSync(new URL('badge-96.png', SORTIE), icone(96, { arrondi: 0, echelle: 1.25, monochrome: true }));
console.log('Icônes générées dans apps/app/public/icones');
