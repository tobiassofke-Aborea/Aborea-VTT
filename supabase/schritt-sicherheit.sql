-- Sicherheit: Schreiben nur noch über die Edge Function "discord-token" (prüft die Discord-Anmeldung).
-- Mit dem öffentlichen Schlüssel darf man danach nur noch LESEN.
-- Erst ausführen, wenn das VTT mit der neuen Edge Function läuft (Speichern klappt).

-- Vorher (Schritt 1): Die Edge Function schreibt mit der Rolle service_role – die braucht Rechte auf die Tabellen
grant select, insert, update, delete on public.raeume, public.profile, public.charaktere, public.vorlagen, public.karten, public.kv to service_role;

-- raeume
drop policy if exists "raeume anlegen" on public.raeume;
drop policy if exists "raeume aendern" on public.raeume;
revoke insert, update, delete on public.raeume from anon, authenticated;

-- profile
drop policy if exists "profile anlegen" on public.profile;
drop policy if exists "profile aendern" on public.profile;
revoke insert, update, delete on public.profile from anon, authenticated;

-- charaktere
drop policy if exists "charaktere anlegen" on public.charaktere;
drop policy if exists "charaktere aendern" on public.charaktere;
drop policy if exists "charaktere loeschen" on public.charaktere;
revoke insert, update, delete on public.charaktere from anon, authenticated;

-- vorlagen
drop policy if exists "vorlagen anlegen" on public.vorlagen;
drop policy if exists "vorlagen aendern" on public.vorlagen;
drop policy if exists "vorlagen loeschen" on public.vorlagen;
revoke insert, update, delete on public.vorlagen from anon, authenticated;

-- karten
drop policy if exists "karten anlegen" on public.karten;
drop policy if exists "karten aendern" on public.karten;
drop policy if exists "karten loeschen" on public.karten;
revoke insert, update, delete on public.karten from anon, authenticated;

-- kv (Kampftracker)
drop policy if exists "kv anlegen" on public.kv;
drop policy if exists "kv aendern" on public.kv;
revoke insert, update, delete on public.kv from anon, authenticated;

-- Bilder: direktes Hochladen sperren (läuft jetzt über signierte Links aus der Edge Function)
drop policy if exists "bilder hochladen" on storage.objects;

-- Kontrolle: Diese Abfrage sollte nur noch Lese-Regeln (SELECT) zeigen
select tablename, policyname, cmd from pg_policies
where schemaname in ('public', 'storage') order by tablename, policyname;
