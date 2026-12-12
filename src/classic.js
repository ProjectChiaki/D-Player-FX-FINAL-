// Classic D-Player motions (.dmp motion pools) and dance sequences (.dsq) -> THREE.AnimationClip
//
// .dmp : "MP" u8 ver, u32 id, u16 n, n*u32 record sizes; record = u16 index, "MM", u32 size, scrambled zlib
//        motion = u8 segments, u16 frames, frames*(i16 x,y,z root), frames * 19 bones * (i16 qx,qy,qz,qw)/10000
// .dsq : zlib; blocks "SF" (sound file), "MS"/"M0" (slot -> pool/segment), "BS" (beats per slot in ms)
import * as THREE from 'three';
import pako from 'pako';
import { decodeDsz } from './dsz.js';

export const CLASSIC_BONES = [
  'Hips', 'Spine', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot',
  'RightUpLeg', 'RightLeg', 'RightFoot',
];
const PARENTS = [-1, 0, 1, 2, 3, 2, 5, 6, 7, 2, 9, 10, 11, 0, 13, 14, 0, 16, 17];
// typical D-Player skeleton (mm), from the bundled sample character
const OFFSETS = [[0, 0, 0], [0, 70, 0], [0, 150, 0], [0, 260, 0], [0, 50, 0], [70, 220, -10], [80, -20, 0], [240, 0, 0], [250, 0, 0],
  [-70, 220, -10], [-80, -20, 0], [-240, 0, 0], [-250, 0, 0], [80, -80, 0], [10, -400, 0], [20, -400, 0], [-80, -80, 0], [-10, -400, 0], [-20, -400, 0]];
export const ROOT_REF = 2419; // root height in the motion files when standing (stand.dmp)
const HIPS_MM = 1100;

export function makeClassicRig() {
  const g = new THREE.Group();
  g.name = 'classic-rig';
  const bones = CLASSIC_BONES.map((n, i) => { const b = new THREE.Bone(); b.name = n; b.position.set(...OFFSETS[i]); return b; });
  bones[0].position.set(0, HIPS_MM, 0);
  PARENTS.forEach((p, i) => { if (p >= 0) bones[p].add(bones[i]); });
  g.add(bones[0]);
  g.updateMatrixWorld(true);
  return g;
}

export function dmpId(bytes) {
  if (bytes[0] !== 0x4d || bytes[1] !== 0x50) return null;
  return (bytes[3] | (bytes[4] << 8) | (bytes[5] << 16) | (bytes[6] << 24)) >>> 0;
}

export function parseDmp(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0x4d || bytes[1] !== 0x50) throw new Error('not a motion pool');
  const id = dv.getUint32(3, true);
  const n = dv.getUint16(7, true);
  let p = 9 + 4 * n;
  const motions = [];
  for (let i = 0; i < n; i++) {
    const size = dv.getUint32(9 + 4 * i, true);
    const cs = dv.getUint32(p + 4, true);
    const raw = decodeDsz(bytes.subarray(p + 8, p + 8 + cs));
    const rv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const segs = raw[0];
    const frames = rv.getUint16(1, true);
    const root = new Int16Array(frames * 3);
    for (let k = 0; k < frames * 3; k++) root[k] = rv.getInt16(3 + k * 2, true);
    const q0 = 3 + frames * 6;
    // always 19 bones per frame; newer pools append extra data after the quaternions (not more bones)
    let nb = Math.floor((raw.length - q0) / (frames * 8));
    if (nb > 19) nb = 19;
    const quat = new Int16Array(nb * frames * 4);
    for (let k = 0; k < quat.length; k++) quat[k] = rv.getInt16(q0 + k * 2, true);
    motions.push({ segs: Math.max(1, segs), frames, nb, root, quat, fing: parseFingers(raw, rv, q0 + nb * frames * 8, frames) });
    p += size;
  }
  return { id, motions };
}

