// Icônes au trait, dessinées ici : pas de bibliothèque, pas de ressource distante.
const TRACES: Record<string, string> = {
  accueil: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  caisse: 'M4 7h16v13H4zM8 7V4h8v3M8 12h2M14 12h2M8 16h2M14 16h2',
  stock: 'M3 8 12 3l9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
  messages: 'M4 5h16v11H9l-5 4z',
  transferts: 'M4 8h13l-3-3M20 16H7l3 3',
  boutiques: 'M4 9 5.5 4h13L20 9M4 9v11h16V9M4 9h16M9 20v-6h6v6',
  equipe: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a6.5 6.5 0 0 1 3.5 6',
  plus: 'M5 12h.01M12 12h.01M19 12h.01',
  sortie: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  ajouter: 'M12 5v14M5 12h14',
  cloche: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  recherche: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  fermer: 'M6 6l12 12M18 6 6 18',
  copier: 'M9 9h11v11H9zM5 15H4V4h11v1',
  soleil: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  lune: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  alerte: 'M12 3 2 20h20zM12 10v4M12 17h.01',
  tendance: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  enseigne: 'M4 21V9l8-6 8 6v12M9 21v-7h6v7',
  fleche: 'M5 12h14M13 6l6 6-6 6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  entrepot: 'M3 21V9l9-5 9 5v12M7 21v-8h10v8M7 17h10',
  crayon: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  corbeille: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  retour: 'M19 12H5M11 6l-6 6 6 6',
  tableau: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z',
  compte: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  reglages: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  cadenas: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  actualiser: 'M20 11a8 8 0 0 0-14.9-3.5M4 4v4h4M4 13a8 8 0 0 0 14.9 3.5M20 20v-4h-4',
  historique: 'M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7v5l3 2',
  argent: 'M3 7h18v10H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 10v4M18 10v4',
  banque: 'M3 10 12 4l9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18',
  facture: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  budget: 'M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  calendrier: 'M4 6h16v15H4zM4 10h16M8 3v5M16 3v5',
  telecharger: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  pointage: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12l3 3 5-6',
  paie: 'M4 6h16v12H4zM4 10h16M8 15h3',
  oeil: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  modules: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  monde: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
};

export function Icone({ nom, taille = 24 }: { nom: string; taille?: number }) {
  return (
    <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={nom === 'plus' ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TRACES[nom] ?? ''} />
    </svg>
  );
}
