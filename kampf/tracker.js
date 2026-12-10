// Automatisch erzeugt aus Aborea-App/quelle/kampf-tracker/src/tracker.js
// mit tools/kampf-uebernehmen.py – hier nicht von Hand ändern.
// Kampf-Tracker als Owlbear-Rodeo-Extension (Spielleiter-Ansicht).
// Inhaltlich wie die Artifact-Version; die Speicherung läuft über localStorage,
// und nach jeder Änderung am Kampf geht eine schlanke Ansicht (wer ist dran,
// wer als Nächstes) an die Spieler im Raum.

// Erhöhen, wenn neue Vorlagen aus seed.json einmalig übernommen werden sollen.
const SEED_VERSION = '2026-11-23';

let store = null;   // vom VTT gestellt (Supabase)
let SEED = null;    // vom VTT geladen (seed.json)

// Übernimmt Gegner-/Spieler-Vorlagen und Gruppen aus seed.json – einmal pro SEED_VERSION.
async function applySeed(){
  const v = await store.get('seed-version');
  if(v && v.value === SEED_VERSION) return;
  await store.set('gegner-vorlagen', JSON.stringify(SEED.templates));
  await store.set('spieler-vorlagen', JSON.stringify(SEED.playerTemplates));
  await store.set('gruppen', JSON.stringify(SEED.groups));
  await store.set('seed-version', SEED_VERSION);
}

