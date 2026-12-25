import { useLayoutEffect } from 'react'
import { Outlet, useLocation, useNavigationType } from 'react-router'
import { useAuth } from '../lib/auth'
import { Bienvenue } from '../pages/Bienvenue'
import { NavBar } from './NavBar'
import { ToastHost } from './Toast'

/** Où on en était dans chaque page. */
const positions = new Map<string, number>()
/** Au plus le temps d'attendre les cartes de la base, qui donnent sa hauteur à la page. */
const WAIT_MS = 1000

/** Une nouvelle page s'ouvre en haut ; un retour (bouton du téléphone ou lien « ‹ Collection »), là où on en était. */
function useScrollPosition() {
  const { key, pathname, state } = useLocation()
  const type = useNavigationType()
  const back = type === 'POP' || (state as { back?: boolean } | null)?.back === true
  useLayoutEffect(() => {
    history.scrollRestoration = 'manual'
    const target = back ? (positions.get(pathname) ?? 0) : 0
    const start = performance.now()
    let frame = 0
    const go = () => {
      window.scrollTo(0, target)
      if (window.scrollY < target - 1 && performance.now() - start < WAIT_MS) frame = requestAnimationFrame(go)
    }
    go()
    const save = () => positions.set(pathname, window.scrollY)
    window.addEventListener('scroll', save, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', save)
    }
  }, [key, pathname, back])
}

/**
 * Il faut un compte : sans lui, toutes les adresses montrent l'écran de connexion, sauf la page de confidentialité
 * (à lire avant de créer un compte). Comptes désactivés (pas de Supabase configuré) : l'appli s'ouvre normalement.
 */
export function Layout() {
  useScrollPosition()
  const { status } = useAuth()
  const { pathname } = useLocation()
  if (status === 'signed-out' || status === 'loading') {
    return (
      <div className="app solo">
        <main>{/^\/confidentialite\/?$/.test(pathname) ? <Outlet /> : <Bienvenue />}</main>
        <ToastHost />
      </div>
    )
  }
  return (
    <div className="app">
      <main>
        <Outlet />
      </main>
      <ToastHost />
      <NavBar />
    </div>
  )
}
