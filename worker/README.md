# Relais Spotify de RapDex

Petit serveur gratuit (Cloudflare Workers) qui garde la clé secrète Spotify. RapDex s'en sert pour :
- la recherche : l'ordre de Spotify (les plus écoutés d'abord) et les photos des résultats ;
- les cartes : la photo Spotify passe en premier (après ta photo du concert), recadrée dans la carte.

Sans relais (ou hors ligne), l'app marche comme avant : photo Wikimedia, sinon motif + initiales.

## Mettre en ligne (une seule fois)

Dans un terminal, depuis le dossier `Rapdex-web\worker` :

```powershell
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put SPOTIFY_CLIENT_ID
npx wrangler secret put SPOTIFY_CLIENT_SECRET
```

- `wrangler login` ouvre le navigateur : connecte-toi à ton compte Cloudflare et autorise.
- `wrangler deploy` affiche l'adresse du relais : `https://rapdex-spotify.<ton-sous-domaine>.workers.dev`.
- Les deux `secret put` te demandent de coller la valeur (Dashboard Spotify → ton app → Settings).
  Elles restent chez Cloudflare, jamais sur GitHub.

Ensuite, l'adresse du relais va dans `.github/workflows/pages.yml` (variable `VITE_SPOTIFY_PROXY`)
pour que le site en ligne l'utilise.

## Essayer en local

1. Fichier `worker\.dev.vars` (ignoré par git) avec `SPOTIFY_CLIENT_ID=…` et `SPOTIFY_CLIENT_SECRET=…`.
2. `npm run dev` dans `worker\` (relais sur http://127.0.0.1:8787).
3. Dans `.env.local` à la racine : `VITE_SPOTIFY_PROXY=http://127.0.0.1:8787`, puis `npm run dev` à la racine.

## Règles Spotify

Suivies : logo Spotify et lien « Ouvrir sur Spotify », aucune copie gardée dans les cartes,
relais réservé au site RapDex.
Entorses assumées (choix de Théo) : Spotify interdit les jeux et le recadrage des images,
RapDex est un jeu de cartes et recadre les photos. Risque : Spotify peut couper la clé ;
l'app retombe alors sur les photos Wikimedia.
