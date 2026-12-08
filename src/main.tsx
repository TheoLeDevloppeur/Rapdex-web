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
])

// La rareté des artistes vient de public/rarity.json : on le lit avant d'afficher les cartes.
await loadRarities()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