export function startGM(publish, opts){
const root = opts.root;
store = opts.store;
SEED = opts.seed;
const onChange = opts.onChange || (() => {});

// Schlanke Ansicht für die Spieler: nur wer dran ist und wer danach kommt.
function publishView(){
  try{
    // Die nächsten Züge simulieren: Wer dran ist, bekommt seine Basis-INI drauf, dann neu sortieren.
    const sim = combat.filter(c=>!c.dead).map(c => ({...c, t: turnsOf(c)}));
    const queue = [];
    for(let i=0; i<6 && sim.length; i++){
      // Kopie sortieren, damit Gleichstände wie in der Spielleiter-Liste aufgelöst werden
      const c = [...sim].sort((a,b)=> a.currentInit - b.currentInit)[0];
      // n = der wievielte Zug das für diesen Charakter ist
      // Spieler sehen bei Gegnern nur „Gegner“ plus die eindeutige Nummer im Badge, nicht den Vorlagennamen (z. B. dreimal „Gegner 1“)
      queue.push({ name: c.type==='player' ? c.name : 'Gegner', type: c.type, n: c.t + 1, label: c.type==='player' ? (c.icon||'⭐') : String(c.instanceNum ?? '?') });
      if(!c.baseInit) break; // ohne Basis-INI käme immer derselbe wieder
      c.currentInit += c.baseInit;
      c.t += 1;
    }
    publish({ turnCount, queue, active: queue[0] || null, next: queue[1] || null });
    onChange(combat);
  }catch(e){ /* Veröffentlichen ist nur Komfort */ }
}


// ---------- State ----------
let templates = [];       // Gegner-Vorlagen
let playerTemplates = []; // Spieler-Vorlagen
let groups = [];          // Gruppennamen (z.B. "Party", "Encounter 1"), zugewiesen über die Vorlagen
let combat = [];          // aktive Kampfteilnehmer
let turnCount = 0;
let storageOk = true;
let expandedHistory = new Set();
let undoStack = []; // abgeschlossene Züge, damit sie sich zurücknehmen lassen
let nextNum = 1; // globaler, fortlaufender Zähler für eindeutige Gegner-/Spieler-Nummern

const $ = sel => root.querySelector(sel);
const $$ = sel => Array.from(root.querySelectorAll(sel));

function uid(){ return Math.random().toString(36).slice(2,9); }

// D&D-inspirierte Symbol-Auswahl, nur für Spieler (statt festem Stern).
const PLAYER_ICONS = [
  {e:'⭐', l:'Stern'},
  {e:'⚔️', l:'Schwert'},
  {e:'🛡️', l:'Schild'},
  {e:'🏹', l:'Bogen'},
  {e:'🗡️', l:'Dolch'},
  {e:'🪓', l:'Axt'},
  {e:'🔨', l:'Hammer'},
  {e:'🔮', l:'Kristallkugel'},
  {e:'📖', l:'Zauberbuch'},
  {e:'🧪', l:'Trank'},
  {e:'🍲', l:'Kochkessel'},
  {e:'🧙', l:'Magier'},
  {e:'🐉', l:'Drache'},
  {e:'🦁', l:'Löwe'},
  {e:'🐺', l:'Wolf'},
  {e:'🦅', l:'Adler'},
  {e:'🦉', l:'Eule'},
  {e:'🕷️', l:'Spinne'},
  {e:'🔥', l:'Feuer'},
  {e:'❄️', l:'Eis'},
  {e:'⚡', l:'Blitz'},
  {e:'💀', l:'Totenkopf'},
  {e:'👑', l:'Krone'},
  {e:'💰', l:'Schatz'},
  {e:'🍀', l:'Klee'},
  {e:'🌙', l:'Mond'}
];
function playerIconOptionsHtml(selected){
  return PLAYER_ICONS.map(o => `<option value="${o.e}" ${o.e===(selected||'⭐')?'selected':''}>${o.e} ${o.l}</option>`).join('');
}

function defaultTemplates(){
  const list = [];
  for(let lvl=1; lvl<=20; lvl++){
    list.push({
      id: uid(),
      name: "Lvl " + lvl,
      hp: 10 + lvl*6,
      initiative: 10 + lvl,
      armor: Math.floor(lvl/2),
      attack: "1W20+" + (2 + Math.floor(lvl/2)),
      damage: (1 + Math.floor(lvl/6)) + "W6+" + Math.floor(lvl/3),
      apMax: 2 + Math.floor(lvl/5),
      manaMax: 0,
      kritThreshold: 5
    });
  }
  return list;
}

// ---------- Storage ----------
async function loadAll(){
  try{
    const t = await store.get('gegner-vorlagen');
    templates = t ? JSON.parse(t.value) : defaultTemplates();
  }catch(e){ templates = defaultTemplates(); }
  if(templates.length === 0) templates = defaultTemplates();

  try{
    const p = await store.get('spieler-vorlagen');
    playerTemplates = p ? JSON.parse(p.value) : [];
  }catch(e){ playerTemplates = []; }

  try{
    const g = await store.get('gruppen');
    groups = g ? JSON.parse(g.value) : [];
  }catch(e){ groups = []; }

  try{
    const c = await store.get('kampf-status');
    if(c){
      const parsed = JSON.parse(c.value);
      combat = parsed.combat || [];
      turnCount = parsed.turnCount || 0;
      nextNum = parsed.nextNum || 1;
      undoStack = parsed.undo || [];
    }
  }catch(e){ combat = []; turnCount = 0; nextNum = 1; }

  render();
  publishView();
  setStatus('bereit — Daten werden in Supabase gespeichert. Backup: ⚙️ → Speichern / Laden.');
}

async function saveTemplates(){
  try{
    const r = await store.set('gegner-vorlagen', JSON.stringify(templates), false);
    if(!r){ storageOk=false; setStatus('Speichern fehlgeschlagen — Änderungen evtl. nicht dauerhaft.'); }
  }catch(e){ storageOk=false; setStatus('Speichern fehlgeschlagen — Änderungen evtl. nicht dauerhaft.'); }
}
async function savePlayerTemplates(){
  try{
    await store.set('spieler-vorlagen', JSON.stringify(playerTemplates), false);
  }catch(e){ setStatus('Speichern fehlgeschlagen — Änderungen evtl. nicht dauerhaft.'); }
}
async function saveGroups(){
  try{
    await store.set('gruppen', JSON.stringify(groups), false);
  }catch(e){ setStatus('Speichern fehlgeschlagen — Änderungen evtl. nicht dauerhaft.'); }
}
async function saveCombat(){
  publishView();
  try{
    await store.set('kampf-status', JSON.stringify({combat, turnCount, nextNum, undo: undoStack}), false);
  }catch(e){ setStatus('Speichern fehlgeschlagen — Änderungen evtl. nicht dauerhaft.'); }
}

function setStatus(msg){ $('#statusBar').textContent = msg; }

// ---------- Eigenes Modal (statt confirm()/prompt(), die in eingebetteten Vorschauen blockiert sein können) ----------
let modalResolve = null;
function openModal(message, opts){
  opts = opts || {};
  return new Promise(resolve => {
    modalResolve = resolve;
    $('#modalMsg').textContent = message;
    const inp = $('#modalInput');
    if(opts.withInput){
      inp.style.display = 'block';
      inp.value = opts.defaultValue || '';
    } else {
      inp.style.display = 'none';
    }
    // Bei reinen Ja/Nein-Fragen (kein Eingabefeld) lauten die Buttons natürlicher
    // "Ja"/"Nein" statt "OK"/"Abbrechen".
    $('#modalOk').textContent = opts.okText || (opts.withInput ? 'OK' : 'Ja');
    $('#modalCancel').textContent = opts.cancelText || (opts.withInput ? 'Abbrechen' : 'Nein');
    $('#modalOverlay').classList.add('open');
    if(opts.withInput){ setTimeout(()=>inp.focus(), 0); }
  });
}
function closeModal(result){
  $('#modalOverlay').classList.remove('open');
  const resolve = modalResolve;
  modalResolve = null;
  if(resolve) resolve(result);
}
$('#modalCancel').addEventListener('click', () => closeModal(null));
$('#modalOk').addEventListener('click', () => {
  const inp = $('#modalInput');
  closeModal(inp.style.display==='block' ? (inp.value || null) : true);
});
$('#modalInput').addEventListener('keydown', (e) => {
  if(e.key==='Enter'){ closeModal($('#modalInput').value || null); }
  else if(e.key==='Escape'){ closeModal(null); }
});

// ---------- Dice ----------
function rollDice(notation){
  if(!notation) return null;
  const cleaned = notation.trim().replace(/\s+/g,'');
  if(!cleaned) return null;
  // Erlaubt beliebig viele Würfel-/Zahlenteile, verknüpft mit + oder -,
  // z.B. "2W6+3", "1W20+1W6-2", "3W4+2W6+5".
  const overall = /^[+-]?\d+([wWdD]\d+)?([+-]\d+([wWdD]\d+)?)*$/;
  if(!overall.test(cleaned)) return null;
  const terms = cleaned.match(/[+-]?\d+(?:[wWdD]\d+)?/g) || [];
  let total = 0;
  terms.forEach(term => {
    const sign = term.startsWith('-') ? -1 : 1;
    const body = term.replace(/^[+-]/, '');
    const diceMatch = body.match(/^(\d+)[wWdD](\d+)$/);
    if(diceMatch){
      const count = parseInt(diceMatch[1],10);
      const sides = parseInt(diceMatch[2],10);
      let sum = 0;
      for(let i=0;i<count;i++){ sum += 1 + Math.floor(Math.random()*sides); }
      total += sign*sum;
    } else {
      total += sign*parseInt(body,10);
    }
  });
  return total;
}

// ---------- VTT: Würfelleiste und Krit ----------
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

// ---------- Rendering ----------
function render(){
  renderCombat();
  Object.keys(letzterWurf).forEach(id => wurfZeigen(id, false));
  renderMiniQueue();
  renderTemplates();
  renderPlayerTemplates();
  renderSettings();
  renderSelects();
  $('#turnCounter').textContent = turnCount ? ('· Zug ' + turnCount) : '';
  $('#undoTurnBtn').disabled = undoStack.length === 0;
}

function sortedCombat(){
  return [...combat].sort((a,b)=> a.currentInit - b.currentInit);
}

// Kompakte Reihenfolge-Leiste: nur nicht-deaktivierte Charaktere, sortiert nach
// Initiative, links = als nächstes/aktuell dran.
function renderMiniQueue(){
  const wrap = $('#miniQueue');
  if(!wrap) return;
  const list = sortedCombat();
  if(list.length===0){ wrap.innerHTML = ''; return; }
  const activeId = sortedCombat().find(c=>!c.dead)?.id;
  wrap.innerHTML = list.map((c,i) => {
    const label = c.type==='player' ? (c.icon||'⭐') : (c.instanceNum ?? '?');
    const cls = 'mini-badge ' + c.type + (c.id===activeId?' active':'') + (c.disabled?' mini-disabled':'') + (c.dead?' mini-dead':'');
    const sep = i>0 ? '<span class="mini-sep">›</span>' : '';
    return sep + `<span class="${cls}" data-id="${c.id}" data-name="${escapeHtml(c.name)}">${label}</span>`;
  }).join('');

  wrap.querySelectorAll('.mini-badge').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const popup = $('#miniPopup');
      const isOpenForThis = popup.style.display==='block' && popup.dataset.forId===el.dataset.id;
      if(isOpenForThis){
        popup.style.display = 'none';
      } else {
        showMiniPopup(el, el.dataset.id, el.dataset.name);
      }
    });
  });
}

