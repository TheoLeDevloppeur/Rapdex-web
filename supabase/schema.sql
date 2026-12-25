-- Base de données de RapDex (Supabase).
-- À coller dans Supabase : SQL Editor → New query → Run. Relançable sans risque.
--
-- artists          LA liste des artistes : l'Index, la recherche, les raretés, les photos. Une ligne = une
--                  carte de l'Index. Remplie chaque nuit par scripts/artists.mjs, personne d'autre n'y écrit.
-- artist_requests  les artistes qui n'y sont pas : à vérifier cette nuit (verdict vide), ou refusés.
-- cards            les cartes des joueurs : seulement ce qui est à eux (quand, et le carnet de concerts).
-- profiles, friendships, friend_requests, friend_attempts : les amis (plus bas).

create extension if not exists pg_trgm with schema extensions;

-- =====================================================================================================
-- Artistes
-- =====================================================================================================

create table if not exists public.artists (
  -- MBID MusicBrainz, ou « spotify:… » pour un artiste que seul Spotify connaît (comme cards.artist_id)
  id               text        primary key check (char_length(id) between 1 and 100),
  name             text        not null check (char_length(name) between 1 and 200),
  -- Noms simplifiés (minuscules, sans accents, lettres et chiffres : « Fred again.. » → « fredagain ») :
  -- le nom de scène et les autres noms ; search : les mêmes, bout à bout (posé par artists_before_write)
  keys             text[]      not null default '{}',
  search           text        not null default '',
  -- Précision pour distinguer les homonymes (« French rapper ») et pays (FR, US…)
  disambiguation   text        check (char_length(disambiguation) <= 300),
  country          text        check (char_length(country) <= 10),
  -- Deviné une fois ; peut être corrigé ici à la main, le script n'y touche plus
  -- (rap, chant = « Pop » dans l'appli, rock, dj : voir artist_genres plus bas)
  genre            text        not null,
  spotify_id       text        check (char_length(spotify_id) <= 64),
  -- Photos Spotify : [{ url, width }], de la plus grande à la plus petite
  images           jsonb       not null default '[]',
  -- Fans Deezer (la demande)
  fans             integer,
  rarity           text        check (rarity in ('commune', 'rare', 'epique', 'legendaire', 'icone')),
  -- Quand la rareté a été figée. Vide : « commune » faute de mesure, elle changera dès qu'il sera mesuré
  rarity_frozen_at timestamptz
);

-- Photo Wikimedia ({ url, author, license, page }), décès (carte « Éternel »), et ce qui sert au calcul :
-- compte Deezer, concerts des 3 dernières années [0-12, 12-24, 24-36 mois], nombre de Wikipédia.
alter table public.artists add column if not exists photo jsonb;
alter table public.artists add column if not exists death date;
alter table public.artists add column if not exists deezer_id bigint;
alter table public.artists add column if not exists concerts integer[];
alter table public.artists add column if not exists wikipedias integer;
-- Carnet du script de nuit : dates des dernières vérifications, mots-clés, autres noms
alter table public.artists add column if not exists notes jsonb not null default '{}';
-- Dernier changement visible dans l'appli : les téléphones ne redemandent que ce qui a changé
alter table public.artists add column if not exists updated_at timestamptz not null default now();

create index if not exists artists_search on public.artists using gin (search extensions.gin_trgm_ops);
create index if not exists artists_updated on public.artists (updated_at);

create or replace function public.artists_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.search := array_to_string(new.keys, ' ');
  if tg_op = 'INSERT'
     or (new.name, new.genre, new.country, new.spotify_id, new.images, new.photo, new.death, new.rarity)
        is distinct from
        (old.name, old.genre, old.country, old.spotify_id, old.images, old.photo, old.death, old.rarity) then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

drop trigger if exists artists_before_write on public.artists;
create trigger artists_before_write before insert or update on public.artists
  for each row execute function public.artists_before_write();
-- Ancienne règle de rareté figée : c'est scripts/artists.mjs qui la tient, à un seul endroit.
drop trigger if exists artists_keep_rarity on public.artists;
drop function if exists public.artists_keep_rarity();

create table if not exists public.artist_requests (
  id         text        primary key
             check (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or id ~ '^spotify:[A-Za-z0-9]{10,40}$'),
  name       text        not null check (char_length(name) between 1 and 200),
  spotify_id text        check (spotify_id ~ '^[A-Za-z0-9]{10,40}$'),
  -- Photos Spotify vues par l'appli : [{ url, width }] (i.scdn.co seulement)
  images     jsonb       not null default '[]',
  asks       integer     not null default 1,
  asked_at   timestamptz not null default now(),
  -- Vide : à vérifier. Sinon la raison du refus (reproposable au bout de 30 jours). Accepté : la ligne
  -- disparaît d'ici et entre dans artists.
  verdict    text        check (char_length(verdict) <= 30),
  checked_at timestamptz
);
alter table public.artist_requests add column if not exists genre text;

-- Les genres acceptés. Le script de nuit la lit aussi : sans elle, il sait que « rock » serait refusé.
create or replace function public.artist_genres() returns text[]
language sql immutable set search_path = '' as $$ select array['rap', 'chant', 'rock', 'dj'] $$;
revoke all on function public.artist_genres() from public, anon, authenticated;
grant execute on function public.artist_genres() to service_role;

alter table public.artists drop constraint if exists artists_genre_check;
alter table public.artists add constraint artists_genre_check check (genre in ('rap', 'chant', 'rock', 'dj'));
alter table public.artist_requests drop constraint if exists artist_requests_genre_check;
alter table public.artist_requests add constraint artist_requests_genre_check check (genre in ('rap', 'chant', 'rock', 'dj'));

create index if not exists artist_requests_todo on public.artist_requests (asks desc, asked_at) where verdict is null;

-- Personne ne lit ni n'écrit ces tables depuis le site : tout passe par les fonctions plus bas.
revoke all on public.artists, public.artist_requests from anon, authenticated;
grant all on public.artists, public.artist_requests to service_role;
alter table public.artists enable row level security;
alter table public.artist_requests enable row level security;

-- Ce que l'appli montre d'un artiste, dans l'Index (listed) ou pas encore. Sert aux fonctions plus bas.
create or replace view public.artist_facts with (security_invoker = true) as
  select a.id, a.name, a.genre, a.country, a.rarity, a.death, a.spotify_id, a.images, a.photo, true as listed
  from public.artists a
  union all
  select r.id, r.name, coalesce(r.genre, 'chant'), null, null, null, r.spotify_id, r.images, null, false
  from public.artist_requests r
  where not exists (select 1 from public.artists a where a.id = r.id);

revoke all on public.artist_facts from anon, authenticated;

-- L'Index : tous les artistes, ou seulement ceux qui ont changé depuis « since ».
-- { at : à redonner la prochaine fois, count : nombre total d'artistes, artists : [...] }
-- (5 minutes de marge : une écriture commencée avant cette lecture peut se terminer après.)
create or replace function public.artist_index(since timestamptz default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'at', now() - interval '5 minutes',
    'count', (select count(*) from public.artists),
    'artists', coalesce((
      select jsonb_agg(to_jsonb(f)) from public.artist_facts f
      where f.listed and (since is null or f.id in (select a.id from public.artists a where a.updated_at > since))
    ), '[]'::jsonb)
  );
$$;

-- Ces artistes-là, même absents de l'Index (cartes venues d'un autre téléphone). 500 au plus.
create or replace function public.artists_by_id(ids text[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb) from public.artist_facts f where f.id = any (ids[1:500]);
$$;

-- Recherche. q : ce qui est tapé, simplifié comme « keys » (fait aussi ici).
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
    where char_length(typed.t) >= 2
  )
  select s.id, s.name, s.disambiguation, s.country, s.genre, s.spotify_id,
         'https://open.spotify.com/artist/' || s.spotify_id, s.images, s.hit
  from scored s
  where s.hit > 0 or s.sim >= 0.45
  order by s.hit desc, s.sim desc, s.fans desc nulls last
  limit 8;
$$;

-- Proposer des artistes qui ne sont pas dans la liste : [{ id, name, genre, spotify_id, images }], 10 au
-- plus par appel (trouvés par la recherche complète, ou ajoutés à une collection). Le script de nuit les
-- vérifie. Ceux déjà connus et les données mal formées sont ignorés. Renvoie le nombre gardé.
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
  -- Garde-fou : la file ne grossit pas sans fin si le script de nuit ne tourne plus.
  if (select count(*) from public.artist_requests r where r.verdict is null) >= 5000 then
    return 0;
  end if;
  for item in select value from jsonb_array_elements(items) limit 10 loop
    if jsonb_typeof(item) is distinct from 'object'
       or coalesce(item ->> 'id', '') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|spotify:[A-Za-z0-9]{10,40})$'
       or char_length(coalesce(item ->> 'name', '')) not between 1 and 200
       or exists (select 1 from public.artists a where a.id = item ->> 'id') then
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
    insert into public.artist_requests as r (id, name, genre, spotify_id, images)
    values (item ->> 'id', item ->> 'name',
            case when item ->> 'genre' in ('rap', 'chant', 'rock', 'dj') then item ->> 'genre' end, sid, clean_images)
    -- Déjà proposé : on complète, sans changer son nom (il s'affiche sur les cartes des autres).
    on conflict (id) do update set
      asks = least(r.asks + 1, 1000000),
      asked_at = now(),
      genre = coalesce(r.genre, excluded.genre),
      spotify_id = coalesce(r.spotify_id, excluded.spotify_id),
      images = case when jsonb_array_length(r.images) > 0 then r.images else excluded.images end,
      -- Refusé il y a plus de 30 jours (il a pu grandir) : revérifié.
      verdict = case when r.checked_at < now() - interval '30 days' then null else r.verdict end;
    kept := kept + 1;
  end loop;
  return kept;
end;
$$;

revoke all on function public.artist_index(timestamptz), public.artists_by_id(text[]), public.search_catalog(text),
  public.suggest_artists(jsonb) from public;
grant execute on function public.artist_index(timestamptz), public.artists_by_id(text[]), public.search_catalog(text),
  public.suggest_artists(jsonb) to anon, authenticated;

-- =====================================================================================================
-- Cartes des joueurs. Le téléphone reste la référence : cette table sert de sauvegarde et de synchro
-- entre appareils (src/lib/sync.ts). Nom, photo et rareté sont ceux de l'artiste (table artists).
-- =====================================================================================================

create table if not exists public.cards (
  user_id      uuid        not null references auth.users (id) on delete cascade,
  artist_id    text        not null check (char_length(artist_id) between 1 and 100),
  unlocked_at  timestamptz not null,
  times_seen   integer     not null check (times_seen between 1 and 10000),
  last_seen_at timestamptz not null,
  -- Dernière modification sur un téléphone (sert à départager deux téléphones)
  updated_at   timestamptz not null,
  -- Carte retirée : on garde une trace pour que le retrait arrive aussi sur les autres téléphones
  deleted_at   timestamptz,
  -- Heure d'arrivée sur le serveur (posée par le serveur) : sert à ne récupérer que les nouveautés
  synced_at    timestamptz not null default now(),
  primary key (user_id, artist_id)
);

create index if not exists cards_user_synced on public.cards (user_id, synced_at);

-- Joueurs connectés seulement, et chacun ne voit et ne modifie que ses cartes.
revoke all on public.cards from anon;
grant select, insert, update on public.cards to authenticated;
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

-- Le carnet : [{ "id": "1", "date": "2026-07-02", "place": "Ardentes", "note": "…" }], tout facultatif sauf
-- id. times_seen est sa longueur, posée par le déclencheur : jamais à écrire à la main. Privé : tes amis
-- voient le nombre de concerts, pas le carnet.
alter table public.cards add column if not exists concerts jsonb not null default '[]'
  check (jsonb_typeof(concerts) = 'array' and octet_length(concerts::text) <= 1000000);

-- Carnet d'une carte qui n'a que son nombre de concerts : le premier et le dernier jour, le reste sans date.
create or replace function public.concerts_from_count(n integer, first_at timestamptz, last_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', i::text,
    'date', case i when 1 then to_char(first_at at time zone 'Europe/Zurich', 'YYYY-MM-DD')
                   when n then to_char(last_at at time zone 'Europe/Zurich', 'YYYY-MM-DD') end
  )) order by i), '[]')
  from generate_series(1, n) i;
