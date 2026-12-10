import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router'
import type { Artist } from '../lib/artist'
import { GENRE_INFO } from '../lib/genre'
import { haptic, prefersReducedMotion } from '../lib/motion'
import { visualFor } from '../lib/visual'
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
 * Le temps fort de l'appli, avec les temps de l'app Expo (RapDex/src/app/reveal/[id].tsx) :
 * 1. le billet monte, 2. le talon se déchire, 3. le billet devient le dos de la carte,
 * 4. la carte se retourne (flash, rayons), 5. le tampon tombe, puis texte et boutons.
 * Environ 2 secondes ; toucher l'écran passe directement à la fin.
 * Avec « mouvement réduit », tout apparaît d'un coup.
 */
const T = { ticket: 60, tear: 760, card: 1080, flip: 1420, stamp: 2050 } as const

const dateLabel = () =>
  new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

export function Reveal({ info, onAnother }: { info: RevealInfo; onAnother: () => void }) {
  const navigate = useNavigate()
  const [reduced] = useState(prefersReducedMotion)
  const [stage, setStage] = useState(reduced ? 5 : 0)
  const isNew = info.result === 'new'
  // Le compteur affiche l'ancien total, puis passe au nouveau juste après le tampon (comme sur Expo).
  const [count, setCount] = useState(isNew && !reduced ? info.total - 1 : info.total)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const primary = useRef<HTMLButtonElement>(null)
  const { artist } = info
  // La carte révélée porte la date du jour (« Ajoutée le … »), calculée une seule fois.
  const [unlockedAt] = useState(() => new Date().toISOString())

  useEffect(() => {
    if (reduced) return
    const at = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms))
    const go = (s: number) => setStage((cur) => Math.max(cur, s))
    at(T.ticket, () => go(1))
    at(T.tear, () => {
      go(2)
      haptic.light()
    })
    at(T.card, () => go(3))
    at(T.flip, () => go(4))
    at(T.flip + 350, haptic.success)
    at(T.stamp, () => {
      go(5)
      haptic.heavy()
    })
    const list = timers.current
    return () => list.forEach(clearTimeout)
  }, [reduced])

  useEffect(() => {
    if (stage !== 5) return
    primary.current?.focus()
    const timer = setTimeout(() => setCount(info.total), reduced ? 0 : 260)
    return () => clearTimeout(timer)
  }, [stage, reduced, info.total])

  function skip() {
    if (stage === 5) return
    timers.current.forEach(clearTimeout)
    haptic.success()
    setStage(5)
  }

  // Couleurs de la carte : le billet, le dos et les rayons prennent son encre (comme sur Expo).
  const { stock, ink } = GENRE_INFO[artist.genre].inks[visualFor(artist.name).ink]

  // Classes cumulées : à l'étape 3, la scène a st1 st2 st3 (voir Reveal.css).
  const stageClasses = Array.from({ length: stage }, (_, i) => `st${i + 1}`).join(' ')

  return (
    <div
      className={`reveal ${stageClasses}${reduced ? ' instant' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reveal-title"
      style={{ '--g': stock, '--back': ink } as CSSProperties}
      onClick={skip}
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
              <Card artist={{ ...artist, unlockedAt }} number={info.number} />
              <div className="flash" />
            </div>
          </div>
          <span className="stamp">{isNew ? 'Nouvelle carte' : `Vu ${info.timesSeen}×`}</span>
        </div>
      </div>

      <div className="rv-copy">
        <h2 id="reveal-title">{isNew ? 'Nouvelle carte !' : 'Encore un concert !'}</h2>
        <p>
          {isNew ? (
            <>
              <b>{artist.name}</b> rejoint ta collection
            </>
          ) : (
            <>
              Tu as vu <b>{artist.name}</b> {info.timesSeen} fois
            </>
          )}
        </p>
        <span className="rv-count">
          <b>{count}</b> {count > 1 ? 'cartes' : 'carte'}
        </span>
      </div>

      <div className="rv-actions" onClick={(e) => e.stopPropagation()}>
        <button ref={primary} type="button" className="btn-primary" onClick={() => navigate('/')}>
          Voir ma collection
        </button>
        <button type="button" className="btn-ghost" onClick={() => navigate(`/carte/${artist.id}`)}>
          Voir la carte
        </button>
        <button type="button" className="rv-another" onClick={onAnother}>
          Ajouter un autre artiste
        </button>
      </div>

      {stage < 5 && <p className="rv-skip">Touche pour passer</p>}
    </div>
  )
}
