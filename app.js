import { DiscordSDK, patchUrlMappings, attemptRemap } from './discord-sdk.js?v=148';
import { createClient } from './supabase.js?v=148';
import { durchrechnen, zeichneBild, WUERFEL_ARTEN, WUERFEL_FARBEN } from './wuerfel.js?v=148';
import { erstelleBrett, FELD } from './brett.js?v=148';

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
// Meldungen oben: Status verschwindet nach ein paar Sekunden, Fehler bleiben bis zum Wegklicken
function meldung(text, istFehler) {
  const el = document.createElement('div');
  el.className = 'meldung material' + (istFehler ? ' fehler' : '');
  const t = document.createElement('span');
  t.textContent = text;
  el.appendChild(t);
  const weg = () => { el.classList.add('weg'); setTimeout(() => el.remove(), 400); };
  if (istFehler) {
    const x = document.createElement('button');
    x.textContent = '×';
    x.title = 'Schließen';
    x.onclick = weg;
    el.appendChild(x);
  } else {
    // nur die neueste Statusmeldung zeigen
    for (const alt of document.querySelectorAll('#meldungen .meldung:not(.fehler)')) alt.remove();
    setTimeout(weg, 3000);
  }
  $('meldungen').appendChild(el);
}
const status = (t) => meldung(t, false);
const fehler = (t) => meldung(t, true);
function liveAnzeige(zustand, titel) {
  $('liveDot').className = zustand;
  if (titel) $('liveDot').title = titel + ' · Version ' + new URL(import.meta.url).searchParams.get('v');
}

// ---------- Betriebsart ----------
const params = new URLSearchParams(location.search);
const inDiscord = params.has('frame_id');
const tischRaum = params.get('tisch');          // Tisch-Ansicht für den Fernseher
const tischModus = !inDiscord && !!tischRaum;
const browserModus = !inDiscord && !tischModus && (params.has('gross') || params.has('code'));   // Großansicht im Browser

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
  flaechen: {},             // flaechen-id -> { typ, x, y, winkel, a, b, kreisArt, off, farbe, von, entfernt, t }
  gelaende: {},             // "i,j" (Feld) -> { typ: 'feuer'|'wasser'|'eis'|'geroell'|null, t }
  zeichnungen: {},          // strich-id -> { pts: [[x, y], ...], farbe, breite, von, entfernt, t }
  spiel: null,              // 42/18 am gemeinsamen Tisch: { zug: { von, name, kept, wurf, wahl, phase }, punkte: { name: [..] }, t }
  markt: null,              // offener Markt für alle: { offen, laden, laeden: { id: { name, bild, waren: [...] } }, t }  (nur ausliegende Waren, Preise nur wenn freigegeben)
  texte: {},                // text-id -> { x, y, breite, text, sichtbar, entfernt, t }   Pergament-Notizen auf dem Brett
  wuerfe: {},               // wurf-id -> offener Wurf für den Verlauf (die letzten 80)
  kampf: null,              // Zugreihenfolge aus dem Kampftracker { queue: [{ name, type, label, n }], turnCount, t }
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
let sitzung = null;   // signierter Ausweis aus der Edge Function
let phase = 'Beginn';
let ausgewaehlt = null;

const brett = erstelleBrett({
  flaeche: $('flaeche'),
  welt: $('welt'),
  kartenWelt: $('weltKarten'),
  rasterEl: $('raster'),
  overlay: $('overlay'),
  dekoWelt: $('weltDeko'),
  beiPinsel: (p, phase) => pinselZug(p, phase),
  beiMessen: (von, nach, fertig) => messen(von, nach, fertig),
  beiFlaeche: (von, nach, fertig) => flaecheZiehen(von, nach, fertig),
  beiPing: (x, y) => pingen(x, y),
  beiFlaechenKlick: (x, y) => flaechenKlick(x, y),
  greifen: (x, y) => {
    if (tischModus || brett.modus !== 'normal') return null;
    // Drehgriff der ausgewählten Fläche
    const sel = flAusgewaehlt && stand.flaechen[flAusgewaehlt];
    if (sel && sel.typ !== 'kreis') {
      const g = flaecheGeometrie(sel, true).griff;
      const a = brett.ansicht();
      const zoom = $('flaeche').clientWidth / a.breite;
      if (g && Math.hypot(g.x - x, g.y - y) * zoom < 16) { greifStart = { x, y }; return 'dreh:' + flAusgewaehlt; }
    }
    const fid = flaecheAnPunkt(x, y);
    if (fid && darfFlaeche(stand.flaechen[fid])) { greifStart = { x, y }; return fid; }
    return null;
  },
  beiGreifenZiehen: (id, dx, dy, fertig) => flaecheVerschieben(id, dx, dy, fertig),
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
    merke('figuren', id);
    const t = Date.now();
    stand.figuren[id] = { x, y, t };
    senden('gesetzt', { id, x, y, t });
    planeSpeichern(true);   // auch vom Fernseher aus speichern
    flankenZeigen();
  },
  beiFigurKlick: (id, art) => {
    if (!istSL || tischModus) return;
    if (art && art.strg) { gruppeUmschalten(id); return; }
    if (gruppe.size && !gruppe.has(id)) gruppeLeeren();
    zumKampfEintrag(id);
  },
  beiRahmen: (ids) => { if (istSL && !tischModus) gruppeDazu(ids); },
  beiFigurDoppelklick: (id) => { if (!tischModus) auswahlOeffnen(id); },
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

// Fertige Token-Bilder (bilder/tokens) und Zustände (bilder/zustaende) liegen im Repo
const SAMMLUNG_PFAD = 'bilder/tokens/';
const ZUSTAENDE = [
  ['eingefroren', 'Eingefroren'], ['brennend', 'Brennend'], ['schlafend', 'Schlafend'], ['vergiftet', 'Vergiftet'],
  ['nass', 'Nass'], ['blutend', 'Blutend'], ['liegend', 'Liegend'], ['betaeubt', 'Betäubt'],
  ['gelaehmt', 'Gelähmt'], ['verflucht', 'Verflucht'], ['geblendet', 'Geblendet'], ['veraengstigt', 'Verängstigt'],
  ['unsichtbar', 'Unsichtbar'], ['bezaubert', 'Bezaubert'], ['erschoepft', 'Erschöpft'], ['gestaerkt', 'Gestärkt'],
];
const zustandName = (z) => (ZUSTAENDE.find(([k]) => k === z) || [z, z])[1];
const ausSammlung = (bild) => String(bild || '').startsWith(SAMMLUNG_PFAD);

// Auswahlfenster für die Sammlung; liefert { bild, name } oder null
let sammlungListe = null;
async function sammlungWaehlen() {
  if (!sammlungListe) {
    try { sammlungListe = await (await fetch(SAMMLUNG_PFAD + 'liste.json?v=' + VERSION)).json(); }
    catch (e) { fehler('Sammlung laden fehlgeschlagen.'); return null; }
  }
  return new Promise((fertig) => {
    const raster = $('sammlungRaster');
    raster.innerHTML = '';
    const zu = (wert) => { $('sammlung').classList.remove('offen'); $('sammlungZu').onclick = null; fertig(wert); };
    for (const t of sammlungListe) {
      const b = document.createElement('button');
      b.innerHTML = `<img src="${SAMMLUNG_PFAD}${t.id}.webp" alt="">${esc(t.name)}`;
      b.onclick = () => zu({ bild: SAMMLUNG_PFAD + t.id + '.webp', name: t.name });
      raster.appendChild(b);
    }
    $('sammlungZu').onclick = () => zu(null);
    $('sammlungHinweis').textContent = '';
    $('sammlung').classList.remove('palette');
    $('sammlung').classList.add('offen');
  });
}

// Zustands-Knöpfe: ids = betroffene Tokens; an = alle haben ihn, teils = nur einige
// Wer ist im Tracker gerade dran, wie oft war jemand schon dran (wie im Tracker berechnet)
function zugZahl(c) {
  if (typeof c.turns === 'number') return c.turns;
  if (!c.baseInit) return 0;
  return Math.max(0, Math.round(c.currentInit / c.baseInit) - 1);
}
function kampfAktiv() {
  return [...kampfTeilnehmer].sort((a, b) => a.currentInit - b.currentInit).find((c) => !c.dead) || null;
}
// Restdauer eines Zustands in Runden der Figur, die ihn ausgelöst hat (null = unbegrenzt)
function zustandRest(d) {
  if (!d) return null;
  const q = kampfTeilnehmer.find((c) => c.id === d.quelle);
  if (!q) return d.dauer;
  // so oft kommt die auslösende Figur noch dran, bis der Zustand endet
  const aktiv = kampfAktiv();
  return Math.max(0, d.start + d.dauer - zugZahl(q) + (aktiv && aktiv.id === q.id ? 0 : 1));
}

function zustandsKnoepfeZeigen(wrap, textEl, ids, rundenEl) {
  const listen = ids.map((id) => (stand.infos[id] || {}).zustaende || []);
  wrap.innerHTML = '';
  for (const [k, name] of ZUSTAENDE) {
    const anzahl = listen.filter((l) => l.includes(k)).length;
    const b = document.createElement('button');
    b.title = name;
    b.className = anzahl && anzahl === ids.length ? 'an' : anzahl ? 'teils' : '';
    b.innerHTML = `<img src="bilder/zustand/${k}.webp" alt="${esc(name)}">`;
    b.onclick = () => {
      const setzen = anzahl !== ids.length;   // nicht alle haben ihn → allen geben, sonst allen nehmen
      // Dauer: zählt in Runden der Figur, die gerade am Zug ist (sie hat den Zustand ausgelöst)
      const runden = parseInt(rundenEl && rundenEl.value, 10);
      const aktiv = kampfAktiv();
      const dauer = setzen && runden > 0 && aktiv ? { quelle: aktiv.id, start: zugZahl(aktiv), dauer: runden } : null;
      if (setzen && runden > 0 && !aktiv) status('Kein laufender Kampf – Zustand gilt ohne Rundenende.');
      for (const id of ids) {
        const i = stand.infos[id] || {};
        const alt = i.zustaende || [];
        const neu = setzen ? (alt.includes(k) ? alt : [...alt, k]) : alt.filter((z) => z !== k);
        const dauern = { ...(i.zustandDauer || {}) };
        if (dauer) dauern[k] = dauer; else delete dauern[k];
        infoSetzen(id, { zustaende: neu, zustandDauer: dauern });
      }
    };
    wrap.appendChild(b);
  }
  const aktiv = ZUSTAENDE.filter(([k]) => listen.some((l) => l.includes(k))).map(([k, n]) => {
    const reste = ids.map((id) => zustandRest(((stand.infos[id] || {}).zustandDauer || {})[k])).filter((r) => r !== null);
    return reste.length ? `${n} (noch ${Math.max(...reste)} ${Math.max(...reste) === 1 ? 'Runde' : 'Runden'})` : n;
  });
  textEl.textContent = aktiv.length ? 'Zustand: ' + aktiv.join(', ') : 'Kein Zustand';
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
  if (id.startsWith('b-')) return stand.infos[id] ? { ...stand.infos[id], art: 'beute', farbe: '#6b5233' } : null;   // Beute-Beutel
  if (id.startsWith('g-')) {
    if (!stand.infos[id]) return null;
    const v = vorlagen[i.vorlage] || {};
    return {
      art: 'gegner',
      name: i.name || ((v.name || 'Gegner') + (i.nr ? ' ' + i.nr : '')),
      // tot: Bild wird durch die Leiche ersetzt, Name bleibt
      symbol: i.tot ? '' : (i.seite === 'verbuendet' && (i.symbol || '💀') === '💀' && !i.bild && !v.bild && !v.symbol ? '🛡️' : (i.symbol || v.symbol || (v.id || i.bild ? '' : '💀'))),
      bild: i.tot ? TOT_BILD : (i.bild || v.bild || ''),
      farbe: i.tot ? 'transparent' : (v.farbe || farbeAusId('v' + (i.vorlage || i.name || ''))),
      groesse: i.groesse || v.groesse || 1,
      versteckt: !!i.versteckt, entfernt: i.entfernt, tot: !!i.tot,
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

// ---------- Rückgängig (Strg+Z) und Wiederholen (Strg+Y / Strg+Umschalt+Z) ----------
// Vor jeder eigenen Änderung wird der alte Zustand gemerkt. Änderungen aus demselben
// Arbeitsschritt (z. B. Gegner setzen = Position + Aussehen) landen in einer Gruppe.
const verlauf = [];
let wiederholen = [];
let offeneGruppe = null;
let ohneVerlauf = false;
let gruppeFest = false;     // während eines Pinselstrichs bleibt die Gruppe offen
const kopie = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));

function merke(bereich, id) {
  if (ohneVerlauf || tischModus) return;
  if (!offeneGruppe) {
    offeneGruppe = [];
    verlauf.push(offeneGruppe);
    if (verlauf.length > 200) verlauf.shift();
    wiederholen = [];
    setTimeout(() => { if (!gruppeFest) offeneGruppe = null; }, 0);
  }
  if (offeneGruppe.some((e) => e.bereich === bereich && e.id === id)) return;
  const wert = bereich === 'raster' ? stand.raster : stand[bereich][id];
  offeneGruppe.push({ bereich, id, vorher: kopie(wert) });
}

function zustandSetzen(bereich, id, wert) {
  const t = Date.now();
  if (bereich === 'raster') {
    stand.raster = { ...wert, t };
    senden('raster', stand.raster);
    rasterAnwenden();
    return;
  }
  const neu = wert ? { ...wert, t } : (bereich === 'figuren' ? null : { ...(stand[bereich][id] || {}), entfernt: true, t });
  if (!neu) return;
  stand[bereich][id] = neu;
  if (bereich === 'figuren') senden('gesetzt', { id, ...neu });
  if (bereich === 'infos') senden('info', { id, info: neu });
  if (bereich === 'karten') senden('karte', { id, karte: neu });
  if (bereich === 'flaechen') senden('flaeche', { id, f: neu });
  if (bereich === 'gelaende' || bereich === 'zeichnungen' || bereich === 'texte') stapelSenden(bereich, id, neu);
}

// Viele kleine Änderungen (Gelände, Striche) gesammelt verschicken
let stapel = null;
function stapelSenden(bereich, id, wert) {
  if (!stapel) {
    stapel = {};
    setTimeout(() => { const s = stapel; stapel = null; senden('stand', s); }, 80);
  }
  (stapel[bereich] = stapel[bereich] || {})[id] = wert;
}

function gruppeAnwenden(gruppe, gegenstapel) {
  const gegen = [];
  ohneVerlauf = true;
  for (const e of [...gruppe].reverse()) {
    const jetzt = e.bereich === 'raster' ? stand.raster : stand[e.bereich][e.id];
    gegen.push({ bereich: e.bereich, id: e.id, vorher: kopie(jetzt) });
    zustandSetzen(e.bereich, e.id, e.vorher);
  }
  ohneVerlauf = false;
  gegenstapel.push(gegen);
  allesZeigen();
  kartenZeigen();
  flaechenZeigen();
  gelaendeZeigen();
  zeichnungenZeigen();
  texteZeigen();
  kartenPanelZeigen();
  if (ausgewaehlt) auswahlFuellen();
  planeSpeichern();
}

function rueckgaengig() {
  const g = verlauf.pop();
  if (!g) { status('Nichts zum Rückgängigmachen.'); return; }
  gruppeAnwenden(g, wiederholen);
}
function wiederherstellen() {
  const g = wiederholen.pop();
  if (!g) return;
  const rest = wiederholen;
  gruppeAnwenden(g, verlauf);
  wiederholen = rest;
}

// Tastatur: Strg/Cmd+Z, Strg+Y, Entf/Rücktaste, Esc
document.addEventListener('keydown', (e) => {
  const tippt = e.target.closest && e.target.closest('input, textarea, select');
  if (tippt || tischModus) return;
  const strg = e.ctrlKey || e.metaKey;
  if (strg && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); rueckgaengig(); return; }
  if (strg && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); wiederherstellen(); return; }
  if (strg && e.key.toLowerCase() === 'a' && istSL) { e.preventDefault(); gruppeDazu([...sichtbareIds()].filter((id) => stand.figuren[id])); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (gruppe.size && istSL) { e.preventDefault(); $('grEntfernen').click(); return; }
    if (flAusgewaehlt) { e.preventDefault(); $('flaWeg').click(); return; }
    if (ausgewaehlt && istSL) { e.preventDefault(); $('btnEntfernen').click(); return; }
    if (bearbeiteKarte && istSL) { e.preventDefault(); $('kaWeg').click(); return; }
  }
  if (e.key === 'Escape') {
    aufklappZu();
    $('wuerfelMenue').classList.remove('offen'); $('btnWuerfel').classList.remove('an');
    menueUmschalten(false);
    gruppeLeeren();
    if (brett.modus !== 'normal') werkzeug('normal');
    auswahlSchliessen();
    if (flAusgewaehlt) flAuswahlSchliessen();
    if (bearbeiteKarte) kartenAuswahlSchliessen();
  }
});

// ---------- Messen und Pingen ----------
// Entfernung: diagonal zählt wie gerade (größerer der beiden Abstände)
function entfernungText(von, nach) {
  const felder = Math.max(Math.abs(nach.x - von.x), Math.abs(nach.y - von.y)) / FELD;
  const m = felder * METER_PRO_FELD;
  const gerundet = stand.raster.einrasten !== false ? Math.round(m) : Math.round(m * 10) / 10;
  return String(gerundet).replace('.', ',') + ' m';
}

function meineFarbe() {
  if (istSL) return '#d0ab72';
  const tid = ichId ? tokenVonDiscord(ichId) : null;
  const info = tid ? infoVon(tid) : null;
  return (info && info.farbe) || (tid ? farbeAusId(tid) : '#ffffff');
}

const MESS_ID = () => 'm-' + (ichId || 'tisch');
let messVersand = 0;
function messen(von, nach, fertig) {
  if (![von.x, von.y, nach.x, nach.y].every(Number.isFinite)) return;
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

function werkzeug(m) {
  brett.setzeModus(m);
  $('btnMessen').classList.toggle('an', m === 'messen');
  $('btnFlaeche').classList.toggle('an', m === 'flaeche');
  $('btnGelaende').classList.toggle('an', m === 'gelaende');
  $('btnZeichnen').classList.toggle('an', m === 'zeichnen');
  $('btnBewegen').classList.toggle('an', m === 'normal');
  $('flaechenMenue').classList.toggle('offen', m === 'flaeche');
  $('gelaendeMenue').classList.toggle('offen', m === 'gelaende');
  $('zeichnenMenue').classList.toggle('offen', m === 'zeichnen');
  if (m !== 'normal') $('wuerfelMenue').classList.remove('offen');
}
for (const b of document.querySelectorAll('.werkzeugmenue .fertig')) b.onclick = () => werkzeug('normal');
$('btnGelaende').onclick = () => werkzeug(brett.modus === 'gelaende' ? 'normal' : 'gelaende');
$('btnZeichnen').onclick = () => werkzeug(brett.modus === 'zeichnen' ? 'normal' : 'zeichnen');
$('btnMessen').onclick = () => werkzeug('messen');
$('btnBewegen').onclick = () => werkzeug('normal');
$('btnFlaeche').onclick = () => werkzeug(brett.modus === 'flaeche' ? 'normal' : 'flaeche');

// ---------- Fenster schließen, wenn man daneben auf das Brett klickt ----------
// (Capture: läuft vor dem Brett. Was im Fenster selbst passiert, ist nicht auf #flaeche.)
$('flaeche').addEventListener('pointerdown', (e) => {
  if (e.button === 2 || tischModus) return;
  const tok = e.target.closest && e.target.closest('.figur');
  const w = brett.zuWelt(e.clientX, e.clientY);
  if (ausgewaehlt && !(tok && tok.dataset.id === ausgewaehlt)) auswahlSchliessen();
  if (flAusgewaehlt && brett.modus === 'normal') {
    const f = stand.flaechen[flAusgewaehlt];
    const g = f && f.typ !== 'kreis' ? flaecheGeometrie(f, true).griff : null;
    const amGriff = g && Math.hypot(g.x - w.x, g.y - w.y) * brett.zoom < 16;
    if (!amGriff && (tok || !f || !flaecheGeometrie(f).drin(w.x, w.y))) flAuswahlSchliessen();
  }
  if (bearbeiteKarte && (tok || karteAnPunkt(w.x, w.y) !== bearbeiteKarte) && !e.target.closest('.karte.bearbeiten')) kartenAuswahlSchliessen();
}, true);

// ---------- Zauberfläche aus der App ----------
// Wählt ein Spieler in der App einen Zauber mit Fläche aus, erscheint sie an seiner Figur.
// Jedes offene Fenster rechnet dasselbe aus (gleiche IDs), deshalb wird nichts doppelt angelegt.
function zauberFarbe(name) {
  const n = String(name || '').toLowerCase();
  if (/feuer|flamm|magma|lodern|brand/.test(n)) return '#e8743b';
  if (/eis|frost|hagel|kälte|gefror/.test(n)) return '#8fd0f0';
  if (/wasser|geysir|flut|mahlstrom|welle/.test(n)) return '#4f8fe0';
  if (/blitz|donner|sturm|schock/.test(n)) return '#e8d24f';
  if (/licht|heil|segen|göttlich/.test(n)) return '#f2e6a6';
  return '#b07fe0';
}
function zauberFlaeche(p) {
  if (!p.von) return;
  const praefix = 'zf-' + p.von + '-v';
  const vorschau = Object.keys(stand.flaechen).filter((id) => id.startsWith(praefix) && !stand.flaechen[id].entfernt);
  const t = Date.now();
  if (p.zustand === 'auswahl') {
    const fig = stand.figuren[p.id];
    if (!fig) return;
    const groesse = (brett.figur(p.id) || {}).groesse || 1;
    const formen = Array.isArray(p.formen) ? p.formen : [];
    formen.forEach((form, n) => {
      const id = praefix + n;
      const alt = stand.flaechen[id];
      // schon verschoben/gedreht und derselbe Zauber: Lage behalten, nur Größe anpassen
      const lage = alt && !alt.entfernt && alt.zauber === p.name
        ? { x: alt.x, y: alt.y, winkel: alt.winkel || 0 }
        : { x: fig.x, y: fig.y, winkel: 0 };
      stand.flaechen[id] = {
        ...form, ...lage, off: form.typ !== 'kreis' ? (groesse * FELD) / 2 : 0,
        farbe: zauberFarbe(p.name), von: p.von, zauber: p.name, entfernt: false, t,
      };
    });
    for (const id of vorschau) if (Number(id.slice(praefix.length)) >= formen.length) stand.flaechen[id] = { ...stand.flaechen[id], entfernt: true, t };
  } else {
    for (const id of vorschau) {
      if (p.zustand === 'gewirkt') {
        // bleibt liegen, bekommt eine feste ID – der nächste Zauber fängt neu an
        const neu = 'zf-' + p.von + '-' + (p.nr || t) + '-' + id.slice(praefix.length);
        const alt = stand.flaechen[id];
        // Wirkungsdauer: zählt in Runden des Zaubernden (wie bei Zuständen)
        // (alle Fenster schreiben dasselbe; die Spielleitung hängt danach den Kampf-Eintrag an)
        const dauer = alt.runden > 0 ? { dauer: alt.runden, caster: p.id } : null;
        stand.flaechen[neu] = { ...alt, dauer, t };
        if (flAusgewaehlt === id) flAusgewaehlt = neu;
      }
      stand.flaechen[id] = { ...stand.flaechen[id], entfernt: true, t };
    }
  }
  flaechenDauerAnbinden();
  if (flAusgewaehlt && stand.flaechen[flAusgewaehlt]?.entfernt) flAuswahlSchliessen();
  else if (flAusgewaehlt) flAuswahlFuellen();
  flaechenZeigen();
  planeSpeichern(true);
}

// ---------- Würfelbecher ----------
// Würfe aus dem VTT und offene Würfe aus der App rollen hier über das Brett – mit der Physik aus der App.
// Das Ergebnis würfelt der Werfende; jedes Fenster spielt den Wurf selbst ab und landet auf denselben Zahlen.
const becher = { wuerfel: [], mod: 0, verdeckt: false };
try { Object.assign(becher, JSON.parse(localStorage.getItem('vtt-becher') || '{}')); } catch (e) { /* egal */ }
function becherMerken() { try { localStorage.setItem('vtt-becher', JSON.stringify(becher)); } catch (e) { /* egal */ } }
$('wbArten').innerHTML = WUERFEL_ARTEN.map((s) => `<button class="knopf" data-w="${s}" title="W${s} in den Becher (Rechtsklick: herausnehmen)" style="color:${WUERFEL_FARBEN[s][0]}">W${s}<b></b></button>`).join('');
function becherZeigen() {
  for (const b of document.querySelectorAll('#wbArten [data-w]')) {
    const n = becher.wuerfel.filter((x) => x === +b.dataset.w).length;
    b.querySelector('b').textContent = n ? String(n) : '';
  }
  const gruppen = WUERFEL_ARTEN.map((s) => [s, becher.wuerfel.filter((x) => x === s).length]).filter(([, n]) => n);
  $('wbBecher').textContent = gruppen.length ? gruppen.map(([s, n]) => n + 'W' + s).join(' + ') : 'leer';
  $('wbMod').textContent = becher.mod > 0 ? '+' + becher.mod : becher.mod < 0 ? '−' + Math.abs(becher.mod) : '±0';
  for (const b of document.querySelectorAll('#wbSicht [data-sicht]')) b.classList.toggle('an', (b.dataset.sicht === 'verdeckt') === !!becher.verdeckt);
  $('wbWerfen').disabled = !becher.wuerfel.length;
}
$('wbArten').addEventListener('click', (e) => {
  const b = e.target.closest('[data-w]'); if (!b) return;
  if (becher.wuerfel.length < 20) becher.wuerfel.push(+b.dataset.w);
  becher.wuerfel.sort((a, c) => a - c); becherMerken(); becherZeigen();
});
$('wbArten').addEventListener('contextmenu', (e) => {
  const b = e.target.closest('[data-w]'); if (!b) return;
  e.preventDefault();
  const i = becher.wuerfel.indexOf(+b.dataset.w); if (i >= 0) becher.wuerfel.splice(i, 1);
  becherMerken(); becherZeigen();
});
$('wbBecher').onclick = () => { becher.wuerfel.pop(); becherMerken(); becherZeigen(); };
$('wbModMinus').onclick = () => { becher.mod--; becherMerken(); becherZeigen(); };
$('wbModPlus').onclick = () => { becher.mod++; becherMerken(); becherZeigen(); };
for (const b of document.querySelectorAll('#wbSicht [data-sicht]')) b.onclick = () => { becher.verdeckt = b.dataset.sicht === 'verdeckt'; becherMerken(); becherZeigen(); };
$('wbLeeren').onclick = () => { becher.wuerfel = []; becher.mod = 0; becherMerken(); becherZeigen(); };
$('wbZu').onclick = () => $('wuerfelMenue').classList.remove('offen');
$('btnWuerfel').onclick = () => {
  const auf = !$('wuerfelMenue').classList.contains('offen');
  if (auf) werkzeug('normal');
  $('wuerfelMenue').classList.toggle('offen', auf);
  $('btnWuerfel').classList.toggle('an', auf);
};
$('wbWerfen').onclick = () => {
  if (!becher.wuerfel.length) return;
  const name = istSL ? 'Spielleitung' : ((charakterVonDiscord(ichId) || {}).name || (anwesend[ichId] || {}).name || 'Spieler');
  const p = {
    id: istSL ? null : (ichId ? tokenVonDiscord(ichId) : null),
    von: ichId || 'tisch', name, titel: '', verdeckt: !!becher.verdeckt, mod: becher.mod,
    wuerfel: becher.wuerfel.map((s) => ({ s, v: 1 + Math.floor(Math.random() * s) })), t: Date.now(),
  };
  wurfZeigen(p);
  senden('wurf3d', p);
};
becherZeigen();

// Summe und Rechnung eines Wurfs
function wurfRechnung(p) {
  const werte = p.wuerfel.map((w) => (w.neg ? -1 : 1) * w.v);
  const mod = +p.mod || 0;
  const summe = Number.isFinite(+p.summe) && p.summe !== null && p.summe !== '' ? +p.summe : werte.reduce((a, b) => a + b, 0) + mod;
  const rechnung = (werte.length > 1 || mod ? werte.join(' + ').replace(/\+ -/g, '− ') + (mod ? (mod > 0 ? ' + ' : ' − ') + Math.abs(mod) : '') + ' = ' : '') + summe;
  return { summe, rechnung };
}

// ---------- Würfel-Verlauf, nach Spielern sortiert ----------
// Offene Würfe stehen im Raum (alle sehen sie, auch nach dem Neuladen).
// Verdeckte Würfe merkt sich nur dieses Fenster – bei der Spielleitung und beim Werfenden.
let eigeneWuerfe = {};
const verlaufSchluessel = () => 'vtt-verlauf-' + raumId;
function eigeneLaden() { try { eigeneWuerfe = JSON.parse(localStorage.getItem(verlaufSchluessel()) || '{}'); } catch (e) { eigeneWuerfe = {}; } }
function wurfMerken(p) {
  if (!p.t) return;
  const id = (p.von || 'x') + '-' + p.t;
  const { summe, rechnung } = wurfRechnung(p);
  const eintrag = { name: p.name || 'Unbekannt', titel: p.titel || '', t: p.t, rechnung, summe, krit: !!p.krit, verdeckt: !!p.verdeckt,
    formel: WUERFEL_ARTEN.map((s) => [s, p.wuerfel.filter((w) => w.s === s).length]).filter(([, n]) => n).map(([s, n]) => n + 'W' + s).join('+') };
  if (p.verdeckt) {
    eigeneWuerfe[id] = eintrag;
    const ids = Object.keys(eigeneWuerfe).sort((a, b) => eigeneWuerfe[b].t - eigeneWuerfe[a].t);
    for (const alt of ids.slice(40)) delete eigeneWuerfe[alt];
    try { localStorage.setItem(verlaufSchluessel(), JSON.stringify(eigeneWuerfe)); } catch (e) { /* egal */ }
  } else if (!stand.wuerfe[id]) {
    stand.wuerfe[id] = eintrag;
    const ids = Object.keys(stand.wuerfe).sort((a, b) => stand.wuerfe[b].t - stand.wuerfe[a].t);
    for (const alt of ids.slice(80)) delete stand.wuerfe[alt];
    planeSpeichern(true);
  }
  verlaufZeigen();
}
function verlaufZeigen() {
  const el = $('wurfVerlaufListe');
  if (!el || !$('wurfVerlauf').classList.contains('offen')) return;
  const alle = { ...stand.wuerfe, ...eigeneWuerfe };
  const nachName = {};
  for (const w of Object.values(alle)) (nachName[w.name] = nachName[w.name] || []).push(w);
  const namen = Object.keys(nachName).sort((a, b) => a.localeCompare(b, 'de'));
  const zeit = (t) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  el.innerHTML = namen.length ? namen.map((n) => {
    const liste = nachName[n].sort((a, b) => b.t - a.t).slice(0, 12);
    return `<div class="vl-spieler"><b>${esc(n)}</b><span>${nachName[n].length}</span></div>` + liste.map((w) =>
      `<div class="vl-wurf${w.krit ? ' krit' : ''}"><span class="vl-zeit">${zeit(w.t)}</span><span class="vl-was">${esc(w.titel || w.formel)}${w.verdeckt ? ' · verdeckt' : ''}</span><span class="vl-erg">${esc(w.rechnung)}</span></div>`).join('');
  }).join('') : '<div class="hinweis">Noch keine Würfe.</div>';
}
$('wbVerlauf').onclick = () => { const auf = !$('wurfVerlauf').classList.contains('offen'); $('wurfVerlauf').classList.toggle('offen', auf); $('wbVerlauf').classList.toggle('an', auf); verlaufZeigen(); };
$('wvZu').onclick = () => { $('wurfVerlauf').classList.remove('offen'); $('wbVerlauf').classList.remove('an'); };

// ---------- Beute: Items an Spieler geben oder aufs Brett legen ----------
// Items reisen als Item-Code der Charakterbogen-App („AB1:…“ aus der Item-Schmiede oder „AB0:…“, hier gebaut).
const ITEM_ARTEN = [['waffe', 'Waffe'], ['ruestung', 'Rüstung'], ['trank', 'Trank'], ['rolle', 'Spruchrolle'], ['munition', 'Munition'], ['schmuck', 'Schmuck'],
  ['kleidung', 'Kleidung'], ['essen', 'Proviant'], ['werkzeug', 'Werkzeug'], ['quest', 'Questgegenstand'], ['sonst', 'Sonstiges']];
$('btArt').innerHTML = ITEM_ARTEN.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
$('btArt').value = 'sonst';
function b64Utf8(text) { const u = new TextEncoder().encode(text); let s = ''; u.forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/=+$/, ''); }
// Code + kurzer Titel aus dem Formular (oder dem eingefügten Code)
function beuteAusFormular() {
  const m = String($('btCode').value).match(/AB[01]:[A-Za-z0-9+/]+/);
  if (m) {
    let titel = 'Item';
    try { if (m[0].startsWith('AB0:')) { const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[0].slice(4)), (c) => c.charCodeAt(0)))); titel = o.t || (o.i || []).map((x) => x.n).join(', ') || titel; } }
    catch (e) { /* Titel bleibt allgemein */ }
    const zeile = String($('btCode').value).split('\n')[0].replace(/^🎴\s*/, '').trim();
    return { code: m[0], titel: m[0].startsWith('AB1:') && zeile && !zeile.startsWith('AB') ? zeile.slice(0, 60) : titel };
  }
  const name = $('btName').value.trim();
  if (!name) { status('Code einfügen oder einen Namen eintragen.'); return null; }
  const it = { n: name, k: $('btArt').value };
  const q = Math.max(1, parseInt($('btAnzahl').value, 10) || 1); if (q !== 1) it.q = q;
  if ($('btEffekt').value.trim()) it.fx = $('btEffekt').value.trim();
  if ($('btText').value.trim()) it.d = $('btText').value.trim();
  return { code: 'AB0:' + b64Utf8(JSON.stringify({ v: 1, i: [it] })), titel: (q > 1 ? q + ' × ' : '') + name };
}
function beuteFormularLeeren() { $('btArt').value = 'sonst'; $('btCode').value = ''; $('btName').value = ''; $('btAnzahl').value = 1; $('btEffekt').value = ''; $('btText').value = ''; }
function beuteSpielerFuellen() {
  const spieler = Object.keys(stand.figuren).filter((id) => id.startsWith('c:') && !(stand.infos[id] || {}).entfernt)
    .map((id) => charaktere[id.slice(2)]).filter((c) => c && c.discord_id);
  $('btAn').innerHTML = spieler.length ? spieler.map((c) => `<option value="${esc(c.discord_id)}">an ${esc(c.name)}</option>`).join('') : '<option value="">Kein Spieler auf dem Brett</option>';
}
function beuteListeZeigen() {
  if (!$('beutePanel').classList.contains('offen')) return;
  const orte = Object.entries(stand.infos).filter(([id, i]) => i && !i.entfernt && Array.isArray(i.beute) && i.beute.length && stand.figuren[id]);
  $('btListe').innerHTML = orte.length ? '<div class="ueberschrift">Auf dem Brett</div>' + orte.map(([id, i]) =>
    `<div class="bt-ort"><b>${esc(i.name || 'Beute')}</b>${i.beute.map((b, n) => `<div class="bt-ding"><span>${esc(b.titel || 'Item')}</span><button data-fid="${esc(id)}" data-n="${n}" title="Wegnehmen">×</button></div>`).join('')}</div>`).join('') : '';
}
$('btListe').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fid]'); if (!b) return;
  const i = stand.infos[b.dataset.fid]; if (!i) return;
  const rest = i.beute.filter((_, n) => n !== +b.dataset.n);
  infoSetzen(b.dataset.fid, rest.length ? { beute: rest } : { beute: [], entfernt: true });
  beuteListeZeigen();
});
$('btnBeute').onclick = () => {
  const auf = !$('beutePanel').classList.contains('offen');
  $('beutePanel').classList.toggle('offen', auf); $('btnBeute').classList.toggle('an', auf);
  if (auf) { beuteSpielerFuellen(); beuteListeZeigen(); }
};
$('btZu').onclick = () => { $('beutePanel').classList.remove('offen'); $('btnBeute').classList.remove('an'); };
$('btGeben').onclick = async () => {
  const b = beuteAusFormular(); if (!b) return;
  const an = $('btAn').value; if (!an) return;
  const name = $('btAn').selectedOptions[0].textContent.replace(/^an /, '');
  const r = await vtt('postSenden', { an, code: b.code, titel: b.titel, vonName: 'Spielleitung' });
  if (r && r.ok) { status(b.titel + ' an ' + name + ' geschickt. Er nimmt es in der App an.'); beuteFormularLeeren(); }
  else status('Konnte nicht geschickt werden' + (r && r.error ? ': ' + (r.error.message || r.error) : '') + '.');
};
$('btBrett').onclick = () => {
  const b = beuteAusFormular(); if (!b) return;
  // liegt schon ein Beutel mitten im Bild? Dann dazulegen, sonst einen neuen hinlegen
  const a = brett.ansicht();
  const naheId = Object.keys(stand.infos).find((id) => { const i = stand.infos[id], f = stand.figuren[id]; return i && !i.entfernt && Array.isArray(i.beute) && f && Math.hypot(f.x - a.cx, f.y - a.cy) < FELD; });
  if (naheId) infoSetzen(naheId, { beute: [...stand.infos[naheId].beute, b] });
  else {
    const id = 'b-' + crypto.randomUUID().slice(0, 8), pos = freiNahe(a.cx, a.cy, 1);
    merke('figuren', id);
    stand.figuren[id] = { x: pos.x, y: pos.y, t: Date.now() };
    senden('gesetzt', { id, ...stand.figuren[id] });
    infoSetzen(id, { art: 'beute', name: 'Beute', symbol: '💰', bild: '', versteckt: false, groesse: 1, entfernt: false, beute: [b] });
  }
  status(b.titel + ' liegt auf dem Brett.');
  beuteFormularLeeren(); beuteListeZeigen();
};