function showMiniPopup(badgeEl, id, name){
  const popup = $('#miniPopup');
  const c = combat.find(x=>x.id===id);
  const label = c ? (c.type==='player' ? (c.icon||'⭐') : (c.instanceNum ?? '?')) : '';
  $('#miniPopupName').innerHTML = `<span class="mini-popup-badge ${c?c.type:''}">${label}</span> ${escapeHtml(name)}`;
  $('#miniDmgInput').value = '';
  popup.dataset.forId = id;

  if(c){
    const hpPct = c.maxHp>0 ? Math.max(0, Math.min(100, Math.round((c.hp/c.maxHp)*100))) : 0;
    const hpClass = hpPct<=25 ? 'crit' : (hpPct<=50 ? 'warn' : '');
    $('#miniPopupHpLabel').textContent = `❤️ ${c.hp}/${c.maxHp}`;
    const bar = $('#miniPopupHpBar');
    bar.style.width = hpPct + '%';
    bar.className = 'hp-bar-inner' + (hpClass ? ' '+hpClass : '');
  }

  popup.style.display = 'block';

  const rect = badgeEl.getBoundingClientRect();
  const popRect = popup.getBoundingClientRect();
  let left = rect.left + rect.width/2 - popRect.width/2;
  left = Math.max(8, Math.min(left, window.innerWidth - popRect.width - 8));
  let top = rect.top - popRect.height - 8;
  if(top < 8) top = rect.bottom + 8;
  popup.style.left = left + 'px';
  popup.style.top = top + 'px';
}
async function applyMiniDamage(){
  const popup = $('#miniPopup');
  const id = popup.dataset.forId;
  if(!id) return;
  const raw = parseInt($('#miniDmgInput').value||'0',10);
  const dealt = await dealDamage(id, raw);
  if(dealt!==null){
    popup.style.display = 'none';
    render();
  }
}

// Referenzpunkt "jetzt" im Initiative-Verlauf: der niedrigste aktuelle Wert
// unter den noch lebenden Teilnehmern. Neue Charaktere docken hier an,
// statt bei 0 zu starten (sonst wären sie mitten im Kampf mehrfach hintereinander dran).
function referenceTick(){
  const active = combat.filter(c=>!c.dead);
  if(active.length===0) return 0;
  return Math.min(...active.map(c=>c.currentInit));
}

// Vergibt jedem Gegner eine fortlaufende, eindeutige Nummer (Spieler brauchen keine).
function nextInstanceNum(){
  const n = nextNum;
  nextNum += 1;
  return n;
}

