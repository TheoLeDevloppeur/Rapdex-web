import type { CSSProperties, ReactNode } from 'react'
import type { Badge, BadgeId } from '../lib/badges'
import { TicketMark } from './Logo'
import { RarityIcon } from './RarityBadge'
import './Badges.css'

const blend = (colors: string[]) =>
  `conic-gradient(${colors.map((c, i) => `var(--${c}) ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(', ')})`

/** Ce qui est dessiné sur le pin's, et sa couleur une fois débloqué. */
const PINS: Record<BadgeId, { face: ReactNode; color: string }> = {
  'cartes-1': { face: <TicketMark simple />, color: 'var(--volt)' },
  'cartes-10': { face: '10', color: 'var(--volt)' },
  'cartes-25': { face: '25', color: 'var(--volt)' },
  'cartes-50': { face: '50', color: 'var(--volt)' },
  'fidele-3': { face: '3×', color: 'var(--papier)' },
  'fidele-5': { face: '5×', color: 'var(--papier)' },
  'fidele-10': { face: '10×', color: 'var(--papier)' },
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
    color: blend(['rap', 'chant', 'dj']),
  },
}

/** Les badges, façon pin's de merch : en couleur une fois débloqués, en pointillés sinon. */
export function Badges({ badges }: { badges: Badge[] }) {
  const done = badges.filter((b) => b.done).length
  return (
    <section className="block badges" aria-labelledby="badges-title">
      <h2 id="badges-title" className="t-label badges-head">
        <span>Tes badges</span>
        <span>
          <b>{done}</b>/{badges.length}
        </span>
      </h2>
      <ul className="badge-grid">
        {badges.map((b) => (
          <li key={b.id} className={b.done ? 'badge done' : 'badge'} style={{ '--pin': PINS[b.id].color } as CSSProperties}>
            <span className="badge-pin" aria-hidden="true">
              <span>{PINS[b.id].face}</span>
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
    </section>
  )
}
