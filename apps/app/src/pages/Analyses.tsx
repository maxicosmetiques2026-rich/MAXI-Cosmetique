import { useEffect, useMemo, useState } from 'react';
import type { Lieu } from '../lieux';
import { useLieux } from '../lieux';
import { FiltrePeriode, joursDe, periodeMois, type Periode } from '../Periode';
import { supabase } from '../supabase';
import { toutLire } from '../lectureEntiere';

// Analyses : l'avancée d'une boutique (ou de tout le groupe) en graphiques.
// Données réelles uniquement, filtrées par jour, mois ou plage.
// Une seule couleur pour une seule série (or) ; deux couleurs validées (or et bleu,
// clair et sombre) pour la répartition des paiements, toujours libellées.

interface Vente { id: string; boutique_id: string; total: number; montant_especes: number; montant_mobile: number; realisee_le: string }
const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n));
const court = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.0', '')} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(Math.round(n));
const cle = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function Analyses({ lieu }: { lieu?: Lieu }) {
  const lieux = useLieux();
  const [periode, setPeriode] = useState<Periode>(() => periodeMois());
  const [ventes, setVentes] = useState<Vente[] | null>(null);
  const [avant, setAvant] = useState<number | null>(null);
  const [top, setTop] = useState<{ nom: string; quantite: number; montant: number }[]>([]);
  const [stock, setStock] = useState<{ valeur: number; produits: number } | null>(null);

  useEffect(() => {
    let vivant = true;
    setVentes(null);
    (async () => {
      const duree = periode.fin.getTime() - periode.debut.getTime();
      const debutAvant = new Date(periode.debut.getTime() - duree);
      let q = supabase.from('ventes').select('id, boutique_id, total, montant_especes, montant_mobile, realisee_le')
        .eq('statut', 'validee').gte('realisee_le', periode.debut.toISOString()).lt('realisee_le', periode.fin.toISOString()).limit(10000);
      let qAvant = supabase.from('ventes').select('total').eq('statut', 'validee')
        .gte('realisee_le', debutAvant.toISOString()).lt('realisee_le', periode.debut.toISOString()).limit(10000);
      const qStock = toutLire((de, a) => {
        const s = supabase.from('stocks').select('quantite, produit:produits(prix_vente)').gt('quantite', 0);
        return (lieu ? s.eq('boutique_id', lieu.id) : s).order('boutique_id').order('produit_id').range(de, a);
      });
      if (lieu) { q = q.eq('boutique_id', lieu.id); qAvant = qAvant.eq('boutique_id', lieu.id); }
      const [v, a, s] = await Promise.all([q, qAvant, qStock]);
      if (!vivant) return;
      const liste = (v.data as Vente[]) ?? [];
      setVentes(liste);
      setAvant(((a.data ?? []) as { total: number }[]).reduce((t, x) => t + x.total, 0));
      const lignesStock = (s.data ?? []) as unknown as { quantite: number; produit: { prix_vente: number } | null }[];
      setStock({ valeur: lignesStock.reduce((t, x) => t + x.quantite * (x.produit?.prix_vente ?? 0), 0), produits: lignesStock.length });
      // Produits les plus vendus : on lit les lignes des ventes de la période (par paquets).
      const ids = liste.map((x) => x.id);
      const cumul = new Map<string, { nom: string; quantite: number; montant: number }>();
      for (let i = 0; i < ids.length && i < 3000; i += 300) {
        const l = await supabase.from('lignes_vente').select('quantite, prix_unitaire, produit_id, produit:produits(nom, variante)').in('vente_id', ids.slice(i, i + 300));
        for (const x of (l.data ?? []) as unknown as { quantite: number; prix_unitaire: number; produit_id: string; produit: { nom: string; variante: string | null } | null }[]) {
          const c = cumul.get(x.produit_id) ?? { nom: [x.produit?.nom, x.produit?.variante].filter(Boolean).join(' '), quantite: 0, montant: 0 };
          c.quantite += x.quantite; c.montant += x.quantite * x.prix_unitaire; cumul.set(x.produit_id, c);
        }
      }
      if (vivant) setTop([...cumul.values()].sort((x, y) => y.quantite - x.quantite).slice(0, 7));
    })();
    return () => { vivant = false; };
  }, [periode, lieu]);

  const calc = useMemo(() => {
    if (!ventes) return null;
    const ca = ventes.reduce((s, v) => s + v.total, 0);
    const jours = joursDe(periode).map((d) => ({ date: d, total: 0, nb: 0 }));
    for (const v of ventes) { const j = jours.find((x) => cle(x.date) === cle(new Date(v.realisee_le))); if (j) { j.total += v.total; j.nb++; } }
    const parBoutique = new Map<string, number>();
    for (const v of ventes) parBoutique.set(v.boutique_id, (parBoutique.get(v.boutique_id) ?? 0) + v.total);
    return {
      ca, nb: ventes.length, panier: ventes.length ? ca / ventes.length : 0, jours,
      especes: ventes.reduce((s, v) => s + v.montant_especes, 0), mobile: ventes.reduce((s, v) => s + v.montant_mobile, 0),
      boutiques: [...parBoutique.entries()].map(([id, total]) => ({ nom: lieux?.find((l) => l.id === id)?.nom ?? 'Boutique', total })).sort((a, b) => b.total - a.total),
    };
  }, [ventes, periode, lieux]);
  const evolution = calc && avant !== null && avant > 0 ? ((calc.ca - avant) / avant) * 100 : null;

  return (
    <div className="pile">
      <FiltrePeriode valeur={periode} onChange={setPeriode} />
      {!calc && <p className="discret" aria-busy="true">Calcul des analyses…</p>}
      {calc && (
        <>
          <section className="kpis" aria-label="Chiffres clés">
            <div className="kpi kpi-fort">
              <span className="kpi-titre">Chiffre d’affaires · {periode.libelle}</span>
              <span className="kpi-valeur">{fcfa(calc.ca)} F</span>
              {evolution !== null && (
                <span className={'kpi-evolution ' + (evolution >= 0 ? 'hausse' : 'baisse')}>
                  {evolution >= 0 ? '▲' : '▼'} {Math.abs(evolution).toFixed(0)} % par rapport à la période précédente
                </span>
              )}
            </div>
            <div className="kpi"><span className="kpi-titre">Ventes</span><span className="kpi-valeur">{calc.nb}</span></div>
            <div className="kpi"><span className="kpi-titre">Panier moyen</span><span className="kpi-valeur">{fcfa(calc.panier)} F</span></div>
            {stock && <div className="kpi"><span className="kpi-titre">Valeur du stock</span><span className="kpi-valeur">{fcfa(stock.valeur)} F</span></div>}
            {stock && <div className="kpi"><span className="kpi-titre">Produits en stock</span><span className="kpi-valeur">{stock.produits}</span></div>}
          </section>

          <section className="carte graphe" aria-label="Chiffre d’affaires jour par jour">
            <h3 className="graphe-titre">Chiffre d’affaires jour par jour</h3>
            {calc.ca === 0 ? <p className="discret petit">Pas encore de vente sur cette période : la courbe apparaîtra avec les premières ventes.</p>
              : <Courbe points={calc.jours} />}
            <details className="vue-tableau">
              <summary>Voir les données en tableau</summary>
              <table><thead><tr><th>Jour</th><th>Ventes</th><th>Chiffre d’affaires</th></tr></thead>
                <tbody>{calc.jours.map((j) => <tr key={cle(j.date)}><td>{j.date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</td><td>{j.nb}</td><td>{fcfa(j.total)} F</td></tr>)}</tbody>
              </table>
            </details>
          </section>

          {!lieu && calc.boutiques.length > 0 && (
            <section className="carte graphe" aria-label="Chiffre d’affaires par boutique">
              <h3 className="graphe-titre">Chiffre d’affaires par boutique</h3>
              <Barres lignes={calc.boutiques.map((b) => ({ nom: b.nom, valeur: b.total, texte: `${fcfa(b.total)} F` }))} />
            </section>
          )}

          <section className="carte graphe" aria-label="Produits les plus vendus">
            <h3 className="graphe-titre">Produits les plus vendus</h3>
            {top.length ? <Barres lignes={top.map((t) => ({ nom: t.nom, valeur: t.quantite, texte: `${t.quantite} vendu${t.quantite > 1 ? 's' : ''} · ${fcfa(t.montant)} F` }))} />
              : <p className="discret petit">Aucun produit vendu sur cette période.</p>}
          </section>

          <section className="carte graphe" aria-label="Paiements">
            <h3 className="graphe-titre">Paiements</h3>
            {calc.ca > 0 ? <Repartition especes={calc.especes} mobile={calc.mobile} /> : <p className="discret petit">Aucun paiement sur cette période.</p>}
          </section>
        </>
      )}
    </div>
  );
}

/** Courbe du chiffre d'affaires, avec un repère et une bulle au survol (ou au toucher). */
export function Courbe({ points }: { points: { date: Date; total: number; nb: number }[] }) {
  const [survol, setSurvol] = useState<number | null>(null);
  const L = 640, H = 220, g = 44, d = 12, h = 14, b = 28;
  const max = Math.max(1, ...points.map((p) => p.total));
  const x = (i: number) => g + (points.length === 1 ? (L - g - d) / 2 : (i * (L - g - d)) / (points.length - 1));
  const y = (v: number) => h + (1 - v / max) * (H - h - b);
  const trace = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join(' ');
  const aire = `${trace} L${x(points.length - 1).toFixed(1)},${H - b} L${x(0).toFixed(1)},${H - b} Z`;
  const graduations = [0, 0.5, 1].map((t) => t * max);
  const pas = Math.max(1, Math.ceil(points.length / 7));
  const choisir = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect(), px = ((clientX - r.left) / r.width) * L;
    let meilleur = 0; points.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(meilleur) - px)) meilleur = i; });
    setSurvol(meilleur);
  };
  const s = survol !== null ? points[survol] : null;
  return (
    <div className="courbe">
      <svg viewBox={`0 0 ${L} ${H}`} role="img" aria-label="Courbe du chiffre d’affaires par jour"
        onPointerMove={(e) => choisir(e.clientX, e.currentTarget)} onPointerDown={(e) => choisir(e.clientX, e.currentTarget)} onPointerLeave={() => setSurvol(null)}>
        {graduations.map((v) => (
          <g key={v}><line x1={g} x2={L - d} y1={y(v)} y2={y(v)} className="grille" /><text x={g - 6} y={y(v) + 4} className="axe" textAnchor="end">{court(v)}</text></g>
        ))}
        {points.map((p, i) => i % pas === 0 && (
          <text key={i} x={x(i)} y={H - 8} className="axe" textAnchor="middle">{points.length <= 7 ? p.date.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '') : p.date.getDate()}</text>
        ))}
        <path d={aire} className="courbe-aire" />
        <path d={trace} className="courbe-ligne" />
        {s && survol !== null && (
          <g><line x1={x(survol)} x2={x(survol)} y1={h} y2={H - b} className="repere" /><circle cx={x(survol)} cy={y(s.total)} r={5} className="point-courbe" /></g>
        )}
      </svg>
      {s && survol !== null && (
        <div className="bulle-graphe" style={{ left: `${(x(survol) / L) * 100}%` }}>
          <strong>{s.date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</strong>
          <span>{fcfa(s.total)} F · {s.nb} vente{s.nb > 1 ? 's' : ''}</span>
        </div>
      )}
    </div>
  );
}