function renderCombat(){
  const list = $('#combatList');
  list.innerHTML = '';
  if(combat.length === 0){
    list.innerHTML = '<div class="empty">Noch niemand im Kampf. Gegner oder Spieler hinzufügen.</div>';
    return;
  }
  const sorted = sortedCombat();
  const activeId = sorted.find(c => !c.dead)?.id;

  sorted.forEach((c) => {
    const row = document.createElement('div');
    row.className = 'combat-row' + (c.id===activeId ? ' active':'') + (c.dead ? ' dead':'') + (c.disabled ? ' disabled':'');

    const main = document.createElement('div');
    main.className = 'row-main';

    const collapsed = isCollapsed(c);
    const top = document.createElement('div');
    top.className = 'row-top';
    top.innerHTML = `
      <button class="collapse-btn" data-act="toggleCollapse" data-id="${c.id}" title="${collapsed ? 'Details ausklappen' : 'Details einklappen'}">${collapsed ? '▸' : '▾'}</button>
      <span class="badge ${c.type}">${c.type==='player' ? (c.icon||'⭐') : (c.instanceNum ?? '?')}</span>
      <span class="name ${c.dead?'kill-mark':''}">${c.dead?'💀 ':''}${c.disabled?'⏸️ ':''}${c.type==='npc' ? `${c.verbuendet ? '🛡 Verbündeter' : 'Gegner'} <span class="lvl">${escapeHtml(c.name)}</span>` : escapeHtml(c.name)}</span>
      <span class="ini-val" title="Gesamt-INI">${c.currentInit}</span>
      <span class="hp-mini" title="Lebenspunkte">${c.hp}/${c.maxHp}</span>
      ${c.id===activeId ? '<span class="turn-label" title="Aktueller Zug">▶</span>' : ''}
    `;
    main.appendChild(top);

    const hpPct = c.maxHp>0 ? Math.max(0, Math.min(100, Math.round((c.hp/c.maxHp)*100))) : 0;
    const hpClass = hpPct<=25 ? 'crit' : (hpPct<=50 ? 'warn' : '');
    const hpRow = document.createElement('div');
    hpRow.className = 'hp-row';
    hpRow.innerHTML = `
      <span class="hp-label">❤️</span>
      <span class="hp-bar-outer"><span class="hp-bar-inner ${hpClass}" style="width:${hpPct}%;"></span></span>
    `;
    main.appendChild(hpRow);

    const hpActions = document.createElement('div');
    hpActions.className = 'hp-actions';
    hpActions.innerHTML = `
      <input type="number" class="lp-input" placeholder="LP" title="Wert für Schaden (Enter) oder Heilung" id="lp-input-${c.id}">
      <button class="btn small danger" data-act="applyDamage" data-id="${c.id}" title="Schaden (Rüstung wird abgezogen)">−</button>
      <button class="btn small ok" data-act="applyHeal" data-id="${c.id}" title="Heilen">+</button>
      <span class="lp-feedback" id="res-lpcalc-${c.id}"></span>
    `;
    main.appendChild(hpActions);

    const rollRow = document.createElement('div');
    rollRow.className = 'action-line';
    rollRow.innerHTML = `
      <span class="roll-group">
        <span class="action-label" title="Treffer">🎯</span>
        <span class="dice-note">${escapeHtml(c.attack||'—')}</span>
        <button class="btn dice-btn atk-dice" data-act="rollAttack" data-id="${c.id}">🎲</button>
        <span class="roll-result atk-result" id="res-attack-${c.id}"></span>
      </span>
      <span class="roll-group">
        <span class="action-label" title="Schaden">⚔️</span>
        <span class="dice-note">${escapeHtml(c.damage||'—')}</span>
        <button class="btn dice-btn dmg-dice" data-act="rollDamage" data-id="${c.id}">🎲</button>
        <span class="roll-result dmg-result" id="res-damage-${c.id}"></span>
      </span>
    `;
    main.appendChild(rollRow);

    const wurfRow = document.createElement('div');
    wurfRow.className = 'wurf leer';
    wurfRow.innerHTML = `<span class="wurf-art"></span><div class="track" id="wurf-${c.id}"></div>`;
    main.appendChild(wurfRow);

    const kritRow = document.createElement('div');
    kritRow.className = 'krit-row';
    kritRow.innerHTML = `<span class="krit-result" id="res-krit-${c.id}"></span>`;
    main.appendChild(kritRow);

    const stats = document.createElement('div');
    stats.className = 'stats';
    stats.innerHTML = `
      <span class="counter ap"><span class="counter-sym" title="Aktionspunkte">⚡</span>
        <span class="counter-wert"><span class="counter-val">${c.ap}</span><span class="counter-max">/${c.apMax||0}</span></span>
        <button class="counter-btn" data-act="ap-1" data-id="${c.id}">−</button>
        <button class="counter-btn" data-act="ap+1" data-id="${c.id}">+</button>
      </span>
      <span class="counter mana"><span class="counter-sym" title="Mana">🔮</span>
        <span class="counter-wert"><span class="counter-val">${c.mana}</span><span class="counter-max">/${c.manaMax||0}</span></span>
        <button class="counter-btn" data-act="mana-1" data-id="${c.id}">−</button>
        <button class="counter-btn" data-act="mana+1" data-id="${c.id}">+</button>
      </span>
    `;
    main.appendChild(stats);

    const refRow = document.createElement('div');
    refRow.className = 'ref-row';
    refRow.innerHTML = `<span class="ref-item" title="Rüstung">🛡️${c.armor}</span><span class="ref-item" title="Krit ab (W100)">K${c.kritThreshold ?? 5}</span><span class="ref-item" title="Basis-INI · so oft schon dran">⏱️${c.baseInit} · ${turnsOf(c)}×</span>`;
    main.appendChild(refRow);

    const hist = (c.history||[]);
    if(hist.length){
      const lastLine = document.createElement('div');
      lastLine.className = 'last-activity';
      lastLine.textContent = hist[hist.length-1];
      main.appendChild(lastLine);
    }

    const histWrap = document.createElement('div');
    histWrap.className = 'history' + (expandedHistory.has(c.id) ? ' open' : '');
    if(hist.length > 1){
      histWrap.innerHTML = '<ul>' + hist.slice(0,-1).reverse().map(h=>`<li>${escapeHtml(h)}</li>`).join('') + '</ul>';
    } else {
      histWrap.innerHTML = '<div class="empty-hist">Keine weiteren Einträge.</div>';
    }
    main.appendChild(histWrap);

    const footer = document.createElement('div');
    footer.className = 'row-footer';
    footer.innerHTML = `
      ${hist.length > 1 ? `<button class="btn small" data-act="toggleHistory" data-id="${c.id}" title="Verlauf">📜 ${hist.length-1}${expandedHistory.has(c.id)?' ▴':''}</button>` : '<span></span>'}
      <span class="footer-actions">
        <button class="btn small" data-act="editIni" data-id="${c.id}" title="Basis-INI ändern">⏱️</button>
        <button class="btn small" data-act="toggleDisabled" data-id="${c.id}" title="${c.disabled ? 'Aktivieren' : 'Deaktivieren (setzt aus)'}">${c.disabled ? '▶' : '⏸'}</button>
        <button class="btn small" data-act="toggleDead" data-id="${c.id}" title="${c.dead ? 'Wiederbeleben' : 'Tot'}">${c.dead ? '♥' : '💀'}</button>
        <button class="btn small danger" data-act="remove" data-id="${c.id}" title="Aus dem Kampf entfernen">✕</button>
      </span>
    `;
    main.appendChild(footer);

    // Alles unterhalb der Kopfzeile ist einklappbar
    const body = document.createElement('div');
    body.className = 'row-body' + (collapsed ? ' collapsed' : '');
    [...main.children].slice(1).forEach(el => body.appendChild(el));
    main.appendChild(body);

    row.appendChild(main);
    list.appendChild(row);
  });
}

// Spieler starten eingeklappt, Gegner ausgeklappt – danach merkt sich jeder Eintrag seinen Zustand.
function isCollapsed(c){
  return typeof c.collapsed === 'boolean' ? c.collapsed : c.type === 'player';
}

function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}

function renderTemplates(){
  const wrap = $('#tplList');
  wrap.innerHTML = '';
  templates.forEach(t => {
    const row = document.createElement('div');
    row.className = 'tpl-row';
    row.innerHTML = `
      <div class="tpl-fields">
        <label>Name<input type="text" class="name-field" value="${escapeHtml(t.name)}" data-f="name"></label>
        <label>LP<input type="number" value="${t.hp}" data-f="hp"></label>
        <label>Initiative<input type="number" value="${t.initiative}" data-f="initiative"></label>
        <label>Rüstung<input type="number" value="${t.armor}" data-f="armor"></label>
        <label>Krit ab (W100)<input type="number" value="${t.kritThreshold??5}" data-f="kritThreshold"></label>
        <label>Treffer<input type="text" value="${escapeHtml(t.attack)}" data-f="attack"></label>
        <label>Schaden<input type="text" value="${escapeHtml(t.damage)}" data-f="damage"></label>
        <label>AP je Zug<input type="number" value="${t.apMax||0}" data-f="apMax"></label>
        <label>Max Mana<input type="number" value="${t.manaMax||0}" data-f="manaMax"></label>
        <label>Gruppe<select class="group-select" data-f="groupId">${groupOptionsHtml(t.groupId)}</select></label>
      </div>
      <button class="btn small danger" data-act="del-tpl" data-id="${t.id}">Löschen</button>
    `;
    row.querySelectorAll('input').forEach(inp => {
      inp.addEventListener('change', () => {
        const f = inp.dataset.f;
        t[f] = (inp.type==='number') ? parseInt(inp.value||'0',10) : inp.value;
        saveTemplates();
        renderSelects();
      });
    });
    row.querySelector('.group-select').addEventListener('change', (e) => {
      t.groupId = e.target.value;
      saveTemplates(); render();
    });
    row.querySelector('[data-act=del-tpl]').addEventListener('click', () => {
      templates = templates.filter(x=>x.id!==t.id);
      saveTemplates(); render();
    });
    wrap.appendChild(row);
  });
}

