import { dayOf, type Concert } from './concerts'
import { EDITIONS, seenAt, type Edition } from './editions'
import { GENRES, type Genre } from './genre'
import { RARITIES, type Rarity } from './rarity'
import { fold } from './searchRanking'
import type { CollectionCard } from './useCards'

/**
 * Les badges du profil. Rien n'est enregistré : ils se déduisent de la collection, donc ils sont les
 * mêmes sur tous tes appareils, et annuler un ajout reprend le badge gagné par erreur.
 *
 * Chaque booster de festival (editions.ts) a son badge : en ajouter un ajoute le badge tout seul.
 * Pas de badge sur le nombre total de concerts : c'est déjà le rang du pass (voir Profil.tsx).
 * « Marathon » demande un lieu : sans lui, entrer ses vieux concerts d'un coup (datés du jour) suffirait.
 */
export type FestivalBadgeId = `festival:${string}`

export type BadgeId =
  | FestivalBadgeId
  | 'cartes-1'
  | 'cartes-10'
  | 'cartes-25'
  | 'cartes-50'
  | 'cartes-100'
  | 'fidele-3'
  | 'fidele-5'
  | 'fidele-10'
  | 'bande'
  | 'festival-10'
  | 'festivals-3'
  | 'marathon'
  | 'lieux-5'
  | 'lieux-15'
  | 'annees-3'
  | 'souvenirs-1'
  | 'souvenirs-10'
  | 'epique'
  | 'epique-5'
  | 'legendaire'
  | 'legendaire-3'
  | 'icone'
  | 'raretes'
  | 'genres'
  | 'rap-10'
  | 'chant-10'
  | 'rock-5'
  | 'dj-5'

export type Badge = {
  id: BadgeId
  name: string
  /** Ce qu'il faut faire pour l'avoir. */
  how: string
  /** Où tu en es, plafonné à `goal`. */
  count: number
  goal: number
  done: boolean
}

export type BadgeGroup = { title: string; badges: Badge[] }

/** baseRarity : une carte Éternel compte pour la rareté de son artiste, un décès ne retire pas un badge. */
type CardFacts = Pick<CollectionCard, 'id' | 'genre' | 'baseRarity' | 'concerts'>

/** Les raretés à réunir pour le « Grand chelem » (Icône et Éternel sont hors classement). */
const SLAM: Rarity[] = ['commune', 'rare', 'epique', 'legendaire']

const max = (numbers: Iterable<number>) => Math.max(0, ...numbers)

const badge = (id: BadgeId, name: string, how: string, count: number, goal: number): Badge => ({
  id,
  name,
  how,
  count: Math.min(count, goal),
  goal,
  done: count >= goal,
})

/** Combien d'artistes vus au festival. */
const seenThere = (cards: CardFacts[], edition: Edition) =>
  cards.filter((card) => card.concerts.some((concert) => seenAt(edition, card.id, concert))).length

/** Le plus d'artistes vus le même jour au même endroit. */
function longestDay(cards: CardFacts[]) {
  const days = new Map<string, number>()
  for (const card of cards) {
    const here = new Set(card.concerts.flatMap((c) => (c.date && c.place ? `${c.date} ${fold(c.place.trim())}` : [])))
    for (const day of here) days.set(day, (days.get(day) ?? 0) + 1)
  }
  return max(days.values())
}