// ---------- Spielleitungs-Ansicht (Item-Schmiede, später Szenen und Notizen) ----------
// Die Schmiede (sl/schmiede.html, kopiert aus dem App-Repo) speichert ihre Sammlung im localStorage dieser Seite.
// Das VTT hält sie mit Supabase (kv „sl:schmiede“) gleich: beim Öffnen holen, bei jeder Änderung zurückschreiben.
const SCHMIEDE_KEY = 'aborea-schmiede-v1', SCHMIEDE_KV = 'sl:schmiede';
let schmiedeGeladen = false, schmiedeT = 0, schmiedeLetzt = null;
async function schmiedeVorbereiten() {
  if (schmiedeGeladen) return;
  $('slInfo').textContent = 'Sammlung wird geladen …';
  const { data, error } = await db.from('kv').select('wert').eq('id', SCHMIEDE_KV).maybeSingle();
  let lokal = null; try { lokal = localStorage.getItem(SCHMIEDE_KEY); } catch (e) { /* kein Speicher */ }
  if (!error && data && data.wert) { try { localStorage.setItem(SCHMIEDE_KEY, data.wert); } catch (e) { /* egal */ } schmiedeLetzt = data.wert; }
  else if (!error && lokal) await schmiedeSichern(lokal);   // erste Übernahme: was in diesem Browser liegt
  $('slSchmiede').src = 'sl/schmiede.html?v=' + VERSION;
  schmiedeGeladen = true;
  $('slInfo').textContent = error ? 'Sammlung konnte nicht geladen werden – Änderungen bleiben nur in diesem Browser.' : 'Sammlung wird automatisch gespeichert';
}
async function schmiedeSichern(wert) {
  if (wert == null || wert === schmiedeLetzt) return;
  const { error } = await schreibe('kv', { id: SCHMIEDE_KV, wert, aktualisiert: new Date().toISOString() });
  if (error) { $('slInfo').textContent = 'Speichern fehlgeschlagen: ' + error.message; return; }
  schmiedeLetzt = wert;
  $('slInfo').textContent = 'Gespeichert ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}
// Änderungen der Schmiede (anderes Dokument, gleiche Herkunft) kommen als storage-Ereignis an
window.addEventListener('storage', (e) => {
  if (e.key !== SCHMIEDE_KEY || !istSL) return;
  clearTimeout(schmiedeT);
  schmiedeT = setTimeout(() => schmiedeSichern(e.newValue), 1200);
});
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data || e.data.vttSchmiede !== 'geben') return;
  // Code aus der Schmiede: Ansicht zu, Beute-Panel mit dem Code öffnen
  $('slAnsicht').classList.remove('offen'); $('btnSL').classList.remove('an');
  $('btCode').value = String(e.data.text || '');
  if (!$('beutePanel').classList.contains('offen')) $('btnBeute').onclick();
  status('Code aus der Schmiede übernommen – jetzt Spieler wählen oder aufs Brett legen.');
});
let slReiter = 'schmiede';
function slReiterZeigen(r) {
  slReiter = r;
  for (const b of document.querySelectorAll('#slReiter [data-reiter]')) b.classList.toggle('an', b.dataset.reiter === r);
  for (const el of document.querySelectorAll('.sl-seite')) el.classList.toggle('an', el.dataset.seite === r);
  if (r === 'schmiede') schmiedeVorbereiten();
  else if (r === 'musik') { $('slInfo').textContent = ''; musikBearbZeigen(); if (musik.kanal) muBefehl({ art: 'hallo' }); }
  else { $('slInfo').textContent = ''; slDatenLaden(); }
}
for (const b of document.querySelectorAll('#slReiter [data-reiter]')) b.onclick = () => slReiterZeigen(b.dataset.reiter);
$('btnSL').onclick = () => {
  const auf = !$('slAnsicht').classList.contains('offen');
  $('slAnsicht').classList.toggle('offen', auf); $('btnSL').classList.toggle('an', auf);
  if (auf) slReiterZeigen(slReiter);
};

// ---------- Szenen und Notizen (Supabase kv: „sl:szenen“, „sl:notizen“) ----------
let szenen = null, notizen = '', szWahl = null, szSicherT = 0, ntSicherT = 0, szLadenSicher = null;
async function slDatenLaden() {
  if (szenen) { szenenZeigen(); return; }
  const { data } = await db.from('kv').select('id,wert').in('id', ['sl:szenen', 'sl:notizen']);
  szenen = {};
  for (const z of data || []) {
    if (z.id === 'sl:szenen') { try { szenen = JSON.parse(z.wert).szenen || {}; } catch (e) { szenen = {}; } }
    if (z.id === 'sl:notizen') notizen = String(z.wert || '');
  }
  $('slNotizen').value = notizen;
  szenenZeigen();
}
async function slSichern(id, wert, wo) {
  const { error } = await schreibe('kv', { id, wert, aktualisiert: new Date().toISOString() });
  $('slInfo').textContent = error ? 'Speichern fehlgeschlagen: ' + error.message : wo + ' gespeichert ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}
function szenenSichern(sofort) {
  clearTimeout(szSicherT);
  const los = () => slSichern('sl:szenen', JSON.stringify({ szenen }), 'Szenen');
  if (sofort) los(); else szSicherT = setTimeout(los, 900);
}
$('slNotizen').oninput = () => { notizen = $('slNotizen').value; clearTimeout(ntSicherT); ntSicherT = setTimeout(() => slSichern('sl:notizen', notizen, 'Notizen'), 900); };

const istSpielerToken = (id) => id.startsWith('c:') || id.startsWith('d:');
// Was liegt gerade auf dem Brett (ohne Zeitstempel)
function brettSchnappschuss() {
  const ohneT = (o) => { const { t, ...r } = o; return r; };
  const d = { figuren: {}, infos: {}, karten: {}, flaechen: {}, gelaende: {}, zeichnungen: {}, texte: {}, spielerPos: {} };
  for (const [id, x] of Object.entries(stand.texte)) if (!x.entfernt) d.texte[id] = ohneT(x);
  for (const [id, f] of Object.entries(stand.figuren)) {
    const i = stand.infos[id] || {};
    if (istSpielerToken(id)) { if (!i.entfernt) d.spielerPos[id] = { x: f.x, y: f.y }; continue; }
    if (i.entfernt || !stand.infos[id]) continue;
    d.figuren[id] = ohneT(f); d.infos[id] = ohneT(i);
  }
  for (const [id, k] of Object.entries(stand.karten)) if (!k.entfernt) d.karten[id] = ohneT(k);
  for (const [id, f] of Object.entries(stand.flaechen)) if (!f.entfernt) d.flaechen[id] = ohneT(f);
  for (const [k, g] of Object.entries(stand.gelaende)) if (g && g.typ) d.gelaende[k] = { typ: g.typ };
  for (const [id, z] of Object.entries(stand.zeichnungen)) if (!z.entfernt) d.zeichnungen[id] = ohneT(z);
  return d;
}
function szeneInhalt(d) {
  const tok = Object.values(d.infos || {});
  const teile = [
    [Object.keys(d.karten || {}).length, 'Karte', 'Karten'],
    [tok.filter((i) => i.art === 'gegner' || !i.art).length, 'Gegner/Token', 'Gegner/Tokens'],
    [tok.filter((i) => i.art === 'beute').length, 'Beutel', 'Beutel'],
    [Object.keys(d.flaechen || {}).length, 'Fläche', 'Flächen'],
    [Object.keys(d.gelaende || {}).length, 'Geländefeld', 'Geländefelder'],
    [Object.keys(d.zeichnungen || {}).length, 'Strich', 'Striche'],
    [Object.keys(d.texte || {}).length, 'Text', 'Texte'],
  ].filter(([n]) => n);
  return teile.length ? teile.map(([n, e, m]) => n + ' ' + (n === 1 ? e : m)).join(' · ') : 'leeres Brett';
}
function szenenZeigen() {
  const liste = Object.entries(szenen || {}).sort((a, b) => b[1].t - a[1].t);
  $('szListe').innerHTML = liste.map(([id, z]) => `<button class="sz-eintrag${id === szWahl ? ' an' : ''}" data-sz="${esc(id)}">${esc(z.name || 'Ohne Namen')}<small>${esc(szeneInhalt(z.daten || {}))} · ${new Date(z.t).toLocaleDateString('de-DE')}</small></button>`).join('')
    || '<div class="hinweis" style="margin-top:10px">Noch keine Szenen.</div>';
  const z = szWahl && szenen[szWahl];
  if (!z) { $('szDetail').innerHTML = '<div class="hinweis">Links eine Szene wählen oder das aktuelle Brett als neue Szene speichern.</div>'; return; }
  $('szDetail').innerHTML = `<input id="szTitel" value="${esc(z.name || '')}">
    <div class="sz-inhalt">${esc(szeneInhalt(z.daten || {}))}</div>
    <div class="sz-knoepfe"><button id="szLaden" class="btn klein primaer">${szLadenSicher === szWahl ? 'Wirklich laden? Das Brett wird ersetzt' : 'Aufs Brett laden'}</button>
      <button id="szUeber" class="btn klein">Mit aktuellem Brett überschreiben</button><button id="szWeg" class="btn klein gefahr">Löschen</button></div>
    <textarea id="szNotiz" placeholder="Notizen zu dieser Szene: Gegner, Fallen, Hinweise, was passieren soll …">${esc(z.notiz || '')}</textarea>`;
  $('szTitel').oninput = () => { z.name = $('szTitel').value; szenenSichern(); const e = document.querySelector(`.sz-eintrag[data-sz="${CSS.escape(szWahl)}"]`); if (e && e.firstChild) e.firstChild.textContent = z.name; };
  $('szNotiz').oninput = () => { z.notiz = $('szNotiz').value; szenenSichern(); };
  $('szUeber').onclick = () => { z.daten = brettSchnappschuss(); z.t = Date.now(); szenenSichern(true); szenenZeigen(); status('Szene überschrieben.'); };
  $('szWeg').onclick = () => { delete szenen[szWahl]; szWahl = null; szenenSichern(true); szenenZeigen(); };
  $('szLaden').onclick = () => {
    if (szLadenSicher !== szWahl) { szLadenSicher = szWahl; szenenZeigen(); setTimeout(() => { if (szLadenSicher) { szLadenSicher = null; szenenZeigen(); } }, 5000); return; }
    szLadenSicher = null; szeneLaden(z); szenenZeigen();
  };
}
$('szListe').addEventListener('click', (e) => { const b = e.target.closest('[data-sz]'); if (!b) return; szWahl = b.dataset.sz; szLadenSicher = null; szenenZeigen(); });
$('szSpeichern').onclick = () => {
  const name = $('szName').value.trim() || 'Szene ' + new Date().toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const id = 'sz-' + crypto.randomUUID().slice(0, 8);
  szenen[id] = { name, notiz: '', t: Date.now(), daten: brettSchnappschuss() };
  szWahl = id; $('szName').value = '';
  szenenSichern(true); szenenZeigen();
};
// Szene aufs Brett: alles, was nicht Spielerfigur ist, wird ersetzt; Spielerfiguren rücken auf ihre Plätze
function szeneLaden(z) {
  const d = z.daten || {}, t = Date.now();
  const teil = { figuren: {}, infos: {}, karten: {}, flaechen: {}, gelaende: {}, zeichnungen: {}, texte: {} };
  for (const [id, x] of Object.entries(stand.texte)) if (!x.entfernt && !(d.texte || {})[id]) teil.texte[id] = { ...x, entfernt: true, t };
  for (const [id, x] of Object.entries(d.texte || {})) teil.texte[id] = { ...x, entfernt: false, t };
  for (const [id, i] of Object.entries(stand.infos)) if (!istSpielerToken(id) && !i.entfernt && !(d.infos || {})[id]) teil.infos[id] = { ...i, entfernt: true, t };
  for (const [id, i] of Object.entries(d.infos || {})) { teil.infos[id] = { ...i, entfernt: false, t }; if (d.figuren[id]) teil.figuren[id] = { ...d.figuren[id], t }; }
  for (const [id, p] of Object.entries(d.spielerPos || {})) if (stand.figuren[id]) teil.figuren[id] = { ...stand.figuren[id], x: p.x, y: p.y, t };
  for (const [id, k] of Object.entries(stand.karten)) if (!k.entfernt && !(d.karten || {})[id]) teil.karten[id] = { ...k, entfernt: true, t };
  for (const [id, k] of Object.entries(d.karten || {})) teil.karten[id] = { ...k, entfernt: false, t };
  for (const [id, f] of Object.entries(stand.flaechen)) if (!f.entfernt && !(d.flaechen || {})[id]) teil.flaechen[id] = { ...f, entfernt: true, t };
  for (const [id, f] of Object.entries(d.flaechen || {})) teil.flaechen[id] = { ...f, entfernt: false, t };
  for (const [k, g] of Object.entries(stand.gelaende)) if (g && g.typ && !(d.gelaende || {})[k]) teil.gelaende[k] = { typ: null, t };
  for (const [k, g] of Object.entries(d.gelaende || {})) teil.gelaende[k] = { typ: g.typ, t };
  for (const [id, s] of Object.entries(stand.zeichnungen)) if (!s.entfernt && !(d.zeichnungen || {})[id]) teil.zeichnungen[id] = { ...s, entfernt: true, t };
  for (const [id, s] of Object.entries(d.zeichnungen || {})) teil.zeichnungen[id] = { ...s, entfernt: false, t };
  standUebernehmen(teil);
  senden('stand', teil);
  planeSpeichern(true);
  status('Szene „' + (z.name || '') + '“ geladen.');
}
$('slZu').onclick = () => { $('slAnsicht').classList.remove('offen'); $('btnSL').classList.remove('an'); };

// Item-Karte (ein Spieler zeigt ein Item aus seiner App)
let itemKarteZeit = 0;
function itemKarteZeigen(p) {
  const it = p.item || {};
  const bild = it.bild ? `<span class="ik-bild"><i style="--m:url('${it.bild.replace(/'/g, '%27')}')"></i></span>` : `<span class="ik-bild"></span>`;
  $('itemKarte').innerHTML = `<div class="ik" style="--ikf:${esc(it.farbe || '#8a7a66')}"><div class="ik-wer">${esc(p.name || '')} zeigt</div>
    <div class="ik-kopf">${bild}<div><div class="ik-name">${esc(it.n || 'Item')}${it.menge ? ' <small>' + esc(it.menge) + '</small>' : ''}</div><div class="ik-kat">${esc(it.kat || '')}</div></div></div>
    ${it.fx ? `<div class="ik-fx">${esc(it.fx)}</div>` : ''}${it.d ? `<div class="ik-d">${esc(it.d)}</div>` : ''}</div>`;
  $('itemKarte').classList.add('offen');
  const zeit = ++itemKarteZeit;
  setTimeout(() => { if (zeit === itemKarteZeit) $('itemKarte').classList.remove('offen'); }, 12000);
}
$('itemKarte').onclick = () => $('itemKarte').classList.remove('offen');

// ---------- 42/18 am gemeinsamen Tisch ----------
// 5 W6. Nach jedem Wurf mindestens einen Würfel rauslegen. Pflicht: eine 2 und eine 4.
// Punkte: die anderen drei Würfel (max. 18). Ohne 2 und 4: Bock (0 Punkte).
// Der Zug liegt im Raum, alle sehen ihn; würfeln und rauslegen kann nur, wer dran ist.
const meinName = () => istSL ? 'Spielleitung' : ((charakterVonDiscord(ichId) || {}).name || (anwesend[ichId] || {}).name || 'Spieler');
const spielPunkte = (k) => (k.includes(2) && k.includes(4) ? k.reduce((a, b) => a + b, 0) - 6 : null);
function spielSetzen(neu) {
  stand.spiel = { ...(stand.spiel || {}), ...neu, t: Date.now() };
  senden('stand', { spiel: stand.spiel });
  planeSpeichern(true);
  spielZeigen();
}
function spielZeigen() {
  const el = $('spielInhalt');
  if (!el || !$('spiel4218').classList.contains('offen')) return;
  const sp = stand.spiel || {}, z = sp.zug, ich = ichId || 'tisch';
  const binDran = z && z.von === ich && z.phase !== 'done';
  const kd = (v, cls = '') => `<span class="kd${v === 2 || v === 4 ? ' pf' : ''}${cls}">${v || ''}</span>`;
  let h = '';
  if (z) {
    const k = z.kept || [], pts = spielPunkte(k);
    h += `<div class="sp-wer"><b>${esc(z.name)}</b> ${z.phase === 'done' ? 'ist fertig' : 'ist dran'}</div>`;
    h += `<div class="sp-kept">${k.map((v) => kd(v)).join('')}${Array.from({ length: 5 - k.length }, () => '<span class="kd leer"></span>').join('')}</div>`;
    h += `<div class="sp-pflicht"><span class="${k.includes(2) ? 'ok' : ''}">2 ${k.includes(2) ? '✓' : 'fehlt'}</span><span class="${k.includes(4) ? 'ok' : ''}">4 ${k.includes(4) ? '✓' : 'fehlt'}</span><span class="sp-pkt">${z.phase === 'done' ? (pts == null ? 'Bock' : pts + ' Punkte') : pts == null ? '' : pts + ' bisher'}</span></div>`;
    if (z.phase === 'choose') {
      h += `<div class="sp-wurf">${(z.wurf || []).map((v, i) => `<button class="kd wahl${(z.wahl || []).includes(i) ? ' an' : ''}" data-i="${i}" ${binDran ? '' : 'disabled'}>${v}</button>`).join('')}</div>`;
      h += binDran ? '<div class="hinweis">Würfel antippen, die du rauslegen willst (mindestens einen).</div><button id="spRaus" class="btn klein primaer">Rauslegen</button>'
        : '<div class="hinweis">Wählt gerade aus …</div>';
    } else if (binDran) {
      h += `<button id="spWerfen" class="btn klein primaer">${5 - (z.kept || []).length} Würfel werfen</button>`;
    }
  } else h += '<div class="hinweis">Niemand spielt gerade. Wer anfängt, tippt „Ich bin dran“.</div>';
  if (binDran && z.npc && !spielAuto) h += '<button id="spAuto" class="btn klein">Automatisch zu Ende spielen</button>';
  if (!tischModus && (!z || z.phase === 'done' || (istSL && !binDran))) h += `<button id="spDran" class="btn klein">${z && z.phase !== 'done' ? 'Zug übernehmen' : 'Ich bin dran'}</button>`;
  // NSCs spielen mit: die Spielleitung würfelt für sie (von Hand oder automatisch)
  if (istSL && !tischModus) {
    const npcs = sp.npcs || [], frei = !z || z.phase === 'done';
    const vorschlag = Object.keys(stand.figuren).filter((id) => id.startsWith('g-')).map((id) => infoVon(id)).filter((i) => i && !i.entfernt && !i.tot && !npcs.some((n) => n.name === i.name));
    h += '<div class="sp-npc"><div class="ueberschrift">NSCs am Tisch</div>'
      + npcs.map((n, k) => `<div class="sp-npczeile"><span>${esc(n.name)}</span>${frei ? `<button data-npc-dran="${k}" title="Ist dran, du würfelst">dran</button><button data-npc-auto="${k}" title="Spielt automatisch">auto</button>` : ''}<button data-npc-weg="${k}" title="Rausnehmen">×</button></div>`).join('')
      + `<div class="sp-npcneu"><input id="spNpcName" placeholder="Name, z. B. Wirt"><button id="spNpcDazu" class="btn klein">+</button></div>`
      + (vorschlag.length ? '<div class="sp-npcvor">' + [...new Set(vorschlag.map((i) => i.name))].slice(0, 10).map((n) => `<button data-npc-neu="${esc(n)}">+ ${esc(n)}</button>`).join('') + '</div>' : '')
      + '</div>';
  }
  // Wertung
  const pk = sp.punkte || {};
  const namen = Object.keys(pk).sort((a, b) => pk[b].reduce((x, y) => x + (y || 0), 0) - pk[a].reduce((x, y) => x + (y || 0), 0));
  if (namen.length) {
    h += '<div class="sp-wertung"><div class="ueberschrift">Wertung</div>' + namen.map((n) => `<div class="sp-zeile"><span>${esc(n)}</span><span class="sp-zuege">${pk[n].slice(-6).map((x) => (x == null ? 'Bock' : x)).join(' · ')}</span><b>${pk[n].reduce((x, y) => x + (y || 0), 0)}</b></div>`).join('')
      + (istSL && !tischModus ? '<button id="spReset" class="btn klein">Wertung leeren</button>' : '') + '</div>';
  }
  el.innerHTML = h;
}
$('spielInhalt').addEventListener('click', (e) => {
  const sp = stand.spiel || {}, z = sp.zug, ich = ichId || 'tisch';
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'spDran') { spielSetzen({ zug: { von: ich, name: meinName(), kept: [], wurf: null, wahl: [], phase: 'throw' } }); return; }
  if (b.id === 'spReset') { spielSetzen({ punkte: {} }); return; }
  const npcs = sp.npcs || [];
  if (b.id === 'spNpcDazu' || b.dataset.npcNeu) {
    const name = (b.dataset.npcNeu || $('spNpcName').value).trim(); if (!name || npcs.some((n) => n.name === name)) return;
    const tok = Object.keys(stand.figuren).find((id) => id.startsWith('g-') && (infoVon(id) || {}).name === name) || null;
    spielSetzen({ npcs: [...npcs, { name, token: tok }] }); return;
  }
  if (b.dataset.npcWeg) { spielSetzen({ npcs: npcs.filter((_, k) => k !== +b.dataset.npcWeg) }); return; }
  if (b.dataset.npcDran || b.dataset.npcAuto) {
    const n = npcs[+(b.dataset.npcDran || b.dataset.npcAuto)]; if (!n) return;
    spielSetzen({ zug: { von: ich, name: n.name, npc: true, token: n.token || null, kept: [], wurf: null, wahl: [], phase: 'throw' } });
    if (b.dataset.npcAuto) spielAutomatisch();
    return;
  }
  if (b.id === 'spAuto') { spielAutomatisch(); return; }
  if (!z || z.von !== ich) return;
  if (b.id === 'spWerfen') { spielWerfen(z); return; }
  if (b.classList.contains('wahl') && z.phase === 'choose') {
    const i = +b.dataset.i, wahl = new Set(z.wahl || []);
    wahl.has(i) ? wahl.delete(i) : wahl.add(i);
    spielSetzen({ zug: { ...z, wahl: [...wahl] } });
    return;
  }
  if (b.id === 'spRaus') {
    if (!(z.wahl || []).length) { status('Mindestens einen Würfel antippen.'); return; }
    spielRauslegen(z);
  }
});
function spielWerfen(z) {
    const ich = ichId || 'tisch', n = 5 - (z.kept || []).length;
    const wurf = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 6));
    const p = { id: z.npc ? z.token : istSL ? null : tokenVonDiscord(ichId), von: ich, name: z.name, titel: '42/18', mod: 0, wuerfel: wurf.map((v) => ({ s: 6, v })), t: Date.now() };
    wurfZeigen(p); senden('wurf3d', p);
    if (n === 1) { spielRauslegen({ ...z, wurf, wahl: [0] }); return; }
    spielSetzen({ zug: { ...z, wurf, wahl: [], phase: 'choose' } });
}
// NSC spielt selbst: 2 und 4 behalten, sonst 5er und 6er; ist nichts dabei, den höchsten Würfel
let spielAuto = false;
function spielAutomatisch() {
  if (spielAuto) return;
  spielAuto = true; spielZeigen();
  const schritt = () => {
    const z = (stand.spiel || {}).zug;
    if (!z || !z.npc || z.von !== (ichId || 'tisch') || z.phase === 'done') { spielAuto = false; spielZeigen(); return; }
    if (z.phase === 'throw') { spielWerfen(z); setTimeout(schritt, 2600); return; }
    const k = z.kept || [], w = z.wurf || [], wahl = [];
    for (const v of [2, 4]) if (!k.includes(v)) { const i = w.findIndex((x, j) => x === v && !wahl.includes(j)); if (i >= 0) wahl.push(i); }
    const fehlt = [2, 4].filter((v) => !k.includes(v) && !wahl.some((i) => w[i] === v)).length;
    w.map((x, j) => [x, j]).filter(([x, j]) => x >= 5 && !wahl.includes(j)).sort((a, c) => c[0] - a[0])
      .forEach(([, j]) => { if (k.length + wahl.length < 5 - fehlt) wahl.push(j); });
    if (!wahl.length) wahl.push(w.indexOf(Math.max(...w)));
    spielRauslegen({ ...z, wahl });
    setTimeout(schritt, 1200);
  };
  setTimeout(schritt, 400);
}
function spielRauslegen(z) {
  const kept = [...(z.kept || []), ...(z.wahl || []).map((i) => z.wurf[i])];
  if (kept.length >= 5) {
    const pkt = spielPunkte(kept), pk = { ...((stand.spiel || {}).punkte || {}) };
    pk[z.name] = [...(pk[z.name] || []), pkt].slice(-20);
    spielSetzen({ zug: { ...z, kept, wurf: null, wahl: [], phase: 'done' }, punkte: pk });
    status(z.name + ': ' + (pkt == null ? 'Bock!' : pkt + ' Punkte'));
  } else spielSetzen({ zug: { ...z, kept, wurf: null, wahl: [], phase: 'throw' } });
}
$('wb4218').onclick = () => { const auf = !$('spiel4218').classList.contains('offen'); $('spiel4218').classList.toggle('offen', auf); $('wb4218').classList.toggle('an', auf); spielZeigen(); };
$('spZu').onclick = () => { $('spiel4218').classList.remove('offen'); $('wb4218').classList.remove('an'); };

