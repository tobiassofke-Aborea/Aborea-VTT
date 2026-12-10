import { DiscordSDK, patchUrlMappings, attemptRemap } from './discord-sdk.js?v=18';
import { createClient } from './supabase.js?v=18';
import { erstelleBrett, FELD } from './brett.js?v=18';

const CLIENT_ID = '1580513559975043176';
const SUPABASE_HOST = 'ryhlmebteibaotgyarpe.supabase.co';
const SUPABASE_URL = 'https://' + SUPABASE_HOST;
const SUPABASE_KEY = 'sb_publishable_-JAkvziBv4S0wX5Ngt_qlA_Clgaxy6w';
const SEITE = 'https://tobiassofke-aborea.github.io/Aborea-VTT/';
const METER_PRO_FELD = 1;   // Aborea-Runde: 1 Feld = 1 m, auch diagonal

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
  raster: { an: true, einrasten: true, farbe: '#ffffff', deckkraft: 0.12, t: 0 },
  karten: {},               // karten-instanz-id -> { karte, x, y, breite, z, sichtbar, entfernt, t }
};
let kartenBib = {};         // karte-id -> { id, name, bild, verhaeltnis, breite_px }
let bearbeiteKarte = null;  // id der Karte, die gerade verschoben/skaliert wird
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
  kartenWelt: $('weltKarten'),
  rasterEl: $('raster'),
  overlay: $('overlay'),
  beiMessen: (von, nach, fertig) => messen(von, nach, fertig),
  beiPing: (x, y) => pingen(x, y),
  beiFlaechenKlick: (x, y) => flaechenKlick(x, y),
  beiKarteGeaendert: (id, werte) => {
    // Bei eingeschaltetem Raster: linke obere Ecke auf eine Rasterlinie legen
    if (stand.raster.einrasten !== false) {
      const lin = (v) => Math.round((v - FELD / 2) / FELD) * FELD + FELD / 2;
      werte = { ...werte, x: lin(werte.x), y: lin(werte.y), breite: Math.max(FELD, Math.round(werte.breite / FELD) * FELD) };
    }
    karteAendern(id, werte);
  },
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
    return { art: 'charakter', name: ch.name, symbol: ch.symbol || '', bild: ch.bild || '', farbe: ch.farbe || '', groesse: i.groesse || 1, versteckt: !!i.versteckt, entfernt: i.entfernt };
  }
  if (id.startsWith('d:')) {
    const a = anwesend[id.slice(2)];
    return { art: 'discord', name: a ? a.name : (i.name || '?'), bild: '', farbe: '', groesse: i.groesse || 1, versteckt: !!i.versteckt, entfernt: i.entfernt };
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

// ---------- Messen und Pingen ----------
// Entfernung: diagonal zählt wie gerade (größerer der beiden Abstände)
function entfernungText(von, nach) {
  const felder = Math.max(Math.abs(nach.x - von.x), Math.abs(nach.y - von.y)) / FELD;
  const m = felder * METER_PRO_FELD;
  const gerundet = stand.raster.einrasten !== false ? Math.round(m) : Math.round(m * 10) / 10;
  return String(gerundet).replace('.', ',') + ' m';
}

function meineFarbe() {
  if (istSL) return '#f0b232';
  const tid = ichId ? tokenVonDiscord(ichId) : null;
  const info = tid ? infoVon(tid) : null;
  return (info && info.farbe) || (tid ? farbeAusId(tid) : '#ffffff');
}

const MESS_ID = () => 'm-' + (ichId || 'tisch');
let messVersand = 0;
function messen(von, nach, fertig) {
  const m = { von, nach, farbe: meineFarbe(), text: entfernungText(von, nach) };
  brett.setzeMessung(MESS_ID(), m);
  const jetzt = Date.now();
  if (fertig || jetzt - messVersand > 70) { messVersand = jetzt; senden('messung', { id: MESS_ID(), m }); }
  if (fertig) {
    const id = MESS_ID();
    setTimeout(() => { brett.entferneMessung(id); senden('messungweg', { id }); }, 3000);
  }
}

function pingen(x, y) {
  const farbe = meineFarbe();
  brett.zeigePing(x, y, farbe);
  senden('ping', { x, y, farbe });
}

$('btnMessen').onclick = () => {
  const neu = brett.modus === 'messen' ? 'normal' : 'messen';
  brett.setzeModus(neu);
  $('btnMessen').classList.toggle('an', neu === 'messen');
};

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
  brett.setzeRaster(stand.raster);
  $('btnRaster').classList.toggle('an', stand.raster.an);
  $('btnEinrasten').classList.toggle('an', stand.raster.einrasten !== false);
  if ($('rasterAn')) {
    $('rasterEinrasten').checked = stand.raster.einrasten !== false;
    $('rasterAn').checked = stand.raster.an;
    $('rasterFarbe').value = stand.raster.farbe || '#ffffff';
    $('rasterDeckkraft').value = String(stand.raster.deckkraft ?? 0.12);
  }
}