$$;

revoke all on function public.concerts_from_count(integer, timestamptz, timestamptz) from public, anon;
grant execute on function public.concerts_from_count(integer, timestamptz, timestamptz) to authenticated;

-- Le serveur pose l'heure d'arrivée, et refuse d'écraser une carte par une version plus ancienne
-- (un téléphone resté hors ligne qui renvoie de vieilles données).
create or replace function public.cards_before_write() returns trigger
language plpgsql set search_path = '' as $$
declare
  n integer;
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null; -- version plus ancienne : ignorée
  end if;
  -- Une version de l'appli d'avant le carnet n'envoie que le nombre de concerts : le carnet suit.
  n := jsonb_array_length(new.concerts);
  if tg_op = 'INSERT' then
    if n = 0 then
      new.concerts := public.concerts_from_count(new.times_seen, new.unlocked_at, new.last_seen_at);
    end if;
  elsif new.concerts = old.concerts then
    if new.unlocked_at <> old.unlocked_at and old.deleted_at is not null and new.deleted_at is null then
      -- Carte retirée puis rajoutée : elle repart de zéro.
      new.concerts := public.concerts_from_count(new.times_seen, new.unlocked_at, new.last_seen_at);
    elsif new.times_seen > n then
      new.concerts := new.concerts || (
        select jsonb_agg(jsonb_build_object(
          'id', left(replace(gen_random_uuid()::text, '-', ''), 12),
          'date', to_char(new.last_seen_at at time zone 'Europe/Zurich', 'YYYY-MM-DD')))
        from generate_series(n + 1, new.times_seen));
    elsif new.times_seen < n then
      new.concerts := (
        select jsonb_agg(c order by i) from jsonb_array_elements(new.concerts) with ordinality x(c, i)
        where i <= new.times_seen);
    end if;
  end if;
  new.times_seen := jsonb_array_length(new.concerts);
  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists cards_before_write on public.cards;
