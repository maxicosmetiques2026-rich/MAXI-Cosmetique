# Product

<!-- impeccable:product-schema 1 -->

## Platform

web (PWA installable sur Android, iPhone, Windows et macOS ; emballage Capacitor et Tauri prévu plus tard)

## Users

- **Équipes des boutiques** (vendeurs, gestionnaires de stock, comptables, gérants) : sur téléphone, au comptoir ou en réserve, souvent debout, avec un réseau parfois instable. Ils vendent, réceptionnent, comptent, échangent dans le chat.
- **Direction et responsables d'enseigne** : sur ordinateur autant que sur téléphone, pour piloter plusieurs boutiques, créer les comptes, suivre ventes, stocks et transferts.

Téléphone et ordinateur comptent autant l'un que l'autre (confirmé le 14/11/2026).

## Product Purpose

Plateforme centrale du groupe MAXI COSMÉTIQUE : plusieurs enseignes (MAXI COSMÉTIQUE, Bazar Lemerite, d'autres à venir), un nombre illimité de boutiques, un compte unique par personne avec un rôle par boutique. Caisse, stock, transferts entre boutiques, messagerie interne, notifications, puis boutique en ligne, recrutement et concours. Référence complète : `docs/cahier-des-charges.md`.

Réussite : une vente enregistrée en quelques secondes même hors connexion, un stock juste dans chaque boutique, la direction qui voit tout le groupe d'un coup d'œil.

## Positioning

Un seul système pour des boutiques de marques différentes, où la sécurité est tenue par la base (règles d'accès par boutique) et non par l'écran.

## Constraints

- Sécurité : CSP stricte, aucune ressource distante (pas de police ni d'image externe), uniquement nos fichiers et Supabase.
- Langue : français ; montants en FCFA ; marché togolais (+228).
- Données réelles uniquement : pas de chiffres fictifs présentés comme réels (cahier, section 30).
- Accessibilité : contraste lisible y compris sur le verre, cibles tactiles de 44 px au moins, réduction des animations respectée.
- Pas de tiret long entre deux mots dans les textes.

## Brand Assets

- MAXI COSMÉTIQUE : `docs/marque/Maxi Cosmétique.png` (or en relief, fond transparent) et `docs/marque/maxiè_logo.PNG` (or à plat sur blanc).
- Bazar Lemerite : `docs/marque/Bazar.png` (or et orange en relief, fond transparent) et `docs/marque/bazar_logo.jpeg` (orange à plat sur blanc).
- Engagement confirmé : relief doré en mode sombre, version à plat en mode clair. Couleurs de marque demandées : noir, blanc, or.

## Brand Commitments (binding, from the brief)

Direction premium imposée par le cahier des charges (section 3) et l'utilisateur : Bento Grid, glassmorphism lisible, micro-interactions, animations fluides et discrètes, modes clair et sombre avec thème conservé, barre latérale sur ordinateur, barre du bas sur mobile, champs arrondis.
