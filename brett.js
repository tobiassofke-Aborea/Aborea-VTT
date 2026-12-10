// Spielfläche: verschieben, zoomen, Raster, Figuren ziehen.
// Weiß nichts von Discord oder Supabase; meldet Änderungen über Callbacks.

export const FELD = 50; // Rastergröße in Welt-Pixeln

export function erstelleBrett({ flaeche, welt, beiFigurBewegt, beiFigurLosgelassen, beiFigurKlick, beiAnsicht, nurAnsicht = false }) {
  let pan = { x: 0, y: 0 };
  let zoom = 1;
  let rasterAn = true;
  const figuren = new Map(); // id -> { el, x, y }

  // ---------- Ansicht ----------
  function anwenden() {
    welt.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    const g = FELD * zoom;
    flaeche.style.backgroundSize = `${g}px ${g}px`;
    // Rasterlinien liegen auf Feldgrenzen, Figuren in Feldmitten.
    flaeche.style.backgroundPosition = `${pan.x - g / 2}px ${pan.y - g / 2}px`;
    beiAnsicht && beiAnsicht({ zoom });
  }

  function zoomUm(faktor, sx, sy) {
    const neu = Math.min(4, Math.max(0.2, zoom * faktor));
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

  // ---------- Fläche verschieben (Maus/1 Finger) und Pinch-Zoom (2 Finger) ----------
  const zeiger = new Map(); // pointerId -> {x, y}
  let pinchStart = null;

  flaeche.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.figur')) return;
    flaeche.setPointerCapture(e.pointerId);
    zeiger.set(e.pointerId, { x: e.clientX, y: e.clientY });
    flaeche.classList.add('ziehen');
    if (zeiger.size === 2) {
      const [a, b] = [...zeiger.values()];
      pinchStart = { abstand: Math.hypot(a.x - b.x, a.y - b.y), zoom };
    }
  });

  flaeche.addEventListener('pointermove', (e) => {
    if (!zeiger.has(e.pointerId)) return;
    const alt = zeiger.get(e.pointerId);
    const neu = { x: e.clientX, y: e.clientY };
    zeiger.set(e.pointerId, neu);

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
    zeiger.delete(e.pointerId);
    if (zeiger.size < 2) pinchStart = null;
    if (zeiger.size === 0) flaeche.classList.remove('ziehen');
  }
  flaeche.addEventListener('pointerup', zeigerWeg);
  flaeche.addEventListener('pointercancel', zeigerWeg);

  flaeche.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = flaeche.getBoundingClientRect();
    zoomUm(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  // ---------- Figuren ----------
  function setzeFigur(id, { x, y, name, symbol, farbe, bild, ich, ziehbar, groesse, versteckt }) {
    let f = figuren.get(id);
    if (!f) {
      const el = document.createElement('div');
      el.className = 'figur';
      el.innerHTML = '<span class="scheibe"><span class="kuerzel"></span></span><span class="name"></span>';
      welt.appendChild(el);
      f = { el, x: 0, y: 0, gezogen: false, ziehbar: false, groesse: 1 };
      figuren.set(id, f);
      if (!nurAnsicht) machZiehbar(id, f);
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
    if (groesse !== undefined) {
      f.groesse = groesse || 1;
      const px = FELD * f.groesse;
      f.el.style.width = f.el.style.height = px + 'px';
      f.el.style.margin = `${-px / 2}px 0 0 ${-px / 2}px`;
      f.el.style.setProperty('--groesse', f.groesse);
    }
    if (x !== undefined && !f.gezogen) { f.x = x; f.y = y; positioniere(f); }
  }

  function positioniere(f) {
    f.el.style.left = f.x + 'px';
    f.el.style.top = f.y + 'px';
  }

  // Ungerade Größe: Mitte auf Feldmitte; gerade Größe: Mitte auf Rasterkreuzung
  function einrasten(v, groesse = 1) {
    if (groesse % 2 === 1) return Math.round(v / FELD) * FELD;
    return Math.round((v - FELD / 2) / FELD) * FELD + FELD / 2;
  }

  function machZiehbar(id, f) {
    let start = null;
    let bewegt = false;
    f.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      bewegt = false;
      if (!f.ziehbar) { start = { nurKlick: true }; return; }
      f.el.setPointerCapture(e.pointerId);
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      start = { dx: w.x - f.x, dy: w.y - f.y };
      f.gezogen = true;
      f.el.style.zIndex = 10;
    });
    f.el.addEventListener('pointermove', (e) => {
      if (!start || start.nurKlick) return;
      const w = bildschirmZuWelt(e.clientX, e.clientY);
      if (Math.abs(w.x - start.dx - f.x) + Math.abs(w.y - start.dy - f.y) > 2) bewegt = true;
      f.x = w.x - start.dx;
      f.y = w.y - start.dy;
      positioniere(f);
      beiFigurBewegt && beiFigurBewegt(id, f.x, f.y);
    });
    const ende = () => {
      if (!start) return;
      if (start.nurKlick || !bewegt) {
        start = null; f.gezogen = false; f.el.style.zIndex = '';
        beiFigurKlick && beiFigurKlick(id);
        return;
      }
      start = null;
      f.gezogen = false;
      f.el.style.zIndex = '';
      if (rasterAn) { f.x = einrasten(f.x, f.groesse); f.y = einrasten(f.y, f.groesse); positioniere(f); }
      beiFigurLosgelassen && beiFigurLosgelassen(id, f.x, f.y);
    };
    f.el.addEventListener('pointerup', ende);
    f.el.addEventListener('pointercancel', ende);
  }

  function entferneFigur(id) {
    const f = figuren.get(id);
    if (f) { f.el.remove(); figuren.delete(id); }
  }

  function setzeRaster(an) {
    rasterAn = an;
    flaeche.classList.toggle('raster', an);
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
    zoom = Math.min(4, Math.max(0.2, Math.min(r.width / breite, r.height / hoehe)));
    pan.x = r.width / 2 - cx * zoom;
    pan.y = r.height / 2 - cy * zoom;
    anwenden();
  }

  anwenden();

  return {
    ansicht, zeigeBereich, einrasten,
    setzeFigur, entferneFigur, setzeRaster, zentriereAuf,
    zoomUm: (f) => { const r = flaeche.getBoundingClientRect(); zoomUm(f, r.width / 2, r.height / 2); },
    figur: (id) => figuren.get(id),
    figurIds: () => [...figuren.keys()],
    get rasterAn() { return rasterAn; },
  };
}
