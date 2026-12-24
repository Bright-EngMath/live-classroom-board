// Drawing a whole page (paper + marks) onto a canvas: used for the list of pages.
import { getImage } from './pdf.js';
import { icon } from './icons.js';
import { drawPatternBase, drawObjects, preloadImages } from './render.js';

export async function drawBase(sb, page, ctx, W) {
  const H = Math.round(W * page.h / 1000);
  if (page.kind === 'image') { const im = await getImage(sb, page.file_path); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.drawImage(im, 0, 0, W, H); }
  else if (page.kind === 'lib') drawItem(page, ctx, W, H);
  else { ctx.save(); ctx.setTransform(W / 1000, 0, 0, W / 1000, 0, 0); drawPatternBase(ctx, page.kind, 1000, page.h); ctx.restore(); }
}

// a library item: its name and a small sign for its kind, on white (the item itself is not opened for this)
const SIGN = { game: 'star', video: 'cam', audio: 'volume', image: 'image', pdf: 'file', ebook: 'library' };
function drawItem(page, ctx, W, H) {
  const x = page.lib || {}, k = W / 1000, words = String(x.title || 'Library item').split(/\s+/), lines = ['']; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.setTransform(k, 0, 0, k, 0, 0); ctx.font = '600 76px Lexend, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = ctx.strokeStyle = '#1D2127';
  for (const w of words) { const i = lines.length - 1, t = lines[i] ? lines[i] + ' ' + w : w; if (!lines[i] || ctx.measureText(t).width < 880) lines[i] = t; else lines.push(w); }
  const show = lines.slice(0, 2); if (lines.length > 2) show[1] += '…'; const top = page.h / 2 - 150;
  const d = [...icon(SIGN[x.kind] || 'library').matchAll(/ d="([^"]+)"/g)].map(m => m[1]);
  if (typeof Path2D !== 'undefined') { ctx.save(); ctx.translate(428, top); ctx.scale(6, 6); ctx.lineWidth = 1.6; for (const p of d) ctx.stroke(new Path2D(p)); ctx.restore(); }
  show.forEach((t, i) => ctx.fillText(t, 500, top + 230 + i * 92, 900)); ctx.restore();
}

// cached paper for thumbnails (the marks are drawn on top each time)
export class PageRenderer {
  constructor(sb) { this.sb = sb; this.bases = new Map(); }

  async base(page, W) {
    const key = `${page.id}|${page.kind}${page.lib ? page.lib.title : ''}|${page.h}|${W}`;
    if (this.bases.has(key)) return this.bases.get(key);
    const p = (async () => {
      const c = document.createElement('canvas'); c.width = W; c.height = Math.round(W * page.h / 1000);
      await drawBase(this.sb, page, c.getContext('2d'), W);
      return c;
    })();
    this.bases.set(key, p);
    p.catch(() => this.bases.delete(key));
    while (this.bases.size > 60) this.bases.delete(this.bases.keys().next().value);
    return p;
  }

  async draw(canvas, page, objects) {
    const W = canvas.width, base = await this.base(page, W), ctx = canvas.getContext('2d');
    await preloadImages(objects);
    if (canvas.height !== base.height) canvas.height = base.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(base, 0, 0);
    ctx.setTransform(W / 1000, 0, 0, W / 1000, 0, 0); drawObjects(ctx, objects);
  }
}
