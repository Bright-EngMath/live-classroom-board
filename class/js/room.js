// The teaching room: camera and voice for the teacher and up to two students, inside the board page.
//  - Picture and sound go straight from device to device (WebRTC). Supabase only carries the small "how to reach me" messages.
//  - Only the teacher opens and closes the room. "Room open" is believed only when it comes on the teacher's own channel
//    (board:<id>:t, students cannot write there). That message also holds the list of who is in the room, so nobody can let themselves in.
//  - Every device that joins has its own id (cid). A refresh or a second device gets a new cid, and the others link up with that one.
//  - Chat and raised hands of students travel on the students' channel; a message only counts when it comes from a seat on the teacher's list.
//    What the teacher decides (points, raised hands, what is being shared, her own chat lines) goes out with "room open", so a student cannot change it.
//  - The board never waits for any of this. When a camera link fails, only its tile says so.
import { h, uuid, toast, copyText, modal, asset } from './util.js';
import { iconEl } from './icons.js';
import { CONFIG } from '../config.js';
import { CameraFilter, loadLook, saveLook } from './filter.js';
import { BACKGROUNDS, paintBackground, coverDraw } from './bg.js';
import { LIPS } from './makeup.js';
const bgUrl = id => new URL(`../img/bg/${id}.jpg`, import.meta.url).href;
import { shareDialog } from './sharing.js';
import { ShareInk } from './overlay.js';
import { libraryPicker, itemCard, itemFrame, cleanShared, cleanState } from './libpick.js';

export const MAX_STUDENTS = 2;
const BEAT = 3000;           // the teacher repeats "room open" this often, a student repeats "I am here"
const GONE = 30000;          // nothing heard for this long: the other side has left
const MSG_AFTER = 20000;     // a link that is not up by now gets a plain message on its tile
const REBUILD = 12000;       // a link that does not come up is built again after this long
const MAX_REBUILDS = 8;
const VIDEO = { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 20 }, facingMode: 'user' };
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const MAX_BITRATE = 250000, SHARE_BITRATE = 1800000;
const CHAT_MAX = 500, CHAT_KEEP = 200, STRIP_MIN = 180, STRIP_MAX = 640, STRIP_DEFAULT = 248;
const keep = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null || v === undefined ? d : v; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } } };

const inAppBrowser = () => /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|TikTok|musical_ly|Bytedance/i.test(navigator.userAgent || '');
const cameraSupported = () => !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

function mediaError(e) {
  if (e === 'unsupported') return 'This browser cannot use the camera. Open this page in Safari or Chrome. You can still use the board here.';
  if (inAppBrowser()) return 'The camera does not work inside this app. Open this page in Safari or Chrome. You can still use the board here.';
  const n = (e && e.name) || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'The camera and microphone are blocked. Allow them for this page in your browser settings, then try again. You can still use the board.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No camera or microphone was found on this device. You can still use the board.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'Another app is using the camera. Close it, then try again. You can still use the board.';
  return 'The camera could not start. Try again, or open this page in Safari or Chrome. You can still use the board.';
}

// camera and microphone; if only one of the two is there, that one
async function openMedia() {
  if (!cameraSupported()) throw 'unsupported';
  const get = c => navigator.mediaDevices.getUserMedia(c);
  try { return await get({ video: VIDEO, audio: AUDIO }); }
  catch (e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw e;
    try { return await get({ audio: AUDIO }); } catch (e2) { /* no microphone either */ }
    try { return await get({ video: VIDEO }); } catch (e3) { throw e; }
  }
}

// ---------------------------------------------------------------- one link to one other person ("perfect negotiation")
class Peer {
  constructor(room, seat) {
    this.room = room; this.id = seat.id; this.cid = seat.cid;
    this.polite = room.me < seat.id;                 // both sides offer; when the offers cross, the polite side gives way
    this.n = 1;                                      // number of the attempt: both sides must be on the same one
    this.rebuilds = 0; this.downAt = Date.now();
    this.build();
  }
  build() {
    if (this.pc) this.drop(this.pc);
    this.q = Promise.resolve(); this.making = false; this.ignored = false; this.cands = []; this.restarted = false; this.wasUp = false; this.triedAt = Date.now();
    this.stream = new MediaStream(); this.others = new Map(); this.snd = {}; this.shareSnd = {}; this.camStream = this.room.stream;
    const pc = this.pc = new RTCPeerConnection({ iceServers: CONFIG.ICE_SERVERS || [] });
    const live = () => this.pc === pc;
    pc.onnegotiationneeded = async () => {
      try { this.making = true; await pc.setLocalDescription(); if (live()) this.sendDesc(); }
      catch (e) { if (live()) console.warn('room offer', e); }
      finally { this.making = false; }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate && live()) { this.cands.push(candidate.toJSON ? candidate.toJSON() : candidate); clearTimeout(this.candT); this.candT = setTimeout(() => this.flushCands(), 80); } };
    // which picture is this? The other side says which stream is its camera; anything else can only be what the teacher shares
    pc.ontrack = ({ track, streams }) => {
      if (!live()) return;
      const id = streams && streams[0] && streams[0].id;
      if (!id || !this.camId || id === this.camId) { this.stream.addTrack(track); this.room.showStream(this); return; }
      if (this.id !== 'teacher') return;
      const s = this.others.get(id) || new MediaStream(); for (const t of s.getTracks()) if (t.kind === track.kind && t !== track) s.removeTrack(t); s.addTrack(track); this.others.set(id, s); this.room.drawShare();
    };
    pc.oniceconnectionstatechange = () => { if (live() && pc.iceConnectionState === 'failed') this.restart(); if (live()) this.changed(); };
    pc.onconnectionstatechange = () => { if (live()) this.changed(); };
    if (this.room.store.linkFiles) this.room.store.linkFiles(this.id, pc);        // (the classroom app sends its pictures this way)
    for (const t of this.room.sendTracks()) this.setTrack(t);
    this.syncShare();
    this.room.showStream(this);
  }
  // the camera and the microphone keep the same place in the link; a new track just takes over
  setTrack(t) { const s = this.snd[t.kind]; if (s) return s.replaceTrack(t).then(() => this.cap(), () => {}); this.snd[t.kind] = this.pc.addTrack(t, this.camStream); return Promise.resolve(); }
  // what the teacher shares goes along as a second picture and a second sound
  syncShare() {
    if (this.pc.signalingState === 'closed') return;
    const sh = this.room.share, want = {}; if (sh && sh.stream) for (const t of sh.stream.getTracks()) if (t.readyState !== 'ended') want[t.kind] = t;
    for (const kind of ['video', 'audio']) {
      const s = this.shareSnd[kind], t = want[kind];
      if (s && !t) { try { this.pc.removeTrack(s); } catch (e) { /* the link is gone already */ } delete this.shareSnd[kind]; }
      else if (s && s.track !== t) s.replaceTrack(t).catch(() => {});
      if (t && !this.shareSnd[kind]) this.shareSnd[kind] = this.pc.addTrack(t, this.room.shareOut);         // (always the same stream name, so one share can follow another)
    }
    this.cap();
  }
  get up() { const s = this.pc.connectionState || this.pc.iceConnectionState; return s === 'connected' || s === 'completed'; }
  changed() {
    if (this.up) { this.downAt = 0; this.rebuilds = 0; this.restarted = false; this.wasUp = true; this.cap(); }
    else if (!this.downAt) { this.downAt = this.triedAt = Date.now(); }
    this.room.drawTiles();
  }
  // small pictures are enough: about 250 kbit a second for each person; a shared screen gets more, so its words stay sharp
  cap() {
    for (const s of this.pc.getSenders()) {
      if (!s.track || s.track.kind !== 'video' || !s.getParameters) continue;
      const shared = !!(this.shareSnd && this.shareSnd.video === s);
      try { const p = s.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}]; p.encodings[0].maxBitrate = shared ? SHARE_BITRATE : MAX_BITRATE; p.encodings[0].maxFramerate = shared ? 24 : 15; Promise.resolve(s.setParameters(p)).catch(() => {}); } catch (e) { /* the browser picks the rate itself */ }
    }
  }
  send(m) { this.room.signal({ to: this.id, toCid: this.cid, n: this.n, ...m }); }
  sendDesc() { const d = this.pc.localDescription; if (d) this.send({ d: { type: d.type, sdp: d.sdp }, cam: this.camStream && this.camStream.id }); }
  flushCands() { if (this.cands.length) this.send({ c: this.cands.splice(0) }); }
  restart() { if (this.restarted || !this.wasUp || this.pc.signalingState !== 'stable') return; this.restarted = true; try { this.pc.restartIce(); } catch (e) { /* the watch below builds a new link */ } }

  onSignal(m) {
    if (m.again) { if (!this.polite && m.n === this.n) this.rebuild(); return; }       // the other side cannot see or hear us, even if this side looks fine
    if (m.n < this.n) return;
    if (m.n > this.n) { this.n = m.n; this.build(); }          // the other side started again: so do we
    const pc = this.pc;
    this.q = this.q.then(() => this.pc === pc && this.take(pc, m)).catch(e => { if (this.pc === pc) console.warn('room signal', e); });
  }
  async take(pc, m) {
    if (m.d) {
      if (typeof m.cam === 'string') this.camId = m.cam;
      this.ignored = !this.polite && m.d.type === 'offer' && (this.making || pc.signalingState !== 'stable');
      if (this.ignored) return;
      if (m.d.type === 'answer' && pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(m.d);
      if (m.d.type === 'offer') { await pc.setLocalDescription(); if (this.pc === pc) this.sendDesc(); }
    }
    for (const c of m.c || []) { try { await pc.addIceCandidate(c); } catch (e) { if (!this.ignored) console.warn('room candidate', e); } }
  }

  // called every few seconds: a link that stays down is first repaired, then built again
  watch() {
    if (this.up || !this.downAt) return;
    const now = Date.now();
    if (this.wasUp && now - this.downAt > 4000) this.restart();
    if (now - this.triedAt > REBUILD && this.rebuilds < MAX_REBUILDS) this.again();
  }
  again() { if (!this.polite) return this.rebuild(); this.rebuilds++; this.triedAt = Date.now(); this.send({ again: 1 }); }        // (one side leads, so the two never rebuild against each other)
  rebuild() { this.rebuilds++; this.n++; this.build(); }
  retry() { this.downAt = Date.now(); this.rebuilds = 0; this.again(); this.room.drawTiles(); }
  get failed() { return !this.up && !!this.downAt && Date.now() - this.downAt > MSG_AFTER; }

  drop(pc) { clearTimeout(this.candT); pc.onnegotiationneeded = pc.onicecandidate = pc.ontrack = pc.oniceconnectionstatechange = pc.onconnectionstatechange = null; try { pc.close(); } catch (e) { /* already closed */ } }
  close() { this.drop(this.pc); }
}

