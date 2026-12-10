import { DiscordSDK, patchUrlMappings, attemptRemap } from './discord-sdk.js?v=14';
import { createClient } from './supabase.js?v=14';
import { erstelleBrett, FELD } from './brett.js?v=14';

const CLIENT_ID = '1580513559975043176';
const SUPABASE_HOST = 'ryhlmebteibaotgyarpe.supabase.co';
const SUPABASE_URL = 'https://' + SUPABASE_HOST;
const SUPABASE_KEY = 'sb_publishable_-JAkvziBv4S0wX5Ngt_qlA_Clgaxy6w';
const SEITE = 'https://tobiassofke-aborea.github.io/Aborea-VTT/';

// Discord-IDs der Spielleitung (sehen die Spielleiter-Knöpfe, dürfen alles bewegen).
const SPIELLEITUNG = ['396274440025145344'];

// Adressen, die in Discord über den Proxy laufen (müssen im Developer Portal als URL-Mapping stehen).
const MAPPINGS = [{ prefix: '/supabase', target: SUPABASE_HOST }];

const $ = (id) => document.getElementById(id);
const status = (t) => { $('status').textContent = t; };
const fehler = (t) => {
  $('info').classList.remove('aus');
  $('fehler').style.display = 'block';
  $('fehler').textContent += t + '\n';
};

// ---------- Betriebsart ----------
const params = new URLSearchParams(location.search);
const inDiscord = params.has('frame_id');
const tischRaum = params.get('tisch');          // Tisch-Ansicht für den Fernseher
const tischModus = !inDiscord && !!tischRaum;

// ---------- Daten ----------
// Token-IDs:  c:<charakter-id>   Charakter (aus der Tabelle "charaktere")
//             d:<discord-id>     Discord-Konto ohne zugeordneten Charakter
//             tisch-<zufall>     freie Figur, von der Spielleitung angelegt
//             g-<zufall>         Gegner aus einer Vorlage (Tabelle "vorlagen")
const stand = {
  figuren: {},              // token-id -> { x, y, t }                        Position
  infos: {},                // token-id -> { art, entfernt, name, bild, farbe, t }   auf dem Brett?
  raster: { an: true, t: 0 },
};
let vorlagen = {};          // vorlage-id -> { id, name, bild, symbol, farbe, groesse }
let charaktere = {};        // charakter-id -> { id, name, gruppe, symbol, bild, farbe, discord_id }
const anwesend = {};        // discord-id -> { name }   gerade in der Activity
let ichId = null;
let istSL = false;
let kanal = null;
let db = null;
let raumId = null;
let phase = 'Beginn';
let ausgewaehlt = null;

const brett = erstelleBrett({
  flaeche: $('flaeche'),
  welt: $('welt'),
  nurAnsicht: tischModus,
  beiFigurBewegt: (id, x, y) => sendeGedrosselt(id, x, y),
  beiFigurLosgelassen: (id, x, y) => {
    const t = Date.now();
    stand.figuren[id] = { x, y, t };
    senden('gesetzt', { id, x, y, t });
    planeSpeichern();
  },
  beiFigurKlick: (id) => auswahlOeffnen(id),
  beiAnsicht: ({ zoom }) => { $('zoomwert').textContent = Math.round(zoom * 100) + ' %'; },
});

