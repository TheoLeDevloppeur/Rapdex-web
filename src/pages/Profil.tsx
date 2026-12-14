import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { deleteAccount, signInWithDiscord, signOut, useAuth } from '../lib/auth'
import { showToast } from '../lib/toast'
import { forgetSync, syncNow, useSyncStatus } from '../lib/sync'
import { Card } from '../components/Card'
import { GenreIcon } from '../components/GenreBadge'
import { RarityIcon } from '../components/RarityBadge'
import { GENRES, GENRE_INFO } from '../lib/genre'
import { isInstalled, isIOS, useInstallPrompt } from '../lib/install'
import {
  setAnimationSetting,
  useAnimationSetting,
  useReducedMotion,
  type AnimationSetting,
} from '../lib/motion'
import { RARITIES, RARITY_LABELS } from '../lib/rarity'
import { useCards, type CollectionCard } from '../lib/useCards'
import './Profil.css'

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

export function Profil() {
  const cards = useCards()

  if (!cards) return <section className="screen profil" aria-busy="true" />

  const total = cards.length
  const concerts = cards.reduce((sum, c) => sum + c.timesSeen, 0)
  // getCards trie par date de déblocage : la première carte est au début, la dernière à la fin.
  const first = cards[0]
  const last = cards[cards.length - 1]
  const mostSeen = [...cards].sort((a, b) => b.timesSeen - a.timesSeen)[0]
  const best = RARITIES[Math.max(0, ...cards.map((c) => RARITIES.indexOf(c.rarity)))]

  return (
    <section className="screen profil">
      <header className="screen-head">
        <p className="t-label">Toi</p>
        <h1 className="t-title">Profil</h1>
      </header>

      {total === 0 ? (
        <div className="profil-empty">
          <p className="t-body">Pas encore de stats : ajoute ta première carte pour remplir ton profil.</p>
          <Link to="/ajouter" className="btn-primary">
            Ajouter une carte
          </Link>
        </div>
      ) : (
        <>
          <div className="stat-row">
            <div className="stat">
              <b>{total}</b>
              <span>{total > 1 ? 'cartes' : 'carte'}</span>
            </div>
            {concerts > total ? (
              <div className="stat">
                <b>{concerts}</b>
                <span>concerts</span>
              </div>
            ) : (
              // Autant de concerts que de cartes : le chiffre n'apprendrait rien, on montre ta plus rare.
              <div className="stat" style={{ '--g': `var(--${best})` } as CSSProperties}>
                <b className="stat-word">{RARITY_LABELS[best]}</b>
                <span>Ta carte la plus rare</span>
              </div>
            )}
          </div>

          <section className="block" aria-labelledby="by-rarity">
            <h2 id="by-rarity" className="t-label">
              Par rareté
            </h2>
            <ul className="bars">
              {RARITIES.map((r) => (
                <Bar
                  key={r}
                  icon={<RarityIcon rarity={r} />}
                  label={RARITY_LABELS[r]}
                  count={cards.filter((c) => c.rarity === r).length}
                  total={total}
                  color={`var(--${r})`}
                />
              ))}
            </ul>
          </section>

          <section className="block" aria-labelledby="by-genre">
            <h2 id="by-genre" className="t-label">
              Par genre
            </h2>
            <ul className="bars">
              {GENRES.map((g) => (
                <Bar
                  key={g}
                  icon={<GenreIcon genre={g} />}
                  label={GENRE_INFO[g].label}
                  count={cards.filter((c) => c.genre === g).length}
                  total={total}
                  color={`var(--${g})`}
                />
              ))}
            </ul>
          </section>

          <section className="block" aria-label="Première et dernière carte">
            <div className="milestones">
              <Milestone title="Première carte" card={first} />
              {last.id !== first.id && <Milestone title="Dernière carte" card={last} />}
            </div>
            {mostSeen.timesSeen > 1 && (
              <p className="t-body-small most-seen">
                Ton artiste le plus vu : <b>{mostSeen.name}</b>, {mostSeen.timesSeen} concerts.
              </p>
            )}
          </section>
        </>
      )}

      <AccountBlock />
      <AnimationsBlock />
      <InstallBlock />
    </section>
  )
}

function Bar(props: { icon: ReactNode; label: string; count: number; total: number; color: string }) {
  const { icon, label, count, total, color } = props
  const percent = total ? Math.round((count / total) * 100) : 0
  return (
    <li className="bar" style={{ '--g': color } as CSSProperties}>
      <span className="bar-label">
        {icon}
        {label}
      </span>
      <span className="bar-track" aria-hidden="true">
        <span className="bar-fill" style={{ width: `${percent}%` }} />
      </span>
      <span className="bar-count">{count}</span>
    </li>
  )
}

function Milestone({ title, card }: { title: string; card: CollectionCard }) {
  return (
    <Link to={`/carte/${card.id}`} className="milestone" aria-label={`${title} : ${card.name}, le ${longDate(card.unlockedAt)}`}>
      <span className="t-label">{title}</span>
      <Card artist={card} number={card.number} />
      <span className="milestone-date">{longDate(card.unlockedAt)}</span>
    </Link>
  )
}

const time = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

