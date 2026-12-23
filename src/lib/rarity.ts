/**
 * Les niveaux de rareté, du plus courant au plus rare.
 * Icône : hors classement, les monuments de la musique (Michael Jackson, Beyoncé…), voir scripts/artists.mjs.
 * Éternel : les artistes décédés, au-dessus de tout (même une icône décédée est Éternel). Elle n'est jamais
 * enregistrée : l'artiste garde sa rareté, et s'affiche Éternel dès que son décès est connu (displayRarity).
 */
export const RARITIES = ['commune', 'rare', 'epique', 'legendaire', 'icone', 'eternel'] as const

export type Rarity = (typeof RARITIES)[number]

export const RARITY_LABELS: Record<Rarity, string> = {
  commune: 'Commune',
  rare: 'Rare',
  epique: 'Épique',
  legendaire: 'Légendaire',
  icone: 'Icône',
  eternel: 'Éternel',
}

/**
 * Rareté affichée : Éternel si l'artiste est décédé, sinon la sienne (table « artists » de la base, calculée
 * par scripts/artists.mjs). Pas encore calculée : « commune ».
 */
export const displayRarity = (artist: { rarity?: Rarity | null; death?: string | null }): Rarity =>
  artist.death ? 'eternel' : (artist.rarity ?? 'commune')

/** « 2009-06-25 » → « 25 juin 2009 » */
export const longDeathDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