// Wo dürfen die Würfel rollen? Der größte freie Bereich des Bildausschnitts, den kein offenes Fenster verdeckt
const FENSTER = '.material:not(#btnMenue), #slAnsicht, #itemKarte, .mk-sl, .mk-tresen, #musikMenue';
function freieFlaeche(r) {
  const L = r.left + 12, T = r.top + 64, R = r.right - 12, B = r.bottom - 12;
  const hin = [];
  for (const el of document.querySelectorAll(FENSTER)) {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || +st.opacity === 0) continue;
    const b = el.getBoundingClientRect();
    if (b.width < 2 || b.height < 2) continue;
    const x1 = Math.max(L, b.left - 8), y1 = Math.max(T, b.top - 8), x2 = Math.min(R, b.right + 8), y2 = Math.min(B, b.bottom + 8);
    if (x2 > x1 && y2 > y1) hin.push([x1, y1, x2, y2]);
  }
  let best = { x1: L, y1: T, x2: R, y2: B };
  if (hin.length) {
    const xs = [...new Set([L, R, ...hin.flatMap((h) => [h[0], h[2]])])].sort((a, b) => a - b);
    const ys = [...new Set([T, B, ...hin.flatMap((h) => [h[1], h[3]])])].sort((a, b) => a - b);
    let wert = 0; best = null;
    for (let a = 0; a < xs.length; a++) for (let c = a + 1; c < xs.length; c++) for (let b = 0; b < ys.length; b++) for (let d = b + 1; d < ys.length; d++) {
      const x1 = xs[a], x2 = xs[c], y1 = ys[b], y2 = ys[d], w = x2 - x1, h = y2 - y1;
      const v = w * h * Math.min(1, Math.min(w, h) / 260);   // große Fläche, aber nicht zu schmal
      if (v <= wert) continue;
      if (hin.some((o) => o[0] < x2 && o[2] > x1 && o[1] < y2 && o[3] > y1)) continue;
      wert = v; best = { x1, y1, x2, y2 };
    }
    if (!best || best.x2 - best.x1 < 220 || best.y2 - best.y1 < 200) best = { x1: L, y1: T, x2: R, y2: B };   // alles zu: dann eben überall
  }
  return { ox: best.x1 - r.left, oy: best.y1 - r.top, W: best.x2 - best.x1, H: best.y2 - best.y1 };
}

// Anzeige: ein Wurf zur Zeit, ein neuer ersetzt den laufenden
let wurfLauf = null;
function wurfZeigen(p) {
  if (!p || !Array.isArray(p.wuerfel) || !p.wuerfel.length) return;
  if (p.verdeckt && !(istSL && !tischModus) && p.von !== ichId) {
    status((p.name || 'Jemand') + ' würfelt verdeckt.');
    return;
  }
  wurfMerken(p);
  const cv = $('wuerfelFeld'), ctx = cv.getContext('2d');
  const r = $('flaeche').getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  // Die Würfel rollen über das ganze Brett (unter der oberen Leiste), los geht es an der Figur des Werfenden
  // sichtbarer Bereich: unter der Leiste, ohne offene Seitenleiste
  const { ox, oy, W, H } = freieFlaeche(r);
  let start = null;
  const fig = p.id && brett.figur(p.id);
  if (fig && !fig.el.classList.contains('versteckt')) {
    const fb = fig.el.getBoundingClientRect();
    if (fb.width) start = { x: fb.left + fb.width / 2 - r.left - ox, y: fb.top + fb.height / 2 - r.top - oy };
  }
  const wurf = durchrechnen(p.wuerfel.slice(0, 20), W, H, start);
  const { rechnung } = wurfRechnung(p);
  const kopf = (p.name || '') + (p.titel ? ' · ' + p.titel : '') + (p.verdeckt ? ' · verdeckt' : '');
  const lauf = { start: performance.now(), ende: 0, schluss: Infinity };
  // Die Würfel liegen auf dem Brett: gerechnet wird im Bildausschnitt beim Wurf, gezeichnet mit dem aktuellen Zoom und Versatz
  const z0 = brett.zoom, p0 = brett.pan;
  wurfLauf = lauf;
  cv.classList.add('an');
  const pille = (text, x, y, gross) => {
    ctx.font = (gross ? '700 22px' : '600 13px') + ' "Alegreya Sans", sans-serif';
    const w = ctx.measureText(text).width + (gross ? 24 : 16), h = gross ? 34 : 22;
    const px = Math.min(r.width - w - 6, Math.max(6, x - w / 2));
    ctx.fillStyle = 'rgba(20, 18, 15, 0.78)';
    ctx.beginPath(); ctx.roundRect(px, y - h / 2, w, h, h / 2); ctx.fill();
    ctx.fillStyle = gross ? '#f3d48b' : 'rgba(236, 229, 215, 0.9)';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, px + w / 2, y + 1);
    return { x: px, y: y - h / 2, w, h };
  };
  const zu = $('wurfZu'); zu.classList.remove('an');
  zu.onclick = () => { if (wurfLauf === lauf && lauf.ende) lauf.schluss = Math.min(lauf.schluss, performance.now()); };
  const bild = (jetzt) => {
    if (wurfLauf !== lauf) return;
    const i = Math.max(0, Math.floor((jetzt - lauf.start) / (1000 / 60)));
    const fertig = i >= wurf.bilder.length - 1;
    if (fertig && !lauf.ende) { lauf.ende = jetzt; lauf.schluss = jetzt + 12000; }
    const aus = lauf.ende ? Math.max(0, 1 - Math.max(0, jetzt - lauf.schluss) / 600) : 1;   // liegen bleiben (bis zum nächsten Wurf, höchstens 12 s, oder bis ×)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    ctx.globalAlpha = aus;
    const k = brett.zoom / z0, pan = brett.pan;
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (pan.x - p0.x * k), dpr * (pan.y - p0.y * k));
    zeichneBild(ctx, wurf, i, ox, oy);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (fertig) {
      ctx.globalAlpha = aus * Math.min(1, (jetzt - lauf.ende) / 250);
      // Ergebnis unten in der Mitte – immer an derselben Stelle
      if (kopf) pille(kopf, ox + W / 2, oy + H - 92, false);
      const s = pille(rechnung, ox + W / 2, oy + H - 60, true);
      // kleiner Countdown mit ×, rechts über der Summe
      const rest = Math.max(0, Math.ceil((lauf.schluss - jetzt) / 1000));
      zu.style.left = (s.x + s.w - 4) + 'px'; zu.style.top = (s.y + 8) + 'px';
      zu.style.opacity = ctx.globalAlpha; zu.firstChild.textContent = rest;
      zu.classList.toggle('an', aus > 0.3);
    }
    ctx.globalAlpha = 1;
    if (aus > 0) requestAnimationFrame(bild);
    else { cv.classList.remove('an'); zu.classList.remove('an'); ctx.clearRect(0, 0, r.width, r.height); }
  };
  requestAnimationFrame(bild);
  if (p.krit && p.id) setTimeout(() => { if (anzeigeErlaubt('wuerfe')) brett.ploppen(p.id, '', 'krit'); }, (wurf.bilder.length / 60) * 1000);
}

// ---------- Musik: Soundboard für den Musik-Bot ----------
// Der Bot läuft auf dem PC der Spielleitung und spielt im Sprachkanal (Ordner „musikbot“).
// Verbindung über Supabase Realtime, Kanal „musik-<Kopplungscode>“ (Code nur in localStorage der Spielleitung).
// Das Soundboard liegt in kv „sl:musik“: { knoepfe: [{ id, name, ordner?, tracks: [extra], aus: [ausgeblendet], aktivId, ebene, schleife }], namen: { trackId: Anzeigename } }
// Ein Knopf mit „ordner“ bekommt alle Tracks dieses Unterordners von selbst – neue Songs einfach in den Ordner legen.
const musik = { wahl: null, code: '', kanal: null, zustand: null, gesehen: 0, tracks: [], board: { knoepfe: [], namen: {} }, geladen: false, sicherT: 0, umbenennen: null };
try { musik.code = localStorage.getItem('aborea-musik-code') || ''; } catch (e) { /* kein Speicher */ }
const muOnline = () => !!(musik.zustand && musik.zustand.online && Date.now() - musik.gesehen < 25000);
function muBefehl(b) {
  if (!musik.kanal) { status('Musik-Bot nicht gekoppelt – Code in der Spielleitungs-Ansicht unter „Musik“ eintragen.'); return; }
  musik.kanal.send({ type: 'broadcast', event: 'befehl', payload: b });
}
function muVerbinden() {
  if (musik.kanal) { try { db.removeChannel(musik.kanal); } catch (e) { /* weg */ } musik.kanal = null; }
  musik.zustand = null;
  if (!musik.code || !db) { musikZeigen(); return; }
  musik.kanal = db.channel('musik-' + musik.code, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'zustand' }, ({ payload: p }) => {
      musik.zustand = p; musik.gesehen = Date.now(); musikZeigen();
      const h = document.querySelector('#muKopplung .hinweis'); if (h) h.innerHTML = muHinweis();
    })
    .on('broadcast', { event: 'liste' }, ({ payload: p }) => {
      musik.tracks = p.tracks || [];
      // Liste nur neu aufbauen, wenn gerade nicht getippt wird
      if (musikSeiteOffen() && !$('slMusik').contains(document.activeElement)) musikBearbZeigen();
      musikZeigen();
    })
    .subscribe((st) => { if (st === 'SUBSCRIBED') muBefehl({ art: 'hallo' }); });
}
async function musikStart() {
  if (!musik.geladen) {
    musik.geladen = true;
    try {
      const { data } = await db.from('kv').select('wert').eq('id', 'sl:musik').maybeSingle();
      const o = JSON.parse((data && data.wert) || '{}');
      if (Array.isArray(o.knoepfe)) musik.board = { knoepfe: o.knoepfe, namen: o.namen || {} };
    } catch (e) { /* leer */ }
  }
  muVerbinden();
  setInterval(musikZeigen, 10000);
  let dock = ''; try { dock = localStorage.getItem('aborea-musik-dock'); } catch (e) { /* kein Speicher */ }
  if (dock) musikDock(true);
}
function musikSichern() {
  clearTimeout(musik.sicherT);
  musik.sicherT = setTimeout(async () => {
    const { error } = await schreibe('kv', { id: 'sl:musik', wert: JSON.stringify(musik.board), aktualisiert: new Date().toISOString() });
    if (error) status('Soundboard speichern fehlgeschlagen: ' + (error.message || error));
  }, 600);
}

// --- Tracks eines Knopfs ---
// Anzeigename: eigener Name > Dateiname ohne Nummer vorne, Endung und Unterstriche
function muTitel(id) {
  const eigen = musik.board.namen && musik.board.namen[id]; if (eigen) return eigen;
  const t = musik.tracks.find((x) => x.id === id);
  const roh = t ? t.titel : id.split('/').pop().replace(/\.[^.]+$/, '');
  return roh.replace(/[_]+/g, ' ').replace(/^\s*\d{1,3}\s*[-._)]?\s+/, '').replace(/\s{2,}/g, ' ').trim() || roh;
}
// Ordner-Tracks (immer aktuell) + einzeln dazugelegte, ohne die ausgeblendeten
function muTracks(k) {
  const aus = new Set(k.aus || []);
  const ausOrdner = k.ordner ? musik.tracks.filter((t) => t.ordner === k.ordner).map((t) => t.id) : [];
  return [...new Set([...ausOrdner, ...(k.tracks || [])])].filter((id) => !aus.has(id));
}
// Welcher Track liegt gerade hinter dem Knopf? (alte Speicherstände mit Index werden übernommen)
function muAktivId(k) {
  const l = muTracks(k);
  if (!k.aktivId && Number.isInteger(k.aktiv) && (k.tracks || [])[k.aktiv]) k.aktivId = k.tracks[k.aktiv];
  return l.includes(k.aktivId) ? k.aktivId : l[0] || null;
}
// Beim Bot heißt die Spur „<knopf>|<track>“: so blendet ein Trackwechsel weich über statt auszuschalten
const muSpurId = (k, id) => k.id + '|' + id;
const muLaeuft = (k, spielt) => [...spielt].find((id) => id === k.id || id.startsWith(k.id + '|')) || null;
const muSpielt = () => new Set(((muOnline() && musik.zustand.spielt) || []).map((s) => s.knopf));
const muVol = (k) => (Number.isFinite(k.vol) ? Math.max(0, Math.min(1, k.vol)) : 1);
function muSpielen(k, id) {
  muBefehl({ art: 'spielen', knopf: { id: muSpurId(k, id), name: k.name, ebene: k.ebene || 'musik', schleife: k.schleife !== false, vol: muVol(k), tracks: [id] } });
}
// Kapsel-Regler pro Knopf: ziehen (hoch/runter), Mausrad, Doppelklick = 100 %
let muZug = null, muVolSendT = 0;
function muVolSetzen(k, v, fader) {
  k.vol = Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
  if (fader) { fader.querySelector('i').style.height = Math.round(k.vol * 100) + '%'; fader.querySelector('b').textContent = Math.round(k.vol * 100); fader.classList.toggle('leise', k.vol < 0.25); }
  clearTimeout(muVolSendT);
  muVolSendT = setTimeout(() => muBefehl({ art: 'spurLautstaerke', knopf: k.id, wert: k.vol }), 40);
  musikSichern();
}
const muVolAusPunkt = (fader, y) => { const r = fader.getBoundingClientRect(); return 1 - (y - r.top) / r.height; };
$('muKnoepfe').addEventListener('pointerdown', (e) => {
  const f = e.target.closest('[data-mu-vol]'); if (!f) return;
  const k = musik.board.knoepfe.find((x) => x.id === f.dataset.muVol); if (!k) return;
  e.preventDefault(); f.setPointerCapture(e.pointerId); f.classList.add('zieht');
  muZug = { k, f }; muVolSetzen(k, muVolAusPunkt(f, e.clientY), f);
});
$('muKnoepfe').addEventListener('pointermove', (e) => { if (muZug) muVolSetzen(muZug.k, muVolAusPunkt(muZug.f, e.clientY), muZug.f); });
const muZugEnde = () => { if (muZug) { muZug.f.classList.remove('zieht'); muZug = null; } };
$('muKnoepfe').addEventListener('pointerup', muZugEnde);
$('muKnoepfe').addEventListener('pointercancel', muZugEnde);
$('muKnoepfe').addEventListener('dblclick', (e) => { const f = e.target.closest('[data-mu-vol]'); const k = f && musik.board.knoepfe.find((x) => x.id === f.dataset.muVol); if (k) muVolSetzen(k, 1, f); });
$('muKnoepfe').addEventListener('wheel', (e) => {
  const f = e.target.closest('[data-mu-vol]'); const k = f && musik.board.knoepfe.find((x) => x.id === f.dataset.muVol); if (!k) return;
  e.preventDefault(); muVolSetzen(k, muVol(k) - Math.sign(e.deltaY) * 0.05, f);
}, { passive: false });
function muMischen(an) {
  $('musikMenue').classList.toggle('mischen', an); $('muMischen').classList.toggle('an', an);
  try { localStorage.setItem('aborea-musik-mischen', an ? '1' : ''); } catch (e) { /* kein Speicher */ }
}
$('muMischen').onclick = () => muMischen(!$('musikMenue').classList.contains('mischen'));
try { if (localStorage.getItem('aborea-musik-mischen')) muMischen(true); } catch (e) { /* kein Speicher */ }

// --- Leiste unten ---
function musikZeigen() {
  const on = muOnline(), z = musik.zustand || {}, spielt = muSpielt();
  $('btnMusik').classList.toggle('online', on);
  $('btnMusik').classList.toggle('spielt', on && spielt.size > 0);
  if (!$('musikMenue').classList.contains('offen') || muZug) return;
  $('muStatus').classList.toggle('online', on);
  $('muStatus').title = !musik.code ? 'Musik-Bot nicht gekoppelt' : on ? ('Musik-Bot bereit' + (z.kanal ? ' · im Kanal „' + z.kanal + '“' : ' · noch in keinem Sprachkanal')) : 'Musik-Bot offline – start.bat auf dem PC starten';
  const kn = musik.board.knoepfe;
  $('muKnoepfe').innerHTML = kn.length ? kn.map((k) => {
    const an = muLaeuft(k, spielt), n = muTracks(k).length, akt = muAktivId(k);
    const vol = muVol(k);
    return `<span class="mu-kanal${an ? ' an' : ''}"><span class="mu-fader${vol < 0.25 ? ' leise' : ''}" data-mu-vol="${esc(k.id)}" title="Lautstärke ${esc(k.name || '')} · Doppelklick: 100 %"><i style="height:${Math.round(vol * 100)}%"></i><b>${Math.round(vol * 100)}</b></span>`
      + `<span class="mu-k${an ? ' an' : ''}${k.ebene === 'geraeusche' ? ' ger' : ''}"><button class="knopf" data-mu="${esc(k.id)}" title="${esc(akt ? muTitel(akt) : 'Noch kein Track')}">${esc(k.name || 'Knopf')}</button>`
      + (n > 1 ? `<button class="knopf mu-pfeil" data-mu-wahl="${esc(k.id)}" title="Track wechseln" aria-label="Track wechseln">▾</button>` : '') + '</span></span>';
  }).join('') : '<button class="knopf leer" data-mu-anlegen>Knöpfe anlegen</button>';
  if (z.lautstaerke && document.activeElement !== $('muVolMusik')) $('muVolMusik').value = Math.round(z.lautstaerke.musik * 100);
  if (z.lautstaerke && document.activeElement !== $('muVolGer')) $('muVolGer').value = Math.round(z.lautstaerke.geraeusche * 100);
  if ($('muWahl').classList.contains('offen')) muWahlZeigen();
}
$('muKnoepfe').addEventListener('click', (e) => {
  if (e.target.closest('[data-mu-anlegen]')) { musikSeiteOeffnen(); return; }
  const w = e.target.closest('[data-mu-wahl]');
  if (w) { if (musik.wahl === w.dataset.muWahl && $('muWahl').classList.contains('offen')) muWahlZu(); else { musik.wahl = w.dataset.muWahl; muWahlZeigen(w); } return; }
  const b = e.target.closest('[data-mu]'); if (!b) return;
  const k = musik.board.knoepfe.find((x) => x.id === b.dataset.mu); if (!k) return;
  if (!muOnline()) { status('Musik-Bot ist offline – auf dem PC start.bat starten.'); return; }
  const laeuft = muLaeuft(k, muSpielt());
  if (laeuft) { muBefehl({ art: 'stoppen', knopf: laeuft }); return; }   // nochmal drücken: ausblenden
  const akt = muAktivId(k);
  if (!akt) { status(k.ordner ? `Im Ordner „${k.ordner}“ liegt noch kein Track.` : 'Auf dem Knopf liegt noch kein Track.'); return; }
  muSpielen(k, akt);
});
// Schnellmenü über dem Knopf: anderen Track hinter den Knopf legen (läuft er gerade, wird weich übergeblendet)
function muWahlZeigen(anker) {
  const k = musik.board.knoepfe.find((x) => x.id === musik.wahl); if (!k) { muWahlZu(); return; }
  const akt = muAktivId(k), el = $('muWahl');
  el.innerHTML = `<div class="mu-wahl-kopf">${esc(k.name || 'Knopf')}</div>` + muTracks(k).map((t) => `<button data-mu-track="${esc(t)}" class="${t === akt ? 'an' : ''}">${t === akt ? '▸ ' : ''}${esc(muTitel(t))}</button>`).join('');
  el.classList.add('offen');
  anker = anker || document.querySelector(`[data-mu-wahl="${CSS.escape(k.id)}"]`);
  if (anker) {
    const a = anker.closest('.mu-kanal').getBoundingClientRect(), f = $('flaeche').getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(f.width - el.offsetWidth - 8, a.left - f.left)) + 'px';
    el.style.bottom = (f.bottom - a.top + 8) + 'px';
  }
}
function muWahlZu() { $('muWahl').classList.remove('offen'); musik.wahl = null; }
$('muWahl').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mu-track]'); if (!b) return;
  const k = musik.board.knoepfe.find((x) => x.id === musik.wahl); if (!k) return;
  const id = b.dataset.muTrack, laeuft = muLaeuft(k, muSpielt());
  k.aktivId = id; delete k.aktiv; musikSichern();
  if (laeuft && laeuft !== muSpurId(k, id)) {
    if ((k.ebene || 'musik') === 'geraeusche') muBefehl({ art: 'stoppen', knopf: laeuft });   // Musik blendet der Bot von selbst über
    muSpielen(k, id);
  }
  muWahlZu(); musikZeigen();
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#muWahl, [data-mu-wahl]')) muWahlZu(); }, true);
$('muStopp').onclick = () => muBefehl({ art: 'stoppen' });
let muVolT = 0;
for (const [id, ebene] of [['muVolMusik', 'musik'], ['muVolGer', 'geraeusche']]) {
  $(id).addEventListener('input', () => { clearTimeout(muVolT); muVolT = setTimeout(() => muBefehl({ art: 'lautstaerke', ebene, wert: $(id).value / 100 }), 80); });
}
// Leiste unten an- und abdocken (merkt sich den Zustand)
function musikDock(auf) {
  $('musikMenue').classList.toggle('offen', auf);
  $('btnMusik').classList.toggle('an', auf);
  try { localStorage.setItem('aborea-musik-dock', auf ? '1' : ''); } catch (e) { /* kein Speicher */ }
  musikZeigen();
}
$('btnMusik').onclick = () => {
  const auf = !$('musikMenue').classList.contains('offen');
  musikDock(auf);
  if (auf && !musik.code) musikSeiteOeffnen();
};

