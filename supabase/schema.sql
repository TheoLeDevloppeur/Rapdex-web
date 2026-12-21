-- Base de données des comptes RapDex (Supabase).
-- À coller une fois dans Supabase : SQL Editor → New query → Run. Relançable sans risque.
--
-- Une ligne = une carte d'un joueur. Le téléphone reste la référence (Dexie) : cette table sert de
-- sauvegarde et de synchro entre appareils (voir src/lib/sync.ts).

create table if not exists public.cards (
  user_id          uuid        not null references auth.users (id) on delete cascade,
  -- MBID MusicBrainz, ou « spotify:… » pour un artiste que seul Spotify connaît
  artist_id        text        not null check (char_length(artist_id) between 1 and 100),
  name             text        not null check (char_length(name) between 1 and 200),
  genre            text        not null check (genre in ('rap', 'chant', 'dj')),
  unlocked_at      timestamptz not null,
  times_seen       integer     not null check (times_seen between 1 and 10000),
  last_seen_at     timestamptz not null,
  rarity           text        check (rarity in ('commune', 'rare', 'epique', 'legendaire', 'icone')),
  rarity_frozen_at timestamptz,
  -- Photo Wikimedia : { url, author, license, page } ; null = l'artiste n'en a pas
  photo            jsonb,
  spotify_id       text        check (char_length(spotify_id) <= 64),
  note             text        check (char_length(note) <= 2000),
  -- Dernière modification sur un téléphone (sert à départager deux téléphones)
  updated_at       timestamptz not null,
  -- Carte retirée : on garde une trace pour que le retrait arrive aussi sur les autres téléphones
  deleted_at       timestamptz,
  -- Heure d'arrivée sur le serveur (posée par le serveur) : sert à ne récupérer que les nouveautés
  synced_at        timestamptz not null default now(),
  primary key (user_id, artist_id)
);

create index if not exists cards_user_synced on public.cards (user_id, synced_at);

-- Rareté « icone » (décembre 2026) : la table existait déjà avant, on met à jour sa règle.
alter table public.cards drop constraint if exists cards_rarity_check;
alter table public.cards
  add constraint cards_rarity_check check (rarity in ('commune', 'rare', 'epique', 'legendaire', 'icone'));

-- Date de décès trouvée par un téléphone (Wikidata) : la carte devient « Éternel » partout, chez tes
-- amis aussi. Un téléphone qui ne la connaît pas encore ne l'efface pas (voir cards_before_write).
alter table public.cards add column if not exists death date;

-- Accès à la table : joueurs connectés seulement (les projets récents ne le donnent plus par défaut).
-- Les visiteurs non connectés (anon) n'ont aucun accès.
revoke all on public.cards from anon;
grant select, insert, update on public.cards to authenticated;

-- Chaque joueur ne voit et ne modifie que ses cartes.
alter table public.cards enable row level security;

drop policy if exists "Mes cartes : lecture" on public.cards;
drop policy if exists "Mes cartes : ajout" on public.cards;
drop policy if exists "Mes cartes : modification" on public.cards;
create policy "Mes cartes : lecture" on public.cards
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Mes cartes : ajout" on public.cards
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Mes cartes : modification" on public.cards
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- Pas de suppression directe : une carte retirée garde deleted_at (voir plus haut).

-- Le serveur pose l'heure d'arrivée, et refuse d'écraser une carte par une version plus ancienne
-- (un téléphone resté hors ligne qui renvoie de vieilles données).
create or replace function public.cards_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null; -- version plus ancienne : ignorée
  end if;
  -- Décès déjà connu : un téléphone qui ne l'a pas encore vérifié ne l'efface pas.
  if tg_op = 'UPDATE' and new.death is null then
    new.death := old.death;
  end if;
  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists cards_before_write on public.cards;
create trigger cards_before_write before insert or update on public.cards
  for each row execute function public.cards_before_write();

