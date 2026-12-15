import { useSyncExternalStore } from 'react'
import type { Artist } from './artist'
import { getAuthState, subscribeAuth } from './auth'
import { checkArtists } from './eligibility'
import type { Genre } from './genre'
import type { WikiPhoto } from './photo'
import { displayRarity, RARITIES, type Rarity } from './rarity'
import { getSupabase } from './supabase'

/**
 * Amis (voir supabase/schema.sql, partie « Amis »).
 *
 * - Demander quelqu'un en ami : avec son code ami (« RDX-4K9P2Z ») ou son lien d'invitation. Il accepte
 *   ou refuse ; tant qu'il n'a pas accepté, personne ne voit la collection de l'autre.
 * - Seuls tes amis voient tes cartes (jamais tes notes), et tu ne vois que les leurs.
 * - Le fil d'activité, le classement et les concerts en commun sont calculés ici, à partir des cartes
 *   de tous tes amis (une seule requête, rechargée à chaque visite de l'onglet Amis).
 * La dernière réponse est gardée sur le téléphone : l'onglet s'affiche aussi hors ligne.
 */

export type Friend = { id: string; name: string; avatarUrl?: string; since: string }

/** Une carte d'un ami, prête à dessiner. */
export type FriendCard = Artist & {
  ownerId: string
  unlockedAt: string
  timesSeen: number
  lastSeenAt: string
  /** Décès trouvé par le téléphone de ton ami (Wikidata) */
  death?: string
}

export type MyCodes = { friendCode: string; inviteToken: string }

/** Une demande d'ami en attente : reçue (« in ») ou envoyée (« out »). */
export type FriendRequest = { id: string; name: string; avatarUrl?: string; direction: 'in' | 'out'; at: string }

export type SocialState =
  | { status: 'off' }
  | { status: 'signed-out' }
  | { status: 'loading' }
  | {
      status: 'ready'
      codes?: MyCodes
      friends: Friend[]
      cards: FriendCard[]
      requests: FriendRequest[]
      offline?: boolean
    }
  | { status: 'error' }

type Row = {
  user_id: string
  artist_id: string
  name: string
  genre: Genre
  unlocked_at: string
  times_seen: number
  last_seen_at: string
  rarity: Rarity | null
  photo: WikiPhoto | null
  spotify_id: string | null
  death?: string | null
}

let state: SocialState = { status: 'loading' }
let loadedFor: string | null = null
const listeners = new Set<() => void>()

function set(next: SocialState) {
  state = next
  listeners.forEach((l) => l())
}

const cacheKey = (userId: string) => `rapdex-amis-${userId}`

/**
 * Identifiant Spotify de chaque artiste, d'après tes cartes et celles de tes amis. La carte d'un ami
 * sans identifiant (trouvé par son téléphone avant qu'il soit envoyé au serveur) prend celui-ci, pour
 * avoir sa photo Spotify sans recherche par le nom (Spotify limite les appels).
 */
export function knownSpotifyIds(mine: { id: string; spotifyId?: string }[], friends: FriendCard[]) {
  const ids = new Map<string, string>()
  for (const card of [...mine, ...friends]) if (card.spotifyId && !ids.has(card.id)) ids.set(card.id, card.spotifyId)
  return ids
}

function toCard(row: Row): FriendCard {
  return {
    ownerId: row.user_id,
    id: row.artist_id,
    name: row.name,
    genre: row.genre,
    // Éternel si l'artiste est décédé (décès du calcul quotidien, ou trouvé par le téléphone de ton
    // ami), sinon sa rareté figée
    rarity: displayRarity(
      row.artist_id,
      row.rarity && RARITIES.includes(row.rarity) ? row.rarity : undefined,
      row.death ?? undefined,
    ),
    death: row.death ?? undefined,
    photo: row.photo,
    spotifyId: row.spotify_id ?? undefined,
    unlockedAt: row.unlocked_at,
    timesSeen: row.times_seen,
    lastSeenAt: row.last_seen_at,
  }
}

