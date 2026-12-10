import { useEffect, useState, type ReactNode } from 'react';
import { Icone } from '../Icone';
import { enseigneDe, Logo } from '../Marque';
import { naviguer } from '../navigation';
import { supabase } from '../supabase';
import type { Periode } from '../Periode';

// Tableau de bord global de la directrice : en plus des ventes, l'état de TOUT le groupe sur la période :
// chiffre d'affaires par enseigne, boutiques et magasins, et un résumé de chaque module (dépenses, personnel,
// site web, crédits clients, fournisseurs, pertes, arrivages, trésorerie). Chaque tuile ouvre son module.

export interface LieuChiffre {
  id: string; nom: string; enseigne: string; actif: boolean; magasin_general: boolean; ventesJour: number; nbVentes: number;
}

interface Resume {
  depenses: { aAutoriser: number; total: number };
  rh: { employes: number; presents: number; conges: number; avances: number };
  site: { commandes: number; total: number; aTraiter: number };
  credits: { du: number; echu: number; clients: number };
  fournisseurs: { reste: number; enRetard: number };
  pertes: { valeur: number; aValider: number };
  arrivages: { nb: number; montant: number };
  tresorerie: number | null;
}

const fcfa = (n: number) => new Intl.NumberFormat('fr-FR').format(Math.round(n));
const jourSql = (d: Date) => d.toLocaleDateString('en-CA');
const somme = <T,>(l: T[] | null | undefined, f: (x: T) => number) => (l ?? []).reduce((s, x) => s + (Number(f(x)) || 0), 0);

function TuileModule({ titre, icone, chemin, alerte, children }: { titre: string; icone: string; chemin?: string; alerte?: boolean; children: ReactNode }) {
  const contenu = (
    <>
      <span className="tuile-tete"><span className="tuile-titre">{titre}</span><span className="tuile-icone"><Icone nom={icone} taille={22} /></span></span>
      <span className="pile-serree">{children}</span>
    </>
  );
  const classe = 'tuile tuile-module' + (alerte ? ' tuile-alerte' : '');
  return chemin
    ? <button type="button" className={classe} onClick={() => naviguer(chemin)}>{contenu}</button>
    : <div className={classe}>{contenu}</div>;
}

const Ligne = ({ libelle, valeur, fort }: { libelle: string; valeur: ReactNode; fort?: boolean }) => (
  <span className="module-ligne"><small>{libelle}</small>{fort ? <strong className="attention">{valeur}</strong> : <strong>{valeur}</strong>}</span>
);

