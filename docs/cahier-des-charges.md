CAHIER DES CHARGES FONCTIONNEL ET ERGONOMIQUE
PROJET : MAXI COSMÉTIQUE
VERSION : 1.0

==================================================
1. PRÉSENTATION GÉNÉRALE DU PROJET
==================================================

1.1. Contexte

MAXI COSMÉTIQUE est un projet de développement d'une plateforme numérique intégrée destinée à centraliser la gestion commerciale, administrative, opérationnelle et communicationnelle de plusieurs boutiques et secteurs d'activités.

La plateforme doit permettre de gérer plusieurs établissements commerciaux, dont certains portent le nom MAXI COSMÉTIQUE et d'autres disposent de leurs propres enseignes et identités visuelles.

Le système devra fonctionner à partir d'une infrastructure centralisée tout en permettant à chaque boutique de disposer de son propre espace de gestion, de ses employés, de ses stocks, de ses ventes et de ses paramètres commerciaux.

La solution comprendra :
- Une application installable sur Android et iOS.
- Une application installable sur ordinateur PC et Mac.
- Une interface web d'administration centralisée.
- Un site web public intégrant une boutique en ligne.
- Un système de communication interne avec messagerie instantanée.
- Un système de notifications push.
- Un espace de publication d'annonces, d'offres d'emploi et de concours.

1.2. Objectif général

Concevoir et développer une plateforme numérique moderne, évolutive et sécurisée permettant de gérer plusieurs boutiques depuis un système centralisé, d'automatiser les opérations commerciales, de faciliter la communication entre les équipes et de développer les activités commerciales à travers une boutique en ligne.

1.3. Objectifs spécifiques

- Centraliser la gestion de toutes les boutiques.
- Faciliter la gestion des produits et des catégories.
- Automatiser le suivi des stocks.
- Gérer les ventes et les opérations de caisse.
- Faciliter les transferts de marchandises entre boutiques.
- Centraliser les comptes des employés.
- Mettre en place une messagerie professionnelle instantanée.
- Permettre aux responsables de transmettre des instructions.
- Mettre en place des notifications push en temps réel.
- Développer un espace e-commerce multi-boutiques.
- Permettre la publication d'annonces et d'offres d'emploi.
- Organiser des concours et campagnes promotionnelles.
- Produire des tableaux de bord et des rapports décisionnels.

==================================================
2. PLATEFORMES ET COMPATIBILITÉ
==================================================

2.1. Application mobile

L'application devra être installable sur :
- Android.
- iPhone et iPad sous iOS/iPadOS.

Elle devra être adaptée aux différentes tailles d'écran et permettre l'utilisation des fonctionnalités principales sans passer par un navigateur.

L'application devra pouvoir être distribuée sur Google Play Store et Apple App Store.

2.2. Application pour ordinateur

La solution devra également être installable sur :
- Windows 10 et Windows 11.
- macOS.

L'application devra proposer une interface adaptée aux écrans d'ordinateur, avec une navigation latérale, des tableaux de gestion, des graphiques et des espaces de travail optimisés.

Une version web accessible depuis les navigateurs modernes devra également être disponible.

2.3. Application web progressive

Une version PWA devra être envisagée pour permettre l'installation depuis les navigateurs compatibles.

Elle devra proposer :
- Une icône sur l'écran d'accueil.
- Une ouverture en mode application.
- Une expérience responsive.
- La réception des notifications Web Push sur les appareils compatibles.
- Une gestion adaptée des connexions instables.

2.4. Synchronisation

Toutes les plateformes devront partager les mêmes données à travers un système centralisé.

Une opération réalisée sur mobile devra être immédiatement répercutée sur les interfaces web et les autres appareils autorisés.

==================================================
3. IDENTITÉ VISUELLE ET EXPÉRIENCE UTILISATEUR
==================================================

3.1. Direction artistique

L'interface doit être exceptionnelle, élégante, moderne, premium et professionnelle.

Le design devra associer principalement :
- Bento Grid Design.
- Glassmorphism.
- Micro-interactions.
- Animations fluides.
- Effets de profondeur.
- Transitions élégantes.
- Compositions asymétriques maîtrisées.
- Typographie moderne et lisible.

L'application ne doit pas ressembler à un tableau de bord administratif classique ou à un simple template commercial.

Elle devra avoir une identité visuelle forte, cohérente et immédiatement reconnaissable.

3.2. Bento Grid Design

Utiliser une organisation en cartes de différentes dimensions pour structurer les interfaces.

