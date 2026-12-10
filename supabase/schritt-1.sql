-- Schritt 1: Spieler-Profile und Bilder
-- Kann gefahrlos mehrfach ausgeführt werden.

create table if not exists public.profile (
  id text primary key,
  aktualisiert timestamptz not null default now()
);
alter table public.profile add column if not exists discord_name text;
alter table public.profile add column if not exists name text;
alter table public.profile add column if not exists bild text;
alter table public.profile add column if not exists farbe text;

alter table public.profile enable row level security;
drop policy if exists "profile lesen" on public.profile;
drop policy if exists "profile anlegen" on public.profile;
drop policy if exists "profile aendern" on public.profile;
create policy "profile lesen" on public.profile for select to anon using (true);
create policy "profile anlegen" on public.profile for insert to anon with check (true);
create policy "profile aendern" on public.profile for update to anon using (true) with check (true);
grant select, insert, update on public.profile to anon;

-- Öffentlicher Speicherbereich für Bilder (max. 5 MB pro Datei, nur Bilder)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bilder', 'bilder', true, 5242880, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "bilder hochladen" on storage.objects;
create policy "bilder hochladen" on storage.objects for insert to anon
  with check (bucket_id = 'bilder');
