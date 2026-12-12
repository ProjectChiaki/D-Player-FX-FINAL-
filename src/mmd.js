// MikuMikuDance support: .pmx / .pmd models (characters, stages, props) and .vmd dances.
// A .vmd stores rotations relative to a standard MMD skeleton and moves the legs with IK, so it is played on a
// built-in standard skeleton, the leg IK is solved frame by frame, and the result is baked into a plain
// skeleton with ordinary bone names that D-Player FX's retargeting puts on any character.
import * as THREE from 'three';
import { MMDLoader } from 'three/examples/jsm/loaders/MMDLoader.js';
import { MMDParser } from 'three/examples/jsm/libs/mmdparser.module.js';
import { CCDIKSolver } from 'three/examples/jsm/animation/CCDIKSolver.js';

export async function loadMMDModel(url, manager) {
  const loader = new MMDLoader(manager);
  const mesh = await new Promise((res, rej) => loader.load(url, res, undefined, rej));
  // MMD toon materials are lit by their own toon ramp; keep them, but make sure textures show the right way
  mesh.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) if (m) { m.userData.mmd = true; if (m.map) m.map.colorSpace = THREE.SRGBColorSpace; }
  });
  return mesh;
}

// ---------------------------------------------------------------- the standard skeleton the dances are made on
// MMD units (1 = 8 cm), MMD axes (model faces -Z, its left is +X); converted to three.js (z flipped) below.
const D = [0.7071, -0.7071];        // the arms hang about 45 degrees down in an MMD rest pose
const W = [5.2, 10.7];              // left wrist
const fingerAt = (along, z, side = 0) => [W[0] + D[0] * along + side, W[1] + D[1] * along, z];
const STD = [
  // name, parent, position
  ['全ての親', null, [0, 0, 0]],
  ['センター', '全ての親', [0, 8.0, 0]],
  ['グルーブ', 'センター', [0, 8.2, 0]],
  ['腰', 'グルーブ', [0, 10.6, 0.3]],
  ['上半身', '腰', [0, 11.6, 0.2]],
  ['上半身2', '上半身', [0, 12.8, 0.25]],
  ['首', '上半身2', [0, 15.3, 0.5]],
  ['頭', '首', [0, 16.3, 0.2]],
  ['下半身', '腰', [0, 11.6, 0.2]],
];
for (const [S, sx] of [['左', 1], ['右', -1]]) {
  const X = (p) => [p[0] * sx, p[1], p[2]];
  STD.push(
    [S + '肩', '上半身2', X([0.4, 15.0, 0.45])],
    [S + '腕', S + '肩', X([1.4, 14.6, 0.6])],
    [S + '腕捩', S + '腕', X([2.4, 13.5, 0.62])],
    [S + 'ひじ', S + '腕捩', X([3.5, 12.4, 0.65])],
    [S + '手捩', S + 'ひじ', X([4.3, 11.6, 0.6])],
    [S + '手首', S + '手捩', X([W[0], W[1], 0.5])],
    [S + '親指０', S + '手首', X(fingerAt(0.25, 0.15))],
    [S + '親指１', S + '親指０', X(fingerAt(0.5, -0.2))],
    [S + '親指２', S + '親指１', X(fingerAt(0.75, -0.45))],
    [S + '親指先', S + '親指２', X(fingerAt(0.95, -0.6))],
  );
  [['人指', -0.25], ['中指', 0.0], ['薬指', 0.22], ['小指', 0.42]].forEach(([f, z], i) => {
    const base = 0.9 - (i === 3 ? 0.08 : 0);
    STD.push(
      [S + f + '１', S + '手首', X(fingerAt(base, z + 0.5))],
      [S + f + '２', S + f + '１', X(fingerAt(base + 0.32, z + 0.5))],
      [S + f + '３', S + f + '２', X(fingerAt(base + 0.55, z + 0.5))],
      [S + f + '先', S + f + '３', X(fingerAt(base + 0.75, z + 0.5))],
    );
  });
  STD.push(
    [S + '足', '下半身', X([0.9, 10.3, 0.15])],
    [S + 'ひざ', S + '足', X([1.0, 5.6, -0.2])],
    [S + '足首', S + 'ひざ', X([1.1, 1.1, 0.35])],
    [S + 'つま先', S + '足首', X([1.1, 0.0, -1.3])],
    [S + '足ＩＫ', '全ての親', X([1.1, 1.1, 0.35])],
    [S + 'つま先ＩＫ', S + '足ＩＫ', X([1.1, 0.0, -1.3])],
  );
}
function standardMesh() {
  const bones = [], byName = {};
  for (const [name, parent, p] of STD) {
    const b = new THREE.Bone();
    b.name = name;
    const pw = parent ? STD.find((x) => x[0] === parent)[2] : [0, 0, 0];
    b.position.set(p[0] - pw[0], p[1] - pw[1], -(p[2] - pw[2]));       // MMD -> three: flip z
    if (parent) byName[parent].add(b);
    bones.push(b); byName[name] = b;
  }
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.morphTargetDictionary = {};
  mesh.morphTargetInfluences = [];
  const idx = (n) => bones.indexOf(byName[n]);
  const iks = [];
  for (const S of ['左', '右']) {
    iks.push({ target: idx(S + '足ＩＫ'), effector: idx(S + '足首'), iteration: 40, maxAngle: 2,
      links: [{ index: idx(S + 'ひざ'), limitation: new THREE.Vector3(1, 0, 0), rotationMin: new THREE.Vector3(0.0087, 0, 0), rotationMax: new THREE.Vector3(Math.PI, 0, 0) },
        { index: idx(S + '足') }] });
    iks.push({ target: idx(S + 'つま先ＩＫ'), effector: idx(S + 'つま先'), iteration: 3, maxAngle: 4, links: [{ index: idx(S + '足首') }] });
  }
  return { mesh, bones, byName, iks };
}

