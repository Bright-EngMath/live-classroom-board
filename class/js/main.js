// The classroom app. The teacher signs in to the library and comes to My room: her lessons, her room code and Start class. Students type the code (or open her invite link) and a nickname.
import { h, toast, asset, copyText, modal, uuid, confirmDialog } from './util.js';
import { CONFIG } from '../config.js';
import { newRoomId, makeKeys, identity, keepKeys, findKeys, dropKeys, dropOldKeys } from './sign.js';
import { MemStore, savedClass, forgetClass, cleanName } from './memstore.js';
import { files } from './files.js';
import { forgetPictures } from './pdf.js';
import { listLessons, getLesson, putLesson, dropLesson, loadFiles } from './lessons.js';
import { askLinks, HOME } from './libpick.js';
import { TeacherDoor, StudentDoor, known, okCode } from './door.js';
import { BoardView } from './board.js';
import { gate } from './gate.js';
import { iconEl } from './icons.js';

const root = document.getElementById('app');
const invite = () => { const q = new URLSearchParams(location.hash.slice(1)), r = q.get('r') || '', k = q.get('k') || ''; return r || k ? { r, k } : null; };
const okLink = l => /^[\w-]{22}$/.test(l.r) && /^[\w-]{43}$/.test(l.k);
export const inviteLink = (room, fp) => `${location.origin}${location.pathname}#r=${room}&k=${fp}`;
export const codeLink = code => `${location.origin}${location.pathname}#c=${code}`;

['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
window.addEventListener('unhandledrejection', e => { console.error(e.reason); });
window.addEventListener('hashchange', () => location.reload());

const client = () => window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, realtime: { params: { eventsPerSecond: 40 } } });
const page = (...kids) => { root.replaceChildren(h('main', { class: 'cl-page' }, h('div', { class: 'cl-in' }, h('img', { class: 'cl-logo', src: asset('img/logo.png'), alt: 'Bright EngMath' }), ...kids))); };
const note = (title, text, ...more) => page(h('h1', null, title), h('p', null, text), ...more);
let board = null, door = null;

function openBoard(store, opts = {}) {
  board = new BoardView({ store, role: store.role, root, invite: '', ...opts }); board.start(); return board;
}
const closeBoard = () => { if (door) { door.close(); door = null; } if (board) { board.destroy(); board = null; } forgetPictures(); };
const tidy = t => String(t || '').trim().replace(/\s+/g, ' ').slice(0, 60);

// ---------------------------------------------------------------- teacher
// with room codes the key of this device stays the same, because the library signs it; without them every class has its own
async function teacherKeys() {
  if (!CONFIG.CODE_JOIN) return makeKeys();
  let keys = await findKeys('me'); if (!keys) { keys = await makeKeys(); await keepKeys('me', keys); } return keys;
}
const askName = (title, value, label, save) => {
  const input = h('input', { class: 'input', maxlength: '60', placeholder: 'Example: Fractions with Mia', 'aria-label': 'Name of the lesson', autocomplete: 'off' }); input.value = value;
  const done = () => { const t = tidy(input.value); if (!t) return input.focus(); m.close(); save(t); };
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(); } });
  const m = modal({ title, body: input, actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: done }, label)] });
};
const sorry = (e, text) => { console.error(e); toast(text, 'bad'); };

