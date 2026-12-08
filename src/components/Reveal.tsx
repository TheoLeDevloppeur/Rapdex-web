import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router'
import type { Artist } from '../data/artists'
import { Card } from './Card'
import './Reveal.css'

export type RevealInfo = {
  artist: Artist
  /** Numéro de la carte dans la collection. */
  number: number
  /** « new » : nouvelle carte ; « again » : artiste déjà vu, un concert de plus. */
  result: 'new' | 'again'
  timesSeen: number
  /** Nombre de cartes dans la collection après l'ajout. */
  total: number
}

/**
 * Le temps fort de l'appli, repris de la maquette :
 * 1. le billet arrive, 2. le talon se déchire, 3. le billet devient le dos de la carte,
 * 4. la carte se retourne (flash, rayons, vibration), 5. tampon, texte et boutons.
 * Toucher l'écran passe directement à la fin. Avec « mouvement réduit », tout apparaît d'un coup.
 */
const TIMELINE: [stage: number, atMs: number][] = [
  [1, 60],
  [2, 950],
  [3, 1550],
  [4, 1950],
  [5, 2750],
]

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const dateLabel = () =>
  new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

export function Reveal({ info, onAnother }: { info: RevealInfo; onAnother: () => void }) {
  const navigate = useNavigate()
  const [reduced] = useState(prefersReducedMotion)
  const [stage, setStage] = useState(reduced ? 5 : 0)
  const primary = useRef<HTMLButtonElement>(null)
  const { artist, result } = info

  useEffect(() => {
    if (reduced) return
    const timers = TIMELINE.map(([s, at]) => setTimeout(() => setStage((cur) => Math.max(cur, s)), at))
    // Petite vibration au moment où la carte se retourne (Android ; ignoré sur iPhone).
    timers.push(setTimeout(() => navigator.vibrate?.([30, 50, 70]), TIMELINE[3][1]))
    return () => timers.forEach(clearTimeout)
  }, [reduced])

  useEffect(() => {
    if (stage === 5) primary.current?.focus()
  }, [stage])

  // Classes cumulées : à l'étape 3, la scène a st1 st2 st3 (voir Reveal.css).
  const stageClasses = Array.from({ length: stage }, (_, i) => `st${i + 1}`).join(' ')
  const isNew = result === 'new'

  return (
    <div
      className={`reveal ${stageClasses}${reduced ? ' instant' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reveal-title"
      style={{ '--g': `var(--${artist.genre})` } as CSSProperties}
      onClick={() => setStage(5)}
    >
      <div className="rv-stage" aria-hidden="true">
        <div className="burst" />
        <div className="halo" />

        <div className="ticket">
          <div className="tk-main">
            <small>Billet · Vu en live</small>
            <strong>{artist.name}</strong>
            <small>{dateLabel()}</small>
          </div>
          <div className="tk-stub">
            <span>Entrée</span>
          </div>
        </div>

        <div className="flip">
          <div className="flip-in">
            <div className="face back">
              <div className="card-back">
                <div className="back-pat" />
                <div className="back-mark">
                  Rap
                  <br />
                  Dex
                </div>
                <div className="back-sub">Carte artiste · Vu en live</div>
              </div>
            </div>
            <div className="face front">
              <Card artist={artist} number={info.number} />
              <div className="flash" />
            </div>
          </div>
          <span className="stamp">{isNew ? 'Nouvelle' : `Vu ${info.timesSeen}×`}</span>
        </div>
      </div>

      <div className="rv-copy">
        <h2 id="reveal-title">{isNew ? 'Nouvelle carte !' : 'Encore un concert !'}</h2>
        <p>
          {isNew ? (
            <>
              <b>{artist.name}</b> rejoint ta collection.
            </>
          ) : (
            <>
              Tu as vu <b>{artist.name}</b> {info.timesSeen} fois.
            </>
          )}
        </p>
        <span className="rv-count">
          <b>{info.total}</b> {info.total > 1 ? 'cartes' : 'carte'} dans ta collection
        </span>
      </div>

      <div className="rv-actions" onClick={(e) => e.stopPropagation()}>
        <button ref={primary} type="button" className="btn-primary" onClick={() => navigate('/')}>
          Voir ma collection
        </button>
        <button type="button" className="btn-ghost" onClick={onAnother}>
          Ajouter un autre artiste
        </button>
      </div>

      {stage < 5 && <p className="rv-skip">Touche pour passer</p>}
    </div>
  )
}
