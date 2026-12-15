// Supabase Edge Function "discord-token"
// Anmeldung und alle Schreibzugriffe des VTT laufen hier durch.
//
//   { code }                         Anmeldung aus der Activity
//   { code, redirect_uri }           Anmeldung aus der Großansicht im Browser
//      → { access_token, user, sitzung }
//   { aktion: 'tisch', sitzung, raum }          Schlüssel für die Tisch-Ansicht (Fernseher)
//   { aktion: 'schreiben', sitzung, tabelle, zeile }
//   { aktion: 'loeschen', sitzung, tabelle, id }
//   { aktion: 'hochladen', sitzung, pfad }      signierter Upload-Link für den Bucket „bilder“
//   { aktion: 'hier', sitzung, raum }           Activity meldet die aktuelle Welt (bevorzugt für App-Aktionen)
//   { aktion: 'codeAnlegen', sitzung, name }    Kopplungscode für die Charakterbogen-App (10 Minuten gültig)
//   { aktion: 'gastCode', sitzung, id, name }   Spielleitung: Kopplungscode für einen Charakter (Discord- oder Gast-ID „0…“, 30 Minuten)
//   { aktion: 'koppeln', code }                 App tauscht den Code gegen einen eigenen Ausweis (1 Jahr)
//   { aktion: 'schritt', sitzung, dx, dy }      eigene Figur ein Feld bewegen (Steuerkreuz in der App)
//   { aktion: 'ereignis', sitzung, titel, wert, krit }   Wurf aus der App über der eigenen Figur anzeigen
//
// Die „sitzung“ ist ein von dieser Funktion signierter Ausweis (Discord-ID, Spielleitung ja/nein,
// Ablaufzeit). Signiert wird mit einem Schlüssel, der aus DISCORD_CLIENT_SECRET abgeleitet ist –
// es braucht also kein zusätzliches Secret.
// Braucht die Secrets DISCORD_CLIENT_ID und DISCORD_CLIENT_SECRET (SUPABASE_URL und der
// Service-Schlüssel sind in Edge Functions automatisch vorhanden).

import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const antwort = (daten: unknown, status = 200) => Response.json(daten, { status, headers: CORS });

// Nur diese Weiterleitungs-Adresse ist erlaubt (muss auch im Discord Developer Portal stehen)
const ERLAUBT = 'https://tobiassofke-aborea.github.io/Aborea-VTT/';
// Discord-IDs der Spielleitung
const SPIELLEITUNG = ['396274440025145344'];
// Wer darf welche Tabelle ändern?  alle = jeder Angemeldete, selbst = nur die eigene Zeile,
// eigene = nur Zeilen mit eigener Discord-ID vorne in der id („<discord-id>:…“), sl = Spielleitung
const REGELN: Record<string, 'alle' | 'selbst' | 'eigene' | 'sl'> = {
  raeume: 'alle', profile: 'selbst', boegen: 'eigene', charaktere: 'sl', vorlagen: 'sl', karten: 'sl', kv: 'sl',
};
const STUNDE = 3600 * 1000;

// ---------- Sitzung signieren und prüfen ----------
const enc = new TextEncoder();
let hmacSchluessel: CryptoKey | null = null;
async function schluessel() {
  if (!hmacSchluessel) {
    const roh = await crypto.subtle.digest('SHA-256', enc.encode('vtt-sitzung:' + (Deno.env.get('DISCORD_CLIENT_SECRET') ?? '')));
    hmacSchluessel = await crypto.subtle.importKey('raw', roh, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }
  return hmacSchluessel;
}
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function ausstellen(daten: Record<string, unknown>) {
  const teil = b64(enc.encode(JSON.stringify(daten)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await schluessel(), enc.encode(teil)));
  return teil + '.' + b64(sig);
}
type Sitzung = { id?: string; sl?: boolean; tisch?: boolean; app?: boolean; raum?: string; exp: number };
const CODE_ZEICHEN = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // ohne 0/O, 1/I – leichter abzutippen
async function pruefen(token: unknown): Promise<Sitzung | null> {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [teil, sig] = token.split('.');
  try {
    const ok = await crypto.subtle.verify('HMAC', await schluessel(), unb64(sig), enc.encode(teil));
    if (!ok) return null;
    const s = JSON.parse(new TextDecoder().decode(unb64(teil)));
    return s.exp > Date.now() ? s : null;
  } catch (_) {
    return null;
  }
}

// Kopplungscodes liegen in „kv“, die jeder lesen kann – darum nur als geheimer Fingerabdruck
async function codeSchluessel(code: string) {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await schluessel(), enc.encode('kopplung:' + code)));
  return 'kopplung:' + b64(sig);
}

