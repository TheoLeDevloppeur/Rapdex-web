/**
 * Reprise des anciens fichiers (décembre 2026) : avant, les mesures et les raretés étaient dans rarity.json,
 * artists.json et catalog.json. Elles entrent dans la base au premier lancement de scripts/artists.mjs.
 * À supprimer ensuite : ce dossier, et les deux lignes « importOldFiles » de scripts/artists.mjs.
 */
import { isMbid } from '../../src/lib/rules.ts'
import { readText } from '../sources.mjs'

export async function importOldFiles(artists, blank) {
  // Une ligne avec des notes a déjà été traitée par le nouveau script : l'import est déjà fait.
  if ([...artists.values()].some((a) => Object.keys(a.notes).length > 0)) return
  const read = async (name) => JSON.parse(await readText(`scripts/import/${name}`))
  const [rarity, measures, catalog] = [await read('rarity.json'), await read('artists.json'), await read('catalog.json')]
  const unmeasured = new Set(rarity.$nonMesures)
  const measured = new Map(Object.entries(measures).filter(([, m]) => m.mbid).map(([name, m]) => [m.mbid, { name, ...m }]))
  let added = 0
  for (const id of new Set([...artists.keys(), ...Object.keys(rarity).filter((key) => !key.startsWith('$')), ...Object.keys(catalog)])) {
    const old = catalog[id] ?? {}
    const m = measured.get(id)
    const name = old.name ?? m?.mbName
    if (!artists.has(id)) {
      if (!name || old.rejected || !(rarity[id] || old.requested)) continue
      artists.set(id, blank(id, name, { genre: old.playerGenre ?? null }))
      added++
    }
    const a = artists.get(id)
    a.spotify_id ??= old.spotifyId ?? null
    if (a.images.length === 0 && old.images?.length && old.spotifyId === a.spotify_id) a.images = old.images
    a.rarity ??= rarity[id] ?? null
    a.rarity_frozen_at = rarity[id] && !unmeasured.has(id) ? (a.rarity_frozen_at ?? new Date().toISOString()) : null
    if (m?.fans !== undefined) Object.assign(a, { fans: m.fans, deezer_id: m.deezerId ?? null, concerts: m.concerts ?? null })
    Object.assign(a.notes, {
      ...(old.mbAt && {
        mbAt: old.mbAt,
        mbName: old.mbName,
        aliases: old.aliases,
        tags: old.tags,
        mbSpotifyId: old.mbSpotifyId,
      }),
      ...(old.imagesAt && { imagesAt: old.imagesAt }),
      ...(old.spotifyByNameAt && { spotifyByNameAt: old.spotifyByNameAt }),
      ...(m?.concerts && m.measuredAt && { concertsAt: m.measuredAt }),
      // fansAt pas repris : les fans sont tous relus une fois, avec le bon compte Deezer.
      ...(m && isMbid(id) && !m.fromPlayers && !m.fromSearch && { seed: m.name.replace(/ \[[0-9a-f]{8}\]$/, '') }),
    })
  }
  console.log(`Anciens fichiers repris : ${artists.size} artistes, dont ${added} qui n'étaient pas dans la base.`)
}