Les cartes pourront présenter :
- Chiffres clés.
- Ventes journalières.
- Évolution des recettes.
- Stocks critiques.
- Dernières commandes.
- Activités récentes.
- Notifications.
- Conversations.
- Statistiques commerciales.

Les cartes devront avoir des proportions variées et une hiérarchie visuelle claire.

3.3. Glassmorphism

Utiliser des surfaces vitrées élégantes :
- Transparence maîtrisée.
- Flou d'arrière-plan.
- Bordures fines et lumineuses.
- Ombres douces.
- Superposition des éléments.
- Effets de profondeur.

Le Glassmorphism devra rester lisible et ne pas nuire à l'accessibilité.

Il sera particulièrement utilisé pour les cartes statistiques, les fenêtres modales, les panneaux flottants, les menus contextuels et certains éléments du tableau de bord.

3.4. Animations et interactions

Prévoir :
- Animations d'ouverture et de fermeture des fenêtres.
- Transitions entre les pages.
- Apparition progressive des cartes.
- Animations des chiffres statistiques.
- Effets de survol sur ordinateur.
- Effets tactiles sur mobile.
- Indicateurs de chargement élégants.
- Animations des notifications.
- Transitions de navigation.
- Animation des messages entrants.
- Feedback visuel après chaque action.
- Animations de validation et de succès.

Les animations doivent être fluides, discrètes et professionnelles.

Prévoir une réduction des animations pour les utilisateurs qui préfèrent les mouvements limités.

3.5. Responsive Design

L'interface devra s'adapter intelligemment aux :
- Smartphones.
- Tablettes.
- Ordinateurs portables.
- Écrans de bureau.
- Écrans haute résolution.

Sur mobile, privilégier une navigation inférieure et des cartes verticales.

Sur ordinateur, privilégier une barre latérale, une zone de travail étendue et des tableaux plus détaillés.

3.6. Thèmes

Prévoir :
- Mode clair.
- Mode sombre.
- Personnalisation des couleurs selon les préférences.
- Conservation du thème choisi.

3.7. Identité des boutiques

Chaque boutique pourra disposer de :
- Son propre nom.
- Son logo.
- Ses couleurs.
- Ses coordonnées.
- Ses informations commerciales.

L'identité visuelle globale de MAXI COSMÉTIQUE devra toutefois rester cohérente avec l'écosystème général.

==================================================
4. AUTHENTIFICATION ET GESTION DES UTILISATEURS
==================================================

4.1. Comptes centralisés

Chaque employé devra posséder un compte unique pour toute l'organisation.

Un même utilisateur pourra être affecté à plusieurs boutiques sans devoir créer plusieurs comptes.

4.2. Fonctionnalités

- Création de comptes.
- Connexion sécurisée.
- Déconnexion.
- Mot de passe oublié.
- Réinitialisation du mot de passe.
- Modification du profil.
- Photo de profil.
- Modification du numéro de téléphone.
- Modification de l'adresse électronique.
- Gestion des appareils connectés.
- Suspension et réactivation des comptes.
- Historique des connexions.
- Gestion des sessions.

4.3. Rôles utilisateurs

Prévoir les profils suivants :

ADMINISTRATEUR GÉNÉRAL :
- Accès à toutes les boutiques.
- Création et suppression des boutiques.
- Gestion des utilisateurs.
- Gestion des permissions.
- Supervision des ventes.
- Supervision des stocks.
- Accès aux rapports globaux.
- Gestion des paramètres généraux.
- Gestion du site public.

RESPONSABLE DE BOUTIQUE :
- Gestion de sa boutique.
- Gestion des employés autorisés.
- Supervision des ventes.
- Gestion des stocks.
- Validation de certaines demandes.
- Gestion des transferts.
- Consultation des rapports de sa boutique.
- Communication avec les autres responsables.

VENDEUR :
- Enregistrement des ventes.
- Consultation des produits autorisés.
- Consultation des stocks autorisés.
- Consultation de son historique de ventes.
- Participation aux conversations autorisées.

GESTIONNAIRE DE STOCK :
- Enregistrement des entrées.
- Gestion des sorties.
- Inventaires.
- Transferts.
- Alertes de stock.

COMPTABLE :
- Consultation des ventes.
- Consultation des paiements.
- Rapports financiers.
- Suivi des caisses.
- Exportation des données autorisées.

CLIENT :
- Création d'un compte client.
- Consultation du catalogue.
- Commandes en ligne.
- Suivi des commandes.
- Participation aux promotions et concours.

