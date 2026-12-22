import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArtistAvatar } from '../components/ArtistAvatar'
import { Booster, type BoosterInfo } from '../components/Booster'
import { FestivalPicks } from '../components/FestivalPicks'
import { EditionList, FestivalProgram } from '../components/FestivalProgram'
import { Reveal, type RevealInfo } from '../components/Reveal'
import { badgesWon } from '../lib/badges'
import {
  addCard,
  addCards,
  checkDeaths,
  fillMissingPhotos,
  getStoredCard,
  undoAdd,
  undoAdds,
  type Added,
  type NewCard,
  type StoredCard,
} from '../lib/db'
import { editionById, searchEdition, type EditionArtist } from '../lib/editions'
import { checkArtists, OLDEST_YEAR } from '../lib/eligibility'
import { useFestival } from '../lib/festival'
import type { Genre } from '../lib/genre'
import { clearLastAdded, setLastAdded } from '../lib/lastAdded'
import { haptic } from '../lib/motion'
import { guessGenre, type MbArtist } from '../lib/musicbrainz'
import { findArtistInfoQuickly } from '../lib/photo'
import { displayRarity, RARITIES } from '../lib/rarity'
import { fold } from '../lib/searchRanking'
import { showToast } from '../lib/toast'
import { useArtistSearch, type SearchState } from '../lib/useArtistSearch'
import { useCards } from '../lib/useCards'
import { findBySpotifyIds, ownerOf } from '../lib/wikidataFame'
import './Ajouter.css'

const ERROR_TEXT = {
  offline: "Pas de réseau. La recherche a besoin d'internet : réessaie une fois connecté.",
  busy: 'MusicBrainz est débordé en ce moment. Réessaie dans quelques secondes.',
  unknown: "La recherche n'a pas marché. Réessaie dans un instant.",
}

/** Carte refusée (voir eligibility.ts). */
const REFUSED = {
  'not-music': (name: string) => `${name} n'est pas un artiste de musique : pas de carte possible.`,
  'too-old': (name: string) => `${name} a quitté la scène avant ${OLDEST_YEAR} : trop tôt pour avoir une carte.`,
  'not-spotify': (name: string) => `${name} n'est pas sur Spotify : pas de carte possible.`,
  'too-small': (name: string) => `${name} n'a pas encore assez d'auditeurs pour avoir une carte.`,
  'no-release': (name: string) => `${name} n'a encore rien sorti sur Spotify : pas de carte possible.`,
  unchecked: (name: string) => `${name} n'est pas sur Spotify : pas de carte possible.`,
}

/** Ce qu'il faut pour ajouter une carte : un résultat de recherche ou une carte déjà dans la collection. */
type Addable = {
  id: string
  name: string
  genre: Genre
  spotifyId?: string
  fromCatalog?: boolean
  /** Au programme d'un booster de festival : déjà vérifié à la main, rien à redemander. */
  inEdition?: boolean
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

const isMbid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)

/**
 * L'artiste à qui appartient vraiment le compte Spotify du résultat touché, d'après Wikidata.
 * Deux artistes du même nom (le rappeur Future et un groupe italien) : la recherche a pu donner le
 * compte (et la photo) de l'un à l'autre ; la carte va à celui que la photo montre.
 * Wikidata muet ou sans avis : le résultat touché, tel quel.
 */
async function rightArtist(picked: Addable): Promise<Addable> {
  if (!picked.spotifyId || !(isMbid(picked.id) || picked.id.startsWith('spotify:'))) return picked
  const linked = (await findBySpotifyIds([picked.spotifyId])).get(picked.spotifyId)
  const owner = ownerOf(linked)
  if (!owner || owner === picked.id) return picked
  return {
    ...picked,
    id: owner,
    name: linked?.name ?? picked.name,
    genre: linked?.description ? guessGenre({ name: picked.name, disambiguation: linked.description }) : picked.genre,
    fromCatalog: false,
  }
}