async function client() {
  const supabase = getSupabase()
  if (!supabase) throw new Error('Comptes désactivés')
  return supabase
}

/** Recharge mon code, mes amis et leurs cartes. */
export async function refreshSocial() {
  const auth = getAuthState()
  if (auth.status === 'off') return set({ status: 'off' })
  if (auth.status === 'loading') return set({ status: 'loading' })
  if (auth.status === 'signed-out') {
    loadedFor = null
    return set({ status: 'signed-out' })
  }
  const userId = auth.account.id
  // Changement de compte : on ne montre pas les amis de l'autre.
  if (loadedFor !== userId) {
    loadedFor = userId
    const cached = localStorage.getItem(cacheKey(userId))
    if (cached) {
      try {
        // (requests : absent des réponses gardées avant les demandes d'ami)
        const saved = JSON.parse(cached) as Extract<SocialState, { status: 'ready' }>
        set({ ...saved, requests: saved.requests ?? [], offline: true })
      } catch {
        set({ status: 'loading' })
      }
    } else set({ status: 'loading' })
  }
  try {
    const supabase = await client()
    const [profile, friends, cards, requests] = await Promise.all([
      supabase.rpc('my_profile'),
      supabase.rpc('my_friends'),
      supabase.rpc('friends_cards'),
      supabase.rpc('my_requests'),
    ])
    const error = profile.error ?? friends.error ?? cards.error ?? requests.error
    if (error) throw error
    // Cartes de non-musiciens, d'artistes trop anciens ou absents de Spotify (ajoutées avant la règle,
    // téléphone de l'ami pas encore mis à jour) : on ne les montre pas (voir eligibility.ts). Pas de
    // fiche MusicBrainz ouverte ici (trop lent pour toutes les cartes des amis) : seules les cartes
    // dont on sait déjà qu'elles n'ont rien à faire là sont cachées ; le téléphone de l'ami les retire.
    const rows = cards.data as Row[]
    const verdicts = await checkArtists(
      rows.map((c) => ({ id: c.artist_id, name: c.name })),
      {
        onSpotify: new Set(rows.filter((c) => c.spotify_id).map((c) => c.artist_id)),
        maxLookups: 0,
        checkSize: false,
      },
    )
    if (getAuthState().status !== 'signed-in' || loadedFor !== userId) return
    const code = (profile.data as { friend_code: string; invite_token: string }[])[0]
    const next: Extract<SocialState, { status: 'ready' }> = {
      status: 'ready',
      codes: code && { friendCode: code.friend_code, inviteToken: code.invite_token },
      friends: (friends.data as { user_id: string; name: string; avatar_url: string | null; since: string }[]).map(
        (f) => ({ id: f.user_id, name: f.name, avatarUrl: f.avatar_url ?? undefined, since: f.since }),
      ),
      cards: rows
        .filter((c) => ['ok', 'unchecked'].includes(verdicts.get(c.artist_id) ?? 'ok'))
        .map(toCard),
      requests: (
        requests.data as { user_id: string; name: string; avatar_url: string | null; direction: 'in' | 'out'; created_at: string }[]
      ).map((r) => ({
        id: r.user_id,
        name: r.name,
        avatarUrl: r.avatar_url ?? undefined,
        direction: r.direction,
        at: r.created_at,
      })),
    }
    localStorage.setItem(cacheKey(userId), JSON.stringify(next))
    set(next)
  } catch {
    // Hors ligne ou serveur indisponible : on garde la dernière réponse s'il y en a une.
    if (state.status === 'ready') set({ ...state, offline: true })
    else set({ status: 'error' })
  }
}

export function useSocial(): SocialState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )
}

// Connexion / déconnexion : on recharge (ou on oublie) les amis.
subscribeAuth(() => {
  const auth = getAuthState()
  if (auth.status === 'signed-in' ? loadedFor !== auth.account.id : state.status !== auth.status) void refreshSocial()
})

