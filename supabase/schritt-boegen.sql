-- Charakterbögen aus der Aborea-App (über die Edge Function hochgeladen)
-- id = "<discord-id>:<charakter-id aus der App>"
create table if not exists public.boegen (
  id text primary key,
  discord_id text not null,
  char_id text not null,
  name text,
  daten jsonb not null default '{}'::jsonb,
  aktualisiert timestamptz not null default now()
);
create index if not exists boegen_discord on public.boegen (discord_id);

alter table public.boegen enable row level security;
drop policy if exists "boegen lesen" on public.boegen;
create policy "boegen lesen" on public.boegen for select to anon using (true);
grant select on public.boegen to anon;
grant select, insert, update, delete on public.boegen to service_role;

-- Live-Aktualisierung im VTT
alter publication supabase_realtime add table public.boegen;
