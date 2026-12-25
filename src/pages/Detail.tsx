import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Card } from '../components/Card'
import { CardBack } from '../components/CardBack'
import { Carnet, ClosedCarnet } from '../components/Carnet'
import { GenreIcon } from '../components/GenreBadge'
import { RarityIcon } from '../components/RarityBadge'
import { badgesText, badgesWon, withConcerts } from '../lib/badges'
import type { Concert } from '../lib/concerts'
import { addCard, getStoredCard, removeCard, removeConcert, saveConcert, setOwnPhoto, undoAdd, type CollectionCard, type StoredCard } from '../lib/db'
import { GENRE_INFO } from '../lib/genre'
import { haptic, prefersReducedMotion } from '../lib/motion'
import { shrinkPhoto } from '../lib/photo'
import { spotifyUrl } from '../lib/spotify'
import { nextVersion, versionOf, versionWonAt } from '../lib/version'
import { SpotifyIcon } from '../components/SpotifyIcon'
import { longDeathDate, RARITY_LABELS } from '../lib/rarity'
import { showToast } from '../lib/toast'
import { useCards } from '../lib/useCards'
import './Detail.css'

export function Detail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const cards = useCards()
  const dialog = useRef<HTMLDialogElement>(null)

  // Animation de retrait : la page remonte jusqu'à la carte, tampon « RETIRÉE », la carte tombe, puis la collection.
  const [removing, setRemoving] = useState<'aim' | 'stamp' | 'fall' | 'gone' | null>(null)
  const cardBox = useRef<HTMLDivElement>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // La carte se retourne au toucher : ses infos sont au dos.
  const [flipped, setFlipped] = useState(false)
  /** Carnet ouvert : au début, ou sur la page blanche (« J'y étais encore »). */
  const [carnet, setCarnet] = useState<'start' | 'new' | null>(null)
  const closeCarnet = useCallback(() => setCarnet(null), [])
  /** Enregistrement en cours : un double toucher ne compte pas deux concerts. */
  const saving = useRef(false)
  function flip() {
    setFlipped((f) => !f)
    haptic.selection()
  }

  // Pendant le chargement de la base, et entre le retrait et la collection, on n'affiche rien.
  if (!cards || removing === 'gone') return <section className="screen detail" aria-busy="true" />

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
  const { death } = card
  /** La carte est retirée d'abord : la collection s'ouvre déjà sans elle. */
  async function finishRemove() {
    if (saving.current) return
    saving.current = true
    timers.current.forEach(clearTimeout)
    setRemoving('gone')
    try {
      await removeCard(cardId)
      navigate('/', { replace: true })
    } catch {
      saving.current = false
      setRemoving(null)
      showToast("La carte n'a pas pu être retirée. Réessaie dans un instant.")
    }
  }

  /**
   * Les étapes suivent la vraie fin des animations de Detail.css : un téléphone lent les voit en entier.
   * Le minuteur le plus long ne sert que de secours, si le navigateur ne les joue pas.
   */
  function confirmRemove() {
    dialog.current?.close()
    if (prefersReducedMotion()) return void finishRemove()
    const later = (ms: number, action: () => void) => timers.current.push(setTimeout(action, ms))
    const strike = () => {
      haptic.warning()
      setRemoving('stamp')
    }
    later(5000, () => void finishRemove())
    // Le bouton est en bas de la page : sur téléphone, on remonte voir la carte avant de la tamponner.
    if ((cardBox.current?.getBoundingClientRect().top ?? 0) >= 0) return strike()
    setRemoving('aim')
    window.scrollTo({ top: 0, behavior: 'smooth' })
    const waitForTop = (left: number) => later(50, () => (window.scrollY <= 0 || left === 0 ? strike() : waitForTop(left - 1)))
    waitForTop(24)
  }

  function onRemoveAnimationEnd(name: string) {
    // Le temps de lire le tampon, puis la carte tombe.
    if (name === 'stamp-hit') timers.current.push(setTimeout(() => setRemoving('fall'), 280))
    if (name === 'card-fall') void finishRemove()
  }

  const current = card
  const version = versionOf(card.timesSeen)
  const next = nextVersion(card.timesSeen)

  /** Tous les lieux déjà écrits, pour ne pas les retaper. */
  const places = [...new Set(cards.flatMap((c) => c.concerts.flatMap((k) => k.place ?? [])))].sort((a, b) => a.localeCompare(b, 'fr'))

  /** Enregistre un changement du carnet et propose de l'annuler. undefined : raté, rien n'a changé. */
  async function change<T>(action: () => Promise<{ value: T; message: string; previous: StoredCard | undefined }>) {
    if (saving.current) return undefined
    saving.current = true
    try {
      const { value, message, previous } = await action()
      showToast(message, { label: 'Annuler', run: () => void undoAdd(current.id, previous) })
      return value
    } catch {
      showToast("Le concert n'a pas pu être enregistré. Réessaie dans un instant.")
      return undefined
    } finally {
      saving.current = false
    }
  }

  /** « . Badge débloqué : Fidèle », ou rien. */
  function wonText(after: Parameters<typeof badgesWon>[1]) {
    const { label, names } = badgesText(badgesWon(cards ?? [], after))
    return names && `. ${label} : ${names}`
  }

  /** Revu en concert : un concert de plus, sans repasser par la recherche. Renvoie son identifiant. */
  const seenAgain = (concert: Omit<Concert, 'id'>) =>
    change(async () => {
      const won = wonText(withConcerts(cards ?? [], { ...current, concert }))
      const version = versionWonAt(current.timesSeen + 1)
      const previous = await getStoredCard(current.id)
      await addCard({ ...current, concert })
      haptic.success()
      return {
        value: (await getStoredCard(current.id))?.concerts.at(-1)?.id,
        message: `Concert ajouté · vu ${current.timesSeen + 1}×${version ? `. Ta carte passe en version ${version.name}` : ''}${won}`,
        previous,
      }
    })

  const correct = async (concert: Concert) =>
    (await change(async () => {
      const concerts = current.concerts.map((c) => (c.id === concert.id ? concert : c))
      const won = wonText((cards ?? []).map((c) => (c.id === current.id ? { ...c, concerts } : c)))
      const previous = await saveConcert(current.id, concert)
      if (!previous) throw new Error('carte absente')
      haptic.light()
      return { value: true, message: `Page enregistrée${won}`, previous }
    })) ?? false

  /** Concert compté en trop : la carte reste. */
  const removeOne = async (concert: Concert) =>
    (await change(async () => {
      const previous = await removeConcert(current.id, concert.id)
      if (!previous) throw new Error('carte absente')
      haptic.light()
      return { value: true, message: `Concert retiré · vu ${previous.concerts.length - 1}×`, previous }
    })) ?? false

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
    <section className={`screen detail${removing ? ' card-leaves' : ''}${removing === 'fall' ? ' card-falls' : ''}`} inert={removing !== null}>
      <BackLink />

      <div ref={cardBox} className="detail-card">
        <div className="detail-fall" onAnimationEnd={(e) => onRemoveAnimationEnd(e.animationName)}>
          <div
            className={`flip-card${flipped ? ' flipped' : ''}`}
            role="button"
            tabIndex={0}
            aria-pressed={flipped}
            aria-label={flipped ? `Retourner la carte ${card.name} : voir le recto` : `Retourner la carte ${card.name} : voir ses infos`}
            onClick={flip}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                flip()
              }
            }}
          >
            <div className="flip-card-in">
              <div className="flip-face flip-front" aria-hidden={flipped}>
                <Card artist={card} number={card.number} />
              </div>
              <div className="flip-face flip-back" aria-hidden={!flipped}>
                <CardBack card={card} total={cards.length} />
              </div>
            </div>
          </div>
          {(removing === 'stamp' || removing === 'fall') && (
            <div className="removed-layer" aria-hidden="true">
              <span className="removed-stamp">Retirée</span>
            </div>
          )}
        </div>
        <p className="flip-hint" aria-hidden="true">
          {flipped ? 'Touche la carte pour revoir le recto' : 'Touche la carte pour voir ses infos'}
        </p>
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
        {version && <span className="tag tag-version">{version.name}</span>}
        {death && (
          <span className="tag tag-memorial" style={{ '--g': 'var(--papier)' } as CSSProperties}>
            En mémoire · {longDeathDate(death)}
          </span>
        )}
        {next && (
          <p className="version-next">
            Encore {next.at - card.timesSeen} {next.at - card.timesSeen > 1 ? 'concerts' : 'concert'} pour la version{' '}
            {next.name}
          </p>
        )}
      </div>

      <div className="detail-actions">
        <button type="button" className="btn-primary" onClick={() => setCarnet('new')}>
          J'y étais encore · +1
        </button>
        <button type="button" className="btn-ghost btn-share" onClick={() => void share()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
          </svg>
          Partager
        </button>
      </div>

      <ClosedCarnet card={card} onOpen={() => setCarnet('start')} />

      <PhotoBlock card={card} />

      <button type="button" className="btn-danger" onClick={() => dialog.current?.showModal()}>
        Retirer de ma collection
      </button>

      {carnet && (
        <Carnet
          card={card}
          startNew={carnet === 'new'}
          places={places}
          onAdd={seenAgain}
          onSave={correct}
          onRemove={removeOne}
          onClose={closeCarnet}
        />
      )}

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
function PhotoBlock({ card }: { card: CollectionCard }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState(false)
  // Même photo que la carte : ta photo, sinon Spotify, sinon Wikimedia (voir Card.tsx).
  const fromSpotify = !!card.images?.length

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
  else if (fromSpotify && card.spotifyId)
    // Logo + lien vers l'artiste sur Spotify.
    credit = (
      <>
        Photo : Spotify ·{' '}
        <a className="spotify-link" href={spotifyUrl(card.spotifyId)} target="_blank" rel="noreferrer">
          <SpotifyIcon className="spotify-logo" />
          Ouvrir sur Spotify
        </a>
      </>
    )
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
  else if (!fromSpotify) credit = 'Pas encore de photo de cet artiste : ajoute la tienne !'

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
            {card.photo || fromSpotify ? "Revenir à la photo de l'artiste" : 'Retirer ma photo'}
          </button>
        )}
      </div>
    </div>
  )
}

function BackLink() {
  return (
    <Link to="/" state={{ back: true }} className="back-link">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" />
      </svg>
      Collection
    </Link>
  )
}