async function myRoom() {
  const keys = await teacherKeys(), who = await identity(keys); let pass = null, busy = false;
  const name = h('input', { class: 'input', id: 'cl-name', maxlength: '60', placeholder: 'Example: Fractions with Mia', autocomplete: 'off' });
  const once = async (fn, text) => { if (busy) return; busy = true; try { await fn(); } catch (e) { sorry(e, text); } busy = false; };
  const go = h('button', { class: 'btn primary cl-go', disabled: true, onclick: () => once(async () => { go.disabled = true; try { await begin(tidy(name.value) || 'Class', keys, pass); lib.stop(); } catch (e) { go.disabled = false; throw e; } }, 'The class could not start. Check your internet and try again.') }, iconEl('cam', 22), 'Start class');
  const list = h('div', { class: 'cl-lessons' }), code = h('div', { class: 'cl-sec', hidden: true }), title = h('h1', null, 'My room');
  const open = id => once(async () => { await openLesson(id, keys, pass); lib.stop(); }, 'The lesson could not be opened.');
  const draw = async () => {
    let all = []; try { all = await listLessons(); } catch (e) { sorry(e, 'Your lessons could not be read from this browser.'); }
    list.replaceChildren(...(all.length ? all.map(l => h('div', { class: 'cl-lesson' }, h('div', null, h('b', null, l.title), h('small', null, `${l.pages.length} page${l.pages.length === 1 ? '' : 's'}, saved ${new Date(l.updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`)),
      h('div', { class: 'cl-row' }, h('button', { class: 'btn sm primary', onclick: () => open(l.id) }, 'Open'),
        h('button', { class: 'btn sm', onclick: () => askName('Rename the lesson', l.title, 'Save', t => once(async () => { await putLesson({ ...await getLesson(l.id), title: t }); await draw(); }, 'The new name could not be saved.')) }, 'Rename'),
        h('button', { class: 'btn sm', onclick: async () => { if (await confirmDialog({ title: 'Delete this lesson?', text: `"${l.title}" will be deleted from this device. This cannot be undone.`, confirmLabel: 'Delete lesson', danger: true })) once(async () => { await dropLesson(l.id); await draw(); }, 'The lesson could not be deleted.'); } }, 'Delete')))) : [h('p', null, 'No lessons yet. Tap New lesson to get one ready before your class.')]));
  };
  const lessons = h('div', { class: 'cl-sec', hidden: true }, h('h2', null, 'My lessons'), list,
    h('button', { class: 'btn', onclick: () => askName('New lesson', '', 'Make lesson', t => once(async () => { const id = uuid(); await putLesson({ id, title: t, updated: Date.now(), pages: [], objs: [], files: [] }); await openLesson(id, keys, pass); lib.stop(); }, 'The lesson could not be made. This browser may not allow saving.')) }, iconEl('plus', 20), 'New lesson'),
    h('p', { class: 'cl-small' }, 'Lessons are saved on this device only. Clearing the browser data deletes them, and Safari may clear them when you have not opened this page for 7 days.'));
  const lib = gate({ who, onNoSub: noSub, onReady: async p => {
    pass = p; go.disabled = false; lessons.hidden = false; lib.el.classList.add('done');
    if (p) { code.hidden = false; code.replaceChildren(...codeBox(p.code), forgetButton()); }
    await draw();
  } });
  page(title, h('p', null, 'You and up to 2 students. Get a lesson ready, or start an empty class now.'), lib.el, code, lessons,
    h('div', { class: 'cl-sec cl-form' }, h('h2', null, 'Start an empty class'), h('label', { for: 'cl-name' }, 'Name of the class'), name, go, h('p', { class: 'cl-small' }, 'Nothing from a class is saved: when it ends, everything is gone.')));
}
const copyButton = (label, text, done) => h('button', { class: 'btn', onclick: async () => toast(await copyText(text) ? done : 'Could not copy. Select it and copy it.') }, iconEl('copy', 20), label);
const codeBox = code => [h('h2', null, 'Your room code'), h('div', { class: 'cl-row' }, h('b', { class: 'cl-code' }, code), copyButton('Copy code', code, 'Code copied.'), copyButton('Copy link', codeLink(code), 'Link copied.')),
  h('p', { class: 'cl-small' }, 'It is always the same. Your students type it, or open the link. You let each new student in.')];
const forgetButton = () => { const b = h('button', { class: 'cl-link', hidden: !known.count(), onclick: () => { known.clear(); b.hidden = true; toast('Done. You will be asked again for every student.'); } }, 'Forget students'); return b; };

function noSub() {
  page(h('h1', null, 'Live Class'), h('p', null, 'Live Class is for Bright EngMath library subscribers.'),
    h('button', { class: 'btn primary cl-go', onclick: () => window.open(HOME + '/library', '_blank', 'noopener') }, 'See subscription'), h('button', { class: 'btn', onclick: teacherStart }, 'I have a subscription now: check again'));
}
const teacherStart = () => myRoom().catch(e => sorry(e, 'Something went wrong. Please reload the page.'));

