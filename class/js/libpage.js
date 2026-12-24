// An item from the media library as a page of the board. Its frame (another site) lies under the writing layers; the board only places it and scales it.
//  - Every device lays the item out in the same size (1280 wide) and scales that, so the writing sits on the same spot everywhere.
//  - The board cannot see into the frame. What the library's own viewer reports (page, playing, time) goes from the teacher's frame to everybody, and each student's frame is told to follow.
//  - The teacher's own address of an item never leaves her device.
import { h, toast } from './util.js';
import { iconEl } from './icons.js';
import { itemFrame, cleanShared, cleanState } from './libpick.js';

const WIDE = 1280, SILENT = 6000;
const inRoom = u => { const [a, b] = u.split('#'); return /[?&]embed=/.test(a) ? u : a + (a.includes('?') ? '&' : '?') + 'embed=room' + (b === undefined ? '' : '#' + b); };
export const pageHeight = x => Math.max(200, Math.min(6000, Math.round(10000 * x.h / x.w) / 10));
export const isLib = p => !!p && p.kind === 'lib';

export class LibPage {
  constructor(board) {
    this.board = board; this.store = board.store; this.T = board.isTeacher; this.cur = null; this.told = false;
    this.hold = h('div', { class: 'lib-hold', hidden: true }); board.stage.prepend(this.hold);
    if (this.T) {
      const b = (label, fn) => h('button', { onclick: fn }, label);
      this.prev = b('Previous', () => this.turn(-1)); this.next = b('Next', () => this.turn(1)); this.num = h('span', { 'aria-live': 'polite' }); this.playB = b('Play', () => { const s = this.state; if (s) this.tell(s.playing ? 'pause' : 'play'); });
      this.nav = h('div', { class: 'lib-nav', role: 'group', 'aria-label': 'Pages of this item', hidden: true }, this.prev, this.num, this.next, this.playB); board.stage.append(this.nav);
    } else { this.tap = h('button', { class: 'btn sm lib-tap', hidden: true, onclick: () => { if (this.cur) { this.cur.sent.playing = undefined; this.follow(); } } }, iconEl('volume', 18), 'Tap to start sound'); board.stage.append(this.tap); }
    this.onMsg = e => this.message(e); window.addEventListener('message', this.onMsg); this.iv = setInterval(() => this.follow(), 3000);
  }
  destroy() { window.removeEventListener('message', this.onMsg); clearInterval(this.iv); this.drop(); this.hold.remove(); }
  get state() { return this.cur ? this.store.libState(this.cur.pid) : null; }

  // the page on the screen changed, or its item got a new address
  show(pg) {
    const x = isLib(pg) ? cleanShared(pg.lib) : null, mine = this.T && isLib(pg) ? this.store.mine.get(pg.id) : null, url = !isLib(pg) ? '' : this.T ? mine || '' : x ? x.studentUrl : '', key = isLib(pg) ? [pg.id, pg.h, url, x ? x.expires : '', this.finding].join('|') : '';
    if (key === (this.cur ? this.cur.key : '')) return;
    this.drop(); this.board.stage.classList.toggle('lib', !!key); this.hold.hidden = !key; if (!key) return this.draw();
    const c = this.cur = { key, pid: pg.id, h: pg.h, sent: {}, own: null, ready: false, kind: pg.lib && pg.lib.kind }, late = x && x.expires && x.expires <= this.store.serverNow();
    if (url && x && !late) {
      const f = c.el = c.frame = itemFrame(inRoom(url), x.title); c.origin = new URL(url).origin; c.k = WIDE / 1000; c.media = x.kind === 'video' || x.kind === 'audio'; c.back = this.T ? (this.state || {}).page || 0 : 0;
      Object.assign(f.style, { right: 'auto', bottom: 'auto', width: WIDE + 'px', height: Math.round(pg.h * c.k) + 'px' });
      f.addEventListener('load', () => { if (this.cur !== c) return; c.ready = true; this.follow(); clearTimeout(this.hint); if (this.T && c.kind !== 'game' && !this.told) this.hint = setTimeout(() => { if (this.cur === c && !c.own) { this.told = true; toast('To press the buttons of this item, pick Touch in the toolbar.'); } }, SILENT); });
    } else {
      const t = (pg.lib && pg.lib.title) || 'Library item'; 
      c.el = h('div', { class: 'lib-no' }, h('b', null, t), h('p', null, this.T ? (this.finding ? 'Asking the library for this item…' : 'Pick this item again from the Media library.') : late ? 'This link is out of date. Ask your teacher to share it again.' : 'This item cannot be opened here.'));
      if (this.T && !this.finding) { c.btn = h('button', { class: 'btn sm lib-tap', onclick: () => this.board.pickAgain(pg.id) }, iconEl('library', 18), 'Pick it again'); this.board.stage.append(c.btn); }      // (above the writing layers, so any tool can press it)
    }
    this.hold.replaceChildren(c.el); this.place(); this.draw();
  }
  drop() {
    const c = this.cur; if (!c) return; this.cur = null; clearTimeout(this.hint); this.hold.replaceChildren(); if (c.btn) c.btn.remove();
    if (this.tap) this.tap.hidden = true; const s = this.T && this.store.libState(c.pid);
    if (s && s.playing) this.store.setLib(c.pid, { ...s, playing: false, time: s.time === null ? null : this.at(s), at: this.now() });        // (she left the page: nobody goes on playing)
    this.store.setLibOwn(c.pid, null);
  }
  // the frame moves and grows with the page (called for every change of the view)
  place() {
    const c = this.cur; if (!c) return; const v = this.board.view, edge = Math.max(1, 1 / v.s) * v.s;
    Object.assign(c.el.style, { left: v.tx + edge + 'px', top: v.ty + edge + 'px', ...(c.frame ? { transform: `scale(${v.s / c.k})` } : { width: 1000 * v.s + 'px', height: c.h * v.s + 'px' }) });
  }

