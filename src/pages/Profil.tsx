import { useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ArtistAvatar } from '../components/ArtistAvatar'
import { Badges } from '../components/Badges'
import { Card } from '../components/Card'
import { GenreIcon } from '../components/GenreBadge'
import { TicketMark } from '../components/Logo'
import { SignIn } from '../components/SignIn'
import { RarityIcon } from '../components/RarityBadge'
import {
  deleteAccount,
  PROVIDER_NAMES,
  PSEUDO_MAX,
  savePseudo,
  signOut,
  useAuth,
  type Account,
  type AuthState,
} from '../lib/auth'
import { badgeGroups } from '../lib/badges'
import { GENRES, GENRE_INFO } from '../lib/genre'
import { isInstalled, isIOS, useInstallPrompt } from '../lib/install'
import {
  setAnimationSetting,
  useAnimationSetting,
  useReducedMotion,
  type AnimationSetting,
} from '../lib/motion'
import { RARITIES, RARITY_LABELS, type Rarity } from '../lib/rarity'
import { refreshSocial } from '../lib/social'
import { forgetSync, syncNow, useSyncStatus } from '../lib/sync'
import { showToast } from '../lib/toast'
import { useCards, type CollectionCard } from '../lib/useCards'
import './Amis.css'
import './Profil.css'

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

/** Rangs selon le nombre de concerts (tous artistes confondus). Ton de la DA : la fosse, pas le salon. */
const RANKS = [
  { min: 0, name: 'Spectateur' },
  { min: 3, name: 'Habitué' },
  { min: 10, name: 'Premier rang' },
  { min: 25, name: 'Backstage' },
  { min: 50, name: 'All access' },
] as const

function rankFor(concerts: number) {
  const index = RANKS.findLastIndex((r) => concerts >= r.min)
  const rank = RANKS[index]
  const next = RANKS[index + 1]
  const progress = next ? (concerts - rank.min) / (next.min - rank.min) : 1
  const left = next ? next.min - concerts : 0
  const hint = next
    ? `Encore ${left} concert${left > 1 ? 's' : ''} pour passer ${next.name}`
    : 'Rang maximum. Respect.'
  return { rank, next, progress, hint }
}

