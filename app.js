// The page: draws the panel, takes touches, mouse and keys, and brings the files.
// The sound comes from worklet.js, on the browser's audio thread; Face.cpp, in a second
// copy of the module here, says what to show. How the parts fit: web/README.md.
import { start } from './wasm.js?v=2244918499';
import { schemes, css, mix, hex, ink, readable, drawBoard } from './look.js?v=2244918499';

const $ = (id) => document.getElementById(id);
const el = (tag, name, parent) => { const e = document.createElement(tag); if (name) e.className = name; if (parent) parent.append(e); return e; };
const keep = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } } };

// The display and the lights keep their own colours.
const BACK = '#23262b', EDGE = '#4a4f58', TEXT = '#e6e8eb', DIM = '#9aa1ab', LED = '#ff5a4d', WAVE = '#dcc59a', NEXT = '#2e8cff', HEAD = '#ff261c';
const LIGHT = { page: hex(0x5cb8ff), fn: hex(0xffb13d), hold: hex(0x5fdc8c), led: hex(0xff5a4d) };
const PAGES = [EDGE, '#5fe07a', LED, '#ffe05a', '#6f9bff', '#55e0e8', '#ff7ae6', '#f4f5f7'];        // bits: green, red, blue

// Index = panel::Button.
const BUTTONS = [['1', '1'], ['HOLD', 'C or option'], ['REC', 'V'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['PAGE', 'Z'], ['DOWN', 'down arrow'], ['UP', 'up arrow'], ['FN', 'X']];
const HOLD = 1, REC = 2, PAGE = 8, DOWN = 9, UP = 10, FN = 11, BIG = [0, 3, 4, 5, 6, 7];
const KEYS = { Digit1: 0, Digit2: 3, Digit3: 4, Digit4: 5, Digit5: 6, Digit6: 7, KeyC: HOLD, Slash: HOLD, Enter: HOLD, AltLeft: HOLD, AltRight: HOLD, KeyV: REC, KeyZ: PAGE, KeyX: FN, ArrowDown: DOWN, ArrowUp: UP };
const bit = (b) => 1 << b;
const SHORTEST_PRESS_MS = 40;                // longer than the debounce

let toast, toastAt;
function say(text, ms = 5000) {
  toast ||= $('toast');
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastAt);
  toastAt = setTimeout(() => { toast.hidden = true; }, ms);
}

// ---- the sound ----

let context = null, node = null, news = null;       // news: the latest view from the audio thread
const send = (d) => { if (node) node.port.postMessage(d); };

// ---- files ----

// The sound sets: {name, dir, samples: {name: size}, files: {preset: base64}} from card.json,
// and here `mine`: name -> {bytes} | {from} | {}: what was changed here, also in the database.
let sets = [], card = null;                  // card: the set in use
const keyOf = (set, name) => set.dir + '/' + name;
const loading = new Map();                   // key on the server -> {part, promise}
const cache = new Map();                     // key on the server -> bytes, the latest last
const CACHE_BYTES = 24e6;
let database = null;

