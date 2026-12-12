// Motion capture extras: finger tracking (MediaPipe Hands -> D-Player hand shapes), several cameras fused into
// one body after a calibration pose, and a camera tilt ("up") measured from the person standing still.

// ---------------------------------------------------------------- small vector helpers
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.sqrt(dot(a, a));
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const DEG = 180 / Math.PI;

// ---------------------------------------------------------------- MediaPipe Hands
// In a whole-body picture the hands are small: each hand gets its own tracker, fed a close-up cut around that
// wrist (placed from the body tracker's elbow and wrist), so the tracker can follow it from frame to frame.
const trackers = { left: null, right: null }, waiting = { left: null, right: null };
async function handsScript() {
  if (window.Hands) return;
  await new Promise((res, rej) => {
    const sc = document.createElement('script'); sc.src = 'mediapipe/hands.js';
    sc.onload = res; sc.onerror = () => rej(new Error('the hand tracking files are missing'));
    document.head.appendChild(sc);
  });
}
async function tracker(side) {
  if (trackers[side]) return trackers[side];
  await handsScript();
  const h = new window.Hands({ locateFile: (f) => 'mediapipe/' + f });
  h.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.4, minTrackingConfidence: 0.4 });
  h.onResults((r) => { waiting[side] = r; });
  await h.initialize();
  trackers[side] = h;
  return h;
}
export async function loadHands() { await tracker('left'); await tracker('right'); }
export function resetHands() { for (const k in trackers) if (trackers[k] && trackers[k].reset) trackers[k].reset(); }
let cuts = null;
export const handBoxes = { left: null, right: null };
// pose: the body's image landmarks over the whole picture (0..1); source: the video (or any drawable)
// -> { left: [22] | null, right: [22] | null, leftImg / rightImg: the hand's points in the picture }
export async function trackHandsIn(source, pose, W, H) {
  const out = { left: null, right: null };
  if (!pose) return out;
  if (!cuts) cuts = { left: document.createElement('canvas'), right: document.createElement('canvas') };
  for (const [side, w, e, ix] of [['left', 15, 13, 19], ['right', 16, 14, 20]]) {
    handBoxes[side] = null;
    const P = pose[w], E = pose[e], I = pose[ix];
    if (!P || !E || (P.visibility ?? 1) < 0.25) continue;
    const px = P.x * W, py = P.y * H;
    let dx = px - E.x * W, dy = py - E.y * H;
    const fl = Math.hypot(dx, dy) || 1;
    if (I) { dx = I.x * W - px; dy = I.y * H - py; const l = Math.hypot(dx, dy) || 1; dx = dx / l * fl; dy = dy / l * fl; }
    const size = Math.max(56, fl * 1.5), cx = px + dx * 0.35, cy = py + dy * 0.35;
    const box = { x: cx - size / 2, y: cy - size / 2, w: size, h: size };
    handBoxes[side] = box;
    const c = cuts[side]; c.width = c.height = 256;
    const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256);
    g.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, 256, 256);
    const t = await tracker(side);
    waiting[side] = null;
    try { await t.send({ image: c }); } catch (err) { continue; }
    const r = waiting[side];
    if (r && r.multiHandWorldLandmarks && r.multiHandWorldLandmarks[0]) {
      out[side] = handValues(r.multiHandWorldLandmarks[0]);
      out[side + 'Img'] = r.multiHandLandmarks[0].map((p) => ({ x: (box.x + p.x * box.w) / W, y: (box.y + p.y * box.h) / H }));
    }
  }
  return out;
}

