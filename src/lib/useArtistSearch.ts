import { useEffect, useState } from 'react'
import { peekSearch, searchArtists, SearchError, type MbArtist, type SearchErrorKind } from './musicbrainz'

const DEBOUNCE_MS = 300
const MIN_LENGTH = 2

export type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  /** `refining` : première liste, Wikidata va encore l'affiner. */
  | { status: 'done'; results: MbArtist[]; refining: boolean }
  | { status: 'error'; kind: SearchErrorKind }

/**
 * Recherche « pendant la frappe » : on attend 300 ms sans nouvelle touche avant de chercher,
 * et on annule la recherche précédente si le texte change.
 * Une recherche déjà faite (moins de 24 h) s'affiche tout de suite, sans attendre ni réseau.
 * Sinon, une première liste s'affiche dès que MusicBrainz a répondu, puis Wikidata et Spotify l'affinent.
 * `retry` relance la même recherche (après une erreur).
 */
export function useArtistSearch(query: string): { state: SearchState; retry: () => void } {
  /** L'état de la dernière recherche lancée, et le texte qu'elle cherchait. */
  const [current, setCurrent] = useState<{ text: string; state: SearchState }>({ text: '', state: { status: 'idle' } })
  const [attempt, setAttempt] = useState(0)
  const text = query.trim()

  const tooShort = text.length < MIN_LENGTH
  const known = tooShort ? undefined : peekSearch(text)

  useEffect(() => {
    if (tooShort || known) return
    const controller = new AbortController()
    const set = (state: SearchState) => {
      if (!controller.signal.aborted) setCurrent({ text, state })
    }
    const timer = setTimeout(() => {
      set({ status: 'loading' })
      searchArtists(text, controller.signal, (results) => set({ status: 'done', results, refining: true }))
        .then((results) => set({ status: 'done', results, refining: false }))
        .catch((err: unknown) => set({ status: 'error', kind: err instanceof SearchError ? err.kind : 'unknown' }))
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [text, tooShort, known, attempt])

  let state: SearchState
  if (tooShort) state = { status: 'idle' }
  else if (known) state = { status: 'done', results: known, refining: false }
  // Le texte a changé depuis la dernière recherche : la nouvelle part dans un instant.
  else if (current.text !== text) state = { status: 'loading' }
  else state = current.state
  return { state, retry: () => setAttempt((n) => n + 1) }
}
