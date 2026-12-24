// Teacher side: sign-in, dashboard (classes + boards), opening a board.
import { backfillCovers } from './covers.js';
import { bookDialog, deleteBookDialog } from './books.js';
import { h, toast, modal, confirmDialog, copyText, asset, joinUrl, classUrl, studentUrl, classShareMessage, studentPageMessage, BASE, makeCodes, makeCode } from './util.js';
import { CONFIG } from '../config.js';
import { iconEl } from './icons.js';
import { makeClient, friendlyError } from './db.js';
import { Store } from './store.js';
import { BoardView } from './board.js';
import { ReviewView } from './review.js';
import { createBoard, deleteBoard, deleteClass, sourceForm, renameBoardDialog, scheduleDialog, isScheduled, fmtWhen, linkFields, editLinkDialog } from './pages.js';
import { boardStudentsDialog, checklist } from './members.js';
import { importLibraryDialog } from './library.js';
import { appDialog, giveAppsDialog, giveToStudentsDialog, previewDialog, appThumb } from './shelf.js';
import { IdeaBoard, STUDENT_INK, TEACHER_INK } from './idea.js';
import { AVATARS, ANIMAL_AVATARS, GIRLS, BOYS, DEFAULT_AVATARS, CHAR_NAMES, avatarCanvas } from './stickers.js';

const TILE5 = ['c1', 'c2', 'c3', 'c4', 'c5'];
const AVATAR_BG = ['#FFE3EC', '#E1F0FF', '#E4F6E1', '#FFF1C7', '#EDE3FF'];
const cleanNames = text => [...new Set(String(text || '').split(/[,\n;]+/).map(s => s.trim().replace(/\s+/g, ' ').slice(0, 24)).filter(Boolean))];

export const brand = (big = false) => h('a', { class: 'brand' + (big ? ' big stack' : ''), href: BASE, 'aria-label': 'Bright EngMath' },
  h('img', { class: 'mark', src: asset('img/logo-mark.png'), alt: '' }), h('img', { class: 'word', src: asset('img/logo-word.png'), alt: 'Bright EngMath' }));

// A drawing of the product itself: a ruled sheet with a few strokes, a text label and a red laser dot.
export function artSvg() {
  return h('div', { html: `<svg viewBox="0 0 520 600" role="img" aria-label="A worksheet page with handwriting and a red pointer dot">
    <rect x="46" y="40" width="428" height="520" fill="#fff" stroke="#1D2127" stroke-width="2"/>
    <rect x="58" y="52" width="428" height="520" fill="none"/>
    <g stroke="#B9CBE3" stroke-width="2">${[130, 176, 222, 268, 314, 360, 406, 452, 498].map(y => `<path d="M46 ${y}H474"/>`).join('')}</g>
    <path d="M100 40V560" stroke="#E8A9A4" stroke-width="2"/>
    <text x="118" y="116" font-family="Lexend, sans-serif" font-size="26" font-weight="600" fill="#1D2127">Unit 4 · Fractions</text>
    <path d="M122 168c18-20 30 18 48-2s28 16 46-2 26 14 44-2 30 14 44-2" fill="none" stroke="#1F5FBF" stroke-width="5" stroke-linecap="round"/>
    <path d="M122 214c14-18 26 14 40-2s24 16 40-2" fill="none" stroke="#1F5FBF" stroke-width="5" stroke-linecap="round"/>
    <rect x="122" y="256" width="150" height="62" fill="none" stroke="#D62F2F" stroke-width="5"/>
    <path d="M290 288h70" stroke="#D62F2F" stroke-width="5" stroke-linecap="round"/><path d="M346 272l16 16-16 16" fill="none" stroke="#D62F2F" stroke-width="5" stroke-linecap="round"/>
    <rect x="122" y="342" width="260" height="22" fill="#FFE45C" opacity=".6"/>
    <text x="124" y="360" font-family="Lexend, sans-serif" font-size="18" fill="#1D2127">half of eight is four</text>
    <text x="388" y="436" font-family="Lexend, sans-serif" font-size="26" fill="#1F8A4C">Mia</text>
    <path d="M122 440c30-30 60 20 90-6" fill="none" stroke="#1F8A4C" stroke-width="5" stroke-linecap="round"/>
    <path d="M300 520c20-20 40-30 60-36" stroke="#DC2626" stroke-width="8" stroke-linecap="round" opacity=".35" fill="none"/>
    <circle cx="364" cy="482" r="13" fill="#DC2626" stroke="#fff" stroke-width="2.5"/>
  </svg>` });
}

export class TeacherApp {
  constructor(root) {
    this.root = root; this.sb = makeClient('teacher');
    this.sel = 'home'; this.books = []; this.classes = []; this.parts = []; this.boards = []; this.students = [];
    this.master = []; this.members = new Map(); this.apps = []; this.appLinks = new Map(); this.ideaMeta = new Map();   // appLinks: app id -> set of student ids   // master = the one list of students; members = board id -> set of student ids
    this.view = null;
  }

  async init() {
    addEventListener('hashchange', async () => { if (/type=recovery|error_code=/.test(location.hash) && await this.handleRecoveryLink()) return; this.route(); });
    if (await this.handleRecoveryLink()) return;          // the link from the "forgot password" email: choose a new password
    const { data: { session } } = await this.sb.auth.getSession();
    if (!session) return this.showLogin();
    const { data: ok, error } = await this.sb.rpc('is_teacher');
    if (error || !ok) { await this.sb.auth.signOut(); return this.showLogin('This account is not the teacher account.'); }
    this.route();
  }