-- Artistes collectionnés par les joueurs (sans dire qui les a), pour le calcul de rareté
-- (scripts/rarity.mjs) et le catalogue (scripts/catalog.mjs) : un artiste ajouté par un joueur reçoit
-- sa rareté et entre dans le catalogue au calcul suivant.
-- Seulement l'artiste (identifiant, nom, genre, identifiant Spotify) : aucune donnée sur les joueurs.
-- (drop : la liste des colonnes a changé avec genre et spotify_id, create or replace ne suffit pas)
drop function if exists public.collected_artists();
create function public.collected_artists()
returns table (artist_id text, name text, genre text, spotify_id text)
language sql stable security definer set search_path = '' as $$
  select c.artist_id,
         (array_agg(c.name order by c.updated_at desc))[1],
         mode() within group (order by c.genre),
         (array_agg(c.spotify_id order by c.updated_at desc) filter (where c.spotify_id is not null))[1]
  from public.cards c
  where c.deleted_at is null
  group by c.artist_id;
$$;

revoke all on function public.collected_artists() from public;
grant execute on function public.collected_artists() to anon, authenticated;

-- =====================================================================================================
-- Catalogue des artistes (décembre 2026) : tous les artistes qui peuvent avoir une carte, avec leur
-- photo Spotify. Rempli chaque jour par scripts/catalog.mjs (clé secrète Supabase, jamais dans le site).
-- La recherche de l'appli le consulte d'abord (search_catalog) : réponse immédiate, sans MusicBrainz ni
-- Wikidata ; les cartes y prennent leur photo Spotify (catalog_photos).
-- Lecture publique (comme rarity.json), seulement par les fonctions plus bas ; personne n'y écrit depuis
-- le site.
-- =====================================================================================================

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.artists (
  -- MBID MusicBrainz, ou « spotify:… » pour un artiste que seul Spotify connaît (comme cards.artist_id)
  id             text        primary key check (char_length(id) between 1 and 100),
  name           text        not null check (char_length(name) between 1 and 200),
  -- Noms simplifiés (minuscules, sans accents, lettres et chiffres seulement : « Fred again.. » →
  -- « fredagain »), le nom de scène et les autres noms connus ; search : les mêmes, bout à bout
  keys           text[]      not null default '{}',
  search         text        not null default '',
  -- Précision pour distinguer les homonymes (« French rapper ») et pays (FR, US…)
  disambiguation text        check (char_length(disambiguation) <= 300),
  country        text        check (char_length(country) <= 10),
  genre          text        not null check (genre in ('rap', 'chant', 'dj')),
  spotify_id     text        check (char_length(spotify_id) <= 64),
  spotify_url    text        check (char_length(spotify_url) <= 300),
  -- Photos Spotify : [{ url, width }], de la plus grande à la plus petite
  images         jsonb       not null default '[]',
  -- Fans Deezer : départage deux résultats aussi proches de ce qui est tapé
  fans           integer,
  -- Dernière fois que le calcul quotidien l'a vu éligible : au-delà de 10 jours, il n'apparaît plus
  seen_at        timestamptz not null default now()
);

create index if not exists artists_search on public.artists using gin (search extensions.gin_trgm_ops);

