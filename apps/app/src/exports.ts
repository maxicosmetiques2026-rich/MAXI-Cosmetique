import { pdfTexte, telecharger, type LignePdf } from './pdf';

// Exports d'un tableau (en-têtes + lignes) en CSV, Excel (format XML lu par Excel
// et LibreOffice) et PDF, sans bibliothèque.

export interface Colonne { cle: string; titre: string; nombre?: boolean }
export type Ligne = Record<string, unknown>;

const texte = (v: unknown) => (v == null ? '' : typeof v === 'number' ? String(v) : String(v));

export function exporterCsv(nom: string, colonnes: Colonne[], lignes: Ligne[]) {
  const cellule = (v: unknown) => { const t = texte(v).replace(/"/g, '""'); return /[;"\n]/.test(t) ? `"${t}"` : t; };
  const corps = [colonnes.map((c) => cellule(c.titre)).join(';'), ...lignes.map((l) => colonnes.map((c) => cellule(l[c.cle])).join(';'))].join('\r\n');
  // Séparateur « ; » et marque UTF-8 : Excel en français ouvre le fichier directement.
  telecharger(new Blob(['﻿' + corps], { type: 'text/csv;charset=utf-8' }), `${nom}.csv`);
}

export function exporterExcel(nom: string, titre: string, colonnes: Colonne[], lignes: Ligne[]) {
  const echap = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const cellule = (c: Colonne, v: unknown) => (c.nombre && v != null && v !== '' && !Number.isNaN(Number(v))
    ? `<Cell><Data ss:Type="Number">${Number(v)}</Data></Cell>` : `<Cell><Data ss:Type="String">${echap(texte(v))}</Data></Cell>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="t"><Font ss:Bold="1"/><Interior ss:Color="#F6E3D0" ss:Pattern="Solid"/></Style></Styles>
<Worksheet ss:Name="${echap(titre.slice(0, 30))}"><Table>
<Row>${colonnes.map((c) => `<Cell ss:StyleID="t"><Data ss:Type="String">${echap(c.titre)}</Data></Cell>`).join('')}</Row>
${lignes.map((l) => `<Row>${colonnes.map((c) => cellule(c, l[c.cle])).join('')}</Row>`).join('\n')}
</Table></Worksheet></Workbook>`;
  telecharger(new Blob([xml], { type: 'application/vnd.ms-excel' }), `${nom}.xls`);
}

const fmt = (v: unknown, nombre?: boolean) => (nombre && v != null && v !== '' ? new Intl.NumberFormat('fr-FR').format(Number(v)).replace(/ | /g, ' ') : texte(v));

export function exporterPdf(nom: string, titre: string, sousTitre: string, colonnes: Colonne[], lignes: Ligne[], totaux?: Ligne) {
  // Largeur de chaque colonne : selon le contenu, dans une page de 110 caractères au plus.
  const larg = colonnes.map((c) => Math.min(c.nombre ? 14 : 28, Math.max(c.titre.length, ...lignes.slice(0, 200).map((l) => fmt(l[c.cle], c.nombre).length), 3)));
  const total = larg.reduce((s, x) => s + x + 1, 0);
  const cases = (vals: string[]) => vals.map((v, i) => (colonnes[i].nombre ? v.slice(0, larg[i]).padStart(larg[i]) : v.slice(0, larg[i]).padEnd(larg[i]))).join(' ');
  const out: LignePdf[] = [
    { t: titre.toUpperCase(), gras: true, centre: true }, { t: sousTitre, centre: true }, { t: '' },
    { t: cases(colonnes.map((c) => c.titre)), gras: true }, { t: '-'.repeat(total) },
    ...lignes.map((l) => ({ t: cases(colonnes.map((c) => fmt(l[c.cle], c.nombre))) })),
  ];
  if (totaux) out.push({ t: '-'.repeat(total) }, { t: cases(colonnes.map((c) => fmt(totaux[c.cle], c.nombre))), gras: true });
  out.push({ t: '' }, { t: `Édité le ${new Date().toLocaleString('fr-FR')} · MAXI Cosmétique` });
  telecharger(pdfTexte(out, Math.max(total, 60)), `${nom}.pdf`);
}