function erlaubt(s: Sitzung, tabelle: string, zeileId: unknown) {
  if (s.tisch) return tabelle === 'raeume' && zeileId === s.raum;
  const regel = REGELN[tabelle];
  if (!regel) return false;
  if (s.sl) return true;
  if (regel === 'alle') return true;
  if (regel === 'selbst') return zeileId === s.id;
  if (regel === 'eigene') return typeof zeileId === 'string' && !!s.id && zeileId.startsWith(s.id + ':');
  return false;
}

// Zugriff mit dem Service-Schlüssel (umgeht RLS – darum oben die eigenen Regeln)
function admin() {
  let key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  try {
    const neu = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    if (neu.default) key = neu.default;
  } catch (_) { /* alter Schlüssel */ }
  return createClient(Deno.env.get('SUPABASE_URL') ?? '', key, { auth: { persistSession: false } });
}

// Figur des Spielers und der zuletzt benutzte Raum, in dem sie steht
async function eigeneFigur(db: ReturnType<typeof admin>, discordId: string) {
  // Ein Konto kann mehrere Charaktere haben: der, der gerade auf einem Brett steht, zählt
  const { data: chs } = await db.from('charaktere').select('id').eq('discord_id', discordId);
  const kandidaten = [...(chs || []).map((c) => 'c:' + c.id), 'd:' + discordId];
  // Zuerst die Welt, in der der Spieler gerade in der Activity ist (gemeldet mit „hier“, höchstens 12 Stunden alt)
  const { data: wo } = await db.from('kv').select('wert').eq('id', 'wo:' + discordId).maybeSingle();
  let hier: { raum?: string; t?: number } = {};
  try { hier = JSON.parse(wo?.wert || '{}'); } catch (_) { /* leer */ }
  if (hier.raum && Date.now() - (hier.t || 0) < 12 * STUNDE) {
    const { data: r } = await db.from('raeume').select('id,stand').eq('id', hier.raum).maybeSingle();
    const tok = r && kandidaten.find((t) => r.stand?.figuren?.[t] && !r.stand?.infos?.[t]?.entfernt);
    if (tok) return { tok, raum: r };
  }
  // sonst: das zuletzt benutzte Brett, auf dem die Figur steht
  const { data: raeume } = await db.from('raeume').select('id,stand').order('aktualisiert', { ascending: false }).limit(5);
  for (const r of raeume || []) {
    const tok = kandidaten.find((t) => r.stand?.figuren?.[t] && !r.stand?.infos?.[t]?.entfernt);
    if (tok) return { tok, raum: r };
  }
  return { tok: kandidaten[0], raum: null };
}
// Live-Nachricht an alle offenen VTT-Fenster eines Raums
async function live(raumId: string, event: string, payload: unknown) {
  let key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  try { const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}'); if (k.default) key = k.default; } catch (_) { /* alter Schlüssel */ }
  await fetch((Deno.env.get('SUPABASE_URL') ?? '') + '/realtime/v1/api/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key },
    body: JSON.stringify({ messages: [{ topic: 'vtt-' + raumId, event, payload }] }),
  }).catch(() => {});
}

