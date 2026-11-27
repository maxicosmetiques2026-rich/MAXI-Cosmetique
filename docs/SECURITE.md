# Sécurité de MAXI Cosmétique

Ce document dit ce qui protège l'application, contre quoi, et ce qui reste à faire.
Il sert de référence pour chaque nouveau lot : une fonction qui ne respecte pas ces règles ne part pas en production.

## 1. Les menaces réelles pour une chaîne de boutiques

| Menace | Exemple concret | Ce qui la bloque |
|---|---|---|
| **Fraude en caisse** | un vendeur encaisse 5 000 FCFA, enregistre 3 000 | le prix vient de la base, jamais du téléphone ; remise plafonnée par rôle ; clôture avec écart |
| **Faux paiement Mobile Money** | « le client a payé par MoMo » sans qu'il ait payé | référence de transaction obligatoire et unique ; rapprochement à la clôture |
| **Annulation abusive** | vendre, puis annuler pour garder l'argent | un vendeur ne peut pas annuler ; un gérant annule avec motif, jamais après la clôture ; tout est tracé |
| **Stock trafiqué** | « corriger » le stock pour masquer un vol | le stock est un registre de mouvements inaltérable ; inventaire = mouvement tracé avec auteur |
| **Fuite entre boutiques ou enseignes** | une boutique voit le chiffre d'une autre | règles d'accès (RLS) dans la base, par boutique et par enseigne |
| **Prise de pouvoir** | un vendeur se met « direction » | aucun changement de rôle sur soi-même ; hiérarchie stricte de qui nomme qui |
| **Téléphone perdu, volé ou partagé** | un ancien employé garde l'app | désactiver le compte coupe tout immédiatement, supprime ses sessions et ses abonnements push ; `deconnecter_appareils` déconnecte à distance tous ses appareils ; la déconnexion efface les données locales |
| **Envoi massif dans le chat** | un compte piraté inonde les conversations | 30 messages par minute et par personne au plus, contrôlé par la base |
| **Fausses notifications** | quelqu'un appelle la fonction d'envoi pour diffuser un message | la fonction n'accepte que la base (secret tiré au hasard, gardé dans un schéma inaccessible) et relit elle-même les données ; liens toujours internes à l'app |
| **Notification indiscrète** | un aperçu de message lu sur un téléphone posé au comptoir | aperçu désactivable par chaque employé ; seul l'identifiant part dans la file réseau, jamais le contenu |
| **Vol de mot de passe** | mot de passe noté, deviné, partagé | mot de passe provisoire à changer, 10 caractères minimum, essais limités, pas d'inscription libre |
| **Script malveillant** | une injection dans une page | CSP stricte : seuls nos fichiers et Supabase sont autorisés |

## 2. Les principes appliqués dans le code

1. **La base décide, pas l'écran.** Chaque table a la RLS activée. Masquer un bouton n'est qu'un confort : même un téléphone trafiqué se heurte aux règles de la base.
2. **Pas d'écriture directe sur les données sensibles.** Boutiques, profils, stock, ventes, transferts : uniquement par des fonctions SQL (`security definer`, `search_path` vide) qui vérifient le rôle et le périmètre.
3. **Les registres ne s'effacent pas.** `mouvements_stock` et `journal` refusent modification, suppression et vidage, même pour l'administrateur de la base. Une erreur se corrige par une écriture inverse.
4. **La clé `service_role` ne quitte jamais le serveur.** Elle sert uniquement dans les fonctions `creer-utilisateur` et `envoyer-push`. L'app n'a que la clé publique (`anon`), sans danger par elle-même.
5. **Moindre privilège.** Un vendeur voit ses ventes, pas celles des collègues ; seule la direction lit le journal d'audit.
6. **Tout ce qui compte est tracé.** Création et modification de boutiques, profils, produits, prix, paramètres, transferts, annulations et clôtures : qui, quand, avant, après.
7. **Une fonction n'est ouverte que si elle doit l'être.** Sur Supabase, toute nouvelle fonction est par défaut appelable même sans connexion : chaque migration fait suivre chaque fonction de `revoke execute ... from public, anon` puis du `grant` voulu. Les déclencheurs et outils internes ne sont appelables par personne depuis l'API.
8. **Les secrets restent dans la base.** Le secret d'envoi push et les clés de signature (VAPID) sont générés côté serveur et gardés dans le schéma `prive`, que l'API n'expose pas. Personne n'a à les recopier.

