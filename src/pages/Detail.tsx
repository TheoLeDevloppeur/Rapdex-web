import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Card } from '../components/Card'
import { GenreIcon } from '../components/GenreBadge'
import { RarityIcon } from '../components/RarityBadge'
import { removeCard } from '../lib/db'
import { GENRE_INFO } from '../lib/genre'
import { haptic, prefersReducedMotion } from '../lib/motion'
import { knownRarity, RARITY_LABELS } from '../lib/rarity'
import { useCards } from '../lib/useCards'
import './Detail.css'

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

export function Detail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const cards = useCards()
  const dialog = useRef<HTMLDialogElement>(null)

  // Animation de retrait (comme l'app Expo) : tampon « RETIRÉE », puis la carte tombe.
  const [removing, setRemoving] = useState<'stamp' | 'fall' | null>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // Pendant le chargement de la base, on n'affiche rien.
  if (!cards) return <section className="screen detail" aria-busy="true" />

  const card = cards.find((c) => c.id === id)

  if (!card) {
    return (
      <section className="screen detail">
        <BackLink />
        <div className="empty-detail">
          <h1 className="t-heading">Carte introuvable</h1>
          <p className="t-body-small">Elle a peut-être été retirée de ta collection.</p>
        </div>
      </section>
    )
  }

  const cardId = card.id
  function finishRemove() {
    // On quitte l'écran d'abord, puis on retire : pas de « Carte introuvable » entre les deux.
    navigate('/', { replace: true })
    void removeCard(cardId)
  }

  function confirmRemove() {
    dialog.current?.close()
    if (prefersReducedMotion()) return finishRemove()
    haptic.warning()
    // Le tampon frappe (240 ms), on le laisse lire, la carte tombe à 520 ms, on part à 1 s.
    setRemoving('stamp')
    timers.current.push(
      setTimeout(() => setRemoving('fall'), 520),
      setTimeout(finishRemove, 1000),
    )
  }

  const sameDay = card.unlockedAt.slice(0, 10) === card.lastSeenAt.slice(0, 10)

  return (
    <section className={`screen detail${removing ? ` removing ${removing}` : ''}`} inert={removing !== null}>
      <BackLink />

      <div className="detail-card">
        <div className="detail-fall">
          <Card artist={card} number={card.number} />
          {removing && (
            <div className="removed-layer" aria-hidden="true">
              <span className="removed-stamp">Retirée</span>
            </div>
          )}
        </div>
      </div>

      <h1 className="visually-hidden">{card.name}</h1>

      <div className="detail-tags">
        <span className="tag" style={{ '--g': `var(--${card.genre})` } as CSSProperties}>
          <GenreIcon genre={card.genre} />
          {GENRE_INFO[card.genre].label}
        </span>
        <span className="tag" style={{ '--g': `var(--${card.rarity})` } as CSSProperties}>
          <RarityIcon rarity={card.rarity} />
          {RARITY_LABELS[card.rarity]}
        </span>
      </div>

      <dl className="facts">
        <div>
          <dt>Obtenue le</dt>
          <dd>{longDate(card.unlockedAt)}</dd>
        </div>
        <div>
          <dt>Vu en concert</dt>
          <dd>
            <b>{card.timesSeen}</b> fois
          </dd>
        </div>
        {!sameDay && (
          <div>
            <dt>Dernier concert</dt>
            <dd>{longDate(card.lastSeenAt)}</dd>
          </div>
        )}
        <div>
          <dt>Rareté</dt>
          <dd>
            {card.rarityFrozenAt ? (
              <>
                {RARITY_LABELS[card.rarity]}, figée le {longDate(card.rarityFrozenAt)}
                {knownRarity(card.id) && knownRarity(card.id) !== card.rarity && (
                  <small className="fact-note">
                    Obtenue aujourd'hui, elle serait {RARITY_LABELS[knownRarity(card.id)!].toLowerCase()}
                  </small>
                )}
              </>
            ) : (
              <>
                {RARITY_LABELS[card.rarity]}
                <small className="fact-note">Pas encore calculée : figée au prochain calcul</small>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>Numéro</dt>
          <dd>
            #{String(card.number).padStart(3, '0')} sur {cards.length}
          </dd>
        </div>
      </dl>

      <button type="button" className="btn-danger" onClick={() => dialog.current?.showModal()}>
        Retirer de ma collection
      </button>

      <dialog ref={dialog} className="confirm" aria-labelledby="confirm-title">
        <h2 id="confirm-title" className="t-heading">
          Retirer {card.name}{' '}?
        </h2>
        <p className="t-body-small">
          La carte disparaît de ta collection
          {card.timesSeen > 1 ? `, avec ses ${card.timesSeen} concerts` : ''}. Tu pourras la rajouter
          plus tard, mais elle repartira de zéro.
        </p>
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" onClick={() => dialog.current?.close()} autoFocus>
            Garder la carte
          </button>
          <button type="button" className="btn-danger solid" onClick={confirmRemove}>
            Retirer
          </button>
        </div>
      </dialog>
    </section>
  )
}

function BackLink() {
  return (
    <Link to="/" className="back-link">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" />
      </svg>
      Collection
    </Link>
  )
}