4.4. Gestion des permissions

Chaque rôle devra disposer de permissions précises.

Les autorisations pourront être définies par boutique et par module.

Un utilisateur ne devra jamais accéder aux données d'une boutique sans autorisation.

==================================================
5. GESTION MULTI-BOUTIQUES
==================================================

5.1. Création des boutiques

L'administrateur devra pouvoir ajouter une nouvelle boutique directement depuis l'interface.

Informations :
- Nom commercial.
- Enseigne.
- Logo.
- Code de la boutique.
- Adresse.
- Ville.
- Téléphone.
- Responsable.
- Horaires.
- Description.
- Statut.

5.2. Gestion des enseignes

La plateforme devra accepter plusieurs enseignes commerciales différentes.

Certaines boutiques pourront porter le nom MAXI COSMÉTIQUE, tandis que d'autres pourront posséder des noms indépendants.

5.3. Espace individuel

Chaque boutique devra disposer de son propre environnement de gestion.

Les données commerciales devront rester séparées.

5.4. Vue globale

L'administrateur général devra pouvoir consulter :
- Toutes les boutiques.
- Les ventes globales.
- Les stocks globaux.
- Les performances par boutique.
- Les demandes en attente.
- Les activités récentes.
- Les alertes.
- Les commandes en ligne.

5.5. Affectation des employés

L'administrateur pourra affecter un employé à une ou plusieurs boutiques.

Il pourra définir un rôle différent pour chaque affectation.

==================================================
6. TABLEAU DE BORD
==================================================

6.1. Dashboard général

Créer un tableau de bord moderne en Bento Grid.

Afficher :
- Chiffre d'affaires du jour.
- Chiffre d'affaires du mois.
- Nombre de ventes.
- Nombre de commandes.
- Nombre de boutiques actives.
- Nombre d'employés actifs.
- Valeur du stock.
- Produits en rupture.
- Produits proches de la rupture.
- Demandes en attente.
- Dernières notifications.

6.2. Graphiques

Prévoir :
- Évolution des ventes.
- Comparaison des ventes par période.
- Comparaison entre boutiques.
- Produits les plus vendus.
- Répartition du chiffre d'affaires.
- Évolution des commandes.
- Performances commerciales.

6.3. Filtres

Les statistiques devront pouvoir être filtrées par :
- Boutique.
- Enseigne.
- Date.
- Période.
- Catégorie.
- Produit.
- Employé.

6.4. Activité récente

Afficher les dernières opérations :
- Ventes.
- Réceptions.
- Transferts.
- Demandes.
- Commandes.
- Publications.
- Instructions.

==================================================
7. GESTION DES PRODUITS ET CATÉGORIES
==================================================

7.1. Catalogue central

Créer un catalogue commun de produits.

Informations :
- Nom du produit.
- Référence SKU.
- Code-barres.
- Marque.
- Catégorie.
- Sous-catégorie.
- Description.
- Photos.
- Prix d'achat indicatif.
- Caractéristiques.
- Contenance.
- Type de peau concerné, si pertinent.
- Conseils d'utilisation.
- Composition, si renseignée.
- Date de péremption, si applicable.
- Statut.

7.2. Catégories

Prévoir une gestion hiérarchique des catégories.

Exemples :
- Soins du visage.
- Soins du corps.
- Soins capillaires.
- Maquillage.
- Parfums.
- Hygiène.
- Accessoires de beauté.
- Produits pour hommes.
- Produits pour femmes.
- Produits pour bébés.

Les catégories et sous-catégories pourront être créées, modifiées, réorganisées et désactivées.

7.3. Gestion des produits par boutique

Chaque boutique pourra :
- Activer un produit.
- Définir son prix de vente.
- Définir son prix promotionnel.
- Consulter son stock.
- Définir un seuil d'alerte.
- Activer ou désactiver sa vente en ligne.

7.4. Gestion des images

Possibilité d'ajouter plusieurs photos par produit.

Les images devront être optimisées et présentées dans une galerie.

7.5. Recherche

Recherche par :
- Nom.
- Référence.
- Code-barres.
- Marque.
- Catégorie.

Prévoir les filtres et le tri.

==================================================
8. GESTION DES STOCKS ET INVENTAIRES
==================================================

8.1. Stocks par boutique

Chaque boutique devra disposer de son propre stock.

Afficher :
- Quantité disponible.
- Quantité réservée.
- Quantité en attente.
- Seuil minimum.
- Historique des mouvements.

8.2. Entrées de stock

Enregistrer les réceptions de marchandises.