// 21 hand landmarks -> D-Player's 22 hand values (centidegrees), as the original's hand shapes store them:
// [1] thumb towards the palm, [2] twist, [3] in/out of the palm, [4] [5] thumb curls (+ = bent),
// then index, middle, ring, pinky: [spread (+ = towards the pinky), curl 1, curl 2, curl 3 (- = towards the palm)]
const FING = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
export function handValues(lm) {
  if (!lm || lm.length < 21) return null;
  const P = lm.map((p) => [p.x, p.y, p.z]);
  const F = norm(sub(P[9], P[0]));                                  // wrist -> middle knuckle
  let S = sub(P[17], P[5]); S = norm(sub(S, mul(F, dot(S, F))));    // across the palm, towards the pinky
  let N = norm(cross(F, S));                                        // one side of the palm
  // which side is the palm: the fingers' middle joints bend towards it (they never bend far backwards)
  let side = 0;
  for (const f of FING) {
    const a = sub(P[f[1]], P[f[0]]), b = sub(P[f[2]], P[f[1]]);
    side += dot(b, N) - dot(a, N) * dot(norm(a), norm(b));
    side += dot(sub(P[f[3]], P[f[0]]), N);
  }
  if (side < 0) N = mul(N, -1);                                     // N now points out of the palm
  const v = new Array(22).fill(0);
  // signed bend of segment b relative to segment a around the palm: - when b turns towards the palm
  const axis = cross(F, N);                                          // the knuckles' hinge line
  const bend = (a, b) => {
    const ax = norm(a), up = norm(cross(axis, ax));                  // "towards the palm" as seen from segment a
    return -Math.atan2(dot(b, up), dot(b, ax)) * DEG;
  };
  FING.forEach((f, i) => {
    const s0 = sub(P[f[1]], P[f[0]]), s1 = sub(P[f[2]], P[f[1]]), s2 = sub(P[f[3]], P[f[2]]);
    // joint 1: the first finger segment against the palm (F), in the plane of F and N
    const inPlane = sub(s0, mul(S, dot(s0, S)));
    let c1 = -Math.atan2(dot(inPlane, N), dot(inPlane, F)) * DEG;
    let c2 = bend(s0, s1), c3 = bend(s1, s2);
    // spread: across the palm, towards the pinky (+), measured from the hand's own straight-ahead
    const flat = sub(s0, mul(N, dot(s0, N)));
    let sp = Math.atan2(dot(flat, S), dot(flat, F)) * DEG;
    sp -= [-8, 0, 6, 14][i];                                         // a relaxed hand's own fan
    const cl = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    // MediaPipe sees a straight finger as slightly bent: a dead zone near straight keeps open hands open
    const dz = (x) => (x > -8 ? x * 0.3 : x + 5.6);
    v[6 + i * 4] = Math.round(cl(sp * 0.45, -15, 15) * 100);   // spread is the noisiest reading: kept small
    v[7 + i * 4] = Math.round(cl(dz(c1), -95, 25) * 100);
    v[8 + i * 4] = Math.round(cl(dz(c2), -110, 10) * 100);
    v[9 + i * 4] = Math.round(cl(dz(c3), -80, 10) * 100);
  });
  // thumb: how far it folds across the palm, and its two curls
  const t0 = sub(P[2], P[1]), t1 = sub(P[3], P[2]), t2 = sub(P[4], P[3]);
  const across = dot(norm(sub(P[4], P[1])), mul(S, 1));             // + = the tip has moved over towards the pinky
  const toPalm = dot(norm(t0), N);                                  // - = folds in front of the palm
  v[1] = Math.round(Math.max(-30, Math.min(40, (across + 0.55) * 45 - toPalm * 20)) * 100);   // 0 = a relaxed open thumb
  v[3] = Math.round(Math.max(-30, Math.min(20, toPalm * 30)) * 100);
  const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(norm(a), norm(b))))) * DEG;
  v[4] = Math.round(Math.max(0, Math.min(70, ang(t0, t1) - 8)) * 100);
  v[5] = Math.round(Math.max(0, Math.min(80, ang(t1, t2) - 8)) * 100);
  return v;
}

// Steady hand values over time: a missing hand holds its last shape and relaxes back to open, quick jitters are
// smoothed out. Returns 44 numbers (left 22 + right 22) per call.
export class FingerTrack {
  constructor(alpha = 0.45) { this.alpha = alpha; this.cur = [new Float32Array(22), new Float32Array(22)]; this.miss = [99, 99]; }
  push(left, right) {
    [left, right].forEach((v, h) => {
      const c = this.cur[h];
      if (v) { this.miss[h] = 0; for (let j = 0; j < 22; j++) c[j] += (v[j] - c[j]) * this.alpha; }
      else if (++this.miss[h] > 8) for (let j = 0; j < 22; j++) c[j] *= 0.9;
    });
    const o = new Array(44);
    for (let j = 0; j < 22; j++) { o[j] = Math.round(this.cur[0][j]); o[22 + j] = Math.round(this.cur[1][j]); }
    return o;
  }
}

// Fingers for a whole capture: frames carry _hands = { left: [22] | null, right: [22] | null } (or nothing).
// Returns D-Player FX's finger clip data { fps, n, v } or null when no hand was ever seen.
export function fingerClip(frames, fps, keepStart, firstKept = 0) {
  if (!frames.some((f) => f && f._hands && (f._hands.left || f._hands.right))) return null;
  const tr = new FingerTrack(0.5), rows = [];
  for (const f of frames) { const h = (f && f._hands) || {}; rows.push(tr.push(h.left || null, h.right || null)); }
  // resample to 30 per second, from the same first frame the body dance starts at
  const start = keepStart ? 0 : firstKept;
  const n = Math.max(1, Math.round((rows.length - start) * 30 / fps));
  const v = new Float32Array(n * 44);
  for (let k = 0; k < n; k++) {
    const x = start + k * fps / 30, a = Math.min(rows.length - 1, Math.floor(x)), b = Math.min(rows.length - 1, a + 1), w = x - Math.floor(x);
    for (let j = 0; j < 44; j++) v[k * 44 + j] = rows[a][j] * (1 - w) + rows[b][j] * w;
  }
  return { fps: 30, n, v };
}

