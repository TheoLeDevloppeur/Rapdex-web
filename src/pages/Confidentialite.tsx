import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../lib/auth'
import './Confidentialite.css'
import './Detail.css'

/** À changer à chaque modification du texte. */
const UPDATED = '26 décembre 2026'

/**
 * Qui répond de RapDex et comment le joindre (demandé par la loi suisse, art. 19 LPD). Pour l'instant le compte
 * GitHub du projet, déjà public ; à remplacer par un nom et une adresse e-mail de contact.
 */
const OWNER = 'TheoLeDevloppeur'
const CONTACT = 'https://github.com/TheoLeDevloppeur/Rapdex-web/issues'

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener">
    {children}
  </a>
)

/**
 * Confidentialité et crédits. Ce texte décrit ce que fait vraiment le code : à relire quand on change ce qui est
 * enregistré (supabase/schema.sql, lib/db.ts), la connexion (lib/auth.ts) ou les services appelés.
 */
export function Confidentialite() {
  // Lisible sans compte, depuis l'écran de connexion.
  const signedOut = useAuth().status === 'signed-out'
  return (
    <article className="screen legal">
      <Link to={signedOut ? '/' : '/profil'} state={{ back: true }} className="back-link">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" />
        </svg>
        {signedOut ? 'Connexion' : 'Profil'}
      </Link>
      <header className="screen-head">
        <h1 className="t-title">Confidentialité et crédits</h1>
        <p className="t-label">Mis à jour le {UPDATED}</p>
      </header>

      <section>
        <h2 className="t-heading">En bref</h2>
        <ul>
          <li>Pas de pub, pas de statistiques de visite, pas de revente de données.</li>
          <li>Il faut un compte : ta collection y est sauvegardée en ligne.</li>
          <li>Tu peux supprimer ton compte et sa sauvegarde depuis ton profil.</li>
          <li>Tes amis voient tes cartes, jamais tes lieux ni tes souvenirs.</li>
        </ul>
      </section>

      <section>
        <h2 className="t-heading">Qui s'en occupe</h2>
        <p>
          RapDex est un projet personnel et gratuit de {OWNER}, en Suisse. Une question, une demande sur tes données :{' '}
          <Out href={CONTACT}>écris sur la page GitHub du projet</Out>. Cette page est publique : n'y mets rien de privé.
        </p>
      </section>

      <section>
        <h2 className="t-heading">Sur ton appareil</h2>
        <p>
          Tes cartes, ton carnet de concerts, tes réglages, tes dernières recherches, et une copie des artistes et de leurs
          photos pour que l'appli marche sans réseau. Connecté : aussi ta session, et une copie des cartes de tes amis. Tes
          cartes restent sur l'appareil après une déconnexion ou la suppression du compte.
        </p>
        <p>
          Les photos de concert que tu ajoutes ne quittent jamais ton appareil. RapDex n'utilise pas de cookies publicitaires
          ni de traceurs : seulement ce qu'il faut pour fonctionner. Effacer les données du site dans ton navigateur efface
          tout ça.
        </p>
      </section>

      <section>
        <h2 className="t-heading">Dans ton compte</h2>
        <p>Pour sauvegarder ta collection et te relier à tes amis, la base de RapDex garde :</p>
        <ul>
          <li>
            ce que transmet le service avec lequel tu te connectes (Discord, Google ou Apple) : ton identifiant, ton nom ou
            pseudo, ton avatar et ton adresse e-mail. Avec Google, seul ton prénom est affiché, et tu peux choisir un pseudo
            à la place ;
          </li>
          <li>
            si tu t'inscris avec un e-mail : ton adresse, ton pseudo et ton mot de passe, gardé sous une forme illisible,
            même pour RapDex ;
          </li>
          <li>tes cartes et ton carnet : dates, lieux et souvenirs ;</li>
          <li>ton code ami, ton lien d'invitation, tes amis et tes demandes d'ami.</li>
        </ul>
        <p>
          RapDex ne montre ton adresse e-mail à personne et ne t'écrit que pour les codes que tu demandes : inscription ou
          mot de passe oublié.
        </p>
        <p>
          Tes amis acceptés voient ton pseudo, ton avatar, tes cartes, leur date et ton nombre de concerts. Quelqu'un qui
          utilise ton code ami voit ton pseudo et ton avatar.
        </p>
      </section>

      <section>
        <h2 className="t-heading">Combien de temps</h2>
        <p>
          Tant que ton compte existe. Une carte retirée perd ses lieux et ses souvenirs ; il en reste la date et le nom de
          l'artiste, pour la retirer aussi de tes autres appareils. « Supprimer mon compte », dans ton profil, efface tout de
          la base ; une copie de secours de l'hébergeur peut exister encore quelque temps.
        </p>
      </section>

      <section>
        <h2 className="t-heading">Les services utilisés</h2>
        <p>
          Comme pour tout site, un service auquel ton appareil se connecte voit ton adresse IP. Plusieurs sont des sociétés
          américaines : des données peuvent être traitées aux États-Unis.
        </p>
        <ul>
          <li>GitHub : héberge l'appli.</li>
          <li>Supabase : les comptes, les cartes sauvegardées et la liste des artistes.</li>
          <li>Discord, Google ou Apple, selon ton choix : la connexion et l'avatar.</li>
          <li>Un service d'envoi d'e-mails : ton adresse, seulement si tu demandes un code.</li>
          <li>
            Cloudflare : le relais qui interroge Spotify et Deezer. Ils reçoivent le nom d'artiste cherché, pas ton identité.
          </li>
          <li>Spotify et Wikimedia : les photos des artistes, chargées directement chez eux.</li>
          <li>MusicBrainz et Wikidata : le nom tapé quand la recherche va plus loin que la liste de RapDex.</li>
        </ul>
        <p>
          Les artistes trouvés par une recherche complète, ou ajoutés à une collection, sont proposés à la liste commune, sans
          dire par qui.
        </p>
      </section>

      <section>
        <h2 className="t-heading">Tes droits</h2>
        <p>
          Tu peux demander quelles données RapDex a sur toi, en recevoir une copie, les faire corriger ou effacer. Si la
          réponse ne te convient pas, tu peux t'adresser au{' '}
          <Out href="https://www.edoeb.admin.ch/fr">Préposé fédéral à la protection des données</Out>, ou à l'autorité de ton
          pays.
        </p>
      </section>

      <section>
        <h2 className="t-heading">D'où viennent les infos</h2>
        <ul>
          <li>
            Photos et liens des artistes : <Out href="https://open.spotify.com">Spotify</Out>.
          </li>
          <li>
            Autres photos : <Out href="https://commons.wikimedia.org">Wikimedia Commons</Out>. L'auteur et la licence sont
            écrits sous chaque carte.
          </li>
          <li>
            Concerts passés, pour la rareté : <Out href="https://www.setlist.fm">setlist.fm</Out>.
          </li>
          <li>
            Nombre de fans, pour la rareté : <Out href="https://www.deezer.com">Deezer</Out>.
          </li>
          <li>
            Fiches des artistes : <Out href="https://musicbrainz.org">MusicBrainz</Out> et{' '}
            <Out href="https://www.wikidata.org">Wikidata</Out>.
          </li>
          <li>Polices : Anton, Inter Tight, JetBrains Mono et Caveat, sous licence SIL Open Font.</li>
        </ul>
        <p>
          RapDex n'est lié à aucun de ces services, ni aux artistes, ni aux festivals. Les noms, photos et marques
          appartiennent à leurs propriétaires. Tu es concerné et tu veux qu'un contenu soit retiré ?{' '}
          <Out href={CONTACT}>Dis-le-nous</Out>.
        </p>
      </section>
    </article>
  )
}
