import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'

import './styles/fonts.css'
import './styles/tokens.css'
import './styles/global.css'

// Importé tôt pour ne pas rater la proposition d'installation du navigateur.
import './lib/install'

import { Layout } from './components/Layout'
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
