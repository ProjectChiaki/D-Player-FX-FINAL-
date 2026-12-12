// Motion capture -> dance. Body points (MediaPipe's 33: FreeMoCap recordings, or the webcam / video capture) become
// bone rotations on a plain standard skeleton, saved as a .bvh dance that plays on any character (and opens in Blender).
import * as THREE from 'three';

export const MP_NAMES = [
  'nose', 'left_eye_inner', 'left_eye', 'left_eye_outer', 'right_eye_inner', 'right_eye', 'right_eye_outer',
  'left_ear', 'right_ear', 'mouth_left', 'mouth_right', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_pinky', 'right_pinky', 'left_index', 'right_index', 'left_thumb', 'right_thumb',
  'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle', 'left_heel', 'right_heel',
  'left_foot_index', 'right_foot_index',
];
const NEED = ['left_shoulder', 'right_shoulder', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle'];

// ---------------------------------------------------------------- FreeMoCap
// output_data/mediapipe_body_3d_xyz.csv: one row per frame, columns body_<point>_x / _y / _z (millimetres)
export function parseFreeMoCapCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 3) throw new Error('the file has no frames');
  const head = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));
  const col = new Map();
  head.forEach((h, i) => {
    const m = h.match(/^(?:body_|mediapipe_body_|pose_)?(.+?)_([xyz])$/);
    if (m && MP_NAMES.includes(m[1])) { if (!col.has(m[1])) col.set(m[1], {}); col.get(m[1])[m[2]] = i; }
  });
  for (const n of NEED) if (!col.has(n)) throw new Error('this is not a FreeMoCap body file (no ' + n.replace('_', ' ') + ' columns)');
  const tcol = head.findIndex((h) => /timestamp|time_?s|^time$/.test(h));
  const frames = [], times = [];
  for (let r = 1; r < lines.length; r++) {
    const c = lines[r].split(',');
    const f = {};
    for (const [n, ix] of col) {
      const x = parseFloat(c[ix.x]), y = parseFloat(c[ix.y]), z = parseFloat(c[ix.z]);
      if (isFinite(x) && isFinite(y) && isFinite(z)) f[n] = [x, y, z];
    }
    frames.push(f);
    if (tcol >= 0) times.push(parseFloat(c[tcol]));
  }
  let fps = 30;
  if (times.length > 10 && times.every(isFinite)) {
    const d = (times[times.length - 1] - times[0]) / (times.length - 1);
    // seconds, milliseconds or nanoseconds
    const sec = d > 1e6 ? d / 1e9 : d > 0.5 ? d / 1000 : d;
    if (sec > 0.002 && sec < 0.2) fps = Math.round(1 / sec);
  }
  return { frames, fps };
}

// ---------------------------------------------------------------- tidy the points: metres, Y up, facing +Z, feet on the ground
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }

// drop impossible frames (a tracker that lost the dancer can report the body upside down), trim the empty start / end
export function cleanFrames(frames, upHint = null, keepStart = false) {
  const has = (f) => f && NEED.every((n) => f[n]);
  const torso = (f) => {
    const a = f.left_shoulder, b = f.right_shoulder, c = f.left_hip, d = f.right_hip;
    const v = new THREE.Vector3((a[0] + b[0] - c[0] - d[0]) / 2, (a[1] + b[1] - c[1] - d[1]) / 2, (a[2] + b[2] - c[2] - d[2]) / 2);
    return v.lengthSq() > 0 ? v.normalize() : null;
  };
  // the way "up the body" points: known for a camera tracker (up the picture), else the way it points in most frames
  const sum = new THREE.Vector3();
  if (upHint) sum.set(upHint[0], upHint[1], upHint[2]);
  else for (const f of frames) if (has(f)) { const t = torso(f); if (t) sum.add(t); }
  if (sum.lengthSq() < 1e-9) return [];
  const up = sum.normalize();
  const out = frames.map((f) => { if (!has(f)) return {}; const t = torso(f); return t && t.dot(up) > 0.4 ? f : {}; });
  let a = 0, b = out.length - 1;
  // a video keeps its start (the first frames hold the first pose) so the dance stays in time with its song
  if (!keepStart) while (a <= b && !has(out[a])) a++;
  else if (!out.some(has)) return [];
  while (b >= a && !has(out[b])) b--;
  cleanFrames.lastStart = a;          // where the dance starts in the capture (finger data lines up with it)
  return out.slice(a, b + 1);
}

