import ardentes2026 from '../data/festivals/ardentes-2026.json'
import goldenCoast2026 from '../data/festivals/golden-coast-2026.json'
import yardland2026 from '../data/festivals/yardland-2026.json'
import { dayOf } from './concerts'
import type { Genre } from './genre'
import { fold } from './searchRanking'

/**
 * Les boosters de festivals : le programme d'une édition, préparé à l'avance par scripts/festivals.mjs
 * (artistes déjà vérifiés : sur Spotify, bon artiste en cas d'homonyme). On y touche ceux qu'on a vus.
 * Pour en ajouter un : voir « Boosters de festivals » dans le README.
 */
export type EditionArtist = { id: string; name: string; genre: Genre; spotifyId: string }

export type Edition = {
  id: string
  /** « Ardentes 2026 » */
  name: string
  /** Sur le paquet : « Ardentes », puis « 2026 ». */
  title: string
  year: string
  /** « du 2 au 5 juillet 2026 » */
  dates: string
  place: string
  /** Couleur du paquet. */
  color: string
  /** Dessin du paquet (Pack.tsx). */
  decor: 'flammes' | 'soleil' | 'ville'
  /** Nom de scène vide : scènes inconnues, une seule liste ce jour-là. */
  days: { name: string; stages: { name: string; artists: EditionArtist[] }[] }[]
}

export const EDITIONS = [ardentes2026, yardland2026, goldenCoast2026] as Edition[]

export const editionById = (id: string | undefined) => EDITIONS.find((e) => e.id === id)

/** Tous les artistes d'une édition, une seule fois chacun (certains jouent deux jours). */
export function artistsOf(edition: Edition): EditionArtist[] {
  const all = edition.days.flatMap((d) => d.stages.flatMap((s) => s.artists))
  return [...new Map(all.map((a) => [a.id, a])).values()]
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

/**
 * Le concert d'un artiste à ce festival, pour le carnet : le nom du festival, et le jour où il joue
 * (« Jeudi 2 » + « du 2 au 5 juillet 2026 »). Programmé deux fois : le premier jour. Pas encore passé : aujourd'hui.
 */
export function concertAt(edition: Edition, artistId: string, today = dayOf(new Date())): { date: string; place: string } {
  const place = `${edition.name}, ${edition.place}`
  const day = edition.days.find((d) => d.stages.some((s) => s.artists.some((a) => a.id === artistId)))
  const number = day?.name.match(/\d+/)?.[0]
  const month = MONTHS.findIndex((m) => edition.dates.includes(m)) + 1
  if (!number || month === 0) return { date: today, place }
  const date = `${edition.year}-${String(month).padStart(2, '0')}-${number.padStart(2, '0')}`
  return { date: date < today ? date : today, place }
}

/** Les artistes du programme dont un mot du nom commence par ce qui est tapé (2 lettres au moins). */
export function searchEdition(edition: Edition, query: string): EditionArtist[] {
  const typed = fold(query.trim())
  if (typed.length < 2) return []
  return artistsOf(edition).filter((a) => {
    const name = fold(a.name)
    return name.startsWith(typed) || name.split(/[^a-z0-9]+/).some((word) => word.startsWith(typed))
  })
}
