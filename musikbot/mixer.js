// Mischpult: mischt laufende Spuren (Musik und Geräusche) zu einem PCM-Strom (48 kHz, Stereo, 16 Bit).
// Jede Spur ist ein Soundboard-Knopf mit einem oder mehreren Tracks. Tracks dekodiert ffmpeg, die Lautheit
// wird vorher gemessen und beim Dekodieren angeglichen. Überblendungen laufen sampelgenau hier im Mischpult.
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';

export const RATE = 48000;
const FRAME = 960;                 // 20 ms
const BYTES = FRAME * 4;           // Stereo, 16 Bit
const VOLL = BYTES * 50 * 4;       // ~4 s Vorrat pro Quelle
const NACHLADEN = BYTES * 50;      // unter ~1 s wird weiter dekodiert

// Ein dekodierter Track
class Quelle {
  constructor(ffmpeg, { datei, gainDb, schleife, titel }) {
    this.titel = titel;
    this.v = 0; this.ziel = 0; this.schritt = 0;   // Lautstärke 0..1 mit Rampe
    this.pos = 0;                                   // gespielte Samples
    this.puffer = []; this.len = 0; this.ende = false;
    const filter = [`volume=${gainDb.toFixed(2)}dB`];
    if (gainDb > 0) filter.push('alimiter=limit=0.9:level=disabled');
    const args = ['-hide_banner', '-loglevel', 'error', ...(schleife ? ['-stream_loop', '-1'] : []), '-i', datei,
      '-af', filter.join(','), '-f', 's16le', '-ar', String(RATE), '-ac', '2', 'pipe:1'];
    this.proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc.stdout.on('data', (c) => {
      this.puffer.push(c); this.len += c.length;
      if (this.len > VOLL) this.proc.stdout.pause();
    });
    this.proc.stdout.on('end', () => { this.ende = true; });
    this.proc.stderr.on('data', (d) => { const t = String(d).trim(); if (t) console.warn('ffmpeg:', t.slice(0, 200)); });
    this.proc.on('error', (e) => { console.warn('ffmpeg startet nicht:', e.message); this.ende = true; });
  }
  rampe(ziel, sek) {
    this.ziel = ziel;
    const n = Math.max(1, Math.round(sek * RATE));
    this.schritt = (ziel - this.v) / n;
    if (!sek) { this.v = ziel; this.schritt = 0; }
  }
  get leer() { return this.ende && this.len === 0; }
  get aus() { return this.ziel === 0 && this.v <= 0; }
  // n Sample-Paare holen (fehlende als Stille)
  lesen(out) {
    const brauch = out.length * 2;
    let o = 0;
    while (o < brauch && this.puffer.length) {
      const c = this.puffer[0], n = Math.min(c.length, brauch - o);
      Buffer.from(out.buffer, out.byteOffset + o, n).set(c.subarray(0, n));
      o += n; this.len -= n;
      if (n === c.length) this.puffer.shift(); else this.puffer[0] = c.subarray(n);
    }
    if (o < brauch) out.fill(0, o >> 1);
    if (this.len < NACHLADEN && !this.ende) this.proc.stdout.resume();
    this.pos += o >> 2;
  }
  beenden() { try { this.proc.kill(); } catch (_) { /* schon weg */ } this.puffer = []; this.len = 0; this.ende = true; }
}

export class Mischpult {
  constructor({ ffmpeg, lautheit, ueberblendung = 3 }) {
    this.ffmpeg = ffmpeg;
    this.lautheit = lautheit;          // (id) => { gainDb, dauer, datei, titel }
    this.ueberblendung = ueberblendung;
    this.lautstaerke = { gesamt: 0.8, musik: 0.8, geraeusche: 0.8 };
    this.spuren = [];                  // { knopf, ebene, liste, idx, schleife, quelle, alt: [Quelle] }
    this.leerlaufSeit = Date.now();
    this.aenderung = () => {};
    this._s16 = new Int16Array(FRAME * 2);
    this._mix = new Float32Array(FRAME * 2);
  }

  // Knopf drücken. Musik: ersetzt die laufende Musik. Geräusche: laufen nebeneinander. Läuft der Knopf schon: aus.
  spielen(knopf) {
    const ebene = knopf.ebene === 'geraeusche' ? 'geraeusche' : 'musik';
    const tracks = (knopf.tracks || []).filter((t) => this.lautheit(t));
    if (!tracks.length) return false;
    const laeuft = this.spuren.find((s) => s.knopf.id === knopf.id && !s.endet);
    if (laeuft) { this.stoppen(knopf.id); return true; }   // nochmal drücken = ausblenden
    if (ebene === 'musik') for (const s of this.spuren) if (s.ebene === 'musik') this._ausblenden(s, this.ueberblendung);
    const liste = knopf.zufall ? tracks.slice().sort(() => Math.random() - 0.5) : tracks.slice();
    const vol = Number.isFinite(+knopf.vol) ? Math.max(0, Math.min(1, +knopf.vol)) : 1;
    const spur = { knopf, ebene, liste, idx: 0, schleife: knopf.schleife !== false, quelle: null, alt: [], endet: false, vol, volIst: vol };
    spur.quelle = this._quelle(spur, 0);
    spur.quelle.rampe(1, this.ueberblendung);
    this.spuren.push(spur);
    this.aenderung();
    return true;
  }
  stoppen(knopfId, sek = this.ueberblendung) {
    for (const s of this.spuren) if (!knopfId || s.knopf.id === knopfId || s.ebene === knopfId) this._ausblenden(s, sek);
    this.aenderung();
  }
  // Regler pro Knopf: gilt für alle Spuren dieses Knopfs („<knopf>“ oder „<knopf>|<track>“)
  setzeSpurLautstaerke(knopfId, wert) {
    const v = Math.max(0, Math.min(1, +wert || 0));
    for (const s of this.spuren) if (s.knopf.id === knopfId || String(s.knopf.id).startsWith(knopfId + '|')) s.vol = v;
  }
  setzeLautstaerke(ebene, wert) {
    if (ebene in this.lautstaerke) this.lautstaerke[ebene] = Math.max(0, Math.min(1, +wert || 0));
    this.aenderung();
  }
  get aktiv() { return this.spuren.some((s) => !s.endet); }
  zustand() {
    return {
      spielt: this.spuren.filter((s) => !s.endet).map((s) => ({ knopf: s.knopf.id, ebene: s.ebene, titel: s.quelle ? s.quelle.titel : '' })),
      lautstaerke: this.lautstaerke, ueberblendung: this.ueberblendung,
    };
  }

