// Applique le thème sombre avant le premier affichage s'il a été choisi
// (le clair est le thème par défaut). Fichier séparé : la politique de sécurité
// (CSP) interdit les scripts écrits dans la page.
try {
  if (localStorage.getItem('maxi-theme') === 'sombre') document.documentElement.dataset.theme = 'sombre';
} catch (e) { /* navigation privée : thème clair */ }
