import testArtists from '../data/artists.json'

/** Les 4 niveaux de rareté, du plus courant au plus rare. */
export const RARITIES = ['commune', 'rare', 'epique', 'legendaire'] as const

export type Rarity = (typeof RARITIES)[number]

export const RARITY_LABELS: Record<Rarity, string> = {
  commune: 'Commune',
  rare: 'Rare',
  epique: 'Épique',
  legendaire: 'Légendaire',
}

/**
 * Table provisoire id → rareté, tirée des artistes de test.
 * Remplacée à l'étape 7 par public/rarity.json, produit chaque semaine par le script de rareté.
 */
const TEST_RARITIES: Record<string, Rarity> = Object.fromEntries(
  testArtists.map((a) => [a.id, a.rarity as Rarity]),
)

/** Rareté d'un artiste. Un artiste absent du fichier de rareté est « commune » par défaut. */
export function rarityOf(id: string): Rarity {
  return TEST_RARITIES[id] ?? 'commune'
}