## 3. Hiérarchie des droits

**Organisation retenue par le groupe (15/11/2026)** : trois rôles.

| Rôle | Dans la base | Voit | Peut |
|---|---|---|---|
| **Directrice** | `super_admin` | tout le groupe | tout |
| **Gérante** | affectation `gerant` sur **une** boutique | ventes et stock de sa boutique, **stock du magasin général** | gérer sa boutique : ventes, caisse, stock, prix, transferts |
| **Superviseur** | affectations `superviseur` sur des boutiques ou magasins | ventes, stock, mouvements, clôtures et transferts des lieux confiés | **rien** : lecture seule, refusée par la base pour toute écriture |

Les **magasins** (`boutiques.magasin_general`, plusieurs possibles depuis 00018) sont les dépôts auquel toutes les boutiques sont rattachées ; il n'appartient à aucune enseigne et seule la direction le crée ou le modifie. Le stock d'une boutique n'est plus visible des autres boutiques : chacune voit le sien et celui du magasin général.

Les rôles ci-dessous (responsable d'enseigne, gestionnaire de stock, comptable, vendeur) existent dans la base pour la suite, mais l'app ne les propose pas pour l'instant.

Un **compte unique** par personne. Son rôle global (`profils.role`) est **Direction**, **Responsable d'enseigne** ou **Employé**. Un employé reçoit une **affectation par boutique**, avec un rôle dans chacune : il peut être gérant ici et vendeur là (table `affectations`).

| Action dans une boutique | Vendeur | Comptable | Gestionnaire de stock | Gérant | Responsable d'enseigne | Direction |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Vendre | ✅ | ❌ | ❌ | ✅ | ✅ | ✅ |
| Remise maximale | 10 % | | | 30 % | 100 % | 100 % |
| Voir les ventes | les siennes | ✅ toutes | les siennes | ✅ | ✅ | ✅ |
| Voir les clôtures de caisse | ❌ | ✅ | ❌ | ✅ | ✅ | ✅ |
| Annuler une vente (avant clôture), clôturer la caisse | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| Réception, inventaire, perte, seuils | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| Demander un transfert | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Expédier ou refuser un transfert | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| Créer un produit au catalogue | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ |
| Prix, promotion, vente en ligne **de sa boutique** | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ |
| Modifier un produit du catalogue central | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| Affecter quelqu'un | ❌ | ❌ | ❌ | vendeur, gestionnaire de stock (sa boutique) | tous rôles, son enseigne | tous |
| Nommer responsable ou direction | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Créer une boutique | ❌ | ❌ | ❌ | ❌ | dans son enseigne | partout |
| Écrire dans « Annonces » | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| Lire le journal d'audit | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Plafonds de remise, remise activée ou non, fiche des enseignes (écran Paramètres) | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |

Personne ne modifie son propre rôle ni ses propres affectations. On ne désactive ou ne déconnecte un employé que si l'on a le droit sur **toutes** ses affectations. Les plafonds de remise sont réglables dans la table `parametres`. Le prix appliqué en caisse est toujours calculé par la base : promotion en cours, sinon prix de la boutique, sinon prix du catalogue.

## 4. Vérifié automatiquement

`npm run test:db` rejoue 597 scénarios sur une base en mémoire : chaque refus ci-dessus est testé avec le rôle concerné (dont les affectations multi-boutiques, les prix par boutique, les notifications, les fonctions internes fermées, la déconnexion à distance et l'anti-envoi massif).

## 4 bis. Notifications

| Événement | Qui est prévenu | Niveau |
|---|---|---|
| Message privé, de groupe, de boutique | les membres, sauf l'auteur et ceux qui ont mis la conversation en sourdine | information |
| Annonce de la direction | tout le groupe | important |
| Demande de transfert | gérants de la boutique sollicitée et responsable d'enseigne | important |
| Transfert expédié | équipe de la boutique qui attend | information |
| Transfert refusé | responsables et auteur de la demande | important |
| Transfert reçu ou annulé | responsables de la boutique qui fournit | information |
| Stock sous le seuil (seuil du produit, sinon seuil critique des Paramètres), rupture | gérants et responsable d’enseigne, une seule fois au franchissement | important |
| Message reçu (dans la cloche) | les membres, sauf l’auteur et ceux en sourdine ; une seule notification non lue par conversation, éteinte à l’ouverture | information |

Hors chat, chaque notification est gardée dans `notifications` (historique, lu, archivé) et chacun règle ses préférences : aperçu du contenu, catégories muettes. Une notification **urgente** passe outre les catégories muettes et reste affichée jusqu'à ce qu'on la touche : à réserver à la direction.

## 5. Réglages à faire dans Supabase (une fois)

- [ ] **Inscriptions désactivées** (Authentication › Providers › Email › « Allow new users to sign up » : non).
- [ ] **Double authentification (TOTP)** activée, et exigée pour les comptes Direction (lot suivant : l'app le demandera).
- [ ] **Mot de passe** : 10 caractères minimum, minuscule, majuscule, chiffre.
- [ ] **Protection des mots de passe divulgués** activée (offre Pro).
- [ ] **Sauvegardes** : offre Pro, restauration à un instant donné (PITR) si le budget le permet.
- [ ] **Secrets** de `creer-utilisateur` : `ORIGINES_AUTORISEES` (adresse de l'app en ligne), `DOMAINE_INTERNE`. Rien à faire pour `envoyer-push` : son secret et ses clés sont générés par la base.
- [x] **Envoi des notifications** : branché par la base elle-même (pg_net), plus de webhook à créer à la main.
- [ ] **Conseiller de sécurité** de Supabase (Database › Advisors) : plus aucune fonction ouverte aux visiteurs non connectés. Restent, voulus : les fonctions métier appelables par un employé connecté (chacune vérifie le rôle et la boutique), et la protection des mots de passe divulgués (offre Pro).

## 6. Règles d'exploitation

- **Un compte par personne.** Jamais de compte partagé « boutique1 » : sinon impossible de savoir qui a vendu, annulé ou corrigé.
- **Départ d'un employé : désactiver le compte le jour même.** L'accès est coupé immédiatement, son historique reste.
- **Mot de passe oublié** : le gérant régénère un mot de passe provisoire (lot suivant), remis en main propre.
- **Téléphones de boutique** : code de verrouillage obligatoire sur l'appareil.
- **Clôture de caisse chaque soir**, et regard de la direction sur les écarts.

## 7. À faire dans les prochains lots

| Point | Lot |
|---|---|
| Double authentification exigée pour la Direction (contrôle `aal2` dans les fonctions sensibles) | Socle (suite) |
| Verrouillage de l'app par code PIN après inactivité (téléphone partagé au comptoir) | Caisse |
| Données hors connexion chiffrées et effacées à la déconnexion | Caisse |
| Régénération du mot de passe provisoire par le gérant | Socle (suite) |
| Limitation du débit sur `creer-utilisateur` (le chat est déjà limité) | Socle (suite) |
| Écran « Notifications » (historique, tout marquer lu, préférences) et pastille en temps réel | Chat |
| Purge automatique des notifications de plus de 90 jours (pg_cron) | Chat |
| Alertes direction : écarts de caisse, annulations répétées, stock négatif | Tableau de bord |
| Analyse des dépendances (`npm audit`) avant chaque mise en production | permanent |

## 8. Horaires d'ouverture (00018)

Chaque boutique a ses jours et heures d'ouverture (Paramètres). Hors de ces horaires, la base refuse toute vente de l'équipe (`boutique_ouverte`, jugée à l'heure de la vente, ce qui garde valables les ventes faites hors connexion et envoyées plus tard). La Directrice n'est pas concernée. L'app ferme aussi les volets de la boutique à son équipe, sauf le tableau de bord.

## 9. Chat (00019)

- **Tout le groupe** : tout le monde y écrit, sans viser personne. **Groupe de boutique** : son équipe (superviseurs compris, qui y écrivent) et la Directrice. **Annonces** : seule la direction écrit. **Privé** : à une personne précise.
- **Urgent** : chacun peut marquer son message urgent. Notification de niveau « urgent » (passe outre les catégories muettes), une par message, et les Directrices sont prévenues même hors de la conversation.
- **Écrire à une gérante** : sa notification nomme sa boutique et mène au chat de cette boutique ; une personne sans boutique reçoit le message au chat général. Les messages non lus s'affichent aussi sur l'accueil et le tableau de bord (ceux de la boutique, dans une boutique).

## 10. Sortie de magasin (00020)

`sortir_magasin` : la direction ou un responsable du magasin fait sortir un produit ou un lot vers une boutique. Le transfert part directement « expédié », le stock du magasin baisse aussitôt (jamais en dessous de zéro) et la boutique confirme la réception, qui fait entrer le stock chez elle. Une gérante de boutique ne fait pas de sortie d'un magasin. La vente directe depuis un magasin passe par `enregistrer_vente`, avec les mêmes contrôles qu'en boutique.

## 11. Catalogue, recherche et transferts (00021, 00022)

- **Modifier un produit** : direction, gérantes et gestionnaires de stock. **Retirer un produit** : direction et gérantes ; le produit quitte le catalogue mais son historique (ventes, mouvements) reste. Un vendeur ne fait ni l'un ni l'autre.
- **Prix d'achat** sur la fiche produit ; **date de péremption** notée à chaque entrée en stock.
- **Recherche de produits** (`disponibilites`) et **stock d'un lieu** (`stock_du_lieu`) : toute l'équipe active voit où un produit est disponible et en quelle quantité, sans autre donnée (ni prix d'achat, ni ventes).
- **Boutiques** : seule la direction les crée, les modifie et les ferme ; les gérantes les consultent.

## 12. Supprimer une boutique ou une enseigne (00023)

Seule la Directrice modifie ou supprime une boutique, un magasin ou une enseigne (la base le refuse aux gérantes comme au responsable d'enseigne). Supprimer retire définitivement le lieu de toutes les listes et de tous les menus, le ferme, retire l'accès de son équipe et annule ses demandes de transfert en attente ; ses ventes et mouvements passés restent en base pour l'historique et la comptabilité. Une enseigne qui a encore des boutiques ne peut pas être supprimée.

## 13. Sauvegarde et restauration (00025)

Seule la Directrice exporte la base (un fichier JSON de toutes les données de gestion, sans les messages privés ni le journal) et la restaure. La restauration n'écrase ni ne supprime rien : elle remet les lignes absentes, fait réapparaître les boutiques et enseignes supprimées, et le stock se reconstruit à partir des mouvements remis en place. Chaque export et chaque restauration sont inscrits au journal.

## 14. E-Dépenses et Ressources humaines (00026)

- **Argent** : les caisses, comptes bancaires et Mobile Money, leurs soldes et leur registre de mouvements ne sont visibles que de la Directrice. Le registre ne se modifie ni ne s'efface ; une sortie d'argent est refusée si le solde est insuffisant.
- **Dépenses** : une gérante demande une dépense pour ses boutiques seulement ; la Directrice l'approuve, la refuse (motif obligatoire) ou la paie depuis un compte. Une dépense ne se paie qu'une fois ; une facture ne se règle pas au-delà de son reste à payer.
- **Personnel** : les fiches avec salaires et les bulletins de paie ne sont lisibles que par la Directrice. Une gérante voit l'équipe de ses boutiques sans les salaires, pointe les présences (aujourd'hui ou les 7 derniers jours) et demande congés et avances ; la Directrice décide et paie. Un bulletin payé ne se modifie plus ; les avances versées sont retenues sur le salaire suivant.
- Toutes les opérations passent par des fonctions qui vérifient les droits ; chaque changement est inscrit au journal d'audit.

## 15. Caisse (00027)

- Une seule caisse ouverte à la fois par boutique (index unique). La vendeuse et la gérante l'ouvrent avec un fond ; une vendeuse d'une autre boutique ne peut ni l'ouvrir ni lire son état.
- La vendeuse peut ajouter des espèces ; seules la gérante et la direction en retirent ou y paient une dépense, et jamais plus que les espèces présentes.
- Les mouvements de caisse sont un registre : ni modification ni suppression, même hors RLS. Aucune écriture directe dans les tables de caisse.
- Encaissement : prix pris en base, remises par article et sur le panier plafonnées ensemble selon le rôle, un produit par ligne, paiement exact (espèces + Mobile Money + carte = total), référence Mobile Money et numéro d'autorisation de carte obligatoires et uniques, montant remis au moins égal à la part en espèces, identifiant de vente rejouable sans doublon.
- Seules la gérante et la direction clôturent ; la réouverture exige un motif, ne vise que la dernière clôture, et tout (ouverture, mouvements, clôture, réouverture) est inscrit au journal.
- Les sessions et mouvements de caisse font partie de la sauvegarde ; une restauration ne crée pas de doublon.

## 16. Stock : fournisseurs, réceptions, lots, inventaires (00028)

- Fournisseurs : lus par la direction, les gérantes, les gestionnaires de stock et les comptables, jamais par les vendeurs. Créés et modifiés par ceux qui gèrent le catalogue ; archivés seulement par la direction et les gérantes. Deux fournisseurs actifs ne portent pas le même nom.
- Fiche produit : la référence interne est unique ; une photo n'est acceptée que dans le dossier du produit, dans le compartiment privé « produits ».
- Réceptions : gérante, gestionnaire de stock ou direction ; produit actif, quantité et coût vérifiés, date ni future ni de plus d'un an, fournisseur actif ; identifiant rejouable sans doublon. Seules la gérante et la direction corrigent, avec un motif ; chaque correction est un mouvement tracé et l'en-tête garde la date et l'auteur de la correction.
- Lots : aucune écriture directe ; un déclencheur sur les mouvements tient les lots à jour (FEFO), si bien qu'aucun chemin de sortie ne peut l'oublier. Une vente ne prend un lot périmé qu'en dernier recours ; l'annulation remet les unités dans leurs lots d'origine. Les mouvements par lot sont un registre inaltérable.
- Inventaires : un seul en cours par lieu ; l'équipe du lieu compte (le scan cumule), seules la gérante et la direction valident ; une catégorie inventoriée refuse les produits d'une autre ; un inventaire validé ne se recompte plus ; ouverture, validation et annulation sont inscrites au journal.
- Alertes : lisibles seulement par l'équipe du lieu.
- Sauvegarde : fournisseurs, réceptions et inventaires y figurent ; les lots se reconstruisent à partir des mouvements rejoués, sans doublon.

## 17. Clients, crédit, fidélité, retours (00029)

- Fichier clients : lu et complété par la direction, les gérantes, les vendeurs, les superviseurs et les comptables ; pas par les gestionnaires de stock. Un numéro de téléphone (comparé sur ses 8 derniers chiffres) n'appartient qu'à un client actif. Seules la gérante et la direction fixent le plafond de crédit ou archivent un client.
- Crédit : une vente à crédit exige un client et reste dans son plafond. Dettes, remboursements et annulations forment un registre inaltérable ; un remboursement ne dépasse jamais la dette, exige une référence hors espèces, et les espèces entrent dans la caisse ouverte.
- Fidélité : registre de points inaltérable ; on n'utilise jamais plus de points qu'on n'en a ; seuls des réglages de la direction fixent le barème ; seule la direction ajuste des points à la main, avec un motif.
- Retours : seules la gérante et la direction les enregistrent ; jamais plus que la quantité vendue moins les retours déjà faits ; montant calculé en base sur le prix réellement payé ; un article abîmé ne revient pas dans le stock vendable ; un remboursement en espèces sort de la caisse ouverte et jamais plus que ce qu'elle contient ; une vente déjà partiellement retournée ne s'annule plus en bloc.
- Avoirs : utilisables seulement dans la boutique du retour et jusqu'à épuisement ; l'annulation d'une vente rend l'avoir, le crédit et les points.
- Sauvegarde : clients, registres de crédit et de points, retours et avoirs y figurent, restaurés sans doublon.

## 18. Pilotage : tableau de bord, rapports, journal (00030)

- Tableau de bord : un lieu n'est lisible que par son équipe ; chiffre d'affaires, marges, dépenses et paiements ne sont rendus qu'à la gérante, à la comptable et à la direction (les autres ne voient que le stock) ; le tableau du groupe est réservé à la direction ; une période ne dépasse pas 400 jours.
- Rapports : réservés à la gérante, à la comptable et à la direction ; le gestionnaire de stock n'obtient que les rapports de stock et d'inventaire ; les rapports du groupe sont réservés à la direction ; un type inconnu est refusé.
- Journal : connexions et déconnexions y sont inscrites (une trace identique par minute au plus) ; la lecture reste réservée à la Directrice ; le journal est inaltérable.
- Les exports (PDF, Excel, CSV) sont produits sur l'appareil à partir de données déjà autorisées ; aucun service extérieur n'est appelé.

## 19. Robustesse (00031, 00032)

- Droits par compte : la Directrice peut retirer à un compte précis un droit de son rôle (remises, annulations, retours, prix, ajout de produits, entrées de stock, inventaires, consultation du stock, clôture de caisse, dépenses, rapports, bénéfices, exports). Le refus est vérifié en base par des déclencheurs et des règles d'accès restrictives, quel que soit l'appareil ; les rapports et le tableau de bord passent par des fonctions qui masquent les marges ; les fonctions brutes sont fermées aux comptes. Les droits d'une Directrice ne se retirent pas. Chaque retrait et chaque rétablissement sont journalisés. Seul l'export (fait sur l'appareil) est bloqué dans l'application seulement.
- Déconnexion automatique après une durée d'inactivité réglée par la direction (0 à 1 440 minutes, 30 par défaut), avec un avertissement une minute avant.
- Sauvegarde : chaque export porte une empreinte MD5 de son contenu ; un fichier modifié ou abîmé est refusé à la vérification et à la restauration. Une copie complète est faite chaque nuit à 2 h (pg_cron) et les 7 dernières sont gardées, lisibles par la Directrice seule ; la fonction de copie automatique n'est pas appelable par un compte.
- Péremptions : chaque matin à 7 h, les responsables de chaque lieu sont prévenus des lots périmés ou qui périment dans les 30 jours (une notification par lieu et par jour).
- Hors connexion : une vente sans réseau est gardée sur l'appareil avec son identifiant définitif, puis envoyée au retour du réseau ; la base ne l'enregistre jamais deux fois et la contrôle comme toute vente (stock, prix, droits). Une vente refusée reste en attente avec son motif. Crédit, points et avoirs ne sont pas possibles sans réseau. La déconnexion avertit s'il reste des ventes non envoyées.

## 20. Transferts complets (00033, 00034)

- Circuit : brouillon, demande, validation, préparation, expédition, réception (partielle possible), écarts, reçu. Chaque étape vérifie le rôle dans le bon lieu : créer depuis ou vers un de ses lieux ; valider par la gérante du départ ou la direction ; préparer, expédier et refuser par la gérante ou le gestionnaire de stock du départ ; réceptionner par l'équipe d'arrivée (pas le superviseur) ; régler un écart par une gérante de l'un des deux lieux ou la direction.
- Contrôles : quantités validées dans la limite du stock de départ, préparées dans la limite du validé, expédiées dans la limite du préparé ; changement de quantité à la validation justifié par un commentaire ; un transfert parti ne s'annule plus ; une décision et un motif par écart.
- Stock : le départ baisse à l'expédition, l'arrivée ne monte qu'à la réception, et seulement des articles en bon état ; le reste reste en transit jusqu'à sa décision (perte, retour au départ, surplus retenu ou non). Les lots suivent la marchandise.
- Droits retirables par compte pour chaque étape (créer, valider, préparer, expédier, recevoir, régler les écarts, annuler, consulter) ; routes autorisées entre lieux fixées par la Directrice, appliquées aussi aux sorties de magasin.
- Traçabilité : un journal d'étapes inaltérable (qui, quand, quoi, quantités, observations), mouvements de stock rattachés au transfert, aucun transfert supprimé. Notifications à chaque étape, rappel quotidien à 8 h des transferts en retard (plus de 3 jours).

## 21. Pertes et mouvements détaillés (00035, 00036)

- Déclaration : toute l'équipe d'un lieu (et seulement de ce lieu) déclare une perte avec sa nature, sa quantité, son lot, son motif, une observation et une photo, rangée dans le dossier du lieu d'un compartiment privé. Aucune écriture directe dans le registre.
- Validation : par la gérante, le gestionnaire de stock ou la direction (droit « pertes_valider », retirable). Le stock ne baisse qu'à la validation, jamais au-delà du stock ni du lot ; un refus exige un motif ; une déclaration traitée ne se retraite pas. La valeur est figée au prix d'achat.
- Mouvements : chaque sortie porte sa cause (perte, offert, démonstration) et les retours clients entrent comme tels ; un article rendu abîmé est inscrit au registre des pertes. Les signes des quantités restent contrôlés par la base.
- Historique d'un produit et rapport des pertes : limités aux lieux visibles du compte ; la valeur des pertes est masquée sans le droit des bénéfices ; les pertes figurent dans la sauvegarde.

## 22. Dettes fournisseurs et crédits clients (00037)

- Factures fournisseurs : seule la Directrice les enregistre (droit « dépenses » requis) ; une réception ne se facture qu'une fois et seulement au nom de son fournisseur ; aucun paiement au-delà du reste. Les dettes et le relevé d'un fournisseur ne sont lus que par la direction et les responsables financiers de leur lieu.
- Crédits clients : le registre reste inaltérable ; seule l'échéance peut changer, par la gérante du lieu ou la direction, avec un motif, dans l'année, et le changement est inscrit au journal. Le droit « vendre à crédit » est retirable par compte ; un client qui a un crédit échu n'en reçoit pas d'autre (réglage de la direction).
- Crédits en cours et relevé client : limités aux boutiques où le compte vend ou suit les finances ; le gestionnaire de stock n'y a pas accès.
- Le journal garde désormais l'identifiant de la ligne lors d'une modification (il se perdait avec les champs inchangés).
- Une restauration réinsère l'historique des crédits sans les contrôles de vente ; les fonctions internes (calcul des restes, alertes) sont fermées aux comptes.
- Les factures, dépenses et comptes de trésorerie font partie de la sauvegarde depuis la migration 00039 (section 24).

## 23. Accès par établissement (00038)

- Un droit se retire partout ou dans un lieu précis, par la Directrice seule. Un retrait « partout » l'emporte : on ne le rétablit pas dans un seul lieu.
- Les écritures vérifient le droit du lieu de l'opération, par déclencheur : vente, remise, annulation, retour, réception, inventaire, clôture, prix, dépense, crédit, validation d'une perte ; pour un transfert, la création, la validation et l'annulation regardent les deux lieux, la préparation et l'expédition le lieu de départ, la réception et les écarts le lieu d'arrivée.
- Les lectures suivent le lieu de la ligne (mouvements et lots du stock, dépenses, transferts). Les rapports et le tableau de bord d'un lieu appliquent les retraits de ce lieu (rapports, bénéfices) ; la fonction interne des rapports est fermée aux comptes. Le lieu de l'opération en cours ne peut qu'ajouter un refus, jamais en lever un.
- Droit « Voir le stock des autres lieux » : retiré, le compte ne lit plus que le stock des lieux où il travaille, y compris par la recherche de disponibilité et le stock d'un autre lieu.

## 24. Sauvegarde complète (00039)

- La sauvegarde contient désormais aussi la trésorerie (comptes et mouvements), les factures, les dépenses, les budgets, les ressources humaines (employés, présences, congés, avances, bulletins), les routes et étapes des transferts et les droits retirés : 39 tables en tout.
- La restauration reste réservée à la Directrice, vérifie l'empreinte, ne remet que ce qui manque et suit l'ordre des dépendances. Un droit retiré n'est remis que pour un compte qui existe encore ; un employé lié à un compte disparu revient sans ce lien ; une perte liée à un lot reconstruit garde sa trace sans lot ; le salaire net se recalcule.
- Hors sauvegarde : les comptes de connexion (gérés par l'authentification), la messagerie, les notifications et le journal, qui reste sur le serveur.

## 25. Hors connexion (00040)

- Une opération faite sans réseau (réception, comptage d'inventaire, perte, remboursement de crédit) part plus tard avec son identifiant définitif. La base l'exécute une seule fois : un second envoi est reconnu et ne compte rien en double (un comptage cumulé n'est pas ajouté deux fois). L'identifiant d'un autre compte ne peut pas être réutilisé.
- Chaque opération garde tous ses contrôles à l'envoi (lieu, rôle, droits par lieu, stock, dette du client) ; une opération refusée n'est pas consommée et attend, sur l'appareil, d'être réessayée ou abandonnée. Le registre des opérations ne se lit ni ne s'écrit directement.
- La caisse garde une copie des clients de son lieu (soldes, crédit échu, points, avoirs ouverts, droit de vendre à crédit), réservée à l'équipe de vente du lieu. Sans réseau, le crédit, les points et les avoirs se calculent sur cette copie moins ce qui est déjà engagé dans les ventes pas encore envoyées ; la base revérifie tout (plafond, crédit échu, points, avoir) à l'envoi.
- Une perte avec photo ne part qu'avec le réseau. À la déconnexion, l'appareil prévient s'il reste des ventes ou opérations non envoyées, puis efface toutes les copies.

## 26. Produit retiré de la vente, promotion générale (00041)

- Retirer un produit de la vente : partout par la direction, dans une boutique par sa gérante, motif obligatoire. Un déclencheur refuse toute ligne de vente qui le contient, quel que soit le chemin (caisse, vente hors connexion envoyée plus tard, vente directe). Chaque retrait est journalisé.
- Promotion générale : réglée par la direction seule, de 0 à 90 %, début avant fin ; la base calcule le prix (le plus bas entre cette promotion et celle du produit), donc l'écran ne peut pas imposer un prix. Une date vide est enregistrée comme une chaîne vide, pour que la restauration d'une sauvegarde reste possible.
- Marges : prix d'achat et marges ne s'affichent qu'à la direction, à la gérante, à la comptable et au gestionnaire de stock, et disparaissent sans le droit « bénéfices » du lieu.

## 27. Prix et protection (00042)

- Prix d'achat confidentiel en base : la colonne est fermée à tous les comptes ; seule la fonction couts_produits() la donne, à la direction, aux gérantes, comptables et gestionnaires de stock. La recherche par code-barres et l'état d'un inventaire la masquent aux autres. Toute colonne ajoutée plus tard à la table des produits doit être ouverte explicitement : un test le vérifie.
- Prix minimal fixé par la direction seule (et jamais au-dessus du prix de vente) ; marge minimale réglable. Le prix calculé par la base ne descend jamais sous le minimum, même en promotion. Un prix ou une promotion de boutique sous le minimum : direction seule.
- Vente sous le minimum : refusée par la base, ligne par ligne (remise d'article) et pour la vente entière une fois toutes les lignes posées (remise de panier, hors fidélité), sauf pour la gérante du lieu qui a le droit « vente_sous_minimum » ; la direction est avertie de chaque cas.
- Historique des prix inaltérable, lisible par les mêmes comptes que le prix d'achat. Alertes : prix de vente sous le coût, changement de prix au-delà du seuil réglé.
- Limite connue : quand une marge minimale est réglée, le prix minimal affiché à la caisse permet d'en déduire le prix d'achat. Les coûts des lots et des mouvements de stock restent lisibles par l'équipe du lieu.

## 28. Étiquettes (00043)

- Codes internes : attribués par les comptes qui gèrent le catalogue ; le générateur saute tout code déjà présent, la base garde l'unicité des codes-barres.
- Impressions : réservées à la gérante et au gestionnaire de stock du lieu (au plus 500 produits, 500 étiquettes par produit, 2 000 par impression) ; chaque impression est inscrite, inaltérable, lisible par l'équipe du lieu seulement, et sert à réimprimer.
- Le PDF est produit sur l'appareil, sans bibliothèque externe, avec le prix appliqué au moment de l'impression.

## 29. Packs (00044)

- Composition réservée aux comptes qui gèrent le catalogue (droit « ajout de produits » retirable), de 2 à 20 produits simples ; un pack ne contient pas de pack et n'a jamais de stock propre.
- Un déclencheur remplace tout mouvement de stock d'un pack par ceux de ses composants (vente, annulation, retour), après avoir vérifié que chaque composant est disponible ; tout autre mouvement d'un pack (réception, perte, transfert, inventaire) est refusé.
- Le coût du pack (somme des coûts des composants) reste confidentiel comme tout prix d'achat ; les ventes des packs ne montrent la marge qu'avec le droit « bénéfices ». Composition journalisée et sauvegardée.

## 30. Notifications réglables (00045)

- Les règles (qui reçoit quoi, pour le groupe et par lieu) ne se lisent et ne se changent que par la direction ; chaque changement est journalisé ; les rôles possibles sont contrôlés par la base.
- Les alertes sont produites par la base elle-même (déclencheurs et tâche planifiée du lundi), jamais par l'écran ; les fonctions qui les produisent sont fermées aux comptes. L'auteur d'un geste n'est jamais notifié de son propre geste.
- Connexion inhabituelle : nouvel appareil pour un compte ou connexion entre 22 h et 5 h (heure de Lomé) ; l'appareil n'est connu que par la description que donne le navigateur.

## 31. Paramètres généraux (00046)

- Tous ces réglages sont modifiés par la direction seule et validés par la base (type, longueur des textes, bornes) ; chaque changement est journalisé.
- Un mode de paiement coupé est masqué à la caisse et refusé par la base, y compris pour une vente faite hors connexion et envoyée plus tard.
- Délai de retour : au-delà, seule la direction enregistre le retour. Clôture : au-delà de l'écart toléré, l'alerte est urgente et, si la direction l'exige, un commentaire est obligatoire.