// ---------- Anmeldung bei Discord ----------
async function anmelden(code: string, redirect_uri?: string) {
  if (redirect_uri && redirect_uri !== ERLAUBT) return antwort({ error: 'redirect_uri nicht erlaubt' }, 400);
  const body = new URLSearchParams({
    client_id: Deno.env.get('DISCORD_CLIENT_ID') ?? '',
    client_secret: Deno.env.get('DISCORD_CLIENT_SECRET') ?? '',
    grant_type: 'authorization_code',
    code,
  });
  if (redirect_uri) body.set('redirect_uri', redirect_uri);
  const r = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await r.json();
  if (!r.ok) return antwort({ error: data }, 400);

  const u = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: 'Bearer ' + data.access_token } });
  const user = u.ok ? await u.json() : null;
  const sitzung = user
    ? await ausstellen({ id: user.id, sl: SPIELLEITUNG.includes(user.id), exp: Date.now() + 72 * STUNDE })
    : null;
  return antwort({
    access_token: data.access_token,
    user: user ? { id: user.id, username: user.username, global_name: user.global_name } : null,
    sitzung,
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const e = await req.json();
    if (!e.aktion) {
      if (!e.code) return antwort({ error: 'code fehlt' }, 400);
      return await anmelden(e.code, e.redirect_uri);
    }

    // App verbinden: Code aus dem VTT gegen einen langen Ausweis tauschen (ohne Anmeldung)
    if (e.aktion === 'koppeln') {
      const code = String(e.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length !== 6) return antwort({ error: 'Der Code hat 6 Zeichen.' }, 400);
      const db = admin();
      const schl = await codeSchluessel(code);
      const { data } = await db.from('kv').select('wert').eq('id', schl).maybeSingle();
      let k: { id: string; sl: boolean; name: string; exp: number } | null = null;
      try { k = data ? JSON.parse(data.wert) : null; } catch (_) { k = null; }
      await db.from('kv').delete().eq('id', schl);   // jeder Code nur einmal
      if (!k || k.exp < Date.now()) return antwort({ error: 'Code ungültig oder abgelaufen. Bitte im VTT einen neuen holen.' }, 400);
      return antwort({
        sitzung: await ausstellen({ id: k.id, sl: k.sl, app: true, exp: Date.now() + 365 * 24 * STUNDE }),
        id: k.id, name: k.name,
      });
    }

    const s = await pruefen(e.sitzung);
    if (!s) return antwort({ error: 'Nicht angemeldet oder Sitzung abgelaufen. Bitte die Activity neu starten.' }, 401);

    if (e.aktion === 'hier') {
      // Activity meldet, in welcher Welt (Sprachkanal) dieses Konto gerade ist
      if (s.tisch || s.app || !s.id) return antwort({ error: 'nicht erlaubt' }, 403);
      const raum = String(e.raum || '');
      if (!/^kanal-[\w-]{1,40}$/.test(raum)) return antwort({ error: 'raum ungültig' }, 400);
      const { error } = await admin().from('kv').upsert({ id: 'wo:' + s.id, wert: JSON.stringify({ raum, t: Date.now() }), aktualisiert: new Date().toISOString() });
      if (error) return antwort({ error: error.message }, 400);
      return antwort({ ok: true });
    }
    if (e.aktion === 'codeAnlegen') {
      if (s.tisch || s.app || !s.id) return antwort({ error: 'nicht erlaubt' }, 403);
      const zufall = crypto.getRandomValues(new Uint8Array(6));
      const code = Array.from(zufall, (b) => CODE_ZEICHEN[b % CODE_ZEICHEN.length]).join('');
      const exp = Date.now() + 10 * 60 * 1000;
      const db = admin();
      // alte Codes aufräumen
      await db.from('kv').delete().like('id', 'kopplung:%').lt('aktualisiert', new Date(Date.now() - 15 * 60 * 1000).toISOString());
      const { error } = await db.from('kv').upsert({
        id: await codeSchluessel(code),
        wert: JSON.stringify({ id: s.id, sl: !!s.sl, name: String(e.name || '').slice(0, 60), exp }),
        aktualisiert: new Date().toISOString(),
      });
      return error ? antwort({ error: error.message }, 400) : antwort({ code, exp });
    }

    if (e.aktion === 'gastCode') {
      // Spielleitung holt einen App-Code für einen beliebigen Charakter: mit Discord-ID (Spieler ohne Laptop)
      // oder mit Gast-ID „0…“ (Spieler ohne Discord). Die App koppelt sich dann auf diese ID.
      if (!s.sl || s.tisch || s.app) return antwort({ error: 'nur für die Spielleitung' }, 403);
      const gid = String(e.id || '');
      if (!/^\d{6,25}$/.test(gid)) return antwort({ error: 'ID ungültig' }, 400);
      const zufall = crypto.getRandomValues(new Uint8Array(6));
      const code = Array.from(zufall, (b) => CODE_ZEICHEN[b % CODE_ZEICHEN.length]).join('');
      const exp = Date.now() + 30 * 60 * 1000;
      const db = admin();
      await db.from('kv').delete().like('id', 'kopplung:%').lt('aktualisiert', new Date(Date.now() - 35 * 60 * 1000).toISOString());
      const { error } = await db.from('kv').upsert({
        id: await codeSchluessel(code),
        wert: JSON.stringify({ id: gid, sl: false, name: String(e.name || '').slice(0, 60), exp }),
        aktualisiert: new Date().toISOString(),
      });
      return error ? antwort({ error: error.message }, 400) : antwort({ code, exp });
    }

    if (e.aktion === 'schritt') {
      const dx = Math.sign(Number(e.dx) || 0), dy = Math.sign(Number(e.dy) || 0);
      if (s.tisch || !s.id || (!dx && !dy)) return antwort({ error: 'nicht erlaubt' }, 403);
      const db = admin();
      const { tok, raum } = await eigeneFigur(db, s.id);
      if (!raum) return antwort({ error: 'Deine Figur steht gerade auf keinem Brett.' }, 404);
      const FELD = 50;
      const alt = raum.stand.figuren[tok];
      const neu = { x: alt.x + dx * FELD, y: alt.y + dy * FELD, t: Date.now() };
      raum.stand.figuren[tok] = neu;
      const { error } = await db.from('raeume').upsert({ id: raum.id, stand: raum.stand, aktualisiert: new Date().toISOString() });
      if (error) return antwort({ error: error.message }, 400);
      await live(raum.id, 'gesetzt', { id: tok, ...neu });   // wie wenn jemand die Figur zieht
      return antwort({ ok: true, x: neu.x, y: neu.y });
    }

    if (e.aktion === 'ereignis') {
      if (s.tisch || !s.id) return antwort({ error: 'nicht erlaubt' }, 403);
      const { tok, raum } = await eigeneFigur(admin(), s.id);
      if (!raum) return antwort({ ok: false, grund: 'keine Figur' });   // still: die App würfelt trotzdem
      if (e.art === 'wuerfel') {
        // offener Wurf aus der App: Würfel rollen im VTT
        const wuerfel = (Array.isArray(e.wuerfel) ? e.wuerfel : []).slice(0, 20)
          .filter((w: any) => w && [4, 6, 8, 10, 12, 20].includes(Number(w.s)))
          .map((w: any) => ({ s: Number(w.s), v: Math.min(Number(w.s), Math.max(1, Math.round(Number(w.v)) || 1)), neg: !!w.neg }));
        if (!wuerfel.length) return antwort({ ok: false });
        await live(raum.id, 'ereignis', {
          id: tok, art: 'wuerfel', wuerfel, von: s.id,
          mod: Math.max(-999, Math.min(999, Math.round(Number(e.mod)) || 0)),
          titel: String(e.titel || '').slice(0, 40), name: String(e.name || '').slice(0, 30), krit: !!e.krit,
          summe: Number.isFinite(Number(e.summe)) ? Math.round(Number(e.summe)) : null,
          t: Date.now(),   // gleiche Kennung in allen Fenstern (Verlauf)
        });
        return antwort({ ok: true });
      }
      if (e.art === 'item') {
        // Item am Tisch zeigen: Karte für alle (Bild als kleine Daten-URL)
        const it = e.item || {};
        const bild = typeof it.bild === 'string' && /^data:image\/(png|svg\+xml);/.test(it.bild) && it.bild.length < 60000 ? it.bild : '';
        await live(raum.id, 'ereignis', {
          id: tok, art: 'item', name: String(e.name || '').slice(0, 40),
          item: { n: String(it.n || '').slice(0, 60), kat: String(it.kat || '').slice(0, 30), fx: String(it.fx || '').slice(0, 400), d: String(it.d || '').slice(0, 600),
            farbe: /^#[0-9a-f]{6}$/i.test(it.farbe) ? it.farbe : '#8a7a66', bild, menge: String(it.menge || '').slice(0, 30) },
        });
        return antwort({ ok: true });
      }
      if (e.art === 'aktion') { await live(raum.id, 'ereignis', { id: tok, art: 'aktion' }); return antwort({ ok: true }); }
      await live(raum.id, 'ereignis', {
        id: tok, art: 'wurf',
        titel: String(e.titel || '').slice(0, 40),
        wert: String(e.wert ?? '').slice(0, 12),
        krit: !!e.krit,
      });
      return antwort({ ok: true });
    }

    // Zauber in der App ausgewählt / abgebrochen / gewirkt: Fläche im VTT zeigen
    if (e.aktion === 'zauber') {
      if (s.tisch || !s.id) return antwort({ error: 'nicht erlaubt' }, 403);
      const { tok, raum } = await eigeneFigur(admin(), s.id);
      if (!raum) return antwort({ ok: false, grund: 'keine Figur' });
      const zahl = (v: unknown) => Math.min(1000, Math.max(0.5, Number(v) || 1));
      const formen = (Array.isArray(e.formen) ? e.formen : []).slice(0, 4)
        .filter((f: any) => f && ['kreis', 'kegel', 'rechteck'].includes(f.typ))
        .map((f: any) => ({ typ: f.typ, a: zahl(f.a), b: zahl(f.b), kreisArt: f.kreisArt === 'durchmesser' ? 'durchmesser' : 'radius',
          runden: Number.isInteger(Number(f.runden)) && Number(f.runden) > 0 ? Math.min(100, Number(f.runden)) : null }));
      await live(raum.id, 'ereignis', {
        id: tok, art: 'zauber', von: s.id,
        zustand: ['auswahl', 'weg', 'gewirkt'].includes(e.zustand) ? e.zustand : 'weg',
        name: String(e.name || '').slice(0, 40),
        nr: String(e.nr || '').replace(/[^a-z0-9]/gi, '').slice(0, 16),
        formen, aus: !!e.aus,
      });
      return antwort({ ok: true });
    }

    // ---------- Items: Posteingang, Beute auf dem Brett, Item zeigen ----------
    // Items reisen als Item-Code der App („AB1:…“ / „AB0:…“), genau wie per WhatsApp oder QR-Code.
    const ITEMCODE = /^AB[01]:[A-Za-z0-9+/]{4,60000}$/;
    const postSchl = (id: string) => 'post:' + id;
    async function postLesen(db: ReturnType<typeof admin>, id: string) {
      const { data } = await db.from('kv').select('wert').eq('id', postSchl(id)).maybeSingle();
      try { const l = JSON.parse(data?.wert || '[]'); return Array.isArray(l) ? l : []; } catch (_) { return []; }   // Spalte „wert“ ist Text
    }
    async function postSchreiben(db: ReturnType<typeof admin>, id: string, liste: unknown[]) {
      return await db.from('kv').upsert({ id: postSchl(id), wert: JSON.stringify(liste.slice(-30)), aktualisiert: new Date().toISOString() });
    }
    // Wer sitzt mit am Tisch? (Spieler, deren Figur im Raum steht)
    async function mitspieler(db: ReturnType<typeof admin>, raum: any) {
      const figuren = Object.keys(raum?.stand?.figuren || {}).filter((t) => !raum.stand?.infos?.[t]?.entfernt);
      const chIds = figuren.filter((t) => t.startsWith('c:')).map((t) => t.slice(2));
      const out: { id: string; name: string }[] = [];
      if (chIds.length) {
        const { data } = await db.from('charaktere').select('id,name,discord_id').in('id', chIds);
        for (const c of data || []) if (c.discord_id) out.push({ id: c.discord_id, name: c.name });
      }
      const dIds = figuren.filter((t) => t.startsWith('d:')).map((t) => t.slice(2)).filter((d) => !out.some((o) => o.id === d));
      if (dIds.length) {
        const { data } = await db.from('profile').select('id,discord_name').in('id', dIds);
        for (const p of data || []) out.push({ id: p.id, name: p.discord_name || 'Spieler' });
      }
      return out;
    }
    if (['mitspieler', 'postSenden', 'postHolen', 'postAntwort', 'beuteNahe', 'aufheben'].includes(e.aktion)) {
      if (s.tisch || !s.id) return antwort({ error: 'nicht erlaubt' }, 403);
      const db = admin();
      if (e.aktion === 'postHolen') return antwort({ ok: true, post: await postLesen(db, s.id) });
      if (e.aktion === 'mitspieler') {
        let raum: any = null;
        if (s.raum) { const { data } = await db.from('raeume').select('id,stand').eq('id', s.raum).maybeSingle(); raum = data; }
        if (!raum) raum = (await eigeneFigur(db, s.id)).raum;
        if (!raum) return antwort({ ok: true, spieler: [] });
        return antwort({ ok: true, spieler: (await mitspieler(db, raum)).filter((m) => m.id !== s.id) });
      }
      if (e.aktion === 'postSenden') {
        // Spielleitung schickt Beute, oder ein Spieler gibt einem Mitspieler ein Item
        const an = String(e.an || ''), code = String(e.code || '');
        if (!/^\d{5,25}$/.test(an) || !ITEMCODE.test(code)) return antwort({ error: 'ungültig' }, 400);
        const vonName = String(e.vonName || (s.sl ? 'Spielleitung' : 'Mitspieler')).slice(0, 40);
        const eintrag = { id: crypto.randomUUID().slice(0, 12), code, von: vonName, vonId: s.sl ? null : s.id, art: s.sl ? 'sl' : 'geben', titel: String(e.titel || '').slice(0, 60), t: Date.now() };
        const liste = await postLesen(db, an);
        const { error } = await postSchreiben(db, an, [...liste, eintrag]);
        if (error) return antwort({ error: error.message }, 400);
        const { raum } = await eigeneFigur(db, an);
        if (raum) await live(raum.id, 'ereignis', { id: '-', art: 'post', an, von: vonName, titel: eintrag.titel });
        return antwort({ ok: true });
      }
      if (e.aktion === 'postAntwort') {
        // annehmen oder ablehnen; Abgelehntes von Mitspielern geht zurück
        const liste = await postLesen(db, s.id);
        const eintrag = liste.find((x: any) => x.id === e.id);
        if (!eintrag) return antwort({ ok: false, grund: 'weg' });
        await postSchreiben(db, s.id, liste.filter((x: any) => x.id !== e.id));
        const { tok, raum } = await eigeneFigur(db, s.id);
        if (!e.annehmen && eintrag.vonId) {
          const zurueck = await postLesen(db, eintrag.vonId);
          await postSchreiben(db, eintrag.vonId, [...zurueck, { ...eintrag, id: crypto.randomUUID().slice(0, 12), art: 'zurueck', von: String(e.name || 'Mitspieler').slice(0, 40), vonId: null, t: Date.now() }]);
        }
        if (raum) await live(raum.id, 'ereignis', { id: tok, art: 'postAntwort', annehmen: !!e.annehmen, name: String(e.name || '').slice(0, 40), titel: eintrag.titel, von: eintrag.von });
        return antwort({ ok: true, annehmen: !!e.annehmen });
      }
      // Beute auf dem Brett: was liegt höchstens 1 Feld neben der eigenen Figur?
      const { tok, raum } = await eigeneFigur(db, s.id);
      if (!raum) return antwort({ ok: false, grund: 'keine Figur' });
      const ich = raum.stand.figuren[tok];
      const nahe = Object.entries(raum.stand.infos || {})
        .filter(([id, i]: [string, any]) => Array.isArray(i?.beute) && i.beute.length && !i.entfernt && !i.versteckt && raum.stand.figuren[id])
        .filter(([id]) => { const f = raum.stand.figuren[id]; return Math.max(Math.abs(f.x - ich.x), Math.abs(f.y - ich.y)) <= 50 * 1.5; });
      if (e.aktion === 'beuteNahe') {
        return antwort({ ok: true, beute: nahe.flatMap(([id, i]: [string, any]) => i.beute.map((b: any, n: number) => ({ fid: id, n, code: b.code, titel: b.titel || '' }))) });
      }
      // aufheben: nur wenn es noch da liegt (vielleicht war jemand schneller)
      const treffer = nahe.find(([id]) => id === e.fid) as [string, any] | undefined;
      const b = treffer && treffer[1].beute[Number(e.n)];
      if (!b || b.code !== e.code) return antwort({ ok: false, grund: 'weg' });
      const rest = treffer![1].beute.filter((_: unknown, n: number) => n !== Number(e.n));
      const info = { ...treffer![1], beute: rest, t: Date.now(), ...(rest.length ? {} : { entfernt: true }) };
      raum.stand.infos[e.fid] = info;
      const { error } = await db.from('raeume').upsert({ id: raum.id, stand: raum.stand, aktualisiert: new Date().toISOString() });
      if (error) return antwort({ error: error.message }, 400);
      await live(raum.id, 'stand', { infos: { [e.fid]: info } });
      await live(raum.id, 'ereignis', { id: tok, art: 'aufgehoben', name: String(e.name || '').slice(0, 40), titel: b.titel || '' });
      return antwort({ ok: true, code: b.code });
    }

    // ---------- Tresen: gemeinsamer Handel der Gruppe mit dem Händler ----------
    // Liegt in kv „tresen:<raum>“. Spieler legen aus der App Items und Münzen auf den Tresen (sie gehen dabei aus
    // dem Inventar), nehmen sie im VTT zurück oder nehmen sich nach dem Handschlag die gekauften Waren.
    // Was zurück oder an einen Spieler geht, läuft über den Posteingang (Art „tresen“: kommt ohne Nachfrage an).
    if (e.aktion === 'tresen') {
      if (s.tisch || !s.id) return antwort({ error: 'nicht erlaubt' }, 403);
      const db = admin();
      let raumId = s.sl ? String(e.raum || '') : '';
      if (!s.sl) { const { raum } = await eigeneFigur(db, s.id); raumId = raum?.id || ''; }
      if (!raumId) return antwort({ ok: false, grund: 'keine Figur' });
      const schl = 'tresen:' + raumId;
      const { data } = await db.from('kv').select('wert').eq('id', schl).maybeSingle();
      let t: any = null;
      try { t = data?.wert ? JSON.parse(data.wert) : null; } catch (_) { t = null; }
      if (!t) t = { offen: false, gruppe: [], gekauft: [], t: 0 };
      // Spieler sehen keine Systemwerte und nur freigegebene Werte
      const fuerSpieler = (x: any) => ({ ...x, gruppe: (x.gruppe || []).map((g: any) => ({ ...g, pr: null, wert: g.wertSichtbar ? g.wert : null })) });
      const zurueck = async (an: string, code: string, titel: string) => {
        const liste = await postLesen(db, an);
        await postSchreiben(db, an, [...liste, { id: crypto.randomUUID().slice(0, 12), code, von: 'Tresen', vonId: null, art: 'tresen', titel, t: Date.now() }]);
      };
      const zahl = (v: unknown) => Math.max(0, Math.min(1000000, Math.floor(Number(v) || 0)));
      const ITEMCODE3 = /^AB[01]:[A-Za-z0-9+/]{4,60000}$/;
      if (e.art === 'holen') return antwort({ ok: true, tresen: s.sl ? { ...t, voll: true } : fuerSpieler(t) });
      let antwortDaten: any = {};
      if (e.art === 'geben') {
        // aus der App: ein Item oder Münzen auf den Tresen
        if (!t.offen) return antwort({ ok: false, grund: 'zu' });
        const m = e.muenzen ? { gf: zahl(e.muenzen.gf), tt: zahl(e.muenzen.tt), kl: zahl(e.muenzen.kl), mu: zahl(e.muenzen.mu) } : null;
        if (m && !(m.gf + m.tt + m.kl + m.mu)) return antwort({ ok: false, grund: 'leer' });
        if (!m && !ITEMCODE3.test(String(e.code || ''))) return antwort({ error: 'ungültig' }, 400);
        t.gruppe = [...(t.gruppe || []), { id: crypto.randomUUID().slice(0, 10), von: s.id, name: String(e.name || 'Spieler').slice(0, 40),
          ...(m ? { muenzen: m } : { code: String(e.code), n: String(e.n || 'Item').slice(0, 60), k: String(e.k || 'sonst').slice(0, 12), q: Math.max(1, Math.min(9999, Number(e.q) || 1)), pr: Number(e.pr) > 0 ? Number(e.pr) : null }),
          wert: null, wertSichtbar: false }].slice(-60);
      } else if (e.art === 'zuruecknehmen') {
        // im VTT: eigenes Item/Münzen zurück (Spielleitung darf jedes zurückgeben)
        const g = (t.gruppe || []).find((x: any) => x.id === e.id);
        if (!g || (!s.sl && g.von !== s.id)) return antwort({ ok: false, grund: 'weg' });
        t.gruppe = t.gruppe.filter((x: any) => x !== g);
        await zurueck(g.von, g.code || ('AB0:' + btoa(JSON.stringify({ v: 1, i: [], g: g.muenzen })).replace(/=+$/, '')), g.n || 'Münzen');
      } else if (e.art === 'nehmen') {
        // nach dem Handschlag: Spieler nimmt sich eine gekaufte Ware
        const w = (t.gekauft || []).find((x: any) => x.id === e.id);
        if (!w || w.genommen) return antwort({ ok: false, grund: 'weg' });
        w.genommen = String(e.name || 'Spieler').slice(0, 40);
        await zurueck(s.id, w.code, w.n);
      } else if (e.art === 'sl') {
        if (!s.sl) return antwort({ error: 'nur Spielleitung' }, 403);
        if (typeof e.offen === 'boolean') t.offen = e.offen;
        if (e.werte && typeof e.werte === 'object') for (const g of t.gruppe || []) {
          const w = e.werte[g.id]; if (w) { g.wert = w.wert ? String(w.wert).slice(0, 30) : null; g.wertSichtbar = !!w.wertSichtbar; }
        }
        if (e.handschlag) {
          // Waren gehen an die Gruppe (zum Nehmen), Items der Gruppe an den Händler, Münzen sind bezahlt
          const waren = (Array.isArray(e.waren) ? e.waren : []).slice(0, 40).filter((w: any) => ITEMCODE3.test(String(w?.code || '')))
            .map((w: any) => ({ id: crypto.randomUUID().slice(0, 10), code: String(w.code), n: String(w.n || 'Ware').slice(0, 60), k: String(w.k || 'sonst').slice(0, 12), q: Math.max(1, Number(w.q) || 1), genommen: null }));
          antwortDaten = { angekauft: (t.gruppe || []).filter((g: any) => g.code), bezahlt: (t.gruppe || []).filter((g: any) => g.muenzen) };
          t.gekauft = [...(t.gekauft || []).filter((w: any) => !w.genommen), ...waren];
          t.gruppe = [];
        }
        if (e.alleszurueck) { for (const g of t.gruppe || []) await zurueck(g.von, g.code || ('AB0:' + btoa(JSON.stringify({ v: 1, i: [], g: g.muenzen })).replace(/=+$/, '')), g.n || 'Münzen'); t.gruppe = []; }
        if (e.gekauftLeeren) t.gekauft = [];
      } else return antwort({ error: 'unbekannt' }, 400);
      t.t = Date.now();
      const { error } = await db.from('kv').upsert({ id: schl, wert: JSON.stringify(t), aktualisiert: new Date().toISOString() });
      if (error) return antwort({ error: error.message }, 400);
      await live(raumId, 'tresen', fuerSpieler(t));
      return antwort({ ok: true, ...antwortDaten, tresen: s.sl ? { ...t, voll: true } : fuerSpieler(t) });
    }

    // 42/18 aus der App (offen): Zug an den gemeinsamen Spieltisch
    if (e.aktion === 'spiel') {
      if (s.tisch || !s.id) return antwort({ error: 'nicht erlaubt' }, 403);
      const db = admin();
      const { raum } = await eigeneFigur(db, s.id);
      if (!raum) return antwort({ ok: false, grund: 'keine Figur' });
      const z = e.zug || {};
      const w6 = (a: unknown, n: number) => (Array.isArray(a) ? a : []).slice(0, n).map((v) => Math.min(6, Math.max(1, Math.round(Number(v)) || 1)));
      const kept = w6(z.kept, 5), wurf = w6(z.wurf, 5);
      const wahl = (Array.isArray(z.wahl) ? z.wahl : []).map(Number).filter((i: number) => Number.isInteger(i) && i >= 0 && i < wurf.length);
      const phase = ['throw', 'choose', 'done'].includes(z.phase) ? z.phase : 'throw';
      const name = String(z.name || 'Spieler').slice(0, 30);
      const alt = raum.stand.spiel || {};
      const punkte = { ...(alt.punkte || {}) };
      if (e.wertung && phase === 'done' && kept.length === 5) {
        const pkt = kept.includes(2) && kept.includes(4) ? kept.reduce((a: number, b: number) => a + b, 0) - 6 : null;
        punkte[name] = [...(punkte[name] || []), pkt].slice(-20);
      }
      const spiel = { ...alt, zug: { von: s.id, name, kept, wurf, wahl, phase }, punkte, t: Date.now() };
      raum.stand.spiel = spiel;
      const { error } = await db.from('raeume').upsert({ id: raum.id, stand: raum.stand, aktualisiert: new Date().toISOString() });
      if (error) return antwort({ error: error.message }, 400);
      await live(raum.id, 'stand', { spiel });
      return antwort({ ok: true });
    }

    if (e.aktion === 'tisch') {
      if (s.tisch || typeof e.raum !== 'string') return antwort({ error: 'nicht erlaubt' }, 403);
      return antwort({ sitzung: await ausstellen({ tisch: true, raum: e.raum, exp: Date.now() + 24 * STUNDE }) });
    }

    if (e.aktion === 'schreiben') {
      const zeile = e.zeile;
      if (!zeile || typeof zeile !== 'object' || !erlaubt(s, e.tabelle, zeile.id)) return antwort({ error: 'Keine Berechtigung für ' + e.tabelle }, 403);
      if (e.tabelle === 'boegen' && !s.sl && zeile.discord_id !== s.id) return antwort({ error: 'Keine Berechtigung für boegen' }, 403);
      const { error } = await admin().from(e.tabelle).upsert(zeile);
      return error ? antwort({ error: error.message }, 400) : antwort({ ok: true });
    }

    if (e.aktion === 'loeschen') {
      if (!erlaubt(s, e.tabelle, e.id) || s.tisch) return antwort({ error: 'Keine Berechtigung für ' + e.tabelle }, 403);
      const { error } = await admin().from(e.tabelle).delete().eq('id', e.id);
      return error ? antwort({ error: error.message }, 400) : antwort({ ok: true });
    }

    if (e.aktion === 'hochladen') {
      const pfad = String(e.pfad || '');
      if (s.tisch || !/^(tokens|karten)\/[a-z0-9-]+\.webp$/.test(pfad)) return antwort({ error: 'Pfad nicht erlaubt' }, 403);
      if (pfad.startsWith('karten/') && !s.sl) return antwort({ error: 'Karten lädt nur die Spielleitung hoch' }, 403);
      const { data, error } = await admin().storage.from('bilder').createSignedUploadUrl(pfad);
      return error ? antwort({ error: error.message }, 400) : antwort({ pfad: data.path, token: data.token });
    }

    return antwort({ error: 'unbekannte Aktion' }, 400);
  } catch (err) {
    return antwort({ error: String(err) }, 500);
  }
});
