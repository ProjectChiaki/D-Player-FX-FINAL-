// Runtime retargeting: plays an animation on a "source" skeleton (from the dance file)
// and copies it onto the character's skeleton, matching bones by name and
// compensating for different rest poses.
import * as THREE from 'three';

const CANON = [
  'hips', 'spine', 'spine1', 'spine2', 'neck', 'head',
  'leftshoulder', 'leftarm', 'leftforearm', 'lefthand',
  'rightshoulder', 'rightarm', 'rightforearm', 'righthand',
  'leftupleg', 'leftleg', 'leftfoot', 'lefttoebase',
  'rightupleg', 'rightleg', 'rightfoot', 'righttoebase',
];
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];

// alias -> canonical (aliases are already normalised: lowercase, no separators)
const ALIAS = {};
function add(canon, ...names) { for (const n of names) ALIAS[n] = canon; }
for (const c of CANON) add(c, c);
add('hips', 'pelvis', 'root', 'hip', 'jbipchips', 'bip01pelvis', 'bippelvis', 'cog', 'センター', 'hipsbone');
add('spine', 'jbipcspine', 'bip01spine', 'spine01', 'torso', 'abdomen', 'waist', 'lowerspine', 'spinelower');
add('spine1', 'chest', 'jbipcchest', 'bip01spine1', 'spine02', 'spine001', 'middlespine');
add('spine2', 'upperchest', 'jbipcupperchest', 'bip01spine2', 'spine03', 'spine002', 'chest1', 'upperspine');
add('neck', 'jbipcneck', 'bip01neck', 'neck01', 'neck1');
add('head', 'jbipchead', 'bip01head', 'head1');
// GTA San Andreas style rigs ("root hips", "spine middle", "arm left elbow"...)
add('hips', 'roothips'); add('spine1', 'spinemiddle'); add('spine2', 'spineupper');
add('neck', 'headnecklower'); add('head', 'headneckupper');
for (const side of ['left', 'right']) {
  add(side + 'shoulder', `arm${side}shoulder1`); add(side + 'arm', `arm${side}shoulder2`);
  add(side + 'forearm', `arm${side}elbow`); add(side + 'hand', `arm${side}wrist`);
  add(side + 'upleg', `leg${side}thigh`); add(side + 'leg', `leg${side}knee`);
  add(side + 'foot', `leg${side}ankle`); add(side + 'toebase', `leg${side}toes`);
  ['a', 'b', 'c'].forEach((x, i) => { add(`${side}handthumb${i + 1}`, `arm${side}finger1${x}`); add(`${side}handindex${i + 1}`, `arm${side}finger2${x}`); });
}
// 3ds Max Biped fingers: Finger0x = thumb, Finger1x = index ... Finger4x = pinky (after "Bip001_" is dropped)
for (const [side, s] of [['left', 'l'], ['right', 'r']]) {
  add(side + 'hand', `hand${s}`); add(side + 'foot', `foot${s}`); add(side + 'toebase', `toe0${s}`); add(side + 'forearm', `forearm${s}`);
  ['thumb', 'index', 'middle', 'ring', 'pinky'].forEach((f, i) => { add(side + 'hand' + f + '1', `finger${i}${s}`); add(side + 'hand' + f + '2', `finger${i}1${s}`); add(side + 'hand' + f + '3', `finger${i}2${s}`); });
}
// MikuMikuDance (names after NFKC + lower case: full-width digits become 0-9, "D" bones end in "d")
add('spine', '上半身'); add('spine1', '上半身2'); add('spine2', '上半身3'); add('neck', '首'); add('head', '頭');
for (const [side, J] of [['left', '左'], ['right', '右']]) {
  add(side + 'shoulder', J + '肩'); add(side + 'arm', J + '腕'); add(side + 'forearm', J + 'ひじ', J + '肘'); add(side + 'hand', J + '手首');
  add(side + 'upleg', J + '足', J + '足d'); add(side + 'leg', J + 'ひざ', J + '膝', J + 'ひざd', J + '膝d'); add(side + 'foot', J + '足首', J + '足首d');
  add(side + 'toebase', J + '足先ex', J + 'つま先');
  add(side + 'handthumb1', J + '親指0'); add(side + 'handthumb2', J + '親指1'); add(side + 'handthumb3', J + '親指2');
  for (const [f, jp] of [['index', '人指'], ['middle', '中指'], ['ring', '薬指'], ['pinky', '小指']]) for (let i = 1; i <= 3; i++) add(side + 'hand' + f + i, J + jp + i);
}
for (const [side, s, S] of [['left', 'l', 'L'], ['right', 'r', 'R']]) {
  add(side + 'shoulder', `jbip${s}shoulder`, `bip01${s}clavicle`, `clavicle${s}`, `${s}clavicle`, `shoulder${s}`, `${s}shoulder`, `${side}clavicle`, `clavicle${side}`);
  add(side + 'arm', `jbip${s}upperarm`, `bip01${s}upperarm`, `upperarm${s}`, `${s}upperarm`, `${side}upperarm`, `upperarm${side}`, `arm${s}`, `${s}arm`);
  add(side + 'forearm', `jbip${s}lowerarm`, `bip01${s}forearm`, `forearm${s}`, `${s}forearm`, `${side}lowerarm`, `lowerarm${s}`, `${s}lowerarm`, `${side}elbow`, `elbow${s}`);
  add(side + 'hand', `jbip${s}hand`, `bip01${s}hand`, `hand${s}`, `${s}hand`, `${side}wrist`, `wrist${s}`);
  add(side + 'upleg', `jbip${s}upperleg`, `bip01${s}thigh`, `thigh${s}`, `${s}thigh`, `${side}upperleg`, `upperleg${s}`, `${s}upperleg`, `${side}thigh`, `${side}hip`, `upleg${s}`);
  add(side + 'leg', `jbip${s}lowerleg`, `bip01${s}calf`, `calf${s}`, `${s}calf`, `shin${s}`, `${s}shin`, `${side}lowerleg`, `lowerleg${s}`, `${s}lowerleg`, `${side}knee`, `knee${s}`, `${side}shin`, `${side}calf`);
  add(side + 'foot', `jbip${s}foot`, `bip01${s}foot`, `foot${s}`, `${s}foot`, `${side}ankle`, `ankle${s}`);
  add(side + 'toebase', `ball${s}`, `${s}ball`, `jbip${s}toebase`, `bip01${s}toe0`, `toe${s}`, `${s}toe`, `${side}toes`, `${side}toe`, `toes${s}`, `${s}toes`, `toebase${s}`);
  // fingers 1..3
  for (const f of FINGERS) {
    for (let i = 1; i <= 3; i++) {
      const c = `${side}hand${f}${i}`;
      add(c, c, `${side}${f}${i}`, `${f}${i}${s}`, `${s}${f}${i}`, `${f}0${i}${s}`, `${f}${i}${side}`,
        `jbip${s}${f}${i}`, `${side}${f}proximal`.replace(/proximal$/, i === 1 ? 'proximal' : i === 2 ? 'intermediate' : 'distal'));
    }
  }
  // VRM style finger names
  for (const f of FINGERS) {
    add(`${side}hand${f}1`, `${side}${f}proximal`, `${side}${f}metacarpal`);
    add(`${side}hand${f}2`, `${side}${f}intermediate`);
    add(`${side}hand${f}3`, `${side}${f}distal`);
  }
  void S;
}

