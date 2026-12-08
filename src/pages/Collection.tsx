import { useState, type CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Card } from '../components/Card'
import { RarityIcon } from '../components/RarityBadge'
import { artists } from '../data/artists'
import { RARITIES, RARITY_LABELS, type Rarity } from '../lib/rarity'
import './Collection.css'

type Filter = Rarity | 'all'

const plural = (n: number) => (n > 1 ? 'cartes' : 'carte')

export function Collection() {
  // Provisoire : /?vide affiche l'état vide, en attendant la vraie base de l'étape 3.
  const [params] = useSearchParams()
  const collection = params.has('vide') ? [] : artists

  const [filter, setFilter] = useState<Filter>('all')

  const total = collection.length
  const counts = Object.fromEntries(
    RARITIES.map((r) => [r, collection.filter((a) => a.rarity === r).length]),
  ) as Record<Rarity, number>
  const shown = filter === 'all' ? collection : collection.filter((a) => a.rarity === filter)

  return (
    <section className="screen collection">
      <header className="col-head">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            R
          </span>
          RapDex
        </div>
        <h1 className="counter">
          <b>{total}</b> {plural(total)}
        </h1>
      </header>

      {total === 0 ? (
        <div className="empty">
          <div className="ghost-card" aria-hidden="true">
            ?
          </div>
          <h2>Aucune carte, va voir un concert !</h2>
          <p>Puis ajoute la carte de l'artiste que tu as vu sur scène.</p>
          <Link to="/ajouter" className="btn-primary">
            Ajouter une carte
          </Link>
        </div>
      ) : (
        <>
          <div className="chips" role="group" aria-label="Filtrer par rareté">
            <button
              type="button"
              className="chip"
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              Tout<span className="n">{total}</span>
            </button>
            {RARITIES.map((r) => (
              <button
                key={r}
                type="button"
                className="chip"
                aria-pressed={filter === r}
                onClick={() => setFilter(r)}
                style={{ '--g': `var(--${r})` } as CSSProperties}
              >
                <RarityIcon rarity={r} />
                {RARITY_LABELS[r]}
                <span className="n">{counts[r]}</span>
              </button>
            ))}
          </div>

          <ul className="grid">
            {shown.map((artist) => (
              <li key={artist.id}>
                <Link
                  to={`/carte/${artist.id}`}
                  className="card-link"
                  aria-label={`${artist.name}, ${RARITY_LABELS[artist.rarity].toLowerCase()}`}
                >
                  <Card artist={artist} number={artists.indexOf(artist) + 1} />
                </Link>
              </li>
            ))}
            {shown.length === 0 && filter !== 'all' && (
              <li className="none">
                Aucune carte {RARITY_LABELS[filter].toLowerCase()} pour l'instant.
              </li>
            )}
            <li>
              <Link to="/ajouter" className="slot">
                <span className="q" aria-hidden="true">
                  ?
                </span>
                Prochaine carte
              </Link>
            </li>
          </ul>
        </>
      )}
    </section>
  )
}
