// Writing on top of what the teacher shares (a screen, a video, an item from the media library). Everybody in the room can write, live.
//  - It is kept in memory only, on each device, and it is gone when the sharing stops or the class ends. Nothing here is ever saved.
//  - Places are kept as 0..1 of the picture, so the writing sits on the same spot on every screen.
//  - The teacher's messages travel on her own channel; a student's only count when they come from a seat on her list. A student can only rub out their own lines.
//  - Draw: the layer takes the touches. Use: they go through to the game or the video. The teacher chooses; she can also let the students choose for themselves.
import { h, uuid, throttle } from './util.js';
import { iconEl } from './icons.js';

const COLORS = [['Red', '#D62F2F'], ['Blue', '#1F5FBF'], ['Green', '#1F8A4C'], ['Orange', '#E8730C'], ['Black', '#1D2127'], ['White', '#FFFFFF']];
const MAX_STROKES = 1500, MAX_NUMS = 3000, PIECE = 40000, ERASE = 0.018;
const okId = x => typeof x === 'string' && /^[\w-]{4,40}$/.test(x), r4 = v => Math.round(v * 1e4) / 1e4;
const nums = p => Array.isArray(p) && p.length <= MAX_NUMS && p.length % 2 === 0 && p.every(v => Number.isFinite(v) && v >= -0.5 && v <= 1.5);
export function cleanStroke(x, by) {
  if (!x || !okId(x.id) || !nums(x.p) || !/^#[0-9a-f]{6}$/i.test(x.c) || !(x.t === 'pen' || x.t === 'hl')) return null;
  return { id: x.id, by, pg: Number.isInteger(x.pg) && x.pg >= 0 && x.pg < 1e5 ? x.pg : 0, t: x.t, c: x.c, p: x.p };
}

export class ShareInk {
  constructor(room) {
    this.room = room; this.map = new Map(); this.undoIds = []; this.tool = 'pen'; this.color = COLORS[0][1]; this.id = ''; this.on = false; this.free = false; this.own = null; this.cur = null; this.asked = 0;
    this.canvas = h('canvas', { class: 'rm-ink', 'aria-label': 'Writing on the shared picture' }); this.bar = h('div', { class: 'rm-inkbar', role: 'group', 'aria-label': 'Writing tools' });
    this.modes = h('div', { class: 'rm-modes' });
    const c = this.canvas; c.addEventListener('pointerdown', e => this.down(e)); c.addEventListener('pointermove', e => this.move(e)); for (const t of ['pointerup', 'pointercancel']) c.addEventListener(t, e => this.up(e));
    this.sendT = throttle(() => this.sendCur(), 85);
    this.ro = new ResizeObserver(() => this.fit());
  }
  destroy() { this.ro.disconnect(); this.close(); }

  // ---- one shared thing begins or ends
  open(info, box, target) {
    this.close(); this.id = info.id; this.box = box; this.target = target; const k = info.ink || {}; this.on = !!k.on; this.free = !!k.free; this.own = null;
    box.append(this.canvas, this.bar); this.ro.observe(box); if (target.tagName === 'VIDEO') for (const t of ['loadedmetadata', 'resize']) target.addEventListener(t, () => this.fit());
    this.draw(); this.fit(); if (!this.room.isTeacher && k.n) this.ask(true);
  }
  close() { this.ro.disconnect(); this.map.clear(); this.undoIds = []; this.cur = null; this.id = ''; this.box = this.target = null; this.asked = 0; this.odd = ''; this.canvas.remove(); this.bar.remove(); this.modes.replaceChildren(); this.barKey = this.modeKey = ''; }
  // what goes along with the share
  info() { return { on: this.on, free: this.free, n: this.count(), ...(this.layout() || {}) }; }
  count() { let n = 0; for (const s of this.map.values()) if (!s.live) n++; return n; }
  // an item from the library lays itself out to the size of its frame, so while there is writing every device uses the teacher's size and only scales it
  layout() { const b = this.box; if (!b || this.target.tagName !== 'IFRAME' || !(this.on || this.map.size)) return null; const w = Math.round(b.clientWidth), hh = Math.round(b.clientHeight); return w > 50 && hh > 50 ? { w, h: hh } : null; }

  // a student: the teacher's list came in again
  follow(info) {
    const k = info && info.ink; if (!k || info.id !== this.id) return;
    const was = [this.on, this.free, this.size && this.size.join()].join(); this.on = !!k.on; this.free = !!k.free; if (!this.free) this.own = null;
    this.size = Number.isFinite(k.w) && Number.isFinite(k.h) && k.w > 50 && k.h > 50 && k.w < 9000 && k.h < 9000 ? [k.w, k.h] : null;
    if ([this.on, this.free, this.size && this.size.join()].join() !== was) { this.draw(); this.fit(); }
    // lines that got lost on the way: when the number stays different, ask for all of them again
    const n = this.count(), odd = Number.isInteger(k.n) && k.n !== n ? k.n + ':' + n : ''; if (odd && odd === this.odd) this.ask(); this.odd = odd;
  }
  ask(now) { if (!now && Date.now() - this.asked < 5000) return; this.asked = Date.now(); this.room.signal({ k: 'inkask', sh: this.id }); }

  get canWrite() { const b = this.room.store.board; return this.room.isTeacher || !(b && b.locked); }
  get drawing() { return !!this.id && this.canWrite && (this.own === null || !this.free && !this.room.isTeacher ? this.on : this.own); }
  get page() { return this.room.inkPage(); }

  setMode(on) { if (this.room.isTeacher) { this.on = on; this.room.beat(); } else this.own = on; this.draw(); this.fit(); }
  setFree(v) { this.free = v; this.room.beat(); this.draw(); }

  // ---- buttons
  draw() {
    if (!this.id) return;
    const T = this.room.isTeacher, on = this.drawing; this.canvas.classList.toggle('on', on); this.bar.hidden = !on;
    const mk = [on, this.free, this.canWrite].join(); if (mk !== this.modeKey) {
      this.modeKey = mk; const b = (label, v) => h('button', { class: 'rm-mode', 'aria-pressed': String(on === v), onclick: () => this.setMode(v) }, label);
      this.modes.replaceChildren(...(T || (this.free && this.canWrite) ? [b('Write', true), b(T || this.target.tagName === 'IFRAME' ? 'Use' : 'Watch', false)] : []), ...(T ? [h('button', { class: 'rm-mode free', 'aria-pressed': String(this.free), title: 'Let students switch between writing and using it themselves', onclick: () => this.setFree(!this.free) }, 'Students choose')] : []));
    }
    const key = [this.tool, this.color, T].join(); if (key === this.barKey) return; this.barKey = key;
    const b = (ic, label, fn, sel) => h('button', { class: 'tbtn', title: label, 'aria-label': label, 'aria-pressed': sel === undefined ? null : String(sel), onclick: fn }, iconEl(ic, 22)), tool = (id, ic, label) => b(ic, label, () => { this.tool = id; this.draw(); }, this.tool === id);
    this.bar.replaceChildren(...[tool('pen', 'pen', 'Pen'), tool('hl', 'highlighter', 'Highlight'), tool('eraser', 'eraser', 'Eraser'),
      ...COLORS.map(([name, hex]) => h('button', { class: 'rm-icol', title: name, 'aria-label': name, 'aria-pressed': String(this.color === hex), onclick: () => { this.color = hex; if (this.tool === 'eraser') this.tool = 'pen'; this.draw(); } }, h('i', { style: { background: hex } }))),
      b('undo', 'Undo', () => this.undo()), T ? b('clear', 'Clear all writing', () => this.clear()) : null].filter(Boolean));
  }

  // ---- where the picture really is inside its box
  fit() {
    const b = this.box, t = this.target; if (!b) return;
    const W = b.clientWidth || 1000, H = b.clientHeight || 700; let r = { x: 0, y: 0, w: W, h: H };
    const inside = (w, hh) => { const k = Math.min(W / w, H / hh); return { x: (W - w * k) / 2, y: (H - hh * k) / 2, w: w * k, h: hh * k, k }; };
    if (t.tagName === 'VIDEO') { if (t.videoWidth && t.videoHeight) r = inside(t.videoWidth, t.videoHeight); }
    else if (t.tagName === 'IFRAME') {
      const s = !this.room.isTeacher && this.size, st = t.style;
      if (s) { r = inside(s[0], s[1]); Object.assign(st, { inset: 'auto', left: r.x + 'px', top: r.y + 'px', width: s[0] + 'px', height: s[1] + 'px', transformOrigin: '0 0', transform: `scale(${r.k})` }); }
      else if (st.transform) st.cssText = '';
    }
    const q = Math.min(2, window.devicePixelRatio || 1), c = this.canvas; Object.assign(c.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
    c.width = Math.max(1, Math.round(r.w * q)); c.height = Math.max(1, Math.round(r.h * q)); this.paint();
  }
  paint() { if (this.queued) return; this.queued = true; requestAnimationFrame(() => { this.queued = false; this.paintNow(); }); }
  paintNow() {
    const c = this.canvas, g = c.getContext('2d'), W = c.width, H = c.height, pg = this.page; if (!this.id) return;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = g.lineJoin = 'round';
    for (const s of this.map.values()) {
      if (s.pg !== pg || s.p.length < 2) continue;
      const p = s.p; g.globalAlpha = s.t === 'hl' ? 0.4 : 1; g.strokeStyle = s.c; g.lineWidth = (s.t === 'hl' ? 0.026 : 0.0052) * Math.max(W, H * 1.2);
      g.beginPath(); g.moveTo(p[0] * W, p[1] * H); if (p.length === 2) g.lineTo(p[0] * W + 0.1, p[1] * H); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] * W, p[i + 1] * H); g.stroke();
    }
    g.globalAlpha = 1;
  }

  // ---- writing
  at(e) { const r = this.canvas.getBoundingClientRect(); return [r4((e.clientX - r.left) / r.width), r4((e.clientY - r.top) / r.height)]; }
  down(e) {
    if (!this.drawing || this.cur || this.rub || (e.pointerType === 'mouse' && e.button)) return; e.preventDefault(); this.pid = e.pointerId; try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
    if (this.tool === 'eraser') { this.rub = true; return this.erase(this.at(e)); }
    this.begin(this.at(e)); this.paint();
  }
  begin(p) { if (this.map.size >= MAX_STROKES) return; this.cur = { id: uuid().slice(0, 13), by: this.room.me, pg: this.page, t: this.tool, c: this.color, p: [...p], live: true }; this.map.set(this.cur.id, this.cur); this.sent = 0; }
  move(e) {
    if (e.pointerId !== this.pid) return; if (this.rub) return this.erase(this.at(e)); const s = this.cur; if (!s) return;
    for (const ev of (e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e])) { const [x, y] = this.at(ev), n = s.p.length; if (Math.hypot(x - s.p[n - 2], y - s.p[n - 1]) > 0.0015) s.p.push(x, y); }
    if (s.p.length > MAX_NUMS - 200) { const last = s.p.slice(-2); this.finish(); this.begin(last); } else this.sendT();
    this.paint();
  }
  up(e) { if (e.pointerId !== this.pid) return; this.pid = undefined; this.rub = false; if (this.cur) this.finish(); }
  sendCur() { const s = this.cur; if (!s || s.p.length === this.sent) return; this.send({ add: { id: s.id, pg: s.pg, t: s.t, c: s.c, p: s.p.slice(this.sent) }, at: this.sent }); this.sent = s.p.length; }
  finish() { const s = this.cur; this.cur = null; s.live = false; this.undoIds.push(s.id); this.send({ full: { id: s.id, pg: s.pg, t: s.t, c: s.c, p: s.p } }); this.paint(); }        // (the whole line once more, so a lost message in between does not matter)
  erase([x, y]) {
    const T = this.room.isTeacher, gone = [], c = this.canvas, k = (c.height || 1) / (c.width || 1);
    for (const s of this.map.values()) { if (s.pg !== this.page || s.live || (!T && s.by !== this.room.me)) continue; const p = s.p, d = ERASE + (s.t === 'hl' ? 0.013 : 0); for (let i = 0; i < p.length; i += 2) if (Math.hypot(p[i] - x, (p[i + 1] - y) * k) < d || (i && near(p, i, x, y, k) < d)) { gone.push(s.id); break; } }
    if (gone.length) this.remove(gone);
  }
  remove(ids) { for (const id of ids) this.map.delete(id); this.undoIds = this.undoIds.filter(x => !ids.includes(x)); this.send({ del: ids.slice(0, 400) }); this.paint(); }
  undo() { let id; while ((id = this.undoIds.pop()) && !this.map.has(id)); if (id) this.remove([id]); }
  clear() { if (!this.room.isTeacher) return; this.map.clear(); this.undoIds = []; this.cur = null; this.send({ clear: 1 }); this.room.beat(); this.paint(); this.fit(); }

  // ---- messages
  send(x) { this.room.sendInk({ sh: this.id, ...x }); }
  take(from, m) {
    if (!m || m.sh !== this.id || !this.id) return;
    const T = from === 'teacher', b = this.room.store.board; if (!T && b && b.locked && !m.del) return;
    if (m.add) {
      const s = cleanStroke(m.add, from); if (!s) return; const old = this.map.get(s.id);
      if (!old) { if (this.map.size < MAX_STROKES) this.map.set(s.id, { ...s, live: true }); } else if (old.by === from && old.live && old.p.length + s.p.length <= MAX_NUMS) old.p.push(...s.p);
    } else if (m.full) { const s = cleanStroke(m.full, from), old = s && this.map.get(s.id); if (s && (old ? old.by === from : this.map.size < MAX_STROKES)) this.map.set(s.id, s); }
    else if (Array.isArray(m.del)) { for (const id of m.del.slice(0, 400)) { const s = this.map.get(id); if (s && (T || s.by === from)) this.map.delete(id); } }
    else if (m.clear && T) { this.map.clear(); this.cur = null; }
    else if (T && m.to === this.room.me && Array.isArray(m.set)) {        // everything so far, for one person who came in later
      if (m.first) for (const s of [...this.map.values()]) if (s !== this.cur) this.map.delete(s.id);
      for (const x of m.set.slice(0, MAX_STROKES)) { const s = cleanStroke(x, okId(x && x.by) ? x.by : 'teacher'); if (s) this.map.set(s.id, s); }
    }
    this.paint();
  }
  // the teacher: somebody asks for everything
  give(to) {
    if (Date.now() - ((this.gave ||= {})[to] || 0) < 2000) return; this.gave[to] = Date.now();
    let part = [], size = 0, first = 1; const go = () => { this.send({ to, set: part, first }); part = []; size = 0; first = 0; };
    for (const s of this.map.values()) { if (s.live) continue; const x = { id: s.id, by: s.by, pg: s.pg, t: s.t, c: s.c, p: s.p }; const n = s.p.length * 7 + 100; if (size + n > PIECE && part.length) go(); part.push(x); size += n; }
    go();
  }
}
function near(p, i, x, y, k) { const ax = p[i - 2], ay = p[i - 1] * k, dx = p[i] - ax, dy = p[i + 1] * k - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y * k - ay) * dy) / l)) : 0; return Math.hypot(x - ax - t * dx, y * k - ay - t * dy); }