// the plain skeleton a dance is baked into (names the retargeter knows)
const BAKE = [
  ['Hips', null, '下半身'], ['Spine', 'Hips', '上半身'], ['Spine1', 'Spine', '上半身2'], ['Neck', 'Spine1', '首'], ['Head', 'Neck', '頭'],
];
for (const [side, S] of [['Left', '左'], ['Right', '右']]) {
  BAKE.push(
    [side + 'Shoulder', 'Spine1', S + '肩'], [side + 'Arm', side + 'Shoulder', S + '腕'], [side + 'ForeArm', side + 'Arm', S + 'ひじ'], [side + 'Hand', side + 'ForeArm', S + '手首'],
    [side + 'HandThumb1', side + 'Hand', S + '親指０'], [side + 'HandThumb2', side + 'HandThumb1', S + '親指１'], [side + 'HandThumb3', side + 'HandThumb2', S + '親指２'],
  );
  for (const [f, jp] of [['Index', '人指'], ['Middle', '中指'], ['Ring', '薬指'], ['Pinky', '小指']]) {
    BAKE.push([side + 'Hand' + f + '1', side + 'Hand', S + jp + '１'], [side + 'Hand' + f + '2', side + 'Hand' + f + '1', S + jp + '２'], [side + 'Hand' + f + '3', side + 'Hand' + f + '2', S + jp + '３']);
  }
  BAKE.push([side + 'UpLeg', 'Hips', S + '足'], [side + 'Leg', side + 'UpLeg', S + 'ひざ'], [side + 'Foot', side + 'Leg', S + '足首'], [side + 'ToeBase', side + 'Foot', S + 'つま先']);
}

