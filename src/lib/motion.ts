import { useSyncExternalStore } from 'react'

/**
 * Mouvement réduit : réglage du système (Windows : Paramètres → Accessibilité → Effets visuels →
 * Effets d'animation ; iPhone/Android : réglages d'accessibilité). Quand il est actif, les animations
 * sont remplacées par un affichage direct, comme dans l'app Expo.
 */
const media = () => window.matchMedia('(prefers-reduced-motion: reduce)')

export const prefersReducedMotion = () => media().matches

/** Suit le réglage en direct (il peut changer pendant que l'appli est ouverte). */
export function useReducedMotion(): boolean {
  return useSyncExternalStore((onChange) => {
    const query = media()
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, prefersReducedMotion)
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
