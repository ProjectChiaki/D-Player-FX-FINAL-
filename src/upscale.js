// AI upscaling (Real-ESRGAN compact, x4) through renderer/upscale-worker.js.
// upscaleCanvas(canvas, scale 2|4, model) -> new canvas; colour from the model, alpha resampled smoothly.
let worker = null, seq = 0;
const waiting = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('upscale-worker.js', document.baseURI).href);
  worker.onmessage = (e) => { const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); w(e.data); } };
  worker.onerror = (e) => { for (const w of waiting.values()) w({ error: e.message || 'upscaler failed' }); waiting.clear(); worker = null; };
  return worker;
}
export let lastBackend = '';
export async function upscaleCanvas(src, scale = 4, model = 'anime') {
  const w = src.width, h = src.height;
  const px = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const n = w * h, rgb = new Float32Array(3 * n);
  let opaque = true;
  for (let i = 0; i < n; i++) {
    const a = px[i * 4 + 3];
    if (a < 255) opaque = false;
    rgb[i] = px[i * 4] / 255; rgb[n + i] = px[i * 4 + 1] / 255; rgb[2 * n + i] = px[i * 4 + 2] / 255;
  }
  const id = ++seq;
  const r = await new Promise((res) => { waiting.set(id, res); getWorker().postMessage({ id, model, w, h, rgb }, [rgb.buffer]); });
  if (r.error) throw new Error(r.error);
  lastBackend = r.ep || '';
  const W = r.w, H = r.h, N = W * H, o = r.rgb;
  const big = document.createElement('canvas'); big.width = W; big.height = H;
  const g = big.getContext('2d');
  const id2 = g.createImageData(W, H), d = id2.data;
  // alpha: a smooth 4x of the original alpha
  let al = null;
  if (!opaque) {
    const ac = document.createElement('canvas'); ac.width = W; ac.height = H;
    const ag = ac.getContext('2d'); ag.imageSmoothingQuality = 'high'; ag.drawImage(src, 0, 0, W, H);
    al = ag.getImageData(0, 0, W, H).data;
  }
  for (let i = 0; i < N; i++) {
    d[i * 4] = o[i] * 255 + 0.5; d[i * 4 + 1] = o[N + i] * 255 + 0.5; d[i * 4 + 2] = o[2 * N + i] * 255 + 0.5;
    d[i * 4 + 3] = al ? al[i * 4 + 3] : 255;
  }
  g.putImageData(id2, 0, 0);
  if (scale === 4) return big;
  const c = document.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const cg = c.getContext('2d'); cg.imageSmoothingQuality = 'high'; cg.drawImage(big, 0, 0, c.width, c.height);
  return c;
}
// quick content hash (FNV-1a over a sample of the pixels + size) for the on-disk cache
export function pictureKey(c, extra = '') {
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let h1 = 0x811c9dc5, h2 = 0x12345678;
  const step = Math.max(1, Math.floor(d.length / 4 / 65536)) * 4;
  for (let i = 0; i < d.length; i += step) {
    h1 = Math.imul(h1 ^ d[i] ^ (d[i + 1] << 8) ^ (d[i + 2] << 16) ^ (d[i + 3] << 24), 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (d[i + 2] | (d[i] << 8)), 2246822519) >>> 0;
  }
  return `${c.width}x${c.height}_${h1.toString(16)}${h2.toString(16)}${extra}`;
}