// ---------------------------------------------------------------- the room
export class Room {
  // keyButton: the teacher's "Answer key" buttons are made by the board and only placed here
  constructor({ store, isTeacher, keyButton = null, onChange = () => {}, onLayout = () => {}, onPicture = () => {}, onPdf = () => {}, onEnd = null }) {
    Object.assign(this, { store, isTeacher, keyButton, onChange, onLayout, onPicture, onPdf, onEnd });        // onEnd: only in the classroom app, where ending the room ends the whole class
    this.me = isTeacher ? 'teacher' : store.participantId;
    this.cid = uuid().slice(0, 8);
    this.open = false; this.info = null;           // info: the teacher's latest list { sid, at, seats: [{ id, cid, name, mic, cam }] }
    this.in = false; this.stream = null; this.mic = true; this.cam = true; this.msg = null;
    this.peers = new Map(); this.tiles = new Map(); this.early = []; this.out = new Set(); this.heard = new Map(); this.timers = new Set();
    // the filter is the teacher's, a background is for everybody: outTrack is the finished picture that is shown and sent while one of them is on
    this.look = isTeacher ? loadLook() : { on: false }; this.outTrack = null; this.viewStream = null; this.lookQ = Promise.resolve();
    this.bg = this.bgOn ? keep.get('bem-room-bg', '') : ''; this.ownBg = keep.get('bem-room-bg-own', ''); if (this.bg === 'own' ? !this.ownBg : !BACKGROUNDS.some(x => x.id === this.bg)) this.bg = '';
    this.filter = new CameraFilter({ onFail: what => this.filterFailed(what), onMakeup: st => this.makeupState(st) }); this.makeup = '';
    this.panelOpen = false; this.ownRaw = false; this.lookPanel = isTeacher ? this.makeLookPanel() : null; this.panel = this.makePanel();
    this.share = null; this.shareOut = window.RTCPeerConnection && window.MediaStream ? new MediaStream() : { id: '' }; this.points = null; this.said = []; this.seen = new Set(); this.unread = 0; this.waiting = false; this.skipped = false;
    this.chatOpen = !(window.innerWidth < 720); this.pick = null; this.pickBox = h('div', { class: 'rm-pick', hidden: true }); this.chat = this.makeChat(); this.screen = this.makeScreen(); this.ink = new ShareInk(this); this.sizes = keep.get('bem-room-sizes', {}); this.bigs = new Map();
    this.bar = h('div', { class: 'rm-bar' + (isTeacher ? ' teacher' : ''), hidden: true, 'aria-label': 'Teaching room' });
    this.tileBox = h('div', { class: 'rm-tiles' }); this.ctrl = h('div', { class: 'rm-ctrl' }); this.grip = this.makeGrip();
    this.strip = h('section', { class: 'rm-strip', hidden: true, 'aria-label': 'Cameras' }, this.grip, h('div', { class: 'rm-in' }, this.tileBox, this.ctrl, this.pickBox, this.panel, this.chat));
    this.unsubs = [store.on('rtc', m => this.onRtc(m)), store.on('room', m => this.onRoom(m)), store.on('board', () => { this.checkLink(); this.ink.draw(); }), store.on('participants', () => this.checkPeople())];
    this.lastTick = Date.now(); this.iv = setInterval(() => this.tick(), BEAT);
    this.onVis = () => { if (document.visibilityState !== 'visible') return; this.heardTeacher = Date.now(); this.lastTick = Date.now(); this.wakeUp(); if (this.chatOpen) this.readChat(); };
    this.onHide = () => { if (this.in || this.waiting) this.leave({ quiet: this.isTeacher }); };
    document.addEventListener('visibilitychange', this.onVis); addEventListener('pagehide', this.onHide); this.onMsg = e => this.onFrame(e); window.addEventListener('message', this.onMsg);
    this.draw();
  }

  get bgOn() { return CONFIG.BACKGROUNDS === true; }        // (backgrounds are switched off for now; the filter works without them)
  destroy() {
    if (this.dead) return;
    if (this.isTeacher && this.in) this.end(); else this.leave();
    this.dead = true; this.ink.destroy(); clearInterval(this.iv); for (const t of this.timers) clearTimeout(t);
    this.unsubs.forEach(u => u()); document.removeEventListener('visibilitychange', this.onVis); removeEventListener('pagehide', this.onHide); window.removeEventListener('message', this.onMsg);
  }

  // ---- teacher: open and close
  async start() {
    if (!this.isTeacher || this.in || this.busy) return;
    if (this.store.board && this.store.board.link_enabled === false) return this.say('The board link is off, so students cannot come in. Turn it on under Share first.');
    if (!await this.takeMedia()) return;
    this.cid = uuid().slice(0, 8);
    this.info = { sid: uuid().slice(0, 8), at: Math.round(this.store.serverNow()), seats: [{ id: 'teacher', cid: this.cid, name: `Teacher ${CONFIG.TEACHER_NAME || ''}`.trim(), mic: this.mic, cam: this.cam }] };
    this.open = this.in = true; this.out.clear(); this.heard.clear(); this.loadPoints();
    this.beat(); this.draw();
  }
  end({ ask = false } = {}) {
    if (!this.isTeacher || !this.in) return;
    if (ask) this.summary();
    if (this.points) { this.points.ended = true; this.savePoints(); }
    const bye = { open: false, sid: this.info.sid };
    this.store.sendRoom(bye); this.later(() => this.store.sendRoom(bye), 700); this.later(() => this.store.sendRoom(bye), 2500);   // (said three times, in case one message gets lost)
    this.shut();
  }
  beat() { if (this.isTeacher && this.in) this.store.sendRoom({ open: true, ...this.info, share: this.shareInfo(), said: this.said }); }
  // a student was removed from the board
  kick(id) { if (!this.isTeacher) return; this.out.add(id); this.unseat(id); }
  unseat(id) {
    if (!this.info || !this.info.seats.some(s => s.id === id)) return;
    this.info.seats = this.info.seats.filter(s => s.id !== id); this.heard.delete(id);
    this.beat(); this.link();
  }
  async seat(m) {
    const seats = this.info.seats, old = seats.find(s => s.id === m.from);
    this.heard.set(m.from, Date.now());
    if (old && old.cid === m.cid) { if (old.mic !== !!m.mic || old.cam !== !!m.cam) { old.mic = !!m.mic; old.cam = !!m.cam; this.beat(); this.drawTiles(); } return; }
    const map = this.store.participantsMap;
    if (!map.has(m.from)) { await this.store.loadPeople(); if (!this.in || this.info.seats !== seats) return; }
    const p = map.get(m.from) || this.store.participantsMap.get(m.from);
    if (!p || this.out.has(m.from)) return;                                    // not a student of this board
    const at = seats.findIndex(s => s.id === m.from), s = { id: m.from, cid: m.cid, name: p.name, mic: !!m.mic, cam: !!m.cam, hand: false, score: this.score(m.from) };
    if (this.points && seats.length <= MAX_STUDENTS + (at >= 0 ? 1 : 0)) { const r = this.pointsOf(m.from); if (r.name !== p.name) { r.name = p.name; this.savePoints(); } }
    if (at >= 0) seats[at] = s; else if (seats.length <= MAX_STUDENTS) seats.push(s);
    this.beat(); this.link();
  }
  checkLink() { if (this.isTeacher && this.in && this.store.board && this.store.board.link_enabled === false) { this.end(); toast('The link is off, so the room was closed.'); } }
  checkPeople() { if (!this.isTeacher || !this.in) return; for (const s of [...this.info.seats]) if (s.id !== 'teacher' && !this.store.participantsMap.has(s.id)) this.unseat(s.id); }

