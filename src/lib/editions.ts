import ardentes2026 from '../data/festivals/ardentes-2026.json'
import goldenCoast2026 from '../data/festivals/golden-coast-2026.json'
import yardland2026 from '../data/festivals/yardland-2026.json'
import { dayOf, type Concert } from './concerts'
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

/** Les jours où l'artiste joue (« Jeudi 2 » + « du 2 au 5 juillet 2026 » → « 2026-07-02 »). */
function daysOf(edition: Edition, artistId: string): string[] {
  const month = MONTHS.findIndex((m) => edition.dates.includes(m)) + 1
  if (month === 0) return []
  return edition.days
    .filter((d) => d.stages.some((s) => s.artists.some((a) => a.id === artistId)))
    .flatMap((d) => d.name.match(/\d+/)?.[0] ?? [])
    .map((number) => `${edition.year}-${String(month).padStart(2, '0')}-${number.padStart(2, '0')}`)
}

/**
 * Le concert d'un artiste à ce festival, pour le carnet : le nom du festival, et le jour où il joue.
 * Programmé deux fois : le premier jour. Pas encore passé : aujourd'hui.
 */
export function concertAt(edition: Edition, artistId: string, today = dayOf(new Date())): { date: string; place: string } {
  const [date = today] = daysOf(edition, artistId)
  return { date: date < today ? date : today, place: `${edition.name}, ${edition.place}` }
}

/**
 * Ce concert était-il à ce festival ? Le lieu le dit (« Ardentes 2026, Liège », ou « Ardentes » avec une date de
 * 2026). Sans lieu : l'artiste est au programme, et le jour est le bon.
 */
export function seenAt(edition: Edition, artistId: string, { date, place }: Concert): boolean {
  if (!place) return date !== undefined && daysOf(edition, artistId).includes(date)
  const year = place.match(/\b20\d\d\b/)?.[0] ?? date?.slice(0, 4)
  return year === edition.year && fold(place).includes(fold(edition.title))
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
