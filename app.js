import { DiscordSDK, patchUrlMappings, attemptRemap } from './discord-sdk.js?v=10';
import { createClient } from './supabase.js?v=10';
import { erstelleBrett, FELD } from './brett.js?v=10';

const CLIENT_ID = '1580513559975043176';
const SUPABASE_HOST = 'ryhlmebteibaotgyarpe.supabase.co';
const SUPABASE_URL = 'https://' + SUPABASE_HOST;
const SUPABASE_KEY = 'sb_publishable_-JAkvziBv4S0wX5Ngt_qlA_Clgaxy6w';
const SEITE = 'https://tobiassofke-aborea.github.io/Aborea-VTT/';

// Discord-IDs der Spielleitung (sehen die Spielleiter-Knöpfe, dürfen alles bewegen).
const SPIELLEITUNG = ['396274440025145344'];

// Adressen, die in Discord über den Proxy laufen (müssen im Developer Portal als URL-Mapping stehen).
const MAPPINGS = [
  { prefix: '/supabase', target: SUPABASE_HOST },
  { prefix: '/discord-cdn', target: 'cdn.discordapp.com' },
];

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

// ---------- gemeinsamer Stand ----------
// Jede Änderung trägt einen Zeitstempel t; der neuere gewinnt.
const stand = {
  figuren: {},              // id -> { x, y, t }                                  Position
  infos: {},                // id -> { name, bild, farbe, art, entfernt, t }      Aussehen
  raster: { an: true, t: 0 },
};
const anwesend = {};        // Discord-Teilnehmer gerade in der Activity: id -> { name, bild }
let ichId = null;
let istSL = false;
let kanal = null;
let db = null;
let raumId = null;
let phase = 'Beginn';
let ausgewaehlt = null;     // id des Tokens im Auswahlfeld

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

// Bildadresse für die Anzeige: in Discord über den Proxy umleiten
function bildAnzeige(url) {
  if (!url) return '';
  if (!inDiscord) return url;
  try { return attemptRemap({ url: new URL(url), mappings: MAPPINGS }).toString(); }
  catch (e) { return url; }
}


function infoVon(id) {
  const i = stand.infos[id];
  if (i) return i;
  if (anwesend[id]) return { name: anwesend[id].name, bild: '', art: 'discord', t: 0 };
  return null;
}

