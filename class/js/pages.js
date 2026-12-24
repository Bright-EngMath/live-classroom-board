// Adding pages to the class: blank, lined or squared paper, a PDF or pictures. All of it stays in memory.
import { h, modal, toast } from './util.js';
import { iconEl } from './icons.js';
import { pdfFromFile, pageToFile, pictureToFile } from './pdf.js';
import { friendlyError } from './errors.js';

export const PAGE_H = { landscape: 625, portrait: 1414 };
const MAX_PAGES = 60, MAX_FILE = 50 * 1024 * 1024;

// spec: { source: 'pdf' | 'images' | 'blank' | 'lined' | 'grid', files, count, orient }
export async function addPagesToClass(store, spec, progress = () => {}) {
  const rows = [], left = MAX_PAGES - store.pages.length; if (left < 1) throw new Error(`A class can have up to ${MAX_PAGES} pages.`);
  if (spec.source === 'pdf' || spec.source === 'images') {
    if (!spec.files.length) throw new Error(spec.source === 'pdf' ? 'Choose a PDF file first.' : 'Choose at least one picture first.');
    for (const f of spec.files) {
      if (f.size > MAX_FILE) throw new Error(`"${f.name}" is bigger than 50 MB.`);
      if (spec.source === 'images') { progress('Adding the pictures…', rows.length / spec.files.length); rows.push({ kind: 'image', ...await pictureToFile(f) }); continue; }
      let doc; try { doc = await pdfFromFile(f); } catch (e) { throw new Error(`"${f.name}" could not be opened as a PDF.`); }
      if (doc.numPages + rows.length > left) { doc.loadingTask.destroy(); throw new Error(`This PDF has ${doc.numPages} pages. There is room for ${Math.max(0, left - rows.length)} more in this class.`); }
      for (let n = 1; n <= doc.numPages; n++) { progress(`Page ${n} of ${doc.numPages}…`, n / doc.numPages); rows.push({ kind: 'image', ...await pageToFile(doc, n) }); }
      Promise.resolve(doc.loadingTask.destroy()).catch(() => {});
    }
    if (rows.length > left) throw new Error(`There is room for ${left} more pages in this class.`);
  } else for (let i = 0; i < Math.max(1, Math.min(left, 20, spec.count || 1)); i++) rows.push({ kind: spec.source, h: PAGE_H[spec.orient || 'landscape'] });
  return store.addPages(rows);
}

export function openAddPages({ store, onDone = () => {} }) {
  let src = 'blank', orient = 'landscape';
  const file = h('input', { type: 'file', class: 'input', multiple: true, 'aria-label': 'Choose file' }), count = h('input', { type: 'number', class: 'input', min: '1', max: '20', value: '1', inputmode: 'numeric', 'aria-label': 'How many pages?' });
  const kinds = h('div', { class: 'cl-seg', role: 'group', 'aria-label': 'Kind of page' }), shape = h('div', { class: 'cl-seg', role: 'group', 'aria-label': 'Page shape' });
  const fileBox = h('div', { class: 'field' }, h('span', { class: 'label' }, 'File'), file, h('span', { class: 'hint' }, store.prep ? 'It is saved with this lesson, on this device only.' : 'It stays on your devices and is gone when the class ends.')), paper = h('div', null, h('div', { class: 'field' }, h('span', { class: 'label' }, 'How many pages?'), count), h('div', { class: 'field' }, h('span', { class: 'label' }, 'Page shape'), shape));
  const pick = (box, list, now, set) => box.replaceChildren(...list.map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(now === k), onclick: () => { set(k); draw(); } }, label)));
  const draw = () => {
    pick(kinds, [['blank', 'Blank'], ['lined', 'Lined'], ['grid', 'Squares'], ['pdf', 'PDF file'], ['images', 'Pictures']], src, k => { src = k; file.value = ''; }); pick(shape, [['landscape', 'Wide'], ['portrait', 'Tall']], orient, k => { orient = k; });
    const f = src === 'pdf' || src === 'images'; fileBox.hidden = !f; paper.hidden = f; file.accept = src === 'pdf' ? 'application/pdf,.pdf' : 'image/*';
  };
  draw();
  const msg = h('p', { class: 'hint', role: 'status' }), err = h('p', { class: 'error', role: 'alert' });
  const go = h('button', { class: 'btn primary', onclick: async () => {
    err.textContent = ''; go.disabled = true;
    try { const n = await addPagesToClass(store, { source: src, files: [...(file.files || [])], count: parseInt(count.value, 10) || 1, orient }, t => { msg.textContent = t; }); m.close(); toast(`${n} page${n === 1 ? '' : 's'} added.`, 'ok'); onDone(); }
    catch (e) { err.textContent = friendlyError(e); msg.textContent = ''; go.disabled = false; }
  } }, iconEl('plus', 18), 'Add pages');
  const m = modal({ title: 'Add pages', body: h('div', null, h('div', { class: 'field' }, kinds), fileBox, paper, msg, err), actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), go] });
}

export function renameDialog(store, onSaved) {
  const input = h('input', { class: 'input', value: store.board.title, maxlength: '60', 'aria-label': 'Name of the class' });
  const save = () => { const t = input.value.trim().replace(/\s+/g, ' '); if (!t) return input.focus(); store.patchBoard({ title: t }); m.close(); onSaved(t); };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  const m = modal({ title: 'Name of the class', body: input, actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save')] });
}
