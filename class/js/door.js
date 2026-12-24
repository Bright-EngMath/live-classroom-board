// The door of a class: one fixed 6-digit code for each teacher. A code can be guessed, so nothing of the class is ever said here: no name of the lesson, no writing, no chat, no class id.
//  - The library signs a certificate: this code belongs to the key of this teacher's device, until then. Students check it with the library's public key (config.js, LIB_KEY),
//    so nobody can open somebody else's code, and nobody without a subscription can open one at all.
//  - A student knocks with a name. When the teacher lets them in, the random class id goes back in a form that only that student's device can read. The class itself then runs as before (memstore.js).
import { CONFIG } from '../config.js';
import { h } from './util.js';
import { Signer, Checker, b64, unb64 } from './sign.js';
import { cleanName } from './memstore.js';

const OPEN_EVERY = 3000, KNOCK_EVERY = 3000, LISTEN = 3500, QUIET = 10000, SLACK = 600000, DAY = 86400000, REFUSED = 60000, MAX_WAIT = 4, MAX_KNOWN = 40, KNOWN = 'bem-known';
const S = () => crypto.subtle, ECDH = { name: 'ECDH', namedCurve: 'P-256' }, enc = new TextEncoder(), dec = new TextDecoder();
export const okCode = c => typeof c === 'string' && /^\d{6}$/.test(c);
const okNonce = x => typeof x === 'string' && /^[\w-]{8,40}$/.test(x), okPub = x => typeof x === 'string' && x.length === 88;
const room = code => 'door:' + code, b64ok = (x, max) => typeof x === 'string' && x.length <= max;

