import { useEffect, useState } from 'react'
import { searchCatalog, suggestArtists } from './catalog'
import { searchArtists, SearchError, type MbArtist, type SearchErrorKind } from './musicbrainz'

const DEBOUNCE_MS = 300
const MIN_LENGTH = 2

export type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  /**
   * `refining` : liste provisoire, la recherche complète va la remplacer.
   * `source` : « catalog » (catalogue des artistes, immédiat) ou « everywhere » (recherche complète).
   */
  | { status: 'done'; results: MbArtist[]; refining: boolean; source: 'catalog' | 'everywhere' }
  | { status: 'error'; kind: SearchErrorKind }

/**
 * Recherche « pendant la frappe » : on attend 300 ms sans nouvelle touche avant de chercher,
 * et on annule la recherche précédente si le texte change.
 *
 * 1. D'abord le catalogue des artistes (catalog.ts) : s'il a un artiste dont le nom est ce qui est tapé
 *    (ou commence par là), ses résultats suffisent, en une fraction de seconde.
 * 2. Sinon, la recherche complète (MusicBrainz, Wikidata, Spotify : voir musicbrainz.ts), plus lente ;
 *    les résultats approchants du catalogue s'affichent en attendant.
 * `searchEverywhere` lance la recherche complète même si le catalogue a répondu (« Ce n'est pas lui ? »).
 * `retry` relance la même recherche (après une erreur).
 */
export function useArtistSearch(query: string): {
  state: SearchState
  retry: () => void
  searchEverywhere: () => void
} {
  /** L'état de la dernière recherche lancée, et le texte qu'elle cherchait. */
  const [current, setCurrent] = useState<{ text: string; state: SearchState }>({ text: '', state: { status: 'idle' } })
  const [attempt, setAttempt] = useState(0)
  /** Texte pour lequel on a demandé la recherche complète. */
  const [wideFor, setWideFor] = useState<string | null>(null)
  const text = query.trim()
  const wide = wideFor === text
  const tooShort = text.length < MIN_LENGTH

  useEffect(() => {
    if (tooShort) return
    const controller = new AbortController()
    const { signal } = controller
    const set = (state: SearchState) => {
      if (!signal.aborted) setCurrent({ text, state })
    }
    const timer = setTimeout(async () => {
      let fallback: MbArtist[] = []
      try {
        if (!wide) {
          const catalog = await searchCatalog(text, signal)
          if (catalog?.strong) return set({ status: 'done', results: catalog.results, refining: false, source: 'catalog' })
          fallback = catalog?.results ?? []
          set(
            fallback.length > 0
              ? { status: 'done', results: fallback, refining: true, source: 'catalog' }
              : { status: 'loading' },
          )
        } else {
          set({ status: 'loading' })
        }
        const results = await searchArtists(text, signal, (partial) =>
          set({ status: 'done', results: partial, refining: true, source: 'everywhere' }),
        )
        set({ status: 'done', results, refining: false, source: 'everywhere' })
        // Trouvés ailleurs que dans le catalogue : proposés au catalogue (la prochaine fois, immédiat).
        if (!signal.aborted) suggestArtists(results)
      } catch (err: unknown) {
        if (signal.aborted) return
        // Recherche complète en échec : les résultats du catalogue valent mieux qu'une erreur.
        if (fallback.length > 0) return set({ status: 'done', results: fallback, refining: false, source: 'catalog' })
        set({ status: 'error', kind: err instanceof SearchError ? err.kind : 'unknown' })
      }
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [text, tooShort, wide, attempt])

  let state: SearchState
  if (tooShort) state = { status: 'idle' }
  // Le texte a changé depuis la dernière recherche : la nouvelle part dans un instant.
  else if (current.text !== text) state = { status: 'loading' }
  else state = current.state
  return {
    state,
    retry: () => setAttempt((n) => n + 1),
    searchEverywhere: () => setWideFor(text),
  }
}
