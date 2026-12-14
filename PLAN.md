# RapDex — Plan de développement de la web app (v1)

8 décembre 2026 · Théo Nussbaum

La v1 de RapDex est une web app installable (PWA) où l'on ajoute à la main la carte d'un artiste vu en concert. Le plan tient en 7 étapes, soit environ 6 à 7 semaines à 10 h par semaine, pour 0 €.

## Objectif et périmètre de la v1

La v1 est finie quand un ami peut installer RapDex sur son téléphone, ajouter trois artistes vus en concert et voir leur rareté.

| Dans la v1 | Repoussé en v2 |
| --- | --- |
| Ajout manuel d'un artiste vu en concert | Scan ou photo du billet |
| Collection, détail de carte, profil | Amis, partage, lien d'invitation |
| Visuel de carte généré à partir du nom | Anti-triche, numéros de billet uniques |
| Rareté calculée (commune à légendaire) | Comptes utilisateurs et synchronisation |
| Fonctionne hors ligne, installable | Publication sur les stores |

## Stack technique et outils

Tout est gratuit et tourne dans le navigateur : pas de compte Apple ni Google Play, pas de serveur obligatoire pour la v1.

| Besoin | Choix | Pourquoi |
| --- | --- | --- |
| Framework | React + Vite (TypeScript conseillé) | Rapide à lancer, énorme communauté, rechargement instantané |
| PWA | Plugin vite-plugin-pwa | Génère le manifest et le service worker (installable + hors ligne) |
| Navigation | React Router | 4 écrans : Collection, Ajouter, Détail, Profil |
| Stockage | IndexedDB via la librairie Dexie | La collection reste sur le téléphone, sans compte |
| Style | Ton design system en variables CSS | Tu l'as déjà, pas besoin d'une librairie UI |
| Données artistes | API MusicBrainz (gratuite, sans clé) | Recherche d'artistes et identifiant unique (MBID) |
| Hébergement | Netlify, Vercel ou GitHub Pages | Gratuit, HTTPS inclus (obligatoire pour une PWA) |
| Code | Dépôt GitHub | Historique, sauvegarde, déploiement automatique |

Prérequis sur ton PC : Node.js (version LTS), Git, VS Code, et un téléphone sur le même Wi-Fi pour tester.

## Étapes de développement

Chaque étape se termine par quelque chose qui marche et que tu peux montrer. Coche les tâches au fur et à mesure.

### Étape 1 — Mise en place (semaine 1, ~5 h)

- [x] Créer le projet : `npm create vite@latest rapdex -- --template react-ts`
- [x] Créer le dépôt GitHub et faire le premier commit
- [x] Installer React Router et créer 4 pages vides : Collection, Ajouter, Détail, Profil
- [x] Ajouter une barre de navigation en bas (style appli mobile)
- [x] Importer ton design system en variables CSS (couleurs, typo, espacements, rayons)

Fini quand : tu navigues entre les 4 écrans vides sur ton PC.

### Étape 2 — Écran Collection avec fausses données (semaine 1-2, ~8 h)

- [x] Écrire un fichier `artists.json` avec 10 rappeurs de test (nom, id, genre, rareté)
- [x] Garder le code couleur par genre (rap, chant, DJ) en plus de la rareté : le genre colore la carte, la rareté donne bordure, halo et reflet
- [x] Créer le composant `Card` (nom, rareté, visuel provisoire)
- [x] Afficher la grille de cartes, avec un style différent par rareté (bordure, couleur)
- [x] Ajouter un filtre par rareté et un compteur « X cartes »
- [x] Gérer l'état vide : « Aucune carte, va voir un concert ! » (aperçu provisoire : `/?vide`)

Fini quand : la grille ressemble à ta maquette.

### Étape 3 — Stockage local (semaine 2, ~5 h)

- [x] Installer Dexie et créer la base `rapdex` avec une table `cards`
- [x] Écrire les fonctions `addCard`, `getCards`, `removeCard`
- [x] Brancher l'écran Collection sur la base au lieu du JSON
- [x] Empêcher les doublons (un artiste = une carte ; un 2e concert incrémente un compteur)

Fini quand : une carte ajoutée reste là après fermeture du navigateur.

### Étape 4 — Écran « J'ai vu cet artiste » (semaine 3, ~10 h)

