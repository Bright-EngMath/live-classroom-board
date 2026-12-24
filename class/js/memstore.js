// The class, in memory only. Nothing here is written to a database, a file store or an account: when the class ends, or every page is closed, it is gone.
// The devices talk through one open channel (Supabase Realtime only passes the messages on). Every message is signed, see sign.js.
//  - The teacher's page holds the real copy. A student gets all of it when they come in, and after that only what changes.
//  - The teacher admits up to two students. Only she can change the class, the pages and other people's writing.
//  - Method names are the same as in the board's normal store, so the board and the camera room work with it unchanged.
import { uuid, debounce, throttle } from './util.js';
import { Signer, Checker, b64, unb64 } from './sign.js';
import { files, okName, okSize } from './files.js';
import { cleanState, cleanShared, lessonItem } from './libpick.js';
import { putLesson } from './lessons.js';

export const MAX_STUDENTS = 2;
const BEAT = 4000, HERE = 10000, STALE = 45000, GONE = 600000, PIECE = 90000, FILE_PIECE = 45000, SESSION = 'bem-class';
const TYPES = new Set(['pen', 'highlighter', 'text', 'line', 'arrow', 'rect', 'ellipse', 'image', 'sticker', 'tape', 'stamp']);
const norm = r => ({ ...r, t: Date.parse(r.created_at) || Date.now(), _b: null });
const rowOf = o => ({ id: o.id, page_id: o.page_id, participant_id: o.participant_id, type: o.type, data: o.data, deleted: !!o.deleted, created_at: o.created_at });
const okId = x => typeof x === 'string' && x.length > 0 && x.length <= 40;
export const cleanName = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 24);
const sameBoard = (a, b) => { const strip = x => { const { follow, ...rest } = x || {}, { page, cx, cy, vw, vh, t, ...f } = follow || {}; return JSON.stringify({ ...rest, follow: f }); }; return strip(a) === strip(b); };

