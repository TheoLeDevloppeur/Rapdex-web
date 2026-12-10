/**
 * Relais de recherche MusicBrainz, hébergé sur Netlify (appelé par l'appli via /api/musicbrainz?query=…).
 *
 * Pourquoi : un navigateur ne peut pas envoyer de User-Agent qui identifie l'appli, et MusicBrainz
 * répond souvent 503 à ces requêtes anonymes. Ici, côté serveur, on s'identifie (« RapDex/1.0 »)
 * et Netlify garde les réponses en cache un jour : deux potes qui cherchent « Damso » = une seule requête.
 *
 * Variable d'environnement Netlify (optionnelle) : RAPDEX_CONTACT, une adresse ou URL de contact
 * que MusicBrainz demande dans le User-Agent.
 */

const json = (body, status, cache = 'no-store') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache === 'no-store' ? 'no-store' : 'public, max-age=3600',
      'Netlify-CDN-Cache-Control': cache === 'no-store' ? 'no-store' : 'public, s-maxage=86400, durable',
    },
  })

export default async (request) => {
  const query = new URL(request.url).searchParams.get('query')?.trim()
  if (!query || query.length > 200) return json({ error: 'Paramètre query manquant ou trop long.' }, 400)

  const contact = process.env.RAPDEX_CONTACT?.trim()
  const userAgent = contact ? `RapDex/1.0 ( ${contact} )` : 'RapDex/1.0'

  try {
    const response = await fetch(
      `https://musicbrainz.org/ws/2/artist?fmt=json&limit=15&query=${encodeURIComponent(query)}`,
      { headers: { 'User-Agent': userAgent, Accept: 'application/json' } },
    )
    const body = await response.text()
    // Les erreurs (503 surtout) ne sont pas mises en cache : l'appli réessaiera.
    return json(body, response.status, response.ok ? 'cache' : 'no-store')
  } catch {
    return json({ error: 'MusicBrainz injoignable.' }, 502)
  }
}
