// What the teacher can show to everybody in the room: a screen or a browser tab, or a video or sound file from her own device.
// It goes straight to the students like the cameras do. Nothing is uploaded and nothing is kept.
import { h, modal, toast } from './util.js';
import { iconEl } from './icons.js';

export const LIBRARY = 'https://brightengmath.com/library';
export const canShareScreen = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
const canPlayOut = () => { const p = window.HTMLMediaElement && window.HTMLMediaElement.prototype; return !!(p && (p.captureStream || p.mozCaptureStream)); };
const NO_FILE = 'This browser cannot share a video or sound file. Use Chrome or Edge on a computer.';

// -> { stream, kind, stop() } or null when she changed her mind
export async function shareScreen() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 }, width: { max: 1920 }, height: { max: 1080 } }, audio: true, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include' });
  } catch (e) { if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return null; throw new Error('The screen could not be shared. Try again.'); }
  const v = stream.getVideoTracks()[0]; if (v && 'contentHint' in v) v.contentHint = 'detail';
  return { stream, kind: 'screen', el: null, stop() { for (const t of stream.getTracks()) { t.onended = null; t.stop(); } } };
}

export async function shareMedia(file) {
  if (!canPlayOut()) throw new Error(NO_FILE);
  const sound = /^audio\//.test(file.type) || /\.(mp3|m4a|wav|ogg|aac)$/i.test(file.name), url = URL.createObjectURL(file);
  const el = h(sound ? 'audio' : 'video', { controls: true, playsinline: true }); el.src = url;
  const drop = () => { try { el.pause(); } catch (e) { /* fine */ } el.removeAttribute('src'); el.remove(); URL.revokeObjectURL(url); };
  try {
    await new Promise((ok, no) => { if (el.readyState >= 2) return ok(); el.addEventListener('loadeddata', ok, { once: true }); el.addEventListener('error', () => no(new Error('This file cannot be played here. Try an MP4 video or an MP3 sound.')), { once: true }); setTimeout(() => no(new Error('This file takes too long to open. Try a smaller one.')), 20000); });
    const stream = el.captureStream ? el.captureStream() : el.mozCaptureStream();
    await Promise.resolve(el.play()).catch(() => {});
    for (let i = 0; i < 20 && !stream.getTracks().length; i++) await new Promise(r => setTimeout(r, 100));
    if (!stream.getTracks().length) throw new Error(NO_FILE);
    return { stream, kind: sound ? 'sound' : 'video', el, stop() { for (const t of stream.getTracks()) { t.onended = null; t.stop(); } drop(); } };
  } catch (e) { drop(); throw e; }
}

// the "Share" window. onStart(share) begins it; onPicture and onPdf put a file on the board.
export function shareDialog({ onStart, onPicture, onPdf }) {
  const run = async fn => { try { const s = await fn(); if (s) onStart(s); } catch (e) { toast(e.message || 'That could not be shared.', 'bad'); } };
  const file = h('input', { type: 'file', class: 'rm-file', accept: 'image/*,video/*,audio/*,application/pdf,.pdf', tabindex: '-1', 'aria-hidden': 'true' });
  file.addEventListener('change', () => {
    const f = file.files && file.files[0]; if (!f) return; m.close();
    if (/^image\//.test(f.type) || /\.(jpe?g|png|gif|webp|heic)$/i.test(f.name)) onPicture(f);
    else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) onPdf(f);
    else if (/^(video|audio)\//.test(f.type) || /\.(mp4|mov|webm|mp3|m4a|wav|ogg|aac)$/i.test(f.name)) run(() => shareMedia(f));
    else toast('Choose a picture, a PDF, a video or a sound file.', 'bad');
  });
  const item = (ic, title, line, fn) => h('button', { class: 'rm-sitem', onclick: fn }, iconEl(ic, 30), h('span', null, h('b', null, title), h('small', null, line)));
  const screen = canShareScreen();
  const m = modal({ title: 'Share', body: h('div', { class: 'rm-slist' },
    screen ? item('screen', 'Screen or tab', 'For a video with sound, pick a tab and tick the box for tab audio.', () => { m.close(); run(shareScreen); }) : null,
    item('file', 'My files', 'Pictures and PDFs go on the board. A video or sound plays for everyone.', () => file.click()),
    item('library', 'Media library', screen ? 'Open the item there, then Share "Screen or tab" and tick tab audio.' : 'Opens in a new tab.', () => { window.open(LIBRARY, '_blank', 'noopener'); }),
    screen ? null : h('p', { class: 'hint' }, 'To share a screen or a tab, open the room on a computer.'), file) });
  return m;
}
