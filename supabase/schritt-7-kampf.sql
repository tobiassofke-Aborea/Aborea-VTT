-- Schritt 7: Speicher für den Kampftracker (Vorlagen, Gruppen, Kampf pro Sprachkanal)
create table if not exists public.kv (
  id text primary key,
  wert text,
  aktualisiert timestamptz not null default now()
);
alter table public.kv enable row level security;
drop policy if exists "kv lesen" on public.kv;
drop policy if exists "kv anlegen" on public.kv;
drop policy if exists "kv aendern" on public.kv;
create policy "kv lesen" on public.kv for select to anon using (true);
create policy "kv anlegen" on public.kv for insert to anon with check (true);
create policy "kv aendern" on public.kv for update to anon using (true) with check (true);
grant select, insert, update on public.kv to anon;
notify pgrst, 'reload schema';
