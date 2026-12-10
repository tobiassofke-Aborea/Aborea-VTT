-- Charaktere: Name, Gruppe, Bild, Farbe und zugeordnetes Discord-Konto
-- Kann gefahrlos mehrfach ausgeführt werden.

create table if not exists public.charaktere (
  id text primary key,
  name text not null,
  gruppe text,
  symbol text,
  bild text,
  farbe text,
  discord_id text unique,
  aktualisiert timestamptz not null default now()
);

alter table public.charaktere enable row level security;
drop policy if exists "charaktere lesen" on public.charaktere;
drop policy if exists "charaktere anlegen" on public.charaktere;
drop policy if exists "charaktere aendern" on public.charaktere;
drop policy if exists "charaktere loeschen" on public.charaktere;
create policy "charaktere lesen" on public.charaktere for select to anon using (true);
create policy "charaktere anlegen" on public.charaktere for insert to anon with check (true);
create policy "charaktere aendern" on public.charaktere for update to anon using (true) with check (true);
create policy "charaktere loeschen" on public.charaktere for delete to anon using (true);
grant select, insert, update, delete on public.charaktere to anon;

-- Charaktere aus dem Kampftracker (seed.json), mit Discord-Zuordnung
insert into public.charaktere (id, name, gruppe, symbol, discord_id) values
  ('sturmhard', 'Sturmhard', 'Bad Nauheim', '🔨', '435857265392615434'),
  ('jesel',     'Jesel',     'Bad Nauheim', '🛡️', '296358289602772992'),
  ('solena',    'Solena',    'Bad Nauheim', '🔥', '705135445197062334'),
  ('ari',       'Ari',       'Bad Nauheim', '🦉', '485178832572383244'),
  ('andaria',   'Andaria',   'Berlin',      '👑', null),
  ('astari',    'Astari',    'Berlin',      '🌙', '1574476655924224055'),
  ('yuna',      'Yuna',      'Berlin',      '🍀', null),
  ('mael',      'Mael',      'Berlin',      '🏹', '1574481972950999111'),
  ('elia',      'Elia',      'Berlin',      '⚔️', '1574486191045222410'),
  ('fred',      'Fred',      'Berlin',      '🍲', '1574481129686171713')
on conflict (id) do nothing;
