// A soft camera filter for the teacher: smoother skin, a brighter face and a warmer or cooler tone. It never changes the shape of anything.
// The camera picture is drawn through a small WebGL program on this device, and the drawn picture is what the others receive.
// If anything here does not work on a device, the room goes back to the normal camera.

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
varying vec2 uv; uniform sampler2D tex; uniform vec2 px; uniform float smoothing, bright, warm;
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

  // track: the camera. Returns the filtered video track. Throws when this device cannot do it.
  async start(track, look) {
    this.stop();
    const run = this.run; this.look = { ...look };
    const canvas = document.createElement('canvas');
    if (!canvas.captureStream) throw new Error('no captureStream');
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('no webgl');
    const video = document.createElement('video');
    video.muted = true; video.autoplay = true; video.playsInline = true; video.setAttribute('muted', ''); video.setAttribute('playsinline', '');
    for (const el of [video, canvas]) { el.setAttribute('aria-hidden', 'true'); el.className = 'rm-hidden'; document.body.append(el); }      // (iPads stop a video that is not on the page)
    this.video = video; this.canvas = canvas; this.gl = gl;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (run === this.run) this.onFail(); });
    try {
      this.setUp(gl);
      video.srcObject = new MediaStream([track]);
      Promise.resolve(video.play()).catch(() => {});
      for (let i = 0; i < 40 && !(video.videoWidth && video.readyState >= 2); i++) await new Promise(r => setTimeout(r, 50));
      if (run !== this.run) throw new Error('stopped');
      if (!video.videoWidth) throw new Error('no picture');
      this.draw();
      this.out = canvas.captureStream(15).getVideoTracks()[0];
      if (!this.out) throw new Error('no filtered track');
    } catch (e) { if (run === this.run) this.stop(); throw e; }
    this.stopTick = ticker(() => { try { this.draw(); } catch (e) { console.warn('filter', e); if (run === this.run) this.onFail(); } }, 66);
    return this.out;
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
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    this.u = {}; for (const n of ['px', 'smoothing', 'bright', 'warm']) this.u[n] = gl.getUniformLocation(prog, n);
  }

  draw() {
    const { gl, video, canvas, u, look } = this;
    if (!gl || !video.videoWidth || video.readyState < 2) return;
    // a phone turned on its side swaps width and height: follow it
    const k = Math.min(1, LONG_SIDE / Math.max(video.videoWidth, video.videoHeight)), w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    const unit = Math.max(w, h) / 320;      // the softening looks the same at every size
    gl.uniform2f(u.px, unit / w, unit / h);
    gl.uniform1f(u.smoothing, look.smooth / 100 * 0.9);
    gl.uniform1f(u.bright, look.bright / 100);
    gl.uniform1f(u.warm, look.warm / 50);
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
    this.stopTick = this.out = this.video = this.canvas = this.gl = null;
  }
}
