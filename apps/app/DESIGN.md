---
name: MAXI Cosmétique
description: L'app des boutiques du groupe MAXI, un écrin noir, blanc et or.
colors:
  porcelaine: "#ffffff"
  degrade-or-pale: "#fbf4e1"
  degrade-creme: "#fefbf3"
  degrade-sombre-milieu: "#2a1f0c"
  degrade-sombre-fin: "#4a3711"
  aurore-perle: "rgb(255 236 180 / 0.18)"
  reflet-accueil: "rgb(255 236 180 / 0.22)"
  panneau: "#ffffff"
  panneau-2: "#f1ede4"
  encre: "#15120c"
  encre-2: "#625a4b"
  filet: "#e4ddcd"
  or: "#a77b16"
  or-vif: "#d4a537"
  or-clair: "#e9c766"
  or-profond: "#7a5a10"
  sur-or: "#1a1305"
  or-metal-1: "#f7e3a1"
  or-metal-2: "#d9ad45"
  or-metal-3: "#b88821"
  or-metal-4: "#f0cf74"
  ombre-or: "rgb(168 122 30 / 0.75)"
  ombre-or-forte: "rgb(168 122 30 / 0.9)"
  accueil-haut: "#1c160c"
  accueil-texte: "#cfc2a3"
  accueil-chiffre: "#fff4d6"
  noir-masque: "#000"
  ombre-icone: "rgb(0 0 0 / 0.6)"
  ecrin-verre: "rgb(40 33 22 / 0.72)"
  lisere-champ: "rgb(150 112 30 / 0.12)"
  lisere-icone: "rgb(150 112 30 / 0.18)"
  ecrin-noir: "#0b0907"
  ecrin-panneau: "#15120d"
  ecrin-encre: "#f6f1e4"
  ecrin-or: "#e9c766"
  ok: "#17734a"
  attention: "#8f5600"
  erreur: "#b42318"
typography:
  display:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "clamp(1.9rem, 4.6vw, 2.75rem)"
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: "-0.015em"
  headline:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.01em"
  chiffre:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "2.375rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.02em"
    fontFeature: "lnum, tnum"
  title:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "1rem"
    fontWeight: 650
    lineHeight: 1.15
  body:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.3
  label-dock:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "0.6875rem"
    fontWeight: 650
  puce:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "0.75rem"
    fontWeight: 600
  petit:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "0.875rem"
  interface:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "0.9375rem"
    fontWeight: 600
  section:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "1.25rem"
    fontWeight: 600
  chiffre-equipe:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "2rem"
    fontWeight: 600
  chiffre-grand:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "3.5rem"
    fontWeight: 600
  chiffre-accueil:
    fontFamily: "Bodoni Moda, Bodoni MT, Didot, Georgia, serif"
    fontSize: "3.4rem"
    fontWeight: 600
rounded:
  champ: "999px"
  pastille: "99px"
  poignee: "3px"
  barre-bas: "4px"
  code-inline: "6px"
  code: "8px"
  focus-segment: "10px"
  icone-entete: "12px"
  icone-tuile: "13px"
  onglet: "19px"
  logo-lateral: "20px"
  petit: "14px"
  moyen: "16px"
  tuile: "22px"
  entete: "24px"
  dock: "26px"
  panneau: "28px"
  carte-connexion: "30px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "14px"
  lg: "18px"
  xl: "22px"
components:
  button-primary:
    textColor: "{colors.sur-or}"
    rounded: "{rounded.champ}"
    padding: "0 22px"
    height: "50px"
  button-secondary:
    backgroundColor: "{colors.panneau}"
    textColor: "{colors.encre}"
    rounded: "{rounded.champ}"
    padding: "0 22px"
    height: "50px"
  input:
    backgroundColor: "{colors.panneau}"
    textColor: "{colors.encre}"
    rounded: "{rounded.champ}"
    padding: "12px 18px"
    height: "52px"
  tuile:
    rounded: "{rounded.tuile}"
    padding: "18px"
  tuile-accueil:
    backgroundColor: "{colors.ecrin-noir}"
    textColor: "{colors.ecrin-encre}"
    rounded: "{rounded.tuile}"
    padding: "18px"
  onglet-actif:
    textColor: "{colors.sur-or}"
    rounded: "19px"
    height: "58px"
---

# Design System: MAXI Cosmétique

## Overview

**Creative North Star: "L'écrin"**

L'app se lit comme la vitrine éclairée d'une parfumerie de luxe : un fond net, des surfaces de verre posées dessus comme des plateaux de présentation, et l'or réservé à ce qui compte. C'est d'abord un outil de travail, utilisé toute la journée au comptoir sur téléphone et sur ordinateur par la direction : le luxe passe par la précision des détails, jamais au détriment de la lecture.