export function normalizeBoneName(name) {
  const r = normalizeOnce(name);
  if (r) return r;
  // Sketchfab glTF exports add a node index: "Hip_08", "Thigh_L_09", "mixamorig:Hips_01"
  const s = name.replace(/[_.](\d+)$/, '');
  return s !== name ? normalizeOnce(s) : null;
}
function normalizeOnce(name) {
  let n = name.normalize('NFKC');
  n = n.replace(/^.*[:|]/, ''); // namespaces: mixamorig:Hips, Armature|Hips
  n = n.replace(/^mixamorig\d*_?/i, '');
  n = n.replace(/^valve_?biped[._\s]?/i, '');                // Source Filmmaker / Garry's Mod: "ValveBiped.Bip01_L_Thigh"
  n = n.replace(/^bip\d*[_\s]+/i, '');                      // 3ds Max Biped: "Bip001_L_Thigh", "Bip01 Spine1"
  n = n.replace(/[_.\-]?(jnt|joint|jt|bone|bn)$/i, '');   // DeepMotion "l_arm_JNT", "spine_bone"...
  // blender style side suffixes .L / _L / -L
  let side = '';
  const pm = n.match(/^([LlRr])[._\-](.+)$/);               // prefix sides: l_arm, R.Leg
  if (pm) { side = pm[1].toLowerCase(); n = pm[2]; }
  const m = side ? null : n.match(/^(.*?)[._\-\s]([LR])(\.\d+)?$/);
  if (m) { side = m[2] === 'L' ? 'l' : 'r'; n = m[1] + (m[3] || ''); }
  n = n.toLowerCase().replace(/[^a-z0-9぀-ヿ一-鿿]/g, '');
  if (side) {
    const tryA = n + side;
    if (ALIAS[tryA]) return ALIAS[tryA];
    const tryB = (side === 'l' ? 'left' : 'right') + n;
    if (ALIAS[tryB]) return ALIAS[tryB];
  }
  return ALIAS[n] || null;
}