Informations :
- Produit.
- Quantité.
- Fournisseur.
- Prix d'achat.
- Date.
- Utilisateur responsable.
- Référence du document.

8.3. Sorties de stock

Gérer les sorties pour :
- Ventes.
- Pertes.
- Produits endommagés.
- Retours fournisseurs.
- Ajustements d'inventaire.

8.4. Inventaires

Permettre :
- L'inventaire général.
- L'inventaire partiel.
- Le comptage physique.
- La comparaison avec le stock théorique.
- La validation des écarts.
- La génération d'un rapport.

8.5. Alertes

Notifier les responsables lorsque :
- Un produit atteint son seuil minimum.
- Un produit est en rupture.
- Un lot approche de sa date de péremption.

8.6. Transferts entre boutiques

Permettre :
- La création d'une demande de transfert.
- La sélection des produits.
- La validation.
- La préparation.
- L'expédition.
- La réception.
- La confirmation des quantités reçues.

Chaque opération devra être historisée.

==================================================
9. GESTION DES FOURNISSEURS ET APPROVISIONNEMENTS
==================================================

9.1. Fournisseurs

Informations :
- Nom.
- Téléphone.
- Email.
- Adresse.
- Entreprise.
- Produits fournis.
- Historique des achats.

9.2. Commandes d'approvisionnement

Permettre :
- La création d'une commande fournisseur.
- L'ajout des produits.
- La définition des quantités.
- Le suivi des coûts.
- La validation.
- La réception partielle ou totale.

9.3. Historique

Conserver :
- Les commandes.
- Les réceptions.
- Les factures.
- Les paiements.
- Les éventuels retours.

==================================================
10. GESTION DES VENTES ET DES CAISSES
==================================================

10.1. Interface de vente

Créer une interface de caisse moderne et rapide.

Fonctionnalités :
- Recherche de produits.
- Scanner de codes-barres.
- Ajout au panier.
- Modification des quantités.
- Application des réductions autorisées.
- Sélection du client.
- Calcul automatique du total.
- Validation de la vente.
- Génération du reçu.

10.2. Modes de paiement

Prévoir :
- Espèces.
- Mobile Money.
- Carte bancaire.
- Virement.
- Paiement mixte.
- Paiement partiel si autorisé.

10.3. Gestion des caisses

- Ouverture de caisse.
- Fond de caisse.
- Enregistrement des encaissements.
- Décaissements autorisés.
- Clôture.
- Comparaison du montant théorique et réel.
- Rapport de caisse.

10.4. Historique des ventes

Afficher :
- Référence.
- Date.
- Boutique.
- Vendeur.
- Articles.
- Montant.
- Moyen de paiement.
- Statut.

10.5. Annulations et remboursements

Permettre les annulations et remboursements selon les permissions.

Chaque opération devra conserver son historique et générer les mouvements correctifs nécessaires.

==================================================
11. COMMUNICATION ET MESSAGERIE INSTANTANÉE
==================================================

11.1. Objectif

Mettre en place un système de communication interne inspiré de WhatsApp, mais adapté à la gestion professionnelle des boutiques.

11.2. Messagerie privée

Permettre à deux utilisateurs de communiquer directement.

Fonctionnalités :
- Messages texte.
- Images.
- Documents.
- Notes vocales.
- Réponses à un message.
- Réactions.
- Accusés de réception.
- Statuts envoyé, distribué et lu.
- Indicateur de saisie.
- Historique.
- Recherche dans les conversations.

11.3. Groupes

Créer des groupes par :
- Boutique.
- Secteur.
- Équipe.
- Service.
- Projet.
- Direction.

Les administrateurs de groupes pourront ajouter ou retirer des membres et gérer les paramètres.

11.4. Canal général

Créer un espace de communication commun à tous les employés autorisés.

Tous les membres pourront envoyer des messages selon les règles définies par l'administration.

11.5. Canal de direction

Créer un espace réservé aux instructions et communications officielles de la direction.

Les responsables autorisés pourront publier :
- Instructions.
- Informations importantes.
- Changements organisationnels.
- Rappels.
- Annonces internes.

Les employés pourront confirmer la lecture.

11.6. Gestion des messages

- Modifier un message selon les règles définies.
- Supprimer ou retirer un message selon les droits.
- Épingler un message.
- Répondre à un message.
- Partager un document.
- Rechercher une conversation.
- Archiver une discussion.
- Signaler un contenu.

11.7. Présence

