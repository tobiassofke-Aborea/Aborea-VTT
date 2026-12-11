// Aborea Musik-Bot
// Läuft auf dem PC der Spielleitung, folgt ihr in den Discord-Sprachkanal und spielt dort Musik und Geräusche.
// Gesteuert wird er über das Soundboard im VTT (Supabase Realtime, Kanal „musik-<Kopplungscode>“).
// Die Tracks liegen im Musikordner auf diesem PC; sie werden nirgends hochgeladen.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client, GatewayIntentBits, Events } from 'discord.js';
import { joinVoiceChannel, createAudioPlayer, createAudioResource, StreamType, NoSubscriberBehavior, AudioPlayerStatus, VoiceConnectionStatus, entersState } from '@discordjs/voice';
import { createClient } from '@supabase/supabase-js';
import ffmpegPfad from 'ffmpeg-static';
import { Mischpult } from './mixer.js';
import { Bibliothek } from './bibliothek.js';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const EINSTELLUNGEN = path.join(HIER, 'einstellungen.json');

// ---------- Einstellungen ----------
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(EINSTELLUNGEN, 'utf8')); } catch (_) { /* erster Start */ }
cfg = {
  token: '',
  musikOrdner: path.join(HIER, 'Musik'),
  spielleitung: ['396274440025145344'],
  supabaseUrl: 'https://ryhlmebteibaotgyarpe.supabase.co',
  supabaseKey: 'sb_publishable_-JAkvziBv4S0wX5Ngt_qlA_Clgaxy6w',
  ueberblendung: 3,
  ...cfg,
};
if (!cfg.code) cfg.code = crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x').slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, '$1-');
if (!cfg.token) {
  console.log('\nErster Start. Den Bot-Token findest du im Discord-Entwicklerportal unter „Bot“ → „Reset Token“.');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  cfg.token = (await rl.question('Bot-Token einfügen und Enter drücken: ')).trim();
  rl.close();
}
fs.writeFileSync(EINSTELLUNGEN, JSON.stringify(cfg, null, 2));
fs.mkdirSync(cfg.musikOrdner, { recursive: true });

console.log('\n  Aborea Musik-Bot');
console.log('  Musikordner:    ' + cfg.musikOrdner);
console.log('  Kopplungscode:  ' + cfg.code + '   (einmal im VTT beim Notensymbol eintragen)\n');

// ---------- Musik ----------
const bib = new Bibliothek(cfg.musikOrdner, ffmpegPfad);
const pult = new Mischpult({ ffmpeg: ffmpegPfad, lautheit: (id) => bib.info(id), ueberblendung: cfg.ueberblendung });
bib.scannen();
bib.beobachten();
console.log(`  ${bib.tracks.size} Tracks gefunden${bib.messung.fertig < bib.messung.gesamt ? ', Lautheit wird gemessen …' : ''}`);

// ---------- Discord ----------
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play, maxMissedFrames: 250 } });
player.on('error', (e) => console.warn('Abspielfehler:', e.message));
let verbindung = null, kanalName = null;

function abspielen() {
  if (!pult.aktiv) return;
  if (player.state.status === AudioPlayerStatus.Idle) player.play(createAudioResource(pult.strom(), { inputType: StreamType.Raw }));
}
// nichts mehr zu hören: Player anhalten, damit der Bot nicht dauernd „spricht“
setInterval(() => {
  if (!pult.aktiv && Date.now() - pult.leerlaufSeit > 3000 && player.state.status !== AudioPlayerStatus.Idle) player.stop(true);
}, 1000);

function slKanal() {
  for (const g of client.guilds.cache.values()) {
    for (const id of cfg.spielleitung) {
      const vs = g.voiceStates.cache.get(id);
      if (vs && vs.channel) return vs.channel;
    }
  }
  return null;
}
async function folgen() {
  const ch = slKanal();
  if (!ch) {
    if (verbindung) { verbindung.destroy(); verbindung = null; kanalName = null; console.log('  Spielleitung hat den Sprachkanal verlassen – Bot geht auch.'); melden(); }
    return;
  }
  if (verbindung && verbindung.joinConfig.channelId === ch.id && verbindung.state.status !== VoiceConnectionStatus.Destroyed) return;
  if (verbindung) verbindung.destroy();
  verbindung = joinVoiceChannel({ channelId: ch.id, guildId: ch.guild.id, adapterCreator: ch.guild.voiceAdapterCreator, selfDeaf: true });
  verbindung.subscribe(player);
  kanalName = ch.name;
  verbindung.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([entersState(verbindung, VoiceConnectionStatus.Signalling, 5000), entersState(verbindung, VoiceConnectionStatus.Connecting, 5000)]);
    } catch (_) { try { verbindung.destroy(); } catch (_) { /* weg */ } verbindung = null; kanalName = null; melden(); setTimeout(folgen, 2000); }
  });
  try {
    await entersState(verbindung, VoiceConnectionStatus.Ready, 20000);
    console.log(`  Im Sprachkanal „${ch.name}“ (${ch.guild.name}).`);
  } catch (e) { console.warn('  Sprachkanal: Verbindung klappt nicht –', e.message); }
  melden();
}

