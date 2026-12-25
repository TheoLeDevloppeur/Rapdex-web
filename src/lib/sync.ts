import { useSyncExternalStore } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAuthState, subscribeAuth } from './auth'
import { refreshOwnArtists } from './artists'
import { mergeConcerts, type Concert } from './concerts'
import { db, onLocalChange, type StoredCard } from './db'
import { getSupabase } from './supabase'
import { showToast } from './toast'

/**
 * Synchro de la collection avec le compte (table « cards », voir supabase/schema.sql).
 *
 * Le téléphone reste la référence : l'appli lit toujours Dexie, la synchro tourne à côté.
 * 1. Récupérer : les cartes arrivées sur le serveur depuis la dernière fois (autres téléphones).
 *    Pour une même carte, la modification la plus récente gagne (updatedAt).
 * 2. Envoyer : les cartes modifiées sur ce téléphone (dirty = 1).
 * Première synchro d'un compte sur ce téléphone : les cartes présentes des deux côtés sont fusionnées
 * sans rien perdre (date d'obtention la plus ancienne, les concerts des deux carnets…).
 *
 * Autre compte sur le même téléphone : les cartes du premier sont mises de côté (claimCards), jamais mélangées.
 *
 * Quand : à la connexion, au lancement, au retour du réseau, et 1,5 s après chaque modification.
 * Le nom, la photo et la rareté sont ceux de l'artiste : ils ne passent pas par là (voir artists.ts).
 * Ta photo du concert (ownPhoto) reste sur le téléphone : elle n'est pas envoyée.
 */

export type SyncStatus =
  | { state: 'idle'; lastAt?: number }
  | { state: 'syncing'; lastAt?: number }
  | { state: 'offline'; lastAt?: number }
  | { state: 'error'; lastAt?: number }

let status: SyncStatus = { state: 'idle' }
const listeners = new Set<() => void>()

function setStatus(next: SyncStatus) {
  status = next
  listeners.forEach((l) => l())
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => status,
  )
}

// ---------- Ligne du serveur ↔ carte du téléphone ----------

type Row = {
  user_id: string
  artist_id: string
  unlocked_at: string
  last_seen_at: string
  concerts: Concert[]
  updated_at: string
  deleted_at: string | null
}
type ServerRow = Omit<Row, 'user_id'> & { synced_at: string }

const COLUMNS = 'artist_id, unlocked_at, last_seen_at, concerts, updated_at, deleted_at, synced_at'

/** Les dates du serveur (« 2026-12-20T21:30:00+00:00 ») au format du téléphone (« …T21:30:00.000Z »). */
const iso = (value: string) => new Date(value).toISOString()

const toRow = (card: StoredCard, userId: string): Row => ({
  user_id: userId,
  artist_id: card.id,
  unlocked_at: card.unlockedAt,
  last_seen_at: card.lastSeenAt,
  concerts: card.concerts,
  updated_at: card.updatedAt,
  deleted_at: card.deletedAt ?? null,
})

/** La carte venue du serveur, en gardant ce qui ne quitte pas le téléphone (ta photo du concert). */
const fromRow = (row: ServerRow, local: StoredCard | undefined): StoredCard => ({
  id: row.artist_id,
  unlockedAt: iso(row.unlocked_at),
  lastSeenAt: iso(row.last_seen_at),
  concerts: row.concerts,
  ownPhoto: local?.ownPhoto,
  updatedAt: iso(row.updated_at),
  deletedAt: row.deleted_at ? iso(row.deleted_at) : undefined,
  dirty: 0,
})

const earliest = (a: string, b: string) => (a < b ? a : b)
const latest = (a: string, b: string) => (a > b ? a : b)

/**
 * Première synchro sur ce téléphone : la même carte existe des deux côtés (cartes ajoutées avant
 * d'avoir un compte, ou sur deux téléphones). On garde le meilleur des deux, sans rien perdre.
 */
