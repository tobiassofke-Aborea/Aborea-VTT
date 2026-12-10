-- Speicher für die Spielfläche: ein Eintrag pro Raum (Sprachkanal)
create table if not exists public.raeume (
  id text primary key,
  stand jsonb not null default '{}'::jsonb,
  aktualisiert timestamptz not null default now()
);

alter table public.raeume enable row level security;

-- Vorerst: Jeder mit dem öffentlichen Schlüssel darf lesen und schreiben, nicht löschen.
create policy "raeume lesen" on public.raeume for select to anon using (true);
create policy "raeume anlegen" on public.raeume for insert to anon with check (true);
create policy "raeume aendern" on public.raeume for update to anon using (true) with check (true);

grant select, insert, update on public.raeume to anon;
