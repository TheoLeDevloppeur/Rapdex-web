import { useEffect, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Card, MysteryCard } from '../components/Card'
import { GenreIcon } from '../components/GenreBadge'
import { Logo } from '../components/Logo'
import { RarityIcon } from '../components/RarityBadge'
import { GENRES, GENRE_INFO, genreWord, type Genre } from '../lib/genre'
import { getLastAdded, markLanded } from '../lib/lastAdded'
import { haptic, useReducedMotion } from '../lib/motion'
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
  const reduced = useReducedMotion()

  // Arrivée de la nouvelle carte (comme l'app Expo) : elle tombe dans la grille, le compteur
  // garde l'ancien total puis grossit et passe au nouveau à 560 ms, fin à 900 ms.
  const [newId] = useState(() => getLastAdded()?.id ?? null)
  const [pendingId, setPendingId] = useState(() => {
    const last = getLastAdded()
    return last && !last.landed ? last.id : null
  })
  const [bumped, setBumped] = useState(false)
  const landingId = pendingId && cards?.some((c) => c.id === pendingId) ? pendingId : null

  useEffect(() => {
    if (!landingId) return
    window.scrollTo(0, 0)
    const bump = setTimeout(() => {
      setBumped(true)
      if (!reduced) haptic.selection()
    }, reduced ? 0 : 560)
    const done = setTimeout(() => {
      markLanded()
      setPendingId(null)
    }, reduced ? 0 : 900)
    return () => {
      clearTimeout(bump)
      clearTimeout(done)
    }
  }, [landingId, reduced])

  // Pendant le chargement de la base (quelques millisecondes), on n'affiche rien.
  if (!cards) return <section className="screen collection" aria-busy="true" />

  // La dernière carte débloquée en premier.
  const collection = [...cards].reverse()
  const total = collection.length
  // Tant que la carte n'est pas tombée, le compteur affiche encore l'ancien total.
  const shownTotal = landingId && !bumped ? total - 1 : total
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
        <Logo />
        <h1 className="counter">
          <b key={shownTotal} className={bumped && !reduced ? 'bump' : undefined}>
            {shownTotal}
          </b>{' '}
          {plural(shownTotal)}
        </h1>
      </header>

      {total === 0 ? (
        <div className="empty">
          <MysteryCard />
          <h2>
            Ta première carte <span>t'attend.</span>
          </h2>
          <ol className="steps">
            <li>
              <b>01</b> Va au concert
            </li>
            <li>
              <b>02</b> Ajoute l'artiste
            </li>
            <li>
              <b>03</b> Garde la carte
            </li>
          </ol>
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
                  className={`card-link${card.id === landingId ? ' landing' : ''}`}
                  aria-label={`${card.id === newId ? 'Nouvelle carte, ' : ''}${card.name}, ${genreWord(card.genre)}, ${RARITY_LABELS[card.rarity].toLowerCase()}${card.timesSeen > 1 ? `, vu ${card.timesSeen} fois` : ''}`}
                >
                  {card.id === newId && (
                    <span className="new-tag" aria-hidden="true">
                      NEW
                    </span>
                  )}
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