/** Compte Discord : sauvegarde et synchro de la collection (rien si les comptes sont désactivés). */
function AccountBlock() {
  const auth = useAuth()
  const sync = useSyncStatus()
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState(false)

  if (auth.status === 'off' || auth.status === 'loading') return null

  if (auth.status === 'signed-out') {
    return (
      <section className="block account" aria-labelledby="account-title">
        <h2 id="account-title" className="t-label">
          Compte
        </h2>
        <p className="t-body-small">
          Connecte-toi pour sauvegarder ta collection et la retrouver sur tous tes appareils. Sans compte, elle reste
          sur ce téléphone.
        </p>
        {auth.error && <p className="t-body-small account-error">La connexion n'a pas marché : {auth.error}</p>}
        <button
          type="button"
          className="btn-discord"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void signInWithDiscord().finally(() => setBusy(false))
          }}
        >
          Se connecter avec Discord
        </button>
      </section>
    )
  }

  const { account } = auth
  let syncText: string
  if (sync.state === 'syncing') syncText = 'Synchro en cours…'
  else if (sync.state === 'offline') syncText = 'Hors ligne : la synchro reprendra au retour du réseau.'
  else if (sync.state === 'error') syncText = "La dernière synchro n'a pas marché."
  else syncText = sync.lastAt ? `Collection sauvegardée à ${time(sync.lastAt)}.` : 'Collection sauvegardée.'

  async function confirmDelete() {
    setBusy(true)
    setDeleteError(false)
    try {
      await deleteAccount()
      forgetSync(account.id)
      dialog.current?.close()
      showToast('Compte supprimé. Tes cartes restent sur ce téléphone.')
    } catch {
      setDeleteError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="block account" aria-labelledby="account-title">
      <h2 id="account-title" className="t-label">
        Compte
      </h2>
      <div className="account-card">
        {account.avatarUrl ? (
          <img className="account-avatar" src={account.avatarUrl} alt="" />
        ) : (
          <span className="account-avatar" aria-hidden="true" />
        )}
        <div className="account-text">
          <b>{account.name}</b>
          <span>Connecté avec Discord</span>
        </div>
      </div>
      <p className="t-body-small" aria-live="polite">
        {syncText}
        {sync.state === 'error' && (
          <>
            {' '}
            <button type="button" className="text-link" onClick={() => void syncNow()}>
              Réessayer
            </button>
          </>
        )}
      </p>
      <div className="account-actions">
        <button type="button" className="btn-ghost" onClick={() => void signOut()}>
          Se déconnecter
        </button>
        <button type="button" className="text-link danger" onClick={() => dialog.current?.showModal()}>
          Supprimer mon compte
        </button>
      </div>

      <dialog ref={dialog} className="confirm" aria-labelledby="delete-title">
        <h2 id="delete-title" className="t-heading">
          Supprimer ton compte ?
        </h2>
        <p className="t-body-small">
          La sauvegarde de ta collection est effacée du serveur, pour de bon. Les cartes restent sur ce téléphone, mais
          tes autres appareils ne seront plus synchronisés.
        </p>
        {deleteError && <p className="t-body-small account-error">La suppression n'a pas marché. Réessaie une fois connecté.</p>}
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" onClick={() => dialog.current?.close()} autoFocus>
            Garder
          </button>
          <button type="button" className="btn-danger solid" disabled={busy} onClick={() => void confirmDelete()}>
            Supprimer
          </button>
        </div>
      </dialog>
    </section>
  )
}

const ANIMATION_CHOICES: { value: AnimationSetting; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'on', label: 'Toujours' },
  { value: 'off', label: 'Jamais' },
]

/** Réglage des animations : suivre l'appareil, toujours animer, ou jamais. */
function AnimationsBlock() {
  const setting = useAnimationSetting()
  const reduced = useReducedMotion()
  const hint =
    setting === 'auto' && reduced
      ? "Ton appareil demande de réduire les animations, donc elles sont coupées. Choisis « Toujours » pour les voir quand même."
      : setting === 'auto'
        ? "Les animations suivent le réglage de ton appareil."
        : setting === 'on'
          ? "Les animations sont toujours jouées, même si ton appareil demande de les réduire."
          : 'Les cartes apparaissent directement, sans animation.'

  return (
    <section className="block" aria-labelledby="animations-title">
      <h2 id="animations-title" className="t-label">
        Animations
      </h2>
      <div className="segmented" role="radiogroup" aria-labelledby="animations-title">
        {ANIMATION_CHOICES.map(({ value, label }) => (
          <label key={value} className="segment">
            <input
              type="radio"
              name="animations"
              value={value}
              checked={setting === value}
              onChange={() => setAnimationSetting(value)}
            />
            {label}
          </label>
        ))}
      </div>
      <p className="t-body-small">{hint}</p>
    </section>
  )
}

/** Proposer d'installer l'appli sur l'écran d'accueil (rien si elle est déjà installée). */
function InstallBlock() {
  const install = useInstallPrompt()
  if (isInstalled()) return null

  if (install) {
    return (
      <section className="block install">
        <h2 className="t-label">Sur ton téléphone</h2>
        <p className="t-body-small">Installe RapDex sur ton écran d'accueil : elle s'ouvre comme une vraie appli, même sans réseau.</p>
        <button type="button" className="btn-primary" onClick={install}>
          Installer RapDex
        </button>
      </section>
    )
  }

  if (isIOS()) {
    return (
      <section className="block install">
        <h2 className="t-label">Sur ton iPhone</h2>
        <p className="t-body-small">
          Pour installer RapDex : touche <b>Partager</b> en bas de Safari, puis <b>Sur l'écran d'accueil</b>.
        </p>
      </section>
    )
  }

  return null
}