// --- Hintergrund: Spielleitungs-Ansicht, Reiter „Musik“ ---
const musikSeiteOffen = () => $('slAnsicht').classList.contains('offen') && slReiter === 'musik';
function musikSeiteOeffnen() {
  $('slAnsicht').classList.add('offen'); $('btnSL').classList.add('an');
  slReiterZeigen('musik');
}
function muHinweis() {
  const z = musik.zustand || {};
  return muOnline() ? `Musik-Bot verbunden${z.kanal ? ' · Kanal „' + esc(z.kanal) + '“' : ' · noch in keinem Sprachkanal'} · ${musik.tracks.length} Tracks im Musikordner${z.messung && z.messung.fertig < z.messung.gesamt ? ` · misst Lautheit ${z.messung.fertig}/${z.messung.gesamt}` : ''}`
    : musik.code ? 'Musik-Bot offline. Auf dem PC start.bat doppelklicken.' : 'Den Kopplungscode zeigt der Musik-Bot beim Start an.';
}
function musikBearbZeigen() {
  const z = musik.zustand || {};
  $('muKopplung').innerHTML = `<div class="hinweis">${muHinweis()}</div>
    <div class="bt-reihe"><input id="muCode" type="text" placeholder="Kopplungscode, z. B. ABCD-EFGH-IJKL" value="${esc(musik.code)}"><button id="muCodeOk" class="btn klein">Koppeln</button>
    <select id="muBlende" title="Überblendung">${[1, 2, 3, 5, 8].map((n) => `<option value="${n}"${(z.ueberblendung || 3) === n ? ' selected' : ''}>${n} s</option>`).join('')}</select></div>`;
  const ids = new Set(musik.tracks.map((t) => t.id));
  $('muListe').innerHTML = musik.board.knoepfe.map((k, i) => {
    const akt = muAktivId(k), liste = muTracks(k);
    const chip = (t) => `<span class="mu-track${musik.tracks.length && !ids.has(t) ? ' fehlt' : ''}${t === akt ? ' aktiv' : ''}" title="${esc(t)}${t === akt ? ' · liegt gerade hinter dem Knopf' : ''}">`
      + (musik.umbenennen === t ? `<input type="text" class="mu-umb" data-umb="${esc(t)}" value="${esc(muTitel(t))}">` : `<span data-name="${esc(t)}" title="Klicken zum Umbenennen">${esc(muTitel(t))}</span>`)
      + `<button data-tweg="${esc(t)}" title="${k.ordner && !(k.tracks || []).includes(t) ? 'Bei diesem Knopf ausblenden' : 'Entfernen'}">×</button></span>`;
    const ausgeblendet = (k.aus || []).filter((t) => ids.has(t));
    return `<div class="mu-kn" data-k="${i}">
    <div class="bt-reihe"><input type="text" data-f="name" value="${esc(k.name || '')}" placeholder="Name des Knopfs">
      <label title="Wiederholen, wenn der Track zu Ende ist"><input type="checkbox" data-f="schleife"${k.schleife !== false ? ' checked' : ''}>Schleife</label>
      <label title="Läuft neben der Musik weiter (z. B. Regen) statt sie abzulösen"><input type="checkbox" data-f="ger"${k.ebene === 'geraeusche' ? ' checked' : ''}>Geräusch</label>
      <button class="mu-x" data-weg title="Knopf löschen">×</button></div>
    ${k.ordner ? `<div class="mu-ordner">Ordner <b>${esc(k.ordner)}</b> – neue Songs dort kommen von selbst dazu${ausgeblendet.length ? ` · <button class="mu-link" data-zurueck>${ausgeblendet.length} ausgeblendete zurückholen</button>` : ''}</div>` : ''}
    <div class="mu-tracks">${liste.map(chip).join('') || `<span class="mu-leer">${k.ordner ? 'Der Ordner ist noch leer.' : 'Noch keine Tracks.'}</span>`}</div>
    <div class="mu-suche"><input type="text" data-suche placeholder="+ Track dazulegen …"><div class="mu-treffer"></div></div>
  </div>`;
  }).join('');
  const ordner = [...new Set(musik.tracks.map((t) => t.ordner).filter(Boolean))];
  $('muOrdner').innerHTML = '<option value="">Ordner als Knopf …</option>' + ordner.map((o) => `<option>${esc(o)}</option>`).join('');
  const umb = $('muListe').querySelector('.mu-umb'); if (umb) { umb.focus(); umb.select(); }
}
function muUmbenennen(input) {
  const id = input.dataset.umb, neu = input.value.trim();
  musik.board.namen = musik.board.namen || {};
  if (neu && neu !== muTitel(id)) musik.board.namen[id] = neu;
  if (!neu) delete musik.board.namen[id];   // leer: wieder der Dateiname
  musik.umbenennen = null; musikSichern(); musikBearbZeigen(); musikZeigen();
}
$('slMusik').addEventListener('click', (e) => {
  if (e.target.id === 'muCodeOk') {
    musik.code = $('muCode').value.trim().toUpperCase();
    try { localStorage.setItem('aborea-musik-code', musik.code); } catch (err) { /* kein Speicher */ }
    muVerbinden(); musikBearbZeigen(); status('Kopple mit dem Musik-Bot …'); return;
  }
  const box = e.target.closest('.mu-kn'); if (!box) return;
  const k = musik.board.knoepfe[+box.dataset.k]; if (!k) return;
  if (e.target.closest('[data-weg]')) { musik.board.knoepfe.splice(+box.dataset.k, 1); musikSichern(); musikBearbZeigen(); musikZeigen(); return; }
  const nm = e.target.closest('[data-name]');
  if (nm) { musik.umbenennen = nm.dataset.name; musikBearbZeigen(); return; }
  if (e.target.closest('[data-zurueck]')) { k.aus = []; musikSichern(); musikBearbZeigen(); musikZeigen(); return; }
  const tw = e.target.closest('[data-tweg]');
  if (tw) {
    const t = tw.dataset.tweg;
    if ((k.tracks || []).includes(t)) k.tracks = k.tracks.filter((x) => x !== t);
    else k.aus = [...new Set([...(k.aus || []), t])];   // Ordner-Track: nur bei diesem Knopf ausblenden
    musikSichern(); musikBearbZeigen(); musikZeigen(); return;
  }
  const tr = e.target.closest('[data-track]');
  if (tr) {
    const t = tr.dataset.track;
    k.aus = (k.aus || []).filter((x) => x !== t);
    if (!muTracks(k).includes(t)) k.tracks = [...(k.tracks || []), t];
    musikSichern(); musikBearbZeigen(); musikZeigen();
    $('muListe').children[+box.dataset.k]?.querySelector('[data-suche]')?.focus();
  }
});
$('slMusik').addEventListener('keydown', (e) => {
  if (!e.target.matches('.mu-umb')) return;
  if (e.key === 'Enter') { e.preventDefault(); muUmbenennen(e.target); }
  if (e.key === 'Escape') { musik.umbenennen = null; musikBearbZeigen(); }
});
$('slMusik').addEventListener('focusout', (e) => { if (e.target.matches('.mu-umb') && musik.umbenennen) muUmbenennen(e.target); });
$('slMusik').addEventListener('change', (e) => {
  if (e.target.id === 'muBlende') { muBefehl({ art: 'ueberblendung', sek: +e.target.value }); return; }
  if (e.target.id === 'muOrdner') {
    const o = e.target.value; if (!o) return;
    musik.board.knoepfe.push({ id: 'mk-' + crypto.randomUUID().slice(0, 8), name: o, ordner: o, ebene: 'musik', tracks: [], schleife: true });
    e.target.value = '';
    musikSichern(); musikBearbZeigen(); musikZeigen(); return;
  }
  const box = e.target.closest('.mu-kn'), f = e.target.dataset.f; if (!box || !f) return;
  const k = musik.board.knoepfe[+box.dataset.k]; if (!k) return;
  if (f === 'ger') k.ebene = e.target.checked ? 'geraeusche' : 'musik';
  else k[f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  musikSichern(); musikZeigen();
});
$('slMusik').addEventListener('input', (e) => {
  if (!e.target.matches('[data-suche]')) return;
  const q = e.target.value.trim().toLowerCase(), liste = e.target.nextElementSibling;
  if (!q) { liste.innerHTML = ''; return; }
  const treffer = musik.tracks.filter((t) => (t.id + ' ' + muTitel(t.id)).toLowerCase().includes(q)).slice(0, 30);
  liste.innerHTML = treffer.map((t) => `<button data-track="${esc(t.id)}">${esc(muTitel(t.id))} <small>${esc(t.ordner || '')}${t.dauer ? ' · ' + Math.floor(t.dauer / 60) + ':' + String(t.dauer % 60).padStart(2, '0') : ''}</small></button>`).join('')
    || `<div class="hinweis" style="font-size:12px">${musik.tracks.length ? 'Nichts gefunden.' : 'Keine Tracks – ist der Musik-Bot an?'}</div>`;
});
$('muNeu').onclick = () => {
  musik.board.knoepfe.push({ id: 'mk-' + crypto.randomUUID().slice(0, 8), name: 'Neuer Knopf', ebene: 'musik', tracks: [], schleife: true });
  musikSichern(); musikBearbZeigen(); musikZeigen();
  const ins = $('muListe').querySelectorAll('input[data-f=name]'); const l = ins[ins.length - 1]; if (l) { l.focus(); l.select(); }
};

// ---------- Markt: das VTT wird zum Händler ----------
// Läden mit allen Waren und Preisen liegen nur bei der Spielleitung (kv „sl:laeden“).
// Alles in der Auslage ist Verhandlungsmasse und für alle sichtbar; Preise nur, wenn mit 👁 freigegeben (stand.markt).
// Die Gruppe legt aus der App Items und Münzen auf den Tresen (Edge Function, kv „tresen:<raum>“).
// Beim Handschlag gehen die Waren an die Gruppe – jeder nimmt sich im VTT, was ihm gehört.
const MK_ICON = { waffe: '⚔️', ruestung: '🛡️', trank: '🧪', rolle: '📜', munition: '🏹', schmuck: '💍', kleidung: '🧥', essen: '🍞', werkzeug: '🪢', quest: '🗝️', sonst: '👝' };
const mkArtName = (k) => (ITEM_ARTEN.find((a) => a[0] === k) || [0, 'Sonstiges'])[1];
let laeden = null, mkWahl = null, mkAktiv = null, mkVorher = null, mkGross = null, mkSicherT = 0;
function wertText(mu) {     // Werte aus App und Katalog stehen in Muena (1 GF = 10 TT = 100 KL = 1000 Mu)
  mu = Math.round(+mu || 0); if (!mu) return '';
  const t = [[1000, 'GF'], [100, 'TT'], [10, 'KL'], [1, 'Mu']], out = [];
  for (const [w, n] of t) { const k = Math.floor(mu / w); if (k) { out.push(k + ' ' + n); mu -= k * w; } }
  return out.join(' ');
}
const muenzText = (m) => ['gf', 'tt', 'kl', 'mu'].filter((k) => m && m[k]).map((k) => m[k] + ' ' + { gf: 'GF', tt: 'TT', kl: 'KL', mu: 'Mu' }[k]).join(' ');
async function codeLesen(code) {
  const m = String(code || '').match(/AB([01]):([A-Za-z0-9+/]+)/); if (!m) return null;
  try {
    let u = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    if (m[1] === '1') u = new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const o = JSON.parse(new TextDecoder().decode(u));
    return o && Array.isArray(o.i) ? o : null;
  } catch (e) { return null; }
}
async function laedenLaden() {
  if (laeden) return;
  const { data } = await db.from('kv').select('wert').eq('id', 'sl:laeden').maybeSingle();
  try { laeden = JSON.parse((data && data.wert) || '{}').laeden || {}; } catch (e) { laeden = {}; }
  if (!Object.keys(laeden).length) laeden['ld-kram'] = { name: 'Kramladen', bild: 'bilder/markt/kramladen.webp', offen: true, waren: [] };
  mkWahl = mkWahl && laeden[mkWahl] ? mkWahl : Object.keys(laeden)[0];
}
function laedenSichern() {
  clearTimeout(mkSicherT);
  mkSicherT = setTimeout(async () => {
    const { error } = await schreibe('kv', { id: 'sl:laeden', wert: JSON.stringify({ laeden }), aktualisiert: new Date().toISOString() });
    if (error) status('Läden speichern fehlgeschlagen: ' + error.message);
  }, 700);
}
// Was alle sehen dürfen → stand.markt (aus = liegt in der Auslage; sonst Lager)
function marktVeroeffentlichen(offen) {
  const pub = {};
  for (const [id, l] of Object.entries(laeden || {})) {
    if (!l.offen) continue;
    pub[id] = { name: l.name, bild: l.bild, waren: (l.waren || []).filter((w) => w.aus).map((w) => ({ id: w.id, n: w.n, k: w.k, fx: w.fx || '', d: w.d || '', q: w.q || 1, preis: w.preisZeigen && w.preis ? w.preis : null })) };
  }
  const laden = pub[mkWahl] ? mkWahl : Object.keys(pub)[0] || null;
  const warOffen = !!(stand.markt && stand.markt.offen);
  stand.markt = { offen: offen === undefined ? warOffen : offen, laden, laeden: pub, t: Date.now() };
  senden('stand', { markt: stand.markt });
  planeSpeichern();
  if (offen !== undefined && offen !== warOffen) tresenSL({ offen });   // Tresen auf/zu für die Apps
  marktZeigen();
}
function marktZeigen() {
  const m = stand.markt, offen = !!(m && m.offen);
  $('markt').classList.toggle('offen', offen);
  $('btnMarkt').classList.toggle('an', offen);
  if (!offen) return;
  const sl = istSL && !tischModus;
  if (sl && !laeden) { laedenLaden().then(marktZeigen); return; }
  if (!tresen) tresenLaden();
  const ids = Object.keys(m.laeden || {});
  if (sl && laeden && laeden[mkWahl]) mkAktiv = mkWahl;
  else if (!mkAktiv || !ids.includes(mkAktiv) || m.laden !== mkVorher) mkAktiv = m.laden;   // wechselt die Spielleitung den Laden, gehen alle mit
  mkVorher = m.laden;
  const l = sl && laeden && laeden[mkAktiv] ? laeden[mkAktiv] : (m.laeden || {})[mkAktiv];
  $('mkLaeden').innerHTML = (sl && laeden ? Object.entries(laeden) : Object.entries(m.laeden || {}))
    .map(([id, x]) => `<button data-laden="${esc(id)}" class="${id === mkAktiv ? 'an' : ''}">${esc(x.name || 'Laden')}${sl && !x.offen ? ' (zu)' : ''}</button>`).join('');
  $('mkBild').style.backgroundImage = l && l.bild ? `url("${l.bild}")` : 'none';
  $('mkName').textContent = l ? l.name || '' : 'Gerade hat kein Laden offen';
  const waren = l ? (l.waren || []).filter((w) => w.aus) : [];
  $('mkTheke').innerHTML = waren.length ? waren.map((w) => {
    const preis = sl ? (w.preis ? `<span class="mk-preis${w.preisZeigen ? '' : ' offen-preis'}">${esc(w.preis)}${w.preisZeigen ? '' : ' 🔒'}</span>` : '')
      : (w.preis ? `<span class="mk-preis">${esc(w.preis)}</span>` : '');
    return `<div class="mk-ware${mkGross === w.id ? ' gross' : ''}" data-ware="${esc(w.id)}">${preis}
      <div class="mk-ic">${MK_ICON[w.k] || '👝'}</div><div class="mk-wn">${esc(w.n || 'Ware')}${(w.q || 1) > 1 ? ' <small>×' + w.q + '</small>' : ''}</div>
      <div class="mk-wk">${esc(mkArtName(w.k))}</div>${w.fx ? `<div class="mk-wfx">${esc(w.fx)}</div>` : ''}${w.d ? `<div class="mk-wd">${esc(w.d)}</div>` : ''}</div>`;
  }).join('') : `<div class="mk-leer">${sl ? 'Rechts unter „Ware suchen“ etwas in die Auslage legen.' : 'Der Händler hat gerade nichts ausgelegt.'}</div>`;
  if (sl) marktSLZeigen();
  tresenZeigen();
}
$('mkLaeden').addEventListener('click', (e) => {
  const b = e.target.closest('[data-laden]'); if (!b) return;
  mkAktiv = b.dataset.laden;
  if (istSL && !tischModus) { mkWahl = mkAktiv; marktVeroeffentlichen(); } else marktZeigen();
});
$('mkTheke').addEventListener('click', (e) => {
  const w = e.target.closest('[data-ware]'); if (!w) return;
  mkGross = mkGross === w.dataset.ware ? null : w.dataset.ware; marktZeigen();
});

// --- Tresen ---
let tresen = null;
async function tresenLaden() {
  const r = await vtt('tresen', { art: 'holen', raum: raumId });
  if (r && r.tresen) { tresen = r.tresen; tresenZeigen(); }
}
async function tresenSL(daten) {
  const r = await vtt('tresen', { art: 'sl', raum: raumId, ...daten });
  if (r && r.tresen) { tresen = r.tresen; tresenZeigen(); }
  else if (r && r.error) status('Tresen: ' + (r.error.message || r.error));
  return r;
}
function tresenEmpfangen(t) {
  // Live-Nachrichten tragen nur freigegebene Werte – die Spielleitung holt den vollen Stand nach
  if (istSL && !tischModus && !t.voll) { tresenLaden(); return; }
  tresen = t; tresenZeigen();
}
function tresenZeigen() {
  const el = $('mkTresen'), t = tresen;
  if (!t || !stand.markt || !stand.markt.offen) { el.innerHTML = ''; return; }
  const sl = istSL && !tischModus, ich = ichId || 'tisch';
  const gruppe = t.gruppe || [], gekauft = (t.gekauft || []);
  let h = '';
  // Händler: was gerade in der Auslage liegt (alles davon ist Verhandlungsmasse)
  const m = stand.markt, lPub = (m.laeden || {})[mkAktiv];
  const waren = sl && laeden && laeden[mkAktiv] ? (laeden[mkAktiv].waren || []).filter((w) => w.aus) : (lPub ? lPub.waren || [] : []);
  const links = waren.map((w) => {
    const preis = sl ? (w.preis ? `<span class="hd-wert">${esc(w.preis)}${w.preisZeigen ? '' : ' 🔒'}</span>` : '') : (w.preis ? `<span class="hd-wert">${esc(w.preis)}</span>` : '');
    return `<div class="hd-ding"><b>${MK_ICON[w.k] || '👝'} ${esc(w.n)}${(w.q || 1) > 1 ? ' ×' + w.q : ''}</b>${preis}</div>`;
  }).join('') || '<div class="hd-leer">Nichts ausgelegt.</div>';
  const rechts = gruppe.map((g) => {
    const was = g.muenzen ? `💰 ${esc(muenzText(g.muenzen))}` : `${MK_ICON[g.k] || '👝'} ${esc(g.n)}${g.q > 1 ? ' ×' + g.q : ''}`;
    const wert = g.muenzen ? '' : sl
      ? `<span class="hd-wert"><input data-tr-wert="${esc(g.id)}" value="${esc(g.wert || '')}" placeholder="Wert" title="System: ${esc(wertText(g.pr) || '?')}"><button data-tr-sicht="${esc(g.id)}" title="${g.wertSichtbar ? 'Für alle sichtbar' : 'Nur für dich'}">${g.wertSichtbar ? '👁' : '🔒'}</button></span>`
      : (g.wert ? `<span class="hd-wert">${esc(g.wert)}</span>` : '');
    const zurueck = sl || g.von === ich ? `<button data-tr-zurueck="${esc(g.id)}" title="Zurücknehmen">×</button>` : '';
    const sys = sl && !g.muenzen ? ' · System ' + esc(wertText(g.pr) || '?') : '';
    return `<div class="hd-ding"><b>${was}</b><span class="hd-sys">${esc(g.name)}${sys}</span>${wert}${zurueck}</div>`;
  }).join('') || '<div class="hd-leer">Noch nichts. In der App bei einem Item oder im Geldsack „Zum Handeln“.</div>';
  if (waren.length || gruppe.length || sl) {
    h += `<div class="hd-spalten"><div class="hd-seite"><div class="hd-titel"><span>Händler gibt</span></div>${links}</div>`
      + `<div class="hd-seite"><div class="hd-titel"><span>Ihr gebt</span></div>${rechts}</div></div>`;
  }
  if (gekauft.length) {
    const ichKann = !sl && !tischModus && ichId;
    h += `<div class="hd-seite" style="margin-top:8px"><div class="hd-titel"><span>Gekauft – nehmt euch, was euch gehört</span>${sl ? '<button data-tr-leeren class="btn klein">Liste leeren</button>' : ''}</div>`
      + gekauft.map((w) => `<div class="hd-ding"><b>${MK_ICON[w.k] || '👝'} ${esc(w.n)}${w.q > 1 ? ' ×' + w.q : ''}</b>${w.genommen ? `<span class="hd-sys">hat ${esc(w.genommen)}</span>` : ichKann ? `<button class="btn klein primaer" data-tr-nehmen="${esc(w.id)}">Nehmen</button>` : '<span class="hd-sys">liegt bereit</span>'}</div>`).join('') + '</div>';
  }
  el.innerHTML = h ? `<div class="hd">${h}</div>` : '';
}
$('mkTresen').addEventListener('change', (e) => {
  const i = e.target.closest('[data-tr-wert]'); if (!i || !istSL || !tresen) return;
  const g = tresen.gruppe.find((x) => x.id === i.dataset.trWert); if (!g) return;
  tresenSL({ werte: { [g.id]: { wert: i.value.trim(), wertSichtbar: !!g.wertSichtbar } } });
});
$('mkTresen').addEventListener('click', async (e) => {
  const sicht = e.target.closest('[data-tr-sicht]');
  if (sicht && istSL && tresen) { const g = tresen.gruppe.find((x) => x.id === sicht.dataset.trSicht); if (g) tresenSL({ werte: { [g.id]: { wert: g.wert, wertSichtbar: !g.wertSichtbar } } }); return; }
  const zur = e.target.closest('[data-tr-zurueck]');
  if (zur) { const r = await vtt('tresen', { art: 'zuruecknehmen', id: zur.dataset.trZurueck, raum: raumId }); if (r && r.tresen) { tresen = r.tresen; tresenZeigen(); status('Geht zurück in die App.'); } return; }
  const nimm = e.target.closest('[data-tr-nehmen]');
  if (nimm) {
    nimm.disabled = true;
    const r = await vtt('tresen', { art: 'nehmen', id: nimm.dataset.trNehmen, name: meinName() });
    if (r && r.ok) { tresen = r.tresen; tresenZeigen(); status('Landet gleich in deiner App.'); }
    else { nimm.disabled = false; status(r && r.grund === 'weg' ? 'Das hat sich schon jemand genommen.' : 'Ging nicht.'); }
    return;
  }
  if (e.target.closest('[data-tr-leeren]')) tresenSL({ gekauftLeeren: true });
});
$('mkHandschlag').onclick = async () => {
  const l = laeden[mkWahl]; if (!l) return;
  const waren = (l.waren || []).filter((w) => w.aus);
  if (!waren.length && !(tresen && tresen.gruppe && tresen.gruppe.length)) { status('Auf dem Tresen liegt nichts.'); return; }
  const r = await tresenSL({ handschlag: true, waren: waren.map((w) => ({ code: w.code, n: w.n, k: w.k, q: w.q || 1 })) });
  if (!r || !r.ok) return;
  // Verkauftes raus aus dem Laden, Angekauftes ins Lager (mit Systemwert als Preis)
  l.waren = (l.waren || []).filter((w) => !w.aus);
  for (const g of r.angekauft || []) l.waren.push({ id: 'w-' + crypto.randomUUID().slice(0, 8), code: g.code, n: g.n, k: g.k, fx: '', d: '', q: g.q || 1, preis: g.wert || wertText(g.pr), preisZeigen: false, aus: false });
  const geld = {}; for (const g of r.bezahlt || []) for (const k of ['gf', 'tt', 'kl', 'mu']) geld[k] = (geld[k] || 0) + (g.muenzen[k] || 0);
  laedenSichern(); marktVeroeffentlichen();
  status('Handschlag!' + (muenzText(geld) ? ' Bezahlt: ' + muenzText(geld) + '.' : '') + ' Jetzt nimmt sich jeder seine Sachen.');
};
$('mkZurueck').onclick = () => tresenSL({ alleszurueck: true }).then(() => status('Alles vom Tresen geht zurück in die Apps.'));

// --- Ware suchen: Katalog (sl/katalog.json) und eigene Sammlung (kv „sl:schmiede“) ---
let katalog = null, sammlungItems = [];
async function katalogLaden() {
  if (katalog) return;
  try { katalog = await (await fetch('sl/katalog.json?v=' + VERSION)).json(); } catch (e) { katalog = []; }
  try {
    const { data } = await db.from('kv').select('wert').eq('id', 'sl:schmiede').maybeSingle();
    const o = JSON.parse((data && data.wert) || '{}'); sammlungItems = Array.isArray(o.items) ? o.items : [];
  } catch (e) { sammlungItems = []; }
}
function katalogItem(r) {   // Katalogzeile → Item wie in der App (ivKatItem)
  const [n, k, sm, img, gr, pr, g, , d, mg, pk] = r;
  const it = { n, k, img: { pre: img }, q: 1, gr };
  if (d) it.d = d; if (sm) it.sm = { typ: sm }; if (pr) it.pr = pr;
  const M = String(mg || '').match(/^([\d.]+)(m|g)?$/);
  if (M) { if (M[2]) { it.me = { u: M[2], v: +M[1] }; delete it.q; } else it.q = +M[1]; }
  if (g && !(it.me && it.me.u === 'g')) it.g = g;
  if (pk > 1 && !it.me) it.pk = pk;
  return it;
}
function katalogSuchen() {
  const q = $('mkSuche').value.trim().toLowerCase();
  if (q.length < 2) { $('mkTreffer').innerHTML = ''; return; }
  const treffer = [];
  sammlungItems.forEach((it, i) => { if (String(it.n || '').toLowerCase().includes(q)) treffer.push({ quelle: 's', i, n: it.n, gr: ITEM_ARTEN.find((a) => a[0] === it.k)?.[1] || '', pr: it.pr }); });
  (katalog || []).forEach((r, i) => { if ((r[0] + ' ' + r[4]).toLowerCase().includes(q)) treffer.push({ quelle: 'k', i, n: r[0], gr: r[4], pr: r[5] }); });
  $('mkTreffer').innerHTML = treffer.slice(0, 40).map((t) => `<button class="mk-treffer" data-q="${t.quelle}" data-i="${t.i}"><b>${esc(t.n)}</b><span>${esc(t.gr || '')}${t.pr ? ' · ' + esc(wertText(t.pr)) : ''}</span></button>`).join('')
    || '<div class="hinweis">Nichts gefunden.</div>';
}
$('mkSuche').addEventListener('focus', () => katalogLaden());
$('mkSuche').addEventListener('input', async () => { await katalogLaden(); katalogSuchen(); });
// Auswählen → anpassen (z. B. aus dem Goldring einen verzauberten Holzring machen) → in die Auslage
$('mkEtArt').innerHTML = ITEM_ARTEN.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
let mkEntwurf = null;   // { it, wareId? }
function entwurfOeffnen(it, ware) {
  mkEntwurf = { it, wareId: ware ? ware.id : null };
  $('mkEtTitel').textContent = ware ? 'Ware bearbeiten' : 'Für die Auslage anpassen';
  $('mkEtOk').textContent = ware ? 'Übernehmen' : 'In die Auslage';
  $('mkEtName').value = it.n || ''; $('mkEtArt').value = it.k || 'sonst';
  $('mkEtAnzahl').value = it.me ? 1 : (it.q || 1); $('mkEtAnzahl').disabled = !!it.me;
  $('mkEtPreis').value = ware ? (ware.preis || '') : (it.pr ? wertText(it.me ? it.pr : it.pr * (it.q || 1)) : '');
  $('mkEtEffekt').value = it.fx || ''; $('mkEtText').value = it.d || '';
  $('mkEntwurf').classList.add('offen');
  $('mkTreffer').innerHTML = ''; $('mkSuche').value = '';
  $('mkEtName').focus();
}
function entwurfZu() { mkEntwurf = null; $('mkEntwurf').classList.remove('offen'); }
$('mkTreffer').addEventListener('click', (e) => {
  const b = e.target.closest('[data-q]'); if (!b) return;
  const it = b.dataset.q === 'k' ? katalogItem(katalog[+b.dataset.i]) : JSON.parse(JSON.stringify(sammlungItems[+b.dataset.i]));
  delete it.id; delete it.on; delete it.wear;
  entwurfOeffnen(it, null);
});
$('mkEtWeg').onclick = entwurfZu;
$('mkEtOk').onclick = () => {
  const l = laeden[mkWahl]; if (!l || !mkEntwurf) return;
  const it = { ...mkEntwurf.it, n: $('mkEtName').value.trim() || 'Ware', k: $('mkEtArt').value };   // Bild, Werte, Gewicht bleiben
  if (!it.me) { const q = Math.max(1, parseInt($('mkEtAnzahl').value, 10) || 1); if (q > 1) it.q = q; else delete it.q; }
  const fx = $('mkEtEffekt').value.trim(), d = $('mkEtText').value.trim();
  if (fx) it.fx = fx; else delete it.fx;
  if (d) it.d = d; else delete it.d;
  delete it.pr;
  const daten = { code: 'AB0:' + b64Utf8(JSON.stringify({ v: 1, i: [it] })), n: it.n, k: it.k, fx: it.fx || '', d: it.d || '', q: it.q || 1, preis: $('mkEtPreis').value.trim() };
  const alt = mkEntwurf.wareId && l.waren.find((w) => w.id === mkEntwurf.wareId);
  if (alt) Object.assign(alt, daten);
  else l.waren.push({ id: 'w-' + crypto.randomUUID().slice(0, 8), ...daten, preisZeigen: false, aus: true });
  entwurfZu(); laedenSichern(); marktVeroeffentlichen();
};

// --- Spielleitung: Laden und Auslage ---
function marktSLZeigen() {
  if (!laeden) return;
  $('mkWahl').innerHTML = Object.entries(laeden).map(([id, l]) => `<option value="${esc(id)}">${esc(l.name || 'Laden')}${l.offen ? '' : ' (zu)'}</option>`).join('');
  $('mkWahl').value = mkWahl;
  const l = laeden[mkWahl]; if (!l) return;
  if (document.activeElement !== $('mkLadenName')) $('mkLadenName').value = l.name || '';
  $('mkOffen').checked = !!l.offen;
  const zeile = (w, lager) => `<div class="mk-zeile" data-w="${esc(w.id)}"><div class="mk-z1"><b>${MK_ICON[w.k] || '👝'} ${esc(w.n)}${(w.q || 1) > 1 ? ' ×' + w.q : ''}</b>`
    + (lager ? `<button data-mk="auslegen">Auslegen</button>`
      : `<input data-mk="preis" value="${esc(w.preis || '')}" placeholder="Preis"><button data-mk="pz" title="${w.preisZeigen ? 'Preis für alle sichtbar' : 'Preis nur für dich'}">${w.preisZeigen ? '👁' : '🔒'}</button>`)
    + `<button data-mk="bearb" title="Bearbeiten">✎</button><button data-mk="weg" title="${lager ? 'Wegwerfen' : 'Aus der Auslage ins Lager'}">×</button></div></div>`;
  const aus = (l.waren || []).filter((w) => w.aus), lager = (l.waren || []).filter((w) => !w.aus);
  $('mkWaren').innerHTML = aus.map((w) => zeile(w, false)).join('') || '<div class="hinweis">Noch leer.</div>';
  $('mkLager').innerHTML = lager.map((w) => zeile(w, true)).join('');
  $('mkLagerKopf').style.display = lager.length ? '' : 'none';
}
function wareVon(el) { const z = el.closest('[data-w]'); const l = laeden[mkWahl]; return z && l ? [l, l.waren.find((w) => w.id === z.dataset.w)] : []; }
for (const box of ['mkWaren', 'mkLager']) {
  $(box).addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-mk]'); if (!b) return;
    const [l, w] = wareVon(b); if (!w) return;
    if (b.dataset.mk === 'pz') w.preisZeigen = !w.preisZeigen;
    if (b.dataset.mk === 'auslegen') w.aus = true;
    if (b.dataset.mk === 'weg') { if (w.aus) w.aus = false; else l.waren = l.waren.filter((x) => x !== w); }
    if (b.dataset.mk === 'bearb') {
      const pkg = await codeLesen(w.code);
      entwurfOeffnen(pkg && pkg.i[0] ? pkg.i[0] : { n: w.n, k: w.k, q: w.q, fx: w.fx, d: w.d }, w);
      $('mkEntwurf').scrollIntoView({ block: 'nearest' });
      return;
    }
    laedenSichern(); marktVeroeffentlichen();
  });
}
$('mkWaren').addEventListener('change', (e) => {
  const i = e.target.closest('input[data-mk="preis"]'); if (!i) return;
  const [, w] = wareVon(i); if (!w) return;
  w.preis = i.value.trim(); laedenSichern(); marktVeroeffentlichen();
});
$('mkWahl').onchange = () => { mkWahl = $('mkWahl').value; marktVeroeffentlichen(); };
$('mkLadenName').onchange = () => { laeden[mkWahl].name = $('mkLadenName').value.trim() || 'Laden'; laedenSichern(); marktVeroeffentlichen(); };
$('mkOffen').onchange = () => { laeden[mkWahl].offen = $('mkOffen').checked; laedenSichern(); marktVeroeffentlichen(); };
$('mkNeu').onclick = () => {
  const id = 'ld-' + crypto.randomUUID().slice(0, 8);
  laeden[id] = { name: 'Neuer Laden', bild: '', offen: true, waren: [] };
  mkWahl = id; laedenSichern(); marktVeroeffentlichen();
  $('mkLadenName').focus(); $('mkLadenName').select();
};
$('mkLadenWeg').onclick = () => {
  if ($('mkLadenWeg').dataset.sicher !== '1') { $('mkLadenWeg').dataset.sicher = '1'; $('mkLadenWeg').textContent = 'Sicher?'; setTimeout(() => { $('mkLadenWeg').dataset.sicher = ''; $('mkLadenWeg').textContent = 'Löschen'; }, 4000); return; }
  delete laeden[mkWahl]; mkWahl = Object.keys(laeden)[0] || null;
  if (!mkWahl) { mkWahl = 'ld-' + crypto.randomUUID().slice(0, 8); laeden[mkWahl] = { name: 'Neuer Laden', bild: '', offen: true, waren: [] }; }
  laedenSichern(); marktVeroeffentlichen();
};
$('mkBildWahl').onclick = async () => {
  const datei = await dateiWaehlen(); if (!datei) return;
  status('Bild wird hochgeladen …');
  try { const r = await kartenBildHochladen(datei); laeden[mkWahl].bild = r.url; laedenSichern(); marktVeroeffentlichen(); status('Bild gesetzt.'); }
  catch (err) { status(err.message); }
};
$('btnMarkt').onclick = async () => {
  await laedenLaden();
  const auf = !(stand.markt && stand.markt.offen);
  marktVeroeffentlichen(auf);
  if (auf) $('mkSL').classList.add('offen');
};
$('mkZu').onclick = () => marktVeroeffentlichen(false);
$('mkSLZu').onclick = () => $('mkSL').classList.remove('offen');
$('mkSLAuf').onclick = async () => { await laedenLaden(); $('mkSL').classList.toggle('offen'); marktZeigen(); };

// ---------- Texte auf Pergament ----------
// Nur die Spielleitung legt an und bearbeitet. Neu angelegte Texte sind erst nur für sie sichtbar.
// Erste Zeile = Überschrift (Schrift der App), der Rest Fließtext.
const textEls = new Map();
let textGewaehlt = null, textBearbeitet = null;
function textSetzen(id, aenderung) {
  merke('texte', id);
  stand.texte[id] = { ...(stand.texte[id] || {}), ...aenderung, t: Date.now() };
  stapelSenden('texte', id, stand.texte[id]);
  planeSpeichern();
  texteZeigen();
}
function textInhalt(text) {
  const zeilen = String(text || '').split('\n');
  const kopf = zeilen.shift().trim(), rest = zeilen.join('\n').trim();
  return (kopf ? `<h3>${esc(kopf)}</h3>` : '') + (rest ? `<p>${esc(rest)}</p>` : '');
}
function texteZeigen() {
  const sl = istSL && !tischModus, da = new Set();
  for (const [id, x] of Object.entries(stand.texte)) {
    if (!x || x.entfernt || (!x.sichtbar && !sl)) continue;
    da.add(id);
    let el = textEls.get(id);
    if (!el) { el = document.createElement('div'); el.dataset.id = id; $('texte').appendChild(el); textEls.set(id, el); }
    el.className = 'vtt-text' + (x.sichtbar ? '' : ' versteckt') + (id === textGewaehlt && sl ? ' gewaehlt' : '') + (!String(x.text || '').trim() ? ' leer' : '');
    el.style.left = x.x + 'px'; el.style.top = x.y + 'px'; el.style.width = (x.breite || 240) + 'px';
    if (textBearbeitet === id) continue;
    el.innerHTML = (String(x.text || '').trim() ? textInhalt(x.text) : '<p>Doppelklick zum Schreiben</p>')
      + (sl ? `<div class="vt-leiste"><button data-vt="sicht">${x.sichtbar ? 'Für alle sichtbar' : 'Nur für mich'}</button><button data-vt="schmal" title="schmaler">−</button><button data-vt="breit" title="breiter">+</button><button data-vt="text">Bearbeiten</button><button data-vt="weg" class="gefahr">Löschen</button></div>` : '');
  }
  for (const [id, el] of textEls) if (!da.has(id)) { el.remove(); textEls.delete(id); }
}
function textBearbeiten(id) {
  const el = textEls.get(id), x = stand.texte[id]; if (!el || !x) return;
  textBearbeitet = id;
  el.innerHTML = '<textarea placeholder="Erste Zeile: Überschrift&#10;Darunter der Text"></textarea>';
  const ta = el.querySelector('textarea');
  ta.value = x.text || ''; ta.style.height = Math.max(90, el.clientHeight - 30) + 'px';
  ta.focus();
  const fertig = () => { if (textBearbeitet !== id) return; textBearbeitet = null; if (ta.value !== (x.text || '')) textSetzen(id, { text: ta.value }); else texteZeigen(); };
  ta.addEventListener('blur', fertig);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); ta.blur(); } });
  ta.addEventListener('pointerdown', (e) => e.stopPropagation());
}
$('btnText').onclick = () => {
  werkzeug('normal');
  const a = brett.ansicht(), id = 'tx-' + crypto.randomUUID().slice(0, 8);
  textGewaehlt = id;
  textSetzen(id, { x: Math.round(a.cx - 120), y: Math.round(a.cy - 50), breite: 240, text: '', sichtbar: false, entfernt: false });
  textBearbeiten(id);
};
// Ziehen, Auswählen und die kleine Leiste (nur Spielleitung; das Brett bekommt diese Zeiger nicht)
$('texte').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.vtt-text'); if (!el || !istSL || tischModus) return;
  e.stopPropagation();
  const id = el.dataset.id, x = stand.texte[id]; if (!x) return;
  const knopf = e.target.closest('[data-vt]');
  if (knopf) {
    e.preventDefault();
    const a = knopf.dataset.vt;
    if (a === 'sicht') textSetzen(id, { sichtbar: !x.sichtbar });
    if (a === 'breit') textSetzen(id, { breite: Math.min(900, (x.breite || 240) + 40) });
    if (a === 'schmal') textSetzen(id, { breite: Math.max(120, (x.breite || 240) - 40) });
    if (a === 'text') textBearbeiten(id);
    if (a === 'weg') { textGewaehlt = null; textSetzen(id, { entfernt: true }); }
    return;
  }
  if (textBearbeitet === id) return;
  textGewaehlt = id; texteZeigen();
  const start = brett.zuWelt(e.clientX, e.clientY), x0 = x.x, y0 = x.y;
  let bewegt = false;
  el.setPointerCapture(e.pointerId);
  const zug = (ev) => {
    const w = brett.zuWelt(ev.clientX, ev.clientY);
    const nx = Math.round(x0 + w.x - start.x), ny = Math.round(y0 + w.y - start.y);
    if (!bewegt && Math.hypot(nx - x0, ny - y0) < 3) return;
    bewegt = true; el.style.left = nx + 'px'; el.style.top = ny + 'px';
  };
  const los = (ev) => {
    el.removeEventListener('pointermove', zug); el.removeEventListener('pointerup', los); el.removeEventListener('pointercancel', los);
    if (!bewegt) return;
    const w = brett.zuWelt(ev.clientX, ev.clientY);
    textSetzen(id, { x: Math.round(x0 + w.x - start.x), y: Math.round(y0 + w.y - start.y) });
  };
  el.addEventListener('pointermove', zug); el.addEventListener('pointerup', los); el.addEventListener('pointercancel', los);
});
$('texte').addEventListener('dblclick', (e) => {
  const el = e.target.closest('.vtt-text'); if (!el || !istSL || tischModus || e.target.closest('[data-vt]')) return;
  e.stopPropagation(); textBearbeiten(el.dataset.id);
});
// Klick daneben: Auswahl weg
$('flaeche').addEventListener('pointerdown', (e) => {
  if (textGewaehlt && !e.target.closest('.vtt-text')) { textGewaehlt = null; texteZeigen(); }
}, true);

