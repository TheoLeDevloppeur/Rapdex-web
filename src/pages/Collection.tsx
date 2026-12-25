import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Card, MysteryCard } from '../components/Card'
import { Logo } from '../components/Logo'
import { GENRES, GENRE_INFO, genreWord, type Genre } from '../lib/genre'
import { getLastAdded, markLanded } from '../lib/lastAdded'
import { haptic, useReducedMotion } from '../lib/motion'
import { RARITIES, RARITY_LABELS, type Rarity } from '../lib/rarity'
import { nameContains } from '../lib/searchRanking'
import { VERSIONS, versionOf } from '../lib/version'
import { useCards } from '../lib/useCards'
import './Collection.css'

const plural = (n: number) => (n > 1 ? 'cartes' : 'carte')

/** Filtre par version : son niveau en texte (menu déroulant), « 0 » pour une carte classique (moins de 3 concerts). */
const versionKey = (timesSeen: number) => String(versionOf(timesSeen)?.level ?? 0)
const VERSION_FILTERS = [
  { value: '0', name: 'Classique' },
  ...VERSIONS.map((v) => ({ value: String(v.level), name: v.name })),
]

/** Ordre de la grille, gardé d'une visite à l'autre. */
type Sort = 'recent' | 'rarity' | 'name'
const SORT_KEY = 'rapdex-sort'
const SORTS = [
  { value: 'recent', label: 'Plus récentes d’abord', short: 'Récentes' },
  { value: 'rarity', label: 'Plus rares d’abord', short: 'Plus rares' },
  { value: 'name', label: 'Par nom (A → Z)', short: 'A → Z' },
]
const savedSort = (): Sort => {
  const value = localStorage.getItem(SORT_KEY)
  return value === 'rarity' || value === 'name' ? value : 'recent'
}

type PickerOption = { value: string; label: string; short: string; disabled?: boolean }

/**
 * Menu compact en forme de pastille : le texte court est affiché (« Genre », « Rap »),
 * un vrai menu déroulant invisible par-dessus s'occupe du toucher, du clavier et du lecteur d'écran.
 * Un filtre actif passe en clair, avec un point de sa couleur.
 */