create trigger cards_before_write before insert or update on public.cards
  for each row execute function public.cards_before_write();

-- Cartes d'avant le carnet.
update public.cards set concerts = public.concerts_from_count(times_seen, unlocked_at, last_seen_at)
where concerts = '[]';

-- Les artistes présents dans au moins une collection (la base du classement des raretés), pour le script
-- de nuit seulement.
create or replace function public.collected_ids() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct c.artist_id), '{}') from public.cards c where c.deleted_at is null;
$$;

revoke all on function public.collected_ids() from public, anon, authenticated;
grant execute on function public.collected_ids() to service_role;

-- =====================================================================================================
-- Passage à cette version (décembre 2026). Avant, chaque carte recopiait le nom, le genre, la photo et la
-- rareté de l'artiste. Ce bloc ne perd rien, et laisse marcher l'ancienne version de l'appli sur les
-- téléphones pas encore à jour. Deux semaines plus tard : lancer supabase/nettoyage.sql, qui retire ces
-- anciennes colonnes ; ce bloc ne fait alors plus rien.
-- =====================================================================================================

do $transition$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'cards' and column_name = 'name') then
    return;
  end if;

  -- Photos Wikimedia et décès déjà trouvés par les téléphones : ils vont à l'artiste.
  update public.artists a set photo = coalesce(a.photo, c.photo), death = coalesce(a.death, c.death)
  from (select artist_id,
               (array_agg(photo order by updated_at desc) filter (where photo is not null and photo <> 'null'::jsonb))[1] as photo,
               max(death) as death
        from public.cards group by artist_id) c
  where c.artist_id = a.id
    and ((a.photo is null and c.photo is not null) or (a.death is null and c.death is not null));

  -- Artistes acceptés : ils n'ont plus rien à faire dans les demandes.
  delete from public.artist_requests r where exists (select 1 from public.artists a where a.id = r.id);
  update public.artist_requests set verdict = null, checked_at = null where verdict = 'ok';

  -- Artistes d'une collection que la liste ne connaît pas encore : à vérifier cette nuit.
  insert into public.artist_requests (id, name, genre, spotify_id)
  select c.artist_id,
         (array_agg(c.name order by c.updated_at desc))[1],
         mode() within group (order by c.genre),
         (array_agg(c.spotify_id order by c.updated_at desc) filter (where c.spotify_id ~ '^[A-Za-z0-9]{10,40}$'))[1]
  from public.cards c
  where c.deleted_at is null
    and (c.artist_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or c.artist_id ~ '^spotify:[A-Za-z0-9]{10,40}$')
    and not exists (select 1 from public.artists a where a.id = c.artist_id)
  group by c.artist_id
  on conflict (id) do nothing;

  -- Copie du genre sur chaque carte : elle n'acceptait pas « rock », et la carte aurait été refusée.
  alter table public.cards drop constraint if exists cards_genre_check;

  -- La nouvelle appli n'envoie plus ces colonnes : remplies ici pour l'ancienne.
  execute $f$
    create or replace function public.cards_fill_old() returns trigger
    language plpgsql security definer set search_path = '' as $body$
    declare
      f record;
    begin
      if tg_op = 'UPDATE' and new.death is null then
        new.death := old.death;
      end if;
      if new.name is null or new.genre is null then
        select * into f from public.artist_facts x where x.id = new.artist_id;
        new.name := coalesce(new.name, f.name, 'Artiste');
        new.genre := coalesce(new.genre, f.genre, 'chant');
        new.spotify_id := coalesce(new.spotify_id, f.spotify_id);
        new.rarity := coalesce(new.rarity, f.rarity);
        new.death := coalesce(new.death, f.death);
      end if;
      return new;
    end;
    $body$
  $f$;
  revoke all on function public.cards_fill_old() from public, anon, authenticated;
  drop trigger if exists cards_fill_old on public.cards;
  create trigger cards_fill_old before insert or update on public.cards
    for each row execute function public.cards_fill_old();