/** Barres horizontales libellées (une seule série : une seule couleur). */
export function Barres({ lignes }: { lignes: { nom: string; valeur: number; texte: string }[] }) {
  const max = Math.max(1, ...lignes.map((l) => l.valeur));
  return (
    <ul className="barres-h">
      {lignes.map((l) => (
        <li key={l.nom} title={`${l.nom} : ${l.texte}`}>
          <span className="barres-h-nom">{l.nom}</span>
          <span className="barres-h-piste"><span className="barres-h-barre" style={{ width: `${Math.max(2, (l.valeur / max) * 100)}%` }} /></span>
          <span className="barres-h-valeur">{l.texte}</span>
        </li>
      ))}
    </ul>
  );
}

/** Espèces / Mobile Money : une barre partagée, chaque part libellée (jamais la couleur seule). */
export function Repartition({ especes, mobile }: { especes: number; mobile: number }) {
  const total = Math.max(1, especes + mobile);
  const pe = Math.round((especes / total) * 100), pm = 100 - pe;
  return (
    <div className="repartition">
      <div className="repartition-barre" role="img" aria-label={`Espèces ${pe} %, Mobile Money ${pm} %`}>
        {especes > 0 && <span className="part-especes" style={{ width: `${pe}%` }} />}
        {mobile > 0 && <span className="part-mobile" style={{ width: `${pm}%` }} />}
      </div>
      <ul className="legende">
        <li><span className="pastille-legende part-especes" /> Espèces · {pe} % · {fcfa(especes)} F</li>
        <li><span className="pastille-legende part-mobile" /> Mobile Money · {pm} % · {fcfa(mobile)} F</li>
      </ul>
    </div>
  );
}
