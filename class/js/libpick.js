// The Media library inside the room: the window where the teacher picks an item, and the rules for what may be shown.
// The library page (another site) talks to this page with messages. Nothing it says is believed before it has been checked here.
import { h, modal, toast } from './util.js';
import { iconEl } from './icons.js';
import { LIBRARY, canShareScreen, shareScreen } from './sharing.js';

export const HOME = 'https://brightengmath.com';
const PICKER = HOME + '/library/picker', READY_AFTER = 8000;
const KINDS = { game: 'Game', video: 'Video', audio: 'Sound', pdf: 'PDF', image: 'Picture', ebook: 'E-book' };
const HOSTS = ['brightengmath.com', 'english.brightengmath.com'];
export const kindName = k => KINDS[k] || 'Item';
export const isGithub = u => new URL(u).hostname.endsWith('.github.io');

// -> the address when it may be shown in the room, or ''
export function safeUrl(u) {
  if (typeof u !== 'string' || u.length > 2000) return '';
  let x; try { x = new URL(u); } catch (e) { return ''; }
  if (x.protocol !== 'https:' || x.port || x.username || x.password) return '';
  if (x.origin === location.origin) return '';                    // (a page from this same site could reach into the room)
  return HOSTS.includes(x.hostname) || /^[a-z0-9-]+\.github\.io$/.test(x.hostname) ? x.href : '';
}
// what the students get; they check it again with this same function
export function cleanShared(x) {
  if (!x || typeof x !== 'object' || !Object.hasOwn(KINDS, x.kind)) return null;
  const id = typeof x.id === 'string' || typeof x.id === 'number' ? String(x.id) : '', title = typeof x.title === 'string' ? x.title.trim() : '', studentUrl = safeUrl(x.studentUrl), expires = x.expires === undefined || x.expires === null ? 0 : x.expires;
  if (!id || id.length > 100 || !title || title.length > 200 || !studentUrl || !Number.isFinite(expires) || expires < 0) return null;
  return { id, title, kind: x.kind, studentUrl, expires };
}
export function cleanItem(x) {
  const s = cleanShared(x), teacherUrl = s && safeUrl(x.teacherUrl);
  return teacherUrl ? { ...s, teacherUrl, cover: safeUrl(x.cover) } : null;
}
// where a video, a sound or a book is right now
export function cleanState(x) {
  if (!x || typeof x !== 'object') return null;
  return { playing: x.playing === true, time: Number.isFinite(x.time) && x.time >= 0 && x.time < 1e6 ? x.time : null, page: Number.isInteger(x.page) && x.page >= 0 && x.page < 1e5 ? x.page : null };
}

export function itemFrame(url, title) {
  return h('iframe', { class: 'rm-libframe', title, sandbox: 'allow-scripts allow-same-origin allow-forms', allow: 'autoplay; fullscreen', allowfullscreen: true, referrerpolicy: isGithub(url) ? 'no-referrer' : 'strict-origin-when-cross-origin', src: url });
}

// the library's own page in a frame. Only messages from that very frame, that site and this opening (nonce) come through.
export function libraryFrame(onMessage) {
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  const frame = h('iframe', { class: 'lp-frame', title: 'Media library', allow: 'autoplay; fullscreen', src: `${PICKER}?embed=room&nonce=${nonce}` });
  const onMsg = e => {
    const d = e.data;
    if (e.origin !== HOME || !e.source || e.source !== frame.contentWindow || !d || typeof d !== 'object' || d.src !== 'bem-library' || d.v !== 1 || d.nonce !== nonce) return;
    onMessage(d);
  };
  window.addEventListener('message', onMsg);
  return { frame, stop: () => window.removeEventListener('message', onMsg) };
}

// the picker. onPick(item) gets a checked item; onScreen(share) is the old way, sharing a tab (left out where nothing may be shared);
// onFile: a button to use a file of her own instead
export function libraryPicker({ title = 'Media library', onPick, onScreen = null, onFile = null, onClose = () => {} }) {
  const { frame, stop } = libraryFrame(d => {
    if (d.type === 'ready') { clearTimeout(timer); late.hidden = true; }
    else if (d.type === 'close') m.close();
    else if (d.type === 'pick') { const item = cleanItem(d.item); if (!item) return toast('That item cannot be used in the room.', 'bad'); m.close(); onPick(item); }
  });
  const screen = !!onScreen && canShareScreen();
  // (the page stays in view under this note: it may be waiting for the login)
  const late = h('div', { class: 'lp-late', role: 'status', hidden: true }, h('b', null, 'The picker is not ready yet'),
    h('p', null, screen ? 'Open the library in a new tab, then share that tab or your screen. For sound, pick the tab and tick the box for tab audio.' : onScreen ? 'You can open the library in a new tab. To share a tab, open the room on a computer.' : 'Sign in to the library if it asks you to, or use a file from this device.'),
    h('div', { class: 'lp-acts' }, h('button', { class: 'btn', onclick: () => window.open(LIBRARY, '_blank', 'noopener') }, 'Open the library'),
      screen ? h('button', { class: 'btn primary', onclick: async () => { try { const s = await shareScreen(); if (s) { m.close(); onScreen(s); } } catch (e) { toast(e.message, 'bad'); } } }, 'Share screen or tab') : null));
  const timer = setTimeout(() => { late.hidden = false; }, READY_AFTER);
  const m = modal({ title, body: [late, frame], onClose: () => { clearTimeout(timer); stop(); onClose(); } });
  m.el.classList.add('lp');
  const full = h('button', { class: 'btn sm lp-full', 'aria-pressed': 'false', onclick: () => { const on = m.el.classList.toggle('full'); full.setAttribute('aria-pressed', String(on)); full.textContent = on ? 'Smaller' : 'Full size'; } }, 'Full size');
  const close = m.el.querySelector('header .btn'); if (onFile) close.before(h('button', { class: 'btn sm', onclick: () => { m.close(); onFile(); } }, 'A file on this device')); close.before(full);
  return m;
}

// the picked item in the side panel
export function itemCard(item, { live, onShare, onStop, onRemove }) {
  return h('div', { class: 'lp-card' }, item.cover ? h('img', { src: item.cover, alt: '', referrerpolicy: 'no-referrer' }) : h('i', null, iconEl('library', 30)),
    h('div', null, h('b', null, item.title), h('small', null, live ? 'Everyone can see this' : kindName(item.kind)),
      h('div', { class: 'lp-acts' }, live ? h('button', { class: 'btn sm', onclick: onStop }, 'Stop sharing') : h('button', { class: 'btn sm primary', onclick: onShare }, 'Share'), h('button', { class: 'btn sm', onclick: onRemove }, 'Remove'))));
}