  // ----------------------------------------------------------------- forgot password
  // The email link brings the person back here with a one-time sign-in in the address (#access_token=...&type=recovery).
  async handleRecoveryLink() {
    const q = new URLSearchParams(location.hash.replace(/^#\/?/, '').replace(/^[^=]*\?/, ''));
    if (q.get('type') !== 'recovery' || !q.get('access_token') || !q.get('refresh_token')) {
      if (q.get('error_description') && /otp_expired|expired|invalid/i.test(q.get('error_description') + (q.get('error_code') || ''))) { history.replaceState(null, '', location.pathname + location.search); this.showLogin('That link has expired. Press "Forgot password?" to get a new one.'); return true; }
      return false;
    }
    const { error } = await this.sb.auth.setSession({ access_token: q.get('access_token'), refresh_token: q.get('refresh_token') });
    history.replaceState(null, '', location.pathname + location.search);        // the one-time sign-in must not stay in the address bar
    if (error) { this.showLogin('That link has expired. Press "Forgot password?" to get a new one.'); return true; }
    this.showNewPassword(); return true;
  }
  showNewPassword() {
    const p1 = h('input', { class: 'input', id: 'np1', type: 'password', autocomplete: 'new-password', minlength: '8', required: true });
    const p2 = h('input', { class: 'input', id: 'np2', type: 'password', autocomplete: 'new-password', minlength: '8', required: true });
    const err = h('p', { class: 'error', role: 'alert' });
    const btn = h('button', { class: 'btn primary', type: 'submit', style: { width: '100%', minHeight: '52px' } }, 'Save my new password');
    const form = h('form', { novalidate: true },
      h('div', { class: 'field' }, h('label', { for: 'np1' }, 'New password'), p1, h('span', { class: 'hint' }, 'At least 8 letters or numbers. Write it somewhere safe.')),
      h('div', { class: 'field' }, h('label', { for: 'np2' }, 'Type it again'), p2), err, btn);
    form.addEventListener('submit', async e => {
      e.preventDefault(); err.textContent = '';
      if (p1.value.length < 8) { err.textContent = 'The password needs at least 8 characters.'; return; }
      if (p1.value !== p2.value) { err.textContent = 'The two passwords are not the same.'; return; }
      btn.disabled = true; btn.textContent = 'Saving…';
      const { error } = await this.sb.auth.updateUser({ password: p1.value });
      if (error) { err.textContent = friendlyError(error); btn.disabled = false; btn.textContent = 'Save my new password'; return; }
      toast('New password saved. You are signed in.', 'ok');
      const { data: ok } = await this.sb.rpc('is_teacher');
      if (!ok) { await this.sb.auth.signOut(); return this.showLogin('This account is not the teacher account.'); }
      location.hash = ''; this.route();
    });
    this.root.replaceChildren(h('div', { class: 'entry' },
      h('div', { class: 'side' }, brand(true), h('div', null, h('h1', null, 'Choose a new password'), h('p', { class: 'lead', style: { marginTop: '10px' } }, 'Type a new password for your teacher account.')), form),
      h('div', { class: 'art', 'aria-hidden': 'true' }, artSvg())));
    p1.focus();
  }
  forgotDialog(prefill = '') {
    const email = h('input', { class: 'input', id: 'fe', type: 'email', autocomplete: 'username', inputmode: 'email', value: prefill, required: true });
    const err = h('p', { class: 'error', role: 'alert' }), ok = h('p', { class: 'hint', role: 'status' });
    const go = h('button', { class: 'btn primary' }, 'Send me the link');
    const m = modal({ title: 'Forgot password?', body: h('div', null, h('p', null, 'Type your teacher email. We send a link there to choose a new password.'), h('div', { class: 'field' }, h('label', { for: 'fe' }, 'Email'), email), err, ok), actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Close'), go] });
    go.addEventListener('click', async () => {
      err.textContent = ''; ok.textContent = '';
      const v = email.value.trim(); if (!v) { err.textContent = 'Type your email.'; return; }
      go.disabled = true;
      const { error } = await this.sb.auth.resetPasswordForEmail(v, { redirectTo: BASE });
      go.disabled = false;
      if (error) { err.textContent = /rate|seconds|too many/i.test(error.message) ? 'Please wait a minute, then try again.' : friendlyError(error); return; }
      ok.textContent = 'If this email belongs to the teacher account, a link is on its way. Open the email on this device and press the link. It may take a minute: look in Spam too.';
    });
    setTimeout(() => email.focus(), 50);
  }

  // ----------------------------------------------------------------- sign in
  showLogin(message = '') {
    this.leaveBoard();
    const email = h('input', { class: 'input', id: 'em', type: 'email', autocomplete: 'username', required: true, inputmode: 'email' });
    const pw = h('input', { class: 'input', id: 'pw', type: 'password', autocomplete: 'current-password', required: true });
    const err = h('p', { class: 'error', role: 'alert' }, message);
    const btn = h('button', { class: 'btn primary', type: 'submit', style: { width: '100%', minHeight: '52px' } }, 'Sign in');
    const form = h('form', { novalidate: true },
      h('div', { class: 'field' }, h('label', { for: 'em' }, 'Email'), email),
      h('div', { class: 'field' }, h('label', { for: 'pw' }, 'Password'), pw),
      err, btn,
      h('p', { style: { marginTop: '14px' } }, h('button', { type: 'button', class: 'linklike', onclick: () => this.forgotDialog(email.value.trim()) }, 'Forgot password?')),
      h('p', { style: { marginTop: '14px' } }, h('a', { href: '#/join' }, 'I am a student: enter a class code')));
    form.addEventListener('submit', async e => {
      e.preventDefault(); err.textContent = '';
      if (!email.value.trim() || !pw.value) { err.textContent = 'Type your email and password.'; return; }
      btn.disabled = true; btn.textContent = 'Signing in…';
      const { error } = await this.sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.value });
      if (error) { err.textContent = /Invalid login/i.test(error.message) ? 'That email or password is not right.' : friendlyError(error); btn.disabled = false; btn.textContent = 'Sign in'; return; }
      const { data: ok } = await this.sb.rpc('is_teacher');
      if (!ok) { await this.sb.auth.signOut(); err.textContent = 'This account is not the teacher account.'; btn.disabled = false; btn.textContent = 'Sign in'; return; }
      this.route();
    });
    this.root.replaceChildren(h('div', { class: 'entry' },
      h('div', { class: 'side' }, brand(true), h('div', null, h('h1', null, 'Teacher sign in'), h('p', { class: 'lead', style: { marginTop: '10px' } }, 'Your classroom board: upload a worksheet, send the link, and everyone writes on the same page.')), form),
      h('div', { class: 'art', 'aria-hidden': 'true' }, artSvg())));
    email.focus();
  }

  async signOut() { await this.sb.auth.signOut(); this.showLogin(); }

  leaveBoard() { if (this.view) { this.view.destroy(); this.view = null; } }

  // ----------------------------------------------------------------- routing
  route() {
    const m = location.hash.match(/^#\/board\/([0-9a-f-]{36})/);
    if (m) this.openBoard(m[1]); else { this.leaveBoard(); this.showDashboard(); }
  }

  async openBoard(id) {
    this.leaveBoard();
    this.root.replaceChildren(h('div', { class: 'entry' }, h('div', { class: 'side' }, brand(true), h('p', { class: 'lead' }, 'Opening your board…'))));
    try {
      const store = new Store(this.sb, { boardId: id, role: 'teacher', name: 'Teacher' });
      await store.load();
      if (store.board && store.board.link_url) { location.hash = ''; toast('That is a web link task. Press Edit on the list to change it.'); return; }
      await store.connect();
      const onExit = () => { location.hash = ''; };
      if (store.mode === 'assignment') { this.view = new ReviewView({ sb: this.sb, store, root: this.root, onExit }); await this.view.start(); }
      else { this.view = new BoardView({ sb: this.sb, store, role: 'teacher', root: this.root, onExit }); this.view.start(); }
    } catch (e) {
      console.error(e);
      this.root.replaceChildren(h('div', { class: 'entry' }, h('div', { class: 'side' }, brand(true),
        h('div', { class: 'notice bad' }, e.message === 'NO_ACCESS' ? 'This board was not found. It may have been deleted.' : friendlyError(e)),
        h('a', { class: 'btn', href: '#' }, 'Back to my boards'))));
    }
  }

  // ----------------------------------------------------------------- dashboard
  async loadAll() {
    const [c, b, s, ms, bm, ap, sa, im, pt, bk] = await Promise.all([
      this.sb.from('classes').select('*').order('name'),
      this.sb.from('boards').select('*, pages(count), classes(name)').order('created_at', { ascending: false }),
      this.sb.from('class_students').select('*').order('first_name'),
      this.sb.from('students').select('*').order('first_name'),
      this.sb.from('board_students').select('board_id,student_id'),
      this.sb.from('apps').select('*').order('created_at', { ascending: false }),
      this.sb.from('student_apps').select('app_id,student_id'),
      this.sb.from('idea_boards').select('student_id,n,updated_at,teacher_seen_at'),
      this.sb.from('participants').select('board_id,name,submitted_at,checked_at,score,comment'),
      this.sb.from('textbooks').select('*').order('created_at', { ascending: false }),
    ]);
    const err = c.error || b.error || s.error || ms.error || bm.error || ap.error || sa.error || im.error;
    if (err) throw err;
    this.classes = c.data; this.boards = b.data; this.students = s.data; this.master = ms.data;
    this.apps = ap.data; this.parts = pt.data || []; this.books = bk.data || [];
    this.ideaMeta = new Map((im.data || []).map(r => [r.student_id, r]));
    if (!this._coverBackfill) { this._coverBackfill = true; setTimeout(() => backfillCovers(this.sb).catch(() => {}), 2500); }
    this.appLinks = new Map();
    (sa.data || []).forEach(r => { if (!this.appLinks.has(r.app_id)) this.appLinks.set(r.app_id, new Set()); this.appLinks.get(r.app_id).add(r.student_id); });
    this.members = new Map();
    (bm.data || []).forEach(r => { if (!this.members.has(r.board_id)) this.members.set(r.board_id, new Set()); this.members.get(r.board_id).add(r.student_id); });
    if (this.sel.startsWith('stu:')) { if (!this.master.some(x => 'stu:' + x.id === this.sel)) this.sel = 'students'; }
    else if (this.sel !== 'home' && this.sel !== 'all' && this.sel !== 'students' && this.sel !== 'apps' && this.sel !== 'books' && !this.classes.some(x => x.id === this.sel)) this.sel = 'home';
  }

  async showDashboard() {
    if (!this.dash) this.root.replaceChildren(h('div', { class: 'dash' }, h('div', { class: 'dash-top' }, brand()), h('p', { class: 'empty' }, 'Loading your boards…')));
    try { await this.loadAll(); } catch (e) {
      this.root.replaceChildren(h('div', { class: 'entry' }, h('div', { class: 'side' }, brand(true), h('div', { class: 'notice bad' }, 'Could not load your boards. ' + friendlyError(e)), h('button', { class: 'btn primary', onclick: () => this.showDashboard() }, 'Try again'), h('button', { class: 'btn', onclick: () => this.signOut() }, 'Sign out'))));
      return;
    }
    this.dash = true; this.renderDashboard();
  }

  renderDashboard() {
    clearInterval(this.ideaPoll); clearInterval(this.dotPoll);
    const tabs = [h('button', { class: 'tab', 'aria-current': String(this.sel === 'all'), onclick: () => { this.sel = 'all'; this.renderDashboard(); } }, 'All boards', h('span', { class: 'n' }, this.boards.length))];
    this.classes.forEach((c, ci) => {
      const n = this.boards.filter(b => b.class_id === c.id).length;
      tabs.push(h('button', { class: 'tab c' + (ci % 5 + 1), 'aria-current': String(this.sel === c.id), onclick: () => { this.sel = c.id; this.renderDashboard(); } }, c.name, h('span', { class: 'n' }, n)));
    });
    const side = h('aside', { class: 'dash-side', 'aria-label': 'Classes' },
      h('button', { class: 'tab stu home-tab', 'aria-current': String(this.sel === 'home'), onclick: () => { this.sel = 'home'; this.renderDashboard(); } }, 'Home'),
      h('h2', null, 'My students'),
      h('button', { class: 'tab stu', 'aria-current': String(this.sel === 'students'), onclick: () => { this.sel = 'students'; this.renderDashboard(); } }, 'All my students', h('span', { class: 'n' }, this.master.length)),
      this.master.map((m, i) => h('button', { class: 'tab c' + (i % 5 + 1), 'data-sid': m.id, 'aria-current': String(this.sel === 'stu:' + m.id), onclick: () => { this.sel = 'stu:' + m.id; this.renderDashboard(); } }, m.first_name, h('span', { class: 'n' }, this.boardsOfStudent(m).length))),
      h('button', { class: 'tab stu', 'aria-current': String(this.sel === 'apps'), onclick: () => { this.sel = 'apps'; this.renderDashboard(); } }, 'App shelf', h('span', { class: 'n' }, this.apps.length)),
      h('button', { class: 'tab stu', 'aria-current': String(this.sel === 'books'), onclick: () => { this.sel = 'books'; this.renderDashboard(); } }, 'Textbooks', h('span', { class: 'n' }, this.books.length)),
      h('h2', { style: { marginTop: '14px' } }, 'Classes'), tabs,
      h('button', { class: 'btn sm add', onclick: () => this.newClassDialog() }, iconEl('plus', 18), 'New class'));

    const main = h('main', { class: 'dash-main' });
    const stu = this.sel.startsWith('stu:') ? this.master.find(x => 'stu:' + x.id === this.sel) : null;
    if (this.sel === 'home' || this.sel === 'students' || this.sel === 'apps' || this.sel === 'books' || stu) {
      if (stu) main.append(...this.studentPagePanels(stu)); else if (this.sel === 'home') main.append(this.homePanel()); else if (this.sel === 'apps') main.append(this.appsPanel()); else if (this.sel === 'books') main.append(this.booksPanel()); else main.append(this.studentsPanel());
      this.root.replaceChildren(h('div', { class: 'dash' },
        this.topBar(),
        h('div', { class: 'dash-body' }, side, main)));
      this.afterRender();
      return;
    }
    const cls = this.classes.find(c => c.id === this.sel);
    const list = this.boards.filter(b => this.sel === 'all' || b.class_id === this.sel);
    if (!this.classes.length) {
      main.append(h('section', { class: 'sheet-panel start' },
        h('header', null, h('h2', null, 'Start here')),
        h('ol', { class: 'start-steps' },
          h('li', null, h('span', { class: 'n n1' }, '1'), h('div', null, h('b', null, 'Make a class'), h('p', { class: 'hint' }, 'One class for each group you teach, like "Grade 4 Math".'))),
          h('li', null, h('span', { class: 'n n2' }, '2'), h('div', null, h('b', null, 'Add your students'), h('p', { class: 'hint' }, 'Tick students from your list, or type new nicknames. Each student keeps the same 4-number code in every class.'))),
          h('li', null, h('span', { class: 'n n3' }, '3'), h('div', null, h('b', null, 'Add boards to the class'), h('p', { class: 'hint' }, 'Every student sees their own copy of each board on one class page.')))),
        h('div', { style: { padding: '0 18px 18px' } }, h('button', { class: 'btn primary', onclick: () => this.newClassDialog() }, iconEl('plus', 18), 'Make my first class'))));
    }
    if (cls) {
      main.append(this.classPanel(cls), this.classLinkPanel(cls));
    }
    if (this.classes.length || list.length) {
      main.append(h('section', { class: 'sheet-panel' },
        h('header', null, h('h2', null, cls ? 'Step 2: boards in this class' : 'All boards'), h('button', { class: 'btn primary', onclick: () => this.newBoardDialog() }, iconEl('plus', 18), 'New board')),
        list.length ? list.map(b => this.boardRow(b)) : h('div', { class: 'empty' }, h('b', null, 'No boards yet. '), cls && !this.students.some(s => s.class_id === cls.id) ? 'Add your students above first, then press New board and tick who it is for.' : 'Press New board, then upload a PDF or start with a blank page. Students find it on their class page.')));
      if (cls) { const pp = this.progressPanel(cls); if (pp) main.append(pp); }
    }

    this.root.replaceChildren(h('div', { class: 'dash' },
      this.topBar(),
      h('div', { class: 'dash-body' }, side, main)));
    this.afterRender();
  }

  // when the last backup was made on this computer (kept in this browser only)
  lastBackup() { try { const t = Number(localStorage.getItem('bem-last-backup') || 0); return t || null; } catch (e) { return null; } }
  backupAge() { const t = this.lastBackup(); return t ? Math.floor((Date.now() - t) / 864e5) : null; }
  backupWords() { const a = this.backupAge(); return a === null ? 'No backup saved yet on this computer.' : a === 0 ? 'Last backup: today.' : `Last backup: ${a} day${a === 1 ? '' : 's'} ago.`; }

  // a safety copy of everything the teacher typed in, saved as one file on this computer
  backupDialog() {
    const msg = h('p', { class: 'hint', style: { marginTop: '10px' } });
    const when = h('p', { class: 'backup-when' + ((this.backupAge() === null || this.backupAge() > 30) ? ' due' : '') }, this.backupWords());
    const go = h('button', { class: 'btn primary' }, iconEl('file', 18), 'Download backup');
    const m = modal({ title: 'Backup', body: h('div', null,
      h('p', null, 'Saves one file to this computer with your students and their codes, classes, boards, what students wrote, scores, your app shelf and the idea boards. Keep it somewhere safe.'),
      h('p', { class: 'hint', style: { marginTop: '8px' } }, 'Not in the file: uploaded PDFs and pictures (they stay in your Supabase storage). The file has no passwords.'), when,
      h('p', { class: 'hint', style: { marginTop: '6px' } }, 'You do not need to do this every time. Once a month is enough, and before the holidays or before deleting something big.'), msg),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Close'), go] });
    go.addEventListener('click', async () => {
      go.disabled = true; msg.textContent = 'Collecting…';
      try {
        const get = async (table, cols = '*') => { const { data, error } = await this.sb.from(table).select(cols); if (error) throw error; return data || []; };
        const out = { app: 'Bright EngMath Live Board', saved_at: new Date().toISOString() };
        for (const [t, cols] of [['classes', '*'], ['students', '*'], ['class_students', '*'], ['boards', '*'], ['pages', '*'], ['board_students', '*'], ['apps', '*'], ['textbooks', 'id,title,subject,file_path,pages,created_at'], ['student_apps', '*'], ['idea_boards', '*'], ['participants', 'id,board_id,name,submitted_at,score,comment,created_at']]) { msg.textContent = 'Collecting ' + t + '…'; out[t] = await get(t, cols); }
        const objs = []; for (let from = 0; ; from += 1000) { msg.textContent = `Collecting writing… ${objs.length}`; const { data, error } = await this.sb.from('objects').select('*').order('id').range(from, from + 999); if (error) throw error; objs.push(...data); if (data.length < 1000) break; }
        out.objects = objs;
        const counts = Object.fromEntries(Object.entries(out).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length]));
        out.counts = counts;
        const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
        const a = h('a', { href: URL.createObjectURL(blob), download: `bright-engmath-backup-${new Date().toISOString().slice(0, 10)}.json` });
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        try { localStorage.setItem('bem-last-backup', String(Date.now())); } catch (e) { /* ignore */ }
        when.textContent = this.backupWords(); when.classList.remove('due'); this.markBackupButton();
        msg.textContent = `Done. ${counts.students} students, ${counts.boards} boards, ${counts.objects} pieces of writing saved.`; go.disabled = false;
      } catch (e) { console.error(e); msg.textContent = 'Could not make the backup. ' + friendlyError(e); go.disabled = false; }
    });
  }

  topBar() {
    return h('div', { class: 'dash-top' }, brand(), h('div', { class: 'who' }, h('span', null, 'Teacher'),
      h('button', { class: 'btn sm backup-btn', title: 'Save a copy of your students, work and shelf to this computer', onclick: () => this.backupDialog() }, iconEl('file', 18), 'Backup'),
      h('button', { class: 'btn sm', onclick: () => this.signOut() }, iconEl('logout', 18), 'Sign out')));
  }

  markBackupButton() {
    const b = document.querySelector('.backup-btn'); if (!b) return;
    const a = this.backupAge(), due = a === null || a > 30;
    b.classList.toggle('due', due); b.title = (due ? 'Time for a backup. ' : '') + this.backupWords();
  }

  afterRender() { this.markBackupButton(); this.syncDots(); this.dotPoll = setInterval(() => this.pollIdeas(), 30000); }

  boardRow(b, extra = null) {
    const pages = (b.pages && b.pages[0] && b.pages[0].count) || 0, link = joinUrl(b.code);
    const sw = h('button', { class: 'switch', role: 'switch', 'aria-checked': String(b.link_enabled), 'aria-label': 'Student link on or off', title: 'Turn the student link on or off' }, h('span', { class: 'box' }), h('span', null, b.link_enabled ? 'Link on' : 'Link off'));
    sw.addEventListener('click', async () => {
      const val = !b.link_enabled;
      const { error } = await this.sb.from('boards').update({ link_enabled: val }).eq('id', b.id);
      if (error) return toast(friendlyError(error), 'bad');
      b.link_enabled = val; sw.setAttribute('aria-checked', String(val)); sw.lastChild.textContent = val ? 'Link on' : 'Link off';
    });
    const isLink = !!b.link_url, openIt = () => { if (isLink) editLinkDialog({ sb: this.sb, board: b, apps: this.apps || [], onSaved: () => this.refresh() }); else location.hash = '#/board/' + b.id; };
    return h('div', { class: 'board-row' + (b.mode === 'assignment' || isLink ? ' assign' : '') },
      h('div', null,
        h('button', { class: 'title', onclick: openIt }, b.title),
        h('div', { class: 'meta' }, isLink ? h('span', { class: 'tag assign' }, 'Web link') : b.mode === 'assignment' ? h('span', { class: 'tag assign' }, 'Assignment') : h('span', { class: 'tag live' }, 'Live class'), (b.mode === 'assignment' || isLink) && b.due_at ? h('span', null, 'Due ' + new Date(b.due_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) : null, b.classes && b.classes.name ? h('span', null, b.classes.name) : null, b.book_id ? h('span', { class: 'tag', title: 'A lesson from a textbook' }, 'Textbook') : null, isLink ? h('span', null, (() => { try { return new URL(b.link_url).hostname; } catch (e) { return 'link'; } })()) : h('span', null, `${pages} page${pages === 1 ? '' : 's'}`), isScheduled(b) ? h('span', { class: 'tag sched', title: 'Students cannot see it until then. You can.' }, 'Hidden until ' + fmtWhen(b.starts_at)) : null, h('span', null, 'Code ', h('b', null, b.code)), h('span', null, new Date(b.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }))),
        this.whoLine(b), extra),
      h('div', { class: 'acts' }, sw,
        b.class_id ? h('button', { class: 'btn sm', title: 'Choose which students this board is for', onclick: () => boardStudentsDialog({ sb: this.sb, board: b, onSaved: async () => { await this.loadAll(); this.renderDashboard(); } }) }, 'Students') : null,
        h('button', { class: 'btn sm', onclick: async () => toast((await copyText(link)) ? 'Student link copied.' : 'Could not copy. Open the board and use Share.', 'ok') }, iconEl('copy', 18), 'Copy link'),
        h('button', { class: 'btn sm' + (isScheduled(b) ? ' on' : ''), title: 'Choose when students can see it', onclick: () => scheduleDialog({ sb: this.sb, board: b, onSaved: () => this.refresh() }) }, iconEl('timer', 18), 'Schedule'),
        h('button', { class: 'btn sm', title: 'Change the name', onclick: () => renameBoardDialog({ sb: this.sb, board: b, onSaved: () => this.refresh() }) }, 'Rename'),
        h('button', { class: 'btn sm primary', onclick: openIt }, isLink ? 'Edit' : 'Open'),
        h('button', { class: 'btn sm danger', 'aria-label': `Delete ${b.title}`, onclick: () => this.deleteBoardDialog(b) }, iconEl('trash', 18))));
  }

  // ----------------------------------------------------------------- students: one list, fixed codes
  async refresh() { await this.loadAll(); this.renderDashboard(); }

  // make sure every typed name is on the master list (a new name gets a new, never-used code); returns the student rows
  async ensureStudents(names) {
    const have = new Map(this.master.map(s => [s.first_name.toLowerCase(), s]));
    const out = [], fresh = names.filter(n => !have.has(n.toLowerCase()));
    names.forEach(n => { if (have.has(n.toLowerCase())) out.push(have.get(n.toLowerCase())); });
    if (fresh.length) {
      const codes = makeCodes(fresh.length, new Set(this.master.map(s => s.code)));
      const { data, error } = await this.sb.from('students').insert(fresh.map((n, i) => ({ first_name: n, code: codes[i] }))).select();
      if (error) throw error;
      out.push(...data); this.master = [...this.master, ...data];
    }
    return out;
  }

  // put students of the list into a class (a student already in it is skipped)
  async addToClass(cls, studentIds) {
    const inClass = new Set(this.students.filter(s => s.class_id === cls.id).map(s => s.student_id));
    const rows = studentIds.filter(id => !inClass.has(id)).map(id => this.master.find(s => s.id === id)).filter(Boolean)
      .map(s => ({ class_id: cls.id, student_id: s.id, first_name: s.first_name, code: s.code }));
    if (!rows.length) return 0;
    const { error } = await this.sb.from('class_students').insert(rows);
    if (error) throw error;
    return rows.length;
  }

  editCode(s) {
    const inp = h('input', { class: 'input big', id: 'ec', value: s.code || '', inputmode: 'numeric', maxlength: '4', style: { letterSpacing: '.3em', textAlign: 'center', width: '200px' } });
    inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 4); });
    const err = h('p', { class: 'error', role: 'alert' });
    const save = async v => {
      if (!/^\d{4}$/.test(v)) { err.textContent = 'A code is 4 numbers.'; return; }
      if (this.master.some(o => o.id !== s.id && o.code === v)) { err.textContent = 'Another student already has this code. Pick a different one.'; return; }
      const { error } = await this.sb.from('students').update({ code: v }).eq('id', s.id);
      if (error) { err.textContent = friendlyError(error); return; }
      m.close(); await this.refresh();
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') save(inp.value); });
    const m = modal({ title: `${s.first_name}: code`, body: h('div', null, h('p', { class: 'hint', style: { marginBottom: '10px' } }, 'This code stays the same in every class and on every board.'), h('div', { class: 'field' }, h('label', { for: 'ec' }, '4-number code'), inp), err),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn', onclick: () => save(makeCodes(1, new Set(this.master.map(o => o.code)))[0]) }, 'Random code'), h('button', { class: 'btn primary', onclick: () => save(inp.value) }, 'Save')] });
  }

  // the one list of all my students
  // ---- Home: every student as a friendly profile (a picture, a name, and what needs a look)
  avatarKey(m) { const i = Math.max(0, this.master.findIndex(x => x.id === m.id)); return (m.avatar && AVATARS.includes(m.avatar)) ? m.avatar : DEFAULT_AVATARS[i % DEFAULT_AVATARS.length]; }
  avatarEl(m, size = 84) { const i = Math.max(0, this.master.findIndex(x => x.id === m.id)); const c = avatarCanvas(this.avatarKey(m), size, AVATAR_BG[i % AVATAR_BG.length]); c.setAttribute('role', 'img'); c.setAttribute('aria-label', m.first_name + ' picture'); return c; }
  // work of a student that was sent in and waits for the teacher
  toCheckOf(m) {
    const mine = new Set(this.boardsOfStudent(m).filter(b => b.mode === 'assignment').map(b => b.id)), name = m.first_name.toLowerCase();
    return this.parts.filter(p => mine.has(p.board_id) && p.name.toLowerCase() === name && p.submitted_at && !p.checked_at && !p.score && !p.comment).map(p => this.boards.find(b => b.id === p.board_id)).filter(Boolean);
  }
  avatarDialog(m) {
    const cur = this.avatarKey(m);
    let group = GIRLS.includes(cur) ? 'girls' : BOYS.includes(cur) ? 'boys' : ANIMAL_AVATARS.includes(cur) ? 'animals' : 'girls';
    const groups = [['girls', 'Girls', GIRLS], ['boys', 'Boys', BOYS], ['animals', 'Animals', ANIMAL_AVATARS]];
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Kind of picture' });
    const grid = h('div', { class: 'avatar-pick' });
    const draw = () => {
      seg.replaceChildren(...groups.map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(group === k), onclick: () => { group = k; draw(); } }, label)));
      const list = groups.find(x => x[0] === group)[2];
      grid.replaceChildren(...list.map((k, i) => h('button', { class: 'avatar-opt', 'aria-pressed': String(k === cur), 'aria-label': CHAR_NAMES[k] || k, title: CHAR_NAMES[k] || k, onclick: async () => {
        const { error } = await this.sb.from('students').update({ avatar: k }).eq('id', m.id);
        if (error) return toast(friendlyError(error), 'bad');
        dlg.close(); m.avatar = k; await this.refresh(); } }, avatarCanvas(k, 76, AVATAR_BG[i % AVATAR_BG.length]))));
    };
    draw();
    const dlg = modal({ title: `Picture for ${m.first_name}`, body: h('div', null, h('p', { class: 'hint', style: { marginBottom: '10px' } }, 'Pick a picture. It shows on your home page so you can find them fast.'), seg, h('div', { style: { marginTop: '12px' } }, grid)), actions: [h('button', { class: 'btn', onclick: () => dlg.close() }, 'Close')] });
  }
  addStudentsDialog() {
    const input = h('input', { class: 'input', id: 'ns', placeholder: 'Nicknames, like: Mia, Ben, Nok', 'aria-label': 'Nicknames' });
    const go = async () => {
      const names = cleanNames(input.value), have = new Set(this.master.map(s => s.first_name.toLowerCase())), fresh = names.filter(n => !have.has(n.toLowerCase()));
      if (!names.length) return toast('Type nicknames, separated by commas.');
      if (!fresh.length) return toast('Those students are already on your list.');
      try { await this.ensureStudents(fresh); } catch (e) { return toast(friendlyError(e), 'bad'); }
      dlg.close(); toast(`${fresh.length} student${fresh.length === 1 ? '' : 's'} added.`, 'ok'); await this.refresh();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    const dlg = modal({ title: 'Add students', body: h('div', null, h('div', { class: 'field' }, h('label', { for: 'ns' }, 'Nicknames'), input, h('span', { class: 'hint' }, 'Each student gets a 4-number code that never changes.'))), actions: [h('button', { class: 'btn', onclick: () => dlg.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: go }, 'Add')] });
    setTimeout(() => input.focus(), 50);
  }
  homePanel() {
    const teacher = CONFIG.TEACHER_NAME || '';
    const tc = new Map(this.master.map(m => [m.id, this.toCheckOf(m)])), total = [...tc.values()].reduce((n, a) => n + a.length, 0);
    const hour = new Date().getHours(), hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const needs = this.master.filter(m => tc.get(m.id).length || this.ideaUnread(m.id));
    const card = (m, i) => {
      const work = this.boardsOfStudent(m).length, chk = tc.get(m.id).length;
      return h('button', { class: 'profile ' + TILE5[i % 5], 'data-sid': m.id, title: `Open ${m.first_name}'s page`, onclick: () => { this.sel = 'stu:' + m.id; this.renderDashboard(); } },
        this.avatarEl(m, 88), h('b', { class: 'pf-name' }, m.first_name),
        h('span', { class: 'pf-badges' }, chk ? h('span', { class: 'pf-badge look' }, `${chk} to check`) : null, h('span', { class: 'pf-badge' }, work ? `${work} work` : 'no work yet')));
    };
    return h('section', { class: 'home' },
      h('div', { class: 'home-hello' }, h('h1', null, `${hello}${teacher ? ', Teacher ' + teacher : ''}!`),
        h('p', null, !this.master.length ? 'Add your students and they show up here as pictures.' : total ? `${total} piece${total === 1 ? '' : 's'} of work ${total === 1 ? 'is' : 'are'} waiting for you to check.` : needs.length ? 'Someone left you a note.' : 'Everyone is up to date.')),
      this.master.length ? h('div', { class: 'profile-grid' }, this.master.map(card),
        h('button', { class: 'profile add', onclick: () => this.addStudentsDialog(), 'aria-label': 'Add students' }, h('span', { class: 'pf-plus', 'aria-hidden': 'true' }, '+'), h('b', { class: 'pf-name' }, 'Add student')))
        : h('div', { class: 'profile-grid' }, h('button', { class: 'profile add', onclick: () => this.addStudentsDialog() }, h('span', { class: 'pf-plus', 'aria-hidden': 'true' }, '+'), h('b', { class: 'pf-name' }, 'Add my first students'))),
      this.classes.length ? h('div', { class: 'home-classes' }, h('h2', null, 'My classes'), h('div', { class: 'chip-row' }, this.classes.map((c, ci) => h('button', { class: 'chip c' + (ci % 5 + 1), onclick: () => { this.sel = c.id; this.renderDashboard(); } }, c.name, h('span', { class: 'n' }, this.students.filter(s => s.class_id === c.id).length))),
        h('button', { class: 'chip add', onclick: () => this.newClassDialog() }, '+ New class'))) : null,
      h('div', { class: 'home-more' }, h('button', { class: 'btn', onclick: () => { this.sel = 'all'; this.renderDashboard(); } }, 'See all boards'), h('button', { class: 'btn', onclick: () => { this.sel = 'apps'; this.renderDashboard(); } }, 'App shelf')));
  }

  studentsPanel() {
    const input = h('input', { class: 'input', placeholder: 'Nicknames, like: Mia, Ben, Nok', 'aria-label': 'Add student nicknames' });
    const add = async () => {
      const names = cleanNames(input.value), have = new Set(this.master.map(s => s.first_name.toLowerCase())), fresh = names.filter(n => !have.has(n.toLowerCase()));
      if (!names.length) { toast('Type nicknames, separated by commas.'); return; }
      if (!fresh.length) { toast('Those students are already on your list.'); return; }
      try { await this.ensureStudents(fresh); } catch (e) { return toast(friendlyError(e), 'bad'); }
      input.value = ''; toast(`${fresh.length} student${fresh.length === 1 ? '' : 's'} added, each with a code that never changes.`, 'ok'); await this.refresh();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    const classesOf = s => this.classes.filter(c => this.students.some(x => x.class_id === c.id && x.student_id === s.id)).map(c => c.name);
    const remove = async s => {
      const own = this.boards.filter(b => !b.class_id && this.members.get(b.id) && this.members.get(b.id).has(s.id));
      const ok = await confirmDialog({ title: `Remove ${s.first_name}?`, text: 'This removes the student from your list, from every class and from every board.' + (own.length ? ` Their own page has ${own.length} board${own.length === 1 ? '' : 's'} made only for ${s.first_name}. ${own.length === 1 ? 'It is' : 'They are'} deleted too, with everything ${s.first_name} wrote. This cannot be undone.` : ' Work they already did on class boards stays until you delete the board.'), confirmLabel: own.length ? 'Remove and delete their boards' : 'Remove', danger: true });
      if (!ok) return;
      try { for (const b of own) await deleteBoard(this.sb, b.id); } catch (e) { return toast(friendlyError(e), 'bad'); }
      const { error } = await this.sb.from('students').delete().eq('id', s.id);
      if (error) return toast(friendlyError(error), 'bad');
      await this.refresh();
    };
    return h('section', { class: 'sheet-panel' },
      h('header', null, h('h2', null, 'All my students')),
      h('p', { class: 'hint', style: { padding: '12px 18px 0' } }, 'Add each student once. Their code never changes. When you make a class or a board, just tick who is in it.'),
      this.master.length ? h('div', { class: 'roster-grid' }, this.master.map((s, i) => { const cl = classesOf(s); return h('div', { class: 'rs-card ' + TILE5[i % 5], 'data-sid': s.id },
        h('button', { class: 'nm nm-link', title: `Open ${s.first_name}'s page`, onclick: () => { this.sel = 'stu:' + s.id; this.renderDashboard(); } }, s.first_name),
        h('button', { class: 'code', title: 'Change code', 'aria-label': `${s.first_name}'s code ${s.code}. Change it`, onclick: () => this.editCode(s) }, s.code),
        h('button', { class: 'x', 'aria-label': `Remove ${s.first_name}`, onclick: () => remove(s) }, iconEl('close', 16)),
        h('span', { class: 'rs-in' }, cl.length ? 'In: ' + cl.join(', ') : 'Not in a class yet')); }))
        : h('p', { class: 'empty' }, h('b', null, 'No students yet. '), 'Type nicknames below. Each student gets a 4-number code that stays the same for every class.'),
      this.master.length ? h('div', { class: 'roster-acts' },
        h('button', { class: 'btn sm', onclick: async () => toast((await copyText(this.master.map(s => `${s.first_name}: ${s.code}`).join('\n'))) ? 'Names and codes copied.' : 'Could not copy.', 'ok') }, iconEl('copy', 16), 'Copy names and codes')) : null,
      h('div', { class: 'add-students' }, input, h('button', { class: 'btn', onclick: add }, 'Add names')));
  }

  // a note on a student's board that the teacher has not looked at yet
  ideaUnread(sid) { const m = this.ideaMeta.get(sid); return !!(m && m.n > 0 && (!m.teacher_seen_at || Date.parse(m.updated_at) > Date.parse(m.teacher_seen_at))); }
  syncDots() {
    document.querySelectorAll('[data-sid]').forEach(el => {
      const on = this.ideaUnread(el.dataset.sid), dot = el.querySelector('.unread-dot');
      if (on && !dot) el.prepend(h('span', { class: 'unread-dot', title: 'New writing on the board', 'aria-label': 'New writing on the board' }));
      if (!on && dot) dot.remove();
    });
  }
  async pollIdeas() {
    try {
      const { data } = await this.sb.from('idea_boards').select('student_id,n,updated_at,teacher_seen_at');
      if (data) { this.ideaMeta = new Map(data.map(r => [r.student_id, r])); this.syncDots(); }
    } catch (e) { /* next time */ }
  }

  // the boards a student sees: made just for them, or boards of their classes that they are part of
  boardsOfStudent(m) {
    const inClass = new Set(this.students.filter(x => x.student_id === m.id).map(x => x.class_id));
    return this.boards.filter(b => {
      const only = this.members.get(b.id);
      if (only && only.size) return only.has(m.id) && (!b.class_id || inClass.has(b.class_id));
      return !!b.class_id && inClass.has(b.class_id);
    });
  }

  // one student's own page: their link, and all their work
  studentPagePanels(m) {
    const link = studentUrl(m.page_code), teacher = CONFIG.TEACHER_NAME || 'Teacher';
    const copy = async (text, ok) => toast((await copyText(text)) ? ok : 'Could not copy.', 'ok');
    const mine = this.boardsOfStudent(m), ids = mine.filter(b => b.mode === 'assignment').map(b => b.id);
    const slots = new Map();
    const row = b => { const slot = h('div', { class: 'who-line' }); slots.set(b.id, slot); return this.boardRow(b, b.mode === 'assignment' ? slot : null); };
    const top = h('section', { class: 'sheet-panel' },
      h('header', null, h('button', { class: 'avatar-btn', title: 'Change picture', 'aria-label': `Change ${m.first_name}'s picture`, onclick: () => this.avatarDialog(m) }, this.avatarEl(m, 52)), h('h2', null, `${m.first_name}'s page`),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, h('button', { class: 'btn sm', onclick: () => this.editCode(m) }, `Code ${m.code}`))),
      h('div', { class: 'class-link' },
        h('p', null, 'Send this link ', h('b', null, 'once'), `. ${m.first_name} types the code and sees all their own work. New work you add here appears there by itself and moves, so it is easy to notice.`),
        h('div', { class: 'sc-link' }, link),
        h('div', { class: 'share-actions' },
          h('button', { class: 'btn primary', onclick: () => copy(studentPageMessage({ name: m.first_name, link, code: m.code, teacher }), `Message for ${m.first_name} copied.`) }, iconEl('copy', 18), `Copy message for ${m.first_name}`),
          h('button', { class: 'btn', onclick: () => copy(link, 'Link copied.') }, iconEl('link', 18), 'Copy link only'),
          h('a', { class: 'btn', href: link + '/t', target: '_blank', rel: 'noopener', title: 'Opens their page as they see it. No code needed.' }, `See ${m.first_name}'s page`))));
    const work = h('section', { class: 'sheet-panel' },
      h('header', null, h('h2', null, `Work for ${m.first_name}`), h('button', { class: 'btn primary', onclick: () => this.newBoardDialog({ forStudent: m }) }, iconEl('plus', 18), 'Add work')),
      mine.length ? mine.map(row) : h('div', { class: 'empty' }, h('b', null, 'No work yet. '), `Press Add work, then upload a worksheet or start with a blank page. ${m.first_name} sees it as NEW.`));
    if (ids.length) this.sb.from('participants').select('board_id,name,submitted_at,score,comment,checked_at').in('board_id', ids).then(({ data }) => {
      const mp = new Map((data || []).filter(p => p.name.toLowerCase() === m.first_name.toLowerCase()).map(p => [p.board_id, p]));
      ids.forEach(id => {
        const p = mp.get(id), slot = slots.get(id); if (!slot) return;
        let cls2 = 'new', txt = 'Not started';
        if (p) { if (p.submitted_at && (p.checked_at || p.score || p.comment)) { cls2 = 'checked'; txt = p.score ? `Score ${p.score}` : 'Checked'; } else if (p.submitted_at) { cls2 = 'sent'; txt = 'Sent. Waiting for you to check'; } else { cls2 = 'working'; txt = 'Working'; } }
        slot.append(h('button', { class: 'pg-chip ' + cls2, onclick: () => { location.hash = '#/board/' + id; } }, txt));
      });
    });
    const mineApps = this.apps.filter(a => (this.appLinks.get(a.id) || new Set()).has(m.id));
    const shelf = h('section', { class: 'sheet-panel' },
      h('header', null, h('h2', null, `Games and apps for ${m.first_name}`),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          h('button', { class: 'btn sm primary', onclick: () => giveAppsDialog({ sb: this.sb, student: m, apps: this.apps, have: new Set(mineApps.map(a => a.id)), onSaved: () => this.refresh() }) }, iconEl('plus', 18), 'Add from my shelf'),
          h('button', { class: 'btn sm', title: 'Put a brand new app on your shelf and on this page', onclick: () => this.addApp({ preselect: [m.id] }) }, 'New app'))),
      mineApps.length ? h('div', { class: 'app-grid' }, mineApps.map((a, i) => this.appTile(a, i, { onRemove: async () => {
        const { error } = await this.sb.from('student_apps').delete().eq('app_id', a.id).eq('student_id', m.id);
        if (error) return toast(friendlyError(error), 'bad'); await this.refresh();
      }, removeLabel: `Take ${a.title} off ${m.first_name}'s page` })))
        : h('div', { class: 'empty' }, h('b', null, 'No apps yet. '), `Press Add from my shelf and tick the apps ${m.first_name} should play. (Build your shelf first in App shelf on the left.)`));
    return [this.ideaPanel(m), top, work, shelf];
  }

