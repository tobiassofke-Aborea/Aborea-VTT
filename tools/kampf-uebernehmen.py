#!/usr/bin/env python3
"""Kampf-Tracker aus dem Aborea-App-Repo ins VTT übernehmen.

Aufruf:  python3 tools/kampf-uebernehmen.py <Pfad zu Aborea-App>/quelle/kampf-tracker

Erzeugt kampf/tracker.js, kampf/tracker.css, kampf/tracker.html und kampf/seed.json.
Der Tracker-Kern bleibt unverändert; angepasst wird nur, was das VTT anders braucht:
- Speicher kommt vom VTT (Supabase) statt aus localStorage
- alles läuft in einem Shadow-DOM (eigene Styles, keine Kollision mit dem VTT)
- Farben/Schriften wie die Charakterbogen-App (dunkel)
"""
import json, re, sys, pathlib

quelle = pathlib.Path(sys.argv[1])
ziel = pathlib.Path(__file__).resolve().parent.parent / 'kampf'
ziel.mkdir(exist_ok=True)

# ---------- tracker.js ----------
js = (quelle / 'src' / 'tracker.js').read_text(encoding='utf-8')

def ersetze(alt, neu, anzahl=1):
    global js
    if js.count(alt) < anzahl:
        sys.exit('Nicht gefunden (Tracker hat sich geändert?): ' + alt[:80])
    js = js.replace(alt, neu)

ersetze("import SEED from './seed.json';\n", '')
# Speicher wird vom VTT gestellt
i = js.index('const store = {'); j = js.index('\n};\n', i) + 3
js = js[:i] + 'let store = null;   // vom VTT gestellt (Supabase)\nlet SEED = null;    // vom VTT geladen (seed.json)' + js[j:]
ersetze('export function startGM(publish){',
        'export function startGM(publish, opts){\nconst root = opts.root;\nstore = opts.store;\nSEED = opts.seed;\nconst onChange = opts.onChange || (() => {});')
# DOM-Zugriffe auf das Shadow-DOM beschränken
ersetze('name: "Gegner Lvl " + lvl,', 'name: "Lvl " + lvl,')
ersetze("const $ = sel => document.querySelector(sel);", "const $ = sel => root.querySelector(sel);")
ersetze("const $$ = sel => Array.from(document.querySelectorAll(sel));", "const $$ = sel => Array.from(root.querySelectorAll(sel));")
js = js.replace("document.getElementById(", "root.getElementById(")
ersetze("document.addEventListener('click', () => { $('#miniPopup').style.display = 'none'; });",
        "root.addEventListener('click', () => { $('#miniPopup').style.display = 'none'; });")
# Nach jeder Änderung den vollen Kampf ans VTT melden (nur lokal beim Spielleiter, für Tokens)
ersetze("    publish({ turnCount, queue, active: queue[0] || null, next: queue[1] || null });",
        "    publish({ turnCount, queue, active: queue[0] || null, next: queue[1] || null });\n    onChange(combat);")
ersetze("setStatus('bereit — Daten werden in diesem Browser gespeichert. Backup: ⚙️ → Speichern / Laden.');",
        "setStatus('bereit — Daten werden in Supabase gespeichert. Backup: ⚙️ → Speichern / Laden.');")
# Knopf „Tot“ neben „Deaktivieren“ (VTT: Token wird zur Leiche)
ersetze("""<button class="btn small" data-act="toggleDisabled" data-id="${c.id}">${c.disabled ? 'Aktivieren' : 'Deaktivieren'}</button>""",
        """<button class="btn small" data-act="toggleDisabled" data-id="${c.id}">${c.disabled ? 'Aktivieren' : 'Deaktivieren'}</button>
        <button class="btn small" data-act="toggleDead" data-id="${c.id}">${c.dead ? 'Wiederbeleben' : 'Tot'}</button>""")
ersetze("""  } else if(act==='toggleDisabled'){""", """  } else if(act==='toggleDead'){
    c.dead = !c.dead;
    if(!c.history) c.history = [];
    c.history.push(`Zug ${turnCount}: ${c.dead ? 'besiegt' : 'wiederbelebt'}`);
    saveCombat(); render();
  } else if(act==='toggleDisabled'){""")

