-- À lancer UNE fois, environ deux semaines après la mise en ligne du carnet de concerts, quand tous les
-- téléphones ont la nouvelle version de l'appli. Supabase → SQL Editor → New query → Run.
--
-- Retire ce que seule l'ancienne version utilisait : les copies du nom, du genre, de la photo et de la
-- rareté sur chaque carte (elles sont dans la table artists), la note unique (jamais remplie, remplacée par
-- le carnet), et les anciennes fonctions.
-- Attention : ces colonnes sont effacées pour de bon. Les cartes, elles, ne changent pas.

begin;

drop trigger if exists cards_fill_old on public.cards;
drop function if exists public.cards_fill_old();
drop function if exists public.collected_artists();
drop function if exists public.catalog_photos(text[]);

alter table public.cards
  drop column if exists note,
  drop column if exists name,
  drop column if exists genre,
  drop column if exists rarity,
  drop column if exists rarity_frozen_at,
  drop column if exists photo,
  drop column if exists spotify_id,
  drop column if exists death;

alter table public.artists
  drop column if exists spotify_url,
  drop column if exists seen_at;

commit;
