// D-Player Animator: make dances by posing the classic D-Player skeleton on a timeline (like Roblox Studio's
// Animation Editor). The skeleton drives whichever character is loaded, and the result is saved as a classic
// routine (.dsq + .dmp: plays in the original D-Player / iDance AND in D-Player FX) and as a .bvh.
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { makeClassicRig, CLASSIC_BONES, ROOT_REF } from './classic.js';
import { buildDmp, buildDsq, newPoolId } from './classicwrite.js';
import { Retargeter } from './retarget.js';

const FPS = 30;
const HIPS_MM = 1100;
const LABELS = {
  Hips: 'Hips (body)', Spine: 'Lower back', Spine2: 'Chest', Neck: 'Neck', Head: 'Head',
  LeftShoulder: 'L shoulder', LeftArm: 'L upper arm', LeftForeArm: 'L forearm', LeftHand: 'L hand',
  RightShoulder: 'R shoulder', RightArm: 'R upper arm', RightForeArm: 'R forearm', RightHand: 'R hand',
  LeftUpLeg: 'L thigh', LeftLeg: 'L shin', LeftFoot: 'L foot', RightUpLeg: 'R thigh', RightLeg: 'R shin', RightFoot: 'R foot',
};
const CANON_ALT = { Spine2: ['spine2', 'spine1', 'spine3', 'chest'], Spine: ['spine'], LeftShoulder: ['leftshoulder'], RightShoulder: ['rightshoulder'] };
const EASES = { smooth: 'Smooth', linear: 'Linear', constant: 'Constant (hold)', in: 'Ease in', out: 'Ease out', bounce: 'Bounce' };
const ease = (e, u) => {
  switch (e) {
    case 'linear': return u;
    case 'constant': return 0;
    case 'in': return u * u * u;
    case 'out': return 1 - (1 - u) ** 3;
    case 'bounce': { const n = 7.5625, d = 2.75; let x = u;
      if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
      if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375; return n * (x -= 2.625 / d) * x + 0.984375; }
    default: return u * u * (3 - 2 * u);
  }
};
const mirrorName = (n) => n.startsWith('Left') ? 'Right' + n.slice(4) : n.startsWith('Right') ? 'Left' + n.slice(5) : n;

