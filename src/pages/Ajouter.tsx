import { useState, type CSSProperties, type ReactNode } from 'react'
import { GenreIcon } from '../components/GenreBadge'
import { Reveal, type RevealInfo } from '../components/Reveal'
import { addCard } from '../lib/db'
import { GENRES, GENRE_INFO, type Genre } from '../lib/genre'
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

const accent = (genre: Genre) => ({ '--g': `var(--${genre})` }) as CSSProperties

export function Ajouter() {
  const [query, setQuery] = useState('')
  const { state, retry } = useArtistSearch(query)
  const cards = useCards()
  const owned = new Map(cards?.map((c) => [c.id, c]))

  const [selected, setSelected] = useState<MbArtist | null>(null)
  const [genre, setGenre] = useState<Genre>('rap')
  const [reveal, setReveal] = useState<RevealInfo | null>(null)
  const [saving, setSaving] = useState(false)

  function select(artist: MbArtist) {
    setSelected(artist)
    // Un artiste déjà dans la collection garde son genre.
    setGenre(owned.get(artist.id)?.genre ?? artist.genre)
  }

  async function confirm() {
    if (!selected || !cards || saving) return
    setSaving(true)
    const before = owned.get(selected.id)
    try {
      const result = await addCard({ id: selected.id, name: selected.name, genre: before?.genre ?? genre })
      setReveal({
        artist: { id: selected.id, name: selected.name, genre: before?.genre ?? genre, rarity: rarityOf(selected.id) },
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
    setSelected(null)
    setQuery('')
  }

  const ownedSelected = selected ? owned.get(selected.id) : undefined

  return (
    <section className={`screen add${selected ? ' has-selection' : ''}`}>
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
          onChange={(e) => {
            setQuery(e.target.value)
            setSelected(null)
          }}
          autoFocus
        />
      </div>

      <SearchStatus state={state} query={query} onRetry={retry} />

      {state.status === 'done' && state.results.length > 0 && (
        <ul className="results" aria-label="Résultats">
          {state.results.map((artist) => {
            const card = owned.get(artist.id)
            const details = [artist.disambiguation, artist.country].filter(Boolean).join(' · ')
            return (
              <li key={artist.id}>
                <button
                  type="button"
                  className="result"
                  aria-pressed={selected?.id === artist.id}
                  onClick={() => select(artist)}
                  style={accent(card?.genre ?? artist.genre)}
                >
                  <GenreIcon genre={card?.genre ?? artist.genre} />
                  <span className="result-text">
                    <span className="t-item">{artist.name}</span>
                    {details && <span className="result-details">{details}</span>}
                    {card && (
                      <span className="result-owned">
                        Dans ta collection · vu {card.timesSeen}×
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {selected && (
        <div className="confirm-bar">
          {ownedSelected ? (
            <p className="t-body-small">
              Déjà dans ta collection : ce concert sera compté en plus.
            </p>
          ) : (
            <fieldset className="genre-pick">
              <legend className="t-label">Genre de {selected.name}</legend>
              {GENRES.map((g) => (
                <label key={g} className="genre-option" style={accent(g)}>
                  <input
                    type="radio"
                    name="genre"
                    value={g}
                    checked={genre === g}
                    onChange={() => setGenre(g)}
                  />
                  <GenreIcon genre={g} />
                  {GENRE_INFO[g].label}
                </label>
              ))}
            </fieldset>
          )}
          <button type="button" className="btn-primary" onClick={confirm} disabled={saving}>
            {ownedSelected ? `+1 concert pour ${selected.name}` : `J'ai vu ${selected.name}`}
          </button>
        </div>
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