// ---- a class that is on: the invite, the door for the room code, and what happens at the end
const liveOpts = (store, keyName, lesson = false) => ({ invite: store.pass ? { code: store.pass.code } : inviteLink(store.roomId, store.who.fp), onEnd: () => {
  const sum = store.endClass(); dropKeys(keyName); closeBoard();
  const back = h('button', { class: 'btn primary cl-go', onclick: async () => { back.disabled = true; await sum; teacherStart(); } }, 'Back to My room');
  note('Class ended', 'The board, the writing, the points and everything you shared are gone on every device.' + (lesson ? ' Your lesson is still in My room, as it was before the class.' : ''), back);
} });
function openDoor(store) {
  if (!store.pass) return;
  door = new TeacherDoor(store.client, { who: store.who, pass: store.pass, classId: store.roomId,
    full: id => { const here = [...store.participantsMap.keys()].filter(x => store.isHere(x)); return !here.includes(id) && here.length >= 2; },
    letIn: id => { store.banned.delete(id); if (board && board.room) board.room.out.delete(id); },
    onElsewhere: on => toast(on ? 'Your class is open on another device. End it there first; then students can join here.' : 'Students can join here now.', on ? 'bad' : '') });
  store.on('forget', id => door && door.forget(id)); door.start();
}
async function begin(title, keys, pass, saved = null) {
  const roomId = saved ? saved.roomId : newRoomId(), keyName = 'teacher:' + roomId; if (!saved) { await dropOldKeys('teacher:'); await keepKeys(keyName, keys); }
  const who = await identity(keys), store = new MemStore(client(), { roomId, role: 'teacher', who, title, saved }); if (!saved) store.pass = pass; store.connect();
  const view = openBoard(store, liveOpts(store, keyName, !!(saved && saved.lessonId))); openDoor(store); if (!saved) view.room.start();
}

// ---- a lesson: the same board with the door closed. "Start class" opens the door on what is prepared
async function freshLinks(store, all) {
  const soon = store.serverNow() + 3600e3, want = store.pages.filter(p => p.kind === 'lib' && (all || !store.mine.has(p.id) || (p.lib.expires && p.lib.expires < soon))); if (!want.length) return;
  const ids = [...new Set(want.map(p => p.lib.id))].slice(0, 60), got = new Map();
  for (let i = 0; i < ids.length; i += 30) for (const x of await askLinks(ids.slice(i, i + 30))) got.set(x.id, x);
  if (store.closed) return; for (const p of want) { const x = got.get(p.lib.id), now = store.pages.find(q => q.id === p.id); if (x && x.kind === p.lib.kind && now && now.lib === p.lib) store.setItem(p.id, { ...x, w: p.lib.w, h: p.lib.h }); }
}
async function openLesson(id, keys, pass) {
  const l = await getLesson(id); if (!l) throw new Error('This lesson is not on this device any more.'); files.clear(); await loadFiles(l, files);
  const roomId = newRoomId(), who = await identity(keys), store = new MemStore(client(), { roomId, role: 'teacher', who, title: l.title, lesson: l }), keyName = 'teacher:' + roomId;
  const onHide = () => { if (document.visibilityState !== 'visible') store.saveLesson(); }, off = () => document.removeEventListener('visibilitychange', onHide); document.addEventListener('visibilitychange', onHide);
  const live = liveOpts(store, keyName, true); let starting = false;
  const find = async all => { if (!store.pages.some(p => p.kind === 'lib')) return; if (all) board.findingLinks(true); await freshLinks(store, all); if (board && board.store === store) board.findingLinks(false); };
  const view = openBoard(store, { ...live,
    onLeave: async () => { view.commitEditor(); await store.saveLesson(); off(); closeBoard(); files.clear(); teacherStart(); },
    onStart: async () => {
      if (starting) return; starting = true; view.commitEditor();
      try { await store.goLive(async () => { store.pass = pass; await dropOldKeys('teacher:'); await keepKeys(keyName, keys); }); } catch (e) { starting = false; return sorry(e, 'The class could not start. Check your internet and try again.'); }
      off(); view.invite = pass ? { code: pass.code } : live.invite; view.goLive(); openDoor(store); view.room.start(); find(false).catch(e => console.warn('links', e));
    } });
  find(true).catch(e => console.warn('links', e));
}
async function teacher() {
  const saved = savedClass(), keys = saved && await findKeys('teacher:' + saved.roomId);
  if (saved && keys) { try { await begin('', keys, null, saved); toast('Your class goes on. Tap Enter classroom to turn the camera on again.'); return; } catch (e) { console.warn(e); closeBoard(); } }
  forgetClass(); return myRoom();
}

