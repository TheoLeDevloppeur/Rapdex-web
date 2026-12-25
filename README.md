# RapDex (web app)

Le Pokédex des rappeurs, chanteurs et DJ que tu as vus en concert, en version web installable (PWA).

## Lancer l'app

Prérequis : Node.js LTS.

```bash
npm install
npm run dev
```

Ouvre l'adresse affichée (http://localhost:5173). Pour tester sur ton téléphone (même Wi-Fi) : `npm run dev -- --host`, puis ouvre l'adresse « Network ».

Autres commandes : `npm run build` (vérifie les types et construit le site), `npm run lint`, `npm run preview`.

## Clé API

L'appli n'a besoin d'aucune clé. Seul le script de nuit en demande (`SETLISTFM_API_KEY`, `SUPABASE_SECRET_KEY`) :
elles sont dans les secrets GitHub. Pour le lancer sur ton PC : copie `.env.example` en `.env.local` et
remplis-les. `.env.local` n'est jamais envoyé sur GitHub.

## Mise en ligne (GitHub Pages)

Chaque push sur `main` reconstruit l'appli et la publie sur https://theoledevloppeur.github.io/Rapdex-web/
(`.github/workflows/pages.yml`).

## Comptes (Discord, Google, Apple, e-mail)

Connexion par Supabase. L'appli demande à Supabase quels services sont activés et n'affiche que leurs boutons
(`src/components/SignIn.tsx`) : en activer un suffit. Le compte sauvegarde la collection et la synchronise entre
appareils (`src/lib/auth.ts`, `src/lib/sync.ts`). Sans compte, l'appli ne
montre que l'écran de connexion (`src/pages/Bienvenue.tsx`) et la page de confidentialité. Sans configuration Supabase,
elle s'ouvre sans rien demander.
Ta photo du concert reste sur le téléphone (pas envoyée). Deux comptes sur le même téléphone : les cartes du premier
sont mises de côté et reviennent quand on s'y reconnecte.

La page « Confidentialité et crédits » (`src/pages/Confidentialite.tsx`) décrit ce qui est gardé et où : à relire (et
sa date à changer) dès qu'on enregistre une nouvelle donnée ou qu'on ajoute un service.

