// The colours and the circuit board, as plugin/source/Look.cpp draws them.

const SCHEMES = [
  //                  background  buttons     knobs       centres     sliders
  ['Cranberry Bog',   0x2a4128, 0x8f1230, 0x0b0c0b, 0xa3142f, 0xa3142f],
  ['Gathered Moss',   0x565e34, 0xa9532f, 0x14140d, 0xb8623a, 0xe0d0aa],
  ['Terra Granny',    0x96452b, 0x2b211b, 0x17110e, 0xdfc79c, 0xdfc79c],
  ['Mustard Seed',    0xa5782c, 0x4a2c1a, 0x1a120b, 0x7a2c1b, 0x7a2c1b],
  ['Toasted Rye',     0x3a291d, 0xa35c2b, 0x0f0a07, 0xbf893d, 0xbf893d],
  ['Grain of Sand',   0xcbb993, 0x834427, 0x2a231b, 0x9a5330, 0x59623c],
  ['Skipping Stone',  0x3b4846, 0x75644c, 0x101414, 0xb59b71, 0xb59b71],
  ['Peat Repeat',     0x1e1915, 0x5a2a1d, 0x080605, 0x8c9150, 0x8c9150],
  ['Original Gran',   0x23262b, 0x34383f, 0x15171a, 0x565c67, 0x767b85],
  ['Take a Lichen',   0xa7ad8a, 0x4a3828, 0x1f1d17, 0x8c3b22, 0x8c3b22],
];
export const hex = (n) => [n >> 16 & 255, n >> 8 & 255, n & 255];
export const schemes = SCHEMES.map(([name, ground, buttons, knobs, centres, faders]) =>
  ({ name, ground: hex(ground), buttons: hex(buttons), knobs: hex(knobs), centres: hex(centres), faders: hex(faders) }));

export const css = (c, a = 1) => `rgba(${c.map(Math.round).join(',')},${a})`;
export const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const WHITE = [255, 255, 255], BLACK = [0, 0, 0];
const linear = (v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const light = (c) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]) + 0.05;
export const contrast = (a, b) => { const x = light(a), y = light(b); return x > y ? x / y : y / x; };
export function ink(on, amount = 1) {
  const white = hex(0xf6f6f4), black = hex(0x0c0c0d);
  return mix(on, contrast(white, on) >= contrast(black, on) ? white : black, amount);
}
export function readable(c, on) {
  const end = ink(on);
  for (let t = 0; t < 1; t += 0.1) { const x = mix(c, end, t); if (contrast(x, on) >= 4.5) return x; }
  return end;
}

