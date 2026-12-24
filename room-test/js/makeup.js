// Lip colour and blush on the teacher's own camera picture. MediaPipe (Google) finds the face on this device: no picture is sent anywhere.
// Nothing here is loaded until she switches Makeup on, and the camera never waits for it.
const V = '1.5.0', CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${V}`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const PATIENCE = 20000;

export const LIPS = [['rose', 'Rose', '#C8506A'], ['coral', 'Coral', '#E8604C'], ['red', 'Red', '#C21F32'], ['berry', 'Berry', '#8E2A4F'], ['nude', 'Nude', '#B9705F'], ['pink', 'Pink', '#E2659A']];
export const lipRgb = id => { const x = (LIPS.find(l => l[0] === id) || LIPS[0])[2]; return [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16) / 255); };

// the points of the face model that go round the lips, outside and inside, and the middle of each cheek with a point at the ear side
const OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
const CHEEKS = [50, 280], SIDES = [234, 454];

// draws where the makeup goes: red = lips, green = cheeks. points: 0..1 across the picture
export function paintMask(g, w, h, points) {
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  if (!points || points.length < 455) return false;
  const at = i => [points[i].x * w, points[i].y * h], ring = list => { list.forEach((i, k) => { const [x, y] = at(i); k ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); };
  g.globalCompositeOperation = 'lighter';
  const [ax, ay] = at(SIDES[0]), [bx, by] = at(SIDES[1]), r = Math.max(4, Math.hypot(bx - ax, by - ay) * 0.17);
  for (const c of CHEEKS) { const [x, y] = at(c), s = g.createRadialGradient(x, y, 0, x, y, r); s.addColorStop(0, 'rgb(0,255,0)'); s.addColorStop(1, 'rgb(0,0,0)'); g.fillStyle = s; g.fillRect(x - r, y - r, r * 2, r * 2); }
  g.globalCompositeOperation = 'source-over';
  g.beginPath(); ring(OUTER); ring(INNER); g.fillStyle = 'rgb(255,0,0)'; g.fill('evenodd');
  return true;
}

let ready = null;
async function load() {
  const v = await import(CDN + '/vision_bundle.mjs');
  const files = await v.FilesetResolver.forVisionTasks(CDN + '/wasm');
  const lm = await v.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' }, runningMode: 'VIDEO', numFaces: 1 });
  let last = 0;
  return { find(pic, now) { last = Math.max(last + 1, now); const r = lm.detectForVideo(pic, last); return (r && r.faceLandmarks && r.faceLandmarks[0]) || null; } };
}
export const faceFinder = {
  load,
  open() {
    if (!ready) {
      let t; const p = ready = Promise.race([this.load(), new Promise((ok, no) => { t = setTimeout(() => no(new Error('took too long')), PATIENCE); })]);
      p.then(() => clearTimeout(t), () => { clearTimeout(t); if (ready === p) ready = null; });
    }
    return ready;
  },
};
