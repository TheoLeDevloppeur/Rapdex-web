import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router'
import type { Artist } from '../lib/artist'
import { badgesText, type Badge } from '../lib/badges'
import { haptic, prefersReducedMotion } from '../lib/motion'
import { RARITY_LABELS } from '../lib/rarity'
import { Card } from './Card'
import { Logo } from './Logo'
import './Reveal.css'
import './Booster.css'

export type BoosterInfo = {
  /** Les nouvelles cartes, dans l'ordre où elles sortent du paquet (la plus rare en dernier). */
  cards: { artist: Artist; number: number }[]
  /** Artistes déjà dans la collection : un concert de plus, pas de carte dans le paquet. */
  again: { id: string; name: string; timesSeen: number }[]
  badges: Badge[]
}

type Props = {
  info: BoosterInfo
  onAnother: () => void
  /** Annule tout l'ajout et rend la sélection. */
  onUndo: () => void
}

/** Le temps que le haut du paquet s'arrache. */
const TEAR_MS = 620
/** Après avoir retourné une carte, on ignore les touchers trop rapprochés : ils sauteraient la carte. */
const LOOK_MS = 600

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/**
 * Les cartes du mode festival, dans un paquet à ouvrir : 1. le paquet, 2. les cartes une par une
 * (toucher pour retourner, toucher pour la suivante), 3. le résumé. Seulement des artistes déjà vus :
 * directement le résumé. Reprend la scène de Reveal (rayons, halo, carte qui se retourne).
 */
export function Booster(props: Props) {
  const { cards } = props.info
  const [reduced] = useState(prefersReducedMotion)
  const [unlockedAt] = useState(() => new Date().toISOString())
  const [step, setStep] = useState<'pack' | 'torn' | 'cards' | 'summary'>(cards.length > 0 ? 'pack' : 'summary')
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const flippedAt = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const primary = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    primary.current?.focus({ preventScroll: true })
    return () => clearTimeout(timer.current)
  }, [])

  function finish() {
    clearTimeout(timer.current)
    haptic.success()
    setStep('summary')
  }

  /** Un toucher n'importe où : ouvrir le paquet, retourner la carte, ou passer à la suivante. */
  function advance() {
    if (step === 'pack') {
      haptic.heavy()
      if (reduced) return setStep('cards')
      setStep('torn')
      timer.current = setTimeout(() => setStep('cards'), TEAR_MS)
    } else if (step === 'cards' && !flipped) {
      haptic.success()
      flippedAt.current = Date.now()
      setFlipped(true)
    } else if (step === 'cards') {
      if (Date.now() - flippedAt.current < LOOK_MS) return
      if (index === cards.length - 1) return finish()
      haptic.light()
      setIndex(index + 1)
      setFlipped(false)
    }
  }

  if (step === 'summary') return <Summary {...props} unlockedAt={unlockedAt} />

  const inPack = step !== 'cards'
  const { artist, number } = cards[index]
  const last = index === cards.length - 1

  return (
    <div
      className={`reveal booster ${step === 'torn' ? 'torn' : inPack ? '' : flipped ? 'st3 st4 st5' : 'st3'}${reduced ? ' instant' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Ouverture de tes cartes"
      style={{ '--g': inPack ? 'var(--volt)' : `var(--${artist.rarity})` } as CSSProperties}
      onClick={advance}
    >
      <div className="rv-stage" aria-hidden="true">
        <div className="burst" />
        <div className="halo" />
        {inPack ? (
          <div className="pack">
            <div className="pack-top" />
            <div className="pack-body">
              <Logo className="pack-logo" />
              <strong>Festival</strong>
              <span>{plural(cards.length, 'nouvelle carte', 'nouvelles cartes')}</span>
            </div>
          </div>
        ) : (
          <div key={artist.id} className="flip">
            {/* Les cartes qui attendent dessous */}
            {cards.slice(index + 1, index + 3).map((c) => (
              <div key={c.artist.id} className="pile" />
            ))}
            <div className="flip-in">
              <div className="face back">
                <div className="card-back">
                  <div className="back-pat" />
                  <Logo className="back-logo" />
                  <div className="back-sub">Va les voir. Garde la carte.</div>
                </div>
              </div>
              <div className="face front">
                <Card artist={{ ...artist, unlockedAt }} number={number} />
                <div className="flash" />
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="rv-copy" aria-live="polite">
        {!inPack && flipped && (
          <>
            <h2>{artist.name}</h2>
            <p className="bo-rarity">{RARITY_LABELS[artist.rarity]}</p>
          </>
        )}
      </div>

      <div className="bo-actions" onClick={(e) => e.stopPropagation()}>
        {!inPack && (
          <p className="bo-count">
            Carte {index + 1} sur {cards.length}
          </p>
        )}
        <button ref={primary} type="button" className="btn-primary" onClick={advance}>
          {inPack ? 'Ouvrir le paquet' : !flipped ? 'Retourner la carte' : last ? 'Voir le résumé' : 'Carte suivante'}
        </button>
        {/* Dernière carte retournée : plus rien à révéler (la place reste, rien ne bouge) */}
        <button
          type="button"
          className="rv-another"
          onClick={finish}
          style={!inPack && last && flipped ? { visibility: 'hidden' } : undefined}
        >
          Tout révéler
        </button>
      </div>
    </div>
  )
}

/** Tout ce que la journée a rapporté : les cartes, les artistes revus et les badges. */
function Summary({ info, unlockedAt, onAnother, onUndo }: Props & { unlockedAt: string }) {
  const navigate = useNavigate()
  const primary = useRef<HTMLButtonElement>(null)
  useEffect(() => primary.current?.focus({ preventScroll: true }), [])
  const { cards, again } = info
  const won = info.badges.length > 0 ? badgesText(info.badges) : null

  return (
    <div className="reveal booster summary" role="dialog" aria-modal="true" aria-labelledby="summary-title">
      <div className="bo-content">
        <h2 id="summary-title">
          {cards.length > 0
            ? plural(cards.length, 'nouvelle carte', 'nouvelles cartes')
            : plural(again.length, 'artiste revu', 'artistes revus')}
        </h2>
        {won && (
          <p className="rv-badges">
            <span>{won.label}</span>
            <b>{won.names}</b>
          </p>
        )}
        {cards.length > 0 && (
          <ul className="bo-grid" aria-label="Tes nouvelles cartes">
            {/* La plus rare d'abord, cette fois */}
            {[...cards].reverse().map(({ artist, number }) => (
              <li key={artist.id} aria-label={`${artist.name}, ${RARITY_LABELS[artist.rarity].toLowerCase()}`}>
                <Card artist={{ ...artist, unlockedAt }} number={number} />
              </li>
            ))}
          </ul>
        )}
        {again.length > 0 && (
          <div className="bo-again">
            {cards.length > 0 && <p className="t-label">{plural(again.length, 'artiste revu', 'artistes revus')}</p>}
            <ul>
              {again.map((a) => (
                <li key={a.id}>
                  <span>{a.name}</span>
                  <b>Vu {a.timesSeen}×</b>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="bo-actions">
        <button ref={primary} type="button" className="btn-primary" onClick={() => navigate('/')}>
          Voir ma collection
        </button>
        <div className="bo-links">
          <button type="button" className="rv-another" onClick={onAnother}>
            Ajouter d'autres artistes
          </button>
          <button type="button" className="rv-another" onClick={onUndo}>
            Tout annuler
          </button>
        </div>
      </div>
    </div>
  )
}
