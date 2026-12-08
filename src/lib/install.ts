import { useSyncExternalStore } from 'react'

/**
 * Installation de la PWA sur l'écran d'accueil.
 * - Android / Chrome : le navigateur envoie l'événement « beforeinstallprompt » ; on le garde
 *   pour afficher notre propre bouton « Installer ».
 * - iPhone / Safari : pas de bouton possible, il faut passer par Partager → « Sur l'écran d'accueil ».
 * Ce fichier est importé dès le démarrage (main.tsx) pour ne pas rater l'événement.
 */

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: InstallPromptEvent | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  deferred = e as InstallPromptEvent
  notify()
})

window.addEventListener('appinstalled', () => {
  deferred = null
  notify()
})

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** L'appli est déjà ouverte depuis l'écran d'accueil. */
export function isInstalled() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** iPhone ou iPad (les iPad récents se présentent comme des Mac tactiles). */
export function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
}

/** Renvoie une fonction qui ouvre la fenêtre d'installation, ou null si le navigateur ne la propose pas. */
export function useInstallPrompt(): (() => Promise<void>) | null {
  const event = useSyncExternalStore(subscribe, () => deferred)
  if (!event) return null
  return async () => {
    await event.prompt()
    await event.userChoice
    deferred = null
    notify()
  }
}
