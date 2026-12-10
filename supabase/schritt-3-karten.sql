-- Schritt 2 Nachtrag: Gegnergröße mit Kommastellen (z. B. 0,5 oder 7,5 Felder)
alter table if exists public.vorlagen alter column groesse type real;

-- Schritt 3: Karten-Bibliothek
-- Kann gefahrlos mehrfach ausgeführt werden.
create table if not exists public.karten (
  id text primary key,
  name text not null,
  bild text not null,
  verhaeltnis real not null default 1,
  breite_px int,
  aktualisiert timestamptz not null default now()
);
alter table public.karten enable row level security;
drop policy if exists "karten lesen" on public.karten;
drop policy if exists "karten anlegen" on public.karten;
drop policy if exists "karten aendern" on public.karten;
drop policy if exists "karten loeschen" on public.karten;
create policy "karten lesen" on public.karten for select to anon using (true);
create policy "karten anlegen" on public.karten for insert to anon with check (true);
create policy "karten aendern" on public.karten for update to anon using (true) with check (true);
create policy "karten loeschen" on public.karten for delete to anon using (true);
grant select, insert, update, delete on public.karten to anon;