const openDatabase = () => new Promise((done) => {
  try {
    const r = indexedDB.open('macrogranny', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => done(r.result);
    r.onerror = r.onblocked = () => done(null);
  } catch { done(null); }
});
const kept = () => new Promise((done) => {
  if (!database) { done(); return; }
  const r = database.transaction('files').objectStore('files').openCursor();
  r.onsuccess = () => { 
    const c = r.result;
    if (!c) { done(); return; }
    // Without a folder: from before there was more than one set.
    const at = c.key.lastIndexOf('/'), name = c.key.slice(at + 1), set = sets.find((s) => s.dir === (at < 0 ? 'microgranny-2.5' : c.key.slice(0, at)));
    if (set && (at >= 0 || !set.mine.has(name))) set.mine.set(name, c.value);
    c.continue();
  };
  r.onerror = () => done();
});
let full = false, persisted = false;
function keepFile(set, name, value) {
  set.mine.set(name, value);
  if (!database) return;
  if (value.bytes && !persisted) { persisted = true; navigator.storage?.persist?.().catch(() => {}); }
  const t = database.transaction('files', 'readwrite');
  t.objectStore('files').put(value, keyOf(set, name));
  t.onabort = t.onerror = () => { if (!full) say('The browser has no room left: new recordings and presets are lost when you close this page.', 9000); full = true; };
}

// From the server, with news of how far it is. Tries again by itself.
function bring(set, name) {
  const key = keyOf(set, name);
  if (cache.has(key)) { const b = cache.get(key); cache.delete(key); cache.set(key, b); return Promise.resolve(b); }
  if (loading.has(key)) return loading.get(key).promise;
  const job = { part: 0 };
  const once = async () => {
    const r = await fetch('card/' + key);
    if (!r.ok) throw new Error(name + ': ' + r.status);
    const size = set.samples[name] || 0;
    if (!r.body || !size) return new Uint8Array(await r.arrayBuffer());
    const all = new Uint8Array(size), from = r.body.getReader();
    let at = 0;
    for (;;) {
      const { done, value } = await from.read();
      if (done) break;
      if (at + value.length > size) throw new Error(name + ' has another size');
      all.set(value, at);
      at += value.length;
      job.part = at / size;
    }
    if (at !== size) throw new Error(name + ' is not complete');
    return all;
  };
  job.promise = (async () => {
    for (let wait = 1000; ; wait = Math.min(wait * 2, 15000)) {
      try {
        const b = await once();
        cache.set(key, b);
        let total = 0;
        for (const x of cache.values()) total += x.length;
        for (const [n, x] of cache) { if (total <= CACHE_BYTES || n === key) break; cache.delete(n); total -= x.length; }
        return b;
      } catch (e) {
        console.warn(e);
        job.part = 0;
        if (wait > 1000) say('Cannot load a sample. Is this device online?');
        await new Promise((next) => setTimeout(next, wait));
      }
    }
  })();
  job.promise.finally(() => loading.delete(key));
  loading.set(key, job);
  return job.promise;
}

// ---- what to show ----

let face = null, viewAt = 0, shown = null, waveName = '', waveOf = null, whole = false;

// Keeps the outline that of the selected sound's sample.
function followSample(two) {
  const name = two + '.WAV', own = card.mine.get(name);
  const server = own ? own.from : card.samples[name] !== undefined ? name : undefined;      // its name there
  const bytes = own && own.bytes ? new Uint8Array(own.bytes) : server && cache.get(keyOf(card, server));
  const source = own && own.bytes ? own : (bytes ? 'have ' : 'wait for ') + keyOf(card, server || '');  // a new recording is another object
  if (waveName === two && (waveOf === source || waveOf === 'have ' + keyOf(card, server || ''))) return;
  if (!bytes && server) bring(card, server);
  waveName = two;
  waveOf = source;
  const n = bytes ? bytes.length : 0, to = face.x.face_file(n);
  if (n) face.bytes(to, n).set(bytes);
  face.x.face_wave(two.charCodeAt(0), two.charCodeAt(1));
}
function progressOf(two) {
  const own = card.mine.get(two + '.WAV'), job = loading.get(keyOf(card, own ? own.from : two + '.WAV'));
  return job ? job.part : -1;
}

// ---- buttons ----

const presses = new Map();                   // finger, mouse or key -> buttons it holds down
let latched = 0, sent = -1;
const down = () => { let m = latched; for (const p of presses.values()) m |= p.mask; return m; };
function sendButtons() { const m = down(); if (m !== sent) { sent = m; send({ buttons: m }); } }

// `alt`: right-click or Shift-click, the second hand a mouse lacks. On a big button it
// holds the sound or lets go of it; any other stays down for one chord, HOLD until it is
// clicked again or REC is.
function press(who, b, alt) {
  if (alt && !BIG.includes(b)) { latched ^= bit(b); sendButtons(); return; }
  latched &= ~bit(b);
  const chord = down() & (bit(PAGE) | bit(FN)) || (shown && shown.record);
  presses.set(who, { mask: bit(b) | (alt && !chord ? bit(HOLD) : 0), button: b, at: performance.now() });
  sendButtons();
}
function release(who) {
  const p = presses.get(who);
  if (!p) return;
  const wait = Math.max(0, SHORTEST_PRESS_MS - (performance.now() - p.at));
  const go = () => { if (presses.get(who) === p) { presses.delete(who); sendButtons(); } };
  if (wait) setTimeout(go, wait); else go();
  // Then the latched ones, as fingers would after a chord.
  const stays = p.button === REC ? 0 : bit(HOLD);
  if (latched & ~stays) setTimeout(() => { if (![...presses.values()].some((q) => q !== p)) { latched &= stays; sendButtons(); } }, wait + SHORTEST_PRESS_MS);
}
function releaseAll() { presses.clear(); sendButtons(); }

const buttonViews = [];
function makeButton(b, parent, big) {
  const e = el('div', big ? 'key big' : 'key', parent);
  e.setAttribute('role', 'button');
  e.setAttribute('aria-label', BUTTONS[b][0]);
  e.style.setProperty('--place', BUTTONS[b][0].toLowerCase());
  const v = { e, led: b === UP || b === DOWN ? null : el('span', 'led', e), label: el('span', 'label', e), hint: el('span', 'hint', e), was: '' };
  v.label.textContent = BUTTONS[b][0];
  e.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    wake();
    try { e.setPointerCapture(ev.pointerId); } catch { /* already up */ }
    press('p' + ev.pointerId, b, ev.pointerType === 'mouse' && (ev.button === 2 || ev.shiftKey || ev.ctrlKey));
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) e.addEventListener(t, (ev) => release('p' + ev.pointerId));
  buttonViews[b] = v;
}

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey) { releaseAll(); return; }              // a Mac does not say when a key goes up then
  const b = KEYS[e.code];
  if (b === undefined || !node || sheetOpen() || e.target.closest?.('button,select')) return;
  e.preventDefault();
  if (!e.repeat && !presses.has(e.code)) { wake(); press(e.code, b, false); }
});
addEventListener('keyup', (e) => { if (presses.has(e.code)) { e.preventDefault(); release(e.code); } });
addEventListener('blur', releaseAll);

// ---- knobs and faders ----

let dots = 1;
function fit(canvas) {                       // to its place, at the screen's own resolution
  const w = canvas.clientWidth, h = canvas.clientHeight, x = Math.round(w * dots), y = Math.round(h * dots);
  if (canvas.width !== x || canvas.height !== y) { canvas.width = x; canvas.height = y; }
  const g = canvas.getContext('2d');
  g.setTransform(dots, 0, 0, dots, 0, 0);
  g.clearRect(0, 0, w, h);
  return [g, w, h];
}
let look = schemes[0];

