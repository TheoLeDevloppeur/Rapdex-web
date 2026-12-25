import { useState } from 'react'
import { Link } from 'react-router'
import { Card, LockedCard } from '../components/Card'
import { Logo } from '../components/Logo'
import { genreWord } from '../lib/genre'
import { displayRarity, RARITIES, RARITY_LABELS, type Rarity } from '../lib/rarity'
import { useCards, useIndex, type CollectionCard } from '../lib/useCards'
import { Picker } from './Collection'
import './Collection.css'
import './Index.css'

/** Une case de l'Index : ta carte, ou une carte encore cachée. */
type Entry = { id: string; rarity: Rarity; card?: CollectionCard }

type Show = 'all' | 'owned' | 'missing'
const SHOWS = [
  { value: 'all', label: 'Toutes les cartes', short: 'Toutes' },
  { value: 'owned', label: 'Mes cartes', short: 'Obtenues' },
  { value: 'missing', label: 'Pas encore obtenues', short: 'À trouver' },
]

/**
 * Index : toutes les cartes du jeu, exactement la table « artists » de la base, rangées de la plus rare à la
 * plus courante. Celles que tu n'as pas sont grisées, nom caché (« ??? ») : touche-la pour ouvrir l'ajout.
 * Une carte que le script de nuit n'a pas encore vérifiée (ou a refusée) reste dans ta collection seulement.
 * Rien n'est demandé au réseau pour les cartes cachées (pas de photo).
 */
export function Index() {
  const cards = useCards()
  const artists = useIndex()
  const [rarity, setRarity] = useState<Rarity | 'all'>('all')
  const [show, setShow] = useState<Show>('all')

  if (!cards || !artists) return <section className="screen collection" aria-busy="true" />

  const owned = new Map(cards.map((c) => [c.id, c]))
  const entries: Entry[] = [...artists.values()].map((a) => ({
    id: a.id,
    rarity: displayRarity(a),
    card: owned.get(a.id),
  }))
  // De la plus rare à la plus courante ; dans une rareté, tes cartes d'abord (par nom), puis les cachées.
  entries.sort(
    (a, b) =>
      RARITIES.indexOf(b.rarity) - RARITIES.indexOf(a.rarity) ||
      Number(!a.card) - Number(!b.card) ||
      (a.card && b.card ? a.card.name.localeCompare(b.card.name, 'fr', { sensitivity: 'base' }) : 0),
  )

  const total = entries.length
  const found = entries.filter((e) => e.card).length
  // Arrondi vers le bas : 100 % seulement quand il ne manque plus rien.
  const percent = total ? Math.floor((found / total) * 100) : 0
  const countOf = (r: Rarity) => entries.filter((e) => e.rarity === r)
  const shown = entries.filter(
    (e) =>
      (rarity === 'all' || e.rarity === rarity) &&
      (show === 'all' || (show === 'owned') === Boolean(e.card)),
  )

  return (
    <section className="screen collection index">
      <header className="col-head">
        <Logo />
        <h1 className="counter">
          <b>{found}</b> / {total}
        </h1>
        <p className="col-stats">Index · {percent} % des cartes trouvées</p>
        <div
          className="index-progress"
          role="progressbar"
          aria-label="Cartes trouvées"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={found}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
      </header>

      <div className="filter-bar">
        <Picker
          label="Filtrer par rareté"
          placeholder="Rareté"
          value={rarity}
          onChange={(v) => setRarity(v as Rarity | 'all')}
          color={rarity === 'all' ? undefined : `var(--${rarity})`}
          options={[
            { value: 'all', label: 'Toutes les raretés', short: 'Rareté' },
            ...[...RARITIES].reverse().map((r) => {
              const all = countOf(r)
              const mine = all.filter((e) => e.card).length
              return {
                value: r,
                label: `${RARITY_LABELS[r]} (${mine} / ${all.length})`,
                short: RARITY_LABELS[r],
                disabled: all.length === 0 && rarity !== r,
              }
            }),
          ]}
        />
        <Picker
          label="Afficher"
          placeholder="Toutes"
          value={show}
          onChange={(v) => setShow(v as Show)}
          options={SHOWS}
        />
      </div>

      {shown.length !== total && (
        <p className="filter-result">
          {shown.length} sur {total}
          <button
            type="button"
            className="text-link"
            onClick={() => {
              setRarity('all')
              setShow('all')
            }}
          >
            Tout afficher
          </button>
        </p>
      )}

      <ul className="grid">
        {shown.map((entry) => (
          <li key={entry.id}>
            {entry.card ? (
              <Link
                to={`/carte/${entry.id}`}
                className="card-link"
                aria-label={`${entry.card.name}, ${genreWord(entry.card.genre)}, ${RARITY_LABELS[entry.rarity].toLowerCase()}`}
              >
                <Card artist={entry.card} number={entry.card.number} />
              </Link>
            ) : (
              <Link
                to="/ajouter"
                className="card-link"
                aria-label={`Carte ${RARITY_LABELS[entry.rarity].toLowerCase()} pas encore obtenue : ajouter une carte`}
              >
                <LockedCard id={entry.id} rarity={entry.rarity} />
              </Link>
            )}
          </li>
        ))}
        {shown.length === 0 && <li className="none">Aucune carte ici pour l'instant.</li>}
      </ul>
    </section>
  )
}