end;
$transition$;

-- =====================================================================================================
-- Compte
-- =====================================================================================================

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

-- Pseudo et avatar (recopiés à chaque ouverture de l'onglet Amis), code ami et jeton d'invitation.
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

-- Mon profil : créé au premier appel, pseudo et avatar mis à jour à chaque appel.
-- Le nom : le pseudo choisi dans RapDex, sinon celui de Discord, sinon le prénom seul (Google donne le nom
-- complet : il ne doit pas arriver chez les amis). Même règle dans src/lib/auth.ts (accountOf).
create or replace function public.my_profile()
returns table (friend_code text, invite_token text)
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  meta jsonb;
  discord jsonb;
  source jsonb;
  full_name text;
begin
  if uid is null then
    raise exception 'Pas connecté';
  end if;
  select coalesce(u.raw_user_meta_data, '{}') into meta from auth.users u where u.id = uid;
  select i.identity_data into discord from auth.identities i where i.user_id = uid and i.provider = 'discord' limit 1;
  source := coalesce(discord, meta);
  full_name := btrim(coalesce(
    nullif(source -> 'custom_claims' ->> 'global_name', ''),
    nullif(source ->> 'full_name', ''),
    nullif(source ->> 'name', ''),
    nullif(source ->> 'user_name', ''),
    ''
  ));
  insert into public.profiles as p (user_id, name, avatar_url, friend_code, invite_token)
  values (
    uid,
    left(coalesce(
      nullif(left(btrim(meta ->> 'pseudo'), 30), ''),
      nullif(case when discord is null then split_part(full_name, ' ', 1) else full_name end, ''),
      'Joueur'
    ), 100),
    left(coalesce(source ->> 'avatar_url', source ->> 'picture'), 500),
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

-- Les cartes de tous mes amis (sans leurs notes), avec ce qu'il faut pour les dessiner.
-- (drop : la liste des colonnes a changé, create or replace ne suffit pas)
drop function if exists public.friends_cards();
create function public.friends_cards()
returns table (
  user_id uuid, artist_id text, unlocked_at timestamptz, times_seen integer, last_seen_at timestamptz,
  name text, genre text, rarity text, death date, spotify_id text, images jsonb, photo jsonb
)
language sql stable security definer set search_path = '' as $$
  select c.user_id, c.artist_id, c.unlocked_at, c.times_seen, c.last_seen_at,
         coalesce(f.name, 'Artiste'), coalesce(f.genre, 'chant'), f.rarity, f.death, f.spotify_id,
         coalesce(f.images, '[]'::jsonb), f.photo
  from public.cards c
  left join public.artist_facts f on f.id = c.artist_id
  where c.deleted_at is null and c.user_id in (select public.my_friend_ids());
$$;

revoke all on function public.my_profile(), public.reset_my_codes(), public.add_friend(text),
  public.accept_request(uuid), public.decline_request(uuid), public.cancel_request(uuid), public.my_requests(),
  public.remove_friend(uuid), public.my_friends(), public.friends_cards() from public, anon;
grant execute on function public.my_profile(), public.reset_my_codes(), public.add_friend(text),
  public.accept_request(uuid), public.decline_request(uuid), public.cancel_request(uuid), public.my_requests(),
  public.remove_friend(uuid), public.my_friends(), public.friends_cards() to authenticated;
