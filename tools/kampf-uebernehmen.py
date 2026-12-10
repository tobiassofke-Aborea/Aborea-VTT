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

# ---------- Würfeln: Einzelwürfel in kleiner Leiste (Animation wie im Charakterbogen), Krit mit Schaden ----------
ersetze("// ---------- Rendering ----------", r"""// ---------- VTT: Würfelleiste und Krit ----------
// Würfelt eine Angabe wie "2W6+3" und merkt sich jeden einzelnen Würfel.
function wuerfelDetail(notation){
  if(!notation) return null;
  const cleaned = notation.trim().replace(/\s+/g,'');
  if(!cleaned) return null;
  const overall = /^[+-]?\d+([wWdD]\d+)?([+-]\d+([wWdD]\d+)?)*$/;
  if(!overall.test(cleaned)) return null;
  const terms = cleaned.match(/[+-]?\d+(?:[wWdD]\d+)?/g) || [];
  const wuerfel = []; let flat = 0;
  terms.forEach(term => {
    const neg = term.startsWith('-');
    const body = term.replace(/^[+-]/, '');
    const m = body.match(/^(\d+)[wWdD](\d+)$/);
    if(m){
      const n = parseInt(m[1],10), s = parseInt(m[2],10);
      for(let i=0;i<n;i++) wuerfel.push({ s, v: 1 + Math.floor(Math.random()*s), neg });
    } else flat += (neg?-1:1)*parseInt(body,10);
  });
  const total = wuerfel.reduce((a,w)=>a+(w.neg?-w.v:w.v),0) + flat;
  return { total, wuerfel, flat };
}
// Würfelformen aus der Charakterbogen-App
function wuerfelForm(s){
  if(s===10) return '<path class="f" d="M25 3 47 21 25 48 3 21Z"/><path class="e" d="M3 21 25 29 47 21M25 29V48"/>';
  if(s===6) return '<rect class="f" x="6" y="6" width="38" height="38" rx="7"/>';
  if(s===4) return '<path class="f" d="M25 4 47 44H3Z"/>';
  if(s===8) return '<path class="f" d="M25 3 46 25 25 47 4 25Z"/><path class="e" d="M4 25H46"/>';
  if(s===12) return '<path class="f" d="M25 3 47 19 39 45H11L3 19Z"/>';
  if(s===20) return '<path class="f" d="M25 3 45 14V36L25 47 5 36V14Z"/><path class="e" d="M25 3 14 31H36ZM5 14 14 31 25 47 36 31 45 14"/>';
  return '<path class="f" d="M25 3 45 14V36L25 47 5 36V14Z"/>';
}
const letzterWurf = {};   // id → { zug, zuletzt: 'atk'|'dmg', atk, dmg, krit } – gilt nur im laufenden Zug
const ruhigeBewegung = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

function wuerfeln(c, art){
  let e = letzterWurf[c.id];
  if(!e || e.zug !== turnCount) e = letzterWurf[c.id] = { zug: turnCount };
  const r = wuerfelDetail(art==='atk' ? c.attack : c.damage);
  e.zuletzt = art;
  e.leisteZu = false;
  e[art] = r || { fehler: true };
  if(art==='dmg'){
    e.krit = null;
    if(r){
      // Automatischer W100-Kritwurf nach dem Schaden; Krit = doppelter Schaden
      const schwelle = c.kritThreshold ?? 5;
      const w100 = 1 + Math.floor(Math.random()*100);
      e.krit = { w100, schwelle, treffer: w100 <= schwelle, schaden: r.total, doppelt: r.total*2 };
      if(e.krit.treffer){
        if(!c.history) c.history = [];
        c.history.push(`Zug ${turnCount}: 💥 Kritischer Treffer (W100: ${w100} ≤ ${schwelle}) · Schaden ${r.total} → ${r.total*2}`);
        saveCombat();
      }
    }
  }
  wurfZeigen(c.id, true);
}

function wurfZeigen(id, animiert){
  const e = letzterWurf[id];
  const atkEl = $('#res-attack-'+id), dmgEl = $('#res-damage-'+id), kritEl = $('#res-krit-'+id), track = $('#wurf-'+id);
  if(!track) return;
  const box = track.parentElement;
  if(!e || e.zug !== turnCount){ box.classList.add('leer'); return; }
  const ergebnis = (el, w, pop) => {
    if(!el) return;
    el.textContent = !w ? '' : (w.fehler ? '?' : w.total);
    el.classList.toggle('wartet', false);
    if(pop){ el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
  };
  const kritZeigen = () => {
    if(!kritEl) return;
    const k = e.krit;
    if(k && k.treffer){
      kritEl.className = 'krit-result krit-hit';
      kritEl.innerHTML = `💥 Krit! Schaden ${k.schaden} → <b>${k.doppelt}</b><span class="krit-roll-note">W100 ${k.w100} ≤ ${k.schwelle}</span>`;
    } else { kritEl.className = 'krit-result'; kritEl.textContent = ''; }
  };
  const art = e.zuletzt, w = e[art];
  const aktivEl = art==='atk' ? atkEl : dmgEl;
  ergebnis(atkEl, e.atk); ergebnis(dmgEl, e.dmg);
  const ohneAnimation = !animiert || ruhigeBewegung();
  if(ohneAnimation || art!=='dmg') kritZeigen(); else { kritEl.className = 'krit-result'; kritEl.textContent = ''; }
  box.querySelector('.wurf-art').textContent = art==='atk' ? '🎯' : '⚔️';
  if(!w || w.fehler || !w.wuerfel.length || e.leisteZu){ box.classList.add('leer'); return; }
  box.classList.remove('leer');
  track.innerHTML = '';
  const liste = w.wuerfel.slice(0, 24);
  const W = track.clientWidth || 180, S = 26, G = 4, per = Math.max(1, Math.floor((W-6)/(S+G)));
  const reihen = Math.max(1, Math.ceil(liste.length/per));
  track.style.height = (reihen*(S+G)+2) + 'px';
  liste.forEach((it,i) => { it.reihe = Math.floor(i/per); });
  for(let r=0;r<reihen;r++){
    const inReihe = liste.filter(x=>x.reihe===r);
    const plaetze = [...Array(per).keys()].sort(()=>Math.random()-.5).slice(0,inReihe.length).sort((a,b)=>a-b);
    inReihe.forEach((x,j) => { x.tx = 3 + plaetze[j]*(S+G) + Math.random()*2; x.ty = 2 + r*(S+G); });
  }
  if(!ohneAnimation && aktivEl){ aktivEl.textContent = '…'; aktivEl.classList.add('wartet'); }
  let gelandet = 0;
  const maxX = W - S - 2, kRot = 360/(Math.PI*S);
  liste.forEach((it,i) => {
    const el = document.createElement('div');
    el.className = 'dz' + (it.neg ? ' neg' : '');
    el.innerHTML = `<svg viewBox="0 0 50 50">${wuerfelForm(it.s)}</svg><span>?</span>`;
    el.style.transform = `translate(-40px,${it.ty}px)`;
    track.appendChild(el);
    const sp = el.querySelector('span');
    const lande = () => {
      sp.textContent = (it.neg ? '−' : '') + it.v;
      if(!it.neg && it.v===it.s) el.classList.add('max');
      if(++gelandet===liste.length && !ohneAnimation && track.isConnected){ ergebnis(aktivEl, w, true); kritZeigen(); }
    };
    if(ohneAnimation){ el.style.transform = `translate(${it.tx}px,${it.ty}px)`; lande(); return; }
    const flimmern = setInterval(() => { sp.textContent = 1 + Math.floor(Math.random()*it.s); }, 60);
    setTimeout(() => {
      const start = performance.now(), T = 1050, split = .42, x0 = -S;
      function frame(now){
        if(!el.isConnected){ clearInterval(flimmern); return; }
        const p = Math.min(1, (now-start)/T); let x, y = 0;
        if(p<split){ const q = p/split; x = x0 + (maxX-x0)*(q*(.55+.45*q)); }
        else { const q = (p-split)/(1-split), k = 1 - Math.pow(1-q,3); x = maxX + (it.tx-maxX)*k; y = -Math.sin(Math.min(1,q*3.2)*Math.PI)*5*(1-q); }
        el.style.transform = `translate(${x}px,${it.ty+y}px) rotate(${(x-it.tx)*kRot}deg)`;
        if(p<1) requestAnimationFrame(frame); else { clearInterval(flimmern); lande(); }
      }
      requestAnimationFrame(frame);
    }, i*90);
  });
}

// Würfelleiste schließen, sobald ein anderer Knopf gedrückt wird (Ergebnis und Krit bleiben stehen)
function wuerfelLeisteZu(){
  Object.values(letzterWurf).forEach(e => { e.leisteZu = true; });
  $$('.wurf').forEach(b => b.classList.add('leer'));
}
root.addEventListener('pointerdown', (ev) => {
  const b = ev.target.closest('button');
  if(b && !b.classList.contains('dice-btn')) wuerfelLeisteZu();
}, true);

// ---------- Rendering ----------""")
ersetze("function render(){\n  renderCombat();", "function render(){\n  renderCombat();\n  Object.keys(letzterWurf).forEach(id => wurfZeigen(id, false));")
ersetze("    main.appendChild(rollRow);", """    main.appendChild(rollRow);

    const wurfRow = document.createElement('div');
    wurfRow.className = 'wurf leer';
    wurfRow.innerHTML = `<span class="wurf-art"></span><div class="track" id="wurf-${c.id}"></div>`;
    main.appendChild(wurfRow);""")
