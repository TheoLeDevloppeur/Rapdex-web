/**
 * Les niveaux de rareté, du plus courant au plus rare.
 * Icône : hors classement, les monuments de la musique (Michael Jackson, Beyoncé…), voir scripts/rarity.mjs.
 * Éternel : les artistes décédés, au-dessus de tout (même une icône décédée est Éternel). Elle n'est jamais
 * enregistrée : la carte garde sa rareté figée, et s'affiche Éternel dès que le décès est connu (displayRarity).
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

/** Les raretés du fichier de rareté (Éternel vient des décès, pas du calcul). */
const isRarity = (value: unknown): value is Rarity => RARITIES.includes(value as Rarity) && value !== 'eternel'

/** Table MBID → rareté, lue dans public/rarity.json (produit chaque jour par scripts/rarity.mjs). */
let rarities: Record<string, Rarity> = {}
/** Version du calcul de rareté (« $formule » dans rarity.json ; absente = 1, les vues Wikipédia). */
let formula = 1
/** Artistes décédés : MBID → date de décès (« 2009-06-25 »), « $deces » dans rarity.json. */
let deaths: Record<string, string> = {}
/** Artistes à ne jamais marquer décédés (erreur de Wikidata), « $vivants » dans rarity.json. */
let alive = new Set<string>()
/**
 * « commune » par défaut, faute de mesure (pas sur Deezer…), « $nonMesures » dans rarity.json : pas figée,
 * la carte suit le fichier jusqu'à ce que l'artiste reçoive sa vraie rareté.
 */
let unmeasured = new Set<string>()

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
      const record = data as Record<string, unknown>
      if (typeof record['$formule'] === 'number') formula = record['$formule']
      const deces = record['$deces']
      if (deces && typeof deces === 'object') {
        deaths = Object.fromEntries(
          Object.entries(deces).filter((entry): entry is [string, string] => /^\d{4}-\d{2}-\d{2}$/.test(String(entry[1]))),
        )
      }
      const vivants = record['$vivants']
      if (Array.isArray(vivants)) alive = new Set(vivants.filter((id): id is string => typeof id === 'string'))
      const nonMesures = record['$nonMesures']
      if (Array.isArray(nonMesures)) unmeasured = new Set(nonMesures.filter((id): id is string => typeof id === 'string'))
    }
  } catch {
    // Pas de fichier ou pas de réseau : on garde « commune » par défaut.
  }
}

/** Rareté actuelle d'un artiste. Un artiste absent du fichier de rareté est « commune » par défaut. */
export function rarityOf(id: string): Rarity {
  return rarities[id] ?? 'commune'
}

/** Tous les artistes du fichier de rareté (MBID) : les cartes de l'Index. */
export function trackedArtists(): string[] {
  return Object.keys(rarities)
}

/** Version du calcul qui a produit le fichier de rareté chargé. */
export const rarityFormula = () => formula

/**
 * Rareté calculée pour cet artiste, ou undefined s'il n'est pas (encore) dans le fichier ou n'y est
 * « commune » que faute de mesure : la carte ne la fige pas encore.
 */
export function knownRarity(id: string): Rarity | undefined {
  return unmeasured.has(id) ? undefined : rarities[id]
}

/** L'artiste n'est « commune » que faute de mesure (voir unmeasured). */
export const isUnmeasured = (id: string) => unmeasured.has(id)

/**
 * Date de décès de l'artiste (« 2009-06-25 »), ou undefined : la carte est alors Éternel.
 * D'abord le calcul quotidien (artistes suivis), sinon la vérification faite par le téléphone (`checked`,
 * voir checkDeaths dans db.ts). Un artiste marqué « pas décédé » dans scripts/special-artists.txt
 * (erreur de Wikidata) n'est jamais Éternel.
 */
export function deathFor(id: string, checked?: string | null): string | undefined {
  if (alive.has(id)) return undefined
  return deaths[id] ?? checked ?? undefined
}

/**
 * Rareté affichée d'une carte : Éternel si l'artiste est décédé, sinon sa rareté figée
 * (ou, pas encore figée, celle du fichier de rareté).
 */
export function displayRarity(id: string, frozen?: Rarity, checkedDeath?: string | null): Rarity {
  return deathFor(id, checkedDeath) ? 'eternel' : (frozen ?? rarityOf(id))
}

/** « 2009-06-25 » → « 25 juin 2009 » */
export const longDeathDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