function rasterSetzen(aenderung) {
  stand.raster = { ...stand.raster, ...aenderung, t: Date.now() };
  rasterAnwenden();
  senden('raster', stand.raster);
  planeSpeichern();
}

// ---------- Karten auf dem Brett ----------
function kartenZeigen() {
  const da = new Set();
  for (const [id, k] of Object.entries(stand.karten)) {
    const lib = kartenBib[k.karte];
    if (!lib || k.entfernt) continue;
    if (!k.sichtbar && (!istSL || tischModus)) continue;
    da.add(id);
    brett.setzeKarte(id, {
      bild: bildAnzeige(lib.bild), x: k.x, y: k.y, breite: k.breite,
      verhaeltnis: lib.verhaeltnis || 1, z: k.z || 0,
      halbtransparent: !k.sichtbar,
      bearbeitbar: istSL && !tischModus && bearbeiteKarte === id && !k.fixiert,
      markiert: istSL && !tischModus && bearbeiteKarte === id,
    });
  }
  for (const id of brett.kartenIds()) if (!da.has(id)) brett.entferneKarte(id);
  if (bearbeiteKarte && !da.has(bearbeiteKarte)) kartenAuswahlSchliessen();
  else if (bearbeiteKarte) kartenAuswahlFuellen();
}

// ---------- Karte direkt auf dem Brett auswählen (nur Spielleitung) ----------
function karteAnPunkt(x, y) {
  const treffer = Object.entries(stand.karten)
    .filter(([, k]) => !k.entfernt && kartenBib[k.karte])
    .filter(([, k]) => {
      const h = k.breite * (kartenBib[k.karte].verhaeltnis || 1);
      return x >= k.x && x <= k.x + k.breite && y >= k.y && y <= k.y + h;
    })
    .sort((a, b) => (b[1].z || 0) - (a[1].z || 0));
  return treffer.length ? treffer[0][0] : null;
}

function flaechenKlick(x, y) {
  if (!istSL || tischModus || brett.modus === 'messen') return;
  const id = karteAnPunkt(x, y);
  if (id) karteAuswaehlen(id);
  else kartenAuswahlSchliessen();
}

function karteAuswaehlen(id) {
  auswahlSchliessen();
  bearbeiteKarte = id;
  $('kartenAuswahl').style.display = 'block';
  kartenZeigen();
}

function kartenAuswahlSchliessen() {
  const war = bearbeiteKarte;
  bearbeiteKarte = null;
  $('kartenAuswahl').style.display = 'none';
  if (war) kartenZeigen();
}

function kartenAuswahlFuellen() {
  const k = stand.karten[bearbeiteKarte];
  const lib = k && kartenBib[k.karte];
  if (!k || !lib) return;
  $('kaName').textContent = lib.name;
  if (document.activeElement !== $('kaBreite')) $('kaBreite').value = String(Math.round((k.breite / FELD) * 100) / 100);
  $('kaSichtbar').textContent = k.sichtbar ? 'Unsichtbar machen' : 'Sichtbar machen';
  $('kaFixieren').textContent = k.fixiert ? 'Lösen' : 'Fixieren';
  $('kaHinweis').textContent = (k.sichtbar ? 'Für alle sichtbar' : 'Nur für dich sichtbar') +
    (k.fixiert ? ' · fixiert' : ' · ziehen zum Verschieben, gelbes Quadrat zum Skalieren');
}