export function startAnimator(A) {
  const { state, camera, scene, controls, canvas, toast, dp } = { ...A, dp: window.dp };
  document.title = 'D-Player Animator — by ChiakiMK';
  const $ = (s, r = document) => r.querySelector(s);

  // ------------------------------------------------------------ the skeleton being animated
  const rig = makeClassicRig();
  const B = {}; rig.traverse((o) => { if (o.isBone) B[o.name] = o; });
  const REST = B.Hips.position.clone();

  // ------------------------------------------------------------ the animation
  let P = blank();
  function blank() { return { dpfx: 'anim', v: 1, name: 'My animation', length: 4, music: null, musicOffset: 0, bpm: 0, tracks: {}, pos: [] }; }
  const keysOf = (bone) => (bone === '@pos' ? P.pos : (P.tracks[bone] = P.tracks[bone] || []));
  const sortKeys = (arr) => arr.sort((a, b) => a.t - b.t);
  let T = 0, playing = false, loop = true, sel = 'RightArm', selKeys = new Set();     // selKeys: "bone|index"
  const snapT = (t) => Math.round(t * FPS) / FPS;

  function sample(arr, t, isPos) {
    if (!arr || !arr.length) return null;
    if (t <= arr[0].t) return isPos ? arr[0].p : arr[0].q;
    const last = arr[arr.length - 1];
    if (t >= last.t) return isPos ? last.p : last.q;
    let i = 0; while (i < arr.length - 1 && arr[i + 1].t <= t) i++;
    const a = arr[i], b = arr[i + 1];
    const u = ease(a.e || 'smooth', (t - a.t) / Math.max(1e-6, b.t - a.t));
    if (isPos) return a.p.map((v, k) => v + (b.p[k] - v) * u);
    const qa = new THREE.Quaternion(...a.q), qb = new THREE.Quaternion(...b.q);
    return qa.slerp(qb, u).toArray();
  }
  function poseAt(t) {
    for (const n of CLASSIC_BONES) {
      const q = sample(P.tracks[n], t, false);
      if (q) B[n].quaternion.fromArray(q); else B[n].quaternion.identity();
    }
    const p = sample(P.pos, t, true);
    B.Hips.position.copy(REST); if (p) B.Hips.position.add(new THREE.Vector3(...p));
    rig.updateMatrixWorld(true);
  }
  function setKey(bone, t, val) {
    const arr = keysOf(bone); t = snapT(t);
    let k = arr.find((x) => Math.abs(x.t - t) < 0.5 / FPS);
    if (!k) { k = { t, e: lastEase }; arr.push(k); sortKeys(arr); }
    if (bone === '@pos') k.p = val; else k.q = val;
    return k;
  }
  let lastEase = 'smooth';

  // ------------------------------------------------------------ undo
  const undo = [], redo = [];
  const snap = () => JSON.stringify({ tracks: P.tracks, pos: P.pos, length: P.length });
  function remember() { undo.push(snap()); if (undo.length > 200) undo.shift(); redo.length = 0; dirty = true; }
  function restore(s) { const o = JSON.parse(s); P.tracks = o.tracks; P.pos = o.pos; P.length = o.length; selKeys.clear(); refresh(); }
  let dirty = false;

  // ------------------------------------------------------------ driving the dancers
  const item = { name: 'Animator', path: 'animator:', live: true, rebind };
  function rebind() {
    if (!state.character) return;
    const drvs = state.character.figs.map((f) => { f.retarget.inPlace = false; const dv = f.retarget.bindSource(rig); dv.yFix = 0; dv.yCurve = null; dv.fingers = null; return dv; });
    const clip = new THREE.AnimationClip('anim', 1e6, []);
    const mixer = new THREE.AnimationMixer(rig), action = mixer.clipAction(clip); action.play();
    state.current = { item, live: true, drv: drvs[0], drvs, mixer, action, src: rig, clip, extras: [], synced: false };
    state.playing = false;
    buildDots();
  }

  // ------------------------------------------------------------ layout
  const left = document.createElement('section'); left.id = 'anLeft';
  const right = document.createElement('section'); right.id = 'anRight';
  const bottom = document.createElement('section'); bottom.id = 'anBottom';
  document.body.append(left, right, bottom);
  $('header .logo').innerHTML = 'D-PLAYER <b>ANIMATOR</b>';
  left.innerHTML = `
    <h3>Project</h3>
    <div class="row"><input id="anName" spellcheck="false" title="Name of this animation"></div>
    <div class="row"><button id="anNew">New</button><button id="anOpen">Open…</button><button id="anSave" title="Save the project (Ctrl+S)">💾 Save</button></div>
    <h3>Character</h3>
    <input id="anCharSearch" placeholder="Search characters…" spellcheck="false">
    <ul id="anChars" class="anlist"></ul>
    <h3>Music</h3>
    <select id="anMusic"><option value="">(no music)</option></select>
    <label class="row small">Starts at <input id="anMusicOff" type="number" step="0.05" value="0" style="width:64px"> s</label>
    <label class="row small">Beat lines <input id="anBpm" type="number" min="0" max="300" step="1" value="0" style="width:56px"> BPM</label>
    <h3>Start from a dance</h3>
    <select id="anDance"><option value="">Pick a dance…</option></select>
    <div class="row small"><label>keys every <select id="anEvery"><option value="0.1">0.1 s</option><option value="0.2" selected>0.2 s</option><option value="0.5">0.5 s</option><option value="1">1 s</option></select></label><button id="anImport">Load</button></div>
    <h3>Save the dance</h3>
    <label class="row small"><input type="checkbox" id="anBvh" checked> also a .bvh (for other programs)</label>
    <button id="anExport" class="primary">⬇ Export dance (D-Player &amp; FX)</button>
    <small class="note">Saved to Sequences as a classic dance: it plays in the original D-Player / iDance and in D-Player FX.</small>`;
  right.innerHTML = `
    <h3 id="anBoneTitle">Bone</h3>
    <div class="row"><button id="anRot" class="on" title="Rotate (R)">⟳ Rotate</button><button id="anMove" title="Move the body (T) — hips only">✥ Move</button><button id="anSpace" title="Turn around the bone's own axes or the world's (L)">Local</button></div>
    <div id="anSliders"></div>
    <div class="row"><button id="anKey" title="Key this bone here (K)">◆ Key bone</button><button id="anKeyAll" title="Key every bone here (Shift+K)">◆ Key pose</button></div>
    <div class="row"><button id="anResetBone" title="Put this bone back straight (Backspace)">Reset bone</button><button id="anDelKey" title="Delete the selected keys (Delete)">Delete key</button></div>
    <h3>Key</h3>
    <label class="row small">Easing <select id="anEase">${Object.entries(EASES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <h3>Pose</h3>
    <div class="row"><button id="anMirrorPose" title="Swap left and right (M)">⇋ Mirror</button><button id="anCopyPose" title="Copy the pose (Ctrl+Shift+C)">Copy</button><button id="anPastePose" title="Paste the pose here (Ctrl+Shift+V)">Paste</button></div>
    <div class="row"><button data-preset="tpose">T-pose</button><button data-preset="stand">Stand</button><button data-preset="cheer">Hands up</button><button data-preset="squat">Squat</button></div>
    <h3>Help</h3>
    <small class="note">Click a dot (or the body) to pick a bone, drag the rings to turn it. Every change keys the bone at the playhead.<br>
    Space play · K key · Del delete · Ctrl+Z / Y undo / redo · Ctrl+C / V copy / paste keys · ← → frame · , . jump keys · M mirror.</small>`;
  bottom.innerHTML = `
    <div class="anTransport">
      <button id="anStart" title="To the start (Home)">⏮</button>
      <button id="anPrevKey" title="Previous key (,)">◆◀</button>
      <button id="anPlay" class="big" title="Play / pause (Space)">▶</button>
      <button id="anNextKey" title="Next key (.)">▶◆</button>
      <button id="anLoop" class="on" title="Loop">🔁</button>
      <span id="anTime">0:00.00</span>
      <label>Length <input id="anLen" type="number" min="0.5" max="600" step="0.5" value="4" style="width:64px"> s</label>
      <label>Zoom <input id="anZoom" type="range" min="20" max="400" value="110"></label>
      <span class="sp"></span>
      <button id="anUndo" title="Undo (Ctrl+Z)">↶</button><button id="anRedo" title="Redo (Ctrl+Y)">↷</button>
    </div>
    <div id="anTl"><canvas id="anTlC"></canvas></div>`;

  // ------------------------------------------------------------ character list
  const charList = $('#anChars');
  function renderChars() {
    const q = $('#anCharSearch').value.trim().toLowerCase();
    charList.innerHTML = '';
    for (const it of state.lib.characters.filter((c) => !q || c.name.toLowerCase().includes(q)).slice(0, 400)) {
      const li = document.createElement('li');
      li.textContent = it.name;
      if (A.typeLabel) { const t = A.typeLabel(it.kind, it); if (t) { const em = document.createElement('em'); em.className = 'type'; em.textContent = t; li.appendChild(em); } }
      li.classList.toggle('on', state.character && state.character.file === it.path);
      li.onclick = async () => { await A.loadCharacter(it); rebind(); renderChars(); };
      charList.appendChild(li);
    }
  }
  $('#anCharSearch').oninput = renderChars;
  for (const m of state.lib.music) $('#anMusic').insertAdjacentHTML('beforeend', `<option value="${encodeURIComponent(m.path)}">${m.name.replace(/</g, '&lt;')}</option>`);
  for (const d of state.lib.dances) $('#anDance').insertAdjacentHTML('beforeend', `<option value="${encodeURIComponent(d.path)}">${d.name.replace(/</g, '&lt;')}</option>`);

  // ------------------------------------------------------------ music
  const audio = new Audio();
  $('#anMusic').onchange = () => { P.music = decodeURIComponent($('#anMusic').value) || null; loadMusic(); dirty = true; };
  $('#anMusicOff').onchange = () => { P.musicOffset = +$('#anMusicOff').value || 0; dirty = true; };
  $('#anBpm').onchange = () => { P.bpm = +$('#anBpm').value || 0; drawTl(); dirty = true; };
  function loadMusic() { if (P.music) { audio.src = A.toURL(P.music); audio.load(); } else audio.removeAttribute('src'); }

  // ------------------------------------------------------------ joints you can click, and the rings
  const dotGeo = new THREE.SphereGeometry(1, 12, 8);
  const dotMat = new THREE.MeshBasicMaterial({ color: 0x8fd3ff, depthTest: false, transparent: true, opacity: 0.85 });
  const dotSel = new THREE.MeshBasicMaterial({ color: 0xff5fa2, depthTest: false });
  const dots = new THREE.Group(); scene.add(dots);
  let targets = {};        // classic bone name -> character bone
  function buildDots() {
    dots.clear(); targets = {};
    const f = state.character && state.character.figs[0];
    if (!f) return;
    const tm = f.retarget.tmap;
    for (const n of CLASSIC_BONES) {
      const tb = tm.get(n.toLowerCase()) || (CANON_ALT[n] || []).map((c) => tm.get(c)).find(Boolean);
      if (!tb) continue;
      targets[n] = tb;
      const m = new THREE.Mesh(dotGeo, dotMat); m.name = n; m.renderOrder = 999; m.userData.bone = n;
      dots.add(m);
    }
    attachHandle();
  }
  const handle = new THREE.Object3D(); scene.add(handle);
  const tc = new TransformControls(camera, canvas);
  tc.setSize(0.8); tc.setMode('rotate'); tc.setSpace('local');
  scene.add(tc.getHelper ? tc.getHelper() : tc);
  let drag = null;
  const wp = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3();
  function attachHandle() {
    const tb = targets[sel];
    if (!tb) { tc.detach(); return; }
    if (tc.getMode() === 'translate' && sel !== 'Hips') tc.setMode('rotate');
    tc.attach(handle);
  }
  function syncHandle() {
    const tb = targets[sel];
    if (!tb || drag) return;
    tb.updateWorldMatrix(true, false);
    tb.matrixWorld.decompose(wp, wq, ws);
    handle.position.copy(wp); handle.quaternion.copy(wq); handle.updateMatrixWorld(true);
  }
  tc.addEventListener('dragging-changed', (e) => {
    controls.enabled = !e.value;
    if (e.value) {
      remember();
      const f = state.character.figs[0];
      const rootQ = f.retarget.target.getWorldQuaternion(new THREE.Quaternion());
      const parentRootQ = B[sel].parent && B[sel].parent.isBone ? B[sel].parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      const hipsY = (f.retarget.tHipsRestPos ? f.retarget.tHipsRestPos.y : 1) * f.retarget.target.getWorldScale(new THREE.Vector3()).y;
      drag = { q0: handle.quaternion.clone(), p0: handle.position.clone(), rootQ, parentRootQ, bq0: B[sel].getWorldQuaternion(new THREE.Quaternion()),
        pos0: (sample(P.pos, T, true) || [0, 0, 0]).slice(), k: Math.max(1e-6, hipsY / HIPS_MM) };
    } else { drag = null; drawTl(); showSliders(); }
  });
  tc.addEventListener('objectChange', () => {
    if (!drag) return;
    if (tc.getMode() === 'rotate') {
      // the turn made in the view, as a turn in the dancer's own space, put on the skeleton's bone
      const D = handle.quaternion.clone().multiply(drag.q0.clone().invert());
      const Dr = drag.rootQ.clone().invert().multiply(D).multiply(drag.rootQ);
      const w = Dr.multiply(drag.bq0);
      const local = drag.parentRootQ.clone().invert().multiply(w).normalize();
      setKey(sel, T, local.toArray());
    } else if (sel === 'Hips') {
      const d = handle.position.clone().sub(drag.p0).applyQuaternion(drag.rootQ.clone().invert()).divideScalar(drag.k);
      setKey('@pos', T, drag.pos0.map((v, i) => v + d.getComponent(i)));
    }
    poseAt(T); showSliders(false);
  });

  // picking: a dot, or the body (nearest dot)
  const ray = new THREE.Raycaster();
  let downAt = null;
  canvas.addEventListener('pointerdown', (e) => { if (e.button === 0) downAt = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointerup', (e) => {
    if (e.button !== 0 || !downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5 || drag || tc.dragging) return;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    // dots first, with a generous radius
    let best = null, bd = Infinity;
    for (const m of dots.children) {
      const d = ray.ray.distanceToPoint(m.position);
      const lim = m.scale.x * 2.2;
      if (d < lim && d < bd) { bd = d; best = m.userData.bone; }
    }
    if (!best && state.character) {
      const hits = ray.intersectObject(state.character.wrapper, true).filter((h) => h.object.isMesh && h.object.visible);
      if (hits.length) {
        const p = hits[0].point;
        for (const m of dots.children) { const d = m.position.distanceTo(p); if (d < bd) { bd = d; best = m.userData.bone; } }
      }
    }
    if (best) selectBone(best);
  });
  function selectBone(n) { sel = n; attachHandle(); showSliders(); drawTl(); }

  // ------------------------------------------------------------ right panel: numbers
  function showSliders(rebuild = true) {
    $('#anBoneTitle').textContent = LABELS[sel] || sel;
    $('#anMove').disabled = sel !== 'Hips';
    const box = $('#anSliders');
    const e = new THREE.Euler().setFromQuaternion(B[sel].quaternion, 'XYZ');
    const vals = [['X', e.x], ['Y', e.y], ['Z', e.z]].map(([k, v]) => [k, Math.round(THREE.MathUtils.radToDeg(v))]);
    const pos = sample(P.pos, T, true) || [0, 0, 0];
    if (rebuild || !box.children.length) {
      box.innerHTML = vals.map(([k]) => `<label class="sl">Turn ${k}<input type="range" min="-180" max="180" step="1" data-ax="${k}"><input type="number" min="-180" max="180" step="1" data-axn="${k}"></label>`).join('') +
        (sel === 'Hips' ? ['X', 'Y', 'Z'].map((k) => `<label class="sl">Move ${k}<input type="range" min="-1500" max="1500" step="5" data-px="${k}"><input type="number" step="5" data-pxn="${k}"></label>`).join('') : '');
      box.querySelectorAll('input').forEach((inp) => {
        inp.onpointerdown = () => remember();
        inp.onfocus = () => remember();
        inp.oninput = () => {
          if (inp.dataset.ax || inp.dataset.axn) {
            const eu = ['X', 'Y', 'Z'].map((k) => THREE.MathUtils.degToRad(+box.querySelector(`[data-ax${inp.dataset.axn ? 'n' : ''}="${k}"]`).value || 0));
            if (inp.dataset.axn) box.querySelector(`[data-ax="${inp.dataset.axn}"]`).value = inp.value; else box.querySelector(`[data-axn="${inp.dataset.ax}"]`).value = inp.value;
            setKey(sel, T, new THREE.Quaternion().setFromEuler(new THREE.Euler(...eu, 'XYZ')).toArray());
          } else {
            const ax = inp.dataset.px || inp.dataset.pxn;
            if (inp.dataset.pxn) box.querySelector(`[data-px="${ax}"]`).value = inp.value; else box.querySelector(`[data-pxn="${ax}"]`).value = inp.value;
            setKey('@pos', T, ['X', 'Y', 'Z'].map((k) => +box.querySelector(`[data-pxn="${k}"]`).value || 0));
          }
          poseAt(T); drawTl();
        };
      });
    }
    for (const [k, v] of vals) { const a = box.querySelector(`[data-ax="${k}"]`), b = box.querySelector(`[data-axn="${k}"]`); if (a && document.activeElement !== a) a.value = v; if (b && document.activeElement !== b) b.value = v; }
    if (sel === 'Hips') ['X', 'Y', 'Z'].forEach((k, i) => { const a = box.querySelector(`[data-px="${k}"]`), b = box.querySelector(`[data-pxn="${k}"]`); if (a && document.activeElement !== a) a.value = Math.round(pos[i]); if (b && document.activeElement !== b) b.value = Math.round(pos[i]); });
    const k = (keysOf(sel) || []).find((x) => Math.abs(x.t - T) < 0.5 / FPS);
    $('#anEase').value = k ? k.e || 'smooth' : lastEase;
  }
  $('#anRot').onclick = () => { tc.setMode('rotate'); $('#anRot').classList.add('on'); $('#anMove').classList.remove('on'); };
  $('#anMove').onclick = () => { if (sel !== 'Hips') return; tc.setMode('translate'); $('#anMove').classList.add('on'); $('#anRot').classList.remove('on'); };
  $('#anSpace').onclick = () => { const w = tc.space === 'local'; tc.setSpace(w ? 'world' : 'local'); $('#anSpace').textContent = w ? 'World' : 'Local'; };
  $('#anKey').onclick = () => { remember(); setKey(sel, T, B[sel].quaternion.toArray()); if (sel === 'Hips') setKey('@pos', T, (sample(P.pos, T, true) || [0, 0, 0]).slice()); drawTl(); };
  $('#anKeyAll').onclick = keyAll;
  function keyAll() { remember(); for (const n of CLASSIC_BONES) setKey(n, T, B[n].quaternion.toArray()); setKey('@pos', T, (sample(P.pos, T, true) || [0, 0, 0]).slice()); drawTl(); }
  $('#anResetBone').onclick = () => { remember(); setKey(sel, T, [0, 0, 0, 1]); if (sel === 'Hips') setKey('@pos', T, [0, 0, 0]); poseAt(T); showSliders(); drawTl(); };
  $('#anDelKey').onclick = deleteKeys;
  $('#anEase').onchange = () => {
    remember(); lastEase = $('#anEase').value;
    const targetsK = selKeys.size ? [...selKeys].map((s) => s.split('|')) : [[sel, null]];
    for (const [bone, idx] of targetsK) {
      const arr = keysOf(bone);
      const k = idx != null ? arr[+idx] : arr.find((x) => Math.abs(x.t - T) < 0.5 / FPS);
      if (k) k.e = lastEase;
    }
    poseAt(T); drawTl();
  };

  // poses
  let poseClip = null;
  $('#anCopyPose').onclick = () => { poseClip = { q: Object.fromEntries(CLASSIC_BONES.map((n) => [n, B[n].quaternion.toArray()])), p: (sample(P.pos, T, true) || [0, 0, 0]).slice() }; toast('Pose copied'); };
  $('#anPastePose').onclick = () => { if (!poseClip) return toast('Copy a pose first'); remember(); for (const n of CLASSIC_BONES) setKey(n, T, poseClip.q[n].slice()); setKey('@pos', T, poseClip.p.slice()); poseAt(T); drawTl(); showSliders(); };
  $('#anMirrorPose').onclick = mirrorPose;
  function mirrorPose() {
    remember();
    const cur = Object.fromEntries(CLASSIC_BONES.map((n) => [n, B[n].quaternion.clone()]));
    for (const n of CLASSIC_BONES) {
      const q = cur[mirrorName(n)];
      setKey(n, T, [q.x, -q.y, -q.z, q.w]);           // reflect across the body's middle (x)
    }
    const p = sample(P.pos, T, true) || [0, 0, 0];
    setKey('@pos', T, [-p[0], p[1], p[2]]);
    poseAt(T); drawTl(); showSliders();
  }
  const Q = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(x), THREE.MathUtils.degToRad(y), THREE.MathUtils.degToRad(z), 'XYZ')).toArray();
  const PRESETS = {
    tpose: {},
    stand: { LeftArm: Q(0, 0, -75), RightArm: Q(0, 0, 75), LeftForeArm: Q(0, -10, 0), RightForeArm: Q(0, 10, 0) },
    cheer: { LeftArm: Q(0, 0, 70), RightArm: Q(0, 0, -70), LeftForeArm: Q(0, 0, 15), RightForeArm: Q(0, 0, -15), Head: Q(-10, 0, 0) },
    squat: { LeftUpLeg: Q(-80, 0, 0), RightUpLeg: Q(-80, 0, 0), LeftLeg: Q(95, 0, 0), RightLeg: Q(95, 0, 0), Spine: Q(20, 0, 0), LeftArm: Q(0, -70, -10), RightArm: Q(0, 70, 10), pos: [0, -380, 0] },
  };
  right.querySelectorAll('[data-preset]').forEach((b) => b.onclick = () => {
    remember();
    const pr = PRESETS[b.dataset.preset];
    for (const n of CLASSIC_BONES) setKey(n, T, (pr[n] || [0, 0, 0, 1]).slice());
    setKey('@pos', T, (pr.pos || [0, 0, 0]).slice());
    poseAt(T); drawTl(); showSliders();
  });

  // ------------------------------------------------------------ timeline
  const tlWrap = $('#anTl'), tl = $('#anTlC'), g = tl.getContext('2d');
  const ROWS = ['@all', '@pos', ...CLASSIC_BONES];
  const RH = 20, LW = 132, RULER = 22;
  let pxs = 110, scrollX = 0;
  const tToX = (t) => LW + (t * pxs) - scrollX;
  const xToT = (x) => Math.max(0, (x - LW + scrollX) / pxs);
  function drawTl() {
    const W = tlWrap.clientWidth, H = RULER + ROWS.length * RH + 4;
    const dpr = window.devicePixelRatio || 1;
    if (tl.width !== W * dpr || tl.height !== H * dpr) { tl.width = W * dpr; tl.height = H * dpr; tl.style.width = W + 'px'; tl.style.height = H + 'px'; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#10131f'; g.fillRect(0, 0, W, H);
    // rows
    ROWS.forEach((r, i) => {
      const y = RULER + i * RH;
      const isSel = r === sel || (r === '@pos' && sel === 'Hips');
      g.fillStyle = isSel ? '#22284a' : i % 2 ? '#141829' : '#121524';
      g.fillRect(0, y, W, RH);
      g.fillStyle = r === '@all' ? '#ffd27a' : isSel ? '#ff8cc0' : '#aab3d6';
      g.font = '12px system-ui, sans-serif'; g.textBaseline = 'middle';
      g.fillText(r === '@all' ? 'All bones' : r === '@pos' ? 'Body position' : LABELS[r], 10, y + RH / 2);
    });
    // length end
    g.fillStyle = 'rgba(0,0,0,.35)'; const xe = tToX(P.length); if (xe < W) g.fillRect(Math.max(LW, xe), RULER, W - Math.max(LW, xe), H);
    // ruler + grid
    g.fillStyle = '#0b0e18'; g.fillRect(LW, 0, W - LW, RULER);
    const stepT = pxs > 160 ? 0.25 : pxs > 60 ? 0.5 : pxs > 25 ? 1 : 2;
    g.font = '11px system-ui, sans-serif'; g.textBaseline = 'alphabetic';
    for (let t = Math.floor(xToT(LW) / stepT) * stepT; tToX(t) < W; t += stepT) {
      const x = tToX(t); if (x < LW) continue;
      const whole = Math.abs(t - Math.round(t)) < 1e-6;
      g.fillStyle = whole ? '#59618a' : '#2c3250'; g.fillRect(x, whole ? 6 : 13, 1, whole ? RULER - 6 : RULER - 13);
      g.fillStyle = 'rgba(80,90,130,.18)'; g.fillRect(x, RULER, 1, H);
      if (whole) { g.fillStyle = '#9aa3c8'; g.fillText(t + 's', x + 3, 12); }
    }
    if (P.bpm > 0) { g.fillStyle = 'rgba(255,200,90,.22)'; for (let t = 0; tToX(t) < W; t += 60 / P.bpm) { const x = tToX(t); if (x >= LW) g.fillRect(x, RULER, 1, H); } }
    // keys
    const allTimes = new Map();
    ROWS.forEach((r, i) => {
      if (r === '@all') return;
      const arr = r === '@pos' ? P.pos : P.tracks[r];
      if (!arr) return;
      const y = RULER + i * RH + RH / 2;
      arr.forEach((k, idx) => {
        const x = tToX(k.t); if (x < LW - 6 || x > W + 6) return;
        allTimes.set(snapT(k.t).toFixed(3), true);
        const on = selKeys.has(r + '|' + idx);
        diamond(x, y, on ? '#ff5fa2' : k.e === 'constant' ? '#7ad1ff' : k.e === 'linear' ? '#b8f07a' : '#ffd27a', on);
      });
    });
    for (const t of allTimes.keys()) diamond(tToX(+t), RULER + RH / 2, '#ffd27a', false, 4);
    // label column edge + playhead
    g.fillStyle = '#2a2f48'; g.fillRect(LW - 1, 0, 1, H);
    const xp = tToX(T);
    if (xp >= LW) { g.fillStyle = '#ff5fa2'; g.fillRect(xp, 0, 2, H); g.beginPath(); g.moveTo(xp - 5, 0); g.lineTo(xp + 7, 0); g.lineTo(xp + 1, 8); g.fill(); }
    $('#anTime').textContent = fmt(T) + ' / ' + fmt(P.length);
  }
  function diamond(x, y, col, ring, r = 5) {
    g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath();
    g.fillStyle = col; g.fill(); if (ring) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke(); }
  }
  const fmt = (t) => Math.floor(t / 60) + ':' + (t % 60).toFixed(2).padStart(5, '0');
  function keyAt(x, y) {
    const i = Math.floor((y - RULER) / RH); const r = ROWS[i];
    if (!r || r === '@all') return null;
    const arr = r === '@pos' ? P.pos : P.tracks[r]; if (!arr) return null;
    let best = null, bd = 7;
    arr.forEach((k, idx) => { const d = Math.abs(tToX(k.t) - x); if (d < bd) { bd = d; best = r + '|' + idx; } });
    return best;
  }
  let tlDrag = null;
  tl.addEventListener('pointerdown', (e) => {
    const r = tl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    try { tl.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    if (e.button === 2) return;
    if (x < LW) {
      const row = ROWS[Math.floor((y - RULER) / RH)];
      if (row && row !== '@all') selectBone(row === '@pos' ? 'Hips' : row);
      return;
    }
    if (y < RULER) { tlDrag = { scrub: true }; setTime(snapT(xToT(x))); return; }
    const row = ROWS[Math.floor((y - RULER) / RH)];
    if (row === '@all') {
      // a key on the "all" row picks every key at that time
      const t = snapT(xToT(x));
      selKeys.clear();
      for (const rr of ROWS.slice(1)) { const arr = rr === '@pos' ? P.pos : P.tracks[rr]; (arr || []).forEach((k, idx) => { if (Math.abs(tToX(k.t) - tToX(t)) < 7) selKeys.add(rr + '|' + idx); }); }
      if (selKeys.size) { tlDrag = { keys: true, x0: x, moved: false }; remember(); undo.pop(); } else setTime(t);
      drawTl(); return;
    }
    const k = keyAt(x, y);
    if (k) {
      if (e.shiftKey || e.ctrlKey) { if (selKeys.has(k)) selKeys.delete(k); else selKeys.add(k); }
      else if (!selKeys.has(k)) { selKeys.clear(); selKeys.add(k); }
      const [bone] = k.split('|'); sel = bone === '@pos' ? 'Hips' : bone; attachHandle(); showSliders();
      tlDrag = { keys: true, x0: x, moved: false, snapshot: snap() };
    } else {
      selKeys.clear(); if (row) selectBone(row === '@pos' ? 'Hips' : row);
      tlDrag = { scrub: true }; setTime(snapT(xToT(x)));
    }
    drawTl();
  });
  tl.addEventListener('pointermove', (e) => {
    if (!tlDrag) return;
    const r = tl.getBoundingClientRect(), x = e.clientX - r.left;
    if (tlDrag.scrub) { setTime(snapT(Math.min(P.length, xToT(x)))); return; }
    const dt = snapT((x - tlDrag.x0) / pxs);
    if (!dt && !tlDrag.moved) return;
    if (!tlDrag.moved) { if (tlDrag.snapshot) { undo.push(tlDrag.snapshot); redo.length = 0; } tlDrag.moved = true; tlDrag.orig = [...selKeys].map((s) => { const [b, i] = s.split('|'); return { b, k: keysOf(b)[+i], t0: keysOf(b)[+i].t }; }); }
    for (const o of tlDrag.orig) o.k.t = Math.max(0, snapT(o.t0 + dt));
    poseAt(T); drawTl();
  });
  tl.addEventListener('pointerup', () => {
    if (tlDrag && tlDrag.moved) {
      // re-sort and keep the same keys selected; two keys on one frame: the moved one wins
      const moved = new Set(tlDrag.orig.map((o) => o.k));
      selKeys.clear();
      for (const b of new Set(tlDrag.orig.map((o) => o.b))) {
        let arr = keysOf(b);
        arr = arr.filter((k) => moved.has(k) || !arr.some((m) => moved.has(m) && m !== k && Math.abs(m.t - k.t) < 0.5 / FPS));
        sortKeys(arr);
        if (b === '@pos') P.pos = arr; else P.tracks[b] = arr;
        arr.forEach((k, i) => { if (moved.has(k)) selKeys.add(b + '|' + i); });
      }
      dirty = true; poseAt(T); drawTl();
    }
    tlDrag = null;
  });
  tl.addEventListener('dblclick', (e) => {
    const r = tl.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const row = ROWS[Math.floor((y - RULER) / RH)];
    if (!row || x < LW || row === '@all') return;
    remember(); setTime(snapT(xToT(x)));
    if (row === '@pos') setKey('@pos', T, (sample(P.pos, T, true) || [0, 0, 0]).slice()); else setKey(row, T, B[row].quaternion.toArray());
    drawTl();
  });
  tl.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation();
    const r = tl.getBoundingClientRect(), k = keyAt(e.clientX - r.left, e.clientY - r.top);
    if (k && !selKeys.has(k)) { selKeys.clear(); selKeys.add(k); drawTl(); }
    if (!selKeys.size) return;
    const m = document.createElement('div'); m.className = 'anMenu';
    m.innerHTML = Object.entries(EASES).map(([kk, v]) => `<button data-e="${kk}">${v}</button>`).join('') + '<hr><button data-del>Delete</button>';
    m.style.left = e.clientX + 'px'; m.style.top = Math.min(window.innerHeight - 260, e.clientY) + 'px';
    document.body.appendChild(m);
    const close = () => { m.remove(); window.removeEventListener('pointerdown', off, true); };
    const off = (ev) => { if (!m.contains(ev.target)) close(); };
    setTimeout(() => window.addEventListener('pointerdown', off, true), 0);
    m.onclick = (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.del != null) deleteKeys();
      else { remember(); for (const s of selKeys) { const [bone, i] = s.split('|'); keysOf(bone)[+i].e = b.dataset.e; } lastEase = b.dataset.e; poseAt(T); drawTl(); }
      close();
    };
  });
  tlWrap.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.altKey) { e.preventDefault(); const r = tl.getBoundingClientRect(), x = e.clientX - r.left, t = xToT(x); pxs = Math.max(20, Math.min(400, pxs * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); scrollX = Math.max(0, LW + t * pxs - x); $('#anZoom').value = pxs; drawTl(); }
    else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); scrollX = Math.max(0, scrollX + (e.deltaX || e.deltaY)); drawTl(); }
  }, { passive: false });
  $('#anZoom').oninput = () => { pxs = +$('#anZoom').value; drawTl(); };
  function deleteKeys() {
    if (!selKeys.size) {
      // nothing picked: the selected bone's key at the playhead
      const arr = keysOf(sel); const i = arr.findIndex((x) => Math.abs(x.t - T) < 0.5 / FPS);
      if (i < 0) return; remember(); arr.splice(i, 1);
    } else {
      remember();
      const by = {};
      for (const s of selKeys) { const [b, i] = s.split('|'); (by[b] = by[b] || []).push(+i); }
      for (const [b, idx] of Object.entries(by)) { const arr = keysOf(b); idx.sort((x, y) => y - x).forEach((i) => arr.splice(i, 1)); }
      selKeys.clear();
    }
    poseAt(T); drawTl(); showSliders();
  }
  let keyClip = null;
  function copyKeys() {
    if (!selKeys.size) return toast('Pick keys on the timeline first (click, Shift+click)');
    const list = [...selKeys].map((s) => { const [b, i] = s.split('|'); return { b, k: JSON.parse(JSON.stringify(keysOf(b)[+i])) }; });
    const t0 = Math.min(...list.map((o) => o.k.t));
    keyClip = list.map((o) => ({ b: o.b, k: { ...o.k, t: o.k.t - t0 } }));
    toast(keyClip.length + ' key' + (keyClip.length > 1 ? 's' : '') + ' copied');
  }
  function pasteKeys() {
    if (!keyClip) return;
    remember();
    for (const o of keyClip) { const k = setKey(o.b, T + o.k.t, o.b === '@pos' ? o.k.p.slice() : o.k.q.slice()); k.e = o.k.e; }
    const end = T + Math.max(...keyClip.map((o) => o.k.t));
    if (end > P.length) { P.length = Math.ceil(end * 2) / 2; $('#anLen').value = P.length; }
    poseAt(T); drawTl();
  }

  // ------------------------------------------------------------ transport
  function setTime(t) { T = Math.max(0, Math.min(P.length, t)); poseAt(T); if (!playing) showSliders(false); drawTl(); if (audio.src && !playing) try { audio.currentTime = Math.max(0, T + P.musicOffset); } catch (e) {} }
  function play(on) {
    playing = on; $('#anPlay').textContent = on ? '❚❚' : '▶';
    if (on) { if (T >= P.length - 1e-3) T = 0; if (audio.src) { try { audio.currentTime = Math.max(0, T + P.musicOffset); } catch (e) {} audio.play().catch(() => {}); } }
    else { audio.pause(); showSliders(false); }
  }
  $('#anPlay').onclick = () => play(!playing);
  $('#anStart').onclick = () => setTime(0);
  $('#anLoop').onclick = () => { loop = !loop; $('#anLoop').classList.toggle('on', loop); };
  const keyTimes = () => [...new Set([...Object.values(P.tracks).flat(), ...P.pos].map((k) => snapT(k.t)))].sort((a, b) => a - b);
  $('#anPrevKey').onclick = () => { const ts = keyTimes().filter((t) => t < T - 1e-4); if (ts.length) setTime(ts[ts.length - 1]); };
  $('#anNextKey').onclick = () => { const ts = keyTimes().filter((t) => t > T + 1e-4); if (ts.length) setTime(ts[0]); };
  $('#anLen').onchange = () => { remember(); P.length = Math.max(0.5, +$('#anLen').value || 4); setTime(Math.min(T, P.length)); };
  $('#anUndo').onclick = () => { if (!undo.length) return; redo.push(snap()); restore(undo.pop()); };
  $('#anRedo').onclick = () => { if (!redo.length) return; undo.push(snap()); restore(redo.pop()); };

  state.onFrame = (dt) => {
    if (playing) {
      if (audio.src && !audio.paused) {
        const at = audio.currentTime - P.musicOffset;
        T = Math.abs(at - T) > 0.2 ? at : T + dt + (at - T) * Math.min(1, dt * 3);
      } else T += dt;
      if (T >= P.length) { if (loop) { T = 0; if (audio.src) try { audio.currentTime = Math.max(0, P.musicOffset); } catch (e) {} } else { T = P.length; play(false); } }
      poseAt(T); drawTl();
    }
    // dots and rings follow the dancer
    const f = state.character && state.character.figs[0];
    if (f) {
      const sc = Math.max(0.012, (f.retarget.tHipsRestPos ? f.retarget.tHipsRestPos.y : 1) * f.retarget.target.getWorldScale(new THREE.Vector3()).y * 0.02);
      for (const m of dots.children) {
        const tb = targets[m.name]; if (!tb) continue;
        tb.updateWorldMatrix(true, false); m.position.setFromMatrixPosition(tb.matrixWorld);
        m.scale.setScalar(sc * (m.name === sel ? 1.5 : 1)); m.material = m.name === sel ? dotSel : dotMat;
      }
    }
    syncHandle();
  };

  // ------------------------------------------------------------ keys
  window.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea, select, .askbox, #prefs')) { if (e.key === 'Escape') e.target.blur(); if (e.key !== 's' || !e.ctrlKey) return; }
    const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
    let used = true;
    if (k === ' ') play(!playing);
    else if (c && k === 'z' && !e.shiftKey) $('#anUndo').click();
    else if (c && (k === 'y' || (k === 'z' && e.shiftKey))) $('#anRedo').click();
    else if (c && e.shiftKey && k === 'c') $('#anCopyPose').click();
    else if (c && e.shiftKey && k === 'v') $('#anPastePose').click();
    else if (c && k === 'c') copyKeys();
    else if (c && k === 'v') pasteKeys();
    else if (c && k === 's') save();
    else if (c && k === 'a') { selKeys.clear(); for (const r of ROWS.slice(1)) ((r === '@pos' ? P.pos : P.tracks[r]) || []).forEach((_, i) => selKeys.add(r + '|' + i)); drawTl(); }
    else if (k === 'delete') deleteKeys();
    else if (k === 'backspace') $('#anResetBone').click();
    else if (k === 'k') (e.shiftKey ? keyAll() : $('#anKey').click());
    else if (k === 'm') mirrorPose();
    else if (k === 'r') $('#anRot').click();
    else if (k === 't') $('#anMove').click();
    else if (k === 'l') $('#anSpace').click();
    else if (k === 'arrowleft') setTime(snapT(T - 1 / FPS));
    else if (k === 'arrowright') setTime(snapT(T + 1 / FPS));
    else if (k === ',') $('#anPrevKey').click();
    else if (k === '.') $('#anNextKey').click();
    else if (k === 'home') setTime(0);
    else if (k === 'end') setTime(P.length);
    else if (k === 'f11' || k === 'escape') used = false;
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  window.addEventListener('contextmenu', (e) => { if (!e.target.closest('#anTl')) { e.stopImmediatePropagation(); } }, true);
  window.addEventListener('resize', () => drawTl());
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ------------------------------------------------------------ projects
  const projDir = () => state.lib.root + '/Animations';
  const safeName = (s) => (s || '').replace(/[\\/:*?"<>|]/g, '').trim() || 'My animation';
  $('#anName').onchange = () => { P.name = $('#anName').value.trim() || 'My animation'; dirty = true; };
  async function save() {
    P.name = safeName($('#anName').value);
    P.character = state.character ? state.character.file : null;
    await dp.writeFile(projDir() + '/' + P.name + '.dpa', new TextEncoder().encode(JSON.stringify(P)));
    dirty = false; toast('Saved Animations/' + P.name + '.dpa');
  }
  $('#anSave').onclick = save;
  $('#anNew').onclick = () => { if (dirty && !confirm('Start a new animation? Changes not saved are lost.')) return; load(blank()); };
  $('#anOpen').onclick = async () => {
    let files = [];
    try { files = (await dp.listDir(projDir())).filter((f) => /\.dpa$/i.test(f)); } catch (e) { /* no folder yet */ }
    if (!files.length) return toast('No saved animations yet (they go to the Animations folder)');
    const m = document.createElement('div'); m.className = 'anMenu anOpen';
    m.innerHTML = '<b>Open an animation</b>' + files.map((f) => `<button data-f="${encodeURIComponent(f)}">${f.replace(/\.dpa$/i, '').replace(/</g, '&lt;')}</button>`).join('') + '<hr><button data-x>Cancel</button>';
    m.style.left = '20px'; m.style.top = '90px';
    document.body.appendChild(m);
    m.onclick = async (ev) => {
      const b = ev.target.closest('button'); if (!b) return; m.remove();
      if (b.dataset.f) {
        if (dirty && !confirm('Open another animation? Changes not saved are lost.')) return;
        const o = JSON.parse(new TextDecoder().decode(await dp.readFile(projDir() + '/' + decodeURIComponent(b.dataset.f))));
        load(o);
        if (o.character && (!state.character || state.character.file !== o.character)) {
          const it = state.lib.characters.find((c) => c.path === o.character); if (it) { await A.loadCharacter(it); rebind(); renderChars(); }
        }
      }
    };
  };
  function load(o) {
    P = Object.assign(blank(), o); P.tracks = P.tracks || {}; P.pos = P.pos || [];
    undo.length = redo.length = 0; selKeys.clear(); dirty = false;
    $('#anName').value = P.name; $('#anLen').value = P.length; $('#anMusicOff').value = P.musicOffset || 0; $('#anBpm').value = P.bpm || 0;
    $('#anMusic').value = P.music ? encodeURIComponent(P.music) : ''; loadMusic();
    setTime(0); showSliders();
  }
  function refresh() { $('#anLen').value = P.length; poseAt(T); drawTl(); showSliders(); }

  // ------------------------------------------------------------ start from an existing dance
  $('#anImport').onclick = async () => {
    const path = decodeURIComponent($('#anDance').value);
    const it = state.lib.dances.find((d) => d.path === path);
    if (!it) return toast('Pick a dance first');
    if (Object.keys(P.tracks).length && !confirm('Replace the keys with "' + it.name + '"?')) return;
    try {
      const d = await A.getDance(it);
      const src = new THREE.Group(); src.add(SkeletonUtils.clone(d.root)); src.updateMatrixWorld(true);
      const tgt = makeClassicRig(); const R = new Retargeter(tgt); const drv = R.bindSource(src);
      const mixer = new THREE.AnimationMixer(src), act = mixer.clipAction(d.clip); act.play();
      const tb = {}; tgt.traverse((o) => { if (o.isBone) tb[o.name] = o; });
      const every = +$('#anEvery').value || 0.2;
      const len = Math.min(600, d.clip.duration);
      remember();
      P.tracks = {}; P.pos = [];
      for (let t = 0; t <= len + 1e-6; t += every) {
        act.time = Math.min(d.clip.duration, t); mixer.update(0); src.updateMatrixWorld(true); R.apply(drv, 1);
        for (const n of CLASSIC_BONES) (P.tracks[n] = P.tracks[n] || []).push({ t: snapT(t), q: tb[n].quaternion.toArray(), e: 'smooth' });
        const hy = R.tHipsRestPos ? R.tHipsRestPos.y : HIPS_MM, k = HIPS_MM / hy;
        P.pos.push({ t: snapT(t), p: [tb.Hips.position.x * k - REST.x, tb.Hips.position.y * k - REST.y, tb.Hips.position.z * k - REST.z], e: 'smooth' });
      }
      P.length = Math.max(0.5, Math.round(len * 2) / 2);
      if (d.sound && !P.music) { const m = state.lib.music.find((x) => x.path === d.sound); if (m) { P.music = m.path; $('#anMusic').value = encodeURIComponent(m.path); loadMusic(); } }
      if (!$('#anName').value || $('#anName').value === 'My animation') { $('#anName').value = it.name + ' (edit)'; P.name = it.name + ' (edit)'; }
      refresh(); setTime(0);
      toast('Loaded ' + it.name + ': ' + Math.round(len * 10) / 10 + ' s, a key every ' + every + ' s');
    } catch (e) { console.error(e); toast('Could not load that dance: ' + e.message, 5000); }
  };

  // ------------------------------------------------------------ export
  $('#anExport').onclick = async () => {
    const name = safeName($('#anName').value);
    const frames = Math.max(2, Math.round(P.length * FPS) + 1);
    const root = [], quats = [];
    const k = ROOT_REF / HIPS_MM;
    for (let f = 0; f < frames; f++) {
      poseAt(f / FPS);
      root.push([B.Hips.position.x * k, B.Hips.position.y * k, B.Hips.position.z * k]);
      quats.push(CLASSIC_BONES.map((n) => { const q = B[n].quaternion; return [q.x, q.y, q.z, q.w]; }));
    }
    const segs = Math.max(1, Math.min(255, Math.ceil(frames / 60)));
    const segMs = frames / segs / FPS * 1000;
    const pid = newPoolId();
    const seq = state.lib.root + '/Sequences';
    // the song goes into Sounds, where the original D-Player looks for it
    let sound = null;
    if (P.music) try { sound = await A.songIntoSounds(P.music, name); } catch (e) { sound = P.music.split(/[\\/]/).pop(); }
    try {
      await dp.writeFile(seq + '/Motion Pool/' + name + '.dmp', buildDmp(pid, [{ segs, root, quats }]));
      await dp.writeFile(seq + '/' + name + '.dsq', buildDsq(pid, segs, Array(segs).fill(segMs), sound));
      if ($('#anBvh').checked) await dp.writeFile(state.lib.root + '/Dances/Animator/' + name + '.bvh', new TextEncoder().encode(toBVH(frames)));
      await save();
      toast('Exported "' + name + '": Sequences/' + name + '.dsq' + ($('#anBvh').checked ? ' and Dances/Animator/' + name + '.bvh' : '') + '. Open it in D-Player FX or the original D-Player.', 7000);
    } catch (e) { console.error(e); toast('Could not export: ' + e.message, 6000); }
    poseAt(T);
  };
  function toBVH(frames) {
    const lines = ['HIERARCHY'];
    const kids = (b) => b.children.filter((c) => c.isBone);
    const walk = (b, depth) => {
      const ind = '\t'.repeat(depth);
      lines.push(ind + (depth ? 'JOINT ' : 'ROOT ') + b.name, ind + '{');
      const o = depth ? b.position : new THREE.Vector3();
      lines.push(ind + '\tOFFSET ' + [o.x, o.y, o.z].map((v) => (v / 10).toFixed(3)).join(' '));
      lines.push(ind + '\tCHANNELS ' + (depth ? '3 Zrotation Xrotation Yrotation' : '6 Xposition Yposition Zposition Zrotation Xrotation Yrotation'));
      const ks = kids(b);
      if (ks.length) ks.forEach((c) => walk(c, depth + 1));
      else {
        const end = b.position.clone().normalize().multiplyScalar(8);
        lines.push(ind + '\tEnd Site', ind + '\t{', ind + '\t\tOFFSET ' + [end.x, end.y, end.z].map((v) => v.toFixed(3)).join(' '), ind + '\t}');
      }
      lines.push(ind + '}');
    };
    walk(B.Hips, 0);
    const order = []; const col = (b) => { order.push(b); kids(b).forEach(col); }; col(B.Hips);
    lines.push('MOTION', 'Frames: ' + frames, 'Frame Time: ' + (1 / FPS).toFixed(6));
    const eu = new THREE.Euler();
    for (let f = 0; f < frames; f++) {
      poseAt(f / FPS);
      const row = [B.Hips.position.x / 10, B.Hips.position.y / 10, B.Hips.position.z / 10];
      for (const b of order) { eu.setFromQuaternion(b.quaternion, 'ZXY'); row.push(...[eu.z, eu.x, eu.y].map((r) => THREE.MathUtils.radToDeg(r))); }
      lines.push(row.map((v) => (+v).toFixed(4)).join(' '));
    }
    return lines.join('\n') + '\n';
  }

  // ------------------------------------------------------------ go
  load(blank());
  // a first example so the timeline is not empty: stand, wave the right arm
  P.tracks = { LeftArm: [{ t: 0, q: PRESETS.stand.LeftArm, e: 'smooth' }], RightArm: [{ t: 0, q: PRESETS.stand.RightArm, e: 'smooth' }], LeftForeArm: [{ t: 0, q: PRESETS.stand.LeftForeArm, e: 'smooth' }], RightForeArm: [{ t: 0, q: PRESETS.stand.RightForeArm, e: 'smooth' }] };
  dirty = false;
  renderChars();
  rebind();
  if (state.autoCam) { const b = document.querySelector('#autocam'); if (b) b.click(); }
  A.pickView && A.pickView('front');
  selectBone('RightArm');
  setTime(0);
  setTimeout(() => toast('Click a dot to pick a bone · drag the rings to pose · every change is keyed at the playhead', 6000), 800);
  window.__anim = { get P() { return P; }, setTime, selectBone, setKey, poseAt, B, rig, rebind, keyAll, mirrorPose, toBVH, exportBtn: () => $('#anExport').click(), get T() { return T; }, drawTl, tc, handle };
}
