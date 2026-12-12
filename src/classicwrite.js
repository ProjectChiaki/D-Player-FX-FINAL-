// Writing classic D-Player dances: a .dmp motion pool (one motion) and the .dsq routine that plays it straight through.
// Same layout the Blender add-on writes (classic_format.build_dmp / build_dsq), see classic.js for the reader.
import pako from 'pako';

const SCRAMBLE_K = 37, MIN_ZLIB_SIZE = 2048;
// zlib, then D-Player's scramble: the first and last k bytes swapped and reversed, k appended
function encodeFile(raw) {
  let z = pako.deflate(raw, { level: 6 });          // the same zlib header (78 9C) as every original file
  if (z.length < MIN_ZLIB_SIZE) { const p = new Uint8Array(MIN_ZLIB_SIZE); p.set(z); z = p; }
  const n = z.length, k = SCRAMBLE_K, d = new Uint8Array(n + 1);
  d.set(z);
  for (let i = 0; i < k; i++) { d[i] = z[n - 1 - i]; d[n - k + i] = z[k - 1 - i]; }
  d[n] = k;
  return d;
}
class Buf {
  constructor() { this.a = []; }
  u8(v) { this.a.push(v & 255); return this; }
  u16(v) { v = Math.max(0, Math.min(65535, Math.round(v))); this.a.push(v & 255, v >> 8); return this; }
  i16(v) { v = Math.max(-32768, Math.min(32767, Math.round(v))); if (v < 0) v += 65536; this.a.push(v & 255, v >> 8); return this; }
  u32(v) { v >>>= 0; this.a.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24); return this; }
  bytes(b) { for (const x of b) this.a.push(x); return this; }
  str(s) { for (const ch of s) this.a.push(ch.charCodeAt(0) & 255); return this; }
  out() { return Uint8Array.from(this.a); }
}
export const newPoolId = () => (0x77000000 | (0x100000 + Math.floor(Math.random() * 0xEFFFFF))) >>> 0;

// motions: [{ segs, root: [[x,y,z] in motion units], quats: [[19 x [x,y,z,w]] per frame], fing?: { shapes: [[22 centidegrees]], left: [shape# per frame], right: [...] } }]
// Every original motion ends with "MMEND " (after the optional "MMFING" hands), and every record with "AI" u16 "EM":
// without them the original D-Player cannot read the motion (D-Player FX can).
export function buildDmp(poolId, motions) {
  const recs = motions.map((m, i) => {
    const frames = m.root.length;
    if (frames > 65535) throw new Error('dance too long (at most 65535 frames)');
    const raw = new Buf().u8(Math.max(1, Math.min(255, m.segs))).u16(frames);
    for (const r of m.root) raw.i16(r[0]).i16(r[1]).i16(r[2]);
    for (const fr of m.quats) for (let q of fr) {
      const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
      q = q.map((c) => c / n);
      if (q[3] < 0) q = q.map((c) => -c);
      for (const c of q) raw.i16(Math.max(-10000, Math.min(10000, c * 10000)));
    }
    if (m.fing && m.fing.shapes && m.fing.shapes.length) {
      // hand movements: K shapes of 22 angles; per hand and frame a shape number (state >= 0 = holding it)
      const K = Math.min(255, m.fing.shapes.length);
      raw.str('MMFING').u32(6 + K * 44 + 8 * frames).u16(frames).u16(K).i16(0);
      for (let k = 0; k < K; k++) for (let j = 0; j < 22; j++) raw.i16(m.fing.shapes[k][j] || 0);
      for (const side of ['left', 'right']) {
        const st = m.fing[side] || [];
        for (let f = 0; f < frames; f++) raw.i16(Math.max(0, Math.min(K - 1, st[f] || 0)));
        for (let f = 0; f < frames; f++) raw.i16(0);
      }
    }
    raw.str('MMEND ');
    const body = encodeFile(raw.out());
    return new Buf().u16(i).str('MM').u32(body.length).bytes(body).str('AI').u16(0).str('EM').out();
  });
  const out = new Buf().str('MP').u8(1).u32(poolId).u16(recs.length);
  for (const r of recs) out.u32(r.length);
  for (const r of recs) out.bytes(r);
  return out.out();
}

// slot i shows segment i of the pool's first motion for slotMs[i] milliseconds
export function buildDsq(poolId, nSlots, slotMs, sound = null) {
  const n = nSlots;
  const o = new Buf().str('SQ').u8(1).u16(n);
  if (sound) { const sb = [...sound].map((c) => c.charCodeAt(0) & 255).slice(0, 250); o.str('SF').u8(sb.length).bytes(sb); }
  o.str('MS').u8(1).u16(n).u8(1);
  for (let i = 0; i < n; i++) o.u16(0);
  for (let i = 0; i < n; i++) o.u16(i);
  o.u16(1).u32(poolId).u16(0);
  o.str('CS').u8(1).u16(n); for (let i = 0; i < 3 * n; i++) o.u16(0xffff); o.u16(0);
  o.str('BS').u8(1).u16(0).u16(n);
  for (const ms of slotMs) {
    const q = [Math.floor(ms / 4), Math.floor(ms / 4), Math.floor(ms / 4)];
    q.push(Math.round(ms - q[0] * 3));
    o.u8(4); for (const x of q) o.u16(x);
  }
  o.str('SE');
  return pako.deflate(o.out(), { level: 9 });
}
