// Musikordner: findet die Tracks, misst einmal ihre Lautheit (EBU R128 über ffmpeg) und merkt sich das
// in „.lautheit.json“ im Musikordner. Beim Abspielen wird jeder Track auf dieselbe Lautheit gebracht.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ENDUNGEN = new Set(['.mp3', '.ogg', '.opus', '.wav', '.flac', '.m4a', '.aac', '.webm', '.wma']);
export const ZIEL_LUFS = -20;   // angenehme Hintergrund-Lautheit; laute Tracks werden leiser, leise lauter

export class Bibliothek {
  constructor(ordner, ffmpeg) {
    this.ordner = ordner; this.ffmpeg = ffmpeg;
    this.cacheDatei = path.join(ordner, '.lautheit.json');
    this.cache = {};
    try { this.cache = JSON.parse(fs.readFileSync(this.cacheDatei, 'utf8')); } catch (_) { /* neu */ }
    this.tracks = new Map();           // id → { id, titel, ordner, datei, groesse, zeit }
    this.warteschlange = Promise.resolve();
    this.messung = { fertig: 0, gesamt: 0 };
    this.aenderung = () => {};
  }

  scannen() {
    const neu = new Map();
    const lauf = (dir, rel) => {
      let eintraege = [];
      try { eintraege = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of eintraege) {
        if (e.name.startsWith('.')) continue;
        const voll = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) { lauf(voll, r); continue; }
        if (!ENDUNGEN.has(path.extname(e.name).toLowerCase())) continue;
        const st = fs.statSync(voll);
        neu.set(r, { id: r, titel: path.basename(e.name, path.extname(e.name)), ordner: rel.split('/')[0] || '', datei: voll, groesse: st.size, zeit: Math.round(st.mtimeMs) });
      }
    };
    lauf(this.ordner, '');
    this.tracks = neu;
    const offen = [...neu.values()].filter((t) => !this._gemessen(t));
    this.messung = { fertig: neu.size - offen.length, gesamt: neu.size };
    for (const t of offen) this.messen(t.id);
    this.aenderung();
  }
  _gemessen(t) { const c = this.cache[t.id]; return c && c.groesse === t.groesse && c.zeit === t.zeit ? c : null; }

  // Werte für das Mischpult (nur, wenn schon gemessen)
  info(id) {
    const t = this.tracks.get(id); if (!t) return null;
    const c = this._gemessen(t); if (!c) return null;
    return { datei: t.datei, titel: t.titel, dauer: c.dauer, gainDb: c.gainDb };
  }
  liste() {
    return [...this.tracks.values()].map((t) => { const c = this._gemessen(t); return { id: t.id, titel: t.titel, ordner: t.ordner, dauer: c ? Math.round(c.dauer) : null, bereit: !!c }; })
      .sort((a, b) => a.id.localeCompare(b.id, 'de'));
  }

  // Lautheit messen (der Reihe nach, damit der PC nicht ins Schwitzen kommt)
  messen(id) {
    const p = this.warteschlange.then(() => this._messen(id));
    this.warteschlange = p.catch(() => {});
    return p;
  }
  async bereit(id) {
    const t = this.tracks.get(id); if (!t) return false;
    if (this._gemessen(t)) return true;
    try { await this.messen(id); } catch (_) { return false; }
    return !!this._gemessen(t);
  }
  _messen(id) {
    const t = this.tracks.get(id);
    if (!t || this._gemessen(t)) return Promise.resolve();
    return new Promise((ok) => {
      const p = spawn(this.ffmpeg, ['-hide_banner', '-nostats', '-i', t.datei, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => { err += d; if (err.length > 200000) err = err.slice(-100000); });
      p.on('error', () => ok());
      p.on('close', () => {
        let lufs = null, dauer = 0;
        const j = err.match(/\{[^{}]*"input_i"[^{}]*\}/);
        if (j) { try { lufs = parseFloat(JSON.parse(j[0]).input_i); } catch (_) { /* unlesbar */ } }
        const d = err.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (d) dauer = (+d[1]) * 3600 + (+d[2]) * 60 + parseFloat(d[3]);
        // -inf (Stille) oder unlesbar: unverändert lassen
        const gainDb = Number.isFinite(lufs) ? Math.max(-20, Math.min(15, ZIEL_LUFS - lufs)) : 0;
        this.cache[id] = { groesse: t.groesse, zeit: t.zeit, lufs, gainDb: Math.round(gainDb * 10) / 10, dauer };
        try { fs.writeFileSync(this.cacheDatei, JSON.stringify(this.cache, null, 1)); } catch (_) { /* nur Cache */ }
        this.messung.fertig = Math.min(this.messung.gesamt, this.messung.fertig + 1);
        console.log(`  gemessen: ${t.titel} (${lufs == null ? '?' : lufs.toFixed(1)} LUFS → ${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(1)} dB)`);
        this.aenderung();
        ok();
      });
    });
  }

  // Ordner beobachten: neue Dateien tauchen von selbst im Soundboard auf
  beobachten() {
    let t = 0;
    try {
      fs.watch(this.ordner, { recursive: true }, (_, name) => {
        if (name && path.basename(String(name)).startsWith('.')) return;
        clearTimeout(t); t = setTimeout(() => this.scannen(), 1500);
      });
    } catch (e) { console.warn('Ordner beobachten geht nicht, neue Tracks erst nach Neustart:', e.message); }
  }
}