function collectBones(root) {
  const bones = [];
  root.traverse((o) => { if (o.isBone) bones.push(o); });
  // some FBX dance files keep the skeleton as plain Object3D nodes
  if (bones.length === 0) root.traverse((o) => { if (o !== root && !o.isMesh && !o.isCamera && !o.isLight) bones.push(o); });
  return bones;
}

// bones that actually move some of the mesh (skin weights), or null when there is no skinned mesh
function weightedBones(root) {
  const used = new Set();
  let any = false;
  root.traverse((o) => {
    if (!o.isSkinnedMesh || !o.skeleton || !o.geometry.attributes.skinIndex) return;
    any = true;
    const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
    for (let i = 0; i < si.count; i++) for (let k = 0; k < si.itemSize; k++) if (sw.getComponent(i, k) > 0.01) { const b = o.skeleton.bones[si.getComponent(i, k)]; if (b) used.add(b); }
  });
  return any ? used : null;
}
// MMD "grant" (付与) links: a bone that copies part of another bone's turn (the D leg bones follow the plain legs,
// 腰キャンセル undoes 腰, twist bones share the arm twist). [{ bone, parent, ratio }] parents first, or null
export function mmdGrants(root) {
  let out = null;
  root.traverse((o) => {
    if (out || !o.isSkinnedMesh || !o.skeleton) return;
    const g = o.geometry.userData.MMD && o.geometry.userData.MMD.grants;
    if (!g || !g.length) return;
    const B = o.skeleton.bones;
    out = g.filter((x) => x.affectRotation && !x.isLocal && B[x.index] && B[x.parentIndex])
      .map((x) => ({ bone: B[x.index], parent: B[x.parentIndex], ratio: x.ratio }));
  });
  return out && out.length ? out : null;
}
export function mapBones(root) {
  const map = new Map();
  const isD = (b) => /d$/i.test(b.name.normalize('NFKC')) && /[足ひ膝首]/.test(b.name);
  let used;
  // with grant links the D bones follow the plain ones by themselves: drive the plain ones (the dance's own
  // bones), so a mesh skinned partly to each chain moves as one piece (no stretched legs / bent feet)
  const grants = mmdGrants(root);
  const dFollows = !!(grants && grants.some((g) => isD(g.bone) && !isD(g.parent)));
  for (const b of collectBones(root)) {
    const c = normalizeBoneName(b.name);
    if (!c) continue;
    // MMD: models may have "D" leg bones next to the plain ones; drive the set the mesh is attached to
    // (usually the D bones, but some conversions skin the plain bones and leave the D ones empty)
    if (map.has(c) && isD(b) !== isD(map.get(c))) {
      if (used === undefined) used = weightedBones(root);
      const prev = map.get(c);
      const score = (x) => dFollows ? (isD(x) ? 0 : 1) : (used ? (used.has(x) ? 2 : 0) : 0) + (isD(x) ? 1 : 0);
      if (score(b) > score(prev)) map.set(c, b);
      continue;
    }
    // a bone literally called "root" (Unreal / some rigs keep it on the floor) loses to a real pelvis/hips
    const prev = map.get(c);
    // (also Sketchfab's "_rootJoint", 3ds Max "Root"/"Reference" helpers): rotating those swings the whole body around the floor
    const rootLike = (n) => /^_?(root|rootjoint|root_?node|reference|armature)(_\d+)?$/i.test(n.replace(/^.*[:|]/, ''));
    if (!prev || (c === 'hips' && rootLike(prev.name) && !rootLike(b.name))) map.set(c, b);
  }
  // MMD: upper body (上半身) and lower body (下半身) are siblings; the "hips" is the bone holding both
  // (腰 / グルーブ / センター), so moving it carries the whole body
  const bones = collectBones(root);
  const up = bones.find((b) => b.name === '上半身'), low = bones.find((b) => b.name === '下半身');
  if (up && low) {
    const anc = new Set(); for (let o = up.parent; o; o = o.parent) anc.add(o);
    let h = low.parent; while (h && !anc.has(h)) h = h.parent;
    if (h && h.isBone) map.set('hips', h);
    // ...but the pelvis turning is the lower body's: the dance's hips rotation goes there (see bindSource)
    if (h && h !== low) map.set('mmdpelvis', low);
  }
  return map;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

// rotation of `obj` expressed in `root`'s space (rest/current)
function rootSpaceQuat(obj, root, out) {
  out.identity();
  const chain = [];
  for (let o = obj; o && o !== root; o = o.parent) chain.push(o);
  for (let i = chain.length - 1; i >= 0; i--) out.multiply(chain[i].quaternion);
  return out;
}
function rootSpaceMatrix(obj, root, out) {
  out.identity();
  const chain = [];
  for (let o = obj; o && o !== root; o = o.parent) chain.push(o);
  for (let i = chain.length - 1; i >= 0; i--) { chain[i].updateMatrix(); out.multiply(chain[i].matrix); }
  return out;
}

export class Retargeter {
  // target: character root (THREE.Object3D containing bones)
  constructor(target) {
    this.target = target;
    this.tmap = mapBones(target);
    this.tBones = collectBones(target);
    this.rest = new Map(); // bone -> {q, p}
    for (const b of this.tBones) this.rest.set(b, { q: b.quaternion.clone(), p: b.position.clone(), s: b.scale.clone() });
    this.restRootQ = new Map();
    for (const b of this.tBones) this.restRootQ.set(b, rootSpaceQuat(b, target, new THREE.Quaternion()));
    this.restPos = new Map();
    for (const b of this.tBones) this.restPos.set(b, new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(b, target, new THREE.Matrix4())));
    const hips = this.tmap.get('hips');
    this.tHips = hips;
    // rigs with a bone above the hips (GTA "root ground", 3ds Max Bip root...) may skin vertices to it:
    // travel across the floor has to move that bone too, or those vertices stay behind and stretch
    this.tTop = null;
    if (hips) for (let o = hips.parent; o && o !== target && o.isBone; o = o.parent) this.tTop = o;
    this.tHipsRestPos = hips ? new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(hips, target, new THREE.Matrix4())) : null;
    // ordered list of mapped target bones parents-first
    this.order = this.tBones.filter((b) => this.canonOf(b));
    this.inPlace = false;
    this.mirror = false;
    this.grants = mmdGrants(target);
  }

  // run the model's grant links after the dance moved the bones (MMD does this every frame)
  solveGrants(driven) {
    if (!this.grants) return;
    for (const g of this.grants) {
      const b = g.bone;
      if (!driven.has(b)) b.quaternion.copy(this.rest.get(b).q);
      // a negative ratio (腰キャンセル) turns the other way
      if (g.ratio < 0) _q.set(0, 0, 0, 1).slerp(_q2.copy(g.parent.quaternion).invert(), -g.ratio);
      else _q.set(0, 0, 0, 1).slerp(g.parent.quaternion, g.ratio);
      b.quaternion.multiply(_q).normalize();
    }
  }

  // lowest foot point (root space) relative to where it is in the rest pose; 0 = standing on the floor
  footLift() {
    if (!this._feet) {
      this._feet = ['leftfoot', 'rightfoot', 'lefttoebase', 'righttoebase'].map((c) => this.tmap.get(c)).filter(Boolean);
      const saved = this.tBones.map((b) => [b, b.quaternion.clone(), b.position.clone()]);
      this.resetPose();
      this.target.updateMatrixWorld(true);
      this._feetRest = this._feet.map((b) => new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(b, this.target, new THREE.Matrix4())).y);
      for (const [b, q, p] of saved) { b.quaternion.copy(q); b.position.copy(p); }
    }
    if (!this._feet.length) return null;
    this.target.updateMatrixWorld(true);
    let lift = Infinity;
    this._feet.forEach((b, i) => {
      const y = new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(b, this.target, new THREE.Matrix4())).y - this._feetRest[i];
      lift = Math.min(lift, y);
    });
    return lift;
  }

  canonOf(bone) {
    for (const [c, b] of this.tmap) if (b === bone) return c;
    return null;
  }

  get boneCount() { return this.tmap.size; }

  resetPose() {
    for (const b of this.tBones) { const r = this.rest.get(b); b.quaternion.copy(r.q); b.position.copy(r.p); }
  }

  // Build a driver for a source rig (dance). Returns object with apply().
  bindSource(srcRoot) {
    const smap = mapBones(srcRoot);
    const pairs = [];
    // spines differ in length (D-Player: Spine + Spine2, others Spine + Spine1, or Spine1..3):
    // a target spine bone the dance lacks takes the nearest one the dance has, so the chest still bends
    const SPINE_ALT = { spine1: ['spine2', 'spine3'], spine2: ['spine1', 'spine3'], spine3: ['spine2', 'spine1'] };
    const used = new Set([...this.tmap.keys()].filter((c) => smap.has(c)));
    const mmdPelvis = this.tmap.has('mmdpelvis');
    for (const [c, tb] of this.tmap) {
      // MMD: the waist parent only carries the body around; the lower body turns like a pelvis
      if (c === 'hips' && mmdPelvis) continue;
      let sb = smap.get(c === 'mmdpelvis' ? 'hips' : c);
      if (!sb && SPINE_ALT[c]) {
        const alt = SPINE_ALT[c].find((k) => smap.has(k) && !this.tmap.has(k) && !used.has(k));
        if (alt) { sb = smap.get(alt); used.add(alt); }
      }
      if (sb) pairs.push({ c, tb, sb, sRestRootQ: rootSpaceQuat(sb, srcRoot, new THREE.Quaternion()) });
    }
    // links set by hand (Bone links editor): character bone name -> dance bone name ('' = leave this bone alone)
    if (this.links && this.links.size) {
      const sByName = new Map(); srcRoot.traverse((o) => { if (!sByName.has(o.name)) sByName.set(o.name, o); });
      const tByName = new Map(this.tBones.map((b) => [b.name, b]));
      for (const [tn, sn] of this.links) {
        const tb = tByName.get(tn); if (!tb) continue;
        for (let i = pairs.length - 1; i >= 0; i--) if (pairs[i].tb === tb) pairs.splice(i, 1);
        const sb = sn && sByName.get(sn);
        if (sb) pairs.push({ c: this.canonOf(tb) || 'link:' + tn, tb, sb, manual: true, sRestRootQ: rootSpaceQuat(sb, srcRoot, new THREE.Quaternion()) });
      }
    }
    // parents first in target hierarchy
    const depth = (o) => { let d = 0; while (o.parent) { d++; o = o.parent; } return d; };
    pairs.sort((a, b) => depth(a.tb) - depth(b.tb));
    // the dance's skeleton may use another up axis (Unreal / 3ds Max: Z-up) or face another way:
    // build a frame from (hips->head, left->right hip) on both rigs and rotate between them
    const frameOf = (get, pos) => {
      const h = get('hips'), top = get('head') || get('neck') || get('spine2') || get('spine1'), l = get('leftupleg'), r = get('rightupleg');
      if (!h || !top || !l || !r) return null;
      const up = pos(top).sub(pos(h)).normalize();
      const side = pos(l).sub(pos(r));
      const fwd = new THREE.Vector3().crossVectors(side, up).normalize();
      const x = new THREE.Vector3().crossVectors(up, fwd).normalize();
      if (fwd.lengthSq() < 0.5) return null;
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up, fwd));
    };
    const posInS = (o) => new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(o, srcRoot, new THREE.Matrix4()));
    const fs = frameOf((c) => smap.get(c), posInS);
    const ft = frameOf((c) => this.tmap.get(c), (o) => this.restPos.get(o).clone());
    let basis = null;
    if (fs && ft) {
      basis = ft.clone().multiply(fs.clone().invert());          // source root space -> target root space
      if (2 * Math.acos(Math.min(1, Math.abs(basis.w))) < 0.1) basis = null;   // already the same, skip
    }
    const toT = (v) => (basis ? v.applyQuaternion(basis) : v);
    // rest poses can differ (A-pose dance on a T-pose character): for limbs, line up the rest directions
    const CHILD = { leftshoulder: 'leftarm', rightshoulder: 'rightarm', leftarm: 'leftforearm', rightarm: 'rightforearm',
      leftforearm: 'lefthand', rightforearm: 'righthand', leftupleg: 'leftleg', rightupleg: 'rightleg', leftleg: 'leftfoot', rightleg: 'rightfoot' };
    const posIn = (o, root) => new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(o, root, new THREE.Matrix4()));
    for (const p of pairs) {
      p.align = null;
      const cc = CHILD[p.c];
      const sc = cc && smap.get(cc), tc = cc && this.tmap.get(cc);
      if (!sc || !tc) continue;
      const ds = toT(posIn(sc, srcRoot).sub(posIn(p.sb, srcRoot)));
      const dt = this.restPos.get(tc).clone().sub(this.restPos.get(p.tb));
      if (ds.lengthSq() < 1e-12 || dt.lengthSq() < 1e-12) continue;
      const a = new THREE.Quaternion().setFromUnitVectors(dt.normalize(), ds.normalize());
      if (2 * Math.acos(Math.min(1, Math.abs(a.w))) > 0.05) p.align = a;   // only bother above ~3 degrees
    }
    const sHips = smap.get('hips');
    const sHipsRestPos = sHips ? new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(sHips, srcRoot, new THREE.Matrix4())) : null;
    let scale = 1;
    const sHipsUp = sHipsRestPos ? toT(sHipsRestPos.clone()) : null;
    if (sHipsUp && this.tHipsRestPos && Math.abs(sHipsUp.y) > 1e-6) scale = this.tHipsRestPos.y / sHipsUp.y;
    // better: the height of the hip joints (where the legs start). The "hips" bone is not always there: MMD models'
    // hips is the waist parent, below the legs, and moving it by the wrong ratio lifts the dancer off the floor
    {
      const legY = (m, root, own) => {
        const ys = ['leftupleg', 'rightupleg'].map((c) => m.get(c)).filter(Boolean).map((b) => (own ? this.restPos.get(b) : toT(posIn(b, root))));
        return ys.length ? ys.reduce((s, v) => s + v.y, 0) / ys.length : 0;
      };
      const ty = legY(this.tmap, this.target, true), sy = legY(smap, srcRoot, false);
      if (ty > 1e-6 && sy > 1e-6) scale = ty / sy;
    }
    // Same skeleton family (e.g. Mixamo character + Mixamo dance)? Then copy local rotations directly:
    // dance files often store frame 0 instead of the T-pose as their "rest", so the rest-pose method would drift.
    const same = pairs.filter((p) => p.sb.name === p.tb.name).length;
    let direct = this.forceMode ? this.forceMode === 'direct' : pairs.length > 0 && same / pairs.length >= 0.8;
    // ...but only if both skeletons sit the same way up inside their files (an FBX converted from Z-up keeps
    // a rotated armature node above the hips, and copying local rotations would lay the dancer down)
    if (direct && !this.forceMode && sHips && this.tHips && sHips.parent && this.tHips.parent) {
      const qs = rootSpaceQuat(sHips.parent, srcRoot, new THREE.Quaternion());
      const qt = rootSpaceQuat(this.tHips.parent, this.target, new THREE.Quaternion());
      if (2 * Math.acos(Math.min(1, Math.abs(qs.dot(qt)))) > 0.17) direct = false;
    }
    return { srcRoot, smap, pairs, sHips, sHipsRestPos, scale, basis, basisInv: basis ? basis.clone().invert() : null, matched: pairs.length, direct };
  }

  // put the hips at a root-space position (moving the bone above them along for floor travel)
  placeHips(desired, weight) {
    const target = this.target;
    const top = this.tTop, tr = top && this.rest.get(top);
    if (tr) {
      const travel = new THREE.Vector3(desired.x - this.tHipsRestPos.x, 0, desired.z - this.tHipsRestPos.z);
      const pp = top.parent && top.parent !== target ? rootSpaceMatrix(top.parent, target, new THREE.Matrix4()) : null;
      if (pp) travel.applyMatrix3(new THREE.Matrix3().setFromMatrix4(pp).invert());
      const want = tr.p.clone().add(travel);
      if (weight < 1) top.position.lerp(want, weight); else top.position.copy(want);
    }
    const parent = this.tHips.parent;
    const pm = parent && parent !== target ? rootSpaceMatrix(parent, target, new THREE.Matrix4()) : new THREE.Matrix4();
    const local = desired.clone().applyMatrix4(pm.invert());
    if (weight < 1) this.tHips.position.lerp(local, weight); else this.tHips.position.copy(local);
  }

  // Where a prop joint of the dance (a microphone, its stand...) is, in the character's root space: moved, turned and
  // scaled the same way as the hips, so it stays in the dancer's hand. Call after apply(). -> { pos, quat } or null
  propPose(drv, bone, out = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() }) {
    if (!drv.sHips || !drv.lastHips) return null;
    const hp = new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(drv.sHips, drv.srcRoot, _m));
    const pp = new THREE.Vector3().setFromMatrixPosition(rootSpaceMatrix(bone, drv.srcRoot, _m)).sub(hp);
    if (drv.basis && !drv.direct) pp.applyQuaternion(drv.basis);
    pp.multiplyScalar(drv.scale);
    out.pos.copy(drv.lastHips).add(pp);
    rootSpaceQuat(bone, drv.srcRoot, out.quat);
    if (drv.basis && !drv.direct) out.quat.premultiply(drv.basis);
    return out;
  }

  // Apply the source rig's current pose to the target (weight 0..1 blends from the current target pose)
  apply(drv, weight = 1) {
    const target = this.target;
    const cur = new Map(); // target bone -> current root-space quaternion (as we update)
    const getRootQ = (b) => {
      if (cur.has(b)) return cur.get(b);
      const q = new THREE.Quaternion();
      if (b.parent && b.parent !== target) q.copy(getRootQ(b.parent));
      q.multiply(b.quaternion);
      cur.set(b, q);
      return q;
    };
    if (drv.direct) {
      for (const p of drv.pairs) {
        const sq = p.sb.quaternion;
        if (!Number.isFinite(sq.x + sq.y + sq.z + sq.w) || sq.lengthSq() < 1e-8) continue;
        if (weight < 1) p.tb.quaternion.slerp(sq, weight); else p.tb.quaternion.copy(sq);
        p.tb.quaternion.normalize();
      }
      if (drv.sHips && this.tHips) {
        const sp = _v.setFromMatrixPosition(rootSpaceMatrix(drv.sHips, drv.srcRoot, _m)).multiplyScalar(drv.scale);
        if (this.inPlace) { sp.x = this.tHipsRestPos.x; sp.z = this.tHipsRestPos.z; }
        sp.y += drv.yFix || 0;
        this.placeHips(sp.clone(), weight);
        drv.lastHips = sp.clone();
      }
      if (this.grants) this.solveGrants(drv.driven || (drv.driven = new Set(drv.pairs.map((p) => p.tb))));
      return;
    }
    for (const p of drv.pairs) {
      const sq = rootSpaceQuat(p.sb, drv.srcRoot, _q);
      // delta in "rig" space, then onto target rest
      const delta = _q2.copy(sq).multiply(_q.copy(p.sRestRootQ).invert());
      if (drv.basis) delta.premultiply(drv.basis).multiply(drv.basisInv);
      if (p.align) delta.multiply(p.align);
      const desired = delta.multiply(this.restRootQ.get(p.tb)); // root-space rotation for target bone
      const parentQ = p.tb.parent && p.tb.parent !== target ? getRootQ(p.tb.parent).clone() : new THREE.Quaternion();
      const local = parentQ.invert().multiply(desired);
      // a broken source key (zero-length quaternion) must not squash the dancer
      if (!Number.isFinite(local.x + local.y + local.z + local.w) || local.lengthSq() < 1e-8) continue;
      local.normalize();
      if (weight < 1) p.tb.quaternion.slerp(local, weight); else p.tb.quaternion.copy(local);
      cur.delete(p.tb);
      // children cached values are now stale
      for (const k of cur.keys()) { let o = k; while (o && o !== target) { if (o === p.tb) { cur.delete(k); break; } o = o.parent; } }
    }
    // hips translation
    if (drv.sHips && this.tHips && drv.sHipsRestPos) {
      const sm = rootSpaceMatrix(drv.sHips, drv.srcRoot, _m);
      const sp = _v.setFromMatrixPosition(sm).sub(drv.sHipsRestPos);
      if (drv.basis) sp.applyQuaternion(drv.basis);
      sp.multiplyScalar(drv.scale);
      if (this.inPlace) { sp.x = 0; sp.z = 0; }
      const desired = this.tHipsRestPos.clone().add(sp);
      desired.y += drv.yFix || 0;
      this.placeHips(desired, weight);
      drv.lastHips = desired.clone();
    }
    if (this.grants) this.solveGrants(drv.driven || (drv.driven = new Set(drv.pairs.map((p) => p.tb))));
    void _s;
  }
}