export function Ajouter() {
  const [query, setQuery] = useState('')
  const festival = useFestival()
  /** Booster de festival ouvert : son programme s'affiche, et la recherche y cherche d'abord. */
  const edition = festival.active ? editionById(festival.edition) : undefined
  const [beyondFor, setBeyondFor] = useState<string | null>(null)
  const inEdition = edition && beyondFor !== query ? searchEdition(edition, query) : []
  const { state, retry, searchEverywhere } = useArtistSearch(inEdition.length > 0 ? '' : query)
  const cards = useCards()
  const owned = new Map(cards?.map((c) => [c.id, c]))

  const [reveal, setReveal] = useState<RevealInfo | null>(null)
  /** De quoi annuler le dernier ajout : la carte telle qu'elle était avant (rien si elle était nouvelle). */
  const [undo, setUndo] = useState<{ id: string; previous: StoredCard | undefined } | null>(null)
  /** L'artiste en cours d'ajout (le temps de trouver sa photo). */
  const [savingId, setSavingId] = useState<string | null>(null)
  const saving = savingId !== null

  const [booster, setBooster] = useState<BoosterInfo | null>(null)
  /** De quoi annuler tout l'ajout du festival, et rendre la sélection. */
  const [festivalUndo, setFestivalUndo] = useState<{ added: Added[]; picks: NewCard[] } | null>(null)
  const [validating, setValidating] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  /**
   * L'artiste à ajouter pour ce résultat touché, ou undefined s'il est refusé (un message dit pourquoi).
   */
  async function checkPicked(picked: Addable): Promise<Addable | undefined> {
    // Le compte Spotify montré appartient à un autre artiste du même nom (le rappeur Future, pas le
    // groupe italien) : la carte va à celui-là, c'est lui que la photo montre. Une carte déjà dans la
    // collection a été vérifiée au lancement (fixSpotifyOwners) : son +1 est immédiat.
    const artist = owned.has(picked.id) || picked.inEdition ? picked : await rightArtist(picked)
    const before = owned.get(artist.id)
    // Nouvelle carte : seulement un artiste de musique sur Spotify qu'on a pu voir en concert (déjà
    // vérifié par la recherche, d'où une réponse immédiate ; voir eligibility.ts). Un artiste du
    // catalogue a été vérifié par le calcul quotidien, un artiste d'un booster par scripts/festivals.mjs :
    // pas besoin de recommencer.
    if (!before && !artist.fromCatalog && !artist.inEdition) {
      const onSpotify = new Set(artist.spotifyId ? [artist.id] : [])
      const verdict = (await checkArtists([{ id: artist.id, name: artist.name }], { onSpotify })).get(artist.id)
      if (verdict && verdict !== 'ok') return void showToast(REFUSED[verdict](artist.name))
    }
    return { ...artist, genre: before?.genre ?? artist.genre, spotifyId: before?.spotifyId ?? artist.spotifyId }
  }

  /** Mode festival : un toucher met l'artiste dans la sélection (ou l'en retire), sans rien ajouter encore. */
  async function pick(picked: Addable) {
    if (!cards || saving) return
    if (festival.has(picked.id)) return festival.remove(picked.id)
    setSavingId(picked.id)
    try {
      const artist = await checkPicked(picked)
      if (!artist) return void haptic.warning()
      const { id, name, genre, spotifyId } = artist
      const before = owned.get(id)
      if (festival.has(id)) showToast(`${name} est déjà dans ta sélection`)
      else {
        haptic.light()
        festival.add({ id, name, genre, spotifyId, photo: before?.photo, death: before?.death })
        // Photo et date de décès cherchées pendant que tu choisis la suite : le paquet s'ouvre sans attendre.
        if (!before) void findArtistInfoQuickly(id).then((info) => info && festival.complete(id, info))
      }
      // Prêt pour l'artiste suivant (sauf si on a déjà commencé à le taper).
      setQuery((now) => (now === query ? '' : now))
      if (query) input.current?.focus()
    } catch {
      showToast("L'artiste n'a pas pu être vérifié. Réessaie dans un instant.")
    } finally {
      setSavingId(null)
    }
  }

  /** Mode festival : ajoute toute la sélection, puis ouvre le paquet. */
  async function validate() {
    const { picks } = festival
    if (!cards || validating || saving || picks.length === 0) return
    setValidating(true)
    try {
      const added = await addCards(picks)
      const isNew = new Set(added.filter((a) => a.result === 'new').map((a) => a.id))
      const rarityOfPick = (p: NewCard) => owned.get(p.id)?.rarity ?? displayRarity(p.id, undefined, p.death)
      const newCards = picks
        .filter((p) => isNew.has(p.id))
        .map((p, i) => ({ artist: { ...p, rarity: rarityOfPick(p) }, number: cards.length + 1 + i }))
        // La plus rare sort en dernier.
        .sort((a, b) => RARITIES.indexOf(a.artist.rarity) - RARITIES.indexOf(b.artist.rarity))
      const best = newCards.at(-1)
      if (best) setLastAdded(best.artist.id)
      void fillMissingPhotos()
      void checkDeaths()
      setFestivalUndo({ added, picks })
      setBooster({
        edition,
        cards: newCards,
        again: picks
          .filter((p) => !isNew.has(p.id))
          .map((p) => ({ id: p.id, name: p.name, timesSeen: (owned.get(p.id)?.timesSeen ?? 0) + 1 })),
        badges: badgesWon(cards, ...picks.map((p) => ({ id: p.id, genre: p.genre, rarity: rarityOfPick(p) }))),
      })
      festival.replace([])
      festival.setActive(false)
      setQuery('')
    } catch {
      // Stockage du téléphone indisponible : rien n'a été ajouté, la sélection reste.
      showToast("Les cartes n'ont pas pu être ajoutées. Réessaie dans un instant.")
    } finally {
      setValidating(false)
    }
  }

  /** « Tout annuler » : la collection redevient comme avant, la sélection revient pour être corrigée. */
  async function cancelFestival() {
    if (!festivalUndo) return
    try {
      await undoAdds(festivalUndo.added)
    } catch {
      return showToast("L'ajout n'a pas pu être annulé. Réessaie dans un instant.")
    }
    festivalUndo.added.forEach((a) => clearLastAdded(a.id))
    festival.replace(festivalUndo.picks)
    festival.setActive(true)
    setFestivalUndo(null)
    setBooster(null)
    showToast('Ajout annulé, ta sélection est revenue')
  }

  /**
   * Un toucher sur un résultat ajoute la carte.
   * Le genre est deviné automatiquement (voir guessGenre) ; un artiste déjà vu garde le sien.
   * Nouvelle carte : on cherche d'abord sa photo Wikimedia (4 s au plus) pour que la révélation l'affiche.
   */
  async function add(picked: Addable) {
    if (!cards || saving) return
    setSavingId(picked.id)
    try {
      const artist = await checkPicked(picked)
      if (!artist) return
      const { genre, spotifyId } = artist
      const before = owned.get(artist.id)
      const previous = await getStoredCard(artist.id)
      // Photo Wikimedia : gardée pour le hors-ligne (la photo Spotify, elle, n'est jamais gardée).
      // Nouvelle carte : photo Wikimedia et date de décès, lues ensemble sur sa fiche Wikidata.
      const info = before ? undefined : await findArtistInfoQuickly(artist.id)
      const photo = before ? before.photo : info?.photo
      const death = before ? before.death : info?.death
      const result = await addCard({ id: artist.id, name: artist.name, genre, photo, spotifyId, death })
      // Une nouvelle carte « atterrira » dans la collection, avec l'étiquette NEW.
      if (result === 'new') setLastAdded(artist.id)
      // Photo pas trouvée à temps : on la cherche en arrière-plan.
      if (photo === undefined) void fillMissingPhotos()
      if (death === undefined) void checkDeaths()
      setUndo({ id: artist.id, previous })
      const rarity = before?.rarity ?? displayRarity(artist.id, undefined, death)
      setReveal({
        // Artiste déjà vu : sa carte garde la rareté figée à l'obtention, et ses photos.
        artist: {
          id: artist.id,
          name: artist.name,
          genre,
          rarity,
          photo,
          ownPhoto: before?.ownPhoto,
          spotifyId,
          death,
        },
        number: before?.number ?? cards.length + 1,
        result,
        timesSeen: (before?.timesSeen ?? 0) + 1,
        total: result === 'new' ? cards.length + 1 : cards.length,
        unlockedAt: before?.unlockedAt,
        badges: badgesWon(cards, { id: artist.id, genre, rarity }),
      })
    } catch {
      // Stockage du téléphone indisponible (navigation privée, plein…) : rien n'a été ajouté.
      showToast("La carte n'a pas pu être ajoutée. Réessaie dans un instant.")
    } finally {
      setSavingId(null)
    }
  }

  function another() {
    setReveal(null)
    setQuery('')
  }

  /** Mauvais artiste touché : on revient à la recherche, avec le même texte pour choisir le bon. */
  async function cancelAdd() {
    if (!undo) return
    await undoAdd(undo.id, undo.previous)
    clearLastAdded(undo.id)
    setUndo(null)
    setReveal(null)
    showToast(undo.previous ? 'Concert retiré' : 'Ajout annulé, la carte est retirée')
  }

  // Homonymes obscurs (voir searchRanking.ts, règle 5) : derrière un bouton, sauf s'ils sont déjà dans la collection.
  const results = state.status === 'done' ? state.results : []
  const isOther = (a: MbArtist) => a.secondary && !owned.has(a.id)
  const main = results.filter((a) => !isOther(a))
  const others = results.filter(isOther)
  // Le bouton se referme dès que la recherche change.
  const [showOthersFor, setShowOthersFor] = useState<string | null>(null)
  const showOthers = showOthersFor === query

  // Recherche vide : les artistes vus récemment, pour compter un concert de plus en un toucher.
  const recent = cards ? [...cards].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)).slice(0, 5) : []

  // Pendant la recherche (ou sans réseau) : tout de suite, les artistes de ta collection qui correspondent.
  const typed = fold(query.trim())
  const waiting = state.status === 'loading' || state.status === 'error'
  const mine =
    waiting && cards
      ? cards
          .filter((c) => fold(c.name).split(/[^a-z0-9]+/).some((word) => word.startsWith(typed)) || fold(c.name).startsWith(typed))
          .sort((a, b) => b.timesSeen - a.timesSeen)
          .slice(0, 3)
      : []

  function renderCard(card: StoredCard) {
    return renderRow(
      card,
      <span className="result-details">
        Vu {card.timesSeen}× · dernier ajout le {shortDate(card.lastSeenAt)}
      </span>,
      // Ta photo du concert d'abord, sinon Spotify, sinon la photo Wikimedia.
      <ArtistAvatar
        name={card.name}
        genre={card.genre}
        lookup={card.ownPhoto ? undefined : { id: card.id, spotifyId: card.spotifyId }}
        fallback={card.ownPhoto ?? card.photo?.url}
      />,
    )
  }

  function renderRow(artist: Addable, details: ReactNode, avatar: ReactNode) {
    const card = owned.get(artist.id)
    const genre = card?.genre ?? artist.genre
    const busy = savingId === artist.id
    const picked = festival.active && festival.has(artist.id)
    return (
      <li key={artist.id}>
        <button
          type="button"
          className={`result${picked ? ' picked' : ''}`}
          onClick={() => (festival.active ? pick(artist) : add(artist))}
          disabled={saving}
          aria-busy={busy}
          aria-pressed={festival.active ? picked : undefined}
          style={{ '--g': `var(--${genre})` } as CSSProperties}
        >
          {avatar}
          <span className="result-text">
            <span className="t-item">{artist.name}</span>
            {details}
          </span>
          <span className={`result-action${card ? ' again' : ''}${picked ? ' picked' : ''}`} aria-hidden="true">
            {busy ? (
              <span className="spinner" />
            ) : picked ? (
              <svg viewBox="0 0 24 24">
                <path d="M5 13l5 5L19 7" />
              </svg>
            ) : card ? (
              '+1'
            ) : (
              '+'
            )}
          </span>
        </button>
      </li>
    )
  }

  function renderResult(artist: MbArtist) {
    const card = owned.get(artist.id)
    // Seulement le pays de l'artiste : FR, US, UK… ou rien (MusicBrainz écrit GB pour le Royaume-Uni)
    const country = artist.country === 'GB' ? 'UK' : artist.country
    return renderRow(
      { ...artist, spotifyId: artist.spotify?.id },
      <>
        {country && <span className="result-details">{country}</span>}
        {card && <span className="result-owned">Dans ta collection · vu {card.timesSeen}×</span>}
      </>,
      <ArtistAvatar name={artist.name} genre={card?.genre ?? artist.genre} spotify={artist.spotify} />,
    )
  }

  /** Un artiste au programme du festival. Photos du catalogue seulement : la liste est longue. */
  function renderEditionArtist({ id, name, genre, spotifyId }: EditionArtist) {
    const card = owned.get(id)
    return renderRow(
      { id, name, genre, spotifyId, inEdition: true },
      card && <span className="result-owned">Dans ta collection · vu {card.timesSeen}×</span>,
      <ArtistAvatar
        name={name}
        genre={card?.genre ?? genre}
        lookup={card?.ownPhoto ? undefined : { id, spotifyId, catalogOnly: true }}
        fallback={card?.ownPhoto ?? card?.photo?.url}
      />,
    )
  }

  /** Rien de cherché : ni recherche en cours, ni artiste trouvé au programme. */
  const idle = state.status === 'idle' && inEdition.length === 0

  return (
    <section className={`screen add${festival.active ? ' festival' : ''}`}>
      <header className="screen-head">
        {festival.active ? (
          <>
            <div className="fest-head">
              <p className="t-label">{edition ? `Booster ${edition.name}` : 'Mode festival'}</p>
              <button type="button" className="text-link" onClick={() => festival.setActive(false)}>
                Quitter
              </button>
            </div>
            <h1 className="t-title">J'ai vu ces artistes</h1>
          </>
        ) : (
          <>
            <p className="t-label">Nouvelle carte</p>
            <h1 className="t-title">J'ai vu cet artiste</h1>
          </>
        )}
      </header>

      <div className="search">
        <label htmlFor="search" className="visually-hidden">
          Nom de l'artiste
        </label>
        <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-4-4" />
        </svg>
        <input
          ref={input}
          id="search"
          type="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder="Rappeur, chanteuse, DJ…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setBeyondFor(null)
          }}
          autoFocus
        />
      </div>

      {festival.active && <FestivalPicks picks={festival.picks} onRemove={festival.remove} />}

      {inEdition.length > 0 && (
        <>
          <ul className="results" aria-label={`Au programme de ${edition?.name}`}>
            {inEdition.map(renderEditionArtist)}
          </ul>
          <button type="button" className="more-results" onClick={() => setBeyondFor(query)}>
            Quelqu'un d'autre ? Chercher partout
          </button>
        </>
      )}

      <SearchStatus
        state={state}
        query={query}
        festival={festival.active}
        edition={edition !== undefined}
        started={festival.picks.length > 0 || inEdition.length > 0}
        onRetry={retry}
      />

      {edition && idle && (
        <FestivalProgram key={edition.id} edition={edition} isPicked={festival.has} renderArtist={renderEditionArtist} />
      )}

      {!festival.active && idle && (
        <button
          type="button"
          className="fest-entry"
          // Une sélection commencée se reprend là où elle était (booster de festival compris).
          onClick={() => festival.open(festival.picks.length > 0 ? festival.edition : undefined)}
        >
          <svg viewBox="0 0 44 44" aria-hidden="true">
            <g fill="currentColor" stroke="var(--encre)" strokeWidth="2">
              <rect x="13" y="8" width="18" height="27" rx="3" transform="rotate(-20 22 38)" />
              <rect x="13" y="8" width="18" height="27" rx="3" transform="rotate(20 22 38)" />
              <rect x="13" y="7" width="18" height="27" rx="3" />
            </g>
          </svg>
          <span>
            <strong>Mode festival</strong>
            <small>
              {festival.picks.length > 0
                ? `Reprendre ta sélection : ${festival.picks.length} artiste${festival.picks.length > 1 ? 's' : ''}`
                : 'Plusieurs artistes vus ? Ajoute-les ensemble et ouvre le paquet.'}
            </small>
          </span>
        </button>
      )}

      {!edition && idle && (
        <EditionList
          onOpen={({ id }) => {
            festival.open(id)
            // Le clavier du téléphone cacherait le programme.
            input.current?.blur()
            window.scrollTo(0, 0)
          }}
        />
      )}

      {mine.length > 0 && (
        <section className="recent" aria-labelledby="mine-title">
          <h2 id="mine-title" className="t-label">
            Dans ta collection
          </h2>
          <ul className="results">{mine.map(renderCard)}</ul>
        </section>
      )}

      {state.status === 'loading' && (
        <ul className="results" aria-hidden="true">
          {[0, 1, 2].slice(0, mine.length > 0 ? 2 : 3).map((i) => (
            <li key={i} className="result skeleton" />
          ))}
        </ul>
      )}

      {!edition && idle && recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-title">
          <h2 id="recent-title" className="t-label">
            {festival.active ? 'Déjà dans ta collection' : 'Revu en concert ? +1 en un toucher'}
          </h2>
          <ul className="results">{recent.map(renderCard)}</ul>
        </section>
      )}

      {state.status === 'done' && state.results.length > 0 && (
        <>
          <ul
            className="results"
            aria-label={
              festival.active
                ? 'Résultats : touche un artiste pour le mettre dans ta sélection'
                : 'Résultats : touche un artiste pour ajouter sa carte'
            }
            aria-busy={state.refining}
          >
            {main.map((artist) => renderResult(artist))}
          </ul>

          {state.source === 'catalog' && !state.refining && (
            <button type="button" className="more-results" onClick={searchEverywhere}>
              Ce n'est pas lui ? Chercher partout
            </button>
          )}

          {others.length > 0 &&
            (showOthers ? (
              <section className="other-results" aria-labelledby="other-results-title">
                <h2 id="other-results-title" className="t-label">
                  Autres résultats
                </h2>
                <ul className="results">{others.map((artist) => renderResult(artist))}</ul>
              </section>
            ) : (
              <button type="button" className="more-results" onClick={() => setShowOthersFor(query)}>
                Ce n'est pas lui ? Voir les autres résultats ({others.length})
              </button>
            ))}
        </>
      )}

      {festival.active && festival.picks.length > 0 && (
        <div className="fest-bar">
          <button type="button" className="btn-primary" onClick={() => void validate()} disabled={saving || validating}>
            Ajouter {festival.picks.length} artiste{festival.picks.length > 1 ? 's' : ''}
          </button>
        </div>
      )}

      {reveal && <Reveal info={reveal} onAnother={another} onUndo={() => void cancelAdd()} />}
      {booster && (
        <Booster
          info={booster}
          onAnother={() => {
            setBooster(null)
            festival.setActive(true)
          }}
          onUndo={() => void cancelFestival()}
        />
      )}
    </section>
  )
}

