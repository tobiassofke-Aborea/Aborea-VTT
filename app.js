import { DiscordSDK, patchUrlMappings } from './discord-sdk.js';

const CLIENT_ID = '1580513559975043176';
const SUPABASE_URL = 'https://ryhlmebteibaotgyarpe.supabase.co';
const SUPABASE_KEY = 'sb_publishable_-JAkvziBv4S0wX5Ngt_qlA_Clgaxy6w'; // öffentlich, ab Schritt 3

const statusEl = document.getElementById('status');
const listeEl = document.getElementById('liste');
const fehlerEl = document.getElementById('fehler');

function status(text) { statusEl.textContent = text; }
function fehler(text) { fehlerEl.textContent += text + '\n'; }

// Läuft die Seite in Discord? Discord hängt frame_id an die Adresse.
const inDiscord = new URLSearchParams(location.search).has('frame_id');

if (!inDiscord) {
  status('Diese Seite läuft nur als Activity in Discord.');
} else {
  start().catch((e) => {
    status('Fehler beim Start.');
    fehler(e && e.message ? e.message : String(e));
  });
}

async function start() {
  // Anfragen an Supabase über Discords Proxy umleiten (URL-Mapping /supabase).
  patchUrlMappings([{ prefix: '/supabase', target: 'ryhlmebteibaotgyarpe.supabase.co' }]);

  const sdk = new DiscordSDK(CLIENT_ID);
  status('Verbinde mit Discord …');
  await sdk.ready();

  status('Anmeldung …');
  const { code } = await sdk.commands.authorize({
    client_id: CLIENT_ID,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify', 'guilds', 'applications.commands'],
  });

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

  const auth = await sdk.commands.authenticate({ access_token: daten.access_token });
  if (!auth) throw new Error('Discord-Anmeldung fehlgeschlagen.');
  const ichId = auth.user.id;

  status('Angemeldet als ' + (auth.user.global_name || auth.user.username) + '. Wer ist da:');

  const zeigen = (teilnehmer) => {
    listeEl.innerHTML = '';
    for (const t of teilnehmer) {
      const li = document.createElement('li');
      li.textContent = t.nickname || t.global_name || t.username;
      if (t.id === ichId) li.className = 'ich';
      listeEl.appendChild(li);
    }
  };

  const { participants } = await sdk.commands.getInstanceConnectedParticipants();
  zeigen(participants);

  sdk.subscribe('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', ({ participants }) => zeigen(participants));
}