// Hand movements: newer motions append "MMFING" u32 size; u16 frames, u16 K; i16 pad; K hand shapes x 22 i16
// (centidegrees: thumb 6 values, then index/middle/ring/pinky x (spread, curl1, curl2, curl3));
// then 4 planar i16 x frames channels: left (state, value), right (state, value).
// state >= 0: holding shape #state; state = -s while blending into the next shape (value = frames left).
function parseFingers(raw, rv, at, frames) {
  try {
    const tag = String.fromCharCode(...raw.subarray(at, at + 6));
    if (tag !== 'MMFING') return null;
    let p = at + 10;
    const fr = rv.getUint16(p, true), K = rv.getUint16(p + 2, true);
    if (fr !== frames || K < 1 || K > 255) return null;
    p += 4 + 2;
    const shapes = new Int16Array(K * 22);
    for (let i = 0; i < shapes.length; i++) shapes[i] = rv.getInt16(p + i * 2, true);
    p += K * 44;
    const ch = [0, 1, 2, 3].map((c) => { const o = new Int16Array(fr); for (let i = 0; i < fr; i++) o[i] = rv.getInt16(p + (c * fr + i) * 2, true); return o; });
    // resolve to (shape A, shape B, weight) per frame and hand
    const hands = [0, 1].map((h) => {
      const st = ch[h * 2], val = ch[h * 2 + 1];
      const A = new Uint8Array(fr), B = new Uint8Array(fr), W = new Float32Array(fr);
      let last = 0;
      for (let f = 0; f < fr; f++) {
        if (st[f] >= 0) { last = Math.min(K - 1, st[f]); A[f] = B[f] = last; W[f] = 0; continue; }
        // blending: find the shape it settles on
        let g = f; while (g < fr && st[g] < 0) g++;
        const next = g < fr ? Math.min(K - 1, Math.max(0, st[g])) : last;
        const s = -st[f], r = Math.max(0, val[f]);
        A[f] = last; B[f] = next; W[f] = s / (s + r || 1);
      }
      return { A, B, W };
    });
    return { K, shapes, hands };
  } catch (e) { return null; }
}

// .dcp camera pool: "CP" u8 ver, u32 id, u16 n, n*u32 sizes; record "CM" like a motion record;
// a camera motion = u8 keys, keys * 7 floats: t(0..1), panX, panY, z(distance, negative mm), pitch, yaw, roll (degrees)
export function parseDcp(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0x43 || bytes[1] !== 0x50) throw new Error('not a camera pool');
  const id = dv.getUint32(3, true);
  const n = dv.getUint16(7, true);
  let p = 9 + 4 * n;
  const motions = [];
  for (let i = 0; i < n; i++) {
    const size = dv.getUint32(9 + 4 * i, true);
    try {
      const cs = dv.getUint32(p + 4, true);
      const raw = decodeDsz(bytes.subarray(p + 8, p + 8 + cs));
      const rv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const k = raw[0], keys = [];
      for (let j = 0; j < k && 1 + j * 28 + 28 <= raw.length; j++) {
        const f = (q) => rv.getFloat32(1 + j * 28 + q * 4, true);
        keys.push({ t: f(0), x: f(1), y: f(2), z: f(3), pitch: f(4), yaw: f(5), roll: f(6) });
      }
      motions.push(keys);
    } catch (e) { motions.push([]); }
    p += size;
  }
  return { id, motions };
}

// "CS" block: n slots; pool[n], seg[n], span[n] (u16, 0xffff = no camera move); np x (u32 camera pool id, u16 motion)
function parseCamBlock(s, dv, at, n) {
  let p = at + 3;
  if (dv.getUint16(p, true) !== n) return null;
  p += 2;
  if (p + n * 6 + 2 > s.length) return null;
  const rd = (k) => dv.getUint16(p + k * 2, true);
  const slots = [];
  for (let i = 0; i < n; i++) slots.push({ pool: rd(i), seg: rd(n + i), span: rd(2 * n + i) });
  p += n * 6;
  const np = dv.getUint16(p, true); p += 2;
  if (np > 256 || p + np * 6 > s.length) return null;
  const pools = [];
  for (let i = 0; i < np; i++) pools.push({ id: dv.getUint32(p + i * 6, true) >>> 0, motion: dv.getUint16(p + i * 6 + 4, true) });
  return { slots, pools };
}

export function inflateDsq(bytes) {
  // plain zlib, or the same scrambled container used by stages/characters
  try { return pako.inflate(bytes); } catch (e) { /* fall through */ }
  return decodeDsz(bytes);
}