// -> { code, k, exp, state: 'ok' | 'old' } or null when the library did not sign it, or it is for another code
let libKey = null;
export async function checkCert(cert, sig, code) {
  try {
    if (!CONFIG.LIB_KEY || !b64ok(cert, 1000) || !b64ok(sig, 200)) return null;
    libKey ||= S().importKey('raw', unb64(CONFIG.LIB_KEY), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    if (!await S().verify({ name: 'ECDSA', hash: 'SHA-256' }, await libKey, unb64(sig), enc.encode(cert))) return null;
    const c = JSON.parse(cert); if (c.v !== 1 || !okCode(c.code) || c.code !== code || typeof c.k !== 'string' || !/^[\w-]{43}$/.test(c.k) || !Number.isFinite(c.exp)) return null;
    return { code: c.code, k: c.k, exp: c.exp, state: c.exp + SLACK < Date.now() ? 'old' : 'ok' };
  } catch (e) { return null; }
}

// ---- the secret that only the two devices share: one new key each time
const makePair = () => S().generateKey(ECDH, false, ['deriveKey']), pubOf = async p => b64(await S().exportKey('raw', p.publicKey));
const secret = async (pair, pub) => S().deriveKey({ name: 'ECDH', public: await S().importKey('raw', unb64(pub), ECDH, false, []) }, pair.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

// ---- the students this device has let in before (their device's id and name)
const readKnown = () => { try { const a = JSON.parse(localStorage.getItem(KNOWN)); return Array.isArray(a) ? a.filter(x => x && typeof x.id === 'string') : []; } catch (e) { return []; } };
const writeKnown = a => { try { if (a.length) localStorage.setItem(KNOWN, JSON.stringify(a.slice(0, MAX_KNOWN))); else localStorage.removeItem(KNOWN); } catch (e) { /* asked again next time */ } };
export const known = {
  has: id => readKnown().some(x => x.id === id), count: () => readKnown().length, clear: () => writeKnown([]),
  add(id, name) { writeKnown([{ id, name }, ...readKnown().filter(x => x.id !== id)]); }, drop(id) { writeKnown(readKnown().filter(x => x.id !== id)); },
};

class Door {
  constructor(client, code, who, from) { this.client = client; this.code = code; this.who = who; this.signer = new Signer(room(code), who, from); this.q = this.out = Promise.resolve(); this.timers = []; }
  listen(ready) {
    this.ch = this.client.channel(room(this.code), { config: { private: false, broadcast: { self: false } } });
    this.ch.on('broadcast', { event: 'd' }, ({ payload }) => { this.q = this.q.then(() => this.shut || this.receive(payload)).catch(e => console.warn('door', e && e.message)); });
    this.ch.subscribe(st => { this.live = st === 'SUBSCRIBED'; if (this.live && !this.shut) ready(); });
  }
  send(type, body) { return this.out = this.out.then(async () => { if (this.live && !this.shut) await this.ch.send({ type: 'broadcast', event: 'd', payload: await this.signer.seal(type, body) }); }).catch(e => console.warn('door', e && e.message)); }
  close() { this.shut = true; for (const t of this.timers) clearInterval(t); if (this.ch) this.client.removeChannel(this.ch); this.ch = null; }
}

// ---------------------------------------------------------------- the teacher's side
export class TeacherDoor extends Door {
  // pass: { code, cert, sig } from the library; classId: only given to those she lets in; room: { full(id), letIn(id) } of the class
  constructor(client, { who, pass, classId, full, letIn, onElsewhere = () => {} }) {
    super(client, pass.code, who, 'teacher'); Object.assign(this, { pass, classId, full, letIn, onElsewhere });
    this.at = Date.now(); this.checker = new Checker(room(pass.code), who.fp); this.waiting = new Map(); this.refused = new Map(); this.sentAt = new Map(); this.elsewhere = 0; this.others = new Map();
    this.box = h('div', { class: 'cl-knocks', role: 'status', 'aria-live': 'polite' });
  }
  start() { document.body.append(this.box); this.listen(() => { this.since ||= Date.now(); }); this.timers.push(setInterval(() => this.tick(), 500)); }
  close() { super.close(); this.box.remove(); }
  tick() {
    const now = Date.now(); let gone = false; for (const [id, w] of this.waiting) if (now - w.t > QUIET + 2000) { this.waiting.delete(id); gone = true; } if (gone) this.draw();
    if (!this.since || now - this.since < LISTEN) return;                              // first listen: is this code open on another device?
    if (this.elsewhere) { if (now - this.elsewhere < QUIET) return; this.elsewhere = 0; this.at = now; this.onElsewhere(false); }
    this.isOpen = true; if (now - (this.saidAt || 0) >= OPEN_EVERY) { this.saidAt = now; this.send('open', { cert: this.pass.cert, sig: this.pass.sig, full: this.full(''), at: this.at }); }
  }
  async receive(m) {
    if (!m || typeof m !== 'object') return;
    if (m.f === 'teacher') return m.t === 'open' ? this.other(m) : undefined;
    const r = await this.checker.open(m); if (!r || r.type !== 'knock' || !this.isOpen || this.elsewhere) return;
    const id = r.from, b = r.body || {}, name = cleanName(b.name), now = Date.now(); if (!name || !okNonce(b.nonce) || !okPub(b.e)) return;
    if (now - (this.refused.get(id) || 0) < REFUSED) return;
    if (this.full(id)) { this.waiting.delete(id); this.draw(); return this.send('no', { to: id, nonce: b.nonce, why: 'full' }); }
    const w = { name, nonce: b.nonce, e: b.e, t: now }; if (known.has(id)) return this.admit(id, w);
    if (!this.waiting.has(id) && this.waiting.size >= MAX_WAIT) return;
    const was = this.waiting.get(id); this.waiting.set(id, w); if (!was || was.name !== name) this.draw(); this.send('wait', { to: id, nonce: b.nonce });
  }
  // the same code, opened by another device or tab of hers: the one that opened later gives way
  async other(m) {
    let b; try { b = JSON.parse(m.b); } catch (e) { return; } const c = b && await checkCert(b.cert, b.sig, this.code); if (!c || c.state !== 'ok') return;
    if (!this.others.has(c.k)) { if (this.others.size > 8) this.others.clear(); this.others.set(c.k, new Checker(room(this.code), c.k)); } const r = await this.others.get(c.k).open(m); if (!r || Math.abs(Date.now() - r.n) > 120000 || !Number.isFinite(b.at)) return;
    if (c.k === this.who.fp && b.at === this.at) return;
    if (this.isOpen && !this.elsewhere && (b.at > this.at || (b.at === this.at && c.k > this.who.fp))) return;
    const first = !this.elsewhere; this.elsewhere = Date.now(); this.waiting.clear(); this.draw(); if (first) this.onElsewhere(true);
  }
  async admit(id, w) {
    if (Date.now() - (this.sentAt.get(id) || 0) < 1500) return; this.sentAt.set(id, Date.now());
    const pair = await makePair(), iv = crypto.getRandomValues(new Uint8Array(12)); let key; try { key = await secret(pair, w.e); } catch (e) { return; }
    const ct = await S().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify({ r: this.classId }))); this.letIn(id); known.add(id, w.name); this.waiting.delete(id); this.draw();
    this.send('in', { to: id, nonce: w.nonce, e: await pubOf(pair), iv: b64(iv), ct: b64(ct) });
  }
  refuse(id) { const w = this.waiting.get(id); this.waiting.delete(id); this.refused.set(id, Date.now()); this.draw(); if (w) this.send('no', { to: id, nonce: w.nonce, why: 'no' }); }
  forget(id) { known.drop(id); this.refused.set(id, Date.now()); }
  draw() {
    this.box.replaceChildren(...[...this.waiting].map(([id, w]) => h('div', { class: 'cl-knock' }, h('b', null, `${w.name} wants to join`),
      h('button', { class: 'btn sm primary', onclick: () => { const now = this.waiting.get(id); if (now) this.admit(id, now); } }, 'Let in'), h('button', { class: 'btn sm', 'aria-label': `No, do not let ${w.name} in`, onclick: () => this.refuse(id) }, 'No'))));
  }
}