function merge(local: StoredCard, remote: StoredCard): StoredCard {
  const now = new Date().toISOString()
  // Retirée d'un côté seulement : on garde la carte (mieux vaut une carte en trop qu'une carte perdue).
  if (!!local.deletedAt !== !!remote.deletedAt) {
    const alive = local.deletedAt ? { ...remote, ownPhoto: local.ownPhoto } : local
    return { ...alive, updatedAt: now, dirty: 1 }
  }
  return {
    ...local,
    unlockedAt: earliest(local.unlockedAt, remote.unlockedAt),
    lastSeenAt: latest(local.lastSeenAt, remote.lastSeenAt),
    concerts: mergeConcerts(local.concerts, remote.concerts),
    updatedAt: now,
    dirty: 1,
  }
}

// ---------- Récupérer et envoyer ----------

const PAGE = 500
/** Marge de sécurité : on relit la dernière minute (une écriture peut arriver avec un léger retard). */
const OVERLAP_MS = 60_000

const CURSOR = 'rapdex-sync-'
const cursorKey = (userId: string) => `${CURSOR}${userId}`

/** Le compte connecté en ce moment (il peut changer pendant une synchro). */
function accountId() {
  const auth = getAuthState()
  return auth.status === 'signed-in' ? auth.account.id : null
}

/**
 * Les cartes du téléphone deviennent celles de ce compte.
 * - Elles n'étaient à aucun compte (jamais connecté, ou compte supprimé) : toutes sont à envoyer.
 * - Elles étaient à un autre compte : mises de côté, et celles de ce compte reviennent.
 */
async function claimCards(userId: string) {
  const synced = localStorage.getItem(cursorKey(userId)) !== null
  // Téléphone d'avant la version 7 : le compte des cartes se devine à la synchro déjà faite.
  const others = Object.keys(localStorage).filter((key) => key.startsWith(CURSOR) && key !== cursorKey(userId))
  let setAside = 0
  await db.transaction('rw', db.cards, db.accounts, async () => {
    const accounts = await db.accounts.toArray()
    const guessed = accounts.length === 0 && !synced ? others[0]?.slice(CURSOR.length) : undefined
    const owner = accounts.find((a) => a.current)?.id ?? guessed
    if (owner === userId) return
    const saved = accounts.find((a) => a.id === userId)?.cards
    if (owner) {
      const cards = await db.cards.toArray()
      setAside = cards.filter((c) => !c.deletedAt).length
      await db.accounts.put({ id: owner, current: false, cards })
      await db.cards.clear()
      // Rien de côté pour ce compte : tout relire sur le serveur.
      if (!saved) localStorage.removeItem(cursorKey(userId))
    } else if (accounts.length > 0 || others.length === 0) {
      await db.cards.filter((c) => !c.deletedAt).modify({ dirty: 1 })
    }
    if (saved) {
      const here = new Set(await db.cards.toCollection().primaryKeys())
      await db.cards.bulkPut(saved.filter((c) => !here.has(c.id)))
    }
    await db.accounts.put({ id: userId, current: true, cards: [] })
  })
  if (setAside > 0) showToast("Voici la collection de ce compte. L'autre reviendra quand tu t'y reconnecteras.", undefined, 8000)
}