export function Profil() {
  const cards = useCards()
  const auth = useAuth()

  if (!cards) return <section className="screen profil" aria-busy="true" />

  const total = cards.length
  const concerts = cards.reduce((sum, c) => sum + c.timesSeen, 0)
  // getCards trie par date de déblocage : la première carte est au début, la dernière à la fin.
  const first = cards[0]
  const last = cards[cards.length - 1]
  const best: Rarity | null = total ? RARITIES[Math.max(...cards.map((c) => RARITIES.indexOf(c.rarity)))] : null
  // Les plus vus : au moins 2 concerts, puis le plus récent d'abord.
  const mostSeen = [...cards]
    .filter((c) => c.timesSeen > 1)
    .sort((a, b) => b.timesSeen - a.timesSeen || b.lastSeenAt.localeCompare(a.lastSeenAt))
    .slice(0, 3)

  return (
    <section className="screen profil">
      <h1 className="visually-hidden">Profil</h1>

      <Pass auth={auth} total={total} concerts={concerts} best={best} since={first?.unlockedAt} />

      {total === 0 ? (
        <div className="profil-empty">
          <p className="t-body">Ton pass est vide. Ajoute ta première carte pour remplir ton profil.</p>
          <Link to="/ajouter" className="btn-primary">
            Ajouter une carte
          </Link>
        </div>
      ) : (
        <>
          <Badges groups={badgeGroups(cards)} />

          <Split
            title="Par rareté"
            total={total}
            items={RARITIES.map((r) => ({
              key: r,
              label: RARITY_LABELS[r],
              icon: <RarityIcon rarity={r} />,
              count: cards.filter((c) => c.rarity === r).length,
              color: `var(--${r})`,
            })).reverse()}
          />

          <Split
            title="Par genre"
            total={total}
            items={GENRES.map((g) => ({
              key: g,
              label: GENRE_INFO[g].label,
              icon: <GenreIcon genre={g} />,
              count: cards.filter((c) => c.genre === g).length,
              color: `var(--${g})`,
            }))}
          />

          {mostSeen.length > 0 && (
            <section className="block" aria-labelledby="most-seen">
              <h2 id="most-seen" className="t-label">
                Tes plus vus
              </h2>
              <ol className="seen-list">
                {mostSeen.map((card, i) => (
                  <li key={card.id}>
                    <Link to={`/carte/${card.id}`} className="seen-list-row">
                      <span className="seen-list-rank">{i + 1}</span>
                      <ArtistAvatar
                        genre={card.genre}
                        images={card.images}
                        fallback={card.photo?.url}
                        own={card.ownPhoto}
                      />
                      <span className="seen-list-name">{card.name}</span>
                      <span className="seen-list-count">
                        <b>{card.timesSeen}</b>×
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="block" aria-label="Première et dernière carte">
            <div className="milestones">
              <Milestone title="Première carte" card={first} />
              {last.id !== first.id && <Milestone title="Dernière carte" card={last} />}
            </div>
          </section>
        </>
      )}

      <section className="settings" aria-labelledby="settings-title">
        <h2 id="settings-title" className="settings-title">
          Réglages
        </h2>
        <AccountBlock />
        <AnimationsBlock />
        <InstallBlock />
        <div className="setting">
          <h3 className="setting-title">Confidentialité et crédits</h3>
          <p className="t-body-small">Ce que RapDex garde sur toi, qui le voit, et d'où viennent les infos des artistes.</p>
          <Link to="/confidentialite" className="text-link">
            Lire la page
          </Link>
        </div>
      </section>
    </section>
  )
}

// ---------- Le pass ----------

/**
 * Le haut du profil, façon pass de concert (le billet du logo) : ton pseudo et ton avatar
 * si tu es connecté, ton rang selon tes concerts, et tes trois chiffres clés sous la perforation.
 */
function Pass(props: { auth: AuthState; total: number; concerts: number; best: Rarity | null; since?: string }) {
  const { auth, total, concerts, best, since } = props
  const account = auth.status === 'signed-in' ? auth.account : null
  const { rank, progress, hint } = rankFor(concerts)
  const [avatarFailed, setAvatarFailed] = useState(false)

  return (
    <article className="pass" aria-label={`Pass RapDex de ${account?.name ?? 'toi'} : rang ${rank.name}`}>
      <div className="pass-band">
        <span>Pass RapDex</span>
        <span className="pass-rank-chip">{rank.name}</span>
      </div>

      <div className="pass-id">
        <span className="pass-avatar">
          {account?.avatarUrl && !avatarFailed ? (
            <img src={account.avatarUrl} alt="" onError={() => setAvatarFailed(true)} />
          ) : (
            <TicketMark simple className="pass-mark" />
          )}
        </span>
        <div className="pass-who">
          <p className="pass-name">{account?.name ?? 'Toi'}</p>
          <p className="pass-since">{since ? `Dans la fosse depuis le ${shortDate(since)}` : 'Pas encore de concert'}</p>
        </div>
      </div>

      <div className="pass-progress">
        <div className="pass-track" aria-hidden="true">
          <span style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
        <p>{hint}</p>
      </div>

      <div className="pass-perf" aria-hidden="true" />

      <dl className="pass-stats">
        <div>
          <dt>{total > 1 ? 'Cartes' : 'Carte'}</dt>
          <dd>{total}</dd>
        </div>
        <div>
          <dt>{concerts > 1 ? 'Concerts' : 'Concert'}</dt>
          <dd>{concerts}</dd>
        </div>
        <div style={best ? ({ '--g': `var(--${best})` } as CSSProperties) : undefined}>
          <dt>La plus rare</dt>
          <dd className="pass-best">
            {best ? (
              <>
                <RarityIcon rarity={best} />
                {RARITY_LABELS[best]}
              </>
            ) : (
              '—'
            )}
          </dd>
        </div>
      </dl>
    </article>
  )
}

// ---------- Répartitions ----------

type SplitItem = { key: string; label: string; icon: ReactNode; count: number; color: string }

/** Une barre découpée en parts (une couleur par rareté ou par genre) et sa légende. */
function Split({ title, total, items }: { title: string; total: number; items: SplitItem[] }) {
  const id = `split-${title.replace(/\W+/g, '-').toLowerCase()}`
  return (
    <section className="block" aria-labelledby={id}>
      <h2 id={id} className="t-label">
        {title}
      </h2>
      <div className="panel">
        <div className="split-bar" aria-hidden="true">
          {items
            .filter((i) => i.count > 0)
            .map((i) => (
              <span key={i.key} style={{ flexGrow: i.count, background: i.color }} />
            ))}
        </div>
        <ul className="split-legend">
          {items.map((i) => (
            <li key={i.key} className={i.count === 0 ? 'zero' : undefined} style={{ '--g': i.color } as CSSProperties}>
              {i.icon}
              <span>{i.label}</span>
              <b>{i.count}</b>
              <small>{Math.round((i.count / total) * 100)} %</small>
            </li>
          ))}
        </ul>
      </div>
    </section>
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

// ---------- Réglages ----------

const time = (ms: number) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

/** Compte : sauvegarde et synchro de la collection (rien si les comptes sont désactivés). */
function AccountBlock() {
  const auth = useAuth()
  const sync = useSyncStatus()
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState(false)

  if (auth.status === 'off' || auth.status === 'loading') return null

  if (auth.status === 'signed-out') {
    return (
      <div className="setting">
        <h3 className="setting-title">Sauvegarde</h3>
        <p className="t-body-small">
          Connecte-toi pour sauvegarder ta collection et la retrouver sur tous tes appareils. Sans compte, elle reste
          sur ce téléphone.
        </p>
        <SignIn back="profil" error={auth.error} />
      </div>
    )
  }

  const { account } = auth
  let syncText: string
  if (sync.state === 'syncing') syncText = 'Synchro en cours…'
  else if (sync.state === 'offline') syncText = 'Hors ligne : la synchro reprendra au retour du réseau.'
  else if (sync.state === 'error') syncText = "La dernière synchro n'a pas marché."
  else syncText = sync.lastAt ? `Collection sauvegardée à ${time(sync.lastAt)}` : 'Collection sauvegardée'

  async function confirmDelete() {
    setBusy(true)
    setDeleteError(false)
    try {
      await deleteAccount()
      await forgetSync(account.id)
      dialog.current?.close()
      showToast('Compte supprimé. Tes cartes restent sur ce téléphone.')
    } catch {
      setDeleteError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="setting">
      <h3 className="setting-title">Sauvegarde</h3>
      <p className={`sync-line ${sync.state}`} aria-live="polite">
        <span className="sync-dot" aria-hidden="true" />
        {syncText}
        {sync.state === 'error' && (
          <button type="button" className="text-link" onClick={() => void syncNow()}>
            Réessayer
          </button>
        )}
      </p>
      <p className="t-body-small">
        Connecté
        {account.providers.length > 0 && ` avec ${account.providers.map((p) => PROVIDER_NAMES[p]).join(' et ')}`} en tant que{' '}
        {account.name}.
      </p>
      <PseudoForm key={account.id + account.pseudo} account={account} />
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
        {deleteError && (
          <p className="t-body-small account-error">La suppression n'a pas marché. Réessaie une fois connecté.</p>
        )}
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" onClick={() => dialog.current?.close()} autoFocus>
            Garder
          </button>
          <button type="button" className="btn-danger solid" disabled={busy} onClick={() => void confirmDelete()}>
            Supprimer
          </button>
        </div>
      </dialog>
    </div>
  )
}

/** Le nom que voient tes amis. */
function PseudoForm({ account }: { account: Account }) {
  const [value, setValue] = useState(account.pseudo)
  const [busy, setBusy] = useState(false)
  const changed = value.trim() !== account.pseudo

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!changed || busy) return
    setBusy(true)
    try {
      await savePseudo(value)
      // La base recopie le pseudo dans le profil que voient les amis (my_profile).
      void refreshSocial()
      showToast(value.trim() ? 'Pseudo enregistré.' : 'Pseudo retiré.')
    } catch {
      showToast("Le pseudo n'a pas pu être enregistré. Vérifie ta connexion et réessaie.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="pseudo-form" onSubmit={(e) => void submit(e)}>
      <label htmlFor="pseudo">Ton pseudo, celui que voient tes amis</label>
      <div className="add-row">
        <input
          id="pseudo"
          className="field"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={account.name}
          maxLength={PSEUDO_MAX}
          autoComplete="nickname"
          spellCheck={false}
        />
        <button type="submit" className="btn-ghost" disabled={busy || !changed}>
          {busy ? '…' : 'Enregistrer'}
        </button>
      </div>
    </form>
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
        ? 'Les animations suivent le réglage de ton appareil.'
        : setting === 'on'
          ? 'Les animations sont toujours jouées, même si ton appareil demande de les réduire.'
          : 'Les cartes apparaissent directement, sans animation.'

  return (
    <div className="setting">
      <h3 id="animations-title" className="setting-title">
        Animations
      </h3>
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
    </div>
  )
}

/** Proposer d'installer l'appli sur l'écran d'accueil (rien si elle est déjà installée). */
function InstallBlock() {
  const install = useInstallPrompt()
  if (isInstalled()) return null

  if (install) {
    return (
      <div className="setting">
        <h3 className="setting-title">Sur ton téléphone</h3>
        <p className="t-body-small">
          Installe RapDex sur ton écran d'accueil : elle s'ouvre comme une vraie appli, même sans réseau.
        </p>
        <button type="button" className="btn-primary" onClick={install}>
          Installer RapDex
        </button>
      </div>
    )
  }

  if (isIOS()) {
    return (
      <div className="setting">
        <h3 className="setting-title">Sur ton iPhone</h3>
        <p className="t-body-small">
          Pour installer RapDex : touche <b>Partager</b> en bas de Safari, puis <b>Sur l'écran d'accueil</b>.
        </p>
      </div>
    )
  }

  return null
}