  // ---- the viewer inside the frame
  now() { return Math.round(this.store.serverNow()); }
  at(st) { return st.time + (st.playing ? Math.max(0, this.store.serverNow() - st.at) / 1000 : 0); }
  tell(action, value) { const c = this.cur; if (!c || !c.frame) return; try { c.frame.contentWindow.postMessage({ src: 'bem-room', v: 1, type: 'ctl', action, value }, c.origin); } catch (e) { /* the frame is gone */ } }
  turn(d) { const s = this.state; if (!s || !s.pages) return; const n = Math.max(1, Math.min(s.pages, (s.page || 1) + d)); if (n !== s.page) this.tell('page', n); }
  message(e) {
    const c = this.cur, d = e.data; if (!c || !c.frame || !e.source || e.source !== c.frame.contentWindow || e.origin !== c.origin || !d || d.src !== 'bem-library' || d.v !== 1 || d.type !== 'state') return;
    const st = { ...cleanState(d), at: this.now() };
    if (!this.T) { if (!c.own) { c.ready = true; c.sent = {}; } c.own = st; this.store.setLibOwn(c.pid, st.page); return this.follow(); }
    // she came back to this page: the item opens where she left it
    if (!c.own) { c.own = st; if (c.back > 1 && st.page !== null && st.page !== c.back && c.back <= (st.pages || 0)) { this.tell('page', c.back); return; } }
    c.own = st; const was = this.state;
    if (was && was.playing === st.playing && was.page === st.page && was.pages === st.pages && (st.time === null || was.time !== null && Math.abs(st.time - this.at(was)) < 2)) return this.draw();
    this.store.setLib(c.pid, st); this.draw();
  }
  // a student's frame goes where the teacher's is
  follow() {
    const c = this.cur, st = this.state; if (!c || this.T || !c.frame || !st || !c.ready) return; const sent = c.sent, own = c.own;
    if (st.page !== null && st.page !== sent.page) this.tell('page', sent.page = st.page);
    if (!c.media) return;
    const now = Date.now(), at = st.time === null ? null : this.at(st), stuck = st.playing && own && !own.playing;
    const seek = () => { sent.seekAt = now; sent.at = { time: at, playing: st.playing, at: this.store.serverNow() }; this.tell('seek', at); };
    if (sent.playing !== st.playing) { sent.playing = st.playing; sent.playAt = now; if (at !== null) seek(); this.tell(st.playing ? 'play' : 'pause'); }
    else if (at !== null && !stuck && now - (sent.seekAt || 0) > 4000) { const ref = own && own.time !== null ? own : sent.at; if (!ref || Math.abs(this.at(ref) - at) > 2.5) seek(); }
    this.tap.hidden = !(stuck && now - sent.playAt > 2000);
  }
  // ---- the teacher's buttons for the item. They only show once its viewer has said where it is
  draw() {
    if (!this.nav) return; const c = this.cur, s = c && c.own ? this.state : null, many = !!s && s.pages > 1, media = !!s && !!c.media, was = this.nav.hidden;
    this.nav.hidden = !(many || media); for (const e of [this.prev, this.num, this.next]) e.hidden = !many; this.playB.hidden = !media;
    if (many) { const p = s.page || 1; this.num.textContent = `${p} / ${s.pages}`; this.prev.disabled = p <= 1; this.next.disabled = p >= s.pages; }
    if (media) this.playB.textContent = s.playing ? 'Pause' : 'Play';
    if (was !== this.nav.hidden) this.board.refit();
  }
  get barHeight() { return this.nav && !this.nav.hidden ? 50 : 0; }
}
