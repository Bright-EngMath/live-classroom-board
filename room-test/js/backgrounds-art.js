// The five built-in camera backgrounds, drawn by this page itself (no picture files to load, no people, no words).
// Every scene is 1280 x 960. The person sits in the lower middle, so the nice things are at the sides and at the top.
export const ART_W = 1280, ART_H = 960;
const W = ART_W, H = ART_H, TAU = Math.PI * 2;

const seeded = s => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
const lin = (g, x0, y0, x1, y1, ...stops) => { const a = g.createLinearGradient(x0, y0, x1, y1); stops.forEach(([p, c]) => a.addColorStop(p, c)); return a; };
const rad = (g, x, y, r, ...stops) => { const a = g.createRadialGradient(x, y, 0, x, y, r); stops.forEach(([p, c]) => a.addColorStop(p, c)); return a; };
const box = (g, x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
const poly = (g, c, ...p) => { g.fillStyle = c; g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); g.fill(); };
const oval = (g, x, y, rx, ry, c, a = 0) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, TAU); g.fill(); };
const round = (g, x, y, w, h, r, c) => { r = Math.min(r, w / 2, h / 2); g.fillStyle = c; g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); g.fill(); };
const glow = (g, x, y, r, c, c0) => { g.fillStyle = rad(g, x, y, r, [0, c], [1, c0]); g.fillRect(x - r, y - r, r * 2, r * 2); };
const groundShade = (g, x, y, rx, ry, a = .3) => { g.save(); g.translate(x, y); g.scale(1, ry / rx); g.fillStyle = rad(g, 0, 0, rx, [0, `rgba(30,18,10,${a})`], [1, 'rgba(30,18,10,0)']); g.fillRect(-rx, -rx, rx * 2, rx * 2); g.restore(); };
const vignette = (g, a = .28) => { g.fillStyle = (() => { const v = g.createRadialGradient(W / 2, H * .45, H * .45, W / 2, H * .5, H * .98); v.addColorStop(0, 'rgba(20,12,8,0)'); v.addColorStop(1, `rgba(20,12,8,${a})`); return v; })(); g.fillRect(0, 0, W, H); };

function leaf(g, x, y, len, wid, ang, c, vein) {
  g.save(); g.translate(x, y); g.rotate(ang); g.fillStyle = c; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * .45, -wid, len, 0); g.quadraticCurveTo(len * .45, wid, 0, 0); g.fill();
  if (vein) { g.strokeStyle = vein; g.lineWidth = Math.max(1, wid * .07); g.beginPath(); g.moveTo(0, 0); g.lineTo(len * .92, 0); g.stroke(); } g.restore();
}
function plant(g, x, y, s, r, pot = ['#E9E2D5', '#BFB4A0'], greens = ['#3F7A4F', '#2F6341', '#5C9A63', '#4B8A58']) {
  for (let i = 0; i < 17; i++) { const a = -Math.PI / 2 + (i - 8) * .19 + (r() - .5) * .12, l = s * (1.25 - Math.abs(i - 8) * .055 + r() * .25), bx = x + (i - 8) * s * .012;
    g.strokeStyle = '#3A6B45'; g.lineWidth = s * .018; g.beginPath(); g.moveTo(bx, y - s * .5); g.quadraticCurveTo(bx + Math.cos(a) * l * .3, y - s * .5 - l * .5, bx + Math.cos(a) * l * .62, y - s * .5 + Math.sin(a) * l * .62); g.stroke();
    leaf(g, bx + Math.cos(a) * l * .5, y - s * .5 + Math.sin(a) * l * .5, l * .58, s * .13, a + (i - 8) * .05, greens[i % greens.length], 'rgba(255,255,255,.22)'); }
  poly(g, lin(g, x - s * .32, 0, x + s * .32, 0, [0, pot[0]], [.45, pot[0]], [1, pot[1]]), x - s * .32, y - s * .55, x + s * .32, y - s * .55, x + s * .23, y, x - s * .23, y);
  box(g, x - s * .35, y - s * .6, s * .7, s * .1, lin(g, x - s * .35, 0, x + s * .35, 0, [0, pot[0]], [1, pot[1]]));
}
const SPINES = ['#7C2F2B', '#2E4A62', '#3E5C45', '#B98A3E', '#5B3A54', '#C9BFA8', '#8A5A34', '#29404A', '#A4553A', '#6E7B5A', '#D8CDB4', '#41506B'];
function books(g, x, y, w, h, r, cols = SPINES) {        // a row of books standing on y, filling w
  let at = x; const end = x + w;
  while (at < end - 9) {
    const bw = Math.min(end - at, 13 + r() * 19), bh = h * (.66 + r() * .28), c = cols[Math.floor(r() * cols.length)], top = y - bh;
    if (r() < .07 && end - at > 90) {       // a few lie flat, one on the other
      let yy = y; for (let k = 0; k < 3; k++) { const hh = 13 + r() * 8, ww = 78 - k * 8; box(g, at + k * 4, yy - hh, ww, hh, cols[Math.floor(r() * cols.length)]); box(g, at + k * 4, yy - hh, ww, 2, 'rgba(255,255,255,.2)'); box(g, at + k * 4, yy - 3, ww, 3, 'rgba(0,0,0,.25)'); yy -= hh; } at += 88; continue; }
    box(g, at, top, bw, bh, c);
    box(g, at, top, bw, bh, lin(g, at, 0, at + bw, 0, [0, 'rgba(0,0,0,.34)'], [.28, 'rgba(255,255,255,.17)'], [.6, 'rgba(255,255,255,0)'], [1, 'rgba(0,0,0,.4)']));
    if (r() < .7) { box(g, at + 2, top + bh * .13, bw - 4, 2.5, 'rgba(240,215,150,.62)'); box(g, at + 2, top + bh * .19, bw - 4, 1.5, 'rgba(240,215,150,.45)'); box(g, at + 2, top + bh * .84, bw - 4, 2.5, 'rgba(240,215,150,.55)'); }
    if (r() < .35) box(g, at + bw * .22, top + bh * .33, bw * .56, bh * .2, 'rgba(245,235,210,.32)');
    at += bw + .8;
  }
}
function wood(g, x, y, w, h, c, r, along = 'x') {
  box(g, x, y, w, h, c); g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.lineWidth = 1.1;
  const n = Math.max(3, Math.round((along === 'x' ? h : w) / 5));
  for (let i = 0; i < n; i++) { g.strokeStyle = r() < .5 ? 'rgba(40,18,6,.13)' : 'rgba(255,225,180,.09)'; g.beginPath(); if (along === 'x') { const yy = y + r() * h; g.moveTo(x, yy); g.bezierCurveTo(x + w * .3, yy + r() * 5 - 2, x + w * .7, yy + r() * 5 - 2, x + w, yy); } else { const xx = x + r() * w; g.moveTo(xx, y); g.bezierCurveTo(xx + r() * 5 - 2, y + h * .3, xx + r() * 5 - 2, y + h * .7, xx, y + h); } g.stroke(); } g.restore();
}
function floorBoards(g, y, cols, r) {       // boards that run away from us
  box(g, 0, y, W, H - y, cols[0]); const vx = W / 2, vy = y - 420;
  for (let i = -16; i < 16; i++) { const a = vx + i * 74, b = a + 74, k = (H - vy) / (y - vy), f = x => vx + (x - vx) * k; poly(g, cols[(i + 40) % cols.length], a, y, b, y, f(b), H, f(a), H); g.strokeStyle = 'rgba(40,20,8,.34)'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(a, y); g.lineTo(f(a), H); g.stroke();
    for (let j = 0; j < 2; j++) { const t = r(), yy = y + (H - y) * t * t, kk = (yy - vy) / (y - vy), q = x => vx + (x - vx) * kk; g.beginPath(); g.moveTo(q(a), yy); g.lineTo(q(b), yy); g.stroke(); } }
  box(g, 0, y, W, H - y, lin(g, 0, y, 0, H, [0, 'rgba(30,14,4,.34)'], [.3, 'rgba(30,14,4,.05)'], [1, 'rgba(255,230,190,.08)']));
}
function globe(g, x, y, s) {
  g.strokeStyle = '#B98A3E'; g.lineWidth = s * .09; g.beginPath(); g.arc(x, y - s * 1.35, s * 1.12, -1.1, 2.1); g.stroke(); box(g, x - s * .06, y - s * .35, s * .12, s * .3, '#8A6326'); oval(g, x, y - s * .06, s * .62, s * .13, '#9C7230');
  g.save(); g.beginPath(); g.arc(x, y - s * 1.35, s, 0, TAU); g.clip(); box(g, x - s, y - s * 2.4, s * 2, s * 2.1, '#6FA8B8'); g.fillStyle = '#C8B27A';
  [[-.45, -.45, .42, .3, .5], [-.2, .35, .22, .42, .2], [.5, -.25, .4, .5, -.3], [.62, .5, .24, .16, 0]].forEach(([a, b, c, d, e]) => oval(g, x + a * s, y - s * 1.35 + b * s, c * s, d * s, '#C8B27A', e));
  g.fillStyle = rad(g, x - s * .4, y - s * 1.8, s * 1.7, [0, 'rgba(255,255,255,.42)'], [.5, 'rgba(255,255,255,0)'], [1, 'rgba(20,30,40,.45)']); g.fillRect(x - s, y - s * 2.4, s * 2, s * 2.1); g.restore();
}
function outside(g, x, y, w, h, r) {        // a soft garden seen through a window
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); box(g, x, y, w, h, lin(g, 0, y, 0, y + h, [0, '#CFE6F2'], [.55, '#EDF5EC'], [1, '#DCE9C8']));
  for (let i = 0; i < 46; i++) { const px = x + r() * w, py = y + h * (.5 + r() * .5), s = 20 + r() * w * .16; glow(g, px, py, s, ['rgba(126,166,104,.5)', 'rgba(156,190,120,.5)', 'rgba(96,142,92,.45)'][i % 3], 'rgba(140,180,110,0)'); } box(g, x, y, w, h, 'rgba(255,255,246,.2)'); g.restore();
}
function frame(g, x, y, w, h, wood1, mat, paint) {
  box(g, x + 7, y + 9, w, h, 'rgba(20,12,6,.22)'); box(g, x, y, w, h, wood1); box(g, x, y, w, 3, 'rgba(255,255,255,.28)'); box(g, x, y + h - 3, w, 3, 'rgba(0,0,0,.28)'); box(g, x + 10, y + 10, w - 20, h - 20, mat);
  g.save(); g.beginPath(); g.rect(x + 28, y + 28, w - 56, h - 56); g.clip(); paint(x + 28, y + 28, w - 56, h - 56); g.restore(); g.strokeStyle = 'rgba(0,0,0,.16)'; g.lineWidth = 1.5; g.strokeRect(x + 28, y + 28, w - 56, h - 56);
}
function curtain(g, x, y, w, h, c, r, side) {
  const n = 7; for (let i = 0; i < n; i++) { const a = x + w * i / n, b = w / n + 1, sway = side * Math.sin(i * .9) * 5; g.fillStyle = lin(g, a, 0, a + b, 0, [0, c[1]], [.42, c[0]], [1, c[1]]); g.beginPath(); g.moveTo(a, y); g.lineTo(a + b, y); g.bezierCurveTo(a + b + sway, y + h * .4, a + b - sway, y + h * .7, a + b + sway, y + h); g.lineTo(a + sway, y + h); g.bezierCurveTo(a - sway, y + h * .7, a + sway, y + h * .4, a, y); g.fill(); }
}

