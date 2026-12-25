import { useCallback, useEffect, useMemo, useState } from 'react';
import { confirmer } from '../Confirmation';
import { cleProduit, groupesDoublons } from '../doublons';
import { Icone } from '../Icone';
import { messageErreur, supabase } from '../supabase';
import { toutLire } from '../lectureEntiere';

// Paramètres › Doublons : le même article enregistré sous deux noms. On choisit la fiche à garder ; la fusion
// (côté base, fusionner_produits) y reporte stock, ventes, arrivages, transferts… puis archive le doublon.

interface P { id: string; nom: string; variante: string | null; marque: string | null; code_barres: string | null; prix_vente: number; categorie: string; stock: number }

const IGNORES = 'maxi-doublons-ignores';
const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(n);
const nomComplet = (p: P) => [p.nom, p.variante].filter(Boolean).join(' ');
const lireIgnores = (): string[] => { try { return JSON.parse(localStorage.getItem(IGNORES) ?? '[]') as string[]; } catch { return []; } };

export function FusionDoublons() {
  const [produits, setProduits] = useState<P[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [garder, setGarder] = useState<Record<string, string>>({});
  const [ignores, setIgnores] = useState<string[]>(lireIgnores);
  const [manuel, setManuel] = useState<{ a: P | null; b: P | null }>({ a: null, b: null });

  const charger = useCallback(async () => {
    const [p, s, c] = await Promise.all([
      toutLire((de, a) => supabase.from('produits').select('id, nom, variante, marque, code_barres, prix_vente, categorie_id').eq('actif', true).order('nom').order('id').range(de, a)),
      toutLire((de, a) => supabase.from('stocks').select('produit_id, quantite').order('boutique_id').order('produit_id').range(de, a)),
      supabase.from('categories').select('id, nom'),
    ]);
    const e = p.error ?? s.error;
    if (e) setErreur(messageErreur(e));
    const stock = new Map<string, number>();
    for (const x of (s.data ?? []) as { produit_id: string; quantite: number }[]) stock.set(x.produit_id, (stock.get(x.produit_id) ?? 0) + x.quantite);
    const cats = new Map(((c.data ?? []) as { id: string; nom: string }[]).map((x) => [x.id, x.nom]));
    setProduits(((p.data ?? []) as (Omit<P, 'categorie' | 'stock'> & { categorie_id: string })[]).map((x) => ({
      ...x, categorie: cats.get(x.categorie_id) ?? '', stock: stock.get(x.id) ?? 0,
    })));
  }, []);
  useEffect(() => { void charger(); }, [charger]);

  const groupes = useMemo(() => (produits ? groupesDoublons(produits) : []), [produits]);
  const cleGroupe = (g: P[]) => g.map((p) => p.id).sort().join('|');
  const visibles = groupes.filter((g) => !ignores.includes(cleGroupe(g)));
  // Fiche proposée par défaut : celle qui a un vrai code-barres, puis le plus de stock.
  const parDefaut = (g: P[]) => [...g].sort((a, b) => Number(!!b.code_barres && !b.code_barres.startsWith('20')) - Number(!!a.code_barres && !a.code_barres.startsWith('20')) || b.stock - a.stock)[0].id;

  async function fusionner(garde: P, doublons: P[]) {
    const ok = await confirmer(
      `Garder « ${nomComplet(garde)} » et y fusionner ${doublons.map((d) => `« ${nomComplet(d)} »`).join(', ')} ?\n\n`
      + 'Le stock de chaque boutique est additionné ; ventes, arrivages, transferts, pertes et prix passent sur la fiche gardée. '
      + 'Les autres fiches sont archivées. Cette opération ne se défait pas.',
      { titre: 'Fusionner des doublons', bouton: 'Oui, fusionner' });
    if (!ok) return;
    setEnCours(true); setErreur(''); setMessage('');
    for (const d of doublons) {
      const { error } = await supabase.rpc('fusionner_produits', { p_garder: garde.id, p_doublon: d.id });
      if (error) { setEnCours(false); setErreur(`${nomComplet(d)} : ${messageErreur(error)}`); await charger(); return; }
    }
    setEnCours(false);
    setMessage(`${doublons.length} fiche${doublons.length > 1 ? 's' : ''} fusionnée${doublons.length > 1 ? 's' : ''} dans « ${nomComplet(garde)} ».`);
    setManuel({ a: null, b: null });
    await charger();
  }
  function ignorer(g: P[]) {
    const l = [...ignores, cleGroupe(g)];
    setIgnores(l);
    try { localStorage.setItem(IGNORES, JSON.stringify(l)); } catch { /* stockage refusé */ }
  }

  if (!produits) return <p className="discret" aria-busy="true">Chargement du catalogue…</p>;
  return (
    <section className="pile-serree">
      <h2 className="titre-section">Produits en double</h2>
      <p className="discret petit">Le même article enregistré sous deux noms ? Choisissez la fiche à garder, puis fusionnez : le stock de chaque boutique est
        additionné et tout l’historique (ventes, arrivages, transferts, pertes, prix) passe sur la fiche gardée. Les doublons sont archivés.</p>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {message && <p className="alerte alerte-succes" role="status">{message}</p>}

      <div className="carte pile-serree">
        <h3>Fusionner deux produits au choix</h3>
        <div className="doublons-manuel">
          <ChoixProduit libelle="Fiche à garder" produits={produits} valeur={manuel.a} sauf={manuel.b?.id} choisir={(p) => setManuel((m) => ({ ...m, a: p }))} />
          <Icone nom="fleche" taille={20} />
          <ChoixProduit libelle="Doublon à fusionner dedans" produits={produits} valeur={manuel.b} sauf={manuel.a?.id} choisir={(p) => setManuel((m) => ({ ...m, b: p }))} />
        </div>
        <button type="button" className="bouton bouton-principal" style={{ justifySelf: 'start' }} disabled={!manuel.a || !manuel.b || enCours}
          onClick={() => manuel.a && manuel.b && void fusionner(manuel.a, [manuel.b])}>Fusionner</button>
      </div>

      <h3 className="titre-section" style={{ fontSize: '1.05rem' }}>Doublons probables : {visibles.length}</h3>
      {!visibles.length && <div className="vide"><p>Aucun doublon probable détecté. Utilisez la fusion au choix ci-dessus pour des noms très différents.</p></div>}
      {visibles.map((g) => {
        const k = cleGroupe(g);
        const choisi = garder[k] ?? parDefaut(g);
        const garde = g.find((p) => p.id === choisi)!;
        return (
          <div key={k} className="carte pile-serree groupe-doublons">
            <ul className="liste-doublons" role="radiogroup" aria-label="Fiche à garder">
              {g.map((p) => (
                <li key={p.id}>
                  <label className={'doublon-fiche' + (p.id === choisi ? ' doublon-garde' : '')}>
                    <input type="radio" name={k} checked={p.id === choisi} onChange={() => setGarder((x) => ({ ...x, [k]: p.id }))} />
                    <span className="doublon-texte">
                      <strong>{nomComplet(p)}</strong>
                      <small className="discret">{[p.marque, p.categorie, p.code_barres ? `code ${p.code_barres}` : 'sans code', `${fcfa(p.prix_vente)} F`].filter(Boolean).join(' · ')}</small>
                    </span>
                    <span className="doublon-stock">{p.stock} <small>en stock</small></span>
                    {p.id === choisi && <span className="puce">À garder</span>}
                  </label>
                </li>
              ))}
            </ul>
            <div className="rangee-actions">
              <button type="button" className="bouton bouton-principal" disabled={enCours} onClick={() => void fusionner(garde, g.filter((p) => p.id !== choisi))}>
                Fusionner dans « {nomComplet(garde)} »</button>
              <button type="button" className="bouton" onClick={() => ignorer(g)}>Ce ne sont pas des doublons</button>
            </div>
          </div>
        );
      })}
      {ignores.length > 0 && <button type="button" className="bouton-texte" style={{ justifySelf: 'start' }}
        onClick={() => { setIgnores([]); try { localStorage.removeItem(IGNORES); } catch { /* idem */ } }}>Revoir les {ignores.length} groupe(s) écarté(s)</button>}
    </section>
  );
}

function ChoixProduit({ libelle, produits, valeur, sauf, choisir }: { libelle: string; produits: P[]; valeur: P | null; sauf?: string; choisir: (p: P | null) => void }) {
  const [q, setQ] = useState('');
  const t = cleProduit(q);
  const resultats = t.length < 2 ? [] : produits.filter((p) => p.id !== sauf && (cleProduit(p.nom, p.variante).includes(t) || p.code_barres?.includes(q.trim()))).slice(0, 8);
  if (valeur) return (
    <div className="doublon-choisi">
      <span className="discret petit">{libelle}</span>
      <strong>{nomComplet(valeur)}</strong>
      <small className="discret">{valeur.stock} en stock · {fcfa(valeur.prix_vente)} F</small>
      <button type="button" className="bouton-texte" onClick={() => choisir(null)}>Changer</button>
    </div>
  );
  return (
    <label className="champ doublon-recherche">
      <span>{libelle}</span>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou code-barres" />
      {resultats.length > 0 && (
        <ul className="liste-simple doublon-resultats">
          {resultats.map((p) => <li key={p.id}><button type="button" className="ligne-cloture-corps" onClick={() => { choisir(p); setQ(''); }}>
            <span>{nomComplet(p)} <span className="discret">· {p.stock} en stock</span></span></button></li>)}
        </ul>
      )}
    </label>
  );
}
