import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Card } from '../components/Card'
import { RarityIcon } from '../components/RarityBadge'
import { RARITIES, RARITY_LABELS } from '../lib/rarity'
import { knownSpotifyIds, refreshSocial, removeFriend, scoreOf, useSocial } from '../lib/social'
import { showToast } from '../lib/toast'
import { useCards } from '../lib/useCards'
import { FriendAvatar } from './Amis'
import './Amis.css'
import './Collection.css'
import './Detail.css'

type Show = 'all' | 'common' | 'missing'

/**
 * Profil d'un ami : ses chiffres, vos concerts en commun, et sa collection
 * (tout, en commun, ou ce que tu n'as pas). Ses cartes s'ouvrent comme les tiennes (AmiCarte.tsx).
 */
export function Ami() {
  const { id } = useParams()
  const social = useSocial()
  const mine = useCards()
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const [show, setShow] = useState<Show>('all')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (social.status !== 'ready') void refreshSocial()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const back = (
    <Link to="/amis" className="back-link">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" />
      </svg>
      Amis
    </Link>
  )

  if (social.status !== 'ready' || !mine) {
    return (
      <section className="screen detail" aria-busy={social.status === 'loading'}>
        {back}
        {social.status === 'error' && <p className="t-body">Impossible de charger ton ami.</p>}
      </section>
    )
  }

  const friend = social.friends.find((f) => f.id === id)
  if (!friend) {
    return (
      <section className="screen detail">
        {back}
        <p className="t-body">Ce joueur n'est pas (ou plus) dans tes amis.</p>
      </section>
    )
  }

  // Ses cartes, de la plus rare à la plus courante, puis par nom ; numérotées dans l'ordre d'obtention.
  const theirs = social.cards.filter((c) => c.ownerId === friend.id)
  const order = new Map(
    [...theirs].sort((a, b) => a.unlockedAt.localeCompare(b.unlockedAt)).map((c, i) => [c.id, i + 1]),
  )
  theirs.sort(
    (a, b) =>
      RARITIES.indexOf(b.rarity) - RARITIES.indexOf(a.rarity) ||
      a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }),
  )
  const mineIds = new Set(mine.map((c) => c.id))
  const theirIds = new Set(theirs.map((c) => c.id))
  const common = theirs.filter((c) => mineIds.has(c.id))
  const missing = theirs.filter((c) => !mineIds.has(c.id))
  const onlyMine = mine.filter((c) => !theirIds.has(c.id)).length
  const score = scoreOf(theirs)
  const shown = show === 'common' ? common : show === 'missing' ? missing : theirs
  const spotifyIds = knownSpotifyIds(mine, social.cards)

  async function confirmRemove() {
    if (!friend) return
    setBusy(true)
    try {
      await removeFriend(friend.id)
      dialog.current?.close()
      showToast(`${friend.name} n'est plus dans tes amis.`)
      navigate('/amis')
    } catch {
      showToast("Ça n'a pas marché. Vérifie ta connexion et réessaie.")
    } finally {
      setBusy(false)
    }
  }

  const choices: { value: Show; label: string }[] = [
    { value: 'all', label: `Tout (${theirs.length})` },
    { value: 'common', label: `En commun (${common.length})` },
    { value: 'missing', label: `Pas chez toi (${missing.length})` },
  ]

  return (
    <section className="screen ami">
      {back}

      <header className="ami-head">
        <FriendAvatar name={friend.name} url={friend.avatarUrl} size={72} />
        <div>
          <h1>{friend.name}</h1>
          <p>Amis depuis le {new Date(friend.since).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
      </header>

      <div className="ami-stats">
        <div>
          <b>{score.cards}</b>
          <span>{score.cards > 1 ? 'Cartes' : 'Carte'}</span>
        </div>
        <div>
          <b>{score.concerts}</b>
          <span>{score.concerts > 1 ? 'Concerts' : 'Concert'}</span>
        </div>
        <div>
          {score.best ? (
            <b className="best" style={{ color: `var(--${score.best})` }}>
              <RarityIcon rarity={score.best} />
              {RARITY_LABELS[score.best]}
            </b>
          ) : (
            <b>—</b>
          )}
          <span>La plus rare</span>
        </div>
      </div>

      <p className="ami-common">
        {common.length > 0 ? (
          <>
            Vous avez vu <b>{common.length}</b> {common.length > 1 ? 'artistes' : 'artiste'} tous les deux.
          </>
        ) : (
          <>Aucun artiste en commun pour l'instant.</>
        )}{' '}
        <b>{missing.length}</b> rien qu'à {friend.name}, <b>{onlyMine}</b> rien qu'à toi.
      </p>

      {theirs.length > 0 && (
        <div className="segmented" role="radiogroup" aria-label="Cartes affichées">
          {choices.map(({ value, label }) => (
            <label key={value} className="segment">
              <input type="radio" name="ami-show" value={value} checked={show === value} onChange={() => setShow(value)} />
              {label}
            </label>
          ))}
        </div>
      )}

      <ul className="grid">
        {shown.map((card) => (
          <li key={card.id}>
            <Link
              to={`/amis/${friend.id}/carte/${card.id}`}
              className="card-link"
              aria-label={`${card.name}, ${RARITY_LABELS[card.rarity].toLowerCase()}${mineIds.has(card.id) ? ', tu l’as aussi' : ''}`}
            >
              <Card
                artist={{ ...card, spotifyId: card.spotifyId ?? spotifyIds.get(card.id) }}
                number={order.get(card.id) ?? 0}
                spotifySearch={false}
              />
            </Link>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="none">
            {show === 'common' ? 'Aucun artiste en commun.' : show === 'missing' ? 'Tu as déjà toutes ses cartes.' : 'Pas encore de carte.'}
          </li>
        )}
      </ul>

      <button type="button" className="text-link danger ami-remove" onClick={() => dialog.current?.showModal()}>
        Retirer de mes amis
      </button>

      <dialog ref={dialog} className="confirm" aria-labelledby="remove-friend-title">
        <h2 id="remove-friend-title" className="t-heading">
          Retirer {friend.name} de tes amis ?
        </h2>
        <p className="t-body-small">Vous ne verrez plus vos collections. Pour redevenir amis, il faudra une nouvelle demande d'ami.</p>
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" onClick={() => dialog.current?.close()} autoFocus>
            Garder
          </button>
          <button type="button" className="btn-danger solid" disabled={busy} onClick={() => void confirmRemove()}>
            Retirer
          </button>
        </div>
      </dialog>
    </section>
  )
}
