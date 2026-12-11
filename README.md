# Aborea VTT

Virtual Tabletop für die Aborea-Runde, läuft als Discord Activity.

- index.html, app.js: die Web-App (GitHub Pages)
- brett.js: Spielfläche (verschieben, zoomen, Raster, Figuren)
- discord-sdk.js: Discord Embedded App SDK 2.5.0, gebündelt
- supabase.js: supabase-js 2.120.0, gebündelt
- supabase/discord-token.ts: Edge Function für den Token-Tausch (im Supabase-Dashboard eingefügt)

## Item-Schmiede (Spielleitungs-Ansicht)

`sl/schmiede.html` ist eine Kopie von `quelle/spielleitung.html` aus dem App-Repo. Bearbeitet wird die Schmiede dort.
Danach hier übernehmen:

    python3 tools/schmiede-uebernehmen.py /pfad/zum/Aborea-App-Repo

Die Sammlung liegt in Supabase (Tabelle `kv`, Eintrag `sl:schmiede`) und wird beim Öffnen geladen und bei jeder Änderung gespeichert.