function library(g) {
  const r = seeded(11); box(g, 0, 0, W, H, '#4A2F1E');
  const shelfCase = (x, w) => {
    wood(g, x, 0, w, 850, '#6B4329', r, 'y'); const n = 6, sh = 136, ix = x + 22, iw = w - 44;
    for (let i = 0; i < n; i++) { const y = 34 + i * sh; box(g, ix, y, iw, sh - 16, lin(g, 0, y, 0, y + sh, [0, '#1E120B'], [.4, '#342014'], [1, '#432A1A']));
      const spot = r(); if (i === 2 && w > 300) { books(g, ix + 4, y + sh - 16, iw * .52, sh - 24, r); globe(g, ix + iw * .76, y + sh - 16, 36); }
      else if (spot < .22) { books(g, ix + 4, y + sh - 16, iw * .66, sh - 24, r); oval(g, ix + iw * .83, y + sh - 44, 23, 28, lin(g, ix + iw * .83 - 23, 0, ix + iw * .83 + 23, 0, [0, '#D9C6A2'], [1, '#8E7A58'])); box(g, ix + iw * .83 - 9, y + sh - 86, 18, 20, '#BCA67E'); }
      else books(g, ix + 3, y + sh - 16, iw - 6, sh - 24, r);
      box(g, ix, y, iw, 26, lin(g, 0, y, 0, y + 26, [0, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)'])); wood(g, ix - 4, y + sh - 16, iw + 8, 16, '#85552F', r); box(g, ix - 4, y + sh - 16, iw + 8, 2.5, 'rgba(255,220,170,.35)'); box(g, ix - 4, y + sh - 3, iw + 8, 5, 'rgba(0,0,0,.35)'); }
    for (const e of [x, x + w - 22]) { wood(g, e, 0, 22, 850, '#7A4C2B', r, 'y'); box(g, e + 3, 0, 2, 850, 'rgba(255,220,170,.22)'); box(g, e + 19, 0, 3, 850, 'rgba(0,0,0,.3)'); }
    wood(g, x - 4, 0, w + 8, 30, '#8B5A33', r); box(g, x - 4, 27, w + 8, 6, 'rgba(0,0,0,.35)');
  };
  shelfCase(-14, 412); shelfCase(882, 412);
  // the tall window in the middle, with a cushioned seat
  wood(g, 398, 0, 484, 850, '#7A4F30', r, 'y'); g.save(); g.beginPath(); g.moveTo(446, 610); g.lineTo(446, 236); g.arc(640, 236, 194, Math.PI, 0); g.lineTo(834, 610); g.closePath(); g.clip(); outside(g, 440, 30, 400, 590, r); g.restore();
  g.strokeStyle = '#E8DCC2'; g.lineWidth = 15; g.beginPath(); g.moveTo(446, 610); g.lineTo(446, 236); g.arc(640, 236, 194, Math.PI, 0); g.lineTo(834, 610); g.closePath(); g.stroke(); g.lineWidth = 7; g.beginPath(); g.moveTo(640, 42); g.lineTo(640, 610); g.moveTo(543, 68); g.lineTo(543, 610); g.moveTo(737, 68); g.lineTo(737, 610); for (const y of [236, 360, 484]) { g.moveTo(446, y); g.lineTo(834, y); } g.stroke();
  box(g, 420, 610, 440, 26, '#EADFC8'); box(g, 420, 632, 440, 6, 'rgba(0,0,0,.25)'); round(g, 424, 672, 432, 54, 18, lin(g, 0, 672, 0, 726, [0, '#4F7A6A'], [1, '#33584B'])); wood(g, 410, 722, 460, 128, '#83542F', r); for (const x of [430, 580, 730]) { g.strokeStyle = 'rgba(40,18,6,.45)'; g.lineWidth = 3; g.strokeRect(x, 742, 120, 88); }
  round(g, 446, 634, 92, 66, 16, '#D9A441'); round(g, 748, 634, 92, 66, 16, '#C96F4A');
  floorBoards(g, 850, ['#7E5030', '#8A5936', '#744827'], r);
  // reading lamps on the cases, warm light
  for (const x of [192, 1088]) { g.strokeStyle = '#C79A45'; g.lineWidth = 6; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 26); g.stroke(); poly(g, '#D8AC55', x - 38, 48, x + 38, 48, x + 20, 20, x - 20, 20); glow(g, x, 60, 330, 'rgba(255,205,120,.42)', 'rgba(255,190,100,0)'); }
  glow(g, 640, 320, 520, 'rgba(255,246,220,.3)', 'rgba(255,240,210,0)');
  plant(g, 404, 890, 122, r, ['#D9CDB6', '#A08E6E']); plant(g, 884, 890, 122, r, ['#D9CDB6', '#A08E6E']); vignette(g, .36);
}

function study(g) {
  const r = seeded(23), fl = 742; box(g, 0, 0, W, fl, lin(g, 0, 0, W, 0, [0, '#5E7568'], [.55, '#74897A'], [1, '#8A9C8A']));
  // wall panelling
  const mould = (x, y, w, h) => { g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,.17)'; g.strokeRect(x, y, w, h); g.lineWidth = 2.5; g.strokeStyle = 'rgba(20,34,26,.34)'; g.strokeRect(x + 4, y + 4, w - 1, h - 1); g.strokeRect(x + 15, y + 15, w - 30, h - 30); };
  for (const [x, w] of [[36, 372], [444, 392]]) { mould(x, 62, w, 424); mould(x, 548, w, 130); } mould(872, 548, 372, 130);
  box(g, 0, 508, W, 14, '#93A594'); box(g, 0, 520, W, 5, 'rgba(20,34,26,.35)'); box(g, 0, 0, W, 26, '#E7E3D6'); box(g, 0, 25, W, 7, 'rgba(20,30,24,.25)'); box(g, 0, 702, W, 40, '#E2DDCE'); box(g, 0, 702, W, 4, '#F5F1E6'); box(g, 0, 738, W, 5, 'rgba(0,0,0,.3)');
  // window with long curtains
  outside(g, 938, 92, 232, 400, r); g.strokeStyle = '#EFEADC'; g.lineWidth = 16; g.strokeRect(938, 92, 232, 400); g.lineWidth = 8; g.beginPath(); g.moveTo(1054, 92); g.lineTo(1054, 492); g.moveTo(938, 226); g.lineTo(1170, 226); g.moveTo(938, 360); g.lineTo(1170, 360); g.stroke(); box(g, 916, 494, 276, 18, '#F3EEE1'); box(g, 916, 510, 276, 5, 'rgba(0,0,0,.25)');
  box(g, 848, 56, 412, 9, '#8C6B34'); oval(g, 846, 60, 12, 12, '#A98343'); oval(g, 1262, 60, 12, 12, '#A98343'); curtain(g, 858, 62, 92, 668, ['#D9CBAE', '#AF9F80'], r, 1); curtain(g, 1158, 62, 92, 668, ['#D9CBAE', '#AF9F80'], r, -1);
  // pictures: soft hills, a sail, a still pear
  frame(g, 94, 118, 256, 208, '#6F4A28', '#F2ECDD', (x, y, w, h) => { box(g, x, y, w, h, lin(g, 0, y, 0, y + h, [0, '#F2D9B0'], [.6, '#E9B98A'], [1, '#D59A72'])); oval(g, x + w * .7, y + h * .34, 17, 17, '#FFF1CF'); [['#9CAA8E', .58, 40], ['#758B74', .72, 34], ['#4E6A58', .88, 26]].forEach(([c, p, a], i) => { g.fillStyle = c; g.beginPath(); g.moveTo(x, y + h); for (let t = 0; t <= 20; t++) g.lineTo(x + w * t / 20, y + h * p - Math.sin(t * .33 + i * 1.9) * a * .5); g.lineTo(x + w, y + h); g.fill(); }); });
  frame(g, 540, 104, 200, 246, '#2F3A34', '#F5F0E4', (x, y, w, h) => { box(g, x, y, w, h, lin(g, 0, y, 0, y + h, [0, '#CFE0E4'], [.58, '#E9EEE6'], [.6, '#6F9AA6'], [1, '#41707F'])); poly(g, '#FAF6EA', x + w * .5, y + h * .16, x + w * .5, y + h * .66, x + w * .2, y + h * .66); poly(g, '#D98A5A', x + w * .54, y + h * .24, x + w * .54, y + h * .66, x + w * .76, y + h * .66); poly(g, '#5B3A28', x + w * .18, y + h * .69, x + w * .8, y + h * .69, x + w * .7, y + h * .76, x + w * .28, y + h * .76); for (let i = 0; i < 9; i++) box(g, x + r() * w * .8, y + h * (.79 + r() * .18), 16 + r() * 22, 2, 'rgba(255,255,255,.5)'); });
  floorBoards(g, fl, ['#9A6B44', '#A5754C', '#90623C'], r);
  // rug
  g.save(); g.translate(560, 880); g.scale(1, .24); [[560, '#7A3B34'], [530, '#E4D3B2'], [512, '#8D453B'], [440, '#C99A5B'], [424, '#7A3B34']].forEach(([q, c]) => { g.fillStyle = c; g.beginPath(); g.arc(0, 0, q, 0, TAU); g.fill(); }); for (let i = 0; i < 40; i++) { const a = i / 40 * TAU; g.fillStyle = '#E4D3B2'; g.beginPath(); g.arc(Math.cos(a) * 476, Math.sin(a) * 476, 14, 0, TAU); g.fill(); } g.restore();
  // the empty armchair
  const L = ['#B5713F', '#8C5029', '#6B3A1C', '#CE8B55']; groundShade(g, 262, 858, 250, 48, .5);
  for (const [x, s] of [[122, -1], [386, 1]]) poly(g, '#3C2414', x - 11, 806, x + 11, 806, x + 5 + s * 5, 862, x - 6 + s * 5, 862);
  g.fillStyle = lin(g, 110, 0, 410, 0, [0, L[1]], [.3, L[0]], [.7, L[0]], [1, L[1]]); g.beginPath(); g.moveTo(118, 720); g.bezierCurveTo(92, 560, 100, 430, 150, 412); g.quadraticCurveTo(256, 384, 362, 412); g.bezierCurveTo(412, 430, 420, 560, 394, 720); g.closePath(); g.fill();
  g.save(); g.clip(); g.strokeStyle = 'rgba(70,34,12,.42)'; g.lineWidth = 2.4; for (let i = -7; i < 13; i++) { g.beginPath(); g.moveTo(60 + i * 46, 400); g.lineTo(60 + i * 46 + 190, 690); g.moveTo(60 + i * 46 + 190, 400); g.lineTo(60 + i * 46, 690); g.stroke(); } for (let a = 0; a < 7; a++) for (let b = 0; b < 8; b++) { const x = 109 + b * 46 + (a % 2) * 23, y = 435 + a * 35; oval(g, x, y, 4.6, 4.6, L[2]); oval(g, x - 1.4, y - 1.6, 1.7, 1.7, '#E3AD7C'); } g.fillStyle = lin(g, 0, 400, 0, 700, [0, 'rgba(255,220,180,.24)'], [.5, 'rgba(0,0,0,0)'], [1, 'rgba(40,16,4,.5)']); g.fillRect(90, 390, 340, 330); g.restore();
  round(g, 138, 658, 238, 74, 26, lin(g, 0, 658, 0, 732, [0, L[3]], [.4, L[0]], [1, L[1]])); round(g, 118, 722, 276, 92, 14, lin(g, 0, 722, 0, 814, [0, L[1]], [1, L[2]]));
  for (const x of [72, 368]) { round(g, x, 596, 74, 218, 20, lin(g, x, 0, x + 74, 0, [0, L[1]], [.4, L[0]], [1, L[2]])); round(g, x - 8, 574, 90, 62, 30, lin(g, 0, 574, 0, 636, [0, L[3]], [.5, L[0]], [1, L[1]])); g.strokeStyle = 'rgba(70,34,12,.4)'; g.lineWidth = 2; g.beginPath(); g.arc(x + 37, 606, 17, 0, TAU); g.stroke(); for (let i = 0; i < 9; i++) oval(g, x + 37, 654 + i * 18, 3, 3, '#D9B06C'); }
  g.save(); g.translate(262, 622); g.rotate(-.1); round(g, -58, -48, 116, 98, 20, lin(g, 0, -48, 0, 50, [0, '#E8DCC0'], [1, '#C4B28C'])); g.strokeStyle = 'rgba(96,120,102,.8)'; g.lineWidth = 6; for (const x of [-28, 0, 28]) { g.beginPath(); g.moveTo(x, -44); g.lineTo(x, 46); g.stroke(); } g.restore();
  // side table with books and a cup, and a floor lamp
  groundShade(g, 498, 846, 96, 20, .45); wood(g, 436, 668, 126, 14, '#6A4225', r); box(g, 436, 668, 126, 3, 'rgba(255,220,170,.4)'); g.strokeStyle = '#4C2D17'; g.lineWidth = 9; g.beginPath(); g.moveTo(498, 682); g.lineTo(498, 806); g.moveTo(498, 800); g.lineTo(456, 842); g.moveTo(498, 800); g.lineTo(540, 842); g.stroke(); [['#7C2F2B', 80], ['#D8CDB4', 74], ['#2E4A62', 66]].forEach(([c, w], i) => { box(g, 446 + i * 3, 651 - i * 16, w, 15, c); box(g, 446 + i * 3, 651 - i * 16, w, 2, 'rgba(255,255,255,.25)'); }); round(g, 530, 638, 26, 30, 6, '#F1ECDF');
  g.strokeStyle = '#B08A45'; g.lineWidth = 8; g.beginPath(); g.moveTo(46, 838); g.lineTo(46, 336); g.stroke(); oval(g, 46, 842, 48, 11, '#8C6B34'); glow(g, 46, 350, 330, 'rgba(255,214,140,.55)', 'rgba(255,205,120,0)'); poly(g, lin(g, 0, 236, 0, 352, [0, '#F7E6BE'], [1, '#FFF4D8']), 4, 236, 88, 236, 122, 352, -30, 352);
  plant(g, 810, 836, 158, r, ['#E9E2D5', '#B4A78F']); glow(g, 1054, 300, 520, 'rgba(255,250,228,.3)', 'rgba(255,250,228,0)'); vignette(g, .24);
}

function beach(g) {
  const r = seeded(5), hz = 452; box(g, 0, 0, W, hz + 4, lin(g, 0, 0, 0, hz, [0, '#4FA8DC'], [.5, '#93CFEB'], [1, '#E9F5EE'])); glow(g, 940, 150, 420, 'rgba(255,250,220,.85)', 'rgba(255,250,220,0)'); oval(g, 940, 150, 42, 42, '#FFFDF0');
  const cloud = (x, y, s) => { for (let i = 0; i < 26; i++) { const a = (r() - .5) * 2, px = x + a * s * 1.5, py = y - (1 - a * a) * s * .46 * r(); glow(g, px, py, s * (.3 + r() * .24), 'rgba(255,255,255,.62)', 'rgba(255,255,255,0)'); } glow(g, x, y + s * .12, s * .8, 'rgba(150,190,214,.17)', 'rgba(150,190,214,0)'); };
  cloud(300, 210, 120); cloud(690, 120, 86); cloud(1130, 292, 104); cloud(80, 330, 80); cloud(560, 330, 66);
  // far islands
  for (const [x, w, h, c] of [[150, 330, 74, '#8FB7BE'], [392, 210, 44, '#A5C8CB'], [1040, 300, 58, '#93BBC0']]) { g.fillStyle = c; g.beginPath(); g.moveTo(x - w / 2, hz + 2); for (let i = 0; i <= 24; i++) { const t = i / 24; g.lineTo(x - w / 2 + w * t, hz + 2 - Math.sin(t * Math.PI) ** .8 * h * (.8 + .2 * Math.sin(t * 13 + x))); } g.closePath(); g.fill(); }
  box(g, 0, hz, W, 260, lin(g, 0, hz, 0, 700, [0, '#2B86AE'], [.35, '#3CA9BD'], [.75, '#7DD2CB'], [1, '#BFE9DC']));
  for (let i = 0; i < 420; i++) { const t = r() ** 1.5, y = hz + 4 + t * 215, w = 12 + t * 80 * (.4 + r()), near = 1 - Math.min(1, Math.abs((i % 2 ? 940 : r() * W) - 940) / 700), x = i % 2 ? 940 + (r() - .5) * (180 + t * 460) : r() * W; g.fillStyle = r() < .62 ? `rgba(255,255,255,${.12 + .3 * near * r()})` : 'rgba(18,96,130,.16)'; g.beginPath(); g.ellipse(x, y, w / 2, .9 + t * 2.3, 0, 0, TAU); g.fill(); }
  // sand, wet edge and foam
  const edge = (o, a) => { g.beginPath(); g.moveTo(0, 668 + o); for (let x = 0; x <= W; x += 16) g.lineTo(x, 672 + o + Math.sin(x * .0062 + a) * 20 + Math.sin(x * .019 + a * 2) * 6 - x * .018); }; const down = c => { g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fillStyle = c; g.fill(); };
  edge(-16, .7); down('rgba(255,255,255,.55)'); edge(0, .7); down('#CDB487'); edge(3, .7); g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 9; g.stroke(); edge(14, .75); g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 5; g.stroke();
  edge(54, 1); down(lin(g, 0, 690, 0, H, [0, '#E2CC9E'], [.3, '#EFDDB5'], [1, '#E6CE9F']));
  for (let i = 0; i < 6500; i++) { const y = 726 + r() * (H - 726), k = (y - 700) / 260; g.fillStyle = r() < .5 ? 'rgba(140,104,56,.18)' : 'rgba(255,250,232,.32)'; g.fillRect(r() * W, y, 1 + k * 2, 1 + k * 1.4); } for (let i = 0; i < 44; i++) { const x = r() * W, y = 756 + r() * 190; oval(g, x, y, 40 + r() * 70, 5 + r() * 6, 'rgba(150,112,62,.09)', -.05); oval(g, x + 4, y - 6, 36 + r() * 60, 4, 'rgba(255,250,230,.17)', -.05); }
  // foam again over the sand edge
  for (let i = 0; i < 300; i++) { const x = r() * W; oval(g, x, 674 + Math.sin(x * .0062 + .7) * 20 + Math.sin(x * .019 + 1.4) * 6 - x * .018 + (r() - .5) * 13, 1.5 + r() * 4, 1.2 + r() * 2.4, 'rgba(255,255,255,.8)'); }
  // sunshade with two empty beach chairs at the right
  groundShade(g, 1090, 872, 230, 32, .3); g.save(); g.translate(1096, 860); g.rotate(.08); box(g, -5, -372, 10, 374, '#EFE7D6'); const cols = ['#F7F1E4', '#F0876B']; for (let i = 0; i < 8; i++) { const a = -200 + i * 50, b = a + 50; g.fillStyle = cols[i % 2]; g.beginPath(); g.moveTo(0, -454); g.quadraticCurveTo(a * .82, -432, a, -334); g.quadraticCurveTo((a + b) / 2, -350, b, -334); g.quadraticCurveTo(b * .82, -432, 0, -454); g.fill(); } g.fillStyle = lin(g, -200, 0, 200, 0, [0, 'rgba(80,40,20,.2)'], [.5, 'rgba(255,255,255,.08)'], [1, 'rgba(255,255,255,.12)']); g.beginPath(); g.moveTo(0, -454); g.quadraticCurveTo(-164, -432, -200, -334); g.lineTo(200, -334); g.quadraticCurveTo(164, -432, 0, -454); g.fill(); oval(g, 0, -457, 6, 6, '#EFE7D6'); g.restore();
  for (const x of [962, 1132]) { g.strokeStyle = '#B98A56'; g.lineWidth = 9; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, 868); g.lineTo(x + 106, 752); g.moveTo(x + 24, 790); g.lineTo(x + 104, 868); g.stroke(); poly(g, '#5FB7B4', x + 4, 806, x + 66, 824, x + 128, 716, x + 66, 700); for (let i = 1; i < 4; i++) { const t = i / 4; g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 6; g.beginPath(); g.moveTo(x + 4 + 62 * t, 806 + 18 * t); g.lineTo(x + 66 + 62 * t, 700 + 16 * t); g.stroke(); } g.lineCap = 'butt'; }
  // palm at the left
  const top = [196, 196]; g.lineCap = 'round'; for (let i = 0; i < 46; i++) { const t = i / 45, x = 30 + (top[0] - 30) * Math.sin(t * Math.PI / 2), y = 900 - (900 - top[1]) * t; oval(g, x, y, 27 - t * 13, 12, i % 2 ? '#A37B52' : '#8E6842'); oval(g, x - 7, y - 2, 9 - t * 4, 7, 'rgba(255,226,180,.2)'); } g.lineCap = 'butt';
  const frond = (a, l, c) => { const n = 30, sx = top[0], sy = top[1], ex = Math.cos(a) * l, ey = Math.sin(a) * l; g.strokeStyle = '#4C7A3A'; g.lineWidth = 5; g.beginPath(); g.moveTo(sx, sy); g.quadraticCurveTo(sx + ex * .55, sy + ey * .6 - l * .22, sx + ex, sy + ey + l * .24); g.stroke(); for (let i = 3; i < n; i++) { const t = i / n, q = 1 - t, x = q * q * sx + 2 * q * t * (sx + ex * .55) + t * t * (sx + ex), y = q * q * sy + 2 * q * t * (sy + ey * .6 - l * .22) + t * t * (sy + ey + l * .24), len = l * .34 * Math.sin(Math.PI * (t * .82 + .16)); for (const s of [-1, 1]) leaf(g, x, y, len, 8, Math.PI / 2 + (Math.cos(a) >= 0 ? -.5 : .5) + s * .42, c[i % c.length]); } };
  const G = ['#3F8A46', '#2F7139', '#5BA552'], D = ['#2B6335', '#24552E', '#377640']; [-2.75, -.45, 3.3, .1].forEach(a => frond(a, 290, D)); [-2.2, -1.1, -1.65, 2.75, .5].forEach(a => frond(a, 262, G)); for (const [x, y] of [[182, 214], [206, 222], [194, 232]]) { oval(g, x, y, 15, 17, '#7A5230'); oval(g, x - 4, y - 5, 5, 5, 'rgba(255,230,190,.35)'); }
  // shells and a starfish
  for (const [x, y, a] of [[330, 900, .3], [470, 872, 1]]) { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = '#F6D6C2'; g.beginPath(); g.arc(0, 0, 20, Math.PI, 0); g.quadraticCurveTo(8, 14, 0, 16); g.quadraticCurveTo(-8, 14, -20, 0); g.fill(); g.strokeStyle = 'rgba(170,96,70,.5)'; g.lineWidth = 1.8; for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(0, 13); g.lineTo(i * 6, -17 + Math.abs(i) * 3); g.stroke(); } g.restore(); }
  g.fillStyle = '#EE9A68'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5 + .2, q = i % 2 ? 10 : 29; g.lineTo(806 + Math.cos(a) * q, 906 + Math.sin(a) * q * .72); } g.closePath(); g.fill();
}

