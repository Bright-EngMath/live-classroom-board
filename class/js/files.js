// Pictures and PDF pages of the class, in memory only. A file's name is the fingerprint of what is in it, so what arrives is checked against its own name.
import { print, b64, unb64 } from './sign.js';

const AGAIN = 6000, MAX = 8 * 1024 * 1024, MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
class Files {
  constructor() { this.map = new Map(); this.waits = new Map(); this.onNeed = () => {}; }
  async add(bytes, mime, name = '') {
    const id = 'mem:' + await print(bytes); if (name && id !== name) return ''; if (!MIMES.includes(mime)) return '';
    if (!this.map.has(id)) this.map.set(id, { bytes, mime }); const w = this.waits.get(id); if (w) { clearInterval(w.t); this.waits.delete(id); w.ok(this.map.get(id)); }
    return id;
  }
  addDataUrl(u) { const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(u); return m ? this.add(unb64(m[2]), m[1]) : Promise.resolve(''); }
  has(id) { return this.map.has(id); }
  wanted(id) { return this.waits.has(id); }
  // -> the file; asks the others for it until it is here
  get(id) {
    const f = this.map.get(id); if (f) return Promise.resolve(f); let w = this.waits.get(id);
    if (!w) { w = {}; w.p = new Promise((ok, no) => { w.ok = ok; w.no = no; }); w.p.catch(() => {}); w.t = setInterval(() => this.onNeed(id), AGAIN); this.waits.set(id, w); this.onNeed(id); }
    return w.p;
  }
  async dataUrl(id) { const f = await this.get(id); return `data:${f.mime};base64,${b64(f.bytes)}`; }
  clear() { for (const w of this.waits.values()) { clearInterval(w.t); w.no(new Error('The class has ended.')); } this.waits.clear(); this.map.clear(); }
}
export const files = new Files();
export const okSize = n => Number.isInteger(n) && n > 0 && n <= MAX;
export const okName = id => typeof id === 'string' && /^mem:[\w-]{43}$/.test(id);
