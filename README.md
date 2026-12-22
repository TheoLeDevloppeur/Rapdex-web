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

L'appli n'a besoin d'aucune clé. Seul le calcul de rareté en demande une : copie `.env.example` en `.env.local`
et remplis `SETLISTFM_API_KEY`. `.env.local` n'est jamais envoyé sur GitHub.

## Mise en ligne (GitHub Pages)

Chaque push sur `main` reconstruit l'appli et la publie sur https://theoledevloppeur.github.io/Rapdex-web/
(`.github/workflows/pages.yml`), comme chaque calcul de rareté réussi. La recherche appelle MusicBrainz,
Wikidata et le catalogue Supabase directement ; les photos Spotify de secours passent par le relais
Cloudflare (`worker/`).

## Comptes (Discord, optionnel)

Connexion avec Discord uniquement, via Supabase. Le compte sauvegarde la collection et la synchronise entre
appareils (`src/lib/auth.ts`, `src/lib/sync.ts`). Sans configuration, l'appli marche sans compte.
Ta photo du concert reste sur le téléphone (pas envoyée).

À faire une fois :
1. Créer un projet sur [supabase.com](https://supabase.com) (région Europe).
2. SQL Editor → coller `supabase/schema.sql` → Run (table `cards`, règles d'accès, suppression de compte).
3. Sur le [Discord Developer Portal](https://discord.com/developers/applications) : New Application → OAuth2 →
   Redirects : `https://<projet>.supabase.co/auth/v1/callback`. Copier Client ID et Client Secret.
4. Supabase → Authentication → Sign In / Providers → Discord : activer, coller Client ID et Client Secret.
5. Supabase → Authentication → URL Configuration → Redirect URLs : ajouter
   `https://theoledevloppeur.github.io/Rapdex-web/**` et `http://localhost:5173/**`
   (Site URL : `https://theoledevloppeur.github.io/Rapdex-web/`).
6. URL du projet et clé « publishable » (Project Settings → API Keys) :
   - en local : `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY` dans `.env.local` ;
   - en ligne : mêmes noms en **variables** du dépôt GitHub (Settings → Secrets and variables → Actions → Variables).

Jamais la clé `service_role` dans le site. À tester sur un vrai iPhone, appli installée : le retour de Discord
vers l'appli est le point fragile.

## Rareté

`npm run rarity` calcule `public/rarity.json` : fans Deezer ÷ √(concerts setlist.fm des 3 dernières années,
pondérés 1 / 0,5 / 0,25, + 1), puis classement par centiles (10 % légendaire, 15 % épique, 30 % rare).
Il faut la variable `SETLISTFM_API_KEY`. Sur GitHub, le calcul tourne chaque jour (`.github/workflows/rarity.yml`).

Artistes suivis : `scripts/seed-artists.txt` + tous ceux que les joueurs connectés ont dans leur collection
(fonction Supabase `collected_artists`). Un artiste ajouté reçoit sa rareté le lendemain au plus tard.
Chaque artiste n'est remesuré qu'une fois par semaine (mesures gardées dans `scripts/artists.json`).

## Badges

Les 12 badges du profil sont dans `src/lib/badges.ts` (règles) et `src/components/Badges.tsx` (dessin). Ils se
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

Le calcul du matin suit aussi ces artistes : 50 nouvelles raretés et 40 appels Spotify par jour au plus, donc
quelques jours pour tout remplir. D'ici là, une carte est « commune » sans être figée. Le programme n'affiche que
les photos du catalogue : il n'appelle jamais le relais Spotify.

## Catalogue des artistes (recherche rapide)

`npm run catalog` remplit la table Supabase `artists` à partir des artistes de `public/rarity.json` : noms,
genre, pays et photos Spotify (cache dans `scripts/catalog.json`). Il tourne chaque jour juste après la rareté.
La recherche de l'appli consulte d'abord ce catalogue (réponse immédiate) et ne fait la recherche complète
(MusicBrainz, Wikidata, Spotify) que s'il ne connaît pas l'artiste. Les cartes y prennent leur photo Spotify.
Les artistes trouvés par la recherche complète sont proposés au catalogue (table `artist_requests`) : le calcul
suivant les revérifie et les ajoute, puis leur donne une rareté. Le catalogue grandit ainsi au fil des recherches.
Un artiste proposé n'entre que si son compte Spotify est prouvé (Wikidata, ou le lien Spotify de sa fiche
MusicBrainz) : sinon un homonyme obscur pourrait prendre le compte et les fans d'un autre (verdict `unconfirmed`,
reproposable dans 30 jours).

La rareté est figée par artiste : la première donnée ne change plus (sauf passage en icône), dans
`public/rarity.json` comme dans la table `artists` (colonnes `rarity`, `rarity_frozen_at`). Exception : un
« commune » donné faute de mesure (`$nonMesures` dans `public/rarity.json`) n'est pas figé, l'artiste reçoit sa
vraie rareté dès qu'il peut être mesuré. Les artistes pas mesurés et la raison sont à la fin de
`scripts/rarity-report.md`.

À faire une fois : relancer `supabase/schema.sql`, puis ajouter le secret GitHub `SUPABASE_SECRET_KEY`
(Supabase → Project Settings → API Keys → Secret keys). Cette clé ne va jamais dans le site.
Entorse assumée : les photos Spotify sont gardées dans le catalogue (Spotify l'interdit en principe).

## Organisation

- `src/pages/` : les 4 écrans (Collection, Ajouter, Détail, Profil)
- `src/components/` : composants partagés (barre de navigation, mise en page)
- `src/styles/tokens.css` : le système de design en variables CSS
- `PLAN.md` : le plan de développement étape par étape
