// Finds the person in the camera picture, so a background can go behind them. MediaPipe (Google) does this on this device: no picture is sent anywhere.
// Nothing here is loaded until somebody picks a background.
const V = '1.5.0', CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${V}`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite';
const PATIENCE = 30000;          // the first time about 14 MB has to come in; after that the browser has it

let ready = null;
async function load() {
  const v = await import(CDN + '/vision_bundle.mjs');
  const files = await v.FilesetResolver.forVisionTasks(CDN + '/wasm');
  const seg = await v.ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
  let last = 0;
  return {
    // -> { data: 0..255 for every point (255 = the person), w, h }
    find(video, now) {
      last = Math.max(last + 1, now); let out = null;
      seg.segmentForVideo(video, last, r => {
        const all = r.confidenceMasks, m = all && all[all.length - 1]; if (!m) return;         // (this model gives one mask, and it is the person)
        const f = m.getAsFloat32Array(), data = new Uint8Array(f.length); for (let i = 0; i < f.length; i++) data[i] = f[i] * 255;
        out = { data, w: m.width, h: m.height };
      });
      return out;
    },
  };
}
export const segmenter = {
  load,
  open() {
    if (!ready) {
      let t; const p = ready = Promise.race([this.load(), new Promise((ok, no) => { t = setTimeout(() => no(new Error('took too long')), PATIENCE); })]);
      p.then(() => clearTimeout(t), () => { clearTimeout(t); if (ready === p) ready = null; });       // (after a failure the next tap tries again)
    }
    return ready;
  },
};