async function pull(client: SupabaseClient, userId: string) {
  const cursor = localStorage.getItem(cursorKey(userId))
  const first = cursor === null
  let maxSynced: string | null = null

  for (let offset = 0; ; offset += PAGE) {
    let query = client
      .from('cards')
      .select(COLUMNS)
      .order('synced_at')
      .order('artist_id')
      .range(offset, offset + PAGE - 1)
    if (cursor) query = query.gt('synced_at', cursor)
    const { data, error } = await query
    if (error) throw error
    // Déconnecté ou autre compte entre-temps : cette réponse n'est plus pour les cartes affichées.
    if (accountId() !== userId) return
    const rows = data as ServerRow[]

    await db.transaction('rw', db.cards, async () => {
      for (const row of rows) {
        const local = await db.cards.get(row.artist_id)
        const remote = fromRow(row, local)
        if (!local) {
          await db.cards.put(remote)
        } else if (first && local.dirty) {
          await db.cards.put(merge(local, remote))
        } else if (remote.updatedAt >= local.updatedAt) {
          await db.cards.put(remote)
        }
        // Sinon la version du téléphone est plus récente : elle partira à l'envoi.
      }
    })

    for (const row of rows) if (!maxSynced || row.synced_at > maxSynced) maxSynced = row.synced_at
    if (rows.length < PAGE) break
  }

  if (maxSynced) {
    localStorage.setItem(cursorKey(userId), new Date(Date.parse(maxSynced) - OVERLAP_MS).toISOString())
  } else if (first) {
    // Compte vide : la prochaine fois, on ne relit que les nouveautés.
    localStorage.setItem(cursorKey(userId), new Date(0).toISOString())
  }
  // Nom, photo et rareté des cartes venues d'un autre téléphone.
  void refreshOwnArtists().catch(() => {})
}

async function push(client: SupabaseClient, userId: string) {
  const dirty = await db.cards.where('dirty').equals(1).toArray()
  for (let i = 0; i < dirty.length && accountId() === userId; i += PAGE) {
    const batch = dirty.slice(i, i + PAGE)
    // Le serveur ignore une version plus ancienne que la sienne (voir supabase/schema.sql).
    const { error } = await client
      .from('cards')
      .upsert(batch.map((card) => toRow(card, userId)), { onConflict: 'user_id,artist_id' })
    if (error) throw error
    // Envoyées : plus à envoyer, sauf si elles ont encore changé pendant l'envoi.
    await db.transaction('rw', db.cards, async () => {
      for (const sent of batch) {
        const current = await db.cards.get(sent.id)
        if (current && current.updatedAt === sent.updatedAt) await db.cards.update(sent.id, { dirty: 0 })
      }
    })
  }
}

// ---------- Quand synchroniser ----------

let running = false
let again = false
let timer: ReturnType<typeof setTimeout> | undefined

/** Synchronise maintenant (si connecté et en ligne). Une seule synchro à la fois. */
export async function syncNow() {
  const supabase = getSupabase()
  if (!accountId() || !supabase) return
  if (!navigator.onLine) return setStatus({ state: 'offline', lastAt: status.lastAt })
  if (running) {
    again = true
    return
  }
  running = true
  setStatus({ state: 'syncing', lastAt: status.lastAt })
  try {
    const client = await supabase
    do {
      again = false
      // Relu à chaque tour : le compte a pu changer pendant le précédent.
      const userId = accountId()
      if (!userId) break
      await claimCards(userId)
      await pull(client, userId)
      await push(client, userId)
    } while (again)
    setStatus(accountId() ? { state: 'idle', lastAt: Date.now() } : { state: 'idle' })
  } catch (err) {
    console.warn('Synchro :', err)
    if (!accountId()) setStatus({ state: 'idle' })
    else setStatus({ state: navigator.onLine ? 'error' : 'offline', lastAt: status.lastAt })
  } finally {
    running = false
  }
}

function scheduleSync() {
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), 1500)
}

/** Démarre la synchro automatique. Appelé une fois au lancement (main.tsx). */
export function startSync() {
  let userId: string | null = null
  subscribeAuth(() => {
    const auth = getAuthState()
    const id = auth.status === 'signed-in' ? auth.account.id : null
    if (id === userId) return
    userId = id
    if (id) void syncNow()
    else setStatus({ state: 'idle' })
  })
  onLocalChange(scheduleSync)
  window.addEventListener('online', () => void syncNow())
}

/** Compte supprimé : les cartes du téléphone ne sont plus à personne, le prochain compte les sauvegardera toutes. */
export async function forgetSync(userId: string) {
  localStorage.removeItem(cursorKey(userId))
  await db.transaction('rw', db.cards, db.accounts, async () => {
    await db.accounts.delete(userId)
    await db.cards.filter((c) => !!c.deletedAt).delete()
  })
}
