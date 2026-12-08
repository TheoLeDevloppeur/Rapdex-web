import type { CSSProperties } from 'react'
import { GenreIcon } from '../components/GenreBadge'
import { artists } from '../data/artists'
import { addCard } from '../lib/db'
import { useCards } from '../lib/useCards'
import './Ajouter.css'

/**
 * Provisoire (étape 3) : liste des artistes de test pour remplir la base.
 * La vraie recherche MusicBrainz remplace cette liste à l'étape 4.
 */
export function Ajouter() {
  const cards = useCards()
  const seen = new Map(cards?.map((c) => [c.id, c.timesSeen]))

  return (
    <section className="screen">
      <header className="screen-head">
        <p className="t-label">Nouvelle carte</p>
        <h1 className="t-title">J'ai vu cet artiste</h1>
        <p className="t-body-small">Liste de test en attendant la recherche (étape 4).</p>
      </header>

      <ul className="test-list">
        {artists.map((artist) => {
          const times = seen.get(artist.id) ?? 0
          return (
            <li key={artist.id} className="test-row" style={{ '--g': `var(--${artist.genre})` } as CSSProperties}>
              <GenreIcon genre={artist.genre} />
              <span className="test-name">
                <span className="t-item">{artist.name}</span>
                <span className="t-body-small">
                  {times === 0 ? 'Pas encore dans ta collection' : `Dans ta collection · vu ${times}×`}
                </span>
              </span>
              <button
                type="button"
                className="test-add"
                onClick={() => addCard({ id: artist.id, name: artist.name, genre: artist.genre })}
                aria-label={`J'ai vu ${artist.name}`}
              >
                {times === 0 ? 'Ajouter' : '+1 concert'}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