function pastel(g) {
  const r = seeded(41), fl = 760; box(g, 0, 0, W, fl, lin(g, 0, 0, 0, fl, [0, '#FBE1E6'], [1, '#FCEBE6'])); for (let y = 0; y < 15; y++) for (let x = 0; x < 21; x++) oval(g, 32 + x * 62 + (y % 2) * 31, 30 + y * 50, 4.5, 4.5, 'rgba(255,255,255,.75)');
  // lower wall in soft panels
  box(g, 0, 560, W, 200, '#FFF8F3'); for (let x = 0; x < W; x += 64) { box(g, x, 566, 2, 160, 'rgba(210,170,165,.4)'); box(g, x + 2, 566, 2, 160, '#FFFFFF'); } box(g, 0, 552, W, 15, '#FFFFFF'); box(g, 0, 566, W, 4, 'rgba(200,150,150,.32)'); box(g, 0, 726, W, 34, '#FFFFFF'); box(g, 0, 724, W, 3, 'rgba(200,150,150,.3)');
  box(g, 0, fl, W, H - fl, '#EBCFAE'); floorBoards(g, fl, ['#EED6B8', '#F3DEC3', '#E8CDAB'], r);
  // window with curtains
  outside(g, 506, 116, 268, 300, r); cloudShape(560, 190, 30); cloudShape(690, 236, 24); g.strokeStyle = '#FFFFFF'; g.lineWidth = 18; g.strokeRect(506, 116, 268, 300); g.lineWidth = 9; g.beginPath(); g.moveTo(640, 116); g.lineTo(640, 416); g.moveTo(506, 262); g.lineTo(774, 262); g.stroke(); box(g, 482, 418, 316, 18, '#FFFFFF'); box(g, 482, 434, 316, 5, 'rgba(190,140,140,.32)'); curtain(g, 446, 84, 78, 380, ['#D9EBDD', '#B9D6C3'], r, 1); curtain(g, 756, 84, 78, 380, ['#D9EBDD', '#B9D6C3'], r, -1); round(g, 426, 72, 428, 14, 7, '#E3B98A'); oval(g, 424, 79, 14, 14, '#F2C6C9'); oval(g, 856, 79, 14, 14, '#F2C6C9');
  function cloudShape(x, y, s, c = 'rgba(255,255,255,.92)') { oval(g, x, y, s, s * .8, c); oval(g, x - s, y + s * .25, s * .72, s * .56, c); oval(g, x + s, y + s * .22, s * .8, s * .6, c); round(g, x - s * 1.6, y + s * .2, s * 3.3, s * .62, s * .3, c); }
  // pompom garland
  const pc = ['#F6A9B4', '#FBD38D', '#A9D8C5', '#B9C7EF', '#E2BCE6']; for (const [x0, x1] of [[-20, 430], [850, 1300]]) { g.strokeStyle = '#D9B79A'; g.lineWidth = 3; g.beginPath(); g.moveTo(x0, 40); g.quadraticCurveTo((x0 + x1) / 2, 150, x1, 40); g.stroke(); for (let i = 1; i < 10; i++) { const t = i / 10, q = 1 - t, x = q * q * x0 + 2 * q * t * (x0 + x1) / 2 + t * t * x1, y = q * q * 40 + 2 * q * t * 150 + t * t * 40; oval(g, x, y + 12, 18, 18, pc[i % 5]); for (let k = 0; k < 26; k++) { const a = r() * TAU, d = 12 + r() * 9; oval(g, x + Math.cos(a) * d, y + 12 + Math.sin(a) * d, 2.6, 2.6, k % 3 ? pc[i % 5] : 'rgba(255,255,255,.55)'); } } }
  // shelves with toys and books
  const PB = ['#F4B6BE', '#FBD9A2', '#B5DCCB', '#BECBF0', '#E4C6E9', '#FFF3E3', '#F7C7A6'], shelf = (x, y, w) => { box(g, x + 6, y + 14, w - 4, 12, 'rgba(190,130,120,.2)'); box(g, x, y, w, 16, '#E9C39A'); box(g, x, y, w, 4, '#F8DDBC'); };
  const bear = (x, y, s, c, c2) => { oval(g, x, y - s * .55, s * .58, s * .58, c); oval(g, x, y - s * .5, s * .36, s * .38, c2); for (const q of [-1, 1]) { oval(g, x + q * s * .42, y - s * 1.72, s * .2, s * .2, c); oval(g, x + q * s * .42, y - s * 1.72, s * .11, s * .11, c2); oval(g, x + q * s * .56, y - s * .7, s * .18, s * .34, c, q * -.5); oval(g, x + q * s * .4, y - s * .1, s * .25, s * .2, c); oval(g, x + q * s * .4, y - s * .09, s * .13, s * .11, c2); } oval(g, x, y - s * 1.36, s * .56, s * .5, c); oval(g, x, y - s * 1.22, s * .24, s * .18, c2); for (const q of [-1, 1]) { oval(g, x + q * s * .22, y - s * 1.42, s * .055, s * .065, '#4A3630'); oval(g, x + q * s * .36, y - s * 1.26, s * .08, s * .05, 'rgba(244,150,150,.6)'); } oval(g, x, y - s * 1.28, s * .07, s * .05, '#4A3630'); };
  const bunny = (x, y, s) => { for (const q of [-1, 1]) { oval(g, x + q * s * .2, y - s * 2.1, s * .14, s * .46, '#FFFFFF', q * .12); oval(g, x + q * s * .2, y - s * 2.08, s * .07, s * .33, '#F9C9CF', q * .12); } oval(g, x, y - s * .55, s * .5, s * .56, '#FFFFFF'); oval(g, x, y - s * 1.35, s * .48, s * .44, '#FFFFFF'); for (const q of [-1, 1]) { oval(g, x + q * s * .18, y - s * 1.38, s * .05, s * .06, '#5B4540'); oval(g, x + q * s * .3, y - s * 1.24, s * .09, s * .055, 'rgba(246,160,170,.65)'); oval(g, x + q * s * .32, y - s * .08, s * .22, s * .15, '#FFFFFF'); } oval(g, x, y - s * 1.27, s * .05, s * .04, '#F08E9B'); poly(g, '#A9D8C5', x - s * .3, y - s * 1.02, x, y - s * .9, x - s * .3, y - s * .78); poly(g, '#A9D8C5', x + s * .3, y - s * 1.02, x, y - s * .9, x + s * .3, y - s * .78); oval(g, x, y - s * .9, s * .08, s * .08, '#7FC0A7'); };
  shelf(50, 330, 330); books(g, 62, 330, 128, 94, r, PB); bear(250, 332, 54, '#E3B88C', '#F8E3C8'); plant(g, 336, 330, 40, r, ['#F6B8C0', '#E2959F'], ['#7DBB91', '#9ACFA6', '#6BAA82']);
  shelf(50, 502, 330); plant(g, 96, 502, 46, r, ['#FFF7EE', '#E5CFBB'], ['#7DBB91', '#9ACFA6', '#6BAA82']); bunny(184, 504, 52); books(g, 238, 502, 132, 92, r, PB);
  shelf(906, 330, 324); books(g, 1086, 330, 132, 94, r, PB); round(g, 922, 262, 70, 68, 14, '#BECBF0'); oval(g, 957, 262, 35, 8, '#A7B7E6'); for (let i = 0; i < 6; i++) { box(g, 932 + i * 9, 208 + (i % 3) * 9, 6, 56, pc[i % 5]); poly(g, '#F5DDBE', 932 + i * 9, 208 + (i % 3) * 9, 938 + i * 9, 208 + (i % 3) * 9, 935 + i * 9, 197 + (i % 3) * 9); } bear(1040, 332, 44, '#F2C6CB', '#FFF1EE');
  // round frames: a rainbow and a flower
  for (const [x, y] of [[980, 446], [1146, 446]]) { oval(g, x + 5, y + 7, 66, 66, 'rgba(190,130,120,.22)'); oval(g, x, y, 66, 66, '#E9C39A'); oval(g, x, y, 56, 56, '#FFFDF8'); } g.lineWidth = 8; ['#F4A7B1', '#FBD08A', '#A9D8C5', '#B4C4EF'].forEach((c, i) => { g.strokeStyle = c; g.beginPath(); g.arc(980, 466, 40 - i * 8, Math.PI, 0); g.stroke(); }); oval(g, 941, 468, 13, 9, '#EDF1FA'); oval(g, 1019, 468, 13, 9, '#EDF1FA'); for (let i = 0; i < 8; i++) oval(g, 1146 + Math.cos(i * TAU / 8) * 23, 446 + Math.sin(i * TAU / 8) * 23, 13, 13, '#F6B2BE'); oval(g, 1146, 446, 15, 15, '#FBD08A');
  // bed at the left, soft chair cushions, rug
  groundShade(g, 170, 880, 300, 46, .2); round(g, -60, 566, 70, 300, 24, '#F0C9A0'); round(g, -40, 690, 420, 150, 30, lin(g, 0, 690, 0, 840, [0, '#FFFFFF'], [1, '#F1DDDC'])); round(g, 60, 676, 330, 172, 34, lin(g, 0, 676, 0, 848, [0, '#CFE6DA'], [1, '#A9CEBC'])); for (let y = 0; y < 3; y++) for (let x = 0; x < 6; x++) oval(g, 98 + x * 52 + (y % 2) * 22, 712 + y * 46, 7, 7, 'rgba(255,255,255,.75)'); round(g, -26, 630, 118, 86, 28, '#F8C3C9'); round(g, 44, 646, 96, 74, 26, '#FCE3AE'); for (const x of [30, 340]) box(g, x, 838, 16, 42, '#DDB083');
  oval(g, 660, 890, 330, 58, '#F6BCC4'); oval(g, 660, 889, 286, 48, '#FCE0AE'); oval(g, 660, 888, 236, 38, '#BFE0D1'); oval(g, 660, 887, 182, 28, '#C9D4F4'); oval(g, 660, 886, 124, 18, '#FFF8F2');
  // small drawers with a lamp at the right
  groundShade(g, 1120, 868, 190, 30, .22); round(g, 976, 640, 288, 212, 16, lin(g, 0, 640, 0, 852, [0, '#FFFFFF'], [1, '#F4E4DF'])); round(g, 962, 628, 316, 22, 10, '#E9C39A'); [['#F9D0D5', 664], ['#CFE6DA', 726], ['#D3DCF6', 788]].forEach(([c, y]) => { round(g, 994, y, 252, 52, 12, c); oval(g, 1120, y + 26, 11, 11, '#E3B98A'); }); for (const x of [990, 1230]) box(g, x, 850, 16, 24, '#DDB083');
  glow(g, 1204, 540, 210, 'rgba(255,232,170,.7)', 'rgba(255,232,170,0)'); oval(g, 1204, 606, 32, 24, '#F6B8C0'); box(g, 1199, 566, 10, 24, '#E3B98A'); poly(g, '#FFF3CF', 1172, 498, 1236, 498, 1262, 570, 1146, 570); bunny(1034, 630, 46); glow(g, 640, 260, 480, 'rgba(255,255,255,.34)', 'rgba(255,255,255,0)');
}