const knobViews = [];
function makeKnob(k) {
  const e = el('div', 'knob', $('knobs')), v = { e, canvas: el('canvas', '', el('div', 'dial', e)), was: '' }, words = el('div', 'words', e);
  v.name = el('div', 'name', words);
  v.value = el('div', 'value', words);
  let y = 0;
  e.addEventListener('pointerdown', (ev) => {
    if (v.finger !== undefined) return;
    ev.preventDefault();
    wake();
    e.setPointerCapture(ev.pointerId);
    v.finger = ev.pointerId;
    y = ev.clientY;
    send({ grip: [k, 1] });
  });
  e.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== v.finger) return;
    send({ turn: [k, (y - ev.clientY) * (ev.shiftKey ? 0.6 : 5)] });
    y = ev.clientY;
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) e.addEventListener(t, (ev) => { if (ev.pointerId === v.finger) { v.finger = undefined; send({ grip: [k, 0] }); } });
  e.addEventListener('wheel', (ev) => { ev.preventDefault(); send({ turn: [k, -ev.deltaY * (ev.deltaMode ? 12 : 0.5)] }); }, { passive: false });
  knobViews[k] = v;
}
function drawKnob(v, at, used, lit, options) {
  const [g, w, h] = fit(v.canvas), size = Math.min(w, h) - 12, x = w / 2, y = h / 2;
  if (size < 10) return;
  const circle = (r, c) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = css(c); g.fill(); };
  const from = -2.36, to = 2.36, angle = from + (to - from) * at / 1023, arc = (a, b, c, width) => { g.beginPath(); g.arc(x, y, size / 2 - 1, a - Math.PI / 2, b - Math.PI / 2); g.strokeStyle = c; g.lineWidth = width; g.stroke(); };
  g.lineCap = 'butt';
  circle(size / 2 + 6, look.knobs);
  arc(from, to, css(ink(look.knobs, 0.17)), 5);
  if (used && options > 1) {                 // a mark for each choice, the chosen one bright
    for (let i = 0; i < options; i++) {
      const mark = from + (to - from) * i / (options - 1), chosen = i === Math.round(at * (options - 1) / 1023);
      arc(mark - 0.11, mark + 0.11, css(chosen ? (lit ? LIGHT.led : ink(look.knobs)) : ink(look.knobs, 0.4)), chosen ? 7 : 5);
    }
  } else if (used) {                         // the further up, the brighter
    const level = at / 1023, ring = lit ? LIGHT.led : ink(look.knobs, 0.62);
    arc(from, angle, css(ring, 0.28 * level * level), 11);
    arc(from, angle, css(mix(look.knobs, ring, 0.22 + 0.78 * level)), 5);
  }
  const inner = size * 0.36;
  circle(inner, used ? look.centres : mix(look.knobs, look.centres, 0.35));
  if (!used) return;
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  g.roundRect(-3, -inner - 4, 6, inner * 0.72 + 4, 2.5);
  g.fillStyle = css(look.knobs);
  g.fill();
  g.restore();
}

// A mixing desk's fader in dB, as on the app; the lowest setting is silence.
const faders = {};
// `middle`: the dB half-way up. The bottom, `LEAST`, is off.
function makeFader(name, first, LEAST, middle, most) {
  const e = el('div', 'fader', $('desk')), title = el('span', '', e), canvas = el('canvas', '', el('div', 'track', e)), text = el('span', '', e);
  const skew = Math.log(0.5) / Math.log((middle - LEAST) / (most - LEAST)), f = { value: Math.max(LEAST, keep.get(name, first)) };
  const place = (dB) => ((dB - LEAST) / (most - LEAST)) ** skew, back = (p) => LEAST + (most - LEAST) * Math.min(1, Math.max(0, p)) ** (1 / skew);
  title.textContent = name.toUpperCase();
  f.gain = () => f.value <= LEAST ? 0 : 10 ** (f.value / 20);
  f.draw = () => {
    const [g, w, h] = fit(canvas), CAP = 23, top = CAP + 2, bottom = h - CAP - 2, middle = w - 22, line = css(look.knobs), print = ink(look.ground);
    text.textContent = f.value <= LEAST ? 'Off' : f.value.toFixed(1) + ' dB';
    if (h < 80) return;
    g.fillStyle = line;
    g.beginPath(); g.roundRect(middle - 3, top - 8, 6, bottom - top + 16, 3); g.fill();
    g.font = 'bold 11px system-ui, sans-serif';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (const dB of [24, 18, 12, 6, 0, -6, -12, -20, -30, -40]) {
      if (dB > most || dB < LEAST) continue;
      const y = bottom - place(dB) * (bottom - top);
      g.fillStyle = css(print, dB ? 0.7 : 1);
      g.fillRect(middle - 20, y - 0.75, 15, 1.5);
      g.fillRect(middle + 5, y - 0.75, 15, 1.5);
      g.fillText(Math.abs(dB), middle - 23, y);
    }
    const y = bottom - place(f.value) * (bottom - top);
    g.fillStyle = css(look.faders);
    g.beginPath(); g.roundRect(middle - 17, y - CAP, 34, CAP * 2, 3.5); g.fill();
    g.fillStyle = css(look.knobs, 0.4);
    for (const d of [8, 12, 16, 20]) for (const s of [-1, 1]) g.fillRect(middle - 13, y + s * d - 0.6, 26, 1.2);
    g.fillStyle = line;
    g.fillRect(middle - 17, y - 1.75, 34, 3.5);
    g.strokeStyle = line; g.lineWidth = 1.2; g.stroke();
  };
  const set = (dB) => { f.value = Math.round(dB * 10) / 10; keep.set(name, f.value); sendLevels(); f.draw(); };
  let y = null, p = 0;
  e.addEventListener('pointerdown', (ev) => { ev.preventDefault(); e.setPointerCapture(ev.pointerId); y = ev.clientY; p = place(f.value); });
  e.addEventListener('pointermove', (ev) => { if (y !== null) set(back(p + (y - ev.clientY) / Math.max(60, canvas.clientHeight - 50))); });
  for (const t of ['pointerup', 'pointercancel']) e.addEventListener(t, () => { y = null; });
  e.addEventListener('dblclick', () => set(0));
  faders[name] = f;
}
const sendLevels = () => send({ levels: [faders.input.gain(), faders.output.gain()] });

