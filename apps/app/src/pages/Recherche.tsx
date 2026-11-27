import { useEffect, useMemo, useState } from 'react';
import { useLieux } from '../lieux';
import { Icone } from '../Icone';
import { cheminBoutique, naviguer } from '../navigation';
import { useSession } from '../session';
import { messageErreur, supabase } from '../supabase';

// Recherche d'un produit dans TOUTES les boutiques et TOUS les magasins :
// utile quand il manque dans la sienne. On voit où il est disponible et en quelle quantité.

interface Dispo {
  produit_id: string; produit: string; marque: string | null; code_barres: string | null; categorie: string;
  lieu_id: string; lieu: string; magasin: boolean; quantite: number;
}

export function Recherche({ boutique }: { boutique?: string }) {
  const { affectations } = useSession();
  const [q, setQ] = useState('');
  const [resultats, setResultats] = useState<Dispo[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [detail, setDetail] = useState<Dispo[] | null>(null);

  // On attend que la saisie se pose (300 ms) avant d'interroger la base.
  useEffect(() => {
    const texte = q.trim();
    if (texte.length < 2) { setResultats(null); return; }
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('disponibilites', { p_recherche: texte });
      if (error) setErreur(messageErreur(error)); else setErreur('');
      setResultats((data as Dispo[]) ?? []);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const miens = useMemo(() => new Set([boutique, ...affectations.map((a) => a.boutique_id)].filter(Boolean)), [boutique, affectations]);
  const parProduit = useMemo(() => {
    const m = new Map<string, Dispo[]>();
    for (const r of resultats ?? []) m.set(r.produit_id, [...(m.get(r.produit_id) ?? []), r]);
    return [...m.values()];
  }, [resultats]);

  return (
    <div className="pile">
      <p className="discret">Cherchez un produit absent de votre boutique : vous voyez dans quelles boutiques et quels magasins il est disponible.</p>
      <label className="champ champ-recherche champ-recherche-grand">
        <span className="sr">Rechercher un produit</span>
        <Icone nom="recherche" taille={20} />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, marque, variante ou code-barres…" inputMode="search" />
      </label>
      {erreur && <p className="alerte alerte-erreur" role="alert">{erreur}</p>}
      {q.trim().length > 0 && q.trim().length < 2 && <p className="discret petit">Tapez au moins 2 caractères.</p>}
      {resultats && !parProduit.length && <div className="vide"><p>Aucun lieu n’a ce produit en stock.</p><p className="discret">Vérifiez l’orthographe, ou demandez à la direction de le commander.</p></div>}

      <div className="pile-serree">
        {parProduit.map((lignes) => {
          const p = lignes[0];
          const total = lignes.reduce((s, l) => s + l.quantite, 0);
          return (
            <article key={p.produit_id} className="carte resultat-produit">
              <div className="resultat-tete resultat-cliquable" role="button" tabIndex={0} onClick={() => setDetail(lignes)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetail(lignes); } }}>
                <div className="pile-serree" style={{ gap: 2, minWidth: 0 }}>
                  <strong>{p.produit}</strong>
                  <span className="discret petit">{[p.marque, p.categorie, p.code_barres].filter(Boolean).join(' · ')}</span>
                </div>
                <span className="etat etat-ouvert">{total} disponible{total > 1 ? 's' : ''}</span>
              </div>
              <ul className="lieux-dispo">
                {lignes.map((l) => (
                  <li key={l.lieu_id}>
                    <button className={'lieu-dispo' + (miens.has(l.lieu_id) ? ' lieu-dispo-mien' : '')} onClick={() => setDetail(lignes)}>
                      <Icone nom={l.magasin ? 'stock' : 'boutiques'} taille={18} />
                      <span className="lieu-dispo-nom">{l.lieu}{l.magasin ? ' (magasin)' : ''}{miens.has(l.lieu_id) ? ' · chez vous' : ''}</span>
                      <strong>{l.quantite}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
      {detail && <DetailProduit lignes={detail} boutique={boutique} miens={miens} fermer={() => setDetail(null)} />}
    </div>
  );
}

/** Tous les détails d'un produit trouvé : sa fiche, et où il est disponible. */
function DetailProduit({ lignes, boutique, miens, fermer }: { lignes: Dispo[]; boutique?: string; miens: Set<string | undefined>; fermer: () => void }) {
  const lieux = useLieux();
  const p = lignes[0];
  const [fiche, setFiche] = useState<{ prix_vente: number; variante: string | null } | null>(null);
  useEffect(() => {
    void supabase.from('produits').select('prix_vente, variante').eq('id', p.produit_id).maybeSingle().then(({ data }) => setFiche(data as typeof fiche));
  }, [p.produit_id]);
  const total = lignes.reduce((t, l) => t + l.quantite, 0);
  // On ouvre le stock d'un lieu seulement si on y a accès ; sinon on peut demander un transfert vers sa boutique.
  const accessible = (id: string) => !!lieux?.some((l) => l.id === id);
  return (
    <div className="voile" onClick={fermer}>
      <div className="feuille fiche-produit" role="dialog" aria-label={'Détail de ' + p.produit} onClick={(e) => e.stopPropagation()}>
        <div className="chat-liste-tete">
          <div className="pile-serree" style={{ gap: 2, minWidth: 0 }}>
            <strong className="fiche-titre">{p.produit}</strong>
            <span className="discret petit">{[p.marque, p.categorie].filter(Boolean).join(' · ')}</span>
          </div>
          <button className="bouton-icone" aria-label="Fermer" title="Fermer" onClick={fermer}><Icone nom="fermer" taille={20} /></button>
        </div>
        <dl className="fiche-grille">
          <div><dt>Disponible au total</dt><dd>{total}</dd></div>
          <div><dt>Nombre de lieux</dt><dd>{lignes.length}</dd></div>
          <div><dt>Prix de vente</dt><dd>{fiche ? new Intl.NumberFormat('fr-FR').format(fiche.prix_vente) + ' F' : '…'}</dd></div>
          <div><dt>Code-barres</dt><dd>{p.code_barres ?? '·'}</dd></div>
        </dl>
        <h3 className="graphe-titre">Où le trouver</h3>
        <ul className="liste">
          {lignes.map((l) => (
            <li key={l.lieu_id} className="ligne">
              <span className="carte-icone"><Icone nom={l.magasin ? 'entrepot' : 'boutiques'} /></span>
              <div className="ligne-principal">
                <span className="ligne-titre">{l.lieu}{miens.has(l.lieu_id) ? ' · chez vous' : ''}</span>
                <span className="discret petit">{l.magasin ? 'Magasin' : 'Boutique'} · {l.quantite} disponible{l.quantite > 1 ? 's' : ''}</span>
              </div>
              {accessible(l.lieu_id) ? (
                <button className="bouton-icone bouton-icone-action" title={'Voir le stock de ' + l.lieu} aria-label={'Voir le stock de ' + l.lieu}
                  onClick={() => naviguer(cheminBoutique(l.lieu_id, '/stock'))}><Icone nom="stock" taille={18} /></button>
              ) : boutique && l.lieu_id !== boutique ? (
                <button className="bouton-icone bouton-icone-action" title={'Demander à ' + l.lieu} aria-label={'Demander à ' + l.lieu}
                  onClick={() => naviguer(cheminBoutique(boutique, '/transferts'))}><Icone nom="transferts" taille={18} /></button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