// where the dancer stands, from the picture: the image points are the body points seen from the camera (weak
// perspective), so the scale between them says how far away the dancer is and the offset where (frame._cam = [x, depth] m)
export function camPlace(world, img, W, H) {
  let n = 0, mw = [0, 0], mi = [0, 0];
  const ok = [];
  for (let i = 0; i < Math.min(world.length, img.length); i++) {
    const a = world[i], b = img[i];
    if (!a || !b || (a.visibility ?? 1) < 0.5 || (b.visibility ?? 1) < 0.5) continue;
    ok.push(i); n++; mw[0] += a.x; mw[1] += a.y; mi[0] += b.x * W; mi[1] += b.y * H;
  }
  if (n < 8) return null;
  mw = mw.map((v) => v / n); mi = mi.map((v) => v / n);
  let sn = 0, sd = 0;
  for (const i of ok) {
    const dx = world[i].x - mw[0], dy = world[i].y - mw[1];
    sn += dx * (img[i].x * W - mi[0]) + dy * (img[i].y * H - mi[1]); sd += dx * dx + dy * dy;
  }
  const s = sn / sd;                      // pixels per metre
  if (!(s > 1)) return null;
  const tx = mi[0] - s * mw[0];           // where the hips are in the picture
  const f = 0.87 * W;                     // a usual camera (about 60 degrees across)
  return [(tx - W / 2) / s, f / s];
}

