import { useEffect, useMemo, useState } from 'react';
import { api, fcfa, lienWhatsapp, PAIEMENTS, STATUTS, type LigneVerifiee, type OptionsCommande, type SuiviCommande } from '../api';
import { Dispo } from '../CarteProduit';
import { useInfos } from '../Coquille';
import { Icone } from '../Icone';
import { panier, usePanier } from '../panier';
import { Lien, naviguer, useAdresse, useTitre } from '../routeur';
import { Visuel } from '../Visuel';
import { FilAriane, Vide } from './Communs';

// ---- Panier --------------------------------------------------------------------
export function Panier() {
  useTitre('Mon panier');
  const { lignes, total } = usePanier();
  const [verif, setVerif] = useState<LigneVerifiee[] | null>(null);
  const [erreur, setErreur] = useState('');
  const cle = lignes.map((l) => l.id + ':' + l.quantite).join(',');
  // Le serveur relit le panier : prix du moment et stock disponible.
  useEffect(() => {
    if (!lignes.length) { setVerif([]); return; }
    api.verifierPanier(lignes.map((l) => ({ id: l.id, quantite: l.quantite }))).then((v) => {
      setVerif(v); setErreur('');
      // Les prix changés sont mis à jour dans le panier.
      if (v.some((x) => x.trouve && lignes.find((l) => l.id === x.id)?.prix !== x.prix)) {
        panier.remplacer(lignes.map((l) => { const x = v.find((y) => y.id === l.id); return x?.trouve ? { ...l, prix: x.prix, nom: x.nom, variante: x.variante, photo: x.photo } : l; }));
      }
    }).catch((e: Error) => setErreur(e.message));
  }, [cle]); // eslint-disable-line react-hooks/exhaustive-deps
  const probleme = (id: string) => { const x = verif?.find((v) => v.id === id); return !x ? null : !x.trouve || x.max === 0 ? 'indisponible' : x.max < x.quantite ? `max:${x.max}` : null; };
  const bloquant = lignes.some((l) => probleme(l.id));
  if (!lignes.length) return (
    <div className="pile-large"><FilAriane etapes={[{ libelle: 'Panier' }]} />
      <Vide titre="Votre panier est vide" texte="Ajoutez des produits pour passer commande." action={<Lien vers="/boutique" className="bouton bouton-or">Découvrir la boutique</Lien>} />
    </div>
  );
  return (
    <div className="pile-large">
      <FilAriane etapes={[{ libelle: 'Panier' }]} />
      <div className="titre-page"><h1>Mon panier</h1><span className="discret">{lignes.reduce((s, l) => s + l.quantite, 0)} article(s)</span></div>
      <div className="mise-panier">
        <div className="pile">
          {erreur && <p className="message-erreur verre" role="alert">{erreur}</p>}
          {lignes.map((l) => {
            const pb = probleme(l.id), x = verif?.find((v) => v.id === l.id);
            return (
              <article key={l.id} className={'ligne-panier verre' + (pb ? ' en-defaut' : '')}>
                <Lien vers={'/produit/' + l.id} className="ligne-panier-image"><Visuel chemin={l.photo} texte={l.nom} alt={l.nom} /></Lien>
                <div className="pile" style={{ gap: 4 }}>
                  <Lien vers={'/produit/' + l.id} className="nom-produit">{l.nom}{l.variante && <small> · {l.variante}</small>}</Lien>
                  <span className="discret">{fcfa(l.prix)} l’unité</span>
                  {x && <Dispo d={x.disponibilite} />}
                  {pb === 'indisponible' && <span className="texte-erreur">Ce produit n’est plus disponible : retirez-le pour continuer.</span>}
                  {pb?.startsWith('max:') && <span className="texte-erreur">Il n’en reste que {pb.slice(4)}. <button type="button" className="lien-bouton" onClick={() => panier.quantite(l.id, Number(pb.slice(4)))}>Ajuster</button></span>}
                </div>
                <div className="ligne-panier-fin">
                  <div className="quantite petite" aria-label={`Quantité de ${l.nom}`}>
                    <button type="button" onClick={() => panier.quantite(l.id, l.quantite - 1)} aria-label="Moins" disabled={l.quantite <= 1}>−</button>
                    <output>{l.quantite}</output>
                    <button type="button" onClick={() => panier.quantite(l.id, l.quantite + 1)} aria-label="Plus" disabled={!!x && l.quantite >= x.max}>+</button>
                  </div>
                  <strong>{fcfa(l.prix * l.quantite)}</strong>
                  <button type="button" className="lien-bouton" onClick={() => panier.retirer(l.id)}><Icone nom="corbeille" taille={14} /> Retirer</button>
                </div>
              </article>
            );
          })}
          <Lien vers="/boutique" className="lien-fleche"><Icone nom="retour" taille={16} /> Continuer mes achats</Lien>
        </div>
        <aside className="resume verre">
          <h2>Récapitulatif</h2>
          <div className="resume-ligne"><span>Sous-total</span><strong>{fcfa(total)}</strong></div>
          <div className="resume-ligne discret"><span>Livraison</span><span>Calculée à l’étape suivante</span></div>
          <div className="resume-ligne total"><span>Total</span><strong>{fcfa(total)}</strong></div>
          <button type="button" className="bouton bouton-or" disabled={bloquant || !verif} onClick={() => naviguer('/commande')}>Valider mon panier <Icone nom="fleche" taille={18} /></button>
          {bloquant && <p className="texte-erreur">Corrigez les produits signalés pour continuer.</p>}
          <p className="discret petit"><Icone nom="bouclier" taille={14} /> Les prix et le stock sont vérifiés au moment de la commande.</p>
        </aside>
      </div>
    </div>
  );
}

