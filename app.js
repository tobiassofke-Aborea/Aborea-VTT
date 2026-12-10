import { DiscordSDK, patchUrlMappings } from './discord-sdk.js?v=7';
import { createClient } from './supabase.js?v=7';
import { erstelleBrett, FELD } from './brett.js?v=7';

const CLIENT_ID = '1580513559975043176';
const SUPABASE_URL = 'https://ryhlmebteibaotgyarpe.supabase.co';
const SUPABASE_KEY = 'sb_publishable_-JAkvziBv4S0wX5Ngt_qlA_Clgaxy6w';
const SEITE = 'https://tobiassofke-aborea.github.io/Aborea-VTT/';

// Discord-IDs der Spielleitung (sehen die Spielleiter-Knöpfe).
const SPIELLEITUNG = ['396274440025145344'];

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
  figuren: {},              // id -> { x, y, t }
  raster: { an: true, t: 0 },
};
const namen = {};           // id -> Anzeigename (nur aktuell Anwesende)
let ichId = null;
let kanal = null;
let db = null;              // Supabase-Client
let raumId = null;          // ein Raum pro Sprachkanal
let phase = 'Beginn';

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
  beiAnsicht: ({ zoom }) => { $('zoomwert').textContent = Math.round(zoom * 100) + ' %'; },
});

// ---------- Leiste ----------
$('btnRaster').onclick = () => {
  const an = !brett.rasterAn;
  stand.raster = { an, t: Date.now() };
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

function rasterAnwenden() {
  brett.setzeRaster(stand.raster.an);
  $('btnRaster').classList.toggle('an', stand.raster.an);
}

// ---------- Hilfen ----------
function farbe(id) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h}, 55%, 42%)`;
}

function figurZeigen(id) {
  const f = stand.figuren[id];
  if (!f || !namen[id]) return;
  brett.setzeFigur(id, { x: f.x, y: f.y, name: namen[id], farbe: farbe(id), ich: id === ichId });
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

// ---------- Speichern ----------
// Nur wer selbst etwas ändert, speichert (1 Sekunde verzögert).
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

function standUebernehmen(fremd) {
  for (const [id, f] of Object.entries(fremd.figuren || {})) {
    if (!stand.figuren[id] || f.t > stand.figuren[id].t) {
      stand.figuren[id] = f;
      figurZeigen(id);
    }
  }
  if (fremd.raster && fremd.raster.t > stand.raster.t) {
    stand.raster = fremd.raster;
    rasterAnwenden();
  }
}

// ---------- Teilnehmer ----------
// liste: [{ id, name }]
function teilnehmerSetzen(liste) {
  const sortiert = [...liste].sort((a, b) => a.id.localeCompare(b.id));
  const da = new Set();
  sortiert.forEach((p, i) => {
    da.add(p.id);
    namen[p.id] = p.name;
    if (!stand.figuren[p.id]) {
      // Startplatz: nebeneinander in einer Reihe; t = 0, damit echte Züge gewinnen
      stand.figuren[p.id] = { x: i * FELD * 2, y: 0, t: 0 };
    }
    figurZeigen(p.id);
  });
  for (const id of Object.keys(namen)) {
    if (!da.has(id)) { delete namen[id]; brett.entferneFigur(id); }
  }
  $('wer').textContent = sortiert.map((p) => p.name).join(', ');
}

let teilnehmerListe = [];
function teilnehmerAusDiscord(participants) {
  teilnehmerListe = participants.map((p) => ({ id: p.id, name: p.nickname || p.global_name || p.username }));
  teilnehmerSetzen(teilnehmerListe);
  senden('teilnehmer', { liste: teilnehmerListe });
}

// ---------- Live-Kanal ----------
function kanalVerbinden() {
  kanal = db.channel('vtt-' + raumId, { config: { broadcast: { self: false } } });
  kanal
    .on('broadcast', { event: 'bewegt' }, ({ payload: p }) => {
      if (!namen[p.id]) return;
      brett.setzeFigur(p.id, { x: p.x, y: p.y });
    })
    .on('broadcast', { event: 'gesetzt' }, ({ payload: p }) => {
      standUebernehmen({ figuren: { [p.id]: { x: p.x, y: p.y, t: p.t } } });
    })
    .on('broadcast', { event: 'raster' }, ({ payload: p }) => {
      standUebernehmen({ raster: p });
    })
    .on('broadcast', { event: 'anfrage' }, () => {
      if (tischModus) return;
      senden('stand', stand);
      senden('teilnehmer', { liste: teilnehmerListe });
    })
    .on('broadcast', { event: 'stand' }, ({ payload: p }) => {
      standUebernehmen(p);
    })
    .on('broadcast', { event: 'teilnehmer' }, ({ payload: p }) => {
      if (tischModus) teilnehmerSetzen(p.liste || []);
    })
    .on('broadcast', { event: 'tischansicht' }, ({ payload: p }) => {
      if (tischModus) brett.zeigeBereich(p);
    })
    .subscribe((s, err) => {
      if (s === 'SUBSCRIBED') {
        status(tischModus ? 'Tisch-Ansicht verbunden.' : 'Live verbunden. Wer ist da:');
        if (tischModus) setTimeout(() => $('info').classList.add('aus'), 3000);
        senden('anfrage', {});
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
  phase = 'Tisch live';
  kanalVerbinden();
}

async function start() {
  patchUrlMappings([{ prefix: '/supabase', target: 'ryhlmebteibaotgyarpe.supabase.co' }]);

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

  const istSpielleitung = SPIELLEITUNG.length === 0 || SPIELLEITUNG.includes(ichId);
  if (istSpielleitung) document.body.classList.add('spielleitung');

  raumId = 'kanal-' + (sdk.channelId || sdk.instanceId);
  db = createClient(SUPABASE_URL, SUPABASE_KEY, { realtime: { params: { eventsPerSecond: 20 } } });

  // Tisch-Ansicht im Browser öffnen
  $('btnTisch').onclick = async () => {
    try {
      await sdk.commands.openExternalLink({ url: SEITE + '?tisch=' + encodeURIComponent(raumId) });
    } catch (e) {
      fehler('Link öffnen fehlgeschlagen: ' + (e.message || JSON.stringify(e)));
    }
  };

  phase = 'Teilnehmer';
  const { participants } = await sdk.commands.getInstanceConnectedParticipants();
  teilnehmerAusDiscord(participants);
  sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', ({ participants }) => teilnehmerAusDiscord(participants));

  phase = 'Laden'; status('Lade gespeicherten Stand …');
  await laden();

  const meine = stand.figuren[ichId];
  if (meine) brett.zentriereAuf(meine.x, meine.y);

  phase = 'Live-Abgleich'; status('Verbinde Live-Abgleich …');
  kanalVerbinden();
}