  // the student's small board: what they wrote for the teacher, and the teacher's writing and message on top
  ideaPanel(m) {
    const host = h('div', { class: 'idea-teacher' }, h('p', { class: 'empty' }, 'Loading…'));
    const status = h('span', { class: 'idea-status' }, '');
    const section = h('section', { class: 'sheet-panel' }, h('header', null, h('h2', null, `Teacher and ${m.first_name}'s board`), status), host);
    let box = null, row = null, timer = null, dirty = false, lastSeen = null;
    const saveInk = async list => {
      status.textContent = 'Saving…';
      const { error } = await this.sb.from('idea_boards').upsert({ student_id: m.id, tstrokes: list, teacher_updated_at: new Date().toISOString() }, { onConflict: 'student_id' });
      status.textContent = error ? 'Not saved: ' + friendlyError(error) : 'Saved';
    };
    const markSeen = async () => {
      const now = new Date().toISOString();
      const { error } = await this.sb.from('idea_boards').update({ teacher_seen_at: now }).eq('student_id', m.id);
      if (!error) { const meta = this.ideaMeta.get(m.id); if (meta) meta.teacher_seen_at = now; this.syncDots(); }
    };
    const build = r => {
      row = r || { strokes: [], tstrokes: [], reply: null, n: 0 };
      box = new IdeaBoard({ strokes: row.tstrokes, other: row.strokes, ink: TEACHER_INK, otherInk: STUDENT_INK, label: 'Teacher and student board',
        onChange: list => { status.textContent = 'Writing…'; clearTimeout(timer); timer = setTimeout(() => saveInk(list), 900); } });
      const msg = h('input', { class: 'input', maxlength: '300', value: row.reply || '', placeholder: `A short message for ${m.first_name}`, 'aria-label': `Message for ${m.first_name}` });
      const saveMsg = async () => {
        const v = msg.value.trim() || null; if (v === (row.reply || null)) return;
        status.textContent = 'Saving…';
        const { error } = await this.sb.from('idea_boards').upsert({ student_id: m.id, reply: v, teacher_updated_at: new Date().toISOString() }, { onConflict: 'student_id' });
        if (!error) row.reply = v; status.textContent = error ? 'Not saved: ' + friendlyError(error) : 'Saved';
      };
      msg.addEventListener('change', saveMsg); msg.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveMsg(); } });
      const wipe = h('button', { class: 'btn sm danger', onclick: async () => {
        const ok = await confirmDialog({ title: `Clear ${m.first_name}'s writing?`, text: `This wipes what ${m.first_name} wrote on the board. Your purple writing and message stay.`, confirmLabel: 'Clear', danger: true });
        if (!ok) return;
        const { error } = await this.sb.from('idea_boards').update({ strokes: [], n: 0, updated_at: new Date().toISOString(), teacher_seen_at: new Date().toISOString() }).eq('student_id', m.id);
        if (error) return toast(friendlyError(error), 'bad');
        row.strokes = []; box.setOther([]); const meta = this.ideaMeta.get(m.id); if (meta) { meta.n = 0; } this.syncDots();
      } }, iconEl('trash', 16), `Clear ${m.first_name}'s writing`);
      host.replaceChildren(
        h('p', { class: 'hint', style: { padding: '10px 18px 0' } }, `${m.first_name} writes here on their page. You see it live, and you can write over it in purple and leave a short message.`),
        h('div', { class: 'idea-teacher-board' }, box.el),
        h('div', { class: 'add-students' }, msg, h('button', { class: 'btn', onclick: saveMsg }, 'Save message'), wipe));
      if (this.ideaUnread(m.id)) markSeen();
    };
    this.sb.from('idea_boards').select('*').eq('student_id', m.id).maybeSingle().then(({ data, error }) => {
      if (error) { host.replaceChildren(h('p', { class: 'empty' }, friendlyError(error))); return; }
      lastSeen = data ? data.updated_at : null; build(data);
      this.ideaPoll = setInterval(async () => {   // what the student writes shows up here by itself
        const r = await this.sb.from('idea_boards').select('strokes,updated_at').eq('student_id', m.id).maybeSingle();
        if (r.data && r.data.updated_at !== lastSeen) { lastSeen = r.data.updated_at; row.strokes = r.data.strokes; box.setOther(r.data.strokes); this.ideaMeta.set(m.id, { ...(this.ideaMeta.get(m.id) || {}), student_id: m.id, n: r.data.strokes.length, updated_at: r.data.updated_at }); markSeen(); }
      }, 8000);
    });
    return section;
  }

  addApp(opts) { appDialog({ sb: this.sb, master: this.master, ...opts, onSaved: () => this.refresh() }); }

  appTile(a, i, { onRemove, removeLabel }) {
    return h('div', { class: 'app-tile ' + TILE5[i % 5] },
      appThumb(a),
      h('b', { class: 'at' }, a.title),
      a.note ? h('span', { class: 'an' }, a.note) : null,
      h('span', { class: 'au' }, a.url.replace(/^https?:\/\//i, '')),
      h('div', { class: 'aa' },
        h('button', { class: 'btn sm primary', onclick: () => previewDialog(a) }, 'Preview'),
        h('a', { class: 'btn sm', href: a.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open'),
        h('button', { class: 'btn sm', onclick: () => this.addApp({ app: a, have: this.appLinks.get(a.id) || new Set() }) }, 'Change'),
        h('button', { class: 'x', 'aria-label': removeLabel, title: removeLabel, onclick: onRemove }, iconEl('close', 16))));
  }

  // the shelf: every app and who has it
  appsPanel() {
    const names = id => [...(this.appLinks.get(id) || [])].map(sid => (this.master.find(x => x.id === sid) || {}).first_name).filter(Boolean).sort((a, b) => a.localeCompare(b));
    const remove = async a => {
      const ok = await confirmDialog({ title: `Delete "${a.title}"?`, text: 'This takes the app off the shelf and off every student page. The app itself is not touched, only the link.', confirmLabel: 'Delete', danger: true });
      if (!ok) return;
      const { error } = await this.sb.from('apps').delete().eq('id', a.id);
      if (error) return toast(friendlyError(error), 'bad'); await this.refresh();
    };
    return h('section', { class: 'sheet-panel' },
      h('header', null, h('h2', null, 'App shelf'), h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, h('button', { class: 'btn', onclick: () => importLibraryDialog({ sb: this.sb, existing: this.apps, onSaved: () => this.refresh() }) }, 'Bring from my library'), h('button', { class: 'btn primary', onclick: () => this.addApp({}) }, iconEl('plus', 18), 'Add app to shelf'))),
      h('p', { class: 'hint', style: { padding: '12px 18px 0' } }, 'Step 1: add each of your web apps here once. Step 2: press "Give to students" on an app, or open a student and press "Add from my shelf". It shows on their page as a tile they tap to play.'),
      this.apps.length ? h('div', { class: 'app-grid' }, this.apps.map((a, i) => { const who = names(a.id);
        return h('div', { class: 'app-tile ' + TILE5[i % 5] },
          appThumb(a),
          h('b', { class: 'at' }, a.title), a.note ? h('span', { class: 'an' }, a.note) : null,
          h('span', { class: 'au' }, a.url.replace(/^https?:\/\//i, '')),
          h('span', { class: 'aw' }, who.length ? 'For: ' + who.join(', ') : 'Nobody has this yet'),
          h('div', { class: 'aa' },
            h('button', { class: 'btn sm primary', onclick: () => previewDialog(a) }, 'Preview'),
        h('a', { class: 'btn sm', href: a.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open'),
            h('button', { class: 'btn sm primary', onclick: () => giveToStudentsDialog({ master: this.master, sb: this.sb, app: a, have: this.appLinks.get(a.id) || new Set(), onSaved: () => this.refresh() }) }, 'Give to students'),
            h('button', { class: 'btn sm', onclick: () => this.addApp({ app: a, have: this.appLinks.get(a.id) || new Set() }) }, 'Change'),
            h('button', { class: 'x', 'aria-label': `Delete ${a.title}`, title: 'Delete', onclick: () => remove(a) }, iconEl('trash', 16)))); }))
        : h('div', { class: 'empty' }, h('b', null, 'The shelf is empty. '), 'Press Add app, type a name and paste the link of a web app you made.'));
  }

  // the textbooks: each book is added once; a lesson opens it for a class
  booksPanel() {
    const lessonsOf = bk => this.boards.filter(b => b.book_id === bk.id);
    return h('section', { class: 'sheet-panel' },
      h('header', null, h('h2', null, 'Textbooks'), h('button', { class: 'btn primary', onclick: () => bookDialog({ sb: this.sb, onSaved: () => this.refresh() }) }, iconEl('plus', 18), 'Add a textbook')),
      h('p', { class: 'hint', style: { padding: '12px 18px 0' } }, 'Add each textbook (a PDF) here once. Press "New lesson" to open it for a class: students see the book on their page and you write on its pages. The same file is used for every lesson, and each lesson keeps what you wrote.'),
      this.books.length ? h('div', { class: 'book-grid' }, this.books.map(bk => { const ls = lessonsOf(bk);
        return h('div', { class: 'book-card' },
          h('div', { class: 'bk-cover' }, bk.cover ? h('img', { src: bk.cover, alt: '' }) : h('span', { class: 'bk-ph' }, bk.title.charAt(0).toUpperCase())),
          h('div', { class: 'bk-info' },
            h('b', { class: 'bk-t' }, bk.title),
            h('span', { class: 'bk-m' }, `${bk.pages} page${bk.pages === 1 ? '' : 's'}${bk.subject ? ' · ' + bk.subject : ''}`),
            h('div', { class: 'bk-acts' },
              h('button', { class: 'btn sm primary', onclick: () => this.newBoardDialog({ book: bk }) }, iconEl('plus', 18), 'New lesson'),
              h('button', { class: 'btn sm', onclick: () => bookDialog({ sb: this.sb, book: bk, onSaved: () => this.refresh() }) }, 'Rename'),
              h('button', { class: 'btn sm danger', 'aria-label': `Delete ${bk.title}`, onclick: () => deleteBookDialog({ sb: this.sb, book: bk, lessons: ls, onDone: () => this.refresh() }) }, iconEl('trash', 16))),
            ls.length ? h('div', { class: 'bk-lessons' }, h('span', { class: 'bk-lh' }, `Lessons (${ls.length})`), ls.slice(0, 6).map(b => h('button', { class: 'chip', title: 'Open this lesson', onclick: () => { location.hash = '#/board/' + b.id; } }, b.title)), ls.length > 6 ? h('span', { class: 'hint' }, `and ${ls.length - 6} more in All boards`) : null) : h('span', { class: 'hint' }, 'No lesson yet.')));
      })) : h('div', { class: 'empty' }, h('b', null, 'No textbook yet. '), 'Press Add a textbook and choose the PDF file of your book.'));
  }

  // the students in one class
  classPanel(cls) {
    const mine = this.students.filter(s => s.class_id === cls.id);
    const input = h('input', { class: 'input', placeholder: 'New nicknames, like: Mia, Ben, Nok', 'aria-label': 'Add new student nicknames' });
    const add = async () => {
      const names = cleanNames(input.value);
      if (!names.length) { toast('Type nicknames, separated by commas.'); return; }
      try { const rows = await this.ensureStudents(names); const n = await this.addToClass(cls, rows.map(r => r.id)); input.value = ''; toast(n ? `${n} student${n === 1 ? '' : 's'} added to ${cls.name}.` : 'They are already in this class.', 'ok'); await this.refresh(); }
      catch (e) { toast(friendlyError(e), 'bad'); }
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    const removeFromClass = async s => {
      const ok = await confirmDialog({ title: `Take ${s.first_name} out of ${cls.name}?`, text: 'They stay on your list of students with the same code. They no longer see the boards of this class. Work they already did stays until you delete the board.', confirmLabel: 'Take out', danger: true });
      if (!ok) return;
      const ids = this.boards.filter(b => b.class_id === cls.id).map(b => b.id);
      if (ids.length && s.student_id) await this.sb.from('board_students').delete().eq('student_id', s.student_id).in('board_id', ids);
      const { error } = await this.sb.from('class_students').delete().eq('id', s.id);
      if (error) return toast(friendlyError(error), 'bad');
      await this.refresh();
    };
    const pick = () => {
      const inClass = new Set(mine.map(s => s.student_id));
      const cand = this.master.filter(s => !inClass.has(s.id));
      const list = checklist(cand, [], { empty: this.master.length ? 'Everyone on your list is already in this class.' : 'Your list is empty. Type new names below.' });
      const names = h('input', { class: 'input', placeholder: 'Or type new nicknames', 'aria-label': 'New nicknames' });
      const err = h('p', { class: 'error', role: 'alert' });
      const go = async () => {
        err.textContent = '';
        try {
          const fresh = cleanNames(names.value), rows = fresh.length ? await this.ensureStudents(fresh) : [];
          const n = await this.addToClass(cls, [...list.ids(), ...rows.map(r => r.id)]);
          if (!n) { err.textContent = 'Tick at least one student, or type a new name.'; return; }
          m.close(); toast(`${n} student${n === 1 ? '' : 's'} added to ${cls.name}.`, 'ok'); await this.refresh();
        } catch (e) { err.textContent = friendlyError(e); }
      };
      const m = modal({ title: `Add students to ${cls.name}`, body: h('div', null, h('p', { class: 'hint', style: { marginBottom: '10px' } }, 'Tick students from your list. Their codes stay the same.'), list.el, h('div', { class: 'field', style: { marginTop: '14px' } }, h('label', null, 'New student'), names), err),
        actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: go }, 'Add to class')] });
    };
    return h('section', { class: 'sheet-panel' },
      h('header', null, h('h2', null, `Step 1: students in ${cls.name}`),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          h('button', { class: 'btn sm primary', onclick: pick }, iconEl('plus', 18), 'Add students from my list'),
          h('button', { class: 'btn sm', onclick: () => this.renameClass(cls) }, 'Rename class'),
          h('button', { class: 'btn sm danger', onclick: () => this.deleteClassDialog(cls) }, iconEl('trash', 18), 'Delete class'))),
      mine.length ? h('div', { class: 'roster-grid' }, mine.map((s, i) => { const ms = this.master.find(x => x.id === s.student_id); return h('div', { class: 'rs-card ' + TILE5[i % 5] },
        h('b', { class: 'nm' }, s.first_name),
        ms ? h('button', { class: 'code', title: 'Change code', 'aria-label': `${s.first_name}'s code ${s.code}. Change it`, onclick: () => this.editCode(ms) }, s.code) : h('span', { class: 'code' }, s.code || '-'),
        h('button', { class: 'x', 'aria-label': `Take ${s.first_name} out of this class`, onclick: () => removeFromClass(s) }, iconEl('close', 16))); }))
        : h('p', { class: 'empty' }, h('b', null, 'No students in this class yet. '), 'Press "Add students from my list" and tick who learns here. Each student keeps the same code in every class.'),
      mine.length ? h('div', { class: 'roster-acts' },
        h('button', { class: 'btn sm', onclick: async () => toast((await copyText(mine.map(s => `${s.first_name}: ${s.code || '-'}`).join('\n'))) ? 'Names and codes copied.' : 'Could not copy.', 'ok') }, iconEl('copy', 16), 'Copy names and codes')) : null,
      h('div', { class: 'add-students' }, input, h('button', { class: 'btn', onclick: add }, 'Add new names')));
  }

  // "For Mia, Ben, Nok" or "Whole class" under a board's title
  whoLine(b) {
    if (!b.class_id) {
      const raw = this.members.get(b.id), names = [...(raw || [])].map(id => (this.master.find(s => s.id === id) || {}).first_name).filter(Boolean);
      return names.length ? h('div', { class: 'who-line' }, h('span', { class: 'tag who' }, 'For ' + names.join(', '))) : null;
    }
    const inClass = new Set(this.students.filter(s => s.class_id === b.class_id).map(s => s.student_id));
    const total = inClass.size, raw = this.members.get(b.id);
    const ids = raw ? new Set([...raw].filter(id => inClass.has(id))) : null;
    if (raw && raw.size && !ids.size) return h('div', { class: 'who-line' }, h('span', { class: 'tag who' }, 'Nobody'), h('span', null, 'Press Students to choose who this board is for'));
    if (!ids || !ids.size) return h('div', { class: 'who-line' }, h('span', { class: 'tag who' }, 'Whole class'), h('span', null, total ? `${total} student${total === 1 ? '' : 's'}` : 'No students in the class yet'));
    const names = [...ids].map(id => (this.master.find(s => s.id === id) || {}).first_name).filter(Boolean).sort((a, c) => a.localeCompare(c));
    return h('div', { class: 'who-line' }, h('span', { class: 'tag who' }, `For ${names.length} of ${total}`), h('span', { title: names.join(', ') }, names.slice(0, 5).join(', ') + (names.length > 5 ? ` +${names.length - 5}` : '')));
  }

  classLinkPanel(cls) {
    const link = classUrl(cls.code), teacher = CONFIG.TEACHER_NAME || 'Teacher';
    const copy = async (text, ok) => toast((await copyText(text)) ? ok : 'Could not copy.', 'ok');
    const mine = this.students.filter(s => s.class_id === cls.id && s.code);
    return h('section', { class: 'sheet-panel' },
      h('header', null, h('h2', null, 'Class page for your students')),
      h('div', { class: 'class-link' },
        h('p', null, 'Send this link ', h('b', null, 'once'), '. Students tap their name, type their code, and see all their boards. New boards appear there by themselves, so nobody gets confused.'),
        h('div', { class: 'sc-link' }, link),
        h('div', { class: 'share-actions' },
          h('button', { class: 'btn primary', onclick: () => copy(classShareMessage({ name: cls.name, link, teacher }), 'Message copied. Paste it into LINE, Zoom or Meet.') }, iconEl('copy', 18), 'Copy message for the class'),
          h('button', { class: 'btn', onclick: () => copy(link, 'Link copied.') }, iconEl('link', 18), 'Copy link only')),
        mine.length ? h('details', { class: 'per-student' }, h('summary', null, 'Messages for each student (with their code)'),
          h('div', { class: 'code-list' }, mine.map((s, i) => h('div', { class: 'code-row c' + (i % 5 + 1) }, h('span', { class: 'nm' }, s.first_name), h('b', { class: 'cd' }, s.code),
            h('button', { class: 'btn sm', onclick: () => copy(classShareMessage({ name: cls.name, link, teacher, student: s.first_name, code: s.code }), `Message for ${s.first_name} copied.`) }, iconEl('copy', 16), 'Copy'))))) : null));
  }

  // who has started / sent which assignment of this class
  progressPanel(cls) {
    const boards = this.boards.filter(b => b.class_id === cls.id && b.mode === 'assignment').slice(0, 12).reverse();
    const mine = this.students.filter(s => s.class_id === cls.id);
    if (!boards.length || !mine.length) return null;
    const host = h('div', { class: 'progress-wrap' }, h('p', { class: 'empty' }, 'Loading…'));
    const panel = h('section', { class: 'sheet-panel' }, h('header', null, h('h2', null, 'Who has done what')), host);
    this.sb.from('participants').select('board_id,name,submitted_at,score,comment,checked_at').in('board_id', boards.map(b => b.id)).then(({ data, error }) => {
      if (error) { host.replaceChildren(h('p', { class: 'empty' }, friendlyError(error))); return; }
      const key = (b, n) => b + '|' + n.toLowerCase(), by = new Map((data || []).map(p => [key(p.board_id, p.name), p]));
      const cell = (b, s) => {
        const only = this.members.get(b.id);
        if (only && only.size && !only.has(s.student_id)) return h('td', null, h('span', { class: 'pg-na', title: `${s.first_name} is not in this board` }, '–'));
        const p = by.get(key(b.id, s.first_name));
        let cls2 = 'new', txt = 'Not started';
        if (p) { if (p.submitted_at && (p.checked_at || p.score || p.comment)) { cls2 = 'checked'; txt = p.score ? `Score ${p.score}` : 'Checked'; } else if (p.submitted_at) { cls2 = 'sent'; txt = 'Sent'; } else { cls2 = 'working'; txt = 'Working'; } }
        return h('td', null, h('button', { class: 'pg-chip ' + cls2, title: `${s.first_name}: ${b.title}`, onclick: () => { location.hash = '#/board/' + b.id; } }, txt));
      };
      host.replaceChildren(h('div', { class: 'tbl-scroll' }, h('table', { class: 'prog' },
        h('thead', null, h('tr', null, h('th', null, 'Student'), boards.map(b => h('th', { title: b.title }, h('button', { class: 'quiet-link', onclick: () => { location.hash = '#/board/' + b.id; } }, b.title))))),
        h('tbody', null, mine.map(s => h('tr', null, h('th', { scope: 'row' }, s.first_name), boards.map(b => cell(b, s))))))));
    });
    return panel;
  }

  newClassDialog() {
    const name = h('input', { class: 'input', id: 'cn', placeholder: 'Example: Grade 4 Math, Tuesday', maxlength: '80' });
    const err = h('p', { class: 'error', role: 'alert' });
    const list = checklist(this.master, [], { empty: 'Your list of students is empty. Type new names below.' });
    const names = h('input', { class: 'input', id: 'cnn', placeholder: 'Or type new nicknames, like: Mia, Ben', 'aria-label': 'New nicknames' });
    const save = async () => {
      if (!name.value.trim()) { err.textContent = 'Give the class a name.'; name.focus(); return; }
      go.disabled = true;
      let data = null, error = null;
      for (let i = 0; i < 6 && !data; i++) { const r = await this.sb.from('classes').insert({ name: name.value.trim(), code: makeCode(6) }).select().single(); if (!r.error) data = r.data; else if (r.error.code !== '23505') { error = r.error; break; } }
      if (!data && !error) error = new Error('Could not make a class code. Try again.');
      if (error) { err.textContent = friendlyError(error); go.disabled = false; return; }
      try {
        const fresh = cleanNames(names.value), rows = fresh.length ? await this.ensureStudents(fresh) : [];
        this.students = this.students.filter(s => s.class_id !== data.id);
        await this.addToClass(data, [...list.ids(), ...rows.map(r => r.id)]);
      } catch (e) { toast(friendlyError(e), 'bad'); }
      m.close(); this.sel = data.id; await this.loadAll(); this.renderDashboard();
    };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    const go = h('button', { class: 'btn primary', onclick: save }, 'Create class');
    const m = modal({ title: 'New class', body: h('div', null, h('div', { class: 'field' }, h('label', { for: 'cn' }, 'Class name'), name),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Who is in this class?'), h('span', { class: 'hint' }, 'Tick students from your list. Their codes stay the same.'), list.el), h('div', { class: 'field' }, h('label', { for: 'cnn' }, 'New student'), names), err),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), go], wide: true });
  }

  renameClass(cls) {
    const name = h('input', { class: 'input', id: 'rn', value: cls.name, maxlength: '80' });
    const save = async () => {
      if (!name.value.trim()) return;
      const { error } = await this.sb.from('classes').update({ name: name.value.trim() }).eq('id', cls.id);
      if (error) return toast(friendlyError(error), 'bad');
      m.close(); await this.loadAll(); this.renderDashboard();
    };
    name.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    const m = modal({ title: 'Rename class', body: h('div', { class: 'field' }, h('label', { for: 'rn' }, 'Class name'), name), actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save')] });
  }

  async deleteClassDialog(cls) {
    const n = this.boards.filter(b => b.class_id === cls.id).length;
    const ok = await confirmDialog({ title: `Delete class "${cls.name}"?`, text: `This deletes the class, its student list, ${n} board${n === 1 ? '' : 's'}, all uploaded files and everything students wrote. This cannot be undone.`, confirmLabel: 'Delete class and everything in it', danger: true });
    if (!ok) return;
    try { await deleteClass(this.sb, cls.id); this.sel = 'all'; await this.loadAll(); this.renderDashboard(); toast('Class deleted.', 'ok'); } catch (e) { toast(friendlyError(e), 'bad'); }
  }

  async deleteBoardDialog(b) {
    const ok = await confirmDialog({ title: `Delete "${b.title}"?`, text: 'This deletes the board, its pages, the uploaded files and everything students wrote. This cannot be undone.', confirmLabel: 'Delete board', danger: true });
    if (!ok) return;
    try { await deleteBoard(this.sb, b.id); await this.loadAll(); this.renderDashboard(); toast('Board deleted.', 'ok'); } catch (e) { toast(friendlyError(e), 'bad'); }
  }

  newBoardDialog({ forStudent = null, book = null } = {}) {
    const title = h('input', { class: 'input', id: 'bt', placeholder: 'Example: Fractions worksheet 4', maxlength: '120' });
    const noClass = !forStudent && !this.classes.length && this.master.length > 0;      // no class made: the board is for the students ticked below
    if (!forStudent && !this.classes.length && !noClass) {
      const m0 = modal({ title: 'Make a class first', body: h('p', null, 'Boards belong to a class so that every student finds their own boards on one page. Make a class and add your students first, then add boards.'), actions: [h('button', { class: 'btn', onclick: () => m0.close() }, 'Close'), h('button', { class: 'btn primary', onclick: () => { m0.close(); this.newClassDialog(); } }, 'Make a class')] });
      return;
    }
    const clsSel = forStudent || noClass ? { value: '' } : h('select', { class: 'select', id: 'bc' }, this.classes.map(c => h('option', { value: c.id, selected: c.id === (this.sel !== 'all' ? this.sel : this.classes[0].id) }, c.name)));
    const form = sourceForm({ defaultSource: book ? 'book' : 'pdf', books: this.books || [], book, onBook: bk => { if (!title.value.trim() || title.dataset.auto === '1') { title.value = bk.title; title.dataset.auto = '1'; } } });
    title.addEventListener('input', () => { title.dataset.auto = ''; });
    // who is this board for: the students of the chosen class, all ticked to begin with
    const whoBox = h('div', { class: 'field' });
    let who = null;
    const drawWho = () => {
      const mem = noClass ? this.master.map(s => ({ id: s.id, first_name: s.first_name, code: s.code })) : this.students.filter(s => s.class_id === clsSel.value && s.student_id).map(s => ({ id: s.student_id, first_name: s.first_name, code: s.code }));
      who = checklist(mem, noClass ? [] : mem.map(x => x.id), { empty: 'This class has no students yet. Add students to the class first (the board will be open to everyone who joins later).' });
      whoBox.replaceChildren(h('span', { class: 'label' }, 'Who is this board for?'), h('span', { class: 'hint' }, noClass ? 'Tick the students for this board. Only the ticked students see it.' : 'Untick students who do not learn this topic. Only the ticked students see it.'), who.el);
    };
    if (!forStudent) { if (!noClass) clsSel.addEventListener('change', drawWho); drawWho(); }
    let mode = 'live';
    const startIn = h('input', { class: 'input', id: 'bs', type: 'datetime-local' }), dueIn = h('input', { class: 'input', id: 'bd', type: 'datetime-local' });
    const startField = h('div', { class: 'field' }, h('label', { for: 'bs' }, 'Students can see it from (optional)'), startIn, h('span', { class: 'hint' }, 'Leave empty to show it now. Until that time students do not see it at all. You always see it.'));
    const dates = h('div', { hidden: true }, h('div', { class: 'field' }, h('label', { for: 'bd' }, 'Due at (optional)'), dueIn, h('span', { class: 'hint' }, 'After the due time students can still look but cannot change their work.')));
    const lf = linkFields({ apps: this.apps || [], onPick: a => { if (a.title && !title.value.trim()) title.value = a.title; } }), linkBox = h('div', { hidden: true }, lf.el);
    const modeHint = h('span', { class: 'hint' });
    const modeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Type of board' });
    const drawMode = () => {
      modeSeg.replaceChildren(...[['live', 'Live class'], ['assignment', 'Assignment'], ['link', 'Web link']].map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(mode === k), onclick: () => { mode = k; drawMode(); } }, label)));
      dates.hidden = mode === 'live'; form.el.hidden = mode === 'link'; linkBox.hidden = mode !== 'link';
      modeHint.textContent = mode === 'live' ? 'Everyone writes on the same page at the same time.' : mode === 'assignment' ? 'Every student gets a private copy. You check it, write feedback and give a score.' : 'Students open a web app or web page from your link and read your message. Nothing is written on a board.';
    };
    drawMode();
    const bar = h('div', { class: 'progress', hidden: true }, h('div'));
    const msg = h('p', { class: 'hint', style: { marginTop: '8px' } });
    const err = h('p', { class: 'error', role: 'alert' });
    const go = h('button', { class: 'btn primary' }, 'Create board');
    const m = modal({
      title: forStudent ? `New work for ${forStudent.first_name}` : 'New board',
      body: h('div', null,
        h('div', { class: 'field' }, h('label', { for: 'bt' }, forStudent ? 'Name of the work' : 'Board name'), title),
        forStudent ? h('p', { class: 'hint', style: { marginBottom: '10px' } }, `Only ${forStudent.first_name} sees this. It appears on their page as NEW.`) : [noClass ? null : h('div', { class: 'field' }, h('label', { for: 'bc' }, 'Class'), clsSel), whoBox],
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Type'), modeSeg, modeHint), startField, dates,
        form.el, linkBox, bar, msg, err),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), go],
    });
    go.addEventListener('click', async () => {
      err.textContent = '';
      if (!title.value.trim()) { err.textContent = 'Give the board a name.'; title.focus(); return; }
      const tot = forStudent ? 0 : noClass ? this.master.length : this.students.filter(s => s.class_id === clsSel.value && s.student_id).length;
      if (tot && !who.size()) { err.textContent = 'Tick at least one student for this board.'; return; }
      go.disabled = true; bar.hidden = false;
      try {
        const s0 = startIn.value ? new Date(startIn.value).toISOString() : null, d0 = dueIn.value ? new Date(dueIn.value).toISOString() : null;
        if (s0 && new Date(s0) <= new Date()) throw new Error('The start time has already passed. Leave it empty to show the board now, or choose a time in the future.');
        if (mode !== 'live' && s0 && d0 && new Date(d0) <= new Date(s0)) throw new Error('The due time must be after the start time.');
        const link = mode === 'link' ? lf.values() : null;
        const b = await createBoard(this.sb, { title: title.value.trim(), classId: forStudent ? null : clsSel.value, spec: link ? null : form.spec(), mode: link ? 'live' : mode, startsAt: s0, dueAt: mode !== 'live' ? d0 : null, link }, (t, f) => { msg.textContent = t; bar.firstChild.style.width = Math.round(f * 100) + '%'; });
        if (forStudent) {
          const { error } = await this.sb.from('board_students').insert({ board_id: b.id, student_id: forStudent.id });
          if (error) { await deleteBoard(this.sb, b.id).catch(() => {}); throw error; }
        }
        if (tot && (noClass || who.size() < tot)) {
          const { error } = await this.sb.from('board_students').insert(who.ids().map(id => ({ board_id: b.id, student_id: id })));
          if (error) toast('The board was made, but the student list was not saved. Press Students on the board to choose again.', 'bad');
        }
        m.close(); if (link) { toast('Web link added to the students\' shelf.', 'ok'); this.refresh(); } else location.hash = '#/board/' + b.id;
      } catch (e) { console.error(e); err.textContent = friendlyError(e); go.disabled = false; bar.hidden = true; }
    });
  }
}