  // ---- student: come in and leave
  // one tap: camera and microphone, then in. When the teacher is not there yet, it waits and goes in by itself.
  async join() {
    if (this.isTeacher || this.in || this.busy || this.waiting) return;
    if (!await this.takeMedia()) return;
    if (this.open) this.goIn(); else { this.waiting = true; this.draw(); }
  }
  async goIn() {
    this.waiting = false;
    if (!this.stream || this.stream.getTracks().some(t => t.readyState === 'ended')) { if (!await this.takeMedia()) return; if (!this.open) { this.waiting = true; return this.draw(); } }
    this.cid = uuid().slice(0, 8); this.in = true; this.seated = false; this.skipped = true;
    this.hi(); this.draw();
  }
  stopWaiting() { this.waiting = false; this.stopMedia(); this.draw(); }
  hi() { if (!this.isTeacher && this.in) this.store.sendRtc({ hi: 1, from: this.me, cid: this.cid, mic: this.mic, cam: this.cam }); }
  leave({ quiet = false } = {}) {
    if (this.waiting) this.stopWaiting();
    if (!this.in) return;
    if (!quiet && !this.isTeacher) this.store.sendRtc({ bye: 1, from: this.me, cid: this.cid });
    this.shut(!this.isTeacher);
  }
  shut(stayOpen = false) {
    this.stopShare({ quiet: true }); if (this.picker) this.picker.close(); this.pick = null; this.drawPick();
    for (const p of this.peers.values()) p.close();
    this.peers.clear(); this.tiles.clear(); this.early = []; this.tileBox.replaceChildren();
    this.stopMedia(); this.in = false; this.seated = false; if (!stayOpen) { this.open = false; this.info = null; }
    this.said = []; this.seen.clear(); this.unread = 0; this.chatList.replaceChildren(this.chatEmpty); this.chatInput.value = ''; this.panelOpen = false; this.drawShare();
    this.draw();
  }

  // ---- messages
  onRoom(m) {
    if (!m || typeof m !== 'object') return;
    if (m.ink) { if (!this.isTeacher && this.in && this.info && m.sid === this.info.sid) this.ink.take('teacher', m.ink); return; }        // (her writing on what is shared)
    if (this.isTeacher) {     // the teacher opened the room on another device: the newest one goes on
      if (m.open && this.in && m.sid !== this.info.sid && m.at > this.info.at) { this.shut(); this.say('The room is now open on your other device.'); }
      return;
    }
    if (!m.open) { if (this.info && m.sid === this.info.sid) this.closed(); return; }
    if (!Array.isArray(m.seats) || (this.info && m.sid !== this.info.sid && m.at < this.info.at)) return;
    const was = this.open; this.open = true; this.info = m; this.heardTeacher = Date.now();
    if (!was && !this.in) { if (!this.waiting) this.msg = null; if (this.waiting) this.goIn(); else this.draw(); }
    if (!this.in) return;
    if (Array.isArray(m.said)) for (const x of m.said) if (x) this.hear('teacher', x);
    this.drawShare(); this.drawCtrl();
    const mine = m.seats.find(s => s.id === this.me);
    if (mine && mine.cid === this.cid) { this.seated = true; this.link(); return; }
    if (mine && this.seated) { this.shut(true); this.say('You are in the room on another device or tab.'); return; }
    if (!mine && m.seats.length > MAX_STUDENTS) { this.shut(true); this.say('The room is full.'); return; }
    this.link(true); this.hi();
  }
  closed() { const inside = this.in; this.shut(); this.msg = null; this.draw(); if (inside) toast('The room has ended.'); }
  onRtc(m) {
    if (!m || typeof m !== 'object' || !this.in || m.from === this.me) return;
    if (m.hi) { if (this.isTeacher) this.seat(m); return; }
    if (m.k) return this.onNote(m);
    if (m.bye) { if (this.isTeacher && this.info.seats.some(s => s.id === m.from && s.cid === m.cid)) this.unseat(m.from); return; }
    if (m.to !== this.me || m.toCid !== this.cid) return;
    const p = this.peers.get(m.from);
    if (p && p.cid === m.cid) p.onSignal(m);
    else { this.early.push({ m, t: Date.now() }); if (this.early.length > 60) this.early.shift(); }        // from somebody who is not on our list yet: kept for a moment
  }
  signal(m) { this.store.sendRtc({ from: this.me, cid: this.cid, ...m }); }

  // make the links match the teacher's list
  link(none = false) {
    if (!this.in) return;
    const want = new Map(none ? [] : this.info.seats.filter(s => s.id !== this.me).map(s => [s.id, s]));
    for (const [id, p] of [...this.peers]) { const w = want.get(id); if (!w || w.cid !== p.cid) { p.close(); this.peers.delete(id); this.dropTile(id); } }
    for (const [id, s] of want) if (!this.peers.has(id)) {
      const p = new Peer(this, s); this.peers.set(id, p);
      const mine = this.early.filter(x => x.m.from === id && x.m.cid === s.cid); this.early = this.early.filter(x => !mine.includes(x));
      for (const x of mine) p.onSignal(x.m);
    }
    this.drawTiles();
  }

