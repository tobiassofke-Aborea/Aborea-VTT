// Spielfläche: verschieben, zoomen, Raster, Figuren ziehen.
// Weiß nichts von Discord oder Supabase; meldet Änderungen über Callbacks.

export const FELD = 50; // Rastergröße in Welt-Pixeln

export function erstelleBrett({ flaeche, welt, kartenWelt, rasterEl, beiFigurBewegt, beiFigurLosgelassen, beiFigurKlick, beiFigurDoppelklick,
  beiKarteGeaendert, beiAnsicht, beiMessen, beiFlaeche, beiPing, beiFlaechenKlick, greifen, beiGreifenZiehen,
  overlay, nurAnsicht = false, beiRahmen, dekoWelt, beiPinsel }) {
  const gruppe = new Set();   // mehrere ausgewählte Tokens (bewegen sich gemeinsam)
  let rahmen = null;          // Auswahlrahmen mit Strg/Cmd + Ziehen
  const rahmenEl = document.createElement('div');
  rahmenEl.className = 'auswahlrahmen';
  flaeche.appendChild(rahmenEl);
  let pan = { x: 0, y: 0 };
  let zoom = 1;
  let rasterAn = true;
  let einrastenAn = true;
  const figuren = new Map(); // id -> { el, x, y }
  const karten = new Map();  // id -> { el, x, y, breite, verhaeltnis }

  // ---------- Ansicht ----------
  function anwenden() {
    const tf = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    welt.style.transform = tf;
    kartenWelt.style.transform = tf;
    if (dekoWelt) dekoWelt.style.transform = tf;
    const g = FELD * zoom;
    rasterEl.style.backgroundSize = `${g}px ${g}px`;
    // Rasterlinien liegen auf Feldgrenzen, Figuren in Feldmitten.
    rasterEl.style.backgroundPosition = `${pan.x - g / 2}px ${pan.y - g / 2}px`;
    overlayZeichnen();
    beiAnsicht && beiAnsicht({ zoom });
  }

  function zoomUm(faktor, sx, sy) {
    const neu = Math.min(4, Math.max(0.05, zoom * faktor));
    const f = neu / zoom;
    pan.x = sx - (sx - pan.x) * f;
    pan.y = sy - (sy - pan.y) * f;
    zoom = neu;
    anwenden();
  }

  function zentriereAuf(x, y) {
    const r = flaeche.getBoundingClientRect();
    pan.x = r.width / 2 - x * zoom;
    pan.y = r.height / 2 - y * zoom;
    anwenden();
  }

  function bildschirmZuWelt(sx, sy) {
    const r = flaeche.getBoundingClientRect();
    return { x: (sx - r.left - pan.x) / zoom, y: (sy - r.top - pan.y) / zoom };
  }

  // ---------- Fläche verschieben (Maus/1 Finger), Pinch-Zoom (2 Finger), Messen, Pingen ----------
  const zeiger = new Map(); // pointerId -> {x, y}
  let pinchStart = null;
  let modus = 'normal';     // 'normal' | 'messen' | 'flaeche' | 'gelaende' | 'zeichnen'
  let pinsel = null;        // { pointerId } – Gelände malen oder frei zeichnen
  const istPinsel = () => modus === 'gelaende' || modus === 'zeichnen';
  let messung = null;       // { von, pointerId }
  let langDruck = null;     // Timer für langen Druck (Ping auf Touch-Geräten)
  let gegriffen = null;     // { id, start, sx, sy, pointerId, bewegt } – z. B. eine Fläche verschieben

  // Messpunkt: bei Einrasten auf Feldmitte, auf einem Token dessen Mitte
  function messPunkt(e) {
    const tok = e.target.closest && e.target.closest('.figur');
    if (tok) {
      for (const f of figuren.values()) if (f.el === tok) return { x: f.x, y: f.y, token: f.groesse || 1 };
    }
    const w = bildschirmZuWelt(e.clientX, e.clientY);
    return einrastenAn ? { x: einrasten(w.x, 1), y: einrasten(w.y, 1) } : w;
  }

  // Ziehen mit einem Werkzeug: Messen (auch Umschalt + Ziehen) oder Fläche aufziehen
  function messenStarten(e) {
    flaeche.setPointerCapture(e.pointerId);
    const von = messPunkt(e);
    const werkzeug = modus === 'flaeche' && !e.shiftKey ? 'flaeche' : 'messen';
    messung = { von, pointerId: e.pointerId, werkzeug };
    melden(von, false);
  }
  function melden(nach, fertig) {
    if (messung.werkzeug === 'flaeche') beiFlaeche && beiFlaeche(messung.von, nach, fertig);
    else beiMessen && beiMessen(messung.von, nach, fertig);
  }

  flaeche.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;                       // Rechtsklick = Ping (contextmenu)
    const aufToken = e.target.closest('.figur');
    if (istPinsel() && beiPinsel && !e.shiftKey) {
      e.preventDefault();
      if (pinsel) return;   // zweiter Finger beim Malen: ignorieren
      flaeche.setPointerCapture(e.pointerId);
      pinsel = { pointerId: e.pointerId };
      beiPinsel(bildschirmZuWelt(e.clientX, e.clientY), 'start');
      return;
    }
    if (modus !== 'normal' || e.shiftKey) { e.preventDefault(); messenStarten(e); return; }
    if (aufToken) return;
    if ((e.ctrlKey || e.metaKey) && beiRahmen && zeiger.size === 0) {
      flaeche.setPointerCapture(e.pointerId);
      rahmen = { pointerId: e.pointerId, sx: e.clientX, sy: e.clientY };
      rahmenZeichnen(e);
      return;
    }
    // Objekt im Overlay greifen (z. B. eine Fläche), sonst Ansicht verschieben
    const w0 = bildschirmZuWelt(e.clientX, e.clientY);
    const gid = greifen && zeiger.size === 0 ? greifen(w0.x, w0.y) : null;
    if (gid) {
      flaeche.setPointerCapture(e.pointerId);
      gegriffen = { id: gid, start: w0, sx: e.clientX, sy: e.clientY, pointerId: e.pointerId, bewegt: false };
      return;
    }
    flaeche.setPointerCapture(e.pointerId);
    zeiger.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, zeit: Date.now() });
    flaeche.classList.add('ziehen');
    if (zeiger.size === 2) {
      const [a, b] = [...zeiger.values()];
      pinchStart = { abstand: Math.hypot(a.x - b.x, a.y - b.y), zoom };
    }
    // langer Druck mit dem Finger = Ping
    clearTimeout(langDruck);
    if (e.pointerType !== 'mouse' && zeiger.size === 1) {
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      langDruck = setTimeout(() => {
        langDruck = null;
        zeiger.clear();
        flaeche.classList.remove('ziehen');
        beiPing && beiPing(w.x, w.y);
      }, 550);
    }
  });

  function rahmenZeichnen(e) {
    const r = flaeche.getBoundingClientRect();
    const x = Math.min(rahmen.sx, e.clientX) - r.left, y = Math.min(rahmen.sy, e.clientY) - r.top;
    Object.assign(rahmenEl.style, { display: 'block', left: x + 'px', top: y + 'px',
      width: Math.abs(e.clientX - rahmen.sx) + 'px', height: Math.abs(e.clientY - rahmen.sy) + 'px' });
  }
  flaeche.addEventListener('pointermove', (e) => {
    if (rahmen && e.pointerId === rahmen.pointerId) { rahmenZeichnen(e); return; }
    if (pinsel && e.pointerId === pinsel.pointerId) { beiPinsel(bildschirmZuWelt(e.clientX, e.clientY), 'zug'); return; }
    if (messung && e.pointerId === messung.pointerId) {
      melden(messPunkt(e), false);
      return;
    }
    if (gegriffen && e.pointerId === gegriffen.pointerId) {
      if (Math.hypot(e.clientX - gegriffen.sx, e.clientY - gegriffen.sy) > 4) gegriffen.bewegt = true;
      if (gegriffen.bewegt) {
        const w = bildschirmZuWelt(e.clientX, e.clientY);
        beiGreifenZiehen && beiGreifenZiehen(gegriffen.id, w.x - gegriffen.start.x, w.y - gegriffen.start.y, false);
      }
      return;
    }
    if (!zeiger.has(e.pointerId)) return;
    const alt = zeiger.get(e.pointerId);
    const neu = { ...alt, x: e.clientX, y: e.clientY };
    zeiger.set(e.pointerId, neu);
    if (langDruck && Math.hypot(neu.x - neu.sx, neu.y - neu.sy) > 8) { clearTimeout(langDruck); langDruck = null; }

    if (zeiger.size === 1) {
      pan.x += neu.x - alt.x;
      pan.y += neu.y - alt.y;
      anwenden();
    } else if (zeiger.size === 2 && pinchStart) {
      const [a, b] = [...zeiger.values()];
      const abstand = Math.hypot(a.x - b.x, a.y - b.y);
      const r = flaeche.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - r.left;
      const my = (a.y + b.y) / 2 - r.top;
      const ziel = pinchStart.zoom * (abstand / pinchStart.abstand);
      zoomUm(ziel / zoom, mx, my);
    }
  });

  function zeigerWeg(e) {
    if (pinsel && e.pointerId === pinsel.pointerId) {
      pinsel = null;
      beiPinsel(bildschirmZuWelt(e.clientX, e.clientY), 'ende');
      return;
    }
    if (rahmen && e.pointerId === rahmen.pointerId) {
      const a = bildschirmZuWelt(rahmen.sx, rahmen.sy), b = bildschirmZuWelt(e.clientX, e.clientY);
      rahmen = null;
      rahmenEl.style.display = 'none';
      const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
      const drin = [...figuren.entries()].filter(([, f]) => f.x >= x1 && f.x <= x2 && f.y >= y1 && f.y <= y2).map(([id]) => id);
      beiRahmen(drin);
      return;
    }
    if (messung && e.pointerId === messung.pointerId) {
      melden(messPunkt(e), true);
      messung = null;
      return;
    }
    if (gegriffen && e.pointerId === gegriffen.pointerId) {
      const g = gegriffen;
      gegriffen = null;
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      if (g.bewegt) beiGreifenZiehen && beiGreifenZiehen(g.id, w.x - g.start.x, w.y - g.start.y, true);
      else beiFlaechenKlick && beiFlaechenKlick(w.x, w.y);
      return;
    }
    clearTimeout(langDruck); langDruck = null;
    // Kurzer Klick ohne Bewegung auf die Fläche (z. B. um eine Karte auszuwählen)
    const z = zeiger.get(e.pointerId);
    if (z && zeiger.size === 1 && e.type === 'pointerup' && Math.hypot(z.x - z.sx, z.y - z.sy) < 5 && Date.now() - z.zeit < 500) {
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      beiFlaechenKlick && beiFlaechenKlick(w.x, w.y);
    }
    zeiger.delete(e.pointerId);
    if (zeiger.size < 2) pinchStart = null;
    if (zeiger.size === 0) flaeche.classList.remove('ziehen');
  }
  flaeche.addEventListener('pointerup', zeigerWeg);
  flaeche.addEventListener('pointercancel', zeigerWeg);

  flaeche.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const w = bildschirmZuWelt(e.clientX, e.clientY);
    beiPing && beiPing(w.x, w.y);
  });

  // ---------- Overlay: Messlinien (in Bildschirmkoordinaten gezeichnet) ----------
  const messungen = new Map(); // id -> { von, nach, farbe, text }
  const flaechen = new Map();  // id -> { kreis: {cx, cy, r} | punkte: [{x,y}], zellen: [{x,y}], farbe, text, markiert }
  function weltZuBild(p) { return { x: pan.x + p.x * zoom, y: pan.y + p.y * zoom }; }
  function overlayZeichnen() {
    if (!overlay) return;
    let html = '';
    const zf = FELD * zoom;
    for (const f of flaechen.values()) {
      const zahlen = f.kreis ? [f.kreis.cx, f.kreis.cy, f.kreis.r] : (f.punkte || []).flatMap((p) => [p.x, p.y]);
      if (!zahlen.length || !zahlen.every(Number.isFinite)) continue;
      // getroffene Felder
      for (const z of f.zellen || []) {
        const p = weltZuBild({ x: z.x - FELD / 2, y: z.y - FELD / 2 });
        html += `<rect x="${p.x}" y="${p.y}" width="${zf}" height="${zf}" fill="${f.farbe}" fill-opacity="0.28"/>`;
      }
      const strich = f.markiert ? 'stroke-width="3" stroke-dasharray="6 4"' : 'stroke-width="2"';
      let mitte;
      if (f.kreis) {
        const c = weltZuBild({ x: f.kreis.cx, y: f.kreis.cy });
        html += `<circle cx="${c.x}" cy="${c.y}" r="${f.kreis.r * zoom}" fill="${f.farbe}" fill-opacity="0.12" stroke="${f.farbe}" ${strich}/>`;
        mitte = c;
      } else {
        const pts = f.punkte.map(weltZuBild);
        html += `<polygon points="${pts.map((p) => p.x + ',' + p.y).join(' ')}" fill="${f.farbe}" fill-opacity="0.12" stroke="${f.farbe}" ${strich}/>`;
        mitte = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
      }
      if (f.text) {
        // dezent: in der Farbe der Fläche, an der längsten Kante entlang, knapp innen
        let x = mitte.x, y = mitte.y, winkel = 0;
        if (f.kreis) {
          y = mitte.y - f.kreis.r * zoom + 13;
        } else {
          const pts = f.punkte.map(weltZuBild);
          let best = null;
          pts.forEach((p, i) => {
            const q = pts[(i + 1) % pts.length], l = Math.hypot(q.x - p.x, q.y - p.y);
            if (!best || l > best.l + 0.5) best = { p, q, l };
          });
          const mx = (best.p.x + best.q.x) / 2, my = (best.p.y + best.q.y) / 2;
          winkel = Math.atan2(best.q.y - best.p.y, best.q.x - best.p.x) * 180 / Math.PI;
          if (winkel > 90) winkel -= 180;
          if (winkel <= -90) winkel += 180;
          const d = Math.hypot(mitte.x - mx, mitte.y - my) || 1;
          const ab = Math.min(10, d);
          x = mx + (mitte.x - mx) / d * ab; y = my + (mitte.y - my) / d * ab;
        }
        html += `<text x="${x}" y="${y}" transform="rotate(${winkel} ${x} ${y})" text-anchor="middle" dominant-baseline="middle" class="flaechentext" fill="${f.farbe}">${f.text}</text>`;
      }
      if (f.griff) {
        const g = weltZuBild(f.griff);
        html += `<circle cx="${g.x}" cy="${g.y}" r="9" fill="#ece5d7" stroke="${f.farbe}" stroke-width="3"/>`
          + `<path d="M${g.x - 4} ${g.y - 1} a4 4 0 1 1 1.5 4" fill="none" stroke="#1a1814" stroke-width="1.6"/>`;
      }
    }
    for (const m of messungen.values()) {
      if (![m.von.x, m.von.y, m.nach.x, m.nach.y].every(Number.isFinite)) continue;
      const a = weltZuBild(m.von), b = weltZuBild(m.nach);
      const tx = b.x + 14, ty = b.y - 14;
      html += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${m.farbe}" stroke-width="3" stroke-dasharray="8 5"/>`
        + `<circle cx="${a.x}" cy="${a.y}" r="5" fill="${m.farbe}"/><circle cx="${b.x}" cy="${b.y}" r="5" fill="${m.farbe}"/>`
        + `<text x="${tx}" y="${ty}" class="messtext">${m.text}</text>`;
    }
    overlay.innerHTML = html;
  }
  function setzeMessung(id, m) { messungen.set(id, m); overlayZeichnen(); }
  function setzeFlaeche(id, f) { flaechen.set(id, f); overlayZeichnen(); }
  function entferneFlaeche(id) { flaechen.delete(id); overlayZeichnen(); }
  function entferneMessung(id) { messungen.delete(id); overlayZeichnen(); }

  function zeigePing(x, y, farbe) {
    const el = document.createElement('div');
    el.className = 'ping';
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.borderColor = farbe;
    el.style.setProperty('--z', String(1 / zoom));
    welt.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  flaeche.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = flaeche.getBoundingClientRect();
    zoomUm(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  // ---------- Figuren ----------
  function setzeFigur(id, { x, y, name, symbol, farbe, bild, ich, ziehbar, groesse, versteckt, amZug, alsNaechstes, lp, nummer, ohneRand, zustaende, verbuendet, pixel, spieler }) {
    let f = figuren.get(id);
    if (!f) {
      const el = document.createElement('div');
      el.className = 'figur';
      el.dataset.id = id;
      el.innerHTML = '<span class="scheibe"><span class="kuerzel"></span></span><span class="name"></span>'
        + '<span class="lp"><span></span></span><span class="nummer"></span><span class="zugpunkt"></span>';
      welt.appendChild(el);
      f = { el, x: 0, y: 0, gezogen: false, ziehbar: false, groesse: 1 };
      figuren.set(id, f);
      machZiehbar(id, f);   // ob gezogen werden darf, sagt f.ziehbar
    }
    if (name !== undefined) {
      f.el.querySelector('.name').textContent = name;
    }
    if (name !== undefined || symbol !== undefined) {
      const k = f.el.querySelector('.kuerzel');
      k.textContent = symbol || (name || '?').trim().charAt(0).toUpperCase();
      k.classList.toggle('symbol', !!symbol);
    }
    const scheibe = f.el.querySelector('.scheibe');
    if (farbe !== undefined) scheibe.style.backgroundColor = farbe;
    if (bild !== undefined) {
      scheibe.style.backgroundImage = bild ? `url("${bild}")` : '';
      f.el.classList.toggle('mitbild', !!bild);
    }
    if (ich !== undefined) f.el.classList.toggle('ich', ich);
    if (ziehbar !== undefined) { f.ziehbar = ziehbar; f.el.classList.toggle('fest', !ziehbar); }
    if (versteckt !== undefined) f.el.classList.toggle('versteckt', !!versteckt);
    if (amZug !== undefined) f.el.classList.toggle('amzug', !!amZug);
    if (ohneRand !== undefined) f.el.classList.toggle('ohnerand', !!ohneRand);
    if (alsNaechstes !== undefined) f.el.classList.toggle('naechster', !!alsNaechstes);
    if (lp !== undefined) {
      // Lebensbalken (nur beim Spielleiter gesetzt); null = keiner
      // Der Balken liegt als Hintergrund im Namensschild
      f.el.classList.toggle('mitlp', lp !== null);
      const n = f.el.querySelector('.name');
      if (lp !== null) {
        const p = Math.max(0, Math.min(100, lp * 100));
        const farbe = lp <= 0.25 ? 'rgba(226, 104, 94, 0.75)' : lp <= 0.5 ? 'rgba(217, 161, 58, 0.75)' : 'rgba(110, 160, 98, 0.75)';
        n.style.background = `linear-gradient(to right, ${farbe} ${p}%, rgba(26, 24, 20, 0.8) ${p}%)`;
      } else n.style.background = '';
    }
    if (nummer !== undefined) f.el.querySelector('.nummer').textContent = nummer || '';
    if (verbuendet !== undefined) f.el.classList.toggle('verbuendet', !!verbuendet);
    if (zustaende !== undefined) {
      // Zustands-Ringe über dem Token; mehrere liegen leicht vergrößert übereinander
      const schluessel = zustaende.join(',');
      if (f.zustaende !== schluessel) {
        f.zustaende = schluessel;
        f.el.classList.toggle('mitzustand', zustaende.length > 0);
        f.el.querySelectorAll('.zustand').forEach((z) => z.remove());
        zustaende.forEach((z, i) => {
          const img = document.createElement('img');
          img.className = 'zustand';
          img.src = 'bilder/zustand/' + z + '.webp';
          img.alt = '';
          if (i === 0) img.classList.add('zeigen');
          f.el.insertBefore(img, f.el.querySelector('.name'));
        });
      }
    }
    if (groesse !== undefined) {
      f.groesse = groesse || 1;
      const px = FELD * f.groesse;
      f.el.style.width = f.el.style.height = px + 'px';
      f.el.style.margin = `${-px / 2}px 0 0 ${-px / 2}px`;
      f.el.style.setProperty('--groesse', f.groesse);
    }
    if (spieler !== undefined) f.el.classList.toggle('spieler', !!spieler);
    if (pixel !== undefined) pixelSetzen(f, pixel);
    if (x !== undefined && !f.gezogen) { blickNach(f, x); f.x = x; f.y = y; positioniere(f); }
  }

  // ---------- Pixelfiguren ----------
  // Statt der runden Scheibe ein Pixelbild (Streifen mit gleich großen Einzelbildern nebeneinander).
  // pixel = { datei, w, h, stand: [Bildnummern], extra?: [Bildnummern], takt } oder null für den normalen Token.
  // Die Figur steht unten mittig im Feld; 32 Pixel des Bildes = 1 Feld.
  function pixelSetzen(f, pixel) {
    const schluessel = pixel ? pixel.datei : '';
    if (f.pixelSchluessel === schluessel) return;
    f.pixelSchluessel = schluessel;
    f.pixel = pixel || null;
    let el = f.el.querySelector('.pixel');
    if (!pixel) { if (el) el.remove(); f.el.classList.remove('pixelfigur'); return; }
    if (!el) {
      el = document.createElement('span'); el.className = 'pixel';
      el.innerHTML = '<span class="pixelschatten"></span><span class="pixelring"></span><span class="pixelbild"></span>';
      f.el.insertBefore(el, f.el.querySelector('.name'));
    }
    const bild = el.querySelector('.pixelbild');
    const anzahl = Math.max(...pixel.stand, ...(pixel.extra || [0])) + 1;
    bild.style.backgroundImage = `url("${pixel.datei}")`;
    bild.style.backgroundSize = `${anzahl * 100}% 100%`;
    el.style.setProperty('--pw', pixel.w / 32);
    el.style.setProperty('--ph', pixel.h / 32);
    f.pixelAnzahl = anzahl;
    f.pixelVersatz = Math.random() * 4000;   // nicht alle Figuren im Gleichtakt
    f.el.classList.add('pixelfigur');
    pixelBild(f, performance.now());
  }
  function blickNach(f, x) {
    if (!f.pixel || Math.abs(x - f.x) < 1) return;
    f.el.style.setProperty('--blick', x < f.x ? -1 : 1);
  }
  function pixelBild(f, jetzt) {
    const p = f.pixel; if (!p) return;
    const t = jetzt + f.pixelVersatz, takt = p.takt || 280;
    let nr;
    // ab und zu die Zusatzbilder (z. B. Klingenglanz), etwa alle 8 Sekunden
    const zyklus = 8000, imZyklus = t % zyklus;
    if (p.extra && p.extra.length && imZyklus < p.extra.length * 90) nr = p.extra[Math.floor(imZyklus / 90)];
    else nr = p.stand[Math.floor(t / takt) % p.stand.length];
    if (f.pixelNr === nr) return;
    f.pixelNr = nr;
    const bild = f.el.querySelector('.pixelbild');
    if (bild) bild.style.backgroundPositionX = f.pixelAnzahl > 1 ? `${(nr / (f.pixelAnzahl - 1)) * 100}%` : '0%';
  }
  setInterval(() => { const j = performance.now(); for (const f of figuren.values()) if (f.pixel) pixelBild(f, j); }, 60);

  function positioniere(f) {
    f.el.style.left = f.x + 'px';
    f.el.style.top = f.y + 'px';
  }

  // Linke/obere Kante des Tokens auf eine Rasterlinie legen (Linien liegen bei (n + 0,5) · FELD).
  // Gilt für jede Größe, auch 0,5 oder 7,5 Felder.
  function einrasten(v, groesse = 1) {
    const halb = (groesse * FELD) / 2;
    const n = Math.round((v - halb - FELD / 2) / FELD);
    return (n + 0.5) * FELD + halb;
  }

  function machZiehbar(id, f) {
    let start = null;
    let bewegt = false;
    f.el.addEventListener('pointerdown', (e) => {
      if (modus !== 'normal' || e.shiftKey) return;   // Fläche übernimmt (Messen, Fläche aufziehen)
      e.stopPropagation();
      if (e.button !== 0) return;
      bewegt = false;
      if (e.ctrlKey || e.metaKey) { start = { nurKlick: true, strg: true }; return; }
      if (!f.ziehbar) { start = { nurKlick: true }; return; }
      f.el.setPointerCapture(e.pointerId);
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      start = { dx: w.x - f.x, dy: w.y - f.y, x0: f.x, y0: f.y, mit: [] };
      // Gehört das Token zu einer Auswahl, ziehen die anderen mit
      if (gruppe.has(id)) {
        for (const gid of gruppe) {
          const o = figuren.get(gid);
          if (gid === id || !o || !o.ziehbar) continue;
          start.mit.push({ id: gid, o, x0: o.x, y0: o.y });
          o.gezogen = true;
        }
      }
      f.gezogen = true;
      f.el.style.zIndex = 10;
    });
    f.el.addEventListener('pointermove', (e) => {
      if (!start || start.nurKlick) return;
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      if (Math.abs(w.x - start.dx - f.x) + Math.abs(w.y - start.dy - f.y) > 2) bewegt = true;
      if (Math.abs(w.x - start.dx - f.x) > 3) blickNach(f, w.x - start.dx);
      f.x = w.x - start.dx;
      f.y = w.y - start.dy;
      positioniere(f);
      beiFigurBewegt && beiFigurBewegt(id, f.x, f.y);
      for (const m of start.mit) {
        m.o.x = m.x0 + (f.x - start.x0);
        m.o.y = m.y0 + (f.y - start.y0);
        positioniere(m.o);
        beiFigurBewegt && beiFigurBewegt(m.id, m.o.x, m.o.y);
      }
    });
    const ende = () => {
      if (!start) return;
      const mit = start.mit || [];
      if (start.strg) { start = null; beiFigurKlick && beiFigurKlick(id, { strg: true }); return; }
      if (start.nurKlick || !bewegt) {
        for (const m of mit) m.o.gezogen = false;
        start = null; f.gezogen = false; f.el.style.zIndex = '';
        // zwei Klicks kurz hintereinander = Doppelklick
        const jetzt = Date.now();
        if (jetzt - (f.letzterKlick || 0) < 400) { f.letzterKlick = 0; beiFigurDoppelklick && beiFigurDoppelklick(id); }
        else { f.letzterKlick = jetzt; beiFigurKlick && beiFigurKlick(id); }
        return;
      }
      start = null;
      f.gezogen = false;
      f.el.style.zIndex = '';
      for (const o of [f, ...mit.map((m) => m.o)]) {
        o.gezogen = false;
        if (einrastenAn) { o.x = einrasten(o.x, o.groesse); o.y = einrasten(o.y, o.groesse); positioniere(o); }
      }
      beiFigurLosgelassen && beiFigurLosgelassen(id, f.x, f.y);
      for (const m of mit) beiFigurLosgelassen && beiFigurLosgelassen(m.id, m.o.x, m.o.y);
    };
    f.el.addEventListener('pointerup', ende);
    f.el.addEventListener('pointercancel', ende);
  }

  function entferneFigur(id) {
    const f = figuren.get(id);
    if (f) { f.el.remove(); figuren.delete(id); }
  }

  function setzeRaster({ an = true, einrasten: rasten = true, farbe = '#ffffff', deckkraft = 0.12 } = {}) {
    rasterAn = an;
    einrastenAn = rasten !== false;
    rasterEl.style.display = an ? '' : 'none';
    const h = farbe.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0);
    const c = `rgba(${r},${g},${b},${deckkraft})`;
    rasterEl.style.backgroundImage =
      `linear-gradient(to right, ${c} 1px, transparent 1px), linear-gradient(to bottom, ${c} 1px, transparent 1px)`;
  }

  // ---------- Karten ----------
  // x, y = linke obere Ecke in Welt-Pixeln, breite in Welt-Pixeln, verhaeltnis = Höhe / Breite
  function setzeKarte(id, { bild, x, y, breite, verhaeltnis, z, halbtransparent, bearbeitbar, markiert, wetter }) {
    let k = karten.get(id);
    if (!k) {
      const el = document.createElement('div');
      el.className = 'karte';
      el.innerHTML = '<img draggable="false" alt=""><span class="griff"></span>';
      kartenWelt.appendChild(el);
      k = { el, x: 0, y: 0, breite: 500, verhaeltnis: 1, bild: '', aktiv: false };
      karten.set(id, k);
      if (!nurAnsicht) machKarteBearbeitbar(id, k);
    }
    if (bild !== undefined && bild !== k.bild) { k.bild = bild; k.el.querySelector('img').src = bild; }
    if (!k.aktiv) {
      if (x !== undefined) k.x = x;
      if (y !== undefined) k.y = y;
      if (breite !== undefined) k.breite = breite;
    }
    if (verhaeltnis !== undefined) k.verhaeltnis = verhaeltnis;
    if (z !== undefined) k.el.style.zIndex = z;
    if (halbtransparent !== undefined) k.el.classList.toggle('halb', !!halbtransparent);
    if (bearbeitbar !== undefined) k.el.classList.toggle('bearbeiten', !!bearbeitbar);
    if (markiert !== undefined) k.el.classList.toggle('markiert', !!markiert);
    if (wetter !== undefined && wetter !== k.wetter) {
      k.wetter = wetter;
      let w = k.el.querySelector('.wetter');
      if (!wetter) { if (w) w.remove(); }
      else {
        if (!w) { w = document.createElement('div'); k.el.insertBefore(w, k.el.querySelector('.griff')); }
        w.className = 'wetter w-' + wetter;
        w.innerHTML = '<i></i><i></i>';
      }
    }
    karteZeichnen(k);
  }

  function karteZeichnen(k) {
    k.el.style.left = k.x + 'px';
    k.el.style.top = k.y + 'px';
    k.el.style.width = k.breite + 'px';
    k.el.style.height = (k.breite * k.verhaeltnis) + 'px';
  }

  function machKarteBearbeitbar(id, k) {
    let start = null;
    const griff = k.el.querySelector('.griff');
    const los = (e, modus) => {
      if (!k.el.classList.contains('bearbeiten') || e.button !== 0) return;
      e.stopPropagation();
      k.el.setPointerCapture(e.pointerId);
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      start = { modus, wx: w.x, wy: w.y, x: k.x, y: k.y, breite: k.breite };
      k.aktiv = true;
    };
    griff.addEventListener('pointerdown', (e) => los(e, 'groesse'));
    k.el.addEventListener('pointerdown', (e) => { if (e.target !== griff) los(e, 'schieben'); });
    k.el.addEventListener('pointermove', (e) => {
      if (!start) return;
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      if (start.modus === 'schieben') {
        k.x = start.x + (w.x - start.wx);
        k.y = start.y + (w.y - start.wy);
      } else {
        k.breite = Math.max(FELD, start.breite + (w.x - start.wx));
      }
      karteZeichnen(k);
    });
    const ende = () => {
      if (!start) return;
      start = null;
      k.aktiv = false;
      beiKarteGeaendert && beiKarteGeaendert(id, { x: k.x, y: k.y, breite: k.breite });
    };
    k.el.addEventListener('pointerup', ende);
    k.el.addEventListener('pointercancel', ende);
  }

  function entferneKarte(id) {
    const k = karten.get(id);
    if (k) { k.el.remove(); karten.delete(id); }
  }

  // Sichtbarer Bereich als Mittelpunkt + Breite in Welt-Pixeln (unabhängig von der Bildschirmgröße)
  function ansicht() {
    const r = flaeche.getBoundingClientRect();
    return {
      cx: (r.width / 2 - pan.x) / zoom,
      cy: (r.height / 2 - pan.y) / zoom,
      breite: r.width / zoom,
      hoehe: r.height / zoom,
    };
  }

  function zeigeBereich({ cx, cy, breite, hoehe }) {
    const r = flaeche.getBoundingClientRect();
    // so zoomen, dass der ganze Bereich hineinpasst
    zoom = Math.min(4, Math.max(0.05, Math.min(r.width / breite, r.height / hoehe)));
    pan.x = r.width / 2 - cx * zoom;
    pan.y = r.height / 2 - cy * zoom;
    anwenden();
  }

  anwenden();

  // Sprechanzeige: kleine Sprechblase mit „…“, Punkt für Punkt
  function spricht(id, an) {
    const f = figuren.get(id);
    if (!f) return;
    if (an && !f.el.querySelector('.sprechblase')) {
      const b = document.createElement('span');
      b.className = 'sprechblase';
      b.innerHTML = '<i></i><i></i><i></i>';
      f.el.appendChild(b);
    }
    f.el.classList.toggle('spricht', an);
  }

  // Mehrere Zustände: alle 3 Sekunden zum nächsten Ring überblenden
  let zustandTakt = 0;
  setInterval(() => {
    zustandTakt++;
    for (const f of figuren.values()) {
      const ringe = f.el.querySelectorAll('.zustand');
      if (ringe.length < 2) continue;
      ringe.forEach((r, i) => r.classList.toggle('zeigen', i === zustandTakt % ringe.length));
    }
  }, 3000);

  // Kurze Anzeige über einer Figur: Schaden, Heilung, Mana, Würfe; bei Krit mit Effekt
  function ploppen(id, text, art = '') {
    const f = figuren.get(id);
    if (!f || f.el.classList.contains('versteckt')) return;
    if (text) {
      const p = document.createElement('span');
      p.className = 'ploppen ' + art;
      p.textContent = text;
      // mehrere kurz hintereinander: leicht versetzt
      const offen = f.el.querySelectorAll('.ploppen').length;
      p.style.setProperty('--versatz', (offen % 3) * 28 + 'px');
      p.addEventListener('animationend', () => p.remove());
      f.el.appendChild(p);
    }
    if (art === 'aktion') {
      const aura = document.createElement('span');
      aura.className = 'aktionaura';
      aura.addEventListener('animationend', () => aura.remove());
      f.el.prepend(aura);
    }
    if (art.includes('krit')) {
      const aura = document.createElement('span');
      aura.className = 'kritaura';
      aura.addEventListener('animationend', () => aura.remove());
      f.el.prepend(aura);
      const ring = document.createElement('span');
      ring.className = 'kritring';
      ring.addEventListener('animationend', () => ring.remove());
      f.el.appendChild(ring);
      f.el.classList.remove('wackeln'); void f.el.offsetWidth; f.el.classList.add('wackeln');
      setTimeout(() => f.el.classList.remove('wackeln'), 600);
    }
  }

  // Flankierungs-Malus unten rechts am Token („TZ −5“); leerer Text = weg
  function setzeMalus(id, text) {
    const f = figuren.get(id);
    if (!f) return;
    let m = f.el.querySelector('.tzmalus');
    if (!text) { if (m) m.remove(); return; }
    if (!m) { m = document.createElement('span'); m.className = 'tzmalus'; f.el.appendChild(m); }
    if (m.textContent !== text) m.textContent = text;
  }

  function setzeGruppe(ids) {
    gruppe.clear();
    for (const id of ids) gruppe.add(id);
    for (const [id, f] of figuren) f.el.classList.toggle('gewaehlt', gruppe.has(id));
  }

  return {
    ansicht, zeigeBereich, einrasten, spricht, setzeGruppe, ploppen, setzeMalus,
    setzeFigur, entferneFigur, setzeRaster, zentriereAuf,
    zoomUm: (f) => { const r = flaeche.getBoundingClientRect(); zoomUm(f, r.width / 2, r.height / 2); },
    figur: (id) => figuren.get(id),
    figurIds: () => [...figuren.keys()],
    setzeKarte, entferneKarte, kartenIds: () => [...karten.keys()],
    setzeMessung, entferneMessung, zeigePing, setzeFlaeche, entferneFlaeche, flaechenIds: () => [...flaechen.keys()],
    setzeModus: (m) => { modus = m; flaeche.classList.toggle('messmodus', m !== 'normal'); },
    get zoom() { return zoom; },
    get pan() { return { x: pan.x, y: pan.y }; },
    zuWelt: bildschirmZuWelt,
    get modus() { return modus; },
    get rasterAn() { return rasterAn; },
  };
}