export function VueGlobale({ periode, lieux }: { periode: Periode; lieux: LieuChiffre[] }) {
  const [r, setR] = useState<Resume | null>(null);

  useEffect(() => {
    let vivant = true;
    const debut = periode.debut.toISOString(), fin = periode.fin.toISOString();
    const dj = jourSql(periode.debut), fj = jourSql(periode.fin), auj = jourSql(new Date());
    (async () => {
      const [depA, depT, emp, pres, cong, av, cmd, cred, four, pert, arr, compt] = await Promise.all([
        supabase.from('depenses').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
        supabase.from('depenses').select('montant').in('statut', ['approuvee', 'payee']).gte('date_depense', dj).lt('date_depense', fj),
        supabase.from('employes').select('id', { count: 'exact', head: true }).eq('actif', true),
        supabase.from('presences').select('employe_id', { count: 'exact', head: true }).eq('jour', auj).in('statut', ['present', 'retard']),
        supabase.from('conges').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
        supabase.from('avances').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
        supabase.from('commandes_en_ligne').select('total, statut').gte('cree_le', debut).lt('cree_le', fin).limit(5000),
        supabase.rpc('credits_en_cours', { p_boutique: null }),
        supabase.rpc('dettes_fournisseurs'),
        supabase.from('pertes').select('valeur, statut').gte('declare_le', debut).lt('declare_le', fin).limit(5000),
        supabase.from('receptions').select('montant_total').gte('recue_le', dj).lt('recue_le', fj).limit(5000),
        supabase.rpc('comptes_soldes'),
      ]);
      if (!vivant) return;
      type Cmd = { total: number; statut: string };
      const valides = ((cmd.data ?? []) as Cmd[]).filter((c) => !['annulee', 'refusee'].includes(c.statut));
      const credits = (cred.data ?? []) as { du: number; echu: number }[];
      const dettes = (four.data ?? []) as { reste: number; jours_retard: number | null }[];
      const pertes = (pert.data ?? []) as { valeur: number | null; statut: string }[];
      setR({
        depenses: { aAutoriser: depA.count ?? 0, total: somme(depT.data as { montant: number }[], (x) => x.montant) },
        rh: { employes: emp.count ?? 0, presents: pres.count ?? 0, conges: cong.count ?? 0, avances: av.count ?? 0 },
        site: {
          commandes: valides.length, total: somme(valides, (c) => c.total),
          aTraiter: valides.filter((c) => ['nouvelle', 'en_attente_confirmation'].includes(c.statut)).length,
        },
        credits: { du: somme(credits, (c) => c.du), echu: somme(credits, (c) => c.echu), clients: credits.length },
        fournisseurs: { reste: somme(dettes, (d) => d.reste), enRetard: dettes.filter((d) => d.reste > 0 && (d.jours_retard ?? 0) > 0).length },
        pertes: { valeur: somme(pertes.filter((p) => p.statut !== 'refusee'), (p) => p.valeur ?? 0), aValider: pertes.filter((p) => p.statut === 'en_attente').length },
        arrivages: { nb: (arr.data ?? []).length, montant: somme(arr.data as { montant_total: number }[], (x) => x.montant_total) },
        tresorerie: compt.error ? null : somme((compt.data ?? []) as { solde: number; actif: boolean }[], (c) => (c.actif ? c.solde : 0)),
      });
    })();
    return () => { vivant = false; };
  }, [periode]);

  // Chiffre d'affaires par enseigne, puis les magasins (ventes directes).
  const boutiques = lieux.filter((l) => !l.magasin_general);
  const magasins = lieux.filter((l) => l.magasin_general);
  const ouvertes = boutiques.filter((b) => b.actif).length;
  const parEnseigne = [...new Set(boutiques.map((b) => b.enseigne || 'Sans enseigne'))].map((nom) => {
    const ici = boutiques.filter((b) => (b.enseigne || 'Sans enseigne') === nom);
    return { nom, ca: somme(ici, (b) => b.ventesJour), ventes: somme(ici, (b) => b.nbVentes), nb: ici.length };
  }).sort((a, b) => b.ca - a.ca);
  const caMagasins = somme(magasins, (m) => m.ventesJour);
  const total = somme(lieux, (l) => l.ventesJour);
  const plus = Math.max(1, ...parEnseigne.map((e) => e.ca), caMagasins);
  const s = (n: number) => (n > 1 ? 's' : '');

  return (
    <>
      <div className="tuile case-pleine tuile-ca-groupe">
        <span className="tuile-tete"><span className="tuile-titre">Chiffre d’affaires du groupe · {periode.libelle}</span><span className="tuile-icone"><Icone nom="tendance" taille={22} /></span></span>
        <div className="ca-groupe">
          <div className="ca-groupe-total">
            <strong>{fcfa(total)} <small>FCFA</small></strong>
            <span className="discret petit">{boutiques.length} boutique{s(boutiques.length)} ({ouvertes} ouverte{s(ouvertes)} maintenant) · {magasins.length} magasin{s(magasins.length)}</span>
          </div>
          <ul className="ca-enseignes">
            {parEnseigne.map((e) => {
              const logo = enseigneDe(e.nom);
              return (
                <li key={e.nom}>
                  <span className="ca-enseigne-logo">{logo ? <Logo enseigne={logo} decoratif /> : <span className="avatar">{e.nom.slice(0, 1)}</span>}</span>
                  <span className="ca-enseigne-nom"><strong>{e.nom}</strong><small>{e.nb} boutique{s(e.nb)} · {e.ventes} vente{s(e.ventes)}</small></span>
                  <span className="classement-barre" aria-hidden="true"><span style={{ width: `${(e.ca / plus) * 100}%` }} /></span>
                  <strong className="ca-enseigne-montant">{fcfa(e.ca)} <small>F</small></strong>
                </li>
              );
            })}
            {magasins.length > 0 && (
              <li>
                <span className="ca-enseigne-logo"><span className="avatar"><Icone nom="entrepot" taille={18} /></span></span>
                <span className="ca-enseigne-nom"><strong>Magasins</strong><small>{magasins.length} magasin{s(magasins.length)} · ventes directes</small></span>
                <span className="classement-barre" aria-hidden="true"><span style={{ width: `${(caMagasins / plus) * 100}%` }} /></span>
                <strong className="ca-enseigne-montant">{fcfa(caMagasins)} <small>F</small></strong>
              </li>
            )}
          </ul>
        </div>
      </div>

      <h3 className="titre-section case-pleine titre-modules"><Icone nom="modules" taille={20} /> Tous les modules</h3>
      <div className="case-pleine grille-modules">
        <TuileModule titre="E-Dépenses" icone="argent" chemin="/depenses" alerte={!!r?.depenses.aAutoriser}>
          <Ligne libelle="Dépensé sur la période" valeur={r ? `${fcfa(r.depenses.total)} F` : '·'} />
          <Ligne libelle="À autoriser" valeur={r?.depenses.aAutoriser ?? '·'} fort={!!r?.depenses.aAutoriser} />
        </TuileModule>
        <TuileModule titre="Trésorerie" icone="banque" chemin="/depenses/tresorerie">
          <Ligne libelle="Solde banque et caisses" valeur={!r ? '·' : r.tresorerie === null ? 'Non visible' : `${fcfa(r.tresorerie)} F`} />
        </TuileModule>
        <TuileModule titre="Ressources humaines" icone="equipe" chemin="/rh" alerte={!!(r?.rh.conges || r?.rh.avances)}>
          <Ligne libelle="Employés actifs" valeur={r?.rh.employes ?? '·'} />
          <Ligne libelle="Présents aujourd’hui" valeur={r?.rh.presents ?? '·'} />
          <Ligne libelle="Congés · avances à décider" valeur={r ? `${r.rh.conges} · ${r.rh.avances}` : '·'} fort={!!(r?.rh.conges || r?.rh.avances)} />
        </TuileModule>
        <TuileModule titre="Site web" icone="monde" chemin="/site/commandes" alerte={!!r?.site.aTraiter}>
          <Ligne libelle="Commandes en ligne" valeur={r ? `${r.site.commandes} · ${fcfa(r.site.total)} F` : '·'} />
          <Ligne libelle="À traiter" valeur={r?.site.aTraiter ?? '·'} fort={!!r?.site.aTraiter} />
        </TuileModule>
        <TuileModule titre="Crédits clients" icone="compte" alerte={!!r?.credits.echu}>
          <Ligne libelle={`Reste dû (${r?.credits.clients ?? 0} client${s(r?.credits.clients ?? 0)})`} valeur={r ? `${fcfa(r.credits.du)} F` : '·'} />
          <Ligne libelle="Échu, non payé" valeur={r ? `${fcfa(r.credits.echu)} F` : '·'} fort={!!r?.credits.echu} />
        </TuileModule>
        <TuileModule titre="Fournisseurs" icone="facture" alerte={!!r?.fournisseurs.enRetard}>
          <Ligne libelle="Reste à payer" valeur={r ? `${fcfa(r.fournisseurs.reste)} F` : '·'} />
          <Ligne libelle="Factures en retard" valeur={r?.fournisseurs.enRetard ?? '·'} fort={!!r?.fournisseurs.enRetard} />
        </TuileModule>
        <TuileModule titre="Arrivages" icone="stock">
          <Ligne libelle="Arrivages sur la période" valeur={r?.arrivages.nb ?? '·'} />
          <Ligne libelle="Montant des achats" valeur={r ? `${fcfa(r.arrivages.montant)} F` : '·'} />
        </TuileModule>
        <TuileModule titre="Pertes" icone="alerte" alerte={!!r?.pertes.aValider}>
          <Ligne libelle="Valeur perdue sur la période" valeur={r ? `${fcfa(r.pertes.valeur)} F` : '·'} />
          <Ligne libelle="À valider" valeur={r?.pertes.aValider ?? '·'} fort={!!r?.pertes.aValider} />
        </TuileModule>
      </div>
    </>
  );
}