// ---------- Hilfen ----------
function farbeAusId(id) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h}, 55%, 42%)`;
}

function bildAnzeige(url) {
  if (!url) return '';
  if (!inDiscord) return url;
  try { return attemptRemap({ url: new URL(url), mappings: MAPPINGS }).toString(); }
  catch (e) { return url; }
}

function farbeHex(farbe) {
  if (farbe.startsWith('#')) return farbe;
  const d = document.createElement('div');
  d.style.color = farbe;
  document.body.appendChild(d);
  const rgb = getComputedStyle(d).color.match(/\d+/g).map(Number);
  d.remove();
  return '#' + rgb.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// Symbole wie im Kampftracker
const SYMBOLE = ['⭐','⚔️','🛡️','🏹','🗡️','🪓','🔨','🔮','📖','🧪','🍲','🧙','🐉','🦁','🐺','🦅','🦉','🕷️','🔥','❄️','⚡','💀','👑','💰','🍀','🌙'];

function charakterVonDiscord(did) {
  return Object.values(charaktere).find((c) => c.discord_id === did) || null;
}

// Token-ID für ein anwesendes Discord-Konto
function tokenVonDiscord(did) {
  const ch = charakterVonDiscord(did);
  return ch ? 'c:' + ch.id : 'd:' + did;
}

// Wie sieht ein Token aus?
function infoVon(id) {
  const i = stand.infos[id] || {};
  if (id.startsWith('c:')) {
    const ch = charaktere[id.slice(2)];
    if (!ch) return null;
    return { art: 'charakter', name: ch.name, symbol: ch.symbol || '', bild: ch.bild || '', farbe: ch.farbe || '', entfernt: i.entfernt };
  }
  if (id.startsWith('d:')) {
    const a = anwesend[id.slice(2)];
    return { art: 'discord', name: a ? a.name : (i.name || '?'), bild: '', farbe: '', entfernt: i.entfernt };
  }
  if (id.startsWith('tisch-')) return stand.infos[id] || null;
  if (id.startsWith('g-')) {
    if (!stand.infos[id]) return null;
    const v = vorlagen[i.vorlage] || {};
    return {
      art: 'gegner',
      name: i.name || ((v.name || 'Gegner') + (i.nr ? ' ' + i.nr : '')),
      symbol: v.symbol || '', bild: v.bild || '', farbe: v.farbe || farbeAusId('v' + (i.vorlage || '')),
      groesse: i.groesse || v.groesse || 1,
      versteckt: !!i.versteckt, entfernt: i.entfernt,
    };
  }
  return null;
}

function darfZiehen(id) {
  if (istSL) return true;
  if (id.startsWith('c:')) { const ch = charaktere[id.slice(2)]; return !!ch && ch.discord_id === ichId; }
  return id === 'd:' + ichId;
}

function senden(event, payload) {
  if (kanal) kanal.send({ type: 'broadcast', event, payload });
}

let letzterVersand = 0;
let wartend = null;
function sendeGedrosselt(id, x, y) {
  const jetzt = Date.now();
  const los = () => { letzterVersand = Date.now(); wartend = null; senden('bewegt', { id, x, y }); };
  if (jetzt - letzterVersand > 60) los();
  else { clearTimeout(wartend); wartend = setTimeout(los, 60); }
}

// ---------- Anzeige ----------
// Welche Tokens stehen auf dem Brett?
function sichtbareIds() {
  const ids = new Set();
  for (const did of Object.keys(anwesend)) {
    // Spielleitung bekommt kein eigenes Token, außer ihr ist ein Charakter zugeordnet
    if (SPIELLEITUNG.includes(did) && !charakterVonDiscord(did)) continue;
    ids.add(tokenVonDiscord(did));
  }
  for (const [id, i] of Object.entries(stand.infos)) {
    if (i.entfernt) { ids.delete(id); continue; }
    if (i.versteckt && (!istSL || tischModus)) { ids.delete(id); continue; }
    if (id.startsWith('d:') && (!anwesend[id.slice(2)] || SPIELLEITUNG.includes(id.slice(2)))) continue;
    ids.add(id);
  }
  // Discord-Konten, die inzwischen einen Charakter haben, nicht doppelt zeigen
  for (const id of [...ids]) {
    if (id.startsWith('d:') && charakterVonDiscord(id.slice(2))) ids.delete(id);
  }
  return ids;
}

function allesZeigen() {
  const ids = sichtbareIds();
  for (const id of ids) {
    const info = infoVon(id);
    if (!info) { ids.delete(id); continue; }
    if (!stand.figuren[id]) stand.figuren[id] = freierPlatz();
    const f = stand.figuren[id];
    brett.setzeFigur(id, {
      x: f.x, y: f.y,
      name: info.name || '?',
      symbol: info.symbol || '',
      groesse: info.groesse || 1,
      versteckt: !!info.versteckt,
      farbe: info.farbe || farbeAusId(id),
      bild: bildAnzeige(info.bild),
      ich: (id === 'd:' + ichId) || (id.startsWith('c:') && charaktere[id.slice(2)]?.discord_id === ichId),
      ziehbar: !tischModus && darfZiehen(id),
    });
  }
  for (const id of brett.figurIds()) if (!ids.has(id)) brett.entferneFigur(id);
  if (ausgewaehlt) auswahlFuellen();
}

function freierPlatz() {
  const belegt = new Set(Object.values(stand.figuren).map((f) => Math.round(f.x) + ',' + Math.round(f.y)));
  for (let i = 0; i < 200; i++) {
    const x = i * FELD * 2, y = 0;
    if (!belegt.has(x + ',' + y)) return { x, y, t: 0 };
  }
  return { x: 0, y: 0, t: 0 };
}

// Nächstes freies Feld um (x, y), spiralförmig gesucht
function freiNahe(x, y, groesse = 1) {
  const sichtbar = sichtbareIds();
  const belegt = (px, py) => Object.entries(stand.figuren).some(([id, f]) =>
    sichtbar.has(id) && Math.abs(f.x - px) < FELD * 0.9 && Math.abs(f.y - py) < FELD * 0.9);
  const sx = brett.einrasten(x, groesse), sy = brett.einrasten(y, groesse);
  for (let r = 0; r < 12; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const px = sx + dx * FELD * groesse, py = sy + dy * FELD * groesse;
        if (!belegt(px, py)) return { x: px, y: py };
      }
    }
  }
  return { x: sx, y: sy };
}

function rasterAnwenden() {
  brett.setzeRaster(stand.raster.an);
  $('btnRaster').classList.toggle('an', stand.raster.an);
}

// ---------- Stand ändern ----------
function infoSetzen(id, aenderung) {
  const neu = { ...(stand.infos[id] || {}), ...aenderung, t: Date.now() };
  stand.infos[id] = neu;
  senden('info', { id, info: neu });
  allesZeigen();
  planeSpeichern();
}

function standUebernehmen(fremd) {
  for (const [id, f] of Object.entries(fremd.figuren || {})) {
    if (!stand.figuren[id] || f.t > stand.figuren[id].t) stand.figuren[id] = f;
  }
  for (const [id, i] of Object.entries(fremd.infos || {})) {
    if (!stand.infos[id] || i.t > stand.infos[id].t) stand.infos[id] = i;
  }
  if (fremd.raster && fremd.raster.t > stand.raster.t) {
    stand.raster = fremd.raster;
    rasterAnwenden();
  }
  allesZeigen();
}

// ---------- Speichern ----------
let speicherTimer = null;
function planeSpeichern() {
  if (tischModus) return;
  clearTimeout(speicherTimer);
  speicherTimer = setTimeout(speichern, 1000);
}
async function speichern() {
  if (!db || !raumId) return;
  const { error } = await db.from('raeume').upsert({ id: raumId, stand, aktualisiert: new Date().toISOString() });
  if (error) fehler('Speichern fehlgeschlagen: ' + error.message);
}
async function laden() {
  const { data, error } = await db.from('raeume').select('stand').eq('id', raumId).maybeSingle();
  if (error) { fehler('Laden fehlgeschlagen: ' + error.message); return; }
  if (data && data.stand) {
    // alte Einträge aus früheren Versionen (reine Discord-IDs) auslassen
    const s = data.stand;
    const gueltig = (id) => /^(c:|d:|tisch-|g-)/.test(id);
    s.figuren = Object.fromEntries(Object.entries(s.figuren || {}).filter(([id]) => gueltig(id)));
    s.infos = Object.fromEntries(Object.entries(s.infos || {}).filter(([id]) => gueltig(id)));
    standUebernehmen(s);
  }
}

async function charaktereLaden() {
  const { data, error } = await db.from('charaktere').select('*').order('gruppe').order('name');
  if (error) { fehler('Charaktere laden fehlgeschlagen: ' + error.message); return; }
  charaktere = Object.fromEntries(data.map((c) => [c.id, c]));
}

async function charakterSpeichern(ch) {
  const { error } = await db.from('charaktere').upsert({ ...ch, aktualisiert: new Date().toISOString() });
  if (error) { fehler('Charakter speichern fehlgeschlagen: ' + error.message); return false; }
  senden('charaktere', {});
  return true;
}

async function vorlagenLaden() {
  const { data, error } = await db.from('vorlagen').select('*').order('name');
  if (error) { fehler('Vorlagen laden fehlgeschlagen: ' + error.message); return; }
  vorlagen = Object.fromEntries(data.map((v) => [v.id, v]));
}

async function vorlageSpeichern(v) {
  const { error } = await db.from('vorlagen').upsert({ ...v, aktualisiert: new Date().toISOString() });
  if (error) { fehler('Vorlage speichern fehlgeschlagen: ' + error.message); return false; }
  senden('vorlagen', {});
  return true;
}

// Konten, die die Activity schon einmal gestartet haben (für die Zuordnung)
async function kontoMerken(did, name) {
  const { error } = await db.from('profile').upsert({ id: did, discord_name: name, aktualisiert: new Date().toISOString() });
  if (error) fehler('Konto merken fehlgeschlagen: ' + error.message);
}

// ---------- Bilder hochladen ----------
async function bildHochladen(datei) {
  const bmp = await createImageBitmap(datei);
  const seite = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  c.getContext('2d').drawImage(bmp, (bmp.width - seite) / 2, (bmp.height - seite) / 2, seite, seite, 0, 0, 256, 256);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.85));
  const pfad = 'tokens/' + crypto.randomUUID() + '.webp';
  const { error } = await db.storage.from('bilder').upload(pfad, blob, { contentType: 'image/webp' });
  if (error) throw new Error('Hochladen fehlgeschlagen: ' + error.message);
  return db.storage.from('bilder').getPublicUrl(pfad).data.publicUrl;
}

function dateiWaehlen() {
  return new Promise((ok) => {
    const inp = $('dateiwahl');
    inp.value = '';
    inp.onchange = () => ok(inp.files[0] || null);
    inp.click();
  });
}

// ---------- Auswahlfeld (Klick auf ein Token) ----------
function auswahlOeffnen(id) {
  if (tischModus) return;
  ausgewaehlt = id;
  auswahlFuellen();
  $('auswahl').style.display = 'block';
}
function auswahlSchliessen() {
  ausgewaehlt = null;
  $('auswahl').style.display = 'none';
}
function auswahlFuellen() {
  const id = ausgewaehlt;
  const info = infoVon(id);
  if (!info || info.entfernt) { auswahlSchliessen(); return; }
  const frei = info.art === 'tisch';
  const gegner = info.art === 'gegner';
  $('auswahlName').value = info.name || '';
  $('auswahlName').disabled = !(istSL && (frei || gegner));
  $('zeileGegner').style.display = istSL && gegner ? '' : 'none';
  if (gegner) {
    $('auswahlGroesse').value = String(info.groesse || 1);
    $('btnVerstecken').textContent = info.versteckt ? 'Für alle zeigen' : 'Verstecken';
  }
  $('auswahlFarbe').value = farbeHex(info.farbe || farbeAusId(id));
  $('zeileFarbe').style.display = istSL && frei ? '' : 'none';
  $('zeileBild').style.display = istSL && frei ? '' : 'none';
  $('btnBildWeg').style.display = info.bild ? '' : 'none';
  $('btnZuEinstellungen').style.display = istSL && info.art !== 'tisch' ? '' : 'none';
  $('btnZuEinstellungen').textContent = gegner ? 'Vorlage' : 'Einstellungen';
  $('btnEntfernen').style.display = istSL ? '' : 'none';
  const hinweis = {
    charakter: 'Charakter · bearbeiten in den Einstellungen',
    discord: 'Discord-Konto ohne Charakter · in den Einstellungen zuordnen',
    tisch: 'Freie Figur',
    gegner: info.versteckt ? 'Gegner · nur für dich sichtbar' : 'Gegner',
  }[info.art] || '';
  $('auswahlHinweis').textContent = hinweis;
  $('auswahlHinweis').style.display = istSL ? '' : 'none';
}

$('auswahlName').onchange = () => {
  const name = $('auswahlName').value.trim();
  if (ausgewaehlt.startsWith('g-')) infoSetzen(ausgewaehlt, { name: name || null });
  else infoSetzen(ausgewaehlt, { name: name || 'Figur' });
};
$('auswahlFarbe').onchange = () => infoSetzen(ausgewaehlt, { farbe: $('auswahlFarbe').value });
$('btnBild').onclick = async () => {
  const id = ausgewaehlt;
  const datei = await dateiWaehlen();
  if (!datei) return;
  try { infoSetzen(id, { bild: await bildHochladen(datei) }); }
  catch (e) { fehler(e.message || String(e)); }
};
$('btnBildWeg').onclick = () => infoSetzen(ausgewaehlt, { bild: '' });
$('btnZuEinstellungen').onclick = () => {
  const gegner = ausgewaehlt && ausgewaehlt.startsWith('g-');
  auswahlSchliessen();
  if (gegner) bibliothekOeffnen(); else einstellungenOeffnen();
};
$('auswahlGroesse').onchange = () => {
  const id = ausgewaehlt;
  const groesse = Number($('auswahlGroesse').value);
  infoSetzen(id, { groesse });
  // nach Größenwechsel neu einrasten
  const f = stand.figuren[id];
  if (f && stand.raster.an) {
    const t = Date.now();
    stand.figuren[id] = { x: brett.einrasten(f.x, groesse), y: brett.einrasten(f.y, groesse), t };
    senden('gesetzt', { id, ...stand.figuren[id] });
    allesZeigen();
  }
};
$('btnVerstecken').onclick = () => {
  const i = stand.infos[ausgewaehlt] || {};
  infoSetzen(ausgewaehlt, { versteckt: !i.versteckt });
};
$('btnDuplizieren').onclick = () => {
  const i = stand.infos[ausgewaehlt];
  const f = stand.figuren[ausgewaehlt];
  if (!i || !f) return;
  gegnerSetzen(i.vorlage, { x: f.x + FELD * (i.groesse || 1), y: f.y, versteckt: i.versteckt, groesse: i.groesse });
};
$('btnEntfernen').onclick = () => {
  const id = ausgewaehlt;
  auswahlSchliessen();
  infoSetzen(id, { entfernt: true });
};
$('btnAuswahlZu').onclick = auswahlSchliessen;

// ---------- Figur aufs Brett ----------
function figurSetzen(id, info) {
  const a = brett.ansicht();
  const x = Math.round(a.cx / FELD) * FELD, y = Math.round(a.cy / FELD) * FELD;
  stand.figuren[id] = { x, y, t: Date.now() };
  senden('gesetzt', { id, x, y, t: stand.figuren[id].t });
  infoSetzen(id, { ...info, entfernt: false });
}

function figurMenueOeffnen() {
  const liste = $('figurListe');
  liste.innerHTML = '';
  const aufBrett = sichtbareIds();
  const gruppen = {};
  for (const ch of Object.values(charaktere)) (gruppen[ch.gruppe || 'Ohne Gruppe'] ||= []).push(ch);
  for (const [g, chs] of Object.entries(gruppen)) {
    const kopf = document.createElement('div');
    kopf.className = 'gruppe';
    kopf.textContent = g;
    liste.appendChild(kopf);
    for (const ch of chs) {
      const b = document.createElement('button');
      const da = aufBrett.has('c:' + ch.id);
      b.textContent = (ch.symbol ? ch.symbol + ' ' : '') + ch.name + (da ? ' (schon da)' : '');
      b.disabled = da;
      b.onclick = () => { $('figurMenue').style.display = 'none'; figurSetzen('c:' + ch.id, { art: 'charakter' }); };
      liste.appendChild(b);
    }
  }
  $('figurMenue').style.display = 'block';
}
$('btnFigurFrei').onclick = () => {
  $('figurMenue').style.display = 'none';
  const id = 'tisch-' + crypto.randomUUID().slice(0, 8);
  figurSetzen(id, { art: 'tisch', name: 'Figur', farbe: '#6a6f78', bild: '' });
  auswahlOeffnen(id);
  $('auswahlName').select();
};
$('btnFigurMenueZu').onclick = () => { $('figurMenue').style.display = 'none'; };

// ---------- Gegner-Bibliothek (nur Spielleitung) ----------
function gegnerSetzen(vorlageId, { x, y, versteckt = false, groesse } = {}) {
  const v = vorlagen[vorlageId];
  if (!v) return;
  const g = groesse || v.groesse || 1;
  // laufende Nummer pro Vorlage
  let nr = 1;
  for (const i of Object.values(stand.infos)) {
    if (i.vorlage === vorlageId && !i.entfernt && i.nr >= nr) nr = i.nr + 1;
  }
  if (x === undefined) {
    const a = brett.ansicht();
    x = a.cx; y = a.cy;
  }
  ({ x, y } = freiNahe(x, y, g));
  const id = 'g-' + crypto.randomUUID().slice(0, 8);
  stand.figuren[id] = { x, y, t: Date.now() };
  senden('gesetzt', { id, ...stand.figuren[id] });
  infoSetzen(id, { art: 'gegner', vorlage: vorlageId, nr, versteckt, groesse: g, entfernt: false });
  return id;
}

async function bibliothekOeffnen() {
  $('bibliothek').style.display = 'block';
  await vorlagenLaden();
  vorlagenZeigen();
}

function vorlagenZeigen() {
  const wrap = $('vorlagenListe');
  wrap.innerHTML = '';
  const liste = Object.values(vorlagen).sort((a, b) => a.name.localeCompare(b.name));
  if (!liste.length) wrap.innerHTML = '<div class="hinweis">Noch keine Vorlagen. Lege eine mit oder ohne Bild an.</div>';
  for (const v of liste) wrap.appendChild(vorlageZeile(v));
}

function vorlageZeile(v) {
  const z = document.createElement('div');
  z.className = 'pzeile';
  z.innerHTML = `
    <span class="pbild"></span>
    <span class="pdaten">
      <span class="pzeile2">
        <input type="text" class="cname" maxlength="40" placeholder="Name">
        <select class="vgroesse" title="Größe in Feldern">
          <option value="1">1×1</option><option value="2">2×2</option><option value="3">3×3</option><option value="4">4×4</option>
        </select>
        <select class="csymbol" title="Symbol (wenn kein Bild)"></select>
        <input type="color" class="cfarbe" title="Farbe">
      </span>
      <span class="pzeile2">
        <button class="vsetzen">Aufs Brett</button>
        <button class="vversteckt" title="Versteckt aufs Brett, nur du siehst ihn">Versteckt aufs Brett</button>
        <button class="cbild">Bild</button>
        <button class="cbildweg" title="Bild entfernen">×</button>
        <button class="cloeschen gefahr">Löschen</button>
      </span>
    </span>`;
  const bildEl = z.querySelector('.pbild');
  const zeigen = () => {
    bildEl.style.backgroundImage = v.bild ? `url("${bildAnzeige(v.bild)}")` : '';
    bildEl.style.backgroundColor = v.farbe || farbeAusId('v' + v.id);
    bildEl.textContent = v.bild ? '' : (v.symbol || (v.name || '?').charAt(0).toUpperCase());
  };
  z.querySelector('.cname').value = v.name || '';
  z.querySelector('.vgroesse').value = String(v.groesse || 1);
  z.querySelector('.cfarbe').value = farbeHex(v.farbe || farbeAusId('v' + v.id));
  const sel = z.querySelector('.csymbol');
  sel.innerHTML = '<option value="">–</option>' + SYMBOLE.map((e) => `<option${e === v.symbol ? ' selected' : ''}>${e}</option>`).join('');
  zeigen();

  const aendern = async (werte) => {
    Object.assign(v, werte);
    zeigen();
    if (await vorlageSpeichern(v)) allesZeigen();
  };
  z.querySelector('.cname').onchange = (e) => aendern({ name: e.target.value.trim() || 'Gegner' });
  z.querySelector('.vgroesse').onchange = (e) => aendern({ groesse: Number(e.target.value) });
  z.querySelector('.csymbol').onchange = (e) => aendern({ symbol: e.target.value || null });
  z.querySelector('.cfarbe').onchange = (e) => aendern({ farbe: e.target.value });
  z.querySelector('.cbildweg').onclick = () => aendern({ bild: null });
  z.querySelector('.cbild').onclick = async () => {
    const datei = await dateiWaehlen();
    if (!datei) return;
    try { await aendern({ bild: await bildHochladen(datei) }); }
    catch (e) { fehler(e.message || String(e)); }
  };
  z.querySelector('.vsetzen').onclick = () => gegnerSetzen(v.id);
  z.querySelector('.vversteckt').onclick = () => gegnerSetzen(v.id, { versteckt: true });
  z.querySelector('.cloeschen').onclick = async () => {
    if (!confirmLoeschen(v.name)) return;
    const { error } = await db.from('vorlagen').delete().eq('id', v.id);
    if (error) { fehler('Löschen fehlgeschlagen: ' + error.message); return; }
    delete vorlagen[v.id];
    senden('vorlagen', {});
    vorlagenZeigen();
    allesZeigen();
  };
  return z;
}

async function neueVorlage(mitBild) {
  let bild = null, name = 'Neuer Gegner';
  if (mitBild) {
    const datei = await dateiWaehlen();
    if (!datei) return;
    name = datei.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || name;
    try { bild = await bildHochladen(datei); }
    catch (e) { fehler(e.message || String(e)); return; }
  }
  const v = { id: crypto.randomUUID().slice(0, 8), name, bild, symbol: mitBild ? null : '💀', farbe: null, groesse: 1 };
  vorlagen[v.id] = v;
  await vorlageSpeichern(v);
  vorlagenZeigen();
}
$('btnVorlageBild').onclick = () => neueVorlage(true);
$('btnVorlageOhne').onclick = () => neueVorlage(false);
$('btnBibliothek').onclick = bibliothekOeffnen;
$('btnBibliothekZu').onclick = () => { $('bibliothek').style.display = 'none'; };

// ---------- Einstellungen: Charaktere (nur Spielleitung) ----------
let konten = [];   // bekannte Discord-Konten [{ id, discord_name }]

async function einstellungenOeffnen() {
  $('einstellungen').style.display = 'block';
  $('charZeilen').textContent = 'Lade …';
  await charaktereLaden();
  const { data } = await db.from('profile').select('id, discord_name').order('discord_name');
  konten = data || [];
  charZeilenZeigen();
}

function kontoName(did) {
  if (!did) return '';
  const k = konten.find((x) => x.id === did);
  if (k && k.discord_name) return k.discord_name;
  if (anwesend[did]) return anwesend[did].name;
  return '';
}

function charZeilenZeigen() {
  const wrap = $('charZeilen');
  wrap.innerHTML = '';
  const liste = Object.values(charaktere).sort((a, b) =>
    (a.gruppe || '').localeCompare(b.gruppe || '') || a.name.localeCompare(b.name));
  for (const ch of liste) wrap.appendChild(charZeile(ch));

  // Discord-Konten ohne Charakter
  const ohne = konten.filter((k) => !charakterVonDiscord(k.id) && !SPIELLEITUNG.includes(k.id));
  $('kontenOhne').textContent = ohne.length
    ? 'Konten ohne Charakter: ' + ohne.map((k) => `${k.discord_name || '?'} (${k.id})`).join(', ')
    : '';
}

function charZeile(ch) {
  const z = document.createElement('div');
  z.className = 'pzeile';
  z.innerHTML = `
    <span class="pbild"></span>
    <span class="pdaten">
      <span class="pzeile2">
        <input type="text" class="cname" maxlength="40" placeholder="Name">
        <input type="text" class="cgruppe" maxlength="30" placeholder="Gruppe">
      </span>
      <span class="pzeile2">
        <input type="text" class="cdiscord" placeholder="Discord-ID" inputmode="numeric">
        <span class="pdiscord"></span>
      </span>
    </span>
    <select class="csymbol" title="Symbol (wenn kein Bild)"></select>
    <input type="color" class="cfarbe" title="Farbe">
    <button class="cbild">Bild</button>
    <button class="cbildweg" title="Bild entfernen">×</button>
    <button class="cloeschen gefahr" title="Charakter löschen">Löschen</button>`;
  const bildEl = z.querySelector('.pbild');
  const zeigen = () => {
    bildEl.style.backgroundImage = ch.bild ? `url("${bildAnzeige(ch.bild)}")` : '';
    bildEl.style.backgroundColor = ch.farbe || farbeAusId('c:' + ch.id);
    bildEl.textContent = ch.bild ? '' : (ch.symbol || (ch.name || '?').charAt(0).toUpperCase());
    const n = kontoName(ch.discord_id);
    z.querySelector('.pdiscord').textContent = ch.discord_id ? (n ? '= ' + n : 'Konto noch nicht gesehen') : 'kein Konto';
  };
  z.querySelector('.cname').value = ch.name || '';
  z.querySelector('.cgruppe').value = ch.gruppe || '';
  z.querySelector('.cdiscord').value = ch.discord_id || '';
  z.querySelector('.cfarbe').value = farbeHex(ch.farbe || farbeAusId('c:' + ch.id));
  const sel = z.querySelector('.csymbol');
  sel.innerHTML = '<option value="">–</option>' + SYMBOLE.map((e) => `<option${e === ch.symbol ? ' selected' : ''}>${e}</option>`).join('');
  if (ch.symbol && !SYMBOLE.includes(ch.symbol)) sel.insertAdjacentHTML('beforeend', `<option selected>${esc(ch.symbol)}</option>`);
  zeigen();

  const aendern = async (werte) => {
    Object.assign(ch, werte);
    zeigen();
    if (await charakterSpeichern(ch)) allesZeigen();
  };
  z.querySelector('.cname').onchange = (e) => aendern({ name: e.target.value.trim() || 'Ohne Namen' });
  z.querySelector('.cgruppe').onchange = (e) => aendern({ gruppe: e.target.value.trim() || null });
  z.querySelector('.cfarbe').onchange = (e) => aendern({ farbe: e.target.value });
  z.querySelector('.csymbol').onchange = (e) => aendern({ symbol: e.target.value || null });
  z.querySelector('.cdiscord').onchange = async (e) => {
    const did = e.target.value.replace(/\D/g, '') || null;
    e.target.value = did || '';
    // Eine Discord-ID gehört immer nur zu einem Charakter
    if (did) {
      for (const andere of Object.values(charaktere)) {
        if (andere.id !== ch.id && andere.discord_id === did) {
          andere.discord_id = null;
          await charakterSpeichern(andere);
        }
      }
    }
    await aendern({ discord_id: did });
    charZeilenZeigen();
  };
  z.querySelector('.cbildweg').onclick = () => aendern({ bild: null });
  z.querySelector('.cbild').onclick = async () => {
    const datei = await dateiWaehlen();
    if (!datei) return;
    try { await aendern({ bild: await bildHochladen(datei) }); }
    catch (e) { fehler(e.message || String(e)); }
  };
  z.querySelector('.cloeschen').onclick = async () => {
    if (!confirmLoeschen(ch.name)) return;
    const { error } = await db.from('charaktere').delete().eq('id', ch.id);
    if (error) { fehler('Löschen fehlgeschlagen: ' + error.message); return; }
    delete charaktere[ch.id];
    senden('charaktere', {});
    charZeilenZeigen();
    allesZeigen();
  };
  return z;
}

// Löschen mit zweitem Klick bestätigen (confirm() ist in Discord evtl. gesperrt)
let loeschWarnung = null;
function confirmLoeschen(name) {
  if (loeschWarnung === name) { loeschWarnung = null; return true; }
  loeschWarnung = name;
  status(`Nochmal auf „Löschen“ klicken, um ${name} zu löschen.`);
  setTimeout(() => { if (loeschWarnung === name) loeschWarnung = null; }, 4000);
  return false;
}

$('btnNeuerChar').onclick = async () => {
  const ch = { id: crypto.randomUUID().slice(0, 8), name: 'Neuer Charakter', gruppe: null, discord_id: null, bild: null, farbe: null };
  charaktere[ch.id] = ch;
  await charakterSpeichern(ch);
  charZeilenZeigen();
};
$('btnEinstellungen').onclick = einstellungenOeffnen;
$('btnEinstellungenZu').onclick = () => { $('einstellungen').style.display = 'none'; };

// ---------- Leiste ----------
$('btnRaster').onclick = () => {
  stand.raster = { an: !brett.rasterAn, t: Date.now() };
  rasterAnwenden();
  senden('raster', stand.raster);
  planeSpeichern();
};
$('btnPlus').onclick = () => brett.zoomUm(1.25);
$('btnMinus').onclick = () => brett.zoomUm(0.8);
$('btnMitte').onclick = () => {
  const f = ichId && stand.figuren[tokenVonDiscord(ichId)];
  if (f) brett.zentriereAuf(f.x, f.y);
};
$('btnTischSenden').onclick = () => {
  senden('tischansicht', brett.ansicht());
  status('Ansicht an den Tisch geschickt.');
};
$('btnNeueFigur').onclick = figurMenueOeffnen;

// ---------- Teilnehmer ----------
function teilnehmerAusDiscord(participants) {
  for (const k of Object.keys(anwesend)) delete anwesend[k];
  for (const p of participants) anwesend[p.id] = { name: p.nickname || p.global_name || p.username };
  $('wer').textContent = participants.map((p) => {
    const ch = charakterVonDiscord(p.id);
    return ch ? ch.name : anwesend[p.id].name;
  }).join(', ');
  allesZeigen();
}

// ---------- Live-Kanal ----------
function kanalVerbinden() {
  kanal = db.channel('vtt-' + raumId, { config: { broadcast: { self: false } } });
  kanal
    .on('broadcast', { event: 'bewegt' }, ({ payload: p }) => {
      if (brett.figur(p.id)) brett.setzeFigur(p.id, { x: p.x, y: p.y });
    })
    .on('broadcast', { event: 'gesetzt' }, ({ payload: p }) => {
      standUebernehmen({ figuren: { [p.id]: { x: p.x, y: p.y, t: p.t } } });
    })
    .on('broadcast', { event: 'info' }, ({ payload: p }) => {
      standUebernehmen({ infos: { [p.id]: p.info } });
    })
    .on('broadcast', { event: 'raster' }, ({ payload: p }) => {
      standUebernehmen({ raster: p });
    })
    .on('broadcast', { event: 'vorlagen' }, async () => {
      await vorlagenLaden();
      allesZeigen();
    })
    .on('broadcast', { event: 'charaktere' }, async () => {
      await charaktereLaden();
      allesZeigen();
    })
    .on('broadcast', { event: 'anwesend' }, ({ payload: p }) => {
      // Tisch-Ansicht kennt die Discord-Teilnehmer nur hierüber
      if (!tischModus) return;
      for (const k of Object.keys(anwesend)) delete anwesend[k];
      Object.assign(anwesend, p.anwesend || {});
      allesZeigen();
    })
    .on('broadcast', { event: 'anfrage' }, () => {
      if (tischModus) return;
      senden('stand', stand);
      senden('anwesend', { anwesend });
    })
    .on('broadcast', { event: 'stand' }, ({ payload: p }) => {
      standUebernehmen(p);
    })
    .on('broadcast', { event: 'tischansicht' }, ({ payload: p }) => {
      if (tischModus) brett.zeigeBereich(p);
    })
    .subscribe((s, err) => {
      if (s === 'SUBSCRIBED') {
        status(tischModus ? 'Tisch-Ansicht verbunden.' : 'Live verbunden. Wer ist da:');
        if (tischModus) setTimeout(() => $('info').classList.add('aus'), 3000);
        senden('anfrage', {});
        if (!tischModus) senden('anwesend', { anwesend });
      } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') {
        status('Live-Abgleich nicht verbunden (' + s + ').');
        if (err) fehler('Realtime: ' + (err.message || String(err)));
      } else if (s === 'CLOSED') {
        status('Live-Abgleich getrennt.');
      }
    });
}

// ---------- Start ----------
function fehlerBeimStart(e) {
  status('Fehler beim Start (Schritt: ' + phase + ').');
  let text = (e && e.message) ? e.message : '';
  if (!text) { try { text = JSON.stringify(e); } catch (x) { text = String(e); } }
  fehler(text || String(e));
}

if (tischModus) {
  document.body.classList.add('tisch');
  startTisch().catch(fehlerBeimStart);
} else if (inDiscord) {
  start().catch(fehlerBeimStart);
} else {
  status('Diese Seite läuft nur als Activity in Discord.');
}

async function startTisch() {
  phase = 'Tisch laden';
  status('Tisch-Ansicht: lade …');
  db = createClient(SUPABASE_URL, SUPABASE_KEY, { realtime: { params: { eventsPerSecond: 20 } } });
  raumId = tischRaum;
  await charaktereLaden();
  await vorlagenLaden();
  await laden();
  allesZeigen();
  phase = 'Tisch live';
  kanalVerbinden();
}

async function start() {
  patchUrlMappings(MAPPINGS);

  phase = 'Discord verbinden'; status('Verbinde mit Discord …');
  const sdk = new DiscordSDK(CLIENT_ID);
  await sdk.ready();

  phase = 'Discord-Anmeldung'; status('Anmeldung …');
  const { code } = await sdk.commands.authorize({
    client_id: CLIENT_ID,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify', 'guilds', 'applications.commands'],
  });

  phase = 'Token-Tausch';
  const antwort = await fetch(SUPABASE_URL + '/functions/v1/discord-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const rohtext = await antwort.text();
  let daten = null;
  try { daten = JSON.parse(rohtext); } catch (e) { /* keine JSON-Antwort */ }
  if (!antwort.ok || !daten || !daten.access_token) {
    throw new Error('Token-Tausch fehlgeschlagen.\nAdresse: ' + antwort.url +
      '\nStatus: ' + antwort.status + '\nAntwort: ' + rohtext.slice(0, 300));
  }

  phase = 'Authentifizierung';
  const auth = await sdk.commands.authenticate({ access_token: daten.access_token });
  if (!auth) throw new Error('Discord-Anmeldung fehlgeschlagen.');
  ichId = auth.user.id;
  istSL = SPIELLEITUNG.includes(ichId);
  if (istSL) document.body.classList.add('spielleitung');

  raumId = 'kanal-' + (sdk.channelId || sdk.instanceId);
  db = createClient(SUPABASE_URL, SUPABASE_KEY, { realtime: { params: { eventsPerSecond: 20 } } });

  $('btnTisch').onclick = async () => {
    try {
      await sdk.commands.openExternalLink({ url: SEITE + '?tisch=' + encodeURIComponent(raumId) });
    } catch (e) {
      fehler('Link öffnen fehlgeschlagen: ' + (e.message || JSON.stringify(e)));
    }
  };

  phase = 'Charaktere'; status('Lade Charaktere …');
  await charaktereLaden();
  await vorlagenLaden();

  phase = 'Laden'; status('Lade gespeicherten Stand …');
  await laden();

  phase = 'Teilnehmer';
  const { participants } = await sdk.commands.getInstanceConnectedParticipants();
  teilnehmerAusDiscord(participants);
  sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', ({ participants }) => {
    teilnehmerAusDiscord(participants);
    senden('anwesend', { anwesend });
  });

  // Konto merken, damit die Spielleitung es in den Einstellungen sieht
  const meinName = (anwesend[ichId] && anwesend[ichId].name) || auth.user.global_name || auth.user.username;
  await kontoMerken(ichId, meinName);

  // Eigenes Token wieder aufs Brett, falls es entfernt war
  const meinToken = tokenVonDiscord(ichId);
  if (stand.infos[meinToken] && stand.infos[meinToken].entfernt) infoSetzen(meinToken, { entfernt: false });

  const meine = stand.figuren[meinToken];
  if (meine && brett.figur(meinToken)) brett.zentriereAuf(meine.x, meine.y);
  else brett.zentriereAuf(FELD * 3, FELD * 2);

  phase = 'Live-Abgleich'; status('Verbinde Live-Abgleich …');
  kanalVerbinden();
}