export class MemStore {
  constructor(client, { roomId, role, who, teacherPrint, name = 'Teacher', title = 'Class', saved = null, lesson = null }) {
    Object.assign(this, { client, roomId, boardId: roomId, role, who, name, mode: 'live', memoryOnly: true });
    this.participantId = role === 'student' ? who.id : null; this.meId = role === 'student' ? who.id : 'teacher';
    this.signer = new Signer(roomId, who, this.meId); this.checker = new Checker(roomId, role === 'teacher' ? who.fp : teacherPrint);
    this.board = { id: roomId, title, mode: 'live', locked: false, link_enabled: true, follow: {}, timer: null };
    this.allPages = []; this.objs = new Map(); this.cache = new Map(); this.participantsMap = new Map(); this.heard = new Map(); this.where = new Map(); this.banned = new Set(); this.waiting = new Map(); this.links = new Map(); this.parts = new Map();
    this.listeners = {}; this.dirty = new Map(); this.sync = 'saved'; this.online = true; this.scopeId = null; this.privateMode = false; this.clockOffset = 0; this.liveReady = false; this.closed = false; this.points = null; this.timers = [];
    this.outQ = this.inQ = Promise.resolve(); this.nonce = uuid(); this.synced = role === 'teacher'; this.heardTeacher = 0; this.lastTick = Date.now(); this.me = role === 'student' ? { id: who.id, name } : null; this.curPage = null;
    this.libs = new Map(); this.mine = new Map(); this.prep = false; this.pass = null;        // libs: where each library item is; mine: the teacher's own addresses of them (never sent); prep: a lesson is being prepared, the door is closed; pass: the signed room code
    this.keepSoon = debounce(() => this.keep(), 800); files.onNeed = id => this.send('want', { id });
    this.sendLaser2 = throttle(p => this.send('laser', p), 125); this.sendView2 = throttle(p => this.send('view', p), 100); this.hiSoon = throttle(() => this.hi(), 1500);
    if (saved) this.restore(saved); else if (lesson) this.openLesson(lesson); else if (role === 'teacher') this.allPages = [this.blankPage(0)];
  }
  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); return () => { this.listeners[evt] = this.listeners[evt].filter(f => f !== fn); }; }
  emit(evt, ...a) { for (const f of (this.listeners[evt] || [])) { try { f(...a); } catch (e) { console.error(e); } } }
  blankPage(idx, kind = 'blank', hgt = 625) { return { id: uuid(), board_id: this.boardId, idx, kind, w: 1000, h: hgt, owner_id: null }; }

  // ---------------------------------------------------------------- what the board reads
  get pages() { return this.allPages; } set pages(v) { this.allPages = v; }
  pagesFor() { return this.allPages; }
  serverNow() { return Date.now() + this.clockOffset; }
  invalidate(pid) { this.cache.delete(pid); }
  allObjects(pid) { return [...this.objs.values()].filter(o => o.page_id === pid).sort((x, y) => x.t - y.t || (x.id < y.id ? -1 : 1)); }
  pageObjects(pid) { let a = this.cache.get(pid); if (!a) { a = this.allObjects(pid); if (this.isLib(pid)) { const n = this.lp(pid) || 1; a = a.filter(o => (o.data.lp || 1) === n); } this.cache.set(pid, a); } return a; }

  // ---------------------------------------------------------------- library items: one board page holds all pages of an item, and the writing belongs to the page it was made on
  isLib(pid) { const p = this.allPages.find(x => x.id === pid); return !!p && p.kind === 'lib'; }
  libState(pid) { const l = this.libs.get(pid); return (l && l.st) || null; }
  lp(pid) { const l = this.libs.get(pid); return !l ? 0 : Number.isInteger(l.own) ? l.own : (l.st && l.st.page) || 0; }        // (a student who looked at another page of the item sees and writes on that one)
  putLib(pid, part) { const was = this.libs.get(pid) || {}, now = { ...was, ...part }, n = x => (Number.isInteger(x.own) ? x.own : (x.st && x.st.page) || 0) || 1, turn = n(was) !== n(now); if (turn) this.emit('lpwill', pid); this.libs.set(pid, now); if (turn) { this.invalidate(pid); this.emit('objects', [pid]); } this.emit('lib', pid); }
  setLib(pid, st) { if (this.role !== 'teacher') return; this.putLib(pid, { st }); this.send('lib', { page: pid, st }); this.keepSoon(); }
  setLibOwn(pid, own) { const l = this.libs.get(pid); if (this.role === 'student' && (l ? l.own !== own : own !== null)) this.putLib(pid, { own }); }
  takeLib(pid, x) { const c = cleanState(x); if (!c || !this.isLib(pid)) return; const st = { ...c, at: Number.isFinite(x.at) ? x.at : this.serverNow() }; if (JSON.stringify(st) !== JSON.stringify(this.libState(pid))) this.putLib(pid, { st }); }
  setItem(pid, x) { this.mine.set(pid, x.teacherUrl); this.setPages(this.allPages.map(p => p.id === pid ? { ...p, lib: cleanShared(x) } : p)); }
  addItem(x, hgt) { const id = uuid(); this.mine.set(id, x.teacherUrl); this.addPages([{ id, kind: 'lib', lib: cleanShared(x), h: hgt }]); return id; }
  countFor(pid) { let n = 0; for (const o of this.pageObjects(pid)) if (!o.deleted) n++; return n; }
  canEdit(o) { return this.role === 'teacher' || (!!o.participant_id && o.participant_id === this.participantId); }
  async load() {} async loadPeople() {} async flush() {} async flushNow() {}
  async resync() { if (this.role === 'student') this.hi(true); }
  sendResync() {} watchStudent() {} unwatch() {} persist() {}
  setSync(s) { if (this.sync !== s) { this.sync = s; this.emit('sync', s); } }
  setConn(ok) { if (this.online === ok) return; this.online = ok; this.emit('conn', ok); this.setSync(ok ? 'saved' : 'offline'); }

  // ---------------------------------------------------------------- the channel
  connect() {
    const ch = this.ch = this.client.channel('cls:' + this.roomId, { config: { private: false, broadcast: { self: false } } });
    ch.on('broadcast', { event: 'm' }, ({ payload }) => { this.inQ = this.inQ.then(() => this.receive(payload)).catch(e => console.warn('message', e)); });
    ch.subscribe(st => {
      if (st === 'SUBSCRIBED') { this.liveReady = true; this.setConn(true); if (this.role === 'teacher') this.beat(); else this.hi(true); }
      else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') { if (!this.closed) this.setConn(false); }
    });
    this.timers.push(setInterval(() => this.tick(), this.role === 'teacher' ? BEAT : 1000));
    if (this.role === 'teacher') { this.onHide = () => this.keep(); addEventListener('pagehide', this.onHide); }
  }
  // one after the other, so the numbers in the signatures always go up
  send(type, body) {
    if (this.closed || !this.ch) return this.outQ;
    return this.outQ = this.outQ.then(async () => { if (this.liveReady) await this.ch.send({ type: 'broadcast', event: 'm', payload: await this.signer.seal(type, body) }); }).catch(e => console.warn('send', e && e.message));
  }
  async receive(raw) {
    const m = await this.checker.open(raw); if (!m || this.closed || !m.body || typeof m.body !== 'object') return;
    if (m.from === 'teacher') { if (this.role === 'student') this.fromTeacher(m.type, m.body); return; }
    if (this.role === 'teacher' && m.type === 'hi') return this.admit(m.from, m.body);
    if (!this.participantsMap.has(m.from) || (this.role === 'student' && !this.synced)) return;         // only people the teacher let in
    if (this.role === 'teacher') this.heard.set(m.from, Date.now());
    this.fromAnyone(m.from, m.type, m.body);
  }

  // ---------------------------------------------------------------- the teacher's side
  tick() {
    const now = Date.now(), slept = now - this.lastTick > 15000; this.lastTick = now;
    if (this.role === 'teacher') { if (slept) for (const id of this.heard.keys()) this.heard.set(id, now); this.beat(); this.presence(); return; }
    if (slept) this.heardTeacher = now;
    if (this.heardTeacher && now - this.heardTeacher > GONE) return this.over('gone');
    if (now - (this.hiAt || 0) > (this.synced ? HERE : 3000)) this.hi();
  }
  state() { return { board: this.board, people: [...this.participantsMap.values()].map(p => ({ id: p.id, name: p.name })), now: Date.now(), np: this.allPages.length, no: this.shown().length, lib: Object.fromEntries([...this.libs].filter(([, l]) => l.st).map(([id, l]) => [id, l.st])) }; }
  shown() { return [...this.objs.values()].filter(o => !o.deleted && !o.hidden_from_students); }
  beat() { if (this.role === 'teacher') this.send('beat', this.state()); }
  isHere(id) { return Date.now() - (this.heard.get(id) || 0) < STALE; }
  admit(id, b) {
    if (this.banned.has(id)) return this.send('no', { to: id, why: 'removed' });
    const map = this.participantsMap; let p = map.get(id);
    if (!p) {
      if (map.size >= MAX_STUDENTS) { const old = [...map.keys()].find(x => !this.isHere(x)); if (!old) return this.send('no', { to: id, why: 'full' }); map.delete(old); this.heard.delete(old); }
      let name = cleanName(b.name) || 'Student', n = 2; const base = name; while ([...map.values()].some(x => x.name === name)) name = `${base} ${n++}`;
      p = { id, name, created_at: new Date().toISOString() }; map.set(id, p); b.want = true;
    }
    p.last_seen = new Date().toISOString(); this.heard.set(id, Date.now()); this.where.set(id, Number.isInteger(b.page) ? b.page : null); this.emit('participants'); this.presence();
    if (b.want && okId(b.nonce)) this.snapshot(id, b.nonce); this.keepSoon();
  }
  presence() { const s = {}; for (const p of this.participantsMap.values()) if (this.isHere(p.id)) s[p.id] = [{ name: p.name, role: 'student', page: this.where.get(p.id) || null }]; const key = JSON.stringify(s); if (key !== this.presKey) { this.presKey = key; this.emit('presence', s); } }
  removePerson(id) {
    this.banned.add(id); this.participantsMap.delete(id); this.heard.delete(id); const mine = [...this.objs.values()].filter(o => o.participant_id === id).map(o => o.id);
    this.setDeleted(mine, true); this.send('no', { to: id, why: 'removed' }); this.beat(); this.emit('participants'); this.emit('objects', [...new Set(this.allPages.map(p => p.id))]); this.presence(); this.keepSoon();
  }
  // everything for one person, in pieces
  async snapshot(to, nonce) {
    const last = (this.snapAt ||= {}); if (Date.now() - (last[to] || 0) < 1500) return; last[to] = Date.now();
    this.send('snap', { to, nonce, first: 1, ...this.state(), pages: this.allPages });
    let part = [], size = 0; const go = () => { if (part.length) this.send('snap', { to, nonce, objs: part }); part = []; size = 0; };
    for (const o of this.shown()) { const r = await this.lean(o), n = JSON.stringify(r).length; if (size + n > PIECE) go(); part.push(r); size += n; }
    go();
  }

  // ---------------------------------------------------------------- the student's side
  hi(want = false) { if (this.role !== 'student') return; this.hiAt = Date.now(); this.send('hi', { name: this.name, page: this.curPage, nonce: this.nonce, want: want || !this.synced }); }
  fromTeacher(type, b) {
    // before her answer to our own question (nonce) nothing counts: an old message of hers, sent again by somebody, cannot start us off
    if (type === 'no') { if (b.to === this.meId) this.refused(b.why); return; }
    if (type === 'snap') {
      if (b.to !== this.meId || b.nonce !== this.nonce) return; this.heardTeacher = Date.now();
      if (b.first) { this.synced = true; this.odd = ''; this.objs.clear(); this.cache.clear(); this.waiting.clear(); this.takeState(b); this.takePages(b.pages); this.takeLibs(b.lib); this.emit('synced'); this.emit('objects', this.allPages.map(p => p.id)); }
      else if (this.synced && Array.isArray(b.objs)) for (const r of b.objs) this.takeObj('teacher', r);
      return;
    }
    if (type === 'end') return this.over('ended');
    if (!this.synced) return; this.heardTeacher = Date.now();
    if (type === 'beat') { this.takeState(b); this.takeLibs(b.lib); if (!this.participantsMap.has(this.meId)) return this.hi(true); const odd = b.np !== this.allPages.length || b.no !== this.shown().length + this.waiting.size ? [b.np, b.no].join() : ''; if (odd && odd === this.odd) { this.odd = ''; this.hi(true); } else this.odd = odd; return; }
    if (type === 'board') { const was = this.board; this.board = b.board; return this.emit(sameBoard(was, b.board) ? 'follow' : 'board'); }
    if (type === 'pages') { this.takePages(b.pages); return this.emit('pages'); }
    if (type === 'lib') return this.takeLib(b.page, b.st);
    if (type === 'laser' || type === 'view' || type === 'instr' || type === 'room') return this.emit(type, b);
    this.fromAnyone('teacher', type, b);
  }
  takeLibs(all) { if (all && typeof all === 'object') for (const [id, st] of Object.entries(all).slice(0, 200)) this.takeLib(id, st); }
  takeState(b) {
    const was = this.board; this.board = b.board; const off = b.now - Date.now(); if (Number.isFinite(off) && (!this.clockOffset || Math.abs(off - this.clockOffset) > 400 || off > this.clockOffset)) this.clockOffset = off;
    this.participantsMap = new Map((Array.isArray(b.people) ? b.people : []).map(p => [p.id, p])); const mine = this.participantsMap.get(this.meId); if (mine && mine.name !== this.me.name) { this.me = mine; this.emit('me'); }
    if (JSON.stringify(was) !== JSON.stringify(b.board)) this.emit(sameBoard(was, b.board) ? 'follow' : 'board');
  }
  takePages(list) { if (!Array.isArray(list)) return; this.allPages = list; this.emit('pages'); }
  refused(why) { if (this.closed || (this.synced && why === 'full')) return; this.wipe(); this.emit('refused', why); }
  over(why) { if (this.closed) return; this.wipe(); this.emit('ended', why); }

  // ---------------------------------------------------------------- from both sides (from: 'teacher' or the id of a student she let in)
  fromAnyone(from, type, b) {
    const T = from === 'teacher', shut = !T && this.board.locked;
    if (type === 'obj') { if (!shut) this.takeObj(from, b.o); return; }
    if (type === 'del') {
      if (shut || !Array.isArray(b.ids)) return; const pages = new Set();
      for (const id of b.ids.slice(0, 5000)) { const w = this.waiting.get(id); if (w && (T || w.participant_id === from)) this.waiting.delete(id); const o = this.objs.get(id); if (o && (T || o.participant_id === from)) { o.deleted = !!b.val; pages.add(o.page_id); } }
      for (const p of pages) this.invalidate(p); if (pages.size) this.emit('objects', [...pages]); this.keepSoon(); return;
    }
    if (type === 'live') { if (!shut && okId(b.id) && (!this.isLib(b.pid) || (b.lp || 1) === (this.lp(b.pid) || 1))) this.emit('live', b); return; }
    if (type === 'rtc') { if (b.from === from) this.emit('rtc', b); return; }        // (nobody can sign for somebody else)
    if (type === 'want') { if (okName(b.id) && files.has(b.id) && (this.role === 'teacher' || T)) this.sendFile(from, b.id); return; }
    if (type === 'part' && b.to === this.meId) return this.takePart(from, b);
  }
  takeObj(from, r) {
    if (!r || !okId(r.id) || !okId(r.page_id) || !TYPES.has(r.type) || !r.data || typeof r.data !== 'object') return;
    const old = this.objs.get(r.id); if (from !== 'teacher' && (r.participant_id !== from || (old && old.participant_id !== from) || r.type === 'stamp')) return;
    const put = data => { const o = norm({ ...rowOf(r), data, author: '', board_id: this.boardId, scope_id: null }); this.objs.set(o.id, o); this.invalidate(o.page_id); this.emit('objects', [o.page_id], o.id); this.keepSoon(); };
    if (r.type !== 'image') return put(r.data);
    if (!okName(r.data.src)) return;
    this.waiting.set(r.id, r); files.dataUrl(r.data.src).then(src => { if (this.waiting.get(r.id) !== r || this.closed) return; this.waiting.delete(r.id); put({ ...r.data, src }); }, () => {});
  }
  // a picture on the board travels as a file, not inside the message
  async lean(o) { const r = rowOf(o); if (r.type === 'image' && /^data:/.test(r.data.src)) r.data = { ...r.data, src: await files.addDataUrl(r.data.src) }; return r; }

  // ---------------------------------------------------------------- pictures and PDF pages: straight from device to device when the cameras are linked, otherwise in small pieces
  linkFiles(id, pc) {
    let dc; try { dc = pc.createDataChannel('files', { negotiated: true, id: 1 }); } catch (e) { return; } dc.binaryType = 'arraybuffer'; this.links.set(id, dc); let cur = null;
    dc.onclose = () => { if (this.links.get(id) === dc) this.links.delete(id); };
    dc.onmessage = async ({ data }) => {
      if (typeof data === 'string') { try { const f = JSON.parse(data); cur = okName(f.id) && okSize(f.size) && files.wanted(f.id) ? { ...f, got: 0, bytes: new Uint8Array(f.size) } : null; } catch (e) { cur = null; } return; }
      if (!cur) return; const b = new Uint8Array(data); if (cur.got + b.length > cur.size) { cur = null; return; } cur.bytes.set(b, cur.got); cur.got += b.length;
      if (cur.got === cur.size) { const f = cur; cur = null; await files.add(f.bytes, f.mime, f.id); }
    };
  }
  sendFile(to, id) {
    const key = to + id, busy = (this.sending ||= new Map()); if (busy.has(key)) return;
    const f = files.map.get(id), dc = this.links.get(to), wait = ms => new Promise(r => setTimeout(r, ms));
    const run = async () => {
      if (dc && dc.readyState === 'open') {
        dc.send(JSON.stringify({ id, size: f.bytes.length, mime: f.mime })); this.viaLink = (this.viaLink || 0) + 1;
        for (let i = 0; i < f.bytes.length; i += 16000) { while (dc.bufferedAmount > 500000) { await wait(40); if (dc.readyState !== 'open') return; } dc.send(f.bytes.slice(i, i + 16000)); }
      } else { const n = Math.ceil(f.bytes.length / FILE_PIECE); for (let i = 0; i < n && !this.closed; i++) { await this.send('part', { to, id, i, n, mime: f.mime, d: b64(f.bytes.subarray(i * FILE_PIECE, (i + 1) * FILE_PIECE)) }); await wait(80); } }
    };
    this.fileQ = (this.fileQ || Promise.resolve()).then(run).catch(e => console.warn('file', e && e.message)).finally(() => busy.delete(key)); busy.set(key, 1);        // (one file at a time: two never mix on the link)
  }
  async takePart(from, b) {
    if (!okName(b.id) || !files.wanted(b.id) || !Number.isInteger(b.n) || b.n < 1 || b.n > 200 || !Number.isInteger(b.i) || b.i < 0 || b.i >= b.n || typeof b.d !== 'string' || b.d.length > 70000) return;
    const key = from + b.id; let p = this.parts.get(key); if (!p || p.n !== b.n) this.parts.set(key, p = { n: b.n, got: new Map() }); p.got.set(b.i, unb64(b.d)); if (p.got.size < p.n) return;
    this.parts.delete(key); const all = new Uint8Array([...p.got.values()].reduce((n, x) => n + x.length, 0)); let at = 0; for (let i = 0; i < p.n; i++) { all.set(p.got.get(i), at); at += p.got.get(i).length; }
    await files.add(all, b.mime, b.id);
  }

  // ---------------------------------------------------------------- what this device does
  addObject(type, pageId, data, id = uuid()) {
    if (this.isLib(pageId)) data = { ...data, lp: this.lp(pageId) };
    const T = this.role === 'teacher', o = norm({ id, board_id: this.boardId, page_id: pageId, participant_id: T ? null : this.participantId, scope_id: null, author: this.name, type, data, deleted: false, created_at: new Date(this.serverNow()).toISOString(), hidden_from_students: T && this.privateMode });
    this.objs.set(id, o); this.invalidate(pageId); this.tellObj(o); return o;
  }
  addLike(o, data) { const n = norm({ ...o, id: uuid(), data, deleted: false }); this.objs.set(n.id, n); this.invalidate(n.page_id); this.tellObj(n); return n; }
  updateData(id, data) { const o = this.objs.get(id); if (!o) return; o.data = data; o._b = null; this.invalidate(o.page_id); this.tellObj(o); }
  async tellObj(o) { this.keepSoon(); if (o.hidden_from_students) return; if (o.type !== 'image') { this.send('obj', { o: rowOf(o) }); return; } const r = await this.lean(o); if (!o.deleted) this.send('obj', { o: r }); }
  setDeleted(ids, val) {
    const pages = new Set(), out = []; for (const id of ids) { const o = this.objs.get(id); if (!o || o.deleted === val) continue; o.deleted = val; pages.add(o.page_id); if (!o.hidden_from_students) out.push(id); }
    for (const p of pages) this.invalidate(p); for (let i = 0; i < out.length; i += 1000) this.send('del', { ids: out.slice(i, i + 1000), val }); this.keepSoon(); return [...pages];
  }
  hiddenIds() { return [...this.objs.values()].filter(o => o.hidden_from_students && !o.deleted).map(o => o.id); }
  async publishHidden() { const ids = this.hiddenIds(); for (const id of ids) { const o = this.objs.get(id); o.hidden_from_students = false; this.tellObj(o); } return ids.length; }
  patchBoard(patch) { if (this.role !== 'teacher') return; const was = this.board; this.board = { ...was, ...patch }; this.send('board', { board: this.board }); this.emit(sameBoard(was, this.board) ? 'follow' : 'board'); this.keepSoon(); }
  setPages(list) { if (this.role !== 'teacher') return; const ids = new Set(list.map(p => p.id)); for (const o of [...this.objs.values()]) if (!ids.has(o.page_id)) this.objs.delete(o.id); for (const m of [this.libs, this.mine]) for (const id of [...m.keys()]) if (!ids.has(id)) m.delete(id); this.allPages = list; this.cache.clear(); this.send('pages', { pages: list }); this.emit('pages'); this.keepSoon(); }
  addPages(rows) { const at = this.allPages.length ? Math.max(...this.allPages.map(p => p.idx)) + 1 : 0; this.setPages([...this.allPages, ...rows.map((r, i) => ({ ...this.blankPage(at + i), ...r }))]); return rows.length; }
  removePages(ids) { this.setPages(this.allPages.filter(p => !ids.includes(p.id))); }
  track(p) { if (this.role === 'student') { this.curPage = p.page; if (this.synced) this.hiSoon(); } }
  // everybody comes to this page, also somebody who joins while she is still on it
  bring(page) { const was = this.board.go; this.patchBoard({ go: page ? { page, n: ((was && was.n) || this.goN || 0) + 1 } : null }); if (page) this.goN = this.board.go.n; }
  setCurPage(n) { this.curPage = n; }
  sendLive(p) { if (!this.privateMode) this.send('live', this.isLib(p.pid) ? { ...p, lp: this.lp(p.pid) } : p); }
  sendLaser(p) { if (this.role !== 'teacher' || this.privateMode) return; if (p.off) this.send('laser', p); else this.sendLaser2(p); }
  sendView(p) { if (this.role === 'teacher') this.sendView2(p); }
  sendInstr(p) { if (this.role === 'teacher') { const key = JSON.stringify(p); if (key === this.instrKey && Date.now() - this.instrAt < 12000) return; this.instrKey = key; this.instrAt = Date.now(); this.send('instr', p); } }
  sendRtc(p) { this.send('rtc', p); }
  sendRoom(p) { if (this.role === 'teacher') this.send('room', p); }

  // ---------------------------------------------------------------- the teacher's tab remembers the writing until it is closed or the class ends (pictures come back from the students)
  async keep() {
    if (this.role !== 'teacher' || this.closed) return; if (this.prep) return this.saveLesson();
    const objs = []; for (const o of this.objs.values()) if (!o.deleted) objs.push({ ...(await this.lean(o)), hidden_from_students: !!o.hidden_from_students }); if (this.closed) return;
    const s = JSON.stringify({ roomId: this.roomId, board: this.board, pages: this.allPages, objs, people: [...this.participantsMap.values()], banned: [...this.banned], points: this.points, mine: [...this.mine], libs: [...this.libs], pass: this.pass, goN: this.goN, lessonId: this.lessonId });
    try { sessionStorage.setItem(SESSION, s); } catch (e) { /* too much for this browser: the class itself goes on */ }
  }
  // ---------------------------------------------------------------- a prepared lesson: pages, writing and pictures, kept on this device only (lessons.js)
  openLesson(l) {
    this.prep = true; this.lessonId = l.id; this.board.title = l.title; this.savedFiles = new Set(l.files); this.allPages = l.pages.length ? l.pages.map(p => ({ ...p, board_id: this.boardId })) : [this.blankPage(0)];
    for (const r of l.objs) { this.takeObj('teacher', r); if (r.hidden_from_students) this.hideLater(r.id); } this.keepSoon.cancel();
  }
  // (a picture comes a moment later than the rest)
  hideLater(id) { const go = () => { const o = this.objs.get(id); if (o) o.hidden_from_students = true; return !!o; }; if (!go()) { const off = this.on('objects', (p, x) => { if (x === id && go()) off(); }); } }
  saveLesson() { return this.saveQ = (this.saveQ || Promise.resolve()).then(() => this.saveNow()).catch(e => { console.warn('lesson', e && e.message); this.emit('saved', false); }); }
  async saveNow() {
    if (!this.prep || this.closed) return; this.emit('saving'); const objs = [];
    for (const o of this.objs.values()) if (!o.deleted) objs.push({ ...(await this.lean(o)), hidden_from_students: !!o.hidden_from_students });
    for (const r of this.waiting.values()) objs.push(r);
    const pages = this.allPages.map(({ id, idx, kind, w, h, file_path, bookmarked, lib }) => ({ id, idx, kind, w, h, owner_id: null, ...(file_path ? { file_path } : {}), ...(bookmarked ? { bookmarked } : {}), ...(lib ? { lib: lessonItem(lib) } : {}) }));
    const used = new Set([...pages.map(p => p.file_path), ...objs.map(o => o.type === 'image' && o.data.src)].filter(Boolean)), fresh = [...used].filter(id => !this.savedFiles.has(id) && files.has(id)).map(id => [id, files.map.get(id)]), old = [...this.savedFiles].filter(id => !used.has(id));
    await putLesson({ id: this.lessonId, title: this.board.title, updated: Date.now(), pages, objs, files: [...used] }, fresh, old);
    this.savedFiles = used; this.emit('saved', true);
  }
  // the door opens: what was prepared is the start of the class, and the lesson itself is not touched any more
  async goLive(keep) { await this.saveLesson(); if (this.closed) return; this.keepSoon.cancel(); this.prep = false; if (keep) await keep(); this.connect(); this.keepSoon(); }

  restore(s) {
    this.mine = new Map(s.mine || []); this.libs = new Map(s.libs || []); this.pass = s.pass || null; this.goN = s.goN || 0; this.lessonId = s.lessonId;
    this.board = { ...this.board, ...s.board }; this.allPages = s.pages; this.points = s.points || null; this.banned = new Set(s.banned); for (const p of s.people) { this.participantsMap.set(p.id, p); this.heard.set(p.id, Date.now()); }
    for (const r of s.objs) { this.takeObj('teacher', r); const o = this.objs.get(r.id); if (o) o.hidden_from_students = !!r.hidden_from_students; }
  }

  // ---------------------------------------------------------------- the end
  // the teacher ends the class: said three times, in case one message gets lost
  async endClass() {
    if (this.role !== 'teacher' || this.closed) return; const say = () => this.send('end', {}), wait = ms => new Promise(r => setTimeout(r, ms));
    clearInterval(this.timers[0]); this.ending = true; this.empty(); await say(); await wait(700); await say(); await wait(1500); await say(); this.wipe();
  }
  empty() { this.keepSoon.cancel(); try { sessionStorage.removeItem(SESSION); } catch (e) { /* fine */ } this.objs.clear(); this.cache.clear(); this.waiting.clear(); this.parts.clear(); this.participantsMap.clear(); this.allPages = []; this.points = null; this.libs.clear(); this.mine.clear(); this.pass = null; files.clear(); }
  wipe() { this.empty(); this.closed = true; for (const t of this.timers) clearInterval(t); if (this.onHide) removeEventListener('pagehide', this.onHide); if (this.ch) this.client.removeChannel(this.ch); this.ch = null; }
  close() { if (!this.ending && !this.closed) { this.closed = true; for (const t of this.timers) clearInterval(t); if (this.ch) this.client.removeChannel(this.ch); this.ch = null; } }
}
export const savedClass = () => { try { const s = JSON.parse(sessionStorage.getItem(SESSION)); return s && s.roomId && Array.isArray(s.pages) && Array.isArray(s.objs) ? s : null; } catch (e) { return null; } };
export const forgetClass = () => { try { sessionStorage.removeItem(SESSION); } catch (e) { /* fine */ } };