export function normalizeFrames(frames, { smooth = 2, up: upHint = null, ref = null, travel: wantTravel = true, keepStart = false } = {}) {
  frames = cleanFrames(frames, upHint, keepStart);
  // keep frames that have the main body points, fill the short gaps
  const N = frames.length;
  if (N < 2) throw new Error('no body found in the recording');
  const pts = MP_NAMES.map((n) => frames.map((f) => (f[n] ? V(f[n]) : null)));
  for (const track of pts) {
    let last = -1;
    for (let i = 0; i < N; i++) {
      if (!track[i]) continue;
      if (last >= 0 && i - last > 1) for (let k = last + 1; k < i; k++) track[k] = track[last].clone().lerp(track[i], (k - last) / (i - last));
      if (last < 0) for (let k = 0; k < i; k++) track[k] = track[i].clone();
      last = i;
    }
    if (last >= 0) for (let k = last + 1; k < N; k++) track[k] = track[last].clone();
  }
  const P = (n) => pts[MP_NAMES.indexOf(n)];
  if (NEED.some((n) => !P(n)[0])) throw new Error('no body found in the recording');
  const mid = (a, b, i) => P(a)[i].clone().add(P(b)[i]).multiplyScalar(0.5);
  // a camera tracker gives every frame around the hips: the dancer's place comes from the picture (frame._cam)
  const hip0 = mid('left_hip', 'right_hip', 0);
  const centred = [...Array(N).keys()].every((i) => mid('left_hip', 'right_hip', i).distanceTo(hip0) < 0.02 * (hip0.length() > 20 ? 1000 : 1));
  const camT = frames.map((f) => (f && f._cam ? f._cam : null));
  if (wantTravel && centred && camT.filter(Boolean).length > N * 0.5) {
    let last = -1;
    for (let i = 0; i < N; i++) {
      if (!camT[i]) continue;
      if (last < 0) for (let k = 0; k < i; k++) camT[k] = camT[i];
      else for (let k = last + 1; k < i; k++) camT[k] = camT[last].map((v, j) => v + (camT[i][j] - v) * (k - last) / (i - last));
      last = i;
    }
    for (let k = last + 1; k < N; k++) camT[k] = camT[last];
    // a camera cut or zoom makes the dancer jump: carry on from where they were
    const tr = []; let off = [0, 0];
    for (let i = 0; i < N; i++) {
      if (i && (Math.abs(Math.log(camT[i][1] / camT[i - 1][1])) > 0.12 || Math.abs(camT[i][0] - camT[i - 1][0]) > 0.35)) off = [tr[i - 1][0] - camT[i][0], tr[i - 1][1] - camT[i][1]];
      tr.push([camT[i][0] + off[0], camT[i][1] + off[1]]);
    }
    // depth from one camera is shaky: smooth it more than the sideways steps
    const avg = (j, r) => tr.map((_, i) => { let s = 0, c = 0; for (let k = Math.max(0, i - r); k <= Math.min(N - 1, i + r); k++) { s += tr[k][j]; c++; } return s / c; });
    const tx = avg(0, 3), tz = avg(1, 10);
    let base = ref && ref.t0;                     // live: always from where the dancer first stood
    if (!base) { base = [tx[0], tz[0]]; if (ref && N >= 15) ref.t0 = base; }
    for (const t of pts) for (let i = 0; i < N; i++) if (t[i]) { t[i].x += tx[i] - base[0]; t[i].z += tz[i] - base[1]; }
  }
  // units: a torso is about half a metre
  const torso = median([...Array(N).keys()].map((i) => mid('left_shoulder', 'right_shoulder', i).distanceTo(mid('left_hip', 'right_hip', i))));
  const keep = ref && N >= 15;          // live: decide up / mirror / facing once, from a long enough stretch
  const unit = ref && ref.unit ? ref.unit : torso > 20 ? 0.001 : torso > 2 ? 0.01 : 1;
  // up: from the ankles to the shoulders
  let toY = ref && ref.toY;
  if (!toY) {
    const up = new THREE.Vector3();
    for (let i = 0; i < N; i++) up.add(mid('left_shoulder', 'right_shoulder', i).sub(mid('left_ankle', 'right_ankle', i)));
    up.normalize();
    toY = new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(0, 1, 0));
    if (keep) { ref.toY = toY; ref.unit = unit; }
  }
  for (const t of pts) for (const p of t) if (p) p.applyQuaternion(toY).multiplyScalar(unit);
  // mirrored recording (a selfie camera)? the nose must be in front of the body
  const first = Math.min(N, 60);
  const fwdOf = (i) => {
    const left = P('left_hip')[i].clone().sub(P('right_hip')[i]).add(P('left_shoulder')[i].clone().sub(P('right_shoulder')[i]));
    return left.cross(new THREE.Vector3(0, 1, 0)).setY(0).normalize();
  };
  let look = 0;
  if (ref && ref.look != null) look = ref.look;
  else {
    if (P('nose')[0] && P('left_ear')[0] && P('right_ear')[0]) for (let i = 0; i < first; i++) {
      const nose = P('nose')[i].clone().sub(mid('left_ear', 'right_ear', i)).setY(0);
      look += nose.dot(fwdOf(i));
    }
    if (keep) ref.look = look < 0 ? -1 : 1;
  }
  if (look < 0) for (const t of pts) for (const p of t) if (p) p.x = -p.x;
  // one camera sometimes mixes up left and right for a moment (the body suddenly faces backwards): the nose shows
  // which way the dancer really faces, so swap the sides of the frames where body and face disagree
  if (P('nose')[0] && P('left_ear')[0] && P('right_ear')[0]) {
    const pairs = MP_NAMES.filter((n) => n.startsWith('left_')).map((n) => [MP_NAMES.indexOf(n), MP_NAMES.indexOf('right_' + n.slice(5))]);
    for (let i = 0; i < N; i++) {
      const nose = P('nose')[i].clone().sub(mid('left_ear', 'right_ear', i)).setY(0);
      if (nose.length() < 0.02) continue;
      if (nose.normalize().dot(fwdOf(i)) < -0.3) for (const [l, r] of pairs) { const t = pts[l][i]; pts[l][i] = pts[r][i]; pts[r][i] = t; }
    }
  }
  // face the front (+Z)
  let yaw = ref && ref.yaw;
  if (yaw == null) {
    const f = new THREE.Vector3();
    for (let i = 0; i < first; i++) f.add(fwdOf(i));
    yaw = Math.atan2(f.x, f.z);
    if (keep) ref.yaw = yaw;
  }
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
  for (const t of pts) for (const p of t) if (p) p.applyQuaternion(turn);
  // feet on the ground, start in the middle
  // points the recording does not have at all: put them where they usually are
  const fill = (n, fn) => { const j = MP_NAMES.indexOf(n); if (!pts[j][0]) pts[j] = [...Array(N).keys()].map(fn); };
  const fwd = (i) => fwdOf(i);
  for (const s of ['left', 'right']) {
    const o = s === 'left' ? 'right' : 'left';
    fill(s + '_ear', (i) => mid('left_shoulder', 'right_shoulder', i).add(new THREE.Vector3(0, 0.22, 0)).add(P(s + '_shoulder')[i].clone().sub(P(o + '_shoulder')[i]).multiplyScalar(0.22)));
    const hand = (k) => (i) => { const w = P(s + '_wrist')[i], d = w.clone().sub(P(s + '_elbow')[i]).normalize(); return w.clone().addScaledVector(d, 0.08).addScaledVector(fwd(i), k); };
    fill(s + '_index', hand(0.025)); fill(s + '_pinky', hand(-0.025)); fill(s + '_thumb', hand(0.04));
    fill(s + '_heel', (i) => P(s + '_ankle')[i].clone().addScaledVector(fwd(i), -0.05).add(new THREE.Vector3(0, -0.05, 0)));
    fill(s + '_foot_index', (i) => P(s + '_ankle')[i].clone().addScaledVector(fwd(i), 0.15).add(new THREE.Vector3(0, -0.06, 0)));
  }
  fill('nose', (i) => mid('left_ear', 'right_ear', i).addScaledVector(fwd(i), 0.1));
  for (let j = 0; j < pts.length; j++) if (!pts[j][0]) pts[j] = [...Array(N).keys()].map((i) => mid('left_ear', 'right_ear', i));
  // a webcam tracker gives every frame around the hips (no travel): there the lowest foot of each frame stands on the
  // ground, so crouches and jumps still move the body up and down
  if (centred) {
    const feet = ['left_heel', 'right_heel', 'left_foot_index', 'right_foot_index', 'left_ankle', 'right_ankle'];
    const lowF = [...Array(N).keys()].map((i) => Math.min(...feet.map((n) => P(n)[i].y)));
    const sm = lowF.map((_, i) => { let s = 0, n = 0; for (let k = Math.max(0, i - 3); k <= Math.min(N - 1, i + 3); k++) { s += lowF[k]; n++; } return s / n; });
    for (const t of pts) for (let i = 0; i < N; i++) t[i].y -= sm[i];
  }
  const low = [];
  for (const n of ['left_heel', 'right_heel', 'left_foot_index', 'right_foot_index', 'left_ankle', 'right_ankle']) for (const p of P(n)) low.push(p.y);
  low.sort((a, b) => a - b);
  const ground = low[Math.floor(low.length * 0.03)];
  let c0 = ref && ref.c0;
  if (!c0) { c0 = mid('left_hip', 'right_hip', 0); if (keep) ref.c0 = c0.clone(); }
  for (const t of pts) for (const p of t) { p.y -= ground; p.x -= c0.x; p.z -= c0.z; }
  // smooth the shake (centred moving average)
  if (smooth > 0) for (let j = 0; j < pts.length; j++) {
    const t = pts[j], out = [];
    for (let i = 0; i < N; i++) {
      const a = new THREE.Vector3(); let n = 0;
      for (let k = Math.max(0, i - smooth); k <= Math.min(N - 1, i + smooth); k++) { a.add(t[k]); n++; }
      out.push(a.divideScalar(n));
    }
    pts[j] = out;
  }
  return { N, get: (n, i) => pts[MP_NAMES.indexOf(n)][i] };
}

