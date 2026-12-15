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
  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists cards_before_write on public.cards;
create trigger cards_before_write before insert or update on public.cards
  for each row execute function public.cards_before_write();

-- Artistes collectionnés par les joueurs (sans dire qui les a), pour le calcul de rareté
-- (scripts/rarity.mjs) : un artiste ajouté par un joueur reçoit sa rareté au calcul suivant.
-- Seulement l'identifiant et le nom : aucune donnée sur les joueurs.
create or replace function public.collected_artists()
returns table (artist_id text, name text)
language sql stable security definer set search_path = '' as $$
  select distinct on (c.artist_id) c.artist_id, c.name
  from public.cards c
  where c.deleted_at is null
  order by c.artist_id, c.updated_at desc;
$$;

revoke all on function public.collected_artists() from public;
grant execute on function public.collected_artists() to anon, authenticated;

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