Afficher :
- En ligne.
- Hors ligne.
- Dernière connexion.
- En train d'écrire.

La visibilité de la présence devra respecter les paramètres de confidentialité.

==================================================
12. GESTION DES DEMANDES INTERNES
==================================================

Créer un module indépendant de la messagerie.

Types de demandes :
- Demande de transfert.
- Demande de réapprovisionnement.
- Demande de matériel.
- Demande d'assistance.
- Demande administrative.
- Demande de validation.
- Autres demandes personnalisées.

Chaque demande devra comporter :
- Un numéro de référence.
- Un émetteur.
- Une boutique d'origine.
- Un destinataire.
- Une description.
- Une priorité.
- Une date de création.
- Une échéance éventuelle.
- Des pièces jointes.
- Un statut.
- Un historique.

Statuts :
- En attente.
- Acceptée.
- Refusée.
- En cours.
- Terminée.
- Annulée.

Les personnes concernées devront recevoir des notifications.

==================================================
13. GESTION DES INSTRUCTIONS
==================================================

Permettre aux responsables autorisés de diffuser des consignes officielles.

Fonctionnalités :
- Rédaction d'une instruction.
- Définition des destinataires.
- Sélection des boutiques.
- Définition d'une priorité.
- Définition d'une échéance.
- Ajout de pièces jointes.
- Confirmation de lecture.
- Confirmation d'exécution.
- Suivi des retards.
- Historique des instructions.

L'administration devra disposer d'un tableau de suivi des instructions.

==================================================
14. NOTIFICATIONS PUSH
==================================================

14.1. Objectif

Mettre en place un système de notifications comparable à celui de WhatsApp.

Les notifications devront fonctionner sur les appareils compatibles, même lorsque l'application est en arrière-plan.

14.2. Types de notifications

- Nouveau message privé.
- Nouveau message de groupe.
- Nouveau message général.
- Nouvelle instruction.
- Nouvelle demande.
- Réponse à une demande.
- Validation ou refus.
- Alerte de stock.
- Nouvelle commande.
- Changement de statut d'une commande.
- Nouvelle offre d'emploi.
- Publication d'un concours.
- Nouvelle annonce.
- Rappel d'une échéance.

14.3. Fonctionnalités

- Affichage de la notification.
- Nom de l'expéditeur.
- Aperçu du message selon les paramètres de confidentialité.
- Date et heure.
- Icône de notification.
- Redirection vers la page concernée au clic.
- Historique des notifications.
- Marquage comme lu.
- Suppression ou archivage.
- Paramétrage des notifications.
- Activation et désactivation par catégorie.

14.4. Notifications prioritaires

Les notifications importantes de la direction pourront être identifiées visuellement.

Prévoir des niveaux :
- Information.
- Important.
- Urgent.

Les notifications urgentes ne devront pas être abusivement utilisées.

==================================================
15. SITE WEB PUBLIC ET E-COMMERCE
==================================================

15.1. Accueil public

Créer une page d'accueil moderne présentant :
- Identité de la plateforme.
- Boutiques participantes.
- Produits populaires.
- Nouveautés.
- Promotions.
- Catégories.
- Annonces.
- Offres d'emploi.
- Concours.

15.2. Catalogue public

Permettre aux visiteurs de :
- Consulter les produits.
- Rechercher.
- Filtrer par catégorie.
- Filtrer par marque.
- Comparer les prix.
- Consulter les descriptions.
- Consulter les photos.
- Voir les boutiques vendeuses.
- Consulter la disponibilité.

15.3. Multi-vendeurs internes

Toutes les boutiques autorisées pourront publier leurs produits.

Chaque publication devra être rattachée à une boutique.

L'administration pourra valider, modifier ou suspendre une publication.

15.4. Comptes clients

- Inscription.
- Connexion.
- Profil.
- Adresses.
- Historique des commandes.
- Liste de souhaits.
- Suivi des commandes.

15.5. Panier

- Ajouter un produit.
- Retirer un produit.
- Modifier une quantité.
- Consulter les prix.
- Calculer les totaux.
- Consulter les frais de livraison.
- Vérifier la disponibilité.

15.6. Commandes

- Création d'une commande.
- Confirmation.
- Paiement.
- Affectation aux boutiques.
- Préparation.
- Expédition.
- Livraison.
- Retrait en boutique.
- Confirmation de réception.
- Historique.

Les commandes contenant des produits de plusieurs boutiques devront être réparties en sous-commandes afin de permettre leur préparation et leur suivi indépendants.

15.7. Paiements

