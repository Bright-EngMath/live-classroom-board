// PDF.js (in ../vendor/pdfjs), and the pictures of the pages. In a class every page with a picture is a JPEG in memory (files.js); a PDF is turned into those on the teacher's device.
import { BASE } from './util.js';
import { files } from './files.js';

let pdfjsP = null;
export function loadPdfjs() { return pdfjsP ||= import(BASE + 'vendor/pdfjs/pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = BASE + 'vendor/pdfjs/pdf.worker.min.mjs'; return m; }); }
export async function pdfFromFile(file) {
  const pdfjs = await loadPdfjs();
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), standardFontDataUrl: BASE + 'vendor/pdfjs/standard_fonts/', cMapUrl: BASE + 'vendor/pdfjs/cmaps/', cMapPacked: true, isEvalSupported: false }).promise;
}
const SIDE = 1600;
const toFile = async c => { const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82)); if (!b) throw new Error('The picture could not be made.'); return files.add(new Uint8Array(await b.arrayBuffer()), 'image/jpeg'); };
const height = (w, h) => Math.max(200, Math.min(6000, Math.round(1000 * h / w)));
// -> { file_path, h }
export async function pageToFile(doc, n) {
  const pg = await doc.getPage(n), base = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: SIDE / Math.max(base.width, base.height) }), c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); await pg.render({ canvasContext: g, viewport: vp, canvas: c }).promise;
  const out = { file_path: await toFile(c), h: height(base.width, base.height) }; c.width = c.height = 1; return out;
}
export async function pictureToFile(file) {
  let b; try { b = await createImageBitmap(file); } catch (e) { throw new Error(`"${file.name}" could not be read as a picture. Use PNG, JPG or WebP.`); }
  const k = Math.min(1, SIDE / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(b, 0, 0, c.width, c.height); return { file_path: await toFile(c), h: height(b.width, b.height) };
}
const pics = new Map();
export async function getImage(_, path) {
  if (!files.has(path)) pics.delete(path); const f = await files.get(path);
  if (!pics.has(path)) { const p = createImageBitmap(new Blob([f.bytes], { type: f.mime })); p.catch(() => pics.delete(path)); pics.set(path, p); while (pics.size > 12) pics.delete(pics.keys().next().value); }
  return pics.get(path);
}
export const forgetPictures = () => pics.clear();