client.once(Events.ClientReady, async (c) => {
  console.log(`  Angemeldet als ${c.user.tag}.`);
  console.log(`  Bot auf euren Server einladen (nur einmal nötig):\n  https://discord.com/oauth2/authorize?client_id=${c.application.id}&scope=bot&permissions=3145728\n`);
  folgen();
});
client.on(Events.VoiceStateUpdate, (alt, neu) => {
  if (cfg.spielleitung.includes(neu.id) || cfg.spielleitung.includes(alt.id)) setTimeout(folgen, 500);
});

// ---------- Steuerung aus dem VTT ----------
const sb = createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: false }, realtime: { params: { eventsPerSecond: 20 } } });
const kanal = sb.channel('musik-' + cfg.code, { config: { broadcast: { self: false } } });
let meldeT = 0;
function melden() {
  clearTimeout(meldeT);
  meldeT = setTimeout(() => kanal.send({ type: 'broadcast', event: 'zustand', payload: { online: true, kanal: kanalName, ...pult.zustand(), messung: bib.messung, t: Date.now() } }), 150);
}
function listeSenden() { kanal.send({ type: 'broadcast', event: 'liste', payload: { tracks: bib.liste(), t: Date.now() } }); }
pult.aenderung = melden;
let listeT = 0;
bib.aenderung = () => { clearTimeout(listeT); listeT = setTimeout(() => { listeSenden(); melden(); }, 400); };

async function befehl(b) {
  if (!b || typeof b !== 'object') return;
  if (b.art === 'hallo') { listeSenden(); melden(); return; }
  if (b.art === 'spielen' && b.knopf) {
    const tracks = (b.knopf.tracks || []).filter((id) => bib.tracks.has(id));
    if (!tracks.length) { console.warn(`  „${b.knopf.name || '?'}“: keine passenden Tracks im Musikordner.`); return; }
    await Promise.all(tracks.map((id) => bib.bereit(id)));   // ungemessene Tracks zuerst messen
    if (!verbindung) await folgen();
    if (pult.spielen({ ...b.knopf, tracks })) abspielen();
    return;
  }
  if (b.art === 'stoppen') { pult.stoppen(b.knopf || b.ebene || null, b.sofort ? 0.3 : undefined); return; }
  if (b.art === 'lautstaerke') { pult.setzeLautstaerke(b.ebene, b.wert); return; }
  if (b.art === 'spurLautstaerke') { pult.setzeSpurLautstaerke(String(b.knopf || ''), b.wert); return; }
  if (b.art === 'ueberblendung') { pult.ueberblendung = Math.max(0.5, Math.min(10, +b.sek || 3)); cfg.ueberblendung = pult.ueberblendung; fs.writeFileSync(EINSTELLUNGEN, JSON.stringify(cfg, null, 2)); melden(); }
}
kanal.on('broadcast', { event: 'befehl' }, ({ payload }) => { befehl(payload).catch((e) => console.warn('Befehl:', e.message)); })
  .subscribe((st) => {
    if (st === 'SUBSCRIBED') { console.log('  Mit dem VTT verbunden.'); listeSenden(); melden(); }
    if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') console.warn('  Verbindung zum VTT gestört (' + st + '), versuche weiter …');
  });
setInterval(melden, 10000);   // Lebenszeichen fürs VTT

client.login(cfg.token).catch((e) => {
  console.error('\n  Anmeldung bei Discord fehlgeschlagen: ' + e.message);
  console.error('  Stimmt der Token? Zum Ändern einstellungen.json öffnen oder löschen und neu starten.\n');
  process.exit(1);
});
process.on('SIGINT', () => { try { kanal.send({ type: 'broadcast', event: 'zustand', payload: { online: false, t: Date.now() } }); } catch (_) { /* egal */ } setTimeout(() => process.exit(0), 300); });
