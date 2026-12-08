import { useEffect, useState } from 'react'
import { searchArtists, SearchError, type MbArtist, type SearchErrorKind } from './musicbrainz'

const DEBOUNCE_MS = 400
const MIN_LENGTH = 2

export type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; results: MbArtist[] }
  | { status: 'error'; kind: SearchErrorKind }

/**
 * Recherche « pendant la frappe » : on attend 400 ms sans nouvelle touche avant de chercher,
 * et on annule la recherche précédente si le texte change.
 * `retry` relance la même recherche (après une erreur).
 */
export function useArtistSearch(query: string): { state: SearchState; retry: () => void } {
  const [state, setState] = useState<SearchState>({ status: 'idle' })
  const [attempt, setAttempt] = useState(0)
  const text = query.trim()

  const tooShort = text.length < MIN_LENGTH

  useEffect(() => {
    if (tooShort) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setState({ status: 'loading' })
      searchArtists(text, controller.signal)
        .then((results) => setState({ status: 'done', results }))
        .catch((err: unknown) => {
          if (controller.signal.aborted) return
          setState({ status: 'error', kind: err instanceof SearchError ? err.kind : 'unknown' })
        })
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [text, tooShort, attempt])

  return { state: tooShort ? { status: 'idle' } : state, retry: () => setAttempt((n) => n + 1) }
}