-- Rareté de l'artiste (décembre 2026), copiée de public/rarity.json par scripts/catalog.mjs. Figée : la
-- première rareté donnée à un artiste ne change plus (sauf s'il devient icône), tout le monde a la même
-- pour le même artiste. La règle est tenue ici aussi (artists_keep_rarity), pas seulement par le calcul.
alter table public.artists add column if not exists rarity text
  check (rarity in ('commune', 'rare', 'epique', 'legendaire', 'icone'));
alter table public.artists add column if not exists rarity_frozen_at timestamptz;

-- Exception : « commune » sans date (rarity_frozen_at null) = commune faute de mesure, pas figée ; l'artiste
-- reçoit sa vraie rareté dès qu'il est mesuré.
create or replace function public.artists_keep_rarity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.rarity = 'commune' and new.rarity_frozen_at is null then
    return new; -- pas mesurable : jamais figée
  end if;
  if old.rarity is not null and old.rarity_frozen_at is not null
     and (new.rarity is null or (new.rarity is distinct from old.rarity and new.rarity <> 'icone')) then
    new.rarity := old.rarity;
    new.rarity_frozen_at := old.rarity_frozen_at;
  elsif new.rarity is not distinct from old.rarity then
    new.rarity_frozen_at := old.rarity_frozen_at;
  end if;
  return new;
end;
$$;

drop trigger if exists artists_keep_rarity on public.artists;
create trigger artists_keep_rarity before update on public.artists
  for each row execute function public.artists_keep_rarity();

revoke all on public.artists from anon, authenticated;
grant all on public.artists to service_role;
alter table public.artists enable row level security;

-- Recherche dans le catalogue. `q` : ce qui est tapé, simplifié comme `keys` (fait aussi ici).
-- Classement : nom exact, puis nom qui commence par ce qui est tapé, puis qui le contient, puis nom
-- proche (fautes de frappe) ; à égalité, le plus suivi. hit : 3, 2, 1 ou 0 (proche seulement).
create or replace function public.search_catalog(q text)
returns table (
  id text, name text, disambiguation text, country text, genre text,
  spotify_id text, spotify_url text, images jsonb, hit integer
)
language sql stable security definer set search_path = '' as $$
  with typed as (
    select left(regexp_replace(lower(coalesce(q, '')), '[^a-z0-9]', '', 'g'), 100) as t
  ),
  scored as (
    select a.*,
           case
             when typed.t = any (a.keys) then 3
             when exists (select 1 from unnest(a.keys) k where k like typed.t || '%') then 2
             when a.search like '%' || typed.t || '%' then 1
             else 0
           end as hit,
           (select max(extensions.similarity(k, typed.t)) from unnest(a.keys) k) as sim
    from public.artists a, typed
    where char_length(typed.t) >= 2 and a.seen_at > now() - interval '10 days'
  )
  select s.id, s.name, s.disambiguation, s.country, s.genre, s.spotify_id, s.spotify_url, s.images, s.hit
  from scored s
  where s.hit > 0 or s.sim >= 0.45
  order by s.hit desc, s.sim desc, s.fans desc nulls last
  limit 8;
$$;

-- Photos Spotify des cartes : pour ces identifiants d'artistes (500 au plus), ceux du catalogue.
create or replace function public.catalog_photos(ids text[])
returns table (id text, name text, spotify_id text, spotify_url text, images jsonb)
language sql stable security definer set search_path = '' as $$
  select a.id, a.name, a.spotify_id, a.spotify_url, a.images
  from public.artists a
  where a.id = any (ids[1:500]) and a.spotify_id is not null;
$$;

revoke all on function public.search_catalog(text), public.catalog_photos(text[]) from public;
grant execute on function public.search_catalog(text), public.catalog_photos(text[]) to anon, authenticated;

-- Artistes proposés au catalogue (décembre 2026) : ceux que la recherche complète de l'appli a trouvés
-- (MusicBrainz, Wikidata, Spotify) et que le catalogue n'a pas encore. Le calcul quotidien
-- (scripts/catalog.mjs) les revérifie (musicien, sur scène depuis 2000, compte Spotify à lui, assez de
-- fans Deezer) avant de les ajouter : le catalogue se remplit au fur et à mesure des recherches.
-- verdict : null = à vérifier, « ok » = ajouté, autre = refusé (reproposable au bout de 30 jours).
create table if not exists public.artist_requests (
  id         text        primary key
             check (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or id ~ '^spotify:[A-Za-z0-9]{10,40}$'),
  name       text        not null check (char_length(name) between 1 and 200),
  spotify_id text        check (spotify_id ~ '^[A-Za-z0-9]{10,40}$'),
  -- Photos Spotify vues par l'appli : [{ url, width }] (i.scdn.co seulement)
  images     jsonb       not null default '[]',
  asks       integer     not null default 1,
  asked_at   timestamptz not null default now(),
  verdict    text        check (char_length(verdict) <= 30),
  checked_at timestamptz
);

create index if not exists artist_requests_todo on public.artist_requests (asks desc, asked_at) where verdict is null;

revoke all on public.artist_requests from anon, authenticated;
grant all on public.artist_requests to service_role;
alter table public.artist_requests enable row level security;

-- Proposer des artistes trouvés par la recherche : [{ id, name, spotify_id, images }], 10 au plus par
-- appel. Les artistes déjà au catalogue et les données mal formées sont ignorés. Renvoie le nombre gardé.
create or replace function public.suggest_artists(items jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  kept integer := 0;
  clean_images jsonb;
  sid text;
begin
  if jsonb_typeof(items) is distinct from 'array' then
    return 0;
  end if;
  -- Garde-fou : la file ne grossit pas sans fin si le calcul quotidien ne tourne plus.
  if (select count(*) from public.artist_requests r where r.verdict is null) >= 5000 then
    return 0;
  end if;
  for item in select value from jsonb_array_elements(items) limit 10 loop
    if jsonb_typeof(item) is distinct from 'object'
       or coalesce(item ->> 'id', '') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|spotify:[A-Za-z0-9]{10,40})$'
       or char_length(coalesce(item ->> 'name', '')) not between 1 and 200
       or exists (select 1 from public.artists a where a.id = item ->> 'id' and a.seen_at > now() - interval '10 days') then
      continue;
    end if;
    sid := case when coalesce(item ->> 'spotify_id', '') ~ '^[A-Za-z0-9]{10,40}$' then item ->> 'spotify_id' end;
    select coalesce(jsonb_agg(jsonb_build_object(
             'url', i ->> 'url',
             'width', case when coalesce(i ->> 'width', '') ~ '^\d{1,5}$' then (i ->> 'width')::integer else 0 end)), '[]')
      into clean_images
      from (select value as i from jsonb_array_elements(
              case when jsonb_typeof(item -> 'images') = 'array' then item -> 'images' else '[]'::jsonb end) limit 4) s
     where coalesce(i ->> 'url', '') ~ '^https://i\.scdn\.co/image/[A-Za-z0-9]{10,60}$';
    insert into public.artist_requests as r (id, name, spotify_id, images)
    values (item ->> 'id', item ->> 'name', sid, clean_images)
    on conflict (id) do update set
      asks = least(r.asks + 1, 1000000),
      asked_at = now(),
      name = excluded.name,
      spotify_id = coalesce(excluded.spotify_id, r.spotify_id),
      images = case when jsonb_array_length(excluded.images) > 0 then excluded.images else r.images end,
      -- Refusé il y a plus de 30 jours (il a pu grandir) : revérifié.
      verdict = case when r.verdict <> 'ok' and r.checked_at < now() - interval '30 days' then null else r.verdict end;
    kept := kept + 1;
  end loop;
  return kept;
end;
$$;

revoke all on function public.suggest_artists(jsonb) from public;
grant execute on function public.suggest_artists(jsonb) to anon, authenticated;

-- Supprimer son compte (bouton du Profil) : le compte et toutes ses cartes disparaissent.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Pas connecté';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- =====================================================================================================
-- Amis (décembre 2026) : profils, code ami, lien d'invitation, demandes d'ami, collection des amis.
--
-- Personne ne lit ces tables directement : tout passe par les fonctions plus bas, qui vérifient qui
-- appelle (auth.uid()). Un joueur ne voit que ses amis, et seulement leurs cartes (jamais leurs notes).
-- Le code ami et le lien d'invitation servent à envoyer une demande d'ami : on ne devient amis (et on ne
-- voit la collection de l'autre) qu'une fois la demande acceptée.
-- =====================================================================================================

-- Pseudo et avatar Discord (recopiés à chaque ouverture de l'onglet Amis), code ami et jeton d'invitation.
create table if not exists public.profiles (
  user_id      uuid        primary key references auth.users (id) on delete cascade,
  name         text        not null check (char_length(name) between 1 and 100),
  avatar_url   text        check (char_length(avatar_url) <= 500),
  -- Code ami à dire de vive voix : 6 caractères sans 0/O/1/I/L (affiché « RDX-XXXXXX »)
  friend_code  text        not null unique check (friend_code ~ '^[A-Z2-9]{6}$'),
  -- Jeton du lien d'invitation : long, impossible à deviner
  invite_token text        not null unique check (invite_token ~ '^[A-Z2-9]{24}$'),
  created_at   timestamptz not null default now()
);

-- Une amitié = une ligne, les deux joueurs rangés dans l'ordre (user_a < user_b).
create table if not exists public.friendships (
  user_a     uuid        not null references auth.users (id) on delete cascade,
  user_b     uuid        not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);

create index if not exists friendships_user_b on public.friendships (user_b);

-- Codes essayés (contre ceux qui essaieraient tous les codes) : 15 codes faux par quart d'heure au plus.
create table if not exists public.friend_attempts (
  user_id uuid        not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now()
);

create index if not exists friend_attempts_user_at on public.friend_attempts (user_id, at);

-- Demandes d'ami en attente : de from_user vers to_user. Acceptée → amitié ; refusée → effacée.
create table if not exists public.friend_requests (
  from_user  uuid        not null references auth.users (id) on delete cascade,
  to_user    uuid        not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (from_user, to_user),
  check (from_user <> to_user)
);

create index if not exists friend_requests_to_user on public.friend_requests (to_user);

revoke all on public.profiles, public.friendships, public.friend_attempts, public.friend_requests
  from anon, authenticated;
alter table public.friend_requests enable row level security;
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.friend_attempts enable row level security;

-- Code au hasard (générateur sûr : gen_random_uuid), dans l'alphabet sans caractères ambigus.
create or replace function public.new_code(len integer) returns text
language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea := decode(md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text), 'hex');
  result text := '';
begin
  for i in 0 .. len - 1 loop
    result := result || substr(alphabet, 1 + (get_byte(bytes, i) % length(alphabet)), 1);
  end loop;
  return result;
end;
$$;

revoke all on function public.new_code(integer) from public, anon, authenticated;

-- Mes amis (identifiants), pour les fonctions plus bas.
create or replace function public.my_friend_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select case when f.user_a = (select auth.uid()) then f.user_b else f.user_a end
  from public.friendships f
  where f.user_a = (select auth.uid()) or f.user_b = (select auth.uid());
$$;

revoke all on function public.my_friend_ids() from public, anon, authenticated;

-- Mon profil : créé au premier appel, pseudo et avatar Discord mis à jour à chaque appel.
create or replace function public.my_profile()
returns table (friend_code text, invite_token text)
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  meta jsonb;
begin
  if uid is null then
    raise exception 'Pas connecté';
  end if;
  select u.raw_user_meta_data into meta from auth.users u where u.id = uid;
  insert into public.profiles as p (user_id, name, avatar_url, friend_code, invite_token)
  values (
    uid,
    left(coalesce(
      nullif(meta -> 'custom_claims' ->> 'global_name', ''),
      nullif(meta ->> 'full_name', ''),
      nullif(meta ->> 'name', ''),
      nullif(meta ->> 'user_name', ''),
      'Joueur'
    ), 100),
    left(coalesce(meta ->> 'avatar_url', meta ->> 'picture'), 500),
    public.new_code(6),
    public.new_code(24)
  )
  on conflict (user_id) do update set name = excluded.name, avatar_url = excluded.avatar_url;
  return query select p.friend_code, p.invite_token from public.profiles p where p.user_id = uid;
end;
$$;

-- Nouveau code ami et nouveau lien (l'ancien code a trop circulé) : les anciens ne marchent plus.
create or replace function public.reset_my_codes()
returns table (friend_code text, invite_token text)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Pas connecté';
  end if;
  update public.profiles p
  set friend_code = public.new_code(6), invite_token = public.new_code(24)
  where p.user_id = auth.uid();
  return query select p.friend_code, p.invite_token from public.profiles p where p.user_id = auth.uid();
end;
$$;

-- Envoyer une demande d'ami au joueur de ce code ami (« RDX-4K9P2Z », tirets et casse ignorés) ou de ce
-- jeton d'invitation. Si ce joueur t'avait déjà demandé en ami, vous devenez amis tout de suite.
-- Réponse : { "status", "friend": { "id", "name", "avatar_url" } }, status :
--   "sent" demande envoyée · "pending" déjà envoyée · "accepted" il t'avait demandé : amis
--   "already" déjà amis · "self" ton propre code · "unknown" code inconnu
--   "too-many" trop de codes faux · "full" trop d'amis ou de demandes en attente
create or replace function public.add_friend(code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  clean text := upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g'));
  other public.profiles;
  friend jsonb;
  tries integer;
begin
  if uid is null then
    raise exception 'Pas connecté';
  end if;
  -- Codes faux : 15 par quart d'heure au plus (des milliards de codes possibles : impossible de tomber
  -- sur celui de quelqu'un au hasard), puis attendre que le plus ancien ait 15 minutes.
  delete from public.friend_attempts a where a.user_id = uid and a.at < now() - interval '15 minutes';
  select count(*) into tries from public.friend_attempts a where a.user_id = uid;
  if tries >= 15 then
    return jsonb_build_object(
      'status', 'too-many',
      'wait_minutes', greatest(1, ceil(extract(epoch from (
        (select min(a.at) from public.friend_attempts a where a.user_id = uid) + interval '15 minutes' - now()
      )) / 60))
    );
  end if;
  if length(clean) = 9 and left(clean, 3) = 'RDX' then
    clean := substr(clean, 4);
  end if;
  select * into other from public.profiles p
  where (length(clean) = 6 and p.friend_code = clean) or (length(clean) = 24 and p.invite_token = clean);
  if other.user_id is null then
    insert into public.friend_attempts (user_id) values (uid);
    return jsonb_build_object('status', 'unknown', 'tries_left', 15 - tries - 1);
  end if;
  if other.user_id = uid then
    return jsonb_build_object('status', 'self');
  end if;
  friend := jsonb_build_object('id', other.user_id, 'name', other.name, 'avatar_url', other.avatar_url);
  if exists (
    select 1 from public.friendships f
    where (f.user_a, f.user_b) = (least(uid, other.user_id), greatest(uid, other.user_id))
  ) then
    return jsonb_build_object('status', 'already', 'friend', friend);
  end if;
  -- Il t'avait déjà demandé en ami : envoyer une demande vaut acceptation.
  if exists (select 1 from public.friend_requests r where r.from_user = other.user_id and r.to_user = uid) then
    return jsonb_build_object('status', public.accept_request(other.user_id) ->> 'status', 'friend', friend);
  end if;
  if exists (select 1 from public.friend_requests r where r.from_user = uid and r.to_user = other.user_id) then
    return jsonb_build_object('status', 'pending', 'friend', friend);
  end if;
  if (select count(*) from public.my_friend_ids()) >= 500
     or (select count(*) from public.friend_requests r where r.from_user = uid) >= 100 then
    return jsonb_build_object('status', 'full');
  end if;
  insert into public.friend_requests (from_user, to_user) values (uid, other.user_id) on conflict do nothing;
  return jsonb_build_object('status', 'sent', 'friend', friend);
end;
$$;

-- Accepter la demande de ce joueur : vous devenez amis. Réponse : { "status": "accepted" | "gone" | "full" }.
create or replace function public.accept_request(requester uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Pas connecté';
  end if;
  if not exists (select 1 from public.friend_requests r where r.from_user = requester and r.to_user = uid) then
    return jsonb_build_object('status', 'gone');
  end if;
  if (select count(*) from public.my_friend_ids()) >= 500 then
    return jsonb_build_object('status', 'full');
  end if;
  insert into public.friendships (user_a, user_b)
  values (least(uid, requester), greatest(uid, requester))
  on conflict do nothing;
  delete from public.friend_requests r
  where (r.from_user = requester and r.to_user = uid) or (r.from_user = uid and r.to_user = requester);
  return jsonb_build_object('status', 'accepted');
end;
$$;

-- Refuser la demande de ce joueur : elle disparaît des deux côtés, sans message pour lui.
create or replace function public.decline_request(requester uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.friend_requests r where r.from_user = requester and r.to_user = (select auth.uid());
$$;

-- Annuler une demande que j'ai envoyée.
create or replace function public.cancel_request(target uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.friend_requests r where r.from_user = (select auth.uid()) and r.to_user = target;
$$;

-- Mes demandes : reçues (« in ») et envoyées (« out »), avec le pseudo et l'avatar de l'autre joueur.
create or replace function public.my_requests()
returns table (user_id uuid, name text, avatar_url text, direction text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.name, p.avatar_url, 'in', r.created_at
  from public.friend_requests r join public.profiles p on p.user_id = r.from_user
  where r.to_user = (select auth.uid())
  union all
  select p.user_id, p.name, p.avatar_url, 'out', r.created_at
  from public.friend_requests r join public.profiles p on p.user_id = r.to_user
  where r.from_user = (select auth.uid())
  order by 5 desc;
$$;

-- Ne plus être ami : chacun perd l'accès à la collection de l'autre.
create or replace function public.remove_friend(friend uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.friendships f
  where (f.user_a, f.user_b) = (least((select auth.uid()), friend), greatest((select auth.uid()), friend));
$$;

-- Mes amis : pseudo, avatar, depuis quand.
create or replace function public.my_friends()
returns table (user_id uuid, name text, avatar_url text, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.name, p.avatar_url, f.created_at
  from public.friendships f
  join public.profiles p
    on p.user_id = case when f.user_a = (select auth.uid()) then f.user_b else f.user_a end
  where f.user_a = (select auth.uid()) or f.user_b = (select auth.uid())
  order by p.name;
$$;

-- Les cartes de tous mes amis (sans leurs notes) : leur collection, le fil d'activité et le classement.
-- (drop : la liste des colonnes a changé avec « death », create or replace ne suffit pas)
drop function if exists public.friends_cards();
create function public.friends_cards()
returns table (
  user_id uuid, artist_id text, name text, genre text, unlocked_at timestamptz, times_seen integer,
  last_seen_at timestamptz, rarity text, photo jsonb, spotify_id text, death date
)
language sql stable security definer set search_path = '' as $$
  select c.user_id, c.artist_id, c.name, c.genre, c.unlocked_at, c.times_seen,
         c.last_seen_at, c.rarity, c.photo, c.spotify_id, c.death
  from public.cards c
  where c.deleted_at is null and c.user_id in (select public.my_friend_ids());
$$;

revoke all on function public.my_profile(), public.reset_my_codes(), public.add_friend(text),
  public.accept_request(uuid), public.decline_request(uuid), public.cancel_request(uuid), public.my_requests(),
  public.remove_friend(uuid), public.my_friends(), public.friends_cards() from public, anon;
grant execute on function public.my_profile(), public.reset_my_codes(), public.add_friend(text),
  public.accept_request(uuid), public.decline_request(uuid), public.cancel_request(uuid), public.my_requests(),
  public.remove_friend(uuid), public.my_friends(), public.friends_cards() to authenticated;
