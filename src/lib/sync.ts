import { useSyncExternalStore } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getAuthState, subscribeAuth } from './auth'
import { db, fillMissingPhotos, onLocalChange, type StoredCard } from './db'
import type { Genre } from './genre'
import type { WikiPhoto } from './photo'
import type { Rarity } from './rarity'
import { getSupabase } from './supabase'

/**
 * Synchro de la collection avec le compte (table « cards », voir supabase/schema.sql).
 *
 * Le téléphone reste la référence : l'appli lit toujours Dexie, la synchro tourne à côté.
 * 1. Récupérer : les cartes arrivées sur le serveur depuis la dernière fois (autres téléphones).
 *    Pour une même carte, la modification la plus récente gagne (updatedAt).
 * 2. Envoyer : les cartes modifiées sur ce téléphone (dirty = 1).
 * Première synchro d'un compte sur ce téléphone : les cartes présentes des deux côtés sont fusionnées
 * sans rien perdre (date d'obtention la plus ancienne, nombre de concerts le plus grand…).
 *
 * Quand : à la connexion, au lancement, au retour du réseau, et 1,5 s après chaque modification.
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
  name: string
  genre: Genre
  unlocked_at: string
  times_seen: number
  last_seen_at: string
  rarity: Rarity | null
  rarity_frozen_at: string | null
  photo: WikiPhoto | null
  spotify_id: string | null
  note: string | null
  updated_at: string
  deleted_at: string | null
  /** Décès trouvé sur Wikidata (« 2025-05-17 ») ; null = pas connu (le serveur garde l'ancien) */
  death: string | null
}

/** Une vraie date de décès (null = vérifié vivant, undefined = pas encore vérifié). */
const deathOf = (card: Pick<StoredCard, 'death'> | undefined) =>
  typeof card?.death === 'string' ? card.death : undefined

/** Les dates du serveur (« 2026-12-20T21:30:00+00:00 ») au format du téléphone (« …T21:30:00.000Z »). */
const iso = (value: string) => new Date(value).toISOString()
const isoOrUndefined = (value: string | null) => (value ? iso(value) : undefined)

function toRow(card: StoredCard, userId: string): Row {
  return {
    user_id: userId,
    artist_id: card.id,
    name: card.name,
    genre: card.genre,
    unlocked_at: card.unlockedAt,
    times_seen: card.timesSeen,
    last_seen_at: card.lastSeenAt,
    rarity: card.rarity ?? null,
    rarity_frozen_at: card.rarityFrozenAt ?? null,
    photo: card.photo ?? null,
    spotify_id: card.spotifyId ?? null,
    note: card.note ?? null,
    updated_at: card.updatedAt,
    deleted_at: card.deletedAt ?? null,
    death: deathOf(card) ?? null,
  }
}

/** La carte venue du serveur, en gardant ce qui ne quitte pas le téléphone (ta photo, recherche de photo). */
function fromRow(row: Row, local: StoredCard | undefined): StoredCard {
  return {
    id: row.artist_id,
    name: row.name,
    genre: row.genre,
    unlockedAt: iso(row.unlocked_at),
    timesSeen: row.times_seen,
    lastSeenAt: iso(row.last_seen_at),
    // Vaut seulement pour ce dernier concert-là (pas envoyé au serveur)
    previousSeenAt: local?.lastSeenAt === iso(row.last_seen_at) ? local.previousSeenAt : undefined,
    note: row.note ?? undefined,
    rarity: row.rarity ?? undefined,
    rarityFrozenAt: isoOrUndefined(row.rarity_frozen_at),
    // Pas de photo sur le serveur : on garde celle du téléphone, sinon fillMissingPhotos cherchera.
    photo: row.photo ?? local?.photo,
    photoCheckedAt: local?.photoCheckedAt,
    ownPhoto: local?.ownPhoto,
    spotifyId: row.spotify_id ?? local?.spotifyId,
    // Décès trouvé par ce téléphone ou par un autre (venu du serveur)
    death: deathOf(local) ?? row.death ?? local?.death,
    deathCheckedAt: local?.deathCheckedAt,
    updatedAt: iso(row.updated_at),
    deletedAt: isoOrUndefined(row.deleted_at),
    dirty: 0,
  }
}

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
  // Rareté : celle qui a été figée en premier, sauf « icône » (un statut, pas une cote) qui l'emporte.
  const frozen =
    [local, remote].find((c) => c.rarity === 'icone' && c.rarityFrozenAt) ??
    [local, remote]
      .filter((c) => c.rarity && c.rarityFrozenAt)
      .sort((a, b) => a.rarityFrozenAt!.localeCompare(b.rarityFrozenAt!))[0]
  return {
    ...local,
    unlockedAt: earliest(local.unlockedAt, remote.unlockedAt),
    lastSeenAt: latest(local.lastSeenAt, remote.lastSeenAt),
    // Le plus grand nombre de concerts : additionner compterait deux fois le même concert.
    timesSeen: Math.max(local.timesSeen, remote.timesSeen),
    rarity: frozen?.rarity ?? local.rarity ?? remote.rarity,
    rarityFrozenAt: frozen?.rarityFrozenAt,
    photo: local.photo ?? remote.photo,
    spotifyId: local.spotifyId ?? remote.spotifyId,
    note: local.note ?? remote.note,
    death: deathOf(local) ?? deathOf(remote) ?? local.death,
    updatedAt: now,
    dirty: 1,
  }
}

// ---------- Récupérer et envoyer ----------

const PAGE = 500
/** Marge de sécurité : on relit la dernière minute (une écriture peut arriver avec un léger retard). */
const OVERLAP_MS = 60_000

const cursorKey = (userId: string) => `rapdex-sync-${userId}`

async function pull(client: SupabaseClient, userId: string) {
  const cursor = localStorage.getItem(cursorKey(userId))
  const first = cursor === null
  let maxSynced: string | null = null
  let gotPhotoless = false

  for (let offset = 0; ; offset += PAGE) {
    let query = client
      .from('cards')
      .select('*')
      .order('synced_at')
      .order('artist_id')
      .range(offset, offset + PAGE - 1)
    if (cursor) query = query.gt('synced_at', cursor)
    const { data, error } = await query
    if (error) throw error
    const rows = data as (Row & { synced_at: string })[]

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
        if (remote.photo === undefined && !remote.deletedAt) gotPhotoless = true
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
  if (gotPhotoless) void fillMissingPhotos()
}

async function push(client: SupabaseClient, userId: string) {
  const dirty = await db.cards.where('dirty').equals(1).toArray()
  for (let i = 0; i < dirty.length; i += PAGE) {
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
  const auth = getAuthState()
  const supabase = getSupabase()
  if (auth.status !== 'signed-in' || !supabase) return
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
      await pull(client, auth.account.id)
      await push(client, auth.account.id)
    } while (again)
    setStatus({ state: 'idle', lastAt: Date.now() })
  } catch (err) {
    console.warn('Synchro :', err)
    setStatus({ state: navigator.onLine ? 'error' : 'offline', lastAt: status.lastAt })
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

/** Oublie où en était la synchro de ce compte (après suppression du compte). */
export function forgetSync(userId: string) {
  localStorage.removeItem(cursorKey(userId))
}
