// The board screen: page view, drawing tools, live sync, follow-me, lock, laser, panels.
import { h, uuid, clamp, debounce, throttle, toast, modal, confirmDialog, copyText, asset, joinUrl, BASE } from './util.js';
import { pencil, TwoFingerTap } from './pencil.js';
import { pictureFromFile } from './picture.js';
import { icon, iconEl } from './icons.js';
import { drawObject, drawObjects, drawPatternBase, hit, bounds, simplify, layoutText, strokeInc, strokeTip,
  PEN_COLORS, HL_COLORS, PEN_SIZES, HL_SIZES, TEXT_SIZES, FONT, TEXT_LH, STAMPS, STAMP_SIZES, STAMP_COLORS, STUDENT_ASSIGN_COLORS, onImagesReady, isRedish, isHex, UNDER, DECOR, HLAYER } from './render.js';
import { STICKERS, STICKER_GROUPS, TAPES, drawSticker, drawTape } from './stickers.js';
import { renderPdfPage, getImage, pdfPageMm } from './pdf.js';
import { Instruments } from './instruments.js';
import { TimerController } from './timer.js';
import { PageRenderer } from './thumbs.js';
import { exportDialog, exportPagesDialog } from './export.js';
import { shareDialog } from './share.js';
import { CONFIG } from '../config.js';
import { friendlyError } from './db.js';
import { Room } from './room.js';
import { openAddPages, addPagesToBoard, renameBoardDialog, PAGE_H } from './pages.js';

const TOOLS = [
  ['move', 'Move', 'move'], ['select', 'Select and move things', 'select'], ['pen', 'Pen', 'pen'], ['marker', 'Marker (thick pen)', 'marker'], ['highlighter', 'Highlight', 'highlighter'], ['text', 'Text', 'text'],
  ['line', 'Line', 'line'], ['arrow', 'Arrow', 'arrow'], ['rect', 'Box', 'rect'], ['ellipse', 'Circle', 'ellipse'],
  ['image', 'Picture', 'image'], ['sticker', 'Stickers', 'sticker'], ['tape', 'Washi tape', 'tape'], ['stamp', 'Stamp', 'check'], ['eraser', 'Eraser', 'eraser'], ['laser', 'Pointer', 'laser'],
];
const fmtWhen = iso => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const MARKER_SIZES = [15, 24, 36];       // a marker is a pen with a wide tip (kept as a pen line, so every copy of the board can show it)
const ROOM_COLORS = [...PEN_COLORS, ['Orange', '#E8730C'], ['Purple', '#7A3FA0'], ['Pink', '#E0468B'], ['Sky blue', '#1E9BD7']];
const STRIP = ['pen', 'highlighter', 'eraser', 'select'];       // live boards: the tools that are always on the small toolbar; the rest is under More
const SHAPES = new Set(['line', 'arrow', 'rect', 'ellipse']);
const STICKER_SIZES = [90, 150, 230], TAPE_W = [30, 44, 64];   // in page units (a page is 1000 wide)
const stickerThumb = k => { const c = document.createElement('canvas'); c.width = c.height = 96; c.style.width = c.style.height = '46px'; drawSticker(c.getContext('2d'), k, 10, 10, 76, 76); return c; };
const tapeThumb = k => { const c = document.createElement('canvas'); c.width = 144; c.height = 56; c.style.width = '72px'; c.style.height = '28px'; const g = c.getContext('2d'); g.scale(2, 2); drawTape(g, { k, x0: 6, y0: 14, x1: 66, y1: 14, w: 20 }); return c; };
const ERASER_PX = [8, 14, 26];   // eraser radius on the screen (thin, medium, thick)
// distance from a point to a straight piece a-b
function distPtSeg(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / l2)) : 0;
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}
// colours a person chose with the colour picker, kept on this device
const loadRecent = () => { try { const a = JSON.parse(localStorage.getItem('bem-custom-colors') || '[]'); return Array.isArray(a) ? a.filter(isHex).slice(0, 8) : []; } catch (e) { return []; } };
const saveRecent = a => { try { localStorage.setItem('bem-custom-colors', JSON.stringify(a)); } catch (e) { /* fine */ } };
const OVER_TURN = 90;       // pixels pushed past the end of a page that turn it
const MIN_S = 0.12, MAX_S = 8;