// ---------- Gelände malen und frei zeichnen ----------
const gelEinst = { typ: 'feuer', r: 0 };
const zeEinst = { farbe: '#e2685e', breite: 7, radierer: false };
let gelLetztes = null;   // zuletzt bemaltes Feld im laufenden Strich
let strich = null;       // { id, pts, el } – Strich, der gerade gezeichnet wird

const darfZeichnen = () => !tischModus && (istSL || !!stand.raster.spielerZeichnen);
const darfStrich = (z) => istSL || (z && z.von === (ichId || 'tisch'));

function pinselZug(p, phase) {
  if (phase === 'start') gruppeFest = true;
  if (brett.modus === 'gelaende' && istSL) gelaendeMalen(p, phase);
  if (brett.modus === 'zeichnen' && darfZeichnen()) {
    if (zeEinst.radierer) stricheWischen(p);
    else strichZiehen(p, phase);
  }
  if (phase === 'ende') {
    gruppeFest = false;
    offeneGruppe = null;
    gelLetztes = null;
    planeSpeichern(true);
  }
}

function gelaendeFeld(i, j) {
  for (let di = -gelEinst.r; di <= gelEinst.r; di++) {
    for (let dj = -gelEinst.r; dj <= gelEinst.r; dj++) {
      const k = (i + di) + ',' + (j + dj);
      const alt = stand.gelaende[k];
      const typ = gelEinst.typ || null;
      if ((alt && alt.typ || null) === typ) continue;
      merke('gelaende', k);
      stand.gelaende[k] = { typ, t: Date.now() };
      stapelSenden('gelaende', k, stand.gelaende[k]);
    }
  }
}
function gelaendeMalen(p, phase) {
  const i = Math.round(p.x / FELD), j = Math.round(p.y / FELD);
  if (phase === 'ende') return;
  // Felder zwischen dem letzten und dem aktuellen Punkt mitnehmen (schnelles Ziehen)
  const von = gelLetztes || { i, j };
  const schritte = Math.max(Math.abs(i - von.i), Math.abs(j - von.j), 1);
  for (let s = 1; s <= schritte; s++) {
    gelaendeFeld(Math.round(von.i + ((i - von.i) * s) / schritte), Math.round(von.j + ((j - von.j) * s) / schritte));
  }
  if (!gelLetztes) gelaendeFeld(i, j);
  gelLetztes = { i, j };
  gelaendeZeigen();
}

const gelEls = new Map();
function gelaendeZeigen() {
  const da = new Set();
  for (const [k, g] of Object.entries(stand.gelaende)) {
    if (!g || !g.typ) continue;
    da.add(k);
    let el = gelEls.get(k);
    if (!el) {
      const [i, j] = k.split(',').map(Number);
      el = document.createElement('div');
      el.style.left = (i * FELD - FELD / 2) + 'px';
      el.style.top = (j * FELD - FELD / 2) + 'px';
      el.style.animationDelay = -(((i * 7 + j * 13) % 9 + 9) % 9) / 10 + 's';
      $('gelaende').appendChild(el);
      gelEls.set(k, el);
    }
    el.className = 'gel gel-' + g.typ;
  }
  for (const [k, el] of gelEls) if (!da.has(k)) { el.remove(); gelEls.delete(k); }
}

const strichPfad = (pts) => 'M' + pts.map((q) => q[0] + ' ' + q[1]).join(' L') + (pts.length === 1 ? ' l0.01 0' : '');
function strichEl(farbe, breite) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  el.setAttribute('stroke', farbe);
  el.setAttribute('stroke-width', breite);
  $('zeichnungen').appendChild(el);
  return el;
}
function strichZiehen(p, phase) {
  const q = [Math.round(p.x), Math.round(p.y)];
  if (phase === 'start') {
    strich = { id: 'z-' + crypto.randomUUID().slice(0, 8), pts: [q], el: strichEl(zeEinst.farbe, zeEinst.breite) };
  } else if (strich) {
    const l = strich.pts[strich.pts.length - 1];
    if (Math.hypot(q[0] - l[0], q[1] - l[1]) >= 3 || phase === 'ende') strich.pts.push(q);
  }
  if (!strich) return;
  strich.el.setAttribute('d', strichPfad(strich.pts));
  if (phase === 'ende') {
    const s = strich;
    strich = null;
    s.el.remove();
    merke('zeichnungen', s.id);
    stand.zeichnungen[s.id] = { pts: s.pts, farbe: zeEinst.farbe, breite: zeEinst.breite, von: ichId || 'tisch', t: Date.now() };
    stapelSenden('zeichnungen', s.id, stand.zeichnungen[s.id]);
    zeichnungenZeigen();
  }
}
function stricheWischen(p) {
  const r = 10 / brett.zoom;
  let weg = false;
  for (const [id, z] of Object.entries(stand.zeichnungen)) {
    if (!z || z.entfernt || !darfStrich(z)) continue;
    if (!z.pts.some((q) => Math.hypot(q[0] - p.x, q[1] - p.y) < r + z.breite / 2)) continue;
    merke('zeichnungen', id);
    stand.zeichnungen[id] = { ...z, entfernt: true, t: Date.now() };
    stapelSenden('zeichnungen', id, stand.zeichnungen[id]);
    weg = true;
  }
  if (weg) zeichnungenZeigen();
}

const strichEls = new Map();
function zeichnungenZeigen() {
  const da = new Set();
  for (const [id, z] of Object.entries(stand.zeichnungen)) {
    if (!z || z.entfernt || !Array.isArray(z.pts) || !z.pts.length) continue;
    da.add(id);
    let el = strichEls.get(id);
    if (!el) { el = strichEl(z.farbe, z.breite); strichEls.set(id, el); }
    el.setAttribute('d', strichPfad(z.pts));
  }
  for (const [id, el] of strichEls) if (!da.has(id)) { el.remove(); strichEls.delete(id); }
}

// Menüs
function pinselMenueFuellen() {
  for (const b of document.querySelectorAll('#gelTyp [data-typ]')) b.classList.toggle('an', b.dataset.typ === gelEinst.typ);
  for (const b of document.querySelectorAll('#gelGroesse [data-r]')) b.classList.toggle('an', Number(b.dataset.r) === gelEinst.r);
  for (const b of document.querySelectorAll('#zeFarben [data-farbe]')) b.classList.toggle('an', !zeEinst.radierer && b.dataset.farbe === zeEinst.farbe);
  for (const b of document.querySelectorAll('#zeBreite [data-b]')) b.classList.toggle('an', Number(b.dataset.b) === zeEinst.breite);
  $('zeRadierer').classList.toggle('an', zeEinst.radierer);
  $('zeSpieler').checked = !!stand.raster.spielerZeichnen;
}
for (const b of document.querySelectorAll('#gelTyp [data-typ]')) b.onclick = () => { gelEinst.typ = b.dataset.typ; pinselMenueFuellen(); };
for (const b of document.querySelectorAll('#gelGroesse [data-r]')) b.onclick = () => { gelEinst.r = Number(b.dataset.r); pinselMenueFuellen(); };
for (const b of document.querySelectorAll('#zeFarben [data-farbe]')) b.onclick = () => { zeEinst.farbe = b.dataset.farbe; zeEinst.radierer = false; pinselMenueFuellen(); };
for (const b of document.querySelectorAll('#zeBreite [data-b]')) b.onclick = () => { zeEinst.breite = Number(b.dataset.b); zeEinst.radierer = false; pinselMenueFuellen(); };
$('zeRadierer').onclick = () => { zeEinst.radierer = !zeEinst.radierer; pinselMenueFuellen(); };
$('gelAlleWeg').onclick = () => {
  for (const [k, g] of Object.entries(stand.gelaende)) {
    if (!g || !g.typ) continue;
    merke('gelaende', k);
    stand.gelaende[k] = { typ: null, t: Date.now() };
    stapelSenden('gelaende', k, stand.gelaende[k]);
  }
  gelaendeZeigen();
  planeSpeichern();
};
function stricheLoeschen(nurMeine) {
  for (const [id, z] of Object.entries(stand.zeichnungen)) {
    if (!z || z.entfernt || (nurMeine && z.von !== (ichId || 'tisch'))) continue;
    merke('zeichnungen', id);
    stand.zeichnungen[id] = { ...z, entfernt: true, t: Date.now() };
    stapelSenden('zeichnungen', id, stand.zeichnungen[id]);
  }
  zeichnungenZeigen();
  planeSpeichern(true);
}
$('zeMeineWeg').onclick = () => stricheLoeschen(true);
$('zeAlleWeg').onclick = () => { if (istSL) stricheLoeschen(false); };
$('zeSpieler').onchange = (e) => rasterSetzen({ spielerZeichnen: e.target.checked });
pinselMenueFuellen();

// ---------- Flächen (Kreis, Rechteck, Kegel) ----------
// Maße wie in der Charakterbogen-App:
//   Kreis      „3m Durchmesser“ oder „1m Radius“
//   Rechteck   „1x4m“  = Breite × Länge
//   Kegel      „5x3m Kegel“ = 5 m lang, am Ende 3 m breit
// Geht die Fläche von einem Token aus, liegt ein Kreis mit ihm in der Mitte,
// Rechteck und Kegel beginnen am Rand des Tokens (im Feld davor).
const flEinst = { typ: 'kegel', a: 5, b: 3, kreisArt: 'durchmesser', farbe: '#e2685e' };

function flaecheParsen(text) {
  const s = String(text || '').trim();
  const zahl = (v) => parseFloat(String(v).replace(',', '.'));
  let m;
  if ((m = s.match(/^([\d,.]+)\s*(m|km)\s*(Radius|Durchmesser|Umkreis|Kugel)/i))) {
    const f = m[2].toLowerCase() === 'km' ? 1000 : 1;
    return { typ: 'kreis', a: zahl(m[1]) * f, kreisArt: /durchmesser/i.test(m[3]) ? 'durchmesser' : 'radius' };
  }
  if ((m = s.match(/^([\d,.]+)\s*x\s*([\d,.]+)(?:\s*x\s*([\d,.]+))?\s*(m|km)(\s*Kegel)?/i))) {
    const f = m[4].toLowerCase() === 'km' ? 1000 : 1;
    return { typ: m[5] ? 'kegel' : 'rechteck', a: zahl(m[1]) * f, b: zahl(m[2]) * f };
  }
  if ((m = s.match(/^([\d,.]+)\s*m²/))) {
    const seite = Math.sqrt(zahl(m[1]));
    return { typ: 'rechteck', a: seite, b: seite };
  }
  return null;
}

const fmtM = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
function flaecheText(f) {
  if (f.zauber) {
    const rest = !f.dauer ? null : kampfTeilnehmer.length ? zustandRest(f.dauer) : f.rest != null ? f.rest : f.dauer.dauer;
    return f.zauber + ' · ' + flaecheText({ ...f, zauber: '' }) + (rest != null ? ' · ' + rest + (rest === 1 ? ' Runde' : ' Runden') : f.runden && !f.dauer ? ' · ' + f.runden + ' Rd.' : '');
  }
  if (f.typ === 'kreis') return `${fmtM(f.a)}m ${f.kreisArt === 'durchmesser' ? 'Durchmesser' : 'Radius'}`;
  if (f.typ === 'kegel') return `${fmtM(f.a)}x${fmtM(f.b)}m Kegel`;
  return `${fmtM(f.a)}x${fmtM(f.b)}m`;
}

// Geometrie in Welt-Pixeln, dazu die getroffenen Felder (Feldmitte liegt in der Fläche)
function flaecheGeometrie(f, markiert = false) {
  const px = FELD / METER_PRO_FELD;
  const geo = { farbe: f.farbe || '#e2685e', text: flaecheText(f), markiert, zellen: [] };
  let drin;
  let box;
  if (f.typ === 'kreis') {
    const r = (f.kreisArt === 'durchmesser' ? f.a / 2 : f.a) * px;
    geo.kreis = { cx: f.x, cy: f.y, r };
    drin = (x, y) => Math.hypot(x - f.x, y - f.y) <= r + 0.01;
    box = [f.x - r, f.y - r, f.x + r, f.y + r];
  } else {
    const dx = Math.cos(f.winkel || 0), dy = Math.sin(f.winkel || 0);
    const qx = -dy, qy = dx;
    const sx = f.x + dx * (f.off || 0), sy = f.y + dy * (f.off || 0);
    const L = (f.typ === 'kegel' ? f.a : f.b) * px;
    const W = (f.typ === 'kegel' ? f.b : f.a) * px;
    const ex = sx + dx * L, ey = sy + dy * L;
    geo.punkte = f.typ === 'kegel'
      ? [{ x: sx, y: sy }, { x: ex + qx * W / 2, y: ey + qy * W / 2 }, { x: ex - qx * W / 2, y: ey - qy * W / 2 }]
      : [{ x: sx + qx * W / 2, y: sy + qy * W / 2 }, { x: ex + qx * W / 2, y: ey + qy * W / 2 },
         { x: ex - qx * W / 2, y: ey - qy * W / 2 }, { x: sx - qx * W / 2, y: sy - qy * W / 2 }];
    drin = (x, y) => imPolygon(x, y, geo.punkte);
    if (markiert) geo.griff = { x: ex, y: ey };
    const xs = geo.punkte.map((p) => p.x), ys = geo.punkte.map((p) => p.y);
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  // Felder markieren (Feldmitten liegen bei Vielfachen von FELD); bei riesigen Flächen weglassen
  const i0 = Math.ceil(box[0] / FELD - 0.01), i1 = Math.floor(box[2] / FELD + 0.01);
  const j0 = Math.ceil(box[1] / FELD - 0.01), j1 = Math.floor(box[3] / FELD + 0.01);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) <= 6000) {
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      if (drin(i * FELD, j * FELD)) geo.zellen.push({ x: i * FELD, y: j * FELD });
    }
  }
  geo.drin = drin;
  return geo;
}

function imPolygon(x, y, pts) {
  // Punkt im (konvexen) Polygon, mit kleiner Toleranz am Rand
  let innen = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y + 1e-9) + a.x) innen = !innen;
  }
  if (innen) return true;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / l2));
    if (Math.hypot(x - (a.x + t * (b.x - a.x)), y - (a.y + t * (b.y - a.y))) < 0.5) return true;
  }
  return false;
}

function flaecheAusZug(von, nach) {
  let winkel = Math.atan2(nach.y - von.y, nach.x - von.x);
  if (Math.hypot(nach.x - von.x, nach.y - von.y) < 2) winkel = 0;
  const off = flEinst.typ !== 'kreis' && von.token ? (von.token * FELD) / 2 : 0;
  return {
    typ: flEinst.typ, x: von.x, y: von.y, winkel, off,
    a: flEinst.a, b: flEinst.b, kreisArt: flEinst.kreisArt, farbe: flEinst.farbe,
    von: ichId || 'tisch',
  };
}

function flaecheZiehen(von, nach, fertig) {
  const f = flaecheAusZug(von, nach);
  const vid = 'vorschau-' + (ichId || 'tisch');
  if (!fertig) { brett.setzeFlaeche(vid, flaecheGeometrie(f, true)); return; }
  brett.entferneFlaeche(vid);
  const id = 'f-' + crypto.randomUUID().slice(0, 8);
  flaecheAendern(id, { ...f, entfernt: false });
  werkzeug('normal');
  flAuswahlOeffnen(id);
}

let greifStart = null;

// Fläche verschieben (ziehen, wenn man sie anfasst) oder am Griff stufenlos drehen
function flaecheVerschieben(id, dx, dy, fertig) {
  if (id.startsWith('dreh:')) {
    const fid = id.slice(5);
    const f = stand.flaechen[fid];
    if (!f) return;
    const px = greifStart.x + dx, py = greifStart.y + dy;
    const winkel = Math.atan2(py - f.y, px - f.x);
    if (fertig) { flaecheAendern(fid, { winkel }); flAuswahlOeffnen(fid); }
    else {
      brett.setzeFlaeche(fid, flaecheGeometrie({ ...f, winkel }, true));
      $('flaWinkel').value = String(Math.round(((winkel * 180) / Math.PI + 360) % 360));
    }
    return;
  }
  const f = stand.flaechen[id];
  if (!f) return;
  let x = f.x + dx, y = f.y + dy;
  if (fertig) {
    if (stand.raster.einrasten !== false) { x = brett.einrasten(x, 1); y = brett.einrasten(y, 1); }
    flaecheAendern(id, { x, y });
    flAuswahlOeffnen(id);
  } else {
    brett.setzeFlaeche(id, flaecheGeometrie({ ...f, x, y }, true));
  }
}

function flaecheAendern(id, aenderung) {
  merke('flaechen', id);
  stand.flaechen[id] = { ...(stand.flaechen[id] || {}), ...aenderung, t: Date.now() };
  senden('flaeche', { id, f: stand.flaechen[id] });
  flaechenZeigen();
  planeSpeichern();
}

let flAusgewaehlt = null;
function flaechenZeigen() {
  const da = new Set();
  for (const [id, f] of Object.entries(stand.flaechen)) {
    if (f.entfernt) continue;
    // kaputte Flächen (z. B. ohne Maße aus einer älteren Version) nicht zeichnen, sondern aufräumen
    const ok = [f.x, f.y, f.a].every(Number.isFinite) && (f.typ === 'kreis' || Number.isFinite(f.b));
    if (!ok) {
      if (!tischModus && darfFlaeche(f)) { ohneVerlauf = true; flaecheAendern(id, { entfernt: true }); ohneVerlauf = false; }
      continue;
    }
    da.add(id);
    brett.setzeFlaeche(id, flaecheGeometrie(f, id === flAusgewaehlt));
  }
  for (const id of brett.flaechenIds()) if (!da.has(id) && !id.startsWith('vorschau-')) brett.entferneFlaeche(id);
  if (flAusgewaehlt && !da.has(flAusgewaehlt)) flAuswahlSchliessen();
  else if (flAusgewaehlt) flAuswahlFuellen();
}

function flaecheAnPunkt(x, y) {
  const liste = Object.entries(stand.flaechen).filter(([, f]) => !f.entfernt).sort((a, b) => b[1].t - a[1].t);
  for (const [id, f] of liste) if (flaecheGeometrie(f).drin(x, y)) return id;
  return null;
}

function darfFlaeche(f) { return istSL || (f && f.von === ichId); }

function flAuswahlOeffnen(id) {
  auswahlSchliessen();
  if (bearbeiteKarte) kartenAuswahlSchliessen();
  flAusgewaehlt = id;
  flAuswahlFuellen();
  $('flAuswahl').style.display = 'block';
  flaechenZeigen();
}
function flAuswahlFuellen() {
  const f = stand.flaechen[flAusgewaehlt];
  if (!f) return;
  const kreis = f.typ === 'kreis';
  $('flaName').textContent = flaecheText(f);
  $('flaFarbe').value = farbeHex(f.farbe || '#e2685e');
  if (document.activeElement !== $('flaA')) $('flaA').value = String(f.a);
  if (document.activeElement !== $('flaB')) $('flaB').value = String(f.b ?? '');
  $('flaB').style.display = kreis ? 'none' : '';
  $('flaMal').style.display = kreis ? 'none' : '';
  $('flaKreisArt').style.display = kreis ? '' : 'none';
  $('flaKreisArt').value = f.kreisArt || 'durchmesser';
  $('flaDrehen').style.display = kreis ? 'none' : '';
  if (document.activeElement !== $('flaWinkel')) $('flaWinkel').value = String(Math.round((((f.winkel || 0) * 180) / Math.PI + 360) % 360));
}
const flaMass = (v) => Math.max(0.5, parseFloat(String(v).replace(',', '.')) || 1);
$('flaA').onchange = (e) => { flaecheAendern(flAusgewaehlt, { a: flaMass(e.target.value) }); flAuswahlFuellen(); };
$('flaB').onchange = (e) => { flaecheAendern(flAusgewaehlt, { b: flaMass(e.target.value) }); flAuswahlFuellen(); };
$('flaKreisArt').onchange = (e) => { flaecheAendern(flAusgewaehlt, { kreisArt: e.target.value }); flAuswahlFuellen(); };
// Regler: während des Ziehens nur anzeigen, beim Loslassen speichern
$('flaWinkel').oninput = (e) => {
  const f = stand.flaechen[flAusgewaehlt];
  if (f) brett.setzeFlaeche(flAusgewaehlt, flaecheGeometrie({ ...f, winkel: (Number(e.target.value) * Math.PI) / 180 }, true));
};
$('flaWinkel').onchange = (e) => flaecheAendern(flAusgewaehlt, { winkel: (Number(e.target.value) * Math.PI) / 180 });
function flAuswahlSchliessen() {
  const war = flAusgewaehlt;
  flAusgewaehlt = null;
  $('flAuswahl').style.display = 'none';
  if (war) flaechenZeigen();
}
$('flaFarbe').onchange = (e) => flaecheAendern(flAusgewaehlt, { farbe: e.target.value });
$('flaWeg').onclick = () => { const id = flAusgewaehlt; flAuswahlSchliessen(); flaecheAendern(id, { entfernt: true }); };
$('flaZu').onclick = flAuswahlSchliessen;

// Einstellungen im Flächen-Menü
function flMenueFuellen() {
  for (const b of document.querySelectorAll('#flTyp [data-typ]')) b.classList.toggle('an', b.dataset.typ === flEinst.typ);
  $('flA').value = String(flEinst.a);
  $('flB').value = String(flEinst.b);
  $('flKreisArt').value = flEinst.kreisArt;
  $('flFarbe').value = flEinst.farbe;
  const kreis = flEinst.typ === 'kreis';
  $('flKreisArt').style.display = kreis ? '' : 'none';
  $('flMalZeichen').style.display = kreis ? 'none' : '';
  $('flB').style.display = kreis ? 'none' : '';
  $('flBeschriftung').textContent = { kreis: 'Kreis: Durchmesser oder Radius', rechteck: 'Rechteck/Linie: Breite × Länge', kegel: 'Kegel: Länge × Breite am Ende' }[flEinst.typ];
}
for (const b of document.querySelectorAll('#flTyp [data-typ]')) b.onclick = () => { flEinst.typ = b.dataset.typ; flMenueFuellen(); };
$('flA').onchange = (e) => { flEinst.a = Math.max(0.5, parseFloat(String(e.target.value).replace(',', '.')) || 1); flMenueFuellen(); };
$('flB').onchange = (e) => { flEinst.b = Math.max(0.5, parseFloat(String(e.target.value).replace(',', '.')) || 1); flMenueFuellen(); };
$('flKreisArt').onchange = (e) => { flEinst.kreisArt = e.target.value; };
$('flFarbe').onchange = (e) => { flEinst.farbe = e.target.value; };
$('flMeineWeg').onclick = () => {
  for (const [id, f] of Object.entries(stand.flaechen)) if (!f.entfernt && f.von === (ichId || 'tisch')) flaecheAendern(id, { entfernt: true });
};
$('flAlleWeg').onclick = () => {
  for (const [id, f] of Object.entries(stand.flaechen)) if (!f.entfernt) flaecheAendern(id, { entfernt: true });
};
flMenueFuellen();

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

// ---------- Pixelfiguren ----------
// bilder/figuren/figuren.json: welche Pixelfiguren es gibt und welcher Charakter (Name) welche bekommt.
// Die Spielleitung kann pro Token umstellen (info.pixel = Schlüssel, oder 'token' für den runden Token).
let pixelDaten = { figuren: {}, zuordnung: {} };
let pixelGeladen = false;
function pixelLaden() {
  if (pixelGeladen) return; pixelGeladen = true;
  fetch('bilder/figuren/figuren.json?v=' + VERSION).then((r) => r.json()).then((d) => { pixelDaten = d; allesZeigen(); }).catch(() => {});
}
function pixelSchluessel(id, info) {
  if (info.pixel === 'token') return null;
  if (info.pixel && pixelDaten.figuren[info.pixel]) return info.pixel;
  const n = String(info.name || '').trim().toLowerCase();
  return pixelDaten.zuordnung[n] || pixelDaten.zuordnung[n.split(/\s+/)[0]] || null;
}
function pixelVon(id, info) {
  const k = pixelSchluessel(id, info), p = k && pixelDaten.figuren[k];
  return p ? { datei: p.datei + '?v=' + VERSION, w: p.w, h: p.h, stand: p.stand, extra: p.extra || null, takt: p.takt } : null;
}

function allesZeigen() {
  pixelLaden();
  const ids = sichtbareIds();
  const amZugId = kampfTokenAmZug();
  const naechsterId = kampfTokenNaechster(amZugId);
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
      farbe: ausSammlung(info.bild) ? 'transparent' : (info.farbe || farbeAusId(id)),
      bild: bildAnzeige(info.bild),
      ich: (id === 'd:' + ichId) || (id.startsWith('c:') && charaktere[id.slice(2)]?.discord_id === ichId),
      ziehbar: tischModus ? !id.startsWith('g-') : darfZiehen(id),   // am Fernseher: alle außer Gegnern
      amZug: id === amZugId,
      alsNaechstes: id === naechsterId,
      ohneRand: !!info.tot || ausSammlung(info.bild),   // Tot-Bild und Sammlung haben eigene Umrandung
      zustaende: (stand.infos[id] || {}).zustaende || [],
      lp: istSL && !tischModus && id.startsWith('g-') ? kampfLp(id) : null,   // LP-Balken nur bei Gegnern, nur für die Spielleitung
      nummer: (stand.infos[id] || {}).seite === 'verbuendet' ? '🛡' : '',   // Nummer steht schon im Namen; Schild = Verbündeter
      verbuendet: (stand.infos[id] || {}).seite === 'verbuendet',
      pixel: info.tot ? null : pixelVon(id, info),
      spieler: id.startsWith('c:') || id.startsWith('d:'),
    });
  }
  for (const id of brett.figurIds()) if (!ids.has(id)) brett.entferneFigur(id);
  if (ausgewaehlt) auswahlFuellen();
  gruppeZeigen();
  flankenZeigen();
  kampfLeisteZeigen();   // ein- oder ausgeblendete Gegner
}

// ---------- Kampftracker ----------
// Der Tracker läuft nur beim Spielleiter (Seitenleiste „Kampf“). Er schickt nach jeder Änderung
// die Zugreihenfolge an alle (Leiste oben). Verknüpfung mit Tokens:
//   Spieler  über den Namen (Spieler-Vorlage im Tracker = Charaktername im VTT)
//   Gegner   über die Nummer im Tracker (beim Token als „Kampf-Nr.“ eingetragen)
let kampfApi = null;
const TOT_BILD = 'bilder/tot3.webp';   // neuer Dateiname, damit Discord nicht die alte Fassung aus dem Zwischenspeicher nimmt
let kampfGesehen = null;           // Teilnehmer-ids, die es beim Start schon gab (für die nicht automatisch neue Tokens)
const kampfTotVorher = {};
let kampfTeilnehmer = [];          // voller Kampf (nur beim Spielleiter)
const kampfAktivVorher = {};       // teilnehmer-id -> deaktiviert? (um Änderungen zu erkennen)

function tokenFuerName(name) {
  const n = String(name || '').trim().toLowerCase();
  const ch = Object.values(charaktere).find((c) => c.name.trim().toLowerCase() === n);
  return ch ? 'c:' + ch.id : null;
}
function tokenFuerNummer(nr) {
  for (const [id, i] of Object.entries(stand.infos)) {
    if (id.startsWith('g-') && !i.entfernt && i.kampfNr && String(i.kampfNr) === String(nr)) return id;
  }
  return null;
}
function tokenFuerEintrag(e) {
  return e.type === 'player' ? tokenFuerName(e.name) : tokenFuerNummer(e.instanceNum ?? e.label);
}
function kampfTokenAmZug() {
  const q = stand.kampf && stand.kampf.queue;
  return q && q.length ? tokenFuerEintrag(q[0]) : null;
}
function kampfTokenNaechster(amZugId) {
  const q = (stand.kampf && stand.kampf.queue) || [];
  for (const e of q.slice(1)) {
    const t = tokenFuerEintrag(e);
    if (t && t !== amZugId) return t;
  }
  return null;
}
// Im Tracker zum Eintrag eines Tokens springen (Spielleitung): Seitenleiste „Kampf“ öffnen, aufklappen, hinscrollen
async function zumKampfEintrag(tokenId) {
  await zumKampfEintragDirekt(eintragFuerToken(tokenId));
}
async function zumKampfEintragDirekt(c) {
  if (!c) return;
  if (!panelAktiv('kampf')) await seiteOeffnen('kampf');
  const root = $('kampfHost').shadowRoot;
  if (!root) return;
  let knopf = root.querySelector(`[data-act="toggleCollapse"][data-id="${c.id}"]`);
  if (!knopf) return;
  const zeile = knopf.closest('.combat-row');
  if (zeile && zeile.querySelector('.row-body.collapsed')) {
    knopf.click();
    knopf = root.querySelector(`[data-act="toggleCollapse"][data-id="${c.id}"]`);
  }
  const ziel = knopf && knopf.closest('.combat-row');
  if (!ziel) return;
  ziel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  ziel.animate([{ boxShadow: '0 0 0 3px #d0ab72' }, { boxShadow: '0 0 0 0 transparent' }], { duration: 1400 });
}
function eintragFuerToken(id) {
  return kampfTeilnehmer.find((c) => tokenFuerEintrag(c) === id) || null;
}
function kampfLp(id) {
  const c = eintragFuerToken(id);
  return c && c.maxHp > 0 ? c.hp / c.maxHp : null;
}

// Leiste mit den nächsten Zügen (für alle, auch Fernseher)
function kampfLeisteZeigen() {
  const q = (stand.kampf && stand.kampf.queue) || [];
  const el = $('kampfLeiste');
  el.classList.toggle('offen', q.length > 0);
  // schmal: Gegner nur mit Nummer, Spieler mit Symbol und zwei Buchstaben
  el.innerHTML = q.map((c, i) => {
    const klasse = 'kl-eintrag' + (i === 0 ? ' jetzt' : i === 1 ? ' danach' : '');
    const verdeckt = c.type !== 'player' && (stand.infos[tokenFuerNummer(c.label)] || {}).versteckt;
    if (verdeckt && !istSL) return '';
    const verbV = (stand.infos[tokenFuerNummer(c.label)] || {}).seite === 'verbuendet';
    if (verdeckt) return `<span class="${klasse} gegner verdeckt${verbV ? ' verbuendet' : ''}" data-nr="${esc(c.label)}" title="${verbV ? 'Verbündeter' : 'Gegner'} ${esc(c.label)} · ausgeblendet">${esc(c.label)}</span>`;
    if (c.type === 'player') {
      return `<span class="${klasse} spieler" data-name="${esc(c.name)}" title="${esc(c.name)}"><span class="kl-sym">${esc(c.label)}</span>${esc(String(c.name).slice(0, 2))}</span>`;
    }
    const verb = (stand.infos[tokenFuerNummer(c.label)] || {}).seite === 'verbuendet';
    return `<span class="${klasse} gegner${verb ? ' verbuendet' : ''}" data-nr="${esc(c.label)}" title="${verb ? 'Verbündeter' : 'Gegner'} ${esc(c.label)}">${esc(c.label)}</span>`;
  }).join('');
}

