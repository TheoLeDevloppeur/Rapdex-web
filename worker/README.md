# Relais Spotify de RapDex

Petit serveur gratuit (Cloudflare Workers) qui garde la clé secrète Spotify et renvoie la photo
d'un artiste à RapDex. L'app ne s'en sert qu'en dernier recours : ni ta photo du concert, ni photo
Wikimedia. Sans relais, l'app marche comme avant (motif + initiales).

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

## Règles Spotify suivies

Image entière (pas de recadrage, rien par-dessus), logo Spotify et lien « Ouvrir sur Spotify »,
aucune copie gardée sur le téléphone. Le relais ne répond qu'au site RapDex.
Reste une entorse assumée : Spotify interdit les jeux, et RapDex en est un.