export function badgeGroups(cards: CardFacts[]): BadgeGroup[] {
  const rarities = cards.map((c) => c.baseRarity)
  const atLeast = (r: Rarity) => rarities.filter((x) => RARITIES.indexOf(x) >= RARITIES.indexOf(r)).length
  const ofGenre = (g: Genre) => cards.filter((c) => c.genre === g).length
  const mostSeen = max(cards.map((c) => c.concerts.length))
  const concerts = cards.flatMap((c) => c.concerts)
  const places = new Set(concerts.flatMap((c) => (c.place ? fold(c.place.trim()) : []))).size
  const years = new Set(concerts.flatMap((c) => c.date?.slice(0, 4) ?? [])).size
  const notes = concerts.filter((c) => c.note).length
  const festivals = EDITIONS.map((edition) => ({ edition, seen: seenThere(cards, edition) }))

  return [
    {
      title: 'Festivals',
      badges: [
        ...festivals.map(({ edition, seen }) =>
          badge(`festival:${edition.id}`, edition.name, 'Ouvre le booster de ce festival', seen, 1),
        ),
        badge('festival-10', 'Bracelet au poignet', '10 artistes vus au même festival', max(festivals.map((f) => f.seen)), 10),
        badge('festivals-3', 'Tournée des festivals', '3 festivals différents', festivals.filter((f) => f.seen > 0).length, 3),
        badge('marathon', 'Marathon', '5 artistes le même jour, au même endroit', longestDay(cards), 5),
      ],
    },
    {
      title: 'Collection',
      badges: [
        badge('cartes-1', 'Premier billet', 'Ta première carte', cards.length, 1),
        badge('cartes-10', 'Ça se remplit', '10 cartes', cards.length, 10),
        badge('cartes-25', 'Gros classeur', '25 cartes', cards.length, 25),
        badge('cartes-50', 'Mur de cartes', '50 cartes', cards.length, 50),
        badge('cartes-100', 'Salle comble', '100 cartes', cards.length, 100),
      ],
    },
    {
      title: 'Raretés',
      badges: [
        badge('epique', 'Belle prise', 'Une carte épique ou mieux', atLeast('epique'), 1),
        badge('epique-5', 'Belle vitrine', '5 cartes épiques ou mieux', atLeast('epique'), 5),
        badge('legendaire', 'Grosse pioche', 'Une carte légendaire ou mieux', atLeast('legendaire'), 1),
        badge('legendaire-3', 'Triplé en or', '3 cartes légendaires ou mieux', atLeast('legendaire'), 3),
        badge('icone', 'Monument', 'Une carte icône', atLeast('icone'), 1),
        badge('raretes', 'Grand chelem', 'Commune, rare, épique et légendaire', SLAM.filter((r) => rarities.includes(r)).length, SLAM.length),
      ],
    },
    {
      title: 'Fidélité',
      badges: [
        badge('fidele-3', 'Fidèle', 'Le même artiste vu 3 fois', mostSeen, 3),
        badge('fidele-5', 'Toujours là', 'Le même artiste vu 5 fois', mostSeen, 5),
        badge('fidele-10', 'De la famille', 'Le même artiste vu 10 fois', mostSeen, 10),
        badge('bande', 'Ta bande', '5 artistes vus au moins 2 fois', cards.filter((c) => c.concerts.length > 1).length, 5),
      ],
    },
    {
      title: 'Styles',
      badges: [
        badge('genres', 'Tous les sons', '3 genres différents', GENRES.filter((g) => ofGenre(g) > 0).length, 3),
        badge('rap-10', 'Tête de rap', '10 cartes rap', ofGenre('rap'), 10),
        badge('chant-10', 'À pleins poumons', '10 cartes pop', ofGenre('chant'), 10),
        badge('rock-5', 'Premier pogo', '5 cartes rock', ofGenre('rock'), 5),
        badge('dj-5', 'Derrière les platines', '5 cartes DJ', ofGenre('dj'), 5),
      ],
    },
    {
      title: 'Carnet',
      badges: [
        badge('souvenirs-1', 'Cher journal', 'Un souvenir écrit dans un carnet', notes, 1),
        badge('souvenirs-10', "Mémoire d'éléphant", '10 souvenirs écrits', notes, 10),
        badge('lieux-5', 'Baroudeur', '5 lieux différents', places, 5),
        badge('lieux-15', 'Globe-trotteur', '15 lieux différents', places, 15),
        badge('annees-3', 'De longue date', 'Des concerts sur 3 années différentes', years, 3),
      ],
    },
  ]
}

const doneIn = (cards: CardFacts[]) => badgeGroups(cards).flatMap((g) => g.badges.filter((b) => b.done))

/** Les badges gagnés en passant d'une collection à l'autre ; ceux de festival d'abord. */
export function badgesWon(before: CardFacts[], after: CardFacts[]): Badge[] {
  const had = new Set(doneIn(before).map((b) => b.id))
  return doneIn(after).filter((b) => !had.has(b.id))
}

/** La collection avec ces concerts en plus : une nouvelle carte, ou un concert de plus. Sans détails : aujourd'hui. */
export function withConcerts(
  cards: CardFacts[],
  ...added: (Omit<CardFacts, 'concerts'> & { concert?: Omit<Concert, 'id'> })[]
): CardFacts[] {
  return added.reduce<CardFacts[]>((all, { concert = { date: dayOf(new Date()) }, ...artist }) => {
    const seen = { id: 'nouveau', ...concert }
    return all.some((c) => c.id === artist.id)
      ? all.map((c) => (c.id === artist.id ? { ...c, concerts: [...c.concerts, seen] } : c))
      : [...all, { ...artist, concerts: [seen] }]
  }, cards)
}

/** Au-delà, le message ne tient plus sur un téléphone (un premier festival peut en débloquer dix d'un coup). */
const NAMES_MAX = 3

/** « Badge débloqué : Fidèle », « 2 badges débloqués : Premier billet et Belle prise », « … et 4 autres ». */
export function badgesText(badges: Badge[]): { label: string; names: string } {
  const names = badges.map((b) => b.name)
  if (names.length > NAMES_MAX + 1) names.splice(NAMES_MAX, Infinity, `${names.length - NAMES_MAX} autres`)
  return {
    label: badges.length > 1 ? `${badges.length} badges débloqués` : 'Badge débloqué',
    names: names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}` : (names[0] ?? ''),
  }
}