function classroom(g) {
  const r = seeded(77), fl = 700; box(g, 0, 0, W, fl, lin(g, 0, 0, 0, fl, [0, '#F6EBD2'], [1, '#EFDFBF'])); box(g, 0, 560, W, 140, '#A8C6B4'); box(g, 0, 552, W, 10, '#FFFDF5'); box(g, 0, 676, W, 24, '#F7F1E2'); box(g, 0, 698, W, 4, 'rgba(0,0,0,.25)'); box(g, 0, 0, W, 20, '#FFFDF6'); box(g, 0, 20, W, 5, 'rgba(120,90,40,.18)');
  floorBoards(g, fl, ['#D9B483', '#E0BE90', '#D1AA78'], r);
  // the board, with chalk shapes only
  box(g, 350, 100, 596, 356, 'rgba(90,60,20,.2)'); wood(g, 340, 86, 600, 360, '#A97443', r); box(g, 358, 104, 564, 324, lin(g, 358, 104, 922, 428, [0, '#2F6350'], [.5, '#38705B'], [1, '#295746'])); for (let i = 0; i < 44; i++) { g.strokeStyle = `rgba(255,255,255,${.014 + r() * .03})`; g.lineWidth = 16 + r() * 30; const x = 380 + r() * 500, y = 124 + r() * 280; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 40, y - 16, Math.min(905, x + 110), y + 8); g.stroke(); }
  const chalk = (c, f) => { g.strokeStyle = c; g.lineWidth = 4; g.lineJoin = 'round'; g.beginPath(); f(); g.stroke(); }; chalk('rgba(255,255,250,.85)', () => { g.moveTo(420, 260); g.lineTo(482, 156); g.lineTo(544, 260); g.closePath(); }); chalk('rgba(255,222,130,.85)', () => g.arc(626, 210, 50, 0, TAU)); chalk('rgba(255,222,130,.6)', () => { g.moveTo(626, 210); g.lineTo(676, 210); }); chalk('rgba(160,214,240,.85)', () => { g.rect(724, 168, 78, 78); g.moveTo(724, 168); g.lineTo(752, 142); g.lineTo(830, 142); g.lineTo(830, 220); g.lineTo(802, 246); g.moveTo(802, 168); g.lineTo(830, 142); });
  chalk('rgba(255,255,250,.8)', () => { g.moveTo(410, 300); g.lineTo(410, 402); g.lineTo(600, 402); }); chalk('rgba(250,170,150,.9)', () => { g.moveTo(414, 396); g.bezierCurveTo(470, 392, 500, 330, 584, 312); }); [['rgba(160,214,240,.75)', 34], ['rgba(255,222,130,.75)', 62], ['rgba(250,170,150,.75)', 48], ['rgba(170,226,180,.75)', 80]].forEach(([c, h], i) => box(g, 680 + i * 46, 402 - h, 30, h, c)); chalk('rgba(255,255,250,.8)', () => { g.moveTo(664, 402); g.lineTo(872, 402); });
  wood(g, 340, 440, 600, 16, '#B98350', r); box(g, 340, 454, 600, 5, 'rgba(0,0,0,.28)'); [['#FFFFFF', 420], ['#FFDE82', 462], ['#FAAA96', 500]].forEach(([c, x]) => round(g, x, 432, 32, 8, 4, c)); box(g, 800, 422, 74, 19, '#5E6B78'); box(g, 800, 436, 74, 6, '#D9D2C2');
  // clock without numbers
  oval(g, 1012, 110, 48, 48, 'rgba(90,60,20,.2)'); oval(g, 1008, 104, 48, 48, '#E5793F'); oval(g, 1008, 104, 39, 39, '#FFFEFA'); for (let i = 0; i < 12; i++) { const a = i * TAU / 12; oval(g, 1008 + Math.cos(a) * 31, 104 + Math.sin(a) * 31, i % 3 ? 1.8 : 3.2, i % 3 ? 1.8 : 3.2, '#4A545E'); } g.strokeStyle = '#1D2127'; g.lineCap = 'round'; g.lineWidth = 5; g.beginPath(); g.moveTo(1008, 104); g.lineTo(990, 91); g.stroke(); g.lineWidth = 3.4; g.beginPath(); g.moveTo(1008, 104); g.lineTo(1027, 82); g.stroke(); g.lineCap = 'butt'; oval(g, 1008, 104, 4, 4, '#E5793F');
  // windows at the left
  for (const y of [70]) { outside(g, 46, y, 232, 400, r); g.strokeStyle = '#FFFDF5'; g.lineWidth = 17; g.strokeRect(46, y, 232, 400); g.lineWidth = 8; g.beginPath(); g.moveTo(162, y); g.lineTo(162, y + 400); g.moveTo(46, y + 134); g.lineTo(278, y + 134); g.stroke(); box(g, 24, y + 402, 276, 18, '#FFFDF5'); box(g, 24, y + 418, 276, 5, 'rgba(120,90,40,.25)'); } plant(g, 92, 472, 58, r, ['#E98A5B', '#BE6438']); plant(g, 222, 472, 46, r, ['#7CB6C9', '#558FA3']);
  // cork board with coloured paper
  box(g, 1010, 196, 240, 250, 'rgba(90,60,20,.2)'); wood(g, 1000, 184, 240, 250, '#A97443', r); box(g, 1012, 196, 216, 226, '#D8AE77'); for (let i = 0; i < 700; i++) box(g, 1012 + r() * 214, 196 + r() * 224, 2, 2, r() < .5 ? 'rgba(120,76,30,.3)' : 'rgba(255,232,190,.35)');
  const paper = (x, y, w, h, a, c, f) => { g.save(); g.translate(x, y); g.rotate(a); box(g, 3, 4, w, h, 'rgba(90,50,10,.25)'); box(g, 0, 0, w, h, c); f && f(w, h); oval(g, w / 2, 7, 5, 5, '#D6453D'); oval(g, w / 2 - 1.5, 5.5, 1.7, 1.7, '#FFD6D0'); g.restore(); };
  paper(1026, 212, 84, 92, -.05, '#FFFDF6', (w, h) => { oval(g, w / 2, h * .5, 17, 17, '#FFD35C'); for (let i = 0; i < 8; i++) { g.strokeStyle = '#FFB53A'; g.lineWidth = 4; g.beginPath(); g.moveTo(w / 2 + Math.cos(i * TAU / 8) * 22, h * .5 + Math.sin(i * TAU / 8) * 22); g.lineTo(w / 2 + Math.cos(i * TAU / 8) * 31, h * .5 + Math.sin(i * TAU / 8) * 31); g.stroke(); } }); paper(1128, 208, 82, 76, .06, '#BFE3EE', (w, h) => { poly(g, '#5C9A63', 8, h - 8, 30, 26, 52, h - 8); poly(g, '#3F7A4F', 36, h - 8, 56, 34, 74, h - 8); }); paper(1032, 322, 72, 82, .05, '#FBD0C2', (w, h) => { for (let i = 0; i < 5; i++) oval(g, w / 2 + Math.cos(i * TAU / 5) * 13, h * .5 + Math.sin(i * TAU / 5) * 13, 9, 9, '#E5695A'); oval(g, w / 2, h * .5, 7, 7, '#FFE08A'); }); paper(1120, 304, 92, 96, -.04, '#FFF0B8', (w, h) => { poly(g, '#7CB6C9', 18, 46, 46, 22, 74, 46); box(g, 24, 46, 44, 38, '#E98A5B'); box(g, 40, 60, 13, 24, '#7A4C2B'); });
  // low bookcase at the right, with globe
  groundShade(g, 1090, 748, 230, 26, .3); wood(g, 906, 520, 360, 220, '#C08E58', r); for (let i = 0; i < 2; i++) { const y = 540 + i * 98; box(g, 922, y, 328, 82, '#7B552F'); const C = ['#D6594C', '#3F7FB5', '#F0B13C', '#5C9A63', '#8E6BB0', '#F1E6CE', '#E98A5B']; books(g, 926, y + 82, i ? 200 : 206, 76, r, C); if (i) books(g, 1136, y + 82, 108, 70, r, C); else { round(g, 1146, y + 26, 92, 56, 4, '#E8B04A'); box(g, 1146, y + 42, 92, 4, 'rgba(120,70,10,.35)'); box(g, 1178, y + 34, 28, 6, '#8C5A1E'); } box(g, 922, y, 328, 12, 'rgba(40,20,4,.4)'); } wood(g, 896, 508, 380, 16, '#D19D66', r); box(g, 896, 508, 380, 3, 'rgba(255,240,210,.5)'); globe(g, 1206, 508, 34); [['#3F7FB5', 96], ['#F0B13C', 84], ['#D6594C', 90]].forEach(([c, w], i) => box(g, 924 + i * 4, 492 - i * 16, w, 15, c)); round(g, 1070, 466, 40, 42, 4, '#7CB6C9'); ['#E5793F', '#F0B13C', '#5C9A63', '#D6594C'].forEach((c, i) => { box(g, 1075 + i * 8, 430 + (i % 2) * 8, 6, 40, c); poly(g, '#F3DDBB', 1075 + i * 8, 430 + (i % 2) * 8, 1081 + i * 8, 430 + (i % 2) * 8, 1078 + i * 8, 420 + (i % 2) * 8); });
  // empty desks and chairs
  const desk = (x, y, s) => { groundShade(g, x, y + 128 * s, 170 * s, 22 * s, .34); const leg = '#7E8A92'; for (const q of [-1, 1]) { box(g, x + q * 118 * s - 5 * s, y + 18 * s, 10 * s, 112 * s, leg); box(g, x + q * 92 * s - 4 * s, y + 18 * s, 8 * s, 84 * s, '#69747B'); } round(g, x - 60 * s, y - 62 * s, 120 * s, 56 * s, 12 * s, lin(g, 0, y - 62 * s, 0, y - 6 * s, [0, '#F0A05C'], [1, '#D97F3C'])); for (const q of [-1, 1]) box(g, x + q * 40 * s - 4 * s, y - 14 * s, 8 * s, 24 * s, leg); wood(g, x - 136 * s, y, 272 * s, 20 * s, '#E3BE8B', r); box(g, x - 136 * s, y, 272 * s, 4 * s, 'rgba(255,248,226,.7)'); box(g, x - 124 * s, y + 20 * s, 248 * s, 16 * s, '#B98E5C'); };
  desk(150, 640, .8); desk(150, 778, 1.12); desk(1130, 790, 1.12); [['#D6594C', 70], ['#3F7FB5', 62]].forEach(([c, w], i) => box(g, 106 + i * 4, 763 - i * 15, w, 14, c)); round(g, 1168, 744, 34, 46, 4, '#8E6BB0'); ['#F0B13C', '#5C9A63', '#E5793F'].forEach((c, i) => box(g, 1173 + i * 9, 716 + (i % 2) * 8, 6, 34, c)); box(g, 1052, 780, 78, 8, '#FFFDF6'); box(g, 1052, 787, 78, 3, 'rgba(0,0,0,.18)');
  glow(g, 162, 260, 480, 'rgba(255,252,232,.34)', 'rgba(255,252,232,0)'); vignette(g, .16);
}

export const BACKGROUNDS = [
  { id: 'library', name: 'Library', draw: library }, { id: 'study', name: 'Study', draw: study }, { id: 'beach', name: 'Beach', draw: beach },
  { id: 'pastel', name: 'Pastel room', draw: pastel }, { id: 'classroom', name: 'Classroom', draw: classroom },
];
const made = new Map();
export function paintBackground(id) {
  if (made.has(id)) return made.get(id);
  const b = BACKGROUNDS.find(x => x.id === id); if (!b) return null;
  const c = document.createElement('canvas'); c.width = W; c.height = H; b.draw(c.getContext('2d')); made.set(id, c); return c;
}
// fills w x h with the middle of the picture, never squeezed
export function coverDraw(g, img, w, h) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, k = Math.max(w / iw, h / ih);
  g.imageSmoothingQuality = 'high'; g.drawImage(img, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k);
}