function darfZiehen(id) {
  return istSL || id === ichId;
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
function figurZeigen(id) {
  const info = infoVon(id);
  if (!info || info.entfernt) { brett.entferneFigur(id); return; }
  if (!stand.figuren[id]) stand.figuren[id] = freierPlatz();
  const f = stand.figuren[id];
  brett.setzeFigur(id, {
    x: f.x, y: f.y,
    name: info.name || '?',
    farbe: info.farbe || farbeAusId(id),
    bild: bildAnzeige(info.bild),
    ich: id === ichId,
    ziehbar: !tischModus && darfZiehen(id),
  });
}

function allesZeigen() {
  const ids = new Set([...Object.keys(stand.infos), ...Object.keys(anwesend)]);
  for (const id of ids) figurZeigen(id);
  for (const id of brett.figurIds()) if (!ids.has(id)) brett.entferneFigur(id);
  if (ausgewaehlt) auswahlFuellen();
}

// Startplatz: erstes freies Feld in der oberen Reihe; t = 0, damit echte Züge gewinnen
function freierPlatz() {
  const belegt = new Set(Object.values(stand.figuren).map((f) => Math.round(f.x) + ',' + Math.round(f.y)));
  for (let i = 0; i < 200; i++) {
    const x = i * FELD * 2, y = 0;
    if (!belegt.has(x + ',' + y)) return { x, y, t: 0 };
  }
  return { x: 0, y: 0, t: 0 };
}

function rasterAnwenden() {
  brett.setzeRaster(stand.raster.an);
  $('btnRaster').classList.toggle('an', stand.raster.an);
}

// ---------- Stand ändern ----------
function infoSetzen(id, aenderung) {
  const alt = stand.infos[id] || infoVon(id) || {};
  const neu = { ...alt, ...aenderung, t: Date.now() };
  stand.infos[id] = neu;
  senden('info', { id, info: neu });
  figurZeigen(id);
  if (ausgewaehlt === id) auswahlFuellen();
  planeSpeichern();
}

function standUebernehmen(fremd) {
  for (const [id, f] of Object.entries(fremd.figuren || {})) {
    if (!stand.figuren[id] || f.t > stand.figuren[id].t) {
      stand.figuren[id] = f;
      figurZeigen(id);
    }
  }
  for (const [id, i] of Object.entries(fremd.infos || {})) {
    if (!stand.infos[id] || i.t > stand.infos[id].t) {
      stand.infos[id] = i;
      figurZeigen(id);
    }
  }
  if (fremd.raster && fremd.raster.t > stand.raster.t) {
    stand.raster = fremd.raster;
    rasterAnwenden();
  }
  if (ausgewaehlt) auswahlFuellen();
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
  const { error } = await db.from('raeume').upsert({
    id: raumId, stand, aktualisiert: new Date().toISOString(),
  });
  if (error) fehler('Speichern fehlgeschlagen: ' + error.message);
}
async function laden() {
  const { data, error } = await db.from('raeume').select('stand').eq('id', raumId).maybeSingle();
  if (error) { fehler('Laden fehlgeschlagen: ' + error.message); return; }
  if (data && data.stand) standUebernehmen(data.stand);
}

// ---------- Bilder hochladen ----------
// Bild auf 256×256 zuschneiden (Mitte), als WebP in Supabase Storage ablegen.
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

async function bildAendern(id) {
  const datei = await dateiWaehlen();
  if (!datei) return;
  status('Lade Bild hoch …');
  try {
    const url = await bildHochladen(datei);
    infoSetzen(id, { bild: url });
    if (istDiscordToken(id)) await profilSpeichern(id, { bild: url });
    status('Bild gespeichert.');
  } catch (e) {
    fehler(e.message || String(e));
  }
}

// Profile (Tabelle "profile"): ein Eintrag pro Discord-Konto, gepflegt von der Spielleitung.
// Name, Bild und Farbe gelten in allen Räumen.
function istDiscordToken(id) {
  const i = infoVon(id);
  return i && i.art === 'discord';
}
async function profilLaden(id) {
  const { data, error } = await db.from('profile').select('*').eq('id', id).maybeSingle();
  if (error) { fehler('Profil laden fehlgeschlagen: ' + error.message); return null; }
  return data;
}
async function profilSpeichern(id, werte) {
  const { error } = await db.from('profile').upsert({ id, ...werte, aktualisiert: new Date().toISOString() });
  if (error) fehler('Profil speichern fehlgeschlagen: ' + error.message);
}
// Profil auf das Token im aktuellen Raum übertragen
function profilAnwenden(id, profil, discordName) {
  const name = (profil && profil.name) || discordName || '?';
  const bild = (profil && profil.bild) || '';
  const farbe = (profil && profil.farbe) || undefined;
  const alt = stand.infos[id];
  if (!alt || alt.entfernt || alt.art !== 'discord' || alt.name !== name || (alt.bild || '') !== bild || alt.farbe !== farbe) {
    infoSetzen(id, { name, bild, farbe, art: 'discord', entfernt: false });
  }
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
  $('auswahlName').value = info.name || '';
  $('auswahlName').disabled = !istSL;
  $('auswahlFarbe').value = farbeHex(info.farbe || farbeAusId(id));
  $('zeileFarbe').style.display = istSL ? '' : 'none';
  $('btnBild').style.display = istSL ? '' : 'none';
  $('btnBildWeg').style.display = istSL && info.bild ? '' : 'none';
  $('btnEntfernen').style.display = istSL ? '' : 'none';
  $('auswahlHinweis').textContent = info.art === 'discord' ? 'Discord-Konto · gilt in allen Räumen' : 'Tisch-Figur';
  $('auswahlHinweis').style.display = istSL ? '' : 'none';
}

// hsl(...) oder #rrggbb -> #rrggbb für das Farbfeld
function farbeHex(farbe) {
  if (farbe.startsWith('#')) return farbe;
  const d = document.createElement('div');
  d.style.color = farbe;
  document.body.appendChild(d);
  const rgb = getComputedStyle(d).color.match(/\d+/g).map(Number);
  d.remove();
  return '#' + rgb.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
}

$('auswahlName').onchange = () => {
  const name = $('auswahlName').value.trim() || 'Figur';
  infoSetzen(ausgewaehlt, { name });
  if (istDiscordToken(ausgewaehlt)) profilSpeichern(ausgewaehlt, { name });
};
$('auswahlFarbe').onchange = () => {
  const farbe = $('auswahlFarbe').value;
  infoSetzen(ausgewaehlt, { farbe });
  if (istDiscordToken(ausgewaehlt)) profilSpeichern(ausgewaehlt, { farbe });
};
$('btnBild').onclick = () => bildAendern(ausgewaehlt);
$('btnBildWeg').onclick = async () => {
  const id = ausgewaehlt;
  infoSetzen(id, { bild: '' });
  if (istDiscordToken(id)) await profilSpeichern(id, { bild: '' });
};
$('btnEntfernen').onclick = () => {
  const id = ausgewaehlt;
  auswahlSchliessen();
  infoSetzen(id, { entfernt: true });
};
$('btnAuswahlZu').onclick = auswahlSchliessen;

// ---------- Profilliste (nur Spielleitung) ----------
async function profilListeOeffnen() {
  $('profile').style.display = 'block';
  $('profilZeilen').textContent = 'Lade …';
  const { data, error } = await db.from('profile').select('*').order('discord_name');
  if (error) { $('profilZeilen').textContent = 'Fehler: ' + error.message; return; }
  $('profilZeilen').textContent = '';
  if (!data.length) {
    $('profilZeilen').textContent = 'Noch keine Profile. Ein Profil entsteht, sobald jemand die Activity zum ersten Mal startet.';
    return;
  }
  for (const pr of data) $('profilZeilen').appendChild(profilZeile(pr));
}

function profilZeile(pr) {
  const z = document.createElement('div');
  z.className = 'pzeile';
  z.innerHTML = `
    <span class="pbild"></span>
    <span class="pdaten">
      <input type="text" class="pname" maxlength="40" placeholder="Name">
      <span class="pdiscord"></span>
    </span>
    <input type="color" class="pfarbe" title="Farbe">
    <button class="pbtn">Bild</button>
    <button class="pweg" title="Bild entfernen">×</button>`;
  const bildEl = z.querySelector('.pbild');
  const zeigeBild = () => {
    bildEl.style.backgroundImage = pr.bild ? `url("${bildAnzeige(pr.bild)}")` : '';
    bildEl.style.backgroundColor = pr.farbe || farbeAusId(pr.id);
    bildEl.textContent = pr.bild ? '' : ((pr.name || pr.discord_name || '?').charAt(0).toUpperCase());
  };
  z.querySelector('.pname').value = pr.name || '';
  z.querySelector('.pdiscord').textContent = 'Discord: ' + (pr.discord_name || pr.id);
  z.querySelector('.pfarbe').value = farbeHex(pr.farbe || farbeAusId(pr.id));
  zeigeBild();

  const aendern = async (werte) => {
    Object.assign(pr, werte);
    zeigeBild();
    await profilSpeichern(pr.id, werte);
    if (stand.infos[pr.id] || anwesend[pr.id]) profilAnwenden(pr.id, pr, pr.discord_name);
  };
  z.querySelector('.pname').onchange = (e) => aendern({ name: e.target.value.trim() });
  z.querySelector('.pfarbe').onchange = (e) => aendern({ farbe: e.target.value });
  z.querySelector('.pweg').onclick = () => aendern({ bild: '' });
  z.querySelector('.pbtn').onclick = async () => {
    const datei = await dateiWaehlen();
    if (!datei) return;
    try { await aendern({ bild: await bildHochladen(datei) }); }
    catch (e) { fehler(e.message || String(e)); }
  };
  return z;
}
$('btnProfile').onclick = profilListeOeffnen;
$('btnProfileZu').onclick = () => { $('profile').style.display = 'none'; };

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
  const f = ichId && stand.figuren[ichId];
  if (f) brett.zentriereAuf(f.x, f.y);
};
$('btnTischSenden').onclick = () => {
  senden('tischansicht', brett.ansicht());
  status('Ansicht an den Tisch geschickt.');
};
$('btnNeueFigur').onclick = () => {
  const id = 'tisch-' + crypto.randomUUID().slice(0, 8);
  const a = brett.ansicht();
  const x = Math.round(a.cx / FELD) * FELD, y = Math.round(a.cy / FELD) * FELD;
  stand.figuren[id] = { x, y, t: Date.now() };
  senden('gesetzt', { id, x, y, t: stand.figuren[id].t });
  infoSetzen(id, { name: 'Figur', art: 'tisch', farbe: '#6a6f78', bild: '' });
  auswahlOeffnen(id);
  $('auswahlName').select();
};

