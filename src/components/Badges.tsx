import type { CSSProperties, ReactNode } from 'react'
import type { Badge, BadgeGroup, BadgeId, FestivalBadgeId } from '../lib/badges'
import { EDITIONS } from '../lib/editions'
import { GenreIcon } from './GenreBadge'
import { TicketMark } from './Logo'
import { EditionArt } from './Pack'
import { RarityIcon } from './RarityBadge'
import './Badges.css'

const blend = (colors: string[]) =>
  `conic-gradient(${colors.map((c, i) => `var(--${c}) ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(', ')})`

type Pin = { face: ReactNode; color: string }

const icon = (path: string) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path fillRule="evenodd" d={path} />
  </svg>
)
const PLACE = 'M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z'
const PEN = 'M3 21l1.2-5.4L15.6 4.2l4.2 4.2L8.4 19.8zM17 2.8l1-1a1.4 1.4 0 0 1 2 0l2.2 2.2a1.4 1.4 0 0 1 0 2l-1 1z'

/** Ce qui est dessiné sur le pin's, et sa couleur une fois débloqué. (Festivals : voir pinOf.) */
const PINS: Record<Exclude<BadgeId, FestivalBadgeId>, Pin> = {
  'cartes-1': { face: <TicketMark simple />, color: 'var(--volt)' },
  'cartes-10': { face: '10', color: 'var(--volt)' },
  'cartes-25': { face: '25', color: 'var(--volt)' },
  'cartes-50': { face: '50', color: 'var(--volt)' },
  'cartes-100': { face: '100', color: 'var(--volt)' },
  'fidele-3': { face: '3×', color: 'var(--papier)' },
  'fidele-5': { face: '5×', color: 'var(--papier)' },
  'fidele-10': { face: '10×', color: 'var(--papier)' },
  // Trois personnes
  bande: {
    face: icon('M12 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM4.5 7a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zm15 0a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM6 20c0-4 2.5-7 6-7s6 3 6 7zM0 19c0-3.200 1.800-5.500 4.500-5.500.8 0 1.400.2 2 .5C5 15.400 4.200 17 4 19zm24 0h-4c-.2-2-1-3.600-2.500-5 .6-.3 1.200-.5 2-.5 2.700 0 4.500 2.300 4.500 5.500z'),
    color: 'var(--papier)',
  },
  // Bracelet de festival
  'festival-10': {
    face: icon('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4a5 5 0 1 1 0 10 5 5 0 0 1 0-10zM9 0h6v5H9z'),
    color: 'var(--sirene)',
  },
  // Grande scène
  'festivals-3': { face: icon('M2 9l10-6 10 6v3H2zM3 13h3v8H3zm15 0h3v8h-3zM8 17h8v4H8z'), color: 'var(--sirene)' },
  marathon: { face: icon('M14 1L4 14h6l-2 9 11-14h-7z'), color: 'var(--sirene)' },
  'lieux-5': { face: icon(PLACE), color: 'var(--rare)' },
  'lieux-15': { face: '15', color: 'var(--rare)' },
  // Calendrier
  'annees-3': { face: icon('M7 2h3v2h4V2h3v2h4v17H3V4h4zM5.500 9.500v9h13v-9z'), color: 'var(--rare)' },
  'souvenirs-1': { face: icon(PEN), color: 'var(--rare)' },
  'souvenirs-10': { face: '10', color: 'var(--rare)' },
  'rap-10': { face: <GenreIcon genre="rap" />, color: 'var(--rap)' },
  'chant-10': { face: <GenreIcon genre="chant" />, color: 'var(--chant)' },
  'rock-5': { face: <GenreIcon genre="rock" />, color: 'var(--rock)' },
  'dj-5': { face: <GenreIcon genre="dj" />, color: 'var(--dj)' },
  'epique-5': { face: '5', color: 'var(--epique)' },
  'legendaire-3': { face: '3', color: 'var(--legendaire)' },
  epique: { face: <RarityIcon rarity="epique" />, color: 'var(--epique)' },
  legendaire: { face: <RarityIcon rarity="legendaire" />, color: 'var(--legendaire)' },
  icone: { face: <RarityIcon rarity="icone" />, color: 'var(--icone)' },
  raretes: {
    face: (
      <span className="badge-four">
        <RarityIcon rarity="legendaire" />
        <RarityIcon rarity="commune" />
        <RarityIcon rarity="epique" />
        <RarityIcon rarity="rare" />
      </span>
    ),
    // Chaque symbole tombe sur sa couleur (quarts, en partant d'en haut à droite)
    color: blend(['commune', 'rare', 'epique', 'legendaire']),
  },
  genres: {
    // Égaliseur
    face: (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M4 10h4v10H4zM10 4h4v16h-4zM16 13h4v7h-4z" />
      </svg>
    ),
    color: blend(['rap', 'chant', 'rock', 'dj']),
  },
}

/** Badge de festival : la couleur et le dessin de son booster. */
function pinOf(id: BadgeId): Pin {
  const edition = EDITIONS.find((e) => id === `festival:${e.id}`)
  if (!edition) return PINS[id as Exclude<BadgeId, FestivalBadgeId>]
  return {
    face: (
      <svg className="badge-fest" viewBox="0 0 240 190" aria-hidden="true">
        <EditionArt decor={edition.decor} />
      </svg>
    ),
    color: edition.color,
  }
}

/** Les badges par famille, façon pin's de merch : en couleur une fois débloqués, en pointillés sinon. */
export function Badges({ groups }: { groups: BadgeGroup[] }) {
  const all = groups.flatMap((g) => g.badges)
  return (
    <section className="block badges" aria-labelledby="badges-title">
      <h2 id="badges-title" className="t-label badges-head">
        <span>Tes badges</span>
        <span>
          <b>{all.filter((b) => b.done).length}</b>/{all.length}
        </span>
      </h2>
      <div className="badge-panel">
        {groups.map((g) => (
          <div key={g.title} className="badge-group">
            <h3>{g.title}</h3>
            <BadgeGrid badges={g.badges} />
          </div>
        ))}
      </div>
    </section>
  )
}

function BadgeGrid({ badges }: { badges: Badge[] }) {
  return (
      <ul className="badge-grid">
        {badges.map((b) => (
          <li key={b.id} className={b.done ? 'badge done' : 'badge'} style={{ '--pin': pinOf(b.id).color } as CSSProperties}>
            <span className="badge-pin" aria-hidden="true">
              <span>{pinOf(b.id).face}</span>
            </span>
            <span className="badge-name">{b.name}</span>
            <span className="badge-how">{b.how}</span>
            {b.done ? (
              <span className="visually-hidden">Débloqué</span>
            ) : b.goal > 1 ? (
              <span className="badge-count">
                <span className="visually-hidden">Pas encore débloqué : </span>
                {b.count}/{b.goal}
              </span>
            ) : (
              <span className="visually-hidden">Pas encore débloqué</span>
            )}
          </li>
        ))}
      </ul>
  )
}