// .vmd bytes -> { root, clip, camera (true when it is a camera-only file), morphs }
export function loadVMD(buffer, name = 'vmd') {
  const parser = new MMDParser.Parser();
  const vmd = parser.parseVmd(buffer, true);          // true: converted to three.js axes
  if (!vmd.metadata.motionCount) {
    const e = new Error(vmd.metadata.cameraCount ? 'This is an MMD camera file, not a dance' : 'This .vmd has no motion');
    e.camera = !!vmd.metadata.cameraCount;
    throw e;
  }
  const std = standardMesh();
  // three.js' MMD clip builder (bezier interpolation, positions relative to the bones' rest)
  const builder = new MMDLoader().animationBuilder;
  const clip = builder.buildSkeletalAnimation(vmd, std.mesh);
  clip.resetDuration();
  const mixer = new THREE.AnimationMixer(std.mesh);
  mixer.clipAction(clip).play();
  const ik = new CCDIKSolver(std.mesh, std.iks);
  // bake at 30 fps
  const n = Math.max(2, Math.ceil(clip.duration * 30) + 1);
  const times = new Float32Array(n);
  const q = new Map(BAKE.map(([b]) => [b, new Float32Array(n * 4)]));
  const hipsPos = new Float32Array(n * 3);
  const W = new Map();
  const wq = (bn) => { const o = std.byName[bn]; return o.getWorldQuaternion(W.get(bn) || W.set(bn, new THREE.Quaternion()).get(bn)); };
  const tmp = new THREE.Quaternion(), pv = new THREE.Vector3();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), ikStat = { leg: 0, toe: 0, legSum: 0, toeSum: 0, n: 0 };
  for (let k = 0; k < n; k++) {
    const t = Math.min(clip.duration, k / 30);
    times[k] = t;
    mixer.setTime(t);
    std.mesh.updateMatrixWorld(true);
    ik.update();
    std.mesh.updateMatrixWorld(true);
    for (const S of ['左', '右']) {
      const miss = std.byName[S + '足首'].getWorldPosition(_a).distanceTo(std.byName[S + '足ＩＫ'].getWorldPosition(_b));
      const tmiss = std.byName[S + 'つま先'].getWorldPosition(_a).distanceTo(std.byName[S + 'つま先ＩＫ'].getWorldPosition(_b));
      ikStat.leg = Math.max(ikStat.leg, miss); ikStat.toe = Math.max(ikStat.toe, tmiss); ikStat.legSum += miss; ikStat.toeSum += tmiss; ikStat.n++;
    }
    for (const [b, parent, jp] of BAKE) {
      // rest rotations are all identity, so the baked local rotation is parent-world⁻¹ · world
      const w = wq(jp);
      if (parent) { const pj = BAKE.find((x) => x[0] === parent)[2]; tmp.copy(wq(pj)).invert().multiply(w); } else tmp.copy(w);
      tmp.normalize().toArray(q.get(b), k * 4);
    }
    std.byName['下半身'].getWorldPosition(pv).toArray(hipsPos, k * 3);
  }
  // the baked skeleton
  const root = new THREE.Group(); root.name = name;
  const made = {};
  mixer.stopAllAction();
  // rest positions from a fresh copy of the standard skeleton (the bake moved this one)
  const fresh = standardMesh(); fresh.mesh.updateMatrixWorld(true);
  const restOf = (jp) => fresh.byName[jp].getWorldPosition(new THREE.Vector3());
  for (const [b, parent, jp] of BAKE) {
    const bone = new THREE.Bone(); bone.name = b;
    const p = restOf(jp);
    if (parent) { bone.position.copy(p.sub(restOf(BAKE.find((x) => x[0] === parent)[2]))); made[parent].add(bone); }
    else { bone.position.copy(p); root.add(bone); }
    made[b] = bone;
  }
  const tracks = [new THREE.VectorKeyframeTrack('Hips.position', times, hipsPos)];
  for (const [b] of BAKE) tracks.push(new THREE.QuaternionKeyframeTrack(b + '.quaternion', times, q.get(b)));
  const out = new THREE.AnimationClip(name, clip.duration, tracks);
  // facial keys (blink, mouth shapes): kept for MMD models that have the same morphs
  const morphs = vmd.morphs && vmd.morphs.length ? vmd : null;
  return { root, clip: out, vmd: morphs, ikStat };
}

// facial animation of a .vmd for one model (by morph name), or null
export function vmdMorphClip(vmd, mesh) {
  if (!vmd || !mesh.morphTargetDictionary) return null;
  try {
    const c = new MMDLoader().animationBuilder.buildMorphAnimation(vmd, mesh);
    return c.tracks.length ? c : null;
  } catch (e) { return null; }
}