Prévoir une architecture permettant l'intégration de passerelles de paiement adaptées au marché togolais et aux moyens de paiement disponibles.

Les transactions devront être vérifiées côté serveur.

15.8. Livraison

- Gestion des zones de livraison.
- Frais de livraison.
- Suivi des livraisons.
- Coordonnées du destinataire.
- Statut de livraison.
- Retrait en boutique.

==================================================
16. GESTION DES PROMOTIONS ET FIDÉLITÉ
==================================================

16.1. Promotions

- Réductions par produit.
- Réductions par catégorie.
- Promotions par boutique.
- Promotions globales.
- Codes promotionnels.
- Dates de début et de fin.
- Conditions d'utilisation.

16.2. Fidélité

- Création d'un compte fidélité.
- Attribution de points.
- Historique des points.
- Récompenses.
- Réductions.
- Offres réservées aux membres.
- Consultation du solde.

==================================================
17. OFFRES D'EMPLOI ET RECRUTEMENT
==================================================

Créer un espace public dédié au recrutement.

17.1. Publication des offres

Informations :
- Intitulé du poste.
- Boutique ou service.
- Localisation.
- Description.
- Missions.
- Profil recherché.
- Compétences.
- Type de contrat.
- Date limite.
- Conditions de candidature.

17.2. Candidatures

Les candidats pourront :
- Consulter les offres.
- Déposer leur candidature.
- Envoyer leur CV.
- Ajouter une lettre de motivation.
- Recevoir une confirmation.

17.3. Administration

Les responsables autorisés pourront :
- Publier une offre.
- Modifier une offre.
- Suspendre une offre.
- Consulter les candidatures.
- Changer le statut d'une candidature.
- Contacter les candidats.
- Clôturer le recrutement.

==================================================
18. GESTION DES CONCOURS
==================================================

Créer un espace permettant d'organiser des concours commerciaux et promotionnels.

Fonctionnalités :
- Création d'un concours.
- Titre et description.
- Image de présentation.
- Date de début.
- Date de fin.
- Règlement.
- Conditions de participation.
- Inscription des participants.
- Gestion des participations.
- Désignation des gagnants.
- Publication des résultats.

Prévoir la possibilité de concours avec participation gratuite, tirage au sort ou évaluation par jury.

Les règles devront être transparentes et les modalités conformes aux obligations applicables.

==================================================
19. ANNONCES ET PUBLICATIONS
==================================================

Créer un espace de publication permettant aux boutiques et à l'administration de diffuser des annonces.

Types :
- Annonces commerciales.
- Nouveautés.
- Promotions.
- Événements.
- Informations générales.
- Recrutement.
- Partenariats.

Chaque annonce pourra contenir :
- Un titre.
- Une description.
- Des images.
- Une boutique émettrice.
- Une date de publication.
- Une date d'expiration.
- Un statut de validation.

==================================================
20. ESPACE CONSEILS ET ACTUALITÉS BEAUTÉ
==================================================

Prévoir un espace éditorial public.

Contenu :
- Conseils de soins.
- Conseils capillaires.
- Conseils maquillage.
- Présentation de produits.
- Nouveautés cosmétiques.
- Articles éducatifs.
- Tendances beauté.

Les administrateurs pourront publier des articles illustrés, les classer par catégories et gérer leur visibilité.

==================================================
21. RAPPORTS ET ANALYSES
==================================================

Prévoir un module de reporting.

21.1. Rapports commerciaux

- Ventes journalières.
- Ventes hebdomadaires.
- Ventes mensuelles.
- Ventes annuelles.
- Comparaison entre périodes.
- Comparaison entre boutiques.
- Produits les plus vendus.
- Produits les moins vendus.
- Chiffre d'affaires par catégorie.
- Chiffre d'affaires par vendeur.

21.2. Rapports de stock

- État du stock.
- Produits en rupture.
- Produits à faible stock.
- Mouvements.
- Pertes.
- Produits proches de péremption.
- Valeur du stock.

21.3. Rapports financiers

- Recettes.
- Dépenses enregistrées.
- Paiements.
- Soldes de caisse.
- Marges estimées.
- Remboursements.
- Résultats par boutique.

21.4. Exports

Permettre l'exportation des rapports en :
- PDF.
- Excel.
- CSV.

==================================================
22. HISTORIQUE ET TRAÇABILITÉ
==================================================

Chaque opération sensible devra être enregistrée.

