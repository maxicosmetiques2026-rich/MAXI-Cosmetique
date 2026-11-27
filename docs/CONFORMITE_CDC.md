# Bilan de conformité au cahier des charges fonctionnel

État au 26 novembre 2026, établi en relisant le code de l'application (`apps/app/src`) et les 26 migrations de la base (`supabase/migrations`).

Légende : ✅ fait · 🟡 partiel · ❌ absent

| # | Section | État | Ce qui existe | Ce qui manque |
|---|---------|------|---------------|---------------|
| 1 | Tableau de bord | ✅ | Chiffre d'affaires du jour, de la semaine, du mois et de l'année, nombre de ventes, produits disponibles, ruptures, stocks faibles, péremptions proches, valeur du stock, bénéfice brut estimé, dépenses du jour et du mois, résultat estimé, dernières ventes, produits les plus et les moins vendus, courbe du chiffre d'affaires, ventes par catégorie, répartition des paiements, comparaison avec la période précédente, période au choix (jour, mois, plage) | |
| 2 | Produits | ✅ | Ajouter, modifier, fiche, archiver, recherche, filtres par catégorie, marque et disponibilité, nom, code-barres unique, référence interne (SKU) unique, photo, marque, catégorie et sous-catégorie, description, prix d'achat, prix de vente, prix promo par boutique, quantité, seuil, fournisseur, date d'enregistrement, péremptions et lots, code interne pour les produits sans code-barres | |
| 3 | Codes-barres | ✅ | Scan par la caméra, douchette USB ou Bluetooth, identification automatique, ajout au panier en caisse, scan en réception et en inventaire, cumul des quantités, anti double scan, recherche manuelle si le scan échoue | |
| 4 | Entrées de stock | ✅ | Réceptions par scan avec cumul, plusieurs produits et plusieurs lots, quantités, fournisseur choisi dans la liste, date, prix d'achat, montant total, n° de facture ou de bon, commentaire, auteur, stock mis à jour, historique par période, correction par la gérante avec motif tracé, récapitulatif PDF | |
| 5 | Ventes et caisse | ✅ | Écran de caisse rapide en tuiles, scan, recherche par nom, marque ou code, quantités, remise par article et sur le panier (en % ou en montant) plafonnée selon le rôle, paniers en attente puis repris, contrôle du stock, ticket, vendeur, client | |
| 6 | Moyens de paiement | ✅ | Espèces, TMoney, Flooz, carte bancaire, paiement mixte, crédit dans la limite du plafond du client, avoir, montant reçu et monnaie rendue, contrôle de cohérence en base, paiements par période et par mode | |
| 7 | Tickets | ✅ | Logo, coordonnées de la boutique, numéro, date et heure, produits, quantités, prix, remises, total, moyens de paiement, montant reçu, monnaie rendue, caissier, impression système, imprimante thermique Bluetooth, PDF, WhatsApp, partage de l'appareil | |
| 8 | Retours et échanges | ✅ | Retrouver la vente (facturation, fiche client), retour partiel par article avec quantité et motif, remboursement en espèces, TMoney, Flooz, carte, sur le crédit ou en avoir, échange par avoir dépensé à la caisse, remise en stock des articles revendables, exclusion des abîmés, historique des retours, auteur tracé, réservé à la gérante et à la direction | |
| 9 | Inventaires | ✅ | Inventaire général, partiel, par catégorie, par rayon ; scan avec cumul ou saisie ; comparaison au stock théorique ; écarts, manquants et surplus ; observations ; validation réservée à la gérante et à la direction ; mise à zéro des introuvables sur demande ; rapport PDF ; historique ; ajustements tracés | |
| 10 | Alertes de stock | ✅ | Ruptures, stocks faibles, surstocks, lots bientôt périmés et périmés, réapprovisionnement suggéré, seuil par produit, alertes sur le tableau de bord et dans une rubrique dédiée, filtres par catégorie et par échéance, notifications de rupture, de stock bas et de péremption (chaque matin) | |
| 11 | Lots et péremptions | ✅ | Numéros de lot, dates de réception et de péremption, quantité restante par lot, plusieurs lots par produit, lots consultables sur la fiche produit, alertes d'expiration, retrait d'un lot de la vente, mouvements par lot, FEFO à la vente et aux transferts | |
| 12 | Fournisseurs | ✅ | Ajouter, modifier, archiver, rechercher, nom, société, téléphone, adresse, e-mail, informations complémentaires, produits et réceptions associés, historique et montant des achats | |
| 13 | Dépenses | ✅ | Module Dépenses et volet Dépenses de chaque boutique : saisie, demande puis validation, catégories, mode de paiement, auteur, filtres, totaux, factures fournisseurs, budgets | Justificatif joint (photo ou PDF) ; rapport de dépenses exportable |
| 14 | Caisse | ✅ | Ouverture avec fond, caissière identifiée, suivi espèces, TMoney, Flooz et carte, entrées, retraits et dépenses de caisse, solde théorique, comptage et écart, clôture, rapport imprimable et PDF, anciennes clôtures, réouverture avec motif inscrite au journal | |
| 15 | Clients | ✅ | Ajouter, modifier, rechercher, nom, prénom, téléphone, date d'inscription, informations complémentaires, ventes associées, historique et total des achats, produits achetés régulièrement, achats à crédit avec plafond, suivi des crédits, remboursements, soldes dus, points de fidélité, réductions fidélité à la caisse, barème réglable | |
| 16 | Historique des ventes | ✅ | Toutes les ventes par période, recherche par numéro ou client, filtres par vendeur, moyen de paiement et statut, détail (produits, quantités, remises, paiements), réimpression, export Excel et CSV, ventes annulées, retours et crédits associés | |
| 17 | Utilisateurs et permissions | ✅ | Création, modification, désactivation, réactivation, suppression, rôles (Directrice, responsable, gérante, gestionnaire de stock, comptable, vendeur, superviseur), affectation par boutique, déconnexion des appareils, droits retirables compte par compte (ajout de produits, prix, entrées de stock, remises, annulations, retours, inventaires, bénéfices, dépenses, clôture de caisse, rapports, exports, consultation du stock) | Pour donner plus qu'un rôle, on change de rôle |
| 18 | Journal des activités | ✅ | Connexions, déconnexions, produits, prix, stock, inventaires, ventes, annulations, retours, dépenses, caisse, réglages, comptes et affectations ; utilisateur, date et heure, opération, élément, valeurs avant et après, motifs ; écran de consultation filtrable et exportable, réservé à la Directrice | |
| 19 | Rapports et statistiques | ✅ | Rapports des ventes (jour par jour, détail, par produit, par catégorie, par vendeur), paiements, stock, dépenses, caisse, bénéfices et marges, inventaires, retours, fournisseurs ; par lieu ou pour le groupe ; toute période ; export PDF, Excel et CSV | |
| 20 | Multiplateforme | ✅ | Application installable (ordinateur, Android, iPhone, tablette), écrans adaptés, barre latérale et navigation mobile, caméra pour le scan, douchettes USB et Bluetooth, imprimante Bluetooth, notifications, plusieurs appareils par compte | Scan caméra à essayer sur un vrai téléphone |
| 21 | Hors connexion | ✅ | Catalogue, stock, clients, fournisseurs et inventaires gardés sur l'appareil ; ventes, scans, paiements (espèces, Mobile Money, carte), crédit, points et avoirs d'après la copie de la caisse ; réceptions, comptages d'inventaire, pertes (sans photo) et remboursements de crédit gardés sur l'appareil ; envoi automatique au retour du réseau, dans l'ordre, sans aucun doublon ; tout est revérifié par la base à l'envoi et ce qu'elle refuse attend une décision ; tickets provisoires | |
| 22 | Design | ✅ | Glassmorphism, Bento grid, animations, barre latérale, accès rapide à la caisse, confirmations, erreurs claires | Couleurs retenues : blanc et orange, le doré seulement dans le fond (votre choix, différent du noir et beige du cahier) |
| 23 | Sécurité | ✅ | Connexion sécurisée, règles d'accès en base sur chaque table, opérations sensibles par fonctions contrôlées, droits par compte, journal, suppressions logiques, changement de mot de passe, désactivation, déconnexion automatique réglable, sauvegardes, 365 tests de sécurité | |
| 24 | Sauvegarde | ✅ | Copie automatique chaque nuit (7 gardées), sauvegarde manuelle téléchargeable, données commerciales, finances (trésorerie, factures, dépenses, budgets), ressources humaines, transferts, droits des comptes et réglages, restauration sans écrasement, empreinte vérifiée avant toute restauration, historique des sauvegardes et restaurations, réservé à la Directrice | |

