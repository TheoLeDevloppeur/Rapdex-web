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
import { loadCatalogPhotos } from './lib/catalog'
import { checkDeaths, fillMissingPhotos, fixSpotifyOwners, freezeRarities, getCards, removeIneligibleCards } from './lib/db'
import { showToast } from './lib/toast'
import { loadRarities } from './lib/rarity'
import { captureInvite } from './lib/social'
import { Ajouter } from './pages/Ajouter'
import { Ami } from './pages/Ami'
import { AmiCarte } from './pages/AmiCarte'
import { Amis } from './pages/Amis'
import { Collection } from './pages/Collection'
import { Detail } from './pages/Detail'
import { Index } from './pages/Index'
import { Profil } from './pages/Profil'

// Lien d'invitation d'un ami (« ?invite=… ») : gardé, et l'appli s'ouvre sur l'onglet Amis.
captureInvite()

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Collection /> },
      { path: '/ajouter', element: <Ajouter /> },
      { path: '/carte/:id', element: <Detail /> },
      { path: '/index', element: <Index /> },
      { path: '/amis', element: <Amis /> },
      { path: '/amis/:id', element: <Ami /> },
      { path: '/amis/:id/carte/:artistId', element: <AmiCarte /> },
      { path: '/profil', element: <Profil /> },
    ],
  },
  // Sur GitHub Pages, l'appli vit dans /Rapdex-web/ : les adresses /carte/… deviennent /Rapdex-web/carte/…
], { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' })

// La rareté des artistes vient de public/rarity.json : on le lit avant d'afficher les cartes,
// puis on fige celle des cartes qui n'en avaient pas encore (voir freezeRarities).
await loadRarities()
await freezeRarities().catch(() => {})
// Photos Spotify des cartes, venues du catalogue des artistes : gardées sur le téléphone, mises à jour
// une fois par jour (voir catalog.ts). Les cartes n'ont alors plus à les demander au relais Spotify.
loadCatalogPhotos(await getCards().then((cards) => cards.map((c) => c.id), () => []))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)

// Photos Wikimedia des cartes qui n'en ont pas encore, en arrière-plan (et dès que le réseau revient).
void fillMissingPhotos()
window.addEventListener('online', () => void fillMissingPhotos())
// Artistes décédés (ruban « En mémoire »), vérifiés sur Wikidata en arrière-plan.
void checkDeaths()
window.addEventListener('online', () => void checkDeaths())
// Cartes de non-musiciens, d'artistes trop anciens ou absents de Spotify, ajoutées avant la règle :
// retirées (une fois). Wikidata, MusicBrainz ou Spotify lent ou débordé : on réessaie une minute plus
// tard (5 fois au plus), puis à la prochaine ouverture de l'appli.
let sortRetries = 0
async function sortCards() {
  // D'abord les cartes qui portaient le compte Spotify d'un homonyme (le groupe italien « Future » avec
  // la photo du rappeur) : elles passent au bon artiste, fusionnées si tu l'avais déjà.
  const merged = await fixSpotifyOwners()
  if (merged.length > 0) {
    showToast(
      `${merged.join(', ')} : ${merged.length > 1 ? "cartes au nom d'un homonyme, corrigées" : "carte au nom d'un homonyme, corrigée"}. ` +
        'Tes concerts sont gardés sur la bonne carte.',
    )
  }
  const { removed: names, pending } = await removeIneligibleCards()
  if (pending && sortRetries++ < 5) setTimeout(() => void sortCards(), 60_000)
  if (names.length === 0) return
  const list = names.length > 3 ? `${names.slice(0, 3).join(', ')} et ${names.length - 3} autres` : names.join(', ')
  showToast(
    `${names.length > 1 ? `${names.length} cartes retirées` : 'Carte retirée'} : ${list}. ` +
      'Seuls les artistes de musique sur Spotify, assez écoutés, ont une carte.',
  )
}
void sortCards()
window.addEventListener('online', () => void sortCards())

// Compte Discord (optionnel) et synchro de la collection. Rien ne se passe si les comptes sont désactivés.
startSync()
void startAuth()