$('kaBreite').onchange = (e) => {
  const k = stand.karten[bearbeiteKarte];
  const f = Math.max(1, Number(String(e.target.value).replace(',', '.')) || (k.breite / FELD));
  karteAendern(bearbeiteKarte, { breite: f * FELD });
};
$('kaGroesser').onclick = () => { const k = stand.karten[bearbeiteKarte]; karteAendern(bearbeiteKarte, { breite: k.breite + FELD }); };
$('kaKleiner').onclick = () => { const k = stand.karten[bearbeiteKarte]; karteAendern(bearbeiteKarte, { breite: Math.max(FELD, k.breite - FELD) }); };
$('kaSichtbar').onclick = () => { const k = stand.karten[bearbeiteKarte]; karteAendern(bearbeiteKarte, { sichtbar: !k.sichtbar }); };
$('kaFixieren').onclick = () => { const k = stand.karten[bearbeiteKarte]; karteAendern(bearbeiteKarte, { fixiert: !k.fixiert }); };
$('kaHoch').onclick = () => {
  const zs = Object.values(stand.karten).filter((x) => !x.entfernt).map((x) => x.z || 0);
  karteAendern(bearbeiteKarte, { z: Math.max(...zs) + 1 });
};
$('kaRunter').onclick = () => {
  const zs = Object.values(stand.karten).filter((x) => !x.entfernt).map((x) => x.z || 0);
  karteAendern(bearbeiteKarte, { z: Math.min(...zs) - 1 });
};
$('kaWeg').onclick = () => { const id = bearbeiteKarte; kartenAuswahlSchliessen(); karteAendern(id, { entfernt: true }); };
$('kaZu').onclick = kartenAuswahlSchliessen;

function karteAendern(id, aenderung) {
  const neu = { ...(stand.karten[id] || {}), ...aenderung, t: Date.now() };
  stand.karten[id] = neu;
  senden('karte', { id, karte: neu });
  kartenZeigen();
  planeSpeichern();
  if ($('kartenFenster').style.display === 'block') kartenPanelZeigen();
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
    stand.raster = { ...stand.raster, ...fremd.raster };
    rasterAnwenden();
  }
  for (const [id, k] of Object.entries(fremd.karten || {})) {
    if (!stand.karten[id] || k.t > stand.karten[id].t) stand.karten[id] = k;
  }
  kartenZeigen();
  allesZeigen();
  if (fremd.karten && $('kartenFenster').style.display === 'block') kartenPanelZeigen();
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
  rasterAnwenden();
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
  if (bearbeiteKarte) kartenAuswahlSchliessen();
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
  $('zeileGegner').style.display = istSL ? '' : 'none';
  $('auswahlGroesse').value = String(info.groesse || 1);
  $('btnDuplizieren').style.display = gegner ? '' : 'none';
  $('btnVerstecken').textContent = info.versteckt ? 'Aktivieren (alle sehen es)' : 'Deaktivieren (nur ich sehe es)';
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
    gegner: 'Gegner',
  }[info.art] || '';
  $('auswahlHinweis').textContent = hinweis + (info.versteckt ? ' · deaktiviert, nur für dich sichtbar' : '');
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
  const groesse = Math.min(50, Math.max(0.25, Number(String($('auswahlGroesse').value).replace(',', '.')) || 1));
  $('auswahlGroesse').value = String(groesse);
  infoSetzen(id, { groesse });
  // nach Größenwechsel neu einrasten
  const f = stand.figuren[id];
  if (f && stand.raster.einrasten !== false) {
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
        <label class="vgr" title="Größe in Feldern">Größe <input type="number" class="vgroesse" min="0.25" max="50" step="0.25"></label>
        <select class="csymbol" title="Symbol (wenn kein Bild)"></select>
        <input type="color" class="cfarbe" title="Farbe">
      </span>
      <span class="pzeile2">
        <button class="vsetzen">Aufs Brett</button>
        <button class="vversteckt" title="Deaktiviert aufs Brett, nur du siehst ihn">Deaktiviert aufs Brett</button>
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
  z.querySelector('.vgroesse').onchange = (e) => {
    const g = Math.min(50, Math.max(0.25, Number(String(e.target.value).replace(',', '.')) || 1));
    e.target.value = String(g);
    aendern({ groesse: g });
  };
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

// ---------- Karten (nur Spielleitung) ----------
async function kartenBibLaden() {
  const { data, error } = await db.from('karten').select('*').order('name');
  if (error) { fehler('Karten laden fehlgeschlagen: ' + error.message); return; }
  kartenBib = Object.fromEntries(data.map((k) => [k.id, k]));
}

// Kartenbild verkleinern (längste Seite höchstens 4096 px), als WebP unter 5 MB hochladen
async function kartenBildHochladen(datei) {
  const bmp = await createImageBitmap(datei);
  let massstab = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
  for (let versuch = 0; versuch < 6; versuch++) {
    const w = Math.round(bmp.width * massstab), h = Math.round(bmp.height * massstab);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.85));
    if (blob.size < 4.8 * 1024 * 1024) {
      const pfad = 'karten/' + crypto.randomUUID() + '.webp';
      const { error } = await db.storage.from('bilder').upload(pfad, blob, { contentType: 'image/webp' });
      if (error) throw new Error('Hochladen fehlgeschlagen: ' + error.message);
      return { url: db.storage.from('bilder').getPublicUrl(pfad).data.publicUrl, w, h };
    }
    massstab *= 0.8;
  }
  throw new Error('Das Bild ist zu groß, auch verkleinert über 5 MB.');
}

