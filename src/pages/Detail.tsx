import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Card } from '../components/Card'
import { GenreIcon } from '../components/GenreBadge'
import { RarityIcon } from '../components/RarityBadge'
import { addCard, getStoredCard, removeCard, setOwnPhoto, undoAdd, type StoredCard } from '../lib/db'
import { GENRE_INFO } from '../lib/genre'
import { haptic, prefersReducedMotion } from '../lib/motion'
import { shrinkPhoto } from '../lib/photo'
import { useSpotifyArtist } from '../lib/spotify'
import { SpotifyIcon } from '../components/SpotifyIcon'
import { knownRarity, RARITY_LABELS } from '../lib/rarity'
import { showToast } from '../lib/toast'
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
  const current = card

  /** Revu en concert : un concert de plus, sans repasser par la recherche (annulable). */
  async function seenAgain() {
    const previous = await getStoredCard(current.id)
    await addCard({ id: current.id, name: current.name, genre: current.genre, photo: current.photo })
    haptic.success()
    showToast(`Concert ajouté · vu ${current.timesSeen + 1}×`, {
      label: 'Annuler',
      run: () => void undoAdd(current.id, previous),
    })
  }

  /** Partage la carte (menu de partage du téléphone, sinon texte copié). */
  async function share() {
    const url = location.origin + import.meta.env.BASE_URL
    const text = `J'ai la carte ${current.name} (${RARITY_LABELS[current.rarity].toLowerCase()}) dans mon RapDex. Va les voir. Garde la carte.`
    if (navigator.share) {
      try {
        await navigator.share({ title: 'RapDex', text, url })
      } catch {
        // Partage fermé sans choisir : rien à faire.
      }
      return
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`)
      showToast('Texte copié : colle-le où tu veux')
    } catch {
      showToast("Le partage n'est pas possible sur ce navigateur")
    }
  }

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

      <div className="detail-actions">
        <button type="button" className="btn-primary" onClick={() => void seenAgain()}>
          J'y étais encore · +1
        </button>
        <button type="button" className="btn-ghost btn-share" onClick={() => void share()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
          </svg>
          Partager
        </button>
      </div>

      <PhotoBlock card={card} />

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
            #{String(card.number).padStart(4, '0')} sur {cards.length}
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

/**
 * Crédit de la photo (les licences libres de Wikimedia demandent de citer l'auteur)
 * et boutons pour mettre ta propre photo du concert.
 */
function PhotoBlock({ card }: { card: StoredCard }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState(false)
  // Même photo que la carte : ta photo, sinon Spotify, sinon Wikimedia (voir Card.tsx).
  const spotify = useSpotifyArtist(card.name, card.spotifyId, !card.ownPhoto)
  const spotifyPhoto = spotify?.images.length ? spotify : null

  async function choose(file: File | undefined) {
    if (!file) return
    setError(false)
    try {
      await setOwnPhoto(card.id, await shrinkPhoto(file))
      haptic.success()
    } catch {
      setError(true)
    }
  }

  let credit: ReactNode = null
  if (card.ownPhoto) credit = 'Photo : la tienne, prise au concert'
  else if (spotifyPhoto)
    // Logo + lien vers l'artiste sur Spotify.
    credit = (
      <>
        Photo : Spotify ·{' '}
        <a className="spotify-link" href={spotifyPhoto.url} target="_blank" rel="noreferrer">
          <SpotifyIcon className="spotify-logo" />
          Ouvrir sur Spotify
        </a>
      </>
    )
  else if (spotify === undefined) credit = null
  else if (card.photo)
    credit = (
      <>
        Photo : {card.photo.author}
        {card.photo.license && ` · ${card.photo.license}`} ·{' '}
        <a href={card.photo.page} target="_blank" rel="noreferrer">
          Wikimedia Commons
        </a>
      </>
    )
  else if (card.photo === null) credit = 'Pas encore de photo de cet artiste : ajoute la tienne !'

  return (
    <div className="photo-block">
      {credit && <p className="photo-credit">{credit}</p>}
      {error && <p className="photo-credit photo-error">Cette image n'a pas pu être lue. Essaie une autre photo.</p>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void choose(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <div className="photo-actions">
        <button type="button" className="btn-ghost" onClick={() => input.current?.click()}>
          {card.ownPhoto ? 'Changer ma photo' : 'Mettre ma photo du concert'}
        </button>
        {card.ownPhoto && (
          <button type="button" className="text-link" onClick={() => void setOwnPhoto(card.id, undefined)}>
            {card.photo || spotifyPhoto ? "Revenir à la photo de l'artiste" : 'Retirer ma photo'}
          </button>
        )}
      </div>
    </div>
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