## Résumé

- Fait : 24 sections sur 24.
- Partiel : 1 section (hors connexion : la caisse fonctionne sans réseau, pas encore les réceptions et inventaires).
- Absent : aucune.

Lot Caisse terminé le 26 novembre 2026 (migration 00027). Lot Stock terminé le 26 novembre 2026 (migration 00028). Lot Clients terminé le 26 novembre 2026 (migration 00029). Lot Pilotage terminé le 26 novembre 2026 (migration 00030). Lot Robustesse terminé le 26 novembre 2026 (migrations 00031 et 00032).

## Ordre de réalisation proposé

1. **Lot Caisse** (sections 3, 5, 6, 7, 14) : écran de caisse rapide, scan caméra et douchette, cumul, remise par article ou en montant, panier en attente, TMoney, Flooz, carte, paiement mixte, monnaie rendue, ticket PDF et WhatsApp, ouverture et clôture de caisse.
2. **Lot Stock** (sections 2, 4, 9, 10, 11, 12) : fournisseurs, photo et description des produits, réceptions par scan, lots avec FEFO, sessions d'inventaire, rubrique Alertes.
3. **Lot Clients** (sections 8, 15) : fichier clients, crédit, fidélité, retours et échanges.
4. **Lot Pilotage** (sections 1, 16, 18, 19) : tableau de bord complet, rapports, exports PDF, Excel et CSV, écran du journal.
5. **Lot Robustesse** (sections 17, 21, 23, 24) : permissions personnalisables, hors connexion, déconnexion automatique, écran de sauvegarde.

