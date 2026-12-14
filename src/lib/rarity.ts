/** Les 4 niveaux de rareté, du plus courant au plus rare. */
export const RARITIES = ['commune', 'rare', 'epique', 'legendaire'] as const

export type Rarity = (typeof RARITIES)[number]

export const RARITY_LABELS: Record<Rarity, string> = {
  commune: 'Commune',
  rare: 'Rare',
  epique: 'Épique',
  legendaire: 'Légendaire',
}

const isRarity = (value: unknown): value is Rarity => RARITIES.includes(value as Rarity)

/** Table MBID → rareté, lue dans public/rarity.json (produit chaque semaine par scripts/rarity.mjs). */
let rarities: Record<string, Rarity> = {}

/**
 * Charge le fichier de rareté. Appelé une fois au démarrage (main.tsx).
 * Hors ligne, le fichier vient du cache de l'appli ; s'il manque, tout le monde est « commune ».
 */
export async function loadRarities() {
  try {
    // BASE_URL : « / », ou « /Rapdex-web/ » sur GitHub Pages
    const response = await fetch(`${import.meta.env.BASE_URL}rarity.json`)
    if (!response.ok) return
    const data: unknown = await response.json()
    if (data && typeof data === 'object') {
      rarities = Object.fromEntries(Object.entries(data).filter(([, value]) => isRarity(value)))
    }
  } catch {
    // Pas de fichier ou pas de réseau : on garde « commune » par défaut.
  }
}

/** Rareté actuelle d'un artiste. Un artiste absent du fichier de rareté est « commune » par défaut. */
export function rarityOf(id: string): Rarity {
  return rarities[id] ?? 'commune'
}

/** Rareté calculée pour cet artiste, ou undefined s'il n'est pas (encore) dans le fichier. */
export function knownRarity(id: string): Rarity | undefined {
  return rarities[id]
}
