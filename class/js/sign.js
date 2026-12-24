// Who said it: every message in the class carries a signature. The invite link holds a fingerprint of the teacher's key, so nobody else can speak as the teacher,
// and a student's id IS the fingerprint of their own key, so nobody can take another student's place.
const EC = { name: 'ECDSA', namedCurve: 'P-256' }, SIG = { name: 'ECDSA', hash: 'SHA-256' }, enc = new TextEncoder();
const S = () => crypto.subtle;
export const b64 = bytes => { let s = ''; const b = new Uint8Array(bytes); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
export const unb64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
const url = t => t.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), unurl = t => t.replace(/-/g, '+').replace(/_/g, '/');
export const print = async bytes => url(b64(await S().digest('SHA-256', bytes)));
export const newRoomId = () => url(b64(crypto.getRandomValues(new Uint8Array(16))));        // 128 random bits

// the private key can be used on this device but never read out
export async function makeKeys() { return S().generateKey(EC, false, ['sign', 'verify']); }
export async function identity(keys) { const raw = await S().exportKey('raw', keys.publicKey), fp = await print(raw); return { keys, pub: b64(raw), fp, id: fp.slice(0, 22) }; }

const text = (room, from, type, n, body) => enc.encode(JSON.stringify([room, from, type, n, body]));

export class Signer {
  constructor(room, who, from) { this.room = room; this.who = who; this.from = from; this.n = 0; }
  // the number only goes up, also after the page was loaded again
  async seal(type, body) {
    const n = this.n = Math.max(this.n + 1, Date.now()), b = JSON.stringify(body);
    return { f: this.from, t: type, n, b, k: this.who.pub, s: b64(await S().sign(SIG, this.who.keys.privateKey, text(this.room, this.from, type, n, b))) };
  }
}
export class Checker {
  constructor(room, teacherPrint) { this.room = room; this.teacher = teacherPrint; this.keys = new Map(); this.last = new Map(); }
  async key(pub) {
    let k = this.keys.get(pub);
    if (!k) { const raw = unb64(pub); k = { fp: await print(raw), key: await S().importKey('raw', raw, EC, false, ['verify']) }; if (this.keys.size > 40) this.keys.clear(); this.keys.set(pub, k); }
    return k;
  }
  // -> { from, type, body, n } or null when anything about it is wrong: another key, a changed text, another class, or an old message sent again
  async open(m) {
    try {
      if (!m || typeof m.f !== 'string' || typeof m.t !== 'string' || !Number.isSafeInteger(m.n) || typeof m.b !== 'string' || typeof m.k !== 'string' || typeof m.s !== 'string' || m.k.length > 200) return null;
      const k = await this.key(m.k);
      if (m.f === 'teacher' ? k.fp !== this.teacher : k.fp.slice(0, 22) !== m.f) return null;
      if (m.n <= (this.last.get(m.f) || 0)) return null;
      if (!await S().verify(SIG, k.key, unb64(m.s), text(this.room, m.f, m.t, m.n, m.b))) return null;
      this.last.set(m.f, m.n); return { from: m.f, type: m.t, body: JSON.parse(m.b), n: m.n };
    } catch (e) { return null; }
  }
}

// ---- what stays on this device: the keys (so loading the page again does not throw anybody out) and the teacher's prepared lessons
export function db(store, mode, fn) {
  return new Promise((ok, no) => {
    if (!globalThis.indexedDB) return ok(undefined);
    const q = indexedDB.open('bem-class', 2); q.onupgradeneeded = () => { for (const n of ['keys', 'lessons']) if (!q.result.objectStoreNames.contains(n)) q.result.createObjectStore(n); }; q.onerror = () => no(q.error);
    q.onblocked = () => no(new Error('This page is open in another tab. Close the other tab, then try again.'));
    q.onsuccess = () => { const d = q.result; d.onversionchange = () => d.close(); const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => { d.close(); ok(r && r.result); }; t.onerror = t.onabort = () => { d.close(); no(t.error); }; };
  });
}
export const dropLike = (s, test) => { const q = s.getAllKeys(); q.onsuccess = () => { for (const k of q.result) if (test(String(k))) s.delete(k); }; return q; };
const quiet = p => p.catch(e => { console.warn('keys', e && e.message); });
export const keepKeys = (name, keys) => quiet(db('keys', 'readwrite', s => s.put(keys, name)));
export const findKeys = name => quiet(db('keys', 'readonly', s => s.get(name)));
export const dropKeys = name => quiet(db('keys', 'readwrite', s => s.delete(name)));
export const dropOldKeys = start => quiet(db('keys', 'readwrite', s => dropLike(s, k => k.startsWith(start))));