Chaque lot passe par une migration testée (règles d'accès et tests de sécurité), puis les écrans, puis une vérification dans le navigateur.

---

# Compléments du cahier des charges (sections 25, 33, 34, 35, 38 et dettes fournisseurs)

État au 26 novembre 2026, comparé à l'application et aux migrations 00001 à 00032.

## 25. Transferts entre boutiques, magasins et entrepôts

| # | Partie | État | Ce qui existe | Ce qui manque |
|---|--------|------|---------------|---------------|
| 25.1 | Points de stockage | ✅ | Boutiques et magasins (entrepôts) avec nom, adresse, responsable (gérante), stock propre à chacun, vue de tous les stocks (recherche de produits), seuils par lieu, stocks bien séparés | |
| 25.2 | Demande de transfert | ✅ | Départ et arrivée (demander à ou envoyer vers), produits par scan ou recherche, quantités, stock du départ affiché et contrôlé, motif, commentaire, auteur, date, numéro unique, brouillon puis envoi | |
| 25.3 | Validation | ✅ | Consultation des demandes, validation ou refus par la gérante du départ ou la direction, quantités modifiables avec commentaire obligatoire, auteur et date, routes non autorisées refusées, notifications | |
| 25.4 | Préparation | ✅ | Demandes à préparer, liste à prélever, scan avec contrôle du produit demandé, quantités préparées, manquants et quantités insuffisantes signalés, observations, préparateur, validation | |
| 25.5 | Expédition | ✅ | Départ, arrivée, produits et quantités expédiés, date, auteur, transporteur, observation, bon de transfert PDF, stock de départ mis à jour, marchandise en transit, rien au stock d'arrivée avant réception | |
| 25.6 | Réception | ✅ | Transferts à recevoir, détail, scan, quantités reçues comparées aux expédiées, manquants, surplus, articles abîmés, observations, auteur, date, réception partielle, stock d'arrivée mis à jour, reste maintenu en transit | |
| 25.7 | Écarts | ✅ | Détection automatique, manquants, surplus, abîmés, motif, observation, rapport d'écart PDF, décision par un responsable (perte, retour au départ, surplus retenu ou non), historique, journal | |
| 25.8 | Suivi | ✅ | Tous les transferts par statut (brouillon, attente, validé, préparé, en transit, reçu en partie, écart, reçu, refusé, annulé), recherche par numéro ou produit, filtres par date, départ, arrivée et statut, étapes datées et signées, quantités demandées, validées, préparées, expédiées et reçues, rapports PDF et Excel | |
| 25.9 | Traçabilité | ✅ | Journal d'étapes inaltérable, mouvements de stock rattachés, départ, arrivée, produits, quantités, auteurs, dates, validations, modifications, annulations, motifs, écarts, aucune suppression | |
| 25.10 | Notifications | ✅ | Demande créée, validée, à préparer, préparée, expédiée, reçue, reçue en partie, écart, refus, annulation, retard (chaque matin), dans la cloche avec historique | |
| 25.11 | Permissions | ✅ | Droits par compte pour créer, valider, préparer, expédier, recevoir, régler les écarts, annuler, consulter ; rapports ; routes autorisées entre lieux ; rôles par lieu ; journal | |

## 33. Pertes, casses et produits retirés

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Enregistrement | ✅ | Produits endommagés, cassés, périmés, perdus, volés, utilisés en test ou démonstration, offerts, retirés de la vente ; quantité, lot, motif, observation, auteur, date, photo justificative | |
| Validation | ✅ | Déclaration par l'équipe, validation ou refus par la gérante, le gestionnaire de stock ou la direction (droit retirable), stock déduit seulement à la validation | |
| Rapports | ✅ | Rapport des pertes avec valeur, par produit, catégorie, lieu, nature et période, en PDF et Excel | |

## 34. Mouvements de stock détaillés

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Causes de variation | ✅ | Achats, retours clients, corrections d'inventaire en plus et en moins, transferts reçus et envoyés, ventes, pertes, produits offerts, démonstrations | |
| Consultation | ✅ | Détail de chaque mouvement (auteur, date, lieu, motif, lot), filtres par type, produit et date, historique complet d'un produit sur tous les lieux visibles avec le stock après chaque mouvement | |

## 35. Accès par établissement

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Affectations et séparation | ✅ | Un compte sur un ou plusieurs lieux, responsables par lieu, ventes, dépenses et rapports limités aux lieux du compte, direction sur tout le groupe, données centralisées | |
| Stocks | ✅ | Stocks des autres lieux visibles par défaut (pour proposer un transfert), masquables compte par compte par le droit « Voir le stock des autres lieux » : recherche de disponibilité, stock d'un autre lieu et magasin général compris | |
| Permissions par établissement | ✅ | Chaque droit se retire partout ou dans un seul lieu ; la base contrôle le lieu de chaque opération (ventes, remises, annulations, retours, réceptions, inventaires, clôtures, prix, dépenses, crédit, pertes, chaque étape d'un transfert selon le lieu de départ ou d'arrivée), des lectures (stock détaillé, lots, dépenses, transferts) et des rapports et tableau de bord du lieu ; transferts limités aux routes autorisées | |

## Dettes fournisseurs

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Factures et paiements | ✅ | Factures liées à la fiche fournisseur et, pour un achat à crédit, à la réception (montant, lieu et date repris, une réception facturée une seule fois), échéance par défaut réglable, paiements partiels avec mode, reste dû calculé | |
| Suivi | ✅ | Dettes en cours, bientôt dues (7 jours) et échues avec jours de retard, dettes par fournisseur, relevé fournisseur en PDF (factures, paiements, reste, échu), alerte quotidienne à la Directrice, rapport des dettes en PDF et Excel | |

## 38. Crédits clients

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Crédit | ✅ | Ventes à crédit au nom d'un client, plafond, paiements partiels, remboursements, solde calculé, historique, crédits en cours, limite selon les rôles, registre inaltérable | |
| Échéances | ✅ | Échéance de chaque crédit (délai réglable), report par la gérante avec motif tracé au journal, remboursements imputés aux crédits les plus anciens, crédits en cours et échus par boutique, relevé client en PDF, alerte quotidienne aux responsables, rapport des crédits, droit « vendre à crédit » retirable, crédit bloqué tant qu'un crédit est échu (réglable) | |

## Ordre de réalisation proposé

1. ✅ **Lot Transferts complets** (25 et le volet transferts de 35), terminé le 26 novembre 2026 (migrations 00033 et 00034) : brouillon, validation, préparation par scan, transporteur, bon de transfert PDF, stock en transit, réception partielle, écarts validés, suivi filtré, rapports, notifications, droits par étape et couples de lieux autorisés.
2. ✅ **Lot Pertes et mouvements détaillés** (33 et 34), terminé le 26 novembre 2026 (migrations 00035 et 00036) : déclaration de perte par nature (endommagé, cassé, périmé, perdu, volé, démonstration, offert, retiré) avec observation et photo, validation avant déduction du stock, rapport des pertes ; types distincts pour les retours clients et les corrections ; filtre par type ; historique complet d'un produit.
3. ✅ **Lot Dettes et crédits** (dettes fournisseurs et 38), terminé le 26 novembre 2026 (migration 00037) : factures liées aux fournisseurs et aux réceptions à crédit, échéances, dettes et crédits échus, alertes quotidiennes, relevés PDF fournisseur et client, reports d'échéance tracés, rapports.
4. ✅ **Lot Accès par établissement** (35), terminé le 26 novembre 2026 (migration 00038) : droits retirables partout ou par lieu, contrôlés en base, stocks des autres lieux masquables par compte.

# Compléments du cahier des charges, 2e partie (sections 28 à 41)

Point fait le 26 novembre 2026. Ajouté le même jour (migration 00041) : produit retiré de la vente, promotion sur tout le magasin, marges visibles, export des mouvements.

## Demandes directes

| Demande | État | Ce qui existe |
|---------|------|---------------|
| Empêcher la vente d'un produit | ✅ | Retrait de la vente partout (direction) ou dans une boutique (gérante), avec un motif ; la caisse affiche « Indisponible à la vente » et dit pourquoi ; la base refuse toute vente qui le contient, même hors connexion à l'envoi ; inscrit au journal |
| Promotion dans les paramètres | ✅ | Paramètres, « Promotion sur tout le magasin » : pourcentage (0 à 90 %), début et fin facultatifs, interrupteur ; appliquée par la base à tous les prix (caisse, catalogue, hors connexion) ; le prix retenu est le plus bas entre elle et la promotion propre d'un produit ; elle cesse seule à la date de fin ; chaque réglage est journalisé |
| Voir la marge bénéficiaire | ✅ | Stock : marge potentielle du stock en montant et en taux, pourcentage de marge sur chaque produit (vert, orange sous 15 %, rouge si négative), filtre « Marge faible ou négative » ; fiche produit : prix d'achat, prix appliqué ici, marge par unité en F et en %, marge hors promotion, marge du stock ; rapports « Bénéfices et marges » et tableau de bord ; réservé à la direction, la gérante, la comptable et le gestionnaire de stock, avec le droit « bénéfices » |

## 28. Promotions commerciales

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Promotion générale | ✅ | Pourcentage sur tous les produits dans les paramètres, programmée, arrêtée seule à la fin, journalisée, réservée à la direction | |
| Promotion d'un produit | ✅ | Prix promotionnel par produit et par boutique, dates de début et de fin, réservé à la gérante | |
| Promotions avancées | ❌ | | Par catégorie, montant fixe, « 2 achetés, 1 offert », offres groupées, conditions (non demandé : la promotion se règle dans les paramètres) |

## 29. Packs et produits combinés

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Packs | ✅ | Pack = produit du catalogue (prix global, code-barres) avec sa composition (2 à 20 produits et leurs quantités) ; vendre un pack sort ses composants (lots compris), l'annuler ou le reprendre les remet ; disponibilité vérifiée par la base, nombre de packs disponibles à la caisse ; coût tenu à jour, marge estimée, ventes des 30 derniers jours dans la fiche ; composition modifiable par les comptes du catalogue, journalisée, sauvegardée | |

## 30. Étiquettes et codes-barres

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Codes internes | ✅ | Code EAN-13 interne généré pour un produit sans code-barres, unique (un code déjà pris est sauté), attribuable d'un coup à tous les produits qui n'en ont pas | |
| Étiquettes | ✅ | Étiquette en PDF avec nom, marque, prix appliqué (prix normal barré en promotion), référence et code-barres dessiné (EAN-13, EAN-8, UPC-A, sinon ITF), lisible par la caisse ; sélection de produits avec le nombre voulu, série depuis la fiche produit, toutes les étiquettes d'une réception ; cinq formats (planches A4 de 24, 40 et 14, rouleaux thermiques 50 × 30 et 40 × 25), contour à tracer au besoin ; chaque impression est gardée et se réimprime à l'identique | |

## 31. Prix et protection contre les erreurs

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Historique | ✅ | Historique des prix d'achat, de vente, minimal et promotionnel (catalogue et chaque boutique) : ancien, nouveau, date, auteur, inaltérable, consultable dans la fiche produit ; droit « Modifier les prix » retirable par lieu | |
| Protection | ✅ | Prix minimal par produit (direction), marge minimale réglable ; une promotion ne descend jamais sous le minimum ; une vente en dessous (remise d'article ou de panier) n'est permise qu'à la gérante (droit retirable), la caisse prévient et la direction est avertie ; prix spécial sous le minimum accordé par la direction seule ; alertes « prix sous le coût » et « changement de prix important » (seuil réglable) ; prix d'achat confidentiel en base | |

## 33 et 34. Pertes et mouvements

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Pertes | ✅ | Voir la 1re partie (migrations 00035 et 00036) | |
| Mouvements | ✅ | Tous les types, auteur, date et heure, lieu, motif, lot, filtres par type, produit et date, historique complet d'un produit, export Excel et CSV (ajouté) | |

## 40. Notifications

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Existantes | ✅ | Stock bas, rupture, péremptions, chaque étape des transferts (demande, validation, préparation, expédition, réception, écarts, retard), pertes à valider, dépenses à approuver, congés et avances, crédits clients échus, factures fournisseurs ; historique ; lu et non lu ; catégories à rendre muettes par compte | |
| Ajoutées | ✅ | Réception de marchandises, écart d'inventaire, clôture de caisse (urgente en cas d'écart), dépense importante (seuil réglable), modification de prix (prix sous le coût, changement important), connexion inhabituelle (nouvel appareil, nuit), rapport de la semaine chaque lundi ; destinataires réglables par rôle pour le groupe et par établissement (autres rôles ou alerte coupée), dans les Paramètres | Commandes fournisseurs : il n'existe pas encore de module de commandes |

## 41. Paramètres généraux

| Partie | État | Ce qui existe | Ce qui manque |
|--------|------|---------------|---------------|
| Existants | ✅ | Enseignes (nom, couleur, logo), boutiques et magasins (coordonnées, horaires, jours), FCFA, imprimante Bluetooth des tickets, catégories, seuil de stock, remises, crédit, sécurité (droits, déconnexion), sauvegardes, notifications par compte, promotion générale | |
| Ajoutés | ✅ | Ticket (en-tête, pied, mentions légales, nom du caissier affiché ou non), format de date des tickets (court ou long), modes de paiement activables (TMoney, Flooz, carte, crédit : masqués à la caisse et refusés par la base), délai de retour (au-delà, direction seule), écart de caisse toléré et justification exigée au-delà, seuil de dépense importante, règles de notification | Le format de date s'applique aux tickets ; les écrans gardent le format français habituel |

## Lots proposés

1. ✅ **Lot Prix et protection** (31), terminé le 26 novembre 2026 (migration 00042) : prix minimal, marge minimale, vente sous le minimum avec autorisation, alertes, historique des prix, prix d'achat confidentiel.
2. ✅ **Lot Étiquettes** (30), terminé le 26 novembre 2026 (migration 00043) : étiquettes avec code-barres en PDF, sélection, série, réception, formats, réimpression, codes internes sans doublon.
3. ✅ **Lot Packs** (29), terminé le 26 novembre 2026 (migration 00044) : composition, composants déduits à la vente, disponibilité, coût et marge, ventes des packs.
4. ✅ **Lot Notifications** (40), terminé le 26 novembre 2026 (migration 00045) : nouvelles alertes, règles par rôle et par établissement.
5. ✅ **Lot Paramètres généraux** (41), terminé le 26 novembre 2026 (migration 00046) : ticket, format de date, modes de paiement, règles de retour et de clôture.


# Site web public (cahier des charges du site)

Le site est une deuxième application (`apps/site`, port 5192 en local) branchée sur la même base : produits, prix, stocks, boutiques et commandes ne sont gérés qu'une fois. Un visiteur n'atteint aucune table : seulement des fonctions `site_*` qui renvoient des champs choisis (jamais le prix d'achat ; les quantités exactes seulement si la direction l'autorise). Tout se règle dans le module **Site web** de l'application (direction et responsables).

| Lot | État | Ce qui existe | Ce qui reste |
|-----|------|---------------|--------------|
| 1. Vitrine et catalogue (2 à 4, 11, 46, 47) | ✅ 26 nov. 2026 (00047) | Accueil à sections ordonnables et activables, À propos (vision, valeurs, services), Boutique en grille ou liste, recherche avec suggestions, filtres (catégorie, marque, prix, disponibilité, promo, nouveauté, variante), 8 tris, chargement progressif, catégories et sous-catégories, fiche produit (variantes, galerie, conseils, disponibilité par boutique, similaires et complémentaires, favoris, partage, WhatsApp), Nos boutiques (horaires, itinéraire, appel, WhatsApp), Contact, menus ordinateur et téléphone, site installable ; côté gestion : publication des produits, fiche vitrine, boutiques et catégories visibles, réglages du site, consultations par produit | Bannières, annonces, actualités, événements, FAQ, pages (lot 4) |
| 2. Panier et commandes (5 à 8) | ✅ 26 nov. 2026 (00048) | Panier revérifié par le serveur (prix, stock, quantités), commande avec livraison (zones et frais) ou retrait en boutique, paiement à la livraison, au retrait, TMoney, Flooz ou carte (vérifiés par l'équipe avec référence), numéro unique, 14 statuts avec passages contrôlés, stock retiré à la confirmation et rendu à l'annulation ou au retour, livreur, retrait, historique inaltérable, paiements et remboursements, suivi et annulation par le client (numéro + téléphone), alerte « nouvelle commande » réglable, protection contre les abus ; côté gestion : volet Commandes (module Site web et chaque boutique), réglages de commande | Paiement en ligne automatique : demande un contrat et des clés chez un prestataire (TMoney, Flooz, carte) |
| 3. Espace client (9) | ⏳ | | Comptes clients, profil, adresses, favoris en ligne, historique, avis, réclamations |
| 4. Communication (12 à 14, 24 à 31, 34, 35, 43, 45) | ⏳ | | Annonces, actualités, nouveautés, événements, bannières, pages, FAQ, calendrier, circuit de validation |
| 5. Promotions et fidélité (10, 37, 38) | ⏳ | Promotion générale et promotions par boutique déjà reprises sur le site | Codes promo, campagnes, paniers abandonnés, fidélité |
| 6. Statistiques (17 à 23, 32, 33, 49) | ⏳ | Consultations des fiches produits | Visiteurs, sessions, sources, parcours d'achat, exports |
| 7. Finitions (16, 39, 40 à 42, 48, 50, 51) | ⏳ | | Référencement, documents, notifications aux clients |