function parseMotionBlock(s, dv, at) {
  let p = at + 3;
  const n = dv.getUint16(p, true); p += 2;
  const dancers = s[p]; p += 1;
  if (n === 0 || n > 4000 || dancers < 1 || dancers > 16) return null;
  const pool = [], seg = [];
  for (let i = 0; i < n; i++) pool.push(dv.getUint16(p + i * 2, true));
  p += n * 2;
  for (let i = 0; i < n; i++) seg.push(dv.getUint16(p + i * 2, true));
  p += n * 2;
  if (p + 2 > s.length) return null;
  const np = dv.getUint16(p, true); p += 2;
  if (np < 1 || np > 256 || p + np * 4 > s.length) return null;
  // older routines: np x u32 pool id (segments numbered across the whole pool)
  // newer routines: np x (u32 pool id, u16 motion index) (segments local to that motion)
  const pools = [], poolMotion = [];
  const six = np > 1 && p + np * 6 <= s.length && dv.getUint32(p, true) === dv.getUint32(p + 6, true);
  const stride = six ? 6 : 4;
  for (let i = 0; i < np; i++) {
    pools.push(dv.getUint32(p + i * stride, true) >>> 0);
    poolMotion.push(six ? dv.getUint16(p + i * stride + 4, true) : -1);
  }
  if (pool.some((x) => x >= np)) return null;
  return { n, pool, seg, pools, poolMotion, end: p + np * stride };
}

function parseBeatBlock(s, dv, at) {
  let q = at + 3;
  const start = dv.getUint16(q, true); q += 2;
  const n = dv.getUint16(q, true); q += 2;
  if (n === 0 || n > 4000) return null;
  const beats = [];
  for (let i = 0; i < n; i++) {
    if (q >= s.length) return null;
    const c = s[q]; q += 1;
    if (c > 64) return null;
    let ms = 0;
    for (let j = 0; j < c; j++) { ms += dv.getUint16(q, true); q += 2; }
    beats.push(ms);
  }
  return { start, n, beats };
}

export function parseDsq(bytes) {
  const tail = new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, bytes.length - 80)));
  let s;
  try { s = inflateDsq(bytes); }
  catch (e) {
    if (/idance\.co\.kr\d*CPID/i.test(tail)) throw new Error('this routine is a copy-protected iDance download and can only be played in the original D-Player');
    throw e;
  }
  const dv = new DataView(s.buffer, s.byteOffset, s.byteLength);
  const out = { sound: null, slots: [], pools: [], start: 0, info: null };
  // version 2 header: 4 x (character, company, 3 bytes), 2 spare strings, song title, singer
  if (s[0] === 0x53 && s[1] === 0x51 && s[2] === 2) {
    try {
      let p = 3;
      const rd = () => { const n = dv.getUint16(p, true); const t = new TextDecoder('euc-kr').decode(s.subarray(p + 2, p + 2 + n)); p += 2 + n; if (n > 200) throw 0; return t; };
      const cast = [];
      for (let i = 0; i < 4; i++) { const c = rd(), co = rd(); p += 3; if (c) cast.push({ name: c, company: co }); }
      rd(); rd();
      const title = rd(), singer = rd();
      // without a singer the title field holds a song key, not a name
      if (singer) out.info = { title, singer, cast };
    } catch (e) { /* older layout */ }
  }
  for (let i = 0; i < s.length - 3; i++) {
    if (s[i] === 0x53 && s[i + 1] === 0x46) {
      const len = s[i + 2];
      if (len > 0 && len < 200 && i + 3 + len <= s.length) {
        const name = new TextDecoder('euc-kr').decode(s.subarray(i + 3, i + 3 + len));
        if (/\.(mp3|emp|wav|ogg)$/i.test(name)) { out.sound = name; break; }
      }
    }
  }
  // beat block ("BS"/"B0"...) and motion block ("MS"/"M0"/"MU"...) must agree on the slot count
  const beatsCands = [], motionCands = [];
  for (let i = 0; i < s.length - 8; i++) {
    if (s[i + 2] !== 1) continue;
    if (s[i] === 0x42) { const b = parseBeatBlock(s, dv, i); if (b) beatsCands.push(b); }
    else if (s[i] === 0x4d) { const m = parseMotionBlock(s, dv, i); if (m) { m.at = i; motionCands.push(m); } }
  }
  let mo = null, bt = null;
  for (const m of motionCands) { const b = beatsCands.find((x) => x.n === m.n); if (b) { mo = m; bt = b; break; } }
  if (!mo) mo = motionCands[0];
  if (!mo) throw new Error('no motion block');
  out.pools = mo.pools; out.poolMotion = mo.poolMotion;
  const beats = bt ? bt.beats : [];
  out.start = bt ? bt.start : 0;
  const fallback = beats.find((x) => x > 0) || 2000;
  for (let i = 0; i < mo.n; i++) out.slots.push({ pool: mo.pool[i], seg: mo.seg[i], ms: beats[i] || fallback });
  // group routines: one motion block per dancer (4dances, TommroMulti ...), all on the same beats
  const blocks = [];
  for (const m of motionCands) if (!blocks.length || m.at >= blocks[blocks.length - 1].end) blocks.push(m);
  if (blocks.length > 1) {
    out.dancers = blocks.map((m) => ({
      start: out.start, pools: m.pools, poolMotion: m.poolMotion,
      slots: Array.from({ length: m.n }, (_, i) => ({ pool: m.pool[i], seg: m.seg[i], ms: beats[i] || fallback })),
    }));
  }
  // camera work
  for (let i = 0; i < s.length - 8; i++) {
    if (s[i] === 0x43 && s[i + 1] === 0x53 && s[i + 2] === 1) { const cb = parseCamBlock(s, dv, i, mo.n); if (cb) { out.cam = cb; break; } }
  }
  return out;
}

