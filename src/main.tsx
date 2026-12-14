import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'

import './styles/fonts.css'
import './styles/tokens.css'
import './styles/global.css'

// Importé tôt pour ne pas rater la proposition d'installation du navigateur.
import './lib/install'
// Pose tout de suite la classe « reduce-motion » sur <html> selon le réglage des animations.
import './lib/motion'

import { Layout } from './components/Layout'
import { fillMissingPhotos, freezeRarities } from './lib/db'
import { loadRarities } from './lib/rarity'
import { Ajouter } from './pages/Ajouter'
import { Collection } from './pages/Collection'
import { Detail } from './pages/Detail'
import { Profil } from './pages/Profil'

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Collection /> },
      { path: '/ajouter', element: <Ajouter /> },
      { path: '/carte/:id', element: <Detail /> },
      { path: '/profil', element: <Profil /> },
    ],
  },
  // Sur GitHub Pages, l'appli vit dans /Rapdex-web/ : les adresses /carte/… deviennent /Rapdex-web/carte/…
], { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' })

// La rareté des artistes vient de public/rarity.json : on le lit avant d'afficher les cartes,
// puis on fige celle des cartes qui n'en avaient pas encore (voir freezeRarities).
await loadRarities()
await freezeRarities().catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)

// Photos Wikimedia des cartes qui n'en ont pas encore, en arrière-plan (et dès que le réseau revient).
void fillMissingPhotos()
window.addEventListener('online', () => void fillMissingPhotos())
