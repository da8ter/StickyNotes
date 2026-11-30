/* Klebezettel im Fenster der Visualisierung (mode "overlay": ausgeliefert vom Symcon-Modul „Visu-Erweiterung“,
 * an das die Instanz andockt, und geladen von dessen Browser-Erweiterung; ohne sie von der Kachel über den
 * Hook k=agent.js) und als Brett in der Kachel (mode "tile").
 *
 * Die Visu ist eine Flutter-Fläche; eigene Elemente am body liegen immer darüber und ihre Zeiger- und
 * Tastenereignisse erreichen die Visu nicht (gemessen 10.11.2026). Lesen und Schreiben über den Hook:
 * k=poll (Stand), k=save (POST). Text kommt nur als textContent ins Dokument, Handschrift als Zahlen in SVG-Pfade.
 */
(function () {
  'use strict';
  var C = /*STICKY_CONFIG*/null;
  var w = window, d = document;
  if (!C || (C.mode === 'overlay' && w.top !== w)) return;
  var reg = w.__stickyNotes || (w.__stickyNotes = {});
  if (reg[C.owner]) return;
  var api = reg[C.owner] = {};

  var OVERLAY = C.mode === 'overlay';
  var COLORS = { yellow: ['#fff48f', '#ffe95c'], pink: ['#ffc4dd', '#ff9fc6'], green: ['#d0f5a9', '#b4ea7e'], blue: ['#bfe6ff', '#96d2fb'] };
  var COLOR_KEYS = Object.keys(COLORS);
  var PENS = ['#1f2933', '#d7263d', '#1b5fd1', '#1a8f3c', '#f08a00', '#8a2be2'];
  var MIN_PX = 90, MAX_STROKES = 400, MAX_POINTS = 2000;
  // Schmale Kachel: Kartenstoss statt Raster. Das Raster braucht zwei Spalten (je bis 150 px), darunter wird es eng.
  var DECK_W = 260, DECK_PEEK = 4, DECK_BACK = 4, DECK_MAX = 220;
  // Auf der Kachel liegen die Zettel schraeger als im Overlay: n.rot (begrenzt auf +-6 Grad) mal diesem Faktor
  var TILE_TILT = 1.8;
  // Im Overlay laesst sich ein Zettel ganz herumdrehen; auf der Kachel bleibt es bei der leichten Schraeglage
  var tileTilt = function (n) { return clamp(n.rot || 0, -6, 6) * TILE_TILT; };
  var L = function (text) { return (C.labels && C.labels[text]) || text; };
  // Sticker: Medien-ID (Zahl) oder Name eines eingebauten Bildes (Text)
  var imgSrc = function (img) { return C.hook + '&k=img&' + (typeof img === 'string' ? 'e=' : 'm=') + encodeURIComponent(img); };
  var clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
  var store = function (key, value) {
    try { if (value === undefined) return w.localStorage.getItem(C.owner + '.' + key); w.localStorage.setItem(C.owner + '.' + key, value); } catch (e) { /* ohne Speicher */ }
    return null;
  };

  var notes = [], seq = -1, els = {}, active = null, mode = '', pen = 0, gesture = null;
  var deck = false, deckIndex = 0, deckN = null;
  var dirty = {}, parts = {}, timers = {}, collapsed = OVERLAY && store('collapsed') === '1';
  var lastColor = COLORS[store('color')] ? store('color') : 'yellow';

  // ── Aufbau ──
  var css = '.sn-root{font-family:Poppins,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;-webkit-tap-highlight-color:transparent}'
    + '.sn-root *{box-sizing:border-box}'
    + '.sn-overlay{position:fixed;inset:0;z-index:2147483000;pointer-events:none}'
    + '.sn-tile{position:fixed;inset:0;overflow-y:auto;display:flex;flex-wrap:wrap;align-content:flex-start;gap:12px;scrollbar-width:none}'
    + '.sn-note{position:absolute;pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;color:#1f2933;cursor:grab;'
    + 'border-radius:2px 2px 12px 2px;box-shadow:0 8px 18px rgba(0,0,0,.28),0 1px 3px rgba(0,0,0,.22)}'
    + '.sn-tile .sn-note{position:relative;flex:0 0 auto;width:min(150px,calc(50% - 6px));aspect-ratio:1;cursor:pointer}'
    + '.sn-tile .sn-note.sn-active{position:fixed;width:auto;aspect-ratio:auto;z-index:5;transform:none!important}'
    // Kartenstoss auf der schmalen Kachel: der vorderste Zettel mittig, die uebrigen ragen nach oben links heraus
    // Beim Bearbeiten bleibt nur der aufgeschlagene Zettel stehen: er fuellt die Kachel nicht mehr ganz,
    // die uebrigen lugten sonst zerfranst darunter hervor
    + '.sn-tile.sn-open .sn-note:not(.sn-active){visibility:hidden}'
    + '.sn-tile.sn-deck{display:block}'
    + '.sn-tile.sn-deck .sn-note:not(.sn-active){position:absolute;flex:none;width:auto;aspect-ratio:auto}'
    + '.sn-deck-n{position:fixed;left:0;right:0;text-align:center;font-size:13px;opacity:.6;pointer-events:none;z-index:3}'
    + '.sn-deck-n:empty{display:none}'
    // Eingeklappt liegen die Zettel als kleiner Stapel auf dem Stapel-Knopf; der Knopf darüber bleibt die Tippfläche
    + '.sn-collapsed .sn-note{pointer-events:none;box-shadow:0 2px 5px rgba(0,0,0,.3);border-radius:1px 1px 5px 1px}'
    + '.sn-fly .sn-note{transition-delay:var(--sn-d,0ms);transition:left .5s cubic-bezier(.3,.9,.3,1),top .5s cubic-bezier(.3,.9,.3,1),width .5s cubic-bezier(.3,.9,.3,1),height .5s cubic-bezier(.3,.9,.3,1),transform .5s,border-radius .5s,box-shadow .5s}'
    + '.sn-pile .sn-toggle{background:none;box-shadow:none;opacity:1}.sn-pile .sn-toggle svg{visibility:hidden}'
    + '.sn-body{position:absolute;inset:0;overflow:hidden;container-type:size;border-radius:inherit}'
    + '.sn-body::before{content:"";position:absolute;left:0;right:0;top:0;height:13%;background:rgba(0,0,0,.045)}'
    + '.sn-text,.sn-edit{position:absolute;left:7cqw;right:7cqw;top:15cqh;bottom:6cqh;margin:0;padding:0;border:0;background:none;outline:none;resize:none;'
    + 'font-family:"Bradley Hand","Segoe Print","Marker Felt","Comic Sans MS",cursive;font-size:max(11px,11.5cqh);line-height:1.2;color:inherit;'
    + 'white-space:pre-wrap;overflow-wrap:anywhere;overflow:hidden}'
    + '.sn-edit{user-select:text;-webkit-user-select:text;overflow-y:auto;touch-action:auto}'
    + '.sn-ink{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}'
    + '.sn-ink path{fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-width:max(1.5px,1.5cqh);vector-effect:non-scaling-stroke}'
    + '.sn-draw{cursor:crosshair}'
    // Sticker: kein Papier, kein Kopfstreifen; der Schatten folgt der Freistellung des Bildes
    + '.sn-sticker{box-shadow:none;filter:drop-shadow(0 4px 8px rgba(0,0,0,.35));border-radius:0}'
    + '.sn-sticker .sn-body::before,.sn-sticker .sn-text{display:none}'
    + '.sn-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;-webkit-user-drag:none}'
    // Auswahl am Plus-Knopf: Zettel und die eingerichteten Sticker
    + '.sn-pick{position:absolute;display:none;flex-wrap:wrap;gap:8px;padding:10px;border-radius:14px;background:rgba(28,28,30,.94);'
    + 'box-shadow:0 8px 20px rgba(0,0,0,.4);width:max-content;max-width:min(232px,calc(100vw - 28px));z-index:2147483002;'
    // Mit den eingebauten Stickern sind es gut 40 Bilder: die Auswahl scrollt statt aus dem Bild zu wachsen
    + 'max-height:min(330px,calc(100vh - 96px));overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}'
    + '.sn-tile .sn-pick{z-index:6}.sn-pad.sn-picking .sn-pick{display:flex}'
    + '.sn-c0 .sn-pick,.sn-c1 .sn-pick{top:100%}.sn-c2 .sn-pick,.sn-c3 .sn-pick{bottom:100%}'
    + '.sn-c0 .sn-pick,.sn-c2 .sn-pick{left:12px}.sn-c1 .sn-pick,.sn-c3 .sn-pick{right:12px}'
    + '.sn-pick .sn-i{width:46px;height:46px;border:0;padding:0;border-radius:10px;background:rgba(255,255,255,.14);cursor:pointer;'
    + 'display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:manipulation}'
    + '.sn-pick .sn-i img{width:100%;height:100%;object-fit:contain}'
    + '.sn-pick .sn-i.sn-paper{background:linear-gradient(180deg,#fff48f,#ffe95c);border-radius:3px 3px 11px 3px;color:#1f2933}'
    + '.sn-pick .sn-i.sn-paper svg{width:20px;height:20px}'
    + '.sn-tools{position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%) rotate(var(--sn-r,0deg));display:none;gap:2px;padding:4px;border-radius:24px;'
    + 'background:rgba(28,28,30,.94);box-shadow:0 6px 16px rgba(0,0,0,.35);flex-wrap:wrap;justify-content:center;width:max-content;max-width:calc(100vw - 16px);z-index:3}'
    + '.sn-active .sn-tools{display:flex}.sn-below .sn-tools{bottom:auto;top:calc(100% + 8px)}'
    + '.sn-tile .sn-tools,.sn-tile .sn-below .sn-tools{top:auto;bottom:10px}'
    + '.sn-b{width:38px;height:38px;border-radius:50%;border:0;padding:0;background:none;color:#fff;font:600 14px/1 inherit;display:flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation}'
    + '.sn-b svg{width:19px;height:19px}.sn-pen{width:28px}.sn-b.sn-on{background:rgba(255,255,255,.24)}.sn-b.sn-arm{background:#d7263d}'
    + '.sn-b i{display:block;width:16px;height:16px;border-radius:50%;border:2px solid rgba(255,255,255,.55)}.sn-b.sn-on i{border-color:#fff}'
    + '.sn-only-draw{display:none}.sn-draw .sn-only-draw{display:flex}'
    // Griffe als helle Knoepfe an den Ecken: auf einem Sticker ohne Papier laegen dunkle Winkel unsichtbar auf der dunklen Visu
    + '.sn-grip,.sn-rot{position:absolute;right:-17px;width:34px;height:34px;display:none;touch-action:none;z-index:2;color:#1f2933}'
    + '.sn-grip{bottom:-17px;cursor:nwse-resize}.sn-rot{top:-17px;cursor:grab}'
    + '.sn-grip::before,.sn-rot::before{content:"";position:absolute;inset:6px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.45)}'
    + '.sn-grip svg,.sn-rot svg{position:absolute;left:10px;top:10px;width:14px;height:14px}'
    + '.sn-overlay .sn-active .sn-grip,.sn-overlay .sn-active .sn-rot{display:block}.sn-overlay .sn-straight .sn-rot{display:none}'
    + '.sn-overlay .sn-sticker.sn-active{outline:2px dashed rgba(255,255,255,.75);outline-offset:3px}'
    + '.sn-pad{position:absolute;display:flex;gap:8px;padding:12px;pointer-events:auto;z-index:2147483001}.sn-tile .sn-pad{position:fixed;z-index:4}'
    + '.sn-c0{left:0;top:0}.sn-c1{right:0;top:0}.sn-c2{left:0;bottom:0}.sn-c3{right:0;bottom:0}'
    + '.sn-p{position:relative;width:42px;height:42px;border:0;padding:0;border-radius:3px 3px 11px 3px;background:#ffe95c;color:#1f2933;display:flex;align-items:center;justify-content:center;'
    + 'box-shadow:0 4px 10px rgba(0,0,0,.3);cursor:pointer;touch-action:manipulation;opacity:.92}.sn-p svg{width:20px;height:20px}'
    + '.sn-p b{position:absolute;right:-5px;top:-5px;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:#1f2933;color:#fff;font:600 11px/18px inherit;text-align:center}'
    + '.sn-tile .sn-p{border-radius:50%;background:var(--accent-color,#00cdab);color:#fff;opacity:1}'
    + '.sn-p b:empty{display:none}.sn-p:active,.sn-b:active{transform:scale(.93)}'
    + '.sn-hint{position:absolute;left:50%;bottom:64px;transform:translateX(-50%);padding:8px 14px;border-radius:12px;background:rgba(28,28,30,.94);color:#fff;font-size:14px;pointer-events:none;white-space:nowrap}'
    + '.sn-none{display:none;width:100%;padding-top:24px;text-align:center;opacity:.6}.sn-tile.sn-empty .sn-none{display:block}';
  h('style', '', d.head).textContent = css;

  function h(tag, cls, parent) { var e = d.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
  // Feste Zeichenketten aus dieser Datei, keine Daten
  function icon(paths) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>'; }
  var ICONS = {
    plus: icon('<path d="M12 5v14M5 12h14"/>'), stack: icon('<path d="M12 4l9 5-9 5-9-5z"/><path d="M3 14l9 5 9-5"/>'),
    pen: icon('<path d="M4 20l1-4L16 5l3 3L8 19z"/>'), undo: icon('<path d="M9 7l-5 5 5 5"/><path d="M4 12h10a5 5 0 010 10h-2"/>'),
    trash: icon('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>'), done: icon('<path d="M5 12l5 5 9-10"/>'),
    rotate: icon('<path d="M20 12a8 8 0 11-2.4-5.7"/><path d="M20 4v5h-5"/>'), resize: icon('<path d="M6 6l12 12M18 11v7h-7M6 13V6h7"/>')
  };
  function button(parent, cls, label, html, onClick) {
    var b = h('button', cls, parent);
    b.type = 'button'; b.title = label;
    b.setAttribute('aria-label', label);
    // html ist immer eine feste Zeichenkette aus dieser Datei (Symbol, "Aa", Farbpunkt), nie Zettelinhalt
    if (html) b.innerHTML = html;
    b.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    b.addEventListener('click', function (ev) { ev.stopPropagation(); onClick(b); });
    return b;
  }

  var root = h('div', 'sn-root ' + (OVERLAY ? 'sn-overlay' : 'sn-tile'), d.body);
  root.setAttribute('data-owner', C.owner);
  var margin = { top: 0, side: 0, bottom: 0 };
  if (!OVERLAY) {
    var q = new URLSearchParams(w.location.search), px = function (name, fallback) { var v = parseInt(q.get(name) || '', 10); return isNaN(v) ? fallback : v; };
    margin = { top: px('margintop', 36), side: px('marginside', 12), bottom: px('marginbottom', 12) };
    root.style.padding = margin.top + 'px ' + margin.side + 'px ' + (margin.bottom + 56) + 'px';
    h('div', 'sn-none', root).textContent = L('No notes');
    deckN = h('div', 'sn-deck-n', root);
  }
  var pad = h('div', 'sn-pad sn-c' + (OVERLAY ? C.corner : 2), root), count = null;
  // Sind Sticker eingerichtet, fragt der Plus-Knopf erst, was es sein soll
  var stickers = Array.isArray(C.stickers) ? C.stickers : [];
  var pick = h('div', 'sn-pick', pad);
  function closePick() { pad.classList.remove('sn-picking'); }
  var thumbs = [];
  button(pad, 'sn-p', L('New note'), ICONS.plus, function () {
    if (!stickers.length) return addNote(0);
    // Die Vorschaubilder erst beim ersten Oeffnen holen: sonst kostet jede Kachel beim Laden gut 40 Abrufe am Hook
    thumbs.forEach(function (t) { if (!t.im.hasAttribute('src')) t.im.setAttribute('src', imgSrc(t.img)); });
    pad.classList.toggle('sn-picking');
  });
  if (stickers.length) {
    button(pick, 'sn-i sn-paper', L('Note'), ICONS.plus, function () { closePick(); addNote(0); });
    stickers.forEach(function (st) {
      var img = st.m || st.e;
      var b = button(pick, 'sn-i', st.n || L('Sticker'), '', function () { closePick(); addNote(img); });
      var im = h('img', '', b);
      im.alt = '';
      thumbs.push({ im: im, img: img });
    });
  }
  if (OVERLAY) {
    var toggle = button(pad, 'sn-p sn-toggle', L('Show or hide notes'), ICONS.stack, function () {
      closePick();
      if (active) deactivate();
      collapsed = !collapsed;
      store('collapsed', collapsed ? '1' : '0');
      fly();
      render();
    });
    count = h('b', '', toggle);
  }

  // ── Zettel zeichnen ──
  function find(id) { for (var i = 0; i < notes.length; i++) if (notes[i].id === id) return notes[i]; return null; }
  function maxZ() { return notes.reduce(function (m, n) { return Math.max(m, n.z || 0); }, 0); }

  function build(id) {
    var el = h('div', 'sn-note', root);
    el.setAttribute('data-id', id);
    el._body = h('div', 'sn-body', el);
    el._text = h('div', 'sn-text', el._body);
    el._img = h('img', 'sn-img', el._body);
    el._img.alt = '';
    el._ink = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
    el._ink.setAttribute('class', 'sn-ink'); el._ink.setAttribute('viewBox', '0 0 1000 1000'); el._ink.setAttribute('preserveAspectRatio', 'none');
    el._body.appendChild(el._ink);

    var tools = h('div', 'sn-tools', el);
    tools.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    el._type = button(tools, 'sn-b', L('Type'), 'Aa', function () { setMode('text'); });
    el._drawB = button(tools, 'sn-b', L('Write by hand'), ICONS.pen, function () { setMode('draw'); });
    el._pens = PENS.map(function (color, i) {
      var b = button(tools, 'sn-b sn-pen sn-only-draw', L('Pen color'), '<i></i>', function () { pen = i; render(); });
      b.firstChild.style.background = color;
      return b;
    });
    button(tools, 'sn-b sn-only-draw', L('Undo last stroke'), ICONS.undo, function () {
      var n = find(id);
      if (n && n.strokes.length) { n.strokes.pop(); touch(n, 'content'); render(); }
    });
    el._colorB = button(tools, 'sn-b', L('Note color'), '<i></i>', function () {
      var n = find(id);
      if (!n) return;
      n.color = COLOR_KEYS[(COLOR_KEYS.indexOf(n.color) + 1) % COLOR_KEYS.length];
      lastColor = n.color;
      store('color', lastColor);
      touch(n, 'content');
      render();
    });
    button(tools, 'sn-b', L('Tear off'), ICONS.trash, function (b) {
      // Zweimal tippen: ein Zettel mit Handschrift lässt sich nicht zurückholen
      if (b.classList.contains('sn-arm')) return removeNote(id);
      b.classList.add('sn-arm');
      b.title = L('Tear off?');
      w.setTimeout(function () { b.classList.remove('sn-arm'); b.title = L('Tear off'); }, 3000);
    });
    button(tools, 'sn-b', L('Done'), ICONS.done, deactivate);

    // Feste Zeichenketten aus ICONS, nie Zettelinhalt
    var grip = h('div', 'sn-grip', el), turn = h('div', 'sn-rot', el);
    grip.innerHTML = ICONS.resize; grip.title = L('Resize');
    turn.innerHTML = ICONS.rotate; turn.title = L('Rotate');
    grip.addEventListener('pointerdown', function (ev) { startResize(ev, el, id); });
    turn.addEventListener('pointerdown', function (ev) { startRotate(ev, el, id); });
    el._body.addEventListener('pointerdown', function (ev) {
      if (ev.button) return;
      if (active === id && mode === 'text') return; // das Textfeld bedient sich selbst
      ev.preventDefault();
      ev.stopPropagation();
      if (active === id && mode === 'draw') startStroke(ev, el, id); else startDrag(ev, el, id);
    });
    return el;
  }

  function geometry(n) {
    var W = w.innerWidth, H = w.innerHeight, m = Math.min(W, H);
    var pw = Math.min(W - 8, Math.max(MIN_PX, n.w * m)), ph = Math.min(H - 8, Math.max(MIN_PX, n.h * m));
    return { W: W, H: H, m: m, pw: pw, ph: ph, left: clamp(n.x * W - pw / 2, 4, W - pw - 4), top: clamp(n.y * H - ph / 2, 4, H - ph - 4) };
  }

  /** Auf der schmalen Kachel liegen die Zettel als Kartenstoss; breiter bleibt es beim Raster. */
  function deckFits() {
    return !OVERLAY && notes.length > 0 && (w.innerWidth - margin.side * 2) < DECK_W;
  }

  /** Geblaettert wird erst ab zwei Zetteln: bei einem gaebe es nichts zu blaettern, ein Tipp schlaegt ihn auf. */
  function leafs() { return deck && notes.length > 1; }

  /** Platz des Stosses: der vorderste Zettel mittig, der Versatz der hinteren ist schon eingerechnet. */
  function deckBox() {
    var span = DECK_BACK * DECK_PEEK;
    var cw = w.innerWidth - margin.side * 2, ch = w.innerHeight - margin.top - margin.bottom - 56;
    var size = clamp(Math.min(cw, ch) - span - 12, MIN_PX, DECK_MAX);
    return { size: size, left: margin.side + span + (cw - span - size) / 2, top: margin.top + span + (ch - span - size) / 2 };
  }

  /** Der aufgeschlagene Zettel in der Kachel: mittig, so gross wie moeglich, Seitenverhaeltnis wie klein (quadratisch). */
  function openBox() {
    var cw = w.innerWidth - margin.side * 2, ch = w.innerHeight - margin.top - margin.bottom;
    var size = Math.max(MIN_PX, Math.min(cw, ch));
    return { size: size, left: margin.side + (cw - size) / 2, top: margin.top + (ch - size) / 2 };
  }

  /** Reihenfolge im Stoss: der zuletzt angefasste Zettel zuerst. */
  function deckOrder() {
    return notes.slice().sort(function (a, b) { return (b.z || 0) - (a.z || 0); });
  }

  /** Tippen im Stoss: der vorderste wandert nach hinten, ein Zettel weiter hinten kommt nach vorn. */
  function leaf(id) {
    var order = deckOrder(), at = -1;
    order.forEach(function (n, i) { if (n.id === id) at = i; });
    if (at < 0 || !order.length) return;
    deckIndex = at === deckIndex ? (deckIndex + 1) % order.length : at;
    fly();
    render();
  }

  /** Für einen Moment gleiten die Zettel an ihren neuen Platz (Stapel oder Brett), statt zu springen. */
  var flyTimer = 0;
  function fly() {
    root.classList.add('sn-fly');
    w.clearTimeout(flyTimer);
    flyTimer = w.setTimeout(function () { root.classList.remove('sn-fly'); }, 900);
  }

  function paint(el, n, rank, depth) {
    var isActive = active === n.id, pair = COLORS[n.color] || COLORS.yellow, sticker = !!n.img;
    el.style.background = sticker ? 'none' : 'linear-gradient(180deg,' + pair[0] + ',' + pair[1] + ')';
    el.classList.toggle('sn-sticker', sticker);
    // Am Sticker gibt es nichts zu tippen, zu zeichnen und keine Zettelfarbe
    [el._type, el._drawB, el._colorB].concat(el._pens).forEach(function (b) { b.style.display = sticker ? 'none' : ''; });
    el._img.style.display = sticker ? '' : 'none';
    if (sticker) {
      var src = imgSrc(n.img);
      if (el._img.getAttribute('src') !== src) el._img.setAttribute('src', src);
    } else if (el._img.hasAttribute('src')) {
      el._img.removeAttribute('src');
    }
    el.classList.toggle('sn-active', isActive);
    el.classList.toggle('sn-draw', isActive && mode === 'draw');
    el._type.classList.toggle('sn-on', isActive && mode === 'text');
    el._drawB.classList.toggle('sn-on', isActive && mode === 'draw');
    el._pens.forEach(function (b, i) { b.classList.toggle('sn-on', i === pen); });
    el._colorB.firstChild.style.background = COLORS[COLOR_KEYS[(COLOR_KEYS.indexOf(n.color) + 1) % COLOR_KEYS.length]][1];
    if (el._text.textContent !== n.text) el._text.textContent = n.text;
    paintInk(el, n);
    if (OVERLAY && collapsed) {
      // Stapel: jeder Zettel klein auf dem Stapel-Knopf, leicht verdreht und versetzt
      var b = toggle.getBoundingClientRect();
      el.style.left = b.left + ((rank * 3) % 5) - 2 + 'px'; el.style.top = b.top + ((rank * 7) % 5) - 2 + 'px';
      el.style.width = b.width + 'px'; el.style.height = b.height + 'px';
      el.style.zIndex = String(rank + 1);
      el.style.transform = 'rotate(' + (((rank * 37) % 15) - 7) + 'deg)';
      el.style.setProperty('--sn-d', Math.min(rank, 12) * 25 + 'ms');
      el.classList.remove('sn-below');
    } else if (OVERLAY) {
      var g = geometry(n);
      el.style.setProperty('--sn-d', Math.min(rank, 12) * 25 + 'ms');
      el.style.left = g.left + 'px'; el.style.top = g.top + 'px';
      el.style.width = g.pw + 'px'; el.style.height = g.ph + 'px';
      el.style.zIndex = String(rank + 1);
      // Beim Tippen und Schreiben gerade: so stimmen Zeiger und Linien überein. Die Werkzeugleiste dreht sich zurück.
      var tilt = tiltOf(n);
      el.style.transform = tilt ? 'rotate(' + tilt + 'deg)' : '';
      el.style.setProperty('--sn-r', -tilt + 'deg');
      el.classList.toggle('sn-straight', isActive && !!mode);
      el.classList.toggle('sn-below', g.top < 60);
    } else if (depth >= 0 && !isActive) {
      // Kartenstoss: der vorderste Zettel ganz sichtbar, die uebrigen versetzt und leicht verdreht dahinter
      var box = deckBox(), off = Math.min(depth, DECK_BACK) * DECK_PEEK;
      el.style.order = '';
      el.style.left = (box.left - off) + 'px';
      el.style.top = (box.top - off) + 'px';
      el.style.right = el.style.bottom = '';
      el.style.width = el.style.height = box.size + 'px';
      el.style.zIndex = String(notes.length - depth);
      el.style.transform = 'rotate(' + (depth ? ((depth * 37) % 17) - 8 : tileTilt(n)) + 'deg)';
      el.style.setProperty('--sn-d', Math.min(depth, 6) * 20 + 'ms');
      el.classList.remove('sn-below');
    } else if (isActive) {
      // Aufgeschlagen so gross wie moeglich, aber quadratisch wie in der kleinen Ansicht:
      // die Handschrift liegt im Zettel (viewBox 0 0 1000 1000, preserveAspectRatio none) und
      // wuerde in einem gezogenen Rechteck verzerrt gegenueber dem, was die Kachel sonst zeigt.
      var box = openBox();
      el.style.order = '';
      el.style.transform = '';
      el.style.zIndex = '';
      el.style.left = box.left + 'px';
      el.style.top = box.top + 'px';
      el.style.right = el.style.bottom = '';
      el.style.width = el.style.height = box.size + 'px';
    } else {
      // Raster. Was Stoss oder aufgeschlagener Zettel gesetzt haben, faellt hier weg.
      el.style.order = String(-rank);
      el.style.transform = 'rotate(' + tileTilt(n) + 'deg)';
      el.style.width = el.style.height = '';
      el.style.zIndex = '';
      el.style.left = el.style.right = el.style.top = el.style.bottom = '';
    }
  }

  function paintInk(el, n) {
    var key = n.strokes.length + ':' + n.strokes.reduce(function (sum, s) { return sum + s.p.length; }, 0) + ':' + n.strokes.map(function (s) { return s.c; }).join('');
    if (el._inkKey === key) return;
    el._inkKey = key;
    while (el._ink.firstChild) el._ink.removeChild(el._ink.firstChild);
    n.strokes.forEach(function (s) {
      var p = s.p, path = 'M' + (+p[0]) + ' ' + (+p[1]);
      // Ein einzelner Punkt wird ein Tupfer
      if (p.length === 2) path += 'l0.1 0';
      for (var i = 2; i + 1 < p.length; i += 2) path += 'L' + (+p[i]) + ' ' + (+p[i + 1]);
      var node = d.createElementNS('http://www.w3.org/2000/svg', 'path');
      node.setAttribute('d', path);
      node.setAttribute('stroke', PENS[s.c] || PENS[0]);
      el._ink.appendChild(node);
    });
  }

  function render() {
    var seen = {}, depths = {};
    deck = deckFits();
    if (deck) {
      var order = deckOrder();
      deckIndex = ((deckIndex % order.length) + order.length) % order.length;
      order.forEach(function (n, i) { depths[n.id] = (i - deckIndex + order.length) % order.length; });
    }
    notes.slice().sort(function (a, b) { return (a.z || 0) - (b.z || 0); }).forEach(function (n, rank) {
      seen[n.id] = true;
      paint(els[n.id] || (els[n.id] = build(n.id)), n, rank, deck ? depths[n.id] : -1);
    });
    Object.keys(els).forEach(function (id) {
      if (seen[id]) return;
      els[id].remove();
      delete els[id];
      if (active === id) { active = null; mode = ''; }
    });
    root.classList.toggle('sn-collapsed', collapsed);
    root.classList.toggle('sn-pile', collapsed && notes.length > 0);
    root.classList.toggle('sn-empty', !notes.length);
    root.classList.toggle('sn-deck', deck);
    root.classList.toggle('sn-open', !OVERLAY && !!active);
    if (count) count.textContent = notes.length ? String(notes.length) : '';
    if (deckN) {
      var show = deck && !active && notes.length > 1;
      deckN.textContent = show ? (deckIndex + 1) + ' / ' + notes.length : '';
      if (show) { var b = deckBox(); deckN.style.top = (b.top + b.size + 8) + 'px'; }
    }
  }

  // ── Bedienen ──
  function follow(target, ev, onMove, onEnd) {
    try { target.setPointerCapture(ev.pointerId); } catch (e) { /* ohne Bindung */ }
    var id = ev.pointerId;
    function move(e) { if (e.pointerId === id) onMove(e); }
    function end(e) {
      if (e.pointerId !== id) return;
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      gesture = null;
      onEnd(e);
    }
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  }

  // Ziehen und Größe ändern fassen nur den einen Zettel an, einmal je Bild: beim Ziehen allein seine transform
  // (läuft ohne neues Layout), nicht das ganze Brett. Sonst ruckelt es über der Flutter-Fläche der Visu.
  function startDrag(ev, el, id) {
    var n = find(id), g = geometry(n), sx = ev.clientX, sy = ev.clientY, moved = false, frame = 0;
    var left = g.left, top = g.top, rot = tiltOf(n);
    // Im Stoss blaettert ein Tipp weiter; aufgeschlagen wird mit langem Druck, sonst waere kein Platz fuer beides
    var hold = 0, held = false;
    if (leafs() && active !== id) hold = w.setTimeout(function () { held = true; hold = 0; activate(id); }, 450);
    gesture = id;
    follow(el._body, ev, function (e) {
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (hold && Math.abs(dx) + Math.abs(dy) > 10) { w.clearTimeout(hold); hold = 0; }
      if (!OVERLAY || (!moved && Math.abs(dx) + Math.abs(dy) < 7)) return;
      if (!moved) { moved = true; el.style.willChange = 'transform'; }
      left = clamp(g.left + dx, 4, g.W - g.pw - 4);
      top = clamp(g.top + dy, 4, g.H - g.ph - 4);
      if (frame) return;
      frame = w.requestAnimationFrame(function () {
        frame = 0;
        el.style.transform = 'translate3d(' + (left - g.left) + 'px,' + (top - g.top) + 'px,0) rotate(' + rot + 'deg)';
      });
    }, function () {
      w.cancelAnimationFrame(frame);
      if (hold) { w.clearTimeout(hold); hold = 0; }
      el.style.willChange = '';
      if (held) return; // der lange Druck hat den Zettel schon aufgeschlagen
      if (!moved) {
        if (leafs() && active !== id) return leaf(id);
        if (active !== id) activate(id);
        return;
      }
      n.x = clamp((left + g.pw / 2) / g.W, 0, 1);
      n.y = clamp((top + g.ph / 2) / g.H, 0, 1);
      touch(n, 'place');
      render();
    });
  }

  function startResize(ev, el, id) {
    if (ev.button) return;
    ev.preventDefault();
    ev.stopPropagation();
    var n = find(id), g = geometry(n), sx = ev.clientX, sy = ev.clientY, frame = 0;
    // Das Seitenverhaeltnis bleibt: ein Faktor fuer beide Seiten, gemessen entlang der Diagonale des gedrehten Zettels
    var a = tiltOf(n) * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    var lo = Math.max(MIN_PX, 0.08 * g.m) / Math.min(g.pw, g.ph);
    var hi = Math.min(Math.min(0.9 * g.m, g.W - 8) / g.pw, Math.min(0.9 * g.m, g.H - 8) / g.ph);
    var cx = g.left + g.pw / 2, cy = g.top + g.ph / 2, nx = cx, ny = cy, s = 1;
    gesture = id;
    follow(ev.currentTarget, ev, function (e) {
      var dx = e.clientX - sx, dy = e.clientY - sy;
      var lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos; // Zug in den Achsen des Zettels
      s = clamp(1 + (lx * g.pw + ly * g.ph) / (g.pw * g.pw + g.ph * g.ph), Math.min(lo, 1), Math.max(hi, 1));
      // Die obere linke Ecke bleibt stehen, auch am gedrehten Zettel
      var ex = (s - 1) * g.pw / 2, ey = (s - 1) * g.ph / 2;
      nx = cx + ex * cos - ey * sin;
      ny = cy + ex * sin + ey * cos;
      if (frame) return;
      frame = w.requestAnimationFrame(function () {
        frame = 0;
        el.style.width = g.pw * s + 'px';
        el.style.height = g.ph * s + 'px';
        el.style.left = nx - g.pw * s / 2 + 'px';
        el.style.top = ny - g.ph * s / 2 + 'px';
      });
    }, function () {
      w.cancelAnimationFrame(frame);
      n.w = clamp(g.pw * s / g.m, 0.08, 0.9);
      n.h = clamp(g.ph * s / g.m, 0.08, 0.9);
      n.x = clamp(nx / g.W, 0, 1);
      n.y = clamp(ny / g.H, 0, 1);
      touch(n, 'place');
      render();
    });
  }

  /** Drehung, wie der Zettel gerade zu sehen ist: beim Tippen und Schreiben liegt er gerade. */
  function tiltOf(n) { return active === n.id && mode ? 0 : (n.rot || 0); }

  function startRotate(ev, el, id) {
    if (ev.button) return;
    ev.preventDefault();
    ev.stopPropagation();
    var n = find(id), r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    var a0 = Math.atan2(ev.clientY - cy, ev.clientX - cx), rot0 = n.rot || 0, rot = rot0, frame = 0;
    gesture = id;
    follow(ev.currentTarget, ev, function (e) {
      rot = rot0 + (Math.atan2(e.clientY - cy, e.clientX - cx) - a0) * 180 / Math.PI;
      rot = ((rot % 360) + 540) % 360 - 180;
      // Rastet bei gerade und bei Vierteldrehungen ein
      var snap = Math.round(rot / 90) * 90;
      if (Math.abs(rot - snap) < 4) rot = snap;
      if (frame) return;
      frame = w.requestAnimationFrame(function () {
        frame = 0;
        el.style.transform = 'rotate(' + rot + 'deg)';
        el.style.setProperty('--sn-r', -rot + 'deg');
      });
    }, function () {
      w.cancelAnimationFrame(frame);
      n.rot = Math.round(rot * 10) / 10;
      touch(n, 'place');
      render();
    });
  }

  function startStroke(ev, el, id) {
    var n = find(id);
    if (!n || n.strokes.length >= MAX_STROKES) return;
    var rect = el._body.getBoundingClientRect();
    var point = function (e) {
      return [Math.round(clamp((e.clientX - rect.left) / rect.width, 0, 1) * 1000), Math.round(clamp((e.clientY - rect.top) / rect.height, 0, 1) * 1000)];
    };
    var first = point(ev), stroke = { c: pen, p: first.slice() };
    n.strokes.push(stroke);
    gesture = id;
    paintInk(el, n);
    // Beim Schreiben wächst nur die eine Linie, die anderen bleiben unberührt
    var line = el._ink.lastChild, path = line.getAttribute('d');
    follow(el._body, ev, function (e) {
      var p = point(e), len = stroke.p.length;
      if (len >= MAX_POINTS || Math.abs(p[0] - stroke.p[len - 2]) + Math.abs(p[1] - stroke.p[len - 1]) < 5) return;
      stroke.p.push(p[0], p[1]);
      line.setAttribute('d', path += 'L' + p[0] + ' ' + p[1]);
    }, function () { el._inkKey = ''; touch(n, 'content'); render(); });
  }

  function activate(id) {
    if (active && active !== id) deactivate();
    var n = find(id);
    if (!n) return;
    active = id;
    mode = '';
    if ((n.z || 0) < maxZ()) { n.z = maxZ() + 1; touch(n, 'place'); }
    render();
  }

  function closeEditor() {
    var el = els[active];
    if (!el || !el._ta) return;
    el._ta.remove(); el._ta = null; el._text.style.display = '';
  }

  function setMode(next) {
    var el = els[active], n = find(active);
    if (!el || !n) return;
    closeEditor();
    mode = mode === next ? '' : next;
    if (mode === 'text') {
      var ta = el._ta = h('textarea', 'sn-edit', el._body);
      ta.maxLength = 600;
      ta.value = n.text;
      el._text.style.display = 'none';
      ta.addEventListener('input', function () {
        var current = find(active);
        if (current) { current.text = ta.value; touch(current, 'content'); }
      });
      ta.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
      w.setTimeout(function () { ta.focus(); }, 0);
    }
    render();
  }

  function deactivate() {
    var id = active, n = find(id);
    if (!id) return;
    closeEditor();
    active = null;
    mode = '';
    // Ein leerer Zettel bleibt nicht kleben
    // Ein Sticker traegt weder Text noch Striche und bleibt trotzdem liegen
    if (n && !(n.img || 0) && !n.text.trim() && !n.strokes.length) removeNote(id); else render();
  }

  function addNote(img) {
    if (notes.length >= C.max) return hint(L('The board is full'));
    if (active) deactivate();
    if (collapsed) fly();
    collapsed = false;
    store('collapsed', '0');
    var r = Math.random, bytes = new Uint8Array(4), id = '';
    w.crypto.getRandomValues(bytes);
    for (var i = 0; i < 4; i++) id += ('0' + bytes[i].toString(16)).slice(-2);
    notes.push({ id: id, text: '', color: lastColor, x: 0.5 + (r() - 0.5) * 0.2, y: 0.45 + (r() - 0.5) * 0.2, w: 0.26, h: 0.26,
      rot: Math.round((r() * 6 - 3) * 10) / 10, z: maxZ() + 1, strokes: [], img: img || 0 });
    deckIndex = 0; // hoechstes z: im Stoss liegt der neue Zettel vorn
    if (img) { touch(find(id), 'all'); } // ein Sticker ist sofort fertig und wuerde sonst nie gespeichert
    activate(id);
  }

  function removeNote(id) {
    notes = notes.filter(function (n) { return n.id !== id; });
    w.clearTimeout(timers[id]); delete dirty[id]; delete parts[id];
    if (active === id) { active = null; mode = ''; }
    render();
    post({ op: 'del', id: id }).then(apply, function () { /* der nächste Abgleich holt es nach */ });
  }

  function hint(text) {
    var el = h('div', 'sn-hint', root);
    el.textContent = text;
    w.setTimeout(function () { el.remove(); }, 2500);
  }

  // Tipp neben den aktiven Zettel: fertig
  w.addEventListener('pointerdown', function (ev) {
    if (active && els[active] && !els[active].contains(ev.target)) deactivate();
    if (!pad.contains(ev.target)) closePick();
  }, true);
  // Auch die Kachel: ihre Breite entscheidet zwischen Raster und Stoss
  w.addEventListener('resize', render);

  // ── Abgleich mit dem Modul ──
  function post(body) {
    return w.fetch(C.hook + '&k=save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  // part: was sich geändert hat, Platz ('place') oder Inhalt ('content'); nur das wird gespeichert und gegen das Modul gehalten
  function touch(n, part) {
    dirty[n.id] = (dirty[n.id] || 0) + 1;
    parts[n.id] = parts[n.id] && parts[n.id] !== part ? 'all' : part;
    w.clearTimeout(timers[n.id]);
    timers[n.id] = w.setTimeout(function () { save(n.id); }, 500);
  }

  function save(id) {
    var n = find(id), mark = dirty[id];
    if (!n) return;
    post({ op: 'put', part: parts[id], note: { id: n.id, text: n.text, color: n.color, x: n.x, y: n.y, w: n.w, h: n.h, rot: n.rot, z: n.z, strokes: n.strokes, img: n.img || 0 } }).then(function (state) {
      if (dirty[id] === mark) { delete dirty[id]; delete parts[id]; }
      if (state && state.error) hint(state.error);
      apply(state);
    }, function () {
      timers[id] = w.setTimeout(function () { save(id); }, 3000);
    });
  }

  /** Stand des Moduls übernehmen; was hier gerade bearbeitet wird oder noch nicht gespeichert ist, bleibt. */
  function apply(state) {
    if (!state || typeof state.seq !== 'number' || state.seq < seq || !Array.isArray(state.notes)) return;
    seq = state.seq;
    var mine = {}; notes.forEach(function (n) { mine[n.id] = n; });
    var next = state.notes.map(function (n) {
      var m = mine[n.id], p = parts[n.id];
      var content = p === 'content' || p === 'all' || (active === n.id && mode), place = p === 'place' || p === 'all' || gesture === n.id;
      if (!m || (!content && !place)) return n;
      // Den Teil, den hier niemand anfasst, bestimmt das Modul: so wandert ein Zettel mit, während die Kachel ihn beschreibt
      (content ? [] : ['text', 'color', 'strokes', 'img']).concat(place ? [] : ['x', 'y', 'w', 'h', 'rot', 'z']).forEach(function (k) { m[k] = n[k]; });
      return m;
    });
    notes.forEach(function (n) {
      if ((dirty[n.id] || active === n.id) && !next.some(function (m) { return m.id === n.id; })) next.push(n);
    });
    notes = next;
    // Mitten in einer Geste nicht neu zeichnen: das setzte die transform des gezogenen Zettels zurück; das Ende der Geste zeichnet
    if (!gesture) render();
  }

  if (OVERLAY) {
    var poll = function () {
      if (d.hidden) return;
      w.fetch(C.hook + '&k=poll&since=' + seq, { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; }).then(apply, function () { /* nächster Versuch */ });
    };
    w.setInterval(poll, C.pollMs);
    // Kanal der Visu-Erweiterung: Das Modul meldet eine Änderung, das Overlay fragt sofort statt im Takt.
    // Die Laufzeit kommt über die Warteliste; ohne sie (Overlay von der Kachel geladen) bleibt es beim Takt.
    (w.visuExtReady = w.visuExtReady || []).push(function (ext) { ext.on(C.instance, poll); });
  } else {
    // Die Kachel bekommt Änderungen vom Modul geschickt
    w.handleMessage = function (data) {
      var msg;
      try { msg = typeof data === 'string' ? JSON.parse(data) : data; } catch (e) { return; }
      if (msg && msg.type === 'reload') w.location.reload();
      if (msg && msg.type === 'notes') apply(msg);
    };
    floatFromTile();
  }

  /**
   * Ohne die Browser-Erweiterung hängt die Kachel das Overlay selbst ins Fenster der Visu: Kachel-iframes haben dort
   * denselben Ursprung und kein sandbox. Wirkt erst, wenn die Kachel einmal geladen wurde. In der App und beim direkten
   * Aufruf gibt es kein erreichbares Hauptfenster; dort bleibt es beim Brett. Lädt die Erweiterung dasselbe Skript,
   * gewinnt das erste (Sperre über __stickyNotes).
   */
  function floatFromTile() {
    if (!C.float || !C.hook) return;
    try {
      var host = w.top, hd = host !== w ? host.document : null;
      if (!hd || (host.__stickyNotes && host.__stickyNotes[C.owner]) || hd.querySelector('script[data-sticky="' + C.owner + '"]')) return;
      var s = hd.createElement('script');
      s.setAttribute('data-sticky', C.owner);
      s.src = C.hook + '&k=agent.js';
      (hd.head || hd.documentElement).appendChild(s);
    } catch (e) { /* Hauptfenster nicht erreichbar */ }
  }

  api.apply = apply; api.notes = function () { return notes; };
  apply(C.state);
  render();
})();
