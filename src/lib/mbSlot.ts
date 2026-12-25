/**
 * MusicBrainz : 1 requête par seconde au maximum, pour toute l'app (recherche et vérification des
 * liens Spotify). Au-delà, il répond 503.
 */

const MIN_GAP_MS = 1100

let nextSlot = 0

export function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (ms <= 0) return resolve()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason)
    })
  })
}

/**
 * Attend son tour : au moins MIN_GAP_MS entre deux requêtes, même si plusieurs partent en même temps.
 * Annulée pendant l'attente (une touche de plus) : son tour est rendu, sinon chaque lettre tapée retarderait la
 * dernière recherche d'une seconde.
 */
export function waitForSlot(signal?: AbortSignal) {
  const now = Date.now()
  const at = Math.max(now, nextSlot)
  const after = at + MIN_GAP_MS
  nextSlot = after
  return sleep(at - now, signal).catch((reason: unknown) => {
    if (nextSlot === after) nextSlot = at
    throw reason
  })
}