function SearchStatus({
  state,
  query,
  festival,
  edition,
  started,
  onRetry,
}: {
  state: SearchState
  query: string
  festival: boolean
  /** Un booster de festival est ouvert, avec son programme. */
  edition: boolean
  /** Mode festival : au moins un artiste choisi (ou trouvé au programme). */
  started: boolean
  onRetry: () => void
}) {
  let content: ReactNode = null
  if (state.status === 'idle' && festival) {
    // Une fois la sélection commencée, le geste est compris : la place va aux artistes.
    content = !started && (
      <p className="t-body-small">
        {edition
          ? "Touche chaque artiste que tu as vu, jour par jour. Il manque quelqu'un ? Cherche son nom."
          : 'Cherche et touche chaque artiste que tu as vu. Ta sélection reste là toute la journée, même appli fermée.'}
      </p>
    )
  } else if (state.status === 'idle') {
    content = <p className="t-body-small">Tape le nom de l'artiste que tu as vu en concert.</p>
  } else if (state.status === 'loading') {
    content = <p className="visually-hidden">Recherche…</p>
  } else if (state.status === 'done' && state.results.length === 0) {
    content = (
      <p className="t-body-small">
        Aucun artiste trouvé pour « {query.trim()} ». Vérifie l'orthographe ou essaie son nom de scène.
      </p>
    )
  } else if (state.status === 'done') {
    content = (
      <p className="t-body-small">
        {festival
          ? "Touche l'artiste que tu as vu pour le mettre dans ta sélection."
          : "Touche l'artiste que tu as vu pour ajouter sa carte."}
      </p>
    )
  } else if (state.status === 'error') {
    content = (
      <div className="search-error">
        <p className="t-body-small">{ERROR_TEXT[state.kind]}</p>
        <button type="button" className="btn-ghost" onClick={onRetry}>
          Réessayer
        </button>
      </div>
    )
  }
  return (
    <div className="search-status" aria-live="polite">
      {content}
    </div>
  )
}
