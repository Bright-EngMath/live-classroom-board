// The door for the teacher: the library's own page, in a frame, with the library's own login. "Start class" only works after that page has said it is ready,
// which it does for somebody who is signed in. (This is a check in the browser. A class costs no data, so nothing more is guarded here.)
import { h } from './util.js';
import { libraryFrame, HOME } from './libpick.js';

const LATE = 8000;
export function gate({ onReady }) {
  const say = h('p', { class: 'cl-say', role: 'status' }, 'Opening the library…');
  const box = h('div', { class: 'cl-gate' }); let cur = null, timer = 0, ready = false;
  const open = () => {
    if (cur) cur.stop(); clearTimeout(timer); again.hidden = true; say.textContent = 'Opening the library…';
    cur = libraryFrame(d => {
      if (ready) return;
      if (d.type === 'ready') { ready = true; clearTimeout(timer); box.hidden = again.hidden = true; say.textContent = 'You are signed in to the library.'; onReady(); }
      else if (d.type === 'login') { clearTimeout(timer); again.hidden = true; box.hidden = false; say.textContent = 'Sign in to the library below. Then you can start the class.'; }
    });
    box.hidden = false; box.replaceChildren(cur.frame);
    timer = setTimeout(() => { if (ready) return; say.textContent = 'The library has not answered yet. If you see its login below, sign in there. If the space is empty, check your internet and try again.'; again.hidden = false; }, LATE);
  };
  const again = h('div', { class: 'cl-again', hidden: true }, h('button', { class: 'btn', onclick: open }, 'Try again'), h('button', { class: 'btn', onclick: () => window.open(HOME + '/library', '_blank', 'noopener') }, 'Open the library in a new tab'));
  open();
  return { el: h('div', { class: 'cl-door' }, h('h2', null, 'Sign in to the media library'), say, again, box), stop() { clearTimeout(timer); cur.stop(); box.replaceChildren(); } };
}