async function kartenOeffnen() {
  $('kartenFenster').style.display = 'block';
  await kartenBibLaden();
  kartenZeigen();
  kartenPanelZeigen();
}

function kartenPanelZeigen() {
  rasterAnwenden();
  // Auf dem Brett
  const brettListe = $('kartenAufBrett');
  brettListe.innerHTML = '';
  const platziert = Object.entries(stand.karten).filter(([, k]) => !k.entfernt && kartenBib[k.karte])
    .sort((a, b) => (b[1].z || 0) - (a[1].z || 0));
  if (!platziert.length) brettListe.innerHTML = '<div class="hinweis">Keine Karte auf dem Brett.</div>';
  for (const [id, k] of platziert) brettListe.appendChild(platzierteKarteZeile(id, k));
  // Bibliothek
  const bib = $('kartenBibliothek');
  bib.innerHTML = '';
  const liste = Object.values(kartenBib);
  if (!liste.length) bib.innerHTML = '<div class="hinweis">Noch keine Karten hochgeladen.</div>';
  for (const lib of liste) bib.appendChild(kartenBibZeile(lib));
}

function platzierteKarteZeile(id, k) {
  const lib = kartenBib[k.karte];
  const z = document.createElement('div');
  z.className = 'pzeile';
  const felder = Math.round((k.breite / FELD) * 100) / 100;
  z.innerHTML = `
    <img class="kvorschau" alt="">
    <span class="pdaten">
      <b>${esc(lib.name)}</b>
      <span class="pzeile2">
        <label class="vgr">Breite in Feldern <input type="number" class="kbreite" min="1" step="0.5"></label>
        <button class="kbearbeiten">${bearbeiteKarte === id ? 'Fertig' : 'Verschieben/Skalieren'}</button>
      </span>
      <span class="pzeile2">
        <button class="ksichtbar">${k.sichtbar ? 'Verstecken' : 'Für alle zeigen'}</button>
        <button class="khoch" title="Nach vorne">▲</button>
        <button class="krunter" title="Nach hinten">▼</button>
        <button class="kzeigen">Hinspringen</button>
        <button class="kweg gefahr">Vom Brett</button>
      </span>
    </span>`;
  z.querySelector('.kvorschau').src = bildAnzeige(lib.bild);
  z.querySelector('.kbreite').value = String(felder);
  z.querySelector('.kbreite').onchange = (e) => {
    const f = Math.max(1, Number(String(e.target.value).replace(',', '.')) || felder);
    karteAendern(id, { breite: f * FELD });
  };
  z.querySelector('.kbearbeiten').onclick = () => {
    if (bearbeiteKarte === id) kartenAuswahlSchliessen(); else karteAuswaehlen(id);
    kartenPanelZeigen();
  };
  z.querySelector('.ksichtbar').onclick = () => karteAendern(id, { sichtbar: !k.sichtbar });
  const zs = Object.values(stand.karten).filter((x) => !x.entfernt).map((x) => x.z || 0);
  z.querySelector('.khoch').onclick = () => karteAendern(id, { z: Math.max(...zs) + 1 });
  z.querySelector('.krunter').onclick = () => karteAendern(id, { z: Math.min(...zs) - 1 });
  z.querySelector('.kzeigen').onclick = () => {
    const h = k.breite * (lib.verhaeltnis || 1);
    brett.zeigeBereich({ cx: k.x + k.breite / 2, cy: k.y + h / 2, breite: k.breite * 1.05, hoehe: h * 1.05 });
  };
  z.querySelector('.kweg').onclick = () => {
    if (bearbeiteKarte === id) bearbeiteKarte = null;
    karteAendern(id, { entfernt: true });
  };
  return z;
}