  tick() {
    const now = Date.now();
    if (now - this.lastTick > BEAT * 4) { this.heardTeacher = now; for (const id of this.heard.keys()) this.heard.set(id, now); }   // this device was asleep: give the others a moment to be heard again
    this.lastTick = now;
    this.early = this.early.filter(x => now - x.t < 15000);
    if (this.isTeacher) {
      if (!this.in) return;
      this.checkLink(); if (!this.in) return;
      for (const s of [...this.info.seats]) { const p = this.peers.get(s.id); if (s.id !== 'teacher' && now - (this.heard.get(s.id) || 0) > GONE && !(p && p.up)) this.unseat(s.id); }
      this.beat();
    } else {
      const t = this.peers.get('teacher');
      if (this.open && now - this.heardTeacher > GONE && !(t && t.up)) return this.closed();       // the teacher's page is gone: nobody stays on camera without her
      this.hi();
    }
    for (const p of this.peers.values()) p.watch();
    this.checkOwn();
    if (this.in) this.drawTiles();
  }
  // the teacher must never look at a black tile of herself: a filtered picture that does not start here is replaced by the plain one
  checkOwn() {
    const t = this.tiles.get(this.me), v = t && t.video; if (!v || !this.in || !this.cam || !this.hasCam || document.visibilityState !== 'visible' || Date.now() - (this.ownAt || 0) < 3000) return;
    const blank = !v.videoWidth || v.paused, track = this.stream && this.stream.getVideoTracks()[0];
    if (blank && this.viewStream && !this.ownRaw) { this.ownRaw = true; this.drawTiles(); return; }
    // the plain camera shows nothing: an iPad that did not start it, or another app holding the camera
    const stuck = blank || !!(track && track.muted);
    if (stuck) this.play(v);
    this.ownStuck = stuck ? (this.ownStuck || 0) + 1 : 0;
  }
  later(fn, ms) { const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms); this.timers.add(t); }

  // ---- this device's camera and microphone
  async takeMedia() {
    this.busy = true; this.msg = null; this.draw();
    try { this.setStream(await openMedia()); await this.applyFilter(); return !this.dead || (this.stopMedia(), false); }
    catch (e) { if (e !== 'unsupported') console.warn('camera', e && e.name); this.msg = { text: mediaError(e), camera: true }; return false; }
    finally { this.busy = false; if (!this.dead) this.draw(); }
  }
  setStream(s) {
    this.stream = s;
    for (const t of s.getTracks()) { t.enabled = t.kind === 'audio' ? this.mic : this.cam; t.onended = () => { if (this.stream === s) { this.drawTiles(); this.wakeUp(); } }; }
    this.hasMic = s.getAudioTracks().length > 0; this.hasCam = s.getVideoTracks().length > 0;
    if (!this.hasMic) this.mic = false; if (!this.hasCam) this.cam = false;
  }
  stopMedia() { this.filter.stop(); this.outTrack = this.viewStream = null; const s = this.stream; this.stream = null; if (s) for (const t of s.getTracks()) { t.onended = null; t.stop(); } this.mic = this.cam = true; this.lost = false; }
  // iPads and phones take the camera away when the page goes to the background: take it back and give it to the links that are already up
  async wakeUp(force) {
    if (!this.in || this.waking || document.visibilityState !== 'visible') return;
    for (const v of this.tileBox.querySelectorAll('video')) this.play(v);
    this.filter.wake();
    if (!this.isTeacher && this.shareVideo) this.playShare();
    if (!force && !this.stream.getTracks().some(t => t.readyState === 'ended')) return;
    this.waking = true; this.ownStuck = 0;
    try {
      const old = this.stream, s = await openMedia();
      if (!this.in || this.stream !== old) { s.getTracks().forEach(t => t.stop()); return; }
      for (const t of old.getTracks()) { t.onended = null; t.stop(); }
      this.setStream(s); this.lost = false;
      await this.applyFilter();
      for (const p of this.peers.values()) for (const t of this.sendTracks()) await p.setTrack(t);
    } catch (e) { this.lost = true; }
    finally { this.waking = false; if (this.in) { this.tell(); this.drawCtrl(); this.drawTiles(); } }
  }
  toggle(kind) {
    if (!this.in) return;
    this[kind] = !this[kind];
    for (const t of kind === 'mic' ? this.stream.getAudioTracks() : this.stream.getVideoTracks()) t.enabled = this[kind];
    if (kind === 'cam') { if (this.outTrack) this.outTrack.enabled = this.cam; else if (this.cam && this.wantFilter) this.applyFilter(); }
    this.tell(); this.drawCtrl(); this.drawTiles();
  }
  tell() { if (this.isTeacher) { Object.assign(this.info.seats[0], { mic: this.mic, cam: this.cam }); this.beat(); } else this.hi(); }

  // ---- the camera filter
  sendTracks() { const s = this.stream; return !s ? [] : this.outTrack ? [...s.getAudioTracks(), this.outTrack] : s.getTracks(); }
  get wantFilter() { return this.look.on || !!this.look.makeup || !!this.bg; }
  // one change at a time, so quick taps cannot cross each other
  applyFilter() { return this.lookQ = this.lookQ.then(() => this.swapPicture()).catch(e => console.warn('filter', e)); }
  async swapPicture() {
    const stream = this.stream, raw = stream && stream.getVideoTracks()[0];
    let out = null, bg = null;
    if (raw && raw.readyState !== 'ended' && raw.enabled && this.wantFilter) {
      if (this.bg) { try { bg = await this.bgPicture(); } catch (e) { this.noBackground('That background could not be opened.'); } }
      if (this.filter.out && this.filter.track === raw && (this.look.on || this.look.makeup || bg)) {      // already running: only the look or the background changes, the others keep the same track
        try { if (this.filter.bg !== bg) await this.filter.setBackground(bg); this.filter.set(this.look); this.drawCtrl(); return; }
        catch (e) { if (!e.bg) throw e; console.warn('filter', e.message); bg = null; this.noBackground('Backgrounds do not work on this device. Your normal camera is being used.'); }
      }
      for (let i = 0; i < 2 && !out && this.stream === stream && (this.look.on || this.look.makeup || bg); i++) {
        try { out = await this.filter.start(raw, this.look, bg); }
        catch (e) {
          console.warn('filter', e && e.message); if (this.stream !== stream) break;
          if (bg) { bg = null; this.noBackground('Backgrounds do not work on this device. Your normal camera is being used.'); }
          else { this.filterOff(); this.say('The filter does not work on this device. Your normal camera is being used.'); }
        }
      }
    }
    if (!out) this.filter.stop();
    if (this.stream !== stream || !raw) { this.filter.stop(); this.outTrack = this.viewStream = null; return; }
    if (out) out.enabled = this.cam;
    this.outTrack = out; this.viewStream = out ? new MediaStream([out]) : null; this.ownRaw = false; this.ownAt = Date.now();
    for (const p of this.peers.values()) await p.setTrack(out || raw);
    if (this.in) { this.drawCtrl(); this.drawTiles(); }
  }
  setFilter(on) { this.look.on = on; saveLook(this.look); this.drawCtrl(); return this.applyFilter(); }
  filterOff() { this.look.on = this.look.makeup = false; this.makeup = ''; saveLook(this.look); }
  setMakeup(on) { this.look.makeup = on; if (!on) this.makeup = ''; saveLook(this.look); this.drawCtrl(); this.drawPanel(); return this.applyFilter(); }
  makeupState(st) {
    if (st === 'failed') { this.look.makeup = false; this.makeup = ''; saveLook(this.look); this.say('Makeup does not work on this device. The rest of the camera goes on as before.'); this.applyFilter(); }
    else this.makeup = st;
    this.drawPanel();
  }
  filterFailed(what) {
    if (what === 'dark') { this.filterOff(); if (this.bg) this.noBackground(''); this.say('The filter gave a black picture on this device, so your normal camera is being used.'); this.filter.stop(); return this.applyFilter(); }
    if (what === 'lost') { const now = Date.now(), soon = now - (this.lostAt || 0) < 60000; this.lostAt = now; if (!soon) { this.filter.stop(); return this.applyFilter(); } }        // (once a minute it may simply start again)
    if (what === 'bg') { this.noBackground('The background stopped. Your normal camera is being used.'); return this.applyFilter(); }
    this.filterOff(); if (this.bg) this.noBackground('The background stopped. Your normal camera is being used.'); else this.say('The filter stopped. Your normal camera is being used.');
    this.filter.stop(); this.applyFilter();
  }

  // ---- the background
  noBackground(text) { this.bg = ''; keep.set('bem-room-bg', ''); if (text) this.say(text); }
  bgPicture() {
    if (this.bg !== 'own') return this.builtIn(this.bg);
    if (this.ownPic && this.ownPic.from === this.ownBg) return this.ownPic;
    return new Promise((ok, no) => { const i = new Image(); i.onload = () => { i.from = this.ownBg; this.ownPic = i; ok(i); }; i.onerror = no; i.src = this.ownBg; });
  }
  builtIn(id) {
    // the photo; if it cannot be fetched, the drawn scene takes its place
    this.pics = this.pics || new Map();
    if (this.pics.has(id)) return this.pics.get(id);
    return new Promise(done => {
      const i = new Image(), end = pic => { clearTimeout(t); if (pic === i) this.pics.set(id, i); done(pic); }, t = setTimeout(() => end(paintBackground(id)), 8000);
      i.onload = () => end(i); i.onerror = () => end(paintBackground(id)); i.src = bgUrl(id);
    });
  }
  async setBackground(id) {
    if (this.bgBusy) return;
    this.bg = id; keep.set('bem-room-bg', id); this.bgBusy = !!id; this.drawCtrl();
    await this.applyFilter(); this.bgBusy = false; if (this.in) this.drawCtrl();
  }
  async addOwnBackground(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const c = document.createElement('canvas'); c.width = 960; c.height = 720; coverDraw(c.getContext('2d'), img, 960, 720);
      this.ownBg = c.toDataURL('image/jpeg', 0.82);
      if (!keep.set('bem-room-bg-own', this.ownBg)) toast('Your picture works now, but this device has no room to remember it.');
      await this.setBackground('own');
    } catch (e) { toast('This picture cannot be opened. Try a JPEG or PNG picture.', 'bad'); }
    finally { URL.revokeObjectURL(url); }
  }
  makePanel() {
    const file = h('input', { type: 'file', class: 'rm-file', accept: 'image/*', tabindex: '-1', 'aria-hidden': 'true' });
    file.addEventListener('change', () => { const f = file.files && file.files[0]; file.value = ''; if (f) this.addOwnBackground(f); });
    this.bgFile = file; this.bgGrid = h('div', { class: 'rm-bgs', role: 'group', 'aria-label': 'Background' }); this.lookBox = h('div', { class: 'rm-lookbox' });
    // the picture stays at the top, whatever is being changed below it
    this.prevBox = h('div', { class: 'rm-prev' }); this.makeBox = this.isTeacher ? h('div', { class: 'rm-makeup' }) : null;
    return h('div', { class: 'rm-panel', hidden: true, role: 'group', 'aria-label': 'Camera look' }, h('header', null, h('b', null, 'Camera look'), h('button', { class: 'btn sm', onclick: () => { this.panelOpen = false; this.drawCtrl(); } }, 'Done')),
      this.prevBox, h('div', { class: 'rm-pbody' }, this.bgGrid, this.lookBox, this.lookPanel, this.makeBox, file));
  }
  drawPanel() {
    const open = this.in && this.panelOpen && this.hasCam && (this.isTeacher || this.bgOn); this.panel.hidden = !open; this.drawPreview(open);
    if (this.lookPanel) this.lookPanel.hidden = !(this.look.on && this.hasCam);
    if (!open) return; this.bgGrid.hidden = !this.bgOn; this.drawMakeup();
    if (this.isTeacher) this.lookBox.replaceChildren(h('button', { class: 'rm-wide' + (this.look.on ? ' lit' : ''), 'aria-pressed': String(this.look.on), onclick: () => this.setFilter(!this.look.on) }, iconEl('filter', 20), this.look.on ? 'Filter on' : 'Filter off'));
    if (!this.bgOn) return;
    const thumb = (id, name) => h('button', { class: 'rm-bg', 'data-bg': id, disabled: !!this.bgBusy, onclick: () => this.setBackground(id) }, id ? h('img', { src: bgUrl(id), alt: '' }) : h('i', null, iconEl('close', 24)), h('span', null, name));
    if (!this.bgGrid.children.length || this.bgGrid.own !== this.ownBg) {
      this.bgGrid.own = this.ownBg;
      const own = this.ownBg ? h('button', { class: 'rm-bg', 'data-bg': 'own', onclick: () => this.setBackground('own') }, h('img', { src: this.ownBg, alt: '' }), h('span', null, 'My picture')) : null;
      this.bgGrid.replaceChildren(...[thumb('', 'None'), ...BACKGROUNDS.map(b => thumb(b.id, b.name)), own, h('button', { class: 'rm-bg add', onclick: () => this.bgFile.click() }, h('i', null, iconEl('plus', 24)), h('span', null, 'Add your own'))].filter(Boolean));
    }
    for (const b of this.bgGrid.children) { b.disabled = !!this.bgBusy; if (b.dataset.bg !== undefined) { b.setAttribute('aria-pressed', String(b.dataset.bg === this.bg)); b.classList.toggle('busy', !!this.bgBusy && b.dataset.bg === this.bg); } }
  }
  drawPreview(open) {
    if (!open) { if (this.prev) { this.prev.srcObject = null; this.prev.remove(); this.prev = null; } return; }
    if (!this.prev) { const v = this.prev = h('video', { class: 'own', autoplay: true, playsinline: true, 'webkit-playsinline': true, muted: true, 'aria-label': 'Your picture' }); v.muted = v.autoplay = v.playsInline = true; this.prevBox.replaceChildren(v); }
    const pic = this.myPicture(); if (this.prev.srcObject !== pic) { this.prev.srcObject = pic; this.play(this.prev); }
  }
  myPicture() { return (!this.ownRaw && this.viewStream) || this.stream; }
  drawMakeup() {
    const box = this.makeBox, k = this.look; if (!box) return;
    const key = [k.makeup, k.lip, this.makeup].join(); if (key === this.makeKey) return; this.makeKey = key;
    const note = { loading: 'Getting makeup ready…', noface: 'Looking for your face…' }[this.makeup];
    const slide = (f, label) => { const i = h('input', { type: 'range', min: 0, max: 100, step: 1, 'aria-label': label }); i.value = k[f]; i.addEventListener('input', () => { k[f] = Number(i.value); this.filter.set(k); saveLook(k); }); return h('label', null, h('span', null, label), i); };
    box.replaceChildren(...[h('button', { class: 'rm-wide' + (k.makeup ? ' lit' : ''), 'aria-pressed': String(!!k.makeup), onclick: () => this.setMakeup(!k.makeup) }, iconEl('filter', 20), k.makeup ? 'Makeup on' : 'Makeup off'),
      k.makeup && note ? h('p', { class: 'rm-mnote', role: 'status' }, note) : null,
      k.makeup ? h('div', { class: 'rm-lips', role: 'group', 'aria-label': 'Lip colour' }, LIPS.map(([id, name, hex]) => h('button', { 'aria-pressed': String(k.lip === id), onclick: () => { k.lip = id; this.filter.set(k); saveLook(k); this.drawMakeup(); } }, h('i', { style: { background: hex } }), name))) : null,
      k.makeup ? slide('lipPower', 'Lip colour') : null, k.makeup ? slide('blush', 'Blush') : null].filter(Boolean));
  }
  makeLookPanel() {
    const row = (key, label, min, max) => {
      const input = h('input', { type: 'range', min, max, step: 1, 'aria-label': label });
      input.value = this.look[key];
      input.addEventListener('input', () => { this.look[key] = Number(input.value); this.filter.set(this.look); saveLook(this.look); });
      return h('label', null, h('span', null, label), input);
    };
    return h('div', { class: 'rm-look', hidden: true }, row('smooth', 'Smooth skin', 0, 100), row('bright', 'Brighter', 0, 100), row('warm', 'Cool or warm', -50, 50));
  }

  // ---- what is on the screen
  say(text) { this.msg = { text }; this.draw(); }
  draw() {
    if (this.dead) return;
    const kids = [], b = (label, ic, fn, cls = '') => h('button', { class: 'btn sm ' + cls, disabled: !!this.busy, onclick: fn }, iconEl(ic, 20), label);
    if (this.msg) kids.push(h('div', { class: 'rm-msg', role: 'status' }, h('span', null, this.msg.text),
      h('div', { class: 'rm-msg-acts' }, this.msg.camera ? h('button', { class: 'btn sm', onclick: async () => toast(await copyText(location.href) ? 'Link copied.' : 'Copy the address at the top of the page.') }, iconEl('copy', 18), 'Copy link') : null,
        h('button', { class: 'btn sm', onclick: () => { this.msg = null; this.draw(); } }, 'OK'))));
    if (this.isTeacher && !this.in) kids.push(h('div', { class: 'rm-acts' }, b(this.busy ? 'Starting…' : 'Enter classroom', 'cam', () => this.start(), 'primary')));
    const lobby = !this.isTeacher && !this.in && !this.skipped;
    if (!this.isTeacher && !this.in) kids.push(h('div', { class: 'rm-join' },
      lobby ? h('img', { class: 'rm-logo', src: asset('img/logo.png'), alt: 'Bright EngMath' }) : null,
      lobby && this.store.board ? h('b', { class: 'rm-title' }, this.store.board.title) : null,
      this.waiting ? h('div', { class: 'rm-wait', role: 'status' }, h('b', null, 'Waiting for your teacher'), h('span', null, 'You will go in by yourself when the class opens.')) : null,
      this.waiting ? h('button', { class: 'btn', onclick: () => this.stopWaiting() }, 'Cancel') : b(this.busy ? 'Starting…' : 'Enter classroom', 'cam', () => this.join(), 'primary'),
      lobby && !this.waiting ? h('button', { class: 'rm-skip', onclick: () => { this.skipped = true; this.draw(); } }, 'Open the board without a camera') : null));
    this.bar.classList.toggle('lobby', lobby);
    this.bar.replaceChildren(...kids); this.bar.hidden = !kids.length; this.bar.classList.toggle('has-msg', !!this.msg);
    this.strip.hidden = !this.in;
    if (this.in) { this.drawCtrl(); this.drawTiles(); } else { this.ctrl.replaceChildren(); this.ctrlKey = this.leaveBtn = null; this.panel.hidden = true; this.drawPreview(false); if (this.lookPanel) this.lookPanel.hidden = true; }
    this.setWidth(); this.onChange();
  }
  drawCtrl() {
    if (!this.in || this.dead) return;
    // only when something changed: a button that is swapped under a finger never gets its tap
    const up = !!(this.mySeat() || {}).hand, key = [this.hasMic, this.mic, this.hasCam, this.cam, this.bgBusy, this.panelOpen, this.chatOpen, this.unread, this.bg, this.ownBg.length, this.look.on, up, !!this.share, this.bgOn].join();
    if (key === this.ctrlKey) return; this.ctrlKey = key;
    const b = (label, ic, on, fn, cls = '') => h('button', { class: 'rm-b ' + cls, 'aria-pressed': on === null ? null : String(on), onclick: fn }, iconEl(ic, 22), h('span', null, label));
    const mic = b(this.hasMic ? (this.mic ? 'Mic on' : 'Mic off') : 'No mic', this.mic ? 'mic' : 'micoff', this.mic, () => this.toggle('mic'), this.mic ? '' : 'off'); mic.disabled = !this.hasMic;
    const cam = b(this.hasCam ? (this.cam ? 'Camera on' : 'Camera off') : 'No camera', this.cam ? 'cam' : 'camoff', this.cam, () => this.toggle('cam'), this.cam ? '' : 'off'); cam.disabled = !this.hasCam;
    const bg = this.hasCam && (this.isTeacher || this.bgOn) ? b(this.bgBusy ? 'Loading…' : this.bgOn ? 'Background' : 'Filter', this.bgOn ? 'bg' : 'filter', this.panelOpen, () => { this.panelOpen = !this.panelOpen; this.drawCtrl(); }, this.panelOpen ? 'lit' : '') : null;
    const chat = b('Chat', 'chat', this.chatOpen, () => this.openChat(!this.chatOpen), this.chatOpen ? 'lit' : ''); if (this.unread) chat.append(h('em', { class: 'rm-unread', 'aria-label': `${this.unread} new` }, this.unread > 9 ? '9+' : String(this.unread)));
    const extra = this.isTeacher ? b(this.share ? 'Sharing' : 'Share', 'screen', !!this.share, () => this.openShare(), this.share ? 'lit' : '') : b(up ? 'Hand up' : 'Raise hand', 'hand', up, () => this.raise(!up), up ? 'lit' : '');
    this.chat.hidden = !this.chatOpen; this.drawPanel();
    if (this.isTeacher && !this.leaveBtn) this.leaveBtn = this.endButton('rm-b end', this.onEnd ? 'End class' : 'Leave');
    this.ctrl.replaceChildren(...[mic, cam, bg, chat, extra, this.isTeacher ? this.leaveBtn : b('Leave', 'close', null, () => this.leave(), 'end')].filter(Boolean));
  }
  // two taps end the room, so a stray touch does not
  endButton(cls, word = 'Leave') {
    const lbl = h('span', null, word); let t = 0;
    const btn = h('button', { class: cls, title: 'End the class for everyone', onclick: () => {
      const calm = () => { clearTimeout(t); t = 0; lbl.textContent = word; btn.classList.remove('sure'); };
      if (t) { calm(); this.end({ ask: true }); if (this.onEnd) this.onEnd(); return; }
      lbl.textContent = 'Tap to end'; btn.classList.add('sure'); t = setTimeout(calm, 4000);
    } }, iconEl('close', 22), lbl);
    return btn;
  }
  tile(id, own) {
    let t = this.tiles.get(id);
    if (!t) {
      const video = h('video', { class: own ? 'own' : '', autoplay: true, playsinline: true, 'webkit-playsinline': true, 'data-id': id }); video.autoplay = true; video.playsInline = true;
      if (own) { video.muted = true; video.setAttribute('muted', ''); }
      video.addEventListener('loadedmetadata', () => this.play(video));
      const note = h('div', { class: 'rm-note', hidden: true }), name = h('span', { class: 'rm-name' }), mic = h('span', { class: 'rm-mic', title: 'Microphone off', hidden: true }, iconEl('micoff', 16));
      const hand = this.isTeacher && !own ? h('button', { class: 'rm-hand', title: 'Lower the hand', hidden: true, onclick: () => this.lower(id) }, iconEl('hand', 18), 'Hand up') : h('span', { class: 'rm-hand', hidden: true }, iconEl('hand', 18), 'Hand up');
      const size = h('button', { class: 'rm-size', onclick: e => { e.stopPropagation(); this.resize(id); } });
      const score = this.isTeacher === own ? null : h('div', { class: 'rm-score', hidden: true }, h('div', { class: 'rm-pts' }, h('div', { class: 'rm-meter', 'aria-hidden': 'true' }, Array.from({ length: 10 }, () => h('i'))), h('b')),
        this.isTeacher ? h('div', { class: 'rm-give' }, h('button', { 'aria-label': 'Take one point away', onclick: () => this.give(id, -1) }, '−1'), h('button', { class: 'plus', 'aria-label': 'Give one point', onclick: () => this.give(id, 1) }, '+1')) : null);
      const el = h('div', { class: 'rm-tile', 'data-id': id }, h('div', { class: 'rm-view', onclick: () => { for (const v of this.tileBox.querySelectorAll('video')) this.play(v); } }, video, note, name, mic, hand, size), score);
      t = { el, video, note, name, mic, hand, size, score }; this.tiles.set(id, t);
    }
    return t;
  }
  dropTile(id) { const t = this.tiles.get(id); if (t) { t.video.srcObject = null; t.el.remove(); this.tiles.delete(id); } }
  play(v) { try { const r = v.play(); if (r && r.then) r.then(() => { if (v._stuck) { v._stuck = false; this.drawTiles(); } }, e => { if (e && e.name === 'NotAllowedError' && !v._stuck) { v._stuck = true; this.drawTiles(); } }); } catch (e) { /* next try on a tap */ } }
  showStream(p) { const t = this.tile(p.id, false); if (t.video.srcObject !== p.stream) t.video.srcObject = p.stream; this.play(t.video); this.drawTiles(); }
  drawTiles() {
    if (!this.in || this.dead) return;
    const seats = (this.info && this.info.seats) || [], order = [];
    const own = this.tile(this.me, true); own.name.textContent = 'You';
    const mine = this.myPicture();
    if (own.video.srcObject !== mine) { own.video.srcObject = mine; this.play(own.video); this.ownAt = Date.now(); }
    if (this.prev) this.drawPreview(true);
    const camLost = this.lost || (this.stream && this.stream.getVideoTracks().some(t => t.readyState === 'ended'));
    const stuck = !camLost && this.cam && this.hasCam && this.ownStuck >= 2, joining = !camLost && !stuck && this.cam && !this.isTeacher && !this.seated;
    own.note.classList.toggle('small', joining);          // (her own picture stays in view while the seat is being given)
    this.note(own, camLost ? h('button', { class: 'rm-try', onclick: () => this.wakeUp() }, 'Turn camera back on') : !this.cam ? (this.hasCam ? 'Camera off' : 'No camera')
      : stuck ? [h('span', null, 'No picture. Close other camera apps.'), h('button', { class: 'rm-try', onclick: () => this.wakeUp(true) }, 'Show my camera')] : joining ? 'Joining…' : '');
    own.mic.hidden = this.mic; this.dress(own, this.me, seats.find(x => x.id === this.me) || {}, 'you'); order.push(own.el);
    for (const p of this.peers.values()) {
      const s = seats.find(x => x.id === p.id) || {}, t = this.tile(p.id, false);
      t.name.textContent = s.name || 'Student'; t.mic.hidden = s.mic !== false; this.dress(t, p.id, s, s.name || 'Student');
      this.note(t, p.up ? (t.video._stuck ? 'Tap to see and hear' : s.cam === false ? 'Camera off' : '')
        : p.failed ? [h('span', null, 'Camera cannot connect. The board still works.'), h('button', { class: 'rm-try', onclick: () => p.retry() }, 'Try again')] : p.wasUp ? 'Connecting again…' : 'Connecting…');
      order.push(t.el);
    }
    if (this.isTeacher && !this.peers.size) { if (!this.waitEl) this.waitEl = h('div', { class: 'rm-tile wait' }, h('div', { class: 'rm-view' }, h('div', { class: 'rm-note' }, 'Waiting for students'))); order.push(this.waitEl); }
    const now = [...this.tileBox.children];
    if (now.length !== order.length || now.some((e, i) => e !== order[i])) {       // (moving a playing video in the page can pause it: only touch what changed)
      for (const e of now) if (!order.includes(e)) e.remove();
      order.forEach((e, i) => { if (this.tileBox.children[i] !== e) this.tileBox.insertBefore(e, this.tileBox.children[i] || null); });
      for (const v of this.tileBox.querySelectorAll('video')) if (v.paused || !v.videoWidth) this.play(v);      // (again, now that it is on the page)
    }
  }
  // the raised hand, the size and the points on a tile
  dress(t, id, s, name) {
    t.hand.hidden = !s.hand;
    const big = this.isBig(id); if (t.big !== big) { t.big = big; t.el.classList.toggle('big', big); t.size.replaceChildren(iconEl(big ? 'small' : 'big', 18)); }
    const label = `Make ${name} ${big ? 'smaller' : 'bigger'}`; if (t.size.title !== label) { t.size.title = label; t.size.setAttribute('aria-label', label); }
    if (!t.score) return;
    const n = Number(s.score) || 0; t.score.hidden = !this.isTeacher && !this.seated; if (t.n === n) return; t.n = n;
    t.score.querySelector('b').textContent = `${n} point${n === 1 ? '' : 's'}`; const full = n ? (n - 1) % 10 + 1 : 0; t.score.querySelectorAll('.rm-meter i').forEach((e, i) => e.classList.toggle('on', i < full));
  }
  // the person you talk to starts big and your own picture small; everybody can change that for their own screen
  isBig(id) {
    if (this.bigs.has(id)) return this.bigs.get(id);
    const v = id === this.me ? this.sizes.me : id === 'teacher' ? this.sizes.teacher : undefined; if (v !== undefined) return !!v;
    return id === 'teacher' ? !this.isTeacher : id !== this.me && this.isTeacher && this.peers.size < 2;
  }
  resize(id) { const v = !this.isBig(id); this.bigs.set(id, v); if (id === this.me || id === 'teacher') { this.sizes[id === this.me ? 'me' : 'teacher'] = v; keep.set('bem-room-sizes', this.sizes); } this.drawTiles(); }
  // the handle between the page and the cameras
  makeGrip() {
    const el = h('div', { class: 'rm-grip', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': 'Drag to make the cameras bigger or smaller' });
    let from = null;
    el.addEventListener('pointerdown', e => { e.preventDefault(); from = { x: e.clientX, w: this.strip.getBoundingClientRect().width }; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', e => { if (from) this.setWidth(from.w + from.x - e.clientX); });
    const done = () => { if (from) { from = null; keep.set('bem-room-w', this.width); } }; el.addEventListener('pointerup', done); el.addEventListener('pointercancel', done);
    el.addEventListener('keydown', e => { const d = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0; if (!d) return; e.preventDefault(); this.setWidth(this.width + d); keep.set('bem-room-w', this.width); });
    return el;
  }
  setWidth(w) {
    const was = this.width; if (w === undefined) w = this.width || keep.get('bem-room-w', STRIP_DEFAULT);
    this.width = Math.round(Math.min(STRIP_MAX, Math.max(STRIP_MIN, Number(w) || STRIP_DEFAULT)));
    const on = this.strip.parentElement; if (on) on.style.setProperty('--rm-w', this.width + 'px'); if (was && was !== this.width) this.onLayout();
  }

  // ---- chat and raised hands
  mySeat() { return this.info && this.info.seats.find(s => s.id === this.me); }
  makeChat() {
    this.chatEmpty = h('p', { class: 'rm-empty' }, 'Messages show here. They are not saved.');
    this.chatList = h('div', { class: 'rm-msgs', role: 'log', 'aria-live': 'polite' }, this.chatEmpty);
    this.chatInput = h('textarea', { rows: 1, maxlength: CHAT_MAX, placeholder: 'Write a message', 'aria-label': 'Write a message', enterkeyhint: 'send' });
    this.chatInput.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); this.sendChat(); } });      // (while Thai or another script is being put together, Enter only finishes the word)
    this.chatInput.addEventListener('focus', () => this.readChat());
    return h('div', { class: 'rm-chat' }, this.chatList, h('div', { class: 'rm-write' }, this.chatInput, h('button', { class: 'rm-send', 'aria-label': 'Send', title: 'Send', onclick: () => this.sendChat() }, iconEl('send', 22))));
  }
  openChat(on) { this.chatOpen = on; if (on) this.unread = 0; this.drawCtrl(); this.onLayout(); if (on) this.chatList.scrollTop = this.chatList.scrollHeight; }
  readChat() { if (this.unread) { this.unread = 0; this.drawCtrl(); } }
  sendChat() {
    const text = this.chatInput.value.trim().slice(0, CHAT_MAX); if (!text || !this.in) return;
    const x = { id: uuid().slice(0, 12), text }; this.chatInput.value = '';
    if (this.isTeacher) { this.said = [...this.said, x].slice(-6); this.beat(); } else this.signal({ k: 'chat', ...x });
    this.hear(this.me, x);
  }
  // text is only ever put on the page as text
  hear(from, x) {
    const text = typeof x.text === 'string' ? x.text.trim().slice(0, CHAT_MAX) : ''; if (!text || typeof x.id !== 'string' || this.seen.has(x.id)) return;
    this.seen.add(x.id); this.chatEmpty.remove();
    const own = from === this.me, s = this.info.seats.find(q => q.id === from), at = this.chatList, low = at.scrollHeight - at.scrollTop - at.clientHeight < 60;
    at.append(h('div', { class: 'rm-line' + (own ? ' own' : '') }, h('b', null, own ? 'You' : (s && s.name) || 'Student'), h('p', null, text)));
    while (at.children.length > CHAT_KEEP) at.firstChild.remove();
    if (own || low) at.scrollTop = at.scrollHeight;
    if (!own && (!this.chatOpen || document.visibilityState !== 'visible')) { this.unread++; this.drawCtrl(); }
  }
  onNote(m) {
    const s = this.info && this.info.seats.find(q => q.id === m.from);
    if (!s || s.cid !== m.cid || m.from === 'teacher') return;                 // only people on the teacher's list; the teacher's own lines never come this way
    if (m.k === 'chat') return this.hear(m.from, m);
    if (m.k === 'ink') return this.ink.take(m.from, m.ink);
    if (m.k === 'inkask' && this.isTeacher) { if (m.sh === this.ink.id) this.ink.give(m.from); return; }
    if (m.k === 'hand' && this.isTeacher && s.hand !== !!m.up) { s.hand = !!m.up; this.beat(); this.drawTiles(); }
  }
  raise(up) { this.signal({ k: 'hand', up }); }
  lower(id) { const s = this.info && this.info.seats.find(q => q.id === id); if (this.isTeacher && s && s.hand) { s.hand = false; this.beat(); this.drawTiles(); } }

  // ---- points for attention (the teacher's copy stays on her device)
  loadPoints() {
    if (this.store.memoryOnly) { this.points = this.store.points ||= { at: Date.now(), ended: false, list: {} }; return; }        // (the classroom app keeps nothing on the device)
    const all = keep.get('bem-room-points', {}), old = all[this.store.boardId];
    this.points = old && !old.ended && Date.now() - old.at < 4 * 3600e3 ? old : { at: Date.now(), ended: false, list: {} };      // a refresh in the middle of the class goes on with the same points
  }
  savePoints() {
    if (this.store.memoryOnly) { this.store.keepSoon(); return; }
    const all = keep.get('bem-room-points', {}); this.points.at = Date.now(); all[this.store.boardId] = this.points;
    keep.set('bem-room-points', Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 20)));
  }
  pointsOf(id) { return this.points.list[id] ||= { name: '', up: 0, down: 0 }; }
  score(id) { const r = this.points && this.points.list[id]; return r ? r.up - r.down : 0; }
  give(id, d) {
    const s = this.isTeacher && this.in && this.info.seats.find(q => q.id === id); if (!s || (d < 0 && !this.score(id))) return;
    const r = this.pointsOf(id); r.name = s.name; if (d > 0) r.up++; else r.down++;
    s.score = this.score(id); this.savePoints(); this.beat(); this.drawTiles();
  }
  summary() {
    const list = Object.values((this.points || {}).list || {}).filter(r => r.name); if (!list.length) return;
    const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), title = (this.store.board || {}).title || '';
    const text = r => [`Class report for ${r.name}`, day, title ? `Lesson: ${title}` : '', `Attention points: ${r.up - r.down}`, `Points given: ${r.up}${r.down ? `, points taken away: ${r.down}` : ''}`, `Teacher ${CONFIG.TEACHER_NAME || ''}`.trim()].filter(Boolean).join('\n');
    modal({ title: 'Class points', body: h('div', { class: 'rm-sum' }, list.map(r => h('div', { class: 'rm-sumrow' }, h('div', null, h('b', null, r.name), h('span', null, `${r.up - r.down} point${r.up - r.down === 1 ? '' : 's'}`)),
      h('pre', null, text(r)), h('button', { class: 'btn primary', onclick: async () => toast(await copyText(text(r)) ? `Report for ${r.name} copied.` : 'Could not copy. Select the text and copy it.') }, iconEl('copy', 18), 'Copy for parents')))) });
  }

  // ---- what the teacher shares, over the page and never over the cameras
  makeScreen() {
    this.shareBody = h('div', { class: 'rm-sbody' }); this.shareTop = h('div', { class: 'rm-stop' });
    return h('section', { class: 'rm-screen', hidden: true, 'aria-label': 'Shared by the teacher' }, this.shareTop, this.shareBody);
  }
  openShare() { if (this.isTeacher && this.in) shareDialog({ onStart: s => this.startShare(s), onPicture: f => this.onPicture(f), onPdf: f => this.onPdf(f), onLibrary: () => this.openLibrary() }); }
  shareInfo() { const s = this.share, has = k => s.stream.getTracks().some(t => t.kind === k); return !s ? null : { ...(s.kind === 'lib' ? { id: s.id, kind: 'lib', item: s.item, st: s.st } : { id: s.id, sid: this.shareOut.id, kind: s.kind, v: has('video'), a: has('audio') }), ink: this.ink.info() }; }
  sendInk(x) { if (!this.in) return; if (this.isTeacher) this.store.sendRoom({ sid: this.info.sid, ink: x }); else this.signal({ k: 'ink', ink: x }); }
  inkPage() { const l = this.lib; if (!l) return 0; const st = this.isTeacher ? this.share && this.share.st : (l.own && l.own.page !== null ? l.own : l.st); return (st && st.page) || 0; }
  startShare(s) {
    if (!this.isTeacher || !this.in) return s.stop();
    this.stopShare({ quiet: true }); this.share = s; s.id = uuid().slice(0, 8); this.ink.on = s.kind === 'screen'; this.ink.free = false;        // (there is nothing to press on a shared screen, so writing is on; a video has its own buttons)
    const watch = () => { for (const t of s.stream.getTracks()) if (s.kind === 'screen') t.onended = () => { if (this.share === s && t.kind === 'video') this.stopShare(); }; };       // (she pressed the browser's own "Stop sharing")
    watch();
    // a video that starts again after its end gets new tracks: pass them on
    const again = () => setTimeout(() => { if (this.share !== s) return; this.beat(); for (const p of this.peers.values()) p.syncShare(); }, 50);
    if (s.stream.addEventListener) { s.stream.addEventListener('addtrack', again); }
    this.beat(); for (const p of this.peers.values()) p.syncShare();
    if (s.kind === 'screen' && !s.stream.getAudioTracks().length) toast('Sharing without sound. For sound, pick a tab and tick the box for tab audio.');
    this.drawShare(); this.drawCtrl();
  }
  stopShare({ quiet = false } = {}) {
    const s = this.share; if (!s) return; this.share = null;
    for (const p of this.peers.values()) p.syncShare(); s.stop();
    if (!quiet) this.beat(); this.drawShare(); this.drawCtrl(); this.drawPick();
  }
  get sharing() { return !this.screen.hidden; }
  drawShare() {
    const info = !this.in ? null : this.isTeacher ? this.shareInfo() : this.info && this.info.share, key = info ? info.id + info.kind : '';
    if (key !== this.shareKey) {
      this.shareKey = key; if (this.shareVideo) this.shareVideo.srcObject = null; this.shareVideo = null; this.lib = null; this.ink.close(); this.shareSig = ''; this.screen.hidden = !info;
      if (info && info.kind === 'lib') this.drawLib(info);
      else if (info) {
        const names = { screen: 'screen', video: 'video', sound: 'sound' }, what = names[info.kind] || 'screen';
        this.shareTop.replaceChildren(h('b', null, this.isTeacher ? `You are sharing a ${what}` : `Your teacher is sharing a ${what}`), this.ink.modes, ...(this.isTeacher ? [h('button', { class: 'btn sm rm-unshare', onclick: () => this.stopShare() }, iconEl('close', 18), 'Stop sharing')] : []));
        let el = this.isTeacher && this.share.el;
        if (!el) { el = this.shareVideo = h('video', { autoplay: true, playsinline: true, 'webkit-playsinline': true }); el.autoplay = true; el.playsInline = true; if (this.isTeacher) { el.muted = true; el.setAttribute('muted', ''); el.srcObject = this.share.stream; this.play(el); } }
        this.shareTap = h('button', { class: 'btn primary rm-tap', hidden: true, onclick: () => this.playShare() }, 'Tap to see and hear');
        this.shareBody.classList.toggle('sound', info.kind === 'sound');
        this.shareBody.replaceChildren(info.kind === 'sound' ? h('div', { class: 'rm-sound' }, iconEl('volume', 64), h('b', null, this.isTeacher ? 'Everyone can hear this' : 'Listen')) : '', el, this.shareTap);
        if (info.kind !== 'sound') this.ink.open(info, this.shareBody, el);
      } else { this.shareTop.replaceChildren(); this.shareBody.replaceChildren(); }
      this.onChange(); this.onLayout();
    }
    if (info && !this.isTeacher) this.ink.follow(info);
    if (this.lib && !this.isTeacher) this.followLib(info.st);
    if (info && !this.isTeacher && this.shareVideo) {
      const t = this.peers.get('teacher'), st = t && t.others.get(info.sid), got = st ? st.getTracks().filter(x => x.kind === 'video' ? info.v : info.a) : [], sig = got.map(x => x.id).join();
      if (got.length && sig !== this.shareSig) { this.shareSig = sig; this.shareVideo.srcObject = new MediaStream(got); this.playShare(); }
      else if (got.length && this.shareVideo.paused && this.shareTap.hidden) this.playShare();
    }
  }
  // ---- an item from the media library. It opens on every device by itself; the room only says which one, and where the teacher is in it
  openLibrary() {
    if (!this.isTeacher || !this.in || this.picker) return;
    this.picker = libraryPicker({ onPick: x => { if (!this.in) return; this.pick = x; this.drawPick(); }, onScreen: s => this.startShare(s), onClose: () => { this.picker = null; } });
  }
  drawPick() {
    const x = this.pick; this.pickBox.hidden = !x; if (!x) return this.pickBox.replaceChildren();
    const live = !!this.share && this.share.pick === x;
    this.pickBox.replaceChildren(itemCard(x, { live, onShare: () => this.startLib(x), onStop: () => this.stopShare(), onRemove: () => { this.pick = null; if (live) this.stopShare(); this.drawPick(); } }));
  }
  startLib(x) {
    if (!this.isTeacher || !this.in) return;
    if (x.expires && x.expires <= this.store.serverNow()) return toast('This link is out of date. Pick the item again from the Media library.', 'bad');
    this.stopShare({ quiet: true });
    this.share = { id: uuid().slice(0, 8), kind: 'lib', pick: x, item: cleanShared(x), st: null, stop() {} }; this.ink.on = this.ink.free = false;      // (the teacher's own address stays here)
    this.beat(); this.drawShare(); this.drawCtrl(); this.drawPick();
  }
  drawLib(info) {
    const x = cleanShared(info.item), url = !x ? '' : this.isTeacher ? this.share.pick.teacherUrl : x.studentUrl, late = x && x.expires && x.expires <= this.store.serverNow();
    this.shareBody.classList.remove('sound');
    this.shareTop.replaceChildren(h('b', null, `${this.isTeacher ? 'You are sharing' : 'Your teacher is sharing'}: ${x ? x.title : 'an item'}`), this.ink.modes);
    if (!url || late) { this.shareBody.replaceChildren(h('p', { class: 'rm-libno' }, late ? 'This link is out of date. Ask your teacher to share it again.' : 'This item cannot be opened here.')); return; }
    const frame = itemFrame(url, x.title), lib = this.lib = { frame, origin: new URL(url).origin, media: x.kind === 'video' || x.kind === 'audio', sent: {}, own: null, ready: false };
    if (this.isTeacher) this.shareTop.append(h('button', { class: 'btn sm rm-unshare', onclick: () => this.stopShare() }, iconEl('close', 18), 'Stop sharing'));
    else { lib.tap = h('button', { class: 'btn sm rm-libtap', hidden: true, onclick: () => { lib.sent.playing = undefined; this.followLib(); } }, iconEl('volume', 18), 'Tap to start sound'); this.shareTop.append(lib.tap); }
    frame.addEventListener('load', () => { if (this.lib === lib && !this.isTeacher) { lib.ready = true; this.followLib(); } });
    this.shareBody.replaceChildren(frame); if (x.kind !== 'audio') this.ink.open(info, this.shareBody, frame);
  }
  // the item says where it is: the teacher's goes out with "room open", a student's only shows whether it follows
  onFrame(e) {
    const lib = this.lib, d = e.data; if (!lib || !e.source || e.source !== lib.frame.contentWindow || e.origin !== lib.origin || !d || d.src !== 'bem-library' || d.v !== 1 || d.type !== 'state') return;
    const st = cleanState(d), now = Math.round(this.store.serverNow());
    if (!this.isTeacher) { if (!lib.own) { lib.ready = true; lib.sent = {}; } const p = this.inkPage(); lib.own = { ...st, at: now }; if (this.inkPage() !== p) this.ink.paint(); return this.followLib(); }
    const s = this.share, was = s.st; s.st = { ...st, at: now }; this.ink.paint();
    if (was && was.playing === st.playing && was.page === st.page && (st.time === null || was.time !== null && Math.abs(st.time - this.libAt(was)) < 2)) return;
    if (!s.soon) { s.soon = true; this.later(() => { s.soon = false; if (this.share === s) this.beat(); }, 250); }        // (many quick changes go out as one)
  }
  libAt(st) { return st.time + (st.playing ? Math.max(0, this.store.serverNow() - st.at) / 1000 : 0); }
  followLib(raw) {
    const lib = this.lib; if (raw) { const c = cleanState(raw); lib.st = { ...c, at: Number.isFinite(raw.at) ? raw.at : this.store.serverNow() }; }
    const st = lib.st, sent = lib.sent, own = lib.own; if (!st || !lib.ready) return;
    const tell = (action, value) => { try { lib.frame.contentWindow.postMessage({ src: 'bem-room', v: 1, type: 'ctl', action, value }, lib.origin); } catch (e) { /* the frame is gone */ } };
    if (st.page !== null && st.page !== sent.page) { tell('page', sent.page = st.page); this.ink.paint(); }
    if (!lib.media) return;
    const now = Date.now(), at = st.time === null ? null : this.libAt(st), stuck = st.playing && own && !own.playing;
    const seek = () => { sent.seekAt = now; sent.at = { time: at, playing: st.playing, at: this.store.serverNow() }; tell('seek', at); };
    if (sent.playing !== st.playing) { sent.playing = st.playing; sent.playAt = now; if (at !== null) seek(); tell(st.playing ? 'play' : 'pause'); }
    else if (at !== null && !stuck && now - (sent.seekAt || 0) > 4000) { const ref = own && own.time !== null ? own : sent.at; if (!ref || Math.abs(this.libAt(ref) - at) > 2.5) seek(); }
    lib.tap.hidden = !(stuck && now - sent.playAt > 2000);
  }
  playShare() {
    const v = this.shareVideo, tap = this.shareTap; if (!v || !v.srcObject) return;
    Promise.resolve().then(() => v.play()).then(() => { tap.hidden = true; }, e => { if (e && e.name === 'NotAllowedError') tap.hidden = false; });
  }
  note(t, what) {
    const key = typeof what === 'string' ? what : 'x' + (Array.isArray(what) ? 'fail' : 'lost');
    if (t.noteKey === key) return; t.noteKey = key;
    t.note.hidden = !what; t.note.replaceChildren(...(Array.isArray(what) ? what : what ? [what] : []));
  }
}
