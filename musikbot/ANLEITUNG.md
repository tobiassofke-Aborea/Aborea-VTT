# Aborea Musik-Bot

Der Bot läuft während der Session auf deinem PC, geht mit dir in den Discord-Sprachkanal und spielt dort Musik und Geräusche. Die Spieler hören ihn wie eine Person im Kanal und brauchen das VTT dafür nicht offen zu haben. Gesteuert wird er über das Notensymbol im VTT.

Die Musik bleibt auf deinem PC und wird nirgends hochgeladen.

## Einmalig einrichten

1. **Node.js installieren:** Auf https://nodejs.org die LTS-Version herunterladen und mit den Standardeinstellungen installieren.

2. **Bot-Ordner ablegen:** Den Ordner `musikbot` irgendwo hinlegen, zum Beispiel unter `Dokumente\Aborea-Musikbot`.

3. **Bot bei Discord anlegen:**
   - https://discord.com/developers/applications öffnen und auf „New Application“ klicken. Der Name ist das, was im Sprachkanal steht, zum Beispiel „Barde“.
   - Links auf „Bot“ gehen, dann „Reset Token“ und den Token kopieren.
   - Den Token niemandem zeigen. Wer ihn hat, kann den Bot steuern. Wenn er doch mal irgendwo landet, einfach neu erzeugen.

4. **Starten:** `start.bat` doppelklicken.
   - Beim ersten Mal lädt der Bot seine Bausteine herunter. Das dauert ein bis zwei Minuten.
   - Danach fragt er nach dem Token: einfügen (Rechtsklick) und Enter drücken.

5. **Auf den Server einladen:** Das Fenster zeigt einen Einladungslink. Den Link im Browser öffnen, euren Discord-Server wählen und auf „Autorisieren“ klicken.
   - Der Bot braucht nur „Verbinden“ und „Sprechen“.
   - Wenn eure Sprachkanäle eingeschränkt sind, den Bot dort erlauben.

6. **Mit dem VTT koppeln:** Das Fenster zeigt einen Kopplungscode wie `ABCD-EFGH-IJKL`. Im VTT auf das Notensymbol klicken, dann ✎, den Code eintragen und auf „Koppeln“ klicken.

## Musik hinzufügen

Lege die Tracks in den Ordner `Musik` im Bot-Ordner. Unterordner werden zu Kategorien, zum Beispiel `Musik\Taverne`, `Musik\Kampf` oder `Musik\Wetter`. Neue Dateien erscheinen nach ein paar Sekunden von selbst, du musst nichts neu starten.

Diese Dateiformate gehen: mp3, ogg, opus, wav, flac, m4a, aac, webm, wma.

Die Musik kann auch in einem anderen Ordner liegen, zum Beispiel in deiner Musiksammlung:
- `einstellungen.json` mit dem Editor öffnen.
- Bei `musikOrdner` den Pfad eintragen, mit doppelten Backslashes: `"C:\\Users\\Tobias\\Music\\Aborea"`.
- Den Bot neu starten.

Beim ersten Mal misst der Bot die Lautheit jedes Tracks. Das dauert ein paar Sekunden pro Track und passiert nur einmal. Danach spielen alle Tracks ungefähr gleich laut.

## Während der Session

- Vor der Session `start.bat` doppelklicken. Das Fenster offen lassen, Minimieren ist kein Problem.
- Der Bot folgt dir automatisch in den Sprachkanal, in dem du gerade bist. Wenn du den Kanal verlässt, geht er auch.
- Im VTT unter dem Notensymbol:
  - Knopf antippen: Der Knopf startet mit weicher Überblendung. Nochmal antippen blendet ihn aus.
  - Musik-Knöpfe ersetzen sich gegenseitig. Geräusch-Knöpfe (gestrichelter Rand) laufen nebenbei, zum Beispiel Regen unter der Tavernenmusik.
  - ■ blendet alles aus.
  - ♪ regelt die Lautstärke der Musik, ≈ die der Geräusche.
  - ✎: Hier legst du Knöpfe an, ordnest Tracks zu und stellst „Schleife“, „Zufall“ und die Dauer der Überblendung ein. „Ordner als Knopf“ macht aus einem ganzen Unterordner einen Knopf.
- Die Spieler können den Bot in Discord für sich lauter oder leiser stellen: Rechtsklick auf den Bot und dann „Benutzerlautstärke“.
- Zum Beenden das Fenster schließen.

## Wenn etwas hakt

- **Der Punkt am Notensymbol ist nicht grün:** Läuft das Bot-Fenster? Stimmt der Kopplungscode?
- **Der Bot kommt nicht in den Kanal:** Ist er auf dem Server eingeladen? Darf er den Kanal betreten?
- **Es kommt kein Ton:** Im Bot-Fenster stehen Fehlermeldungen. Bei einem Track mit kaputter Datei steht dort `ffmpeg: …`.
- **Bausteine aktualisieren:** Falls Discord etwas an der Sprachverbindung ändert, `aktualisieren.bat` doppelklicken.