- [x] Champ de recherche relié à l'API MusicBrainz (`/ws/2/artist?query=...&fmt=json`)
- [x] Attendre 400 ms après la frappe avant de chercher (debounce) et respecter 1 requête par seconde
- [x] Afficher les résultats et ajouter la carte au clic, avec la date du jour
- [x] Genre (rap, chant, DJ) ajouté automatiquement d'après la description et les tags MusicBrainz, sans rien demander : un toucher sur un résultat ajoute la carte
- [x] Animation de déblocage de la carte (le moment « wow » de l'appli)
- [x] Gérer les erreurs : pas de réseau, aucun résultat, MusicBrainz surchargé (réessai automatique)

À surveiller : MusicBrainz répond souvent 503 (trop de requêtes) aux navigateurs, qui ne peuvent pas envoyer de User-Agent identifiant l'appli. Si ça gêne les testeurs, passer par une petite fonction Netlify/Vercel qui relaie la recherche avec un User-Agent « RapDex/1.0 » (étape 7).

Fini quand : tu cherches un vrai rappeur et sa carte apparaît dans ta collection.

### Étape 5 — Visuel généré et écran Détail (semaine 4, ~10 h)

- [x] Écrire une fonction qui transforme le nom en nombre (hash), puis en couleurs et en motif
- [x] Dessiner le visuel en SVG : même nom = même visuel, toujours
- [x] Écran Détail : grand visuel, nom, rareté, date d'obtention, nombre de fois vu
- [x] Bouton pour retirer une carte (avec confirmation)

Fini quand : chaque carte a un visuel unique, sans aucune photo.

Ajout (décembre 2026) : les cartes ont maintenant l'habillage de la maquette « Cartes & raretés » (cadre, pastille, initiales et motif selon la rareté, perforation de billet) et une **photo** quand c'est possible :
- [x] Photo Wikimedia automatique (MBID → Wikidata P434 → photo P18 → Wikimedia Commons), gratuite et sous licence libre : 153 artistes sur 169 de la liste en ont une. Crédit (auteur, licence, lien) affiché sur la fiche, comme l'exigent les licences.
- [x] Cartes existantes ou ajoutées sans réseau : photo cherchée en arrière-plan au lancement ; artiste sans photo : nouvel essai tous les 30 jours.
- [x] « Mettre ma photo du concert » sur la fiche : photo du téléphone, réduite (~20-150 Ko) et gardée dans la carte. Elle passe avant la photo Wikimedia.
- [x] Photos gardées par le service worker pour la collection hors ligne. Sans photo, la carte garde motif et initiales.

### Étape 6 — Profil et transformation en PWA (semaine 5, ~8 h)

- [x] Profil : total de cartes, répartition par rareté, première et dernière carte (+ concerts, répartition par genre, artiste le plus vu)
- [x] Installer `vite-plugin-pwa` et remplir le manifest (nom, icônes 192 et 512 px, couleurs)
- [x] Mettre en cache l'appli pour qu'elle s'ouvre hors ligne
- [x] Vérifier que l'appli est installable : Chrome a retiré l'audit PWA de Lighthouse, on vérifie dans DevTools → Application → Manifest (et Service workers)
- [x] Bouton « Installer RapDex » dans le Profil (Android/Chrome) et explication pour iPhone

Fini quand : l'icône RapDex est sur ton écran d'accueil et l'appli s'ouvre en mode avion.

### Étape 7 — Mise en ligne et test (semaine 6-7, ~10 h)

- [x] Préparer Netlify : `netlify.toml` (build, redirections de l'appli à une page, en-têtes de cache)
- [x] Relais MusicBrainz sur Netlify (`netlify/functions/musicbrainz.mjs`) : s'identifie et met en cache, contre les 503
- [ ] Pousser le code sur GitHub et brancher le dépôt sur Netlify (déploiement à chaque push)
- [ ] Tester sur Android (Chrome) et iPhone (Safari, « Ajouter à l'écran d'accueil »)
- [x] Brancher le fichier de rareté produit par le script : l'appli lit `public/rarity.json` au démarrage
- [ ] Faire tester par 5 à 10 potes et noter leurs retours (fiche : `TESTS-POTES.md`)
- [ ] Corriger les bugs bloquants, puis taguer la version `v1.0`

Fini quand : des amis utilisent RapDex sans ton aide.

## Script de rareté (en parallèle des étapes 5 à 7)

La rareté se calcule une fois par semaine par un petit script, pas par l'appli : l'appli lit juste un fichier `rarity.json`.

Formule de départ : rareté = demande ÷ offre, soit auditeurs Last.fm ÷ (concerts sur 12 mois + 1).

Mise à jour (décembre 2026) : Last.fm exige désormais l'abonnement Pro (payant) pour les clés API, et Deezer réserve son API aux développeurs qu'il approuve et interdit d'en faire une base de données. La demande se mesure donc avec les **vues Wikipédia sur 12 mois** (pages française + anglaise, statistiques ouvertes de Wikimedia) : rareté = vues Wikipédia ÷ (concerts sur 12 mois + 1). La rareté est **figée** quand on obtient la carte.

Après le premier calcul (stars américaines toutes légendaires) : seulement la page Wikipédia **française**, et l'offre compte les concerts des **3 dernières années** pondérés 1 / 0,5 / 0,25. Classement validé et appliqué le 10 décembre 2026 : 160 artistes, 4 légendaires (PNL, Stromae, Diam's, Indila), 20 épiques, 40 rares, 96 communes. Limite connue : setlist.fm manque des concerts de rap français, donc un artiste à 0 concert peut paraître plus rare qu'il ne l'est.

- [x] Créer une clé API setlist.fm (gratuite avec un compte ; usage non commercial) et la mettre dans `.env.local`
- [x] Script Node (`scripts/rarity.mjs`, `npm run rarity`) : pour chaque artiste de la liste, récupérer les vues Wikipédia (via MusicBrainz → Wikidata) et compter les concerts des 12 derniers mois (setlist.fm)
- [x] Calculer le score, puis le classer par centiles : 45 % commune, 30 % rare, 15 % épique, 10 % légendaire (à ajuster dans `TIERS`)
- [x] Écrire `rarity.json` : `{ mbid: "legendaire", ... }` (+ `scripts/rarity-report.md` pour vérifier)
- [x] Le lancer chaque semaine avec GitHub Actions (`.github/workflows/rarity.yml`, le lundi à 4 h)
- [x] (décembre 2026, avec les comptes) Calcul chaque jour, sur la liste + tous les artistes des collections des joueurs ; chaque artiste remesuré une fois par semaine ; sans page Wikipédia française → « commune »
- [x] Vérifier sur 20 rappeurs que tu connais : le résultat doit te paraître crédible

La liste suivie est `scripts/seed-artists.txt` (au départ les 169 artistes de l'app mobile). Un artiste absent du fichier reçoit « commune » par défaut. Sans serveur ni comptes, le script ne peut pas savoir ce que les potes ajoutent : ajoute leurs artistes à la main dans la liste.

## Structure du projet et modèle de données

Une carte stockée dans le téléphone contient 6 champs ; la rareté vient du fichier `rarity.json`.

```
rapdex/
├─ public/
│  ├─ icons/            icônes PWA 192 et 512 px
│  └─ rarity.json       produit par le script de rareté
├─ src/
│  ├─ pages/            Collection, Ajouter, Detail, Profil
│  ├─ components/       Card, CardVisual, NavBar, RarityBadge
│  ├─ lib/
│  │  ├─ db.ts          base Dexie (addCard, getCards…)
│  │  ├─ musicbrainz.ts recherche d'artistes
│  │  └─ visual.ts      nom → hash → couleurs et motif
│  └─ styles/tokens.css ton design system
├─ scripts/rarity.mjs   calcul hebdomadaire (+ seed-artists.txt, artists.json)
├─ netlify/functions/   relais MusicBrainz
├─ netlify.toml         hébergement Netlify
└─ vite.config.ts       configuration PWA
```

| Champ | Type | Exemple |
| --- | --- | --- |
| id | texte (MBID MusicBrainz) | identifiant unique de l'artiste |
| name | texte | Nom de l'artiste |
| genre | `rap`, `chant` ou `dj` | rap (donne la couleur de la carte) |
| unlockedAt | date | 2026-12-20 |
| timesSeen | nombre | 1 |
| lastSeenAt | date | 2026-12-20 |
| note | texte, optionnel | souvenir du concert |

## Après la v1

On ne démarre la v2 qu'une fois que la v1 a une dizaine d'utilisateurs réguliers. Pistes prévues : photo du billet avec lecture du nom, onglet Amis et lien d'invitation, numéros de billet uniques contre la triche, comptes et synchronisation (Supabase en offre gratuite par exemple), puis les questions de licences avant toute publication.
