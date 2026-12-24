import { useEffect, useState, type CSSProperties } from 'react';
import { Icone } from '../Icone';
import { useLieux } from '../lieux';
import { TEINTES } from '../Module';
import { autorise, ENTREES, naviguer } from '../navigation';
import { useModulesRetires } from '../Robustesse';
import { supabase } from '../supabase';
import { useSession } from '../session';
import { useNonLus } from '../nonLus';
import { BandeauBienvenue } from '../Bienvenue';
import { DecorCarte } from '../Noel';

// Accueil : uniquement les modules du groupe. Boutiques mène aux enseignes puis à leurs
// boutiques ; E-Dépenses est le centre de contrôle de l'argent ; Ressources humaines suit le personnel.
interface Module { chemin: string; nom: string; description: string; icone: string; teinte: string }

const MODULES: Module[] = [
  { chemin: '/enseignes', nom: 'Boutiques et magasins', description: 'Enseignes, boutiques, magasins, ventes et stock', icone: 'boutiques', teinte: TEINTES.boutiques },
  { chemin: '/depenses', nom: 'E-Dépenses', description: 'Dépenses, factures, banque, caisses et budgets', icone: 'argent', teinte: TEINTES.depenses },
  { chemin: '/rh', nom: 'Ressources humaines', description: 'Employés, présences, congés, avances et paie', icone: 'equipe', teinte: TEINTES.rh },
  { chemin: '/site', nom: 'Site web', description: 'Boutique en ligne, commandes, publications et statistiques', icone: 'monde', teinte: TEINTES.site },
];

export function Modules() {
  const { profil, roles } = useSession();
  const { compter } = useNonLus(true);
  const lieux = useLieux();
  const [chiffres, setChiffres] = useState<Record<string, string>>({});

  useEffect(() => {
    let vivant = true;
    (async () => {
      const [dep, eq, site] = await Promise.all([
        supabase.from('depenses').select('id', { count: 'exact', head: true }).eq('statut', 'en_attente'),
        supabase.rpc('equipe_rh'),
        supabase.from('produits').select('id', { count: 'exact', head: true }).eq('publie', true).eq('actif', true),
      ]);
      const c: Record<string, string> = {};
      if (!dep.error) c['/depenses'] = `${dep.count ?? 0} dépense${(dep.count ?? 0) > 1 ? 's' : ''} en attente`;
      if (!eq.error) { const n = (eq.data as unknown[]).length; c['/rh'] = `${n} employé${n > 1 ? 's' : ''}`; }
      if (!site.error) c['/site'] = `${site.count ?? 0} produit${(site.count ?? 0) > 1 ? 's' : ''} en ligne`;
      if (vivant) setChiffres(c);
    })();
    return () => { vivant = false; };
  }, []);

  const boutiques = lieux?.filter((l) => !l.magasin_general).length ?? 0;
  const magasins = lieux?.filter((l) => l.magasin_general).length ?? 0;
  const pastille = (m: Module) => m.chemin === '/enseignes'
    ? `${boutiques} boutique${boutiques > 1 ? 's' : ''}${magasins ? ` · ${magasins} magasin${magasins > 1 ? 's' : ''}` : ''}`
    : chiffres[m.chemin];
  const modulesRetires = useModulesRetires();
  const visibles = MODULES.filter((m) => { const e = ENTREES.find((x) => x.chemin === m.chemin); return e && autorise(e, roles) && !modulesRetires.has(m.chemin); });

  return (
    <div className="pile accueil-modules">
      <BandeauBienvenue nom={profil?.nom_complet ?? ''} />
      <div className="grille-modules">
      {visibles.map((m, k) => (
        <article key={m.chemin} className="carte-module carte-cliquable" style={{ '--teinte': m.teinte, '--i': k } as CSSProperties}
          role="link" tabIndex={0} aria-label={`Ouvrir ${m.nom}`} onClick={() => naviguer(m.chemin)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); naviguer(m.chemin); } }}>
          <span className="carte-module-icone"><Icone nom={m.icone} taille={26} />{compter(m.chemin) > 0 && <span className="pastille-nouveaux pastille-module" title="Nouvelles actions">{compter(m.chemin) > 99 ? '99+' : compter(m.chemin)}</span>}</span>
          <span className="carte-module-filigrane" aria-hidden="true"><Icone nom={m.icone} taille={120} /></span>
          <DecorCarte rang={k} />
          <div className="pile-serree" style={{ gap: 4 }}>
            <h2 className="carte-module-nom">{m.nom}</h2>
            <span className="carte-module-texte">{m.description}</span>
          </div>
          <div className="carte-module-pied">
            {pastille(m) ? <span className="carte-module-chiffre">{pastille(m)}</span> : <span />}
            <span className="carte-module-fleche" aria-hidden="true"><Icone nom="fleche" taille={18} /></span>
          </div>
        </article>
      ))}
      </div>
    </div>
  );
}