function kampfAnsichtSetzen(view) {
  stand.kampf = { ...view, t: Date.now() };
  senden('kampf', stand.kampf);
  planeSpeichern();
  kampfLeisteZeigen();
  allesZeigen();
}

// Tracker hat sich geändert (nur beim Spielleiter): LP-Balken und Aktivieren/Deaktivieren abgleichen
let hpAbgleich = false;          // LP kommen gerade aus der App – dort wird schon angezeigt
const kampfLpVorher = {};
function kampfGeaendert(combat) {
  kampfTeilnehmer = combat;
  for (const c of combat) {
    const alt = kampfLpVorher[c.id];
    kampfLpVorher[c.id] = c.hp;
    if (alt === undefined || alt === c.hp || hpAbgleich) continue;
    const tok = tokenFuerEintrag(c);
    if (!tok) continue;
    const ev = { id: tok, art: 'lp', wert: c.hp - alt };
    ereignisZeigen(ev);
    senden('ereignis', ev);
  }
  ohneVerlauf = true;
  // Neue Gegner im Tracker bekommen automatisch ein Token (beim ersten Laden nicht)
  const ids = new Set(combat.map((c) => c.id));
  if (!kampfGesehen) kampfGesehen = new Set(ids);
  for (const c of combat) {
    if (kampfGesehen.has(c.id)) continue;
    kampfGesehen.add(c.id);
    if (c.type === 'npc' && !tokenFuerNummer(c.instanceNum)) gegnerAusKampf(c);
    if (c.type === 'player') {
      spielerAusKampf(c);
      const ch = Object.values(charaktere).find((x) => x.name.trim().toLowerCase() === String(c.name).trim().toLowerCase());
      const b = ch && bogenVon(ch.discord_id);
      if (b && kampfApi) setTimeout(() => bogenInKampf(b, ch, true), 0);
    }
  }
  // Aus dem Tracker entfernte Gegner: automatisch angelegte Tokens wieder vom Brett
  for (const [tid, i] of Object.entries(stand.infos)) {
    if (i.kampfId && !i.entfernt && !ids.has(i.kampfId)) infoSetzen(tid, { entfernt: true });
  }
  // Tot / lebendig: Token-Bild tauschen
  for (const c of combat) {
    if (c.type !== 'npc') continue;
    const jetzt = !!c.dead;
    const vorher = kampfTotVorher[c.id];
    kampfTotVorher[c.id] = jetzt;
    const tid = tokenFuerEintrag(c);
    if (tid && !!(stand.infos[tid] || {}).tot !== jetzt && (vorher === undefined ? jetzt : vorher !== jetzt)) infoSetzen(tid, { tot: jetzt });
  }
  ohneVerlauf = false;
  for (const c of combat) {
    const jetzt = !!c.disabled;
    const vorher = kampfAktivVorher[c.id];
    kampfAktivVorher[c.id] = jetzt;
    if (vorher === undefined || vorher === jetzt) continue;
    const tid = tokenFuerEintrag(c);
    if (tid && !!(stand.infos[tid] || {}).versteckt !== jetzt) {
      ohneVerlauf = true;
      infoSetzen(tid, { versteckt: jetzt });
      ohneVerlauf = false;
    }
  }
  zustaendeAblaufen();
  allesZeigen();
  flaechenZeigen();
  if (ausgewaehlt) auswahlFuellen();
}

// Zustände mit Dauer enden, sobald die auslösende Figur zum x-ten Mal wieder dran ist
// Nur bei der Spielleitung (sie hat den Kampftracker): Zauberfläche an den Zug des Zaubernden binden
function flaechenDauerAnbinden() {
  if (!kampfTeilnehmer.length || !kampfAktiv()) return;
  for (const [id, f] of Object.entries(stand.flaechen)) {
    const d = f && !f.entfernt && f.dauer;
    if (!d || d.quelle || !d.caster) continue;
    const e = eintragFuerToken(d.caster);
    if (!e) continue;
    stand.flaechen[id] = { ...f, dauer: { quelle: e.id, start: zugZahl(e), dauer: d.dauer }, t: Date.now() + 1 };
    senden('flaeche', { id, f: stand.flaechen[id] });
    planeSpeichern();
  }
}
function zustaendeAblaufen() {
  flaechenDauerAnbinden();
  const aktiv = kampfAktiv();
  if (!aktiv) return;
  const zuege = zugZahl(aktiv);
  // Zauberflächen mit abgelaufener Wirkungsdauer verschwinden
  for (const [id, f] of Object.entries(stand.flaechen)) {
    const d = f && !f.entfernt && f.dauer;
    if (!d || d.quelle !== aktiv.id || zuege < d.start + d.dauer) continue;
    stand.flaechen[id] = { ...f, entfernt: true, t: Date.now() };
    senden('flaeche', { id, f: stand.flaechen[id] });
    status((f.zauber || 'Fläche') + ' ist vorbei');
    planeSpeichern();
  }
  // Restrunden mitschreiben, damit Spieler und Fernseher (ohne Tracker) sie sehen
  for (const [id, f] of Object.entries(stand.flaechen)) {
    if (!f || f.entfernt || !f.dauer || !f.dauer.quelle) continue;
    const r = zustandRest(f.dauer);
    if (r === f.rest) continue;
    stand.flaechen[id] = { ...f, rest: r, t: Date.now() };
    senden('flaeche', { id, f: stand.flaechen[id] });
    planeSpeichern();
  }
  for (const [id, i] of Object.entries(stand.infos)) {
    const dauern = i.zustandDauer || {};
    const weg = Object.keys(dauern).filter((k) => dauern[k].quelle === aktiv.id && zuege >= dauern[k].start + dauern[k].dauer);
    if (!weg.length) continue;
    const rest = { ...dauern };
    for (const k of weg) delete rest[k];
    ohneVerlauf = true;
    infoSetzen(id, { zustaende: (i.zustaende || []).filter((z) => !weg.includes(z)), zustandDauer: rest });
    ohneVerlauf = false;
    status(((infoVon(id) || {}).name || 'Token') + ': ' + weg.map(zustandName).join(', ') + ' vorbei');
  }
}

// Spieler aus dem Tracker: Token in die Bildmitte holen (von der alten Stelle weg)
function spielerAusKampf(c) {
  const tid = tokenFuerName(c.name);
  if (!tid) return;
  const a = brett.ansicht();
  const { x, y } = freiNahe(a.cx, a.cy, (stand.infos[tid] || {}).groesse || 1);
  stand.figuren[tid] = { x, y, t: Date.now() };
  senden('gesetzt', { id: tid, ...stand.figuren[tid] });
  infoSetzen(tid, { art: 'charakter', entfernt: false });
}

function gegnerAusKampf(c) {
  // Name = eindeutige Nummer aus dem Tracker; die Vorlage (z. B. „Lvl 3“) zählt nur fürs Bild
  const name = 'Gegner ' + c.instanceNum;
  const vname = String(c.name || '').trim().toLowerCase();
  const v = Object.values(vorlagen).find((x) => x.name.trim().toLowerCase() === vname);
  const g = (v && v.groesse) || 1;
  const a = brett.ansicht();
  const { x, y } = freiNahe(a.cx, a.cy, g);
  const id = 'g-' + crypto.randomUUID().slice(0, 8);
  stand.figuren[id] = { x, y, t: Date.now() };
  senden('gesetzt', { id, ...stand.figuren[id] });
  infoSetzen(id, {
    art: 'gegner', vorlage: v ? v.id : null, name, kampfNr: c.instanceNum, kampfId: c.id,
    versteckt: true, tot: !!c.dead, groesse: g, entfernt: false,   // erst ausgeblendet, bis die Spielleitung sie einblendet
  });
}

// Speicher für den Tracker: Tabelle „kv“; Vorlagen gelten überall, der Kampf pro Sprachkanal
function kvSchluessel(key) {
  return key === 'kampf-status' ? 'kampf-status:' + raumId : 'kampf:' + key;
}
const kampfSpeicher = {
  async get(key) {
    const { data, error } = await db.from('kv').select('wert').eq('id', kvSchluessel(key)).maybeSingle();
    if (error) { fehler('Kampftracker laden fehlgeschlagen: ' + error.message); return null; }
    if (data && key === 'gegner-vorlagen') {
      // Vorlagen stehen für Stufen, nicht für einzelne Gegner: „Gegner 3“ → „Lvl 3“
      try {
        const t = JSON.parse(data.wert);
        for (const v of t) v.name = String(v.name).replace(/^Gegner (?:Lvl )?(\d+)$/, 'Lvl $1');
        return { value: JSON.stringify(t) };
      } catch (e) { /* unverändert */ }
    }
    return data ? { value: data.wert } : null;
  },
  async set(key, value) {
    const { error } = await schreibe('kv', { id: kvSchluessel(key), wert: value, aktualisiert: new Date().toISOString() });
    if (error) { fehler('Kampftracker speichern fehlgeschlagen: ' + error.message); return false; }
    return true;
  },
};

const VERSION = new URL(import.meta.url).searchParams.get('v') || '0';
// Der Tracker läuft einmal; im Kampf-Tab zeigt er den Kampf, im Gegner-Tab seine Einstellungen
async function kampfAnzeigen(tab) {
  await kampfStarten();
  if (!kampfApi) return;
  const platz = tab === 'gegner' ? $('kampfEinstellungenPlatz') : $('seiteKampf');
  if ($('kampfHost').parentElement !== platz) platz.appendChild($('kampfHost'));
  kampfApi.ansicht(tab === 'gegner' ? 'einstellungen' : 'kampf');
}

let kampfStartLaeuft = null;
function kampfStarten() {
  if (kampfApi) return Promise.resolve();
  return kampfStartLaeuft || (kampfStartLaeuft = kampfStartenJetzt().finally(() => { kampfStartLaeuft = null; }));
}
async function kampfStartenJetzt() {
  try {
    const host = $('kampfHost');
    const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    const [css, html, seed] = await Promise.all([
      fetch('kampf/tracker.css?v=' + VERSION).then((r) => r.text()),
      fetch('kampf/tracker.html?v=' + VERSION).then((r) => r.text()),
      fetch('kampf/seed.json?v=' + VERSION).then((r) => r.json()),
    ]);
    root.innerHTML = `<style>${css}</style>${html}`;
    const { startGM } = await import('./kampf/tracker.js?v=' + VERSION);
    const api = startGM((view) => kampfAnsichtSetzen(view), { root, seed, store: kampfSpeicher, onChange: kampfGeaendert });
    await api.bereit;   // Vorlagen und Gruppen sind geladen – erst dann darf jemand daran ändern
    kampfApi = api;
  } catch (e) {
    fehler('Kampftracker konnte nicht starten: ' + (e.message || String(e)));
  }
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
  document.body.classList.toggle('zeichnen-erlaubt', !!stand.raster.spielerZeichnen);
  if ($('zeSpieler')) $('zeSpieler').checked = !!stand.raster.spielerZeichnen;
  if (brett.modus === 'zeichnen' && !darfZeichnen()) werkzeug('normal');
  anzeigeWahlZeigen();
  flankenZeigen();
  brett.setzeRaster(stand.raster);
  $('btnRaster').classList.toggle('an', stand.raster.an);
  if ($('rasterAn')) {
    $('rasterEinrasten').checked = stand.raster.einrasten !== false;
    $('rasterAn').checked = stand.raster.an;
    $('rasterFarbe').value = stand.raster.farbe || '#ffffff';
    $('rasterDeckkraft').value = String(stand.raster.deckkraft ?? 0.12);
  }
}