// Retour sur l'appli (téléphone rallumé, autre appli quittée) : nouvelles demandes, nouvelles cartes.
// Au plus une fois par minute.
let lastRefresh = 0
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || getAuthState().status !== 'signed-in') return
  if (Date.now() - lastRefresh < 60_000) return
  lastRefresh = Date.now()
  void refreshSocial()
})

// ---------- Demandes d'ami ----------

type Named = { id: string; name: string }
export type AddResult =
  | { status: 'sent' | 'pending' | 'accepted' | 'already'; friend: Named }
  | { status: 'unknown'; triesLeft?: number }
  | { status: 'too-many'; waitMinutes?: number }
  | { status: 'self' | 'full' | 'error' }

/**
 * Demander en ami le joueur de ce code ami ou de ce lien d'invitation (le lien entier collé dans la
 * case marche aussi). S'il t'avait déjà demandé en ami, vous devenez amis tout de suite (« accepted »).
 */
export async function addFriend(input: string): Promise<AddResult> {
  const code = /[?&]invite=([A-Z0-9]+)/i.exec(input)?.[1] ?? input
  try {
    const supabase = await client()
    const { data, error } = await supabase.rpc('add_friend', { code })
    if (error) throw error
    const result = data as { status: string; friend?: Named; tries_left?: number; wait_minutes?: number }
    if (['sent', 'pending', 'accepted', 'already'].includes(result.status) && result.friend) {
      void refreshSocial()
      return { status: result.status as 'sent', friend: result.friend }
    }
    if (result.status === 'unknown') return { status: 'unknown', triesLeft: result.tries_left }
    if (result.status === 'too-many') return { status: 'too-many', waitMinutes: result.wait_minutes }
    if (result.status === 'self' || result.status === 'full') return { status: result.status }
    return { status: 'error' }
  } catch {
    return { status: 'error' }
  }
}

/** Retire une demande de la liste tout de suite (le serveur suit). */
function dropRequest(id: string, direction: 'in' | 'out') {
  if (state.status === 'ready') {
    set({ ...state, requests: state.requests.filter((r) => !(r.id === id && r.direction === direction)) })
  }
}

/** Accepter la demande de ce joueur : vous devenez amis (« gone » : il a annulé sa demande). */
export async function acceptRequest(requesterId: string): Promise<'accepted' | 'gone' | 'full'> {
  const supabase = await client()
  const { data, error } = await supabase.rpc('accept_request', { requester: requesterId })
  if (error) throw error
  dropRequest(requesterId, 'in')
  await refreshSocial()
  return (data as { status: 'accepted' | 'gone' | 'full' }).status
}

/** Refuser la demande de ce joueur (il n'est pas prévenu). */
export async function declineRequest(requesterId: string) {
  const supabase = await client()
  const { error } = await supabase.rpc('decline_request', { requester: requesterId })
  if (error) throw error
  dropRequest(requesterId, 'in')
}

/** Annuler une demande envoyée. */
export async function cancelRequest(targetId: string) {
  const supabase = await client()
  const { error } = await supabase.rpc('cancel_request', { target: targetId })
  if (error) throw error
  dropRequest(targetId, 'out')
}

/** Nombre de demandes reçues (pastille de l'onglet Amis). */
export function useIncomingRequests(): number {
  const social = useSocial()
  return social.status === 'ready' ? social.requests.filter((r) => r.direction === 'in').length : 0
}

export async function removeFriend(friendId: string) {
  const supabase = await client()
  const { error } = await supabase.rpc('remove_friend', { friend: friendId })
  if (error) throw error
  if (state.status === 'ready') {
    set({
      ...state,
      friends: state.friends.filter((f) => f.id !== friendId),
      cards: state.cards.filter((c) => c.ownerId !== friendId),
    })
  }
  void refreshSocial()
}

/** Nouveau code ami et nouveau lien : les anciens ne marchent plus. */
export async function resetCodes() {
  const supabase = await client()
  const { data, error } = await supabase.rpc('reset_my_codes')
  if (error) throw error
  const code = (data as { friend_code: string; invite_token: string }[])[0]
  if (state.status === 'ready' && code) {
    set({ ...state, codes: { friendCode: code.friend_code, inviteToken: code.invite_token } })
  }
}