// ---- the display ----

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
let waveArea = [0, 0, 0, 0];
function drawDisplay(f) {
  const [g, w, h] = fit($('display')), wide = document.body.classList.contains('wide'), flat = document.body.classList.contains('flat');
  const colour = PAGES[f.rgb & 7];
  const write = (t, x, y, width, size, align = 'left') => { g.font = `bold ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(t.toUpperCase(), x, y, width); };
  const pad = wide ? [14, 12] : [9, 8];
  g.fillStyle = colour;
  g.beginPath(); g.roundRect(pad[0], pad[1], wide ? 8 : 5, h - pad[1] * 2, 4); g.fill();
  const left = pad[0] + (wide ? 16 : 11), right = w - pad[0], top = pad[1], bottom = h - pad[1];
  const s = wide ? Math.min(w / 770, h / 348) : 1;
  const high = wide ? 124 * s : flat ? bottom - top : Math.min(84, (bottom - top) * 0.42), size = wide ? 19 * s : 13.5;

  g.fillStyle = TEXT;
  const column = wide ? 22 * s : 12, name = wide ? 98 * s : 58;
  for (let i = 0; i < 6; ++i) write('SAMPLE'[i], left + column / 2, top + (i + 0.5) * Math.min(high, 170) / 6, column + 4, wide ? size : 11, 'center');
  g.font = `bold ${wide ? 62 * s : 42}px ui-monospace, Menlo, Consolas, monospace`;
  g.textAlign = 'center';
  g.fillText(f.sample, left + column + name / 2, top + Math.min(high, 170) / 2);
  const words = [f.page, f.preset, f.sound, f.message], x = left + column + name + (wide ? 12 * s : 8), row = Math.min(high, wide ? 1e3 : 100) / 4;
  let waveX = left, waveY = top + high + (wide ? 10 * s : 8);
  if (wide) {
    const info = right - 238 * s, room = Math.min(info - 10 * s - x, 400 * s);
    f.knobs.forEach((k, i) => {
      if (!k.name) return;
      g.globalAlpha = k.dim ? 0.55 : 1;
      g.fillStyle = colour;
      write(k.name, x, top + (i + 0.5) * row, room * 0.55 - 4, size);
      write(k.value, x + room * 0.55, top + (i + 0.5) * row, room * 0.45 - 4, size);
      g.globalAlpha = 1;
    });
    g.fillStyle = TEXT;
    words.forEach((t, i) => write(t, info, top + (i + 0.5) * row, 234 * s, size));
  } else {
    const room = flat ? 178 : right - x;
    words.forEach((t, i) => write(t, x, top + (i + 0.5) * row, room, size));
    if (flat) { waveX = x + room + 10; waveY = top; }
  }
  waveArea = [waveX, waveY, right - waveX, bottom - waveY];
  drawWave(g, f, ...waveArea, size, write);
}

function drawWave(g, f, x0, y0, w, h, size, write) {
  if (h < 20 || w < 20) return;
  g.beginPath(); g.roundRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1, 5);
  g.fillStyle = '#17191c'; g.fill();
  g.strokeStyle = EDGE; g.lineWidth = 1; g.stroke();
  const x = x0 + 6, y = y0 + 5, width = w - 12, high = h - 10, middle = y + high / 2, half = high / 2;
  g.save();
  g.beginPath(); g.rect(x0 + 2, y0 + 2, w - 4, h - 4); g.clip();
  const centre = (text) => { g.fillStyle = DIM; text.split('\n').forEach((t, i, all) => write(t, x + width / 2, middle + (i - (all.length - 1) / 2) * size * 1.3, width - 10, size, 'center')); };
  const peaks = face.floats(face.x.face_peaks(), 4096);
  if (f.count !== undefined) {               // recording: the newest at the right
    g.fillStyle = LED;
    for (let i = f.count - 1, at = x + width - 2; i >= 0 && at >= x; --i, at -= 3) { const p = Math.max(0.5, peaks[i] * half); g.fillRect(at, middle - p, 2, p * 2); }
    g.fillStyle = TEXT;
    write(f.seconds.toFixed(1) + ' s', x + 2, y + size * 0.6, width, size);
  } else if (f.from === undefined) {
    const part = progressOf(f.sample);
    centre(part >= 0 ? `loading ${f.sample}  ${Math.round(part * 100)}%` : f.problem || 'no sample');
    if (part >= 0) { g.fillStyle = EDGE; g.fillRect(x + width * 0.25, middle + size, width / 2, 4); g.fillStyle = WAVE; g.fillRect(x + width * 0.25, middle + size, width / 2 * part, 4); }
  } else {
    const n = columnsShown, each = width / n, from = x + f.from * each, to = x + f.to * each;
    g.fillStyle = 'rgba(74,79,88,.35)';
    g.fillRect(from, y, to - from, high);
    let inside = null;
    for (let i = 0; i < n; ++i) {
      const at = i * each, on = x + at + 1 >= from && x + at <= to;
      if (on !== inside) { g.fillStyle = on ? WAVE : EDGE; inside = on; }
      g.fillRect(x + at, middle - peaks[i * 2 + 1] * half, each + 0.05, Math.max(1, (peaks[i * 2 + 1] - peaks[i * 2]) * half));
    }
    g.fillStyle = TEXT;
    g.fillRect(from - 0.5, y, 1, high);
    g.fillRect(to - 0.5, y, 1, high);
    const lanes = high / Math.max(1, f.heads.length), front = x + f.front * each, back = x + f.back * each;
    f.heads.forEach((v, i) => {              // voices share the height
      const top = y + lanes * i, bright = 0.35 + 0.65 * Math.min(1, Math.max(0, v.gain));
      // `least` keeps a short one in sight, on the side it plays towards.
      const box = ([a, b, backwards], least) => {
        a = x + a * each; b = x + b * each;
        b = backwards ? Math.min(b, a - least) : Math.max(b, a + least);
        if (a > b) [a, b] = [b, a];
        const move = Math.max(0, front - a) - Math.max(0, Math.min(least, b - a) - (back - a));
        return [a + move, b - a];
      };
      if (v.grain) { const [a, b] = box(v.grain, 2); g.fillStyle = `rgba(255,90,77,${0.45 * bright})`; g.fillRect(a, top, b, lanes); }
      if (v.next) { const [a, b] = box(v.next, 11); g.strokeStyle = NEXT; g.lineWidth = 4; g.strokeRect(a + 2, top + 3, Math.max(1, b - 4), lanes - 6); }
      g.fillStyle = HEAD;
      g.fillRect(x + v.at * each - 2, top, 4, lanes);
    });
    if (f.part[1] - f.part[0] < 0.98) {      // where in the file this is
      g.fillStyle = EDGE; g.fillRect(x, y + high + 1, width, 3);
      g.fillStyle = TEXT; g.fillRect(x + f.part[0] * width, y + high + 1, Math.max(4, (f.part[1] - f.part[0]) * width), 3);
    }
  }
  g.restore();
}

$('display').addEventListener('click', (e) => {
  const r = e.target.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (x >= waveArea[0] && x < waveArea[0] + waveArea[2] && y >= waveArea[1] && y < waveArea[1] + waveArea[3]) whole = !whole;
});

let columnsShown = 1, statusText = '';
function frame() {
  requestAnimationFrame(frame);
  if (!news || !face || document.hidden) return;
  const now = performance.now();
  face.bytes(face.x.face_view(), news.byteLength).set(new Uint8Array(news));
  columnsShown = Math.max(1, Math.min(2048, Math.round(waveArea[2] - 12)));
  const n = face.x.face_update(now, down(), columnsShown, whole ? 1 : 0);
  const f = JSON.parse(face.read(face.x.face_line()));
  if (f.record !== 3 && f.sample.length === 2) followSample(f.sample);
  shown = f;

  const colour = f.why ? LIGHT[f.why] : LIGHT.led, mask = down(), readableHint = f.why ? css(readable(colour, look.buttons)) : '';
  buttonViews.forEach((v, b) => {
    const lit = f.lit >> b & 1, job = f.jobs[b], is = mask >> b & 1;
    const led = b === PAGE ? LIGHT.page : b === FN ? LIGHT.fn : b === HOLD ? LIGHT.hold : f.why === 'fn' && BIG.includes(b) ? LIGHT.fn : LIGHT.led;
    const key = [lit, job, is, led, readableHint].join();
    if (key === v.was) return;
    v.was = key;
    v.e.classList.toggle('down', !!is);
    v.e.classList.toggle('has-job', !!job);
    if (v.led) v.led.style.background = lit ? css(led) : BACK;
    v.hint.classList.toggle('job', !!job);
    v.hint.textContent = job || (BUTTONS[b][1] === BUTTONS[b][0] ? '' : BUTTONS[b][1]);
    v.hint.style.color = job ? readableHint : '';
  });
  knobViews.forEach((v, k) => {
    const s = f.knobs[k], key = [s.name, s.at, s.options, s.lit, s.value, f.rgb].join();
    if (key === v.was) return;
    v.was = key;
    v.name.textContent = s.name || '-';
    v.value.textContent = s.value.replace(/ semitones$/, ' st') || '\u00a0';     // only phones show it here
    drawKnob(v, s.at, !!s.name, s.lit, s.options);
  });
  drawDisplay(f);
  if ($('scale').value !== String(f.scale) && document.activeElement !== $('scale')) $('scale').value = f.scale;
  const status = `${f.samples} samples` + (loading.size ? `  |  loading ${loading.size}` : '') + (f.underruns ? `  |  ${f.underruns} underruns` : '');
  if (status !== statusText) $('status').textContent = statusText = status;
  $('scaleNote').textContent = f.tuned ? `The notes the rate knob steps through, for sound ${f.selected + 1}.` : `For sound ${f.selected + 1}. It counts while tuned is on (FN + 1).`;
  microphone(f.record > 0 && !f.resampling);
}

// ---- the microphone: only in record mode ----

let stream = null, source = null, micWanted = false, asked = false;
async function microphone(on) {
  if (on === micWanted) return;
  micWanted = on;
  if (!on) {
    if (source) source.disconnect();
    if (stream) for (const t of stream.getTracks()) t.stop();
    source = stream = null;
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    return;
  }
  if (asked) return;
  asked = true;
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (!micWanted) { for (const t of s.getTracks()) t.stop(); return; }
    stream = s;
    source = context.createMediaStreamSource(s);
    source.connect(node);
  } catch (e) {
    console.warn(e);
    say('No microphone: allow it for this page in the browser to record. HOLD + REC records what is playing.', 7000);
  } finally { asked = false; }
}

// ---- MIDI ----

if (navigator.requestMIDIAccess) $('midi').hidden = $('midiHelp').hidden = false;
async function connectMidi() {
  try {
    const access = await navigator.requestMIDIAccess();
    const listen = () => {
      const names = [];
      for (const i of access.inputs.values()) { names.push(i.name); i.onmidimessage = (e) => { if (e.data[0] < 0xF0 || [0xF8, 0xFA, 0xFC].includes(e.data[0])) send({ midi: [...e.data] }); }; }
      $('midiNote').textContent = names.length ? 'Listening to ' + names.join(', ') + '.' : 'No MIDI keyboard found. Plug one in.';
    };
    access.onstatechange = listen;
    listen();
  } catch { $('midiNote').textContent = 'The browser did not allow MIDI.'; }
}
$('midiOn').onclick = connectMidi;
$('tape').checked = keep.get('tape', false);
$('tape').onchange = () => { keep.set('tape', $('tape').checked); send({ tape: $('tape').checked }); $('tape').blur(); };
$('channel').append(new Option('All', -1), ...Array.from({ length: 16 }, (_, i) => new Option(i + 1, i)));
$('channel').value = keep.get('channel', -1);
$('channel').onchange = () => { keep.set('channel', +$('channel').value); send({ channel: +$('channel').value }); };

// ---- layout and colours ----

let laidOut = '';
function layout() {
  // The panel's own size: innerWidth and innerHeight can be the old ones after a turn on iOS.
  const { width: w, height: h } = $('panel').getBoundingClientRect(), kind = w >= 700 && h >= 560 ? 'wide' : w > h ? 'flat' : 'tall';
  dots = Math.min(3, devicePixelRatio || 1);
  if (kind !== laidOut) {
    laidOut = kind;
    document.body.classList.remove('wide', 'tall', 'flat');
    document.body.classList.add(kind);
    // In the order of the unit's own rows where there is one row only.
    if (kind === 'wide') $('panel').insertBefore($('desk'), $('knobs')); else $('deskHere').replaceChildren(Object.assign(el('h3'), { textContent: 'Levels' }), $('desk'));
    if (kind === 'wide') $('deskHere').replaceChildren();
    if (kind === 'wide') $('openHelp').before($('setBox')); else $('setHere').append($('setBox'));
  }
  const [g, bw, bh] = fit($('board')), a = $('functions').getBoundingClientRect(), b = $('bigs').getBoundingClientRect();
  drawBoard(g, bw, bh, kind === 'wide' ? { top: a.top, height: b.bottom - a.top } : null, look.ground);
  redraw();
}
function redraw() {
  for (const v of [...knobViews, ...buttonViews]) v.was = '';
  if (!news) knobViews.forEach((v) => { v.name.textContent = '-'; drawKnob(v, 512, false, false); });
  for (const f of Object.values(faders)) f.draw();
}
function useScheme(i) {
  look = schemes[i];
  const text = ink(look.ground), pale = text[0] > 127, set = (k, c) => document.documentElement.style.setProperty('--' + k, css(c));
  set('ground', look.ground);
  set('ink', text);
  set('box', mix(look.ground, pale ? [0, 0, 0] : [255, 255, 255], 0.38));
  set('desk', mix(look.ground, pale ? [0, 0, 0] : [255, 255, 255], 0.22));
  set('edge', mix(look.ground, text, 0.4));
  set('button', look.buttons);
  set('button-ink', ink(look.buttons));
  set('button-down', mix(look.buttons, ink(look.buttons), 0.22));
  set('button-edge', mix(look.buttons, [0, 0, 0], 0.45));
  document.querySelector('meta[name=theme-color]').content = css(look.ground);
  [...$('schemes').children].forEach((b, n) => b.setAttribute('aria-pressed', n === i));
  layout();
}
function makeSchemes() {
  schemes.forEach((s, i) => {
    const b = el('button', '', $('schemes')), swatch = el('i', '', b);
    b.type = 'button';
    swatch.style.cssText = `background:${css(s.ground)};--b:${css(s.buttons)};--c:${css(s.centres)};--k:${css(s.knobs)}`;
    b.append(s.name);
    b.onclick = () => { keep.set('scheme', s.name); useScheme(i); };
  });
}
const SHEETS = ['menu', 'help', 'state'], sheetOpen = () => SHEETS.some((s) => !$(s).hidden);
function showSheet(id, on) {
  releaseAll();
  $(id).hidden = !on;
  $('panel').inert = on || !node;
  redraw();
  if (on) $(id).querySelector('.close').focus(); else document.activeElement?.blur();
}
for (const [button, sheet] of [['openMenu', 'menu'], ['openHelp', 'help']]) $(button).onclick = () => showSheet(sheet, true);
$('menuHelp').onclick = () => { showSheet('menu', false); showSheet('help', true); };
for (const s of document.querySelectorAll('.sheet')) {
  s.querySelector('.close').onclick = () => showSheet(s.id, false);
  s.addEventListener('click', (e) => { if (e.target === s) showSheet(s.id, false); });
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') for (const id of SHEETS) if (!$(id).hidden) showSheet(id, false); });

// The list of what works: status.md beside the page, which can be edited on GitHub. Lines
// with "## " are headings, with "- " points, others plain text. Without the file, no button.
async function readStatus() {
  const r = await fetch('status.md', { cache: 'no-cache' });
  if (!r.ok) throw new Error('status.md: ' + r.status);
  const all = document.createDocumentFragment(), marks = [[/^not|untested/i, 'maybe'], [/^planned|^later/i, 'later'], [/./, 'works']];
  let into = all, list = null;
  for (const line of (await r.text()).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) { list = null; continue; }
    if (t.startsWith('#')) {
      const title = t.replace(/^#+\s*/, '');
      into = el('section', marks.find(([is]) => is.test(title))[1], all);
      el('h3', '', into).textContent = title;
      list = null;
    } else if (/^[-*]\s/.test(t)) {
      list ||= el('ul', '', into);
      el('li', '', list).textContent = t.slice(2).trim();
    } else el('p', /^updated/i.test(t) ? 'small' : '', into).textContent = t;
  }
  $('stateText').replaceChildren(all);
  for (const b of document.querySelectorAll('[data-status]')) b.hidden = false;
}
for (const b of document.querySelectorAll('[data-status]')) b.onclick = () => {
  if (!$('menu').hidden) showSheet('menu', false);
  showSheet('state', true);
  readStatus().catch(() => { /* the one it has stays */ });
};
readStatus().catch(() => {});
$('scale').onchange = () => { send({ scale: +$('scale').value }); $('scale').blur(); };

// Everything made here as a zip, in the folders of ~/Music/Macrogranny on a computer.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; ++k) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
function zip(files) {                        // [path, Uint8Array], not compressed
  const parts = [], list = [], now = new Date(), day = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate(), clock = now.getHours() << 11 | now.getMinutes() << 5;
  let at = 0;
  const head = (words) => { const b = new DataView(new ArrayBuffer(words.reduce((n, [size]) => n + size, 0))); let i = 0; for (const [size, v] of words) { if (size === 4) b.setUint32(i, v, true); else b.setUint16(i, v, true); i += size; } return new Uint8Array(b.buffer); };
  for (const [path, bytes] of files) {
    const name = new TextEncoder().encode(path);
    let crc = -1;
    for (const b of bytes) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
    const same = [[2, 20], [2, 0x800], [2, 0], [2, clock], [2, day], [4, ~crc >>> 0], [4, bytes.length], [4, bytes.length], [2, name.length], [2, 0]];
    parts.push(head([[4, 0x04034b50], ...same]), name, bytes);
    list.push(head([[4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name);
    at += 30 + name.length + bytes.length;
  }
  const size = list.reduce((n, b) => n + b.length, 0);
  return new Blob([...parts, ...list, head([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])], { type: 'application/zip' });
}
$('download').onclick = async () => {
  const files = [];
  for (const s of sets) for (const [name, v] of s.mine) if (v.bytes) files.push([`Macrogranny/${s.name}/${/^[0-9]/.test(name) ? 'Recordings/' : ''}${name}`, new Uint8Array(v.bytes)]);
  if (!files.length) { say('Nothing here yet: record a sound or save a preset first.'); return; }
  const file = new File([zip(files)], 'Macrogranny.zip', { type: 'application/zip' });
  // Opened from an iPhone's Home Screen a page cannot download, but it can share.
  if ((navigator.standalone || matchMedia('(display-mode: standalone)').matches) && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch { /* closed */ } return; }
  const a = el('a'), url = URL.createObjectURL(file);
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

// An iPhone gives no page the whole screen, but one opened from the Home Screen has it.
const wholeScreen = () => document.fullscreenElement || document.webkitFullscreenElement;
if (document.fullscreenEnabled || document.webkitFullscreenEnabled) {
  const page = document.documentElement, b = $('fullScreen');
  b.hidden = false;
  b.onclick = async () => {
    try {
      if (wholeScreen()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else { showSheet('menu', false); await (page.requestFullscreen || page.webkitRequestFullscreen).call(page); }
    } catch (e) { console.warn(e); say('This browser did not allow full screen.'); }
  };
  for (const t of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(t, () => { b.textContent = wholeScreen() ? 'Leave full screen' : 'Full screen'; layout(); });
} else if (/iPhone|iPod/.test(navigator.userAgent) && !navigator.standalone) $('fullHint').hidden = false;
$('fresh').onclick = () => {
  if (!confirm('Erase every preset you saved and every sound you recorded here? This cannot be undone.')) return;
  if (database) database.close();
  const r = indexedDB.deleteDatabase('macrogranny');
  r.onsuccess = r.onerror = r.onblocked = () => location.reload();
};

// No page zoom, menus or text selection in the way of playing.
$('panel').addEventListener('contextmenu', (e) => e.preventDefault());
$('panel').addEventListener('touchstart', (e) => { if (!e.target.closest('button,#display')) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

// ---- switching on ----

// A phone stops the sound for a call or when the page is left.
function wake() { if (context && context.state !== 'running') context.resume().catch(() => {}); }
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); else wake(); });

// The two letters of the samples in a preset (src/preset/Preset.cpp).
function samplesOf(b) {
  const names = new Set(), first = b.length === 72 ? 0 : 2, letter = (at, from) => { let v = 0; for (let i = 0; i < 7; ++i) v |= (b[at + (from + i >> 3)] >> (from + i & 7) & 1) << i; return String.fromCharCode(v); };
  for (let s = 0; s < 6; ++s) names.add(letter(first + s * 12, 74) + letter(first + s * 12, 81) + '.WAV');
  return names;
}
const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// The current set, in an instrument of its own on the audio thread.
function startSet(wasm, open) {
  const set = card, files = new Map(Object.entries(set.files).map(([name, b]) => [name, { name, bytes: decode(b).buffer }]));
  for (const [name, v] of set.mine) files.set(name, { name, ...v });
  const out = new GainNode(context), n = new AudioWorkletNode(context, 'macrogranny', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { wasm, samples: Object.keys(set.samples), files: [...files.values()], open } });
  n.onprocessorerror = () => { if (n === node) say('The sound has stopped. Reload the page to go on.', 60000); };
  n.port.onmessage = ({ data: d }) => {
    if (d.changed) keepFile(set, d.changed, d.bytes ? { bytes: d.bytes } : d.from ? { from: d.from } : {});
    if (n !== node) return;
    if (d.view) news = d.view;
    if (d.want) bring(set, d.want).then((b) => { if (n !== node) return; const copy = b.slice().buffer; n.port.postMessage({ file: d.want, bytes: copy }, [copy]); });
    if (d.error) { console.error(d.error); say('The sound has stopped. Reload the page to go on.', 60000); }
  };
  n.connect(out).connect(context.destination);
  const before = node;
  if (before) {                              // fades, then goes
    if (source) { source.disconnect(); source.connect(n); }
    before.out.gain.setTargetAtTime(0, context.currentTime, 0.015);
    setTimeout(() => { before.port.postMessage({ stop: 1 }); before.disconnect(); before.out.disconnect(); }, 120);
  }
  n.out = out;
  node = n;
  sent = -1;
  sendButtons();
  sendLevels();
  send({ channel: +$('channel').value, tape: $('tape').checked });
}

// Another set, at the same bank and preset number.
function useSet(wasm, set) {
  if (set === card) return;
  if (shown && shown.record) { say('Finish the recording first.'); $('sets').value = card.dir; return; }
  card = set;
  keep.set('set', set.dir);
  releaseAll();
  startSet(wasm, shown ? [0, shown.bank, shown.number] : [0, 0, 1]);
}

async function switchOn(wasm) {
  // In the tap itself: a phone allows sound only then. "playback" also plays with the
  // iPhone's silent switch on.
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
  context = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  context.resume().catch(() => {});
  if (!context.audioWorklet) throw new Error('This browser is too old for Macrogranny.');
  await context.audioWorklet.addModule('worklet.js?v=2244918499');
  startSet(wasm, [1, 0, 1]);
  $('panel').inert = false;
  $('cover').classList.add('gone');
  setTimeout(() => { $('cover').hidden = true; }, 350);
}

async function load() {
  for (const b of BIG) makeButton(b, $('bigs'), true);
  for (const b of [REC, PAGE, FN, HOLD, DOWN, UP]) makeButton(b, $('functions'), false);
  for (let k = 0; k < 4; ++k) makeKnob(k);
  makeFader('input', 0, -20, 0, 24);          // a phone's microphone needs raising more than lowering
  makeFader('output', -6, -40, -12, 0);
  makeSchemes();
  useScheme(Math.max(0, schemes.findIndex((s) => s.name === keep.get('scheme', ''))));
  addEventListener('resize', layout);
  addEventListener('orientationchange', () => { for (const ms of [100, 400, 1000]) setTimeout(layout, ms); });
  if (window.ResizeObserver) new ResizeObserver(layout).observe($('panel'));

  const button = $('on'), get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(url + ': ' + r.status); return r; };
  const [wasm] = await Promise.all([
    get('macrogranny.wasm?v=2244918499').then((r) => r.arrayBuffer()),
    get('card/card.json?v=2244918499').then((r) => r.json()).then((c) => {
      sets = c.sets.map((s) => ({ ...s, mine: new Map() }));
      card = sets.find((s) => s.dir === keep.get('set', '')) || sets.find((s) => s.dir === 'microgranny-2.5') || sets[0];
      $('sets').append(...sets.map((s) => new Option(s.name, s.dir)));
      $('sets').value = card.dir;
      $('setBox').hidden = sets.length < 2;
    }),
    openDatabase().then((d) => { database = d; }),
  ]);
  await kept();
  $('sets').onchange = () => { useSet(wasm, sets.find((s) => s.dir === $('sets').value)); $('sets').blur(); };
  face = start(await WebAssembly.compile(wasm), () => performance.now() / 1000);
  for (let i = 0, s; (s = face.read(face.x.face_scale(i))); ++i) $('scale').append(new Option(s[0].toUpperCase() + s.slice(1), i));

  // What the first preset plays, so that it starts complete.
  const mine = card.mine, p01 = mine.get('P01.TXT')?.bytes, first = [...samplesOf(p01 ? new Uint8Array(p01) : decode(card.files['P01.TXT']))].filter((n) => !mine.has(n) && card.samples[n] !== undefined);
  if (card.samples['ZZ.WAV'] !== undefined) first.push('ZZ.WAV');
  const total = first.reduce((s, n) => s + card.samples[n], 0);
  const tick = setInterval(() => {
    const done = first.reduce((s, n) => s + card.samples[n] * (cache.has(keyOf(card, n)) ? 1 : loading.get(keyOf(card, n))?.part || 0), 0);
    button.textContent = `Loading ${Math.round(done / total * 100)}%`;
  }, 100);
  await Promise.all(first.map((n) => bring(card, n)));
  clearInterval(tick);
  button.textContent = 'Switch on';
  button.disabled = false;
  button.onclick = () => { button.disabled = true; switchOn(wasm).catch((e) => { console.error(e); node = null; $('note').textContent = e.message; button.textContent = 'It did not start'; }); };
  requestAnimationFrame(frame);
}
load().catch((e) => { console.error(e); $('on').textContent = 'It did not load'; $('note').textContent = 'Check the connection and reload the page.'; });
