import type { NewCard } from '../lib/db'
import { ArtistAvatar } from './ArtistAvatar'
import './FestivalPicks.css'

/**
 * Mode festival : les artistes choisis, sous le champ de recherche (toujours visibles quand le clavier
 * du téléphone est ouvert). Le dernier choisi est en premier ; un toucher le retire.
 */
export function FestivalPicks({ picks, onRemove }: { picks: NewCard[]; onRemove: (id: string) => void }) {
  if (picks.length === 0) return null
  return (
    <section className="picks" aria-labelledby="picks-title">
      <h2 id="picks-title" className="t-label" aria-live="polite">
        Ta sélection · {picks.length}
      </h2>
      <ul>
        {[...picks].reverse().map((p) => (
          <li key={p.id}>
            <button type="button" className="pick" onClick={() => onRemove(p.id)} aria-label={`Retirer ${p.name} de la sélection`}>
              <ArtistAvatar
                name={p.name}
                genre={p.genre}
                lookup={{ id: p.id, spotifyId: p.spotifyId }}
                fallback={p.photo?.url}
              />
              <span>{p.name}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