function rasterSetzen(aenderung) {
  merke('raster', null);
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
      wetter: k.wetter || '',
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

// Einfacher Klick auf die Fläche: Auswahl schließen. Doppelklick: Fläche bzw. Karte öffnen.
let letzterFlaechenKlick = { zeit: 0, x: 0, y: 0 };
function flaechenKlick(x, y) {
  if (tischModus || brett.modus !== 'normal') return;
  const jetzt = Date.now();
  const doppel = jetzt - letzterFlaechenKlick.zeit < 400 && Math.hypot(x - letzterFlaechenKlick.x, y - letzterFlaechenKlick.y) < 20;
  letzterFlaechenKlick = doppel ? { zeit: 0, x: 0, y: 0 } : { zeit: jetzt, x, y };
  if (!doppel) {
    gruppeLeeren();
    if (flAusgewaehlt) flAuswahlSchliessen();
    if (bearbeiteKarte && karteAnPunkt(x, y) !== bearbeiteKarte) kartenAuswahlSchliessen();
    return;
  }
  const fid = flaecheAnPunkt(x, y);
  if (fid && darfFlaeche(stand.flaechen[fid])) { flAuswahlOeffnen(fid); return; }
  if (flAusgewaehlt) flAuswahlSchliessen();
  if (!istSL) return;
  const id = karteAnPunkt(x, y);
  if (id) karteAuswaehlen(id);
  else kartenAuswahlSchliessen();
}

function karteAuswaehlen(id) {
  auswahlSchliessen();
  if (flAusgewaehlt) flAuswahlSchliessen();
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
  $('kaWetter').value = k.wetter || '';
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
$('kaWetter').onchange = (e) => karteAendern(bearbeiteKarte, { wetter: e.target.value });

function karteAendern(id, aenderung) {
  merke('karten', id);
  const neu = { ...(stand.karten[id] || {}), ...aenderung, t: Date.now() };
  stand.karten[id] = neu;
  senden('karte', { id, karte: neu });
  kartenZeigen();
  planeSpeichern();
  kartenPanelZeigen();
}

// ---------- Stand ändern ----------
function infoSetzen(id, aenderung) {
  merke('infos', id);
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
  for (const [id, f] of Object.entries(fremd.flaechen || {})) {
    if (!stand.flaechen[id] || f.t > stand.flaechen[id].t) stand.flaechen[id] = f;
  }
  if (fremd.kampf && (!stand.kampf || fremd.kampf.t > stand.kampf.t)) {
    stand.kampf = fremd.kampf;
    kampfLeisteZeigen();
  }
  for (const [k, g] of Object.entries(fremd.gelaende || {})) {
    if (g && (!stand.gelaende[k] || g.t > stand.gelaende[k].t)) stand.gelaende[k] = g;
  }
  for (const [id, z] of Object.entries(fremd.zeichnungen || {})) {
    if (z && (!stand.zeichnungen[id] || z.t > stand.zeichnungen[id].t)) stand.zeichnungen[id] = z;
  }
  for (const [id, w] of Object.entries(fremd.wuerfe || {})) if (w && !stand.wuerfe[id]) stand.wuerfe[id] = w;
  if (fremd.spiel && (!stand.spiel || fremd.spiel.t > stand.spiel.t)) {
    stand.spiel = fremd.spiel;
    // Fernseher: läuft ein Zug, ist die Tafel zu sehen
    if (tischModus) $('spiel4218').classList.toggle('offen', !!(stand.spiel.zug && Date.now() - stand.spiel.t < 30 * 60000));
    spielZeigen();
  }
  if (fremd.wuerfe) verlaufZeigen();
  if (fremd.markt && (!stand.markt || fremd.markt.t > stand.markt.t)) { stand.markt = fremd.markt; marktZeigen(); }
  for (const [id, x] of Object.entries(fremd.texte || {})) {
    if (x && (!stand.texte[id] || x.t > stand.texte[id].t)) stand.texte[id] = x;
  }
  if (fremd.texte) texteZeigen();
  if (fremd.gelaende) gelaendeZeigen();
  if (fremd.zeichnungen) zeichnungenZeigen();
  // Nur Gelände/Striche geändert: den Rest nicht neu aufbauen
  if (Object.keys(fremd).every((k) => ['gelaende', 'zeichnungen', 'wuerfe', 'spiel', 'texte', 'markt'].includes(k))) return;
  flaechenZeigen();
  kartenZeigen();
  allesZeigen();
  if (fremd.karten) kartenPanelZeigen();
}

// ---------- Speichern ----------
let speicherTimer = null;
function planeSpeichern(auchTisch = false) {
  if (tischModus && !auchTisch) return;
  clearTimeout(speicherTimer);
  speicherTimer = setTimeout(speichern, 1000);
}
async function speichern() {
  if (!db || !raumId) return;
  const { error } = await schreibe('raeume', { id: raumId, stand, aktualisiert: new Date().toISOString() });
  if (error) fehler('Speichern fehlgeschlagen: ' + error.message);
}
async function laden() {
  const { data, error } = await db.from('raeume').select('stand').eq('id', raumId).maybeSingle();
  if (error) { fehler('Laden fehlgeschlagen: ' + error.message); return; }
  if (data && data.stand) {
    // alte Einträge aus früheren Versionen (reine Discord-IDs) auslassen
    const s = data.stand;
    const gueltig = (id) => /^(c:|d:|tisch-|g-|b-)/.test(id);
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

// ---------- Charakterbögen aus der Aborea-App ----------
// Pro Discord-Konto zählt der zuletzt geänderte Bogen.
let boegen = {};   // id -> { id, discord_id, name, lp, mp, stufe, aktualisiert }
async function boegenLaden() {
  const { data, error } = await db.from('boegen').select('id,discord_id,name,aktualisiert,lp:daten->lp,mp:daten->mp,stufe:daten->level,ini:daten->kampf->iniLast,kw:daten->vtt');
  if (error) { if (!/boegen/.test(error.message)) fehler('Bögen laden fehlgeschlagen: ' + error.message); return; }   // Tabelle fehlt noch: still
  boegen = Object.fromEntries(data.map((b) => [b.id, b]));
}
function bogenVon(discordId) {
  if (!discordId) return null;
  return Object.values(boegen).filter((b) => b.discord_id === discordId)
    .sort((a, b) => String(b.aktualisiert).localeCompare(String(a.aktualisiert)))[0] || null;
}
function bogenText(b) {
  if (!b) return '';
  const zahl = (p) => (p && p.cur !== undefined ? `${p.cur}/${p.max}` : '–');
  const mp = b.mp && Number(b.mp.max) > 0 ? ` · MP ${zahl(b.mp)}` : '';
  return `${b.name || 'Bogen'}${b.stufe ? ' (Stufe ' + b.stufe + ')' : ''} · LP ${zahl(b.lp)}${mp}`;
}
// LP/MP-Änderung aus der App: über der Figur anzeigen und in den Kampftracker übernehmen
function bogenGeaendert(b, vorher) {
  const tok = tokenVonDiscord(b.discord_id);
  const zahl = (p) => (p && Number.isFinite(+p.cur) ? +p.cur : null);
  if (vorher && tok && anzeigeErlaubt('spieler')) {
    const dLp = zahl(b.lp) - zahl(vorher.lp), dMp = zahl(b.mp) - zahl(vorher.mp);
    // nur Verluste anzeigen
    if (dLp < 0) brett.ploppen(tok, '−' + Math.abs(dLp) + ' LP', 'schaden');
    if (dMp < 0) setTimeout(() => brett.ploppen(tok, '−' + Math.abs(dMp) + ' Mana', 'mana'), dLp < 0 ? 250 : 0);
  }
  if (istSL && kampfApi) {
    const ch = charakterVonDiscord(b.discord_id);
    if (ch) bogenInKampf(b, ch, !vorher || vorher.ini !== b.ini);
  }
}
// Werte eines Bogens in den Tracker: LP/MP immer, INI nur wenn neu gewürfelt
function bogenInKampf(b, ch, mitIni) {
  const zahl = (p) => (p && Number.isFinite(+p.cur) ? +p.cur : null);
  hpAbgleich = true;
  kampfApi.spielerWerte({ name: ch.name, vttId: ch.id, hp: zahl(b.lp), maxHp: +(b.lp && b.lp.max) || 0, mana: zahl(b.mp) || 0, manaMax: +(b.mp && b.mp.max) || 0, kw: b.kw || null });
  hpAbgleich = false;
  if (mitIni && +b.ini > 0) kampfApi.spielerIni({ name: ch.name, ini: +b.ini });
}
// ---------- Flankierung ----------
// Hat eine Figur 2 oder mehr Feinde direkt daneben (auch diagonal), sinkt ihre Trefferzone:
// 2 Feinde −5, 3 Feinde −10, 4 Feinde −15 … Seiten: Spieler + Verbündete gegen Gegner.
function seiteVon(id) {
  const i = stand.infos[id] || {};
  if (i.tot || i.entfernt) return null;
  if (id.startsWith('c:') || id.startsWith('d:')) return 'spieler';
  if (id.startsWith('g-')) return i.seite === 'verbuendet' ? 'spieler' : 'gegner';
  return null;   // freie Figuren zählen nicht
}
function flankenZeigen() {
  const an = anzeigeErlaubt('flanke');
  const teil = [];
  for (const id of sichtbareIds()) {
    const f = stand.figuren[id], s = seiteVon(id);
    if ((stand.infos[id] || {}).versteckt) continue;   // ausgeblendete/deaktivierte Gegner zählen nicht
    if (f && s) teil.push({ id, s, x: f.x, y: f.y, g: (infoVon(id) || {}).groesse || 1 });
  }
  const mitMalus = new Set();
  if (an) for (const a of teil) {
    let n = 0;
    for (const b of teil) {
      if (b.s === a.s) continue;
      // Abstand der Ränder (große Tokens zählen mit ihrer ganzen Fläche); < ½ Feld = direkt daneben
      const gx = Math.max(0, Math.abs(a.x - b.x) - (a.g + b.g) * FELD / 2);
      const gy = Math.max(0, Math.abs(a.y - b.y) - (a.g + b.g) * FELD / 2);
      if (gx < FELD / 2 && gy < FELD / 2) n++;
    }
    if (n >= 2) { brett.setzeMalus(a.id, 'TZ −' + 5 * (n - 1)); mitMalus.add(a.id); }
  }
  for (const id of brett.figurIds()) if (!mitMalus.has(id)) brett.setzeMalus(id, '');
}

// Wer sieht die Anzeigen über den Figuren? Einstellung der Spielleitung (Spieler-Tab), für alle gleich
const ANZEIGE_WAHL = [['alle', 'Für alle'], ['sl', 'Nur Spielleitung'], ['aus', 'Aus']];
function anzeigeErlaubt(art) {
  const w = ((stand.raster && stand.raster.anzeige) || {})[art] || 'alle';
  return w === 'alle' || (w === 'sl' && istSL);
}
function anzeigeWahlZeigen() {
  const a = (stand.raster && stand.raster.anzeige) || {};
  document.querySelectorAll('[data-anzeige]').forEach((sel) => {
    if (!sel.options.length) {
      sel.innerHTML = ANZEIGE_WAHL.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
      sel.onchange = () => rasterSetzen({ anzeige: { ...((stand.raster && stand.raster.anzeige) || {}), [sel.dataset.anzeige]: sel.value } });
    }
    sel.value = a[sel.dataset.anzeige] || 'alle';
  });
}
// Ereignis aus der App (Wurf) oder vom Tracker (LP-Änderung bei Gegnern)
function ereignisZeigen(p) {
  if (!p || !p.id) return;
  if (p.art === 'zauber') { zauberFlaeche(p); return; }
  if (p.art === 'item') { itemKarteZeigen(p); return; }
  if (p.art === 'post') { if (istSL) status((p.titel || 'Ein Item') + ' liegt im Posteingang.'); return; }
  if (p.art === 'postAntwort') { status((p.name || 'Jemand') + (p.annehmen ? ' hat ' : ' hat abgelehnt: ') + (p.titel || 'ein Item') + (p.annehmen ? ' angenommen.' : '')); return; }
  if (p.art === 'aufgehoben') { status((p.name || 'Jemand') + ' hebt auf: ' + (p.titel || 'ein Item')); beuteListeZeigen(); return; }
  if (p.art === 'wuerfel') {
    const info = infoVon(p.id) || {};
    wurfZeigen({ ...p, name: p.name || info.name || '', verdeckt: false });
    return;
  }
  if (!anzeigeErlaubt(p.art === 'wurf' || p.art === 'aktion' ? 'wuerfe' : String(p.id).startsWith('g-') ? 'gegner' : 'spieler')) return;
  if (p.art === 'wurf') {
    if (p.krit) brett.ploppen(p.id, '', 'krit');   // nur Krit: kurze Aura, normale Würfe zeigen nichts
  } else if (p.art === 'aktion') {
    brett.ploppen(p.id, '', 'aktion');   // Aktion abgeschlossen: kurzer Lichtring
  } else if (p.art === 'lp') {
    const d = +p.wert;
    if (d < 0) brett.ploppen(p.id, '−' + Math.abs(d) + ' LP', 'schaden');
  }
}

function boegenLive() {
  db.channel('boegen-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'boegen' }, ({ eventType, new: neu, old }) => {
      if (eventType === 'DELETE') { delete boegen[old.id]; return; }
      const vorher = bogenVon(neu.discord_id);
      boegen[neu.id] = { id: neu.id, discord_id: neu.discord_id, name: neu.name, aktualisiert: neu.aktualisiert,
        lp: neu.daten && neu.daten.lp, mp: neu.daten && neu.daten.mp, stufe: neu.daten && neu.daten.level,
        ini: neu.daten && neu.daten.kampf && neu.daten.kampf.iniLast, kw: neu.daten && neu.daten.vtt };
      if (bogenVon(neu.discord_id) === boegen[neu.id]) bogenGeaendert(boegen[neu.id], vorher && vorher.id === neu.id ? vorher : null);
      if (ausgewaehlt) auswahlFuellen();
      if (panelAktiv('charaktere')) charZeilenZeigen();
    })
    .subscribe();
}

async function charakterSpeichern(ch) {
  const { error } = await schreibe('charaktere', { ...ch, aktualisiert: new Date().toISOString() });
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
  const { error } = await schreibe('vorlagen', { ...v, aktualisiert: new Date().toISOString() });
  if (error) { fehler('Vorlage speichern fehlgeschlagen: ' + error.message); return false; }
  senden('vorlagen', {});
  return true;
}

// Konten, die die Activity schon einmal gestartet haben (für die Zuordnung)
async function kontoMerken(did, name) {
  const { error } = await schreibe('profile', { id: did, discord_name: name, aktualisiert: new Date().toISOString() });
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
  const { error } = await hochladen(pfad, blob, 'image/webp');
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
  if (gruppe.size) { gruppe.clear(); gruppeZeigen(); }
  if (bearbeiteKarte) kartenAuswahlSchliessen();
  if (flAusgewaehlt) flAuswahlSchliessen();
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
  const spielerTok = id.startsWith('c:') || id.startsWith('d:');
  $('btnDuplizieren').style.display = istSL && !spielerTok ? '' : 'none';
  $('btnInKampf').style.display = istSL && !spielerTok && id.startsWith('g-') && !eintragFuerToken(id) ? '' : 'none';
  $('zeileSeite').style.display = istSL && gegner ? '' : 'none';
  for (const b of document.querySelectorAll('#zeileSeite [data-seite]')) b.classList.toggle('an', b.dataset.seite === ((stand.infos[id] || {}).seite || 'gegner'));
  const ce = eintragFuerToken(id);
  const kampfInfo = istSL && ce ? ` · ${ce.hp}/${ce.maxHp} LP${ce.disabled ? ' · setzt aus' : ''}${ce.dead ? ' · besiegt' : ''}` : '';
  $('btnVerstecken').title = info.versteckt ? 'Einblenden (alle sehen es)' : 'Ausblenden (nur ich sehe es)';
  $('btnVerstecken').innerHTML = info.versteckt
    ? '<svg viewBox="0 0 24 24"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  $('auswahlFarbe').value = farbeHex(info.farbe || farbeAusId(id));
  $('zeileFarbe').style.display = istSL && frei ? '' : 'none';
  $('zeileBild').style.display = istSL && frei ? '' : 'none';
  $('zeilePixel').style.display = istSL && Object.keys(pixelDaten.figuren).length ? '' : 'none';
  if (istSL) {
    const auto = pixelDaten.zuordnung[String(info.name || '').trim().toLowerCase()] || pixelDaten.zuordnung[String(info.name || '').trim().toLowerCase().split(/\s+/)[0]];
    $('auswahlPixel').innerHTML = `<option value="">Automatisch (${auto ? esc(pixelDaten.figuren[auto]?.name || auto) : 'Token'})</option><option value="token">Token</option>`
      + Object.entries(pixelDaten.figuren).map(([k, p]) => `<option value="${esc(k)}">${esc(p.name || k)}</option>`).join('');
    $('auswahlPixel').value = info.pixel || '';
  }
  $('btnBildWeg').style.display = info.bild ? '' : 'none';
  $('btnZuEinstellungen').style.display = istSL && info.art !== 'tisch' ? '' : 'none';
  $('btnZuEinstellungen').title = gegner ? 'Vorlage bearbeiten' : 'Spieler bearbeiten';
  $('btnEntfernen').style.display = istSL ? '' : 'none';
  const hinweis = {
    charakter: 'Spieler · bearbeiten unter Spieler',
    discord: 'Discord-Konto ohne Spieler · unter Spieler zuordnen',
    tisch: 'Freie Figur',
    gegner: (stand.infos[id] || {}).seite === 'verbuendet' ? 'Verbündeter' : 'Gegner',
  }[info.art] || '';
  const did = id.startsWith('c:') ? (charaktere[id.slice(2)] || {}).discord_id : id.startsWith('d:') ? id.slice(2) : null;
  const bogen = bogenVon(did);
  $('auswahlHinweis').textContent = (bogen ? bogenText(bogen) : hinweis) + kampfInfo + (info.versteckt ? ' · ausgeblendet' : '');
  $('zeileZustaende').style.display = istSL ? '' : 'none';
  if (istSL) zustandsKnoepfeZeigen($('auswahlZustaende'), $('auswahlZustandText'), [id], $('auswahlRunden'));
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
  seiteOeffnen(gegner ? 'gegner' : 'charaktere');
};
$('auswahlPixel').onchange = () => { infoSetzen(ausgewaehlt, { pixel: $('auswahlPixel').value || null }); };
$('auswahlGroesse').onchange = () => {
  const id = ausgewaehlt;
  const groesse = Math.min(50, Math.max(0.25, Number(String($('auswahlGroesse').value).replace(',', '.')) || 1));
  $('auswahlGroesse').value = String(groesse);
  infoSetzen(id, { groesse });
  // nach Größenwechsel neu einrasten
  const f = stand.figuren[id];
  if (f && stand.raster.einrasten !== false) {
    const t = Date.now();
    merke('figuren', id);
    stand.figuren[id] = { x: brett.einrasten(f.x, groesse), y: brett.einrasten(f.y, groesse), t };
    senden('gesetzt', { id, ...stand.figuren[id] });
    allesZeigen();
  }
};
function tokenVerstecken(id, versteckt) {
  infoSetzen(id, { versteckt });
  const c = eintragFuerToken(id);
  if (c && kampfApi) { kampfAktivVorher[c.id] = versteckt; kampfApi.setzeAktiv(c.id, !versteckt); }
}
// Gegner ↔ Verbündeter: Name „Gegner 3“ ↔ „Verbündeter 3“ (eigene Namen bleiben), Nummer bleibt
for (const b of document.querySelectorAll('#zeileSeite [data-seite]')) b.onclick = () => {
  const id = ausgewaehlt;
  if (!id) return;
  const seite = b.dataset.seite;
  const i = stand.infos[id] || {};
  let name = i.name || '';
  const m = /^(Gegner|Verbündeter) (\d+)$/.exec(name);
  if (m) name = (seite === 'verbuendet' ? 'Verbündeter ' : 'Gegner ') + m[2];
  infoSetzen(id, { seite, name });
  const c = eintragFuerToken(id);
  if (c && kampfApi) kampfApi.setzeSeite(c.id, seite === 'verbuendet');
  kampfLeisteZeigen();
};
$('btnVerstecken').onclick = () => tokenVerstecken(ausgewaehlt, !(stand.infos[ausgewaehlt] || {}).versteckt);

// ---------- Spontane Tokens (nur Spielleitung) ----------
// Aus der Sammlung aufs Brett ziehen (oder antippen = Bildmitte). Danach kurz die Kampfwerte –
// oder „Ohne Kampf“. Neue Tokens sind wie alle Gegner erst ausgeblendet.
let neuesToken = null;   // id des Tokens, dessen Werte gerade eingetragen werden
function eindeutigerName(name) {
  const belegt = new Set(Object.values(stand.infos).filter((i) => !i.entfernt).map((i) => String(i.name || '').toLowerCase()));
  if (!belegt.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!belegt.has((name + ' ' + n).toLowerCase())) return name + ' ' + n;
}
function spontanSetzen(t, x, y) {
  const id = 'g-' + crypto.randomUUID().slice(0, 8);
  const pos = freiNahe(x, y, 1);
  merke('figuren', id);
  stand.figuren[id] = { x: pos.x, y: pos.y, t: Date.now() };
  senden('gesetzt', { id, ...stand.figuren[id] });
  const name = eindeutigerName(t ? t.name : 'Token');
  infoSetzen(id, { art: 'gegner', vorlage: null, name, bild: t ? t.bild : '', symbol: t ? '' : '💀', versteckt: true, groesse: 1, entfernt: false });
  setTimeout(() => $('sammlung').classList.remove('offen', 'palette'), 0);   // Palette zu (nach dem Loslassen) – nicht aus Versehen ein zweites
  neuesTokenOeffnen(id);
}
function ntWerte(v) {
  $('ntLp').value = v.hp ?? 10; $('ntIni').value = v.initiative ?? 10; $('ntRue').value = v.armor ?? 0; $('ntAp').value = v.apMax ?? 3;
  $('ntTreffer').value = v.attack || '1W20+0'; $('ntSchaden').value = v.damage || '1W6+0';
  $('ntKrit').value = v.kritThreshold ?? 5; $('ntMana').value = v.manaMax ?? 0;
}
let neuesTokenFrisch = false;   // frisch gesetzt (dann blendet „Ohne Kampf“ ein) oder nachträglich in den Kampf
async function neuesTokenOeffnen(id, nachtraeglich = false) {
  if (ausgewaehlt) auswahlSchliessen();
  gruppeLeeren();
  neuesToken = id; neuesTokenFrisch = !nachtraeglich;
  $('ntName').value = (stand.infos[id] || {}).name || '';
  await kampfStarten();
  const vorlagenListe = kampfApi ? kampfApi.gegnerVorlagen() : [];
  $('ntVorlage').innerHTML = '<option value="">– eigene Werte –</option>' + vorlagenListe.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('');
  $('ntVorlage').onchange = () => { const v = vorlagenListe.find((x) => x.id === $('ntVorlage').value); if (v) ntWerte(v); };
  ntWerte({});
  $('neuesToken').style.display = 'block';
  $('ntName').focus(); $('ntName').select();
}
function neuesTokenZu() {
  $('neuesToken').style.display = 'none';
  neuesToken = null;
}
$('ntName').onchange = () => { if (neuesToken) infoSetzen(neuesToken, { name: $('ntName').value.trim() || 'Token' }); };
// Ohne Kampf: nur eine Figur auf der Karte – gleich für alle sichtbar
const ohneKampf = () => { if (neuesToken && neuesTokenFrisch) infoSetzen(neuesToken, { versteckt: false }); neuesTokenZu(); };
$('ntOhne').onclick = ohneKampf;
$('ntZu').onclick = ohneKampf;
$('ntKampf').onclick = async () => {
  const id = neuesToken;
  if (!id) return;
  await kampfStarten();
  if (!kampfApi) { fehler('Kampftracker nicht bereit.'); return; }
  const zahl = (el, std) => { const n = parseInt($(el).value, 10); return Number.isFinite(n) ? n : std; };
  const name = ($('ntName').value.trim() || 'Token').replace(/\s+\d+$/, '');   // Zahl hängt die Kampfnummer an
  const e = kampfApi.eintragHinzu({
    name, hp: Math.max(1, zahl('ntLp', 10)), initiative: Math.max(1, zahl('ntIni', 10)), armor: zahl('ntRue', 0), apMax: zahl('ntAp', 3),
    attack: $('ntTreffer').value.trim() || '1W20+0', damage: $('ntSchaden').value.trim() || '1W6+0', kritThreshold: zahl('ntKrit', 5), manaMax: zahl('ntMana', 0),
  });
  if (kampfGesehen) kampfGesehen.add(e.id);   // Token gibt es schon – kein zweites anlegen
  // Im Kampf heißen alle Gegner „Gegner <Nr>“ – die Nr. ist die eindeutige rote Nummer im Tracker
  const tokenName = 'Gegner ' + e.instanceNum;
  infoSetzen(id, { name: tokenName, kampfNr: e.instanceNum, kampfId: e.id });
  kampfApi.speichern();
  neuesTokenZu();
  status(tokenName + ' ist im Kampf.');
};
$('btnNeuesToken').onclick = () => sammlungPalette();

// Sammlung als Palette: Tokens aufs Brett ziehen
async function sammlungPalette() {
  if (!sammlungListe) {
    try { sammlungListe = await (await fetch(SAMMLUNG_PFAD + 'liste.json?v=' + VERSION)).json(); }
    catch (e) { fehler('Sammlung laden fehlgeschlagen.'); return; }
  }
  const raster = $('sammlungRaster');
  raster.innerHTML = '';
  const eintraege = [{ id: '', name: 'Ohne Bild' }, ...sammlungListe];
  for (const t of eintraege) {
    const b = document.createElement('button');
    const daten = t.id ? { bild: SAMMLUNG_PFAD + t.id + '.webp', name: t.name } : null;
    b.innerHTML = t.id ? `<img src="${SAMMLUNG_PFAD}${t.id}.webp" alt="" draggable="false">${esc(t.name)}` : `<span style="display:grid;place-items:center;width:56px;height:56px;margin:0 auto 2px;font-size:28px">💀</span>${esc(t.name)}`;
    b.draggable = true;
    b.ondragstart = (e) => { e.dataTransfer.setData('text/vtt-token', JSON.stringify(daten)); e.dataTransfer.effectAllowed = 'copy'; };
    b.onclick = () => { const a = brett.ansicht(); spontanSetzen(daten, a.cx, a.cy); };
    raster.appendChild(b);
  }
  $('sammlungHinweis').textContent = 'Aufs Brett ziehen – oder antippen, dann landet es in der Bildmitte.';
  $('sammlung').classList.add('offen', 'palette');
  $('sammlungZu').onclick = () => $('sammlung').classList.remove('offen', 'palette');
}
$('flaeche').addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/vtt-token')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
$('flaeche').addEventListener('drop', (e) => {
  const roh = e.dataTransfer.getData('text/vtt-token');
  if (!roh && roh !== '') return;
  if (!e.dataTransfer.types.includes('text/vtt-token')) return;
  e.preventDefault();
  const r = $('flaeche').getBoundingClientRect(), a = brett.ansicht();
  const zoom = r.width / a.breite;
  spontanSetzen(JSON.parse(roh || 'null'), a.cx + (e.clientX - r.left - r.width / 2) / zoom, a.cy + (e.clientY - r.top - r.height / 2) / zoom);
});

// ---------- Mehrere Tokens auf einmal (nur Spielleitung) ----------
const gruppe = new Set();
function gruppeUmschalten(id) {
  if (ausgewaehlt && ausgewaehlt !== id) gruppe.add(ausgewaehlt);   // offenes Token-Fenster zählt mit
  if (gruppe.has(id)) gruppe.delete(id); else gruppe.add(id);
  gruppeZeigen();
}
function gruppeDazu(ids) {
  for (const id of ids) gruppe.add(id);
  gruppeZeigen();
}
function gruppeLeeren() {
  if (!gruppe.size) return;
  gruppe.clear();
  gruppeZeigen();
}
function gruppeZeigen() {
  const sichtbar = sichtbareIds();
  for (const id of [...gruppe]) if (!sichtbar.has(id) || !stand.figuren[id]) gruppe.delete(id);
  brett.setzeGruppe(gruppe);
  const offen = gruppe.size > 1;
  $('gruppeAuswahl').style.display = offen ? 'block' : 'none';
  if (!offen) return;
  if (ausgewaehlt) auswahlSchliessen();
  if (flAusgewaehlt) flAuswahlSchliessen();
  if (bearbeiteKarte) kartenAuswahlSchliessen();
  $('grTitel').textContent = gruppe.size + ' Tokens ausgewählt';
  const imKampf = [...gruppe].filter((id) => eintragFuerToken(id)).length;
  $('grKampfHinweis').textContent = imKampf === gruppe.size ? 'Alle im Kampf.' : imKampf + ' von ' + gruppe.size + ' im Kampf – Schaden und Heilung nur für diese.';
  zustandsKnoepfeZeigen($('grZustaende'), $('grZustandText'), [...gruppe], $('grRunden'));
  const alleVersteckt = [...gruppe].every((id) => (stand.infos[id] || {}).versteckt);
  $('grVerstecken').textContent = alleVersteckt ? 'Einblenden' : 'Ausblenden';
}
$('grZu').onclick = () => { gruppe.clear(); gruppeZeigen(); };
$('grVerstecken').onclick = () => {
  const versteckt = !$('grVerstecken').textContent.startsWith('Ein');
  for (const id of gruppe) tokenVerstecken(id, versteckt);
};
$('grEntfernen').onclick = () => {
  for (const id of gruppe) infoSetzen(id, { entfernt: true });
  gruppe.clear();
  gruppeZeigen();
};
async function gruppeLp(art) {
  const wert = parseInt($('grWert').value, 10);
  if (!(wert > 0)) { status('Erst einen Wert eintragen.'); $('grWert').focus(); return; }
  if (!kampfApi) await kampfStarten();
  const ziele = [...gruppe].map((id) => ({ id, c: eintragFuerToken(id) })).filter((z) => z.c);
  if (!ziele.length) { status('Keins der Tokens ist im Kampf.'); return; }
  // Fällt jemand auf 0 LP, fragt der Tracker nach – dafür muss er sichtbar sein
  if (art === 'schaden' && ziele.some(({ c }) => !c.dead && c.hp - Math.max(0, wert - (c.armor || 0)) <= 0)) await seiteOeffnen('kampf');
  const teile = [];
  for (const { id, c } of ziele) {
    const name = (infoVon(id) || {}).name || c.name;
    if (art === 'schaden') {
      const d = await kampfApi.schaden(c.id, wert);
      if (d !== null) teile.push(name + ' −' + d);
    } else {
      const h = kampfApi.heilen(c.id, wert);
      if (h !== null) teile.push(name + ' +' + h);
    }
  }
  status((art === 'schaden' ? 'Schaden: ' : 'Heilung: ') + teile.join(', ') + ' LP');
  $('grWert').value = '';
}
$('grSchaden').onclick = () => gruppeLp('schaden');
$('grHeilen').onclick = () => gruppeLp('heilen');
$('grWert').onkeydown = (e) => { if (e.key === 'Enter') gruppeLp('schaden'); };
// Duplizieren: alle Tokens außer Spielerfiguren. Steht das Original im Kampf, kommt die Kopie mit gleichen Werten dazu.
async function duplizieren(id, ziel) {
  const i = stand.infos[id], f = stand.figuren[id];
  if (!i || !f || i.entfernt) return null;
  if (id.startsWith('c:') || id.startsWith('d:')) { status('Spielerfiguren lassen sich nicht duplizieren.'); return null; }
  const g = i.groesse || 1;
  const wunsch = ziel || { x: f.x + FELD * g, y: f.y };
  if (i.art === 'gegner' && i.vorlage && vorlagen[i.vorlage] && !eintragFuerToken(id)) {
    return gegnerSetzen(i.vorlage, { x: wunsch.x, y: wunsch.y, versteckt: i.versteckt, groesse: i.groesse });
  }
  const pos = freiNahe(wunsch.x, wunsch.y, g);
  const neu = (id.startsWith('tisch-') ? 'tisch-' : 'g-') + crypto.randomUUID().slice(0, 8);
  merke('figuren', neu);
  stand.figuren[neu] = { x: pos.x, y: pos.y, t: Date.now() };
  senden('gesetzt', { id: neu, ...stand.figuren[neu] });
  const kopie = { ...i, entfernt: false };
  delete kopie.kampfNr; delete kopie.kampfId; delete kopie.zustaende; delete kopie.t;
  const c = eintragFuerToken(id);
  if (!c) kopie.name = eindeutigerName(String(i.name || 'Token').replace(/\s+\d+$/, ''));
  infoSetzen(neu, kopie);
  if (c) {
    await kampfStarten();
    if (kampfApi) {
      const e = kampfApi.eintragHinzu({ name: c.baseName || String(c.name || 'Gegner').replace(/\s+\d+$/, ''), hp: c.maxHp, armor: c.armor, kritThreshold: c.kritThreshold,
        attack: c.attack, damage: c.damage, initiative: c.baseInit, apMax: c.apMax, manaMax: c.manaMax });
      if (kampfGesehen) kampfGesehen.add(e.id);
      infoSetzen(neu, { name: 'Gegner ' + e.instanceNum, kampfNr: e.instanceNum, kampfId: e.id });
      kampfApi.speichern();
    }
  }
  return neu;
}
$('btnDuplizieren').onclick = async () => {
  const neu = await duplizieren(ausgewaehlt);
  if (neu) { auswahlSchliessen(); status('Dupliziert.'); }
};
// Nachträglich in den Kampf: öffnet die Kampfwerte wie bei einem neuen Token
$('btnInKampf').onclick = () => {
  const id = ausgewaehlt; if (!id) return;
  auswahlSchliessen();
  neuesTokenOeffnen(id, true);
};

// Kopieren und Einfügen mit der Tastatur (Strg/Cmd+C, Strg/Cmd+V; Strg/Cmd+D dupliziert sofort)
let ablage = [];          // [{ id, dx, dy }] relativ zum ersten
let mausWelt = null;      // letzte Mausposition auf dem Brett (Weltkoordinaten)
$('flaeche').addEventListener('pointermove', (e) => { mausWelt = brett.zuWelt(e.clientX, e.clientY); });
function auswahlIds() {
  const ids = gruppe && gruppe.size ? [...gruppe] : ausgewaehlt ? [ausgewaehlt] : [];
  return ids.filter((id) => stand.figuren[id] && !(id.startsWith('c:') || id.startsWith('d:')));
}
document.addEventListener('keydown', async (e) => {
  if (!istSL || tischModus || !(e.ctrlKey || e.metaKey)) return;
  if (e.target.closest('input, textarea, select, [contenteditable]')) return;
  const k = e.key.toLowerCase();
  if (k === 'c') {
    const ids = auswahlIds(); if (!ids.length) return;
    const f0 = stand.figuren[ids[0]];
    ablage = ids.map((id) => ({ id, dx: stand.figuren[id].x - f0.x, dy: stand.figuren[id].y - f0.y }));
    status(ids.length === 1 ? 'Token kopiert – mit Strg+V einfügen.' : ids.length + ' Tokens kopiert – mit Strg+V einfügen.');
    e.preventDefault();
  } else if (k === 'v' && ablage.length) {
    e.preventDefault();
    const basis = mausWelt || (() => { const a = brett.ansicht(); return { x: a.cx, y: a.cy }; })();
    let n = 0;
    for (const a of ablage) if (await duplizieren(a.id, { x: basis.x + a.dx, y: basis.y + a.dy })) n++;
    if (n) status(n === 1 ? 'Eingefügt.' : n + ' Tokens eingefügt.');
  } else if (k === 'd') {
    const ids = auswahlIds(); if (!ids.length) return;
    e.preventDefault();
    for (const id of ids) await duplizieren(id);
    status('Dupliziert.');
  }
});
$('btnEntfernen').onclick = () => {
  const id = ausgewaehlt;
  auswahlSchliessen();
  infoSetzen(id, { entfernt: true });
};
$('btnAuswahlZu').onclick = auswahlSchliessen;

// ---------- Figur aufs Brett ----------
function figurSetzen(id, info) {
  const a = brett.ansicht();
  const { x, y } = freiNahe(a.cx, a.cy, 1);
  merke('figuren', id);
  stand.figuren[id] = { x, y, t: Date.now() };
  senden('gesetzt', { id, x, y, t: stand.figuren[id].t });
  infoSetzen(id, { ...info, entfernt: false });
}

function gegnerSetzen(vorlageId, { x, y, versteckt = true, groesse } = {}) {
  const v = vorlagen[vorlageId];
  if (!v) return;
  const g = groesse || v.groesse || 1;
  let nr = 1;   // laufende Nummer pro Vorlage
  for (const i of Object.values(stand.infos)) {
    if (i.vorlage === vorlageId && !i.entfernt && i.nr >= nr) nr = i.nr + 1;
  }
  if (x === undefined) {
    const a = brett.ansicht();
    x = a.cx; y = a.cy;
  }
  ({ x, y } = freiNahe(x, y, g));
  const id = 'g-' + crypto.randomUUID().slice(0, 8);
  merke('figuren', id);
  stand.figuren[id] = { x, y, t: Date.now() };
  senden('gesetzt', { id, ...stand.figuren[id] });
  infoSetzen(id, { art: 'gegner', vorlage: vorlageId, nr, versteckt, groesse: g, entfernt: false });
  return id;
}

// ---------- Seitenleiste (nur Spielleitung) ----------
let seiteTab = 'karten';
let konten = [];                 // bekannte Discord-Konten [{ id, discord_name }]
const offeneDetails = new Set(); // aufgeklappte "Bearbeiten"-Bereiche bleiben beim Neuzeichnen offen

function seiteOffen() { return $('seite').classList.contains('offen'); }
function panelAktiv(tab) { return seiteOffen() && seiteTab === tab; }

async function seiteOeffnen(tab) {
  seiteTab = tab || seiteTab;
  $('seite').classList.add('offen');
  document.body.classList.add('seite-offen');
  for (const b of document.querySelectorAll('#menuePunkte [data-tab]')) b.classList.toggle('an', b.dataset.tab === seiteTab);
  $('btnKampf').classList.toggle('an', seiteTab === 'kampf');
  $('seiteTitel').textContent = { karten: 'Karten', gegner: 'Gegner', charaktere: 'Spieler', kampf: 'Kampf' }[seiteTab];
  $('seiteKarten').classList.toggle('aktiv', seiteTab === 'karten');
  $('seiteGegner').classList.toggle('aktiv', seiteTab === 'gegner');
  $('seiteCharaktere').classList.toggle('aktiv', seiteTab === 'charaktere');
  $('seiteKampf').classList.toggle('aktiv', seiteTab === 'kampf');
  $('seite').classList.toggle('breit', seiteTab === 'kampf');
  document.body.classList.toggle('seite-breit', seiteTab === 'kampf');
  if (seiteTab === 'kampf' || seiteTab === 'gegner') await kampfAnzeigen(seiteTab);
  if (seiteTab === 'karten') { await kartenBibLaden(); kartenZeigen(); kartenPanelZeigen(); }
  if (seiteTab === 'gegner') { await vorlagenLaden(); vorlagenZeigen(); }
  if (seiteTab === 'charaktere') {
    await charaktereLaden();
    const { data } = await db.from('profile').select('id, discord_name').order('discord_name');
    konten = data || [];
    charZeilenZeigen();
  }
}
function seiteSchliessen() {
  $('seite').classList.remove('offen');
  document.body.classList.remove('seite-offen', 'seite-breit');
  for (const b of document.querySelectorAll('#menuePunkte [data-tab]')) b.classList.remove('an');
  $('btnKampf').classList.remove('an');
}
$('btnSeiteZu').onclick = seiteSchliessen;

// Menü unten links: Zahnrad klappt die Bereiche aus; Klick auf den offenen Bereich schließt ihn wieder
function menueUmschalten(auf) {
  const offen = auf ?? !$('menue').classList.contains('offen');
  $('menue').classList.toggle('offen', offen);
  $('btnMenue').setAttribute('aria-expanded', String(offen));
}
$('btnMenue').onclick = () => menueUmschalten();
for (const b of document.querySelectorAll('#menuePunkte [data-tab]')) b.onclick = () => {
  if (panelAktiv(b.dataset.tab)) seiteSchliessen(); else seiteOeffnen(b.dataset.tab);
  menueUmschalten(false);
};
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#menue')) menueUmschalten(false); }, true);
// Würfelleiste im Tracker schließen, sobald irgendwo im VTT ein Knopf gedrückt wird
document.addEventListener('pointerdown', (e) => { if (kampfApi && e.target.closest('button')) kampfApi.wuerfelLeisteZu(); }, true);

// Bausteine für Listeneinträge
function knopf(text, onclick, klasse = 'btn klein') {
  const b = document.createElement('button');
  b.className = klasse;
  b.textContent = text;
  b.onclick = onclick;
  return b;
}
function rundBild({ bild, farbe, zeichen }) {
  const s = document.createElement('span');
  s.className = 'rund';
  s.style.backgroundImage = bild ? `url("${bildAnzeige(bild)}")` : '';
  s.style.backgroundColor = farbe;
  s.textContent = bild ? '' : zeichen;
  return s;
}
function vorschauBild(bild) {
  const img = document.createElement('img');
  img.className = 'vorschau';
  img.alt = '';
  img.src = bildAnzeige(bild);
  return img;
}
function eintrag({ schluessel, bildEl, titel, unter, knoepfe = [], details }) {
  const e = document.createElement('div');
  e.className = 'eintrag';
  const kopf = document.createElement('div');
  kopf.className = 'eintrag-kopf';
  if (bildEl) kopf.appendChild(bildEl);
  const t = document.createElement('div');
  t.className = 'titel';
  t.textContent = titel;
  if (unter) { const sm = document.createElement('small'); sm.textContent = unter; t.appendChild(sm); }
  kopf.appendChild(t);
  for (const k of knoepfe) kopf.appendChild(k);
  e.appendChild(kopf);
  if (details) {
    const d = document.createElement('details');
    d.innerHTML = '<summary>Bearbeiten</summary>';
    d.appendChild(details);
    d.open = offeneDetails.has(schluessel);
    d.ontoggle = () => (d.open ? offeneDetails.add(schluessel) : offeneDetails.delete(schluessel));
    e.appendChild(d);
  }
  return e;
}
function feld(beschriftung, element) {
  const f = document.createDocumentFragment();
  const s = document.createElement('span');
  s.textContent = beschriftung;
  f.appendChild(s);
  f.appendChild(element);
  return f;
}
function eingabe(typ, wert, onchange, attr = {}) {
  const i = document.createElement('input');
  i.type = typ;
  i.value = wert ?? '';
  Object.assign(i, attr);
  i.onchange = () => onchange(i.value, i);
  return i;
}
function symbolAuswahl(wert, onchange) {
  const sel = document.createElement('select');
  sel.innerHTML = '<option value="">–</option>' + SYMBOLE.map((e) => `<option${e === wert ? ' selected' : ''}>${e}</option>`).join('');
  if (wert && !SYMBOLE.includes(wert)) sel.insertAdjacentHTML('beforeend', `<option selected>${esc(wert)}</option>`);
  sel.onchange = () => onchange(sel.value || null);
  return sel;
}
function zahl(v, std) {
  return Number(String(v).replace(',', '.')) || std;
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

// ---------- Seitenleiste: Gegner ----------
function vorlagenZeigen() {
  const wrap = $('vorlagenListe');
  wrap.innerHTML = '';
  const liste = Object.values(vorlagen).sort((a, b) => a.name.localeCompare(b.name));
  if (!liste.length) wrap.innerHTML = '<div class="hinweis">Noch keine Vorlagen.</div>';
  for (const v of liste) wrap.appendChild(vorlageZeile(v));
}

function vorlageZeile(v) {
  const aendern = async (werte) => {
    Object.assign(v, werte);
    if (await vorlageSpeichern(v)) { allesZeigen(); vorlagenZeigen(); }
  };
  const d = document.createElement('div');
  const f = document.createElement('div');
  f.className = 'felder';
  f.appendChild(feld('Name', eingabe('text', v.name, (w) => aendern({ name: w.trim() || 'Gegner' }), { maxLength: 40 })));
  f.appendChild(feld('Größe', eingabe('number', v.groesse || 1, (w, i) => {
    const g = Math.min(50, Math.max(0.25, zahl(w, 1)));
    i.value = String(g);
    aendern({ groesse: g });
  }, { min: 0.25, max: 50, step: 0.25 })));
  f.appendChild(feld('Symbol', symbolAuswahl(v.symbol, (w) => aendern({ symbol: w }))));
  f.appendChild(feld('Farbe', eingabe('color', farbeHex(v.farbe || farbeAusId('v' + v.id)), (w) => aendern({ farbe: w }))));
  d.appendChild(f);
  const r = document.createElement('div');
  r.className = 'reihe';
  r.appendChild(knopf('Bild hochladen', async () => {
    const datei = await dateiWaehlen();
    if (!datei) return;
    try { await aendern({ bild: await bildHochladen(datei) }); } catch (e) { fehler(e.message || String(e)); }
  }));
  r.appendChild(knopf('Aus Sammlung', async () => {
    const t = await sammlungWaehlen();
    if (t) await aendern({ bild: t.bild });
  }));
  if (v.bild) r.appendChild(knopf('Bild entfernen', () => aendern({ bild: null })));
  r.appendChild(knopf('Löschen', async () => {
    if (!confirmLoeschen(v.name)) return;
    const { error } = await loesche('vorlagen', v.id);
    if (error) { fehler('Löschen fehlgeschlagen: ' + error.message); return; }
    delete vorlagen[v.id];
    senden('vorlagen', {});
    vorlagenZeigen();
    allesZeigen();
  }, 'btn klein gefahr'));
  d.appendChild(r);

  return eintrag({
    schluessel: 'v:' + v.id,
    bildEl: rundBild({ bild: v.bild, farbe: v.farbe || farbeAusId('v' + v.id), zeichen: v.symbol || (v.name || '?').charAt(0).toUpperCase() }),
    titel: v.name,
    unter: 'Größe ' + String(v.groesse || 1).replace('.', ',') + ' Felder',
    knoepfe: [
      knopf('Setzen', () => gegnerSetzen(v.id), 'btn klein primaer'),
    ],
    details: d,
  });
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
  offeneDetails.add('v:' + v.id);
  vorlagenZeigen();
}
$('btnVorlageBild').onclick = () => neueVorlage(true);
$('btnVorlageOhne').onclick = () => neueVorlage(false);
$('btnVorlageSammlung').onclick = async () => {
  const t = await sammlungWaehlen();
  if (!t) return;
  const v = { id: crypto.randomUUID().slice(0, 8), name: t.name, bild: t.bild, symbol: null, farbe: null, groesse: 1 };
  vorlagen[v.id] = v;
  await vorlageSpeichern(v);
  offeneDetails.add('v:' + v.id);
  vorlagenZeigen();
};

// ---------- Seitenleiste: Karten ----------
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
      const { error } = await hochladen(pfad, blob, 'image/webp');
      if (error) throw new Error('Hochladen fehlgeschlagen: ' + error.message);
      return { url: db.storage.from('bilder').getPublicUrl(pfad).data.publicUrl, w, h };
    }
    massstab *= 0.8;
  }
  throw new Error('Das Bild ist zu groß, auch verkleinert über 5 MB.');
}

function kartenPanelZeigen() {
  if (!panelAktiv('karten')) return;
  rasterAnwenden();
  const brettListe = $('kartenAufBrett');
  brettListe.innerHTML = '';
  const platziert = Object.entries(stand.karten).filter(([, k]) => !k.entfernt && kartenBib[k.karte])
    .sort((a, b) => (b[1].z || 0) - (a[1].z || 0));
  if (!platziert.length) brettListe.innerHTML = '<div class="hinweis">Keine Karte auf dem Brett.</div>';
  for (const [id, k] of platziert) {
    const lib = kartenBib[k.karte];
    const felder = Math.round((k.breite / FELD) * 100) / 100;
    brettListe.appendChild(eintrag({
      bildEl: vorschauBild(lib.bild),
      titel: lib.name,
      unter: (k.sichtbar ? 'sichtbar' : 'nur für dich') + ' · ' + String(felder).replace('.', ',') + ' Felder breit',
      knoepfe: [
        knopf(k.sichtbar ? 'Verstecken' : 'Zeigen', () => karteAendern(id, { sichtbar: !k.sichtbar })),
        knopf('Auswählen', () => {
          const h = k.breite * (lib.verhaeltnis || 1);
          brett.zeigeBereich({ cx: k.x + k.breite / 2, cy: k.y + h / 2, breite: k.breite * 1.05, hoehe: h * 1.05 });
          karteAuswaehlen(id);
        }),
      ],
    }));
  }
  const bib = $('kartenBibliothek');
  bib.innerHTML = '';
  const liste = Object.values(kartenBib);
  if (!liste.length) bib.innerHTML = '<div class="hinweis">Noch keine Karten hochgeladen.</div>';
  for (const lib of liste) bib.appendChild(kartenBibZeile(lib));
}

function kartenBibZeile(lib) {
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
    karteAuswaehlen(id);
  };
  const d = document.createElement('div');
  const f = document.createElement('div');
  f.className = 'felder';
  f.appendChild(feld('Name', eingabe('text', lib.name, async (w) => {
    lib.name = w.trim() || 'Karte';
    const { error } = await schreibe('karten', { ...lib, aktualisiert: new Date().toISOString() });
    if (error) fehler('Speichern fehlgeschlagen: ' + error.message);
    senden('kartenbib', {});
    kartenPanelZeigen();
  }, { maxLength: 60 })));
  d.appendChild(f);
  const r = document.createElement('div');
  r.className = 'reihe';
  r.appendChild(knopf('Löschen', async () => {
    if (!confirmLoeschen(lib.name)) return;
    const { error } = await loesche('karten', lib.id);
    if (error) { fehler('Löschen fehlgeschlagen: ' + error.message); return; }
    delete kartenBib[lib.id];
    senden('kartenbib', {});
    kartenZeigen();
    kartenPanelZeigen();
  }, 'btn klein gefahr'));
  d.appendChild(r);
  return eintrag({
    schluessel: 'k:' + lib.id,
    bildEl: vorschauBild(lib.bild),
    titel: lib.name,
    knoepfe: [knopf('Setzen', () => setzen(true), 'btn klein primaer'), knopf('Versteckt', () => setzen(false))],
    details: d,
  });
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
    const { error } = await schreibe('karten', { ...lib, aktualisiert: new Date().toISOString() });
    if (error) throw new Error('Speichern fehlgeschlagen: ' + error.message);
    kartenBib[lib.id] = lib;
    senden('kartenbib', {});
    kartenPanelZeigen();
    status('Karte hochgeladen.');
  } catch (e) {
    fehler(e.message || String(e));
  }
};
$('rasterAn').onchange = (e) => rasterSetzen({ an: e.target.checked });
$('rasterEinrasten').onchange = (e) => rasterSetzen({ einrasten: e.target.checked });
$('rasterFarbe').onchange = (e) => rasterSetzen({ farbe: e.target.value });
$('rasterDeckkraft').oninput = (e) => {
  stand.raster.deckkraft = Number(e.target.value);
  brett.setzeRaster(stand.raster);
};
$('rasterDeckkraft').onchange = (e) => rasterSetzen({ deckkraft: Number(e.target.value) });