  _quelle(spur, idx) {
    const id = spur.liste[idx], l = this.lautheit(id);
    // ein einzelner Track in Schleife: ffmpeg wiederholt ihn lückenlos
    const schleife = spur.schleife && spur.liste.length === 1;
    return new Quelle(this.ffmpeg, { datei: l.datei, gainDb: l.gainDb || 0, schleife, titel: l.titel });
  }
  _ausblenden(spur, sek) {
    if (spur.endet) return;
    spur.endet = true;
    if (spur.quelle) { spur.quelle.rampe(0, sek); spur.alt.push(spur.quelle); spur.quelle = null; }
    for (const q of spur.alt) if (q.ziel !== 0) q.rampe(0, sek);
  }
  // Playlist weiterschalten: kurz vor dem Ende den nächsten Track einblenden
  _weiter(spur) {
    const q = spur.quelle; if (!q || spur.endet || (spur.schleife && spur.liste.length === 1)) return;
    const l = this.lautheit(spur.liste[spur.idx]);
    const dauer = l && l.dauer ? l.dauer * RATE : 0;
    const blende = Math.min(this.ueberblendung, dauer ? dauer / RATE / 3 : this.ueberblendung);
    const kurzVorEnde = dauer ? q.pos >= dauer - blende * RATE : false;
    if (!(kurzVorEnde || q.leer)) return;
    const naechster = spur.idx + 1;
    if (naechster >= spur.liste.length && !spur.schleife) { if (q.leer) { spur.endet = true; spur.alt.push(q); spur.quelle = null; this.aenderung(); } return; }
    spur.idx = naechster % spur.liste.length;
    q.rampe(0, blende); spur.alt.push(q);
    spur.quelle = this._quelle(spur, spur.idx);
    spur.quelle.rampe(1, blende);
    this.aenderung();
  }

  // Einen 20-ms-Block mischen
  block() {
    const mix = this._mix, s16 = this._s16;
    mix.fill(0);
    const g = this.lautstaerke.gesamt;
    for (const spur of this.spuren) {
      this._weiter(spur);
      const ev = g * this.lautstaerke[spur.ebene];
      // Knopf-Regler weich nachziehen (quadratisch, damit der Regler sich gleichmäßig anfühlt)
      const k0 = spur.volIst * spur.volIst, k1 = spur.vol * spur.vol, dk = (k1 - k0) / FRAME;
      spur.volIst = spur.vol;
      for (const q of [...spur.alt, ...(spur.quelle ? [spur.quelle] : [])]) {
        q.lesen(s16);
        let v = q.v;
        for (let i = 0; i < FRAME; i++) {
          if (q.schritt) { v += q.schritt; if ((q.schritt > 0 && v >= q.ziel) || (q.schritt < 0 && v <= q.ziel)) { v = q.ziel; q.schritt = 0; } }
          const f = v * v * ev * (k0 + dk * i);   // quadratische Kurve: Überblendungen klingen gleichmäßiger
          mix[2 * i] += s16[2 * i] * f; mix[2 * i + 1] += s16[2 * i + 1] * f;
        }
        q.v = v;
      }
      // fertig ausgeblendete oder leergelaufene Quellen wegräumen
      spur.alt = spur.alt.filter((q) => { const weg = q.aus || q.leer; if (weg) q.beenden(); return !weg; });
    }
    const vorher = this.spuren.length;
    this.spuren = this.spuren.filter((s) => !(s.endet && !s.alt.length && !s.quelle));
    if (this.spuren.length !== vorher) this.aenderung();
    if (this.spuren.length) this.leerlaufSeit = Date.now();
    const out = Buffer.allocUnsafe(BYTES);
    for (let i = 0; i < FRAME * 2; i++) {
      let x = mix[i];
      if (x > 32767) x = 32767; else if (x < -32768) x = -32768;
      out.writeInt16LE(x | 0, i * 2);
    }
    return out;
  }

  // Strom für Discord: liefert Blöcke, solange gelesen wird
  strom() {
    const pult = this;
    return new Readable({
      highWaterMark: BYTES * 3,
      read() { this.push(pult.block()); },
    });
  }
}