// ---------------------------------------------------------------- student
// the class itself, once this device knows its id and the teacher's fingerprint
function enter({ room, print, name, who, onOver, onFull }) {
  const store = new MemStore(client(), { roomId: room, role: 'student', who, teacherPrint: print, name });
  store.on('refused', why => { closeBoard(); if (why === 'full') onFull(); else note('You are out of the class', 'Your teacher took you out of this class.'); });
  store.on('ended', why => { closeBoard(); onOver(why); });
  store.connect(); const view = openBoard(store).room; store.on('synced', () => view.draw()); view.join();
}
const full = more => note('The class is full', 'There is room for 2 students. Tell your teacher, then try again.', more);
const nameField = value => { const i = h('input', { class: 'input', id: 'cl-nick', maxlength: '24', placeholder: 'Your nickname', autocomplete: 'off', enterkeyhint: 'go' }); i.value = value || ''; return i; };
const onEnter = (el, fn) => el.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); fn(); } });
const byes = (why, more) => note(why === 'ended' ? 'The class has ended' : 'Your teacher is not here', why === 'ended' ? 'Thank you for coming! Everything from this class is gone now.' : more ? 'The class is closed.' : 'The class is closed. If your teacher starts it again, you will get a new link.', more);
const camNote = () => h('p', { class: 'cl-small' }, 'Your camera and microphone turn on when you are in. You need no account, and nothing from the class is saved.');

function student(link) {
  if (!okLink(link)) return note('This link is not complete', 'Ask your teacher to send the link again, and open all of it.');
  const input = nameField(''), err = h('p', { class: 'error', role: 'alert' });
  const go = h('button', { class: 'btn primary cl-go' }, iconEl('cam', 22), 'Join class');
  const join = async () => {
    const name = cleanName(input.value); if (!name) { err.textContent = 'Type your nickname first.'; return input.focus(); }
    if (go.disabled) return; go.disabled = true;
    try {
      let keys = await findKeys('student:' + link.r); if (!keys) { keys = await makeKeys(); await dropOldKeys('student:'); await keepKeys('student:' + link.r, keys); }        // (kept for this class, so a reload is still the same person)
      enter({ room: link.r, print: link.k, name, who: await identity(keys), onFull: () => full(again()), onOver: why => { dropKeys('student:' + link.r); byes(why); } });
    } catch (e) { console.error(e); go.disabled = false; err.textContent = 'You could not join. Check your internet and try again.'; }
  };
  go.addEventListener('click', join); onEnter(input, join);
  page(h('h1', null, 'Join your class'), h('div', { class: 'cl-form' }, h('label', { for: 'cl-nick' }, 'Nickname'), input, err, go), camNote());
}
const again = () => h('button', { class: 'btn primary cl-go', onclick: () => location.reload() }, 'Try again');

