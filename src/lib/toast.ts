import { useSyncExternalStore } from 'react'

/**
 * Petit message en bas de l'écran après une action (« Concert ajouté », « Ajout annulé »),
 * avec au besoin un bouton (« Annuler »). Un seul message à la fois ; il part tout seul (4 s, 8 s avec bouton).
 */
export type Toast = {
  id: number
  text: string
  action?: { label: string; run: () => void }
}

let current: Toast | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let nextId = 1
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => l())
}

/** Avec un bouton (« Annuler »), le message reste plus longtemps : le temps de lire et de toucher. */
export function showToast(text: string, action?: Toast['action'], ms = action ? 8000 : 4000) {
  clearTimeout(timer)
  current = { id: nextId++, text, action }
  emit()
  timer = setTimeout(hideToast, ms)
}

export function hideToast() {
  clearTimeout(timer)
  current = null
  emit()
}

export function useToast() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )
}
