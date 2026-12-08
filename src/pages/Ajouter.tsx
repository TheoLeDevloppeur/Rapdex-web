import { useState, type CSSProperties, type ReactNode } from 'react'
import { GenreIcon } from '../components/GenreBadge'
import { Reveal, type RevealInfo } from '../components/Reveal'
import { addCard } from '../lib/db'
import { setLastAdded } from '../lib/lastAdded'
import type { MbArtist } from '../lib/musicbrainz'
import { rarityOf } from '../lib/rarity'
import { useArtistSearch, type SearchState } from '../lib/useArtistSearch'
import { useCards } from '../lib/useCards'
import './Ajouter.css'

const ERROR_TEXT = {
  offline: "Pas de réseau. La recherche a besoin d'internet : réessaie une fois connecté.",
  busy: 'MusicBrainz est débordé en ce moment. Réessaie dans quelques secondes.',
  unknown: "La recherche n'a pas marché. Réessaie dans un instant.",
}

export function Ajouter() {
  const [query, setQuery] = useState('')
  const { state, retry } = useArtistSearch(query)
  const cards = useCards()
  const owned = new Map(cards?.map((c) => [c.id, c]))

  const [reveal, setReveal] = useState<RevealInfo | null>(null)
  const [saving, setSaving] = useState(false)

  /**
   * Un toucher sur un résultat ajoute la carte.
   * Le genre est deviné automatiquement (voir guessGenre) ; un artiste déjà vu garde le sien.
   */
  async function add(artist: MbArtist) {
    if (!cards || saving) return
    setSaving(true)
    const before = owned.get(artist.id)
    const genre = before?.genre ?? artist.genre
    try {
      const result = await addCard({ id: artist.id, name: artist.name, genre })
      // Une nouvelle carte « atterrira » dans la collection, avec l'étiquette NEW.
      if (result === 'new') setLastAdded(artist.id)
      setReveal({
        artist: { id: artist.id, name: artist.name, genre, rarity: rarityOf(artist.id) },
        number: before?.number ?? cards.length + 1,
        result,
        timesSeen: (before?.timesSeen ?? 0) + 1,
        total: result === 'new' ? cards.length + 1 : cards.length,
      })
    } finally {
      setSaving(false)
    }
  }

  function another() {
    setReveal(null)
    setQuery('')
  }

  return (
    <section className="screen add">
      <header className="screen-head">
        <p className="t-label">Nouvelle carte</p>
        <h1 className="t-title">J'ai vu cet artiste</h1>
      </header>

      <div className="search">
        <label htmlFor="search" className="visually-hidden">
          Nom de l'artiste
        </label>
        <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-4-4" />
        </svg>
        <input
          id="search"
          type="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder="Rappeur, chanteuse, DJ…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
      </div>

      <SearchStatus state={state} query={query} onRetry={retry} />

      {state.status === 'done' && state.results.length > 0 && (
        <ul className="results" aria-label="Résultats : touche un artiste pour ajouter sa carte">
          {state.results.map((artist, _, all) => {
            const card = owned.get(artist.id)
            const genre = card?.genre ?? artist.genre
            // Le pays de l'artiste : FR, US, UK… (MusicBrainz écrit GB pour le Royaume-Uni)
            const country = artist.country === 'GB' ? 'UK' : artist.country
            // La description MusicBrainz (en anglais) n'apparaît que pour départager des homonymes.
            const homonym = all.filter((a) => a.name.toLowerCase() === artist.name.toLowerCase()).length > 1
            return (
              <li key={artist.id}>
                <button
                  type="button"
                  className="result"
                  onClick={() => add(artist)}
                  disabled={saving}
                  style={{ '--g': `var(--${genre})` } as CSSProperties}
                >
                  <GenreIcon genre={genre} />
                  <span className="result-text">
                    <span className="t-item">{artist.name}</span>
                    {country && <span className="result-details">{country}</span>}
                    {homonym && artist.disambiguation && (
                      <span className="result-note">{artist.disambiguation}</span>
                    )}
                    {card && (
                      <span className="result-owned">
                        Dans ta collection · vu {card.timesSeen}×
                      </span>
                    )}
                  </span>
                  <span className="result-action" aria-hidden="true">
                    {card ? '+1' : '+'}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {reveal && <Reveal info={reveal} onAnother={another} />}
    </section>
  )
}

function SearchStatus({
  state,
  query,
  onRetry,
}: {
  state: SearchState
  query: string
  onRetry: () => void
}) {
  let content: ReactNode = null
  if (state.status === 'idle') {
    content = <p className="t-body-small">Tape le nom de l'artiste que tu as vu en concert.</p>
  } else if (state.status === 'loading') {
    content = <p className="t-body-small">Recherche…</p>
  } else if (state.status === 'done' && state.results.length === 0) {
    content = (
      <p className="t-body-small">
        Aucun artiste trouvé pour « {query.trim()} ». Vérifie l'orthographe ou essaie son nom de scène.
      </p>
    )
  } else if (state.status === 'done') {
    content = <p className="t-body-small">Touche l'artiste que tu as vu pour ajouter sa carte.</p>
  } else if (state.status === 'error') {
    content = (
      <div className="search-error">
        <p className="t-body-small">{ERROR_TEXT[state.kind]}</p>
        <button type="button" className="btn-ghost" onClick={onRetry}>
          Réessayer
        </button>
      </div>
    )
  }
  return (
    <div className="search-status" aria-live="polite">
      {content}
    </div>
  )
}