export function Picker(props: {
  label: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  options: PickerOption[]
  color?: string
  icon?: boolean
}) {
  const { label, placeholder, value, onChange, options, color, icon } = props
  const current = options.find((o) => o.value === value)
  const active = placeholder !== undefined && value !== 'all'
  return (
    <label className={`picker${active ? ' active' : ''}${icon ? ' sort' : ''}`}>
      {icon && (
        <svg className="picker-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
        </svg>
      )}
      {color && <span className="picker-dot" style={{ background: color }} aria-hidden="true" />}
      <span className="picker-text" aria-hidden="true">
        {current?.short ?? placeholder}
      </span>
      <svg className="picker-chevron" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Collection() {
  const cards = useCards()
  const [query, setQuery] = useState('')
  const [genre, setGenre] = useState<Genre | 'all'>('all')
  const [rarity, setRarity] = useState<Rarity | 'all'>('all')
  const [version, setVersion] = useState('all')
  const [sort, setSort] = useState<Sort>(savedSort)
  function changeSort(value: Sort) {
    setSort(value)
    try {
      localStorage.setItem(SORT_KEY, value)
    } catch {
      // Stockage interdit : le tri vaut pour cette visite.
    }
  }
  const reduced = useReducedMotion()

  // Arrivée de la nouvelle carte (comme l'app Expo) : elle tombe dans la grille, le compteur
  // garde l'ancien total puis grossit et passe au nouveau à 560 ms, fin à 900 ms.
  const [newId] = useState(() => getLastAdded()?.id ?? null)
  const [pendingId, setPendingId] = useState(() => {
    const last = getLastAdded()
    return last && !last.landed ? last.id : null
  })
  const [bumped, setBumped] = useState(false)
  const landingId = pendingId && cards?.some((c) => c.id === pendingId) ? pendingId : null

  useEffect(() => {
    if (!landingId) return
    window.scrollTo(0, 0)
    const bump = setTimeout(() => {
      setBumped(true)
      if (!reduced) haptic.selection()
    }, reduced ? 0 : 560)
    const done = setTimeout(() => {
      markLanded()
      setPendingId(null)
    }, reduced ? 0 : 900)
    return () => {
      clearTimeout(bump)
      clearTimeout(done)
    }
  }, [landingId, reduced])

  // Pendant le chargement de la base (quelques millisecondes), on n'affiche rien.
  if (!cards) return <section className="screen collection" aria-busy="true" />

  // La dernière carte débloquée en premier.
  const collection = [...cards].reverse()
  const total = collection.length
  // Tant que la carte n'est pas tombée, le compteur affiche encore l'ancien total.
  const shownTotal = landingId && !bumped ? total - 1 : total
  const countBy = <K extends 'genre' | 'rarity'>(key: K, value: string) =>
    collection.filter((a) => a[key] === value).length
  const shown = collection.filter(
    (a) =>
      (genre === 'all' || a.genre === genre) &&
      (rarity === 'all' || a.rarity === rarity) &&
      (version === 'all' || versionKey(a.timesSeen) === version) &&
      nameContains(a.name, query),
  )
  // Tri : les plus récentes d'abord (ordre de base), les plus rares d'abord, ou par nom.
  if (sort === 'rarity') shown.sort((a, b) => RARITIES.indexOf(b.rarity) - RARITIES.indexOf(a.rarity))
  if (sort === 'name') shown.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }))
  const concerts = collection.reduce((sum, c) => sum + c.timesSeen, 0)
  const legendaries = countBy('rarity', 'legendaire')
  const icons = countBy('rarity', 'icone')
  const eternals = countBy('rarity', 'eternel')
  // Seulement ce qui apporte quelque chose : les concerts s'il y en a plus que de cartes
  // (artistes revus), les éternels, les icônes et les légendaires s'il y en a.
  const highlights = [
    concerts > total ? `${concerts} concerts` : null,
    eternals > 0 ? `${eternals} ${eternals > 1 ? 'éternels' : 'éternel'}` : null,
    icons > 0 ? `${icons} ${icons > 1 ? 'icônes' : 'icône'}` : null,
    legendaries > 0 ? `${legendaries} ${legendaries > 1 ? 'légendaires' : 'légendaire'}` : null,
  ].filter((h): h is string => h !== null)

  const searched = query.trim()
  // « Aucune carte rap légendaire pour l'instant. », « Aucune carte rap au nom de « Damso ». »
  const filterLabel = [
    genre !== 'all' ? genreWord(genre) : null,
    rarity !== 'all' ? RARITY_LABELS[rarity].toLowerCase() : null,
    VERSION_FILTERS.find((v) => v.value === version)?.name.toLowerCase(),
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <section className="screen collection">
      <header className="col-head">
        <Logo />
        <h1 className="counter">
          <b key={shownTotal} className={bumped && !reduced ? 'bump' : undefined}>
            {shownTotal}
          </b>{' '}
          {plural(shownTotal)}
        </h1>
        {highlights.length > 0 && <p className="col-stats">{highlights.join(' · ')}</p>}
      </header>

      {total === 0 ? (
        <div className="empty">
          <MysteryCard />
          <h2>
            Ta première carte <span>t'attend.</span>
          </h2>
          <ol className="steps">
            <li>
              <b>01</b> Va au concert
            </li>
            <li>
              <b>02</b> Ajoute l'artiste
            </li>
            <li>
              <b>03</b> Garde la carte
            </li>
          </ol>
          <Link to="/ajouter" className="btn-primary">
            Ajouter une carte
          </Link>
        </div>
      ) : (
        <>
          <div className="search">
            <label htmlFor="collection-search" className="visually-hidden">
              Chercher dans ta collection
            </label>
            <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-4-4" />
            </svg>
            <input
              id="collection-search"
              type="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              placeholder="Chercher dans ta collection"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // Les cartes sont déjà filtrées : « Rechercher » ferme juste le clavier du téléphone.
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </div>

          {/* Genre, rareté, version, tri : deux par ligne sur téléphone. Menus natifs (roue de sélection sur iPhone). */}
          <div className="filter-bar by-two">
            <Picker
              label="Filtrer par genre"
              placeholder="Genre"
              value={genre}
              onChange={(v) => setGenre(v as Genre | 'all')}
              color={genre === 'all' ? undefined : `var(--${genre})`}
              options={[
                { value: 'all', label: 'Tous les genres', short: 'Genre' },
                ...GENRES.map((g) => ({
                  value: g,
                  label: `${GENRE_INFO[g].label} (${countBy('genre', g)})`,
                  short: GENRE_INFO[g].label,
                  disabled: countBy('genre', g) === 0 && genre !== g,
                })),
              ]}
            />
            <Picker
              label="Filtrer par rareté"
              placeholder="Rareté"
              value={rarity}
              onChange={(v) => setRarity(v as Rarity | 'all')}
              color={rarity === 'all' ? undefined : `var(--${rarity})`}
              options={[
                { value: 'all', label: 'Toutes les raretés', short: 'Rareté' },
                ...RARITIES.map((r) => ({
                  value: r,
                  label: `${RARITY_LABELS[r]} (${countBy('rarity', r)})`,
                  short: RARITY_LABELS[r],
                  disabled: countBy('rarity', r) === 0 && rarity !== r,
                })),
              ]}
            />
            <Picker
              label="Filtrer par version"
              placeholder="Version"
              value={version}
              onChange={setVersion}
              options={[
                { value: 'all', label: 'Toutes les versions', short: 'Version' },
                ...VERSION_FILTERS.map(({ value, name }) => {
                  const count = collection.filter((c) => versionKey(c.timesSeen) === value).length
                  return { value, label: `${name} (${count})`, short: name, disabled: count === 0 && version !== value }
                }),
              ]}
            />
            <Picker
              label="Trier les cartes"
              value={sort}
              onChange={(v) => changeSort(v as Sort)}
              icon
              options={SORTS}
            />
          </div>

          {shown.length !== total && (
            <p className="filter-result">
              <span role="status">
                {shown.length} sur {total}
              </span>
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  setQuery('')
                  setGenre('all')
                  setRarity('all')
                  setVersion('all')
                }}
              >
                Tout afficher
              </button>
            </p>
          )}

          <ul className="grid">
            {shown.map((card) => (
              <li key={card.id}>
                <Link
                  to={`/carte/${card.id}`}
                  className={`card-link${card.id === landingId ? ' landing' : ''}`}
                  aria-label={`${card.id === newId ? 'Nouvelle carte, ' : ''}${card.name}, ${genreWord(card.genre)}, ${RARITY_LABELS[card.rarity].toLowerCase()}${card.timesSeen > 1 ? `, vu ${card.timesSeen} fois` : ''}${versionOf(card.timesSeen) ? `, version ${versionOf(card.timesSeen)?.name}` : ''}`}
                >
                  {card.id === newId && (
                    <span className="new-tag" aria-hidden="true">
                      NEW
                    </span>
                  )}
                  <Card artist={card} number={card.number} />
                </Link>
              </li>
            ))}
            {shown.length === 0 && (
              <li className="none">
                Aucune carte {filterLabel} {searched ? `au nom de « ${searched} »` : "pour l'instant"}.
              </li>
            )}
            <li>
              <Link to="/ajouter" className="slot">
                <span className="q" aria-hidden="true">
                  ?
                </span>
                Prochaine carte
              </Link>
            </li>
          </ul>
        </>
      )}
    </section>
  )
}
