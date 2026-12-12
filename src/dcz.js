// Loader for classic D-Player 2.0 characters (.dcz) -> skinned THREE.Group
// Format (after the same scramble + zlib as .dsz):
//   u8 version; [>=0x82: metadata block]; u32 n*3; n * i16 xyz (vertex, in its bone's local space, mm)
//   u32 n; n * u8 weight (127 = 100% own bone, rest goes to the parent bone)
//   u32 2n; n * f32 uv;  u32 k; k*4 bytes;  u16 nmat; materials (same as stages)
//   u16 3*nb; nb * (i16 x,y,z offset from parent, i16 parent)
//   nb * (u16 count, count * u16 vertex index)   -> which vertices belong to each bone
import * as THREE from 'three';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { decodeDsz, parseAnimTxt } from './dsz.js';

import { CLASSIC_BONES } from './classic.js';
const NAMES19 = CLASSIC_BONES || [
  'Hips', 'Spine', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot',
  'RightUpLeg', 'RightLeg', 'RightFoot',
];

export function parseAt(raw, p0, opt = {}) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let p = p0;
  const n = dv.getUint32(p, true); p += 4;
  if (n === 0 || n % 3 || n > 600000) throw new Error('bad vertex count');
  const nv = n / 3;
  const local = new Float32Array(n);
  for (let i = 0; i < n; i++) local[i] = dv.getInt16(p + i * 2, true);
  p += n * 2;
  if (opt.normals) { const nn = dv.getUint32(p, true); if (nn !== n) throw new Error('normal count'); p += 4 + nn * 4; }
  const c = dv.getUint32(p, true); p += 4;
  if (c !== nv) throw new Error('weight count');
  const w = raw.slice(p, p + c); p += c;
  const m = dv.getUint32(p, true); p += 4;
  if (m !== nv * 2) throw new Error('uv count');
  const uv = new Float32Array(m);
  for (let i = 0; i < m; i++) uv[i] = dv.getFloat32(p + i * 4, true);
  p += m * 4;
  const k = dv.getUint32(p, true); p += 4 + 4 * k;
  const nm = dv.getUint16(p, true); p += 2;
  if (nm === 0 || nm > 255) throw new Error('material count');
  const dec = new TextDecoder('euc-kr');
  const mats = [];
  for (let i = 0; i < nm; i++) {
    const flags = dv.getUint16(p, true); const sl = dv.getUint16(p + 2, true); p += 4;
    const rawName = raw.slice(p, p + sl);
    const name = dec.decode(rawName); p += sl;
    if (!/\.(jpe?g|tga|bmp|png)$/i.test(name)) throw new Error('material name');
    const ni = dv.getUint32(p + 4, true); p += 8;
    const idx = new Uint16Array(ni);
    for (let j = 0; j < ni; j++) idx[j] = dv.getUint16(p + j * 2, true);
    p += ni * 2;
    mats.push({ name, rawName, flags, idx });
  }
  const X = dv.getUint16(p, true); p += 2;
  const nb = X / 3;
  if (!Number.isInteger(nb) || nb < 1 || nb > 63) throw new Error('bone count');
  const bones = [];
  for (let i = 0; i < nb; i++) {
    bones.push({ off: [dv.getInt16(p, true), dv.getInt16(p + 2, true), dv.getInt16(p + 4, true)], parent: dv.getInt16(p + 6, true) });
    p += 8;
  }
  const owner = new Int32Array(nv).fill(-1);
  const lists = [];
  for (let i = 0; i < nb; i++) {
    const cnt = dv.getUint16(p, true); p += 2;
    const L = new Uint16Array(cnt);
    for (let j = 0; j < cnt; j++) { const v = dv.getUint16(p + j * 2, true); L[j] = v; if (v < nv) owner[v] = i; }
    lists.push(L);
    p += cnt * 2;
  }
  return { nv, local, w, uv, mats, bones, owner, lists, end: p, raw };
}

export function parseDcz(bytes) {
  const raw = decodeDsz(bytes);
  if (raw[0] === 0x81) return parseAt(raw, 1);
  // newer versions start with a metadata block; find where the mesh begins
  let lastErr;
  for (let p = 1; p < Math.min(4096, raw.length - 8); p++) {
    try { return parseAt(raw, p); } catch (e) { lastErr = e; }
  }
  throw new Error('Unsupported .dcz layout (' + (lastErr && lastErr.message) + ')');
}


