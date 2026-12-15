/**
 * Photos d'artistes, gratuites et légales.
 *
 * 1. Photo Wikimedia (automatique) : la fiche Wikidata de l'artiste (retrouvée grâce à son MBID,
 *    propriété P434) donne sa photo (propriété P18), hébergée sur Wikimedia Commons sous licence libre.
 *    Ces licences (CC BY, CC BY-SA…) demandent de citer l'auteur : le crédit est affiché sur la fiche.
 *    Environ 9 artistes sur 10 de la liste en ont une.
 * 2. Ta photo du concert (optionnelle) : prise ou choisie sur le téléphone, réduite et gardée dans
 *    la carte. Elle passe avant la photo Wikimedia.
 *
 * Sans photo, la carte garde son motif et ses initiales.
 */

/** Une photo de Wikimedia Commons et ce qu'il faut pour la créditer. */
export type WikiPhoto = {
  /** Miniature de 640 px de large. */
  url: string
  author: string
  /** Licence courte : « CC BY-SA 4.0 »… */
  license: string
  /** Page de la photo sur Wikimedia Commons (auteur et licence complets). */
  page: string
}

const WIKIDATA = 'https://www.wikidata.org/w/api.php'
const COMMONS = 'https://commons.wikimedia.org/w/api.php'

async function api(base: string, params: Record<string, string>, signal?: AbortSignal) {
  const url = new URL(base)
  // origin=* : autorise l'appel depuis le navigateur (CORS) sans connexion.
  for (const [key, value] of Object.entries({ ...params, format: 'json', origin: '*' })) {
    url.searchParams.set(key, value)
  }
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`${response.status} ${url.host}`)
  return response.json()
}

/** Le texte d'un petit morceau de HTML (l'auteur est parfois un lien). */
const textOf = (html = '') => new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? ''

type Claims = Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[] | undefined>

/** Les propriétés de la fiche Wikidata d'un artiste (retrouvée par son MBID) ; null s'il n'en a pas. */
async function wikidataClaims(mbid: string, signal?: AbortSignal): Promise<Claims | null> {
  // Artiste que seul Spotify connaît (« spotify:… ») : pas de fiche Wikidata.
  if (mbid.startsWith('spotify:')) return null
  const search = await api(WIKIDATA, { action: 'query', list: 'search', srsearch: `haswbstatement:P434=${mbid}`, srlimit: '1' }, signal)
  const qid: string | undefined = search.query?.search?.[0]?.title
  if (!qid) return null
  const entity = await api(WIKIDATA, { action: 'wbgetentities', ids: qid, props: 'claims' }, signal)
  return entity.entities?.[qid]?.claims ?? null
}

/**
 * Date de décès (propriété P570) : « 2026-10-04 », ou null si l'artiste est vivant (ou la date
 * n'est connue qu'à l'année près : on ne montre pas une date fausse).
 */
function deathFrom(claims: Claims | null): string | null {
  const value = claims?.P570?.[0]?.mainsnak?.datavalue?.value as { time?: string; precision?: number } | undefined
  const date = value?.time?.match(/^\+(\d{4}-\d{2}-\d{2})/)?.[1]
  return date && (value?.precision ?? 0) >= 11 ? date : null
}

/** Date de décès d'un artiste à partir de son MBID (« 2026-10-04 »), ou null. Voir checkDeaths (db.ts). */
export async function findDeath(mbid: string, signal?: AbortSignal): Promise<string | null> {
  return deathFrom(await wikidataClaims(mbid, signal))
}

/** Photo Wikimedia d'un artiste à partir de son MBID ; null s'il n'en a pas. */
export async function findPhoto(mbid: string, signal?: AbortSignal): Promise<WikiPhoto | null> {
  return (await findArtistInfo(mbid, signal)).photo
}

/** Photo Wikimedia et date de décès d'un artiste, avec une seule lecture de sa fiche Wikidata. */
export async function findArtistInfo(
  mbid: string,
  signal?: AbortSignal,
): Promise<{ photo: WikiPhoto | null; death: string | null }> {
  const claims = await wikidataClaims(mbid, signal)
  return { photo: await photoFrom(claims, signal), death: deathFrom(claims) }
}

async function photoFrom(claims: Claims | null, signal?: AbortSignal): Promise<WikiPhoto | null> {
  // Fiche Wikidata → nom du fichier de la photo
  const file = claims?.P18?.[0]?.mainsnak?.datavalue?.value as string | undefined
  if (!file) return null

  // Fichier → miniature, auteur et licence
  const commons = await api(
    COMMONS,
    {
      action: 'query',
      titles: `File:${file}`,
      prop: 'imageinfo',
      iiprop: 'url|extmetadata',
      iiurlwidth: '640',
      iiextmetadatafilter: 'Artist|LicenseShortName',
    },
    signal,
  )
  const page = Object.values(commons.query?.pages ?? {})[0] as
    | { imageinfo?: { thumburl?: string; descriptionurl: string; extmetadata?: Record<string, { value: string }> }[] }
    | undefined
  const info = page?.imageinfo?.[0]
  if (!info?.thumburl) return null
  return {
    url: info.thumburl,
    author: textOf(info.extmetadata?.Artist?.value) || 'Auteur inconnu',
    license: textOf(info.extmetadata?.LicenseShortName?.value),
    page: info.descriptionurl,
  }
}

/**
 * Cherche la photo (et la date de décès) et télécharge la photo, en moins de `ms` millisecondes (pour
 * que la carte révélée l'affiche tout de suite). Renvoie undefined si c'est trop long ou sans réseau :
 * on réessaiera plus tard (fillMissingPhotos, checkDeaths).
 */
export async function findArtistInfoQuickly(
  mbid: string,
  ms = 4000,
): Promise<{ photo: WikiPhoto | null; death: string | null } | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    const info = await findArtistInfo(mbid, controller.signal)
    if (info.photo) {
      const img = new Image()
      img.src = info.photo.url
      await Promise.race([
        img.decode(),
        new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('timeout')))),
      ])
    }
    return info
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Ta photo du concert : réduite à 900 px de côté maximum et compressée en JPEG,
 * pour qu'une collection entière tienne dans le téléphone (~150 Ko par photo).
 */
export async function shrinkPhoto(file: File, max = 900): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.82)
}
