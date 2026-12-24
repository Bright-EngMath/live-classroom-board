// The teacher's prepared lessons, in this browser's own storage (IndexedDB). They are never sent anywhere.
// A lesson is one record; its pictures are records of their own, so writing one word does not store every picture again.
import { db, dropLike } from './sign.js';

const L = 'lesson:', F = 'file:', fkey = (id, f) => F + id + ':' + f;
const need = r => { if (!globalThis.indexedDB) throw new Error('This browser cannot save lessons.'); return r; };
// newest first, without the pictures
export async function listLessons() {
  const all = await db('lessons', 'readonly', s => { const out = { result: [] }, q = s.getAllKeys(); q.onsuccess = () => { for (const k of q.result) if (String(k).startsWith(L)) { const g = s.get(k); g.onsuccess = () => { if (g.result) out.result.push(g.result); }; } }; return out; });
  return (all || []).sort((a, b) => b.updated - a.updated);
}
export const getLesson = id => db('lessons', 'readonly', s => s.get(L + id));
export async function putLesson(l, fresh = [], old = []) { need(); await db('lessons', 'readwrite', s => { for (const [f, x] of fresh) s.put({ mime: x.mime, bytes: x.bytes }, fkey(l.id, f)); for (const f of old) s.delete(fkey(l.id, f)); return s.put(l, L + l.id); }); }
export const dropLesson = id => db('lessons', 'readwrite', s => { s.delete(L + id); return dropLike(s, k => k.startsWith(F + id + ':')); });
// puts the pictures of a lesson into the memory of this page
export async function loadFiles(l, files) { for (const f of l.files) { const x = await db('lessons', 'readonly', s => s.get(fkey(l.id, f))); if (x) await files.add(x.bytes, x.mime, f); } }