// ---------------------------------------------------------------- hand rigs stored in the character (iDance 2010+)
// After the body, newer characters carry one "HD" block per hand (left, then right): the hand's vertices
// (same order as the hand bone's vertex list), normals, uv, material, then a 16-bone finger skeleton
// (wrist, thumb 1-3, index 1-3, middle 1-3, ring 1-3, pinky 1-3: i16 offset + parent), the bones' rest
// rotations (u16 n, n x f32 quaternion) and which vertices each finger bone moves.
export function parseHands(raw, from) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const hands = [];
  let p = from;
  while (hands.length < 2) {
    let at = -1;
    // the right hand follows the left one straight away (u16 0, then the version byte)
    if (hands.length && raw[p] === 0 && raw[p + 1] === 0 && raw[p + 2] >= 0x81 && raw[p + 2] <= 0x8f) at = p;
    else for (let i = p; i < raw.length - 8; i++) if (raw[i] === 0x48 && raw[i + 1] === 0x44 && raw[i + 2] >= 0x81 && raw[i + 2] <= 0x8f) { at = i; break; }
    if (at < 0) break;
    try {
      let q = at + 3;
      const n = dv.getUint32(q, true); q += 4;
      if (!n || n % 3 || n > 60000) { p = at + 2; continue; }
      const nv = n / 3;
      q += n * 2;
      const nn = dv.getUint32(q, true); if (nn !== n) { p = at + 2; continue; } q += 4 + nn * 4;
      const c = dv.getUint32(q, true); if (c !== nv) { p = at + 2; continue; } q += 4 + c;
      q += 4 + dv.getUint32(q, true) * 4;          // uv
      q += 4 + dv.getUint32(q, true) * 4;          // second uv set
      const nm = dv.getUint16(q, true); q += 2;
      for (let i = 0; i < nm; i++) { const sl = dv.getUint16(q + 2, true); q += 4 + sl; const ni = dv.getUint32(q + 4, true); q += 8 + ni * 2; }
      const X = dv.getUint16(q, true); q += 2;
      const nb = X / 3;
      if (!Number.isInteger(nb) || nb < 2 || nb > 40) { p = at + 2; continue; }
      const bones = [];
      for (let i = 0; i < nb; i++) { bones.push({ off: [dv.getInt16(q, true), dv.getInt16(q + 2, true), dv.getInt16(q + 4, true)], parent: dv.getInt16(q + 6, true) }); q += 8; }
      const nq = dv.getUint16(q, true); q += 2 + nq * 16;
      const own = new Int32Array(nv).fill(0);
      for (let i = 0; i < nb; i++) { const cnt = dv.getUint16(q, true); q += 2; for (let j = 0; j < cnt; j++) { const v = dv.getUint16(q + j * 2, true); if (v < nv) own[v] = i; } q += cnt * 2; }
      hands.push({ nv, bones, own });
      p = q;
    } catch (e) { p = at + 2; }
  }
  return hands;
}
const HAND16 = ['', 'Thumb1', 'Thumb2', 'Thumb3', 'Index1', 'Index2', 'Index3', 'Middle1', 'Middle2', 'Middle3', 'Ring1', 'Ring2', 'Ring3', 'Pinky1', 'Pinky2', 'Pinky3'];
function useStoredHand(s, h, hb, side, bones, skinIndex, skinWeight) {
  const list = s.lists && s.lists[hb];
  if (!list || list.length !== h.nv || h.bones.length !== 16) return false;
  const made = [];
  h.bones.forEach((b, i) => {
    if (i === 0) { made.push(hb); return; }           // the wrist is the hand bone itself
    const o = new THREE.Bone();
    o.name = side + 'Hand' + HAND16[i];
    o.position.set(b.off[0], b.off[1], b.off[2]);
    const par = b.parent >= 0 ? made[b.parent] : hb;
    bones[par].add(o);
    bones.push(o);
    made.push(bones.length - 1);
  });
  for (let i = 0; i < list.length; i++) {
    const v = list[i], fb = h.own[i];
    if (!fb) continue;                                  // palm vertices stay on the hand bone
    skinIndex[v * 4] = made[fb]; skinWeight[v * 4] = 1;
    for (let k = 1; k < 4; k++) { skinIndex[v * 4 + k] = 0; skinWeight[v * 4 + k] = 0; }
  }
  bones[hb].userData.palmNormal = [0, -1, 0];
  return true;
}

