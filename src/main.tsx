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
import { startAuth } from './lib/auth'
import { startSync } from './lib/sync'
import { startArtists } from './lib/artists'
import { captureInvite } from './lib/social'
import { Ajouter } from './pages/Ajouter'
import { Ami } from './pages/Ami'
import { AmiCarte } from './pages/AmiCarte'
import { Amis } from './pages/Amis'
import { Collection } from './pages/Collection'
import { Confidentialite } from './pages/Confidentialite'
import { Detail } from './pages/Detail'
import { Index } from './pages/Index'
import { Crash, Introuvable } from './pages/Perdu'
import { Profil } from './pages/Profil'

// Lien d'invitation d'un ami (« ?invite=… ») : gardé, et l'appli s'ouvre sur l'onglet Amis.
captureInvite()

const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <Crash />,
    children: [
      { path: '/', element: <Collection /> },
      { path: '/ajouter', element: <Ajouter /> },
      { path: '/carte/:id', element: <Detail /> },
      { path: '/index', element: <Index /> },
      { path: '/amis', element: <Amis /> },
      { path: '/amis/:id', element: <Ami /> },
      { path: '/amis/:id/carte/:artistId', element: <AmiCarte /> },
      { path: '/profil', element: <Profil /> },
      { path: '/confidentialite', element: <Confidentialite /> },
      { path: '*', element: <Introuvable /> },
    ],
  },
  // Sur GitHub Pages, l'appli vit dans /Rapdex-web/ : les adresses /carte/… deviennent /Rapdex-web/carte/…
], { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)

// La liste des artistes (Index, raretés, photos) : la copie du téléphone s'affiche tout de suite, et se met
// à jour en arrière-plan.
startArtists()

// Compte Discord (optionnel) et synchro de la collection. Rien ne se passe si les comptes sont désactivés.
startSync()
void startAuth()
