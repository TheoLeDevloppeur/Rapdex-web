#!/usr/bin/env node
/**
 * Boosters de festivals : prépare le programme d'un festival pour l'appli (npm run festivals).
 * À lancer à la main quand on ajoute un festival ou qu'on corrige sa liste.
 *
 * Entrée :  scripts/festivals/<festival>.txt     le programme (format expliqué en haut de chaque fichier)
 * Sortie :  src/data/festivals/<festival>.json   ce que l'appli affiche (src/lib/editions.ts)
 *
 * Chaque artiste est donné avec son identifiant (MBID, ou « spotify:… »), jamais trouvé par son nom ici :
 * un petit nom de festival a souvent un homonyme. Même règle que l'appli (src/lib/eligibility.ts) : sans
 * identifiant, sans compte Spotify ou avec moins de MIN_FANS fans Deezer, il n'est pas dans le booster.
 *
 * Ce qui est déjà dans le fichier de sortie n'est pas redemandé. Un service muet : l'artiste est signalé,
 * relancer le script le complète.
 */
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { guessGenre, isMbid, MIN_FANS } from '../src/lib/rules.ts'
import { deezerByName, musicBrainzInfo, readText, wikidataFacts } from './sources.mjs'

const SOURCE_DIR = 'scripts/festivals'
const OUTPUT_DIR = 'src/data/festivals'

/** Une ligne d'artiste : « Nom | identifiant | genre | identifiant Spotify » (les deux derniers facultatifs). */
function parse(text) {
  const info = {}
  const days = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('==')) days.push({ name: line.slice(2).trim(), stages: [] })
    else if (line.startsWith('--')) days.at(-1).stages.push({ name: line.slice(2).trim(), artists: [] })
    else if (days.length === 0) {
      const [label, ...value] = line.split(':')
      info[label.trim()] = value.join(':').trim()
    } else {
      const [name, id, genre, spotifyId] = line.split('|').map((part) => part.trim())
      days.at(-1).stages.at(-1).artists.push({ name, id, genre, spotifyId })
    }
  }
  return { info, days }
}

/** L'artiste prêt pour l'appli, ou la raison de son absence (une phrase). */
async function check(artist, before, facts) {
  const { id, name } = artist
  if (!id) return 'pas identifié'
  // Compte Spotify d'après Wikidata (s'il n'en donne qu'un) avant MusicBrainz, qui en liste parfois plusieurs,
  // le premier presque vide (Gazo, DA Uzi, Ty Dolla $ign).
  const accounts = facts.get(id)?.spotifyIds ?? []
  let spotifyId =
    artist.spotifyId || (isMbid(id) ? (accounts.length === 1 ? accounts[0] : undefined) : id.slice('spotify:'.length))
  let genre = artist.genre || undefined
  const old = before.get(id)
  if (old) return { id, name, genre: genre ?? old.genre, spotifyId: spotifyId ?? old.spotifyId }
  if (!spotifyId || !genre) {
    const info = isMbid(id) ? await musicBrainzInfo(id) : null
    if (!info) return isMbid(id) ? 'fiche MusicBrainz introuvable' : 'genre à préciser'
    spotifyId ??= info.spotifyId
    genre ??= guessGenre({ ...info, name })
  }
  if (!spotifyId) return 'pas de compte Spotify connu'
  // Absent de Deezer : gardé (bénéfice du doute), comme dans l'appli.
  const deezer = await deezerByName(name)
  if (deezer && deezer.fans < MIN_FANS) return `trop petit compte (${deezer.fans} fans)`
  return { id, name, genre, spotifyId }
}
await mkdir(OUTPUT_DIR, { recursive: true })
for (const file of (await readdir(SOURCE_DIR)).filter((f) => f.endsWith('.txt'))) {
  const id = file.replace('.txt', '')
  const output = `${OUTPUT_DIR}/${id}.json`
  const { info, days } = parse(await readText(`${SOURCE_DIR}/${file}`))
  let previous = { days: [] }
  try {
    previous = JSON.parse(await readText(output))
  } catch {
    // Nouveau festival.
  }
  const before = new Map(previous.days.flatMap((d) => d.stages.flatMap((s) => s.artists)).map((a) => [a.id, a]))
  const listed = days.flatMap((d) => d.stages.flatMap((s) => s.artists)).map((a) => a.id)
  const facts = await wikidataFacts([...new Set(listed.filter((i) => i && isMbid(i)))])
  const absent = []
  let kept = 0
  for (const day of days) {
    for (const stage of day.stages) {
      const artists = []
      for (const artist of stage.artists) {
        const result = await check(artist, before, facts).catch((err) => err.message)
        if (typeof result === 'string') absent.push(`${artist.name} : ${result}`)
        else artists.push(result)
      }
      stage.artists = artists
      kept += artists.length
    }
    day.stages = day.stages.filter((s) => s.artists.length > 0)
  }
  const edition = {
    id,
    name: info.nom,
    title: info.titre,
    year: info.annee,
    dates: info.dates,
    place: info.lieu,
    color: info.couleur,
    decor: info.dessin,
    days,
  }
  await writeFile(output, JSON.stringify(edition, null, 1) + '\n')
  console.log(`${info.nom} : ${kept} passages gardés, ${absent.length} absents.`)
  for (const line of absent) console.log(`  - ${line}`)
}