// ---------------------------------------------------------------- the student's side
export class StudentDoor extends Door {
  // onState: 'closed' | 'waiting' | 'clock' | 'full' | 'no'; onIn({ room, print }): the teacher let this device in
  constructor(client, { code, who, name, onState, onIn }) { super(client, code, who, who.id); Object.assign(this, { name, onState, onIn, state: '', heard: 0, checkers: new Map(), cert: null }); this.nonce = b64(crypto.getRandomValues(new Uint8Array(12))).replace(/[+/=]/g, '-'); }
  async start() { this.pair = await makePair(); this.e = await pubOf(this.pair); if (this.shut) return; this.set('closed'); this.listen(() => {}); this.timers.push(setInterval(() => this.tick(), 500)); }
  set(s) { if (this.state !== s) { this.state = s; this.onState(s); } }
  tick() {
    const now = Date.now(); if (!this.heard || now - this.heard > QUIET + 2000) { if (this.state === 'waiting') { this.cert = null; this.set('closed'); } return; }
    if (now - (this.knockedAt || 0) >= KNOCK_EVERY) { this.knockedAt = now; this.send('knock', { name: this.name, nonce: this.nonce, e: this.e }); }
  }
  async receive(m) {
    if (!m || m.f !== 'teacher' || typeof m.b !== 'string') return;
    if (m.t === 'open') {
      let b; try { b = JSON.parse(m.b); } catch (e) { return; } const c = b && await checkCert(b.cert, b.sig, this.code); if (!c) return;
      if (this.cert && this.cert.k !== c.k && Date.now() - this.heard < QUIET) return;             // (she is there already: another device of hers does not take over)
      let k = this.checkers.get(c.k); if (!k) { if (this.checkers.size > 8) this.checkers.clear(); this.checkers.set(c.k, k = new Checker(room(this.code), c.k)); } if (!await k.open(m)) return;
      if (c.state === 'old') { if (c.exp + DAY < Date.now() && !this.heard) this.set('clock'); return; }
      this.cert = c; this.checker = k; this.heard = Date.now(); this.set('waiting'); return this.tick();
    }
    const r = this.checker && await this.checker.open(m), b = r && r.body; if (!b || b.to !== this.who.id || b.nonce !== this.nonce) return;
    if (r.type === 'no') { this.close(); return this.set(b.why === 'full' ? 'full' : 'no'); }
    if (r.type !== 'in' || !okPub(b.e) || !b64ok(b.iv, 40) || !b64ok(b.ct, 400)) return;
    const x = JSON.parse(dec.decode(await S().decrypt({ name: 'AES-GCM', iv: unb64(b.iv) }, await secret(this.pair, b.e), unb64(b.ct)))); if (typeof x.r !== 'string' || !/^[\w-]{22}$/.test(x.r)) return;
    this.close(); this.onIn({ room: x.r, print: this.cert.k });
  }
}
