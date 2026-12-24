// The camera picture on its way out: a background behind the person (everybody) and a soft filter on the person (the teacher):
// smoother skin, a brighter face and a warmer or cooler tone. It never changes the shape of anything.
// The camera picture is drawn through a small WebGL program on this device, and the drawn picture is what the others receive.
// If anything here does not work on a device, the room goes back to the normal camera.
import { segmenter } from './segmenter.js';
import { coverDraw } from './backgrounds-art.js';

export const LOOK_DEFAULT = { on: false, smooth: 55, bright: 30, warm: 10 };
const KEY = 'bem-room-look';
const LONG_SIDE = 480;       // the picture is small on screen: no need to work on more than this

export function loadLook() {
  const look = { ...LOOK_DEFAULT };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (typeof s.on === 'boolean') look.on = s.on;
    for (const k of ['smooth', 'bright', 'warm']) if (Number.isFinite(s[k])) look[k] = s[k];
  } catch (e) { /* the normal values */ }
  return look;
}
export function saveLook(look) { try { localStorage.setItem(KEY, JSON.stringify(look)); } catch (e) { /* kept for this visit only */ } }

const VERT = `attribute vec2 p; varying vec2 uv; void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
export const FRAG = `precision mediump float;
varying vec2 uv; uniform sampler2D tex, bgTex, maskTex; uniform float useBg; uniform vec2 px; uniform float smoothing, bright, warm;
const vec3 LUMA = vec3(0.299, 0.587, 0.114);
void tap(vec2 off, vec3 mid, inout vec3 sum, inout float total) {
  vec3 c = texture2D(tex, uv + off * px).rgb; vec3 d = c - mid;
  float w = exp(-dot(d, d) * 45.0);           // a very different colour (an eye, a lip, hair) counts for almost nothing, so edges stay sharp
  sum += c * w; total += w;
}
void main() {
  vec3 mid = texture2D(tex, uv).rgb;
  vec3 sum = mid; float total = 1.0;
  tap(vec2( 2.0, 0.0), mid, sum, total); tap(vec2(-2.0, 0.0), mid, sum, total); tap(vec2(0.0,  2.0), mid, sum, total); tap(vec2(0.0, -2.0), mid, sum, total);
  tap(vec2( 3.0, 3.0), mid, sum, total); tap(vec2(-3.0, 3.0), mid, sum, total); tap(vec2(3.0, -3.0), mid, sum, total); tap(vec2(-3.0, -3.0), mid, sum, total);
  tap(vec2( 5.0, 0.0), mid, sum, total); tap(vec2(-5.0, 0.0), mid, sum, total); tap(vec2(0.0,  5.0), mid, sum, total); tap(vec2(0.0, -5.0), mid, sum, total);
  float y = dot(mid, LUMA);
  float cb = 0.5 - 0.168736 * mid.r - 0.331264 * mid.g + 0.5 * mid.b;
  float cr = 0.5 + 0.5 * mid.r - 0.418688 * mid.g - 0.081312 * mid.b;
  float skin = smoothstep(0.28, 0.34, cb) * (1.0 - smoothstep(0.49, 0.54, cb)) * smoothstep(0.50, 0.55, cr) * (1.0 - smoothstep(0.68, 0.73, cr));
  vec3 col = mix(mid, sum / total, skin * smoothing);
  col += bright * (1.0 - y) * (0.22 + 0.10 * skin);      // lifts the darker parts most, so light areas do not burn out
  col.r += warm * 0.06; col.b -= warm * 0.06;
  if (useBg > 0.5) col = mix(texture2D(bgTex, uv).rgb, col, smoothstep(0.35, 0.75, texture2D(maskTex, uv).r));      // the filter is on the person only
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// a timer that keeps going when the teacher looks at another tab
function ticker(fn, ms) {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }));
    const w = new Worker(url); URL.revokeObjectURL(url);
    let back = 0;
    w.onmessage = fn; w.onerror = () => { w.terminate(); back = setInterval(fn, ms); };
    return () => { w.terminate(); clearInterval(back); };
  } catch (e) { const t = setInterval(fn, ms); return () => clearInterval(t); }
}

export class CameraFilter {
  constructor({ onFail = () => {} } = {}) { this.onFail = onFail; this.look = { ...LOOK_DEFAULT }; this.run = 0; }

