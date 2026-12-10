/**
 * Relais Last.fm sur Netlify : /api/lastfm?query=… → auditeurs des artistes trouvés.
 * La clé reste ici, côté serveur : variable d'environnement Netlify LASTFM_API_KEY.
 * Netlify garde les réponses un jour en cache : la même recherche ne coûte qu'une requête.
 */
import { handleLastfm } from '../../server/lastfm.mjs'

export default async (request) => {
  const { status, body } = await handleLastfm(new URL(request.url), process.env.LASTFM_API_KEY)
  const cache = status === 200
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache ? 'public, max-age=3600' : 'no-store',
      'Netlify-CDN-Cache-Control': cache ? 'public, s-maxage=86400, durable' : 'no-store',
    },
  })
}
