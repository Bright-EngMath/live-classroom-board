// The classroom app. The teacher opens /class/, signs in to the library and starts a class; students open her invite link and type a nickname.
import { h, toast, asset, copyText, modal } from './util.js';
import { CONFIG } from '../config.js';
import { newRoomId, makeKeys, identity, keepKeys, findKeys, dropKeys, dropAllKeys } from './sign.js';
import { MemStore, savedClass, forgetClass, cleanName } from './memstore.js';
import { forgetPictures } from './pdf.js';
import { BoardView } from './board.js';
import { gate } from './gate.js';
import { iconEl } from './icons.js';

const root = document.getElementById('app');
const invite = () => { const q = new URLSearchParams(location.hash.slice(1)), r = q.get('r') || '', k = q.get('k') || ''; return r || k ? { r, k } : null; };
const okLink = l => /^[\w-]{22}$/.test(l.r) && /^[\w-]{43}$/.test(l.k);
export const inviteLink = (room, fp) => `${location.origin}${location.pathname}#r=${room}&k=${fp}`;

['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
window.addEventListener('unhandledrejection', e => { console.error(e.reason); });
window.addEventListener('hashchange', () => location.reload());

const client = () => window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, realtime: { params: { eventsPerSecond: 40 } } });
const page = (...kids) => { root.replaceChildren(h('main', { class: 'cl-page' }, h('div', { class: 'cl-in' }, h('img', { class: 'cl-logo', src: asset('img/logo.png'), alt: 'Bright EngMath' }), ...kids))); };
const note = (title, text, ...more) => page(h('h1', null, title), h('p', null, text), ...more);
let board = null;

function openBoard(store, opts = {}) {
  board = new BoardView({ store, role: store.role, root, invite: opts.invite || '', onEnd: opts.onEnd || null }); board.start(); return board;
}
const closeBoard = () => { if (board) { board.destroy(); board = null; } forgetPictures(); };

// ---------------------------------------------------------------- teacher
function teacherStart() {
  const name = h('input', { class: 'input', id: 'cl-name', maxlength: '60', placeholder: 'Example: Fractions with Mia', autocomplete: 'off' });
  const go = h('button', { class: 'btn primary cl-go', disabled: true, onclick: async () => { go.disabled = true; try { await begin(name.value.trim().replace(/\s+/g, ' ') || 'Class'); door.stop(); } catch (e) { console.error(e); go.disabled = false; toast('The class could not start. Check your internet and try again.', 'bad'); } } }, iconEl('cam', 22), 'Start class');
  const door = gate({ onReady: () => { go.disabled = false; } });
  page(h('h1', null, 'Start a class'), h('p', null, 'You and up to 2 students. Nothing is saved: when the class ends, everything is gone.'),
    h('div', { class: 'cl-form' }, h('label', { for: 'cl-name' }, 'Name of the class'), name, go), door.el);
}
async function begin(title, saved = null, keys = null) {
  const roomId = saved ? saved.roomId : newRoomId(); if (!keys) { await dropAllKeys(); keys = await makeKeys(); await keepKeys('teacher:' + roomId, keys); }
  const who = await identity(keys), store = new MemStore(client(), { roomId, role: 'teacher', who, title, saved }); store.connect();
  const view = openBoard(store, { invite: inviteLink(roomId, who.fp), onEnd: () => {
    const sum = store.endClass(); dropKeys('teacher:' + roomId); closeBoard();
    note('Class ended', 'The board, the writing, the points and everything you shared are gone on every device.', h('button', { class: 'btn primary cl-go', onclick: () => sum.then(() => location.reload()) }, 'Start a new class'));
  } });
  if (!saved) view.room.start();
  return store;
}
async function teacher() {
  const saved = savedClass(), keys = saved && await findKeys('teacher:' + saved.roomId);
  if (saved && keys) { try { await begin('', saved, keys); toast('Your class goes on. Tap Enter classroom to turn the camera on again.'); return; } catch (e) { console.warn(e); closeBoard(); } }
  forgetClass(); teacherStart();
}

// ---------------------------------------------------------------- student
function student(link) {
  if (!okLink(link)) return note('This link is not complete', 'Ask your teacher to send the link again, and open all of it.');
  const input = h('input', { class: 'input', id: 'cl-nick', maxlength: '24', placeholder: 'Your nickname', autocomplete: 'off', enterkeyhint: 'go' }), err = h('p', { class: 'error', role: 'alert' });
  const go = h('button', { class: 'btn primary cl-go' }, iconEl('cam', 22), 'Join class');
  const join = async () => {
    const name = cleanName(input.value); if (!name) { err.textContent = 'Type your nickname first.'; return input.focus(); }
    if (go.disabled) return; go.disabled = true;
    try {
      let keys = await findKeys('student:' + link.r); if (!keys) { keys = await makeKeys(); await dropAllKeys(); await keepKeys('student:' + link.r, keys); }        // (kept for this class, so a reload is still the same person)
      const who = await identity(keys), store = new MemStore(client(), { roomId: link.r, role: 'student', who, teacherPrint: link.k, name });
      store.on('refused', why => { closeBoard(); if (why === 'full') note('The class is full', 'There is room for 2 students. Tell your teacher, then try again.', again()); else note('You are out of the class', 'Your teacher took you out of this class.'); });
      store.on('ended', why => { closeBoard(); dropKeys('student:' + link.r); note(why === 'ended' ? 'The class has ended' : 'Your teacher is not here', why === 'ended' ? 'Thank you for coming! Everything from this class is gone now.' : 'The class is closed. If your teacher starts it again, you will get a new link.'); });
      store.connect(); const room = openBoard(store).room; store.on('synced', () => room.draw()); room.join();
    } catch (e) { console.error(e); go.disabled = false; err.textContent = 'You could not join. Check your internet and try again.'; }
  };
  go.addEventListener('click', join); input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); join(); } });
  page(h('h1', null, 'Join your class'), h('div', { class: 'cl-form' }, h('label', { for: 'cl-nick' }, 'Nickname'), input, err, go), h('p', { class: 'cl-small' }, 'Your camera and microphone turn on when you join. You need no account, and nothing is saved.'));
}
const again = () => h('button', { class: 'btn primary cl-go', onclick: () => location.reload() }, 'Try again');

export function inviteDialog(link) {
  const box = h('input', { class: 'input', readonly: true, value: link, 'aria-label': 'Invite link', onfocus: e => e.target.select() });
  modal({ title: 'Invite link', body: h('div', { class: 'cl-form' }, h('p', null, 'Send this link to your students (up to 2). They type a nickname and join. Anyone who has the link can ask to come in, so send it only to them.'), box,
    h('button', { class: 'btn primary', onclick: async () => toast(await copyText(link) ? 'Link copied.' : 'Could not copy. Select the link and copy it.') }, iconEl('copy', 20), 'Copy link')) });
}
window.addEventListener('bem-invite', e => inviteDialog(e.detail));

if (!(globalThis.crypto && crypto.subtle)) note('This browser is too old', 'Open this page in a newer Safari or Chrome.');
else { const l = invite(); if (l) student(l); else teacher().catch(e => { console.error(e); toast('Something went wrong. Please reload the page.', 'bad'); }); }
