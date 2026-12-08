/** Les 4 niveaux de rareté, du plus courant au plus rare. */
export const RARITIES = ['commune', 'rare', 'epique', 'legendaire'] as const

export type Rarity = (typeof RARITIES)[number]

export const RARITY_LABELS: Record<Rarity, string> = {
  commune: 'Commune',
  rare: 'Rare',
  epique: 'Épique',
  legendaire: 'Légendaire',
}
