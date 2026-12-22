import { GENRES } from './genre'
import { RARITIES, rarityOf, type Rarity } from './rarity'
import type { CollectionCard } from './useCards'

/**
 * Les badges du profil. Rien n'est enregistré : ils se déduisent de la collection, donc ils sont les
 * mêmes sur tous tes appareils, et annuler un ajout reprend le badge gagné par erreur.
 *
 * Pas de badge sur le nombre total de concerts : c'est déjà le rang du pass (voir Profil.tsx).
 * Pas de badge sur les dates (« 5 artistes en un jour ») : l'appli connaît le jour de l'ajout, pas celui
 * du concert, il suffirait d'entrer ses vieux concerts d'un coup.
 */
export type BadgeId =
  | 'cartes-1'
  | 'cartes-10'
  | 'cartes-25'
  | 'cartes-50'
  | 'fidele-3'
  | 'fidele-5'
  | 'fidele-10'
  | 'epique'
  | 'legendaire'
  | 'icone'
  | 'raretes'
  | 'genres'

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

type CardFacts = Pick<CollectionCard, 'id' | 'genre' | 'rarity' | 'timesSeen'>

/** Une carte devenue Éternel compte pour la rareté de son artiste : un décès ne retire pas un badge. */
const baseRarity = (card: CardFacts): Rarity => (card.rarity === 'eternel' ? rarityOf(card.id) : card.rarity)

/** Les raretés à réunir pour le « Grand chelem » (Icône et Éternel sont hors classement). */
const SLAM: Rarity[] = ['commune', 'rare', 'epique', 'legendaire']

export function badgesFor(cards: CardFacts[]): Badge[] {
  const rarities = cards.map(baseRarity)
  const atLeast = (r: Rarity) => rarities.filter((x) => RARITIES.indexOf(x) >= RARITIES.indexOf(r)).length
  const mostSeen = Math.max(0, ...cards.map((c) => c.timesSeen))

  const badge = (id: BadgeId, name: string, how: string, count: number, goal: number): Badge => ({
    id,
    name,
    how,
    count: Math.min(count, goal),
    goal,
    done: count >= goal,
  })

  return [
    badge('cartes-1', 'Premier billet', 'Ta première carte', cards.length, 1),
    badge('cartes-10', 'Ça se remplit', '10 cartes', cards.length, 10),
    badge('cartes-25', 'Gros classeur', '25 cartes', cards.length, 25),
    badge('cartes-50', 'Mur de cartes', '50 cartes', cards.length, 50),
    badge('fidele-3', 'Fidèle', 'Le même artiste vu 3 fois', mostSeen, 3),
    badge('fidele-5', 'Toujours là', 'Le même artiste vu 5 fois', mostSeen, 5),
    badge('fidele-10', 'De la famille', 'Le même artiste vu 10 fois', mostSeen, 10),
    badge('genres', 'Tous les sons', 'Du rap, du chant et un DJ', GENRES.filter((g) => cards.some((c) => c.genre === g)).length, GENRES.length),
    badge('epique', 'Belle prise', 'Une carte épique ou mieux', atLeast('epique'), 1),
    badge('legendaire', 'Grosse pioche', 'Une carte légendaire ou mieux', atLeast('legendaire'), 1),
    badge('icone', 'Monument', 'Une carte icône', atLeast('icone'), 1),
    badge('raretes', 'Grand chelem', 'Commune, rare, épique et légendaire', SLAM.filter((r) => rarities.includes(r)).length, SLAM.length),
  ]
}

/** Les badges gagnés en ajoutant ces concerts : une nouvelle carte, ou un concert de plus sur une carte. */
export function badgesWon(cards: CardFacts[], ...added: Omit<CardFacts, 'timesSeen'>[]): Badge[] {
  const after = added.reduce<CardFacts[]>(
    (all, artist) =>
      all.some((c) => c.id === artist.id)
        ? all.map((c) => (c.id === artist.id ? { ...c, timesSeen: c.timesSeen + 1 } : c))
        : [...all, { ...artist, timesSeen: 1 }],
    cards,
  )
  const had = new Set(badgesFor(cards).filter((b) => b.done).map((b) => b.id))
  return badgesFor(after).filter((b) => b.done && !had.has(b.id))
}

/** « Badge débloqué : Fidèle », « 2 badges débloqués : Premier billet et Belle prise ». */
export function badgesText(badges: Badge[]): { label: string; names: string } {
  const names = badges.map((b) => b.name)
  return {
    label: badges.length > 1 ? `${badges.length} badges débloqués` : 'Badge débloqué',
    names: names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}` : (names[0] ?? ''),
  }
}
