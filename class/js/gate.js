// The door for the teacher: the library's own page, in a frame, with the library's own login. "Start class" only works after that page has said it is ready,
// which it does for a subscriber who is signed in. While the library signs nothing yet (LIB_KEY is empty) its word is enough; with the key it must bring a room code
// and a certificate for the key of this very device (door.js), and students check that certificate too.
import { h } from './util.js';
import { libraryFrame, HOME } from './libpick.js';
import { CONFIG } from '../config.js';
import { checkCert, okCode } from './door.js';

const LATE = 8000;
export function gate({ who, onReady, onNoSub }) {
  const say = h('p', { class: 'cl-say', role: 'status' }, 'Opening the library…');
  const box = h('div', { class: 'cl-gate' }); let cur = null, timer = 0, ready = false;
  const open = () => {
    if (cur) cur.stop(); clearTimeout(timer); again.hidden = true; say.textContent = 'Opening the library…'; const mine = {};
    const go = pass => { ready = true; clearTimeout(timer); box.hidden = again.hidden = true; say.textContent = 'You are signed in to the library.'; onReady(pass); };
    cur = libraryFrame(async d => {
      if (ready) return;
      if (d.type === 'ready') {
        if (d.sub === false) { ready = true; clearTimeout(timer); cur.stop(); return onNoSub(); }
        if (!CONFIG.CODE_JOIN) return go(null);
        const c = d.sub === true && okCode(d.code) ? await checkCert(d.cert, d.sig, d.code) : null; if (ready || cur.mine !== mine) return;
        if (!c || c.k !== who.fp || c.state !== 'ok') { clearTimeout(timer); again.hidden = false; say.textContent = c && c.k === who.fp ? 'Check the date and time on this device, then try again.' : 'The library could not confirm your room code. Please try again.'; return; }
        go({ code: d.code, cert: d.cert, sig: d.sig });
      } else if (d.type === 'login') { clearTimeout(timer); again.hidden = true; box.hidden = false; say.textContent = 'Sign in to the library below. Then you can start the class.'; }
    }, CONFIG.CODE_JOIN ? who.fp : ''); cur.mine = mine;
    box.hidden = false; box.replaceChildren(cur.frame);
    timer = setTimeout(() => { if (ready) return; say.textContent = 'The library has not answered yet. If you see its login below, sign in there. If the space is empty, check your internet and try again.'; again.hidden = false; }, LATE);
  };
  const again = h('div', { class: 'cl-again', hidden: true }, h('button', { class: 'btn', onclick: open }, 'Try again'), h('button', { class: 'btn', onclick: () => window.open(HOME + '/library', '_blank', 'noopener') }, 'Open the library in a new tab'));
  open();
  return { el: h('div', { class: 'cl-door' }, h('h2', null, 'Sign in to the media library'), say, again, box), stop() { clearTimeout(timer); cur.stop(); box.replaceChildren(); } };
}