// ---- with the teacher's room code
function codePage(code = '', nick = '') {
  const boxes = Array.from({ length: 6 }, (_, i) => h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', 'aria-label': `Number ${i + 1} of 6`, onfocus: e => e.target.select() })), input = nameField(nick), err = h('p', { class: 'error', role: 'alert' });
  const fill = (from, text) => { const d = text.replace(/\D/g, '').slice(0, 6 - from); [...d].forEach((c, i) => { boxes[from + i].value = c; }); const next = boxes[from + d.length] || input; if (d) next.focus(); };
  boxes.forEach((b, i) => {
    b.addEventListener('input', () => { const t = b.value; b.value = ''; fill(i, t); });
    b.addEventListener('paste', e => { const t = e.clipboardData && e.clipboardData.getData('text'); if (t) { e.preventDefault(); const d = t.replace(/\D/g, ''); fill(d.length >= 6 ? 0 : i, t); } });
    b.addEventListener('keydown', e => { if (e.key === 'Backspace' && !b.value && i) { boxes[i - 1].value = ''; boxes[i - 1].focus(); } });
  });
  if (okCode(code)) [...code].forEach((c, i) => { boxes[i].value = c; });
  const go = h('button', { class: 'btn primary cl-go' }, iconEl('cam', 22), 'Join class');
  const join = () => {
    const c = boxes.map(b => b.value).join(''), name = cleanName(input.value); if (!okCode(c)) { err.textContent = 'Type the 6 numbers your teacher gave you.'; return (boxes.find(b => !b.value) || boxes[0]).focus(); }
    if (!name) { err.textContent = 'Type your nickname first.'; return input.focus(); } if (go.disabled) return; go.disabled = true;
    knock(c, name).catch(e => { console.error(e); go.disabled = false; err.textContent = 'You could not join. Check your internet and try again.'; });
  };
  go.addEventListener('click', join); onEnter(input, join); boxes.forEach(b => onEnter(b, join));
  page(h('h1', null, 'Join your class'), h('div', { class: 'cl-form' }, h('b', null, 'Room code'), h('div', { class: 'cl-digits', role: 'group', 'aria-label': 'Room code' }, boxes), h('label', { for: 'cl-nick' }, 'Nickname'), input, err, go), camNote(),
    h('button', { class: 'cl-link', onclick: () => { history.replaceState(null, '', '#teacher'); teacher().catch(e => sorry(e, 'Something went wrong. Please reload the page.')); } }, 'I am the teacher'));
}
async function knock(code, name) {
  let keys = await findKeys('code:' + code); if (!keys) { keys = await makeKeys(); await keepKeys('code:' + code, keys); }        // (the same key next time, so the teacher's device knows this one again)
  const who = await identity(keys), retry = label => h('button', { class: 'btn primary cl-go', onclick: () => codePage(code, name) }, label);
  const title = h('h1', null, 'One moment'), text = h('p', { class: 'cl-wait', role: 'status' }), says = {
    closed: ['Not open yet', 'Your teacher has not opened the class yet. Keep this page open.'], waiting: ['Almost there', 'Waiting for your teacher to let you in.'], clock: ['The clock is wrong', 'Check the date and time on this device.'] };
  const d = door = new StudentDoor(client(), { code, who, name, onState: s => {
    if (says[s]) { title.textContent = says[s][0]; text.textContent = says[s][1]; return; }
    door = null; if (s === 'full') full(retry('Try again')); else note('Not this time', 'Your teacher did not let you in. Ask your teacher, then try again in one minute.', retry('Try again'));
  }, onIn: ({ room, print }) => { door = null; enter({ room, print, name, who, onFull: () => full(retry('Try again')), onOver: why => byes(why, retry('Join again')) }); } });
  page(title, text, h('p', { class: 'cl-small' }, `Room code: ${code}. Nickname: ${name}.`), h('button', { class: 'btn', onclick: () => { d.close(); door = null; codePage(code, name); } }, 'Change the code or name')); await d.start();
}

export function inviteDialog(x) {
  if (x && x.code) return modal({ title: 'Invite students', body: h('div', { class: 'cl-form' }, ...codeBox(x.code)) });
  const box = h('input', { class: 'input', readonly: true, value: x, 'aria-label': 'Invite link', onfocus: e => e.target.select() });
  modal({ title: 'Invite link', body: h('div', { class: 'cl-form' }, h('p', null, 'Send this link to your students (up to 2). They type a nickname and join. Anyone who has the link can ask to come in, so send it only to them.'), box,
    h('button', { class: 'btn primary', onclick: async () => toast(await copyText(x) ? 'Link copied.' : 'Could not copy. Select the link and copy it.') }, iconEl('copy', 20), 'Copy link')) });
}
window.addEventListener('bem-invite', e => inviteDialog(e.detail));

if (!(globalThis.crypto && crypto.subtle)) note('This browser is too old', 'Open this page in a newer Safari or Chrome.');
else {
  const l = invite(), c = new URLSearchParams(location.hash.slice(1)).get('c');
  if (l) student(l); else if (CONFIG.CODE_JOIN && location.hash !== '#teacher' && !savedClass()) codePage(c || ''); else teacher().catch(e => sorry(e, 'Something went wrong. Please reload the page.'));
}
