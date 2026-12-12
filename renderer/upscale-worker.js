// AI texture upscaler (Real-ESRGAN compact models, x4) running off the main thread.
// in: { id, model: 'anime'|'general', w, h, rgb: Float32Array(3*h*w, planar 0..1) }  out: { id, w, h, rgb } or { id, error }
importScripts('ort/ort.webgpu.min.js');
ort.env.wasm.wasmPaths = new URL('ort/', self.location.href).href;
ort.env.wasm.numThreads = 1;
const sessions = {};
let ep = null;
async function session(model) {
  if (sessions[model]) return sessions[model];
  const url = new URL('models/' + model + '.onnx', self.location.href).href;
  const buf = await (await fetch(url)).arrayBuffer();
  const tries = ep ? [ep] : (self.navigator.gpu ? ['webgpu', 'wasm'] : ['wasm']);
  let last;
  for (const e of tries) {
    try { sessions[model] = await ort.InferenceSession.create(buf, { executionProviders: [e] }); ep = e; return sessions[model]; }
    catch (err) { last = err; }
  }
  throw last;
}
// tiles keep memory and GPU buffers small; neighbours overlap so the seams don't show
async function upscale(s, w, h, rgb) {
  const T = 128, PAD = 8, S = 4, W2 = w * S, H2 = h * S;
  const out = new Float32Array(3 * W2 * H2);
  for (let ty = 0; ty < h; ty += T) for (let tx = 0; tx < w; tx += T) {
    const x0 = Math.max(0, tx - PAD), y0 = Math.max(0, ty - PAD), x1 = Math.min(w, tx + T + PAD), y1 = Math.min(h, ty + T + PAD);
    const tw = x1 - x0, th = y1 - y0, inp = new Float32Array(3 * tw * th);
    for (let c = 0; c < 3; c++) for (let y = 0; y < th; y++) inp.set(rgb.subarray(c * w * h + (y0 + y) * w + x0, c * w * h + (y0 + y) * w + x1), c * tw * th + y * tw);
    const r = await s.run({ input: new ort.Tensor('float32', inp, [1, 3, th, tw]) });
    const o = await r.output.getData();
    const ow = tw * S, oh = th * S;
    // copy back only this tile's own area (without the overlap)
    const cx0 = (tx - x0) * S, cy0 = (ty - y0) * S, cw = Math.min(T, w - tx) * S, ch = Math.min(T, h - ty) * S;
    for (let c = 0; c < 3; c++) for (let y = 0; y < ch; y++) {
      const src = c * ow * oh + (cy0 + y) * ow + cx0;
      out.set(o.subarray(src, src + cw), c * W2 * H2 + (ty * S + y) * W2 + tx * S);
    }
    r.output.dispose && r.output.dispose();
  }
  return { w: W2, h: H2, rgb: out };
}
let queue = Promise.resolve();
self.onmessage = (e) => {
  const { id, model, w, h, rgb } = e.data;
  queue = queue.then(async () => {
    try {
      const s = await session(model || 'anime');
      const r = await upscale(s, w, h, rgb);
      self.postMessage({ id, ...r, ep }, [r.rgb.buffer]);
    } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
  });
};
