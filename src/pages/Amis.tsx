import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Logo } from '../components/Logo'
import { PrivacyLink } from '../components/PrivacyLink'
import { RarityIcon } from '../components/RarityBadge'
import { signInWithDiscord, useAuth } from '../lib/auth'
import { RARITY_LABELS } from '../lib/rarity'
import {
  acceptRequest,
  addFriend,
  ago,
  cancelRequest,
  clearInvite,
  declineRequest,
  formatCode,
  inviteLink,
  keepInvite,
  pendingInvite,
  refreshSocial,
  resetCodes,
  scoreOf,
  useSocial,
  type AddResult,
  type Friend,
  type FriendCard,
  type FriendRequest,
  type MyCodes,
  type Score,
} from '../lib/social'
import { showToast } from '../lib/toast'
import { useCards } from '../lib/useCards'
import './Amis.css'
import './Profil.css'

/** Photo Discord ronde, sinon l'initiale du pseudo. */
export function FriendAvatar({ name, url, size = 44 }: { name: string; url?: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="friend-avatar" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {url && !failed ? (
        <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      ) : (
        name.trim().charAt(0).toUpperCase() || '?'
      )}
    </span>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

const ADD_MESSAGES: Record<Exclude<AddResult['status'], 'sent' | 'pending' | 'accepted' | 'already'>, string> = {
  self: "C'est ton propre code.",
  unknown: 'Aucun joueur avec ce code. Vérifie les lettres.',
  'too-many': "Trop de codes faux d'affilée. Réessaie dans quelques minutes.",
  full: "Tu as atteint le nombre maximum d'amis ou de demandes en attente.",
  error: "Ça n'a pas marché. Vérifie ta connexion et réessaie.",
}

/** Le message après une demande d'ami (code tapé ou lien d'invitation). */
function addMessage(result: AddResult): string {
  switch (result.status) {
    case 'sent':
      return `Demande envoyée à ${result.friend.name}. Vous verrez vos collections quand la demande sera acceptée.`
    case 'pending':
      return `Ta demande à ${result.friend.name} est déjà envoyée.`
    case 'accepted':
      return `Vous êtes amis, ${result.friend.name} et toi.`
    case 'already':
      return `${result.friend.name} est déjà dans tes amis.`
    case 'unknown':
      // Prévenir avant le blocage
      if (result.triesLeft === 0) return `${ADD_MESSAGES.unknown} C'était ton dernier essai : pause de 15 minutes.`
      return result.triesLeft !== undefined && result.triesLeft <= 5
        ? `${ADD_MESSAGES.unknown} Encore ${plural(result.triesLeft, 'essai', 'essais')} avant une pause de 15 minutes.`
        : ADD_MESSAGES.unknown
    case 'too-many':
      return result.waitMinutes
        ? `Trop de codes faux d'affilée. Réessaie dans ${plural(result.waitMinutes, 'minute', 'minutes')}.`
        : ADD_MESSAGES['too-many']
    default:
      return ADD_MESSAGES[result.status]
  }
}

type Tab = 'classement' | 'amis'

/**
 * Onglet Amis : classement entre amis (podium), liste d'amis et ajout d'un ami
 * (code ami ou lien d'invitation). Demande un compte Discord.
 */
export function Amis() {
  const auth = useAuth()
  const social = useSocial()
  const [tab, setTab] = useState<Tab | null>(null)

  // À chaque visite : nouvelles cartes des amis, nouveaux amis.
  useEffect(() => {
    void refreshSocial()
  }, [auth.status])

  // Invitation reçue par lien : acceptée dès que le compte est prêt.
  const ready = social.status === 'ready' && !social.offline
  useEffect(() => {
    const token = pendingInvite()
    if (!ready || !token) return
    clearInvite()
    void addFriend(token).then((result) => {
      // Réseau coupé pendant l'envoi : l'invitation est gardée, elle repartira à la prochaine visite.
      if (result.status === 'error') keepInvite(token)
      showToast(result.status === 'unknown' ? "Ce lien d'invitation ne marche plus." : addMessage(result))
    })
  }, [ready])

  return (
    <section className="screen amis" aria-busy={social.status === 'loading'}>
      <header className="col-head">
        <Logo />
        <h1 className="counter">Amis</h1>
        {social.status === 'ready' && social.friends.length > 0 && (
          <p className="col-stats">{plural(social.friends.length, 'ami', 'amis')}</p>
        )}
      </header>

      {auth.status === 'off' && <p className="t-body">Les amis ne sont pas disponibles sur cette version de RapDex.</p>}

      {auth.status === 'signed-out' && <SignedOut error={auth.error} />}

      {social.status === 'error' && (
        <div className="setting">
          <p className="t-body-small">Impossible de charger tes amis. Vérifie ta connexion.</p>
          <button type="button" className="btn-ghost" onClick={() => void refreshSocial()}>
            Réessayer
          </button>
        </div>
      )}

      {social.status === 'ready' && auth.status === 'signed-in' && (
        <>
          {social.offline && <p className="amis-offline">Hors ligne : tes amis tels qu'à ta dernière visite.</p>}
          <IncomingRequests requests={social.requests.filter((r) => r.direction === 'in')} offline={social.offline} />
          {social.friends.length === 0 ? (
            <>
              <div className="amis-empty">
                <h2>
                  Tes amis, <span>leurs cartes.</span>
                </h2>
                <p className="t-body-small">
                  Demande tes amis en ami avec leur code ou ton lien. Une fois la demande acceptée, vous voyez vos
                  cartes, vos concerts en commun, et qui a la plus belle collection.
                </p>
              </div>
              <SentRequests requests={social.requests.filter((r) => r.direction === 'out')} />
              <AddFriend codes={social.codes} />
            </>
          ) : (
            <Tabs
              tab={tab ?? 'classement'}
              setTab={setTab}
              friends={social.friends}
              cards={social.cards}
              sent={social.requests.filter((r) => r.direction === 'out')}
              codes={social.codes}
              me={auth.account}
            />
          )}
        </>
      )}
    </section>
  )
}

function SignedOut({ error }: { error?: string }) {
  const [busy, setBusy] = useState(false)
  const invited = pendingInvite() !== null
  return (
    <div className="setting">
      <h3 className="setting-title">{invited ? 'Invitation reçue' : 'Joue avec tes amis'}</h3>
      <p className="t-body-small">
        {invited
          ? "Tu as reçu un lien d'invitation. Connecte-toi avec Discord pour envoyer ta demande d'ami."
          : 'Connecte-toi avec Discord pour ajouter tes amis, voir leurs cartes, vos concerts en commun et le classement.'}
      </p>
      {error && <p className="t-body-small account-error">La connexion n'a pas marché : {error}</p>}
      <button
        type="button"
        className="btn-discord"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void signInWithDiscord('amis').finally(() => setBusy(false))
        }}
      >
        Se connecter avec Discord
      </button>
      <PrivacyLink />
    </div>
  )
}

function Tabs(props: {
  tab: Tab
  setTab: (tab: Tab) => void
  friends: Friend[]
  cards: FriendCard[]
  sent: FriendRequest[]
  codes?: MyCodes
  me: { id: string; name: string; avatarUrl?: string }
}) {
  const { tab, setTab } = props
  const choices: { value: Tab; label: string }[] = [
    { value: 'classement', label: 'Classement' },
    { value: 'amis', label: `Amis · ${props.friends.length}` },
  ]
  return (
    <>
      <div className="segmented amis-tabs" role="radiogroup" aria-label="Affichage">
        {choices.map(({ value, label }) => (
          <label key={value} className="segment">
            <input type="radio" name="amis-tab" value={value} checked={tab === value} onChange={() => setTab(value)} />
            {label}
          </label>
        ))}
      </div>
      {tab === 'classement' && <Ranking friends={props.friends} cards={props.cards} me={props.me} />}
      {tab === 'amis' && (
        <>
          <FriendList friends={props.friends} cards={props.cards} />
          <SentRequests requests={props.sent} />
          <AddFriend codes={props.codes} />
        </>
      )}
    </>
  )
}

// ---------- Demandes d'ami ----------

/** Demandes reçues : accepter (vous devenez amis) ou refuser (l'autre n'est pas prévenu). */
function IncomingRequests({ requests, offline }: { requests: FriendRequest[]; offline?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null)
  if (requests.length === 0) return null

  async function answer(request: FriendRequest, accept: boolean) {
    setBusy(request.id)
    try {
      if (accept) {
        const status = await acceptRequest(request.id)
        if (status === 'accepted') showToast(`Vous êtes amis, ${request.name} et toi.`)
        else if (status === 'gone') showToast(`${request.name} a annulé sa demande.`)
        else showToast(ADD_MESSAGES.full)
      } else {
        await declineRequest(request.id)
        showToast(`Demande de ${request.name} refusée.`)
      }
    } catch {
      showToast(ADD_MESSAGES.error)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="requests incoming" aria-labelledby="requests-title">
      <h2 id="requests-title" className="setting-title">
        {requests.length > 1 ? `${requests.length} demandes d'ami` : "Demande d'ami"}
      </h2>
      <ul className="friend-list">
        {requests.map((request) => (
          <li key={request.id} className="request">
            <FriendAvatar name={request.name} url={request.avatarUrl} />
            <span className="friend-text">
              <b>{request.name}</b>
              <small>Demande d'ami · {ago(request.at)}</small>
            </span>
            <span className="request-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={busy !== null || offline}
                onClick={() => void answer(request, true)}
              >
                Accepter
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy !== null || offline}
                onClick={() => void answer(request, false)}
                aria-label={`Refuser la demande de ${request.name}`}
              >
                Refuser
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Demandes envoyées, en attente : on peut les annuler. */
function SentRequests({ requests }: { requests: FriendRequest[] }) {
  if (requests.length === 0) return null
  return (
    <section className="requests" aria-labelledby="sent-title">
      <h2 id="sent-title" className="setting-title">
        Demandes envoyées
      </h2>
      <ul className="friend-list">
        {requests.map((request) => (
          <li key={request.id} className="request">
            <FriendAvatar name={request.name} url={request.avatarUrl} />
            <span className="friend-text">
              <b>{request.name}</b>
              <small>En attente · {ago(request.at)}</small>
            </span>
            <button
              type="button"
              className="text-link"
              onClick={() =>
                void cancelRequest(request.id).then(
                  () => showToast(`Demande à ${request.name} annulée.`),
                  () => showToast(ADD_MESSAGES.error),
                )
              }
              aria-label={`Annuler la demande à ${request.name}`}
            >
              Annuler
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ---------- Classement ----------

type Metric = 'cards' | 'concerts' | 'points'
const METRICS: { value: Metric; label: string; unit: (n: number) => string }[] = [
  { value: 'cards', label: 'Cartes', unit: (n) => (n > 1 ? 'cartes' : 'carte') },
  { value: 'concerts', label: 'Concerts', unit: (n) => (n > 1 ? 'concerts' : 'concert') },
  { value: 'points', label: 'Points', unit: (n) => (n > 1 ? 'pts' : 'pt') },
]

function Ranking({
  friends,
  cards,
  me,
}: {
  friends: Friend[]
  cards: FriendCard[]
  me: { id: string; name: string; avatarUrl?: string }
}) {
  const mine = useCards()
  const [metric, setMetric] = useState<Metric>('cards')
  const rows: Row[] = [
    { id: me.id, name: me.name, avatarUrl: me.avatarUrl, score: scoreOf(mine ?? []), isMe: true },
    ...friends.map((f) => ({ ...f, score: scoreOf(cards.filter((c) => c.ownerId === f.id)) })),
  ]
  rows.sort((a, b) => b.score[metric] - a.score[metric] || b.score.points - a.score.points)
  const unit = METRICS.find((m) => m.value === metric)!.unit
  const podium = rows.slice(0, 3)
  const rest = rows.slice(3)

  /** La ligne d'un joueur : un lien vers son profil, sauf pour toi. */
  const linkTo = (row: Row, className: string, content: ReactNode) =>
    row.isMe ? (
      <div className={className}>{content}</div>
    ) : (
      <Link to={`/amis/${row.id}`} className={className} aria-label={`${row.name}, voir sa collection`}>
        {content}
      </Link>
    )

  return (
    <>
      <div className="segmented" role="radiogroup" aria-label="Classer par">
        {METRICS.map(({ value, label }) => (
          <label key={value} className="segment">
            <input
              type="radio"
              name="metric"
              value={value}
              checked={metric === value}
              onChange={() => setMetric(value)}
            />
            {label}
          </label>
        ))}
      </div>
      {metric === 'points' && (
        <p className="amis-hint">Commune 1 pt · Rare 2 · Épique 4 · Légendaire 8 · Icône et Éternel 12</p>
      )}
      {/* Podium : 2e, 1er, 3e (l'ordre de lecture reste 1, 2, 3) */}
      <ol className={`podium podium-${podium.length}`}>
        {podium
          .map((row, i) =>
            linkTo(
              row,
              `podium-step place-${i + 1}${row.isMe ? ' me' : ''}`,
              <>
                {i === 0 && (
                  <svg className="podium-crown" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" />
                  </svg>
                )}
                <span className="podium-avatar">
                  <FriendAvatar name={row.name} url={row.avatarUrl} size={i === 0 ? 76 : 60} />
                </span>
                <span className="podium-name">{row.isMe ? 'Toi' : row.name}</span>
                <span className="podium-value">
                  <b>{row.score[metric]}</b> {unit(row.score[metric])}
                </span>
                <span className="podium-block" aria-hidden="true">
                  {i + 1}
                </span>
              </>,
            ),
          )
          .map((step, i) => (
            <li key={podium[i].id} style={{ order: i === 0 ? 2 : i === 1 ? 1 : 3 }}>
              {step}
            </li>
          ))}
      </ol>

      {rest.length > 0 && (
        <ol className="ranking" start={4}>
          {rest.map((row, i) => (
            <li key={row.id} className={row.isMe ? 'me' : undefined}>
              {linkTo(
                row,
                'ranking-row',
                <>
                  <span className="rank">{i + 4}</span>
                  <FriendAvatar name={row.name} url={row.avatarUrl} size={40} />
                  <span className="ranking-name">
                    {row.isMe ? 'Toi' : row.name}
                    <BestRarity score={row.score} />
                  </span>
                  <span className="ranking-value">
                    <b>{row.score[metric]}</b> {unit(row.score[metric])}
                  </span>
                </>,
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  )
}

type Row = { id: string; name: string; avatarUrl?: string; score: Score; isMe?: boolean }

/** Sa carte la plus rare, dans la couleur de sa rareté. */
function BestRarity({ score }: { score: Score }) {
  if (!score.best) return null
  return (
    <small className="best-rarity" style={{ color: `var(--${score.best})` }}>
      <RarityIcon rarity={score.best} />
      {RARITY_LABELS[score.best]}
    </small>
  )
}

// ---------- Liste d'amis ----------

function FriendList({ friends, cards }: { friends: Friend[]; cards: FriendCard[] }) {
  const mine = useCards()
  const mineIds = new Set((mine ?? []).map((c) => c.id))
  return (
    <ul className="friend-list">
      {friends.map((friend) => {
        const theirs = cards.filter((c) => c.ownerId === friend.id)
        const common = theirs.filter((c) => mineIds.has(c.id)).length
        const score = scoreOf(theirs)
        return (
          <li key={friend.id}>
            <Link
              to={`/amis/${friend.id}`}
              className="friend-row"
              style={score.best ? { ['--g' as string]: `var(--${score.best})` } : undefined}
            >
              <span className="friend-ring">
                <FriendAvatar name={friend.name} url={friend.avatarUrl} size={48} />
              </span>
              <span className="friend-text">
                <b>{friend.name}</b>
                <BestRarity score={score} />
              </span>
              <span className="friend-figures">
                <span>
                  <b>{theirs.length}</b> {theirs.length > 1 ? 'cartes' : 'carte'}
                </span>
                <span className={common > 0 ? 'common' : undefined}>
                  <b>{common}</b> en commun
                </span>
              </span>
              <svg className="chevron" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

// ---------- Ajouter un ami ----------

function AddFriend({ codes }: { codes?: MyCodes }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!code.trim() || busy) return
    setBusy(true)
    setMessage(null)
    const result = await addFriend(code)
    setBusy(false)
    if (result.status === 'sent' || result.status === 'accepted') {
      setCode('')
      showToast(addMessage(result))
    } else {
      if (result.status === 'pending' || result.status === 'already') setCode('')
      setMessage(addMessage(result))
    }
  }

  async function share() {
    if (!codes) return
    const url = inviteLink(codes.inviteToken)
    const text = `Ajoute-moi en ami sur RapDex (code ${formatCode(codes.friendCode)}).`
    if (navigator.share) {
      try {
        await navigator.share({ title: 'RapDex', text, url })
        return
      } catch (error) {
        if ((error as Error).name === 'AbortError') return
      }
    }
    await navigator.clipboard.writeText(url).then(
      () => showToast("Lien d'invitation copié."),
      () => showToast('Impossible de copier le lien.'),
    )
  }

  async function reset() {
    try {
      await resetCodes()
      showToast('Nouveau code et nouveau lien. Les anciens ne marchent plus.')
    } catch {
      showToast("Ça n'a pas marché. Réessaie.")
    }
  }

  return (
    <>
      {/* Le code ami, en ticket (comme le pass du Profil) */}
      <div className="pass code-ticket">
        <div className="pass-band">
          <span>Ton code ami</span>
          <span className="pass-rank-chip">Invitation</span>
        </div>
        {codes ? (
          <button
            type="button"
            className="friend-code"
            onClick={() =>
              void navigator.clipboard.writeText(formatCode(codes.friendCode)).then(
                () => showToast('Code copié.'),
                () => showToast('Impossible de copier le code.'),
              )
            }
            aria-label={`Ton code ami : ${formatCode(codes.friendCode).split('').join(' ')}. Toucher pour copier.`}
          >
            {formatCode(codes.friendCode)}
            <small>Toucher pour copier</small>
          </button>
        ) : (
          <p className="t-body-small code-wait">Ton code arrive dès que tu es en ligne.</p>
        )}
        <div className="pass-perf" aria-hidden="true" />
        <div className="code-actions">
          {codes && (
            <>
              <button type="button" className="btn-primary" onClick={() => void share()}>
                Partager mon lien d'invitation
              </button>
              <button type="button" className="text-link" onClick={() => void reset()}>
                Changer mon code et mon lien
              </button>
            </>
          )}
        </div>
      </div>

      <div className="setting add-friend">
        <form className="add-form" onSubmit={(e) => void submit(e)}>
          <label htmlFor="friend-code-input" className="setting-title">
            Ajouter un ami
          </label>
          <div className="add-row">
            <input
              id="friend-code-input"
              className="field"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase())
                setMessage(null)
              }}
              placeholder="RDX-XXXXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={200}
              aria-describedby={message ? 'add-message' : undefined}
            />
            <button type="submit" className="btn-ghost" disabled={busy || !code.trim()}>
              {busy ? '…' : 'Ajouter'}
            </button>
          </div>
          {message && (
            <p id="add-message" className="add-message" role="alert">
              {message}
            </p>
          )}
        </form>
      </div>
    </>
  )
}
