// The teaching room: camera and voice for the teacher and up to two students, inside the board page.
//  - Picture and sound go straight from device to device (WebRTC). Supabase only carries the small "how to reach me" messages.
//  - Only the teacher opens and closes the room. "Room open" is believed only when it comes on the teacher's own channel
//    (board:<id>:t, students cannot write there). That message also holds the list of who is in the room, so nobody can let themselves in.
//  - Every device that joins has its own id (cid). A refresh or a second device gets a new cid, and the others link up with that one.
//  - The board never waits for any of this. When a camera link fails, only its tile says so.
import { h, uuid, toast, copyText } from './util.js';
import { iconEl } from './icons.js';
import { CONFIG } from '../config.js';
import { CameraFilter, loadLook, saveLook } from './filter.js';

export const MAX_STUDENTS = 2;
const BEAT = 3000;           // the teacher repeats "room open" this often, a student repeats "I am here"
const GONE = 30000;          // nothing heard for this long: the other side has left
const MSG_AFTER = 20000;     // a link that is not up by now gets a plain message on its tile
const REBUILD = 12000;       // a link that does not come up is built again after this long
const MAX_REBUILDS = 8;
const VIDEO = { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 20 }, facingMode: 'user' };
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const MAX_BITRATE = 250000;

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
    this.stream = new MediaStream();
    const pc = this.pc = new RTCPeerConnection({ iceServers: CONFIG.ICE_SERVERS || [] });
    const live = () => this.pc === pc;
    pc.onnegotiationneeded = async () => {
      try { this.making = true; await pc.setLocalDescription(); if (live()) this.sendDesc(); }
      catch (e) { if (live()) console.warn('room offer', e); }
      finally { this.making = false; }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate && live()) { this.cands.push(candidate.toJSON ? candidate.toJSON() : candidate); clearTimeout(this.candT); this.candT = setTimeout(() => this.flushCands(), 80); } };
    pc.ontrack = ({ track }) => { if (!live()) return; this.stream.addTrack(track); this.room.showStream(this); };
    pc.oniceconnectionstatechange = () => { if (live() && pc.iceConnectionState === 'failed') this.restart(); if (live()) this.changed(); };
    pc.onconnectionstatechange = () => { if (live()) this.changed(); };
    for (const t of this.room.sendTracks()) pc.addTrack(t, this.room.stream);
    this.room.showStream(this);
  }
  get up() { const s = this.pc.connectionState || this.pc.iceConnectionState; return s === 'connected' || s === 'completed'; }
  changed() {
    if (this.up) { this.downAt = 0; this.rebuilds = 0; this.restarted = false; this.wasUp = true; this.cap(); }
    else if (!this.downAt) { this.downAt = this.triedAt = Date.now(); }
    this.room.drawTiles();
  }
  // small pictures are enough: about 250 kbit a second for each person
  cap() {
    for (const s of this.pc.getSenders()) {
      if (!s.track || s.track.kind !== 'video' || !s.getParameters) continue;
      try { const p = s.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}]; p.encodings[0].maxBitrate = MAX_BITRATE; p.encodings[0].maxFramerate = 15; Promise.resolve(s.setParameters(p)).catch(() => {}); } catch (e) { /* the browser picks the rate itself */ }
    }
  }
  send(m) { this.room.signal({ to: this.id, toCid: this.cid, n: this.n, ...m }); }
  sendDesc() { const d = this.pc.localDescription; if (d) this.send({ d: { type: d.type, sdp: d.sdp } }); }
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
  constructor({ store, isTeacher, keyButton = null, onChange = () => {} }) {
    Object.assign(this, { store, isTeacher, keyButton, onChange });
    this.me = isTeacher ? 'teacher' : store.participantId;
    this.cid = uuid().slice(0, 8);
    this.open = false; this.info = null;           // info: the teacher's latest list { sid, at, seats: [{ id, cid, name, mic, cam }] }
    this.in = false; this.stream = null; this.mic = true; this.cam = true; this.msg = null;
    this.peers = new Map(); this.tiles = new Map(); this.early = []; this.out = new Set(); this.heard = new Map(); this.timers = new Set();
    // the camera filter is the teacher's: outTrack is the filtered picture that is shown and sent while it is on
    this.look = isTeacher ? loadLook() : { on: false }; this.outTrack = null; this.viewStream = null; this.lookQ = Promise.resolve(); this.lookOpen = false;
    this.filter = isTeacher ? new CameraFilter({ onFail: () => this.filterFailed() }) : null;
    this.lookPanel = isTeacher ? this.makeLookPanel() : null;
    this.bar = h('div', { class: 'rm-bar' + (isTeacher ? ' teacher' : ''), hidden: true, 'aria-label': 'Teaching room' });
    this.tileBox = h('div', { class: 'rm-tiles' }); this.ctrl = h('div', { class: 'rm-ctrl' });
    this.strip = h('section', { class: 'rm-strip', hidden: true, 'aria-label': 'Cameras' }, this.tileBox, this.ctrl, this.lookPanel);
    this.unsubs = [store.on('rtc', m => this.onRtc(m)), store.on('room', m => this.onRoom(m)), store.on('board', () => this.checkLink()), store.on('participants', () => this.checkPeople())];
    this.lastTick = Date.now(); this.iv = setInterval(() => this.tick(), BEAT);
    this.onVis = () => { if (document.visibilityState !== 'visible') return; this.heardTeacher = Date.now(); this.lastTick = Date.now(); this.wakeUp(); };
    this.onHide = () => { if (this.in) this.leave({ quiet: this.isTeacher }); };
    document.addEventListener('visibilitychange', this.onVis); addEventListener('pagehide', this.onHide);
    this.draw();
  }

  destroy() {
    if (this.dead) return;
    if (this.isTeacher && this.in) this.end(); else if (this.in) this.leave();
    this.dead = true; clearInterval(this.iv); for (const t of this.timers) clearTimeout(t);
    this.unsubs.forEach(u => u()); document.removeEventListener('visibilitychange', this.onVis); removeEventListener('pagehide', this.onHide);
  }

  // ---- teacher: open and close
  async start() {
    if (!this.isTeacher || this.in || this.busy) return;
    if (this.store.board && this.store.board.link_enabled === false) return this.say('The board link is off, so students cannot come in. Turn it on under Share first.');
    if (!await this.takeMedia()) return;
    this.cid = uuid().slice(0, 8);
    this.info = { sid: uuid().slice(0, 8), at: Math.round(this.store.serverNow()), seats: [{ id: 'teacher', cid: this.cid, name: `Teacher ${CONFIG.TEACHER_NAME || ''}`.trim(), mic: this.mic, cam: this.cam }] };
    this.open = this.in = true; this.out.clear(); this.heard.clear();
    this.beat(); this.draw();
  }
  end() {
    if (!this.isTeacher || !this.in) return;
    const bye = { open: false, sid: this.info.sid };
    this.store.sendRoom(bye); this.later(() => this.store.sendRoom(bye), 700); this.later(() => this.store.sendRoom(bye), 2500);   // (said three times, in case one message gets lost)
    this.shut();
  }
  beat() { if (this.isTeacher && this.in) this.store.sendRoom({ open: true, ...this.info }); }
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
    const at = seats.findIndex(s => s.id === m.from), s = { id: m.from, cid: m.cid, name: p.name, mic: !!m.mic, cam: !!m.cam };
    if (at >= 0) seats[at] = s; else if (seats.length <= MAX_STUDENTS) seats.push(s);
    this.beat(); this.link();
  }
  checkLink() { if (this.isTeacher && this.in && this.store.board && this.store.board.link_enabled === false) { this.end(); toast('The link is off, so the room was closed.'); } }
  checkPeople() { if (!this.isTeacher || !this.in) return; for (const s of [...this.info.seats]) if (s.id !== 'teacher' && !this.store.participantsMap.has(s.id)) this.unseat(s.id); }

  // ---- student: come in and leave
  async join() {
    if (this.isTeacher || this.in || this.busy || !this.open) return;
    if (!await this.takeMedia()) return;
    if (!this.open) { this.stopMedia(); return this.say('The room has ended.'); }
    this.cid = uuid().slice(0, 8); this.in = true; this.seated = false; this.msg = null;
    this.hi(); this.draw();
  }
  hi() { if (!this.isTeacher && this.in) this.store.sendRtc({ hi: 1, from: this.me, cid: this.cid, mic: this.mic, cam: this.cam }); }
  leave({ quiet = false } = {}) {
    if (!this.in) return;
    if (!quiet && !this.isTeacher) this.store.sendRtc({ bye: 1, from: this.me, cid: this.cid });
    this.shut(!this.isTeacher);
  }
  shut(stayOpen = false) {
    for (const p of this.peers.values()) p.close();
    this.peers.clear(); this.tiles.clear(); this.early = []; this.tileBox.replaceChildren();
    this.stopMedia(); this.in = false; this.seated = false; if (!stayOpen) { this.open = false; this.info = null; }
    this.draw();
  }

  // ---- messages
  onRoom(m) {
    if (!m || typeof m !== 'object') return;
    if (this.isTeacher) {     // the teacher opened the room on another device: the newest one goes on
      if (m.open && this.in && m.sid !== this.info.sid && m.at > this.info.at) { this.shut(); this.say('The room is now open on your other device.'); }
      return;
    }
    if (!m.open) { if (this.info && m.sid === this.info.sid) this.closed(); return; }
    if (!Array.isArray(m.seats) || (this.info && m.sid !== this.info.sid && m.at < this.info.at)) return;
    const was = this.open; this.open = true; this.info = m; this.heardTeacher = Date.now();
    if (!was) { this.msg = null; this.draw(); }
    if (!this.in) return;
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
    if (this.in) this.drawTiles();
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
  stopMedia() { if (this.filter) this.filter.stop(); this.outTrack = this.viewStream = null; this.lookOpen = false; const s = this.stream; this.stream = null; if (s) for (const t of s.getTracks()) { t.onended = null; t.stop(); } this.mic = this.cam = true; this.lost = false; }
  // iPads and phones take the camera away when the page goes to the background: take it back and give it to the links that are already up
  async wakeUp() {
    if (!this.in || this.waking || document.visibilityState !== 'visible') return;
    for (const v of this.tileBox.querySelectorAll('video')) this.play(v);
    if (this.filter && this.filter.video) this.play(this.filter.video);
    if (!this.stream.getTracks().some(t => t.readyState === 'ended')) return;
    this.waking = true;
    try {
      const old = this.stream, s = await openMedia();
      if (!this.in || this.stream !== old) { s.getTracks().forEach(t => t.stop()); return; }
      for (const t of old.getTracks()) { t.onended = null; t.stop(); }
      this.setStream(s); this.lost = false;
      await this.applyFilter();
      for (const p of this.peers.values()) for (const t of this.sendTracks()) {
        const tr = p.pc.getTransceivers().find(x => (x.sender.track ? x.sender.track.kind : x.receiver.track && x.receiver.track.kind) === t.kind);
        if (tr) await tr.sender.replaceTrack(t).catch(() => {}); else p.pc.addTrack(t, s);
      }
    } catch (e) { this.lost = true; }
    finally { this.waking = false; if (this.in) { this.tell(); this.drawCtrl(); this.drawTiles(); } }
  }
  toggle(kind) {
    if (!this.in) return;
    this[kind] = !this[kind];
    for (const t of kind === 'mic' ? this.stream.getAudioTracks() : this.stream.getVideoTracks()) t.enabled = this[kind];
    if (kind === 'cam' && this.outTrack) this.outTrack.enabled = this.cam;
    this.tell(); this.drawCtrl(); this.drawTiles();
  }
  tell() { if (this.isTeacher) { Object.assign(this.info.seats[0], { mic: this.mic, cam: this.cam }); this.beat(); } else this.hi(); }

  // ---- the camera filter
  sendTracks() { const s = this.stream; return !s ? [] : this.outTrack ? [...s.getAudioTracks(), this.outTrack] : s.getTracks(); }
  // one change at a time, so quick taps cannot cross each other
  applyFilter() { return this.lookQ = this.lookQ.then(() => this.swapPicture()).catch(e => console.warn('filter', e)); }
  async swapPicture() {
    if (!this.filter) return;
    const stream = this.stream, raw = stream && stream.getVideoTracks()[0];
    let out = null;
    if (raw && this.look.on && raw.readyState !== 'ended') {
      try { out = await this.filter.start(raw, this.look); }
      catch (e) { console.warn('filter', e && e.message); if (this.stream === stream) { this.look.on = false; this.say('The filter does not work on this device. Your normal camera is being used.'); } }
    } else this.filter.stop();
    if (this.stream !== stream || !raw) { this.filter.stop(); this.outTrack = this.viewStream = null; return; }
    if (out) out.enabled = this.cam;
    this.outTrack = out; this.viewStream = out ? new MediaStream([out]) : null;
    const send = out || raw;
    for (const p of this.peers.values()) {
      const tr = p.pc.getTransceivers().find(x => (x.sender.track ? x.sender.track.kind : x.receiver.track && x.receiver.track.kind) === 'video');
      if (tr) await tr.sender.replaceTrack(send).then(() => p.cap(), () => {}); else p.pc.addTrack(send, stream);
    }
    if (this.in) { this.drawCtrl(); this.drawTiles(); }
  }
  setFilter(on) { this.look.on = on; saveLook(this.look); if (!on) this.lookOpen = false; this.drawCtrl(); return this.applyFilter(); }
  filterFailed() { this.look.on = false; this.lookOpen = false; this.applyFilter(); this.say('The filter stopped. Your normal camera is being used.'); }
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
    if (this.isTeacher && !this.in) kids.push(h('div', { class: 'rm-acts' }, b(this.busy ? 'Starting…' : 'Start room', 'cam', () => this.start(), 'primary'), this.keyButton ? this.keyButton() : null));
    if (!this.isTeacher && this.open && !this.in) kids.push(h('div', { class: 'rm-join' }, h('b', null, 'Your teacher opened the room.'), b(this.busy ? 'Starting…' : 'Join with camera', 'cam', () => this.join(), 'primary')));
    this.bar.replaceChildren(...kids); this.bar.hidden = !kids.length; this.bar.classList.toggle('has-msg', !!this.msg);
    this.strip.hidden = !this.in;
    if (this.lookPanel && !this.in) this.lookPanel.hidden = true;
    if (this.in) { this.drawCtrl(); this.drawTiles(); } else this.ctrl.replaceChildren();
    this.onChange();
  }
  drawCtrl() {
    const b = (label, ic, on, fn, cls = '') => h('button', { class: 'rm-b ' + cls, 'aria-pressed': on === null ? null : String(on), onclick: fn }, iconEl(ic, 22), h('span', null, label));
    const mic = b(this.hasMic ? (this.mic ? 'Mic on' : 'Mic off') : 'No mic', this.mic ? 'mic' : 'micoff', this.mic, () => this.toggle('mic'), this.mic ? '' : 'off'); mic.disabled = !this.hasMic;
    const cam = b(this.hasCam ? (this.cam ? 'Camera on' : 'Camera off') : 'No camera', this.cam ? 'cam' : 'camoff', this.cam, () => this.toggle('cam'), this.cam ? '' : 'off'); cam.disabled = !this.hasCam;
    const look = [];
    if (this.isTeacher && this.hasCam) {
      look.push(b(this.look.on ? 'Filter on' : 'Filter off', 'filter', this.look.on, () => this.setFilter(!this.look.on), this.look.on ? 'lit' : ''));
      if (this.look.on) look.push(b('Adjust', 'sliders', this.lookOpen, () => { this.lookOpen = !this.lookOpen; this.drawCtrl(); }, this.lookOpen ? 'lit' : ''));
    }
    if (this.lookPanel) this.lookPanel.hidden = !(this.lookOpen && this.look.on && this.hasCam);
    this.ctrl.replaceChildren(mic, cam, ...look, ...(this.isTeacher && this.keyButton ? [this.keyButton('rm-b rm-key')] : []),
      this.isTeacher ? this.endButton('rm-b end') : b('Leave', 'logout', null, () => this.leave(), 'end'));
  }
  // two taps end the room, so a stray touch does not
  endButton(cls) {
    const lbl = h('span', null, 'End room'); let t = 0;
    const btn = h('button', { class: cls, title: 'End the room for everyone', onclick: () => {
      const calm = () => { clearTimeout(t); t = 0; lbl.textContent = 'End room'; btn.classList.remove('sure'); };
      if (t) { calm(); this.end(); return; }
      lbl.textContent = 'Tap to end'; btn.classList.add('sure'); t = setTimeout(calm, 4000);
    } }, iconEl('logout', 22), lbl);
    return btn;
  }
  tile(id, own) {
    let t = this.tiles.get(id);
    if (!t) {
      const video = h('video', { class: own ? 'own' : '', autoplay: true, playsinline: true, 'webkit-playsinline': true, 'data-id': id }); video.autoplay = true; video.playsInline = true;
      if (own) { video.muted = true; video.setAttribute('muted', ''); }
      const note = h('div', { class: 'rm-note', hidden: true }), name = h('span', { class: 'rm-name' }), mic = h('span', { class: 'rm-mic', title: 'Microphone off', hidden: true }, iconEl('micoff', 16));
      const el = h('div', { class: 'rm-tile', 'data-id': id, onclick: () => { for (const v of this.tileBox.querySelectorAll('video')) this.play(v); } }, video, note, name, mic);
      t = { el, video, note, name, mic }; this.tiles.set(id, t);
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
    const mine = this.viewStream || this.stream;
    if (own.video.srcObject !== mine) { own.video.srcObject = mine; this.play(own.video); }
    const camLost = this.lost || (this.stream && this.stream.getVideoTracks().some(t => t.readyState === 'ended'));
    this.note(own, camLost ? h('button', { class: 'rm-try', onclick: () => this.wakeUp() }, 'Turn camera back on') : !this.cam ? (this.hasCam ? 'Camera off' : 'No camera') : !this.isTeacher && !this.seated ? 'Joining…' : '');
    own.mic.hidden = this.mic; order.push(own.el);
    for (const p of this.peers.values()) {
      const s = seats.find(x => x.id === p.id) || {}, t = this.tile(p.id, false);
      t.name.textContent = s.name || 'Student'; t.mic.hidden = s.mic !== false;
      this.note(t, p.up ? (t.video._stuck ? 'Tap to see and hear' : s.cam === false ? 'Camera off' : '')
        : p.failed ? [h('span', null, 'Camera cannot connect. The board still works.'), h('button', { class: 'rm-try', onclick: () => p.retry() }, 'Try again')] : p.wasUp ? 'Connecting again…' : 'Connecting…');
      order.push(t.el);
    }
    if (this.isTeacher && !this.peers.size) { if (!this.waitEl) this.waitEl = h('div', { class: 'rm-tile wait' }, h('div', { class: 'rm-note' }, 'Waiting for students')); order.push(this.waitEl); }
    const now = [...this.tileBox.children];
    if (now.length !== order.length || now.some((e, i) => e !== order[i])) {       // (moving a playing video in the page can pause it: only touch what changed)
      for (const e of now) if (!order.includes(e)) e.remove();
      order.forEach((e, i) => { if (this.tileBox.children[i] !== e) this.tileBox.insertBefore(e, this.tileBox.children[i] || null); });
      for (const v of this.tileBox.querySelectorAll('video')) if (v.paused) this.play(v);
    }
  }
  note(t, what) {
    const key = typeof what === 'string' ? what : 'x' + (Array.isArray(what) ? 'fail' : 'lost');
    if (t.noteKey === key) return; t.noteKey = key;
    t.note.hidden = !what; t.note.replaceChildren(...(Array.isArray(what) ? what : what ? [what] : []));
  }
}