Actions à historiser :
- Connexions.
- Créations.
- Modifications.
- Suppressions logiques.
- Validations.
- Refus.
- Transferts.
- Ventes.
- Remboursements.
- Changements de permissions.
- Instructions.
- Publications.
- Opérations de caisse.

Chaque événement devra préciser l'utilisateur, la date, l'opération et la ressource concernée.

==================================================
23. SÉCURITÉ
==================================================

La plateforme devra intégrer :

- Authentification sécurisée.
- Chiffrement des communications HTTPS.
- Protection des mots de passe.
- Gestion des rôles.
- Gestion des permissions.
- Isolation des données par organisation et boutique.
- Protection contre les accès non autorisés.
- Protection contre les injections SQL.
- Validation des données.
- Limitation des tentatives de connexion.
- Sauvegardes automatiques.
- Journalisation des actions.
- Gestion des sessions.
- Déconnexion à distance.
- Protection des fichiers téléversés.

Les données sensibles devront être accessibles uniquement aux personnes autorisées.

==================================================
24. EXIGENCES NON FONCTIONNELLES
==================================================

- Interface rapide et intuitive.
- Synchronisation des données en temps réel.
- Disponibilité élevée.
- Architecture évolutive.
- Code maintenable.
- Compatibilité mobile et ordinateur.
- Accessibilité.
- Gestion des connexions instables.
- Sauvegardes régulières.
- Restauration des données.
- Optimisation des images.
- Optimisation des requêtes.
- Tests automatisés.
- Documentation technique.
- Surveillance des erreurs.

Les opérations critiques de vente, de paiement et de stock devront être transactionnelles et protégées contre les doublons.

==================================================
25. TECHNOLOGIES DE RÉFÉRENCE
==================================================

> AMENDEMENT DU 13/11/2026 : TECHNOLOGIES RETENUES
>
> La liste ci-dessous était indicative. Pour la sécurité et la rapidité de
> développement, le projet retient :
>
> - BACKEND ET BASE : Supabase (PostgreSQL). Les règles d'accès (RLS) sont
>   appliquées par la base à chaque requête ; l'authentification, le temps réel
>   (remplace WebSocket), le stockage des fichiers et les fonctions serveur sont
>   fournis. Remplace Java / Spring Boot.
> - APPLICATION : une seule application React + TypeScript (Vite), installable
>   (PWA) sur Android, iOS, Windows et macOS, utilisable hors connexion.
> - STORES : la même application emballée avec Capacitor (Google Play,
>   App Store) et Tauri (installeur Windows et macOS).
> - NOTIFICATIONS : Web Push (VAPID), envoyées par la base via la fonction
>   serveur envoyer-push. Firebase Cloud Messaging seulement si l'emballage
>   Capacitor l'exige.
> - STOCKAGE : Supabase Storage (compatible S3), compartiments privés.
> - GRAPHIQUES : Recharts. DÉPLOIEMENT : GitHub et hébergement web (Netlify).
>
> Tout le reste du cahier des charges reste applicable.

Liste d'origine :

APPLICATION MOBILE :
- React Native.
- Expo.
- TypeScript.

APPLICATION ORDINATEUR :
- Application desktop installable via une technologie adaptée, par exemple Electron ou Tauri.
- Réutilisation des interfaces web lorsque cela est pertinent.

APPLICATION WEB :
- Next.js.
- React.
- TypeScript.
- Tailwind CSS.

BACKEND :
- Java 17 ou version LTS supérieure compatible.
- Spring Boot.
- Spring Security.
- Spring Data JPA.
- WebSocket.

BASE DE DONNÉES :
- PostgreSQL.

NOTIFICATIONS :
- Firebase Cloud Messaging.
- Web Push.

STOCKAGE :
- Cloudinary ou stockage compatible S3.

GRAPHIQUES :
- Recharts ou Chart.js.

DÉPLOIEMENT :
- Docker.
- Hébergement cloud.
- GitHub.

Les technologies et leurs versions devront être compatibles et maintenues.

==================================================
26. PRINCIPES D'ARCHITECTURE
==================================================

- Une seule organisation principale extensible.
- Un nombre illimité de boutiques.
- Des comptes centralisés.
- Des permissions par boutique.
- Un catalogue central.
- Des stocks indépendants.
- Des prix configurables par boutique.
- Un backend centralisé.
- Une base de données commune.
- Des interfaces adaptées à chaque plateforme.
- Une synchronisation des données.
- Une architecture modulaire.
- Une séparation entre communication et demandes opérationnelles.
- Une séparation entre notifications internes, WebSocket et notifications push.