// Finger clip -> the original D-Player's "MMFING" block: at most 255 hand shapes and a shape number per frame
// and hand. Shapes are picked greedily (a new one whenever no earlier shape is close enough); the tolerance grows
// until the shapes fit.
export function fingerShapes(fg, frames) {
  if (!fg) return null;
  const at = (f, h) => { const k = Math.min(fg.n - 1, Math.round(f * fg.n / frames)); return Array.from(fg.v.subarray(k * 44 + h * 22, k * 44 + h * 22 + 22)); };
  for (let tol = 600; tol < 20000; tol *= 1.35) {
    const shapes = [], left = [], right = [];
    const find = (v) => {
      let best = -1, bd = Infinity;
      for (let i = 0; i < shapes.length; i++) { let d = 0; for (let j = 0; j < 22; j++) { d = Math.max(d, Math.abs(shapes[i][j] - v[j])); if (d >= bd) break; } if (d < bd) { bd = d; best = i; } }
      if (best >= 0 && bd <= tol) return best;
      shapes.push(v.map(Math.round)); return shapes.length - 1;
    };
    let ok = true;
    for (let f = 0; f < frames && ok; f++) { left.push(find(at(f, 0))); right.push(find(at(f, 1))); ok = shapes.length <= 255; }
    if (ok) return { shapes, left, right };
  }
  return null;
}

// ---------------------------------------------------------------- calibration and several cameras
const BODY = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];       // shoulders, elbows, wrists, hips, knees, ankles
// average world landmarks over a still pose (several frames) -> [33][3] or null
export function meanPose(samples) {
  const ok = samples.filter((s) => s && s.length >= 33);
  if (ok.length < 3) return null;
  return ok[0].map((_, i) => { const a = [0, 0, 0]; for (const s of ok) { a[0] += s[i].x; a[1] += s[i].y; a[2] += s[i].z; } return mul(a, 1 / ok.length); });
}
// The way up in a camera's own space, from a person standing straight: ankles -> hips -> shoulders.
export function upFrom(mean) {
  if (!mean) return null;
  const mid = (a, b) => mul(add(mean[a], mean[b]), 0.5);
  const sh = mid(11, 12), hp = mid(23, 24), an = mid(27, 28);
  return norm(add(sub(sh, hp), sub(hp, an)));
}
// Rotation (3x3, rows) that turns camera B's world landmarks into camera A's (Kabsch on the body joints of the
// same still pose; MediaPipe's world landmarks are already centred on the hips and in metres).
export function alignCams(A, B) {
  const H = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const ca = [0, 0, 0], cb = [0, 0, 0];
  for (const i of BODY) { for (let k = 0; k < 3; k++) { ca[k] += A[i][k] / BODY.length; cb[k] += B[i][k] / BODY.length; } }
  for (const i of BODY) { const a = sub(A[i], ca), b = sub(B[i], cb); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) H[r][c] += b[r] * a[c]; }
  // polar decomposition of H by iteration (R = U V^T without an SVD library)
  let R = H.map((r) => r.slice());
  for (let it = 0; it < 60; it++) {
    const inv = inv3(R); if (!inv) break;
    R = R.map((row, r) => row.map((x, c) => 0.5 * (x + inv[c][r])));
  }
  if (det3(R) < 0) return null;            // a mirror image: the two cameras disagree on left and right
  // R maps b -> a as a^T = b^T R, i.e. a = R^T b
  const Rt = [0, 1, 2].map((r) => [0, 1, 2].map((c) => R[c][r]));
  let err = 0;
  for (const i of BODY) err += len(sub(sub(A[i], ca), apply(Rt, sub(B[i], cb))));
  return { R: Rt, err: err / BODY.length };
}
export const apply = (R, p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];
function det3(m) { return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]); }
function inv3(m) {
  const d = det3(m); if (Math.abs(d) < 1e-12) return null;
  const c = (r0, c0, r1, c1) => m[r0][c0] * m[r1][c1] - m[r0][c1] * m[r1][c0];
  return [[c(1, 1, 2, 2) / d, -c(0, 1, 2, 2) / d, c(0, 1, 1, 2) / d],
    [-c(1, 0, 2, 2) / d, c(0, 0, 2, 2) / d, -c(0, 0, 1, 2) / d],
    [c(1, 0, 2, 1) / d, -c(0, 0, 2, 1) / d, c(0, 0, 1, 1) / d]];
}
// One body from several cameras: every camera's world landmarks turned into the first camera's space, then
// averaged per joint by how sure each camera is (a joint hidden from one camera comes from the others).
// views: [{ world: landmarks[33] | null, R: 3x3 | null (first camera: none) }]
export function fuseViews(views) {
  const used = views.filter((v) => v.world && v.world.length >= 33);
  if (!used.length) return null;
  if (used.length === 1 && !used[0].R) return used[0].world;
  const out = [];
  for (let i = 0; i < 33; i++) {
    let w = 0; const a = [0, 0, 0];
    for (const v of used) {
      const p = v.world[i], vis = Math.max(0.02, p.visibility ?? 1) ** 2;
      const q = v.R ? apply(v.R, [p.x, p.y, p.z]) : [p.x, p.y, p.z];
      a[0] += q[0] * vis; a[1] += q[1] * vis; a[2] += q[2] * vis; w += vis;
    }
    const best = Math.max(...used.map((v) => v.world[i].visibility ?? 1));
    out.push({ x: a[0] / w, y: a[1] / w, z: a[2] / w, visibility: best });
  }
  return out;
}