function renderPlayerTemplates(){
  const wrap = $('#playerTplList');
  wrap.innerHTML = '';
  if(playerTemplates.length===0){
    wrap.innerHTML = '<div class="empty">Noch keine gespeicherten Spieler. "+ Neuer Spieler" klicken.</div>';
    return;
  }
  playerTemplates.forEach(t => {
    const row = document.createElement('div');
    row.className = 'tpl-row';
    row.innerHTML = `
      <div class="tpl-fields">
        <label>Name<input type="text" class="name-field" value="${escapeHtml(t.name)}" data-f="name"></label>
        <label>LP<input type="number" value="${t.hp}" data-f="hp"></label>
        <label>Initiative<input type="number" value="${t.initiative}" data-f="initiative"></label>
        <label>Rüstung<input type="number" value="${t.armor}" data-f="armor"></label>
        <label>Krit ab (W100)<input type="number" value="${t.kritThreshold??5}" data-f="kritThreshold"></label>
        <label>Treffer<input type="text" value="${escapeHtml(t.attack)}" data-f="attack"></label>
        <label>Schaden<input type="text" value="${escapeHtml(t.damage)}" data-f="damage"></label>
        <label>AP je Zug<input type="number" value="${t.apMax||0}" data-f="apMax"></label>
        <label>Max Mana<input type="number" value="${t.manaMax||0}" data-f="manaMax"></label>
        <label>Gruppe<select class="group-select" data-f="groupId">${groupOptionsHtml(t.groupId)}</select></label>
        <label>Symbol<select class="icon-select" data-f="icon">${playerIconOptionsHtml(t.icon)}</select></label>
      </div>
      <button class="btn small danger" data-act="del-ptpl" data-id="${t.id}">Löschen</button>
    `;
    row.querySelectorAll('input').forEach(inp => {
      inp.addEventListener('change', () => {
        const f = inp.dataset.f;
        t[f] = (inp.type==='number') ? parseInt(inp.value||'0',10) : inp.value;
        savePlayerTemplates();
        renderSelects();
      });
    });
    row.querySelector('.group-select').addEventListener('change', (e) => {
      t.groupId = e.target.value;
      savePlayerTemplates(); render();
    });
    row.querySelector('.icon-select').addEventListener('change', (e) => {
      t.icon = e.target.value;
      savePlayerTemplates(); render();
    });
    row.querySelector('[data-act=del-ptpl]').addEventListener('click', () => {
      playerTemplates = playerTemplates.filter(x=>x.id!==t.id);
      savePlayerTemplates(); render();
    });
    wrap.appendChild(row);
  });
}