# Schnittstelle fürs VTT zurückgeben
ersetze("applySeed().then(loadAll);\n}", """applySeed().then(loadAll);

return {
  // Teilnehmer per id aktivieren/deaktivieren (z. B. wenn das Token umgeschaltet wird)
  setzeAktiv(id, aktiv){
    const c = combat.find(x => x.id === id);
    if(!c || !!c.disabled === !aktiv) return;
    c.disabled = !aktiv;
    if(!c.history) c.history = [];
    c.history.push(`Zug ${turnCount}: ${c.disabled ? 'deaktiviert (setzt aus)' : 'wieder aktiviert'}`);
    saveCombat(); render();
  },
  teilnehmer(){ return combat; },
};
}""")
(ziel / 'tracker.js').write_text('// Automatisch erzeugt aus Aborea-App/quelle/kampf-tracker/src/tracker.js\n// mit tools/kampf-uebernehmen.py – hier nicht von Hand ändern.\n' + js, encoding='utf-8')

# ---------- tracker.css / tracker.html ----------
html = (quelle / 'index.html').read_text(encoding='utf-8')
css = re.search(r'<style>(.*?)</style>', html, re.S).group(1)
# Rollen-/Spieleransicht von Owlbear braucht das VTT nicht
css = css[:css.index('/* Rollen:')] if '/* Rollen:' in css else css
css = css.replace(':root{', ':host{', 1)
css = re.sub(r'\n\s*body\{', '\n  .kt{', css, count=1)
css += """
  /* ---------- Anpassungen fürs VTT: dunkel, Schriften der Charakterbogen-App ---------- */
  :host{
    display:block; position:relative;
    --bg:#1a1814; --panel:#24211c; --panel-2:#2c2822; --line:#4a4236;
    --text:#ece5d7; --muted:#a59a89; --accent:#d0ab72; --accent-dim:#3a3022; --accent-text:#e3c48f;
    --warn-text:#e0b25a; --danger:#e2685e; --danger-dim:#3a2321; --ok:#8cc07f; --ok-bright:#8cc07f;
    --warn:#d9a13a; --mana:#76a7d8; --player:#d0ab72; --npc:#e2685e;
    --sans:"Alegreya Sans","Segoe UI",system-ui,sans-serif; --heading:"IM Fell English SC",Georgia,serif;
  }
  .kt{ background:transparent; padding-bottom:12px; font-size:15px; }
  header{ background:transparent; padding:8px 44px 8px 4px; position:static; }
  header h1{ font-weight:400; }
  main{ padding:8px 4px; max-width:none; }
  .combat-row{ max-width:none; box-shadow:none; }
  .fab-settings{ position:absolute; top:8px; right:4px; bottom:auto; }
  footer.status{ position:static; background:transparent; border-top:1px solid var(--line); padding:6px 4px; }
  button.btn{ font-family:var(--sans); font-weight:500; letter-spacing:0; }
  button.btn.primary{ background:var(--accent); border-color:var(--accent); color:#24211c; font-weight:700; }
  button.btn.primary:hover{ background:#e0bd85; }
  select, input[type=text], input[type=number]{ background:var(--bg); }
  #view-kampf .toolbar select, #view-kampf .toolbar button.btn{ width:auto; min-width:120px; }
  .modal-overlay{ position:fixed; }
"""
(ziel / 'tracker.css').write_text('/* Automatisch erzeugt mit tools/kampf-uebernehmen.py */\n' + css, encoding='utf-8')

body = re.search(r'<body>(.*?)<script', html, re.S).group(1)
body = re.sub(r'<section id="player-view">.*?</section>', '', body, flags=re.S)
(ziel / 'tracker.html').write_text('<div class="kt">' + body.strip() + '</div>\n', encoding='utf-8')

# ---------- seed.json ----------
seed = json.loads((quelle / 'src' / 'seed.json').read_text(encoding='utf-8'))
# Vorlagen stehen für Stufen: „Gegner 3“ → „Lvl 3“
for t in seed.get('templates', []):
    t['name'] = re.sub(r'^Gegner (?:Lvl )?(\d+)$', r'Lvl \1', t['name'])
(ziel / 'seed.json').write_text(json.dumps(seed, ensure_ascii=False, indent=1), encoding='utf-8')
print('Übernommen nach', ziel)
