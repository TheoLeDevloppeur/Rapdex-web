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

## Clés API

Copie `.env.example` en `.env.local` et remplis `LASTFM_API_KEY` (et `SETLISTFM_API_KEY` pour la rareté).
`.env.local` n'est jamais envoyé sur GitHub. Sans clé Last.fm, la recherche marche mais sans le tri par popularité.

## Mise en ligne (Netlify)

Chaque push sur `main` reconstruit l'appli (`netlify.toml`). La recherche passe par un relais Netlify
(`netlify/functions/musicbrainz.mjs`), et la popularité par un relais Last.fm (`netlify/functions/lastfm.mjs`).
Variables Netlify : `LASTFM_API_KEY` (tri par popularité) et, optionnelle, `RAPDEX_CONTACT` (contact demandé par MusicBrainz).

## Rareté

`npm run rarity` calcule `public/rarity.json` (auditeurs Last.fm ÷ concerts setlist.fm des 12 derniers mois).
Il faut les variables `LASTFM_API_KEY` et `SETLISTFM_API_KEY`. Sur GitHub, le calcul tourne chaque lundi
(`.github/workflows/rarity.yml`). La liste des artistes suivis est dans `scripts/seed-artists.txt`.

## Organisation

- `src/pages/` : les 4 écrans (Collection, Ajouter, Détail, Profil)
- `src/components/` : composants partagés (barre de navigation, mise en page)
- `src/styles/tokens.css` : le système de design en variables CSS
- `PLAN.md` : le plan de développement étape par étape