// ---------- Teilnehmer ----------
function teilnehmerAusDiscord(participants) {
  for (const k of Object.keys(anwesend)) delete anwesend[k];
  for (const p of participants) {
    anwesend[p.id] = { name: p.nickname || p.global_name || p.username };
  }
  $('wer').textContent = participants.map((p) => anwesend[p.id].name).join(', ');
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
    .on('broadcast', { event: 'anfrage' }, () => {
      if (!tischModus) senden('stand', stand);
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
        // eigenes Aussehen allen mitteilen
        if (ichId && stand.infos[ichId]) senden('info', { id: ichId, info: stand.infos[ichId] });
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

  phase = 'Laden'; status('Lade gespeicherten Stand …');
  await laden();

  phase = 'Teilnehmer';
  const { participants } = await sdk.commands.getInstanceConnectedParticipants();
  teilnehmerAusDiscord(participants);
  sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', ({ participants }) => teilnehmerAusDiscord(participants));

  // Eigenes Token aus dem Profil; neues Konto wird angelegt, damit die Spielleitung es pflegen kann
  phase = 'Profil';
  const discordName = (anwesend[ichId] && anwesend[ichId].name) || auth.user.global_name || auth.user.username;
  let profil = await profilLaden(ichId);
  if (!profil) {
    await profilSpeichern(ichId, { discord_name: discordName });
  } else if (profil.discord_name !== discordName) {
    await profilSpeichern(ichId, { discord_name: discordName });
  }
  profilAnwenden(ichId, profil, discordName);

  const meine = stand.figuren[ichId];
  if (meine) brett.zentriereAuf(meine.x, meine.y);

  phase = 'Live-Abgleich'; status('Verbinde Live-Abgleich …');
  kanalVerbinden();
}
