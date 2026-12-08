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

## Organisation

- `src/pages/` : les 4 écrans (Collection, Ajouter, Détail, Profil)
- `src/components/` : composants partagés (barre de navigation, mise en page)
- `src/styles/tokens.css` : le système de design en variables CSS
- `PLAN.md` : le plan de développement étape par étape