À faire une fois :
1. Créer un projet sur [supabase.com](https://supabase.com) (région Europe).
2. SQL Editor → coller `supabase/schema.sql` → Run (toutes les tables et leurs règles d'accès).
3. Sur le [Discord Developer Portal](https://discord.com/developers/applications) : New Application → OAuth2 →
   Redirects : `https://<projet>.supabase.co/auth/v1/callback`. Copier Client ID et Client Secret.
4. Supabase → Authentication → Sign In / Providers → Discord : activer, coller Client ID et Client Secret.
5. Supabase → Authentication → URL Configuration → Redirect URLs : ajouter
   `https://theoledevloppeur.github.io/Rapdex-web/**` et `http://localhost:5173/**`
   (Site URL : `https://theoledevloppeur.github.io/Rapdex-web/`).
6. URL du projet et clé « publishable » (Project Settings → API Keys) :
   - en local : `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY` dans `.env.local` ;
   - en ligne : mêmes noms en **variables** du dépôt GitHub (Settings → Secrets and variables → Actions → Variables).

**Ajouter Google** (gratuit), après avoir relancé `supabase/schema.sql` (sans lui, les amis verraient le nom complet) :
1. [Google Cloud](https://console.cloud.google.com) → nouveau projet → Google Auth Platform : nom de l'appli, e-mail,
   public « External », puis Audience → Publish app (sinon seuls les comptes de test peuvent se connecter).
2. Clients → Create client → Web application. Authorized JavaScript origins : `https://theoledevloppeur.github.io`.
   Authorized redirect URIs : `https://<projet>.supabase.co/auth/v1/callback`.
3. Supabase → Authentication → Sign In / Providers → Google : activer, coller Client ID et Client Secret.

**Ajouter Apple** (compte Apple Developer payant, 99 $ par an) : suivre
[le guide Supabase](https://supabase.com/docs/guides/auth/social-login/auth-apple) (App ID, Services ID, clé), puis
activer Apple au même endroit. Le secret Apple est à refaire tous les 6 mois, sinon la connexion s'arrête.

**Ajouter l'e-mail et le mot de passe** (`src/components/EmailSignIn.tsx`), dans cet ordre :
1. Un service d'envoi : celui de Supabase n'écrit qu'aux membres du projet, 2 e-mails par heure. Supabase →
   Authentication → Emails → SMTP Settings → Enable custom SMTP. Avec Gmail : `smtp.gmail.com`, port 465, l'adresse, et
   un « mot de passe d'application » (pas celui du compte).
2. Emails → Templates : « Confirm signup » et « Reset password » doivent contenir le code `{{ .Token }}`, pas le lien
   (l'appli demande de recopier un code).
3. Sign In / Providers → Email : activer, garder « Confirm email » (sinon n'importe qui peut prendre l'adresse d'un
   autre), 8 caractères minimum.

Jamais la clé `service_role` dans le site. À tester sur un vrai iPhone, appli installée : le retour de la connexion
vers l'appli est le point fragile.

## Les artistes : une seule liste

Tout ce que l'appli sait d'un artiste (nom, genre, rareté, photos, décès) est dans la table Supabase `artists`.
Une ligne = une carte de l'Index.

| Table | Contenu | Qui écrit |
| --- | --- | --- |
| `artists` | les artistes de l'Index | le script de nuit |
| `artist_requests` | les artistes à vérifier, et ceux refusés avec la raison (`verdict`) | l'appli propose, le script tranche |
| `cards` | les cartes des joueurs : artiste, dates, carnet de concerts (jour, lieu, souvenir) | l'appli |

- **L'appli** (`src/lib/artists.ts`) garde une copie de la liste sur le téléphone et ne redemande que ce qui a
  changé.
- **La recherche** interroge d'abord la base (réponse immédiate). Artiste inconnu : recherche complète
  (MusicBrainz, Wikidata, Spotify par le relais `worker/`), et ce qu'elle trouve est proposé à la base.
- **Le script de nuit** (`scripts/artists.mjs`, chaque jour à 4 h UTC, `.github/workflows/artists.yml`) vérifie
  les artistes proposés, met à jour les fiches et calcule les raretés. Son résumé est dans l'onglet Actions.
  Un artiste proposé n'entre que si son compte Spotify est prouvé (Wikidata ou MusicBrainz).
- Les règles communes à l'appli et au script sont dans `src/lib/rules.ts`.

Rareté : fans Deezer ÷ √(concerts setlist.fm des 3 dernières années, pondérés 1 / 0,5 / 0,25, + 1), puis
classement par centiles (10 % légendaire, 15 % épique, 30 % rare). La première rareté donnée ne change plus, sauf
passage en icône ou mesure faite sur le mauvais compte Deezer. « Commune » sans `rarity_frozen_at` : pas encore
mesurable, elle peut changer. Icônes à la main : `scripts/special-artists.txt`.

Limites par nuit : 50 nouveaux artistes mesurés et 40 appels Spotify. Spotify interdit en principe de garder ses
photos : entorse assumée.

## Badges

Les badges du profil sont dans `src/lib/badges.ts` (règles) et `src/components/Badges.tsx` (dessin). Chaque booster
de festival a le sien, créé tout seul quand on ajoute le festival : il suffit d'y avoir vu un artiste. Ils se
déduisent de la collection : rien n'est enregistré, ni sur le téléphone ni dans Supabase. Le nombre total de
concerts n'a pas de badge, c'est déjà le rang du pass.

## Mode festival

Depuis « J'ai vu cet artiste » : on touche plusieurs artistes, puis on les ajoute ensemble et on ouvre le paquet
(la carte la plus rare en dernier). La sélection en cours est gardée dans le navigateur (`src/lib/festival.ts`) :
on peut fermer l'appli et la compléter toute la journée. Chaque artiste est vérifié dès qu'on le touche, avec les
mêmes règles que l'ajout simple (`checkPicked` dans `src/pages/Ajouter.tsx`). L'ouverture et le résumé sont dans
`src/components/Booster.tsx`. « Tout annuler » remet la collection comme avant et rend la sélection.

### Boosters de festivals

Un booster donne le programme d'un festival, jour par jour (« Ardentes 2026 ») : on touche les artistes qu'on a
vus, sans rien taper, puis on ouvre un paquet à ses couleurs. Seuls les artistes choisis donnent une carte.
Chaque booster garde sa propre sélection en cours. Aujourd'hui : Ardentes, Yardland et Golden Coast 2026.

Pour en ajouter un :

1. écrire son programme dans `scripts/festivals/<festival>.txt` (format en haut de `ardentes-2026.txt`), avec
   l'identifiant de chaque artiste. En cas de doute sur un homonyme, le laisser sans identifiant. Retirer les
   concerts annulés. Un nouveau dessin de paquet se fait dans `ART` (`src/components/Pack.tsx`) ;
2. `npm run festivals` : vérifie chaque artiste (compte Spotify, fans Deezer), écrit
   `src/data/festivals/<festival>.json` et liste les absents. MusicBrainz refuse souvent : relancer complète ;
3. ajouter ce fichier à `EDITIONS` dans `src/lib/editions.ts`.

Le script de nuit ajoute aussi ces artistes à l'Index, en quelques jours. D'ici là, une carte est « commune » sans
être figée.

## Organisation

- `src/pages/` : les 4 écrans (Collection, Ajouter, Détail, Profil)
- `src/components/` : composants partagés (barre de navigation, mise en page)
- `src/styles/tokens.css` : le système de design en variables CSS
- `PLAN.md` : le plan de développement étape par étape