function renderSelects(){
  // Auswahl merken, damit die Dropdowns nach dem Hinzufügen nicht zurückspringen
  const gs = $('#gegnerSelect');
  const prevG = gs.value;
  gs.innerHTML = templates.map(t=>`<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
  if(prevG && templates.some(t=>t.id===prevG)) gs.value = prevG;
  const ss = $('#spielerSelect');
  const prevS = ss.value;
  const spielerOptions = playerTemplates.map(t=>`<option value="player|${t.id}">${escapeHtml(t.name)}</option>`).join('');
  const gruppenOptions = groups.filter(g=>groupMemberCount(g.id)>0)
    .map(g=>`<option value="group|${g.id}">👥 ${escapeHtml(g.name)} (${groupMemberCount(g.id)})</option>`).join('');
  if(!spielerOptions && !gruppenOptions){
    ss.innerHTML = '<option value="">(keine gespeicherten Spieler)</option>';
    ss.disabled = true;
  } else {
    ss.disabled = false;
    ss.innerHTML =
      (spielerOptions ? `<optgroup label="Spieler">${spielerOptions}</optgroup>` : '') +
      (gruppenOptions ? `<optgroup label="Gruppen">${gruppenOptions}</optgroup>` : '');
    if(prevS && [...ss.options].some(o=>o.value===prevS)) ss.value = prevS;
  }
}

// Zählt, wie viele Gegner-/Spieler-Vorlagen aktuell dieser Gruppe zugewiesen sind.
function groupMemberCount(groupId){
  return templates.filter(t=>t.groupId===groupId).length + playerTemplates.filter(t=>t.groupId===groupId).length;
}

function groupOptionsHtml(selectedId){
  const opts = ['<option value="">— keine Gruppe —</option>']
    .concat(groups.map(g=>`<option value="${g.id}" ${g.id===selectedId?'selected':''}>${escapeHtml(g.name)}</option>`));
  return opts.join('');
}

function renderSettings(){
  const wrap = $('#groupNameList');
  wrap.innerHTML = '';
  if(groups.length===0){
    wrap.innerHTML = '<div class="empty">Noch keine Gruppen angelegt.</div>';
  } else {
    groups.forEach(g => {
      const row = document.createElement('div');
      row.className = 'group-name-row';
      row.innerHTML = `
        <input type="text" value="${escapeHtml(g.name)}" data-id="${g.id}">
        <span class="hint">${groupMemberCount(g.id)} Vorlage(n) zugewiesen</span>
        <button class="btn small danger" data-act="del-groupname" data-id="${g.id}">Löschen</button>
      `;
      row.querySelector('input').addEventListener('change', (e) => {
        g.name = e.target.value;
        saveGroups(); render();
      });
      row.querySelector('[data-act=del-groupname]').addEventListener('click', async () => {
        const ok = await openModal(`Gruppe "${g.name}" löschen? Vorlagen, die ihr zugewiesen sind, verlieren die Zuordnung.`);
        if(!ok) return;
        groups = groups.filter(x=>x.id!==g.id);
        templates.forEach(t=>{ if(t.groupId===g.id) t.groupId=''; });
        playerTemplates.forEach(t=>{ if(t.groupId===g.id) t.groupId=''; });
        saveGroups(); saveTemplates(); savePlayerTemplates(); render();
      });
      wrap.appendChild(row);
    });
  }
}

// ---------- Actions ----------
function addFromTemplate(tpl, type, opts){
  combat.push({
    id: uid(),
    name: tpl.name,
    baseName: tpl.name,
    instanceNum: type==='npc' ? nextInstanceNum() : null,
    icon: type==='player' ? (tpl.icon || '⭐') : null,
    type: type,
    hp: tpl.hp,
    maxHp: tpl.hp,
    armor: tpl.armor,
    kritThreshold: (tpl.kritThreshold ?? 5),
    attack: tpl.attack,
    damage: tpl.damage,
    baseInit: tpl.initiative,
    currentInit: tpl.initiative,
    apMax: tpl.apMax || 0,
    ap: tpl.apMax || 0,
    manaMax: tpl.manaMax || 0,
    mana: tpl.manaMax || 0,
    dead: false,
    turns: 0,
    history: []
  });
  if(opts && opts.skipRender) return;
  saveCombat(); render();
}

$('#addGegnerBtn').addEventListener('click', () => {
  const id = $('#gegnerSelect').value;
  const tpl = templates.find(t=>t.id===id);
  if(tpl) addFromTemplate(tpl, 'npc');
});

$('#addSpielerBtn').addEventListener('click', () => {
  const val = $('#spielerSelect').value;
  if(!val) return;
  const [kind, id] = val.split('|');
  if(kind==='player'){
    const tpl = playerTemplates.find(t=>t.id===id);
    if(tpl) addFromTemplate(tpl, 'player');
  } else if(kind==='group'){
    const matching = [
      ...templates.filter(t=>t.groupId===id).map(t=>({tpl:t, type:'npc'})),
      ...playerTemplates.filter(t=>t.groupId===id).map(t=>({tpl:t, type:'player'}))
    ];
    if(matching.length===0) return;
    matching.forEach(({tpl, type}) => addFromTemplate(tpl, type, {skipRender:true}));
    saveCombat(); render();
  }
});

$('#addTplBtn').addEventListener('click', () => {
  templates.push({
    id: uid(), name:'Neue Vorlage', hp:10, initiative:10, armor:0, attack:'1W20+0', damage:'1W6+0', apMax:3, manaMax:0, kritThreshold:5, groupId:''
  });
  saveTemplates(); render();
});

$('#addPlayerTplBtn').addEventListener('click', () => {
  playerTemplates.push({
    id: uid(), name:'Neuer Spieler', hp:20, initiative:10, armor:0, attack:'1W20+0', damage:'1W6+0', apMax:3, manaMax:0, kritThreshold:5, groupId:'', icon:'⭐'
  });
  savePlayerTemplates(); render();
});

$('#addGroupNameBtn').addEventListener('click', () => {
  groups.push({ id: uid(), name: 'Neue Gruppe' });
  saveGroups(); render();
});

$('#nextTurnBtn').addEventListener('click', () => {
  // Nur die Figur an Position 1 (niedrigster INI-Wert = aktueller Zug) wird berechnet:
  // ihr Basis-INI wird auf den aktuellen Wert addiert, danach rutscht automatisch
  // die Figur mit dem nächstniedrigeren Wert auf Position 1. Alle anderen INI-Werte
  // bleiben unangetastet.
  const sorted = sortedCombat();
  const active = sorted.find(c=>!c.dead);
  if(!active) return;
  const step = { activeId: active.id, added: active.baseInit, turnsBefore: turnsOf(active) };
  active.turns = turnsOf(active) + 1;
  active.currentInit += active.baseInit;
  turnCount++;

  // Wer ist jetzt (nach dem Zugwechsel) neu an Position 1? Dessen AP auffüllen.
  const nextSorted = sortedCombat();
  const newActive = nextSorted.find(c=>!c.dead);
  if(newActive){
    step.newActiveId = newActive.id;
    step.apBefore = newActive.ap;
    newActive.ap = newActive.apMax || 0;
    if(!newActive.history) newActive.history = [];
    newActive.history.push(`Zug ${turnCount}: AP aufgefüllt auf ${newActive.ap}`);
    step.apNote = newActive.history[newActive.history.length-1];
  }
  undoStack.push(step);
  if(undoStack.length > 100) undoStack.shift();

  saveCombat(); render();
});

// Wie viele eigene Züge hatte der Charakter schon? Neue Einträge zählen mit;
// bei älteren Einträgen wird es aus Gesamt-INI ÷ Basis-INI zurückgerechnet.
function turnsOf(c){
  if(typeof c.turns === 'number') return c.turns;
  if(!c.baseInit) return 0;
  return Math.max(0, Math.round(c.currentInit / c.baseInit) - 1);
}

// Gesamt-INI für alle neu berechnen: Basis-INI × (eigene Züge + 1).
// So rutscht ein Charakter nach einer Änderung der Basis-INI sofort an die richtige Stelle.
$('#sortIniBtn').addEventListener('click', () => {
  if(combat.length===0) return;
  let changed = 0;
  combat.forEach(c => {
    const t = turnsOf(c);
    c.turns = t;
    const total = c.baseInit * (t + 1);
    if(total !== c.currentInit){
      if(!c.history) c.history = [];
      c.history.push(`Zug ${turnCount}: Gesamt-INI neu berechnet ${c.currentInit} → ${total} (Basis ${c.baseInit} × ${t + 1})`);
      c.currentInit = total;
      changed++;
    }
  });
  saveCombat(); render();
  setStatus(changed ? `INI neu sortiert — ${changed} Wert(e) angepasst.` : 'INI neu sortiert — alles war schon aktuell.');
});

// Letzten „Zug abschließen“ zurücknehmen. Nur die Zugberechnung wird umgekehrt
// (INI, Zugzähler, aufgefüllte AP) – Schaden, Heilung usw. bleiben erhalten.
$('#undoTurnBtn').addEventListener('click', () => {
  const step = undoStack.pop();
  if(!step){ setStatus('Nichts zum Zurücknehmen.'); return; }
  const a = combat.find(x=>x.id===step.activeId);
  if(a){
    a.currentInit -= step.added;
    a.turns = step.turnsBefore;
  }
  const n = combat.find(x=>x.id===step.newActiveId);
  if(n){
    if(typeof step.apBefore === 'number') n.ap = step.apBefore;
    if(n.history && n.history[n.history.length-1] === step.apNote) n.history.pop();
  }
  turnCount = Math.max(0, turnCount - 1);
  saveCombat(); render();
  setStatus(a ? `Zug zurückgenommen — ${a.name} ist wieder dran.` : 'Zug zurückgenommen.');
});

$('#resetCombatBtn').addEventListener('click', async () => {
  const ok = await openModal('Kampf wirklich zurücksetzen? Alle Teilnehmer werden entfernt.');
  if(!ok) return;
  combat = [];
  turnCount = 0;
  nextNum = 1;
  undoStack = [];
  expandedHistory.clear();
  saveCombat(); render();
});

// ---------- Kampf als Datei speichern / laden ----------
// Funktioniert unabhängig von der eingebauten Speicherung — auch wenn die Datei
// später auf einem anderen Gerät oder außerhalb des Chats geöffnet wird.
$('#exportAllBtn').addEventListener('click', () => {
  const data = {
    app: 'kampf-tracker', version: 2, exportedAt: new Date().toISOString(),
    templates, playerTemplates, groups, combat, turnCount, nextNum
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0,16).replace(/[:T]/g,'-');
  a.href = url;
  a.download = `kampf-tracker-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
});