// move or resize the numbers inside an object: fn(x, y) gives the new place of a point, k is the scale (1 when only moving)
function mapData(type, d, fn, k) {
  const n = { ...d };
  if (type === 'pen' || type === 'highlighter') {
    const st = d.pr ? 3 : 2, p = d.p.slice(); for (let i = 0; i < p.length; i += st) { const q = fn(p[i], p[i + 1]); p[i] = Math.round(q[0] * 20) / 20; p[i + 1] = Math.round(q[1] * 20) / 20; }
    n.p = p; if (k !== 1) n.s = Math.max(1, Math.min(60, d.s * k));
  } else if (type === 'image' || type === 'sticker') {
    const q = fn(d.x, d.y); n.x = Math.round(q[0] * 10) / 10; n.y = Math.round(q[1] * 10) / 10; if (k !== 1) { n.w = Math.max(20, d.w * k); n.h = Math.max(20, d.h * k); }
  } else if (type === 'text') {
    const q = fn(d.x, d.y); n.x = Math.round(q[0] * 10) / 10; n.y = Math.round(q[1] * 10) / 10; if (k !== 1) { n.fs = Math.max(10, Math.min(300, d.fs * k)); n.w = Math.max(40, d.w * k); }
  } else if (type === 'stamp') {
    const q = fn(d.x, d.y); n.x = Math.round(q[0]); n.y = Math.round(q[1]); if (k !== 1) n.s = Math.max(20, d.s * k);
  } else {                       // line, arrow, box, circle, washi tape
    const a = fn(d.x0, d.y0), b = fn(d.x1, d.y1); n.x0 = Math.round(a[0] * 10) / 10; n.y0 = Math.round(a[1] * 10) / 10; n.x1 = Math.round(b[0] * 10) / 10; n.y1 = Math.round(b[1] * 10) / 10;
    if (k !== 1) { if (type === 'tape') n.w = Math.max(10, (d.w || 44) * k); else n.s = Math.max(1, Math.min(60, d.s * k)); }
  }
  return n;
}
function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export class BoardView {
  // embedded: the review screen owns the store; studentNav: { name, index, count, prev(), next(), back() } for a teacher looking at one student's copy
  constructor({ sb, store, role, root, onExit, code, embedded = false, renderer = null, studentNav = null, onBack = null, workPanel = null, onSwitch = null, master = false }) {
    Object.assign(this, { sb, store, role, root, onExit, code, embedded, studentNav, onBack, workPanel, onSwitch, master });
    this.isTeacher = role === 'teacher';
    this.assign = store.mode === 'assignment';
    this.review = this.isTeacher && this.assign && !this.master;        // teacher looking at one student's copy (master: the assignment itself, edited like a live board)
    this.copy = !this.isTeacher && this.assign;         // a student's own copy
    this.renderer = renderer || new PageRenderer(sb);
    this.pageMm = {}; this.instr = new Instruments(this, state => this.onInstrChange(state));
    this.stampKind = 'check'; this.stampColors = {}; try { this.stampSee = localStorage.getItem('bem-stamp-see') === '1'; } catch (e) { this.stampSee = false; } this.lastFeedbackToast = 0;
    this.tool = 'pen'; this.color = this.review ? '#D62F2F' : PEN_COLORS[0][1]; this.hlColor = HL_COLORS[0][1]; this.sizeIdx = 1;
    this.pageId = null; this.view = { s: 1, tx: 0, ty: 0 }; this.q = 1; this.qb = 1; this.reg = { x: 0, y: 0, w: 1000, h: 1000 }; this.regFull = true; this.autoFit = true;
    this.undoStack = []; this.redoStack = []; this.pointers = new Map();
    this.ghosts = new Map(); this.laserPts = []; this.cur = null; this.editor = null; this.hiddenId = null;
    this.following = false; this.followSeq = null; this.lastT = 0; this.lastKey = ''; this.remoteLast = null; this.fl = this.isTeacher ? { ...((store.board && store.board.follow) || {}) } : null; this.online = new Map(); this.panel = null; this.focusPerson = null;
    this.tap = new TwoFingerTap(); this.palmAt = -1e9; this.imgSel = null; this.imgDrag = null; this.sel = new Set(); this.selDrag = null; this.lasso = null; this.pageSel = null; try { this.shapeFill = Math.min(2, Math.max(0, parseInt(localStorage.getItem('bem-shape-fill') || '0', 10) || 0)); } catch (e) { this.shapeFill = 0; } this.recentColors = loadRecent();
    this.eraseMode = (() => { try { return localStorage.getItem('bem-erase-mode') === 'whole' ? 'whole' : 'part'; } catch (e) { return 'part'; } })(); this.eraseSizeIdx = 1; this.popOpen = true; this.stickerKind = 'bunny'; this.stickerGroup = 'cute'; this.tapeKind = 'gingham'; this.eraseIds = null; this.eraseAdd = null; this.eraseLast = null; this.baseTok = 0; this.thumbs = new Map(); this.thumbQueue = []; this.thumbBusy = 0;
    this.participants = []; this.spaceDown = false; this.palSet = null; this.moreOpen = false; this.folded = false;
  }

  // ===================================================================== build
  start() {
    document.body.classList.add('in-board');
    window.__bem = this;
    this.buildUI();
    const st = this.store;
    this.instr.attach(this.overlay);
    if (this.isTeacher && !this.assign && !this.review) setTimeout(() => this.syncInstrShare(), 300);
    if (this.isTeacher && !this.assign) this.fbeat = setInterval(() => { if (this.fl.on && this.pageId && document.visibilityState === 'visible') this.store.sendView(this.currentViewPayload()); }, 1500);     // the teacher's view is repeated every moment: a lost message or a late student catches up at once
    this.timerCtl = new TimerController({ store: st, sb: this.sb, isTeacher: this.isTeacher });
    this.renderTop(); this.renderRail(); this.renderOpts(); this.placePop();
    this.ro2 = new ResizeObserver(() => { this.fitTop(); this.placePop(); }); this.ro2.observe(this.elTop);
    this.fitTimer = setInterval(() => this.fitTop(), 1200);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => this.fitTop());
    this.unsubs = [
      st.on('objects', (pids, id) => this.onObjects(pids, id)),
      st.on('pages', () => this.onPages()),
      st.on('board', () => this.onBoard()),
      st.on('follow', () => this.syncFollow()),
      st.on('sync', s => this.renderStatus(s)),
      st.on('live', p => this.onLive(p)),
      st.on('laser', p => this.onLaser(p)),
      st.on('view', v => this.onRemoteView(v)),
      st.on('presence', s => this.onPresence(s)),
      st.on('participants', () => { if (this.panel === 'people') this.loadPeople(); if (this.review) { this.updateTopState(); } }),
      st.on('me', () => this.onMe()),
      st.on('instr', p => { if (!this.isTeacher) this.instr.setRemote(p); }),
      st.on('denied', () => toast(st.board && st.board.locked ? 'Writing is locked by your teacher.' : 'That change was not saved.', 'bad')),
      st.on('removed', () => this.showRemoved()),
      pencil.subscribe(() => { this.renderRail(); this.renderOpts(); }),
      onImagesReady(() => this.scheduleInk()),
    ];
    this.ro = new ResizeObserver(() => this.onResize());
    this.ro.observe(this.stage);
    this.keyHandler = e => this.onKey(e); this.keyUp = e => { if (e.code === 'Space') this.spaceDown = false; };
    document.addEventListener('keydown', this.keyHandler); document.addEventListener('keyup', this.keyUp);
    const first = st.pages.find(p => p.id === this.resumeId(st.pages)) || st.pages[0];      // the page this board was left on, or the first
    if (first) this.setPage(first.id);
    else this.showEmpty();
    this.onBoard(true);
    st.track({ name: st.name, role: this.role, page: first ? 1 : null });
    if (this.review) st.watchStudent(st.scopeId);
    if (this.copy) { const me0 = st.me || {}; this.prevMe = { score: me0.score, comment: me0.comment }; st.curPage = first ? 1 : null; this.lockTimer = setInterval(() => this.tickLock(), 20000); this.lastLock = this.lockReason(); }
  }

  destroy() {
    document.body.classList.remove('in-board');
    this.unsubs.forEach(u => u()); this.ro.disconnect(); if (this.ro2) this.ro2.disconnect();
    document.removeEventListener('keydown', this.keyHandler); document.removeEventListener('keyup', this.keyUp);
    clearInterval(this.tick); clearInterval(this.lockTimer); clearInterval(this.shareTimer); clearInterval(this.fitTimer); clearInterval(this.fbeat); cancelAnimationFrame(this.rafR);
    this.instr.detach(); this.timerCtl.destroy();
    if (this.key) { this.key.destroy(); this.key = null; }
    if (this.room) this.room.destroy();        // (before the store closes: the teacher's "room closed" still has to go out)
    if (this.review) this.store.unwatch();
    if (!this.embedded) this.store.close();
  }

  buildUI() {
    this.tbLeft = h('div', { class: 'tb-left' }); this.tbRight = h('div', { class: 'tb-right' });
    this.elRail = h('nav', { class: 'tb-tools', 'aria-label': 'Tools' });
    this.elTop = h('header', { class: 'b-top' + (this.review ? ' wide-wrap' : '') }, this.tbLeft, this.elRail, this.tbRight);
    this.elOpts = h('div', { class: 'b-pop', hidden: true });
    this.sheet = h('div', { class: 'sheet' });
    this.cBase = h('canvas'); this.cUnder = h('canvas'); this.cHl = h('canvas'); this.cInk = h('canvas'); this.cStroke = h('canvas'); this.cLive = h('canvas');
    [this.cBase, this.cUnder, this.cHl, this.cInk, this.cStroke, this.cLive].forEach((c, i) => { c.style.zIndex = String([0, 1, 2, 3, 4, 5][i]); });   // paper, then pictures, then highlighting, then the writing, then the stroke being written
    this.cHl.style.mixBlendMode = 'multiply';      // highlighting only tints the paper: the printed words under it stay black and sharp
    this.overlay = h('div', { class: 'overlay' });
    this.imgBox = h('div', { class: 'img-sel', hidden: true }, h('i', { class: 'img-handle' }));
    this.overlay.append(this.imgBox);
    this.selBox = h('div', { class: 'sel-box', hidden: true }, h('i', { class: 'sel-handle' }));            // the dashed frame around what is selected (in page units)
    this.overlay.append(this.selBox);
    this.fileInput = h('input', { type: 'file', accept: 'image/*', hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
    this.fileInput.addEventListener('change', () => { const f = this.fileInput.files && this.fileInput.files[0]; this.fileInput.value = ''; if (f) this.addPicture(f); });
    this.loadingEl = h('div', { class: 'loading', hidden: true }, 'Loading page…');
    this.sheet.append(this.cBase, this.cUnder, this.cHl, this.cInk, this.cStroke, this.cLive, this.overlay, this.loadingEl);
    this.banner = h('div', { class: 'banner', hidden: true });
    this.zoomPill = h('div', { class: 'zoom-pill' }, ...this.navControls());
    this.stage = h('main', { class: 'b-stage', 'aria-label': 'Page' }, this.sheet, this.banner, this.zoomPill);
    this.elSide = h('aside', { class: 'b-side' });
    this.drawer = h('aside', { class: 'work-drawer', 'aria-label': 'My work', hidden: true });
    this.drawerBack = h('div', { class: 'work-back', hidden: true, onclick: () => this.closeWork() });
    this.el = h('div', { class: 'board side-closed' }, this.elTop, this.stage, this.elSide, this.elOpts, this.fileInput, this.drawerBack, this.drawer);
    if (!this.assign) {        // live boards: a small toolbar on the board itself, with the colours and "More" beside it
      this.elMore = h('div', { class: 'fl-more', hidden: true, role: 'group', 'aria-label': 'More' }); this.moreTools = h('div', { class: 'fl-grid' }); this.moreClass = h('div', { class: 'fl-list' }); this.elMore.append(this.moreTools, this.moreClass);
      this.elRail.className = 'fl-strip'; this.dock = h('div', { class: 'fl-dock' }, this.elRail, this.elOpts, this.elMore); this.stage.after(this.dock);
      this.stage.addEventListener('pointerdown', () => { if (this.moreOpen) { this.moreOpen = false; this.drawDock(); } }, true);
    }
    if (!this.assign) {        // live boards: the teaching room (cameras) and, for the teacher, the answer key
      this.room = new Room({ store: this.store, isTeacher: this.isTeacher, keyButton: this.isTeacher ? cls => this.keyButton(cls) : null, onChange: () => this.onRoom(), onLayout: () => this.onResize(), onPicture: f => this.addPicture(f), onPdf: f => this.addPdf(f) });
      this.keyTabs = h('div', { class: 'ak-tabs', role: 'group', 'aria-label': 'What to show', hidden: true });
      this.el.classList.add('has-room'); this.el.append(this.room.bar, this.room.strip, this.room.screen, this.keyTabs); this.room.setWidth();
    }
    this.root.replaceChildren(this.el);

    const s = this.stage;
    s.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('.zoom-pill, .sel-bar')) return; this.onDown(e); });      // (the buttons floating on the page are not the page: pressing one must not start writing or take the pointer, or the button never gets its click)
    s.addEventListener('pointermove', e => this.onMove(e));
    s.addEventListener('pointerup', e => this.onUp(e));
    s.addEventListener('pointercancel', e => this.onUp(e, true));
    s.addEventListener('pointerleave', e => { if (this.isTeacher && !this.assign && !this.pointers.size) { this._hvOff = true; this.store.sendLaser({ page: this.pageId, off: true }); } });
    s.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    s.addEventListener('contextmenu', e => e.preventDefault());
    this.tick = setInterval(() => this.renderStatusTime(), 5000);
    // a resting hand must not press the colours or any button while the pencil is writing
    const ui = '.b-top, .b-pop, .fl-dock, .zoom-pill, .b-side, .rm-strip, .rm-bar';
    this.el.addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && this.penActive() && e.target.closest && e.target.closest(ui)) { e.preventDefault(); e.stopPropagation(); this.palmAt = performance.now(); } }, true);
    this.el.addEventListener('click', e => { if (performance.now() - this.palmAt < 700 && e.target.closest && e.target.closest(ui)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  }
  penActive() { if (pencil.recent()) return true; for (const p of this.pointers.values()) if (p.type === 'pen') return true; return false; }

  // ----------------------------------------------------------------- top bar
  // Measure the three parts of the bar. When they do not all fit on one row, the tools go to their own row below.
  fitTop() {
    const top = this.elTop; if (!top || !this.tbLeft || !this.elRail || !this.tbRight || !top.isConnected) return;
    if (this.dock) return;        // (live boards: one short row, the tools are on the board)
    const sum = el => [...el.children].reduce((n, c) => n + (c.hidden ? 0 : c.getBoundingClientRect().width), 0) + Math.max(0, el.children.length - 1) * 4 + 4;
    const rail = [...this.elRail.children].reduce((n, c) => n + (c.hidden ? 0 : c.getBoundingClientRect().width), 0) + Math.max(0, this.elRail.children.length - 1) * 2 + 16;     // (its natural width: below the bar it is stretched to the full width)
    const need = sum(this.tbLeft) + rail + sum(this.tbRight) + 40 + 24;
    const below = top.classList.contains('tools-below'), room = top.clientWidth;
    if (!below && need > room) top.classList.add('tools-below');
    else if (below && need < room - 60) top.classList.remove('tools-below');
  }
  renderTop() {
    const st = this.store, L = [], Rt = [];
    const brand = h('span', { class: 'brand' }, h('img', { class: 'mark', src: asset('img/logo-mark.png'), alt: '' }), h('img', { class: 'word', src: asset('img/logo-word.png'), alt: 'Bright EngMath' }));
    const tb = (ic, label, fn, cls = '') => h('button', { class: 'tbtn ' + cls, title: label, 'aria-label': label, onclick: fn }, iconEl(ic, 22), h('span', { class: 'lbl' }, label));
    this.elStatus = h('span', { class: 'status', role: 'status' }, 'Saved');
    this.elFollowTag = h('span', { class: 'tag', hidden: true });
    this.elLockTag = h('span', { class: 'tag warn', hidden: true });
    this.btnBackToTeacher = h('button', { class: 'btn primary sm', hidden: true, onclick: () => this.rejoinTeacher() }, iconEl('follow', 18), h('span', { class: 'lbl' }, 'Back to teacher'));
    this.btnPages = tb('pages', 'Pages', () => this.togglePanel('pages'));

    if (this.review) {
      const nav = this.studentNav;
      L.push(tb('back', 'Back to the class overview', () => nav.back()), brand,
        h('button', { class: 'tbtn', 'aria-label': 'Previous student', title: 'Previous student', disabled: nav.count < 2, onclick: () => nav.prev() }, iconEl('left', 20)),
        h('span', { class: 'title', title: nav.name }, nav.name),
        h('button', { class: 'tbtn', 'aria-label': 'Next student', title: 'Next student', disabled: nav.count < 2, onclick: () => nav.next() }, iconEl('right', 20)),
        this.elStatus);
      this.elStudentTag = h('span', { class: 'tag' });
      this.btnScore = h('button', { class: 'btn sm primary', onclick: () => this.scoreDialog() }, iconEl('check', 18), h('span', { class: 'lbl' }, 'Score and comment'));
      this.btnChecked = h('button', { class: 'btn sm', onclick: () => this.toggleChecked() }, iconEl('check', 18), h('span', { class: 'lbl' }, 'Mark as checked'));
      this.btnExport = tb('file', 'Export PDF', () => this.exportThis());
      this.btnPriv = h('button', { class: 'tbtn priv', onclick: () => this.setPrivate(!this.privateMode) });
      this.elPrivTag = h('span', { class: 'tag warn', hidden: true }, 'Private');
      Rt.push(this.elStudentTag, this.elPrivTag, this.btnPriv, this.btnScore, this.btnChecked, this.btnExport, this.btnPages);
    } else if (this.copy) {
      this.elDueTag = h('span', { class: 'tag', hidden: true });
      this.elScoreTag = h('span', { class: 'tag', hidden: true });
      this.btnFeedback = h('button', { class: 'tbtn', hidden: true, title: 'Teacher comment', 'aria-label': 'Teacher comment', onclick: () => this.feedbackDialog() }, iconEl('file', 22));
      this.btnSubmit = h('button', { class: 'btn primary sm', onclick: () => this.submitWork() }, iconEl('check', 18), h('span', { class: 'lbl' }, 'Submit'));
      if (this.onBack) L.push(tb('back', 'My boards', () => this.exitBoard()));
      L.push(brand, h('span', { class: 'title', title: st.board.title }, st.board.title), this.elStatus);
      Rt.push(this.elDueTag, this.elScoreTag, this.btnFeedback, this.elLockTag, this.btnSubmit, this.btnPages);
    } else {
      this.elLockTag.append(iconEl('lock', 16), h('span', { class: 'lbl long' }, 'Writing is locked'), h('span', { class: 'lbl short' }, 'Locked'));
      if (this.isTeacher) L.push(tb('back', this.master ? 'Back to the assignment' : 'Back to my boards', () => this.onExit()));
      else if (this.onBack) L.push(tb('back', 'My boards', () => this.exitBoard()));
      const titleEl = h('span', { class: 'title', title: st.board.title }, st.board.title);
      if (this.isTeacher) {   // the teacher can tap the name to change it
        titleEl.classList.add('editable'); titleEl.setAttribute('role', 'button'); titleEl.setAttribute('tabindex', '0'); titleEl.title = 'Tap to rename';
        const rename = () => renameBoardDialog({ sb: this.sb, board: st.board, onSaved: t => { titleEl.textContent = t; } });
        titleEl.addEventListener('click', rename); titleEl.addEventListener('keydown', e => { if (e.key === 'Enter') rename(); });
      }
      L.push(brand, titleEl, this.elStatus);
      Rt.push(this.elFollowTag, this.btnBackToTeacher, this.elLockTag);
      if (this.isTeacher) {
        this.btnFollow = tb('follow', 'Follow me', () => this.followDialog()); this.btnFollow.setAttribute('aria-pressed', 'false'); this.btnFollow.title = 'Follow me: students see the page and zoom you are looking at';
        this.btnLock = tb('lock', 'Lock writing', () => this.toggleLock()); this.btnLock.setAttribute('aria-pressed', 'false');
        this.btnClear = tb('clear', 'Clear the board', () => this.clearDialog());
        this.btnShare = tb('share', 'Share with students', () => this.shareDialog());
        this.btnPeople = h('button', { class: 'tbtn', title: 'People', 'aria-label': 'People', onclick: () => this.togglePanel('people') }, iconEl('people', 22), this.room ? h('span', { class: 'lbl' }, 'People') : null, h('b', { class: 'cnt' }, '0'));
        this.btnTimer = tb('timer', 'Class timer', () => this.timerCtl.dialog());
        this.btnPriv = h('button', { class: 'tbtn priv', onclick: () => this.setPrivate(!this.privateMode) });
        this.elPrivTag = h('span', { class: 'tag warn', hidden: true }, 'Private');
        if (this.room) {        // (not on the page of an assignment)
          this.btnRoom = h('button', { class: 'btn sm primary rm-top', onclick: () => this.room.start() }, iconEl('cam', 20), 'Enter classroom');
          this.btnEnd = this.room.endButton('btn sm danger', 'End class'); this.btnEnd.hidden = !this.room.in;
          Rt.push(this.elPrivTag, this.btnRoom, this.btnShare, this.keyButton('tbtn'), this.btnEnd);
          this.moreClass.replaceChildren(this.btnPriv, this.btnFollow, this.btnLock, this.btnClear, this.btnPeople, this.btnTimer, this.btnPages);
        } else Rt.push(this.elPrivTag, this.btnPriv, this.btnFollow, this.btnLock, this.btnClear, h('span', { class: 'tsep' }), this.btnPeople, this.btnTimer, this.btnShare);
      }
      if (!this.room) Rt.push(this.btnPages); else if (!this.isTeacher) this.moreClass.replaceChildren(this.btnPages);
    }
    if (this.workPanel && !this.isTeacher) { const at = L[0] && /back|boards/i.test((L[0].getAttribute && L[0].getAttribute('aria-label')) || '') ? 1 : 0; L.splice(at, 0, tb('sidebar', 'My work', () => this.openWork())); }     // a student: the list of all their work, in a bar that slides out from the left (right next to the back arrow)
    L.splice(L.indexOf(this.elStatus) + 1, 0, this.timerCtl.el);
    this.tbLeft.replaceChildren(...L); this.tbRight.replaceChildren(...Rt);
    this.renderStatus(st.sync);
    this.updateTopState(); this.renderPrivBtn();
    requestAnimationFrame(() => this.fitTop());
  }

  exitBoard() { this.destroy(); if (this.onBack) this.onBack(); }

  // why a student cannot write right now ('' = can write)
  lockReason() {
    const b = this.store.board, me = this.store.me;
    if (!b || this.isTeacher) return '';
    if (this.assign) {
      if (me && me.submitted_at) return 'submitted';
      if (b.locked) return 'locked';
      if (b.starts_at && new Date(b.starts_at) > Date.now()) return 'notstarted';
      if (b.due_at && new Date(b.due_at) < Date.now()) return 'pastdue';
      return '';
    }
    return b.locked ? 'locked' : '';
  }

  updateTopState() {
    const b = this.store.board; if (!b) return;
    const f = this.isTeacher ? this.fl : (b.follow || {});
    if (this.review) {
      const p = this.store.participantsMap.get(this.store.scopeId) || {};
      const online = p.last_seen && Date.now() - Date.parse(p.last_seen) < 75000;
      this.elStudentTag.className = 'tag' + (p.submitted_at ? '' : ' warn');
      this.elStudentTag.textContent = p.submitted_at ? `Submitted ${fmtWhen(p.submitted_at)}` : (online ? 'Working now' : 'Not submitted');
      this.btnScore.querySelector('.lbl').textContent = p.score ? `Score ${p.score}` : 'Score and comment';
      const ck = !!p.checked_at;
      this.btnChecked.classList.toggle('on', ck); this.btnChecked.disabled = !p.submitted_at && !ck;
      this.btnChecked.querySelector('.lbl').textContent = ck ? 'Checked' : 'Mark as checked';
      this.btnChecked.title = ck ? 'The student was told. Tap to take the mark off.' : p.submitted_at ? 'Tell the student you checked their work. They see it on their page.' : 'The student has not submitted yet.';
    } else if (this.copy) {
      const me = this.store.me || {}, why = this.lockReason();
      const names = { submitted: 'Submitted', locked: 'Writing is locked', pastdue: 'Past due', notstarted: 'Not open yet' };
      this.elLockTag.hidden = !why || why === 'submitted';
      this.elLockTag.replaceChildren(iconEl('lock', 16), h('span', { class: 'lbl' }, names[why] || ''));
      this.elDueTag.hidden = !b.due_at;
      if (b.due_at) { const late = new Date(b.due_at) < Date.now(); this.elDueTag.className = 'tag' + (late ? ' warn' : ''); this.elDueTag.textContent = `Due ${fmtWhen(b.due_at)}`; }
      this.elScoreTag.hidden = !me.score; if (me.score) this.elScoreTag.textContent = `Score ${me.score}`;
      this.btnFeedback.hidden = !me.comment;
      const sent = why === 'submitted', T = CONFIG.TEACHER_NAME || 'your teacher';
      this.btnSubmit.hidden = !!(why === 'pastdue' || why === 'notstarted');
      this.btnSubmit.disabled = sent;
      this.btnSubmit.className = sent ? 'btn sent sm' : 'btn primary sm';
      this.btnSubmit.replaceChildren(iconEl('check', 18), h('span', { class: 'lbl' }, sent ? 'Sent' : 'Submit'));
      this.btnSubmit.title = sent ? 'You sent your work' : 'Send your work to your teacher';
      if (sent) {
        const checked = !!(me.score || me.comment);
        this.banner.className = 'banner sent' + (checked ? ' checked' : '');
        this.banner.replaceChildren(iconEl(checked ? 'star' : 'check', 20), h('span', null, checked ? `Teacher ${T} checked your work.` : `Sent! Waiting for Teacher ${T} to check your work.`));
        this.banner.hidden = false;
      } else this.banner.hidden = true;
    } else if (this.isTeacher) {
      this.btnFollow.setAttribute('aria-pressed', String(!!f.on)); this.btnFollow.classList.toggle('on', !!f.on);
      this.btnFollow.querySelector('.lbl').textContent = f.on ? (f.lock ? 'Locked on me' : 'Following: ON') : 'Follow me';
      this.btnLock.setAttribute('aria-pressed', String(b.locked)); this.btnLock.classList.toggle('on', b.locked);
      this.btnLock.replaceChildren(iconEl(b.locked ? 'lock' : 'unlock', 22), h('span', { class: 'lbl' }, b.locked ? 'Writing locked' : 'Lock writing')); this.btnLock.title = b.locked ? 'Writing is locked. Tap to let students write' : 'Lock writing';
    } else {
      this.elLockTag.hidden = !b.locked;
      const on = !!f.on;
      this.elFollowTag.hidden = !(on && this.following);
      this.elFollowTag.replaceChildren(iconEl('follow', 16), h('span', { class: 'lbl long' }, f.lock ? 'You see your teacher\'s screen' : 'Following your teacher'), h('span', { class: 'lbl short' }, f.lock ? 'Teacher\'s screen' : 'Following'));
      this.btnBackToTeacher.hidden = !(on && !this.following);
      this.stage.classList.toggle('view-locked', this.viewLocked);
    }
  }

  // ---- assignment: student side
  async submitWork() {
    const ok = await confirmDialog({ title: 'Submit your work?', text: 'After you submit, you cannot change your answers. Your teacher will check your work.', confirmLabel: 'Yes, submit' });
    if (!ok) return;
    this.store.flushNow();
    for (let i = 0; i < 40 && this.store.dirty.size; i++) await new Promise(r => setTimeout(r, 250));
    if (this.store.dirty.size) return toast('Your work is still saving. Wait a moment and try again.', 'bad');
    const { data, error } = await this.sb.rpc('submit_work', { p_participant: this.store.participantId });
    if (error) return toast(friendlyError(error), 'bad');
    this.store.me = { ...(this.store.me || {}), submitted_at: data };
    this.commitEditor(); this.setTool('move'); this.renderRail(); this.renderOpts(); this.updateTopState();
    toast('Submitted. Your teacher will check your work.', 'ok');
  }

  onMe() {
    const me = this.store.me || {}, prev = this.prevMe || {};
    if (this.prevMe && ((me.score && me.score !== prev.score) || (me.comment && me.comment !== prev.comment))) toast('Your teacher added feedback.', 'ok');
    if (this.prevMe && me.checked_at && me.checked_at !== prev.checked_at) toast('Your teacher checked your work!', 'ok');
    this.prevMe = { score: me.score, comment: me.comment, checked_at: me.checked_at };
    this.renderRail(); this.renderOpts(); this.updateTopState();
  }

  tickLock() {
    const why = this.lockReason();
    if (why !== this.lastLock) { this.lastLock = why; if (why && this.tool !== 'move') this.setTool('move'); this.renderRail(); this.renderOpts(); this.updateTopState(); }
    else this.updateTopState();
  }

  feedbackDialog() {
    const me = this.store.me || {};
    modal({ title: 'Feedback from your teacher', body: h('div', null, me.score ? h('p', { style: { fontSize: '26px', fontWeight: '600', marginBottom: '10px' } }, `Score: ${me.score}`) : null, h('p', { style: { whiteSpace: 'pre-wrap', fontSize: '17px' } }, me.comment || ''), h('p', { class: 'hint', style: { marginTop: '12px' } }, 'Look for your teacher\'s writing, ticks and stamps on the pages too.')) });
  }

  // ---- assignment: teacher side (one student's copy)
  async toggleChecked() {
    const id = this.store.scopeId, p = this.store.participantsMap.get(id); if (!p) return;
    const val = p.checked_at ? null : new Date().toISOString();
    this.btnChecked.disabled = true;
    const { error } = await this.sb.from('participants').update({ checked_at: val }).eq('id', id);
    if (error) { this.btnChecked.disabled = false; return toast(friendlyError(error), 'bad'); }
    p.checked_at = val; this.store.participantsMap.set(id, p); this.store.emit('participants'); this.updateTopState();
    toast(val ? `${p.name} will see that you checked their work.` : 'The checked mark was taken off.', 'ok');
  }
  scoreDialog() {
    const id = this.store.scopeId, p = this.store.participantsMap.get(id) || {};
    const score = h('input', { class: 'input', id: 'sc', value: p.score || '', maxlength: '24', placeholder: 'Example: 18/20 or A' });
    const comment = h('textarea', { class: 'input', id: 'cm', rows: '5', maxlength: '1500', placeholder: 'Write a short comment for the student' }); comment.value = p.comment || '';
    const err = h('p', { class: 'error', role: 'alert' });
    const patch = async (obj, msg) => {
      const { error } = await this.sb.from('participants').update(obj).eq('id', id);
      if (error) { err.textContent = friendlyError(error); return false; }
      Object.assign(p, obj); this.store.participantsMap.set(id, p); this.store.emit('participants'); this.updateTopState(); if (msg) toast(msg, 'ok'); return true;
    };
    const extra = [];
    if (p.submitted_at) extra.push(h('button', { class: 'btn sm', onclick: async () => { if (await patch({ submitted_at: null, checked_at: null }, `${p.name} can edit again.`)) m.close(); } }, 'Let student edit again (undo Submit)'));
    extra.push(h('button', { class: 'btn sm danger', onclick: async () => {
      m.close();
      const ok = await confirmDialog({ title: `Delete ${p.name}?`, text: `${p.name} and all of their writing and your feedback on their copy will be deleted. This cannot be undone.`, confirmLabel: 'Delete student', danger: true });
      if (!ok) return;
      const { error } = await this.sb.from('participants').delete().eq('id', id);
      if (error) return toast(friendlyError(error), 'bad');
      this.store.participantsMap.delete(id); this.store.emit('participants'); toast(`${p.name} was deleted.`, 'ok');
      if (this.studentNav) this.studentNav.back();
    } }, 'Delete this student and their work'));
    extra.push(h('button', { class: 'btn sm', onclick: async () => { await patch({ reclaim_ok: true }, `${p.name} can open this copy from another device once.`); } }, 'Allow this student to rejoin from another device'));
    const m = modal({
      title: `Score: ${p.name || 'student'}`,
      body: h('div', null, h('div', { class: 'field' }, h('label', { for: 'sc' }, 'Score'), score), h('div', { class: 'field' }, h('label', { for: 'cm' }, 'Comment'), comment), err,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'flex-start' } }, extra)),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => { if (await patch({ score: score.value.trim() || null, comment: comment.value.trim() || null }, 'Saved. The student can see it.')) m.close(); } }, 'Save')],
    });
  }

  exportThis() {
    const p = this.store.participantsMap.get(this.store.scopeId); if (!p) return;
    exportDialog({ sb: this.sb, store: this.store, students: [p], renderer: this.renderer, label: p.name });
  }

  renderStatus(s) {
    if (!this.elStatus) return;
    this.elStatus.className = 'status ' + (s === 'saving' ? 'saving' : s === 'offline' ? 'offline' : '');
    this.elStatus.textContent = s === 'saving' ? 'Saving…' : s === 'offline' ? 'Offline: work kept safe' : 'Saved';
  }
  renderStatusTime() { /* reserved */ }

  // ----------------------------------------------------------------- tools rail
  get locked() { return !this.isTeacher && !!this.lockReason(); }
  get ink() { return this.tool === 'marker' ? 'pen' : this.tool; }           // what the tool writes
  get inkSizes() { return this.tool === 'marker' ? MARKER_SIZES : PEN_SIZES; }
  toolAllowed(t) {
    if (t === 'laser') return this.isTeacher && !this.assign;
    if (t === 'stamp') return this.isTeacher;
    return t === 'move' || !this.locked;
  }

  renderRail() {
    const items = [];
    this.btnUndo = h('button', { class: 'tbtn', title: 'Undo', 'aria-label': 'Undo', onclick: () => this.doUndo() }, iconEl('undo', 22));
    this.btnRedo = h('button', { class: 'tbtn', title: 'Redo', 'aria-label': 'Redo', onclick: () => this.doRedo() }, iconEl('redo', 22));
    items.push(this.btnUndo, this.btnRedo, h('span', { class: 'tsep' }));
    for (const [id, label, ic] of TOOLS) {
      if ((id === 'laser' && !(this.isTeacher && !this.assign)) || (id === 'stamp' && !this.isTeacher)) continue;
      items.push(h('button', { class: 'tbtn tool', 'aria-pressed': String(this.tool === id), disabled: !this.toolAllowed(id), 'data-tool': id, title: label, 'aria-label': label, onclick: () => { if (id === this.tool && (id === 'sticker' || id === 'tape' || id === 'image')) { this.popOpen = !this.popOpen; this.renderOpts(); } else if (id === this.tool && this.dock) { this.palSet = !this.palOpen; this.moreOpen = false; this.renderRail(); this.renderOpts(); this.refit(); } else { this.moreOpen = false; if (this.dockBottom && this.dock) this.palSet = false; this.setTool(id); } } }, iconEl(ic, 22)));
      if (id === 'select' || id === 'ellipse') items.push(h('span', { class: 'tsep' }));
    }
    items.push(h('span', { class: 'tsep' }));
    for (const [k, label] of [['protractor', 'Protractor'], ['ruler', 'Ruler'], ['compass', 'Compass']]) {
      items.push(h('button', { class: 'tbtn tool', 'aria-pressed': String(!!this.instr.local[k]), title: label + ' (show or hide)', 'aria-label': label, onclick: () => { this.instr.toggle(k); this.renderRail(); this.renderOpts(); } }, iconEl(k, 22)));
    }
    const only = pencil.only;
    items.push(h('span', { class: 'tsep' }), h('button', { class: 'tbtn pencil-only', 'aria-pressed': String(only), title: only ? 'Pencil only is ON: fingers move and zoom the page, they do not write. Tap to let fingers write' : 'Pencil only is OFF: fingers can write. Tap to write with the pencil only', 'aria-label': only ? 'Pencil only is on. Tap to let fingers write' : 'Pencil only is off. Tap to write with the pencil only', onclick: () => pencil.toggle() }, iconEl('hand', 22)));
    if (this.dock) this.drawDock(items); else this.elRail.replaceChildren(...items);
    this.updateUndo();
  }

  // ---- the small toolbar on a live board
  get dockBottom() { return innerHeight >= 500 && (innerWidth < 900 || innerHeight > innerWidth); }         // phones and an iPad held upright: along the bottom; otherwise upright at the left
  get palOpen() { return this.palSet !== null ? this.palSet : !this.dockBottom && (this.stage.clientWidth || 1100) >= 1000; }       // (a wide screen has room for the colours; elsewhere they open with a tap)
  drawDock(items) {
    if (!this.dock) return;
    if (items) {
      const tool = id => items.find(e => e.dataset && e.dataset.tool === id), b = (label, fn, ...kids) => h('button', { class: 'tbtn', title: label, 'aria-label': label, onclick: fn }, ...kids), first = STRIP.map(tool);
      this.btnFold = b('Fold the toolbar', () => { this.folded = !this.folded; this.moreOpen = false; this.drawDock(); this.renderOpts(); });
      this.btnCol = b('Colour and size', () => { this.moreOpen = false; this.palSet = !this.palOpen; this.drawDock(); this.renderOpts(); this.refit(); }, h('i', { class: 'fl-col' }));
      this.btnMore = b('More', () => { this.moreOpen = !this.moreOpen; if (this.dockBottom) this.palSet = false; this.drawDock(); this.renderOpts(); }, iconEl('more', 22));
      this.elRail.replaceChildren(this.btnFold, ...first, this.btnCol, this.btnUndo, this.btnMore);
      this.moreTools.replaceChildren(...items.filter(e => !first.includes(e) && e !== this.btnUndo && !e.classList.contains('tsep')));
    }
    if (!this.btnMore) return;
    const bottom = this.dockBottom; this.el.classList.toggle('dock-bottom', bottom); this.dock.classList.toggle('folded', this.folded);
    for (const e of [...this.elRail.children].slice(1)) e.hidden = this.folded;
    const label = this.folded ? 'Open the toolbar' : 'Fold the toolbar'; this.btnFold.title = label; this.btnFold.setAttribute('aria-label', label); this.btnFold.replaceChildren(iconEl(this.folded ? 'pen' : bottom ? 'down' : 'left', 18));
    this.btnCol.firstChild.style.background = this.tool === 'highlighter' ? this.hlColor : this.color; this.btnCol.setAttribute('aria-expanded', String(this.palOpen));
    this.btnMore.setAttribute('aria-expanded', String(this.moreOpen)); this.btnMore.setAttribute('aria-pressed', String(this.moreOpen || !STRIP.includes(this.tool)));
    this.elMore.hidden = !this.moreOpen || this.folded;
  }
  refit() { this.rectCache = null; if (this.autoFit && this.page) { this.fitNow(); this.applyView(); } }

  updateUndo() { if (this.btnUndo) { this.btnUndo.disabled = !this.undoStack.length; this.btnRedo.disabled = !this.redoStack.length; } }

  setTool(t) {
    if (!this.toolAllowed(t)) return;
    this.commitEditor();
    const was = this.tool;
    this.tool = t; this.popOpen = t !== 'image';       // (the picture tool opens the photo chooser instead of a panel)
    if (t !== 'image' && t !== 'sticker') this.imgSel = null;
    if (t !== 'select') this.clearSel();
    this.stage.classList.toggle('move', t === 'move'); this.stage.classList.toggle('erase', t === 'eraser');
    this.renderRail(); this.renderOpts();
    if (t !== 'laser') this.laserPts = [];
    this.positionImgBox();
    if (t === 'image' && was !== 'image') this.pickPicture();    // choosing the picture tool opens the photo chooser right away
  }

  // the little panel under the toolbar: colours and sizes of the current tool
  renderOpts() {
    const o = this.elOpts, t = this.tool, kids = [];
    const colored = t === 'pen' || t === 'marker' || t === 'highlighter' || t === 'text' || SHAPES.has(t);
    const sizes = (onPick, cur = this.sizeIdx) => [0, 1, 2].map(i => h('button', { class: 'sz', 'aria-label': ['Thin', 'Medium', 'Thick'][i], title: ['Thin', 'Medium', 'Thick'][i], 'aria-pressed': String(cur === i), onclick: () => onPick(i) }, h('i', { style: { height: [2, 4, 8][i] + 'px' } })));
    if (t === 'stamp') {
      kids.push(h('div', { class: 'grp', role: 'group', 'aria-label': 'Stamp' }, STAMPS.map(([k, name]) =>
        h('button', { class: 'stampbtn', 'aria-label': name, title: name, 'aria-pressed': String(this.stampKind === k), onclick: () => { this.stampKind = k; this.renderOpts(); } }, this.stampPreview(k)))));
      if (this.stampKind !== 'star') kids.push(h('span', { class: 'sep' }), h('div', { class: 'grp', role: 'group', 'aria-label': 'Stamp colour' }, [['Green', '#1F8A4C'], ['Red', '#D62F2F']].map(([name, hex]) =>
        h('button', { class: 'sw', style: { background: hex }, 'aria-label': name, title: name, 'aria-pressed': String(this.stampCol(this.stampKind) === hex), onclick: () => { this.stampColors[this.stampKind] = hex; this.renderOpts(); } }))));
      kids.push(h('span', { class: 'sep' }), h('div', { class: 'grp', role: 'group', 'aria-label': 'Size' }, sizes(i => { this.sizeIdx = i; this.renderOpts(); })));
      if (this.stampKind !== 'star') kids.push(h('span', { class: 'sep' }), h('div', { class: 'grp', role: 'group', 'aria-label': 'Look' },
        [[false, 'Solid'], [true, 'See-through']].map(([k, label]) => h('button', { class: 'btn sm' + (this.stampSee === k ? ' on' : ''), 'aria-pressed': String(this.stampSee === k), title: k ? 'Like a highlighter: you can still read the writing under it' : 'Full colour', onclick: () => { this.stampSee = k; try { localStorage.setItem('bem-stamp-see', k ? '1' : '0'); } catch (e) { /* fine */ } this.renderOpts(); } }, label))));
      kids.push(h('span', { class: 'note' }, 'Tap the page to place it'));
    } else if (colored) {
      const pal = t === 'highlighter' ? HL_COLORS : (this.copy ? STUDENT_ASSIGN_COLORS : this.room ? ROOM_COLORS : PEN_COLORS), cur = t === 'highlighter' ? this.hlColor : this.color;
      const setCol = hex => { if (t === 'highlighter') this.hlColor = hex; else this.color = hex; this.applyEditorStyle(); };
      const mine = this.recentColors.filter(x => !pal.some(([, y]) => y === x));
      if (isHex(cur) && !pal.some(([, y]) => y === cur) && !mine.includes(cur)) mine.unshift(cur);
      const inp = h('input', { type: 'color', class: 'sw-input', 'aria-label': 'Choose any colour', value: isHex(cur) ? cur.toLowerCase() : '#1f5fbf' });
      let before = cur;
      inp.addEventListener('input', () => { if (this.copy && isRedish(inp.value)) return; setCol(inp.value); });          // shows at once while the finger slides over the colours
      inp.addEventListener('change', () => {
        if (this.copy && isRedish(inp.value)) { setCol(before); toast('Red is kept for your teacher. Please choose another colour.', 'bad'); this.renderOpts(); return; }
        setCol(inp.value); this.recentColors = [inp.value, ...this.recentColors.filter(x => x !== inp.value)].slice(0, 8); saveRecent(this.recentColors); this.renderOpts();
      });
      kids.push(h('div', { class: 'grp wrap', role: 'group', 'aria-label': 'Colour' },
        pal.map(([name, hex]) => h('button', { class: 'sw', style: { background: hex }, 'aria-label': name, title: name, 'aria-pressed': String(cur === hex), onclick: () => { setCol(hex); if (this.dock && this.dockBottom) this.palSet = false; this.renderOpts(); } })),
        mine.map(hex => this.colorEdit ? this.editableColour(hex, cur, setCol, pal) : h('button', { class: 'sw', style: { background: hex }, 'aria-label': 'My colour ' + hex, title: 'My colour', 'aria-pressed': String(cur === hex), onclick: () => { setCol(hex); this.renderOpts(); } })),
        h('label', { class: 'sw custom', title: 'Choose any colour' }, inp, h('span', { 'aria-hidden': 'true' }, '+')),
        mine.length || this.colorEdit ? h('button', { class: 'btn sm cedit' + (this.colorEdit ? ' on' : ''), 'aria-pressed': String(!!this.colorEdit), title: 'Change or delete the colours you added', onclick: () => { this.colorEdit = !this.colorEdit; this.renderOpts(); } }, this.colorEdit ? 'Done' : 'Edit') : null));
      kids.push(h('span', { class: 'sep' }), h('div', { class: 'grp', role: 'group', 'aria-label': 'Size' }, sizes(i => { this.sizeIdx = i; this.applyEditorStyle(); this.renderOpts(); })));
      if (t === 'rect' || t === 'ellipse') kids.push(h('span', { class: 'sep' }), h('div', { class: 'grp', role: 'group', 'aria-label': 'Fill' },
        [[0, 'Outline'], [1, 'Solid'], [2, 'See-through']].map(([k, label]) => h('button', { class: 'btn sm' + (this.shapeFill === k ? ' on' : ''), 'aria-pressed': String(this.shapeFill === k), title: k === 2 ? 'Colour like a highlighter: you can still read what is under it' : label, onclick: () => { this.shapeFill = k; try { localStorage.setItem('bem-shape-fill', String(k)); } catch (e) { /* fine */ } this.renderOpts(); } }, label))));
      if (t === 'pen' || t === 'marker' || t === 'highlighter') kids.push(h('span', { class: 'sep' }), h('button', { class: 'btn sm' + (pencil.straight ? ' on' : ''), 'aria-pressed': String(pencil.straight), title: 'While you draw with the pencil, rest one finger of your other hand on the screen to make the line straight', onclick: () => pencil.toggleStraight() }, 'Finger = straight line'));
    } else if (t === 'eraser') {
      kids.push(h('div', { class: 'grp', role: 'group', 'aria-label': 'Eraser type' }, [['part', 'Rub out a part'], ['whole', 'Remove a whole line']].map(([k, label]) =>
        h('button', { class: 'btn sm' + (this.eraseMode === k ? ' on' : ''), 'aria-pressed': String(this.eraseMode === k), onclick: () => { this.eraseMode = k; try { localStorage.setItem('bem-erase-mode', k); } catch (e) { /* fine */ } this.renderOpts(); } }, label))));
      kids.push(h('span', { class: 'sep' }), h('div', { class: 'grp', role: 'group', 'aria-label': 'Eraser size' }, sizes(i => { this.eraseSizeIdx = i; this.renderOpts(); }, this.eraseSizeIdx)));
    } else if (t === 'sticker') {
      // the panel is as big as its contents, and folds away after a sticker is picked (tap the Stickers button again to bring it back)
      const grp = this.stickerGroup;
      kids.push(h('div', { class: 'pop-col' },
        h('div', { class: 'pop-row' }, h('div', { class: 'grp', role: 'group', 'aria-label': 'Kind of sticker' }, STICKER_GROUPS.map(([k, label]) => h('button', { class: 'btn sm' + (grp === k ? ' on' : ''), 'aria-pressed': String(grp === k), onclick: () => { this.stickerGroup = k; this.renderOpts(); } }, label))),
          h('div', { class: 'grp', role: 'group', 'aria-label': 'Size' }, sizes(i => { this.sizeIdx = i; this.renderOpts(); }))),
        h('div', { class: 'sticker-grid', role: 'group', 'aria-label': 'Stickers' }, STICKERS.filter(s => s.group === grp).map(s => h('button', { class: 'stk', 'aria-label': s.name, title: s.name, 'aria-pressed': String(this.stickerKind === s.k), onclick: () => { this.stickerKind = s.k; this.popOpen = false; this.renderOpts(); } }, stickerThumb(s.k)))),
        h('span', { class: 'note' }, 'Pick one, then tap the page.')));
    } else if (t === 'tape') {
      kids.push(h('div', { class: 'pop-col' },
        h('div', { class: 'pop-row' }, h('span', { class: 'pop-lbl' }, 'Width'), h('div', { class: 'grp', role: 'group', 'aria-label': 'Width' }, sizes(i => { this.sizeIdx = i; this.renderOpts(); }))),
        h('div', { class: 'tape-grid', role: 'group', 'aria-label': 'Tape' }, TAPES.map(([k, label]) => h('button', { class: 'tapebtn', 'aria-label': label, title: label, 'aria-pressed': String(this.tapeKind === k), onclick: () => { this.tapeKind = k; this.popOpen = false; this.renderOpts(); } }, tapeThumb(k)))),
        h('span', { class: 'note' }, 'Pick one, then drag on the page.')));
    } else if (t === 'image') {
      kids.push(h('button', { class: 'btn primary sm', onclick: () => { this.popOpen = false; this.renderOpts(); this.pickPicture(); } }, iconEl('image', 18), 'Add a picture'),
        h('span', { class: 'note' }, 'Drag a picture to move it, drag its corner to resize.'));
    } else {
      const notes = { select: 'Tap something to pick it, or draw a loop around things. Then drag to move, drag the corner to resize.', eraser: 'Touch a mark to remove it. Undo brings it back.', laser: 'Move over the page: everyone sees a red dot. It leaves no mark.' };
      if (notes[t]) kids.push(h('span', { class: 'note' }, notes[t]));
    }
    // live boards: the colours are always there. Tapping one with a tool that has no colour picks up the pen
    const folded = !this.popOpen && (t === 'sticker' || t === 'tape' || t === 'image');
    if (this.room && !this.locked && !colored) {
      if (folded) kids.length = 0;
      kids.unshift(h('div', { class: 'grp', role: 'group', 'aria-label': 'Write in a colour' }, ROOM_COLORS.map(([name, hex]) => h('button', { class: 'sw', style: { background: hex }, 'aria-label': `Write in ${name.toLowerCase()}`, title: name, 'aria-pressed': 'false', onclick: () => { this.color = hex; this.setTool('pen'); } }))), ...(kids.length ? [h('span', { class: 'sep' })] : []));
    }
    if (this.editor) kids.push(h('button', { class: 'btn primary sm', onclick: () => this.commitEditor() }, iconEl('check', 18), 'Done'));
    o.hidden = !kids.length || (folded && !(this.room && !this.locked));       // these panels fold away until the tool button is tapped again
    if (this.dock) {
      const need = this.editor || (this.popOpen && (t === 'sticker' || t === 'tape' || t === 'stamp'));        // (these have to be seen to be used)
      o.hidden = this.folded || this.moreOpen || !kids.length || !(this.palOpen || need); o.classList.toggle('wide', t === 'sticker' || t === 'tape' || t === 'stamp'); this.drawDock();
    }
    o.replaceChildren(...kids);
    this.updateUndo(); this.updatePager();
  }

  navControls() {
    return [
      h('button', { class: 'ib', onclick: () => this.zoomStep(1 / 1.25), 'aria-label': 'Zoom out', title: 'Zoom out' }, iconEl('minus', 20)),
      h('button', { class: 'ib', onclick: () => { this.fit(); }, 'aria-label': 'Fit page', title: 'Fit page' }, iconEl('fit', 20)),
      h('button', { class: 'ib', onclick: () => this.zoomStep(1.25), 'aria-label': 'Zoom in', title: 'Zoom in' }, iconEl('plus', 20)),
      h('button', { class: 'zoom-pct', onclick: () => this.fit(), 'aria-label': 'Back to fit', title: 'Back to the whole page' }, '100%'),
      h('span', { class: 'sep' }),
      h('div', { class: 'pg-nav' },
        h('button', { class: 'ib', onclick: () => this.goPage(-1), 'aria-label': 'Previous page', title: 'Previous page' }, iconEl('left', 20)),
        h('span', { class: 'pg-num', 'aria-live': 'polite' }, ''),
        h('button', { class: 'ib', onclick: () => this.goPage(1), 'aria-label': 'Next page', title: 'Next page' }, iconEl('right', 20))),
    ];
  }

  updatePager() {
    if (!this.el) return; for (const e of this.el.querySelectorAll('.pg-num')) e.textContent = this.pagerText();
  }
  // ---- bookmarks: pages the teacher marks to come back to, and the page a board was left on
  toggleBookmark(pg = this.page) {
    if (!pg || !this.isTeacher) return;
    const val = !pg.bookmarked; pg.bookmarked = val;
    const t = this.thumbs.get(pg.id); if (t && t.bm) t.bm.setAttribute('aria-pressed', String(val));
    this.drawBmRow();
    this.sb.from('pages').update({ bookmarked: val }).eq('id', pg.id).then(({ error }) => { if (error) { pg.bookmarked = !val; if (t && t.bm) t.bm.setAttribute('aria-pressed', String(!val)); this.drawBmRow(); toast('The bookmark was not saved.', 'bad'); } });
  }
  // the row of bookmarked page numbers at the top of the pages bar
  drawBmRow() {
    const host = this.bmHost; if (!host || !host.isConnected) return;
    const ps = this.store.pages, marked = ps.map((p, i) => [p, i]).filter(([p]) => p.bookmarked);
    host.replaceChildren(h('span', { class: 'bm-l' }, iconEl('bookmark', 14), 'Bookmarks'),
      ...(marked.length ? marked.map(([p, i]) => h('button', { class: 'chip', title: `Go to page ${i + 1}`, onclick: () => this.setPage(p.id, { user: true }) }, String(i + 1))) : [h('span', { class: 'bm-none' }, 'Tap the ribbon on a page to bookmark it')]));
  }
  pageKey() { return 'bem-lastpage-' + this.store.boardId + (this.isTeacher ? '-t' : '-s'); }
  resumeId(ps) {
    let id = this.isTeacher && this.store.board ? this.store.board.resume_page : null;
    try { id = id || localStorage.getItem(this.pageKey()); } catch (e) { /* fine */ }
    return id && ps.some(p => p.id === id) ? id : null;
  }
  rememberPage(id) {
    try { localStorage.setItem(this.pageKey(), id); } catch (e) { /* fine */ }
    if (this.isTeacher && this.store.board && this.store.board.resume_page !== id) {
      this.store.board.resume_page = id; clearTimeout(this._rp);
      this._rp = setTimeout(() => { this.sb.from('boards').update({ resume_page: id }).eq('id', this.store.boardId).then(() => {}, () => {}); }, 1500);
    }
  }

  // a colour you added, in "Edit" mode: tap the colour to change it, tap the small x to delete it
  editableColour(hex, cur, setCol, pal) {
    const save = () => saveRecent(this.recentColors);
    const inp = h('input', { type: 'color', class: 'sw-input', 'aria-label': 'Change this colour', value: hex.toLowerCase() });
    const swap = (from, to) => { const i = this.recentColors.indexOf(from); if (i >= 0) this.recentColors[i] = to; else this.recentColors.unshift(to); this.recentColors = this.recentColors.filter((x, k, a) => a.indexOf(x) === k).slice(0, 8); };
    let now = hex;
    inp.addEventListener('input', () => { if (this.copy && isRedish(inp.value)) return; swap(now, inp.value); if (cur === now) setCol(inp.value); now = inp.value; inp.parentElement.style.background = inp.value; });
    inp.addEventListener('change', () => {
      if (this.copy && isRedish(inp.value)) { toast('Red is kept for your teacher. Please choose another colour.', 'bad'); }
      save(); this.renderOpts();
    });
    const del = h('button', { type: 'button', class: 'sw-del', 'aria-label': 'Delete this colour', title: 'Delete this colour', onclick: e => {
      e.stopPropagation(); this.recentColors = this.recentColors.filter(x => x !== hex); save();
      if (cur === hex) setCol(pal[0][1]);
      this.renderOpts();
    } }, '×');
    const sw = h('label', { class: 'sw', style: { background: hex }, title: 'Change this colour' }, inp);
    return h('span', { class: 'sw-wrap' }, sw, del);
  }
  stampCol(k) { return this.stampColors[k] || STAMP_COLORS[k] || null; }
  stampPreview(k) {
    const c = document.createElement('canvas'); c.width = 96; c.height = 56; c.style.width = '48px'; c.style.height = '28px';
    const ctx = c.getContext('2d'); ctx.scale(2, 2);
    drawObject(ctx, { type: 'stamp', data: { k, c: this.stampCol(k), x: 24, y: 14, s: k === 'good' || k === 'try' ? 17 : 24 } });
    return c;
  }

  // ---- pictures
  pickPicture() { if (this.locked) return toast('Writing is locked by your teacher.', 'bad'); this.fileInput.value = ''; this.fileInput.click(); }
  async addPicture(file) {
    if (this.locked) return toast('Writing is locked by your teacher.', 'bad');
    if (!this.page) return;
    let have = 0; for (const o of this.store.objs.values()) if (o.type === 'image' && !o.deleted && this.store.canEdit(o)) have++;
    if (have >= 10) return toast('You can add up to 10 pictures. Erase one first.', 'bad');
    let pic; try { pic = await pictureFromFile(file); } catch (e) { return toast(e.message || 'This picture cannot be used.', 'bad'); }
    const r = this.stage.getBoundingClientRect(), sr = this.sheet.getBoundingClientRect(), k = 1000 / sr.width;
    const c = this.toPage({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
    const w0 = Math.max(120, Math.min(480, r.width * k * 0.5)), h0 = w0 * pic.h / pic.w;
    const x = Math.round(Math.min(Math.max(0, c.x - w0 / 2), 1000 - w0)), y = Math.round(Math.max(0, Math.min(c.y - h0 / 2, this.page.h - h0)));
    const o = this.store.addObject('image', this.pageId, { src: pic.src, x, y, w: Math.round(w0), h: Math.round(h0) });
    this.pushUndo({ t: 'create', id: o.id });
    if (this.tool !== 'image') this.setTool('image');
    this.renderInk(); this.thumbDirty(this.pageId); this.selectImg(o.id);
  }
  selectImg(id) { this.imgSel = id; this.positionImgBox(); }
  // the frame and corner handle around the picked picture (in page units: the overlay is scaled with the page)
  positionImgBox() {
    this.positionSel();
    const b = this.imgBox; if (!b) return;
    const o = this.imgSel && this.store.objs.get(this.imgSel);
    if (!o || o.deleted || o.page_id !== this.pageId || (this.tool !== 'image' && this.tool !== 'sticker')) { b.hidden = true; return; }
    const d = o.data, s = this.view.s || 1;
    b.hidden = false;
    Object.assign(b.style, { left: d.x + 'px', top: d.y + 'px', width: d.w + 'px', height: d.h + 'px', borderWidth: 2 / s + 'px' });
    const hd = b.firstChild; hd.style.width = hd.style.height = 22 / s + 'px'; hd.style.right = hd.style.bottom = -11 / s + 'px'; hd.style.borderWidth = 2 / s + 'px';
  }

  // a sticker where the page was tapped
  placeSticker(p) {
    if (this.locked) return toast('Writing is locked by your teacher.', 'bad');
    let have = 0; for (const o of this.store.objs.values()) if (o.type === 'sticker' && !o.deleted && this.store.canEdit(o)) have++;
    if (have >= 120) return toast('That is a lot of stickers! Erase some first.', 'bad');
    const s = STICKER_SIZES[this.sizeIdx], x = Math.round(Math.min(Math.max(0, p.x - s / 2), 1000 - s)), y = Math.round(Math.max(0, Math.min(p.y - s / 2, (this.page ? this.page.h : 1400) - s)));
    const o = this.store.addObject('sticker', this.pageId, { k: this.stickerKind, x, y, w: s, h: s });
    this.pushUndo({ t: 'create', id: o.id });
    const ctx = this.cUnder.getContext('2d'); this.setT(ctx); drawObject(ctx, o);
    this.thumbDirty(this.pageId); this.selectImg(o.id);
  }

  placeStamp(p) {
    if (!this.isTeacher) return;
    const o = this.store.addObject('stamp', this.pageId, { k: this.stampKind, c: this.stampCol(this.stampKind), x: Math.round(p.x), y: Math.round(p.y), s: STAMP_SIZES[this.sizeIdx], ...(this.stampSee && this.stampKind !== 'star' ? { f: 2 } : {}) });
    this.pushUndo({ t: 'create', id: o.id });
    const ctx = (HLAYER(o) ? this.cHl : this.cInk).getContext('2d'); this.setT(ctx); drawObject(ctx, o);
    this.thumbDirty(this.pageId);
  }

  pagerText() { const i = this.store.pages.findIndex(p => p.id === this.pageId); return `${i + 1} / ${this.store.pages.length}`; }

  // ===================================================================== pages + view
  get page() { return this.store.pages.find(p => p.id === this.pageId); }

  setPage(id, { keepView = false, user = false } = {}) {
    const pg = this.store.pages.find(p => p.id === id); if (!pg) return;
    if (user && this.viewLocked) { toast('Your teacher is showing this page.'); return; }
    if (user) this.userMoved();
    this.commitEditor(); this.clearSel();
    this.pageId = id; this.rememberPage(id); this.cur = null; this.ghosts.clear(); this.laserPts = []; this.rectCache = null; this.clearStroke();
    this.sheet.style.width = '1000px'; this.sheet.style.height = pg.h + 'px';
    if (!keepView) { this.autoFit = true; this.fitNow(false); }
    this.qb = this.wantQ(); this.applyPlan(this.inkPlan()); this.renderBase(); this.renderInk(); this.renderLive();
    this.loadPageMm(pg); this.instr.fit(); this.instr.render();
    this.updatePager();
    this.store.track({ name: this.store.name, role: this.role, page: this.store.pages.indexOf(pg) + 1 });
    if (this.copy) this.store.setCurPage(this.store.pages.indexOf(pg) + 1);
    this.markThumbCurrent(); this.updateMyPageButtons();
    this.broadcastView(true);
  }
  // the Delete button of the pages list only shows on a page the student added themselves
  updateMyPageButtons() { if (!this.btnDelMine) return; const cur = this.store.pages.find(p => p.id === this.pageId); this.btnDelMine.hidden = !(cur && cur.owner_id); }

  // is the whole width of the page on the screen? (then a sideways swipe means "turn the page", not "move the page")
  fitsAcross() { const { w } = this.stageSize(); return 1000 * this.view.s <= w - this.insetLeft() - 24 + 1; }
  // go to the next or the previous page with a short slide, like paper; at the first or last page the sheet just nudges
  turnPage(dir, vertical = false) {
    const before = this.pageId; this.goPage(dir);
    const moved = this.pageId !== before;
    const from = vertical ? `0 ${dir * 70}px` : `${dir * 70}px 0`, nudge = vertical ? `0 ${-dir * 22}px` : `${-dir * 22}px 0`;
    try { this.sheet.animate(moved ? [{ translate: from, opacity: 0.25 }, { translate: '0 0', opacity: 1 }] : [{ translate: '0 0' }, { translate: nudge }, { translate: '0 0' }], { duration: moved ? 220 : 200, easing: 'ease-out' }); } catch (err) { /* older browsers: no slide */ }
  }
  // Scrolling past the end of a page turns it (down past the bottom = next page, up past the top = the one before):
  // how far the page was pushed beyond where it can go (+ = pushed up, towards the next page; - = pushed down, towards the previous one)
  overY(rawTy, s) {
    const pg = this.page; if (!pg) return 0;
    const { h } = this.stageSize(), top = this.insetTop(), bot = this.insetBottom(), pad = 12, ph = pg.h * s, availH = h - top - bot;
    const fits = ph <= availH - pad + 1, lo = fits ? top + (availH - ph) / 2 : h - bot - ph, hi = fits ? lo : top;
    return rawTy < lo ? lo - rawTy : rawTy > hi ? -(rawTy - hi) : 0;
  }
  // the page follows the finger a little beyond its edge, with a hint of what will happen when it is let go
  showOver(over) {
    const on = Math.abs(over) > 8, ready = Math.abs(over) >= OVER_TURN, ps = this.store.pages, i = ps.findIndex(p => p.id === this.pageId), dir = over > 0 ? 1 : -1, has = ps[i + dir];
    this.sheet.style.translate = on ? `0 ${-Math.sign(over) * Math.min(70, Math.abs(over) * 0.35)}px` : '';
    if (!on || !has) { if (this.overHint) { this.overHint.remove(); this.overHint = null; } return; }
    if (!this.overHint) { this.overHint = h('div', { class: 'over-hint', 'aria-hidden': 'true' }); this.stage.append(this.overHint); }
    this.overHint.className = 'over-hint ' + (dir > 0 ? 'next' : 'prev') + (ready ? ' ready' : '');
    this.overHint.textContent = ready ? (dir > 0 ? 'Let go: next page' : 'Let go: page before') : (dir > 0 ? 'Keep going: next page' : 'Keep going: page before');
  }
  clearOver() { this.showOver(0); }
  goPage(d) {
    const ps = this.store.pages, i = ps.findIndex(p => p.id === this.pageId), n = clamp(i + d, 0, ps.length - 1);
    if (ps[n] && ps[n].id !== this.pageId) this.setPage(ps[n].id, { user: true });
  }

  showEmpty() {
    this.sheet.style.display = 'none';
    this.empty = h('div', { class: 'banner', style: { top: '40%' } }, this.isTeacher ? 'This board has no pages yet. Open Pages and add some.' : 'Your teacher has not added any pages yet. Please wait.');
    this.stage.append(this.empty);
  }

  onPages() {
    const ps = this.store.pages;
    if (this.empty && ps.length) { this.empty.remove(); this.empty = null; this.sheet.style.display = ''; }
    if (!ps.length) { this.pageId = null; this.showEmpty(); this.renderPanel(); return; }
    if (!ps.some(p => p.id === this.pageId)) this.setPage(this.resumeId(ps) || ps[0].id);
    else if (this.page && this.sheet.style.height !== this.page.h + 'px') this.setPage(this.pageId);
    if (!this.isTeacher && this.following && this.remoteLast) this.onRemoteView(this.remoteLast, true);
    this.updatePager();
    this.renderPanel();
  }

  placePop() {
    if (!this.elOpts || !this.elTop) return;
    if (!this.dock) this.elOpts.style.top = (this.elTop.offsetHeight + 10) + 'px';
  }

  // ===================================================================== teaching room and answer key (live boards)
  onRoom() {
    if (this.btnRoom) { this.btnRoom.hidden = this.room.in; this.btnRoom.disabled = !!this.room.busy; this.btnEnd.hidden = !this.room.in; }
    if (this.room) this.el.classList.toggle('sharing', this.room.sharing);
    requestAnimationFrame(() => { this.fitTop(); this.placePop(); });
  }
  // a PDF from the Share window: its pages go to the end of this board, and everyone gets them
  async addPdf(file) {
    if (this.pdfBusy) return toast('The last PDF is still being added.');
    this.pdfBusy = true; toast('Adding the PDF pages…');
    try {
      const st = this.store, had = new Set(st.pages.map(p => p.id)), n = await addPagesToBoard(this.sb, st.boardId, st.pages.length ? Math.max(...st.pages.map(p => p.idx)) + 1 : 0, { source: 'pdf', files: [file] });
      toast(`${n} page${n === 1 ? '' : 's'} added.`, 'ok'); await st.resync(); st.sendResync();
      const first = st.pages.find(p => !had.has(p.id)); if (first) this.setPage(first.id);
    } catch (e) { toast(friendlyError(e), 'bad'); }
    finally { this.pdfBusy = false; }
  }
  keyButton(cls = 'btn sm') { return h('button', { class: cls + ' ak-open', 'aria-pressed': String(!!this.key), title: 'Answer key: only you see it', 'aria-label': 'Answer key', onclick: () => this.toggleKey() }, iconEl('key', 22), h('span', { class: 'lbl' }, 'Answer key')); }
  async toggleKey() {
    if (!this.isTeacher || !this.room || this.keyBusy) return;
    if (this.key) { this.key.close(); return; }
    this.keyBusy = true;
    try {
      const { AnswerKey } = await import('./answerkey.js');        // loaded only here, so a student's page never holds any of it
      if (!this.el.isConnected) return;
      this.key = new AnswerKey({ onResize: () => this.onResize(), onClose: () => { this.key = null; this.showKey(false); } });
      this.el.append(this.key.el); this.showKey(true); this.key.pickFromLibrary();
    } catch (e) { console.error(e); toast('The answer key could not open. Check your internet and try again.', 'bad'); }
    finally { this.keyBusy = false; }
  }
  // wide screens: side by side. Narrow screens: one of the two, picked with the tabs.
  showKey(front) {
    this.el.classList.toggle('has-key', !!this.key); this.el.classList.toggle('key-front', !!this.key && front);
    this.keyTabs.hidden = !this.key;
    this.keyTabs.replaceChildren(...[['Board', false], ['Answer key', true]].map(([label, v]) => h('button', { 'aria-pressed': String(front === v), onclick: () => this.showKey(v) }, label)));
    for (const b of this.el.querySelectorAll('.ak-open')) b.setAttribute('aria-pressed', String(!!this.key));
    setTimeout(() => this.onResize(), 30);
  }

  onResize() { this.rectCache = null; this.placePop(); if (this.dock && (this.dockBottom !== this.el.classList.contains('dock-bottom') || this.palOpen !== this.wasPal)) { this.wasPal = this.palOpen; this.drawDock(); this.renderOpts(); } if (!this.isTeacher && this.following && this.remoteLast && this.page) { this.applyRemoteView(this.remoteLast, true); return; } if (this.autoFit && this.page) { this.fitNow(false); this.applyView(); } }

  stageSize() { return { w: this.stage.clientWidth || 800, h: this.stage.clientHeight || 600 }; }

  insetLeft() { return !this.dock || this.dockBottom ? 0 : this.elOpts.hidden || this.elOpts.classList.contains('wide') ? 54 : 58 + (this.elOpts.offsetWidth || 0); }       // the toolbar at the left edge: the page starts beside it
  insetBottom() { return this.dock && this.dockBottom ? 112 : 62; }   // room under the page for the zoom and page buttons, so they never hide the writing
  insetTop() {   // room for the floating colour panel
    if (this.dock) return 10;
    const narrow = this.stage && this.stage.clientWidth < 720;
    if (!narrow) return 58;
    return this.elOpts && !this.elOpts.hidden ? Math.min(110, this.elOpts.offsetHeight + 14) : 10;
  }

  fitScale() { const { w, h } = this.stageSize(), pg = this.page; if (!pg) return 1; const pad = w < 600 ? 8 : 20; return Math.max(MIN_S, Math.min((w - this.insetLeft() - pad * 2) / 1000, (h - pad * 2 - this.insetTop() - this.insetBottom()) / pg.h)); }

  fitNow() {
    const pg = this.page; if (!pg) return;
    const { w, h } = this.stageSize(), s = this.fitScale(), top = this.insetTop(), bot = this.insetBottom(), L = this.insetLeft();
    this.view = { s, tx: L + (w - L - 1000 * s) / 2, ty: Math.max(12, top + (h - top - bot - pg.h * s) / 2) };
  }
  fit() { if (this.viewLocked) return; this.userMoved(); this.autoFit = true; this.fitNow(); this.applyView(); }

  // The page stays whole and centred: you cannot zoom out past "fit", and when it is smaller than the screen it cannot be pushed around.
  // Zoomed in, it can only move until its edges reach the edges of the screen.
  clampView() {
    const pg = this.page; if (!pg) return;
    const { w, h } = this.stageSize(), v = this.view, top = this.insetTop(), bot = this.insetBottom(), pad = 12, fit = this.fitScale(), L = this.insetLeft();
    v.s = clamp(v.s, fit, Math.max(fit, MAX_S));
    const pw = 1000 * v.s, ph = pg.h * v.s, availH = h - top - bot;
    v.tx = pw <= w - L - 2 * pad + 1 ? L + (w - L - pw) / 2 : clamp(v.tx, w - pw - pad, L + pad);
    v.ty = ph <= availH - pad + 1 ? top + (availH - ph) / 2 : clamp(v.ty, h - bot - ph, top);
    this.zoomPct = Math.round(v.s / fit * 100);
    if (this.el) for (const e of this.el.querySelectorAll('.zoom-pct')) e.textContent = this.zoomPct + '%';
  }

  applyView(fromRemote = false) {
    this.rectCache = null;
    this.clampView();
    const v = this.view;
    this.sheet.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.s})`;
    this.sheet.style.borderWidth = Math.max(1, 1 / v.s) + 'px';
    this.positionImgBox();
    this.scheduleQuality();
    if (this.instr && this.instr.any() || (this.instr && this.instr.remote)) { if (!this._ir) { this._ir = true; requestAnimationFrame(() => { this._ir = false; this.instr.render(); }); } }
    if (!fromRemote) this.broadcastView();
  }

  zoomAt(f, cx, cy) {
    const v = this.view, ns = clamp(v.s * f, MIN_S, MAX_S), k = ns / v.s;
    v.tx = cx - (cx - v.tx) * k; v.ty = cy - (cy - v.ty) * k; v.s = ns;
    this.autoFit = false; this.applyView();
  }
  zoomStep(f) { if (this.viewLocked) return; this.userMoved(); const { w, h } = this.stageSize(); this.zoomAt(f, w / 2, h / 2); }

  wantQ() {
    const pg = this.page; if (!pg) return 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const maxQ = Math.min(3, Math.sqrt(9e6 / (1000 * pg.h)));
    return clamp(Math.ceil(this.view.s * dpr * 2) / 2, 1, Math.max(1, maxQ));
  }
  // The writing layers are as sharp as the screen can show. Zoomed in far, they cover only the part of the page that is on the screen (and a margin around it),
  // so the ink stays crisp however far the page is zoomed. The page picture underneath keeps its own, coarser resolution.
  visRect() {
    const { w, h } = this.stageSize(), v = this.view, pg = this.page;
    return { x0: Math.max(0, -v.tx / v.s), y0: Math.max(0, -v.ty / v.s), x1: Math.min(1000, (w - v.tx) / v.s), y1: Math.min(pg.h, (h - v.ty) / v.s) };
  }
  inkPlan() {
    const pg = this.page, BUD = 8e6;
    if (!pg) return { q: 1, reg: { x: 0, y: 0, w: 1000, h: 1000 }, full: true };
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5), want = clamp(Math.ceil(this.view.s * dpr * 2) / 2, 1, 4);
    if (1000 * pg.h * want * want <= BUD) return { q: want, reg: { x: 0, y: 0, w: 1000, h: pg.h }, full: true };
    const vr = this.visRect(), mx = (vr.x1 - vr.x0) * 0.4, my = (vr.y1 - vr.y0) * 0.4;
    const x0 = Math.max(0, Math.floor(vr.x0 - mx)), y0 = Math.max(0, Math.floor(vr.y0 - my)), x1 = Math.min(1000, Math.ceil(vr.x1 + mx)), y1 = Math.min(pg.h, Math.ceil(vr.y1 + my));
    const reg = { x: x0, y: y0, w: Math.max(50, x1 - x0), h: Math.max(50, y1 - y0) };
    const q = Math.max(1, Math.min(want, Math.floor(Math.sqrt(BUD / (reg.w * reg.h)) * 4) / 4));
    return { q, reg, full: false };
  }
  covers(reg, vr, m) {
    const pg = this.page;
    return (reg.x <= 0 || reg.x <= vr.x0 - m) && (reg.y <= 0 || reg.y <= vr.y0 - m) && (reg.x + reg.w >= 1000 || reg.x + reg.w >= vr.x1 + m) && (reg.y + reg.h >= pg.h || reg.y + reg.h >= vr.y1 + m);
  }
  applyPlan(pl) { this.q = pl.q; this.reg = pl.reg; this.regFull = pl.full; this.sizeCanvases(); }
  setT(ctx) { const q = this.q; ctx.setTransform(q, 0, 0, q, -this.reg.x * q, -this.reg.y * q); }
  scheduleQuality() {
    this.checkRegion();
    clearTimeout(this.qTimer);
    this.qTimer = setTimeout(() => this.replan(), 220);
  }
  // moving a zoomed page past the edge of the sharp window: refresh it at once, even while the page is still moving
  checkRegion() {
    if (this.regFull || this.regT || !this.page) return;
    const vr = this.visRect();
    if (this.covers(this.reg, vr, 0.06 * (vr.x1 - vr.x0))) return;
    this.regT = setTimeout(() => { this.regT = 0; this.replan(); }, 70);
  }
  replan() {
    if (!this.page) return;
    const qb = this.wantQ();
    const pl = this.inkPlan(), vr = this.visRect();
    const keep = Math.abs(pl.q - this.q) < 0.01 && pl.full === this.regFull && (pl.full || this.covers(this.reg, vr, 0.06 * (vr.x1 - vr.x0)));
    if (qb === this.qb && keep) return;
    const baseChanged = qb !== this.qb; this.qb = qb;
    this.applyPlan(pl);                                  // (this also resizes the page picture when its own resolution changed)
    if (baseChanged) this.renderBase();
    this.renderInk(); this.renderLive();
  }
  sizeCanvases() {
    const pg = this.page; if (!pg) return;
    this.cBase.width = Math.round(1000 * this.qb); this.cBase.height = Math.round(pg.h * this.qb);
    const r = this.reg, W = Math.round(r.w * this.q), H = Math.round(r.h * this.q);
    for (const c of [this.cUnder, this.cHl, this.cInk, this.cStroke, this.cLive]) {
      c.width = W; c.height = H;
      c.style.left = r.x + 'px'; c.style.top = r.y + 'px'; c.style.width = r.w + 'px'; c.style.height = r.h + 'px';
    }
    this.strokeIdx = 1;
  }

  async loadPageMm(pg) {
    if (pg.kind !== 'pdf' || this.pageMm[pg.id]) return;
    try { this.pageMm[pg.id] = await pdfPageMm(this.sb, pg.file_path, pg.pdf_page); if (this.pageId === pg.id) this.instr.render(); } catch (e) { /* default A4 */ }
  }

  // ---- instruments (protractor, ruler, compass)
  penWidth() { return this.inkSizes[this.sizeIdx]; }
  // the compass draws a circle or an arc: it becomes an ordinary pen stroke (so it can be undone, erased, moved by the teacher, and seen live)
  addCompassArc(cx, cy, R, a0, sweep) {
    if (!this.page || (this.locked && !this.isTeacher)) { toast('Writing is locked by your teacher.', 'bad'); return; }
    const n = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 90))), p = [];
    for (let i = 0; i <= n; i++) { const t = a0 + sweep * i / n; p.push(cx + R * Math.cos(t), cy + R * Math.sin(t)); }
    if (Math.abs(sweep) >= 2 * Math.PI - 1e-6) { p[p.length - 2] = p[0]; p[p.length - 1] = p[1]; }   // a full circle closes exactly
    this.cur = { id: uuid(), type: 'pen', page_id: this.pageId, deleted: false, data: { c: this.color, s: this.inkSizes[this.sizeIdx], pr: 0, p: p.map(v => Math.round(v * 20) / 20) } };
    this.sentTo = 0; this.curByPen = false; this.finishCur();
  }
  onInstrChange(state) {
    if (!(this.isTeacher && !this.assign && this.instr.sharing)) return;
    if (!this._si) this._si = throttle(s => this.store.sendInstr(s), 60);
    this._si(state);
  }
  // the protractor and ruler are shown to the class whenever "students can see me" is on
  syncInstrShare() {
    if (!(this.isTeacher && !this.assign && !this.review)) return;
    const on = !this.privateMode; this.instr.sharing = on; clearInterval(this.shareTimer);
    if (on) { this.store.sendInstr(this.instr.shared()); this.shareTimer = setInterval(() => { if (!this.privateMode) this.store.sendInstr(this.instr.shared()); }, 4000); }
    else this.store.sendInstr({ page: this.pageId, protractor: null, ruler: null, compass: null });
  }
  // ---- the teacher works in private (nothing she writes, draws, places or points at is seen by the students) or in the open
  renderPrivBtn() {
    if (!this.btnPriv) return;
    const priv = !!this.privateMode, n = this.store.hiddenIds().length;
    this.btnPriv.setAttribute('aria-pressed', String(priv));
    this.btnPriv.classList.toggle('on', priv);
    this.btnPriv.replaceChildren(iconEl(priv ? 'eyeoff' : 'eye', 22), h('span', { class: 'lbl' }, priv ? 'Private' : 'Students see'));
    const why = priv ? `Private: students cannot see what you write or do${n ? ` (${n} private mark${n === 1 ? '' : 's'})` : ''}. Tap to let them see.` : 'Students see everything you write, draw, place and point at. Tap to work in private.';
    this.btnPriv.title = why; this.btnPriv.setAttribute('aria-label', why);
    if (this.elPrivTag) { this.elPrivTag.hidden = !priv; }
  }
  async setPrivate(on) {
    if (!this.isTeacher) return;
    this.commitEditor(); this.privateMode = this.store.privateMode = on;
    this.syncInstrShare(); this.renderPrivBtn(); requestAnimationFrame(() => this.fitTop());
    if (on) { toast('Private: students cannot see what you do now.', 'ok'); return; }
    const n = this.store.hiddenIds().length;
    if (n) {
      const ok = await confirmDialog({ title: 'Show your private work to the students?', text: `You made ${n} mark${n === 1 ? '' : 's'} while students could not see. Show ${n === 1 ? 'it' : 'them'} now?`, confirmLabel: 'Show to students' });
      if (ok) { try { await this.store.publishHidden(); toast('Students can see it now.', 'ok'); } catch (e) { toast(friendlyError(e), 'bad'); } }
      else toast('They stay private. Students see what you do from now on.', 'ok');
    } else toast('Students can see what you do.', 'ok');
    this.renderPrivBtn();
  }

  // ===================================================================== rendering
  async renderBase() {
    const pg = this.page; if (!pg) return;
    const tok = ++this.baseTok, c = this.cBase, ctx = c.getContext('2d'), q = this.qb;
    ctx.setTransform(q, 0, 0, q, 0, 0);
    if (pg.kind === 'blank' || pg.kind === 'lined' || pg.kind === 'grid') { drawPatternBase(ctx, pg.kind, 1000, pg.h); this.loadingEl.hidden = true; return; }
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1000, pg.h);
    this.loadingEl.hidden = false; this.loadingEl.textContent = 'Loading page…';
    try {
      if (pg.kind === 'pdf') {
        const cv = await renderPdfPage(this.sb, pg.file_path, pg.pdf_page, c.width);
        if (tok !== this.baseTok) return;
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(cv, 0, 0, c.width, c.height);
      } else {
        const im = await getImage(this.sb, pg.file_path);
        if (tok !== this.baseTok) return;
        ctx.imageSmoothingQuality = 'high'; ctx.drawImage(im, 0, 0, 1000, pg.h);
      }
      this.loadingEl.hidden = true;
    } catch (e) {
      console.error(e);
      if (tok === this.baseTok) { this.loadingEl.hidden = false; this.loadingEl.textContent = 'Could not load this page. Check your connection.'; setTimeout(() => { if (tok === this.baseTok) this.renderBase(); }, 4000); }
    }
  }

  renderInk() {
    if (!this.pageId) return;
    const ctx = this.cInk.getContext('2d'), uctx = this.cUnder.getContext('2d'), hctx = this.cHl.getContext('2d'), q = this.q;
    for (const [c, x] of [[this.cInk, ctx], [this.cUnder, uctx], [this.cHl, hctx]]) { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); this.setT(x); }
    const fp = this.focusPerson, list = this.store.pageObjects(this.pageId).filter(o => !o.deleted && o.id !== this.hiddenId);
    const opt = o => (fp && o.participant_id !== fp ? { alpha: 0.18 } : undefined);
    for (const o of list) if (DECOR(o)) drawObject(uctx, o, opt(o));                       // pictures, stickers and tape at the bottom,
    for (const o of list) if (HLAYER(o)) drawObject(hctx, o, opt(o));       // then highlighting (its own layer, multiplied onto the paper),
    for (const o of list) if (!UNDER(o)) drawObject(ctx, o, opt(o));                        // and the writing on top
    this.positionImgBox();
  }
  scheduleInk() { if (this.inkQueued) return; this.inkQueued = true; requestAnimationFrame(() => { this.inkQueued = false; this.renderInk(); }); }

  tipBox(cur, pred) {
    const d = cur.data, st = d.pr ? 3 : 2, p = d.p, n = p.length / st, q = this.q, c = this.cLive; if (!n) return null;
    const xs = [p[(n - 1) * st]], ys = [p[(n - 1) * st + 1]];
    if (n >= 2) { xs.push(p[(n - 2) * st]); ys.push(p[(n - 2) * st + 1]); }
    if (pred) for (const t of pred) { xs.push(t.x); ys.push(t.y); }
    const pad = d.s * 1.6 + 4, rx = this.reg.x, ry = this.reg.y, x0 = Math.max(0, Math.floor((Math.min(...xs) - pad - rx) * q)), y0 = Math.max(0, Math.floor((Math.min(...ys) - pad - ry) * q));
    return { x: x0, y: y0, w: Math.max(1, Math.min(c.width, Math.ceil((Math.max(...xs) + pad - rx) * q)) - x0), h: Math.max(1, Math.min(c.height, Math.ceil((Math.max(...ys) + pad - ry) * q)) - y0) };
  }
  requestLive() { if (this.liveQueued) return; this.liveQueued = true; requestAnimationFrame(() => { this.liveQueued = false; this.renderLive(); }); }

  // low-latency 2D contexts (where the browser supports it) for the stroke that is being drawn right now
  liveCtx() { if (!this._lctx) { try { this._lctx = this.cLive.getContext('2d', { desynchronized: true }); } catch (e) { this._lctx = this.cLive.getContext('2d'); } } return this._lctx; }
  strokeCtx() { if (!this._sctx) { try { this._sctx = this.cStroke.getContext('2d', { desynchronized: true }); } catch (e) { this._sctx = this.cStroke.getContext('2d'); } } return this._sctx; }
  clearStroke() {
    const sc = this.strokeCtx(); sc.setTransform(1, 0, 0, 1, 0, 0); sc.clearRect(0, 0, this.cStroke.width, this.cStroke.height);
    this.strokeIdx = 1; this.strokeDirty = false; this.pred = null; this.cStroke.style.opacity = ''; this.cStroke.style.zIndex = '4'; this.cStroke.style.mixBlendMode = '';
  }

  renderLive() {
    const c = this.cLive, ctx = this.liveCtx(), q = this.q, now = performance.now();
    // while one line is being written and nothing else is moving, only the small patch around the tip is cleared and redrawn (a big canvas is slow to clear every frame)
    const simple = !!this.cur && (this.cur.type === 'pen' || this.cur.type === 'highlighter') && !this.ghosts.size && !this.laserPts.length && !this.hoverPt;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (simple && this._tipBox) ctx.clearRect(this._tipBox.x, this._tipBox.y, this._tipBox.w, this._tipBox.h); else ctx.clearRect(0, 0, c.width, c.height);
    this._tipBox = null;
    if (!this.pageId) return;
    this.setT(ctx);
    let again = false;
    for (const [id, g] of this.ghosts) {
      if (now - g.t > 15000) { this.ghosts.delete(id); continue; }
      if (g.page_id === this.pageId) { drawObject(ctx, g); again = again || now - g.t < 15000; }
    }
    if (this.ghosts.size) again = true;
    if (this.cur) {
      if (this.cur.type === 'pen' || this.cur.type === 'highlighter') {
        // the finished part goes onto the stroke canvas once; only the tip is redrawn each frame
        const sc = this.strokeCtx(); this.setT(sc);
        this.cStroke.style.opacity = this.cur.type === 'highlighter' ? '0.55' : '';
        this.cStroke.style.zIndex = this.cur.type === 'highlighter' ? '2' : '4'; this.cStroke.style.mixBlendMode = this.cur.type === 'highlighter' ? 'multiply' : '';      // highlighting stays under the pen even while it is being drawn
        this.strokeIdx = strokeInc(sc, this.cur, this.strokeIdx); this.strokeDirty = true;
        strokeTip(ctx, this.cur, this.pred);
        if (simple) this._tipBox = this.tipBox(this.cur, this.pred);
      } else drawObject(ctx, this.cur);
    } else if (this.strokeDirty) this.clearStroke();
    // laser (sizes are in screen pixels, so the pointer stays small however far the page is zoomed)
    this.laserPts = this.laserPts.filter(p => now - p.t < 900);
    const k = 1 / (this.view.s || 1);
    if (this.laserPts.length) {
      const L = this.laserPts, last = L[L.length - 1];
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let i = 1; i < L.length; i++) {
        const a = 1 - (now - L[i].t) / 900;
        ctx.strokeStyle = `rgba(220,38,38,${Math.max(0, a) * 0.8})`; ctx.lineWidth = 3.5 * k;
        ctx.beginPath(); ctx.moveTo(L[i - 1].x, L[i - 1].y); ctx.lineTo(L[i].x, L[i].y); ctx.stroke();
      }
      const fade = clamp(1 - (now - last.t) / 900, 0, 1);
      ctx.fillStyle = `rgba(220,38,38,${fade})`; ctx.beginPath(); ctx.arc(last.x, last.y, 5.5 * k, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(255,255,255,${fade})`; ctx.lineWidth = 1.5 * k; ctx.stroke();
      again = true;
    }
    // the teacher's mouse (or hovering pencil) while not writing: a small ring that follows it
    if (this.hoverPt && now - this.hoverPt.t > 4000) this.hoverPt = null;
    if (this.hoverPt) {
      const hp = this.hoverPt, f = clamp(1 - (now - hp.t - 3000) / 1000, 0, 1);
      ctx.fillStyle = `rgba(37,99,235,${0.28 * f})`; ctx.strokeStyle = `rgba(37,99,235,${0.95 * f})`; ctx.lineWidth = 1.8 * k;
      ctx.beginPath(); ctx.arc(hp.x, hp.y, 6 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = `rgba(255,255,255,${f})`; ctx.beginPath(); ctx.arc(hp.x, hp.y, 1.6 * k, 0, Math.PI * 2); ctx.fill();
      again = true;
    }
    if (again || this.cur) this.requestLive();
  }

  // ===================================================================== store events
  onObjects(pids, id) {
    if (id) {
      this.ghosts.delete(id);
      const o = this.store.objs.get(id);
      if (this.copy && o && o.is_feedback && !o.deleted && Date.now() - this.lastFeedbackToast > 60000) { this.lastFeedbackToast = Date.now(); toast('Your teacher wrote feedback on your work.', 'ok'); }
    }
    if (pids.includes(this.pageId)) { this.scheduleInk(); if (this.ghosts.size) this.requestLive(); }
    for (const p of pids) this.thumbDirty(p);
  }

  onBoard(first = false) {
    const b = this.store.board;
    if (!first) { this.renderRail(); this.renderOpts(); }
    this.syncFollow(true);
    if (this.locked && this.tool !== 'move') this.setTool('move');
    this.updateTopState();
    if (this.panel === 'people') this.renderPanel();
  }

  get viewLocked() { const f = (this.store.board && this.store.board.follow) || {}; return !this.isTeacher && !this.assign && !!f.on && !!f.lock; }
  // a student: the teacher's follow settings changed (or only the teacher's view moved)
  syncFollow(full = false) {
    if (this.isTeacher || this.assign) return;
    const f = this.store.board.follow || {};
    if (f.on) {
      const fresh = f.seq !== this.followSeq;
      if (fresh) { this.followSeq = f.seq; this.following = true; this.lastT = 0; this.lastKey = ''; }
      if (f.lock && !this.following) this.following = true;
      if (this.following && (fresh || f.t)) this.onRemoteView(f, fresh);
    } else { this.following = false; this.followSeq = null; this.remoteLast = null; }
    if (full) return;
    this.updateTopState();
  }

  userMoved() { if (!this.isTeacher && this.following && !this.viewLocked) { this.following = false; this.updateTopState(); } }
  rejoinTeacher() { const f = this.store.board.follow || {}; this.following = true; this.lastKey = ''; this.applyRemoteView(this.remoteLast || f, true); this.updateTopState(); }

  // the newest view from the teacher wins: older or repeated messages (a late database copy, a message that arrived out of order) are ignored
  onRemoteView(v, force = false) {
    if (this.isTeacher || !this.following || !v || !v.page || !v.vw) return;
    const t = v.t || 0;
    if (t && t <= this.lastT && !force) return;
    if (t) this.lastT = Math.max(this.lastT, t);
    this.remoteLast = v;
    this.pendV = v; this.pendForce = this.pendForce || force;
    if (this.rafR) return;
    if (document.hidden) { this.pendV = null; this.pendForce = false; this.applyRemoteView(v, force); return; }     // (a hidden tab gets no screen refreshes: do it now)
    this.rafR = requestAnimationFrame(() => {      // at most once per screen refresh, always the newest view
      this.rafR = 0; const pv = this.pendV, pf = this.pendForce; this.pendV = null; this.pendForce = false;
      if (this.following && pv) this.applyRemoteView(pv, pf);
    });
  }

  applyRemoteView(v, force = false) {
    if (!v || !v.page || !v.vw) return;
    if (!this.store.pages.some(p => p.id === v.page)) return;
    const key = [v.page, v.cx, v.cy, v.vw, v.vh].map(x => typeof x === 'number' ? Math.round(x * 10) : x).join('|');
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    if (v.page !== this.pageId) this.setPage(v.page, { keepView: true });
    const pg = this.store.pages.find(p => p.id === v.page), { w, h } = this.stageSize(), top = this.insetTop(), bot = this.insetBottom(), ah = Math.max(60, h - top - bot);
    // show exactly the part of the page the teacher is looking at; a screen of another shape shows all of it, as large as fits
    const iw = Math.max(50, v.vw), ih = Math.max(50, v.vh);
    const L = this.insetLeft(), s = clamp(Math.min((w - L) / iw, ah / ih), MIN_S, MAX_S);
    this.view = { s, tx: L + (w - L) / 2 - v.cx * s, ty: top + ah / 2 - v.cy * s };
    this.autoFit = false; this.applyView(true);
  }

  // what the teacher sees right now: the page, the middle of the area in view, and how much of the page is in view (the part under the buttons is not counted)
  currentViewPayload() {
    const { w, h } = this.stageSize(), v = this.view, top = this.insetTop(), bot = this.insetBottom(), ah = Math.max(60, h - top - bot), L = this.insetLeft();
    this.vt = Math.max(Date.now(), (this.vt || 0) + 1);
    return { page: this.pageId, cx: (L + (w - L) / 2 - v.tx) / v.s, cy: (top + ah / 2 - v.ty) / v.s, vw: (w - L) / v.s, vh: ah / v.s, t: this.vt };
  }

  broadcastView(now = false) {
    if (!this.isTeacher || this.assign || !this.fl.on || !this.pageId) return;
    if (!this.sendViewT) this.sendViewT = throttle(() => { if (this.fl.on) this.store.sendView(this.currentViewPayload()); }, 33);
    if (now) this.store.sendView(this.currentViewPayload()); else this.sendViewT();
    if (!this.saveViewD) this.saveViewD = debounce(() => this.saveFollow(), 1200);
    if (now) this.saveFollow(); else this.saveViewD();
  }

  // the saved copy (for a student who arrives later or reconnects)
  async saveFollow() {
    if (!this.fl.on) return;
    const f = { ...this.fl, ...this.currentViewPayload() };
    this.store.board.follow = f;
    const { error } = await this.sb.from('boards').update({ follow: f }).eq('id', this.store.boardId);
    if (error) console.warn(error);
  }

  followDialog() {
    const cur = this.fl.on ? (this.fl.lock ? 'lock' : 'follow') : 'off';
    const opt = (mode, title, text) => h('button', { class: 'btn ' + (cur === mode ? 'primary' : ''), style: { display: 'block', width: '100%', textAlign: 'left', marginBottom: '10px', padding: '12px 16px' }, onclick: () => { m.close(); this.setFollow(mode); } },
      h('b', { style: { display: 'block', fontSize: '18px' } }, title + (cur === mode ? '  (now)' : '')), h('span', { style: { fontWeight: 400, fontSize: '15px' } }, text));
    const m = modal({ title: 'Students see my screen', body: h('div', null,
      opt('follow', 'Follow me', 'Students see what you see: the page, zoom and moving around. They can look away and tap "Back to teacher" to come back.'),
      opt('lock', 'Exactly my screen (locked)', 'Students cannot zoom, move or turn the page. They always see your view while you teach.'),
      opt('off', 'Off', 'Students look around freely.')) });
  }

  async setFollow(mode) {
    const on = mode !== 'off';
    this.fl = { on, lock: mode === 'lock', seq: Date.now() };
    this.updateTopState();
    const f = { ...this.fl, ...this.currentViewPayload() };
    this.store.board.follow = f;
    const { error } = await this.sb.from('boards').update({ follow: f }).eq('id', this.store.boardId);
    if (error) toast(friendlyError(error), 'bad');
    else toast(mode === 'lock' ? 'Students now see exactly your screen. They cannot move it.' : on ? 'Students now see what you see. They can tap "Back to teacher" after looking away.' : 'Students can look around freely again.');
    if (on) this.store.sendView(this.currentViewPayload());
  }

  async toggleLock() {
    const b = this.store.board, val = !b.locked; b.locked = val; this.updateTopState();
    const { error } = await this.sb.from('boards').update({ locked: val }).eq('id', b.id);
    if (error) { b.locked = !val; this.updateTopState(); toast(friendlyError(error), 'bad'); }
    else toast(val ? 'Student writing is locked.' : 'Students can write again.');
  }

  // ===================================================================== live strokes from others
  onLive(p) {
    if (!p || !p.id) return;
    let g = this.ghosts.get(p.id);
    if (!g) { g = { id: p.id, page_id: p.pid, type: p.type, data: { c: p.c, s: p.s, pr: p.pr ? 1 : 0, p: [] }, deleted: false, t: 0 }; this.ghosts.set(p.id, g); }
    g.t = performance.now();
    if (p.shape) g.data = p.shape; else if (p.add) g.data.p.push(...p.add);
    if (p.pid === this.pageId) this.requestLive();
  }

  onLaser(p) {
    if (!p || p.page !== this.pageId) return;
    if (p.off) { this.laserPts = []; this.hoverPt = null; this.requestLive(); return; }
    if (p.hv) { this.hoverPt = { x: p.x, y: p.y, t: performance.now() }; this.requestLive(); return; }
    this.laserPts.push({ x: p.x, y: p.y, t: performance.now() });
    this.requestLive();
  }

  onPresence(state) {
    this.online.clear();
    for (const [key, metas] of Object.entries(state)) { const m = metas[metas.length - 1]; this.online.set(key, m); }
    if (this.isTeacher) {
      const n = [...this.online.values()].filter(m => m.role === 'student').length;
      const c = this.btnPeople && this.btnPeople.querySelector('.cnt'); if (c) c.textContent = n;
      if (this.panel === 'people') this.renderPanel();
    }
  }

  // ===================================================================== pointer handling
  toPage(e) {
    const r = this.rectCache || (this.rectCache = this.sheet.getBoundingClientRect()), k = 1000 / r.width;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
  }
  stagePt(e) { const r = this.stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  onDown(e) {
    if (!this.page) return;
    if (this.isTeacher && !this.assign && this.tool !== 'laser' && !e.target.closest('.zoom-pill, .sel-bar')) { this._hvOff = true; this.store.sendLaser({ page: this.pageId, off: true }); }     // writing starts: the pointer ring goes away (the writing itself shows)
    if (e.target.closest('.text-editor, .banner')) return;
    if (e.pointerType === 'mouse' && e.button > 1) return;
    if (this.endT) {
      const near = e.pointerType === 'touch' && this.lastEnd && Math.hypot(e.clientX - this.lastEnd.x, e.clientY - this.lastEnd.y) < 40;
      if (near && this.cur) {      // the stylus lost contact for a moment and is back: the same line goes on
        clearTimeout(this.endT); this.endT = 0;
        try { this.stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: 'touch' }); this.downAt = { x: e.clientX, y: e.clientY, p: this.toPage(e), moved: true };
        return;
      }
      this.endPending();            // a new line: close the old one first
    }
    if (e.pointerType === 'pen') {
      pencil.pen();
      // the pencil wins over a hand that landed first: forget those fingers (and any stroke, zoom or pan they started)
      for (const [id, p] of [...this.pointers]) if (p.type === 'touch') this.pointers.delete(id);
      if (this.cur && this.curByPen && (this.cur.type === 'pen' || this.cur.type === 'highlighter') && this.cur.data.p.length >= 6) { this.finishCur(); this.downAt = null; }     // the last pencil line never got its 'lifted': keep it, do not throw it away
      if (this.g || this.pan || this.cur) { this.g = null; this.pan = null; this.stage.classList.remove('panning'); this.cancelCurrent(); this.suppress = false; }
      this.tap.reset();
    } else if (e.pointerType === 'touch' && this.penActive()) { this.armStraight(e); return; }     // a resting hand while the pencil writes is ignored; one finger HELD down on purpose makes the line straight
    else if (e.pointerType === 'touch') this.armStraight(e);                                         // ... and so does one finger held down just after the line was drawn
    if (e.pointerType === 'touch') {
      // a whole palm (a big contact) is never a finger; and a second touch that lands while a line is already being written (by a finger or a plain stylus) is the resting hand, not a zoom
      const wide = (e.width || 0) > 90 || (e.height || 0) > 90;
      const writing = !!this.cur && (this.cur.type === 'pen' || this.cur.type === 'highlighter') && !this.curByPen && this.cur.data.p.length >= 8 && performance.now() - (this.strokeStartedAt || 0) > 250;
      if (wide || writing) { this.armStraight(e); return; }
    }
    try { this.stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    if (this.editor) { const wasText = this.tool === 'text'; this.commitEditor(); if (wasText) this.skipTextOpen = true; }
    if (this.pointers.size >= 2) { this.cancelCurrent(); this.startGesture(); this.tap.down(this.pointers); return; }   // two fingers never write: they zoom, move, or (a quick tap) undo
    this.suppress = false;
    // "Pencil only": a finger only moves the page
    if (e.pointerType === 'touch' && pencil.only && !['image', 'sticker', 'tape', 'select', 'stamp'].includes(this.tool)) { this.startPan(e); return; }   // (a finger may still move a picture or put on a sticker or tape: that is not writing)
    const panning = this.tool === 'move' || e.button === 1 || this.spaceDown || (!this.toolAllowed(this.tool));
    if (panning) { this.startPan(e); return; }
    const p = this.toPage(e); this.downAt = { x: e.clientX, y: e.clientY, p, moved: false, fs: e.pointerType === 'touch' && pencil.only && this.tool === 'stamp' };
    const t = this.ink;
    if (t === 'select') { this.selDown(p, e); return; }
    if (t === 'pen' || t === 'highlighter') {
      const pr = e.pointerType === 'pen' && t === 'pen';
      const data = { c: t === 'pen' ? this.color : this.hlColor, s: (t === 'pen' ? this.inkSizes : HL_SIZES)[this.sizeIdx], pr: pr ? 1 : 0, p: pr ? [p.x, p.y, e.pressure || 0.5] : [p.x, p.y] };
      this.clearStroke(); this.cur = { id: uuid(), type: t, page_id: this.pageId, data, deleted: false }; this.sentTo = 0; this.straight = false; this.strokeStartedAt = performance.now(); this.curByPen = e.pointerType === 'pen';
      this.sendCur(); this.requestLive();
    } else if (t === 'tape') {
      this.cur = { id: uuid(), type: 'tape', page_id: this.pageId, deleted: false, data: { k: this.tapeKind, w: TAPE_W[this.sizeIdx], x0: p.x, y0: p.y, x1: p.x, y1: p.y } };
      this.requestLive();
    } else if (SHAPES.has(t)) {
      this.cur = { id: uuid(), type: t, page_id: this.pageId, deleted: false, data: { c: this.color, s: PEN_SIZES[this.sizeIdx] * (t === 'line' || t === 'arrow' ? 1 : 1), x0: p.x, y0: p.y, x1: p.x, y1: p.y, ...((t === 'rect' || t === 'ellipse') && this.shapeFill ? { f: this.shapeFill } : {}) } };
      this.requestLive();
    } else if (t === 'image' || t === 'sticker') {
      const sel = this.imgSel && this.store.objs.get(this.imgSel), k = 1000 / (this.rectCache || this.sheet.getBoundingClientRect()).width;   // page units per screen pixel
      let target = null, mode = 'move';
      if (sel && !sel.deleted && sel.page_id === this.pageId && this.store.canEdit(sel)) { const b = bounds(sel); if (Math.hypot(p.x - b.x1, p.y - b.y1) <= 26 * k) { target = sel; mode = 'resize'; } }
      if (!target) { const list = this.store.pageObjects(this.pageId); for (let i = list.length - 1; i >= 0; i--) { const o = list[i]; if ((o.type === 'image' || o.type === 'sticker') && !o.deleted && this.store.canEdit(o) && hit(o, p.x, p.y, 0)) { target = o; break; } } }
      if (target) { this.selectImg(target.id); this.imgDrag = { id: target.id, mode, p0: p, before: target.data, moved: false }; }
      else if (t === 'sticker') { this.selectImg(null); }                      // empty place: a tap puts the sticker there (see onUp)
      else { this.selectImg(null); this.downAt = null; this.startPan(e); }
    } else if (t === 'eraser') {
      this.eraseIds = []; this.eraseAdd = []; this.eraseLast = p; this.eraseSeg(p, p); this.renderInk();
    } else if (t === 'laser') {
      this.laserMove(p);
    }
  }

  onMove(e) {
    if (this.holdPt && this.holdPt.id === e.pointerId && Math.hypot(e.clientX - this.holdPt.x, e.clientY - this.holdPt.y) > 22) this.cancelHold();
    if (e.pointerType === 'pen' && this.pointers.has(e.pointerId)) pencil.pen();     // (a pencil only hovering over the screen does not count: fingers must still work then)
    const pt = this.pointers.get(e.pointerId);
    if (!pt) {
      if (this.isTeacher && !this.assign && this.page && e.pointerType === 'mouse' && !e.target.closest('.zoom-pill, .sel-bar')) { if (this.tool === 'laser') this.laserMove(this.toPage(e)); else this.hoverMove(this.toPage(e)); }
      else if (this.isTeacher && !this.assign && this.page && e.pointerType === 'pen' && this.tool !== 'laser') this.hoverMove(this.toPage(e));
      return;
    }
    pt.x = e.clientX; pt.y = e.clientY;
    if (this.g) { this.tap.move(e.pointerId, e.clientX, e.clientY); if (this.tap.s && !this.tap.s.moved) return; this.updateGesture(); return; }
    if (this.pan) { this.updatePan(e); return; }
    if (this.imgDrag) { this.moveImg(e); return; }
    if (this.tool === 'select' && (this.selDrag || this.lasso)) { this.selMove(e); return; }
    if (!this.downAt) return;
    if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 5) this.downAt.moved = true;
    if (this.downAt.fs && this.downAt.moved) { const d0 = this.downAt; this.downAt = null; this.startPanFrom({ x: d0.x, y: d0.y }); this.updatePan(e); return; }     // (a finger on the stamp tool: a tap stamps, a drag moves the page)
    const t = this.ink;
    if (this.cur && (t === 'pen' || t === 'highlighter') && this.straight) {
      // a finger is resting: the line goes straight from where it started to where the pencil is now
      const d = this.cur.data, stride = d.pr ? 3 : 2, p = this.toPage(e);
      d.p[stride] = p.x; d.p[stride + 1] = p.y; if (stride === 3) d.p[5] = e.pressure || 0.5;
      this.pred = null; this.requestLive();
    } else if (this.cur && (t === 'pen' || t === 'highlighter')) {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e], d = this.cur.data, stride = d.pr ? 3 : 2;
      for (const ev of (evs.length ? evs : [e])) {
        const p = this.toPage(ev), n = d.p.length;
        if (n >= stride && Math.hypot(p.x - d.p[n - stride], p.y - d.p[n - stride + 1]) < 0.5 / Math.max(.3, this.view.s * 1.2)) continue;
        d.p.push(p.x, p.y); if (stride === 3) d.p.push(ev.pressure || 0.5);
      }
      // a mouse or trackpad gets no look-ahead (it made the end of the line flick); a pencil or finger gets the browser's predicted points, kept short, or our own short look-ahead
      const pe = e.pointerType === 'mouse' ? [] : (e.getPredictedEvents ? e.getPredictedEvents() : []);
      this.pred = pe.length ? this.shortLead(pe.slice(0, 2).map(ev => this.toPage(ev)), d, stride) : (e.pointerType === 'mouse' ? null : this.leadPoint(d, stride));
      this.sendCurT(); this.requestLive();
    } else if (this.cur && (SHAPES.has(t) || t === 'tape')) {
      const p = this.toPage(e), d = this.cur.data; d.x1 = p.x; d.y1 = p.y;      // (washi tape gets longer as the finger is dragged)
      if (e.shiftKey && (t === 'rect' || t === 'ellipse')) { const m = Math.max(Math.abs(p.x - d.x0), Math.abs(p.y - d.y0)); d.x1 = d.x0 + Math.sign(p.x - d.x0 || 1) * m; d.y1 = d.y0 + Math.sign(p.y - d.y0 || 1) * m; }
      this.sendShapeT(); this.requestLive();
    } else if (t === 'eraser') this.eraseMove(e);
    else if (t === 'laser') this.laserMove(this.toPage(e));
  }

  onUp(e, cancelled = false) {
    if (this.holdPt && this.holdPt.id === e.pointerId) this.cancelHold();
    const had = this.pointers.has(e.pointerId);
    this.pointers.delete(e.pointerId);
    try { this.stage.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (!had) return;
    if (this.g) {
      const tapN = this.tap.up(e.pointerId);
      if (tapN === 2 && !cancelled) this.doUndo();           // two fingers tapped together: undo
      else if (tapN === 3 && (!cancelled || !this.penActive())) this.doRedo();      // three fingers tapped together: redo (bring it back). (iPad may cancel a 3-finger touch: that counts too)
      else if (!cancelled && !this.g.swiped && this.pointers.size === 1) {                // two fingers swept sideways: turn the page
        const rem = [...this.pointers.values()][0], g = this.g, cx = (e.clientX + rem.x) / 2, cy = (e.clientY + rem.y) / 2;
        const dx = cx - g.sx, dy = cy - g.sy, d = Math.hypot(e.clientX - rem.x, e.clientY - rem.y), ok = d / g.d > 0.8 && d / g.d < 1.25;
        if (ok && this.fitsAcross() && Math.abs(dx) > 80 && Math.abs(dx) > 2 * Math.abs(dy) && performance.now() - g.t < 900) { g.swiped = true; this.turnPage(dx < 0 ? 1 : -1); }
        else if (ok && g.over && Math.abs(g.over) >= OVER_TURN && Math.abs(dy) > 1.3 * Math.abs(dx)) { g.swiped = true; this.turnPage(g.over > 0 ? 1 : -1, true); }   // two fingers pushed past the end of the page: turn it
      }
      if (this.pointers.size < 2) { this.clearOver(); this.g = null; this.suppress = true; const rem = [...this.pointers.values()][0]; if (rem && this.tool === 'move') this.startPanFrom(rem); }
      return;
    }
    if (this.pan) {
      const P = this.pan, moved = P.moved, tool = this.tool; this.pan = null; this.stage.classList.remove('panning'); this.clearOver();
      // pushed past the bottom (or top) of the page and let go: turn the page, like scrolling on to the next one
      if (!cancelled && e.pointerType !== 'mouse' && P.over && Math.abs(P.over) >= OVER_TURN && Math.abs(e.clientY - P.y) > 1.3 * Math.abs(e.clientX - P.x)) { this.turnPage(P.over > 0 ? 1 : -1, true); return; }
      // a quick sideways swipe of a finger or pencil turns the page, like paper (only when the whole page is across the screen)
      if (!cancelled && e.pointerType !== 'mouse' && P.t) { const dx = e.clientX - P.x, dy = e.clientY - P.y; if (this.fitsAcross() && Math.abs(dx) > 80 && Math.abs(dx) > 2 * Math.abs(dy) && performance.now() - P.t < 700) { this.turnPage(dx < 0 ? 1 : -1); return; } }
      if (!moved && !cancelled && tool === 'move' && !this.pointers.size) this.whoWrote(this.toPage(e), e);
      return;
    }
    if (this.selDrag || this.lasso) { this.selUp(e, cancelled); return; }
    if (this.imgDrag) {
      const D = this.imgDrag, o = this.store.objs.get(D.id); this.imgDrag = null; this.downAt = null;
      if (o) {
        if (cancelled || !D.moved) { o.data = D.before; o._b = null; }
        else { const after = o.data; o.data = D.before; this.store.updateData(D.id, after); this.pushUndo({ t: 'edit', id: D.id, before: D.before, after }); this.thumbDirty(o.page_id); }
        this.scheduleInk();
      }
      return;
    }
    if (this.suppress) { if (!this.pointers.size) this.suppress = false; return; }
    const t = this.ink, da = this.downAt; this.downAt = null;
    // A plain stylus (or a finger) can lose contact for a moment when it is pressed lightly. Wait a beat: if it lands again right there, it is the same line.
    if (e.pointerType === 'touch' && this.cur && !this.curByPen && (t === 'pen' || t === 'highlighter') && this.cur.data.p.length >= 6 && !this.pointers.size && !this.straight) {
      this.lastEnd = { x: e.clientX, y: e.clientY }; clearTimeout(this.endT); this.endT = setTimeout(() => this.endPending(), 110); return;
    }
    if (cancelled && this.cur && this.curByPen && e.pointerType === 'pen' && (this.cur.type === 'pen' || this.cur.type === 'highlighter') && this.cur.data.p.length >= 6) cancelled = false;     // the system interrupted the pencil: what was written stays
    if (cancelled) { this.cur = null; this.clearStroke(); this.requestLive(); return; }
    if (this.cur && (t === 'pen' || t === 'highlighter')) {
      const d = this.cur.data, stride = d.pr ? 3 : 2;
      d.p = simplify(d.p, stride, 0.3).map(v => Math.round(v * 20) / 20);
      this.finishCur();
    } else if (this.cur && (SHAPES.has(t) || t === 'tape')) {
      const d = this.cur.data;
      if (t === 'tape' && Math.hypot(d.x1 - d.x0, d.y1 - d.y0) < 12) { const cx = d.x0; d.x0 = cx - 90; d.x1 = cx + 90; d.y1 = d.y0; for (const k of ['x0', 'y0', 'x1', 'y1']) d[k] = Math.round(d[k] * 10) / 10; this.finishCur(); }   // a tap puts down a short piece
      else if (Math.hypot(d.x1 - d.x0, d.y1 - d.y0) < 3) { this.cur = null; this.requestLive(); }
      else { for (const k of ['x0', 'y0', 'x1', 'y1']) d[k] = Math.round(d[k] * 10) / 10; this.finishCur(); }
    } else if (t === 'eraser') {
      this.finishErase();
    } else if (t === 'text' && da && !da.moved) {
      if (this.skipTextOpen) { this.skipTextOpen = false; return; }
      this.openTextAt(da.p);
    } else if (t === 'stamp' && da && !da.moved) this.placeStamp(da.p);
    else if (t === 'sticker' && da && !da.moved) this.placeSticker(da.p);
    else if (t === 'laser' && this.isTeacher && e.pointerType !== 'mouse') this.store.sendLaser({ page: this.pageId, off: true });
    this.skipTextOpen = false;
  }

  moveImg(e) {
    const D = this.imgDrag, o = this.store.objs.get(D.id); if (!o) return;
    const p = this.toPage(e), dx = p.x - D.p0.x, dy = p.y - D.p0.y, b = D.before;
    if (Math.hypot(dx, dy) > 1.5) D.moved = true;
    if (D.mode === 'move') o.data = { ...b, x: Math.round(Math.min(Math.max(40 - b.w, b.x + dx), 960)), y: Math.round(Math.min(Math.max(40 - b.h, b.y + dy), (this.page ? this.page.h : 1400) - 40)) };
    else { const w = Math.max(40, Math.min(1400, b.w + dx)); o.data = { ...b, w: Math.round(w), h: Math.round(w * b.h / b.w) }; }
    o._b = null; this.scheduleInk();
  }
  // a short way ahead of the pencil, only drawn on screen while writing (never saved): hides the delay between hand and ink
  // never let the predicted points run more than a few screen pixels past the real end of the line
  shortLead(list, d, stride) {
    const p = d.p, n = p.length / stride; if (!n) return null;
    const lx = p[(n - 1) * stride], ly = p[(n - 1) * stride + 1], k = 1000 / (this.rectCache || this.sheet.getBoundingClientRect()).width, cap = 10 * k;
    return list.map(q => { const dx = q.x - lx, dy = q.y - ly, L = Math.hypot(dx, dy); return L > cap ? { x: lx + dx / L * cap, y: ly + dy / L * cap } : q; });
  }
  leadPoint(d, stride) {
    const p = d.p, n = p.length / stride; if (n < 3) return null;
    const x1 = p[(n - 1) * stride], y1 = p[(n - 1) * stride + 1], vx = (x1 - p[(n - 3) * stride]) / 2, vy = (y1 - p[(n - 3) * stride + 1]) / 2, sp = Math.hypot(vx, vy);
    if (sp < 0.4) return null;
    const k = 1000 / (this.rectCache || this.sheet.getBoundingClientRect()).width, ext = Math.min(sp * 1.2, 12 * k);   // at most 12 screen pixels ahead
    return [{ x: x1 + vx / sp * ext, y: y1 + vy / sp * ext }];
  }
  // one finger of the other hand put down while the pencil is drawing: the line becomes straight (start of the line to the pencil)
  // the line written by a finger or stylus is closed (saved) a moment after it was lifted
  endPending() {
    clearTimeout(this.endT); this.endT = 0;
    const t = this.ink;
    if (this.cur && !this.curByPen && (this.cur.type === 'pen' || this.cur.type === 'highlighter')) {
      const d = this.cur.data, stride = d.pr ? 3 : 2;
      d.p = simplify(d.p, stride, 0.3).map(v => Math.round(v * 20) / 20);
      this.finishCur();
    }
  }
  cancelHold() { clearTimeout(this.holdT); this.holdPt = null; }
  // A finger that stays down (about a quarter of a second) makes a line straight: the line being drawn right now,
  // or the line that was just finished (within 3 seconds). A quick tap, a drag, or a second finger (undo / redo / zoom) does not.
  armStraight(e) {
    this.cancelHold();
    if (!pencil.straight || !(this.ink === 'pen' || this.ink === 'highlighter')) return;
    if ((e.width || 0) > 70 || (e.height || 0) > 70) return;                          // a whole hand, not one finger
    const live = !!this.cur && (this.cur.type === 'pen' || this.cur.type === 'highlighter') && [...this.pointers.values()].some(p => p.type === 'pen');
    const L = this.lastStroke, recent = !live && !this.cur && !!L && performance.now() - L.t < 3000;
    if (!live && !recent) return;
    if (!live && [...this.pointers.values()].some(p => p.type === 'touch')) return;   // another finger is already down: that is a gesture
    if (live && performance.now() - (this.strokeStartedAt || 0) < 120) return;        // a hand that landed together with the pencil
    const id = e.pointerId; this.holdPt = { id, x: e.clientX, y: e.clientY };
    this.holdT = setTimeout(() => { if (!this.holdPt || this.holdPt.id !== id) return; this.holdPt = null; if (live && this.cur) this.latchStraight(); else this.straightenLast(); }, live ? 150 : 250);
  }
  // the line that is being drawn now goes straight, from where it began to where the pencil is
  latchStraight() {
    if (this.straight || !this.cur) return;
    const d = this.cur.data, st = d.pr ? 3 : 2, n = d.p.length / st; if (n < 2) return;
    d.p = [...d.p.slice(0, st), ...d.p.slice((n - 1) * st, n * st)];
    this.straight = true; this.clearStroke(); this.sentTo = 0; this.requestLive();
  }
  // the line that was just drawn becomes a straight line from its start to its end (Undo brings the wobbly one back)
  straightenLast() {
    const L = this.lastStroke, o = L && this.store.objs.get(L.id); this.lastStroke = null;
    if (!o || o.deleted || o.page_id !== this.pageId || !this.store.canEdit(o) || !(o.type === 'pen' || o.type === 'highlighter')) return;
    const d = o.data, st = d.pr ? 3 : 2, n = d.p.length / st; if (n < 3) return;
    const before = d, after = { ...d, p: [...d.p.slice(0, st), ...d.p.slice((n - 1) * st, n * st)] };
    this.store.updateData(o.id, after); this.pushUndo({ t: 'edit', id: o.id, before, after });
    this.renderInk(); this.thumbDirty(this.pageId);
  }
  cancelCurrent() { clearTimeout(this.endT); this.endT = 0; this.cur = null; this.downAt = null; this.finishErase(); this.clearStroke(); this.requestLive(); }

  finishCur() {
    const c = this.cur; this.cur = null;
    if (c.type === 'pen' || c.type === 'highlighter') this.sendCur(true);
    const o = this.store.addObject(c.type, c.page_id, c.data, c.id);
    this.pushUndo({ t: 'create', id: o.id });
    this.lastStroke = (c.type === 'pen' || c.type === 'highlighter') && this.curByPen ? { id: o.id, t: performance.now() } : null;     // (for "hold a finger to make it straight")
    if (this.pageId === c.page_id) {
      const ctx = (HLAYER(o) ? this.cHl : UNDER(o) ? this.cUnder : this.cInk).getContext('2d'); this.setT(ctx); drawObject(ctx, o);
    }
    this.clearStroke();
    this.thumbDirty(c.page_id);
    if (!this.store.online) toast('You are offline. Your work is kept safely and will save when the internet is back.');
    this.requestLive();
  }

  // ---- broadcast own live stroke
  sendCur(final = false) {
    const c = this.cur; if (!c) return;
    const d = c.data, stride = d.pr ? 3 : 2, add = d.p.slice(this.sentTo);
    this.sentTo = d.p.length;
    if (!add.length && !final) return;
    this.store.sendLive({ id: c.id, pid: c.page_id, type: c.type, c: d.c, s: d.s, pr: d.pr, add: add.map(v => Math.round(v * 10) / 10) });
  }
  sendCurT() { if (!this._sc) this._sc = throttle(() => this.sendCur(), 70); this._sc(); }
  sendShapeT() {
    if (!this._ss) this._ss = throttle(() => { const c = this.cur; if (c) this.store.sendLive({ id: c.id, pid: c.page_id, type: c.type, c: c.data.c, s: c.data.s, shape: { ...c.data } }); }, 70);
    this._ss();
  }

  // the teacher's mouse (or hovering pencil): students see where it is, even when nothing is being written
  hoverMove(p) {
    if (this.privateMode) return;
    this._hvOff = false;
    if (!this._sh) this._sh = throttle(q => !this._hvOff && this.store.sendLaser({ page: this.pageId, x: q.x, y: q.y, hv: 1 }), 30);
    this._sh(p);
  }
  laserMove(p) {
    this.laserPts.push({ x: p.x, y: p.y, t: performance.now() }); this.requestLive();
    if (!this._sl) this._sl = throttle(q => this.store.sendLaser({ page: this.pageId, x: q.x, y: q.y }), 30);
    this._sl(p);
  }

  // ---- eraser: it can rub out just a piece of a line (the rest stays), or take away a whole line
  eraseR() { return Math.max(1, ERASER_PX[this.eraseSizeIdx] / (this.view.s || 1)); }
  eraseMove(e) {
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) { const p = this.toPage(ev); this.eraseSeg(this.eraseLast || p, p); this.eraseLast = p; }
    this.scheduleInk();
  }
  eraseSeg(a, b) {
    const r = this.eraseR(), list = this.store.pageObjects(this.pageId), part = this.eraseMode === 'part';
    const x0 = Math.min(a.x, b.x) - r, x1 = Math.max(a.x, b.x) + r, y0 = Math.min(a.y, b.y) - r, y1 = Math.max(a.y, b.y) + r;
    let changed = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i];
      if (o.deleted || !this.store.canEdit(o)) continue;
      const bb = bounds(o); if (bb.x1 < x0 || bb.x0 > x1 || bb.y1 < y0 || bb.y0 > y1) continue;
      if (part && (o.type === 'pen' || o.type === 'highlighter')) { if (this.cutStroke(o, a, b, r)) changed = true; continue; }
      // whole objects: touched anywhere along the way from the last point to this one
      const len = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.max(1, Math.ceil(len / Math.max(1, r * 0.8)));
      let touched = false;
      for (let k = 0; k <= steps && !touched; k++) touched = hit(o, a.x + (b.x - a.x) * k / steps, a.y + (b.y - a.y) * k / steps, r);
      if (touched) { this.store.setDeleted([o.id], true); if (this.eraseIds) this.eraseIds.push(o.id); changed = true; }
    }
    if (changed) this.thumbDirty(this.pageId);
    return changed;
  }
  // rub out the part of a pen or highlighter line that the eraser passed over; the pieces left over become lines of their own
  cutStroke(o, a, b, r) {
    const d = o.data, st = d.pr ? 3 : 2, p = d.p, n = p.length / st, rr = r + d.s / 2;
    // does the eraser come near this line at all? (checked on the points as they are)
    let near = false;
    for (let i = 0; i < n && !near; i++) near = distPtSeg(p[i * st], p[i * st + 1], a, b) <= rr || (i > 0 && distPtSeg(a.x, a.y, { x: p[(i - 1) * st], y: p[(i - 1) * st + 1] }, { x: p[i * st], y: p[i * st + 1] }) <= rr);
    if (!near) return false;
    // fast writing leaves long gaps between points: fill them in so the cut is exact
    const gap = Math.max(0.8, rr * 0.5), dense = [];
    for (let i = 0; i < n; i++) {
      const x = p[i * st], y = p[i * st + 1], pr = st === 3 ? p[i * 3 + 2] : 0;
      if (i > 0 && dense.length < 6000) {
        const q = dense[dense.length - 1], L = Math.hypot(x - q[0], y - q[1]), k = Math.min(60, Math.floor(L / gap));
        for (let j = 1; j <= k; j++) dense.push([q[0] + (x - q[0]) * j / (k + 1), q[1] + (y - q[1]) * j / (k + 1), q[2] + (pr - q[2]) * j / (k + 1)]);
      }
      dense.push([x, y, pr]);
    }
    const keep = dense.map(q => distPtSeg(q[0], q[1], a, b) > rr);
    if (keep.every(Boolean)) return false;
    const runs = []; let cur = [];
    for (let i = 0; i < dense.length; i++) { if (keep[i]) cur.push(dense[i]); else { if (cur.length) runs.push(cur); cur = []; } }
    if (cur.length) runs.push(cur);
    this.store.setDeleted([o.id], true); if (this.eraseIds) this.eraseIds.push(o.id);
    for (const run of runs) {
      if (run.length < 2) continue;
      const flat = []; for (const q of run) { flat.push(q[0], q[1]); if (st === 3) flat.push(q[2]); }
      const piece = this.store.addLike(o, { ...d, p: simplify(flat, st, 0.3).map(v => Math.round(v * 20) / 20) });
      if (this.eraseAdd) this.eraseAdd.push(piece.id);
    }
    return true;
  }
  // the end of one rub: one Undo brings back everything that rub took away
  finishErase() {
    const del = this.eraseIds, add = this.eraseAdd; this.eraseIds = null; this.eraseAdd = null; this.eraseLast = null;
    if (!del) return;
    const made = new Set(add || []);
    const a = { t: 'erase', del: del.filter(id => !made.has(id)), add: (add || []).filter(id => { const o = this.store.objs.get(id); return o && !o.deleted; }) };
    if (a.del.length || a.add.length) this.pushUndo(a);
  }

  // ===================================================================== select, lasso, move, resize, copy, delete
  selObjs() { return [...this.sel].map(id => this.store.objs.get(id)).filter(o => o && !o.deleted && o.page_id === this.pageId); }
  clearSel() { if (!this.sel) return; this.sel = new Set(); this.selDrag = null; this.lasso = null; if (this.lassoSvg) { this.lassoSvg.remove(); this.lassoSvg = null; } this.positionSel(); }
  selBounds(list = this.selObjs()) {
    if (!list.length) return null; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const o of list) { const b = bounds(o); x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
    return { x0, y0, x1, y1 };
  }
  // the dashed frame, its corner handle and the little bar of buttons above it
  positionSel() {
    const b = this.selBox; if (!b) return;
    const list = this.tool === 'select' ? this.selObjs() : [], bb = list.length ? this.selBounds(list) : null;
    if (!bb) { b.hidden = true; if (this.selBar) { this.selBar.remove(); this.selBar = null; } return; }
    const s = this.view.s || 1, pad = 6 / s;
    b.hidden = false;
    Object.assign(b.style, { left: bb.x0 - pad + 'px', top: bb.y0 - pad + 'px', width: bb.x1 - bb.x0 + pad * 2 + 'px', height: bb.y1 - bb.y0 + pad * 2 + 'px', borderWidth: 2 / s + 'px' });
    const hd = b.firstChild; hd.style.width = hd.style.height = 22 / s + 'px'; hd.style.right = hd.style.bottom = -11 / s + 'px'; hd.style.borderWidth = 2 / s + 'px';
    if (!this.selBar) {
      this.selBar = h('div', { class: 'sel-bar', role: 'toolbar', 'aria-label': 'Selected' },
        h('button', { class: 'btn sm', title: 'Make a copy', onclick: () => this.selDuplicate() }, iconEl('copy', 16), 'Copy'),
        h('button', { class: 'btn sm danger', title: 'Delete', onclick: () => this.selDelete() }, iconEl('trash', 16), 'Delete'));
      this.selBar.addEventListener('pointerdown', e => e.stopPropagation());
      this.stage.append(this.selBar);
    }
    const sr = this.stage.getBoundingClientRect(), v = this.view, bw = this.selBar.offsetWidth || 150, bh = this.selBar.offsetHeight || 36;
    const cx = v.tx + (bb.x0 + bb.x1) / 2 * v.s, top = v.ty + bb.y0 * v.s - bh - 12, bottom = v.ty + bb.y1 * v.s + 16;
    this.selBar.style.left = Math.max(6, Math.min(sr.width - bw - 6, cx - bw / 2)) + 'px';
    this.selBar.style.top = Math.max(6, Math.min(sr.height - bh - 70, top < 8 ? bottom : top)) + 'px';
  }
  // what is under the finger: ink first, then highlighting, then pictures and stickers (the same order they are painted in)
  pickAt(p, r) {
    const list = this.store.pageObjects(this.pageId).filter(o => !o.deleted && this.store.canEdit(o));
    const rank = o => DECOR(o) ? 0 : HLAYER(o) ? 1 : 2;
    const order = list.map((o, i) => [o, i]).sort((a, b) => rank(b[0]) - rank(a[0]) || b[1] - a[1]).map(x => x[0]);
    for (const o of order) if (hit(o, p.x, p.y, r)) return o;
    let best = null, area = Infinity;                       // a box or circle can also be picked from inside it (the smallest one under the finger)
    for (const o of order) if (o.type === 'rect' || o.type === 'ellipse') { const b = bounds(o); if (p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1) { const a = (b.x1 - b.x0) * (b.y1 - b.y0); if (a < area) { area = a; best = o; } } }
    return best;
  }
  selDown(p, e) {
    const s = this.view.s || 1, r = 10 / s;
    const list = this.selObjs(), bb = list.length ? this.selBounds(list) : null;
    this.downAt = null;
    if (bb && Math.hypot(p.x - (bb.x1 + 6 / s), p.y - (bb.y1 + 6 / s)) <= 22 / s) {            // the corner handle: resize
      this.selDrag = { mode: 'scale', p0: p, ax: bb.x0, ay: bb.y0, d0: Math.max(10, Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0)), before: list.map(o => ({ id: o.id, data: o.data })), moved: false }; return;
    }
    if (bb && p.x >= bb.x0 - 8 / s && p.x <= bb.x1 + 8 / s && p.y >= bb.y0 - 8 / s && p.y <= bb.y1 + 8 / s) {   // inside the frame: move everything selected
      this.selDrag = { mode: 'move', p0: p, before: list.map(o => ({ id: o.id, data: o.data })), bb, moved: false }; return;
    }
    const o = this.pickAt(p, r);
    if (o) {
      this.sel = new Set([o.id]); this.positionSel();
      this.selDrag = { mode: 'move', p0: p, before: [{ id: o.id, data: o.data }], bb: this.selBounds([o]), moved: false }; return;
    }
    this.clearSel();                                                                        // empty place: start a loop
    this.lasso = { pts: [p], cl: [{ x: e.clientX, y: e.clientY }] };
    const sr = this.stage.getBoundingClientRect();
    this.lassoSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); this.lassoSvg.setAttribute('class', 'lasso');
    this.lassoSvg.innerHTML = '<path fill="rgba(31,111,120,.08)" stroke="#1F6F78" stroke-width="2.5" stroke-dasharray="7 6" stroke-linecap="round" stroke-linejoin="round"/>';
    this.lassoOff = { x: sr.left, y: sr.top }; this.stage.append(this.lassoSvg);
  }
  selMove(e) {
    if (this.lasso) {
      const L = this.lasso, last = L.cl[L.cl.length - 1];
      if (Math.hypot(e.clientX - last.x, e.clientY - last.y) < 3) return;
      L.cl.push({ x: e.clientX, y: e.clientY }); L.pts.push(this.toPage(e));
      this.lassoSvg.firstChild.setAttribute('d', 'M' + L.cl.map(q => (q.x - this.lassoOff.x).toFixed(1) + ' ' + (q.y - this.lassoOff.y).toFixed(1)).join('L') + 'Z');
      return;
    }
    const D = this.selDrag, p = this.toPage(e), s = this.view.s || 1;
    if (!D.moved && Math.hypot(p.x - D.p0.x, p.y - D.p0.y) * s < 4) return; D.moved = true;
    let fn, k = 1;
    if (D.mode === 'move') {
      let dx = p.x - D.p0.x, dy = p.y - D.p0.y; const H = this.page ? this.page.h : 1400;
      dx = Math.max(-D.bb.x0, Math.min(1000 - D.bb.x1, dx)); dy = Math.max(-D.bb.y0, Math.min(H - D.bb.y1, dy));
      fn = (x, y) => [x + dx, y + dy];
    } else {
      k = Math.max(0.15, Math.min(6, Math.hypot(p.x - D.ax, p.y - D.ay) / D.d0)); fn = (x, y) => [D.ax + (x - D.ax) * k, D.ay + (y - D.ay) * k];
    }
    for (const m of D.before) { const o = this.store.objs.get(m.id); if (o) { o.data = mapData(o.type, m.data, fn, k); o._b = null; } }
    this.scheduleInk(); this.positionSel();
  }
  selUp(e, cancelled) {
    if (this.lasso) {
      const L = this.lasso; this.lasso = null; if (this.lassoSvg) { this.lassoSvg.remove(); this.lassoSvg = null; }
      if (!cancelled && L.pts.length > 4) {
        const poly = L.pts, picked = this.store.pageObjects(this.pageId).filter(o => !o.deleted && this.store.canEdit(o) && this.insideLoop(o, poly));
        this.sel = new Set(picked.map(o => o.id));
      }
      this.positionSel(); return;
    }
    const D = this.selDrag; this.selDrag = null; if (!D) return;
    const objs = D.before.map(m => this.store.objs.get(m.id)).filter(Boolean);
    if (cancelled || !D.moved) { for (const m of D.before) { const o = this.store.objs.get(m.id); if (o) { o.data = m.data; o._b = null; } } this.scheduleInk(); this.positionSel(); return; }
    const list = [];
    for (const m of D.before) { const o = this.store.objs.get(m.id); if (!o) continue; const after = o.data; o.data = m.data; this.store.updateData(m.id, after); list.push({ id: m.id, before: m.data, after }); }
    this.pushUndo({ t: 'multi', list }); this.thumbDirty(this.pageId); this.scheduleInk(); this.positionSel();
  }
  insideLoop(o, poly) {
    const b = bounds(o), pts = [];
    if (o.type === 'pen' || o.type === 'highlighter') { const st = o.data.pr ? 3 : 2, p = o.data.p; for (let i = 0; i < p.length; i += st * Math.max(1, Math.floor(p.length / st / 24))) pts.push([p[i], p[i + 1]]); }
    else pts.push([b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1], [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
    let inn = 0; for (const q of pts) if (pointInPoly(q[0], q[1], poly)) inn++;
    return inn / pts.length >= 0.5;
  }
  selDelete() {
    const ids = this.selObjs().map(o => o.id); if (!ids.length) return;
    this.store.setDeleted(ids, true); this.pushUndo({ t: 'delete', ids }); this.clearSel(); this.renderInk(); this.thumbDirty(this.pageId);
  }
  selDuplicate() {
    const list = this.selObjs(); if (!list.length) return;
    if (this.locked) return toast('Writing is locked by your teacher.', 'bad');
    const H = this.page ? this.page.h : 1400, bb = this.selBounds(list), off = 28, dx = Math.min(off, 1000 - bb.x1), dy = Math.min(off, H - bb.y1), ids = [];
    for (const o of list) { const n = this.store.addObject(o.type, this.pageId, mapData(o.type, o.data, (x, y) => [x + dx, y + dy], 1)); ids.push(n.id); }
    this.pushUndo({ t: 'creates', ids }); this.sel = new Set(ids); this.renderInk(); this.positionSel(); this.thumbDirty(this.pageId);
  }

  // ---- gestures
  startPan(e) {
    if (this.viewLocked) return;
    this.userMoved(); this.autoFit = false;
    this.pan = { x: e.clientX, y: e.clientY, tx: this.view.tx, ty: this.view.ty, moved: false, t: performance.now() };
    this.stage.classList.add('panning');
  }
  startPanFrom(pt) { if (this.viewLocked) return; this.userMoved(); this.pan = { x: pt.x, y: pt.y, tx: this.view.tx, ty: this.view.ty, moved: true }; this.stage.classList.add('panning'); }
  updatePan(e) {
    const p = this.pan, dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 6) return;
    p.moved = true; this.view.tx = p.tx + dx; this.view.ty = p.ty + dy; p.over = this.overY(this.view.ty, this.view.s); this.applyView(); this.showOver(p.over);
  }
  startGesture() {
    if (this.viewLocked) return;
    this.userMoved(); this.autoFit = false; this.pan = null;
    const [a, b] = [...this.pointers.values()], r = this.stage.getBoundingClientRect();
    this.g = { cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, v: { ...this.view }, sx: (a.x + b.x) / 2, sy: (a.y + b.y) / 2, t: performance.now(), swiped: false };
  }
  updateGesture() {
    const [a, b] = [...this.pointers.values()], r = this.stage.getBoundingClientRect(), g = this.g;
    const cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top, d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const ns = clamp(g.v.s * d / g.d, MIN_S, MAX_S), px = (g.cx - g.v.tx) / g.v.s, py = (g.cy - g.v.ty) / g.v.s;
    this.view = { s: ns, tx: cx - px * ns, ty: cy - py * ns };
    g.over = Math.abs(ns / g.v.s - 1) < 0.12 ? this.overY(this.view.ty, ns) : 0;     // (only while the fingers are moving together, not while zooming)
    this.applyView(); this.showOver(g.over);
  }
  onWheel(e) {
    e.preventDefault(); if (this.viewLocked) return; this.userMoved(); this.autoFit = false;
    if (e.ctrlKey || e.metaKey) { const p = this.stagePt(e); this.zoomAt(Math.exp(-e.deltaY * 0.012), p.x, p.y); return; }
    const now = performance.now(), over = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? this.overY(this.view.ty - e.deltaY, this.view.s) : 0;
    this.view.tx -= e.deltaX; this.view.ty -= e.deltaY; this.applyView();
    // scrolling on past the end of the page (a trackpad or wheel): keep scrolling and the next (or the previous) page comes
    if (now < (this.wCool || 0)) { this.wCool = now + 250; return; }          // right after a turn the rest of the scroll is ignored until it goes quiet
    if (!over) { this.wOver = 0; this.showOver(0); return; }
    if (this.wOver && Math.sign(this.wOver) !== Math.sign(over)) this.wOver = 0;
    this.wOver = (this.wOver || 0) + over; clearTimeout(this.wTimer); this.wTimer = setTimeout(() => { this.wOver = 0; this.showOver(0); }, 260);
    this.showOver(this.wOver);
    if (Math.abs(this.wOver) >= OVER_TURN * 1.6) { const dir = this.wOver > 0 ? 1 : -1; this.wOver = 0; this.wCool = now + 900; this.showOver(0); this.turnPage(dir, true); }
  }

  onKey(e) {
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    if (e.code === 'Space') { this.spaceDown = true; e.preventDefault(); return; }
    if (this.sel.size && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); this.selDelete(); return; }
    if (this.sel.size && e.key === 'Escape') { this.clearSel(); return; }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.doRedo() : this.doUndo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); this.doRedo(); }
    else if (e.key === '+' || e.key === '=') this.zoomStep(1.25);
    else if (e.key === '-') this.zoomStep(1 / 1.25);
    else if (e.key === '0') this.fit();
    else if (e.key === 'PageDown') this.goPage(1);
    else if (e.key === 'PageUp') this.goPage(-1);
  }

  // ===================================================================== who wrote this
  whoWrote(p, e) {
    const r = 6 / this.view.s, list = this.store.pageObjects(this.pageId);
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i]; if (o.deleted) continue;
      if (hit(o, p.x, p.y, r)) {
        const tip = h('div', { class: 'whotip', style: { left: p.x + 'px', top: p.y + 'px', fontSize: (14 / this.view.s) + 'px', padding: `${4 / this.view.s}px ${10 / this.view.s}px` } }, o.author || 'Unknown');
        this.overlay.append(tip); setTimeout(() => tip.remove(), 2600); return;
      }
    }
  }

  // ===================================================================== text
  openTextAt(p) {
    if (this.locked) return;
    const list = this.store.pageObjects(this.pageId);
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i];
      if (o.type === 'text' && !o.deleted && this.store.canEdit(o)) { const b = bounds(o); if (p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1) { this.openEditor(o.data.x, o.data.y, o); return; } }
    }
    this.openEditor(p.x, p.y, null);
  }

  openEditor(x, y, obj) {
    this.commitEditor();
    const fs = obj ? obj.data.fs : TEXT_SIZES[this.sizeIdx];
    let w = obj ? obj.data.w : Math.min(460, 985 - x);
    if (!obj && w < 160) { x = Math.max(10, 985 - 160); w = 160; }
    const color = obj ? obj.data.c : this.color;
    const ta = h('textarea', { class: 'text-editor', rows: '1', spellcheck: 'false', 'aria-label': 'Type your text', style: { left: x + 'px', top: y + 'px', width: w + 'px', fontSize: fs + 'px', color } });
    ta.value = obj ? obj.data.text : '';
    const grow = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
    ta.addEventListener('input', grow);
    ta.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); this.cancelEditor(); } e.stopPropagation(); });
    this.overlay.append(ta);
    this.editor = { ta, obj, x, y, w, fs, color, pageId: this.pageId };
    if (obj) { this.hiddenId = obj.id; this.renderInk(); }
    grow(); ta.focus({ preventScroll: true });
    this.renderOpts();
  }
  applyEditorStyle() { const e = this.editor; if (!e) return; e.color = this.color; e.ta.style.color = this.color; if (!e.obj) { e.fs = TEXT_SIZES[this.sizeIdx]; e.ta.style.fontSize = e.fs + 'px'; e.ta.style.height = 'auto'; e.ta.style.height = e.ta.scrollHeight + 'px'; } }
  cancelEditor() { const e = this.editor; if (!e) return; e.ta.remove(); this.editor = null; this.hiddenId = null; this.renderInk(); this.renderOpts(); }
  commitEditor() {
    const e = this.editor; if (!e) return;
    const text = e.ta.value.replace(/\s+$/, ''); e.ta.remove(); this.editor = null; this.hiddenId = null;
    if (e.obj) {
      if (text === '') { this.store.setDeleted([e.obj.id], true); this.pushUndo({ t: 'delete', ids: [e.obj.id] }); }
      else if (text !== e.obj.data.text || e.color !== e.obj.data.c) { const before = e.obj.data; const after = { ...before, text, c: e.color }; this.store.updateData(e.obj.id, after); this.pushUndo({ t: 'edit', id: e.obj.id, before, after }); }
    } else if (text !== '') {
      const o = this.store.addObject('text', e.pageId, { c: e.color, fs: e.fs, x: Math.round(e.x), y: Math.round(e.y), w: Math.round(e.w), text });
      this.pushUndo({ t: 'create', id: o.id });
    }
    this.renderInk(); this.renderOpts(); this.thumbDirty(e.pageId);
  }

  // ===================================================================== undo / redo
  pushUndo(a) { this.undoStack.push(a); if (this.undoStack.length > 120) this.undoStack.shift(); this.redoStack = []; this.updateUndo(); }
  applyAction(a, inverse) {
    let pages = [];
    if (a.t === 'create') pages = this.store.setDeleted([a.id], inverse);
    else if (a.t === 'delete') pages = this.store.setDeleted(a.ids, !inverse);
    else if (a.t === 'erase') pages = [...this.store.setDeleted(a.add, inverse), ...this.store.setDeleted(a.del, !inverse)];   // part of a stroke erased: undo removes the pieces and brings the whole stroke back
    else if (a.t === 'creates') pages = this.store.setDeleted(a.ids, inverse);
    else if (a.t === 'multi') { for (const m of a.list) { this.store.updateData(m.id, inverse ? m.before : m.after); const o = this.store.objs.get(m.id); if (o) pages.push(o.page_id); } }
    else if (a.t === 'edit') { this.store.updateData(a.id, inverse ? a.before : a.after); const o = this.store.objs.get(a.id); if (o) pages = [o.page_id]; }
    this.renderInk(); for (const p of pages) this.thumbDirty(p);
  }
  doUndo() {
    if (this.locked) return toast('Writing is locked by your teacher.', 'bad');
    this.commitEditor(); const a = this.undoStack.pop(); if (!a) return;
    this.applyAction(a, true); this.redoStack.push(a); this.updateUndo();
  }
  doRedo() {
    if (this.locked) return toast('Writing is locked by your teacher.', 'bad');
    this.commitEditor(); const a = this.redoStack.pop(); if (!a) return;
    this.applyAction(a, false); this.undoStack.push(a); this.updateUndo();
  }

  // ===================================================================== side panels
  togglePanel(name) {
    this.rectCache = null;
    this.panel = this.panel === name ? null : name;
    this.el.classList.toggle('side-closed', !this.panel);
    this.elSide.classList.toggle('wide', this.panel === 'people');
    this.renderPanel();
    if (this.panel === 'people') this.loadPeople();
    setTimeout(() => this.onResize(), 30);
  }

  setSide(...nodes) { this.elSide.replaceChildren(...nodes.filter(Boolean)); }

  renderPanel() {
    if (!this.panel) return;
    if (this.panel === 'pages') this.renderPagesPanel(); else this.renderPeoplePanel();
  }

  // ---- "My work": a bar that slides out from the left with every piece of work, to jump to another one
  async openWork() {
    if (!this.workPanel) return;
    const head = h('header', null, h('h2', null, 'My work'), h('button', { class: 'ib', 'aria-label': 'Close', onclick: () => this.closeWork() }, iconEl('close')));
    this.drawer.hidden = false; this.drawerBack.hidden = false; this.drawer.replaceChildren(head, h('p', { class: 'hint', style: { padding: '14px' } }, 'Loading…'));
    requestAnimationFrame(() => this.drawer.classList.add('open'));
    try { const body = await this.workPanel({ currentCode: this.code, pick: b => { this.closeWork(); this.switchBoard(b); } }); this.drawer.replaceChildren(head, body); }
    catch (e) { this.drawer.replaceChildren(head, h('p', { class: 'error', style: { padding: '14px' } }, 'Could not load your work. Check your internet.')); }
  }
  closeWork() { this.drawer.classList.remove('open'); this.drawerBack.hidden = true; setTimeout(() => { if (!this.drawer.classList.contains('open')) this.drawer.hidden = true; }, 260); }
  // the next board is made ready first; only then is this one closed (so a wrong code or a bad connection never leaves a blank screen)
  async switchBoard(b) { if (!b || b.code === this.code || !this.onSwitch) return; const next = await this.onSwitch(b); if (!next) return; this.destroy(); next.start(); }

  // ---- a student's own extra pages (assignment copies)
  addMyPageDialog() {
    if (this.locked) return toast('Writing is locked by your teacher.', 'bad');
    let orient = 'landscape';
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Page shape' });
    const draw = () => seg.replaceChildren(...[['landscape', 'Wide'], ['portrait', 'Tall']].map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(orient === k), onclick: () => { orient = k; draw(); } }, label)));
    draw();
    const add = async kind => { m.close(); await this.addMyPage(kind, orient); };
    const kinds = [['blank', 'Blank'], ['lined', 'Lines'], ['grid', 'Squares']];
    const m = modal({ title: 'Add a page', body: h('div', null, h('p', { class: 'hint', style: { marginBottom: '10px' } }, 'A new page for your own writing and drawing. Your teacher can see it.'), seg,
      h('div', { class: 'page-kinds' }, kinds.map(([k, label]) => h('button', { class: 'btn big', onclick: () => add(k) }, label)))), actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel')] });
  }
  async addMyPage(kind, orient) {
    const me = this.store.me; if (!me || !me.id) return toast('Could not add the page. Try again.', 'bad');
    const own = this.store.pages.filter(p => p.owner_id === me.id).length;
    if (own >= 20) return toast('You can add up to 20 pages.', 'bad');
    const { data, error } = await this.sb.from('pages').insert({ board_id: this.store.boardId, idx: 1000 + own, kind, w: 1000, h: PAGE_H[orient] || PAGE_H.landscape, owner_id: me.id }).select().single();
    if (error) return toast(friendlyError(error), 'bad');
    this.store.pages = [...this.store.allPages, data].sort((a, b) => a.idx - b.idx);
    this.store.emit('pages'); this.setPage(data.id, { user: true });
    toast('Page added.', 'ok');
  }
  async deleteMyPage(pg) {
    const ok = await confirmDialog({ title: 'Delete this page?', text: 'The page and everything on it will be deleted. This cannot be undone.', confirmLabel: 'Delete page', danger: true });
    if (!ok) return;
    const { error } = await this.sb.from('pages').delete().eq('id', pg.id);
    if (error) return toast(friendlyError(error), 'bad');
    this.store.pages = this.store.allPages.filter(p => p.id !== pg.id); this.store.emit('pages');
    toast('Page deleted.', 'ok');
  }

  renderPagesPanel() {
    const ps = this.store.pages, T = this.isTeacher;
    if (this.pageSel) { for (const id of [...this.pageSel]) if (!ps.some(p => p.id === id)) this.pageSel.delete(id); }
    const sel = () => this.pageSel;
    let lastClicked = -1;
    const list = ps.map((p, i) => {
      const cv = h('canvas', { width: 200, height: Math.round(200 * p.h / 1000) });
      const b = h('button', { class: 'thumb' + (sel() && sel().has(p.id) ? ' picked' : ''), 'aria-label': `Page ${i + 1}`, 'aria-current': String(p.id === this.pageId), 'data-page': p.id,
        onclick: e => {
          if (!sel()) return this.setPage(p.id, { user: true });
          if (e.shiftKey && lastClicked >= 0) { const [a, z] = [Math.min(lastClicked, i), Math.max(lastClicked, i)]; for (let k = a; k <= z; k++) sel().add(ps[k].id); }
          else if (sel().has(p.id)) sel().delete(p.id); else sel().add(p.id);
          lastClicked = i; this.refreshPageSel();
        } }, cv, h('span', { class: 'num' }, i + 1), h('span', { class: 'pick-mark', 'aria-hidden': 'true' }, '✓'));
      // the bookmark ribbon on the corner of the small page: one touch sets it
      const bm = T ? h('button', { class: 'tb-bm', type: 'button', 'aria-label': `Bookmark page ${i + 1}`, title: `Bookmark page ${i + 1}`, 'aria-pressed': String(!!p.bookmarked), hidden: !!this.pageSel,
        onpointerdown: e => { e.preventDefault(); e.stopPropagation(); this.toggleBookmark(p); }, onclick: e => { e.preventDefault(); e.stopPropagation(); if (e.detail === 0) this.toggleBookmark(p); } },
        (() => { const n = 'http://www.w3.org/2000/svg', sv = document.createElementNS(n, 'svg'); sv.setAttribute('viewBox', '0 0 24 30'); sv.setAttribute('aria-hidden', 'true'); const pa = document.createElementNS(n, 'path'); pa.setAttribute('d', 'M2 1h20v27l-10-7-10 7z'); sv.append(pa); return sv; })()) : null;
      this.thumbs.set(p.id, { cv, btn: b, bm, page: p, done: false });
      return h('div', { class: 'thumb-wrap' }, b, bm);
    });
    const foot = [];
    if (this.copy && !this.isTeacher) {       // a student can add pages of their own to their copy
      foot.push(h('button', { class: 'btn sm primary', onclick: () => this.addMyPageDialog() }, iconEl('plus', 18), 'Add a page'));
      this.btnDelMine = h('button', { class: 'btn sm danger', onclick: () => { const cur = this.store.pages.find(p => p.id === this.pageId); if (cur && cur.owner_id) this.deleteMyPage(cur); } }, iconEl('trash', 18), 'Delete this page');
      foot.push(this.btnDelMine); this.updateMyPageButtons();
    }
    // the teacher's tools: the bookmarks, and picking several pages to export or delete
    const tools = [];
    if (T) {
      this.bmHost = h('div', { class: 'bm-row' }); tools.push(this.bmHost);
      if (!this.pageSel) tools.push(h('div', { class: 'sel-row' }, h('button', { class: 'btn sm', disabled: ps.length < 1, onclick: () => { this.pageSel = new Set(); this.renderPagesPanel(); } }, iconEl('check', 16), 'Select pages')));
      else {
        const num = h('input', { class: 'input', placeholder: 'Pages like 3-7, 10', 'aria-label': 'Pick pages by number', inputmode: 'numeric', style: { minHeight: '32px', fontSize: '16px' } });
        const pick = () => { const v = num.value; const add = new Set(); for (const part of v.split(',')) { const m = part.trim().match(/^(\d+)\s*(?:-\s*(\d+))?$/); if (!m) continue; const a = +m[1], z = +(m[2] || m[1]); for (let k = Math.min(a, z); k <= Math.max(a, z); k++) if (ps[k - 1]) add.add(ps[k - 1].id); } if (!add.size) return toast('Type page numbers, like 3-7, 10.'); add.forEach(id => this.pageSel.add(id)); num.value = ''; this.refreshPageSel(); };
        num.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); pick(); } });
        this.selCount = h('b', { class: 'sel-n' }, '0 selected');
        tools.push(h('div', { class: 'sel-row on' },
          h('div', { class: 'sel-line' }, this.selCount, h('button', { class: 'btn sm', onclick: () => { ps.forEach(p => this.pageSel.add(p.id)); this.refreshPageSel(); } }, 'All'), h('button', { class: 'btn sm', onclick: () => { this.pageSel.clear(); this.refreshPageSel(); } }, 'None')),
          h('div', { class: 'sel-line' }, num, h('button', { class: 'btn sm', onclick: pick }, 'Pick'))));
        this.selExport = h('button', { class: 'btn sm primary', onclick: () => this.exportSelectedPages() }, iconEl('file', 18), 'Export PDF');
        this.selDelete = h('button', { class: 'btn sm danger', onclick: () => this.deleteSelectedPages() }, iconEl('trash', 18), 'Delete');
        foot.push(this.selExport, this.selDelete, h('button', { class: 'btn sm', onclick: () => { this.pageSel = null; this.renderPagesPanel(); } }, 'Done'));
      }
    }
    if (T && !this.pageSel) {
      foot.push(h('button', { class: 'btn sm primary', onclick: () => openAddPages({ sb: this.sb, boardId: this.store.boardId, pages: this.store.pages, onDone: () => { this.store.resync(); this.store.sendResync(); } }) }, iconEl('plus', 18), 'Add pages'));
      foot.push(h('button', { class: 'btn sm danger', disabled: ps.length < 1, onclick: () => this.deleteCurrentPage() }, iconEl('trash', 18), 'Delete this page'));
    }
    this.setSide(
      h('header', null, `Pages (${ps.length})`, h('button', { class: 'ib', 'aria-label': 'Close pages', onclick: () => this.togglePanel('pages') }, iconEl('close'))),
      tools.length ? h('div', { class: 'pg-tools' }, tools) : null,
      h('div', { class: 'scroll' }, list.length ? list : h('p', { class: 'hint' }, 'No pages yet.')),
      foot.length ? h('footer', null, foot) : null);
    this.drawBmRow(); this.refreshPageSel();
    if (!this.io) this.io = null;
    if (this.io) this.io.disconnect();
    this.io = new IntersectionObserver(es => { for (const en of es) if (en.isIntersecting) { const t = this.thumbs.get(en.target.dataset.page); if (t && !t.done) this.queueThumb(t); } }, { root: this.elSide.querySelector('.scroll'), rootMargin: '200px' });
    for (const t of this.thumbs.values()) if (t.btn.isConnected) this.io.observe(t.btn);
  }
  refreshPageSel() {
    const S = this.pageSel; if (!S) return;
    for (const [id, t] of this.thumbs) if (t.btn.isConnected) t.btn.classList.toggle('picked', S.has(id));
    const n = S.size; if (this.selCount) this.selCount.textContent = `${n} selected`;
    if (this.selExport) this.selExport.disabled = !n; if (this.selDelete) this.selDelete.disabled = !n;
  }
  selectedPages() { const ps = this.store.pages; return ps.map((p, i) => [p, i + 1]).filter(([p]) => this.pageSel && this.pageSel.has(p.id)); }
  exportSelectedPages() {
    const list = this.selectedPages(); if (!list.length) return;
    exportPagesDialog({ sb: this.sb, store: this.store, pages: list.map(x => x[0]), numbers: list.map(x => x[1]) });
  }
  async deleteSelectedPages() {
    const list = this.selectedPages(); if (!list.length) return;
    const all = list.length === this.store.pages.length;
    const ok = await confirmDialog({ title: `Delete ${list.length} page${list.length === 1 ? '' : 's'}?`, text: (all ? 'This is every page of the board. ' : '') + 'The pages and everything written on them will be removed for everyone. This cannot be undone.', confirmLabel: `Delete ${list.length} page${list.length === 1 ? '' : 's'}`, danger: true });
    if (!ok) return;
    const { error } = await this.sb.from('pages').delete().in('id', list.map(x => x[0].id));
    if (error) return toast(friendlyError(error), 'bad');
    this.pageSel = null;
    await this.store.resync(true); this.store.sendResync();
    toast(`${list.length} page${list.length === 1 ? '' : 's'} deleted.`, 'ok');
  }

  markThumbCurrent() { for (const [id, t] of this.thumbs) if (t.btn.isConnected) t.btn.setAttribute('aria-current', String(id === this.pageId)); }

  thumbDirty(pid) {
    const t = this.thumbs.get(pid);
    if (!t || !t.btn.isConnected) return;
    t.done = false;
    clearTimeout(t.timer); t.timer = setTimeout(() => { if (t.btn.isConnected && !t.done) this.queueThumb(t); }, 900);
  }
  queueThumb(t) { if (!this.thumbQueue.includes(t)) this.thumbQueue.push(t); this.pumpThumbs(); }
  async pumpThumbs() {
    while (this.thumbBusy < 2 && this.thumbQueue.length) {
      const t = this.thumbQueue.shift(); this.thumbBusy++;
      this.drawThumb(t).catch(() => {}).finally(() => { this.thumbBusy--; this.pumpThumbs(); });
    }
  }
  async drawThumb(t) {
    await this.renderer.draw(t.cv, t.page, this.store.pageObjects(t.page.id));
    t.done = true;
  }

  async deleteCurrentPage() {
    const pg = this.page; if (!pg) return;
    const i = this.store.pages.indexOf(pg) + 1;
    const ok = await confirmDialog({ title: `Delete page ${i}?`, text: 'The page and everything written on it will be removed for everyone. This cannot be undone.', confirmLabel: 'Delete page', danger: true });
    if (!ok) return;
    const { error } = await this.sb.from('pages').delete().eq('id', pg.id);
    if (error) return toast(friendlyError(error), 'bad');
    await this.store.resync(true); this.store.sendResync();
    toast('Page deleted.', 'ok');
  }

  // ---- people (teacher)
  async loadPeople() {
    const { data, error } = await this.sb.from('participants').select('id,name,last_seen,created_at').eq('board_id', this.store.boardId).order('name');
    if (error) return;
    this.participants = data; this.renderPeoplePanel();
  }
  renderPeoplePanel() {
    const onl = [...this.online.entries()].filter(([, m]) => m.role === 'student');
    const rows = this.participants.map(p => {
      const m = this.online.get(p.id);
      const isOn = !!m;
      return h('div', { class: 'person' + (isOn ? ' online' : '') + (this.focusPerson === p.id ? ' mark' : '') },
        h('span', { class: 'dot', title: isOn ? 'Online' : 'Offline' }),
        h('div', null, h('span', { class: 'nm' }, p.name), h('small', null, isOn ? (m.page ? `Online, page ${m.page}` : 'Online') : 'Offline')),
        h('div', { style: { display: 'flex' } },
          h('button', { class: 'x', title: 'Show only this student\'s ink', 'aria-label': `Show only ${p.name}'s ink`, 'aria-pressed': String(this.focusPerson === p.id), onclick: () => { this.focusPerson = this.focusPerson === p.id ? null : p.id; this.renderInk(); this.renderPeoplePanel(); } }, iconEl('eye', 18)),
          h('button', { class: 'x', title: 'Remove student', 'aria-label': `Remove ${p.name}`, onclick: () => this.removeStudent(p) }, iconEl('trash', 18))));
    });
    this.setSide(
      h('header', null, `People (${onl.length} online)`, h('button', { class: 'ib', 'aria-label': 'Close people', onclick: () => this.togglePanel('people') }, iconEl('close'))),
      h('div', { class: 'scroll' }, rows.length ? rows : h('p', { class: 'hint' }, 'No students have joined yet. Share the link or the code so they can type their name.')),
      this.focusPerson ? h('footer', null, h('button', { class: 'btn sm', onclick: () => { this.focusPerson = null; this.renderInk(); this.renderPeoplePanel(); } }, 'Show everyone\'s ink')) : null);
  }
  async removeStudent(p) {
    const ok = await confirmDialog({ title: `Remove ${p.name}?`, text: `${p.name} will be removed from this board and everything they wrote will be deleted. This cannot be undone.`, confirmLabel: 'Remove student', danger: true });
    if (!ok) return;
    const { error } = await this.sb.from('participants').delete().eq('id', p.id);
    if (error) return toast(friendlyError(error), 'bad');
    this.participants = this.participants.filter(x => x.id !== p.id);
    await this.store.resync(true); this.store.sendResync(); this.renderInk(); this.renderPeoplePanel();
    if (this.room) this.room.kick(p.id);
    toast(`${p.name} was removed.`, 'ok');
  }

  // ===================================================================== dialogs (teacher)
  shareDialog() { return shareDialog({ sb: this.sb, store: this.store }); }

  clearDialog() {
    const doClear = all => {
      const ids = [];
      const pages = all ? this.store.pages.map(p => p.id) : [this.pageId];
      for (const pid of pages) for (const o of this.store.pageObjects(pid)) if (!o.deleted) ids.push(o.id);
      if (!ids.length) { toast('Nothing to clear.'); return; }
      this.store.setDeleted(ids, true); this.pushUndo({ t: 'delete', ids }); this.renderInk(); pages.forEach(p => this.thumbDirty(p));
      toast(`Cleared ${ids.length} mark${ids.length === 1 ? '' : 's'}. Undo brings them back.`, 'ok');
    };
    const m = modal({
      title: 'Clear the board?',
      body: h('p', null, 'This removes the writing of everyone, including students. You can press Undo straight afterwards to bring it back.'),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn danger', onclick: () => { m.close(); doClear(false); } }, 'Clear this page'),
        h('button', { class: 'btn danger', onclick: () => { m.close(); doClear(true); } }, 'Clear all pages')],
    });
  }

  showRemoved() {
    this.root.replaceChildren(h('div', { class: 'entry' }, h('div', { class: 'side' },
      h('a', { class: 'brand big stack', href: BASE }, h('img', { class: 'mark', src: asset('img/logo-mark.png'), alt: '' }), h('img', { class: 'word', src: asset('img/logo-word.png'), alt: 'Bright EngMath' })),
      h('h1', null, 'You are not on this board any more'),
      h('p', { class: 'lead' }, 'Your teacher closed the link or removed you. Ask your teacher for the link again.'))));
    this.destroy();
  }
}
