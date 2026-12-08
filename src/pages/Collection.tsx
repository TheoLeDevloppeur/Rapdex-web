import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Card } from '../components/Card'
import { GenreIcon } from '../components/GenreBadge'
import { RarityIcon } from '../components/RarityBadge'
import { GENRES, GENRE_INFO, genreWord, type Genre } from '../lib/genre'
import { RARITIES, RARITY_LABELS, type Rarity } from '../lib/rarity'
import { useCards } from '../lib/useCards'
import './Collection.css'

const plural = (n: number) => (n > 1 ? 'cartes' : 'carte')

/** Couleur d'accent d'un filtre (icône), lue dans tokens.css : --rap, --rare… */
const accent = (key: string) => ({ '--g': `var(--${key})` }) as CSSProperties

export function Collection() {
  const cards = useCards()
  const [genre, setGenre] = useState<Genre | 'all'>('all')
  const [rarity, setRarity] = useState<Rarity | 'all'>('all')

  // Pendant le chargement de la base (quelques millisecondes), on n'affiche rien.
  if (!cards) return <section className="screen collection" aria-busy="true" />

  // La dernière carte débloquée en premier.
  const collection = [...cards].reverse()
  const total = collection.length
  const countBy = <K extends 'genre' | 'rarity'>(key: K, value: string) =>
    collection.filter((a) => a[key] === value).length
  const shown = collection.filter(
    (a) => (genre === 'all' || a.genre === genre) && (rarity === 'all' || a.rarity === rarity),
  )

  // « Aucune carte rap légendaire pour l'instant. »
  const filterLabel = [
    genre !== 'all' ? genreWord(genre) : null,
    rarity !== 'all' ? RARITY_LABELS[rarity].toLowerCase() : null,
  ]
    .filter(Boolean)
    .join(' ')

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
          <div className="filters">
            <div className="chips" role="group" aria-label="Filtrer par genre">
              <button
                type="button"
                className="chip"
                aria-pressed={genre === 'all'}
                onClick={() => setGenre('all')}
              >
                Tout<span className="n">{total}</span>
              </button>
              {GENRES.map((g) => (
                <button
                  key={g}
                  type="button"
                  className="chip"
                  aria-pressed={genre === g}
                  onClick={() => setGenre(g)}
                  style={accent(g)}
                >
                  <GenreIcon genre={g} />
                  {GENRE_INFO[g].label}
                  <span className="n">{countBy('genre', g)}</span>
                </button>
              ))}
            </div>

            <div className="chips" role="group" aria-label="Filtrer par rareté">
              <button
                type="button"
                className="chip"
                aria-pressed={rarity === 'all'}
                onClick={() => setRarity('all')}
              >
                Toutes raretés
              </button>
              {RARITIES.map((r) => (
                <button
                  key={r}
                  type="button"
                  className="chip"
                  aria-pressed={rarity === r}
                  onClick={() => setRarity(r)}
                  style={accent(r)}
                >
                  <RarityIcon rarity={r} />
                  {RARITY_LABELS[r]}
                  <span className="n">{countBy('rarity', r)}</span>
                </button>
              ))}
            </div>
          </div>

          <ul className="grid">
            {shown.map((card) => (
              <li key={card.id}>
                <Link
                  to={`/carte/${card.id}`}
                  className="card-link"
                  aria-label={`${card.name}, ${genreWord(card.genre)}, ${RARITY_LABELS[card.rarity].toLowerCase()}${card.timesSeen > 1 ? `, vu ${card.timesSeen} fois` : ''}`}
                >
                  {card.timesSeen > 1 && (
                    <span className="seen-tag" aria-hidden="true">
                      Vu {card.timesSeen}×
                    </span>
                  )}
                  <Card artist={card} number={card.number} />
                </Link>
              </li>
            ))}
            {shown.length === 0 && (
              <li className="none">Aucune carte {filterLabel} pour l'instant.</li>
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