Le thème clair (porcelaine) est celui par défaut ; le thème sombre (écrin noir) se choisit et se mémorise. Les logos MAXI et Bazar sont toujours à plat (sans effet 3D), dans les deux thèmes : c’est le choix de l’utilisateur. Une seule surface reste noire dans les deux thèmes, la tuile d'accueil du tableau de bord, qui porte la marque et le chiffre du jour.

**Key Characteristics:**
- Verre fumé à filet doré de 1 px sur un fond net, avec des lueurs dorées localisées que le flou laisse deviner.
- Or métallique en dégradé uniquement pour les actions principales, l'onglet actif et les chiffres clés.
- Une seule police dans toute l’app : Bodoni Moda (titres, texte, boutons, chiffres), choix de l’utilisateur.
- Grille Bento : tuiles de tailles variées sur 2, 4 ou 6 colonnes, sans trou.
- Champs et boutons en pastille, surfaces arrondies de 22 à 30 px.

## Colors

Une palette restreinte tirée des logos : noir, blanc, or, plus trois couleurs d'état qui gardent leur sens.

### Primary
- **Or lisible** (#a77b16) : texte, icônes et chiffres dorés sur fond clair ; assez sombre pour rester lisible sur le blanc.
- **Or vif** (#d4a537) : lueurs, anneaux de focus, filets accentués, curseur de saisie.
- **Or clair** (#e9c766) : l'or du thème sombre (texte et chiffres), et les reflets.
- **Or métallique** (dégradé #f7e3a1, #d9ad45, #b88821, #f0cf74) : bouton principal, onglet et lien actifs, avatar. Texte toujours **Sur-or** (#1a1305).

### Neutral
- **Porcelaine** (#ffffff) vers **Or pâle** (#fbf4e1) : le dégradé du fond clair, blanc en haut et or pâle en bas (choix confirmé par l'utilisateur).
- **Panneau** (#ffffff) et **Panneau 2** (#f1ede4) : champs, cartes pleines, zones de confirmation.
- **Encre** (#15120c) et **Encre 2** (#625a4b) : texte principal et secondaire.
- **Filet** (#e4ddcd) : bordures et séparateurs.
- **Écrin noir** (#0b0907), **Écrin panneau** (#15120d), **Écrin encre** (#f6f1e4) : le thème sombre.

### Named Rules
**La règle de l'or rare.** L'or plein (métallique) ne sert qu'aux actions principales, à l'élément actif de la navigation et aux chiffres clés. Une surface décorée d'or partout n'a plus de point focal.

**La règle des états.** Vert (#17734a), ambre (#8f5600) et rouge (#b42318) disent réussite, attention et erreur, rien d'autre. Un stock sous son seuil passe en ambre, jamais en or.

## Typography

**Display Font:** Bodoni Moda (avec Bodoni MT, Didot, Georgia)
**Body Font:** Bodoni Moda aussi (une seule police partout)

**Character:** un Didone à fort contraste, dans l'esprit des capitales du logo MAXI, pour les titres et les chiffres ; une sans empattement nette et ouverte pour l'interface. Les deux fichiers (latin et latin étendu) sont hébergés par l'app, dans `src/polices/`.

### Hierarchy
- **Display** (600, clamp 1.9rem à 2.75rem, 1.05) : salutation de la carte de connexion.
- **Headline** (600, 1.75rem, 1.1) : titre de page sous l'entête, titre de connexion.
- **Chiffre** (600, 2.375rem, 1, chiffres alignés) : chiffres des tuiles, en or ; 3 à 3.4rem dans la tuile d'accueil.
- **Title** (650, 1rem) : titres de section et de tuile, libellés de champ.
- **Body** (400, 1rem, 1.5) : texte courant.
- **Label** (600, 0.8125rem) : pieds de tuile, puces, libellés du dock (0.6875rem au plus petit).

### Named Rules
**La règle du chiffre en Bodoni.** Tout chiffre qui se lit d'un coup d'œil (ventes, stock, compteurs) est en Bodoni avec chiffres alignés ; les montants portent l’unité FCFA, plus petite.

## Layout

Mobile d'abord. Sous 960 px : entête flottante en haut, contenu sur une colonne de 14 px de marge, dock flottant en bas. À partir de 960 px : barre latérale de verre de 264 px, sticky, à gauche ; contenu plafonné à 1180 px. La grille du tableau de bord passe de 2 à 4 colonnes à 700 px et à 6 colonnes à 1200 px, en `grid-auto-flow: dense` ; chaque tuile choisit sa largeur par écran pour que la grille reste pleine. Les écarts de grille sont de 12 à 14 px, les espacements internes de 14 à 18 px.

## Elevation & Depth

La profondeur vient du verre, pas des ombres seules : flou de 18 px saturé, filet doré de 1 px, reflet intérieur d'1 px en haut, et une ombre douce décalée vers le bas. Au survol, une tuile cliquable monte de 3 px et prend l'ombre haute.

### Shadow Vocabulary
- **Ombre de repos** (`0 1px 2px rgb(40 30 10 / 0.05), 0 10px 30px -12px rgb(40 30 10 / 0.18)`) : tuiles, cartes, entête.
- **Ombre haute** (`0 2px 6px rgb(40 30 10 / 0.06), 0 24px 60px -20px rgb(40 30 10 / 0.35)`) : survol, feuilles et fenêtres.
- **Ombre d'or** (`0 8px 22px -10px rgb(168 122 30 / 0.75)`) : sous le bouton principal et l'onglet actif.

### Fond
Un dégradé simple, sans forme ni motif : blanc en haut, or pâle en bas à droite (`--fond-degrade`, de #ffffff à #fbf4e1, blanc pur sur plus de la moitié de l’écran), fixe derrière l'app. En sombre, du noir vers un brun doré. Le verre des volets laisse transparaître ce dégradé.

### Verre
Clair : dégradé de blanc de 70 % à 40 %, flou de 26 px saturé, bord blanc lumineux à 78 %, liseré doré extérieur d'1 px, reflet intérieur en haut. Sombre : dégradé de brun noir de 72 % à 52 %.

### Named Rules
**La règle du fond simple.** Le fond est un dégradé blanc vers or pâle, rien d'autre : pas de sphères, d'anneaux ni de motifs derrière l'interface (choix de l'utilisateur). L'or y reste pâle, jamais soutenu.

## Shapes

L’icône de l’app est le logo MAXI à plat sur fond blanc. Tout est arrondi, rien n'est pointu : champs, sélecteurs et boutons en pastille (999 px) ; tuiles 22 px ; entête 24 px ; dock 26 px ; barre latérale et feuilles 28 px ; carte de connexion 30 px ; icônes de tuile 13 px. Les logos sont toujours entiers, jamais rognés.

## Components

### Buttons
- **Shape:** pastille (999 px), hauteur 50 px.
- **Primary:** or métallique, texte Sur-or, ombre d'or ; un reflet blanc le traverse au survol et à l'appui.
- **Secondary:** verre clair, filet, devient doré au survol.
- **Pressed:** échelle 0.97. **Disabled:** opacité 0.6, désaturé. Le bouton de connexion ne se désactive que pendant l'envoi ; les champs vides sont signalés à l'envoi.

### Inputs / Fields
- **Style:** pastille, 52 px, fond panneau à 86 %, filet.
- **Focus:** bordure or vif et halo de 4 px or à 22 %. Les sélecteurs ont un chevron doré dessiné.
- **Error:** message en bloc rouge doux sous le champ.

### Tuiles (Bento)
- **Corner Style:** 22 px. **Background:** verre. **Padding:** 18 px.
- **Tête:** titre en Encre 2 à gauche, icône dans un carré doré doux de 40 px à droite.
- **Interaction:** une tuile qui mène quelque part est un bouton ; elle se soulève au survol, un reflet doré la traverse au toucher, son icône fait un petit saut.
- **Entrée:** apparition en cascade (55 ms d'écart) au premier affichage seulement.

### Navigation
- **Entête:** barre de verre flottante, arrondie, avec l'icône de l'app, « Bonjour / Bonsoir, prénom » en Bodoni (le prénom en or), un message qui suit l'heure, la cloche avec pastille rouge des non-lues (temps réel), le bouton de thème et l'avatar doré.
- **Barre latérale (ordinateur):** panneau de verre, logo avec halo en haut, liens de 48 px ; le lien actif est en or métallique.
- **Dock (mobile):** dock de verre flottant, chaque onglet est une case arrondie à fond de verre et filet ; l'onglet actif est en or métallique, son icône s'anime à l'activation.

### Logo et halo (signature)
Le logo est posé dans un écrin : un anneau elliptique d'or fin en fait le tour, une comète plus vive le parcourt en 5.5 s, une lueur respire derrière. Utilisé à la connexion, en haut de la barre latérale et sur les cartes d'enseignes. Il s'arrête quand l'appareil demande moins de mouvement.

## Do's and Don'ts

### Do:
- **Do** utiliser les variables (`--or`, `--verre`, `--rayon`…) plutôt que des valeurs en dur.
- **Do** afficher les logos via le composant `Logo` (version à plat dans les deux thèmes ; l'enseigne est reconnue à son nom).
- **Do** n'afficher que des données réelles, avec un état vide honnête quand il n'y a rien.
- **Do** garder chaque animation désactivable par la préférence « moins de mouvement ».
- **Do** héberger toute police et toute image dans l'app : la politique de sécurité refuse le reste.

### Don't:
- **Don't** foncer l'or du dégradé de fond, ni y ajouter des formes : blanc vers or pâle, c'est tout.
- **Don't** rogner un logo, ni l'utiliser en filigrane coupé derrière du texte.
- **Don't** utiliser l'or pour une alerte : l'ambre et le rouge s'en chargent.
- **Don't** répéter dans une tuile ce que l'entête dit déjà (la salutation vit dans l'entête).