// Build a clip. pieces: [{motion, f0, f1, dur(seconds)}]
function buildClip(name, pieces) {
  const fps = 30;
  let total = 0;
  for (const pc of pieces) total += pc.dur;
  const nOut = Math.max(2, Math.ceil(total * fps) + 1);
  const times = new Float32Array(nOut);
  const nb = 19;
  const qv = CLASSIC_BONES.map(() => new Float32Array(nOut * 4));
  const pv = new Float32Array(nOut * 3);
  const hasF = pieces.some((pc) => pc && pc.motion && pc.motion.fing);
  const fv = hasF ? new Float32Array(nOut * 44) : null;      // per frame: left 22 + right 22 finger angles (centidegrees)
  const shapeAt = (fg, h, fr, out, o, wt) => {
    const H = fg.hands[h], i = Math.min(H.A.length - 1, fr);
    const a0 = H.A[i] * 22, b0 = H.B[i] * 22, w = H.W[i];
    for (let j = 0; j < 22; j++) out[o + j] += wt * (fg.shapes[a0 + j] * (1 - w) + fg.shapes[b0 + j] * w);
  };
  let pi = 0, acc = 0;
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  for (let k = 0; k < nOut; k++) {
    const t = Math.min(total, k / fps);
    times[k] = t;
    while (pi < pieces.length - 1 && t > acc + pieces[pi].dur) { acc += pieces[pi].dur; pi++; }
    const pc = pieces[pi];
    const u = pc.dur > 0 ? Math.min(1, (t - acc) / pc.dur) : 0;
    const m = pc.motion;
    const f = Math.min(m.frames - 1, Math.max(0, pc.f0 + u * (pc.f1 - pc.f0)));
    const fa = Math.floor(f), fb = Math.min(m.frames - 1, fa + 1), w = f - fa;
    for (let b = 0; b < nb; b++) {
      const bi = Math.min(b, m.nb - 1);
      const oa = (fa * m.nb + bi) * 4, ob = (fb * m.nb + bi) * 4;   // frame-major: frames x bones x (x,y,z,w)
      qa.set(m.quat[oa], m.quat[oa + 1], m.quat[oa + 2], m.quat[oa + 3]).normalize();
      qb.set(m.quat[ob], m.quat[ob + 1], m.quat[ob + 2], m.quat[ob + 3]).normalize();
      qa.slerp(qb, w);
      qv[b].set([qa.x, qa.y, qa.z, qa.w], k * 4);
    }
    if (fv && m.fing) for (let h = 0; h < 2; h++) { shapeAt(m.fing, h, fa, fv, k * 44 + h * 22, 1 - w); shapeAt(m.fing, h, fb, fv, k * 44 + h * 22, w); }
    const r = (i) => m.root[fa * 3 + i] * (1 - w) + m.root[fb * 3 + i] * w;
    const sc = HIPS_MM / ROOT_REF;
    pv[k * 3] = r(0) * sc; pv[k * 3 + 1] = r(1) * sc; pv[k * 3 + 2] = r(2) * sc;
  }
  const tracks = [new THREE.VectorKeyframeTrack('Hips.position', times, pv)];
  CLASSIC_BONES.forEach((bn, b) => tracks.push(new THREE.QuaternionKeyframeTrack(bn + '.quaternion', times, qv[b])));
  const clip = new THREE.AnimationClip(name, total, tracks);
  if (fv) clip.userData = { fingers: { fps, n: nOut, v: fv } };
  return clip;
}