==================================================
27. DÉCOUPAGE DU DÉVELOPPEMENT
==================================================

PHASE 1 : FONDATIONS
- Initialisation du projet.
- Authentification.
- Utilisateurs.
- Rôles.
- Boutiques.
- Permissions.

PHASE 2 : GESTION COMMERCIALE
- Catalogue.
- Catégories.
- Stocks.
- Inventaires.
- Fournisseurs.
- Approvisionnements.
- Ventes.
- Caisses.

PHASE 3 : COMMUNICATION
- Messagerie privée.
- Groupes.
- Canal général.
- Instructions.
- Demandes.
- Notifications push.

PHASE 4 : ADMINISTRATION
- Tableau de bord.
- Gestion centralisée.
- Rapports.
- Statistiques.
- Traçabilité.

PHASE 5 : E-COMMERCE
- Site public.
- Catalogue.
- Comptes clients.
- Panier.
- Commandes.
- Paiements.
- Livraison.

PHASE 6 : MARKETING ET OPPORTUNITÉS
- Promotions.
- Fidélité.
- Offres d'emploi.
- Candidatures.
- Concours.
- Annonces.
- Actualités.

PHASE 7 : DÉPLOIEMENT
- Tests fonctionnels.
- Tests de sécurité.
- Tests de compatibilité.
- Tests de notifications.
- Déploiement web.
- Publication Android.
- Publication iOS.
- Distribution desktop.
- Documentation et formation.

==================================================
28. CRITÈRES DE VALIDATION
==================================================

Le projet sera considéré comme fonctionnel lorsque :

1. L'administrateur peut créer plusieurs boutiques avec des noms et logos différents.
2. Un employé peut utiliser un seul compte pour accéder à plusieurs boutiques autorisées.
3. Les permissions sont respectées.
4. Chaque boutique dispose de son propre stock.
5. Les ventes actualisent les stocks.
6. Les transferts sont correctement historisés.
7. Les responsables peuvent communiquer avec les équipes.
8. Les messages sont transmis en temps réel.
9. Les notifications push fonctionnent sur les appareils compatibles.
10. Les instructions peuvent être diffusées et suivies.
11. Les demandes peuvent être traitées et clôturées.
12. Toutes les boutiques autorisées peuvent vendre en ligne.
13. Les commandes sont correctement attribuées.
14. Les paiements sont vérifiés.
15. Les rapports présentent des données cohérentes.
16. Les offres d'emploi peuvent être publiées.
17. Les concours peuvent être organisés.
18. L'application est installable sur Android et iOS.
19. L'application est disponible sur ordinateur.
20. Le site web est accessible depuis les navigateurs modernes.
21. L'interface est responsive.
22. Les animations sont fluides et maîtrisées.
23. Les modes clair et sombre fonctionnent.
24. Les données sont protégées et sauvegardées.

==================================================
29. RÉSULTAT FINAL ATTENDU
==================================================

À la fin du développement, MAXI COSMÉTIQUE devra disposer d'un écosystème numérique complet comprenant :

1. Une application mobile Android.
2. Une application mobile iOS.
3. Une application installable sur Windows.
4. Une application installable sur macOS.
5. Une interface web d'administration.
6. Un site web public.
7. Une boutique e-commerce multi-boutiques.
8. Un système de gestion commerciale.
9. Un système de communication interne.
10. Un système de notifications push.
11. Un espace de recrutement.
12. Un espace de concours.
13. Un espace de publications et annonces.
14. Un système de reporting et d'analyse.

L'ensemble devra fonctionner à partir d'un système centralisé et d'une base de données commune.

==================================================
30. DIRECTIVE FINALE DE DÉVELOPPEMENT
==================================================

Le développement doit respecter strictement le présent cahier des charges.

Ne pas créer une simple interface de démonstration avec des boutons non fonctionnels ou des données fictives présentées comme réelles.

Toutes les fonctionnalités développées devront être reliées à leurs traitements métier et à la base de données.

L'interface devra être particulièrement soignée, avec une direction artistique premium fondée sur le Bento Grid Design, le Glassmorphism, les micro-interactions et des animations fluides.

La priorité sera donnée à l'expérience utilisateur, à la cohérence visuelle, à la rapidité, à la sécurité et à la facilité d'utilisation.

Chaque module devra être développé, testé et validé avant son intégration définitive.

Le système devra être évolutif afin de permettre l'ajout de nouvelles boutiques, enseignes, utilisateurs et fonctionnalités sans refonte générale.

FIN DU CAHIER DES CHARGES.
