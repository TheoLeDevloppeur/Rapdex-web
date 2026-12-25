/**
 * La dernière carte ajoutée, pour l'animation d'arrivée dans la collection et l'étiquette « NEW »
 * (comme lastAdded dans l'app Expo). Gardée dans le navigateur (localStorage).
 * landed = false tant que la carte n'a pas encore « atterri » dans la grille.
 */
const KEY = 'rapdex-last-added'

export type LastAdded = { id: string; landed: boolean }

export function getLastAdded(): LastAdded | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (value && typeof value === 'object' && typeof (value as LastAdded).id === 'string') {
      return value as LastAdded
    }
  } catch {
    // Valeur abîmée : on fait comme s'il n'y en avait pas.
  }
  return null
}

function save(value: LastAdded) {
  try {
    localStorage.setItem(KEY, JSON.stringify(value))
  } catch {
    // Stockage plein : pas d'étiquette « NEW », la carte, elle, est bien là.
  }
}

export const setLastAdded = (id: string) => save({ id, landed: false })

/** Ajout annulé : plus d'étiquette « NEW » ni d'animation d'arrivée pour cette carte. */
export function clearLastAdded(id: string) {
  if (getLastAdded()?.id === id) localStorage.removeItem(KEY)
}

export function markLanded() {
  const last = getLastAdded()
  if (last && !last.landed) save({ ...last, landed: true })
}