ersetze("""  if(act==='rollAttack'){
    const r = rollDice(c.attack);
    $('#res-attack-'+id).textContent = r===null ? '?' : r;
  } else if(act==='rollDamage'){
    const r = rollDice(c.damage);
    $('#res-damage-'+id).textContent = r===null ? '?' : r;
    rollKritCheck(c);
  }""", """  if(act==='rollAttack'){
    wuerfeln(c, 'atk');
  } else if(act==='rollDamage'){
    wuerfeln(c, 'dmg');
  }""")

# ---------- Kompakte Darstellung fürs VTT: kurze Beschriftungen, Symbole statt Wörter ----------
# (Funktion bleibt gleich; die langen Bezeichnungen stehen im title, also beim Überfahren mit der Maus)
kurz = [
  ("""${c.id===activeId ? '<span class="turn-label">▶ Aktueller Zug</span>' : ''}""",
   """${c.id===activeId ? '<span class="turn-label" title="Aktueller Zug">▶</span>' : ''}"""),
  ("""${c.dead?'💀 ':''}${c.disabled?'⏸️ ':''}${escapeHtml(c.name)}</span>""",
   """${c.dead?'💀 ':''}${c.disabled?'⏸️ ':''}${c.type==='npc' ? `${c.verbuendet ? '🛡 Verbündeter' : 'Gegner'} <span class="lvl">${escapeHtml(c.name)}</span>` : escapeHtml(c.name)}</span>"""),
  ("""<span class="ini-val">INI ${c.currentInit}</span>""", """<span class="ini-val" title="Gesamt-INI">${c.currentInit}</span>"""),
  ("""${collapsed ? `<span class="hp-mini">❤️ ${c.hp}/${c.maxHp}</span>` : ''}""",
   """<span class="hp-mini" title="Lebenspunkte">${c.hp}/${c.maxHp}</span>"""),
  ("""<span class="hp-label">❤️ LP <b>${c.hp}</b>/${c.maxHp}</span>""", """<span class="hp-label">❤️</span>"""),
  ("""<input type="number" class="lp-input" placeholder="Wert" id="lp-input-${c.id}">""",
   """<input type="number" class="lp-input" placeholder="LP" title="Wert für Schaden (Enter) oder Heilung" id="lp-input-${c.id}">"""),
  ("""<button class="btn small danger" data-act="applyDamage" data-id="${c.id}">Schaden</button>""",
   """<button class="btn small danger" data-act="applyDamage" data-id="${c.id}" title="Schaden (Rüstung wird abgezogen)">−</button>"""),
  ("""<button class="btn small ok" data-act="applyHeal" data-id="${c.id}">Heilen</button>""",
   """<button class="btn small ok" data-act="applyHeal" data-id="${c.id}" title="Heilen">+</button>"""),
  ("""<span class="action-label">🎯 Treffer</span>""", """<span class="action-label" title="Treffer">🎯</span>"""),
  ("""<span class="action-label">⚔️ Schaden</span>""", """<span class="action-label" title="Schaden">⚔️</span>"""),
  ("""<span class="counter ap">⚡ AP
        <button class="counter-btn" data-act="ap-1" data-id="${c.id}">−</button>
        <span class="counter-val">${c.ap}</span><span class="counter-max">/${c.apMax||0}</span>""",
   """<span class="counter ap"><span class="counter-sym" title="Aktionspunkte">⚡</span>
        <span class="counter-wert"><span class="counter-val">${c.ap}</span><span class="counter-max">/${c.apMax||0}</span></span>
        <button class="counter-btn" data-act="ap-1" data-id="${c.id}">−</button>"""),
  ("""<span class="counter mana">🔮 Mana
        <button class="counter-btn" data-act="mana-1" data-id="${c.id}">−</button>
        <span class="counter-val">${c.mana}</span><span class="counter-max">/${c.manaMax||0}</span>""",
   """<span class="counter mana"><span class="counter-sym" title="Mana">🔮</span>
        <span class="counter-wert"><span class="counter-val">${c.mana}</span><span class="counter-max">/${c.manaMax||0}</span></span>
        <button class="counter-btn" data-act="mana-1" data-id="${c.id}">−</button>"""),
  ("""refRow.innerHTML = `<span class="ref-item">🛡️ Rüstung ${c.armor}</span><span class="ref-item">🎯 Krit ${c.kritThreshold ?? 5}</span><span class="ref-item">⏱️ Basis-INI ${c.baseInit} · ${turnsOf(c)}× dran</span>`;""",
   """refRow.innerHTML = `<span class="ref-item" title="Rüstung">🛡️${c.armor}</span><span class="ref-item" title="Krit ab (W100)">K${c.kritThreshold ?? 5}</span><span class="ref-item" title="Basis-INI · so oft schon dran">⏱️${c.baseInit} · ${turnsOf(c)}×</span>`;"""),
  ("""<button class="btn small" data-act="toggleHistory" data-id="${c.id}">${expandedHistory.has(c.id)?'Verlauf ▲':'Verlauf ▾'} (${hist.length-1})</button>""",
   """<button class="btn small" data-act="toggleHistory" data-id="${c.id}" title="Verlauf">📜 ${hist.length-1}${expandedHistory.has(c.id)?' ▴':''}</button>"""),
  ("""<button class="btn small" data-act="editIni" data-id="${c.id}">Basis-INI ändern</button>""",
   """<button class="btn small" data-act="editIni" data-id="${c.id}" title="Basis-INI ändern">⏱️</button>"""),
  ("""<button class="btn small" data-act="toggleDisabled" data-id="${c.id}">${c.disabled ? 'Aktivieren' : 'Deaktivieren'}</button>""",
   """<button class="btn small" data-act="toggleDisabled" data-id="${c.id}" title="${c.disabled ? 'Aktivieren' : 'Deaktivieren (setzt aus)'}">${c.disabled ? '▶' : '⏸'}</button>"""),
  ("""<button class="btn small" data-act="toggleDead" data-id="${c.id}">${c.dead ? 'Wiederbeleben' : 'Tot'}</button>""",
   """<button class="btn small" data-act="toggleDead" data-id="${c.id}" title="${c.dead ? 'Wiederbeleben' : 'Tot'}">${c.dead ? '♥' : '💀'}</button>"""),
  ("""<button class="btn small danger" data-act="remove" data-id="${c.id}">Entfernen</button>""",
   """<button class="btn small danger" data-act="remove" data-id="${c.id}" title="Aus dem Kampf entfernen">✕</button>"""),
]
for alt, neu in kurz:
    ersetze(alt, neu)

