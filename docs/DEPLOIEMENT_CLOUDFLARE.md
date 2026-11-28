# Mise en ligne sur Cloudflare Pages

L'application de gestion et le site public sont deux projets **Cloudflare Pages**, reliés à la branche `main` du dépôt GitHub. À chaque envoi sur `main`, Cloudflare reconstruit et met en ligne tout seul. La base de données, la connexion et les fonctions serveur restent chez **Supabase**.

Le projet est déjà prêt :
- `apps/app/public/_redirects` et `apps/site/public/_redirects` : toutes les adresses (`/boutique/…`, `/produit/…`) ouvrent l'application ;
- `apps/app/public/_headers` et `apps/site/public/_headers` : en-têtes de sécurité (HTTPS obligatoire, pas d'affichage dans un cadre étranger, caméra autorisée seulement pour le scan) et cache des fichiers ;
- `.node-version` : Node 22 pour la construction.

---

## 1. Créer le compte Cloudflare

1. Aller sur **dash.cloudflare.com** et créer un compte (offre gratuite).
2. Menu **Workers & Pages** → **Create** → onglet **Pages** → **Connect to Git**.
3. Autoriser Cloudflare à lire le dépôt **maxicosmetiques2026-rich/MAXI-Cosmetique**.

---

## 2. Projet « maxi-app » (l'application de gestion)

| Réglage | Valeur |
|---|---|
| Project name | `maxi-app` |
| Production branch | `main` |
| Framework preset | `None` |
| Root directory | *(laisser vide : racine du dépôt)* |
| Build command | `npm run build -w app` |
| Build output directory | `apps/app/dist` |

**Variables d'environnement** (Settings → Variables and Secrets, environnement *Production*) :

| Nom | Valeur |
|---|---|
| `NODE_VERSION` | `22` |
| `VITE_SUPABASE_URL` | l'adresse du projet Supabase (même valeur que dans `apps/app/.env.local`) |
| `VITE_SUPABASE_ANON_KEY` | la clé **anon** (publique) du projet Supabase |
| `VITE_DOMAINE_INTERNE` | `equipe.maxi-cosmetique.app` |
| `VITE_SITE_URL` | l'adresse du site une fois en ligne, ex. `https://maxi-site.pages.dev` |

⚠️ Ne jamais mettre la clé **service_role** ici : elle ne doit exister que dans Supabase.

Adresse obtenue : `https://maxi-app.pages.dev` (ou un nom de domaine, voir § 5).

---

## 3. Projet « maxi-site » (le site public)

| Réglage | Valeur |
|---|---|
| Project name | `maxi-site` |
| Production branch | `main` |
| Framework preset | `None` |
| Root directory | *(laisser vide)* |
| Build command | `npm run build -w site` |
| Build output directory | `apps/site/dist` |

**Variables d'environnement** :

| Nom | Valeur |
|---|---|
| `NODE_VERSION` | `22` |
| `VITE_SUPABASE_URL` | même valeur que pour l'application |
| `VITE_SUPABASE_ANON_KEY` | même valeur que pour l'application |
| `VITE_APP_URL` | l'adresse de l'application, ex. `https://maxi-app.pages.dev` (lien « Espace équipe ») |

---

## 4. Autoriser les nouvelles adresses dans Supabase

Dans **supabase.com** → le projet → :

1. **Edge Functions → Secrets** : créer (ou modifier) le secret
   `ORIGINES_AUTORISEES` = `https://maxi-app.pages.dev,http://localhost:5190`
   (sans lui, « Nouveau membre » et « Réinitialiser le mot de passe » sont refusés depuis l'adresse en ligne).
2. **Authentication → URL Configuration** :
   - *Site URL* : `https://maxi-app.pages.dev`
   - *Redirect URLs* : ajouter `https://maxi-app.pages.dev/**`

Si un nom de domaine est ajouté plus tard (§ 5), ajouter aussi ses adresses à ces deux réglages.

---

## 5. Nom de domaine (facultatif)

Dans chaque projet Pages → **Custom domains** → **Set up a domain**, par exemple :
- `app.maxi-cosmetique.com` pour l'application ;
- `maxi-cosmetique.com` (et `www.`) pour le site.

Cloudflare fournit le certificat HTTPS tout seul. Mettre ensuite à jour `VITE_SITE_URL`, `VITE_APP_URL`, `ORIGINES_AUTORISEES` et l'URL configuration de Supabase avec les nouvelles adresses, puis relancer un déploiement (Deployments → *Retry deployment*).

---

## 6. Après la mise en ligne : vérifications

- Ouvrir l'application en ligne, se connecter, ouvrir une boutique, la caisse, le stock.
- Créer un compte de test dans **Utilisateurs** (vérifie `ORIGINES_AUTORISEES`).
- Sur un téléphone : ouvrir l'application, cloche → **Activer** les notifications ; sur iPhone, l'ajouter d'abord à l'écran d'accueil.
- Ouvrir le site public, vérifier le catalogue et le lien « Espace équipe ».

## Mises à jour

Chaque `git push` sur `main` met l'application et le site à jour en 1 à 2 minutes. En cas de problème, **Deployments → (une version précédente) → Rollback** remet la version d'avant en un clic.
