import { useSyncExternalStore } from 'react'
import type { Artist } from './artist'
import { getAuthState, subscribeAuth } from './auth'
import type { Genre } from './genre'
import type { WikiPhoto } from './photo'
import { displayRarity, RARITIES, type Rarity } from './rarity'
import { getSupabase } from './supabase'

/**
 * Amis (voir supabase/schema.sql, partie « Amis »).
 *
 * - Ajouter un ami : avec son code ami (« RDX-4K9P2Z ») ou son lien d'invitation. Partager son code ou
 *   son lien vaut accord : il n'y a pas de demande à accepter.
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
}

export type MyCodes = { friendCode: string; inviteToken: string }

export type SocialState =
  | { status: 'off' }
  | { status: 'signed-out' }
  | { status: 'loading' }
  | { status: 'ready'; codes?: MyCodes; friends: Friend[]; cards: FriendCard[]; offline?: boolean }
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
}

let state: SocialState = { status: 'loading' }
let loadedFor: string | null = null
const listeners = new Set<() => void>()

function set(next: SocialState) {
  state = next
  listeners.forEach((l) => l())
}

const cacheKey = (userId: string) => `rapdex-amis-${userId}`

function toCard(row: Row): FriendCard {
  return {
    ownerId: row.user_id,
    id: row.artist_id,
    name: row.name,
    genre: row.genre,
    // Éternel si l'artiste est décédé (décès connus du calcul quotidien), sinon sa rareté figée
    rarity: displayRarity(row.artist_id, row.rarity && RARITIES.includes(row.rarity) ? row.rarity : undefined),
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
        set({ ...(JSON.parse(cached) as Extract<SocialState, { status: 'ready' }>), offline: true })
      } catch {
        set({ status: 'loading' })
      }
    } else set({ status: 'loading' })
  }
  try {
    const supabase = await client()
    const [profile, friends, cards] = await Promise.all([
      supabase.rpc('my_profile'),
      supabase.rpc('my_friends'),
      supabase.rpc('friends_cards'),
    ])
    if (profile.error || friends.error || cards.error) throw profile.error ?? friends.error ?? cards.error
    if (getAuthState().status !== 'signed-in' || loadedFor !== userId) return
    const code = (profile.data as { friend_code: string; invite_token: string }[])[0]
    const next: Extract<SocialState, { status: 'ready' }> = {
      status: 'ready',
      codes: code && { friendCode: code.friend_code, inviteToken: code.invite_token },
      friends: (friends.data as { user_id: string; name: string; avatar_url: string | null; since: string }[]).map(
        (f) => ({ id: f.user_id, name: f.name, avatarUrl: f.avatar_url ?? undefined, since: f.since }),
      ),
      cards: (cards.data as Row[]).map(toCard),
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

// ---------- Ajouter, retirer ----------

export type AddResult =
  | { status: 'ok' | 'already'; friend: { id: string; name: string } }
  | { status: 'self' | 'unknown' | 'too-many' | 'full' | 'error' }

/** Devenir ami avec le joueur de ce code ami ou de ce lien d'invitation. */
export async function addFriend(code: string): Promise<AddResult> {
  try {
    const supabase = await client()
    const { data, error } = await supabase.rpc('add_friend', { code })
    if (error) throw error
    const result = data as { status: AddResult['status']; friend?: { id: string; name: string } }
    if ((result.status === 'ok' || result.status === 'already') && result.friend) {
      if (result.status === 'ok') void refreshSocial()
      return { status: result.status, friend: result.friend }
    }
    return { status: result.status === 'ok' || result.status === 'already' ? 'error' : result.status }
  } catch {
    return { status: 'error' }
  }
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