// ---------------------------------------------------------------- finger bones for classic hands
// D-Player characters have one rigid bone per hand, but most hands are modelled with separate fingers.
// Find them (the strips of mesh past the knuckles, and the thumb sticking out to the front) and give
// each finger three joints, so the dances' hand movements can curl them.
const FINGER_NAMES = ['Index', 'Middle', 'Ring', 'Pinky'];
export function rigHand(s, hb, side, world, bones, pos, skinIndex, skinWeight) {
  const V = [];
  for (let v = 0; v < s.nv; v++) if (s.owner[v] === hb) V.push(v);
  if (V.length < 30) return null;
  const sx = side === 'Left' ? 1 : -1;                    // fingers point along +x (left) / -x (right) in the T-pose
  const U = (v) => s.local[v * 3] * sx, Y = (v) => s.local[v * 3 + 1], Z = (v) => s.local[v * 3 + 2];
  let Lh = 0; for (const v of V) Lh = Math.max(Lh, U(v));
  if (Lh < 20) return null;
  // fingers are separate strips past the knuckles: look across the hand (z) for gaps between them.
  // (D-Player splits vertices along texture seams, so mesh connectivity can't be trusted - use positions)
  const width = Math.max(...V.map(Z)) - Math.min(...V.map(Z));
  const gapMin = Math.max(1.5, width * 0.035);
  const mean = (c, f) => c.reduce((t, v) => t + f(v), 0) / c.length;
  const split = (vs) => {
    const sorted = [...vs].sort((p, q) => Z(p) - Z(q));
    const out = [[sorted[0]]];
    for (let i = 1; i < sorted.length; i++) {
      if (Z(sorted[i]) - Z(sorted[i - 1]) > gapMin) out.push([]);
      out[out.length - 1].push(sorted[i]);
    }
    return out;
  };
  let knuckle = null, fingers = null;
  // knuckles: where the mesh past the cut has broken up into thin strips (no wide palm piece left)
  for (let f = 0.4; f <= 0.88; f += 0.02) {
    const above = V.filter((v) => U(v) > Lh * f);
    if (above.length < 8) break;
    const cs = split(above).filter((c) => Math.max(...c.map(U)) > Lh * 0.8);   // reaching the tips (not the thumb)
    const zs = cs.flat().map(Z);
    if (cs.length >= 4 && cs.every((c) => Math.max(...c.map(Z)) - Math.min(...c.map(Z)) < width * 0.12)) {
      knuckle = Lh * f;
      // fingers are boxes, so each shows up as one or two rows: group the rows into four fingers (1-D k-means)
      const lo = Math.min(...zs), hi = Math.max(...zs);
      let cent = [0, 1, 2, 3].map((i) => lo + (hi - lo) * (i + 0.5) / 4);
      const pts = cs.flat();
      for (let it = 0; it < 20; it++) {
        const acc = cent.map(() => [0, 0]);
        for (const v of pts) { let b = 0; for (let i = 1; i < 4; i++) if (Math.abs(Z(v) - cent[i]) < Math.abs(Z(v) - cent[b])) b = i; acc[b][0] += Z(v); acc[b][1]++; }
        cent = cent.map((c, i) => (acc[i][1] ? acc[i][0] / acc[i][1] : c));
      }
      fingers = [0, 1, 2, 3].map(() => []);
      for (const v of pts) { let b = 0; for (let i = 1; i < 4; i++) if (Math.abs(Z(v) - cent[i]) < Math.abs(Z(v) - cent[b])) b = i; fingers[b].push(v); }
      if (fingers.some((c) => !c.length)) { fingers = null; continue; }
      break;
    }
  }
  if (fingers) {
    // every vertex past the knuckles joins the finger strip it lines up with
    const ranges = fingers.map((c) => [Math.min(...c.map(Z)), Math.max(...c.map(Z))]);
    const zTop = ranges.reduce((m, r) => Math.max(m, r[1]), -Infinity);
    const sets = fingers.map(() => []);
    for (const v of V) {
      if (U(v) <= knuckle || Z(v) > zTop + gapMin) continue;
      let best = 0, bd = Infinity;
      ranges.forEach((r, i) => { const d = Z(v) < r[0] ? r[0] - Z(v) : Z(v) > r[1] ? Z(v) - r[1] : 0; if (d < bd) { bd = d; best = i; } });
      sets[best].push(v);
    }
    fingers = sets;
  } else {
    // a mitten: bend the front part of the hand as one block (driven like the middle finger)
    knuckle = Lh * 0.55;
    fingers = [V.filter((v) => U(v) > knuckle)];
    if (fingers[0].length < 6) return null;
  }
  fingers.sort((a, b) => mean(b, Z) - mean(a, Z));        // thumb side (front, +z) first: index ... pinky
  const names = fingers.length === 4 ? FINGER_NAMES : ['Middle'];
  // the thumb: hand vertices in front of the index finger's strip, short of the fingertips
  const zIdx = Math.max(...fingers[0].map(Z));
  const fingerSet = new Set(fingers.flat());
  const thumb = V.filter((v) => !fingerSet.has(v) && Z(v) > zIdx + gapMin && U(v) < Lh * 0.8);
  const hw = world[hb];
  const P = (v) => new THREE.Vector3(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
  const made = [];
  bones[hb].userData.palmNormal = [0, -1, 0];          // D-Player T-pose: palms face the floor
  const chain = (verts, name, axisFn, along, base, len) => {
    // three joints at 0, 45% and 75% of the length; each vertex follows the joint it sits after
    const cuts = [0, 0.45, 0.75].map((k) => along(base) + k * len);
    const jointPos = cuts.map((c) => {
      const near = verts.filter((v) => Math.abs(along(v) - c) < len * 0.12);
      const src = near.length ? near : verts;
      const p = new THREE.Vector3();
      for (const v of src) p.add(P(v));
      return p.multiplyScalar(1 / src.length);
    });
    let parent = bones[hb], parentW = hw.clone();
    const js = jointPos.map((jp, k) => {
      const b = new THREE.Bone();
      b.name = side + 'Hand' + name + (k + 1);
      b.position.copy(jp).sub(parentW);
      parent.add(b);
      bones.push(b);
      parent = b; parentW = jp;
      return bones.length - 1;
    });
    for (const v of verts) {
      const t = along(v);
      let k = 0; while (k < 2 && t >= cuts[k + 1]) k++;
      // soften the crease: blend with the previous joint just past each knuckle
      const into = (t - cuts[k]) / (len * 0.08);
      const w = k > 0 && into < 1 ? 0.5 + 0.5 * Math.max(0, into) : 1;
      const prev = k > 0 ? js[k - 1] : hb;
      skinIndex[v * 4] = js[k]; skinWeight[v * 4] = w;
      skinIndex[v * 4 + 1] = prev; skinWeight[v * 4 + 1] = 1 - w;
      skinIndex[v * 4 + 2] = 0; skinWeight[v * 4 + 2] = 0; skinIndex[v * 4 + 3] = 0; skinWeight[v * 4 + 3] = 0;
    }
    made.push(name);
  };
  fingers.forEach((c, i) => {
    const tip = Math.max(...c.map(U));
    chain(c, names[i], null, U, c.reduce((m, v) => (U(v) < U(m) ? v : m), c[0]), Math.max(5, tip - knuckle));
  });
  if (thumb.length >= 6) {
    // thumb axis: from its root at the palm towards its tip (farthest point from the wrist side)
    const c = new THREE.Vector3(); for (const v of thumb) c.add(P(v)); c.multiplyScalar(1 / thumb.length);
    const tipV = thumb.reduce((m, v) => (P(v).distanceTo(hw) > P(m).distanceTo(hw) ? v : m), thumb[0]);
    const dir = P(tipV).sub(c).normalize();
    const along = (v) => P(v).sub(c).dot(dir);
    const rootV = thumb.reduce((m, v) => (along(v) < along(m) ? v : m), thumb[0]);
    chain(thumb, 'Thumb', null, along, rootV, Math.max(5, along(tipV) - along(rootV)));
  }
  return made;
}

// ctx: { dir, url(path), listDir(path) }
export async function loadDczCharacter(bytes, ctx) {
  const s = parseDcz(bytes);
  const nb = s.bones.length;
  const names = nb === 19 ? NAMES19 : s.bones.map((_, i) => 'Bone' + i);

  // skeleton (rest pose = T-pose with identity rotations)
  const bones = s.bones.map((b, i) => { const o = new THREE.Bone(); o.name = names[i]; o.position.set(b.off[0], b.off[1], b.off[2]); return o; });
  const world = [];
  s.bones.forEach((b, i) => {
    const w = new THREE.Vector3(...b.off);
    if (b.parent >= 0) { bones[b.parent].add(bones[i]); w.add(world[b.parent]); }
    world[i] = w;
  });
  const rootBones = bones.filter((_, i) => s.bones[i].parent < 0);

  // geometry in bind (model) space
  const pos = new Float32Array(s.nv * 3);
  let minY = Infinity;
  for (let v = 0; v < s.nv; v++) { const b = Math.max(0, s.owner[v]); minY = Math.min(minY, s.local[v * 3 + 1] + world[b].y); }
  if (!isFinite(minY)) minY = 0;
  for (const rb of rootBones) rb.position.y -= minY;
  for (const w of world) w.y -= minY;
  const skinIndex = new Uint16Array(s.nv * 4);
  const skinWeight = new Float32Array(s.nv * 4);
  for (let v = 0; v < s.nv; v++) {
    const b = Math.max(0, s.owner[v]);
    pos[v * 3] = s.local[v * 3] + world[b].x;
    pos[v * 3 + 1] = s.local[v * 3 + 1] + world[b].y;
    pos[v * 3 + 2] = s.local[v * 3 + 2] + world[b].z;
    const wt = Math.min(1, s.w[v] / 127);
    const par = s.bones[b].parent;
    skinIndex[v * 4] = b; skinWeight[v * 4] = par >= 0 ? wt : 1;
    if (par >= 0 && wt < 1) { skinIndex[v * 4 + 1] = par; skinWeight[v * 4 + 1] = 1 - wt; }
  }
  if (nb === 19 && ctx.fingers !== false) {
    // the character's own finger rig when it has one, otherwise find the fingers in the hand mesh
    let stored = [];
    try { stored = parseHands(s.raw, s.end); } catch (e) { stored = []; }
    for (const [hb, side, k] of [[8, 'Left', 0], [12, 'Right', 1]]) {
      try {
        if (stored[k] && useStoredHand(s, stored[k], hb, side, bones, skinIndex, skinWeight)) continue;
        rigHand(s, hb, side, world, bones, pos, skinIndex, skinWeight);
      } catch (e) { console.warn('finger rig', side, e); }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(s.uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  const all = [];
  const texLoader = new THREE.TextureLoader();
  const tga = new TGALoader();
  const listing = new Map();
  async function findFile(rel) {
    rel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
    let cur = ctx.dir;
    for (const part of rel.split('/')) {
      if (!listing.has(cur)) listing.set(cur, await ctx.listDir(cur));
      const hit = listing.get(cur).find((e) => e.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      cur = cur + '/' + hit;
    }
    return cur;
  }
  // search the character folder (two levels deep) for <stem>.<any picture extension>
  async function findAnywhere(stem) {
    const want = stem.toLowerCase();
    const pic = /\.(jpe?g|bmp|tga|png|dds)$/i;
    const walk = async (dir, depth) => {
      if (!listing.has(dir)) listing.set(dir, await ctx.listDir(dir));
      const ents = listing.get(dir);
      const hit = ents.find((e) => pic.test(e) && e.toLowerCase().replace(/\.[^.]+$/, '') === want);
      if (hit) return dir + '/' + hit;
      if (depth <= 0) return null;
      for (const e of ents) {
        if (/\.[a-z0-9]{2,4}$/i.test(e)) continue;          // files, not folders
        const r = await walk(dir + '/' + e, depth - 1);
        if (r) return r;
      }
      return null;
    };
    return walk(ctx.dir, 2);
  }
  const materials = [];
  const animated = [];
  for (let i = 0; i < s.mats.length; i++) {
    const m = s.mats[i];
    geo.addGroup(all.length, m.idx.length, i);
    for (const x of m.idx) all.push(x);
    const stem = m.name.replace(/\\/g, '/').split('/').pop().replace(/\.[^.]+$/, '');
    let file = null, frames = null, loop = 1;
    // D-Player looks for "<texture name>.txt" next to the character first (texture swaps / animated textures)
    const txt = await findFile(stem + '.txt');
    if (txt && ctx.readText) {
      try {
        const a = parseAnimTxt(await ctx.readText(txt));
        const list = [];
        for (const [t, id] of a.times) { const f = a.maps[id] && ((await findFile(a.maps[id])) || (await findAnywhere(a.maps[id].replace(/\\/g, '/').split('/').pop().replace(/\.[^.]+$/, '')))); if (f) list.push([t, f]); }
        if (!list.length) for (const id of Object.keys(a.maps)) { const f = await findFile(a.maps[id]); if (f) { list.push([0, f]); break; } }
        if (list.length) { file = list[0][1]; if (list.length > 1) frames = list; loop = a.loop; }
      } catch (e) { /* ignore */ }
    }
    if (!file) file = await findFile(m.name);
    // names saved on Chinese / Japanese Windows: try the other code pages
    if (!file && m.rawName && /[^\x00-\x7f]/.test(m.name)) {
      for (const cp of ['gbk', 'big5', 'shift_jis']) {
        try { const alt = new TextDecoder(cp).decode(m.rawName); file = (await findFile(alt)) || (await findFile(alt.replace(/\\/g, '/').split('/').pop().replace(/\.[^.]+$/, '') + '.txt')); } catch (e) {}
        if (file && /\.txt$/i.test(file)) file = null;
        if (file) break;
      }
    }
    // same picture saved with another extension, or kept in a different sub-folder
    if (!file) file = await findAnywhere(stem);
    const isTga = /\.tga$/i.test(file || m.name);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    // pick the decoder from the file's contents, not its extension (some .jpg files are really TGA/BMP)
    const load = (f) => {
      const tex = new THREE.Texture();
      tex.colorSpace = THREE.SRGBColorSpace;
      (async () => {
        try {
          const buf = new Uint8Array(await (await fetch(ctx.url(f))).arrayBuffer());
          const img = (buf[0] === 0xff && buf[1] === 0xd8) || (buf[0] === 0x42 && buf[1] === 0x4d) || (buf[0] === 0x89 && buf[1] === 0x50) || (buf[0] === 0x47 && buf[1] === 0x49);
          if (img) {
            const bmp = await createImageBitmap(new Blob([buf]), { imageOrientation: 'flipY' });
            tex.image = bmp; tex.flipY = false; tex.userData.preFlipped = true;
          } else {
            const d = tga.parse(buf.buffer);
            // TGA saved with an empty alpha channel (all 0) means "no alpha" - D-Player draws it opaque
            let anyAlpha = false;
            for (let i = 3; i < d.data.length; i += 4) if (d.data[i] !== 0) { anyAlpha = true; break; }
            // a tiny fully clear picture (r.tga, 1x1) is how character packs hide the parts a piece doesn't own
            if (!anyAlpha && d.width * d.height <= 16) mat.userData.hiddenPart = true;
            else if (!anyAlpha) for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255;
            tex.image = { data: d.data, width: d.width, height: d.height };
            tex.flipY = d.flipY !== undefined ? d.flipY : true;
            tex.isDataTexture = true;
          }
          tex.needsUpdate = true;
        } catch (e) {
          (ctx.missing || []).push(f.split('/').pop() + ' (unreadable)');
        }
      })();
      return tex;
    };
    if (file) {
      mat.map = load(file);
      mat.userData.texFile = file;
      if (isTga) { mat.alphaTest = 0.4; mat.transparent = false; }
      if (frames) {
        const texs = frames.map(([t, f]) => [t, load(f)]);
        mat.userData.allMaps = [mat.map, ...texs.map((x) => x[1])];      // every picture this material shows (HD textures)
        const len = texs[texs.length - 1][0];
        const at = (ms) => {
          const tt = len > 0 ? (loop ? ms % (len + 1) : Math.min(ms, len)) : 0;
          let cur = texs[0][1];
          for (const [ft, tx] of texs) if (ft <= tt) cur = tx;
          return cur;
        };
        // the face pictures, for auto blink / auto face (each distinct picture once, the first one is the normal face)
        if (/face/i.test(file) || /face/i.test(stem)) {
          const seen = new Map();
          for (const [, f] of frames) if (!seen.has(f)) seen.set(f, texs.find(([, , ], k) => frames[k][1] === f)[1]);
          mat.userData.face = { frames: [...seen.values()], at };
        }
        animated.push((ms) => {
          if (mat.userData.lockMap || mat.userData.faceAuto) return;   // texture editor / auto face in charge
          const cur = at(ms);
          if (mat.map !== cur) { mat.map = cur; mat.needsUpdate = true; }
        });
      }
    } else { mat.color.set(0xbbbbbb); if (ctx.missing) ctx.missing.push(m.name.replace(/\\/g, '/').split('/').pop()); }
    materials.push(mat);
  }
  geo.setIndex(all);
  geo.computeVertexNormals();

  const mesh = new THREE.SkinnedMesh(geo, materials);
  mesh.name = 'Dcz';
  const group = new THREE.Group();
  group.name = 'dcz-character';
  for (const rb of rootBones) group.add(rb);
  group.add(mesh);
  group.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  group.userData.update = (ms) => { for (const f of animated) f(ms); };
  return group;
}