$('#importAllBtn').addEventListener('click', () => { $('#importAllInput').click(); });

$('#importAllInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if(!file) return;
  try{
    const data = JSON.parse(await file.text());
    const has = k => Array.isArray(data[k]);
    if(!data || typeof data !== 'object' || !(has('combat') || has('templates') || has('playerTemplates') || has('groups')))
      throw new Error('Ungültiges Format');
    const parts = [];
    if(has('templates')) parts.push(`${data.templates.length} Gegner-Vorlagen`);
    if(has('playerTemplates')) parts.push(`${data.playerTemplates.length} Spieler-Vorlagen`);
    if(has('groups')) parts.push(`${data.groups.length} Gruppen`);
    if(has('combat')) parts.push(`Kampf mit ${data.combat.length} Teilnehmern (Runde ${data.turnCount||0})`);
    const ok = await openModal(`Datei laden: ${parts.join(', ')}. Die entsprechenden aktuellen Daten werden überschrieben. Fortfahren?`);
    if(!ok) return;
    if(has('templates')){ templates = data.templates; await saveTemplates(); }
    if(has('playerTemplates')){ playerTemplates = data.playerTemplates; await savePlayerTemplates(); }
    if(has('groups')){ groups = data.groups; await saveGroups(); }
    if(has('combat')){
      combat = data.combat;
      turnCount = data.turnCount || 0;
      nextNum = data.nextNum || (Math.max(0, ...combat.map(c => c.instanceNum || 0)) + 1);
      undoStack = [];
      expandedHistory.clear();
      await saveCombat();
    }
    render();
    if(typeof renderTemplates==='function') renderTemplates();
    if(typeof renderPlayerTemplates==='function') renderPlayerTemplates();
    if(typeof renderSelects==='function') renderSelects();
    if(typeof renderSettings==='function') renderSettings();
  }catch(err){
    await openModal('Diese Datei konnte nicht gelesen werden — ist es eine gültige Kampf-Tracker-Datei?');
  }
});

// Automatischer W100-Kritwurf, direkt nach dem Schadenswurf ausgelöst.
// Ergebnis bleibt unauffällig, außer der Schwellenwert (Standard 5, editierbar
// pro Vorlage) wird unter- oder erreicht — dann dramatische Hervorhebung.
function rollKritCheck(c){
  const el = $('#res-krit-'+c.id);
  if(!el) return;
  const threshold = c.kritThreshold ?? 5;
  const roll = 1 + Math.floor(Math.random()*100);
  if(roll <= threshold){
    el.className = 'krit-result krit-hit';
    el.innerHTML = `💥 KRITISCHER TREFFER! <span class="krit-roll-note">(W100: ${roll} ≤ ${threshold})</span>`;
    if(!c.history) c.history = [];
    c.history.push(`Zug ${turnCount}: 💥 Kritischer Treffer (W100: ${roll} ≤ ${threshold})`);
    saveCombat();
  } else {
    el.className = 'krit-result';
    el.textContent = '';
  }
}

// Zieht Schaden ab (Rüstung berücksichtigt), aktualisiert Historie/Status.
// Wird sowohl von der Hauptzeile als auch vom Mini-Leiste-Popup genutzt.
// LP können ins Minus fallen (Balken bleibt dann einfach leer) — beim Erreichen
// von 0 oder weniger wird erst nachgefragt, ob der Charakter wirklich sterben soll
// (praktisch, um als GM mal ein Auge zuzudrücken und den Kampf spannend zu halten).
async function dealDamage(id, raw){
  const c = combat.find(x=>x.id===id);
  if(!c) return null;
  if(isNaN(raw) || raw<=0) return null;
  const dealt = Math.max(0, raw - c.armor);
  const newHp = c.hp - dealt;
  if(!c.history) c.history = [];

  if(newHp <= 0 && !c.dead){
    const ok = await openModal(`${c.name} fällt auf ${newHp} LP. Wirklich sterben lassen?`);
    c.hp = newHp;
    if(ok){
      c.dead = true;
      c.history.push(`Zug ${turnCount}: −${dealt} LP (${raw} Schaden, ${c.armor} Rüstung) → ${newHp} LP`);
      c.history.push(`Zug ${turnCount}: besiegt`);
    } else {
      c.history.push(`Zug ${turnCount}: −${dealt} LP (${raw} Schaden, ${c.armor} Rüstung) → ${newHp} LP (am Leben gehalten)`);
    }
  } else {
    c.hp = newHp;
    c.history.push(`Zug ${turnCount}: −${dealt} LP (${raw} Schaden, ${c.armor} Rüstung) → ${c.hp}/${c.maxHp} LP`);
  }
  saveCombat();
  return dealt;
}