  // track: the camera; bg: a picture to put behind the person, or null. Returns the finished video track.
  // Throws when this device cannot do it (e.bg is set when it is only the background that does not work).
  async start(track, look, bg = null) {
    this.stop();
    const run = this.run; this.look = { ...look }; this.track = track; this.bg = bg;
    const canvas = document.createElement('canvas');
    if (!canvas.captureStream) throw new Error('no captureStream');
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('no webgl');
    const video = document.createElement('video');
    video.muted = true; video.autoplay = true; video.playsInline = true; video.setAttribute('muted', ''); video.setAttribute('playsinline', '');
    for (const el of [video, canvas]) { el.setAttribute('aria-hidden', 'true'); el.className = 'rm-hidden'; document.body.append(el); }      // (iPads stop a video that is not on the page)
    this.video = video; this.canvas = canvas; this.gl = gl;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (run === this.run) this.onFail('all'); });
    try {
      this.setUp(gl);
      video.srcObject = new MediaStream([track]);
      Promise.resolve(video.play()).catch(() => {});
      for (let i = 0; i < 40 && !(video.videoWidth && video.readyState >= 2); i++) await new Promise(r => setTimeout(r, 50));
      if (run !== this.run) throw new Error('stopped');
      if (!video.videoWidth) throw new Error('no picture');
      if (bg) await this.openSeg(run);
      this.draw();
      if (bg && !this.mask) throw Object.assign(new Error('no mask'), { bg: true });
      this.out = canvas.captureStream(15).getVideoTracks()[0];
      if (!this.out) throw new Error('no filtered track');
    } catch (e) { if (run === this.run) this.stop(); throw e; }
    this.stopTick = ticker(() => { try { this.draw(); } catch (e) { console.warn('filter', e && e.message); if (run === this.run) this.onFail(e && e.bg ? 'bg' : 'all'); } }, 66);
    return this.out;
  }
  // the part that finds the person in the picture is only loaded when somebody picks a background
  async openSeg(run = this.run) {
    try { const s = await segmenter.open(); if (run !== this.run) throw new Error('stopped'); this.seg = s; this.mask = null; this.segSkip = 0; }
    catch (e) { throw Object.assign(new Error('background: ' + (e && e.message || e)), { bg: run === this.run }); }
  }
  // another background while the camera is running: the track that is being sent stays the same
  async setBackground(bg) {
    if (bg && !this.seg) await this.openSeg();
    this.bg = bg; this.bgFor = null; if (!bg) { this.seg = null; this.mask = null; }
  }
  findPerson(now) {
    if (this.segSkip > 0) { this.segSkip--; return; }
    const t0 = performance.now();
    let m; try { m = this.seg.find(this.video, now); } catch (e) { throw Object.assign(new Error('background: ' + (e && e.message || e)), { bg: true }); }
    if (!m) return;
    if (this.mask && this.mask.data.length === m.data.length) for (let i = 0; i < m.data.length; i++) m.data[i] = (m.data[i] * 3 + this.mask.data[i]) >> 2;       // (a little of the last one stays, so the edge does not flicker)
    this.mask = m; const ms = performance.now() - t0; this.segSkip = ms > 90 ? 2 : ms > 45 ? 1 : 0;       // a slow device looks for the person less often
  }

  setUp(gl) {
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader'); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('shader link');
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    // 0: the camera, 1: the background, 2: where the person is
    this.tex = [0, 1, 2].map(i => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; });
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.u = {}; for (const n of ['px', 'smoothing', 'bright', 'warm', 'useBg', 'tex', 'bgTex', 'maskTex']) this.u[n] = gl.getUniformLocation(prog, n);
    gl.uniform1i(this.u.tex, 0); gl.uniform1i(this.u.bgTex, 1); gl.uniform1i(this.u.maskTex, 2);
  }

  draw() {
    const { gl, video, canvas, u, look } = this;
    if (!gl || !video.videoWidth || video.readyState < 2) return;
    // a phone turned on its side swaps width and height: follow it
    const k = Math.min(1, LONG_SIDE / Math.max(video.videoWidth, video.videoHeight)), w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    const withBg = !!(this.bg && this.seg);
    if (withBg) {
      this.findPerson(performance.now());
      if (!this.mask) return;                      // never one picture of the real room while a background is chosen
      const key = w + 'x' + h;
      if (this.bgFor !== key) { const c = document.createElement('canvas'); c.width = w; c.height = h; coverDraw(c.getContext('2d'), this.bg, w, h); gl.activeTexture(gl.TEXTURE1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c); this.bgFor = key; }
      gl.activeTexture(gl.TEXTURE2); gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, this.mask.w, this.mask.h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.mask.data);
    }
    gl.activeTexture(gl.TEXTURE0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    gl.uniform1f(u.useBg, withBg ? 1 : 0);
    const unit = Math.max(w, h) / 320;      // the softening looks the same at every size
    gl.uniform2f(u.px, unit / w, unit / h);
    gl.uniform1f(u.smoothing, look.on === false ? 0 : look.smooth / 100 * 0.9);
    gl.uniform1f(u.bright, look.on === false ? 0 : look.bright / 100);
    gl.uniform1f(u.warm, look.on === false ? 0 : look.warm / 50);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  set(look) { this.look = { ...look }; }

  stop() {
    this.run++;
    if (this.stopTick) this.stopTick();
    if (this.out) this.out.stop();
    if (this.video) { this.video.srcObject = null; this.video.remove(); }
    if (this.canvas) this.canvas.remove();
    if (this.gl) { const lose = this.gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); }
    this.stopTick = this.out = this.video = this.canvas = this.gl = this.seg = this.mask = this.bgFor = this.bg = this.track = null;
  }
}
