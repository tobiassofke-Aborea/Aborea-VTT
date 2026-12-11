#!/usr/bin/env python3
"""Item-Schmiede der Spielleitung ins VTT übernehmen.

Quelle bleibt im App-Repo: quelle/spielleitung.html (dort wird sie weiter bearbeitet).
Dieses Skript kopiert sie nach sl/schmiede.html (dazu den Katalog als sl/katalog.json) und hängt zwei Dinge an:
  - Schriften aus dem VTT statt Google Fonts (Discord lässt fremde Server nicht zu)
  - die Brücke zum VTT (sl/schmiede-bruecke.js): „Am Spieltisch geben“ neben den Teilen-Knöpfen

Aufruf:  python3 tools/schmiede-uebernehmen.py /pfad/zum/Aborea-App-Repo
"""
import pathlib, re, sys

app = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '../Aborea-App')
quelle = app / 'quelle' / 'spielleitung.html'
ziel = pathlib.Path(__file__).resolve().parent.parent / 'sl' / 'schmiede.html'

html = quelle.read_text(encoding='utf-8')
schriften = '''<style>
@font-face{font-family:"Alegreya Sans";src:url("../fonts/alegreya-400.woff2") format("woff2");font-weight:400;font-display:swap}
@font-face{font-family:"Alegreya Sans";src:url("../fonts/alegreya-500.woff2") format("woff2");font-weight:500;font-display:swap}
@font-face{font-family:"Alegreya Sans";src:url("../fonts/alegreya-700.woff2") format("woff2");font-weight:700;font-display:swap}
@font-face{font-family:"IM Fell English SC";src:url("../fonts/fell.woff2") format("woff2");font-weight:400;font-display:swap}
</style>'''
html, n = re.subn(r'<link rel="preconnect" href="https://fonts\.googleapis\.com">\s*<link rel="stylesheet" href="https://fonts\.googleapis\.com[^"]*">', schriften, html)
if n != 1:
    sys.exit('Google-Fonts-Zeilen nicht gefunden – Quelle hat sich geändert, Skript anpassen.')
if '</body></html>' not in html:
    sys.exit('Ende der Seite nicht gefunden.')
html = html.replace('</body></html>', '<script src="schmiede-bruecke.js"></script>\n</body></html>')
html = html.replace('<!doctype html>', '<!doctype html>\n<!-- AUTOMATISCH KOPIERT aus Aborea-App/quelle/spielleitung.html (tools/schmiede-uebernehmen.py). Nicht hier bearbeiten. -->', 1)
ziel.write_text(html, encoding='utf-8')
print('geschrieben:', ziel, f'({len(html) // 1024} KB)')

# Katalog (IV_KAT) als eigene Datei – der Markt im VTT wählt daraus Waren aus
import json
m = re.search(r'const IV_KAT=(\[.*?\]);\n', html, re.S)
if not m:
    sys.exit('IV_KAT nicht gefunden – Quelle hat sich geändert, Skript anpassen.')
katalog = json.loads(m.group(1))
kziel = ziel.parent / 'katalog.json'
kziel.write_text(json.dumps(katalog, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print('geschrieben:', kziel, f'({len(katalog)} Einträge)')
