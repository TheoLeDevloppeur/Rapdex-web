import { useEffect, useState, type CSSProperties } from 'react'
import { Link, useParams } from 'react-router'
import { Card } from '../components/Card'
import { CardBack } from '../components/CardBack'
import { GenreIcon } from '../components/GenreBadge'
import { RarityIcon } from '../components/RarityBadge'
import { addCard, checkDeaths, getStoredCard, undoAdd } from '../lib/db'
import { checkArtists } from '../lib/eligibility'
import { GENRE_INFO } from '../lib/genre'
import { haptic } from '../lib/motion'
import { deathFor, longDeathDate, RARITY_LABELS } from '../lib/rarity'
import { knownSpotifyIds, refreshSocial, useSocial } from '../lib/social'
import { showToast } from '../lib/toast'
import { useCards } from '../lib/useCards'
import './Amis.css'
import './Detail.css'

/**
 * Une carte de la collection d'un ami, comme les tiennes : elle se retourne au toucher (ses infos au dos).
 * Si tu as vu l'artiste toi aussi, tu l'ajoutes à ta collection d'un geste.
 */
export function AmiCarte() {
  const { id, artistId } = useParams()
  const social = useSocial()
  const mine = useCards()
  const [flipped, setFlipped] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (social.status !== 'ready') void refreshSocial()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const friend = social.status === 'ready' ? social.friends.find((f) => f.id === id) : undefined
  const back = (
    <Link to={friend ? `/amis/${friend.id}` : '/amis'} className="back-link">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" />
      </svg>
      {friend?.name ?? 'Amis'}
    </Link>
  )

  if (social.status !== 'ready' || !mine) {
    return (
      <section className="screen detail" aria-busy={social.status === 'loading'}>
        {back}
        {social.status === 'error' && <p className="t-body">Impossible de charger cette carte.</p>}
      </section>
    )
  }

  // Ses cartes numérotées dans l'ordre d'obtention, comme dans sa collection.
  const theirs = social.cards
    .filter((c) => c.ownerId === id)
    .sort((a, b) => a.unlockedAt.localeCompare(b.unlockedAt))
  const index = theirs.findIndex((c) => c.id === artistId)
  // Sans identifiant Spotify sur sa carte : celui de ta carte ou d'un autre ami (photo Spotify).
  const spotifyId = index >= 0 ? (theirs[index].spotifyId ?? knownSpotifyIds(mine, social.cards).get(theirs[index].id)) : undefined
  const card = index >= 0 ? { ...theirs[index], spotifyId, number: index + 1 } : undefined

  if (!friend || !card) {
    return (
      <section className="screen detail">
        {back}
        <div className="empty-detail">
          <h1 className="t-heading">Carte introuvable</h1>
          <p className="t-body-small">Elle n'est plus dans sa collection, ou vous n'êtes plus amis.</p>
        </div>
      </section>
    )
  }

  const current = card
  const owned = mine.some((c) => c.id === card.id)
  const death = deathFor(card.id, card.death)

  function flip() {
    setFlipped((f) => !f)
    haptic.selection()
  }

  /** Tu l'as vu en concert toi aussi : la carte rejoint ta collection (annulable). */
  async function addToMine() {
    setBusy(true)
    try {
      // Même règle que la recherche (voir eligibility.ts)
      const onSpotify = new Set(current.spotifyId ? [current.id] : [])
      if ((await checkArtists([{ id: current.id, name: current.name }], { onSpotify })).get(current.id) !== 'ok') {
        return void showToast(`${current.name} ne peut pas avoir de carte : seuls les artistes de musique sur Spotify, assez écoutés, en ont une.`)
      }
      const previous = await getStoredCard(current.id)
      await addCard({
        id: current.id,
        name: current.name,
        genre: current.genre,
        photo: current.photo,
        spotifyId: current.spotifyId,
      })
      void checkDeaths()
      haptic.success()
      showToast(`${current.name} rejoint ta collection`, {
        label: 'Annuler',
        run: () => void undoAdd(current.id, previous),
      })
    } catch {
      showToast("Ça n'a pas marché. Réessaie.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="screen detail">
      {back}

      <div className="detail-card">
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
              <Card artist={card} number={card.number} spotifySearch={false} />
            </div>
            <div className="flip-face flip-back" aria-hidden={!flipped}>
              <CardBack card={card} total={theirs.length} />
            </div>
          </div>
        </div>
        <p className="flip-hint" aria-hidden="true">
          {flipped ? 'Touche la carte pour revoir le recto' : 'Touche la carte pour voir ses infos'}
        </p>
      </div>

      <h1 className="visually-hidden">
        {card.name}, carte de {friend.name}
      </h1>

      <div className="detail-tags">
        <span className="tag" style={{ '--g': `var(--${card.genre})` } as CSSProperties}>
          <GenreIcon genre={card.genre} />
          {GENRE_INFO[card.genre].label}
        </span>
        <span className="tag" style={{ '--g': `var(--${card.rarity})` } as CSSProperties}>
          <RarityIcon rarity={card.rarity} />
          {RARITY_LABELS[card.rarity]}
        </span>
        {death && (
          <span className="tag tag-memorial" style={{ '--g': 'var(--papier)' } as CSSProperties}>
            En mémoire · {longDeathDate(death)}
          </span>
        )}
      </div>

      <p className="friend-card-owner">
        Carte de <b>{friend.name}</b> · vu {card.timesSeen}× en concert
      </p>

      {owned ? (
        <div className="friend-card-owned">
          <p>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            Tu l'as aussi dans ta collection.
          </p>
          <Link to={`/carte/${card.id}`} className="btn-ghost">
            Voir ma carte
          </Link>
        </div>
      ) : (
        <div className="friend-card-add">
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void addToMine()}>
            Ajouter à ma collection
          </button>
          <p className="t-body-small">Seulement si tu as vu {card.name} en concert toi aussi.</p>
        </div>
      )}
    </section>
  )
}