// ---------------------------------------------------------------- points -> bone turns -> BVH
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const FOOT = new THREE.Vector3(0, -0.35, 1).normalize();
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
function basis(m, p, s) {
  const x = p.clone().normalize();
  let z = new THREE.Vector3().crossVectors(x, s);
  if (z.lengthSq() < 1e-8) z = new THREE.Vector3().crossVectors(x, Math.abs(x.y) < 0.9 ? Y : Z);
  z.normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return m.makeBasis(x, y, z);
}
// the turn that takes the rest pair (primary, secondary) to the current pair
function turnOf(restP, restS, p, s) {
  basis(_m1, restP, restS); basis(_m2, p, s);
  return new THREE.Quaternion().setFromRotationMatrix(_m2.multiply(_m1.invert()));
}

function solve(D) {
  const g = D.get, N = D.N;
  const mid = (a, b, i) => g(a, i).clone().add(g(b, i)).multiplyScalar(0.5);
  const len = (a, b) => median([...Array(N).keys()].map((i) => g(a, i).distanceTo(g(b, i))));
  // the skeleton, sized from the recording
  const thigh = (len('left_hip', 'left_knee') + len('right_hip', 'right_knee')) / 2;
  const shin = (len('left_knee', 'left_ankle') + len('right_knee', 'right_ankle')) / 2;
  const upper = (len('left_shoulder', 'left_elbow') + len('right_shoulder', 'right_elbow')) / 2;
  const fore = (len('left_elbow', 'left_wrist') + len('right_elbow', 'right_wrist')) / 2;
  const foot = (len('left_ankle', 'left_foot_index') + len('right_ankle', 'right_foot_index')) / 2;
  const hipHalf = len('left_hip', 'right_hip') / 2, shHalf = len('left_shoulder', 'right_shoulder') / 2;
  const torso = median([...Array(N).keys()].map((i) => mid('left_shoulder', 'right_shoulder', i).distanceTo(mid('left_hip', 'right_hip', i))));
  const neck = median([...Array(N).keys()].map((i) => mid('left_ear', 'right_ear', i).distanceTo(mid('left_shoulder', 'right_shoulder', i)))) * 0.6;
  const ankleH = 0.07;
  const hipH = thigh + shin + ankleH;
  const B = [];   // { name, parent, off, rp (rest dir to child, for the turn), rs }
  const add = (name, parent, off) => { B.push({ name, parent, off }); return name; };
  add('Hips', null, [0, hipH, 0]);
  add('Spine', 'Hips', [0, torso * 0.35, 0]);
  add('Spine1', 'Spine', [0, torso * 0.35, 0]);
  add('Neck', 'Spine1', [0, torso * 0.3, 0]);
  add('Head', 'Neck', [0, neck, 0]);
  for (const [S, sx] of [['Left', 1], ['Right', -1]]) {
    add(S + 'Arm', 'Spine1', [sx * shHalf, torso * 0.28, 0]);
    add(S + 'ForeArm', S + 'Arm', [sx * upper, 0, 0]);
    add(S + 'Hand', S + 'ForeArm', [sx * fore, 0, 0]);
    add(S + 'UpLeg', 'Hips', [sx * hipHalf, 0, 0]);
    add(S + 'Leg', S + 'UpLeg', [0, -thigh, 0]);
    add(S + 'Foot', S + 'Leg', [0, -shin, 0]);
    add(S + 'ToeBase', S + 'Foot', [0, -ankleH * 0.8, foot * 0.75]);
  }
  const END = { Head: [0, 0.18, 0], LeftHand: [0.08, 0, 0], RightHand: [-0.08, 0, 0], LeftToeBase: [0, 0, 0.06], RightToeBase: [0, 0, 0.06] };
  // world turns per frame
  const W = {}; for (const b of B) W[b.name] = [];
  const prevS = {};
  for (let i = 0; i < N; i++) {
    const hipL = g('left_hip', i), hipR = g('right_hip', i), shL = g('left_shoulder', i), shR = g('right_shoulder', i);
    const mHip = mid('left_hip', 'right_hip', i), mSh = mid('left_shoulder', 'right_shoulder', i), mEar = mid('left_ear', 'right_ear', i);
    const spineUp = mSh.clone().sub(mHip);
    const hips = turnOf(X, Y, hipL.clone().sub(hipR), spineUp);
    const chest = turnOf(X, Y, shL.clone().sub(shR), spineUp);
    const head = turnOf(X, Z, g('left_ear', i).clone().sub(g('right_ear', i)), g('nose', i).clone().sub(mEar));
    W.Hips.push(hips); W.Spine.push(hips.clone().slerp(chest, 0.5)); W.Spine1.push(chest);
    W.Neck.push(chest.clone().slerp(head, 0.5)); W.Head.push(head);
    const chestFwd = Z.clone().applyQuaternion(chest), hipsLeft = X.clone().applyQuaternion(hips);
    for (const [S, s, sx] of [['Left', 'left', 1], ['Right', 'right', -1]]) {
      const sh = g(s + '_shoulder', i), el = g(s + '_elbow', i), wr = g(s + '_wrist', i);
      const ix = g(s + '_index', i), pk = g(s + '_pinky', i);
      const upperD = el.clone().sub(sh), foreD = wr.clone().sub(el);
      // the elbow bends forward: the forearm shows which way the upper arm is twisted (unless the arm is straight)
      const bend = upperD.clone().normalize().cross(foreD.clone().normalize()).length();
      const armS = bend > 0.26 ? foreD : chestFwd;
      const restX = X.clone().multiplyScalar(sx);
      W[S + 'Arm'].push(turnOf(restX, Z, upperD, armS));
      const palm = ix.clone().sub(pk);
      W[S + 'ForeArm'].push(turnOf(restX, Z, foreD, palm));
      W[S + 'Hand'].push(turnOf(restX, Z, ix.clone().add(pk).multiplyScalar(0.5).sub(wr), palm));
      const hp = g(s + '_hip', i), kn = g(s + '_knee', i), an = g(s + '_ankle', i), he = g(s + '_heel', i), ti = g(s + '_foot_index', i);
      const footFwd = ti.clone().sub(he);
      W[S + 'UpLeg'].push(turnOf(Y.clone().negate(), Z, kn.clone().sub(hp), footFwd));
      W[S + 'Leg'].push(turnOf(Y.clone().negate(), Z, an.clone().sub(kn), footFwd));
      const footQ = turnOf(FOOT, X, ti.clone().sub(an), hipsLeft);
      W[S + 'Foot'].push(footQ); W[S + 'ToeBase'].push(footQ);
    }
    void prevS;
  }
  return { B, W, END, hip: (i) => mid('left_hip', 'right_hip', i) };
}