// ---------- Seitenleiste: Charaktere ----------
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
  const aufBrett = sichtbareIds();
  const gruppen = {};
  for (const ch of Object.values(charaktere)) (gruppen[ch.gruppe || 'Ohne Gruppe'] ||= []).push(ch);
  for (const g of Object.keys(gruppen).sort()) {
    const u = document.createElement('div');
    u.className = 'gruppe';
    u.textContent = g;
    wrap.appendChild(u);
    for (const ch of gruppen[g].sort((a, b) => a.name.localeCompare(b.name))) wrap.appendChild(charZeile(ch, aufBrett.has('c:' + ch.id)));
  }
  const ohne = konten.filter((k) => !charakterVonDiscord(k.id) && !SPIELLEITUNG.includes(k.id));
  $('kontenOhne').textContent = ohne.length
    ? 'Konten ohne Charakter: ' + ohne.map((k) => `${k.discord_name || '?'} (${k.id})`).join(', ')
    : '';
}

function charZeile(ch, aufBrett) {
  const aendern = async (werte) => {
    Object.assign(ch, werte);
    const ok = await charakterSpeichern(ch);
    if (ok) { allesZeigen(); charZeilenZeigen(); }
    return ok;
  };
  const d = document.createElement('div');
  const f = document.createElement('div');
  f.className = 'felder';
  f.appendChild(feld('Name', eingabe('text', ch.name, async (w) => {
    const alt = ch.name;
    await aendern({ name: w.trim() || 'Ohne Namen' });
    spielerAbgleichen(ch, alt);
  }, { maxLength: 40 })));
  f.appendChild(feld('Gruppe', gruppenAuswahl(ch.gruppe, async (w) => { await aendern({ gruppe: w }); spielerAbgleichen(ch); })));
  if (!istGast(ch.discord_id)) f.appendChild(feld('Discord-ID', eingabe('text', ch.discord_id, async (w, i) => {
    const did = w.replace(/\D/g, '') || null;
    i.value = did || '';
    if (did) {   // eine Discord-ID gehört immer nur zu einem Charakter
      for (const andere of Object.values(charaktere)) {
        if (andere.id !== ch.id && andere.discord_id === did) { andere.discord_id = null; await charakterSpeichern(andere); }
      }
    }
    await aendern({ discord_id: did });
  }, { inputMode: 'numeric', placeholder: 'leer = kein Konto' })));
  f.appendChild(feld('Symbol', symbolAuswahl(ch.symbol, async (w) => { await aendern({ symbol: w }); spielerAbgleichen(ch); })));
  f.appendChild(feld('Farbe', eingabe('color', farbeHex(ch.farbe || farbeAusId('c:' + ch.id)), (w) => aendern({ farbe: w }))));
  d.appendChild(f);
  const r = document.createElement('div');
  r.className = 'reihe';
  r.appendChild(knopf('Bild hochladen', async () => {
    const datei = await dateiWaehlen();
    if (!datei) return;
    try { await aendern({ bild: await bildHochladen(datei) }); } catch (e) { fehler(e.message || String(e)); }
  }));
  r.appendChild(knopf('Aus Sammlung', async () => {
    const t = await sammlungWaehlen();
    if (t) await aendern({ bild: t.bild });
  }));
  if (ch.bild) r.appendChild(knopf('Bild entfernen', () => aendern({ bild: null })));

  r.appendChild(knopf('Löschen', async () => {
    if (!confirmLoeschen(ch.name)) return;
    const { error } = await loesche('charaktere', ch.id);
    if (error) { fehler('Löschen fehlgeschlagen: ' + error.message); return; }
    delete charaktere[ch.id];
    senden('charaktere', {});
    charZeilenZeigen();
    allesZeigen();
  }, 'btn klein gefahr'));
  d.appendChild(r);

  const n = kontoName(ch.discord_id);
  const bogen = bogenVon(ch.discord_id);
  const unter = (istGast(ch.discord_id) ? 'ohne Discord, über App-Code' : ch.discord_id ? (n ? 'Discord: ' + n : 'Konto noch nicht gesehen') : 'kein Discord-Konto')
    + (bogen ? ' · Bogen: ' + bogenText(bogen) : '');
  // App-Code für diesen Charakter (für alle: mit Discord, aber ohne Laptop, oder ganz ohne Discord → Gast-ID)
  const appCode = knopf('App-Code', async () => {
    if (!ch.discord_id) { if (!(await aendern({ discord_id: '0' + Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) => b % 10).join('') }))) return; }
    koppelnOeffnen(() => vtt('gastCode', { id: ch.discord_id, name: ch.name }), ch.name);
  });
  appCode.title = 'Code für die Aborea-App dieses Spielers (30 Minuten gültig)';
  const setzen = knopf(aufBrett ? 'Auf dem Brett' : 'Aufs Brett', () => {
    figurSetzen('c:' + ch.id, { art: 'charakter' });
    charZeilenZeigen();
  });
  setzen.disabled = aufBrett;
  return eintrag({
    schluessel: 'c:' + ch.id,
    bildEl: rundBild({ bild: ch.bild, farbe: ch.farbe || farbeAusId('c:' + ch.id), zeichen: ch.symbol || (ch.name || '?').charAt(0).toUpperCase() }),
    titel: ch.name,
    unter,
    knoepfe: [appCode, setzen],
    details: d,
  });
}

// Gruppen kommen aus dem Kampftracker (dazu die, die bei Spielern schon eingetragen sind)
function gruppenAuswahl(wert, onchange) {
  const wrap = document.createElement('span');
  wrap.className = 'gruppenwahl';
  const sel = document.createElement('select');
  const namen = kampfApi ? kampfApi.gruppen().map((g) => g.name) : [];
  for (const c of Object.values(charaktere)) if (c.gruppe && !namen.includes(c.gruppe)) namen.push(c.gruppe);
  sel.innerHTML = '<option value="">– keine –</option>'
    + namen.sort((a, b) => a.localeCompare(b)).map((n) => `<option value="${esc(n)}"${n === wert ? ' selected' : ''}>${esc(n)}</option>`).join('')
    + '<option value="__neu">+ Neue Gruppe …</option>';
  const neu = document.createElement('input');
  neu.type = 'text'; neu.placeholder = 'Name der Gruppe'; neu.maxLength = 30; neu.style.display = 'none';
  sel.onchange = () => {
    if (sel.value !== '__neu') { onchange(sel.value || null); return; }
    sel.style.display = 'none'; neu.style.display = ''; neu.focus();
  };
  const fertig = () => {
    const v = neu.value.trim();
    neu.style.display = 'none'; sel.style.display = '';
    if (v) onchange(v); else sel.value = wert || '';
  };
  neu.onkeydown = (e) => { if (e.key === 'Enter') fertig(); if (e.key === 'Escape') { neu.value = ''; fertig(); } };
  neu.onblur = fertig;
  wrap.append(sel, neu);
  return wrap;
}
// VTT-Spieler ↔ Spieler-Vorlage im Tracker (Name, Symbol, Gruppe)
async function spielerAbgleichen(ch, altName) {
  await kampfStarten();
  if (!kampfApi) return;
  const groupId = ch.gruppe ? kampfApi.gruppeAnlegen(ch.gruppe) : '';
  kampfApi.spielerVorlageSetzen({ vttId: ch.id, name: ch.name, altName, icon: ch.symbol || undefined, groupId });
}

$('btnNeuerChar').onclick = async () => {
  const ch = { id: crypto.randomUUID().slice(0, 8), name: 'Neuer Charakter', gruppe: null, discord_id: null, bild: null, farbe: null };
  charaktere[ch.id] = ch;
  await charakterSpeichern(ch);
  spielerAbgleichen(ch);
  offeneDetails.add('c:' + ch.id);
  charZeilenZeigen();
};
$('btnFigurFrei').onclick = () => {
  const id = 'tisch-' + crypto.randomUUID().slice(0, 8);
  figurSetzen(id, { art: 'tisch', name: 'Figur', farbe: '#6a6f78', bild: '' });
  auswahlOeffnen(id);
  $('auswahlName').select();
};


// ---------- Leiste ----------
// Aufklappmenüs der Leiste (Raster, Ansichten): unter dem Knopf, schließen bei Klick daneben oder Esc
function aufklappen(knopf, menue) {
  const offen = !$(menue).classList.contains('offen');
  aufklappZu();
  if (!offen) return;
  const r = $(knopf).getBoundingClientRect();
  const el = $(menue);
  el.classList.add('offen');
  el.style.left = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, r.left + r.width / 2 - el.offsetWidth / 2)) + 'px';
  $(knopf).classList.add('offen');
}
function aufklappZu() {
  for (const el of document.querySelectorAll('.aufklapp.offen')) el.classList.remove('offen');
  for (const el of document.querySelectorAll('#leiste .knopf.offen')) el.classList.remove('offen');
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.aufklapp, #btnRaster, #btnAnsicht')) aufklappZu();
}, true);
$('btnRaster').onclick = () => aufklappen('btnRaster', 'rasterMenue');
$('btnAnsicht').onclick = () => aufklappen('btnAnsicht', 'ansichtMenue');
// Charakterbogen-App verbinden: Code holen und anzeigen (10 Minuten gültig)
let koppelUhr = null;
const istGast = (did) => /^0\d{15}$/.test(String(did || ''));
async function koppelnOeffnen(holen, fuer) {
  $('koppeln').classList.add('offen');
  $('koppelTitel').textContent = fuer ? 'App-Code für ' + fuer : 'Charakterbogen verbinden';
  $('koppelCode').textContent = '…';
  $('koppelZeit').textContent = '';
  const j = await holen();
  if (j.error) { $('koppelCode').textContent = '–'; $('koppelZeit').textContent = 'Fehler: ' + (j.error.message || j.error); return; }
  $('koppelCode').textContent = j.code.slice(0, 3) + '-' + j.code.slice(3);
  clearInterval(koppelUhr);
  const zeigen = () => {
    const rest = Math.max(0, Math.round((j.exp - Date.now()) / 1000));
    $('koppelZeit').textContent = rest ? `Gültig noch ${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, '0')} min, nur einmal verwendbar.` : 'Abgelaufen – bitte neu öffnen.';
    if (!rest) clearInterval(koppelUhr);
  };
  zeigen();
  koppelUhr = setInterval(zeigen, 1000);
}
$('btnKoppeln').onclick = () => {
  const name = (charakterVonDiscord(ichId) || {}).name || (anwesend[ichId] || {}).name || '';
  koppelnOeffnen(() => vtt('codeAnlegen', { name }));
};
$('koppelnZu').onclick = () => { $('koppeln').classList.remove('offen'); clearInterval(koppelUhr); };

$('btnKampf').onclick = () => (panelAktiv('kampf') ? seiteSchliessen() : seiteOeffnen('kampf'));
// Klick in die Zugleiste links: Tracker öffnen, zum Eintrag springen (nur Spielleitung)
$('kampfLeiste').onclick = (e) => {
  const el = e.target.closest('.kl-eintrag');
  if (!el || !istSL || tischModus) return;
  const c = el.dataset.nr
    ? kampfTeilnehmer.find((x) => x.type === 'npc' && String(x.instanceNum) === el.dataset.nr)
    : kampfTeilnehmer.find((x) => x.type === 'player' && x.name === el.dataset.name);
  zumKampfEintragDirekt(c);
};
$('btnPlus').onclick = () => brett.zoomUm(1.25);
$('btnMinus').onclick = () => brett.zoomUm(0.8);
$('btnTeilen').onclick = () => {   // Spielleitung: alle sehen jetzt diesen Ausschnitt
  aufklappZu();
  $('btnTeilen').classList.add('an'); setTimeout(() => $('btnTeilen').classList.remove('an'), 600);
  senden('alleansicht', brett.ansicht());
  status('Alle sehen jetzt deinen Ausschnitt.');
};
$('btnMitte').onclick = () => {
  const f = ichId && stand.figuren[tokenVonDiscord(ichId)];
  if (f) brett.zentriereAuf(f.x, f.y);
};

// ---------- Sprechanzeige ----------
// Discord meldet jedem Activity-Fenster, wer im Sprachkanal redet. Tisch und Großansicht bekommen es
// per Live-Abgleich – aber nur, wenn eine solche Ansicht offen ist, und nur von einem Activity-Fenster.
let sprechLokal = false;     // dieses Fenster bekommt die Ereignisse direkt von Discord
let zuschauerBis = 0;        // bis wann Tisch/Großansicht als offen gelten
const sprechPause = {};
const sprichtGerade = {};
const sprechNotaus = {};
function sprechen(userId, an) {
  clearTimeout(sprechPause[userId]);
  if (an) sprechZustand(userId, true);
  else sprechPause[userId] = setTimeout(() => sprechZustand(userId, false), 400);   // kurze Atempausen überbrücken
}
function sprechZustand(userId, an, vonFern = false) {
  clearTimeout(sprechNotaus[userId]);
  if (an && vonFern) sprechNotaus[userId] = setTimeout(() => sprechZustand(userId, false, true), 20000);   // falls „aus“ verloren geht
  if (!!sprichtGerade[userId] === an) return;
  sprichtGerade[userId] = an;
  const tid = tokenVonDiscord(userId);
  if (tid) brett.spricht(tid, an);
  const ichSende = Object.keys(anwesend).sort()[0] === ichId;   // nur ein Activity-Fenster sendet weiter
  if (!vonFern && sprechLokal && ichSende && Date.now() < zuschauerBis) senden('spricht', { u: userId, an });
}

// ---------- Teilnehmer ----------
function teilnehmerAusDiscord(participants) {
  for (const k of Object.keys(anwesend)) delete anwesend[k];
  for (const p of participants) anwesend[p.id] = { name: p.nickname || p.global_name || p.username };
  const wer = participants.map((p) => {
    const ch = charakterVonDiscord(p.id);
    return ch ? ch.name : anwesend[p.id].name;
  }).join(', ');
  $('liveDot').title = 'Dabei: ' + wer + ' · Version ' + VERSION;
  allesZeigen();
}

// ---------- Live-Kanal ----------
function kanalVerbinden() {
  const k = db.channel('vtt-' + raumId, { config: { broadcast: { self: false } } });
  kanal = k;
  k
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
    .on('broadcast', { event: 'flaeche' }, ({ payload: p }) => standUebernehmen({ flaechen: { [p.id]: p.f } }))
    .on('broadcast', { event: 'kampf' }, ({ payload: p }) => standUebernehmen({ kampf: p }))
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
      // Tisch-Ansicht und Großansicht kennen die Discord-Teilnehmer nur hierüber
      if (inDiscord) return;
      for (const k of Object.keys(anwesend)) delete anwesend[k];
      Object.assign(anwesend, p.anwesend || {});
      allesZeigen();
    })
    .on('broadcast', { event: 'anfrage' }, () => {
      if (tischModus) return;
      senden('stand', stand);
      if (inDiscord) senden('anwesend', { anwesend });
    })
    .on('broadcast', { event: 'stand' }, ({ payload: p }) => {
      standUebernehmen(p);
    })
    .on('broadcast', { event: 'tischansicht' }, ({ payload: p }) => {
      if (tischModus) { tvBereich = p; brett.zeigeBereich(p); }
    })
    .on('broadcast', { event: 'alleansicht' }, ({ payload: p }) => { tvBereich = p; brett.zeigeBereich(p); })
    .on('broadcast', { event: 'spricht' }, ({ payload: p }) => { if (!sprechLokal) sprechZustand(p.u, p.an, true); })
    .on('broadcast', { event: 'zuschauer' }, () => { zuschauerBis = Date.now() + 150000; })
    .on('broadcast', { event: 'ereignis' }, ({ payload: p }) => ereignisZeigen(p))
    .on('broadcast', { event: 'wurf3d' }, ({ payload: p }) => wurfZeigen(p))
    .on('broadcast', { event: 'tresen' }, ({ payload: p }) => tresenEmpfangen(p))
    .subscribe((s, err) => {
      if (k !== kanal) return;   // alter Kanal nach einem Neuaufbau
      kanalStatus = s;
      if (s === 'SUBSCRIBED') {
        const wieder = kanalWarSchonDa;
        kanalWarSchonDa = true;
        clearTimeout(kanalWachT);
        status((tischModus ? 'Tisch-Ansicht verbunden' : wieder ? 'Wieder verbunden' : 'Live verbunden') + ' · Version ' + VERSION);
        liveAnzeige('live', 'Live verbunden');
        senden('anfrage', {});   // die anderen schicken ihren Stand – Verpasstes kommt so nach
        if (inDiscord) senden('anwesend', { anwesend });
        if (!inDiscord) { senden('zuschauer', {}); if (!zuschauerT) zuschauerT = setInterval(() => senden('zuschauer', {}), 60000); }
        if (wieder) boegenLaden().then(() => allesZeigen()).catch(() => {});
      } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') {
        // kurze Aussetzer (z. B. „socket closed 1006/1001“) sind normal: still neu verbinden, keine Fehlermeldung
        status('Verbindung kurz unterbrochen – verbinde neu …');
        liveAnzeige('fehler', 'Verbindung unterbrochen, verbinde neu' + (err ? ' (' + (err.message || String(err)) + ')' : ''));
        kanalWachen();
      }
    });
}
// Wachhund: kommt der Kanal nicht von selbst zurück, wird er neu aufgebaut
let kanalStatus = '', kanalWarSchonDa = false, kanalWachT = 0, zuschauerT = 0;
function kanalWachen(ms = 6000) {
  clearTimeout(kanalWachT);
  kanalWachT = setTimeout(() => {
    if (kanalStatus === 'SUBSCRIBED') return;
    const alt = kanal;
    try { db.removeChannel(alt); } catch (e) { /* weg */ }
    kanalVerbinden();
    kanalWachen(Math.min(30000, ms * 1.5));
  }, ms);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && kanal && kanalStatus && kanalStatus !== 'SUBSCRIBED') kanalWachen(300);
});
window.addEventListener('online', () => { if (kanal && kanalStatus !== 'SUBSCRIBED') kanalWachen(300); });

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
} else if (browserModus) {
  startBrowser().catch(fehlerBeimStart);
} else {
  status('Diese Seite läuft nur als Activity in Discord.');
}

// ---------- Fernseher: Vollbild auf dem zweiten Bildschirm ----------
// Mit der Fensterverwaltung des Browsers (Chrome/Edge) geht die Ansicht mit einem Klick als Vollbild
// auf den angeschlossenen Bildschirm (den größten, der nicht der aktuelle ist). Ohne sie: Vollbild hier.
let tvBildschirme = null, tvBereich = null, tvVerweigert = false;
async function tvBildschirmeHolen() {
  if (!('getScreenDetails' in window)) return null;
  try { tvBildschirme = await window.getScreenDetails(); tvVerweigert = false; } catch (e) { tvBildschirme = null; tvVerweigert = true; }
  return tvBildschirme;
}
function tvZiel() {
  if (!tvBildschirme) return null;
  const andere = tvBildschirme.screens.filter((b) => b !== tvBildschirme.currentScreen);
  return andere.sort((a, b) => b.width * b.height - a.width * a.height)[0] || null;
}
function tvHinweis() {
  const n = tvBildschirme ? tvBildschirme.screens.length : 0;
  $('tvHinweis').textContent = !('getScreenDetails' in window)
    ? 'Dieser Browser kann nicht selbst auf den zweiten Bildschirm wechseln (geht in Chrome oder Edge). Das Vollbild öffnet sich hier – vorher das Fenster auf den Fernseher ziehen.'
    : tvBildschirme ? (n > 1 ? `Geht als Vollbild auf den zweiten Bildschirm (${tvZiel().width}×${tvZiel().height}). Zurück mit Esc.` : 'Nur ein Bildschirm gefunden – ist der Fernseher angeschlossen und als „erweitert“ eingestellt?')
      : tvVerweigert ? 'Der Browser darf keine Fenster auf deinen Bildschirmen platzieren. Erlauben: Schloss-Symbol links neben der Adresse → „Fensterverwaltung“. Bis dahin öffnet sich das Vollbild hier.'
        : 'Beim ersten Mal fragt der Browser, ob die Seite Fenster auf deinen Bildschirmen platzieren darf – bitte erlauben.';
}
async function aufFernseher() {
  if (!tvBildschirme && 'getScreenDetails' in window) {
    const vorher = navigator.userActivation ? navigator.userActivation.isActive : true;
    await tvBildschirmeHolen();
    tvHinweis();
    // Die Erlaubnis-Abfrage kann den Klick „verbrauchen“ – dann einfach nochmal klicken
    if (navigator.userActivation && !navigator.userActivation.isActive && vorher) { $('tvStartKnopf').textContent = 'Jetzt auf den Fernseher'; return; }
  }
  const ziel = tvZiel();
  try {
    await document.documentElement.requestFullscreen(ziel ? { screen: ziel, navigationUI: 'hide' } : { navigationUI: 'hide' });
  } catch (e) { $('tvHinweis').textContent = 'Vollbild ging nicht: ' + (e.message || e); }
}
function tvVorbereiten() {
  $('tvStartKnopf').onclick = aufFernseher;
  document.addEventListener('fullscreenchange', () => {
    document.body.classList.toggle('vollbild', !!document.fullscreenElement);
    $('tvStartKnopf').textContent = 'Auf dem Fernseher anzeigen';
  });
  // Größe geändert (Vollbild, anderer Bildschirm): geteilten Ausschnitt neu einpassen
  window.addEventListener('resize', () => { if (tvBereich) setTimeout(() => brett.zeigeBereich(tvBereich), 60); });
  // Schon erlaubt? Dann die Bildschirme gleich holen – dann reicht ein Klick
  if (navigator.permissions && 'getScreenDetails' in window) {
    navigator.permissions.query({ name: 'window-management' }).then((p) => { if (p.state === 'granted') tvBildschirmeHolen().then(tvHinweis); else tvHinweis(); }).catch(tvHinweis);
  } else tvHinweis();
}

async function startTisch() {
  tvVorbereiten();
  phase = 'Tisch laden';
  status('Tisch-Ansicht: lade …');
  db = createClient(SUPABASE_URL, SUPABASE_KEY, { realtime: { params: { eventsPerSecond: 20 } } });
  raumId = tischRaum;
  sitzung = new URLSearchParams(location.hash.slice(1)).get('s');
  await charaktereLaden();
  await vorlagenLaden();
  await kartenBibLaden();
  await laden();
  eigeneLaden();
  rasterAnwenden();
  allesZeigen();
  phase = 'Tisch live';
  await boegenLaden();
  boegenLive();
  kanalVerbinden();
  kampfLeisteZeigen();
}

async function start() {
  patchUrlMappings(MAPPINGS);

  phase = 'Discord verbinden'; status('Verbinde mit Discord …');
  const sdk = new DiscordSDK(CLIENT_ID);
  await sdk.ready();

  phase = 'Discord-Anmeldung'; status('Anmeldung …');
  const anmelden = (scope) => sdk.commands.authorize({ client_id: CLIENT_ID, response_type: 'code', state: '', prompt: 'none', scope });
  const grund = ['identify', 'guilds', 'applications.commands'];
  let code, mitSprechen = true;
  try {
    ({ code } = await anmelden([...grund, 'rpc.voice.read']));   // für die Sprechanzeige
  } catch (e) {
    mitSprechen = false;
    ({ code } = await anmelden(grund));
  }

  phase = 'Token-Tausch';
  const daten = await tokenTauschen({ code });
  sitzung = daten.sitzung || null;
  if (!sitzung) status('Hinweis: Edge Function ist noch die alte Fassung – Speichern klappt erst nach dem Update.');

  phase = 'Authentifizierung';
  const auth = await sdk.commands.authenticate({ access_token: daten.access_token });
  if (!auth) throw new Error('Discord-Anmeldung fehlgeschlagen.');

  await startGemeinsam({
    id: auth.user.id,
    name: auth.user.global_name || auth.user.username,
    raum: 'kanal-' + (sdk.channelId || sdk.instanceId),
    linkOeffnen: (url) => sdk.commands.openExternalLink({ url }),
    teilnehmer: async () => {
      const { participants } = await sdk.commands.getInstanceConnectedParticipants();
      teilnehmerAusDiscord(participants);
      sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', ({ participants }) => {
        teilnehmerAusDiscord(participants);
        senden('anwesend', { anwesend });
      });
      if (!mitSprechen) { status('Sprechanzeige aus (keine Berechtigung von Discord).'); return; }
      try {
        await sdk.subscribe('SPEAKING_START', ({ user_id }) => sprechen(user_id, true), { channel_id: sdk.channelId });
        await sdk.subscribe('SPEAKING_STOP', ({ user_id }) => sprechen(user_id, false), { channel_id: sdk.channelId });
        sprechLokal = true;
      } catch (e) {
        status('Sprechanzeige nicht verfügbar: ' + (e.message || JSON.stringify(e)));
      }
    },
  });
}

// ---------- Schreiben nur über die Edge Function (prüft die Discord-Anmeldung) ----------
async function vtt(aktion, daten) {
  try {
    const r = await fetch(SUPABASE_URL + '/functions/v1/discord-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aktion, sitzung, ...daten }),
    });
    let j = null;
    try { j = await r.json(); } catch (e) { /* keine JSON-Antwort */ }
    if (!r.ok || !j || j.error) {
      const text = j && j.error ? (typeof j.error === 'string' ? j.error : JSON.stringify(j.error)) : 'Status ' + r.status;
      return { error: { message: text } };
    }
    return j;
  } catch (e) {
    return { error: { message: e.message || String(e) } };
  }
}
const schreibe = (tabelle, zeile) => vtt('schreiben', { tabelle, zeile });
const loesche = (tabelle, id) => vtt('loeschen', { tabelle, id });
async function hochladen(pfad, blob, typ) {
  const j = await vtt('hochladen', { pfad });
  if (j.error) return j;
  const { error } = await db.storage.from('bilder').uploadToSignedUrl(j.pfad, j.token, blob, { contentType: typ });
  return { error };
}

async function tokenTauschen(werte) {
  const antwort = await fetch(SUPABASE_URL + '/functions/v1/discord-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(werte),
  });
  const rohtext = await antwort.text();
  let daten = null;
  try { daten = JSON.parse(rohtext); } catch (e) { /* keine JSON-Antwort */ }
  if (!antwort.ok || !daten || !daten.access_token) {
    throw new Error('Token-Tausch fehlgeschlagen.\nAdresse: ' + antwort.url +
      '\nStatus: ' + antwort.status + '\nAntwort: ' + rohtext.slice(0, 300));
  }
  return daten;
}

// ---------- Großansicht im Browser (mit Discord-Anmeldung, ohne Activity-Fenster) ----------
// Ablauf: Link aus der Activity (?gross=<raum>) → Anmeldung bei Discord → zurück mit ?code=…&state=…
async function startBrowser() {
  const gemerkt = (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } };
  const merken = (k, v) => { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) { /* egal */ } };

  if (params.get('code')) {
    phase = 'Browser-Anmeldung'; status('Anmeldung …');
    if (params.get('state') !== gemerkt('vtt-state')) throw new Error('Anmeldung abgebrochen (falscher Zustand). Bitte den Link aus Discord noch mal öffnen.');
    const daten = await tokenTauschen({ code: params.get('code'), redirect_uri: SEITE });
    if (!daten.user) throw new Error('Discord hat kein Konto zurückgegeben. Edge Function aktuell?');
    merken('vtt-ich', JSON.stringify({ id: daten.user.id, name: daten.user.global_name || daten.user.username, sitzung: daten.sitzung || '' }));
    merken('vtt-state', null);
    history.replaceState(null, '', location.pathname + '?gross=' + encodeURIComponent(gemerkt('vtt-raum') || ''));
  }

  const raum = params.get('gross') || gemerkt('vtt-raum');
  if (!raum) { status('Bitte die Großansicht über den Knopf in der Discord-Activity öffnen.'); return; }
  merken('vtt-raum', raum);

  let ich = null;
  try { ich = JSON.parse(gemerkt('vtt-ich') || 'null'); } catch (e) { /* neu anmelden */ }
  if (ich && ich.sitzung === undefined) ich = null;   // Anmeldung aus der Zeit vor der Sitzung: einmal neu anmelden
  if (!ich) {
    status('Weiter zu Discord …');
    const state = crypto.randomUUID();
    merken('vtt-state', state);
    location.href = 'https://discord.com/oauth2/authorize?' + new URLSearchParams({
      client_id: CLIENT_ID, response_type: 'code', redirect_uri: SEITE, scope: 'identify', state, prompt: 'none',
    });
    return;
  }

  document.body.classList.add('browser');
  sitzung = ich.sitzung || null;
  if (!sitzung) status('Hinweis: Edge Function ist noch die alte Fassung – Speichern klappt erst nach dem Update.');
  await startGemeinsam({
    id: ich.id,
    name: ich.name,
    raum,
    linkOeffnen: async (url) => { window.open(url, '_blank'); },
    teilnehmer: async () => { /* kommen per Live-Abgleich aus der Activity */ },
  });
  // In der Großansicht wird der Knopf zum Vollbild-Schalter
  $('btnGross').title = 'Vollbild ein/aus';
  $('btnGross').setAttribute('aria-label', 'Vollbild');
  $('btnGross').onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch((e) => fehler('Vollbild nicht möglich: ' + e.message));
  };
}

// Gemeinsamer Teil für Activity und Großansicht
async function startGemeinsam({ id, name, raum, linkOeffnen, teilnehmer }) {
  ichId = id;
  istSL = SPIELLEITUNG.includes(ichId);
  if (istSL) {
    document.body.classList.add('spielleitung');
  }

  raumId = raum;
  db = createClient(SUPABASE_URL, SUPABASE_KEY, { realtime: { params: { eventsPerSecond: 20 } } });

  const oeffnen = async (url) => {
    try { await linkOeffnen(url); } catch (e) { fehler('Link öffnen fehlgeschlagen: ' + (e.message || JSON.stringify(e))); }
  };
  $('btnTisch').onclick = async () => {
    aufklappZu();
    // Der Fernseher bekommt einen eigenen Schlüssel (24 h), damit dort gezogene Figuren gespeichert werden
    const t = await vtt('tisch', { raum: raumId });
    if (t.error) fehler('Tisch-Schlüssel: ' + t.error.message);
    oeffnen(SEITE + '?tisch=' + encodeURIComponent(raumId) + (t.sitzung ? '#s=' + encodeURIComponent(t.sitzung) : ''));
  };
  $('btnGross').onclick = () => oeffnen(SEITE + '?gross=' + encodeURIComponent(raumId));

  phase = 'Charaktere'; status('Lade Charaktere …');
  await charaktereLaden();
  await vorlagenLaden();
  await kartenBibLaden();
  await boegenLaden();
  boegenLive();

  phase = 'Laden'; status('Lade gespeicherten Stand …');
  await laden();
  eigeneLaden();

  phase = 'Teilnehmer';
  await teilnehmer();

  // Konto merken, damit die Spielleitung es in den Einstellungen sieht
  const meinName = (anwesend[ichId] && anwesend[ichId].name) || name;
  await kontoMerken(ichId, meinName);

  // Dem Server sagen, in welcher Welt (Sprachkanal) ich gerade bin: Aktionen aus der App landen dann hier
  const hierMelden = () => vtt('hier', { raum: raumId }).catch(() => {});
  hierMelden(); setInterval(hierMelden, 10 * 60000);
  if (istSL && !tischModus) musikStart();

  // Eigenes Token wieder aufs Brett, falls es entfernt war
  const meinToken = tokenVonDiscord(ichId);
  if (stand.infos[meinToken] && stand.infos[meinToken].entfernt) infoSetzen(meinToken, { entfernt: false });

  const meine = stand.figuren[meinToken];
  if (meine && brett.figur(meinToken)) brett.zentriereAuf(meine.x, meine.y);
  else brett.zentriereAuf(FELD * 3, FELD * 2);

  phase = 'Live-Abgleich'; status('Verbinde Live-Abgleich …');
  kanalVerbinden();
  kampfLeisteZeigen();
  if (istSL) kampfStarten();
}
