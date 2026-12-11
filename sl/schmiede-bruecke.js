// Brücke zwischen Item-Schmiede (im VTT eingebettet) und dem VTT.
// - Die Sammlung liegt im localStorage derselben Seite; das VTT gleicht sie mit Supabase ab (siehe app.js, „Spielleitungs-Ansicht“).
// - Neben „Nachricht kopieren“ gibt es „Am Spieltisch geben“: Der Code geht an das VTT, dort wählt die Spielleitung Spieler oder Brett.
(function () {
  if (window.parent === window) return;   // allein geöffnet: nichts zu tun
  function knopfEinbauen() {
    const msg = document.getElementById('fgmsg');
    if (!msg) return;
    const reihe = msg.nextElementSibling;
    if (!reihe || reihe.querySelector('[data-vtt]')) return;
    const b = document.createElement('button');
    b.className = 'btn small pri';
    b.dataset.vtt = 'geben';
    b.textContent = 'Am Spieltisch geben';
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      window.parent.postMessage({ vttSchmiede: 'geben', text: msg.value }, location.origin);
    });
    reihe.insertBefore(b, reihe.firstChild);
  }
  new MutationObserver(knopfEinbauen).observe(document.body, { childList: true, subtree: true });
  knopfEinbauen();
})();