function metalFor(ground) {
  const root = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 0.13793;
  const [r, g, b] = ground.map(linear);
  const x = root((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = root(0.2126 * r + 0.7152 * g + 0.0722 * b), z = root((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
  const bright = 116 * y - 16, red = 500 * (x - y), yellow = 200 * (y - z), strong = Math.hypot(red, yellow);
  const bronze = hex(0xa8823f), gold = hex(0xd4af37), copper = hex(0xc0703f), silver = hex(0xc3c6c8), darkGrey = hex(0x3c4043);
  if (bright > 50) return strong > 30 ? darkGrey : copper;
  if (strong > 30 && red > 12) return silver;
  if (yellow < 3 && strong > 2.5) return copper;
  if (red < -4) return bright < 32 ? bronze : silver;
  return gold;
}
export function traces(ground) {
  const metal = metalFor(ground), up = contrast(ground, WHITE) > contrast(ground, BLACK) * 0.8;
  const far = mix(metal, up ? WHITE : BLACK, up ? 0.35 : 0.75);
  for (let t = 0.1; t < 1; t += 0.03) {
    const full = t < 0.6 ? metal : mix(metal, far, (t - 0.6) / 0.4), x = mix(ground, full, Math.min(1, t * 1.5));
    if (contrast(x, ground) >= 2.4 && (contrast(x, BLACK) > contrast(ground, BLACK)) === up) return x;
  }
  return mix(ground, far, 0.8);
}
// The same hue at full brightness, with less than half the colour.
function glint([r, g, b]) {
  const high = Math.max(r, g, b), low = Math.min(r, g, b);
  if (!high || high === low) return WHITE;
  const s = (high - low) / high * 0.45;
  return [r, g, b].map((v) => 255 * (1 - s * (high - v) / (high - low)));
}

// `below`: top and height of the knobs and buttons in a window laid out like the app's;
// null elsewhere: the board then simply fills the window.
export function drawBoard(g, w, h, below, ground) {
  g.fillStyle = css(ground);
  g.fillRect(0, 0, w, h);
  let at;
  if (below) {
    at = (x, y) => {
      x *= w / 960;
      if (y <= 400) return [x, y * (below.top - 12) / 400];
      if (y <= 412) return [x, below.top - 412 + y];
      if (y <= 660) return [x, below.top + (y - 412) * below.height / 248];
      return [x, h - 700 + y];
    };
  } else {
    const s = Math.max(w / 960, h / 700);
    g.save();
    g.translate((w - 960 * s) / 2, (h - 700 * s) / 2);
    g.scale(s, s);
    w = 960; h = 700;
    at = (x, y) => [x, y];
  }
  const line = traces(ground), shiny = glint(line);
  const shines = mix(line, shiny, contrast(line, BLACK) < contrast(ground, BLACK) ? 0.16 : 0.62), dark = mix(line, ground, 0.38);
  const shine = contrast(shines, ground) > 1.5 ? shines : mix(line, BLACK, 0.3);
  const metal = g.createLinearGradient(0, 0, w, h * 0.62);
  for (const [p, c] of [[0, line], [0.07, dark], [0.13, shine], [0.17, line], [0.31, dark], [0.37, line], [0.41, shine], [0.45, line], [0.58, dark],
                        [0.66, line], [0.70, shine], [0.735, line], [0.86, dark], [0.93, shine], [1, dark]]) metal.addColorStop(p, css(c));
  g.lineJoin = g.lineCap = 'round';

  const stroke = (width) => { g.strokeStyle = metal; g.lineWidth = width; g.stroke(); };
  const ring = (x, y, r, width) => { g.beginPath(); g.arc(x, y, r, 0, 7); stroke(width); };
  const hole = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = css(ground); g.fill(); };
  const pad = ([x, y], r = 4.5) => { hole(x, y, r); ring(x, y, r, 1.6); ring(x, y, r * 0.36, 1.2); };
  const trace = (...points) => {
    g.beginPath();
    let from;
    for (const to of points) {
      if (!from) g.moveTo(...to);
      else {
        const dx = to[0] - from[0], dy = to[1] - from[1], d = Math.min(Math.abs(dx), Math.abs(dy));
        g.lineTo(to[0] - Math.sign(dx) * d, to[1] - Math.sign(dy) * d);
        g.lineTo(...to);
      }
      from = to;
    }
    stroke(1.8);
  };
  const lines = (...runs) => { for (const [x, y, ...more] of runs) { g.moveTo(x, y); for (let i = 0; i < more.length; i += 2) g.lineTo(more[i], more[i + 1]); } };
  // A part with two leads: `half` its half width and height, `ends` where its pads are.
  const part = (c, upright, [hw, hh], ends, shape) => {
    g.save();
    g.translate(...c);
    if (upright) g.rotate(Math.PI / 2);
    g.fillStyle = css(ground);
    g.fillRect(-hw, -hh, hw * 2, hh * 2);
    g.restore();
    // The shape's path is turned, but not the metal's light.
    g.save();
    g.translate(...c);
    if (upright) g.rotate(Math.PI / 2);
    g.beginPath();
    shape();
    lines([-hw, 0, -ends, 0], [hw, 0, ends, 0]);
    g.restore();
    stroke(1.4);
    for (const s of [-1, 1]) pad(upright ? [c[0], c[1] + s * ends] : [c[0] + s * ends, c[1]]);
  };
  const resistor = (c, upright) => part(c, upright, [19, 7], 32, () => {
    g.roundRect(-19, -7, 10, 14, 4);
    g.roundRect(9, -7, 10, 14, 4);
    lines([-9, -5, 9, -5], [-9, 5, 9, 5]);
    for (const x of [-14, -5, 1, 14]) { const y = Math.abs(x) > 9 ? 7 : 5; lines([x, -y, x, y]); }
  });
  const diode = (c, upright) => part(c, upright, [14, 6.5], 30, () => {
    g.rect(-14, -6.5, 28, 13);
    lines([7, -6.5, 7, 6.5], [10, -6.5, 10, 6.5], [-7, -3.5, -7, 3.5, 1, 0, -7, -3.5]);
  });
  const disc = (c, upright) => part(c, upright, [17, 6.5], 30, () => {
    g.ellipse(0, 0, 17, 6.5, 0, 0, 7);
    lines([-3, -4, -3, 4], [3, -4, 3, 4]);
  });
  const can = ([x, y], r) => {
    hole(x, y, r);
    ring(x, y, r, 1.6);
    g.beginPath();
    for (const a of [0.95, 1.2, 1.45, 1.7, 1.95, 2.2]) lines([x + r * Math.sin(a), y - r * Math.cos(a), x + r * 0.62, y - r * Math.cos(a)]);
    lines([x + r * 0.62, y - r * 0.78, x + r * 0.62, y + r * 0.78], [x - r * 0.78, y - r * 0.62 - 3, x - r * 0.78, y - r * 0.62 - 11], [x - r * 0.78 - 4, y - r * 0.62 - 7, x - r * 0.78 + 4, y - r * 0.62 - 7]);
    stroke(1.3);
    pad([x - r * 0.34, y], 4);
    pad([x + r * 0.28, y], 4);
  };

  for (const run of [
    [0, 418, 26, 450], [90, 450, 150, 406, 330, 406, 461, 432], [0, 520, 8, 560, 8, 640, 60, 690, 420, 690],
    [8, 600, 8, 480, 40, 476, 104, 476, 196, 560, 196, 660, 230, 690], [243, 420, 243, 406], [196, 500, 225, 536],
    [225, 536, 225, 578, 292, 640, 292, 676, 500, 676, 560, 690], [261, 536, 292, 520, 292, 440, 320, 412, 320, 380],
    [466, 380, 492, 440, 492, 560], [474, 380, 500, 440, 500, 560], [482, 380, 508, 440, 508, 560],
    [461, 496, 461, 512, 430, 546, 300, 546, 292, 560], [590, 446, 570, 406, 700, 406, 740, 380],
    [650, 446, 740, 512, 782, 512, 812, 546, 951, 546, 951, 660, 930, 690, 720, 690], [782, 430, 782, 406, 952, 406, 952, 300],
    [782, 490, 782, 512], [621, 446, 621, 520, 645, 546, 645, 670], [960, 460, 936, 484, 936, 520, 960, 540],
    [952, 300, 952, 60, 920, 8, 700, 8, 680, 0], [0, 8, 500, 8], [210, 49, 470, 49], [8, 420, 8, 60, 8, 49, 140, 49],
    [960, 118, 790, 118, 790, 400], [960, 214, 940, 214, 860, 300, 780, 300], [960, 222, 940, 222, 860, 308, 780, 308],
    [960, 352, 900, 352, 860, 414], [640, 690, 600, 690, 560, 676],
  ]) { const p = []; for (let i = 0; i < run.length; i += 2) p.push(at(run[i], run[i + 1])); trace(...p); }
  resistor(at(58, 450), false);
  can(at(243, 444), 23);
  diode(at(243, 536), false);
  resistor(at(461, 464), true);
  disc(at(620, 446), false);
  diode(at(782, 460), true);
  resistor(at(680, 688), false);
  for (const [x, y] of [[8, 600], [8, 49], [140, 49], [210, 49], [470, 49], [500, 8], [196, 500], [292, 440], [645, 670], [936, 502], [952, 406], [420, 690], [8, 480]]) pad(at(x, y), 3.2);
  if (!below) g.restore();
}