// A whole motion at its native 30 fps
export function motionClip(name, m) {
  return buildClip(name, [{ motion: m, f0: 0, f1: m.frames - 1, dur: (m.frames - 1) / 30 }]);
}

// A .dsq routine: slots timed to the music beats, each showing one motion segment
export function sequenceClip(name, dsq, poolsById) {
  const pieces = [];
  if (dsq.start > 0) pieces.push(null);
  for (const sl of dsq.slots) {
    const pid = dsq.pools[sl.pool];
    const pool = poolsById.get(pid);
    if (!pool) throw new Error('its motion file (pool ' + pid.toString(16) + ') is not in Sequences\\Motion Pool');
    // global segment numbering across the pool's motions
    let g = sl.seg, mo = null;
    const mi = dsq.poolMotion ? dsq.poolMotion[sl.pool] : -1;
    if (mi >= 0 && pool.motions[mi]) { mo = pool.motions[mi]; if (g >= mo.segs) g = mo.segs - 1; }
    else for (const m of pool.motions) { if (g < m.segs) { mo = m; break; } g -= m.segs; }
    if (!mo) { mo = pool.motions[pool.motions.length - 1]; g = mo.segs - 1; }
    const len = mo.frames / mo.segs;
    pieces.push({ motion: mo, f0: g * len, f1: Math.min(mo.frames - 1, (g + 1) * len), dur: sl.ms / 1000 });
  }
  if (pieces[0] === null) {
    const first = pieces[1];
    pieces[0] = { motion: first.motion, f0: first.f0, f1: first.f0, dur: dsq.start / 1000 };
  }
  return buildClip(name, pieces);
}


// Camera path for a routine: one sample per 1/30 s of (x, y, z, pitch, yaw) in D-Player units, or null where
// the routine has no camera move. Each camera move spans `span` slots; `seg` says which part of it this slot shows.
export function cameraTrack(dsq, camPools) {
  if (!dsq.cam) return null;
  const fps = 30;
  let total = 0;
  for (const sl of dsq.slots) total += sl.ms / 1000;
  const n = Math.max(2, Math.ceil(total * fps) + 1);
  const vals = new Float32Array(n * 5).fill(NaN);
  let t0 = 0, any = false;
  dsq.slots.forEach((sl, i) => {
    const cs = dsq.cam.slots[i];
    const dur = sl.ms / 1000;
    if (cs && cs.pool !== 0xffff && dsq.cam.pools[cs.pool]) {
      const ref = dsq.cam.pools[cs.pool];
      const pool = camPools.get(ref.id);
      const keys = pool && pool.motions[ref.motion];
      if (keys && keys.length) {
        const span = Math.max(1, cs.span || 1);
        const a = cs.seg / span, b = (cs.seg + 1) / span;
        const k0 = Math.floor(t0 * fps), k1 = Math.min(n - 1, Math.ceil((t0 + dur) * fps));
        for (let k = k0; k <= k1; k++) {
          const u = dur > 0 ? Math.min(1, Math.max(0, (k / fps - t0) / dur)) : 0;
          const t = a + (b - a) * u;
          let j = 0;
          while (j < keys.length - 2 && keys[j + 1].t < t) j++;
          const A = keys[j], B = keys[Math.min(keys.length - 1, j + 1)];
          const w = B.t > A.t ? Math.min(1, Math.max(0, (t - A.t) / (B.t - A.t))) : 0;
          let dy = B.yaw - A.yaw;
          if (dy > 180) dy -= 360; else if (dy < -180) dy += 360;
          vals.set([A.x + (B.x - A.x) * w, A.y + (B.y - A.y) * w, A.z + (B.z - A.z) * w, A.pitch + (B.pitch - A.pitch) * w, A.yaw + dy * w], k * 5);
          any = true;
        }
      }
    }
    t0 += dur;
  });
  return any ? { fps, n, vals } : null;
}