// the turn of each bone against its parent (what a BVH frame stores)
function localTurn(S, n, i) {
  const q = S.W[n][i].clone(), p = S.B.find((b) => b.name === n).parent;
  if (p) q.premultiply(S.W[p][i].clone().invert());
  return q;
}

export function framesToBVH(D, fps) {
  const N = D.N, S = solve(D), { B, W, END } = S;
  // BVH text (centimetres, ZXY)
  const cm = (v) => (v * 100).toFixed(4);
  const kids = (n) => B.filter((b) => b.parent === n);
  let txt = 'HIERARCHY\n';
  const order = [];
  const write = (b, depth) => {
    const ind = '\t'.repeat(depth);
    order.push(b.name);
    txt += `${ind}${b.parent ? 'JOINT' : 'ROOT'} ${b.name}\n${ind}{\n`;
    txt += `${ind}\tOFFSET ${b.off.map(cm).join(' ')}\n`;
    txt += `${ind}\tCHANNELS ${b.parent ? '3 Zrotation Xrotation Yrotation' : '6 Xposition Yposition Zposition Zrotation Xrotation Yrotation'}\n`;
    const k = kids(b.name);
    if (k.length) for (const c of k) write(c, depth + 1);
    else txt += `${ind}\tEnd Site\n${ind}\t{\n${ind}\t\tOFFSET ${(END[b.name] || [0, 0.05, 0]).map(cm).join(' ')}\n${ind}\t}\n`;
    txt += `${ind}}\n`;
  };
  write(B[0], 0);
  txt += `MOTION\nFrames: ${N}\nFrame Time: ${(1 / fps).toFixed(6)}\n`;
  const par = Object.fromEntries(B.map((b) => [b.name, b.parent]));
  const e = new THREE.Euler(), q = new THREE.Quaternion(), d = (r) => (r * 180 / Math.PI).toFixed(4);
  for (let i = 0; i < N; i++) {
    const row = [];
    const hp = S.hip(i);
    row.push(cm(hp.x), cm(hp.y), cm(hp.z));
    for (const n of order) {
      q.copy(W[n][i]);
      if (par[n]) q.premultiply(W[par[n]][i].clone().invert());
      e.setFromQuaternion(q, 'ZXY');
      row.push(d(e.z), d(e.x), d(e.y));
    }
    txt += row.join(' ') + '\n';
  }
  return txt;
}

// live: the newest pose from the last moments of tracking. The first call also gives a BVH (the skeleton to drive).
// ref keeps up / mirror / facing the same from call to call.
export function livePose(frames, opts) {
  const D = normalizeFrames(frames, opts);
  const S = solve(D), i = D.N - 1;
  const turns = {};
  for (const b of S.B) turns[b.name] = localTurn(S, b.name, i);
  return { turns, hips: S.hip(i).clone().multiplyScalar(100), bvh: opts.ref && !opts.ref.rig ? framesToBVH(D, 30) : null };
}

export function pointsToBVH(frames, fps, opts) {
  return framesToBVH(normalizeFrames(frames, opts), fps);
}
