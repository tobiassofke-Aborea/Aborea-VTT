-- Schritt 2: Gegner-Vorlagen
-- Kann gefahrlos mehrfach ausgeführt werden.
create table if not exists public.vorlagen (
  id text primary key,
  name text not null,
  bild text,
  symbol text,
  farbe text,
  groesse int not null default 1,
  aktualisiert timestamptz not null default now()
);
alter table public.vorlagen enable row level security;
drop policy if exists "vorlagen lesen" on public.vorlagen;
drop policy if exists "vorlagen anlegen" on public.vorlagen;
drop policy if exists "vorlagen aendern" on public.vorlagen;
drop policy if exists "vorlagen loeschen" on public.vorlagen;
create policy "vorlagen lesen" on public.vorlagen for select to anon using (true);
create policy "vorlagen anlegen" on public.vorlagen for insert to anon with check (true);
create policy "vorlagen aendern" on public.vorlagen for update to anon using (true) with check (true);
create policy "vorlagen loeschen" on public.vorlagen for delete to anon using (true);
grant select, insert, update, delete on public.vorlagen to anon;
