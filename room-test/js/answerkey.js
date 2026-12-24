// The teacher's answer key: a PDF or picture from her own device, shown next to the board on her screen only.
// The file is read in this tab's memory and drawn here. It is never given to the store, to Supabase or to storage, and nothing about it is sent
// to the students. An item from the media library opens in a frame here with the teacher's own address; that is not told to anyone either. Only the teacher's board loads this file (see toggleKey in board.js).
import { h, clamp } from './util.js';
import { iconEl } from './icons.js';
import { pdfFromFile } from './pdf.js';
import { libraryPicker, itemFrame } from './libpick.js';

const MAX_PIXELS = 9e6;            // (iPads refuse much bigger canvases)
const freeDoc = doc => { Promise.resolve(doc.loadingTask.destroy()).catch(() => {}); };      // gives the memory of a PDF back

export class AnswerKey {
  constructor({ onClose, onResize }) {
    this.onClose = onClose; this.zoom = 1; this.page = 1; this.pages = 0; this.tok = 0;
    this.input = h('input', { type: 'file', accept: 'application/pdf,image/*,.pdf', hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
    this.input.addEventListener('change', () => { const f = this.input.files && this.input.files[0]; this.input.value = ''; if (f) this.open(f); });
    const pick = () => this.input.click(); this.pickFile = pick;
    const ib = (ic, label, fn) => h('button', { class: 'ib', 'aria-label': label, title: label, onclick: fn }, iconEl(ic, 20));
    this.prev = ib('left', 'Previous answer page', () => this.go(-1)); this.next = ib('right', 'Next answer page', () => this.go(1));
    this.num = h('span', { class: 'ak-num', 'aria-live': 'polite' });
    this.pct = h('button', { class: 'zoom-key', title: 'Fit the width', 'aria-label': 'Fit the width', onclick: () => this.setZoom(1) }, '100%');
    this.tools = h('div', { class: 'ak-tools', hidden: true }, h('div', { class: 'ak-grp' }, this.prev, this.num, this.next),
      h('div', { class: 'ak-grp' }, ib('minus', 'Make it smaller', () => this.setZoom(this.zoom / 1.25)), this.pct, ib('plus', 'Make it bigger', () => this.setZoom(this.zoom * 1.25))),
      h('button', { class: 'btn sm', onclick: () => this.empty() }, 'Change'));
    this.libTools = h('div', { class: 'ak-tools', hidden: true }, h('b', { class: 'ak-title' }), h('button', { class: 'btn sm', onclick: () => this.empty() }, 'Change'));
    this.body = h('div', { class: 'ak-body', tabindex: '0', 'aria-label': 'Answer key page' });
    this.grip = h('div', { class: 'ak-grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Drag to change the size', tabindex: '0' });
    this.el = h('aside', { class: 'ak-pane', 'aria-label': 'Answer key' },
      h('header', null, h('div', null, h('b', null, 'Answer key'), h('small', null, 'Only you see this')), ib('close', 'Close the answer key', () => this.close())),
      this.tools, this.libTools, this.body, this.grip, this.input);
    this.empty();
    // drag the edge between the answer key and the board
    const width = x => { const box = this.el.parentElement.getBoundingClientRect(); this.setWidth((x - box.left) / box.width * 100); };
    this.grip.addEventListener('pointerdown', e => { e.preventDefault(); this.grip.setPointerCapture(e.pointerId); this.drag = true; });
    this.grip.addEventListener('pointermove', e => { if (this.drag) { width(e.clientX); onResize(); } });
    for (const t of ['pointerup', 'pointercancel']) this.grip.addEventListener(t, () => { if (this.drag) { this.drag = false; onResize(); } });
    this.grip.addEventListener('keydown', e => { const d = e.key === 'ArrowLeft' ? -4 : e.key === 'ArrowRight' ? 4 : 0; if (d) { e.preventDefault(); this.setWidth((this.w || 42) + d); onResize(); } });
    this.ro = new ResizeObserver(() => { const w = this.body.clientWidth; if (w && Math.abs(w - (this.drawnFor || 0)) > 4) { clearTimeout(this.roT); this.roT = setTimeout(() => this.render(), 160); } });
    this.ro.observe(this.body);
  }
  setWidth(pct) { this.w = clamp(pct, 22, 62); this.el.parentElement.style.setProperty('--ak-w', this.w.toFixed(1) + '%'); }      // (the board's grid uses it for the first column)

  // the media library is asked first; a file of her own is one tap away
  pickFromLibrary() {
    if (this.picker || this.gone) return;
    this.picker = libraryPicker({ title: 'Answer key from the Media library', onPick: x => this.openItem(x), onFile: this.pickFile, onClose: () => { this.picker = null; } });
  }
  openItem(x) {
    if (x.expires && x.expires <= Date.now()) return this.empty('This link is out of date. Pick the item again.');
    this.tok++; this.forget(); this.tools.hidden = true; this.libTools.hidden = false; this.libTools.firstChild.textContent = x.title;
    this.body.classList.add('lib'); this.body.replaceChildren(itemFrame(x.teacherUrl, x.title));
  }
  empty(err = '') {
    this.tools.hidden = this.libTools.hidden = true; this.body.classList.remove('lib');
    this.body.replaceChildren(h('div', { class: 'ak-empty' }, err ? h('p', { class: 'error', role: 'alert' }, err) : null,
      h('p', null, 'Pick the answer key from the Media library, or a PDF or picture on this device. Students never see it.'),
      h('button', { class: 'btn primary', onclick: () => this.pickFromLibrary() }, iconEl('library', 20), 'Media library'),
      h('button', { class: 'btn', onclick: this.pickFile }, iconEl('file', 20), 'A file on this device')));
  }
  async open(file) {
    if (this.picker) this.picker.close();
    const tok = ++this.tok; this.forget();
    this.tools.hidden = this.libTools.hidden = true; this.body.classList.remove('lib'); this.body.replaceChildren(h('p', { class: 'ak-empty' }, 'Opening…'));
    try {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
        const doc = await pdfFromFile(file);
        if (tok !== this.tok) { freeDoc(doc); return; }
        this.doc = doc; this.pages = doc.numPages;
      } else {
        const url = URL.createObjectURL(file), img = new Image();
        try { await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; }); }
        catch (e) { URL.revokeObjectURL(url); throw e; }
        if (tok !== this.tok) { URL.revokeObjectURL(url); return; }
        this.img = img; this.url = url; this.pages = 1;
      }
      this.page = 1; this.zoom = 1; this.tools.hidden = false; this.body.replaceChildren(); this.render();
    } catch (e) {
      if (tok !== this.tok) return;
      this.empty(e && e.name === 'PasswordException' ? 'This PDF has a password. Save a copy without the password and choose that one.' : 'This file cannot be opened. Choose a PDF, JPEG or PNG file.');
    }
  }
  go(d) { const n = clamp(this.page + d, 1, this.pages); if (n !== this.page) { this.page = n; this.render(); this.body.scrollTop = 0; } }
  setZoom(z) { this.zoom = clamp(Math.abs(z - 1) < 0.06 ? 1 : z, 0.5, 5); this.render(); }

  async render() {
    if (!this.doc && !this.img) return;
    const tok = this.tok, run = this.run = (this.run || 0) + 1, room = this.body.clientWidth; if (!room) return;       // (hidden behind the board: drawn again when it is shown)
    this.drawnFor = room;
    this.num.textContent = `${this.page} / ${this.pages}`; this.prev.disabled = this.page <= 1; this.next.disabled = this.page >= this.pages; this.pct.textContent = Math.round(this.zoom * 100) + '%';
    const css = Math.max(80, Math.round((room - 16) * this.zoom));
    if (this.img) { this.img.style.width = css + 'px'; this.img.className = 'ak-page'; this.img.alt = 'Answer key'; if (this.body.firstChild !== this.img) this.body.replaceChildren(this.img); return; }
    try {
      if (this.task) { this.task.cancel(); this.task = null; }
      const pg = await this.doc.getPage(this.page); if (tok !== this.tok || run !== this.run) return;
      const base = pg.getViewport({ scale: 1 }), px = Math.min(css * Math.min(3, window.devicePixelRatio || 1), Math.sqrt(MAX_PIXELS * base.width / base.height)), vp = pg.getViewport({ scale: px / base.width });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height); c.className = 'ak-page'; c.style.width = css + 'px';
      const task = this.task = pg.render({ canvasContext: c.getContext('2d'), viewport: vp, canvas: c }); await task.promise;
      if (tok !== this.tok || run !== this.run) return;
      this.task = null; const x = this.body.scrollLeft, y = this.body.scrollTop; this.body.replaceChildren(c); this.body.scrollLeft = x; this.body.scrollTop = y;
    } catch (e) { if (tok === this.tok && run === this.run && !(e && e.name === 'RenderingCancelledException')) this.body.replaceChildren(h('p', { class: 'ak-empty' }, 'This page cannot be shown.')); }
  }
  forget() {
    if (this.task) { this.task.cancel(); this.task = null; }
    if (this.doc) freeDoc(this.doc); if (this.url) URL.revokeObjectURL(this.url);
    this.doc = this.img = this.url = null; this.pages = 0;
  }
  destroy() { this.gone = true; if (this.picker) this.picker.close(); this.tok++; clearTimeout(this.roT); this.ro.disconnect(); this.forget(); this.el.remove(); }
  close() { this.destroy(); this.onClose(); }
}
