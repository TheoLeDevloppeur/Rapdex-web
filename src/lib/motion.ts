import { useSyncExternalStore } from 'react'

/**
 * Animations : réglage de l'appli (Profil → Animations), gardé dans le navigateur.
 * - auto : suit le réglage « mouvement réduit » du système (Windows : Paramètres → Accessibilité →
 *   Effets visuels → Effets d'animation ; iPhone/Android : réglages d'accessibilité) ;
 * - on : toujours animer, même si le système demande de réduire les animations ;
 * - off : jamais d'animation.
 *
 * L'état courant est aussi posé en classe sur <html> (« reduce-motion ») pour que le CSS suive.
 */
export type AnimationSetting = 'auto' | 'on' | 'off'

const KEY = 'rapdex-animations'
const media = () => window.matchMedia('(prefers-reduced-motion: reduce)')
const listeners = new Set<() => void>()

export function getAnimationSetting(): AnimationSetting {
  const value = localStorage.getItem(KEY)
  return value === 'on' || value === 'off' ? value : 'auto'
}

export function setAnimationSetting(value: AnimationSetting) {
  if (value === 'auto') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, value)
  update()
}

/** true si les animations doivent être remplacées par un affichage direct. */
export function prefersReducedMotion() {
  const setting = getAnimationSetting()
  return setting === 'off' || (setting === 'auto' && media().matches)
}

/** Le système demande-t-il de réduire les animations ? (pour l'expliquer dans le Profil) */
export const systemReducesMotion = () => media().matches

function update() {
  document.documentElement.classList.toggle('reduce-motion', prefersReducedMotion())
  listeners.forEach((l) => l())
}

// Au démarrage, et à chaque changement du réglage système.
update()
media().addEventListener('change', update)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Suit le réglage en direct (il peut changer pendant que l'appli est ouverte). */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion)
}

export function useAnimationSetting(): AnimationSetting {
  return useSyncExternalStore(subscribe, getAnimationSetting)
}

function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    // Pas de vibreur (ordinateur, iPhone) : rien à faire.
  }
}

/**
 * Vibrations, équivalents web d'expo-haptics (Android seulement : Safari sur iPhone ne vibre pas).
 */
export const haptic = {
  selection: () => vibrate(8),
  light: () => vibrate(12),
  heavy: () => vibrate(35),
  success: () => vibrate([18, 60, 28]),
  warning: () => vibrate([25, 50, 25]),
}