# Schnittstelle fürs VTT zurückgeben
ersetze("applySeed().then(loadAll);\n}", """const bereit = applySeed().then(loadAll);

return {
  bereit,   // erst danach sind Vorlagen und Gruppen geladen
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
  wuerfelLeisteZu,
  // Gruppen und Spieler-Vorlagen für den Spieler-Tab im VTT
  gruppen(){ return groups.map(g => ({ id: g.id, name: g.name })); },
  gruppeAnlegen(name){
    const vorhanden = groups.find(g => g.name.trim().toLowerCase() === String(name).trim().toLowerCase());
    if(vorhanden) return vorhanden.id;
    const g = { id: uid(), name: String(name).trim() };
    groups.push(g); saveGroups(); render();
    return g.id;
  },
  // Spieler-Vorlage zum VTT-Spieler anlegen oder anpassen (verknüpft über vttId, sonst über den Namen)
  spielerVorlageSetzen({ vttId, name, altName, icon, groupId }){
    const n = (x) => String(x || '').trim().toLowerCase();
    let t = playerTemplates.find(x => x.vttId === vttId)
      || playerTemplates.find(x => n(x.name) === n(altName || name));
    if(!t){
      t = { id: uid(), name, hp: 20, initiative: 10, armor: 0, attack: '1W20+0', damage: '1W6+0', apMax: 3, manaMax: 0, kritThreshold: 5, groupId: '', icon: icon || '⭐' };
      playerTemplates.push(t);
    }
    t.vttId = vttId;
    if(name) t.name = name;
    if(icon) t.icon = icon;
    if(groupId !== undefined) t.groupId = groupId || '';
    savePlayerTemplates(); render();
    return t.id;
  },
  // Spontanes Token: Eintrag direkt in den Kampf (ohne Vorlage); gespeichert wird mit speichern()
  eintragHinzu(w){
    addFromTemplate({ name: w.name, hp: w.hp, armor: w.armor, kritThreshold: w.kritThreshold, attack: w.attack, damage: w.damage,
      initiative: w.initiative, apMax: w.apMax, manaMax: w.manaMax }, 'npc', { skipRender: true });
    const e = combat[combat.length - 1];
    e.spontan = true;
    return e;
  },
  speichern(){ saveCombat(); render(); },
  gegnerVorlagen(){ return templates.map(t => ({ ...t })); },
  // Gegner ↔ Verbündeter (nur Anzeige; Nummer und Werte bleiben)
  setzeSeite(id, verbuendet){ const c = combat.find(x => x.id === id); if(!c) return; c.verbuendet = !!verbuendet; saveCombat(); render(); },
  // Gewürfelte INI aus der App: noch nicht dran gewesen → sofort, sonst ab dem nächsten Zug
  spielerIni({ name, ini }){
    const n = (x) => String(x || '').trim().toLowerCase();
    const v = Math.round(Number(ini));
    if(!(v > 0)) return;
    let geaendert = false;
    combat.filter(c => c.type === 'player' && n(c.name) === n(name)).forEach(c => {
      if(c.baseInit === v && (turnsOf(c) > 0 || c.currentInit === v)) return;
      if(turnsOf(c) === 0) c.currentInit = v;
      c.baseInit = v;
      if(!c.history) c.history = [];
      c.history.push(`Zug ${turnCount}: INI aus der App → ${v}`);
      geaendert = true;
    });
    if(geaendert){ saveCombat(); render(); }
  },
  // LP/MP eines Spielers aus der Charakterbogen-App übernehmen (laufender Kampf und Vorlage)
  spielerWerte({ name, vttId, hp, maxHp, mana, manaMax, kw }){
    const n = (x) => String(x || '').trim().toLowerCase();
    let geaendert = false;
    combat.filter(c => c.type === 'player' && n(c.name) === n(name)).forEach(c => {
      if(maxHp > 0){ c.maxHp = maxHp; c.hp = Math.max(0, Math.min(maxHp, hp)); }
      if(manaMax >= 0){ c.manaMax = manaMax; c.mana = Math.max(0, Math.min(manaMax, mana)); }
      if(kw){   // Kampfwerte aus der App: Rüstung, AP, Krit, Würfel der aktiven Waffe
        if(kw.ruestung >= 0) c.armor = kw.ruestung;
        if(kw.apMax >= 0){ if(c.ap > kw.apMax) c.ap = kw.apMax; c.apMax = kw.apMax; }
        if(kw.krit > 0) c.kritThreshold = kw.krit;
        if(kw.treffen) c.attack = kw.treffen;
        if(kw.schaden) c.damage = kw.schaden;
      }
      geaendert = true;
    });
    const t = playerTemplates.find(x => x.vttId === vttId) || playerTemplates.find(x => n(x.name) === n(name));
    if(t){
      const vorher = JSON.stringify(t);
      if(maxHp > 0) t.hp = maxHp;
      if(manaMax >= 0) t.manaMax = manaMax;
      if(kw){ if(kw.ruestung >= 0) t.armor = kw.ruestung; if(kw.apMax >= 0) t.apMax = kw.apMax; if(kw.krit > 0) t.kritThreshold = kw.krit;
        if(kw.treffen) t.attack = kw.treffen; if(kw.schaden) t.damage = kw.schaden; if(kw.iniBasis > 0) t.initiative = kw.iniBasis; }
      if(JSON.stringify(t) !== vorher) savePlayerTemplates();
    }
    if(geaendert){ saveCombat(); render(); }
  },
  // Schaden/Heilung von außen (Mehrfachauswahl im VTT); Rüstung zählt wie im Tracker
  async schaden(id, wert){ const d = await dealDamage(id, wert); render(); return d; },
  heilen(id, wert){
    const c = combat.find(x => x.id === id);
    if(!c || !(wert > 0)) return null;
    const vorher = c.hp;
    c.hp = Math.min(c.maxHp, c.hp + wert);
    const geheilt = c.hp - vorher;
    if(!c.history) c.history = [];
    const warTot = c.dead;
    if(c.dead && c.hp > 0) c.dead = false;
    c.history.push(`Zug ${turnCount}: +${geheilt} LP Heilung${warTot && !c.dead ? ' (wiederbelebt)' : ''} → ${c.hp}/${c.maxHp} LP`);
    saveCombat(); render();
    return geheilt;
  },
  // 'kampf' oder 'einstellungen' – die Einstellungen stehen im VTT im Gegner-Tab
  ansicht(name){ name === 'einstellungen' ? openSettings() : closeSettings(); root.querySelector('.kt').classList.toggle('einst', name === 'einstellungen'); },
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

  /* ---------- kompakt ---------- */
  .kt{ font-size:13px; line-height:1.3; }
  /* Kopfzeile ohne eigene Zeile: Knöpfe rechts oben neben der ersten Leiste */
  header{ position:absolute; top:0; right:0; padding:0; border:0; min-height:0; background:none; z-index:2; }
  header h1{ display:none; }
  #view-kampf > .toolbar{ padding-right:64px; }
  main{ padding:0 2px; }
  .fab-settings{ top:1px; right:2px; width:28px; height:28px; font-size:13px; box-shadow:none; z-index:3; }
  .add-toggle-bar{ position:absolute; top:1px; right:34px; }
  .add-toggle-icon{ width:28px; height:28px; }
  .toolbar{ gap:4px; margin-bottom:6px; flex-wrap:nowrap; }
  #addControlsToolbar{ margin-bottom:6px; }
  #addControlsToolbar > span{ display:none; }
  #view-kampf .toolbar select{ flex:1 1 0; min-width:0; width:auto; height:30px; padding:2px 2px; font-size:12px; }
  #addControlsToolbar{ flex-wrap:nowrap; }
  #addControlsToolbar .icon-add-btn{ min-width:26px !important; padding:0 !important; }
  #view-kampf .toolbar button.btn, #view-kampf .toolbar button.icon-add-btn{ width:auto; min-width:30px; height:30px; padding:0 8px; font-size:14px; }
  .mini-queue{ display:none; }
  #nextTurnBtn{ height:34px; font-size:14px; }
  #undoTurnBtn, #sortIniBtn, #resetCombatBtn{ width:34px; height:34px; min-width:34px; padding:0; font-size:15px; }
  button.btn{ padding:3px 8px; font-size:12px; border-radius:6px; }
  button.btn.small{ padding:2px 6px; font-size:12px; min-width:26px; }
  .combat-row{ padding:4px 6px; margin-bottom:4px; border-radius:7px; }
  .row-main{ gap:3px; }
  .row-top{ gap:6px; flex-wrap:nowrap; }
  .row-top .name{ flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
  .collapse-btn{ width:18px; height:18px; font-size:10px; }
  .badge{ font-size:11px; padding:0 5px; min-width:18px; }
  .ini-val{ font-size:12px; }
  .hp-mini{ font-size:12px; }
  .turn-label{ font-size:11px; }
  .row-body{ flex-direction:row; flex-wrap:wrap; align-items:center; gap:4px 10px; padding-left:24px; }
  .row-body > *{ margin-top:0 !important; }
  .hp-row{ gap:4px; }
  .hp-bar-outer{ flex:0 0 60px; width:60px; height:5px; }
  .hp-actions{ gap:4px; }
  .lp-input{ width:52px; height:24px; padding:2px 4px; }
  .lp-feedback{ font-size:11px; }
  .action-line{ width:auto; gap:10px; }
  .roll-group{ gap:3px; }
  .dice-btn{ font-size:12px; padding:1px 5px; border-width:1px; }
  .dice-note{ font-size:11px; }
  .roll-result{ font-size:12px; }
  .stats{ gap:10px; font-size:11px; }
  .counter-btn{ width:16px; height:16px; line-height:14px; font-size:11px; }
  .ref-row{ gap:8px; font-size:11px; }
  .krit-row:has(.krit-result:empty){ display:none; }
  .last-activity{ width:100%; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .history{ width:100%; }
  .row-footer{ width:100%; margin-top:2px; padding-top:3px; }
  .footer-actions{ gap:3px; }
  footer.status{ display:none; }
  .tpl-row{ padding:6px 8px; }
  .tpl-fields input{ width:64px; }
  .tpl-fields input.name-field{ width:110px; }
  /* noch schmaler: alles untereinander, ohne LP-Balken (der steht über dem Token) */
  .row-top .name{ flex:0 1 auto; }
  .row-top .name .lvl{ font-weight:400; font-size:11px; color:var(--muted); margin-left:3px; }
  .row-top .hp-mini{ color:var(--muted); }
  .row-body{ flex-direction:column; align-items:flex-start; gap:3px; padding-left:24px; }
  .hp-row .hp-bar-outer{ display:none; }
  .hp-row{ display:none; }
  .action-line{ flex-direction:column; align-items:flex-start; gap:3px; }
  .stats, .ref-row, .row-footer{ width:100%; }
  /* ---------- klar: feste Spalten, gleiche Knopfgrößen, ruhige Linien ---------- */
  .kt{ --k:24px; }                                   /* Höhe/Breite aller kleinen Knöpfe */
  button.btn.small, .dice-btn, .counter-btn, .collapse-btn{
    width:var(--k); min-width:var(--k); height:var(--k); padding:0; border-radius:6px;
    display:inline-flex; align-items:center; justify-content:center; font-size:12px; line-height:1;
    background:var(--panel-2); border:1px solid var(--line); box-shadow:none; transform:none; }
  .dice-btn:hover{ transform:none; }
  button.btn.small.danger, .dice-btn.dmg-dice{ color:var(--danger); border-color:var(--line); background:var(--panel-2); }
  button.btn.small.ok{ color:var(--ok); border-color:var(--line); background:var(--panel-2); }
  .dice-btn.atk-dice{ border-color:var(--line); }
  .counter-btn{ --k:18px; font-size:11px; }

  /* Kopfzeile eines Eintrags: ▸ | Marke | Name | INI | LP | ▶ */
  .combat-row{ padding:0; border-left-width:3px; overflow:hidden; }
  .row-top{ display:grid; grid-template-columns:var(--k) auto minmax(0,1fr) 26px 52px 10px; align-items:center;
    gap:6px; padding:4px 6px 4px 4px; }
  .row-top .collapse-btn{ border:0; background:none; color:var(--muted); }
  .row-top .name{ overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .row-top .ini-val{ text-align:right; font-variant-numeric:tabular-nums; }
  .row-top .hp-mini{ text-align:right; font-variant-numeric:tabular-nums; color:var(--muted); margin:0; }
  .row-top .turn-label{ grid-column:6; color:var(--accent); }

  /* Körper: Symbol | Wert | Knopf | Knopf | Ergebnis */
  .row-body{ display:grid; grid-template-columns:18px minmax(0,1fr) var(--k) var(--k) 30px; align-items:center;
    gap:4px 6px; padding:6px 8px 6px 10px; border-top:1px solid var(--line); }
  .row-body > *{ grid-column:1 / -1; margin:0 !important; }
  .row-body > .hp-row{ display:none; }
  .row-body > .hp-actions, .row-body > .action-line, .row-body > .action-line > .roll-group{ display:contents; }
  .hp-actions::before{ content:"❤️"; grid-column:1; font-size:12px; }
  .hp-actions .lp-input{ grid-column:2; width:100%; height:var(--k); padding:1px 6px; }
  .hp-actions [data-act=applyDamage]{ grid-column:3; }
  .hp-actions [data-act=applyHeal]{ grid-column:4; }
  .hp-actions .lp-feedback{ grid-column:5; font-size:11px; overflow:hidden; white-space:nowrap; }
  .roll-group .action-label{ grid-column:1; font-size:12px; }
  .roll-group .dice-note{ grid-column:2 / span 2; font-size:12px; }
  .roll-group .dice-btn{ grid-column:4; }
  .roll-group .roll-result{ grid-column:5; text-align:center; font-size:13px; }
  .krit-row:has(.krit-result:empty){ display:none; }
  /* AP und Mana untereinander, in denselben Spalten wie LP und Würfel */
  .row-body > .stats, .stats > .counter{ display:contents; }
  .stats > .counter > .counter-sym{ grid-column:1; font-size:12px; }
  .stats > .counter > .counter-wert{ grid-column:2; font-size:12px; font-family:var(--mono); }
  .stats > .counter > [data-act$="-1"]{ grid-column:3; }
  .stats > .counter > [data-act$="+1"]{ grid-column:4; }
  .stats .counter-btn{ --k:24px; font-size:12px; }
  .row-body > .stats ~ .ref-row{ padding-top:4px; border-top:1px dashed var(--line); }
  .ref-row{ font-size:11px; color:var(--muted); gap:10px; }
  .row-footer{ display:flex; justify-content:flex-end; gap:4px; padding-top:5px !important; border-top:1px solid var(--line); }
  .row-footer > span:first-child:not(.footer-actions){ display:none; }
  .footer-actions{ gap:4px; flex-wrap:nowrap; }
  .last-activity{ font-size:11px; }

  /* Würfelleiste (wie im Charakterbogen, nur klein) */
  .row-body > .wurf{ display:contents; }
  .row-body > .wurf.leer{ display:none; }
  .wurf-art{ grid-column:1; font-size:12px; align-self:start; padding-top:7px; }
  .wurf .track{ grid-column:2 / -1; position:relative; height:32px; overflow:hidden; border-radius:6px;
    background:var(--panel-2); border-right:2px solid var(--line); }
  .dz{ position:absolute; left:0; top:0; width:26px; height:26px; display:grid; place-items:center; will-change:transform; }
  .dz svg{ position:absolute; inset:0; width:100%; height:100%; }
  .dz svg .f{ fill:var(--bg); stroke:var(--accent); stroke-width:2.5; stroke-linejoin:round; }
  .dz svg .e{ fill:none; stroke:var(--accent); stroke-width:1.4; opacity:.6; }
  .dz span{ position:relative; font-weight:700; font-size:11px; color:var(--text); font-variant-numeric:tabular-nums; margin-top:-2px; }
  .dz.max span{ color:var(--ok); }
  .dz.max svg .f{ stroke:var(--ok); stroke-width:3.5; }
  .dz.neg svg .f{ stroke:var(--danger); }
  .dz.neg span{ color:var(--danger); }
  .roll-result.wartet{ opacity:.35; }
  .roll-result.pop{ animation:wurfPop .3s ease-out; }
  @keyframes wurfPop{ 0%{ transform:scale(.6); } 70%{ transform:scale(1.2); } 100%{ transform:none; } }
  @media (prefers-reduced-motion: reduce){ .roll-result.pop{ animation:none; } }
  .krit-row .krit-result.krit-hit{ display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 6px; font-size:12px; padding:4px 6px; }
  .krit-row .krit-result.krit-hit b{ font-size:14px; }
  .krit-row .krit-result.krit-hit{ margin:0; animation:kritGlow .6s ease-in-out infinite alternate; }
  @keyframes kritGlow{ from{ box-shadow:0 0 4px rgba(201,161,90,.35); } to{ box-shadow:0 0 12px rgba(201,161,90,.75); } }

  /* Einstellungen laufen im VTT über den Gegner-Tab, nicht über das Zahnrad */
  #settingsFab, #view-einstellungen > .toolbar:first-child{ display:none !important; }
  #view-einstellungen{ padding-top:2px; }
  #view-einstellungen .subnav{ display:flex; flex-wrap:wrap; gap:4px; }
  .kt.einst > header{ display:none; }
  #view-einstellungen button.btn.small{ width:auto; min-width:0; padding:0 8px; }

  /* Leisten oben: alles gleich hoch */
  #view-kampf .toolbar{ align-items:center; gap:4px; }
  #view-kampf .toolbar select, #view-kampf .toolbar button.btn, #undoTurnBtn, #sortIniBtn, #resetCombatBtn, #nextTurnBtn{ height:30px; }
  #undoTurnBtn, #sortIniBtn, #resetCombatBtn{ width:30px; min-width:30px; font-size:14px; }
  #resetCombatBtn{ color:var(--danger); background:var(--panel-2); border-color:var(--line); }
  #nextTurnBtn{ font-size:13px; }
  #view-kampf > .toolbar + .toolbar{ padding-bottom:6px; border-bottom:1px solid var(--line); margin-bottom:6px; }
"""
(ziel / 'tracker.css').write_text('/* Automatisch erzeugt mit tools/kampf-uebernehmen.py */\n' + css, encoding='utf-8')

body = re.search(r'<body>(.*?)<script', html, re.S).group(1)
body = re.sub(r'<section id="player-view">.*?</section>', '', body, flags=re.S)
for alt, neu in [
    ('<h1>Kampf-Tracker <span class="rund" id="turnCounter"></span></h1>', '<h1><span class="rund" id="turnCounter"></span></h1>'),
    ('<button class="btn danger" id="resetCombatBtn">Kampf zurücksetzen</button>', ''),
    ('<button class="btn" id="sortIniBtn" title="Gesamt-INI aus Basis-INI × (eigene Züge + 1) neu berechnen und sortieren">⇅ INI sortieren</button>', ''),
    ('<button class="btn primary" id="nextTurnBtn" style="flex:1; height:44px; font-size:15px;">Zug abschließen ▸</button>',
     '<button class="btn primary" id="nextTurnBtn" style="flex:1;" title="Zug abschließen">Weiter ▸</button>'),
    ('<button class="btn" id="undoTurnBtn" style="width:44px; height:44px; font-size:18px; padding:0;" title="Letzten Zug zurücknehmen">↶</button>',
     '<button class="btn" id="undoTurnBtn" title="Letzten Zug zurücknehmen">↶</button>'
     '<button class="btn" id="sortIniBtn" title="INI sortieren: Gesamt-INI aus Basis-INI × (eigene Züge + 1) neu berechnen">⇅</button>'
     '<button class="btn danger" id="resetCombatBtn" title="Kampf zurücksetzen">↺</button>'),
]:
    if alt not in body:
        sys.exit('HTML nicht gefunden: ' + alt[:60])
    body = body.replace(alt, neu)
(ziel / 'tracker.html').write_text('<div class="kt">' + body.strip() + '</div>\n', encoding='utf-8')

# ---------- seed.json ----------
seed = json.loads((quelle / 'src' / 'seed.json').read_text(encoding='utf-8'))
# Vorlagen stehen für Stufen: „Gegner 3“ → „Lvl 3“
for t in seed.get('templates', []):
    t['name'] = re.sub(r'^Gegner (?:Lvl )?(\d+)$', r'Lvl \1', t['name'])
(ziel / 'seed.json').write_text(json.dumps(seed, ensure_ascii=False, indent=1), encoding='utf-8')
print('Übernommen nach', ziel)
