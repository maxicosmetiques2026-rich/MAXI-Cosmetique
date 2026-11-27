# MAXI Cosmétique

Application des boutiques du groupe : caisse, stock, transferts entre boutiques et messagerie interne avec notifications.
Application web installable (PWA) sur Android et iPhone, avec Supabase comme serveur.

## Organisation

```
apps/app/              l'app des équipes et la console de gestion (React + Vite, PWA)
supabase/migrations/   la base : tables, règles d'accès, fonctions métier
supabase/functions/    fonctions serveur : création de comptes, envoi des notifications
supabase/tests/        scénarios de sécurité joués sur une base en mémoire
docs/SECURITE.md       ce qui protège l'app et ce qui reste à faire
docs/cahier-des-charges.md  le cahier des charges (section 25 : technologies retenues)
docs/marque/           logos d'origine (jamais dans public/ : tout y est téléchargé par l'app)
```

## Lots

| Lot | Contenu | État |
|---|---|---|
| **Socle** | enseignes, boutiques, comptes et rôles, connexion par identifiant, notifications | base + écrans de connexion et boutiques ✅ ; gestion de l'équipe à faire |
| **Stock et catalogue** | catégories, produits, code-barres, réception, inventaire, pertes | base ✅ ; écrans à faire |
| **Caisse** | vente, espèces et Mobile Money, hors connexion, clôture | base ✅ ; écrans à faire |
| **Demandes** | transferts entre boutiques avec statuts | base ✅ ; écrans à faire |
| **Chat** | conversations automatiques, privées, groupes, annonces, push | base et fonction push ✅ ; écrans à faire |
| V2 | vitrine en ligne, click & collect, offres d'emploi, challenges internes, péremption | plus tard |

## Mise en route

1. Créer un projet sur supabase.com (région la plus proche : Europe de l'Ouest).
2. Appliquer les migrations : `npx supabase link` puis `npx supabase db push`.
3. Déployer les fonctions : `npx supabase functions deploy creer-utilisateur`, et `envoyer-push` **sans vérification de session** (`--no-verify-jwt` : c'est la base qui l'appelle, avec son propre secret).
4. Brancher la base sur `envoyer-push` (une fois, dans l'éditeur SQL), puis l'amorcer pour générer les clés de signature :
   ```sql
   insert into prive.reglages (nom, valeur)
   values ('url_envoyer_push', 'https://<projet>.supabase.co/functions/v1/envoyer-push');
   select declencher_push('notifications', '0');
   ```
   Plus de webhook à créer à la main ni de clé VAPID à recopier : le secret et les clés sont générés et gardés côté serveur.
5. Créer le premier compte Direction (une seule fois, depuis le tableau de bord Supabase : Authentication › Add user, avec l'adresse `identifiant@equipe.maxi-cosmetique.app`), puis dans l'éditeur SQL :
   ```sql
   insert into profils (id, nom_complet, identifiant, role, mdp_provisoire)
   values ('<id du compte>', 'Nom Prénom', 'identifiant', 'super_admin', true);
   ```
6. Copier `apps/app/.env.example` en `apps/app/.env.local` et le remplir.
7. `npm install` puis `npm run dev`.

## Commandes

| Commande | Rôle |
|---|---|
| `npm run dev` | lancer l'app en local |
| `npm run build` | vérifier les types et construire |
| `npm run test:db` | jouer les scénarios de sécurité sur la base |
| `python scripts/icones-depuis-logo.py` | régénérer les icônes depuis `docs/marque/Maxi Cosmétique.png` |