// ---- Passage de commande ---------------------------------------------------------
const CLE_COORD = 'maxi-site-coordonnees';
export function PasserCommande() {
  useTitre('Commander');
  const { lignes, total } = usePanier();
  const infos = useInfos();
  const [opt, setOpt] = useState<OptionsCommande | null>(null);
  const [f, setF] = useState(() => { try { return { nom: '', telephone: '', email: '', adresse: '', ...JSON.parse(localStorage.getItem(CLE_COORD) ?? '{}') }; } catch { return { nom: '', telephone: '', email: '', adresse: '' }; } });
  const [mode, setMode] = useState<'livraison' | 'retrait'>('livraison');
  const [zone, setZone] = useState('');
  const [boutique, setBoutique] = useState('');
  const [paiement, setPaiement] = useState('');
  const [instructions, setInstructions] = useState('');
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  useEffect(() => { api.optionsCommande().then((o) => { setOpt(o); if (!o.livraison && o.retrait) setMode('retrait'); }).catch((e: Error) => setErreur(e.message)); }, []);
  const zoneChoisie = opt?.zones.find((z) => z.id === zone);
  const frais = mode === 'livraison' ? zoneChoisie?.frais ?? 0 : 0;
  const paiementsPossibles = useMemo(() => (opt?.paiements ?? []).filter((p) => (p === 'livraison' ? mode === 'livraison' : p === 'retrait' ? mode === 'retrait' : true)), [opt, mode]);
  useEffect(() => { if (!paiementsPossibles.includes(paiement)) setPaiement(paiementsPossibles[0] ?? ''); }, [paiementsPossibles]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!lignes.length) return <Vide titre="Votre panier est vide" action={<Lien vers="/boutique" className="bouton bouton-or">Découvrir la boutique</Lien>} />;
  const maj = (k: string, v: string) => setF((x: typeof f) => ({ ...x, [k]: v }));
  async function envoyer(e: React.FormEvent) {
    e.preventDefault(); setErreur('');
    if (opt && total < opt.minimum) return setErreur(`Commande minimum : ${fcfa(opt.minimum)}.`);
    setEnvoi(true);
    try { localStorage.setItem(CLE_COORD, JSON.stringify({ nom: f.nom, telephone: f.telephone, email: f.email, adresse: f.adresse })); } catch { /* */ }
    try {
      const r = await api.commander({ nom: f.nom, telephone: f.telephone, email: f.email, mode, zone, boutique, adresse: f.adresse, paiement, instructions,
        lignes: lignes.map((l) => ({ id: l.id, quantite: l.quantite })) });
      panier.vider();
      try { sessionStorage.setItem('maxi-site-derniere', JSON.stringify({ ...r, telephone: f.telephone, paiement })); } catch { /* */ }
      naviguer('/commande/confirmation');
    } catch (x) { setErreur((x as Error).message); setEnvoi(false); }
  }
  return (
    <div className="pile-large">
      <FilAriane etapes={[{ libelle: 'Panier', vers: '/panier' }, { libelle: 'Commande' }]} />
      <div className="titre-page"><h1>Finaliser ma commande</h1></div>
      <form className="mise-panier" onSubmit={envoyer}>
        <div className="pile">
          <fieldset className="bloc-formulaire verre">
            <legend>1. Vos coordonnées</legend>
            <div className="deux-colonnes">
              <label className="champ"><span>Nom et prénom *</span><input required minLength={2} maxLength={80} autoComplete="name" value={f.nom} onChange={(e) => maj('nom', e.target.value)} /></label>
              <label className="champ"><span>Téléphone *</span><input required type="tel" inputMode="tel" pattern="\+?[0-9 ]{8,20}" autoComplete="tel" placeholder="+228 90 00 00 00" value={f.telephone} onChange={(e) => maj('telephone', e.target.value)} /></label>
            </div>
            <label className="champ"><span>E-mail (facultatif)</span><input type="email" autoComplete="email" value={f.email} onChange={(e) => maj('email', e.target.value)} /></label>
          </fieldset>
          <fieldset className="bloc-formulaire verre">
            <legend>2. Réception</legend>
            {!opt ? <p className="discret">Chargement…</p> : (
              <>
                <div className="choix-cartes">
                  {opt.livraison && <label className={'choix-carte' + (mode === 'livraison' ? ' actif' : '')}><input type="radio" name="mode" checked={mode === 'livraison'} onChange={() => setMode('livraison')} /><Icone nom="livraison" taille={22} /><span><strong>Livraison</strong><small>À l’adresse de votre choix</small></span></label>}
                  {opt.retrait && <label className={'choix-carte' + (mode === 'retrait' ? ' actif' : '')}><input type="radio" name="mode" checked={mode === 'retrait'} onChange={() => setMode('retrait')} /><Icone nom="boutiques" taille={22} /><span><strong>Retrait en boutique</strong><small>Gratuit</small></span></label>}
                </div>
                {mode === 'livraison' ? (
                  <>
                    {opt.zones.length > 0 && (
                      <label className="champ"><span>Zone de livraison *</span>
                        <select required value={zone} onChange={(e) => setZone(e.target.value)}>
                          <option value="">Choisir…</option>
                          {opt.zones.map((z) => <option key={z.id} value={z.id}>{z.nom} · {z.frais ? fcfa(z.frais) : 'gratuit'}{z.delai ? ` · ${z.delai}` : ''}</option>)}
                        </select></label>
                    )}
                    <label className="champ"><span>Adresse de livraison *</span><textarea required minLength={5} maxLength={300} rows={2} autoComplete="street-address" placeholder="Quartier, rue, repère" value={f.adresse} onChange={(e) => maj('adresse', e.target.value)} /></label>
                  </>
                ) : (
                  <div className="pile" style={{ gap: 8 }}>
                    {opt.boutiques.map((b) => (
                      <label key={b.id} className={'choix-carte' + (boutique === b.id ? ' actif' : '')}>
                        <input type="radio" name="boutique" required checked={boutique === b.id} onChange={() => setBoutique(b.id)} />
                        <Icone nom="lieu" taille={20} />
                        <span><strong>{b.nom}</strong><small>{[b.adresse, b.ville].filter(Boolean).join(', ')}{b.horaires ? ` · ${b.horaires}` : ''}</small></span>
                      </label>
                    ))}
                  </div>
                )}
                <label className="champ"><span>Instructions (facultatif)</span><textarea maxLength={500} rows={2} placeholder="Heure préférée, point de repère…" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></label>
              </>
            )}
          </fieldset>
          <fieldset className="bloc-formulaire verre">
            <legend>3. Paiement</legend>
            {!paiementsPossibles.length ? <p className="discret">Aucun moyen de paiement pour ce mode de réception.</p> : (
              <div className="choix-cartes">
                {paiementsPossibles.map((p) => (
                  <label key={p} className={'choix-carte' + (paiement === p ? ' actif' : '')}>
                    <input type="radio" name="paiement" checked={paiement === p} onChange={() => setPaiement(p)} />
                    <Icone nom={p === 'carte' ? 'paie' : p === 'tmoney' || p === 'flooz' ? 'telephone' : 'argent'} taille={20} />
                    <span><strong>{PAIEMENTS[p]}</strong>{(p === 'tmoney' || p === 'flooz') && <small>Notre équipe vous envoie les instructions de paiement</small>}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        </div>
        <aside className="resume verre">
          <h2>Votre commande</h2>
          <ul className="resume-articles">{lignes.map((l) => <li key={l.id}><span>{l.quantite} × {l.nom}{l.variante ? ` · ${l.variante}` : ''}</span><span>{fcfa(l.prix * l.quantite)}</span></li>)}</ul>
          <div className="resume-ligne"><span>Sous-total</span><strong>{fcfa(total)}</strong></div>
          <div className="resume-ligne"><span>{mode === 'livraison' ? 'Livraison' : 'Retrait'}</span><span>{mode === 'retrait' ? 'Gratuit' : zoneChoisie ? (frais ? fcfa(frais) : 'Gratuit') : '—'}</span></div>
          <div className="resume-ligne total"><span>Total</span><strong>{fcfa(total + frais)}</strong></div>
          {erreur && <p className="texte-erreur" role="alert">{erreur}</p>}
          <button type="submit" className="bouton bouton-or" disabled={envoi || !paiement}>{envoi ? 'Envoi…' : 'Confirmer la commande'}</button>
          {infos?.whatsapp && <a className="bouton bouton-clair petit" target="_blank" rel="noopener" href={lienWhatsapp(infos.whatsapp, 'Bonjour, j’ai une question sur ma commande.')}><Icone nom="whatsapp" taille={16} /> Une question ?</a>}
          <p className="discret petit">En confirmant, vous acceptez nos <Lien vers="/page/conditions-de-vente">conditions de vente</Lien>.</p>
        </aside>
      </form>
    </div>
  );
}

export function Confirmation() {
  useTitre('Commande envoyée');
  const r = useMemo(() => { try { return JSON.parse(sessionStorage.getItem('maxi-site-derniere') ?? 'null') as { numero: string; total: number; message: string; telephone: string; paiement: string } | null; } catch { return null; } }, []);
  if (!r) return <Vide titre="Aucune commande récente" action={<Lien vers="/suivi" className="bouton bouton-clair">Suivre une commande</Lien>} />;
  return (
    <section className="vide verre confirmation">
      <span className="rond-succes"><Icone nom="verifie" taille={34} /></span>
      <h1>Merci pour votre commande !</h1>
      <p>Numéro de commande : <strong className="numero">{r.numero}</strong></p>
      <p>Total : <strong>{fcfa(r.total)}</strong> · {PAIEMENTS[r.paiement] ?? ''}</p>
      <p className="discret">{r.message}</p>
      <div className="contacts-rapides">
        <Lien vers={`/suivi?numero=${encodeURIComponent(r.numero)}`} className="bouton bouton-or">Suivre ma commande</Lien>
        <Lien vers="/boutique" className="bouton bouton-clair">Continuer mes achats</Lien>
      </div>
      <p className="discret petit">Gardez ce numéro : il vous sera demandé avec votre téléphone pour suivre la commande.</p>
    </section>
  );
}

// ---- Suivi ----------------------------------------------------------------------
const ETAPES_LIVRAISON = ['nouvelle', 'confirmee', 'en_preparation', 'en_livraison', 'livree'];
const ETAPES_RETRAIT = ['nouvelle', 'confirmee', 'en_preparation', 'prete', 'livree'];
export function SuiviCommande() {
  useTitre('Suivre ma commande');
  const { params } = useAdresse();
  const [numero, setNumero] = useState(params.get('numero') ?? '');
  const [tel, setTel] = useState(() => { try { return JSON.parse(localStorage.getItem(CLE_COORD) ?? '{}').telephone ?? ''; } catch { return ''; } });
  const [c, setC] = useState<SuiviCommande | null | undefined>(undefined);
  const [erreur, setErreur] = useState('');
  const chercher = async (e?: React.FormEvent) => {
    e?.preventDefault(); setErreur('');
    try { const r = await api.suivre(numero, tel); setC(r); if (!r) setErreur('Aucune commande ne correspond à ce numéro et à ce téléphone.'); }
    catch (x) { setErreur((x as Error).message); }
  };
  useEffect(() => { if (numero && tel) void chercher(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const etapes = c?.mode === 'retrait' ? ETAPES_RETRAIT : ETAPES_LIVRAISON;
  const atteint = (s: string) => c?.historique.some((h) => h.statut === s || (s === 'confirmee' && ['payee', 'en_attente_paiement'].includes(h.statut)));
  const arret = c && ['annulee', 'refusee', 'retournee', 'remboursee', 'partiellement_remboursee'].includes(c.statut);
  return (
    <div className="pile-large">
      <FilAriane etapes={[{ libelle: 'Suivi de commande' }]} />
      <div className="titre-page"><h1>Suivre ma commande</h1></div>
      <form className="bloc-formulaire verre suivi-form" onSubmit={chercher}>
        <label className="champ"><span>Numéro de commande</span><input required value={numero} onChange={(e) => setNumero(e.target.value.toUpperCase())} placeholder="MX261126-0001" /></label>
        <label className="champ"><span>Téléphone utilisé</span><input required type="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="+228 90 00 00 00" /></label>
        <button className="bouton bouton-or" type="submit"><Icone nom="recherche" taille={16} /> Afficher</button>
      </form>
      {erreur && <p className="message-erreur verre" role="alert">{erreur}</p>}
      {c && (
        <section className="pile verre carte-suivi">
          <div className="titre-page"><div><span className="surtitre">Commande {c.numero}</span><h2>{STATUTS[c.statut] ?? c.statut}</h2></div>
            <span className="discret">{new Date(c.cree_le).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })}</span></div>
          {!arret && (
            <ol className="frise">{etapes.map((s) => <li key={s} className={atteint(s) ? 'fait' : ''}><span />{s === 'livree' && c.mode === 'retrait' ? 'Retirée' : STATUTS[s]}</li>)}</ol>
          )}
          <ul className="resume-articles">{c.lignes.map((l, i) => <li key={i}><span>{l.quantite} × {l.nom}{l.variante ? ` · ${l.variante}` : ''}</span><span>{fcfa(l.prix * l.quantite)}</span></li>)}</ul>
          <div className="resume-ligne"><span>Sous-total</span><span>{fcfa(c.sous_total)}</span></div>
          {c.remise > 0 && <div className="resume-ligne"><span>Réduction</span><span>-{fcfa(c.remise)}</span></div>}
          <div className="resume-ligne"><span>{c.mode === 'livraison' ? `Livraison${c.zone ? ' · ' + c.zone : ''}` : `Retrait · ${c.boutique ?? ''}`}</span><span>{c.frais_livraison ? fcfa(c.frais_livraison) : 'Gratuit'}</span></div>
          <div className="resume-ligne total"><span>Total</span><strong>{fcfa(c.total)}</strong></div>
          <p className="discret">{PAIEMENTS[c.mode_paiement]}</p>
          {c.annulable && <button type="button" className="bouton bouton-clair petit" onClick={async () => {
            if (!confirm('Annuler cette commande ?')) return;
            try { await api.annuler(c.numero, tel); await chercher(); } catch (x) { setErreur((x as Error).message); }
          }}>Annuler ma commande</button>}
        </section>
      )}
    </div>
  );
}