// ---------- Code et lien ----------

/** « 4K9P2Z » → « RDX-4K9P2Z » */
export const formatCode = (code: string) => `RDX-${code}`

/**
 * Lien d'invitation : la page d'accueil de l'appli avec « ?invite=… » (une adresse qui marche même
 * pour quelqu'un qui n'a jamais ouvert RapDex : GitHub Pages ne connaît que la page d'accueil).
 */
export const inviteLink = (token: string) => `${location.origin}${import.meta.env.BASE_URL}?invite=${token}`

const INVITE_KEY = 'rapdex-invitation'

/**
 * Au lancement : une invitation dans l'adresse est gardée (le temps de se connecter si besoin) et
 * l'appli s'ouvre sur l'onglet Amis, qui l'accepte. Appelé avant de créer le routeur (main.tsx).
 */
export function captureInvite() {
  const url = new URL(location.href)
  const token = url.searchParams.get('invite')
  if (!token) return
  if (/^[A-Za-z0-9]{24}$/.test(token)) localStorage.setItem(INVITE_KEY, token)
  history.replaceState(null, '', `${import.meta.env.BASE_URL}amis`)
}

export const pendingInvite = () => localStorage.getItem(INVITE_KEY)
export const clearInvite = () => localStorage.removeItem(INVITE_KEY)

// ---------- Calculs : classement, fil, en commun ----------

/** Points de rareté du classement : une carte rare compte plus qu'une commune. */
export const RARITY_POINTS: Record<Rarity, number> = {
  commune: 1,
  rare: 2,
  epique: 4,
  legendaire: 8,
  icone: 12,
  eternel: 12,
}

export type Score = { cards: number; concerts: number; points: number; best?: Rarity }

export function scoreOf(cards: { rarity: Rarity; timesSeen: number }[]): Score {
  let best: Rarity | undefined
  for (const card of cards) {
    if (!best || RARITIES.indexOf(card.rarity) > RARITIES.indexOf(best)) best = card.rarity
  }
  return {
    cards: cards.length,
    concerts: cards.reduce((sum, c) => sum + c.timesSeen, 0),
    points: cards.reduce((sum, c) => sum + RARITY_POINTS[c.rarity], 0),
    best,
  }
}

export type FeedItem = {
  key: string
  friend: Friend
  card: FriendCard
  /** Nouvelle carte, ou un concert de plus pour une carte qu'il avait déjà. */
  kind: 'new' | 'again'
  at: string
}

/** Les dernières cartes de tes amis (60 derniers jours, 40 au plus), la plus récente d'abord. */
export function feedOf(friends: Friend[], cards: FriendCard[], now = Date.now()): FeedItem[] {
  const byId = new Map(friends.map((f) => [f.id, f]))
  const since = now - 60 * 24 * 3600 * 1000
  const items: FeedItem[] = []
  for (const card of cards) {
    const friend = byId.get(card.ownerId)
    if (!friend) continue
    if (Date.parse(card.unlockedAt) >= since) {
      items.push({ key: `${card.ownerId}-${card.id}-new`, friend, card, kind: 'new', at: card.unlockedAt })
    }
    // Revu en concert (sa dernière fois, si ce n'est pas le jour de la première)
    if (card.timesSeen > 1 && Date.parse(card.lastSeenAt) >= since && card.lastSeenAt.slice(0, 10) !== card.unlockedAt.slice(0, 10)) {
      items.push({ key: `${card.ownerId}-${card.id}-again`, friend, card, kind: 'again', at: card.lastSeenAt })
    }
  }
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40)
}

/** « il y a 3 h », « hier », « il y a 5 j », « 12 nov. » */
export function ago(iso: string, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(iso)) / 60000)
  if (minutes < 1) return "à l'instant"
  if (minutes < 60) return `il y a ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `il y a ${hours} h`
  const days = Math.round(hours / 24)
  if (days === 1) return 'hier'
  if (days < 7) return `il y a ${days} j`
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}