function kartenBibZeile(lib) {
  const z = document.createElement('div');
  z.className = 'pzeile';
  z.innerHTML = `
    <img class="kvorschau" alt="">
    <span class="pdaten">
      <input type="text" class="cname" maxlength="60">
      <span class="pzeile2">
        <button class="ksetzen">Aufs Brett</button>
        <button class="ksetzenv" title="Nur du siehst sie, bis du sie zeigst">Versteckt aufs Brett</button>
        <button class="kloeschen gefahr">Löschen</button>
      </span>
    </span>`;
  z.querySelector('.kvorschau').src = bildAnzeige(lib.bild);
  z.querySelector('.cname').value = lib.name || '';
  z.querySelector('.cname').onchange = async (e) => {
    lib.name = e.target.value.trim() || 'Karte';
    const { error } = await db.from('karten').upsert({ ...lib, aktualisiert: new Date().toISOString() });
    if (error) fehler('Speichern fehlgeschlagen: ' + error.message);
    senden('kartenbib', {});
    kartenPanelZeigen();
  };
  const setzen = (sichtbar) => {
    const a = brett.ansicht();
    const breite = lib.breite_px || 1000;
    const h = breite * (lib.verhaeltnis || 1);
    const zs = Object.values(stand.karten).filter((x) => !x.entfernt).map((x) => x.z || 0);
    const id = 'k-' + crypto.randomUUID().slice(0, 8);
    karteAendern(id, {
      karte: lib.id, x: Math.round(a.cx - breite / 2), y: Math.round(a.cy - h / 2), breite,
      z: zs.length ? Math.max(...zs) + 1 : 0, sichtbar, entfernt: false,
    });
    brett.zeigeBereich({ cx: a.cx, cy: a.cy, breite: breite * 1.1, hoehe: h * 1.1 });
  };
  z.querySelector('.ksetzen').onclick = () => setzen(true);
  z.querySelector('.ksetzenv').onclick = () => setzen(false);
  z.querySelector('.kloeschen').onclick = async () => {
    if (!confirmLoeschen(lib.name)) return;
    const { error } = await db.from('karten').delete().eq('id', lib.id);
    if (error) { fehler('Löschen fehlgeschlagen: ' + error.message); return; }
    delete kartenBib[lib.id];
    senden('kartenbib', {});
    kartenZeigen();
    kartenPanelZeigen();
  };
  return z;
}

$('btnKarteHochladen').onclick = async () => {
  const datei = await dateiWaehlen();
  if (!datei) return;
  status('Lade Karte hoch …');
  try {
    const { url, w, h } = await kartenBildHochladen(datei);
    const lib = {
      id: crypto.randomUUID().slice(0, 8),
      name: datei.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Karte',
      bild: url, verhaeltnis: h / w, breite_px: w,
    };
    const { error } = await db.from('karten').upsert({ ...lib, aktualisiert: new Date().toISOString() });
    if (error) throw new Error('Speichern fehlgeschlagen: ' + error.message);
    kartenBib[lib.id] = lib;
    senden('kartenbib', {});
    kartenPanelZeigen();
    status('Karte hochgeladen.');
  } catch (e) {
    fehler(e.message || String(e));
  }
};
$('btnKarten').onclick = kartenOeffnen;
$('btnKartenZu').onclick = () => {
  $('kartenFenster').style.display = 'none';

};
$('rasterAn').onchange = (e) => rasterSetzen({ an: e.target.checked });
$('rasterEinrasten').onchange = (e) => rasterSetzen({ einrasten: e.target.checked });
$('rasterFarbe').onchange = (e) => rasterSetzen({ farbe: e.target.value });
$('rasterDeckkraft').oninput = (e) => {
  stand.raster.deckkraft = Number(e.target.value);
  brett.setzeRaster(stand.raster);
};
$('rasterDeckkraft').onchange = (e) => rasterSetzen({ deckkraft: Number(e.target.value) });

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
$('btnRaster').onclick = () => rasterSetzen({ an: !stand.raster.an });
$('btnEinrasten').onclick = () => rasterSetzen({ einrasten: stand.raster.einrasten === false });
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
    .on('broadcast', { event: 'messung' }, ({ payload: p }) => brett.setzeMessung(p.id, p.m))
    .on('broadcast', { event: 'messungweg' }, ({ payload: p }) => brett.entferneMessung(p.id))
    .on('broadcast', { event: 'ping' }, ({ payload: p }) => brett.zeigePing(p.x, p.y, p.farbe))
    .on('broadcast', { event: 'karte' }, ({ payload: p }) => {
      standUebernehmen({ karten: { [p.id]: p.karte } });
    })
    .on('broadcast', { event: 'kartenbib' }, async () => {
      await kartenBibLaden();
      kartenZeigen();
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
  await kartenBibLaden();
  await laden();
  rasterAnwenden();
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
  await kartenBibLaden();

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