async function applyDamageTo(id){
  const c = combat.find(x=>x.id===id);
  if(!c) return;
  const inp = $('#lp-input-'+id);
  const raw = parseInt(inp.value||'0',10);
  const dealt = await dealDamage(id, raw);
  if(dealt!==null){
    render();
    const resEl = root.getElementById('res-lpcalc-'+id);
    if(resEl){
      resEl.textContent = `−${dealt} LP (${raw} Schaden, ${c.armor} Rüstung)`;
      resEl.classList.remove('ok-text'); resEl.classList.add('danger-text');
    }
  }
}

function applyHealTo(id){
  const c = combat.find(x=>x.id===id);
  if(!c) return;
  const inp = $('#lp-input-'+id);
  const raw = parseInt(inp.value||'0',10);
  if(!isNaN(raw) && raw>0){
    const before = c.hp;
    c.hp = Math.min(c.maxHp, c.hp + raw);
    const healed = c.hp - before;
    if(!c.history) c.history = [];
    const wasDead = c.dead;
    if(c.dead && c.hp>0) c.dead = false;
    c.history.push(`Zug ${turnCount}: +${healed} LP Heilung${wasDead && !c.dead ? ' (wiederbelebt)' : ''} → ${c.hp}/${c.maxHp} LP`);
    saveCombat(); render();
    const resEl = root.getElementById('res-lpcalc-'+id);
    if(resEl){
      resEl.textContent = `+${healed} LP`;
      resEl.classList.remove('danger-text'); resEl.classList.add('ok-text');
    }
  }
}

$('#combatList').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if(!btn) return;
  const id = btn.dataset.id;
  const c = combat.find(x=>x.id===id);
  if(!c) return;
  const act = btn.dataset.act;

  if(act==='rollAttack'){
    wuerfeln(c, 'atk');
  } else if(act==='rollDamage'){
    wuerfeln(c, 'dmg');
  } else if(act==='applyDamage'){
    applyDamageTo(id);
  } else if(act==='applyHeal'){
    applyHealTo(id);
  } else if(act==='ap-1'){ c.ap = Math.max(0,c.ap-1); saveCombat(); render(); }
  else if(act==='ap+1'){ c.ap += 1; saveCombat(); render(); }
  else if(act==='mana-1'){ c.mana = Math.max(0,c.mana-1); saveCombat(); render(); }
  else if(act==='mana+1'){ c.mana += 1; saveCombat(); render(); }
  else if(act==='remove'){
    openModal(`"${c.name}" wirklich aus dem Kampf entfernen?`).then(ok => {
      if(!ok) return;
      combat = combat.filter(x=>x.id!==id);
      saveCombat(); render();
    });
  } else if(act==='toggleCollapse'){
    c.collapsed = !isCollapsed(c);
    saveCombat(); render();
  } else if(act==='toggleHistory'){
    if(expandedHistory.has(id)) expandedHistory.delete(id);
    else expandedHistory.add(id);
    render();
  } else if(act==='toggleDead'){
    c.dead = !c.dead;
    if(!c.history) c.history = [];
    c.history.push(`Zug ${turnCount}: ${c.dead ? 'besiegt' : 'wiederbelebt'}`);
    saveCombat(); render();
  } else if(act==='toggleDisabled'){
    c.disabled = !c.disabled;
    if(!c.history) c.history = [];
    c.history.push(`Zug ${turnCount}: ${c.disabled ? 'deaktiviert (setzt aus)' : 'wieder aktiviert'}`);
    saveCombat(); render();
  } else if(act==='editIni'){
    openModal(`Neue Basis-INI für "${c.name}" (aktuell ${c.baseInit}):`, {withInput:true, defaultValue:String(c.baseInit)}).then(val => {
      if(val===null) return;
      const num = parseInt(val, 10);
      if(isNaN(num)) return;
      const before = c.baseInit;
      c.turns = turnsOf(c); // Zugzahl festhalten, bevor sich die Basis ändert
      c.baseInit = num;
      if(!c.history) c.history = [];
      c.history.push(`Zug ${turnCount}: Basis-INI von ${before} auf ${num} geändert (wirkt ab dem nächsten Zug, sofort mit „INI sortieren“)`);
      saveCombat(); render();
    });
  }
});

// Enter-Taste im LP-Feld wendet standardmäßig Schaden an (häufigster Fall).
$('#combatList').addEventListener('keydown', (e) => {
  if(e.key !== 'Enter') return;
  if(e.target.id && e.target.id.startsWith('lp-input-')){
    applyDamageTo(e.target.id.replace('lp-input-',''));
  }
});

// ---------- Mini-Popup: per Klick öffnen/schließen ----------
$('#miniPopup').addEventListener('click', (e) => e.stopPropagation());
$('#miniDmgBtn').addEventListener('click', applyMiniDamage);
$('#miniDmgInput').addEventListener('keydown', (e) => { if(e.key==='Enter') applyMiniDamage(); });
root.addEventListener('click', () => { $('#miniPopup').style.display = 'none'; });

// ---------- Ansicht wechseln: Kampf <-> Einstellungen ----------
function openSettings(){
  $('#view-kampf').style.display = 'none';
  $('#view-einstellungen').style.display = '';
  $('#settingsFab').classList.add('active');
}
function closeSettings(){
  $('#view-kampf').style.display = '';
  $('#view-einstellungen').style.display = 'none';
  $('#settingsFab').classList.remove('active');
}
$('#settingsFab').addEventListener('click', () => {
  const isOpen = $('#view-einstellungen').style.display !== 'none';
  isOpen ? closeSettings() : openSettings();
});
$('#backToKampfBtn').addEventListener('click', closeSettings);

// ---------- Hinzufügen-Leiste ein-/ausklappen ----------
$('#addToggleBtn').addEventListener('click', () => {
  const wrap = $('#addControlsToolbar');
  const collapsed = wrap.style.display === 'none';
  wrap.style.display = collapsed ? '' : 'none';
  $('#addToggleIcon').textContent = collapsed ? '−' : '+';
});

// ---------- Untermenü innerhalb der Einstellungen ----------
const subButtons = $$('.subnav button');
const subViews = ['gruppen','gegner','spieler','speichern'];
function switchSubview(btn){
  subButtons.forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  const sv = btn.dataset.subview;
  subViews.forEach(name => {
    $('#sub-'+name).style.display = (name===sv) ? '' : 'none';
  });
}
subButtons.forEach(btn => {
  btn.addEventListener('click', () => switchSubview(btn));
});


const bereit = applySeed().then(loadAll);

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
}
