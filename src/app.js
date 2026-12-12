import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { FBXLoader } from './FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadDszStage } from './dsz.js';
import { loadBspStage } from './bsp.js';
import { loadDczCharacter } from './dcz.js';
import { parseDmp, parseDsq, parseDcp, cameraTrack, sequenceClip, motionClip, makeClassicRig, CLASSIC_BONES, ROOT_REF } from './classic.js';
import { buildDmp, buildDsq, newPoolId } from './classicwrite.js';
import { Retargeter } from './retarget.js';
import { openImageEditor } from './imgedit.js';
import { loadMMDModel, loadVMD, vmdMorphClip } from './mmd.js';
import { parseFreeMoCapCSV, pointsToBVH, livePose, camPlace, cleanFrames, MP_NAMES } from './mocap.js';
import { trackHandsIn, resetHands, handBoxes, FingerTrack, fingerClip, fingerShapes, meanPose, upFrom, alignCams, fuseViews } from './mocaphands.js';
import { upscaleCanvas, pictureKey, lastBackend } from './upscale.js';
import { listSkins, applySkin } from './skin.js';
import { startAnimator } from './animator.js';

const dp = window.dp;
const $ = (s) => document.querySelector(s);

// ---------------------------------------------------------------- paths
const norm = (p) => p.replace(/\\/g, '/');
// the same program also runs as the Animator (D-Player Animator shortcut: --animator)
const ANIMATOR = typeof dp !== 'undefined' && dp.mode === 'animator';
function toURL(p) {
  p = norm(p);
  const segs = p.split('/').map((s) => encodeURIComponent(s));
  const joined = segs.join('/');
  return 'dp://f' + (joined.startsWith('/') ? '' : '/') + joined;
}
const dirOf = (p) => norm(p).replace(/\/[^/]*$/, '');
const extOf = (p) => (p.match(/\.([^./\\]+)$/) || [, ''])[1].toLowerCase();

// ---------------------------------------------------------------- renderer / scene
const canvas = $('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const defaultBg = new THREE.Color(0x14182a);
scene.background = defaultBg;
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 500);
camera.position.set(0, 1.35, 4.6);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.95, 0);
controls.enableDamping = true;
controls.minDistance = 0.6;
controls.maxDistance = 40;
controls.update();

const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x3a2f2a, 1.4);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(1.6, 6, 2.6);
scene.add(key);
// the dancers' floor shadows come from their own (unlit) light, so the shadow can fall long and to the side like in
// D-Player without changing how the dancers are lit; it follows the dancers around the stage
const shadowLight = new THREE.DirectionalLight(0xffffff, 0);
shadowLight.castShadow = true;
shadowLight.shadow.mapSize.set(2048, 2048);
Object.assign(shadowLight.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 0.5, far: 30 });
shadowLight.shadow.radius = 3;
shadowLight.shadow.bias = -0.0005;
scene.add(shadowLight); scene.add(shadowLight.target);
const SHADOW_DIR = { long: new THREE.Vector3(2.7, 3.6, 1.3), short: new THREE.Vector3(1.6, 6, 2.6) };
const shadowCenter = new THREE.Vector3();
function updateShadowLight() {
  const c = new THREE.Vector3(), v = new THREE.Vector3();
  let n = 0;
  if (state.character) for (const f of state.character.figs) { const h = f.retarget && f.retarget.tmap && f.retarget.tmap.get('hips'); (h || f.wrapper).getWorldPosition(v); c.add(v); n++; }
  if (n) c.divideScalar(n);
  c.y = 0;
  shadowCenter.lerp(c, 0.2);
  const d = SHADOW_DIR[(state.config && state.config.shadowStyle) || 'long'] || SHADOW_DIR.long;
  shadowLight.target.position.copy(shadowCenter);
  shadowLight.position.copy(shadowCenter).add(d);
}
const rim = new THREE.DirectionalLight(0x88aaff, 0.9);
const classicAmbient = new THREE.AmbientLight(0xffffff, 0);
const classicHead = new THREE.DirectionalLight(0xffffff, 0);   // follows the camera, like a headlight
scene.add(classicAmbient, classicHead);
rim.position.set(-3, 3, -4);
scene.add(rim);

// soft blob shadow (always visible, like classic D-Player)
const blob = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, 'rgba(0,0,0,0.8)'); grd.addColorStop(0.55, 'rgba(0,0,0,0.45)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.004; m.renderOrder = 1;
  return m;
})();
scene.add(blob);
// dark dancer shadows on the floor: a shadow-only layer, so they stay strong on any stage and in Classic look
const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.ShadowMaterial({ opacity: 0.85, depthWrite: false }));
shadowCatcher.rotation.x = -Math.PI / 2; shadowCatcher.position.y = 0.006; shadowCatcher.receiveShadow = true; shadowCatcher.renderOrder = 2;
scene.add(shadowCatcher);
// snow show (D-Player's "Snow" button): flakes drifting down around the dancers.
// A stage can bring its own (snowSet.txt next to it: count, size, area, speed, texture, snowFlag = on).
const snow = (() => {
  const MAX = 6000;
  const pos = new Float32Array(MAX * 3), vel = new Float32Array(MAX * 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d');
  const grd = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.4, 'rgba(255,255,255,0.8)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = grd; x.fillRect(0, 0, 32, 32);
  const defTex = new THREE.CanvasTexture(c);
  const mat = new THREE.PointsMaterial({ size: 0.11, map: defTex, transparent: true, depthWrite: false, sizeAttenuation: true });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 3;
  let N = 3200, box = { x0: -7, x1: 7, y0: 0, y1: 8, z0: -7, z1: 7 }, fall = [0.35, 0.85], sway = 0.25, t = 0;
  const seed = (i, top) => {
    pos[i * 3] = box.x0 + Math.random() * (box.x1 - box.x0);
    pos[i * 3 + 1] = top ? box.y1 : box.y0 + Math.random() * (box.y1 - box.y0);
    pos[i * 3 + 2] = box.z0 + Math.random() * (box.z1 - box.z0);
    vel[i * 2] = fall[0] + Math.random() * (fall[1] - fall[0]); vel[i * 2 + 1] = Math.random() * Math.PI * 2;
  };
  pts.userData.configure = (o) => {
    N = Math.min(MAX, o.num || 3200);
    box = o.box || { x0: -7, x1: 7, y0: 0, y1: 8, z0: -7, z1: 7 };
    fall = o.fall || [0.35, 0.85];
    sway = o.sway != null ? o.sway : 0.25;
    mat.size = o.size || 0.11;
    mat.map = o.tex || defTex; mat.needsUpdate = true;
    pts.userData.follow = !o.box;           // a stage's snow stays put; the default follows the dancers
    for (let i = 0; i < N; i++) seed(i, false);
    g.setDrawRange(0, N);
  };
  pts.userData.update = (dt) => {
    if (!pts.visible) return;
    t += dt;
    for (let i = 0; i < N; i++) {
      const k = i * 3;
      pos[k + 1] -= vel[i * 2] * dt;
      pos[k] += Math.sin(t * 0.9 + vel[i * 2 + 1]) * sway * dt;
      pos[k + 2] += Math.cos(t * 0.7 + vel[i * 2 + 1]) * sway * 0.6 * dt;
      if (pos[k + 1] < box.y0) seed(i, true);
    }
    g.attributes.position.needsUpdate = true;
    if (pts.userData.follow) pts.position.set(director.center.x, 0, director.center.z); else pts.position.set(0, 0, 0);
  };
  pts.userData.configure({});
  scene.add(pts);
  return pts;
})();
// read a D-Player snowSet.txt ("key = value" lines, millimetres)
async function stageSnow(dir) {
  try {
    const names = (await dp.listDir(dir)) || [];
    const f = names.find((n) => /^snowset\.txt$/i.test(n));
    if (!f) return null;
    const txt = new TextDecoder('euc-kr').decode(await dp.readFile(dir + '/' + f));
    const v = {};
    for (const line of txt.split(/\r?\n/)) { const m = line.match(/^\s*(\w+)\s*=\s*"?([^";]*)"?/); if (m) v[m[1].toLowerCase()] = m[2].trim(); }
    const n = (k, d) => (isFinite(parseFloat(v[k])) ? parseFloat(v[k]) : d);
    const o = {
      on: /^on|1|true$/i.test(v.snowflag || ''),
      num: n('snownum', 800) * 3,
      size: Math.max(0.03, n('snowsize', 120) / 1000 * 0.8),
      box: { x0: n('snowvolume_minx', -6000) / 1000, x1: n('snowvolume_maxx', 6000) / 1000, y0: Math.max(0, n('snowvolume_miny', 0) / 1000), y1: n('snowvolume_maxy', 8000) / 1000,
        z0: n('snowvolume_minz', -6000) / 1000, z1: n('snowvolume_maxz', 6000) / 1000 },
      fall: [n('snowfall_min', 400) / 1000, n('snowfall_max', 700) / 1000],
      sway: n('snowperturb', 20) / 80,
    };
    const tn = v.snowtexture && names.find((x) => x.toLowerCase() === v.snowtexture.toLowerCase());
    if (tn) {
      const p = dir + '/' + tn;
      o.tex = (/\.tga$/i.test(p) ? new TGALoader() : new THREE.TextureLoader()).load(toURL(p));
      o.tex.colorSpace = THREE.SRGBColorSpace;
    }
    return o;
  } catch (e) { return null; }
}
function applySnow() {
  snow.visible = !!state.config.snow;
  const b = document.querySelector('#snowBtn');
  if (b) b.classList.toggle('on', snow.visible);
}
function applyShadows() {
  const on = state.config.shadows !== false;
  shadowLight.castShadow = on;
  shadowCatcher.visible = on;
  blob.visible = on;
  const b = document.querySelector('#shadowBtn');
  if (b) b.classList.toggle('on', on);
}

// default floor when no stage is loaded
const defaultFloor = (() => {
  const g = new THREE.Group();
  const grid = new THREE.GridHelper(20, 40, 0x5566aa, 0x2a3050);
  grid.material.transparent = true; grid.material.opacity = 0.5;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(10, 64), new THREE.MeshStandardMaterial({ color: 0x1c2138, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  g.add(floor, grid);
  return g;
})();
scene.add(defaultFloor);

const stageHolder = new THREE.Group(); scene.add(stageHolder);
const charHolder = new THREE.Group(); scene.add(charHolder);

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    if (viewFx.composer) { viewFx.composer.setPixelRatio(renderer.getPixelRatio()); viewFx.composer.setSize(w, h); }
  }
}
// ---------------------------------------------------------------- View Effect (right-click > View Effect)
// "glow": bright parts bleed light (lights, signs, snow), like the old iDance look; "soft": dreamy soft focus
const viewFx = { composer: null, kind: 'none' };
async function applyViewEffect() {
  const kind = state.config.viewEffect || 'none';
  if (kind === viewFx.kind && (kind === 'none' || viewFx.composer)) return;
  viewFx.kind = kind;
  if (viewFx.composer) { viewFx.composer.dispose(); viewFx.composer = null; }
  if (kind === 'none') return;
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
    import('three/examples/jsm/postprocessing/EffectComposer.js'), import('three/examples/jsm/postprocessing/RenderPass.js'),
    import('three/examples/jsm/postprocessing/UnrealBloomPass.js'), import('three/examples/jsm/postprocessing/OutputPass.js')]);
  if (viewFx.kind !== kind) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const c = new EffectComposer(renderer);
  c.setPixelRatio(renderer.getPixelRatio()); c.setSize(w, h);
  c.addPass(new RenderPass(scene, camera));
  // strength, radius, threshold (only what is brighter than white, i.e. lights and added-up glow layers, blooms)
  const s = kind === 'soft' ? [0.35, 0.8, 0.8] : kind === 'strong' ? [0.9, 0.45, 0.88] : [0.55, 0.3, 0.95];
  c.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), s[0], s[1], s[2]));
  c.addPass(new OutputPass());
  viewFx.composer = c;
}
// one frame of the view (with the View Effect when one is on)
function renderFrame() {
  if (viewFx.composer) viewFx.composer.render(); else renderer.render(scene, camera);
}

// ---------------------------------------------------------------- loading helpers
function toast(msg, ms = 3200, action = null) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  if (action) {
    const b = document.createElement('button'); b.className = 'tact'; b.textContent = action.label;
    b.onclick = (e) => { e.stopPropagation(); t.classList.remove('show'); action.fn(); };
    t.appendChild(b);
  }
  t.classList.toggle('hasact', !!action);
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function busy(on, msg = 'Loading…') { $('#busy').classList.toggle('show', !!on); $('#busy span').textContent = msg; }

// Build a lookup of every file near the model so textures with odd/absolute paths still resolve.
const IMG_RE = /\.(png|jpe?g|tga|bmp|gif|webp|dds|tif|tiff)$/i;
async function textureIndex(dir) {
  const idx = new Map();      // file name -> path
  const stems = new Map();    // name without extension -> path (texture.png asked, texture.jpg on disk)
  const all = [];
  async function add(d, depth) {
    let list = [];
    try { list = await dp.listDir(d); } catch (e) { return; }
    for (const e of list) {
      const p = d + '/' + e;
      if (IMG_RE.test(e)) {
        const k = e.toLowerCase();
        if (!idx.has(k)) idx.set(k, p);
        const st = k.replace(/\.[^.]+$/, '');
        if (!stems.has(st) || /\.(png|jpe?g)$/i.test(e)) stems.set(st, p);
        all.push(p);
      } else if (depth > 0 && !/\.[a-z0-9]{2,4}$/i.test(e)) await add(p, depth - 1);
    }
  }
  const libRoots = ['Characters3D', 'Dances', 'Stages3D', 'Characters', 'Stages'].map((n) => (state.lib ? state.lib.root + '/' + n : '')).map((p) => norm(p).toLowerCase());
  const isLib = (p) => libRoots.includes(norm(p).toLowerCase()) || (state.lib && norm(p).toLowerCase() === norm(state.lib.root).toLowerCase());
  // a model lying loose in Characters3D only gets the pictures next to it, not other characters' folders
  const own = !isLib(dir);
  await add(dir, own ? 2 : 0);
  // Sketchfab-style downloads: <name>/source/model.fbx + <name>/textures/*.png -> look one folder up too
  const parent = dir.replace(/\/[^/]*$/, '');
  if (own && parent && parent !== dir && !isLib(parent)) await add(parent, 2);
  return { idx, stems, all, own };
}
async function makeManager(file) {
  const mgr = new THREE.LoadingManager();
  const tex = await textureIndex(dirOf(file));
  mgr.texIndex = tex;
  mgr.addHandler(/\.tga$/i, new TGALoader(mgr));
  mgr.setURLModifier((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    let decoded = url;
    try { decoded = decodeURIComponent(url); } catch {}
    const base = norm(decoded).split('/').pop().toLowerCase();
    if (!IMG_RE.test(base)) return url;
    if (tex.idx.has(base)) return toURL(tex.idx.get(base));
    const st = base.replace(/\.[^.]+$/, '');
    if (tex.stems.has(st)) return toURL(tex.stems.get(st));
    return url;
  });
  return mgr;
}
// Models whose materials point at no picture (textures shipped next to the model instead):
// match textures to materials by name, e.g. material "Body" -> "Body_baseColor.png"
function autoTexture(root, tex) {
  if (!tex || !tex.all.length) return;
  const loader = new THREE.TextureLoader();
  const tga = new TGALoader();
  const cache = new Map();
  const load = (p) => {
    if (!cache.has(p)) {
      const t = (/\.tga$/i.test(p) ? tga : loader).load(toURL(p));
      t.colorSpace = THREE.SRGBColorSpace;
      if (!/\.tga$/i.test(p)) t.flipY = true;
      cache.set(p, t);
    }
    return cache.get(p);
  };
  const notColor = /(normal|nrm|_n$|rough|metal|spec|ao$|_ao|occlusion|emiss|height|disp|bump|opacity|alpha|mask|orm|gloss|shad|shadow|_sss|outline)/i;
  const colorish = /(basecolor|base_color|albedo|diffuse|diff|color|col|_d$|_c$)/i;
  const STOP = new Set(['mtl', 'mat', 'material', 'tex', 'texture', 'textures', 't', 'm', 'diff', 'diffuse', 'd', 'basecolor', 'base', 'color', 'col', 'albedo', 'c', 'png', 'jpg', 'map', 'img', 'image']);
  const toks = (s) => s.toLowerCase().replace(/\.[a-z]{3,4}$/, '').replace(/\.\d{3}$/, '').split(/[^a-z0-9]+/)
    .map((t) => t.replace(/\d+$/, (d) => (t.length > d.length ? '' : d))).filter((t) => t && !STOP.has(t));
  const cands = tex.all.filter((p) => !notColor.test(p.split('/').pop().replace(/\.[^.]+$/, '')));
  const ctoks = cands.map((p) => toks(p.split('/').pop()));
  let fixed = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m || m.map) continue;
      const mt = toks(m.name || '').concat(m.name ? [] : toks(o.name || ''));
      let best = null, score = 0;
      if (mt.length) cands.forEach((p, i) => {
        const ft = ctoks[i];
        let s = 0;
        for (const t of mt) if (ft.includes(t)) s += 1 + Math.min(t.length, 8) / 8;
        if (s && ft.every((t) => mt.includes(t))) s += 1;              // nothing extra in the file name
        if (s && colorish.test(p.split('/').pop())) s += 0.25;
        if (s > score) { score = s; best = p; }
      });
      // a model with exactly one colour texture: use it for everything that has none
      if (!best && cands.length === 1 && tex.own) best = cands[0];
      if (best) { m.map = load(best); if (m.color) m.color.set(0xffffff); m.needsUpdate = true; fixed++; }
    }
  });
  if (fixed) console.log('auto-textured', fixed, 'materials');
}

// vertex colours that are (almost) all black are masks / baked data from a game, not colour: they would turn the
// whole model black, so the material ignores them
function fixBlackVertexColors(root) {
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.color) return;
    const c = o.geometry.attributes.color, n = c.count;
    if (!n) return;
    let sum = 0;
    const step = Math.max(1, Math.floor(n / 2000));
    let k = 0, bad = false;
    for (let i = 0; i < n; i += step, k++) {
      const v = Math.max(c.getX(i), c.getY(i), c.getZ(i));
      if (!Number.isFinite(v)) { bad = true; break; }      // broken colours (NaN) in some FBX exports
      sum += v;
    }
    if (bad || sum / k < 0.06) for (const m of [].concat(o.material)) if (m && m.vertexColors) { m.vertexColors = false; m.needsUpdate = true; }
  });
}
async function loadModelFile(file) {
  const r = await loadModelFileRaw(file);
  if (r && r.root) fixBlackVertexColors(r.root);
  return r;
}
async function loadModelFileRaw(file) {
  const ext = extOf(file);
  if (ext === 'dcz') {
    const bytes = new Uint8Array(await dp.readFile(file));
    const missing = state.missingTex || (state.missingTex = []);
    const root = await loadDczCharacter(bytes, { dir: dirOf(file), url: toURL, listDir: (p) => dp.listDir(p), readText, missing });
    return { root, clips: [] };
  }
  const mgr = await makeManager(file);
  const url = toURL(file);
  if (ext === 'fbx') {
    const obj = await new FBXLoader(mgr).loadAsync(url);
    // lights and cameras saved inside model files would light up / take over the scene
    const extras = [];
    obj.traverse((o) => { if (o.isLight || o.isCamera) extras.push(o); });
    extras.forEach((o) => o.parent && o.parent.remove(o));
    fixSkinBinding(obj);
    autoTexture(obj, mgr.texIndex);
    // 3ds Max / Maya: a diffuse map replaces the diffuse colour (often a dark 0.588 grey left in the file)
    obj.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m && m.map && m.color) m.color.set(0xffffff); });
    return { root: obj, clips: obj.animations || [] };
  }
  if (ext === 'glb' || ext === 'gltf' || ext === 'vrm') {
    const g = await new GLTFLoader(mgr).loadAsync(url);
    return { root: g.scene, clips: g.animations || [] };
  }
  if (ext === 'pmx' || ext === 'pmd') {
    const mesh = await loadMMDModel(url, mgr);
    return { root: mesh, clips: [] };
  }
  if (ext === 'vmd') {
    const bytes = new Uint8Array(await dp.readFile(file));
    const r = loadVMD(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), file.split(/[\\/]/).pop().replace(/\.vmd$/i, ''));
    return { root: r.root, clips: [r.clip], vmd: r.vmd };
  }
  if (ext === 'bvh') {
    const r = await new BVHLoader(mgr).loadAsync(url);
    const root = new THREE.Group();
    // a BVH root's position channels are where the hips are (Blender and most tools read them that way); three's
    // loader adds the root OFFSET on top, which lifts dances whose root offset is not zero
    const rb = r.skeleton.bones[0], off = rb.position.clone();
    if (off.lengthSq() > 0) for (const t of r.clip.tracks) {
      if (t.name !== rb.name + '.position') continue;
      for (let i = 0; i < t.values.length; i += 3) { t.values[i] -= off.x; t.values[i + 1] -= off.y; t.values[i + 2] -= off.z; }
    }
    root.add(rb);
    // fingers captured with it (motion capture saves them next to the .bvh)
    try {
      const hf = file.replace(/\.bvh$/i, '.hands');
      if (await dp.exists(hf)) { const fg = decodeHands(new Uint8Array(await dp.readFile(hf))); if (fg) r.clip.userData = { fingers: fg }; }
    } catch (e) {}
    return { root, clips: [r.clip] };
  }
  if (ext === 'obj') {
    const loader = new OBJLoader(mgr);
    // materials from a .mtl next to it, when there is one
    try {
      const mtlPath = file.replace(/\.obj$/i, '.mtl');
      const names = await dp.listDir(dirOf(file));
      const hit = (names || []).find((n) => n.toLowerCase() === mtlPath.split(/[\\/]/).pop().toLowerCase());
      if (hit) { const mats = await new MTLLoader(mgr).setResourcePath(toURL(dirOf(file)) + '/').loadAsync(toURL(dirOf(file) + '/' + hit)); mats.preload(); loader.setMaterials(mats); }
    } catch (e) { /* no materials */ }
    const obj = await loader.loadAsync(url);
    autoTexture(obj, mgr.texIndex);
    return { root: obj, clips: [] };
  }
  if (ext === 'stl') {
    const geo = await new STLLoader(mgr).loadAsync(url);
    geo.computeVertexNormals();
    const root = new THREE.Group();
    root.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: geo.hasColors ? 0xffffff : 0xcfd3dc, vertexColors: !!geo.hasColors, roughness: 0.6 })));
    root.rotation.x = -Math.PI / 2;          // STL files are Z-up
    const g = new THREE.Group(); g.add(root);
    return { root: g, clips: [] };
  }
  if (ext === 'dae') {
    const c = await new ColladaLoader(mgr).loadAsync(url);
    return { root: c.scene, clips: c.scene.animations || [] };
  }
  throw new Error('Unsupported file type: .' + ext);
}

// ---------------------------------------------------------------- state
const state = {
  lib: null,
  character: null, // {file, root, wrapper, retarget, mixer(own clips)}
  dances: new Map(), // file -> {root, clip}
  current: null, // {file, drv, mixer, action}
  blendFrom: null, blendT: 0,
  stage: null, stageFile: null,
  playing: true, speed: 1, mirror: false, autoCam: false, shuffle: false,
  music: new Audio(), musicFile: null, musicList: [],
  danceStart: performance.now(),
  config: {},
};
state.music.volume = 0.8;

// ---------------------------------------------------------------- character
// Some FBX files (Unreal exports: a Z-up "Null" above the mesh and skeleton) come out of the loader with the
// mesh bound in the wrong space, so the body is torn apart even in its rest pose. Try binding with the mesh's
// own placement too and keep whichever version puts the skinned vertices where the plain mesh is.
function fixSkinBinding(root) {
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  root.traverse((m) => {
    if (!m.isSkinnedMesh || !m.skeleton) return;
    const rel = rootInv.clone().multiply(m.matrixWorld);
    const err = () => {
      const pos = m.geometry.attributes.position, v = new THREE.Vector3(), w = new THREE.Vector3();
      m.skeleton.update();
      let e = 0, n = 0;
      const step = Math.max(1, Math.floor(pos.count / 400));
      for (let i = 0; i < pos.count; i += step) {
        m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld);
        w.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        e += v.distanceTo(w); n++;
      }
      return n ? e / n : 0;
    };
    const before = err();
    const oldBind = m.bindMatrix.clone();
    m.bindMatrix.copy(rel);
    m.bindMatrixInverse.copy(rel).invert();
    const after = err();
    if (!(after < before * 0.5)) { m.bindMatrix.copy(oldBind); m.bindMatrixInverse.copy(oldBind).invert(); }
    else console.log('fixed skin binding for', m.name, before.toFixed(3), '->', after.toFixed(3));
  });
}

// An FBX marks a material see-through whenever its texture has an alpha channel, but that alpha is often not
// transparency (Blender ignores it on an Opaque material): Shrek's pants and vest vanished. A real cut-out shows
// as open cards (hair) or small scattered holes (lace); cutting big solid holes out of a closed body is a mistake.
function cutoutWrong(mesh, m, gr) {
  // three reads an alpha map's green channel (and the colour texture's alpha on top)
  const tex = m.alphaMap || m.map, ch = m.alphaMap ? 1 : 3;
  const g = mesh.geometry, uv = g.attributes.uv, pos = g.attributes.position, idx = g.index, img = tex && tex.image;
  if (!uv || !img || !(img.width > 0)) return null;
  const S = 128, c = document.createElement('canvas'); c.width = S; c.height = S;
  const cx = c.getContext('2d', { willReadFrequently: true });
  try { cx.drawImage(img, 0, 0, S, S); } catch (e) { return null; }
  const px = cx.getImageData(0, 0, S, S).data;
  const start = gr ? gr.start : 0, count = gr ? gr.count : (idx ? idx.count : pos.count);
  const vi = (i) => (idx ? idx.getX(i) : i);
  // weld by position so neighbouring triangles are found across UV seams
  const key = new Map(), kid = (v) => { const k = Math.round(pos.getX(v) * 1e4) + ',' + Math.round(pos.getY(v) * 1e4) + ',' + Math.round(pos.getZ(v) * 1e4); let id = key.get(k); if (id == null) { id = key.size; key.set(k, id); } return id; };
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  const tris = [], edges = new Map();
  let tot = 0, cutA = 0;
  for (let i = start; i + 2 < start + count; i += 3) {
    const v = [vi(i), vi(i + 1), vi(i + 2)];
    A.fromBufferAttribute(pos, v[0]); B.fromBufferAttribute(pos, v[1]); C.fromBufferAttribute(pos, v[2]);
    const area = B.sub(A).cross(C.sub(A)).length() / 2;
    let u = 0, w = 0; for (const k of v) { u += uv.getX(k) / 3; w += uv.getY(k) / 3; }
    u -= Math.floor(u); w -= Math.floor(w);
    const x = Math.min(S - 1, Math.floor(u * S)), y = Math.min(S - 1, Math.floor((tex.flipY ? w : 1 - w) * S));
    const cut = px[(y * S + x) * 4 + ch] < 255 * (m.alphaTest || 0.4);
    const ids = v.map(kid);
    tris.push({ cut, ids }); tot += area; if (cut) cutA += area;
    for (let e = 0; e < 3; e++) { const a2 = ids[e], b2 = ids[(e + 1) % 3], ek = a2 < b2 ? a2 + '_' + b2 : b2 + '_' + a2; (edges.get(ek) || edges.set(ek, []).get(ek)).push(tris.length - 1); }
  }
  if (!tot || cutA / tot < 0.08) return false;              // only a little is cut: leave it
  let cutT = 0, solid = 0, closed = 0, ecount = 0;
  tris.forEach((t, ti) => {
    if (!t.cut) return;
    cutT++;
    let allCut = true;
    for (let e = 0; e < 3; e++) {
      const a2 = t.ids[e], b2 = t.ids[(e + 1) % 3], ek = a2 < b2 ? a2 + '_' + b2 : b2 + '_' + a2, sh = edges.get(ek);
      ecount++; if (sh.length > 1) closed++;
      if (!sh.some((o) => o !== ti && tris[o].cut)) allCut = false;
    }
    if (allCut) solid++;
  });
  return solid / cutT > 0.7 && closed / ecount > 0.85;
}
function fixCutouts(root, tries = 0) {
  let waiting = false;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = [].concat(o.material);
    mats.forEach((m, mi) => {
      if (!m || m.userData.cutChecked) return;
      // FBX "transparency = the colour picture": three would read its GREEN channel as opacity (dark colours
      // vanish, e.g. Shrek's pants); the picture's own alpha channel is what is meant
      if (m.alphaMap && m.map) {
        const ai = m.alphaMap.image, ci = m.map.image;
        if (!ai || !ci || !(ai.width > 0) || !(ci.width > 0)) { waiting = true; return; }
        if (ai === ci || (ai.src && ai.src === ci.src) || (m.alphaMap.name && m.alphaMap.name === m.map.name && ai.width === ci.width && ai.height === ci.height)) {
          m.alphaMap = null; m.needsUpdate = true; console.log('alpha map = colour picture, using its alpha:', m.name);
        }
      }
      if (!(m.alphaTest > 0) || !(m.map || m.alphaMap)) { m.userData.cutChecked = true; return; }
      const grs = o.geometry.groups.length ? o.geometry.groups.filter((g) => (g.materialIndex || 0) === mi) : [null];
      let any = null;
      for (const gr of grs) { const r = cutoutWrong(o, m, gr); if (r === null) { waiting = true; return; } any = any || r; }
      m.userData.cutChecked = true;
      if (any) { m.alphaTest = 0; m.needsUpdate = true; console.log('solid material (its texture alpha is not see-through):', m.name); }
    });
  });
  if (waiting && tries < 40) setTimeout(() => fixCutouts(root, tries + 1), 250);   // textures still loading
}

function prepMaterials(root) {
  let skinned = 0;
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false;
      if (o.isSkinnedMesh) skinned++;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
        if ('shininess' in m) m.shininess = Math.min(m.shininess ?? 30, 30);
        if (m.opacity === 0) m.opacity = 1;
        if (m.transparent && m.map) { m.alphaTest = 0.4; m.transparent = false; }
      }
    }
  });
  fixCutouts(root);
  return skinned;
}

// one dancer: wrapper (position/rotation/mirror) > norm (size) > model root
function makeFigure(root, opts = {}) {
  root.updateMatrixWorld(true);
  const wrapper = new THREE.Group();
  const norm = new THREE.Group();
  norm.add(root); wrapper.add(norm);
  if (opts.scale) {
    norm.scale.setScalar(opts.scale);   // classic characters: real size (mm -> m)
  } else {
    const box = new THREE.Box3().setFromObject(root, true);
    const h = box.max.y - box.min.y;
    norm.scale.setScalar(h > 0.0001 ? (state.config.charHeight || 1.7) / h : 1);
    norm.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(norm, true);
    norm.position.set(-(box2.min.x + box2.max.x) / 2, -box2.min.y, -(box2.min.z + box2.max.z) / 2);
  }
  if (opts.pos) wrapper.position.set(...opts.pos);
  if (opts.rotY) wrapper.rotation.y = opts.rotY;
  wrapper.userData.rotY0 = opts.rotY || 0;
  const retarget = new Retargeter(norm);
  retarget.inPlace = !!state.config.inPlace;
  retarget.links = boneLinksFor(root.userData.dpSource);
  return { root, wrapper, norm, retarget, update: root.userData.update };
}
// ---------------------------------------------------------------- Parts: body parts and accessories
// A part = one texture's piece of a character (one material group of a mesh, or a whole mesh). Like the Blender
// add-on: a piece moved by one bone that is not sewn onto the body is an accessory (hat, glasses, ring, bag...).
function partsOf(f) {
  if (f._parts) return f._parts;
  const parts = [];
  let mi = 0;
  f.root.updateMatrixWorld(true);
  f.root.traverse((o) => {
    if (!o.isMesh || o.userData.addedPart) { if (o.isMesh && o.userData.addedPart) parts.push({ key: 'add:' + o.uuid, mesh: o, group: null, name: o.name, kind: o.userData.addedPart.kind || 'acc', added: true }); return; }
    const g = o.geometry, mats = [].concat(o.userData.lookOrig || o.material);
    if (!g.userData.allGroups) g.userData.allGroups = g.groups.map((x) => ({ ...x }));
    const groups = g.userData.allGroups.length > 1 ? g.userData.allGroups : [null];
    groups.forEach((gr, gi) => {
      const mat = mats[gr ? gr.materialIndex : 0] || mats[0];
      const tex = mat && mat.map && (mat.userData.texFile || (mat.map.userData && mat.map.userData.texFile) || mat.map.name || '');
      const name = (mat && mat.name) || (tex ? String(tex).split(/[\\/]/).pop().replace(/\.[^.]+$/, '') : '') || o.name || 'part';
      parts.push({ key: `m${mi}g${gr ? gi : 0}`, mesh: o, group: gr, gi, name, kind: 'body' });
    });
    mi++;
  });
  // which bones move each part, and where its edge vertices are (in the rest pose)
  const own = parts.filter((p) => !p.added);
  const info = own.map((p) => {
    const g = p.mesh.geometry, pos = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    const idx = g.getIndex();
    const from = p.group ? p.group.start : 0, to = p.group ? p.group.start + p.group.count : (idx ? idx.count : pos.count);
    const bones = new Set(), pts = new Set();
    const bm = p.mesh.isSkinnedMesh ? p.mesh.bindMatrix : p.mesh.matrixWorld;
    const v = new THREE.Vector3();
    const size = 0.0005 * (p.mesh.geometry.boundingSphere || (p.mesh.geometry.computeBoundingSphere(), p.mesh.geometry.boundingSphere)).radius || 1e-4;
    for (let k = from; k < to; k++) {
      const vi = idx ? idx.getX(k) : k;
      if (si && sw && p.mesh.isSkinnedMesh) {
        let best = 0, bw = -1;
        for (let c = 0; c < 4; c++) { const w = sw.getComponent(vi, c); if (w > bw) { bw = w; best = si.getComponent(vi, c); } }
        bones.add(best);
      } else bones.add('rigid:' + (p.mesh.parent && p.mesh.parent.uuid));
      v.fromBufferAttribute(pos, vi).applyMatrix4(bm);
      pts.add(Math.round(v.x / size) + ',' + Math.round(v.y / size) + ',' + Math.round(v.z / size));
    }
    return { p, bones, pts, body: false };
  });
  if (info.length) {
    // the body: the part moved by the most bones (the skin) and everything sewn onto it
    const seed = info.reduce((a, b) => (b.bones.size > a.bones.size || (b.bones.size === a.bones.size && b.pts.size > a.pts.size) ? b : a));
    seed.body = true;
    let grew = true;
    while (grew) {
      grew = false;
      for (const it of info) {
        if (it.body) continue;
        for (const o of info) {
          if (!o.body || o === it) continue;
          let n = 0; for (const k of it.pts) { if (o.pts.has(k) && ++n >= 3) break; }
          if (n >= 3) { it.body = grew = true; break; }
        }
      }
    }
    for (const it of info) it.p.kind = it.body ? 'body' : 'acc';
  }
  f._parts = parts;
  return parts;
}
function partHidden(f, p) { return !!(f.hiddenParts && f.hiddenParts.has(p.key)); }
function setPartHidden(f, p, hide) {
  f.hiddenParts = f.hiddenParts || new Set();
  if (hide) f.hiddenParts.add(p.key); else f.hiddenParts.delete(p.key);
  if (p.group) {
    const g = p.mesh.geometry;
    const hiddenG = new Set(partsOf(f).filter((q) => q.mesh === p.mesh && q.group && f.hiddenParts.has(q.key)).map((q) => q.gi));
    g.groups = g.userData.allGroups.filter((_, i) => !hiddenG.has(i)).map((x) => ({ ...x }));
  } else p.mesh.visible = !hide;
}
// bone -> the body bone it belongs to (hair / skirt / accessory bones count as their nearest body bone)
function canonOfBone(f, bone) {
  const inv = f._canon || (f._canon = new Map([...f.retarget.tmap].map(([c, b]) => [b, c])));
  for (let o = bone; o; o = o.parent) if (inv.has(o)) return inv.get(o);
  return 'hips';
}
function mainSkinned(f) {
  let best = null;
  f.root.traverse((o) => { if (o.isSkinnedMesh && !o.userData.addedPart && (!best || o.geometry.getAttribute('position').count > best.geometry.getAttribute('position').count)) best = o; });
  return best;
}
// rest-pose (bind) world position of a bone of a skinned mesh
function bindHead(mesh, bone) {
  const i = mesh.skeleton.bones.indexOf(bone);
  if (i < 0) return null;
  return new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(mesh.skeleton.boneInverses[i]).invert());
}
function bodyHeight(f, mesh) {
  const h = f.retarget.tmap.get('head'), ft = f.retarget.tmap.get('leftfoot') || f.retarget.tmap.get('rightfoot');
  const a = h && bindHead(mesh, h), b = ft && bindHead(mesh, ft);
  return a && b ? Math.abs(a.y - b.y) : 0;
}
// copy a part of one dancer onto another: every vertex keeps its place relative to the body bone that moves it,
// scaled to the new body, and is then moved by the matching bone of the new dancer
function copyPart(fromF, part, toF, recipe = null) {
  const sm = part.mesh, tm = mainSkinned(toF);
  if (!tm) throw new Error('that dancer has no skinned body to put it on');
  const g = sm.geometry, pos = g.getAttribute('position'), nor = g.getAttribute('normal'), uv = g.getAttribute('uv');
  const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight'), idx = g.getIndex();
  const from = part.group ? part.group.start : 0, to = part.group ? part.group.start + part.group.count : (idx ? idx.count : pos.count);
  sm.updateMatrixWorld(true); tm.updateMatrixWorld(true);
  const sSkin = sm.isSkinnedMesh && si && sw;
  const sBind = sSkin ? sm.bindMatrix : sm.matrixWorld;
  const tInv = tm.bindMatrix.clone().invert();
  const sh = bodyHeight(fromF, sSkin ? sm : mainSkinned(fromF) || sm), th = bodyHeight(toF, tm);
  const k = sh > 1e-6 && th > 1e-6 ? th / sh : 1;
  const tBones = tm.skeleton.bones;
  const tIndexOf = (canon) => {
    let b = toF.retarget.tmap.get(canon) || toF.retarget.tmap.get('hips');
    while (b && tBones.indexOf(b) < 0) b = b.parent;
    return Math.max(0, tBones.indexOf(b));
  };
  const sHeadCache = new Map(), tHeadCache = new Map();
  const sHeadOf = (canon) => {
    if (!sHeadCache.has(canon)) {
      const ref = sSkin ? sm : mainSkinned(fromF);
      const b = fromF.retarget.tmap.get(canon);
      sHeadCache.set(canon, (ref && b && bindHead(ref, b)) || new THREE.Vector3());
    }
    return sHeadCache.get(canon);
  };
  const tHeadOf = (canon) => { if (!tHeadCache.has(canon)) tHeadCache.set(canon, bindHead(tm, tBones[tIndexOf(canon)]) || new THREE.Vector3()); return tHeadCache.get(canon); };
  const rigidCanon = !sSkin ? canonOfBone(fromF, sm.parent) : null;
  const map = new Map(), P = [], N = [], U = [], SI = [], SW = [], I = [];
  const nS = new THREE.Matrix3().getNormalMatrix(sBind), nT = new THREE.Matrix3().getNormalMatrix(tInv);
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  for (let kk = from; kk < to; kk++) {
    const vi = idx ? idx.getX(kk) : kk;
    if (!map.has(vi)) {
      map.set(vi, P.length / 3);
      let canon = rigidCanon, ids = [0, 0, 0, 0], ws = [1, 0, 0, 0];
      if (sSkin) {
        let best = 0, bw = -1;
        for (let c = 0; c < 4; c++) {
          const w = sw.getComponent(vi, c), b = sm.skeleton.bones[si.getComponent(vi, c)];
          const cn = canonOfBone(fromF, b);
          ids[c] = tIndexOf(cn); ws[c] = w;
          if (w > bw) { bw = w; best = c; canon = cn; }
        }
      } else ids = [tIndexOf(rigidCanon), 0, 0, 0];
      v.fromBufferAttribute(pos, vi).applyMatrix4(sBind).sub(sHeadOf(canon)).multiplyScalar(k).add(tHeadOf(canon)).applyMatrix4(tInv);
      P.push(v.x, v.y, v.z);
      if (nor) { n.fromBufferAttribute(nor, vi).applyMatrix3(nS).applyMatrix3(nT).normalize(); N.push(n.x, n.y, n.z); }
      if (uv) U.push(uv.getX(vi), uv.getY(vi));
      SI.push(...ids); SW.push(...ws);
    }
    I.push(map.get(vi));
  }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  if (N.length) ng.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); else ng.computeVertexNormals();
  if (U.length) ng.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  ng.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4));
  ng.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4));
  ng.setIndex(I);
  const mats = [].concat(sm.userData.lookOrig || sm.material);
  const mat = (mats[part.group ? part.group.materialIndex : 0] || mats[0]).clone();
  const mesh = new THREE.SkinnedMesh(ng, mat);
  mesh.name = part.name;
  mesh.frustumCulled = false; mesh.castShadow = true;
  mesh.userData.addedPart = recipe || { from: fromF.root.userData.dpSource, key: part.key, kind: part.kind };
  tm.parent.add(mesh);
  mesh.bind(tm.skeleton, tm.bindMatrix);
  mesh.bindMatrixInverse.copy(tm.bindMatrixInverse);      // drawn exactly like the body it is put on
  toF._parts = null;
  return mesh;
}
// an outfit (.dpo, in Characters3D/Outfits): a character with parts hidden and parts taken from other characters
async function loadOutfit(item) {
  const r = JSON.parse(await readText(item.path));
  const base = await loadFigures({ path: r.base, name: item.name });
  const donors = new Map();
  for (let i = 0; i < base.figs.length; i++) {
    const f = base.figs[i], spec = (r.figs || [])[i] || {};
    for (const key of spec.hide || []) { const p = partsOf(f).find((q) => q.key === key); if (p) setPartHidden(f, p, true); }
    for (const add of spec.add || []) {
      try {
        if (!donors.has(add.from)) donors.set(add.from, (await loadFigures({ path: add.from, name: 'part' })).figs);
        const df = donors.get(add.from)[add.fig || 0];
        const p = df && partsOf(df).find((q) => q.key === add.key);
        if (p) copyPart(df, p, f, add);
      } catch (e) { console.warn('outfit part', add, e); }
    }
  }
  return base;
}
async function saveOutfit(entry) {
  const name = await askText('Save as a new character', 'Name of the new character', entry.item.name + ' (outfit)');
  if (!name) return;
  const isOutfit = extOf(entry.item.path) === 'dpo';
  const prev = isOutfit ? JSON.parse(await readText(entry.item.path)) : null;
  const rec = { dpfx: 'outfit', base: prev ? prev.base : entry.item.path, figs: entry.figs.map((f) => {
    const add = [];
    f.root.traverse((o) => { if (o.isMesh && o.userData.addedPart && o.visible) add.push(o.userData.addedPart); });
    return { hide: [...(f.hiddenParts || [])].filter((k) => !k.startsWith('add:')), add };
  }) };
  const file = state.lib.root + '/Characters3D/Outfits/' + name.replace(/[\\/:*?"<>|]/g, '').trim() + '.dpo';
  await dp.writeFile(file, new TextEncoder().encode(JSON.stringify(rec, null, 1)));
  state.lib = await dp.scan(); renderLists();
  toast(`Saved "${name}" in your characters (Characters3D/Outfits). Hidden parts and added parts come with it.`, 6000);
}
// ---- the Parts panel
function openParts(entry) {
  entry = entry || gizmoEntry || state.cast[0];
  if (!entry) { toast('Pick a character first'); return; }
  document.querySelectorAll('#partsPanel').forEach((x) => x.remove());
  const d = document.createElement('div'); d.id = 'partsPanel';
  document.querySelector('main').appendChild(d);
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const render = () => {
    const others = state.cast.filter((e) => e !== entry);
    let html = `<div class="ttl"><b>Parts: ${esc(entry.item.name)}</b><button class="pp-x" title="Close">✕</button></div>`;
    entry.figs.forEach((f, fi) => {
      const parts = partsOf(f);
      if (entry.figs.length > 1) html += `<div class="pp-fig">Dancer ${fi + 1}</div>`;
      for (const [kind, label] of [['body', 'Body parts'], ['acc', 'Accessories']]) {
        const list = parts.filter((p) => p.kind === kind);
        if (!list.length) continue;
        html += `<div class="pp-h">${label}</div>`;
        for (const p of list) {
          const pi = parts.indexOf(p);
          html += `<div class="pp-row"><label><input type="checkbox" data-f="${fi}" data-p="${pi}"${partHidden(f, p) || (p.added && !p.mesh.visible) ? '' : ' checked'}> ${esc(p.name)}${p.added ? ' <i>(added)</i>' : ''}</label>` +
            (p.added ? `<button data-rm="${fi}:${pi}" title="Take it off">✕</button>` :
              others.length ? `<select data-cp="${fi}:${pi}" title="Copy this part onto another dancer"><option value="">Copy to…</option>${others.map((o, oi) => `<option value="${oi}">${esc(o.item.name)}</option>`).join('')}</select>` : '') + '</div>';
        }
      }
    });
    html += `<div class="row"><button class="pp-all">Show all</button><button class="pp-noacc">No accessories</button></div>
      <button class="pp-save wide">💾 Save as new character…</button>
      <small>${others.length ? 'Copy to… puts a part on another dancer on the stage.' : 'Ctrl+click another character to put it on the stage: then you can copy parts between them.'}</small>`;
    d.innerHTML = html;
    d.querySelector('.pp-x').onclick = () => d.remove();
    d.querySelectorAll('input[data-p]').forEach((c) => c.onchange = () => {
      const f = entry.figs[+c.dataset.f], p = partsOf(f)[+c.dataset.p];
      if (p.added) p.mesh.visible = c.checked; else setPartHidden(f, p, !c.checked);
    });
    d.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => {
      const [fi, pi] = b.dataset.rm.split(':').map(Number);
      const f = entry.figs[fi], p = partsOf(f)[pi];
      p.mesh.removeFromParent(); p.mesh.geometry.dispose(); f._parts = null; render();
    });
    d.querySelectorAll('select[data-cp]').forEach((s) => s.onchange = () => {
      if (s.value === '') return;
      const [fi, pi] = s.dataset.cp.split(':').map(Number);
      const target = others[+s.value];
      try {
        const f = entry.figs[fi], p = partsOf(f)[pi];
        const rec = { from: entry.item.path, fig: fi, key: p.key, kind: p.kind };
        if (extOf(entry.item.path) === 'dpo') toast('Tip: copy parts from the original characters, not from a saved outfit', 4000);
        copyPart(f, p, target.figs[0], rec);
        applyLook();
        toast(`${p.name} put on ${target.item.name}`, 2500);
      } catch (e) { toast('Could not copy it: ' + e.message, 4000); }
      s.value = '';
    });
    d.querySelector('.pp-all').onclick = () => { for (const f of entry.figs) for (const p of partsOf(f)) { if (p.added) p.mesh.visible = true; else setPartHidden(f, p, false); } render(); };
    d.querySelector('.pp-noacc').onclick = () => { for (const f of entry.figs) for (const p of partsOf(f)) if (p.kind === 'acc') { if (p.added) p.mesh.visible = false; else setPartHidden(f, p, true); } render(); };
    d.querySelector('.pp-save').onclick = () => saveOutfit(entry);
  };
  render();
}

// ---------------------------------------------------------------- Motion capture: webcam / video (MediaPipe) and FreeMoCap recordings -> .bvh dance
let mpPose = null;
async function loadMediaPipe(complexity) {
  if (!window.Pose) {
    await new Promise((res, rej) => {
      const sc = document.createElement('script'); sc.src = 'mediapipe/pose.js';
      sc.onload = res; sc.onerror = () => rej(new Error('the motion capture files are missing'));
      document.head.appendChild(sc);
    });
  }
  if (!mpPose) {
    mpPose = new window.Pose({ locateFile: (f) => 'mediapipe/' + f });
    await mpPose.initialize();
  }
  mpPose.setOptions({ modelComplexity: complexity, smoothLandmarks: true, enableSegmentation: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
  return mpPose;
}
async function openMocap() {
  document.querySelectorAll('#mocap').forEach((x) => x._close && x._close());
  const d = document.createElement('div'); d.id = 'mocap';
  d.innerHTML = `<div class="mc-box">
    <div class="mc-top"><b>Motion capture</b><span class="mc-tabs"><button data-t="cam" class="on">📷 Webcam</button><button data-t="vid">🎞 Video file</button><button data-t="fmc">FreeMoCap</button></span><button class="mc-x">Close</button></div>
    <div class="mc-body">
      <div class="mc-view"><video playsinline muted></video><canvas></canvas><div class="mc-msg">Pick a source on the right.</div><div class="mc-count"></div></div>
      <div class="mc-side">
        <div class="mc-pane" data-p="cam">
          <label>Camera <select class="mc-dev"></select></label>
          <details class="mc-multi"><summary>More cameras (more accurate)</summary>
            <div class="mc-extra"><small>No other camera found.</small></div>
            <small>Put the other cameras around you (from the side or at an angle), all seeing your whole body, then press Calibrate.</small>
          </details>
          <button class="mc-start wide">Turn on the camera</button>
          <button class="mc-cal wide" disabled title="Stand still with your arms out to the sides for 3 seconds: this measures the camera tilt and lines up the cameras">🧍 Calibrate (T-pose, 3 s)</button>
          <div class="mc-calst"><small>Not calibrated: the camera is taken to be level.</small></div>
          <button class="mc-rec wide" disabled>● Record (3 s countdown)</button>
          <small>Stand back so your whole body, feet included, is in the picture. Plain light and a clear floor help.</small>
        </div>
        <div class="mc-pane" data-p="vid" hidden>
          <button class="mc-openvid wide">Open a video…</button>
          <button class="mc-runvid wide" disabled>Capture the whole video</button>
          <small>One dancer, whole body in the picture. It goes through the video frame by frame (slower than real time, but nothing is missed).</small>
        </div>
        <div class="mc-pane" data-p="fmc" hidden>
          <button class="mc-fmcdir wide">Open a FreeMoCap recording folder…</button>
          <button class="mc-fmccsv wide">Open mediapipe_body_3d_xyz.csv…</button>
          <label>Frames per second <input type="number" class="mc-fps" min="1" max="240" value="30"></label>
          <small>Use the recording folder FreeMoCap made (it has an output_data folder), or the body CSV inside it.</small>
        </div>
        <div class="mc-focus">
          <button class="mc-pick wide" title="Drag a box around the dancer in the picture: only that person is tracked (the box follows them)">🎯 Focus on one person…</button>
          <button class="mc-anyone wide" hidden>Track anyone again</button>
        </div>
        <label class="mc-ck"><input type="checkbox" class="mc-fing" checked> ✋ Track the fingers too (hand close-ups; a little slower)</label>
        <label class="mc-ck"><input type="checkbox" class="mc-travel" checked> Move around the stage like I do (from where I am in the picture)</label>
        <label class="mc-ck"><input type="checkbox" class="mc-live" checked> Live: my dancer copies me while the camera is on</label>
        <hr>
        <label>Quality <select class="mc-cx"><option value="1">Normal</option><option value="0">Fast (lighter computers)</option></select></label>
        <label>Smoothing <input type="range" class="mc-sm" min="0" max="6" value="2"></label>
        <div class="mc-stat">Nothing captured yet.</div>
        <label>Dance name <input type="text" class="mc-name" spellcheck="false" value="My dance"></label>
        <label class="mc-ck"><input type="checkbox" class="mc-classic" checked> Also save it as a classic D-Player dance (.dsq + .dmp in Sequences)</label>
        <label class="mc-row">Song <select class="mc-song"><option value="@video">The video's own sound</option><option value="">No song</option>${state.lib.music.map((m) => `<option value="${encodeURIComponent(m.path)}">${m.name.replace(/</g, '&lt;')}</option>`).join('')}</select></label>
        <button class="mc-save wide" disabled>💾 Save as dance & play</button>
      </div>
    </div></div>`;
  document.body.appendChild(d); syncOverlay();
  const q = (s) => d.querySelector(s);
  const video = q('video'), cv = q('canvas'), ctx2 = cv.getContext('2d'), msg = q('.mc-msg'), stat = q('.mc-stat');
  let stream = null, recording = false, frames = [], times = [], fps = 30, live = false, closed = false, busyRun = false, source = 'cam', vidFile = null;
  // several cameras: each extra one has its own video and body tracker; calibration lines them up with the first
  let extras = [], calib = null, calibBuf = null, fingT = new FingerTrack(0.5), liveFing = null, lastHands = null;
  const upHint = () => (calib && calib.up) || [0, -1, 0];
  const setMsg = (t) => { msg.textContent = t || ''; msg.hidden = !t; };
  const stopCam = () => {
    live = false; if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    for (const x of extras) { try { x.stream.getTracks().forEach((t) => t.stop()); x.video.remove(); } catch (e) {} }
    extras = []; if (q('.mc-cal')) q('.mc-cal').disabled = true;
  };
  d._feed = (fr) => liveFeed(fr);
  d._close = () => { closed = true; stopCam(); stopLive(); try { video.pause(); } catch (e) {} if (video.src) URL.revokeObjectURL(video.src); d.remove(); syncOverlay(); };
  q('.mc-x').onclick = () => d._close();
  d.addEventListener('keydown', (e) => e.stopPropagation());
  d.querySelectorAll('.mc-tabs button').forEach((b) => b.onclick = () => {
    if (busyRun) return;
    d.querySelectorAll('.mc-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    d.querySelectorAll('.mc-pane').forEach((p) => p.hidden = p.dataset.p !== b.dataset.t);
    if (b.dataset.t !== 'cam') stopCam();
  });
  const LINKS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32], [15, 19], [16, 20], [0, 7], [0, 8]];
  const draw = (lm) => {
    cv.width = video.videoWidth || 640; cv.height = video.videoHeight || 480;
    ctx2.clearRect(0, 0, cv.width, cv.height);
    const box = (r, col, dash) => { ctx2.save(); ctx2.strokeStyle = col; ctx2.lineWidth = Math.max(2, cv.width / 300); ctx2.setLineDash(dash); ctx2.strokeRect(r.x, r.y, r.w, r.h); ctx2.restore(); };
    if (roi) box(roi, '#ffd34d', [10, 6]);
    if (dragBox) box({ x: Math.min(dragBox.a.x, dragBox.b.x), y: Math.min(dragBox.a.y, dragBox.b.y), w: Math.abs(dragBox.b.x - dragBox.a.x), h: Math.abs(dragBox.b.y - dragBox.a.y) }, '#ffd34d', []);
    if (!lm) return;
    ctx2.lineWidth = Math.max(2, cv.width / 220); ctx2.strokeStyle = recording ? '#ff4f9a' : '#4fe3ff'; ctx2.fillStyle = '#fff';
    for (const [i, j] of LINKS) { ctx2.beginPath(); ctx2.moveTo(lm[i].x * cv.width, lm[i].y * cv.height); ctx2.lineTo(lm[j].x * cv.width, lm[j].y * cv.height); ctx2.stroke(); }
    for (const p of lm) { ctx2.beginPath(); ctx2.arc(p.x * cv.width, p.y * cv.height, ctx2.lineWidth, 0, 7); ctx2.fill(); }
    if (lastHands) {
      ctx2.save(); ctx2.fillStyle = '#ffd34d';
      for (const k of ['leftImg', 'rightImg']) for (const p of lastHands[k] || []) { ctx2.beginPath(); ctx2.arc(p.x * cv.width, p.y * cv.height, ctx2.lineWidth * 0.6, 0, 7); ctx2.fill(); }
      ctx2.restore();
    }
  };
  // fingers for this picture (close-ups around the wrists) -> frame._hands
  const handsFor = async (img) => {
    lastHands = null;
    if (!q('.mc-fing').checked || !img) return null;
    try { lastHands = await trackHandsIn(video, img, vw(), vh()); } catch (e) { console.warn('hands', e); return null; }
    return { left: lastHands.left, right: lastHands.right };
  };
  const toFrame = (w, img, hands) => {
    const f = {}; if (hands && (hands.left || hands.right)) f._hands = hands; if (w) MP_NAMES.forEach((n, i) => { if (w[i] && (w[i].visibility ?? 1) > 0.2) f[n] = [w[i].x, w[i].y, w[i].z]; });
    if (w && img) { const c = camPlace(w, img, vw(), vh()); if (c) f._cam = c; }
    return f;
  };
  let lastRes = null;
  // ---- live: the dancer on stage copies the tracked person right away
  let liveBuf = [], liveRef = null, liveCur = null, liveBones = null, livePrev = null;
  const liveItem = { name: 'Live motion capture', path: 'live:mocap', live: true };
  const bindLive = (bvh) => {
    const r = new BVHLoader().parse(bvh);
    const rb = r.skeleton.bones[0];
    const src = new THREE.Group(); src.add(rb); src.updateMatrixWorld(true);
    liveBones = new Map(); rb.traverse((o) => { if (o.isBone) liveBones.set(o.name, o); });
    liveItem.rebind = () => {
      const drvs = state.character.figs.map((f) => { const dv = f.retarget.bindSource(src); dv.yFix = 0; dv.yCurve = null; dv.fingers = null; return dv; });
      const clip = new THREE.AnimationClip('live', 1e6, []);
      const mixer = new THREE.AnimationMixer(src), action = mixer.clipAction(clip); action.play();
      state.blendFrom = snapshot(); state.blendT = 0;
      liveCur = state.current = { item: liveItem, live: true, drv: drvs[0], drvs, mixer, action, src, clip, extras: [], synced: false };
      // live fingers: one sample, refreshed every camera frame
      liveFing = { fps: 30, n: 1, v: new Float32Array(44) };
      for (const dv of drvs) dv.fingers = liveFing;
      $('#danceName').textContent = liveItem.name;
    };
    if (state.current && !state.current.live) livePrev = state.current.item;
    liveItem.rebind();
  };
  const liveFeed = (fr) => {
    if (!q('.mc-live').checked || !state.character || closed) return;
    liveBuf.push(fr); if (liveBuf.length > 30) liveBuf.shift();
    if (liveBuf.filter((f) => f.left_hip && f.right_hip && f.left_shoulder).length < 4) return;
    if (!liveRef) liveRef = {};
    let r;
    try { r = livePose(liveBuf, { smooth: 1, up: upHint(), ref: liveRef, travel: q('.mc-travel').checked }); } catch (e) { return; }
    if (liveFing && fr._hands) liveFing.v.set(fingT.push(fr._hands.left, fr._hands.right));
    if (r.bvh) { bindLive(r.bvh); liveRef.rig = true; }
    if (!liveBones) return;
    if (state.current !== liveCur) { if (state.current && !state.current.live) livePrev = state.current.item; liveItem.rebind(); }
    for (const [n, qn] of Object.entries(r.turns)) { const b = liveBones.get(n); if (b) b.quaternion.slerp(qn, 0.6); }
    const hb = liveBones.get('Hips'); if (hb) hb.position.lerp(r.hips, 0.6);
  };
  const stopLive = async (restore = true) => {
    liveBuf = []; liveRef = null;
    if (!liveCur) return;
    const was = state.current === liveCur; liveCur = null; liveBones = null;
    if (!was || !restore) return;
    const prev = livePrev; livePrev = null; state.current = null;
    if (state.character) for (const f of state.character.figs) f.retarget.resetPose();
    if (prev && state.character) { try { await playDance(prev); } catch (e) {} }
  };
  q('.mc-live').onchange = () => { if (!q('.mc-live').checked) stopLive(); };
  d._live = () => liveCur;
  // ---- focus on one person: the tracker only sees a box around them (in video pixels), which follows them
  let roi = null, picking = false, dragBox = null;
  const crop = document.createElement('canvas'), cctx = crop.getContext('2d');
  const vw = () => video.videoWidth || 640, vh = () => video.videoHeight || 480;
  const frameImage = () => {
    if (!roi) return video;
    const sc = Math.min(1, 720 / Math.max(roi.w, roi.h));
    crop.width = Math.max(16, Math.round(roi.w * sc)); crop.height = Math.max(16, Math.round(roi.h * sc));
    cctx.drawImage(video, roi.x, roi.y, roi.w, roi.h, 0, 0, crop.width, crop.height);
    return crop;
  };
  // the tracker's points are for the box: back to the whole picture, and move the box with the dancer
  let lastImg = null;
  const afterResult = () => { lastImg = afterResult0(); return lastImg; };
  const afterResult0 = () => {
    const lm = lastRes && lastRes.poseLandmarks;
    if (!roi || !lm) return lm || null;
    const full = lm.map((p) => ({ ...p, x: (roi.x + p.x * roi.w) / vw(), y: (roi.y + p.y * roi.h) / vh() }));
    const vis = full.filter((p) => (p.visibility ?? 1) > 0.3);
    if (vis.length > 8) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of vis) { x0 = Math.min(x0, p.x * vw()); x1 = Math.max(x1, p.x * vw()); y0 = Math.min(y0, p.y * vh()); y1 = Math.max(y1, p.y * vh()); }
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      let h = Math.max((y1 - y0) * 1.45, (x1 - x0) * 1.45 * 4 / 3, 64), w = h * 3 / 4;
      const nx = cx - w / 2, ny = cy - h / 2;
      const k = 0.35;          // follow smoothly
      roi = { x: roi.x + (nx - roi.x) * k, y: roi.y + (ny - roi.y) * k, w: roi.w + (w - roi.w) * k, h: roi.h + (h - roi.h) * k };
      roi.x = Math.max(-roi.w * 0.25, Math.min(vw() - roi.w * 0.75, roi.x)); roi.y = Math.max(-roi.h * 0.25, Math.min(vh() - roi.h * 0.75, roi.y));
    }
    return full;
  };
  const toVideo = (e) => {
    const r = cv.getBoundingClientRect(), s = Math.min(r.width / vw(), r.height / vh());
    let x = (e.clientX - r.left - (r.width - vw() * s) / 2) / s;
    const y = (e.clientY - r.top - (r.height - vh() * s) / 2) / s;
    if (cv.classList.contains('selfie')) x = vw() - x;
    return { x: Math.max(0, Math.min(vw(), x)), y: Math.max(0, Math.min(vh(), y)) };
  };
  q('.mc-pick').onclick = () => {
    if (!video.videoWidth) { toast('Turn on the camera or open a video first', 3000); return; }
    picking = true; cv.classList.add('picking'); setMsg('Drag a box around the dancer to follow');
  };
  q('.mc-anyone').onclick = () => { roi = null; q('.mc-anyone').hidden = true; q('.mc-pick').textContent = '🎯 Focus on one person…'; if (mpPose && mpPose.reset) mpPose.reset(); draw(null); };
  cv.addEventListener('pointerdown', (e) => { if (!picking) return; const p = toVideo(e); dragBox = { a: p, b: p }; cv.setPointerCapture && cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { if (!picking || !dragBox) return; dragBox.b = toVideo(e); draw(null); });
  cv.addEventListener('pointerup', (e) => {
    if (!picking || !dragBox) return;
    const a = dragBox.a, b = toVideo(e); dragBox = null; picking = false; cv.classList.remove('picking'); setMsg('');
    const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    if (w < 20 || h < 20) { toast('Drag a bigger box around the dancer', 2500); return; }
    // a little room around the box the person drew
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, H = Math.max(h, w * 4 / 3) * 1.2;
    roi = { x: cx - H * 3 / 8, y: cy - H / 2, w: H * 3 / 4, h: H };
    if (mpPose && mpPose.reset) mpPose.reset();
    q('.mc-anyone').hidden = false; q('.mc-pick').textContent = '🎯 Pick another person…';
    draw(null);
  });
  d._roi = () => roi;
  d._setRoi = (r) => { roi = r; q('.mc-anyone').hidden = !r; };
  const pose = async () => { const p = await loadMediaPipe(+q('.mc-cx').value); p.onResults((r) => { lastRes = r; }); return p; };
  const showCount = () => { stat.textContent = frames.length ? `${frames.length} frames captured (${(frames.length / fps).toFixed(1)} s at ${fps} fps).` : 'Nothing captured yet.'; q('.mc-save').disabled = !frames.length; };
  // ---- webcam
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === 'videoinput');
    q('.mc-dev').innerHTML = devs.map((x, i) => `<option value="${x.deviceId}">${(x.label || 'Camera ' + (i + 1)).replace(/</g, '')}</option>`).join('') || '<option value="">(default camera)</option>';
    const extraList = () => {
      const first = q('.mc-dev').value;
      const others = devs.filter((x) => x.deviceId !== first);
      q('.mc-extra').innerHTML = others.length ? others.slice(0, 3).map((x, i) => { const n = (x.label || 'Camera ' + (devs.indexOf(x) + 1)).replace(/[<"]/g, ''); return `<label class="mc-ck"><input type="checkbox" value="${x.deviceId}" data-name="${n}"> ${n}</label>`; }).join('') : '<small>No other camera found. Plug one in and open Motion capture again.</small>';
    };
    extraList(); q('.mc-dev').onchange = () => { extraList(); calib = null; q('.mc-calst').innerHTML = '<small>Not calibrated: the camera is taken to be level.</small>'; };
  } catch (e) { q('.mc-dev').innerHTML = '<option value="">(default camera)</option>'; }
  q('.mc-start').onclick = async () => {
    if (live) { stopCam(); stopLive(); q('.mc-start').textContent = 'Turn on the camera'; q('.mc-rec').disabled = true; setMsg('Camera off.'); return; }
    try {
      setMsg('Starting…');
      const id = q('.mc-dev').value;
      stream = await navigator.mediaDevices.getUserMedia({ video: id ? { deviceId: { exact: id }, width: 1280, height: 720 } : { width: 1280, height: 720 }, audio: false });
      video.srcObject = stream; video.classList.add('selfie'); cv.classList.add('selfie'); await video.play();
      setMsg('Loading the body tracker…');
      const p = await pose();
      // the extra cameras ticked under "More cameras"
      for (const ck of d.querySelectorAll('.mc-extra input:checked')) {
        if (ck.value === id) continue;
        try {
          setMsg('Starting the other cameras…');
          const st = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: ck.value }, width: 960, height: 540 }, audio: false });
          const v = document.createElement('video'); v.playsInline = true; v.muted = true; v.srcObject = st; v.className = 'mc-thumb';
          q('.mc-view').appendChild(v); await v.play();
          const x = { id: ck.value, name: ck.dataset.name, stream: st, video: v, R: (calib && calib.R && calib.R[ck.value]) || null, res: null };
          x.pose = new window.Pose({ locateFile: (f) => 'mediapipe/' + f });
          x.pose.setOptions({ modelComplexity: +q('.mc-cx').value, smoothLandmarks: true, enableSegmentation: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
          x.pose.onResults((r) => { x.res = r; });
          await x.pose.initialize();
          extras.push(x);
        } catch (e) { toast('Camera "' + ck.dataset.name + '" could not start: ' + e.message, 5000); }
      }
      if (q('.mc-fing').checked) { setMsg('Loading the hand tracker…'); resetHands(); }
      setMsg(''); live = true; q('.mc-start').textContent = 'Turn off the camera'; q('.mc-rec').disabled = false; q('.mc-cal').disabled = false;
      if (extras.length && !extras.every((x) => x.R)) toast('Press Calibrate so the cameras can be lined up (until then only the first camera is used).', 6000);
      let t0 = 0;
      const loop = async () => {
        if (!live || closed) return;
        let cur = null;
        if (!picking) {
          const before = lastRes;
          try { await p.send({ image: frameImage() }); } catch (e) { /* a skipped frame */ }
          const img = afterResult();
          const fresh = lastRes && lastRes !== before;
          // the other cameras, turned into the first one's space and averaged in
          const views = [{ world: fresh ? lastRes.poseWorldLandmarks : null }];
          for (const x of extras) {
            x.res = null;
            try { await x.pose.send({ image: x.video }); } catch (e) {}
            views.push({ world: x.res && x.res.poseWorldLandmarks, R: x.R });
          }
          if (calibBuf) { calibBuf.forEach((b, i) => b.push(views[i] && views[i].world)); }
          const world = extras.length && extras.some((x) => x.R) ? fuseViews([views[0], ...views.slice(1).filter((v) => v.R)]) : views[0].world;
          const hands = fresh ? await handsFor(img) : null;
          draw(img);
          if (fresh || world) { cur = toFrame(world, img, hands); liveFeed(cur); }
        }
        if (recording) { const now = performance.now(); if (!t0) t0 = now; frames.push(cur || toFrame(null, null)); times.push((now - t0) / 1000); stat.textContent = `Recording… ${((now - t0) / 1000).toFixed(1)} s`; }
        else t0 = 0;
        requestAnimationFrame(loop);
      };
      loop();
    } catch (e) { setMsg('Could not start the camera: ' + e.message); stopCam(); }
  };
  q('.mc-rec').onclick = async () => {
    if (recording) {
      recording = false; q('.mc-rec').textContent = '● Record (3 s countdown)';
      // even steps of 1/30 s from the uneven camera frames
      const out = [], dur = times[times.length - 1] || 0;
      for (let t = 0, k = 0; t <= dur; t += 1 / 30) { while (k < times.length - 1 && times[k + 1] <= t) k++; out.push(frames[k]); }
      frames = out; fps = 30; source = 'cam'; showCount(); return;
    }
    frames = []; times = [];
    const c = q('.mc-count');
    for (const n of [3, 2, 1]) { c.textContent = n; await new Promise((r) => setTimeout(r, 1000)); }
    c.textContent = '';
    recording = true; q('.mc-rec').textContent = '■ Stop recording';
  };
  // ---- video file
  const pickFile = (accept, dir) => new Promise((res) => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept;
    if (dir) inp.webkitdirectory = true;
    inp.onchange = () => res(inp.files && inp.files.length ? [...inp.files] : null);
    inp.click();
  });
  q('.mc-openvid').onclick = async () => {
    const f = await pickFile('video/*'); if (!f) return;
    stopCam(); video.srcObject = null; video.classList.remove('selfie'); cv.classList.remove('selfie');
    if (video.src) URL.revokeObjectURL(video.src);
    video.src = URL.createObjectURL(f[0]); video.muted = true; vidFile = f[0];
    await new Promise((r) => { video.onloadedmetadata = r; });
    // recorded WebM files often do not say how long they are until the end has been read once
    if (!isFinite(video.duration)) { video.currentTime = 1e9; await new Promise((r) => { video.ondurationchange = r; setTimeout(r, 4000); }); video.currentTime = 0; }
    q('.mc-runvid').disabled = false; q('.mc-name').value = f[0].name.replace(/\.[^.]+$/, '');
    setMsg(''); video.currentTime = 0;
  };
  q('.mc-runvid').onclick = async () => {
    if (busyRun) { busyRun = false; return; }
    busyRun = true; q('.mc-runvid').textContent = '■ Stop';
    try {
      setMsg('Loading the body tracker…');
      const p = await pose(); setMsg('');
      p.reset && p.reset(); resetHands(); fingT = new FingerTrack(0.5);
      frames = []; fps = 30; source = 'vid';
      const step = 1 / fps, dur = isFinite(video.duration) ? video.duration : 600;
      for (let t = 0; t < dur && busyRun && !closed; t += step) {
        video.currentTime = t;
        await new Promise((r) => { const h = () => { video.removeEventListener('seeked', h); r(); }; video.addEventListener('seeked', h); });
        lastRes = null;
        try { await p.send({ image: frameImage() }); } catch (e) {}
        const img = afterResult();
        const hands = lastRes ? await handsFor(img) : null;
        draw(img);
        frames.push(toFrame(lastRes && lastRes.poseWorldLandmarks, img, hands));
        liveFeed(frames[frames.length - 1]);
        stat.textContent = `Capturing… ${t.toFixed(1)} / ${dur.toFixed(1)} s`;
      }
    } catch (e) { toast('Capture failed: ' + e.message, 5000); }
    busyRun = false; q('.mc-runvid').textContent = 'Capture the whole video'; showCount(); d._frames = frames;
    stopLive();
  };
  // ---- FreeMoCap
  const useCsv = async (file, name) => {
    try {
      const r = parseFreeMoCapCSV(await file.text());
      frames = r.frames; fps = r.fps; source = 'fmc'; q('.mc-fps').value = fps;
      q('.mc-name').value = name; setMsg('FreeMoCap recording loaded: ' + file.name); draw(null); showCount();
    } catch (e) { toast(e.message, 5000); }
  };
  q('.mc-fmccsv').onclick = async () => { const f = await pickFile('.csv'); if (f) useCsv(f[0], f[0].name.replace(/_?(mediapipe_)?body_3d_xyz\.csv$/i, '').replace(/\.csv$/i, '') || 'FreeMoCap dance'); };
  q('.mc-fmcdir').onclick = async () => {
    const f = await pickFile('', true); if (!f) return;
    const hit = f.find((x) => /mediapipe_body_3d_xyz\.csv$/i.test(x.name)) || f.find((x) => /body_3d_xyz\.csv$/i.test(x.name));
    if (!hit) { toast('No mediapipe_body_3d_xyz.csv in that folder (it is in the recording\'s output_data folder)', 5000); return; }
    const parts = (hit.webkitRelativePath || hit.name).split('/');
    useCsv(hit, parts.length > 2 ? parts[parts.length - 3] : parts[0]);
  };
  q('.mc-fps').onchange = () => { fps = Math.max(1, +q('.mc-fps').value || 30); showCount(); };
  // ---- save
  // ---- calibration: stand still in a T-pose; measures which way is up for the camera (a tilted camera made the
  // dancer lean) and, with more cameras, how each one is turned against the first
  q('.mc-cal').onclick = async () => {
    if (!live) return;
    const btn = q('.mc-cal'); btn.disabled = true;
    try {
      for (let k = 3; k > 0; k--) { q('.mc-calst').innerHTML = `<b>Get into a T-pose… ${k}</b>`; await new Promise((r) => setTimeout(r, 1000)); }
      q('.mc-calst').innerHTML = '<b>Hold still…</b>';
      calibBuf = [[], ...extras.map(() => [])];
      await new Promise((r) => setTimeout(r, 2000));
      const bufs = calibBuf; calibBuf = null;
      const M = bufs.map(meanPose);
      if (!M[0]) throw new Error('the first camera could not see your whole body');
      const up = upFrom(M[0]);
      const next = { up, R: {} }, notes = [];
      const tilt = Math.round(Math.acos(Math.min(1, -up[1])) * 180 / Math.PI);
      extras.forEach((x, i) => {
        const m = M[i + 1];
        if (!m) { notes.push(`${x.name}: could not see you`); x.R = null; return; }
        const a = alignCams(M[0], m);
        if (!a || a.err > 0.12) { notes.push(`${x.name}: did not line up (${a ? Math.round(a.err * 100) + ' cm off' : 'left and right swapped'}), not used`); x.R = null; return; }
        x.R = next.R[x.id] = a.R; notes.push(`${x.name}: lined up (${Math.round(a.err * 100)} cm)`);
      });
      calib = next;
      q('.mc-calst').innerHTML = `<small>✔ Calibrated. Camera tilt ${tilt}°.${notes.length ? '<br>' + notes.join('<br>') : ''}</small>`;
      liveBuf = []; liveRef = null;
    } catch (e) { calibBuf = null; q('.mc-calst').innerHTML = `<small>Calibration failed: ${e.message}. Stand so every camera sees you from head to feet and try again.</small>`; }
    btn.disabled = false;
  };
  q('.mc-save').onclick = async () => {
    if (!frames.length) return;
    const good = frames.filter((f) => f.left_hip && f.right_hip && f.left_shoulder).length;
    if (good < 5) { toast('No body was found in the capture', 4000); return; }
    try {
      // MediaPipe (webcam / video): Y points down the picture
      // a video keeps its first frames (even before the dancer is found) so the dance stays in time with the song
      const bvh = pointsToBVH(frames, fps, { smooth: +q('.mc-sm').value, up: source === 'fmc' ? null : upHint(), travel: q('.mc-travel').checked, keepStart: source === 'vid' });
      const name = (q('.mc-name').value || 'My dance').replace(/[\\/:*?"<>|]/g, '').trim() || 'My dance';
      const file = state.lib.root + '/Dances/Mocap/' + name + '.bvh';
      await dp.writeFile(file, new TextEncoder().encode(bvh));
      // the fingers go next to it (<name>.hands); D-Player FX reads them with the .bvh, the original gets them in the .dmp
      const fg = source === 'fmc' ? null : fingerClip(frames, fps, source === 'vid', cleanFrames.lastStart || 0);
      const handsFile = file.replace(/\.bvh$/i, '.hands');
      if (fg) await dp.writeFile(handsFile, encodeHands(fg));
      else if (await dp.exists(handsFile)) await dp.writeFile(handsFile, encodeHands({ fps: 30, n: 0, v: [] }));   // no fingers this time
      // the song: the video's own sound (made into an .mp3) or one from the Music folder.
      // D-Player FX finds it next to the dance; the original D-Player in Sounds (the .dsq names it)
      let soundName = null;
      const pick = q('.mc-song').value;
      try {
        if (pick === '@video' && source === 'vid' && vidFile) {
          setMsg('Saving the video\'s sound…');
          const mp3 = await audioToMp3(await vidFile.arrayBuffer());
          if (mp3) {
            await dp.writeFile(state.lib.root + '/Dances/Mocap/' + name + '.mp3', mp3);
            soundName = asciiName(name) + '.mp3';
            await dp.writeFile(state.lib.root + '/Sounds/' + soundName, mp3);
          }
          setMsg('');
        } else if (pick && pick !== '@video') {
          const src = decodeURIComponent(pick);
          soundName = await songIntoSounds(src, name);
          const ext = src.match(/\.[^.\\/]+$/); if (ext) await dp.copyInto(src, state.lib.root + '/Dances/Mocap/' + name + ext[0]).catch(() => {});
        }
      } catch (e) { console.warn('song', e); toast('The song could not be saved: ' + e.message, 5000); }
      // a dance saved again under the same name: forget the old copy
      for (const k of [...state.dances.keys()]) if (k.replace(/\\/g, '/').toLowerCase() === file.replace(/\\/g, '/').toLowerCase()) state.dances.delete(k);
      state.lib = await dp.scan(); renderLists();
      const it = state.lib.dances.find((x) => x.path.replace(/\\/g, '/').toLowerCase() === file.replace(/\\/g, '/').toLowerCase());
      let extra = '';
      if (q('.mc-classic').checked && it) {
        try { await exportClassicDance(it, name, soundName); extra = ` and as a classic D-Player dance (Sequences/${name}.dsq${soundName ? ', song Sounds/' + soundName : ''})`; state.lib = await dp.scan(); renderLists(); }
        catch (e) { extra = ' (the classic D-Player copy failed: ' + e.message + ')'; }
      }
      if (it && state.character) {
        await stopLive(false); q('.mc-live').checked = false;     // the new dance plays now (tick Live again to copy you)
        await playDance(state.lib.dances.find((x) => x.path === it.path) || it);
      }
      toast(`Saved "${name}" in Dances/Mocap${extra}.`, 6000);
    } catch (e) { toast('Could not make the dance: ' + e.message, 6000); }
  };
}

// ---------------------------------------------------------------- songs for classic routines
// the original D-Player (2002) reads plain file names: no emoji, accents or Korean in the song's name
// finger data next to a mocap .bvh: "DPXH" u16 fps u32 n, then n x 44 int16 (left 22, right 22, centidegrees)
function encodeHands(fg) {
  const b = new ArrayBuffer(10 + fg.n * 88), v = new DataView(b);
  [68, 80, 88, 72].forEach((c, i) => v.setUint8(i, c)); v.setUint16(4, fg.fps, true); v.setUint32(6, fg.n, true);
  for (let i = 0; i < fg.n * 44; i++) v.setInt16(10 + i * 2, Math.max(-32768, Math.min(32767, Math.round(fg.v[i]))), true);
  return new Uint8Array(b);
}
function decodeHands(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 10 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'DPXH') return null;
  const fps = v.getUint16(4, true), n = v.getUint32(6, true);
  if (!n || u8.length < 10 + n * 88) return null;
  const out = new Float32Array(n * 44); for (let i = 0; i < out.length; i++) out[i] = v.getInt16(10 + i * 2, true);
  return { fps, n, v: out };
}
function asciiName(s) {
  const t = (s || '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim();
  return t.slice(0, 60) || 'song' + Date.now().toString(36);
}
// copy a song into Sounds (unless it is there already) and give the name a routine should use
async function songIntoSounds(src, danceName) {
  const base = src.replace(/\\/g, '/').split('/').pop();
  const sounds = state.lib.root.replace(/[\\/]+$/, '') + '/Sounds';
  if (src.replace(/\\/g, '/').toLowerCase().startsWith(sounds.replace(/\\/g, '/').toLowerCase() + '/') && base === asciiName(base)) return base;
  const ext = (base.match(/\.[^.]+$/) || ['.mp3'])[0].toLowerCase();
  const name = asciiName(base.replace(/\.[^.]+$/, '')) === base.replace(/\.[^.]+$/, '') ? base : asciiName(danceName) + ext;
  await dp.copyInto(src, sounds + '/' + name);
  return name;
}
// a video's (or song's) sound as an .mp3 (128 kbps)
async function audioToMp3(buf) {
  const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, 44100, 44100);
  let ab;
  try { ab = await ctx.decodeAudioData(buf); } catch (e) { return null; }
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const ch = Math.min(2, ab.numberOfChannels), rate = ab.sampleRate;
  const enc = new Mp3Encoder(ch, rate, 128);
  const L = ab.getChannelData(0), R = ch > 1 ? ab.getChannelData(1) : L;
  const toI16 = (f, a, b) => { const o = new Int16Array(b - a); for (let i = a; i < b; i++) { const s = Math.max(-1, Math.min(1, f[i])); o[i - a] = s < 0 ? s * 32768 : s * 32767; } return o; };
  const parts = [];
  for (let i = 0; i < L.length; i += 1152 * 64) {
    const e = Math.min(L.length, i + 1152 * 64);
    const out = ch > 1 ? enc.encodeBuffer(toI16(L, i, e), toI16(R, i, e)) : enc.encodeBuffer(toI16(L, i, e));
    if (out.length) parts.push(out);
    if ((i / (1152 * 64)) % 20 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  const end = enc.flush(); if (end.length) parts.push(end);
  const n = parts.reduce((s, p) => s + p.length, 0), outB = new Uint8Array(n);
  let o = 0; for (const p of parts) { outB.set(p, o); o += p.length; }
  return outB;
}

// ---------------------------------------------------------------- any dance -> classic D-Player routine (.dsq + .dmp)
// The dance is put on D-Player's own 19-bone rig and sampled at 30 fps, like the Blender add-on's classic export.
async function exportClassicDance(item, name, soundName = undefined) {
  const d = await getDance(item);
  // the song goes into Sounds (where the original D-Player looks) and the routine names it
  if (soundName === undefined) soundName = d.sound ? await songIntoSounds(d.sound, name).catch(() => null) : null;
  const src = new THREE.Group();
  src.add(SkeletonUtils.clone(d.root));
  src.updateMatrixWorld(true);
  const rig = makeClassicRig();
  const R = new Retargeter(rig);
  const drv = R.bindSource(src);
  const mixer = new THREE.AnimationMixer(src);
  const action = mixer.clipAction(d.clip); action.play();
  const byName = new Map(); rig.traverse((o) => { if (o.isBone) byName.set(o.name, o); });
  const hips = byName.get('Hips'), hipsRestY = hips.position.y || 1100;
  const frames = Math.max(2, Math.round(d.clip.duration * 30) + 1);
  const root = [], quats = [];
  for (let f = 0; f < frames; f++) {
    action.time = Math.min(d.clip.duration, f / 30);
    mixer.update(0);
    src.updateMatrixWorld(true);
    R.apply(drv, 1);
    const k = ROOT_REF / hipsRestY;
    root.push([hips.position.x * k, hips.position.y * k, hips.position.z * k]);
    quats.push(CLASSIC_BONES.map((n) => { const q = byName.get(n).quaternion; return [q.x, q.y, q.z, q.w]; }));
  }
  const segs = Math.max(1, Math.min(255, Math.ceil(frames / 60)));      // one routine slot per 2 seconds
  const segMs = frames / segs / 30 * 1000;
  const pid = newPoolId();
  const safe = name.replace(/[\\/:*?"<>|]/g, '').trim() || 'My dance';
  const seq = state.lib.root + '/Sequences';
  const fg = d.clip.userData && d.clip.userData.fingers;
  const fing = fg ? fingerShapes(fg, frames) : null;
  await dp.writeFile(seq + '/Motion Pool/' + safe + '.dmp', buildDmp(pid, [{ segs, root, quats, fing }]));
  await dp.writeFile(seq + '/' + safe + '.dsq', buildDsq(pid, segs, Array(segs).fill(segMs), soundName || null));
  // the routine's pool is new: read the pool list again, forget an older copy of this routine
  state.poolMap = null;
  for (const k of [...state.dances.keys()]) if (k.replace(/\\/g, '/').toLowerCase() === (seq + '/' + safe + '.dsq').toLowerCase()) state.dances.delete(k);
  return { dsq: seq + '/' + safe + '.dsq', frames, matched: drv.matched };
}

// ---------------------------------------------------------------- Bone links: connect dance bones to the character's bones by hand
const linkKey = (src) => (src || '').replace(/\\/g, '/').toLowerCase();
function boneLinksFor(src) {
  const all = state.config.boneLinks || {};
  return new Map(Object.entries(all[linkKey(src)] || {}));
}
async function openBoneLinks(figIndex = 0) {
  if (!state.character) { toast('Pick a character first'); return; }
  if (!state.current || !state.current.drvs) { toast('Play a dance first: its bones are what you connect', 3500); return; }
  document.querySelectorAll('#bonelinks').forEach((x) => { if (x._off) x._off(); x.remove(); });
  const figs = state.character.figs;
  let fi = Math.min(figIndex, figs.length - 1);
  const d = document.createElement('div'); d.id = 'bonelinks';
  document.body.appendChild(d); syncOverlay();
  let drag = null, links, fig, drv;
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const tree = (root, isBone) => {
    const out = [];
    const walk = (o, depth) => { const b = isBone(o); if (b) out.push({ o, depth }); for (const c of o.children) walk(c, b ? depth + 1 : depth); };
    walk(root, 0);
    return out;
  };
  const render = () => {
    fig = figs[fi]; drv = state.current.drvs[fi] || state.current.drvs[0];
    links = new Map(boneLinksFor(fig.root.userData.dpSource));
    const src = tree(drv.srcRoot, (o) => o.isBone || (o.children.length && !o.isMesh && o !== drv.srcRoot && o.type !== 'Group'));
    const tgt = tree(fig.root, (o) => o.isBone);
    const cur = new Map(drv.pairs.map((p) => [p.tb.name, p.sb.name]));
    d.innerHTML = `<div class="bl-box">
      <div class="bl-top"><b>Bone links</b>
        ${figs.length > 1 ? `<select class="bl-fig">${figs.map((f, i) => `<option value="${i}"${i === fi ? ' selected' : ''}>${esc((f.root.userData.dpSource || 'Dancer ' + (i + 1)).split(/[\\/]/).pop())}</option>`).join('')}</select>` : `<span class="bl-name">${esc((fig.root.userData.dpSource || '').split(/[\\/]/).pop())}</span>`}
        <span class="bl-hint">Drag from a dance bone (left) to the character bone (right) it should move. Click a line to cut it. <i class="bl-auto">━</i> automatic <i class="bl-man">━</i> yours</span>
        <button class="bl-reset" title="Forget your links for this character">Automatic</button><button class="bl-x">Done</button></div>
      <div class="bl-cols">
        <div class="bl-col bl-src"><div class="bl-h">Dance: ${esc(state.current.item.name)}</div>${src.map(({ o, depth }) => `<div class="bl-b" data-s="${esc(o.name)}" style="padding-left:${8 + depth * 10}px"><span>${esc(o.name)}</span><i class="dot"></i></div>`).join('')}</div>
        <svg class="bl-svg"></svg>
        <div class="bl-col bl-tgt"><div class="bl-h">Character bones</div>${tgt.map(({ o, depth }) => `<div class="bl-b${links.has(o.name) ? ' man' : ''}${links.get(o.name) === '' ? ' off' : ''}" data-t="${esc(o.name)}" style="padding-left:${8 + depth * 10}px"><i class="dot"></i><span>${esc(o.name)}</span>${links.get(o.name) === '' ? '<em>not moved</em>' : ''}</div>`).join('')}</div>
      </div></div>`;
    d._cur = cur;
    draw();
    const q = (s) => d.querySelector(s);
    q('.bl-x').onclick = () => { d._off(); d.remove(); syncOverlay(); };
    q('.bl-reset').onclick = () => save(new Map());
    const sel = q('.bl-fig'); if (sel) sel.onchange = () => { fi = +sel.value; render(); };
    q('.bl-src').onscroll = q('.bl-tgt').onscroll = draw;
    d.querySelectorAll('.bl-src .bl-b').forEach((el) => el.onpointerdown = (e) => {
      e.preventDefault(); drag = { from: el.dataset.s, x: e.clientX, y: e.clientY };
      el.classList.add('pick'); draw();
    });
    d.querySelectorAll('.bl-tgt .bl-b').forEach((el) => {
      el.oncontextmenu = (e) => { e.preventDefault(); const m = new Map(links); m.set(el.dataset.t, ''); save(m); };
      el.title = 'Right-click: this bone is not moved by the dance';
    });
  };
  const centerOf = (el, side) => {
    const r = el.getBoundingClientRect(), box = d.querySelector('.bl-svg').getBoundingClientRect();
    return [side === 'l' ? 0 : box.width, r.top + r.height / 2 - box.top];
  };
  const visible = (el, col) => { const r = el.getBoundingClientRect(), c = col.getBoundingClientRect(); return r.bottom > c.top + 20 && r.top < c.bottom; };
  function draw() {
    const svg = d.querySelector('.bl-svg'); if (!svg) return;
    const sc = d.querySelector('.bl-src'), tc = d.querySelector('.bl-tgt');
    let h = '';
    for (const [tn, sn] of d._cur) {
      const se = sc.querySelector(`[data-s="${CSS.escape(sn)}"]`), te = tc.querySelector(`[data-t="${CSS.escape(tn)}"]`);
      if (!se || !te) continue;
      const sv = visible(se, sc), tv = visible(te, tc);
      if (!sv && !tv) continue;
      let [x1, y1] = centerOf(se, 'l'), [x2, y2] = centerOf(te, 'r');
      const H = svg.getBoundingClientRect().height;
      y1 = Math.max(-10, Math.min(H + 10, y1)); y2 = Math.max(-10, Math.min(H + 10, y2));
      const man = links.has(tn);
      h += `<path data-t="${tn.replace(/"/g, '&quot;')}" class="${man ? 'man' : 'auto'}" d="M${x1},${y1} C${x2 * 0.5},${y1} ${x2 * 0.5},${y2} ${x2},${y2}"/>`;
    }
    if (drag && drag.to) {
      const se = sc.querySelector(`[data-s="${CSS.escape(drag.from)}"]`);
      if (se) { const [x1, y1] = centerOf(se, 'l'); const b = svg.getBoundingClientRect(); h += `<path class="drag" d="M${x1},${y1} L${drag.to[0] - b.left},${drag.to[1] - b.top}"/>`; }
    }
    svg.innerHTML = h;
    svg.querySelectorAll('path[data-t]').forEach((p) => p.onclick = () => { const m = new Map(links); m.set(p.dataset.t, ''); save(m); });
  }
  const onMove = (e) => { if (!drag) return; drag.to = [e.clientX, e.clientY]; const h = e.target && e.target.closest ? e.target.closest('.bl-tgt .bl-b') : null; d.querySelectorAll('.bl-tgt .bl-b').forEach((el) => el.classList.toggle('hov', el === h)); draw(); };
  const onUp = (e) => {
    if (!drag) return;
    const te = e.target.closest && e.target.closest('.bl-tgt .bl-b');
    const from = drag.from; drag = null;
    d.querySelectorAll('.pick, .hov').forEach((x) => x.classList.remove('pick', 'hov'));
    if (te) { const m = new Map(links); m.set(te.dataset.t, from); save(m).catch((er) => toast('Could not relink: ' + er.message, 4000)); } else draw();
  };
  window.addEventListener('pointermove', onMove, true); window.addEventListener('pointerup', onUp, true);
  d._off = () => { window.removeEventListener('pointermove', onMove, true); window.removeEventListener('pointerup', onUp, true); };
  // store, then rebind the dance so the change shows at once
  async function save(m) {
    const all = { ...(state.config.boneLinks || {}) };
    const k = linkKey(fig.root.userData.dpSource);
    if (m.size) all[k] = Object.fromEntries(m); else delete all[k];
    state.config.boneLinks = all; dp.setConfig({ boneLinks: all });
    for (const f of figs) if (linkKey(f.root.userData.dpSource) === k) f.retarget.links = new Map(m);
    const sTop = d.querySelector('.bl-src').scrollTop, tTop = d.querySelector('.bl-tgt').scrollTop;
    await playDance(state.current.item, true);
    render();
    d.querySelector('.bl-src').scrollTop = sTop; d.querySelector('.bl-tgt').scrollTop = tTop; draw();
  }
  render();
}

async function readText(p) { return new TextDecoder('euc-kr').decode(await dp.readFile(p)); }

async function loadFigures(item) {
  const ext = extOf(item.path);
  if (ext === 'dpo') return loadOutfit(item);
  if (ext === 'cfg') {
    // classic group: one character per line  "path  x y z  rotY  danceIndex ..."
    const dir = dirOf(item.path);
    const figs = [];
    for (const line of (await readText(item.path)).split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith(';')) continue;
      const parts = t.split(/\s+/);
      if (parts.length < 4) continue;
      let rel = parts[0].replace(/\\/g, '/');
      const nums = parts.slice(1, 5).map(Number);
      // members are "..\name\name" (.dcz); D-Player FX groups may also hold other model files or full paths
      const hasExt = /\.(dcz|fbx|glb|gltf|vrm|dae|obj|pmx|bvh)$/i.test(rel);
      let file = /^([a-z]:|\/)/i.test(rel) ? rel : dir + '/' + rel + (hasExt ? '' : '.dcz');
      file = file.split('/').reduce((acc, seg) => { if (seg === '..') acc.pop(); else if (seg !== '.') acc.push(seg); return acc; }, []).join('/');
      if (norm(item.path).startsWith('/')) file = '/' + file.replace(/^\/+/, '');
      if (!(await dp.exists(file))) continue;
      try {
        const { root } = await loadModelFile(file);
        markSource(root, file);
        const fg = makeFigure(root, { scale: 0.001, pos: [(nums[0] || 0) / 1000, (nums[1] || 0) / 1000, (nums[2] || 0) / 1000], rotY: ((nums[3] || 0) * Math.PI) / 180 });
        fg.danceIndex = Number.isFinite(+parts[5]) ? +parts[5] : figs.length;
        figs.push(fg);
      } catch (e) { console.warn('group member failed', file, e); }
      if (figs.length >= 40) break;
    }
    if (!figs.length) throw new Error('none of the characters in this group could be loaded');
    return { figs, clips: [] };
  }
  const { root, clips } = await loadModelFile(item.path);
  const skinned = prepMaterials(root);
  markSource(root, item.path);
  if (!skinned && ext !== 'dcz') toast('This model has no skinned mesh - it will not dance (did you pick an animation file?)', 5000);
  if (ext === 'dcz') prepMaterials(root);
  return { figs: [makeFigure(root, ext === 'dcz' ? { scale: 0.001 } : {})], clips: skinned ? clips : [] };
}

// The cast: one or more characters on stage at once (click a character to add it, click again to remove it)
state.cast = [];
function castSlotX(n) { return n === 0 ? 0 : (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 1.1; }
async function loadCastEntry(item) {
  state.missingTex = [];
  const { figs, clips } = await loadFigures(item);
  for (const f of figs) f.castItem = item.path;
  setTimeout(() => {
    const miss = [...new Set(state.missingTex)];
    if (miss.length) toast(`${miss.length} texture${miss.length > 1 ? 's' : ''} not found for this character (shown grey): ${miss.slice(0, 6).join(', ')}${miss.length > 6 ? '…' : ''}`, 8000);
  }, 1500);
  if (figs[0].retarget.boneCount < 5) toast(`Only ${figs[0].retarget.boneCount} bones recognised - dances may not fit this character`, 5000);
  return { item, figs, clips };
}
async function applyCast() {
  charHolder.clear();
  const figs = state.cast.flatMap((e) => e.figs);
  if (!figs.length) {
    state.character = null; state.current = null;
    $('#charName').textContent = '—';
    markCast();
    return;
  }
  const main = figs[0];
  const first = state.cast[0];
  state.character = { file: first.item.path, figs, root: main.root, wrapper: main.wrapper, retarget: main.retarget, ownClips: state.cast.length === 1 ? first.clips : [] };
  figs.forEach((f, i) => { if (f.danceSlot == null) f.danceSlot = f.danceIndex != null ? f.danceIndex : i; charHolder.add(f.wrapper); });
  applyMirror();
  applyLook();
  const names = state.cast.map((e) => e.item.name);
  $('#charName').textContent = names.length > 1 ? names.join(' + ') : names[0] + (figs.length > 1 ? ` (${figs.length} dancers)` : '');
  contentInfo('Character', $('#charName').textContent, first.item.path);
  markCast();
  dp.setConfig({ lastCharacter: first.item.path, lastCast: state.cast.map((e) => e.item.path) });
  if (state.current && !state.current.own) await playDance(state.current.item, true);
  else if (state.cast.length === 1 && first.clips.length) playOwnClip(first.clips[0]);
}
function markCast() {
  const set = new Set(state.cast.map((e) => e.item.path));
  for (const li of document.querySelectorAll(listEls.characters + ' li')) li.classList.toggle('active', set.has(li.dataset.path));
}
// replace everything with this one character
async function loadCharacter(item) {
  busy(true, 'Loading character…');
  try {
    const e = await loadCastEntry(item);
    restorePlacement(e);
    state.cast = [e];
    selectDancer(null);
    await applyCast();
  } catch (e) {
    console.error(e);
    toast('Could not load character: ' + e.message, 6000);
  } finally { busy(false); }
}
// add (at `pos`, or the next free spot) or take away a character
async function toggleCharacter(item, pos = null) {
  const at = state.cast.findIndex((e) => e.item.path === item.path);
  if (at >= 0 && !pos) {
    if (gizmoEntry === state.cast[at]) selectDancer(null);
    state.cast.splice(at, 1);
    await applyCast();
    return;
  }
  if (at >= 0 && pos) { moveEntry(state.cast[at], pos); savePlacement(state.cast[at]); return; }
  busy(true, 'Adding character…');
  try {
    const e = await loadCastEntry(item);
    const n = state.cast.length;
    if (pos || !restorePlacement(e)) moveEntry(e, pos || new THREE.Vector3(castSlotX(n), 0, n ? -0.3 : 0));
    if (pos) savePlacement(e);
    state.cast.push(e);
    await applyCast();
    if (state.cast.length === 2 && !sessionStorage.dpCastHint) {
      sessionStorage.dpCastHint = 1;
      toast('Click a character again to take it off. Drag dancers around the stage to move them. Double-click one to show only it.', 7000);
    }
  } catch (err) {
    console.error(err);
    toast('Could not add character: ' + err.message, 6000);
  } finally { busy(false); }
}
// move a whole entry (a group keeps its own layout)
function moveEntry(e, pos) {
  if (!e.base) e.base = e.figs.map((f) => f.wrapper.position.clone());
  const c = e.base.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / e.base.length);
  e.figs.forEach((f, i) => { f.wrapper.position.set(e.base[i].x - c.x + pos.x, e.base[i].y, e.base[i].z - c.z + pos.z); f.restMin = null; });
}

function playOwnClip(clip) {
  const mixer = new THREE.AnimationMixer(state.character.root);
  const action = mixer.clipAction(clip); action.play();
  state.current = { item: { name: clip.name || 'Built-in', path: '__own__' }, own: true, mixer, action, clip };
  $('#danceName').textContent = (clip.name || 'Built-in animation') + ' (from character file)';
}

// ---------------------------------------------------------------- dances
const poolCache = new Map();
const camPoolCache = new Map();
async function getCamPool(id) {
  if (camPoolCache.has(id)) return camPoolCache.get(id);
  if (!state.poolMap) state.poolMap = await dp.poolMap();
  const file = state.poolMap['c' + id];
  let pool = null;
  if (file) { try { pool = parseDcp(new Uint8Array(await dp.readFile(file))); } catch (e) { pool = null; } }
  camPoolCache.set(id, pool);
  return pool;
}
// find the routines that come with hand movements (shown with a ✋ in the dance list)
let handScan = null;
function scanHandDances() {
  if (handScan) return handScan;
  handScan = (async () => {
    try {
      const pools = await dp.handPools();
      const set = new Set();
      for (const it of state.lib.dances || []) {
        if (extOf(it.path) !== 'dsq') continue;
        try {
          const q = parseDsq(new Uint8Array(await dp.readFile(it.path)));
          const ids = [...q.pools, ...(q.dancers || []).flatMap((d) => d.pools)];
          if (ids.some((id) => pools[id])) set.add(it.path);
        } catch (e) { /* locked or unreadable routine */ }
      }
      state.handDances = set;
      renderLists();
    } catch (e) { console.warn('hand scan', e); }
    handScan = null;
  })();
  return handScan;
}
async function getPool(id) {
  if (poolCache.has(id)) return poolCache.get(id);
  if (!state.poolMap) state.poolMap = await dp.poolMap();
  const file = state.poolMap[id];
  if (!file) return null;
  const pool = parseDmp(new Uint8Array(await dp.readFile(file)));
  poolCache.set(id, pool);
  return pool;
}
async function findSound(name) {
  if (!name) return null;
  const base = name.replace(/\\/g, '/').split('/').pop();
  const stem = base.replace(/\.[^.]+$/, '').toLowerCase();
  const playable = (f) => /\.(mp3|ogg|wav|m4a)$/i.test(f);
  const clean = (f) => f.toLowerCase().replace(/\.[^.]+$/, '').replace(/\[[^\]]*\]/g, '').replace(/[^a-z0-9]/g, '');
  for (const dirName of ['Sounds', 'Music']) {
    const dir = state.lib.root + '/' + dirName;
    const list = await dp.listDir(dir);
    const hit =
      list.find((f) => f.toLowerCase() === base.toLowerCase() && playable(f)) ||
      list.find((f) => playable(f) && f.toLowerCase().replace(/\.[^.]+$/, '') === stem) ||
      list.find((f) => playable(f) && clean(f) === clean(base)) ||
      list.find((f) => playable(f) && clean(f).startsWith(clean(base)) && clean(base).length >= 4) ||
      list.find((f) => playable(f) && clean(f) === clean(base.split('.')[0]) && clean(base.split('.')[0]).length >= 3);
    if (hit) return dir + '/' + hit;
  }
  return null;
}

// a dance without its song: use the one picked for it before, or look for it by name (dance name, song file name,
// title + singer) in D-Player's Sounds / Music and the computer's Music, Downloads, Desktop and Videos folders
async function autoMusic(item, d, fromModel = false) {
  const linked = (state.config.danceMusic || {})[item.path];
  if (linked && await dp.exists(linked)) { d.sound = linked; return; }
  const keys = [item.name];
  if (d.soundName) keys.push(d.soundName.replace(/\.[^.]+$/, ''));
  const file = item.path.split(/[\\/]/).pop().toLowerCase();
  const info = (state.config.bannerSongs || {})[file] || (albumInfo && albumInfo.get(file)) || d.info;
  if (info && info.singer && info.title) keys.push(info.singer + ' ' + info.title, info.title + ' ' + info.singer);
  try {
    const hit = await dp.findMusic(keys);
    if (hit) { d.sound = hit.path; d.soundAuto = true; }
  } catch (e) { console.warn('music finder', e); }
  if (!d.sound && fromModel) d.wantsMusic = false;
}
async function chooseDanceMusic(item) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'audio/*,video/mp4,.mp3,.ogg,.wav,.m4a,.flac,.mp4';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const p = dp.pathForFile(f);
    const all = Object.assign({}, state.config.danceMusic || {}, { [item.path]: p });
    state.config.danceMusic = all; dp.setConfig({ danceMusic: all });
    const d = state.dances.get(item.path);
    // the original D-Player looks for the song by the name in the routine: put a copy there when it's an mp3
    if (d && d.soundName && /\.mp3$/i.test(d.soundName) && /\.mp3$/i.test(p)) {
      try { if (await dp.copyInto(p, state.lib.root.replace(/[\\/]+$/, '') + '/Sounds/' + d.soundName)) toast('Also copied into Sounds as ' + d.soundName + ' for the original D-Player', 4000); } catch (e) {}
    }
    if (d) { d.sound = p; d.soundAuto = false; }
    if (state.current && state.current.item.path === item.path) playDance(item);
  };
  inp.click();
}
function forgetDanceMusic(item) {
  const all = Object.assign({}, state.config.danceMusic || {}); delete all[item.path];
  state.config.danceMusic = all; dp.setConfig({ danceMusic: all });
  state.dances.delete(item.path);
  toast('Music link removed for ' + item.name, 2500);
}

async function findMotionFile(dsqPath, stem) {
  const want = stem.toLowerCase() + '.dmp';
  const dirs = [dirOf(dsqPath) + '/Motion Pool', state.lib.root + '/Sequences/Motion Pool', dirOf(dsqPath)];
  for (const d of dirs) {
    try { const hit = (await dp.listDir(d)).find((f) => f.toLowerCase() === want); if (hit) return d + '/' + hit; } catch (e) {}
  }
  return null;
}
// every motion of a pool, one after the other, at its own speed
function poolClip(name, pool) {
  const clips = pool.motions.map((m, i) => motionClip(name + i, m));
  if (clips.length === 1) { clips[0].name = name; return clips[0]; }
  const tracks = new Map();
  let t0 = 0;
  for (const c of clips) {
    for (const tr of c.tracks) {
      if (!tracks.has(tr.name)) tracks.set(tr.name, { T: tr.constructor, times: [], values: [] });
      const e = tracks.get(tr.name);
      for (const t of tr.times) e.times.push(t + t0);
      for (const v of tr.values) e.values.push(v);
    }
    t0 += c.duration + 1 / 30;
  }
  const out = new THREE.AnimationClip(name, t0, [...tracks].map(([n, e]) => new e.T(n, e.times, e.values)));
  if (clips.some((c) => c.userData && c.userData.fingers)) {
    // one finger sample per 1/30 s across the joined motions
    const n = Math.ceil(t0 * 30) + 1, v = new Float32Array(n * 44);
    let s = 0;
    for (const c of clips) {
      const fg = c.userData && c.userData.fingers;
      const cn = Math.round((c.duration + 1 / 30) * 30);
      if (fg) v.set(fg.v.subarray(0, Math.min(fg.v.length, cn * 44, (n - s) * 44)), s * 44);
      s += cn;
    }
    out.userData = { fingers: { fps: 30, n, v } };
  }
  return out;
}

// ---------------------------------------------------------------- hand movements (finger shapes from the dance)
// Applied to characters that have finger bones; D-Player's own characters have none, so they keep their hands.
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
function fingerRig(f) {
  if (f._fingerRig !== undefined) return f._fingerRig;
  const rt = f.retarget, T = rt.tmap;
  const sides = ['left', 'right'].map((side) => {
    const hand = T.get(side + 'hand'), mid = T.get(side + 'handmiddle1'), i1 = T.get(side + 'handindex1'), p1 = T.get(side + 'handpinky1') || T.get(side + 'handring1');
    if (!hand || !mid) return null;
    const P = (b) => rt.restPos.get(b).clone();
    const F = P(mid).sub(P(hand)).normalize();
    // towards the pinky (a classic "mitten" hand has no separate fingers: the thumb is at the front, +z)
    const side_ = i1 && p1 ? P(p1).sub(P(i1)) : new THREE.Vector3(0, 0, -1);
    side_.sub(F.clone().multiplyScalar(side_.dot(F))).normalize();
    let N = new THREE.Vector3().crossVectors(F, side_).normalize();                                     // palm normal
    // which way the palm faces: fingers rest slightly curled towards it and the thumb sits on that side
    const m3 = T.get(side + 'handmiddle3'), t2 = T.get(side + 'handthumb2') || T.get(side + 'handthumb1');
    let hint = 0;
    if (m3) hint += P(m3).sub(P(mid)).dot(N);
    if (t2) hint += P(t2).sub(P(hand)).dot(N);
    if (hand.userData.palmNormal) {
      // the character says which way its palms face (classic D-Player hands we rigged ourselves)
      const pn = new THREE.Vector3(...hand.userData.palmNormal);
      if (N.dot(pn) < 0) N.negate();
    } else if (Math.abs(hint) > 1e-6 ? hint < 0 : N.y > 0) N.negate();
    const curlAxis = new THREE.Vector3().crossVectors(N, F).normalize();   // negative angle = towards the palm
    const spreadAxis = new THREE.Vector3().crossVectors(F, side_).normalize(); // positive = towards the pinky
    // each joint bends around its own knuckle line (perpendicular to that finger segment and the palm normal),
    // so curled fingers fold straight into the palm instead of twisting across each other
    const chains = FINGERS.map((fn) => {
      const bones = [1, 2, 3].map((j) => T.get(side + 'hand' + fn + j)).filter(Boolean);
      return bones.map((b, j) => {
        const inv = rt.restRootQ.get(b).clone().invert();
        let seg = bones[j + 1] ? P(bones[j + 1]).sub(P(b)) : (j > 0 ? P(b).sub(P(bones[j - 1])) : F.clone());
        if (seg.lengthSq() < 1e-12) seg = F.clone();
        seg.normalize();
        const n = N.clone().sub(seg.clone().multiplyScalar(N.dot(seg))).normalize();
        const curl = new THREE.Vector3().crossVectors(n, seg).normalize();
        const spread = new THREE.Vector3().crossVectors(seg, new THREE.Vector3().crossVectors(n, seg)).negate().normalize();
        void curlAxis; void spreadAxis;
        return { b, rest: rt.rest.get(b).q.clone(), curl: curl.applyQuaternion(inv), spread: spreadAxis.clone().applyQuaternion(inv) };
      });
    });
    // thumb: joint 1 swings towards the palm (and in/out of the palm plane), joints 2-3 curl over the fingers
    const tb = [1, 2, 3].map((j) => T.get(side + 'handthumb' + j));
    let thumb = null;
    if (tb[0] && tb[1]) {
      const local = (b, v) => v.clone().applyQuaternion(rt.restRootQ.get(b).clone().invert()).normalize();
      thumb = tb.map((b, j) => {
        if (!b) return null;
        const nxt = tb[j + 1] || (j === 2 ? null : null);
        const Ft = (nxt ? P(nxt).sub(P(b)) : P(b).sub(P(tb[Math.max(0, j - 1)]))).normalize();
        let D = P(mid).sub(P(b)); D.sub(Ft.clone().multiplyScalar(D.dot(Ft))).normalize().addScaledVector(N, 0.5);
        D.sub(Ft.clone().multiplyScalar(D.dot(Ft))).normalize();          // towards the palm centre
        const toPalm = new THREE.Vector3().crossVectors(Ft, D).normalize();           // + = towards the palm
        const outOfPalm = new THREE.Vector3().crossVectors(Ft, N.clone().negate()).normalize();
        return { b, rest: rt.rest.get(b).q.clone(), toPalm: local(b, toPalm), out: local(b, outOfPalm) };
      });
    }
    chains.thumb = thumb;
    return chains.some((c) => c.length) || thumb ? chains : null;
  });
  f._fingerRig = sides[0] || sides[1] ? sides : null;
  return f._fingerRig;
}
const _fq = new THREE.Quaternion(), _fq2 = new THREE.Quaternion();
function applyFingers(f, fg, t) {
  const rig = fingerRig(f);
  if (!rig) return;
  const x = Math.min(fg.n - 1, Math.max(0, t * fg.fps)), k = Math.floor(x), w = x - k, k2 = Math.min(fg.n - 1, k + 1);
  const val = (h, j) => (fg.v[k * 44 + h * 22 + j] * (1 - w) + fg.v[k2 * 44 + h * 22 + j] * w) * (Math.PI / 18000);
  rig.forEach((chains, h) => {
    if (!chains) return;
    // the character's left hand follows the dance's left hand (mirror mode flips the whole picture, not the data)
    const th = chains.thumb;
    if (th) {
      // shape values 1-5: thumb joint 1 (towards palm, twist, in/out of palm), joint 2 curl, joint 3 curl
      if (th[0]) { _fq.setFromAxisAngle(th[0].toPalm, val(h, 1)).multiply(_fq2.setFromAxisAngle(th[0].out, val(h, 3))); th[0].b.quaternion.copy(th[0].rest).multiply(_fq); }
      if (th[1]) th[1].b.quaternion.copy(th[1].rest).multiply(_fq.setFromAxisAngle(th[1].toPalm, val(h, 4)));
      if (th[2]) th[2].b.quaternion.copy(th[2].rest).multiply(_fq.setFromAxisAngle(th[2].toPalm, val(h, 5)));
    }
    chains.forEach((chain, fi) => {
      const o = 6 + fi * 4;
      chain.forEach((J, j) => {
        // outer joints a little softer: game hands are thicker than the hands the shapes were made for,
        // and full curls push the fingertips into the palm
        _fq.setFromAxisAngle(J.curl, val(h, o + 1 + j) * (j ? 0.85 : 1));
        if (j === 0) _fq.multiply(_fq2.setFromAxisAngle(J.spread, val(h, o)));
        J.b.quaternion.copy(J.rest).multiply(_fq);
      });
    });
  });
}
// a dance without hand movements: let the fingers go back to the character's own hand pose
function relaxFingers(f, dt) {
  const rig = fingerRig(f);
  if (!rig) { f._fingersSet = false; return; }
  const a = 1 - Math.exp(-dt / 0.15);
  let left = 0;
  rig.forEach((chains) => {
    if (!chains) return;
    const all = [...chains.flat(), ...(chains.thumb || []).filter(Boolean)];
    for (const J of all) { J.b.quaternion.slerp(J.rest, a); left = Math.max(left, 1 - Math.abs(J.b.quaternion.dot(J.rest))); }
  });
  if (left < 1e-6) { rig.forEach((chains) => chains && [...chains.flat(), ...(chains.thumb || []).filter(Boolean)].forEach((J) => J.b.quaternion.copy(J.rest))); f._fingersSet = false; }
}
async function getDance(item) {
  if (state.dances.has(item.path)) return state.dances.get(item.path);
  let d;
  const ext = extOf(item.path);
  if (ext === 'dsq') {
    let dsq;
    try { dsq = parseDsq(new Uint8Array(await dp.readFile(item.path))); }
    catch (err) {
      // locked iDance routine: its motion file and song come in the same package, named like the routine.
      // Play that motion straight through (the routine is the motion in order) with the song.
      const stem = item.path.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
      const dmpPath = await findMotionFile(item.path, stem);
      if (!dmpPath) throw err;
      const pool = parseDmp(new Uint8Array(await dp.readFile(dmpPath)));
      const clip = poolClip(item.name, pool);
      d = { root: makeClassicRig(), clip, classic: true, sound: await findSound(stem + '.mp3'), soundName: stem + '.mp3', unlocked: true };
      state.dances.set(item.path, d);
      return d;
    }
    const pools = new Map();
    for (const id of dsq.pools) { const p = await getPool(id); if (p) pools.set(id, p); }
    for (const dn of dsq.dancers || []) for (const id of dn.pools) if (!pools.has(id)) { const p = await getPool(id); if (p) pools.set(id, p); }
    const clip = sequenceClip(item.name, dsq, pools);
    d = { root: makeClassicRig(), clip, classic: true, sound: await findSound(dsq.sound), soundName: dsq.sound, info: dsq.info };
    if (!d.sound) await autoMusic(item, d);
    // group routine: a separate part for each dancer
    if (dsq.dancers) {
      d.dancerClips = dsq.dancers.map((dn, k) => { try { return sequenceClip(item.name + ' #' + (k + 1), dn, pools); } catch (e) { return null; } });
      if (!d.dancerClips[0]) d.dancerClips[0] = clip;
    }
    // the routine's own camera work (Sequences/Camera Pool)
    if (dsq.cam) {
      const cps = new Map();
      for (const r of dsq.cam.pools) { const cp = await getCamPool(r.id); if (cp) cps.set(r.id, cp); }
      d.camTrack = cameraTrack(dsq, cps);
    }
    d.beatMs = dsq.slots.length ? dsq.slots[0].ms / 4 : 0;
  } else if (ext === 'dmp') {
    const pool = parseDmp(new Uint8Array(await dp.readFile(item.path)));
    d = { root: makeClassicRig(), clip: motionClip(item.name, pool.motions[0]), classic: true };
  } else {
    const { root, clips, vmd } = await loadModelFile(item.path);
    if (!clips.length) throw new Error('No animation found in this file');
    d = { root, clip: clips.slice().sort((a, b) => b.duration - a.duration)[0], vmd };
    // a song saved next to the dance with the same name ("My Dance.fbx" + "My Dance.mp3") plays in sync
    try {
      const dir = dirOf(item.path), stem = item.path.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').toLowerCase();
      const names = await dp.listDir(dir);
      let hit = names.find((f) => /\.(mp3|ogg|wav|m4a)$/i.test(f) && f.toLowerCase().replace(/\.[^.]+$/, '') === stem);
      // MMD dance packs: the motion .vmd and its song sit in their own folder under different names
      // (only in a pack's own folder: in the shared Dances folder one stray song would go with every MMD dance)
      const own = dir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() !== (state.lib.root + '/Dances').replace(/\\/g, '/').toLowerCase();
      if (!hit && ext === 'vmd' && own) {
        const songs = names.filter((f) => /\.(mp3|ogg|wav|m4a)$/i.test(f)), vmds = names.filter((f) => /\.vmd$/i.test(f));
        if (songs.length === 1 && vmds.length <= 3) hit = songs[0];
      }
      if (hit) d.sound = dir + '/' + hit;
    } catch (e) { /* no song */ }
    if (!d.sound) await autoMusic(item, d, true);
  }
  state.dances.set(item.path, d);
  return d;
}


// ---------------------------------------------------------------- props carried by a dance (a microphone and its stand)
// A dance (.bvh) can have joints called "Microphone", "MicStand" (+ "MicStandTop" above it): the dancer then gets a
// mic and a stand that move exactly with the dance (Guitar Hero singers grab the mic, swing the stand...).
// The models are made here, so no game's model is copied. The Microphone joint's first child (End Site) points at
// the mic's head; MicStand -> MicStandTop is the pole.
const PROP_JOINT = /^(microphone|micstand)$/i;
function makeMicModel(len) {
  const g = new THREE.Group();
  const black = new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.45, metalness: 0.3 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.3, metalness: 0.9 });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.012, len * 0.72, 20), black);
  handle.position.y = -len * 0.12;
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.019, len * 0.06, 20), steel);
  ring.position.y = len * 0.27;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.028, 24, 16), steel);
  head.scale.y = 1.15; head.position.y = len * 0.38;
  for (const m of [handle, ring, head]) { m.castShadow = true; g.add(m); }
  return g;      // along +Y, head at the top
}
function makeStandModel(h) {
  const g = new THREE.Group();
  const black = new THREE.MeshStandardMaterial({ color: 0x18181c, roughness: 0.5, metalness: 0.6 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, h, 14), black);
  pole.position.y = h / 2;
  const clip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 14), black);
  clip.position.y = h + 0.02;
  g.add(pole, clip);
  for (let i = 0; i < 3; i++) {         // tripod legs
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.34, 8), black);
    const a = (i / 3) * Math.PI * 2;
    leg.position.set(Math.cos(a) * 0.13, 0.09, Math.sin(a) * 0.13);
    leg.rotation.set(Math.sin(a) * 1.05, 0, -Math.cos(a) * 1.05);
    g.add(leg);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
const _pp = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
function updateDanceProps(f, dv, src) {
  // find (once per dance) the prop joints of this dance
  if (dv._props === undefined) {
    dv._props = [];
    src.traverse((o) => {
      if (!o.isBone || !PROP_JOINT.test(o.name)) return;
      const kid = o.children.find((c) => c.isBone);
      const dir = kid && kid.position.lengthSq() > 1e-8 ? kid.position.clone() : new THREE.Vector3(0, 1, 0);
      dv._props.push({ bone: o, dir, stand: /stand/i.test(o.name) });
    });
  }
  if (f._propDrv !== dv) {               // another dance: take away the last one's props
    for (const m of f._propModels || []) m.parent && m.parent.remove(m);
    f._propModels = []; f._propDrv = dv;
    const hipsH = f.retarget.tHipsRestPos ? f.retarget.tHipsRestPos.y : 1;
    for (const p of dv._props) {
      // sizes in the dance's own units, scaled like the dancer
      // built at real size (metres), then sized like the dance's own joint: the mic 17 cm, the stand's pole as long
      // as MicStand -> MicStandTop (the character's root space can be in cm, or scaled to the dancer's height)
      const len = p.dir.length() * dv.scale;
      const m = p.stand ? makeStandModel(1.37) : makeMicModel(0.2);
      m.scale.setScalar(len > 1e-6 ? len / (p.stand ? 1.37 : 0.17) : 1);
      // point the model's +Y along the joint's direction (End Site / pole)
      m.userData.align = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.dir.clone().normalize());
      m.userData.p = p;
      void hipsH;
      f.norm.add(m);                     // the character's root space: placed like its bones
      f._propModels.push(m);
    }
  }
  for (const m of f._propModels) {
    const r = f.retarget.propPose(dv, m.userData.p.bone, _pp);
    if (!r) { m.visible = false; continue; }
    // a stand parked under the floor (the singer dances without it) stays hidden
    m.visible = r.pos.y > -0.3 * (f.retarget.tHipsRestPos ? f.retarget.tHipsRestPos.y : 1);
    m.position.copy(r.pos);
    m.quaternion.copy(r.quat).multiply(m.userData.align);
    m.updateMatrix();
  }
}

async function playDance(item, keepTime = false) {
  if (!state.character) { toast('Pick a character first'); return; }
  if (item && item.live) { item.rebind(); return; }      // live motion capture: put it on the new dancers
  busy(true, 'Loading dance…');
  try {
    const d = await getDance(item);
    const src = new THREE.Group();          // holder so the dance file's own root transform is part of the rig
    src.add(SkeletonUtils.clone(d.root));
    src.updateMatrixWorld(true);
    const drvs = state.character.figs.map((f) => f.retarget.bindSource(src));
    const drv = drvs[0];
    if (drv.matched < 3) toast('This dance\'s skeleton does not match the character (only ' + drv.matched + ' bones matched)', 6000);
    // only bones are animated: tracks on helper nodes (e.g. Unreal's Z-up -> Y-up "Null" with a PreRotation)
    // would wipe out that node's fixed rotation and tip the whole skeleton over
    const boneNames = new Set();
    src.traverse((o) => { if (o.isBone) boneNames.add(o.name); });
    const tracks = d.clip.tracks.filter((t) => {
      const [node, prop] = splitTrack(t.name);
      if (boneNames.size && !boneNames.has(node) && !/^\.?bones\[/.test(node)) return false;
      if (prop === 'position' || prop === 'scale') {
        const b = drv.smap.get('hips');
        if (prop === 'position' && PROP_JOINT.test(node)) return true;      // a mic / mic stand carried by the dance
        return prop === 'position' && b && (b.name === node || b.uuid === node);
      }
      return true;
    });
    const clip = new THREE.AnimationClip(d.clip.name, d.clip.duration, tracks);
    clip.userData = d.clip.userData;
    const mixer = new THREE.AnimationMixer(src);
    const action = mixer.clipAction(clip);
    action.play();
    // keep feet on the floor: dances made for other skeletons (Mixamo etc.) often float or sink.
    // Find the lowest the feet ever get during the dance and shift the whole dance so that touches the floor.
    // (classic routines on classic characters are exact already: only the other models get the correction)
    const isClassicFig = (f) => /\.dcz$/i.test(f.root.userData.dpSource || '');
    if (!d.classic || state.character.figs.some((f) => !isClassicFig(f))) {
      state.character.figs.forEach((f, i) => { drvs[i].yFix = 0; });
      // per moment: lowest point over a +-0.4 s window, so a planted foot stays on the floor
      // while short jumps (take-off and landing inside the window) are kept
      const N = Math.min(600, Math.max(20, Math.ceil(clip.duration * 12)));
      const lows = state.character.figs.map(() => new Float32Array(N + 1));
      for (let k = 0; k <= N; k++) {
        action.time = (clip.duration * k) / N;
        mixer.update(0);
        src.updateMatrixWorld(true);
        state.character.figs.forEach((f, i) => {
          f.retarget.apply(drvs[i], 1);
          lows[i][k] = meshMinY(f) - restMinY(f);
        });
      }
      const win = Math.max(1, Math.round((0.4 * N) / clip.duration));
      state.character.figs.forEach((f, i) => {
        const sc = f.norm.getWorldScale(new THREE.Vector3()).y || 1;
        const vals = new Float32Array(N + 1);
        for (let k = 0; k <= N; k++) {
          let m = Infinity;
          for (let j = Math.max(0, k - win); j <= Math.min(N, k + win); j++) m = Math.min(m, lows[i][j]);
          vals[k] = -m / sc;
        }
        // smooth the correction so it never pops
        const sm = new Float32Array(N + 1);
        for (let k = 0; k <= N; k++) { let s = 0, c = 0; for (let j = Math.max(0, k - 2); j <= Math.min(N, k + 2); j++) { s += vals[j]; c++; } sm[k] = s / c; }
        if (d.classic && isClassicFig(f)) { drvs[i].yCurve = null; drvs[i].yFix = 0; }
        else { drvs[i].yCurve = { N, dur: clip.duration, v: sm }; drvs[i].yFix = sm[0]; }
        f.retarget.resetPose();
      });
      action.time = 0; mixer.update(0);
    }
    // group routines: each dancer follows their own part (dancer = cfg dance index, or order on stage)
    const extras = [];
    if (d.dancerClips && d.dancerClips.length > 1) {
      for (let k = 1; k < d.dancerClips.length; k++) {
        const dc = d.dancerClips[k];
        if (!dc) { extras.push(null); continue; }
        const s2 = new THREE.Group();
        s2.add(SkeletonUtils.clone(d.root));
        s2.updateMatrixWorld(true);
        const m2 = new THREE.AnimationMixer(s2);
        const a2 = m2.clipAction(dc); a2.play();
        extras.push({ src: s2, mixer: m2, action: a2, clip: dc });
      }
      state.character.figs.forEach((f, i) => {
        const k = (f.danceSlot != null ? f.danceSlot : i) % d.dancerClips.length;
        if (k > 0 && extras[k - 1]) { drvs[i] = f.retarget.bindSource(extras[k - 1].src); drvs[i].fingers = extras[k - 1].clip.userData && extras[k - 1].clip.userData.fingers; }
      });
    }
    if (keepTime && state.current && state.current.action) action.time = state.current.action.time % clip.duration;
    state.blendFrom = snapshot();
    state.blendT = 0;
    for (const dv of drvs) if (dv && dv.fingers === undefined) dv.fingers = (clip.userData && clip.userData.fingers) || null;
    if (drvs.some((dv) => dv && dv.fingers) && !(state.handDances || (state.handDances = new Set())).has(item.path)) { state.handDances.add(item.path); renderLists(); }
    // MMD dances also carry facial keys (blinks, singing mouth): MMD characters with the same morphs play them
    if (state.current && state.current.faceMix) for (const fm of state.current.faceMix) if (fm) { fm.mixer.stopAllAction(); if (fm.mesh.morphTargetInfluences) fm.mesh.morphTargetInfluences.fill(0); }
    const faceMix = d.vmd ? state.character.figs.map((f) => {
      let mesh = null;
      f.root.traverse((o) => { if (!mesh && o.isSkinnedMesh && o.morphTargetDictionary && Object.keys(o.morphTargetDictionary).length) mesh = o; });
      const fc = mesh && vmdMorphClip(d.vmd, mesh);
      if (!fc) return null;
      const m = new THREE.AnimationMixer(mesh), a = m.clipAction(fc); a.play();
      return { mesh, mixer: m, action: a, clip: fc };
    }) : null;
    state.current = { item, drv, drvs, mixer, action, src, clip, extras, faceMix, synced: false, classic: !!d.classic, camTrack: d.camTrack || null, beatMs: d.beatMs || 0 };
    // the previous routine's own song must not keep playing under a different dance
    if (!keepTime && state.musicFromDance) stopMusic();
    // classic routines come with their own song: play it in sync
    if (!d.sound && (d.soundName || d.wantsMusic) && !keepTime) {
      toast(`No music found for "${item.name}"${d.soundName ? ' (' + d.soundName + ')' : ''} in D-Player or your Music / Downloads folders.`, 9000, { label: 'Choose music…', fn: () => chooseDanceMusic(item) });
    } else if (d.soundAuto && !keepTime) {
      toast(`Music found for "${item.name}": ${d.sound.split(/[\\/]/).pop()}`, 6000, { label: 'Not right? Choose…', fn: () => chooseDanceMusic(item) });
    }
    if (d.sound && !keepTime) {
      playMusic({ path: d.sound, name: d.sound.split('/').pop().replace(/\.[^.]+$/, '') }, true);
      state.current.synced = (state.config.seekMode || 'both') === 'both';
      state.current.songLinked = true;
      action.time = 0;
    }
    $('#danceName').textContent = item.name;
    updateBanner();
    contentInfo('Dance', item.name, d && d.soundName ? '♪ ' + d.soundName.replace(/\.[^.]+$/, '') : item.path);
    markActive('dances', item.path);
    dp.setConfig({ lastDance: item.path });
  } catch (e) {
    console.error(e);
    toast('Could not load dance: ' + e.message, 6000);
  } finally { busy(false); }
}
// lowest point of a figure's skinned mesh right now (world units)
function meshMinY(f) {
  f.wrapper.updateMatrixWorld(true);
  let min = Infinity;
  const v = new THREE.Vector3();
  f.root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const n = o.geometry.attributes.position.count;
    const step = Math.max(1, Math.floor(n / 1500));
    for (let i = 0; i < n; i += step) { o.getVertexPosition(i, v); o.localToWorld(v); if (v.y < min) min = v.y; }
  });
  return isFinite(min) ? min : 0;
}
function restMinY(f) {
  if (f.restMin == null) {
    const saved = f.retarget.tBones.map((b) => [b, b.quaternion.clone(), b.position.clone()]);
    f.retarget.resetPose();
    f.restMin = meshMinY(f) - f.wrapper.position.y;
    for (const [b, q, p] of saved) { b.quaternion.copy(q); b.position.copy(p); }
  }
  return f.restMin + f.wrapper.position.y;
}
function splitTrack(name) {
  const i = name.lastIndexOf('.');
  return [name.slice(0, i), name.slice(i + 1)];
}
function snapshot() {
  if (!state.character) return null;
  const snap = [];
  for (const f of state.character.figs) for (const b of f.retarget.tBones) snap.push([b, b.quaternion.clone(), b.position.clone()]);
  return snap;
}

function nextDance(random = state.shuffle) {
  const list = state.lib.dances;
  if (!list.length) return;
  let i = list.findIndex((d) => state.current && d.path === state.current.item.path);
  i = random ? Math.floor(Math.random() * list.length) : (i + 1) % list.length;
  playDance(list[i], false);
}

// ---------------------------------------------------------------- stage
async function loadStage(item) {
  busy(true, 'Loading stage…');
  try {
    let obj;
    if (['dsb', 'bsp'].includes(extOf(item.path))) {
      obj = await loadBspStage(new Uint8Array(await dp.readFile(item.path)), { dir: dirOf(item.path), url: toURL, listDir: (p) => dp.listDir(p), quake: extOf(item.path) === 'bsp', reflections: state.config.floorReflect !== false });
    } else if (item.kind === 'dsz' || extOf(item.path) === 'dsz') {
      const bytes = new Uint8Array(await dp.readFile(item.path));
      obj = await loadDszStage(bytes, {
        dir: dirOf(item.path), url: toURL, listDir: (p) => dp.listDir(p),
        readText: async (p) => new TextDecoder('euc-kr').decode(await dp.readFile(p)),
      });
    } else {
      const { root } = await loadModelFile(item.path);
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      if (Math.max(size.x, size.y, size.z) > 300) root.scale.multiplyScalar(0.01); // cm -> m
      root.traverse((o) => {
        if (o.isMesh) { o.receiveShadow = true; o.castShadow = false; }
        // Blender exports lights in physical units (watts -> candela); tame them for our studio exposure
        if (o.isLight) { o.castShadow = false; if (o.intensity > 50) o.intensity = Math.min(o.intensity * 0.002, 30); }
      });
      obj = root;
    }
    stageHolder.clear();
    stageHolder.add(obj);
    state.stage = obj; state.stageFile = item.path; obj.userData.reflectQuality = state.config.reflectQuality || 'fast';
    markSource(obj, item.path);
    applyStageScale();
    // the stage's own snow settings (snowSet.txt), switched on if the stage asks for it
    const ss = await stageSnow(dirOf(item.path));
    snow.userData.configure(ss || {});
    if (ss && ss.on && !state.config.snow) { state.config.snow = true; applySnow(); toast('This stage comes with snow (W to turn it off)', 3000); }
    applyGraphics();
    fitCameraToStage(obj);
    contentInfo('Stage', item.name, item.path);
    $('#stageName').textContent = item.name;
    markActive('stages', item.path);
    dp.setConfig({ lastStage: item.path });
  } catch (e) {
    console.error(e);
    toast('Could not load stage: ' + e.message, 6000);
  } finally { busy(false); }
}
// keep the camera inside small stages (walls right behind the default camera position)
function fitCameraToStage(obj) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  let d = 4.6;
  const lim = (v) => (Math.abs(v) > 1.5 ? Math.abs(v) - 0.35 : 4.6);
  d = Math.min(d, lim(box.max.z), lim(box.min.z), lim(box.max.x), lim(box.min.x));
  d = Math.max(d, 1.6);
  state.camDist = d;
  controls.maxDistance = Math.max(d * 1.05, 2);
  setCam('front');
}
function clearStage() {
  state.camDist = 4.6; controls.maxDistance = 40;
  stageHolder.clear(); state.stage = null; state.stageFile = null; applyGraphics(); applyStageScale();
  snow.userData.configure({});
  $('#stageName').textContent = 'Studio';
  markActive('stages', null);
  dp.setConfig({ lastStage: null });
}

// ---------------------------------------------------------------- music
function stopMusic() {
  state.music.pause();
  state.music.removeAttribute('src');
  state.musicFile = null;
  state.musicFromDance = false;
  $('#musicName').textContent = 'No music';
  $('#seek').value = 0; $('#time').textContent = '';
  markActive('music', '__none__');
}
function playMusic(item, fromDance = false) {
  if (!fromDance && state.current) state.current.synced = false;
  state.musicFromDance = fromDance;
  state.musicFile = item.path;
  state.music.src = toURL(item.path);
  state.music.play().catch(() => {});
  $('#musicName').textContent = item.name;
  markActive('music', item.path);
  setPlaying(true);
  dp.setConfig({ lastMusic: item.path });
}
state.music.addEventListener('ended', () => {
  if ($('#repeat').classList.contains('on')) { state.music.currentTime = 0; state.music.play(); return; }
  const cur = state.current;
  // a dance longer than its song keeps going to its own end (then Preferences > "when a dance ends" decides)
  if (state.musicFromDance && cur && cur.action && cur.clip && cur.synced && cur.action.time < cur.clip.duration - 1) {
    cur.synced = false; cur.songDone = true;
    cur.action.setLoop(THREE.LoopOnce, 1); cur.action.clampWhenFinished = true;
    return;
  }
  if (state.musicFromDance) {           // a classic routine finished with its song: on to the next one (Repeat off)
    danceEnded();
    return;
  }
  const list = state.lib.music; if (!list.length) return;
  const i = list.findIndex((m) => m.path === state.musicFile);
  playMusic(list[(i + 1) % list.length]);
  if (state.shuffle) nextDance(true);
});

// a classic routine reached its end with Repeat off: Preferences > Setting decides - stop there, or the next dance
// (Shuffle always goes on to another one)
function danceEnded() {
  const cur = state.current;
  if (cur) cur.ended = true;
  if (state.openQueue && state.openQueue.length) { playDance(state.openQueue.shift()); return; }   // several sequences opened together
  if (state.shuffle || state.config.danceEnd === 'next') { nextDance(state.shuffle); return; }
  if (cur && cur.action && cur.clip) { cur.action.time = cur.clip.duration; cur.mixer.update(0); }   // hold the last pose
  setPlaying(false);
}
function setPlaying(on) {
  // Play after a routine stopped at its end: from the top
  const cur = state.current;
  if (on && cur && cur.ended) {
    cur.ended = false;
    if (cur.songDone) { cur.songDone = false; cur.synced = !!cur.songLinked && (state.config.seekMode || 'both') === 'both'; if (cur.action) { cur.action.setLoop(THREE.LoopRepeat, Infinity); cur.action.clampWhenFinished = false; cur.action.paused = false; cur.action.enabled = true; } }
    if (cur.action) cur.action.time = 0;
    if (state.musicFile) state.music.currentTime = 0;
  }
  state.playing = on;
  $('#play').textContent = on ? '❚❚' : '▶';
  if (state.musicFile) { if (on) state.music.play().catch(() => {}); else state.music.pause(); }
}

// ---------------------------------------------------------------- UI lists
const listEls = { characters: '#list-characters', dances: '#list-dances', stages: '#list-stages', music: '#list-music', props: '#list-props' };
function typeLabel(kind, it) {
  if (!it || !it.path || it.path === '__none__') return '';
  const e = extOf(it.path);
  const M = { pmx: 'MMD', pmd: 'MMD', vmd: 'MMD', fbx: 'FBX', glb: 'GLB', gltf: 'GLTF', vrm: 'VRM', obj: 'OBJ', dae: 'DAE', stl: 'STL', bvh: 'BVH',
    dcz: 'Classic', cfg: 'Classic', dsq: 'Classic', dmp: 'Classic', dsz: 'Classic', dsb: 'iDance', bsp: 'Quake 3', pk3: 'Quake 3',
    mp3: 'MP3', ogg: 'OGG', wav: 'WAV', m4a: 'M4A', flac: 'FLAC', mp4: 'MP4' };
  if (M[e]) return M[e];
  if (it.classic) return 'Classic';
  return (it.kind && it.kind !== 'none' ? String(it.kind) : e).toUpperCase();
}
function renderLists() {
  const lib = state.lib;
  for (const kind of Object.keys(listEls)) {
    const el = $(listEls[kind]);
    el.innerHTML = '';
    const q = ($('#search').value || '').toLowerCase();
    let items = lib[kind] || [];
    if (kind === 'stages') items = [{ name: 'Studio (no stage)', path: '__none__', kind: 'none' }, ...items];
    for (const it of items) {
      if (q && !it.name.toLowerCase().includes(q)) continue;
      const li = document.createElement('li');
      li.dataset.path = it.path;
      if (it.thumb) { const img = document.createElement('img'); img.src = toURL(it.thumb); img.loading = 'lazy'; li.appendChild(img); }
      else { const i = document.createElement('i'); i.textContent = { characters: '☺', dances: '♫', stages: '▦', music: '♪', props: '◆' }[kind]; li.appendChild(i); }
      const span = document.createElement('span'); span.textContent = it.name; li.appendChild(span);
      if (kind === 'dances' && state.handDances && state.handDances.has(it.path)) {
        const tag = document.createElement('em'); tag.className = 'hands'; tag.textContent = '✋'; tag.title = 'This dance has hand movements'; li.appendChild(tag);
      }
      // what kind of file it is: MMD, FBX, OBJ, Classic, iDance...
      const tl = typeLabel(kind, it);
      if (tl) { const tag = document.createElement('em'); tag.className = 'type t-' + tl.toLowerCase().replace(/[^a-z0-9]/g, ''); tag.textContent = tl; li.appendChild(tag); }
      if (kind === 'props') {
        const n = state.props.filter((p) => p.item.path === it.path).length;
        if (n) li.classList.add('active');
        li.draggable = true;
        li.ondragstart = (ev) => { ev.dataTransfer.setData('text/dp-prop', it.path); ev.dataTransfer.effectAllowed = 'copy'; };
      }
      if (kind === 'characters') {
        li.draggable = true;
        li.ondragstart = (ev) => { ev.dataTransfer.setData('text/dp-character', it.path); ev.dataTransfer.effectAllowed = 'copy'; };
        li.ondblclick = () => loadCharacter(it);
      }
      li.onclick = () => {
        if (kind === 'characters') {
          if (!state.cast.length) loadCharacter(it);
          else { clearTimeout(li._t); li._t = setTimeout(() => toggleCharacter(it), 220); }
          li.ondblclick = () => { clearTimeout(li._t); loadCharacter(it); };
        }
        else if (kind === 'dances') playDance(it);
        else if (kind === 'stages') (it.path === '__none__' ? clearStage() : loadStage(it));
        else if (kind === 'props') addProp(it).then(() => renderLists());
        else playMusic(it);
      };
      el.appendChild(li);
    }
    const empty = el.children.length === 0;
    if (empty) {
      const li = document.createElement('li'); li.className = 'empty';
      li.innerHTML = {
        characters: 'No characters yet.<br>Put FBX / GLB characters in <b>Characters3D</b>.',
        dances: 'No dances yet.<br>Put FBX animations (e.g. Mixamo) in <b>Dances</b>.',
        stages: 'No stages found.',
        music: 'No music. Put MP3s in <b>Music</b>.',
        props: 'No props yet.<br>Put FBX / GLB / OBJ / STL / DAE models in <b>Props</b>, or press <b>+</b>.<br>Click one to put it on the stage.',
      }[kind];
      el.appendChild(li);
    }
  }
  const cur = { dances: state.current?.item?.path, stages: state.stageFile || '__none__', music: state.musicFile };
  for (const k of Object.keys(cur)) markActive(k, cur[k]);
  markCast();
  $('#counts-characters').textContent = lib.characters.length;
  $('#counts-dances').textContent = lib.dances.length;
  $('#counts-stages').textContent = lib.stages.length;
  $('#counts-music').textContent = lib.music.length;
  $('#counts-props').textContent = (lib.props || []).length;
}
function markActive(kind, path) {
  for (const li of document.querySelectorAll(listEls[kind] + ' li')) li.classList.toggle('active', li.dataset.path === path);
}

document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.list').forEach((l) => l.classList.toggle('show', l.id === 'list-' + b.dataset.tab));
    $('#addBtn').dataset.kind = b.dataset.tab === 'stages' ? 'stages3d' : b.dataset.tab;
    $('#folderBtn').dataset.kind = b.dataset.tab === 'stages' ? 'stages3d' : b.dataset.tab;
  };
});
$('#search').oninput = renderLists;
$('#addBtn').onclick = async (e) => {
  const r = await dp.importFiles(e.currentTarget.dataset.kind || 'characters');
  if (r) { state.lib = r.lib; renderLists(); scanHandDances(); toast(`Added ${r.copied.length} file(s)`); }
};
$('#folderBtn').onclick = (e) => dp.openFolder(e.currentTarget.dataset.kind || 'characters');
$('#refresh').onclick = async () => { state.lib = await dp.scan(); renderLists(); scanHandDances(); toast('Library refreshed'); };
$('#rootBtn').onclick = async () => { const lib = await dp.chooseRoot(); if (lib) { state.lib = lib; renderLists(); $('#rootPath').textContent = lib.root; } };

// drag & drop files from Explorer
// the "drop files" hint is only for files dragged in from outside, and it hides itself
// as soon as the drag stops (dragover fires continuously while dragging)
let dropHideTimer = 0;
const hideDrop = () => { clearTimeout(dropHideTimer); document.body.classList.remove('drop'); };
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (![...e.dataTransfer.types].includes('Files')) return;
  document.body.classList.add('drop');
  clearTimeout(dropHideTimer); dropHideTimer = setTimeout(hideDrop, 400);
});
window.addEventListener('dragleave', (e) => { if (e.target === document.body || e.clientX <= 0) hideDrop(); });
window.addEventListener('drop', hideDrop, true);
window.addEventListener('dragend', hideDrop, true);
window.addEventListener('pointerdown', hideDrop, true);
// D-Player packages (.sdz dance, .scz character, .stz stage, .skz skin): zip files unpacked into the D-Player folder
async function addPackage(f) {
  const r = await dp.importFiles('dances', [f]);
  state.lib = r.lib;
  const got = (r.copied || []).map(norm);
  const name = f.split(/[\\/]/).pop();
  if (!got.length) { toast(`${name} is not a D-Player package (or it is empty)`, 6000); return; }
  const pick = (arr) => arr.find((x) => got.includes(norm(x.path)));
  const dance = pick(state.lib.dances), ch = pick(state.lib.characters), st = pick(state.lib.stages);
  toast(`Installed ${name}: ` + [dance && 'dance ' + dance.name, ch && 'character ' + ch.name, st && 'stage ' + st.name,
    /\.skz$/i.test(name) && 'skin (right-click › Skins)'].filter(Boolean).join(', '));
  if (ch) await loadCharacter(ch);
  if (st) await loadStage(st);
  if (dance) await playDance(dance);
}
window.addEventListener('drop', async (e) => {
  e.preventDefault(); document.body.classList.remove('drop');
  const files = [...e.dataTransfer.files].map((f) => dp.pathForFile(f)).filter(Boolean);
  if (!files.length) return;
  busy(true, 'Adding files…');
  try {
    for (const f of files) {
      const ext = extOf(f);
      if (['sdz', 'scz', 'stz', 'skz', 'ssz'].includes(ext)) { await addPackage(f); continue; }
      let kind;
      if (['mp3', 'ogg', 'wav', 'm4a', 'flac', 'aac'].includes(ext)) kind = 'music';
      else if (ext === 'bvh') kind = 'dances';
      else if (ext === 'dsz' || ext === 'obj') kind = 'stages3d';
      else {
        // look inside: skinned mesh -> character; animation only -> dance; static mesh -> stage
        const { root, clips } = await loadModelFile(f);
        let skinned = false, meshes = 0;
        root.traverse((o) => { if (o.isSkinnedMesh) skinned = true; if (o.isMesh) meshes++; });
        // a real dance (more than a second of motion) is a dance even if the file also carries a mesh
        const danceLen = Math.max(0, ...clips.map((c) => c.duration || 0));
        kind = danceLen > 1 ? 'dances' : skinned ? 'characters' : clips.length ? 'dances' : meshes ? 'stages3d' : 'dances';
      }
      const r = await dp.importFiles(kind, [f]);
      state.lib = r.lib;
      toast(`Added ${f.split(/[\\/]/).pop()} to ${kind === 'stages3d' ? 'Stages3D' : kind}`);
      const added = r.copied[0];
      const pick = (arr) => arr.find((x) => norm(x.path) === norm(added));
      if (kind === 'characters' && pick(state.lib.characters)) await loadCharacter(pick(state.lib.characters));
      if (kind === 'dances' && pick(state.lib.dances)) await playDance(pick(state.lib.dances));
      if (kind === 'stages3d' && pick(state.lib.stages)) await loadStage(pick(state.lib.stages));
      if (kind === 'music' && pick(state.lib.music)) playMusic(pick(state.lib.music));
    }
    renderLists();
  } catch (err) { toast('Could not add: ' + err.message, 6000); }
  finally { busy(false); }
});

// ---------------------------------------------------------------- transport / options
$('#play').onclick = () => setPlaying(!state.playing);
$('#next').onclick = () => nextDance(false);
$('#prev').onclick = () => {
  const list = state.lib.dances; if (!list.length) return;
  let i = list.findIndex((d) => state.current && d.path === state.current.item.path);
  playDance(list[(i - 1 + list.length) % list.length]);
};
$('#speed').oninput = (e) => { state.speed = parseFloat(e.target.value); $('#speedVal').textContent = state.speed.toFixed(2) + '×'; };
$('#volume').oninput = (e) => { state.music.volume = parseFloat(e.target.value); dp.setConfig({ volume: state.music.volume }); };
// ---------------------------------------------------------------- seek bar
// Setting (the small button next to the bar): what the bar moves
//   both     - the song and the dance together (a dance's own song stays in sync)
//   music    - only the song; the dance carries on where it is
//   dance    - only the dance; the song carries on
//   separate - two bars, one for the song and one for the dance
const SEEK_MODES = { both: 'Song + dance', music: 'Song only', dance: 'Dance only', separate: 'Separate bars' };
const seekMode = () => state.config.seekMode || 'both';
function musicTL() {
  if (!(state.musicFile && state.music.duration && isFinite(state.music.duration))) return null;
  return { t: state.music.currentTime, dur: state.music.duration, set: (t) => { state.music.currentTime = t; } };
}
function danceTL() {
  const cur = state.current;
  if (!(cur && cur.action && cur.clip && cur.clip.duration > 0)) return null;
  return { t: cur.action.time % cur.clip.duration, dur: cur.clip.duration, set: (t) => { cur.action.time = t; state.blendFrom = null; } };
}
const unlink = () => { if (state.current) state.current.synced = false; };
// the timeline the main bar (and ← →) works on
function timeline() {
  const mode = seekMode(), m = musicTL(), d = danceTL(), cur = state.current;
  if (mode === 'dance') return d ? { ...d, set: (t) => { unlink(); d.set(t); } } : m;
  if (mode === 'music' || mode === 'separate') return m ? { ...m, set: (t) => { unlink(); m.set(t); } } : d;
  // both
  if (m && d) return { ...m, set: (t) => { m.set(t); if (cur.synced) d.set(Math.min(cur.clip.duration, t)); else d.set(Math.min(d.dur - 0.05, t * d.dur / m.dur)); } };
  return m || d;
}
function seekTo(t) { const tl = timeline(); if (tl) tl.set(Math.max(0, Math.min(tl.dur - 0.05, t))); }
function seekBy(d) { const tl = timeline(); if (tl) { seekTo(tl.t + d); toast((d < 0 ? '« ' : '» ') + fmt(Math.max(0, tl.t + d)), 700); } }
let seeking = false;
const seekEl = $('#seek'), seek2 = $('#seek2');
for (const el of [seekEl, seek2]) {
  el.addEventListener('pointerdown', () => { seeking = true; });
  el.addEventListener('mousemove', (e) => {
    const tl = el === seek2 ? danceTL() : timeline(); if (!tl) return;
    const r = el.getBoundingClientRect();
    el.title = fmt(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * tl.dur);
  });
}
window.addEventListener('pointerup', () => { if (seeking) { seeking = false; seekEl.blur(); seek2.blur(); } });
seekEl.oninput = (e) => {
  const tl = timeline(); if (!tl) return;
  const t = parseFloat(e.target.value) * tl.dur;
  tl.set(t);
  $('#time').textContent = fmt(t) + ' / ' + fmt(tl.dur);
};
seek2.oninput = (e) => {
  const tl = danceTL(); if (!tl) return;
  unlink();
  tl.set(parseFloat(e.target.value) * tl.dur);
};
function applySeekMode() {
  const mode = seekMode();
  document.body.classList.toggle('seek-separate', mode === 'separate');
  $('#seekMode').textContent = { both: '⇆', music: '♪', dance: '🕺', separate: '☰' }[mode];
  $('#seekMode').title = 'Seek bar moves: ' + SEEK_MODES[mode] + ' (click to change)';
  // back to "both": a dance with its own song snaps back in sync
  const cur = state.current;
  if (mode === 'both' && cur && cur.songLinked && state.musicFile) { cur.synced = true; }
}
$('#seekMode').onclick = (e) => {
  e.stopPropagation();
  document.querySelectorAll('.seekmenu').forEach((m) => m.remove());
  const m = document.createElement('div');
  m.className = 'skinmenu seekmenu';
  const r = e.currentTarget.getBoundingClientRect();
  m.style.left = r.left + 'px'; m.style.bottom = (innerHeight - r.top + 6) + 'px';
  m.innerHTML = '<div class="hdr">Seek bar moves…</div>';
  for (const [k, label] of Object.entries(SEEK_MODES)) {
    const b = document.createElement('button');
    b.textContent = (seekMode() === k ? '✓ ' : '') + label;
    b.onclick = () => { m.remove(); state.config.seekMode = k; dp.setConfig({ seekMode: k }); applySeekMode(); toast('Seek bar: ' + label, 1500); };
    m.appendChild(b);
  }
  document.body.appendChild(m);
  setTimeout(() => window.addEventListener('mousedown', function off(ev) { if (!m.contains(ev.target)) { m.remove(); window.removeEventListener('mousedown', off); } }), 0);
};

function toggle(id, fn) { const b = $(id); b.onclick = () => { b.classList.toggle('on'); fn(b.classList.contains('on')); }; }
toggle('#mirror', (on) => { state.mirror = on; applyMirror(); });
toggle('#shuffle', (on) => { state.shuffle = on; });
toggle('#autocam', (on) => { state.autoCam = on; director.shot = null; director.pauseUntil = 0; dp.setConfig({ autoCam: on }); if (on && freeCam.on) setFreeCam(false); });
toggle('#inplace', (on) => { state.config.inPlace = on; if (state.character) for (const f of state.character.figs) f.retarget.inPlace = on; dp.setConfig({ inPlace: on }); });
toggle('#classicLook', (on) => { state.config.classicLook = on; dp.setConfig({ classicLook: on }); applyLook(); });
toggle('#repeat', () => {});
toggle('#snowBtn', (on) => { state.config.snow = on; dp.setConfig({ snow: on }); applySnow(); });
toggle('#shadowBtn', (on) => { state.config.shadows = on; dp.setConfig({ shadows: on }); applyShadows(); });
toggle('#physBtn', (on) => { state.config.physics = on; dp.setConfig({ physics: on }); toast(on ? 'Physics on: hair, clothes and ears swing' : 'Physics off', 1800); });
toggle('#ontop', (on) => { state.config.onTop = on; dp.alwaysOnTop(on); });
$('#fullscreen').onclick = () => dp.toggleFullscreen();
$('#hideui').onclick = () => document.body.classList.toggle('clean');
// a way back out that is always on screen in fullscreen / hidden-UI mode
const exitBar = document.createElement('div');
exitBar.id = 'exitbar';
exitBar.innerHTML = '<button id="exitFs">Exit fullscreen (Esc)</button><button id="showUi">Show controls (H)</button>';
document.body.appendChild(exitBar);
$('#exitFs').onclick = () => dp.toggleFullscreen();
$('#showUi').onclick = () => document.body.classList.remove('clean');
// full screen shows only the dance (like D-Player); "Show controls" / H brings the controls back
let cleanBeforeFs = false;
if (dp.onFullscreen) dp.onFullscreen((on) => {
  if (on && !document.body.classList.contains('fs')) { cleanBeforeFs = document.body.classList.contains('clean'); document.body.classList.add('clean'); }
  if (!on && document.body.classList.contains('fs')) document.body.classList.toggle('clean', cleanBeforeFs);
  document.body.classList.toggle('fs', on);
  if (on) flashExitBar(); else { clearTimeout(exitBarTimer); exitBar.classList.remove('show'); }
  applyFsRes();
  setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
});
// shows when the mouse really moves, then fades away after 2 seconds (stays while the pointer is on it)
let exitBarTimer = 0, lastMX = -1, lastMY = -1;
function flashExitBar() {
  // Preferences: no pop-up controls in fullscreen (Esc / H still work)
  if (document.body.classList.contains('fs') && state.config.fsPopup === false) return;
  exitBar.classList.add('show'); document.body.classList.add('exitshow');
  clearTimeout(exitBarTimer);
  exitBarTimer = setTimeout(function hide() {
    if (exitBar.matches(':hover')) { exitBarTimer = setTimeout(hide, 500); return; }
    exitBar.classList.remove('show'); document.body.classList.remove('exitshow');
  }, 2000);
}
window.addEventListener('mousemove', (e) => {
  // Windows sends "moves" without any movement (window resize, full screen switch): ignore those
  if (Math.abs(e.screenX - lastMX) + Math.abs(e.screenY - lastMY) < 3) return;
  lastMX = e.screenX; lastMY = e.screenY;
  flashExitBar();
});
// keyboard shortcuts (like the original D-Player's buttons and menu; F1 or ? shows the list)
const KEYS = [
  ['Space', 'Play / pause'], ['X', 'Stop'], ['← / →', 'Back / forward 5 s'], ['↑ / ↓', 'Volume'],
  ['N / Page Down', 'Next dance'], ['Page Up', 'Previous dance'],
  ['Shift+1 / 2 / 3', 'Speed 1 · ½ · ¼'],
  ['1 – 5', 'Camera: front, back, left, right, top'], ['C', 'Camera animation (Auto cam)'],
  ['M', 'Mirror mode'], ['L', 'Loop (repeat)'], ['R', 'Shuffle'],
  ['S', 'Shadows'], ['W', 'Snow'], ['T', 'Show / hide stage'], ['K', 'Classic look'], ['V', 'Free cam (W A S D, Q / E)'], ['B', 'Bone links (connect dance bones to the character)'],
  ['D', 'Dances list'], ['A', 'Characters list'], ['G', 'Stages list'], ['U', 'Music list'], ['O', 'Props list'], ['Del', 'Remove the selected prop'],
  ['Enter / F / F11', 'Full screen'], ['Esc', 'Leave full screen / close'], ['H', 'Hide controls'],
  ['Y', 'Physics on / off (hair, clothes, ears...)'], ['P', 'Preferences (graphics, skin, full screen, banner, options)'], ['Ctrl+S', 'Save the dancers as a group character'], ['E', 'Texture editor (edit mode)'], ['Ctrl+Shift+D', 'Back to the D-Player FX look'],
  ['F1 / ?', 'This list'],
];
const keyHelp = (() => {
  const d = document.createElement('div');
  d.id = 'keyHelp';
  d.innerHTML = '<div class="card"><h3>Keyboard shortcuts</h3><table>' +
    KEYS.map(([k, t]) => `<tr><td><kbd>${k}</kbd></td><td>${t}</td></tr>`).join('') + '</table><p>Press any key to close</p></div>';
  d.onclick = () => d.classList.remove('show');
  document.body.appendChild(d);
  return d;
})();
function listTab(tab) {
  if (document.body.classList.contains('skinned')) openLibrary(tab);
  else { const b = document.querySelector(`.tabs button[data-tab="${tab}"]`); if (b) b.click(); document.body.classList.remove('clean'); }
}
window.addEventListener('keydown', (e) => {
  if (keyHelp.classList.contains('show')) { keyHelp.classList.remove('show'); e.preventDefault(); return; }
  if (e.key === 'Escape') { document.body.classList.remove('clean'); if (document.body.classList.contains('fs')) dp.toggleFullscreen(); return; }
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
  if (e.ctrlKey && !e.shiftKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); if (!document.querySelector('#prefs')) saveGroupDialog(); return; }
  if (e.ctrlKey && !e.shiftKey && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); openSequenceDialog(); return; }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const seek = (s) => skinAct(s < 0 ? 'rewind' : 'forward', {});
  const vol = (d) => { const v = Math.max(0, Math.min(1, state.music.volume + d)); state.music.volume = v; $('#volume').value = v; dp.setConfig({ volume: v }); toast('Volume ' + Math.round(v * 100) + '%', 900); };
  if (e.shiftKey && /^Digit[123]$/.test(e.code)) { setSpeed([1, 0.5, 0.25][+e.code.slice(5) - 1]); toast('Speed ' + ['1×', '½', '¼'][+e.code.slice(5) - 1], 900); return; }
  const act = {
    ' ': () => setPlaying(!state.playing), x: () => skinAct('stop', {}),
    ArrowLeft: () => seek(-5), ArrowRight: () => seek(5), ArrowUp: () => vol(0.05), ArrowDown: () => vol(-0.05),
    n: () => nextDance(false), PageDown: () => nextDance(false), PageUp: () => $('#prev').click(),
    1: () => pickView('front'), 2: () => pickView('back'), 3: () => pickView('left'), 4: () => pickView('right'), 5: () => pickView('top'), v: () => setFreeCam(!freeCam.on), b: () => openBoneLinks(),
    c: () => $('#autocam').click(), m: () => $('#mirror').click(), l: () => $('#repeat').click(), r: () => $('#shuffle').click(),
    y: () => $('#physBtn').click(), s: () => $('#shadowBtn').click(), w: () => $('#snowBtn').click(), t: () => skinAct('togglestage', {}), k: () => $('#classicLook').click(),
    d: () => listTab('dances'), a: () => listTab('characters'), g: () => listTab('stages'), u: () => listTab('music'), o: () => listTab('props'),
    Enter: () => dp.toggleFullscreen(), f: () => dp.toggleFullscreen(), F11: () => dp.toggleFullscreen(),
    h: () => document.body.classList.toggle('clean'),
    p: () => openPrefs(), e: () => setTexEdit(!texEdit.on),
    F1: () => keyHelp.classList.add('show'), '?': () => keyHelp.classList.add('show'),
  }[k];
  if (act) { act(); e.preventDefault(); }
});
function applyMirror() { canvas.classList.toggle('mirrored', !!state.mirror); }   // mirror the whole picture, like a dance-practice mirror
// "Classic look": flat, bright fixed-function style lighting like the original D-Player
const lookMats = new WeakMap();
// iDance-style character shading: two soft tones (lit / shade) and a light rim around the outline
let toonRamp = null;
function iDanceShade(m) {
  if (!toonRamp) {
    const d = new Uint8Array([150, 150, 150, 255, 205, 205, 205, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
    toonRamp = new THREE.DataTexture(d, 4, 1); toonRamp.minFilter = toonRamp.magFilter = THREE.LinearFilter; toonRamp.needsUpdate = true;
  }
  m.gradientMap = toonRamp;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      {
        float rimK = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
        outgoingLight += diffuseColor.rgb * 0.45 * smoothstep(0.55, 1.0, rimK);
        outgoingLight = mix(outgoingLight, diffuseColor.rgb, 0.18);      // a little brighter / flatter, like iDance
      }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'idance-toon';
}
function applyLook() {
  const on = !!state.config.classicLook;
  renderer.toneMapping = on ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  hemi.intensity = on ? 0 : 1.4;
  key.intensity = on ? 0 : 2.2;
  rim.intensity = on ? 0 : 0.9;
  classicAmbient.intensity = on ? 1.0 : 0;
  classicHead.intensity = on ? 1.5 : 0;
  applyShadows(); applyPhysicsBtn();
  applySnow();
  applySeekMode();
  // Preferences > Graphics > "Light On" unticked: dancers drawn with their plain texture colours, no lighting
  const flat = state.config.lightOn === false;
  // Preferences > D-Player FX > Graphics > Character shading "iDance": soft two-tone anime shading with a rim light
  const toon = state.config.charShade === 'idance';
  const mode = flat ? 'flat' : on ? 'classic' : toon ? 'toon' : null;
  if (state.character) for (const f of state.character.figs) f.root.traverse((o) => {
    if (!o.isMesh) return;
    if (mode) {
      if (!lookMats.has(o)) lookMats.set(o, o.material);
      if (o.userData.lookMode === mode) return;
      const orig = lookMats.get(o);
      const src = Array.isArray(orig) ? orig : [orig];
      const Mat = flat ? THREE.MeshBasicMaterial : mode === 'toon' ? THREE.MeshToonMaterial : THREE.MeshLambertMaterial;
      const cl = src.map((m) => {
        const nm = new Mat({ map: m.map || null, color: m.map ? 0xffffff : (m.color || new THREE.Color(0xcccccc)), side: THREE.DoubleSide, alphaTest: m.alphaTest || 0, transparent: !!m.transparent, opacity: m.opacity ?? 1, visible: m.visible !== false });
        if (mode === 'toon') iDanceShade(nm);
        return nm;
      });
      o.material = Array.isArray(orig) ? cl : cl[0];
      o.userData.lookMode = mode;
    } else if (lookMats.has(o)) { o.material = lookMats.get(o); o.userData.lookMode = null; }
  });
  applyGraphics();
  $('#classicLook').classList.toggle('on', on);
}
// a view button / key: the camera goes there and stays (auto camera off) until you turn Auto cam back on
function pickView(view) {
  if (freeCam.on) setFreeCam(false);
  if (state.autoCam) { state.autoCam = false; $('#autocam').classList.remove('on'); dp.setConfig({ autoCam: false }); director.shot = null; }
  setCam(view);
}
function setCam(view) {
  const d = state.camDist || 4.6, y = 1.35;
  const pos = { front: [0, y, d], back: [0, y, -d], left: [-d, y, 0], right: [d, y, 0], top: [0, 5.5, 2.2], close: [0, 1.5, 2.3] }[view];
  camState.from = camera.position.clone(); camState.to = new THREE.Vector3(...pos); camState.t = 0;
  director.pauseUntil = performance.now() + 9000; director.shot = null;
  controls.target.set(0, view === 'close' ? 1.3 : 0.95, 0);
}
const camState = { from: null, to: null, t: 1 };

// ---------------------------------------------------------------- auto camera ("camera work" like the original D-Player)
// Slow, continuous moves around the dancers: sweeps, push-ins, low and high angles. Grab the view with the mouse
// (or pick a view button) and it waits a few seconds before taking over again.
const director = { shot: null, t: 0, pauseUntil: 0, center: new THREE.Vector3(0, 0.95, 0), span: 0 };
const SHOTS = [
  { az: [-18, 18], el: [10, 12], r: [1, 1], ty: [0.95, 0.95] },               // wide front drift
  { az: [-6, 8], el: [6, 8], r: [0.52, 0.48], ty: [1.3, 1.35] },              // close-up
  { az: [-75, -25], el: [-2, 6], r: [0.8, 0.75], ty: [0.9, 1.0] },            // low sweep from the left
  { az: [70, 30], el: [32, 22], r: [0.9, 0.85], ty: [0.9, 0.95] },            // high angle from the right
  { az: [-60, 60], el: [14, 16], r: [0.82, 0.82], ty: [0.95, 0.95] },         // orbit across the front
  { az: [0, 0], el: [10, 8], r: [1.05, 0.55], ty: [0.95, 1.15] },             // push in
  { az: [10, -5], el: [8, 14], r: [0.55, 1.05], ty: [1.15, 0.95] },           // pull out
  { az: [-20, 25], el: [-6, -3], r: [0.62, 0.6], ty: [0.55, 0.7] },           // low, feet and steps
  { az: [140, 210], el: [16, 14], r: [0.85, 0.85], ty: [0.95, 0.95] },        // round the back
  { az: [-10, 30], el: [58, 50], r: [0.95, 0.9], ty: [0.6, 0.7] },            // from above
];
let lastShot = -1;
function pickShot() {
  let i;
  do { i = Math.floor(Math.random() * SHOTS.length); } while (i === lastShot);
  lastShot = i;
  // classic routines: change on the music's bar lines (about 8 beats), otherwise every 5-8 s
  let dur = 5 + Math.random() * 3;
  const cur = state.current;
  if (cur && cur.beatMs) dur = Math.max(3, Math.min(10, (cur.beatMs * 8) / 1000));
  return { ...SHOTS[i], dur };
}
controls.addEventListener('start', () => { director.pauseUntil = performance.now() + 7000; director.shot = null; });
// the routine's own camera work, like the original D-Player ("Camera Animation")
function nativeCamera(dt) {
  const cur = state.current;
  const ct = cur && cur.camTrack;
  if (!ct) return false;
  const k = Math.min(ct.n - 1, Math.max(0, Math.round((cur.action.time % cur.clip.duration) * ct.fps)));
  const v = ct.vals.subarray(k * 5, k * 5 + 5);
  if (isNaN(v[0])) return false;
  const M = 0.001;                       // D-Player units are millimetres
  // "own": exactly the routine's camera around the stage centre; otherwise it travels with the dancers
  const mode = state.config.camMode || 'auto';
  const pivot = mode === 'own' ? new THREE.Vector3(0, 0.9, 0) : new THREE.Vector3(director.center.x, mode === 'both' ? director.centerY : 0.9, director.center.z);
  const rot = new THREE.Euler(-THREE.MathUtils.degToRad(v[3]), THREE.MathUtils.degToRad(v[4]), 0, 'YXZ');
  const q = new THREE.Quaternion().setFromEuler(rot);
  const pan = new THREE.Vector3(v[0] * M, v[1] * M, 0).applyQuaternion(q);
  let dist = Math.abs(v[2]) * M;
  dist = Math.min(dist, (state.camDist || 4.6) * 1.15);   // stay inside small stages
  const pos = new THREE.Vector3(0, 0, dist).applyQuaternion(q).add(pivot).add(pan);
  pos.y = Math.max(0.1, pos.y);
  const tgt = pivot.add(pan);
  // "both": the routine's camera moves, but always aimed at the dancers
  if (mode === 'both') tgt.lerp(_camAim.set(director.center.x, director.centerY, director.center.z), 0.7);
  placeCamera(pos, tgt, dt);
  return true;
}
// Preferences > Camera > Smoothness: 0 = cuts and moves exactly like D-Player, higher = the camera glides
const _camAim = new THREE.Vector3();
function placeCamera(pos, tgt, dt) {
  const sm = state.config.camSmooth ?? 0.35;
  if (sm <= 0.01 || !director.placed) { camera.position.copy(pos); controls.target.copy(tgt); director.placed = true; return; }
  const k = 1 - Math.exp(-dt / (sm * 0.9));
  camera.position.lerp(pos, k);
  controls.target.lerp(tgt, k);
}
function updateDirector(dt) {
  if (!state.autoCam || director.dragging || performance.now() < director.pauseUntil || camState.t < 1) { director.placed = false; return; }
  // follow the middle of the dancers
  if (state.character && state.character.figs.length) {
    // where the dancers are: their hips (bounding boxes jump around with hair, ears and props on bones,
    // which made the camera shake). Both centre and spread are eased so the camera never jitters.
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const f of state.character.figs) {
      const h = f.retarget && f.retarget.tHips;
      if (h) box.expandByPoint(h.getWorldPosition(v)); else box.expandByPoint(f.wrapper.getWorldPosition(v));
    }
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3());
      const k = Math.min(1, dt * 1.5);
      director.center.x += (c.x - director.center.x) * k;
      director.center.z += (c.z - director.center.z) * k;
      director.centerY = (director.centerY ?? 0.95) + (Math.max(0.5, c.y + 0.1) - (director.centerY ?? 0.95)) * k;
      const span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) + 0.6;
      director.span += (span - director.span) * Math.min(1, dt * 0.8);
    }
  }
  director.centerY = director.centerY ?? 0.95;
  // Preferences > Camera > Camera work: follow the dancers (auto shots), the routine's own camera, or both
  const camMode = state.config.camMode || 'auto';
  if (camMode !== 'follow' && nativeCamera(dt)) return;
  if (camMode === 'own') return;            // no camera in this routine: leave the view where it is
  if (!director.shot || director.t >= director.shot.dur) { director.shot = pickShot(); director.t = 0; }
  director.t += dt;
  const s = director.shot, k0 = director.t / s.dur, k = k0 * k0 * (3 - 2 * k0);
  const lerp = (p) => p[0] + (p[1] - p[0]) * k;
  const D = state.camDist || 4.6;
  // groups need more room; small stages keep the camera inside their walls
  const r = Math.min(D * 1.02, Math.max(lerp(s.r) * D, 1.2 + director.span * 0.9));
  const az = THREE.MathUtils.degToRad(lerp(s.az)), el = THREE.MathUtils.degToRad(lerp(s.el));
  const ty = lerp(s.ty);
  const want = new THREE.Vector3(
    director.center.x + r * Math.cos(el) * Math.sin(az),
    Math.max(0.15, ty + r * Math.sin(el)),
    director.center.z + r * Math.cos(el) * Math.cos(az));
  const tgt = new THREE.Vector3(director.center.x, ty, director.center.z);
  // each shot starts with a cut (like the original D-Player) and then moves smoothly; Smoothness glides instead
  placeCamera(want, tgt, dt);
}
document.querySelectorAll('[data-cam]').forEach((b) => (b.onclick = () => pickView(b.dataset.cam)));

// ---------------------------------------------------------------- free camera: fly anywhere (W A S D, Q / E down / up, drag to look)
const freeCam = { on: false, keys: new Set(), yaw: 0, pitch: 0, drag: null };
function setFreeCam(on) {
  freeCam.on = on;
  $('#freeCamBtn').classList.toggle('on', on);
  if (on) {
    if (state.autoCam) { state.autoCam = false; $('#autocam').classList.remove('on'); dp.setConfig({ autoCam: false }); }
    const dir = new THREE.Vector3().subVectors(controls.target, camera.position).normalize();
    freeCam.yaw = Math.atan2(-dir.x, -dir.z); freeCam.pitch = Math.asin(Math.max(-1, Math.min(1, dir.y)));
    controls.enabled = false; camState.t = 1;
    toast('Free cam: W A S D to move, Q / E down / up, drag to look around, Shift = faster. V or Esc to leave.', 5000);
  } else {
    controls.enabled = true; freeCam.keys.clear();
    // leave the orbit pivot a little in front of the camera
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    controls.target.copy(camera.position).addScaledVector(fwd, 2.5);
  }
}
function updateFreeCam(dt) {
  if (!freeCam.on) return;
  const e = new THREE.Euler(freeCam.pitch, freeCam.yaw, 0, 'YXZ');
  camera.quaternion.setFromEuler(e);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const v = new THREE.Vector3(), K = freeCam.keys;
  if (K.has('w')) v.add(fwd); if (K.has('s')) v.sub(fwd);
  if (K.has('d')) v.add(right); if (K.has('a')) v.sub(right);
  if (K.has('e')) v.y += 1; if (K.has('q')) v.y -= 1;
  if (v.lengthSq()) camera.position.addScaledVector(v.normalize(), dt * (K.has('shift') ? 5 : 1.8));
  controls.target.copy(camera.position).add(fwd);
}
window.addEventListener('keydown', (e) => {
  if (!freeCam.on || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === 'escape' || k === 'v') { setFreeCam(false); e.stopImmediatePropagation(); e.preventDefault(); return; }
  if (['w', 'a', 's', 'd', 'q', 'e', 'shift'].includes(k)) { freeCam.keys.add(k); e.stopImmediatePropagation(); e.preventDefault(); }
}, true);
window.addEventListener('keyup', (e) => { freeCam.keys.delete(e.key.toLowerCase()); if (e.key === 'Shift') freeCam.keys.delete('shift'); }, true);
window.addEventListener('blur', () => freeCam.keys.clear());
renderer.domElement.addEventListener('pointerdown', (e) => { if (freeCam.on && e.button !== 2) freeCam.drag = { x: e.clientX, y: e.clientY }; });
window.addEventListener('pointermove', (e) => {
  if (!freeCam.on || !freeCam.drag) return;
  freeCam.yaw -= (e.clientX - freeCam.drag.x) * 0.004; freeCam.pitch = Math.max(-1.5, Math.min(1.5, freeCam.pitch - (e.clientY - freeCam.drag.y) * 0.004));
  freeCam.drag = { x: e.clientX, y: e.clientY };
});
window.addEventListener('pointerup', () => { freeCam.drag = null; });
renderer.domElement.addEventListener('wheel', (e) => { if (freeCam.on) { const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion); camera.position.addScaledVector(fwd, -Math.sign(e.deltaY) * 0.3); } }, { passive: true });
$('#freeCamBtn').onclick = () => setFreeCam(!freeCam.on);
$('#boneLinkBtn').onclick = () => openBoneLinks();
$('#partsBtn').onclick = () => openParts();
$('#mocapBtn').onclick = () => openMocap();

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
let fpsAcc = 0, fpsN = 0;
function tick() {
  requestAnimationFrame(tick);
  resize();
  const dt = Math.min(clock.getDelta(), 0.1);
  const step = state.playing ? dt * state.speed : 0;
  snow.userData.update(dt);
  updateProps(dt);
  if (state.onFrame) state.onFrame(dt);          // the Animator poses its skeleton before the dancers follow it
  const cur = state.current;
  if (cur && state.character) {
    if (cur.synced && state.musicFile && !state.music.paused && !state.music.ended) {
      // follow the song, but smoothly: the audio clock only updates every few milliseconds (unevenly on
      // Windows), and copying it straight makes fast dances shake. Run on our own clock and steer gently.
      // a song longer than its dance: the dance starts over (instead of freezing on its last pose) until the song ends
      const D = cur.clip.duration;
      const mt = D > 0.5 && state.music.currentTime > D ? state.music.currentTime % D : Math.min(D, state.music.currentTime);
      const drift = mt - cur.action.time;
      if (Math.abs(drift) > 0.25) cur.action.time = mt;                       // seek / start: jump
      else cur.action.time = Math.min(cur.clip.duration, cur.action.time + dt * state.music.playbackRate + drift * Math.min(1, dt * 3));
      cur.mixer.update(0);
    } else cur.mixer.update(step);
    if (!cur.own) {
      cur.src.updateMatrixWorld(true);
      for (const ex of cur.extras || []) {
        if (!ex) continue;
        ex.action.time = Math.min(ex.clip.duration, cur.action.time);   // shorter parts hold their last pose
        ex.mixer.update(0);
        ex.src.updateMatrixWorld(true);
      }
      state.character.figs.forEach((f, i) => {
        const dv = cur.drvs ? cur.drvs[i] : cur.drv;
        if (dv.yCurve) {
          const c = dv.yCurve, x = ((cur.action.time % c.dur) / c.dur) * c.N, k = Math.min(c.N - 1, Math.floor(x)), t = x - k;
          dv.yFix = c.v[k] * (1 - t) + c.v[k + 1] * t;
        }
        f.retarget.apply(dv, 1);
        updateDanceProps(f, dv, cur.src);
        if (dv.fingers) { applyFingers(f, dv.fingers, cur.action.time); f._fingersSet = true; }
        else if (f._fingersSet) { relaxFingers(f, dt); }
        const fm = cur.faceMix && cur.faceMix[i];
        if (fm) { fm.action.time = Math.min(fm.clip.duration, cur.action.time); fm.mixer.update(0); }
      });
      if (state.blendFrom && state.blendT < 1) {
        state.blendT = Math.min(1, state.blendT + dt / 0.35);
        const w = state.blendT * state.blendT * (3 - 2 * state.blendT);
        for (const [b, q, p] of state.blendFrom) { b.quaternion.copy(q.clone().slerp(b.quaternion, w)); b.position.copy(p.clone().lerp(b.position, w)); }
      }
    }
    // keep blob shadow under the hips
    const hips = state.character.retarget.tHips;
    if (hips) { const v = new THREE.Vector3(); hips.getWorldPosition(v); blob.position.x = v.x; blob.position.z = v.z; }
    // a classic routine with no song playing: when it's done, Repeat on = again, off = the next dance
    if ((cur.classic || cur.songDone) && !cur.ended && (!state.musicFromDance || cur.songDone) && step > 0 && cur.action && cur.clip && cur.action.time + step >= cur.clip.duration * 0.999
        && !$('#repeat').classList.contains('on')) danceEnded();
    // shuffle: change dance every 4 loops
    else if (state.shuffle && !cur.classic && cur.action && cur.clip && cur.action.time + step >= cur.clip.duration * 0.999) {
      cur.loops = (cur.loops || 0) + 1;
      if (cur.loops >= 3) nextDance(true);
    }
  }
  if (state.stage && state.stage.userData.update) state.stage.userData.update(performance.now() - state.danceStart);
  if (state.character) for (const f of state.character.figs) if (f.update) f.update(performance.now() - state.danceStart);
  updateFaces(performance.now());
  updatePhysics(dt);
  updateShadowLight();
  if (!freeCam.on) updateDirector(dt);
  updateFreeCam(dt);
  if (camState.t < 1) {
    camState.t = Math.min(1, camState.t + dt / 0.6);
    const k = camState.t * camState.t * (3 - 2 * camState.t);
    camera.position.lerpVectors(camState.from, camState.to, k);
  }
  if (!freeCam.on) controls.update();
  classicHead.position.copy(camera.position).add(new THREE.Vector3(0, 1, 0));
  classicHead.target.position.copy(controls.target);
  classicHead.target.updateMatrixWorld();
  renderFrame();
  // progress (song, or the dance itself when there is no song)
  if (!seeking) {
    const tl = timeline();
    if (tl && tl.dur) {
      seekEl.value = tl.t / tl.dur;
      $('#time').textContent = fmt(tl.t) + ' / ' + fmt(tl.dur);
      seekEl.style.setProperty('--p', (tl.t / tl.dur * 100).toFixed(2) + '%');
    }
    if (seekMode() === 'separate') {
      const d = danceTL();
      if (d) { seek2.value = d.t / d.dur; seek2.style.setProperty('--p', (d.t / d.dur * 100).toFixed(2) + '%'); $('#time2').textContent = '🕺 ' + fmt(d.t) + ' / ' + fmt(d.dur); }
    }
  }
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 1) { if (state.config.showFps) $('#fps').textContent = Math.round(fpsN / fpsAcc) + ' fps'; fpsAcc = 0; fpsN = 0; }
}
const fmt = (s) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '--:--');


// ---------------------------------------------------------------- props: any model placed on the stage
// Props tab: click (or drag into the view) to add; click a prop in the view to select it, drag to move,
// and use the little panel to turn, resize, lift, copy or remove it. Saved and restored with the app.
const propHolder = new THREE.Group(); scene.add(propHolder);
state.props = [];
let propSel = null;
const selBox = new THREE.Box3Helper(new THREE.Box3(), 0xff4f9a); selBox.visible = false; scene.add(selBox);
async function makeProp(item) {
  let obj;
  if (['dsb', 'bsp'].includes(extOf(item.path))) {
    obj = await loadBspStage(new Uint8Array(await dp.readFile(item.path)), { dir: dirOf(item.path), url: toURL, listDir: (p) => dp.listDir(p), quake: extOf(item.path) === 'bsp', reflections: state.config.floorReflect !== false });
  } else if (extOf(item.path) === 'dsz') {
    obj = await loadDszStage(new Uint8Array(await dp.readFile(item.path)), {
      dir: dirOf(item.path), url: toURL, listDir: (p) => dp.listDir(p),
      readText: async (p) => new TextDecoder('euc-kr').decode(await dp.readFile(p)),
    });
  } else obj = (await loadModelFile(item.path)).root;
  const clips = obj.animations || [];
  // sit it on the floor, centred, at a sensible size
  obj.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3());
  const big = Math.max(size.x, size.y, size.z);
  let s = 1;
  if (big > 300) s = 0.01; else if (big > 30) s = 0.1;            // cm / mm files
  obj.scale.multiplyScalar(s);
  obj.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  obj.position.sub(new THREE.Vector3(c.x, box.min.y, c.z));
  obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } if (o.isLight || o.isCamera) o.visible = false; });
  const holder = new THREE.Group();
  markSource(obj, item.path);
  holder.add(obj);
  const p = { item, holder, mixer: null, x: 0, z: 0, y: 0, rot: 0, scale: 1 };
  if (clips.length) { p.mixer = new THREE.AnimationMixer(obj); p.mixer.clipAction(clips[0]).play(); }
  return p;
}
function placeProp(p) {
  p.holder.position.set(p.x, p.y, p.z);
  p.holder.rotation.set(0, THREE.MathUtils.degToRad(p.rot), 0);
  p.holder.scale.setScalar(p.scale);
}
function saveProps() {
  dp.setConfig({ props: state.props.map((p) => ({ path: p.item.path, x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3), rot: +p.rot.toFixed(1), scale: +p.scale.toFixed(3) })) });
}
async function addProp(item, at = null, opts = {}) {
  busy(true, 'Adding prop…');
  try {
    const p = await makeProp(item);
    const n = state.props.length;
    p.x = at ? at.x : (n % 2 ? 1 : -1) * (1.4 + 0.5 * Math.floor(n / 2));
    p.z = at ? at.z : -0.8;
    Object.assign(p, opts);
    placeProp(p);
    propHolder.add(p.holder);
    state.props.push(p);
    if (!opts.quiet) { selectProp(p); saveProps(); }
    return p;
  } catch (e) { console.error(e); toast('Could not load prop: ' + e.message, 6000); }
  finally { busy(false); }
}
function removeProp(p) {
  propHolder.remove(p.holder);
  state.props = state.props.filter((x) => x !== p);
  if (propSel === p) selectProp(null);
  saveProps();
}
const propPanel = document.createElement('div');
propPanel.id = 'propPanel';
propPanel.innerHTML = `<div class="ttl"><b id="ppName"></b><button id="ppClose" title="Done">✕</button></div>
  <label>Turn <input id="ppRot" type="range" min="-180" max="180" step="1"></label>
  <label>Size <input id="ppScale" type="range" min="-2.3" max="2.3" step="0.01"></label>
  <label>Height <input id="ppY" type="range" min="-1" max="4" step="0.01"></label>
  <div class="row"><button id="ppCopy">Copy</button><button id="ppReset">Reset</button><button id="ppDel">Remove</button></div>
  <small>Drag it in the view to move · Del removes</small>`;
document.querySelector('main').appendChild(propPanel);
function selectProp(p) {
  propSel = p;
  propPanel.classList.toggle('show', !!p);
  selBox.visible = !!p;
  if (!p) return;
  $('#ppName').textContent = p.item.name;
  $('#ppRot').value = p.rot; $('#ppScale').value = Math.log(p.scale); $('#ppY').value = p.y;
}
$('#ppRot').oninput = (e) => { if (propSel) { propSel.rot = +e.target.value; placeProp(propSel); saveProps(); } };
$('#ppScale').oninput = (e) => { if (propSel) { propSel.scale = Math.exp(+e.target.value); placeProp(propSel); saveProps(); } };
$('#ppY').oninput = (e) => { if (propSel) { propSel.y = +e.target.value; placeProp(propSel); saveProps(); } };
$('#ppClose').onclick = () => selectProp(null);
$('#ppDel').onclick = () => propSel && removeProp(propSel);
$('#ppReset').onclick = () => { if (propSel) { Object.assign(propSel, { rot: 0, scale: 1, y: 0 }); placeProp(propSel); selectProp(propSel); saveProps(); } };
$('#ppCopy').onclick = async () => { if (propSel) { const s = propSel; await addProp(s.item, new THREE.Vector3(s.x + 0.6, 0, s.z + 0.3), { rot: s.rot, scale: s.scale, y: s.y }); } };
window.addEventListener('keydown', (e) => {
  if (!propSel || e.target.tagName === 'INPUT') return;
  if (e.key === 'Delete' || e.key === 'Backspace') { removeProp(propSel); e.preventDefault(); }
});
function updateProps(dt) {
  for (const p of state.props) if (p.mixer) p.mixer.update(dt);
  if (propSel) { selBox.box.setFromObject(propSel.holder); }
}
async function restoreProps() {
  for (const s of state.config.props || []) {
    const it = (state.lib.props || []).find((x) => x.path === s.path);
    if (it) await addProp(it, new THREE.Vector3(s.x, 0, s.z), { y: s.y || 0, rot: s.rot || 0, scale: s.scale || 1, quiet: true });
  }
}

const ray = new THREE.Raycaster();
// ---------------------------------------------------------------- texture editor
// Edit mode (✎ button or E): click a character, the stage or a prop, pick one of its textures and replace it with
// any picture. The change is remembered for that model; "Save into D-Player" also writes it into the model's own
// texture file (the original is kept as .bak) so the classic D-Player shows it too.
// ---------------------------------------------------------------- HD textures (AI upscale when loading, files untouched)
// The texture keeps its object (faces, animated pictures and "Classic look" copies all share it); only its picture
// is swapped for a bigger one, and swapped back when HD is turned off.
function hdScale() { const v = state.config.hdTex ?? 'off'; return v === 'off' ? 0 : +v || 0; }
const hdQueue = [];
let hdBusy = false, hdDone = 0, hdTotal = 0;
function texturesOf(obj) {
  const set = new Set();
  obj.traverse((o) => {
    if (!o.isMesh) return;
    for (const mats of [lookMats.get(o), o.material]) for (const m of [].concat(mats || [])) {
      if (!m) continue;
      if (m.map) set.add(m.map);
      if (m.userData.origMap) set.add(m.userData.origMap);
      if (m.userData.face) for (const t of m.userData.face.frames) set.add(t);
      if (m.userData.allMaps) for (const t of m.userData.allMaps) set.add(t);
    }
  });
  return [...set].filter((t) => t && !t.isCompressedTexture && !t.isRenderTargetTexture && !(t.userData && t.userData.edited));
}
function queueHD(obj) {
  if (!hdScale()) return;
  hdQueue.push(obj);
  runHD();
}
async function runHD() {
  if (hdBusy) return;
  hdBusy = true;
  while (hdQueue.length) {
    const obj = hdQueue.shift();
    // pictures load a moment after the model; give them time
    let texs = [];
    for (let i = 0; i < 40; i++) {
      texs = texturesOf(obj);
      if (texs.every((t) => t.image && (t.image.width || t.image.data))) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const todo = texs.filter((t) => { const im = t.image; return im && im.width && !t.userData.hdLo && Math.max(im.width, im.height) <= 512 && Math.max(im.width, im.height) >= 8; });
    hdTotal += todo.length;
    for (const t of todo) {
      if (!hdScale()) break;
      try { await makeHD(t); } catch (e) { console.warn('HD texture', e); if (/wasm|webgpu|backend|fetch|Worker/i.test(e.message)) { hdQueue.length = 0; toast('HD textures are not available: ' + e.message, 6000); break; } }
      hdDone++;
      if (hdTotal > 1) toast(`Making HD textures… ${hdDone} / ${hdTotal}`, 1500);
    }
  }
  if (hdTotal) toast(`HD textures ready${lastBackend ? ' (' + (lastBackend === 'webgpu' ? 'graphics card' : 'processor') + ')' : ''}`, 1800);
  hdDone = hdTotal = 0;
  hdBusy = false;
}
// the texture's own picture as a canvas, as stored (no flipping)
function rawCanvas(im) {
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (im.data && !(im instanceof HTMLCanvasElement)) {
    const n = im.width * im.height * 4;
    let d = im.data;
    if (d.length === im.width * im.height * 3) { const e = new Uint8ClampedArray(n); for (let i = 0, j = 0; i < n; i += 4, j += 3) { e[i] = d[j]; e[i + 1] = d[j + 1]; e[i + 2] = d[j + 2]; e[i + 3] = 255; } d = e; }
    g.putImageData(new ImageData(new Uint8ClampedArray(d.buffer, d.byteOffset, n), im.width, im.height), 0, 0);
  } else g.drawImage(im, 0, 0);
  return c;
}
async function makeHD(t) {
  const scale = hdScale(), model = state.config.hdModel || 'anime';
  const src = rawCanvas(t.image);
  const key = pictureKey(src, `_${model}_x${scale}`);
  let big = null;
  const cached = await dp.hdGet(key);
  if (cached) {
    const bmp = await createImageBitmap(new Blob([cached]));
    big = document.createElement('canvas'); big.width = bmp.width; big.height = bmp.height; big.getContext('2d').drawImage(bmp, 0, 0);
  } else {
    big = await upscaleCanvas(src, scale, model);
    big.toBlob(async (b) => { try { await dp.hdPut(key, new Uint8Array(await b.arrayBuffer())); } catch (e) { /* cache is optional */ } }, 'image/png');
  }
  if (t.userData.hdLo) return;
  t.userData.hdLo = { image: t.image };
  if (t.isDataTexture) {
    const d = big.getContext('2d').getImageData(0, 0, big.width, big.height);
    t.image = { data: new Uint8Array(d.data.buffer), width: big.width, height: big.height };
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  } else t.image = big;
  t.anisotropy = Math.max(t.anisotropy || 1, 8);
  t.needsUpdate = true;
}
function undoHD(obj) {
  for (const t of texturesOf(obj)) if (t.userData.hdLo) { t.image = t.userData.hdLo.image; delete t.userData.hdLo; t.needsUpdate = true; }
}
// Preferences changed: put the originals back everywhere, then redo with the new setting
function refreshHD() {
  hdQueue.length = 0;
  const objs = [];
  for (const h of [charHolder, stageHolder, propHolder]) h.traverse((o) => { if (o.userData && o.userData.dpSource) objs.push(o); });
  for (const o of objs) undoHD(o);
  for (const o of objs) queueHD(o);
}
// the size a texture file had before any HD upscale
function origSize(slot) {
  const orig = slot.mat.userData.origMap || slot.mat.map;
  const im = orig && ((orig.userData.hdLo && orig.userData.hdLo.image) || orig.image);
  return [(im && im.width) || 256, (im && im.height) || 256];
}
// size to write a picture into a D-Player texture file: the edited size when it's a power of two up to 2048,
// otherwise the file's own size (old D-Player wants power-of-two textures)
function fileSize(slot, pic) {
  const p2 = (n) => n >= 8 && n <= 2048 && (n & (n - 1)) === 0;
  if (pic && p2(pic.width) && p2(pic.height)) return [pic.width, pic.height];
  return origSize(slot);
}

const texEdit = { on: false, target: null, slots: [], sel: -1 };
function sourceOf(o) { while (o) { if (o.userData && o.userData.dpSource) return o; o = o.parent; } return null; }
function markSource(obj, file) {
  if (!obj || !file) return obj;
  obj.userData.dpSource = file;
  applyTexEdits(obj);
  queueHD(obj);
  return obj;
}
// every texture slot of a model, in a stable order (mesh order, then material order)
function texSlots(obj) {
  const out = [], seen = new Set();
  let mi = 0;
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const orig = lookMats.get(o) || o.material;
    const arr = Array.isArray(orig) ? orig : [orig];
    arr.forEach((m, k) => {
      if (m && !seen.has(m)) {
        seen.add(m);
        const file = m.userData.texFile || '';
        const nm = (file ? file.split(/[\\/]/).pop() : '') || (m.map && m.map.name) || m.name || o.name || 'texture';
        out.push({ key: mi + ':' + k, mesh: o, index: k, mat: m, name: nm });
      }
    });
    mi++;
  });
  return out;
}
function setSlotMap(slot, tex, lock = true) {
  const apply = (m) => { if (!m) return; m.map = tex; m.userData.lockMap = lock; if (m.color && tex) m.color.set(0xffffff); m.needsUpdate = true; };
  apply(slot.mat);
  // the "Classic look" / "Light On" copies of the material
  const cur = slot.mesh.material;
  const arr = Array.isArray(cur) ? cur : [cur];
  if (arr[slot.index] && arr[slot.index] !== slot.mat) apply(arr[slot.index]);
}
// any picture file -> canvas (top row first)
async function decodePicture(path) {
  const buf = new Uint8Array(await dp.readFile(path));
  const isImg = (buf[0] === 0xff && buf[1] === 0xd8) || (buf[0] === 0x42 && buf[1] === 0x4d) || (buf[0] === 0x89 && buf[1] === 0x50) || (buf[0] === 0x47 && buf[1] === 0x49) || (buf[0] === 0x52 && buf[1] === 0x49);
  const c = document.createElement('canvas');
  if (isImg) {
    const bmp = await createImageBitmap(new Blob([buf]));
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
  } else {
    const d = new TGALoader().parse(buf.buffer);
    c.width = d.width; c.height = d.height;
    const id = new ImageData(new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.width * d.height * 4), d.width, d.height);
    const t = document.createElement('canvas'); t.width = d.width; t.height = d.height; t.getContext('2d').putImageData(id, 0, 0);
    const g = c.getContext('2d');
    if (d.flipY === false) { g.translate(0, d.height); g.scale(1, -1); }
    g.drawImage(t, 0, 0);
  }
  return c;
}
function textureFromCanvas(c, like) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = like ? (like.userData && like.userData.preFlipped ? true : like.flipY !== false) : true;
  if (like) { t.wrapS = like.wrapS; t.wrapT = like.wrapT; }
  else t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.userData.edited = true;
  return t;
}
async function replaceSlot(slot, path, remember = true) {
  const old = slot.origMap !== undefined ? slot.origMap : slot.mat.map;
  if (slot.mat.userData.origMap === undefined) slot.mat.userData.origMap = slot.mat.map || null;
  const c = await decodePicture(path);
  setSlotMap(slot, textureFromCanvas(c, slot.mat.userData.origMap || old));
  slot.mat.userData.editFile = path;
  if (remember) saveTexEdit(slot, path);
}
function resetSlot(slot) {
  if (slot.mat.userData.origMap === undefined) return;
  setSlotMap(slot, slot.mat.userData.origMap, false);
  delete slot.mat.userData.editFile;
  saveTexEdit(slot, null);
}
function saveTexEdit(slot, path) {
  const src = texEdit.target && texEdit.target.userData.dpSource;
  if (!src) return;
  const all = Object.assign({}, state.config.texEdits || {});
  const m = Object.assign({}, all[src] || {});
  if (path) m[slot.key] = path; else delete m[slot.key];
  if (Object.keys(m).length) all[src] = m; else delete all[src];
  state.config.texEdits = all;
  dp.setConfig({ texEdits: all });
}
async function applyTexEdits(obj) {
  const m = (state.config.texEdits || {})[obj.userData.dpSource];
  if (!m) return;
  const slots = texSlots(obj);
  for (const [key, file] of Object.entries(m)) {
    const s = slots.find((x) => x.key === key);
    if (s) { try { await replaceSlot(s, file, false); } catch (e) { console.warn('texture edit', file, e); } }
  }
}
// thumbnails
function texThumb(tex, size = 56) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#2a3050'; g.fillRect(0, 0, size, size);
  const im = tex && tex.image;
  if (!im || !im.width) return c;
  try {
    let src = im;
    if (im.data && !(im instanceof HTMLCanvasElement)) {
      const t = document.createElement('canvas'); t.width = im.width; t.height = im.height;
      t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data.buffer, im.data.byteOffset, im.width * im.height * 4), im.width, im.height), 0, 0);
      src = t;
    }
    if (tex.userData && tex.userData.preFlipped) { g.translate(0, size); g.scale(1, -1); }
    g.drawImage(src, 0, 0, size, size);
  } catch (e) { /* not drawable */ }
  return c;
}
function texToCanvas(tex, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const src = texThumb(tex, 1);   // validity check only
  const im = tex.image;
  let s = im;
  if (im.data && !(im instanceof HTMLCanvasElement)) {
    s = document.createElement('canvas'); s.width = im.width; s.height = im.height;
    s.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data.buffer, im.data.byteOffset, im.width * im.height * 4), im.width, im.height), 0, 0);
  }
  const g = c.getContext('2d');
  if (tex.userData && tex.userData.preFlipped) { g.translate(0, h); g.scale(1, -1); }
  g.drawImage(s, 0, 0, w, h);
  g.setTransform(1, 0, 0, 1, 0, 0);     // leave the canvas ready for normal drawing
  return src && c;
}
// encoders for writing back in the original file's format
function encodeTGA(c) {
  const w = c.width, h = c.height, px = c.getContext('2d').getImageData(0, 0, w, h).data;
  const out = new Uint8Array(18 + w * h * 4);
  out[2] = 2; out[12] = w & 255; out[13] = w >> 8; out[14] = h & 255; out[15] = h >> 8; out[16] = 32; out[17] = 8;
  let o = 18;
  for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; out[o++] = px[i + 2]; out[o++] = px[i + 1]; out[o++] = px[i]; out[o++] = px[i + 3]; }
  return out;
}
function encodeBMP(c) {
  const w = c.width, h = c.height, px = c.getContext('2d').getImageData(0, 0, w, h).data;
  const row = (w * 3 + 3) & ~3, size = 54 + row * h;
  const out = new Uint8Array(size), dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d; dv.setUint32(2, size, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true);
  dv.setInt32(18, w, true); dv.setInt32(22, h, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true); dv.setUint32(34, row * h, true);
  for (let y = 0; y < h; y++) { let o = 54 + (h - 1 - y) * row; for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; out[o++] = px[i + 2]; out[o++] = px[i + 1]; out[o++] = px[i]; } }
  return out;
}
async function encodeFor(file, c) {
  const ext = extOf(file);
  if (ext === 'tga') return encodeTGA(c);
  if (ext === 'bmp') return encodeBMP(c);
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
    const blob = await new Promise((r) => c.toBlob(r, ext === 'png' ? 'image/png' : 'image/jpeg', 0.93));
    return new Uint8Array(await blob.arrayBuffer());
  }
  throw new Error('.' + ext + ' textures cannot be written');
}
async function saveSlotToFile(slot) {
  const file = slot.mat.userData.texFile;
  if (!file) { toast('This texture is inside the model file, so it can only be replaced in D-Player FX', 5000); return; }
  const src = await decodePicture(slot.mat.userData.editFile);
  const [ow, oh] = fileSize(slot, src);
  const c = document.createElement('canvas'); c.width = ow; c.height = oh;
  c.getContext('2d').drawImage(src, 0, 0, ow, oh);
  await dp.saveTexture(file, await encodeFor(file, c));
  saveTexEdit(slot, null);           // the file itself has it now
  toast('Saved into ' + file.split(/[\\/]/).slice(-2).join('/') + ' (original kept as .bak)', 5000);
}
const texPanel = document.createElement('div');
texPanel.id = 'texPanel';
texPanel.innerHTML = `<div class="ttl"><b>✎ Texture editor</b><button id="tpClose" title="Leave edit mode (E)">✕</button></div>
  <div id="tpHint">Click a character, the stage or a prop to pick it.</div>
  <div id="tpModel"></div><div id="tpGrid"></div>
  <div id="tpSel" hidden><div class="big"></div><div class="nm"></div>
    <button id="tpEdit" class="wide pri" title="Paint on this texture: layers, brushes, selections, colours…">🖌 Edit picture…</button>
    <div class="row"><button id="tpReplace">Replace…</button><button id="tpReset">Reset</button></div>
    <div class="row"><button id="tpSave" title="Write the new picture into the model's texture file, so D-Player shows it too">Save into D-Player</button><button id="tpRestore" title="Put back the original file (.bak)">Restore file</button></div>
    <button id="tpExport" class="wide">Export picture…</button>
  </div>
  <button id="tpNewStage" class="wide" hidden title="Keep the original stage as it is and save a copy with your textures">💾 Save as new stage…</button>
  <button id="tpUpscale" class="wide" hidden title="Make every texture sharper with AI and save the result as a new stage / character (the original stays as it is)">⬆ Upscale textures (AI)…</button><input type="file" id="tpFile" accept="image/*,.tga,.bmp" hidden>`;
$('main').appendChild(texPanel);
function setTexEdit(on) {
  texEdit.on = on;
  document.body.classList.toggle('texedit', on);
  texPanel.classList.toggle('show', on);
  const b = $('#texEditBtn'); if (b) b.classList.toggle('on', on);
  if (on) { if (propSel) selectProp(null); toast('Edit mode: click what you want to re-texture', 2500); }
  else { texEdit.target = null; texEdit.sel = -1; selBox.visible = false; }
  renderTexPanel();
}
function renderTexPanel() {
  const t = texEdit.target;
  $('#tpHint').hidden = !!t;
  $('#tpModel').textContent = t ? (t.userData.dpSource || '').split(/[\\/]/).pop() : '';
  const grid = $('#tpGrid'); grid.innerHTML = '';
  texEdit.slots.forEach((s, i) => {
    const d = document.createElement('button');
    d.className = 'slot' + (i === texEdit.sel ? ' on' : '') + (s.mat.userData.editFile ? ' edited' : '');
    d.title = s.name;
    d.appendChild(texThumb(s.mat.map));
    d.onclick = () => { texEdit.sel = i; renderTexPanel(); flashSlot(s); };
    grid.appendChild(d);
  });
  $('#tpNewStage').hidden = !(t && t === state.stage);
  $('#tpUpscale').hidden = !(t && upscaleSource(t));
  $('#tpNewStage').disabled = !(t && texEdit.slots.some((x) => x.mat.userData.editFile));
  const s = texEdit.slots[texEdit.sel];
  $('#tpSel').hidden = !s;
  if (!s) return;
  const big = $('#tpSel .big'); big.innerHTML = ''; big.appendChild(texThumb(s.mat.map, 150));
  $('#tpSel .nm').textContent = s.name + (s.mat.userData.editFile ? '  →  ' + s.mat.userData.editFile.split(/[\\/]/).pop() : '');
  $('#tpReset').disabled = !s.mat.userData.editFile;
  $('#tpSave').disabled = !s.mat.userData.editFile || !s.mat.userData.texFile;
  $('#tpRestore').disabled = !s.mat.userData.texFile;
}
function flashSlot(s) {
  const mats = [s.mat];
  const cur = Array.isArray(s.mesh.material) ? s.mesh.material[s.index] : s.mesh.material;
  if (cur && cur !== s.mat) mats.push(cur);
  const keep = mats.map((m) => m.color && m.color.clone());
  let n = 0;
  const iv = setInterval(() => {
    mats.forEach((m, i) => { if (m.color) m.color.copy(n % 2 ? keep[i] : new THREE.Color(0xff6fb0)); });
    if (++n >= 4) { clearInterval(iv); mats.forEach((m, i) => m.color && m.color.copy(keep[i])); }
  }, 140);
}
function pickTexTarget(e) {
  const r = canvas.getBoundingClientRect();
  let x = ((e.clientX - r.left) / r.width) * 2 - 1;
  if (state.mirror) x = -x;
  ray.setFromCamera(new THREE.Vector2(x, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const objs = [charHolder, propHolder];
  if (stageHolder.visible) objs.push(stageHolder);
  const hits = ray.intersectObjects(objs, true).filter((h) => h.object.isMesh && h.object.visible && h.object !== shadowCatcher);
  if (!hits.length) return;
  const h = hits[0];
  const src = sourceOf(h.object);
  if (!src) { toast('This object has no editable textures', 2000); return; }
  if (texEdit.target !== src) { texEdit.target = src; texEdit.slots = texSlots(src); }
  const k = h.face && h.face.materialIndex != null && Array.isArray(h.object.material) ? h.face.materialIndex : 0;
  const orig = lookMats.get(h.object) || h.object.material;
  const m = Array.isArray(orig) ? orig[k] : orig;
  texEdit.sel = texEdit.slots.findIndex((s) => s.mat === m);
  renderTexPanel();
  if (texEdit.sel >= 0) flashSlot(texEdit.slots[texEdit.sel]);
}
canvas.addEventListener('pointerdown', (e) => {
  if (!texEdit.on || e.button !== 0) return;
  // a click (not a drag) picks; dragging still turns the camera
  const sx = e.clientX, sy = e.clientY;
  const up = (u) => { canvas.removeEventListener('pointerup', up); if (Math.hypot(u.clientX - sx, u.clientY - sy) < 5) pickTexTarget(u); };
  canvas.addEventListener('pointerup', up);
  e.stopImmediatePropagation();    // no dancer / prop dragging while editing
}, true);
$('#tpClose').onclick = () => setTexEdit(false);
$('#tpReplace').onclick = () => $('#tpFile').click();
$('#tpFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  const s = texEdit.slots[texEdit.sel];
  if (!f || !s) return;
  try { await replaceSlot(s, dp.pathForFile(f)); renderTexPanel(); toast('Texture replaced', 1500); }
  catch (err) { toast('Could not read that picture: ' + err.message, 5000); }
};
$('#tpReset').onclick = () => { const s = texEdit.slots[texEdit.sel]; if (s) { resetSlot(s); renderTexPanel(); } };
$('#tpSave').onclick = async () => { const s = texEdit.slots[texEdit.sel]; if (s) { try { await saveSlotToFile(s); renderTexPanel(); } catch (err) { toast('Could not save: ' + err.message, 6000); } } };
$('#tpRestore').onclick = async () => {
  const s = texEdit.slots[texEdit.sel];
  if (!s || !s.mat.userData.texFile) return;
  if (await dp.restoreTexture(s.mat.userData.texFile)) toast('Original file restored - reload the model to see it', 4000);
  else toast('There is no saved original (.bak) for this texture', 3000);
};
$('#tpExport').onclick = () => {
  const s = texEdit.slots[texEdit.sel];
  const im = s && s.mat.map && s.mat.map.image;
  if (!im || !im.width) return;
  const c = texToCanvas(s.mat.map, im.width, im.height);
  c.toBlob((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = s.name.replace(/\.[^.]+$/, '') + '.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/png');
};
$('#texEditBtn').onclick = () => setTexEdit(!texEdit.on);
$('#tpEdit').onclick = () => { const s = texEdit.slots[texEdit.sel]; if (s) editSlotPicture(s); };
$('#tpNewStage').onclick = () => saveAsNewStage();
$('#tpUpscale').onclick = () => upscaleAsNew(texEdit.target);

// ---------------------------------------------------------------- "Upscale textures (AI)": a sharper copy as a new stage / character
// the model file whose folder can be copied (a classic stage / character in its own folder)
function upscaleSource(obj) {
  const f = obj && obj.userData.dpSource;
  if (!f) return null;
  const n = f.replace(/\\/g, '/').toLowerCase(), r = state.lib.root.replace(/\\/g, '/').toLowerCase();
  if (!(n.startsWith(r + '/stages/') || n.startsWith(r + '/characters/'))) return null;
  return n.split('/').length >= r.split('/').length + 3 ? f : null;     // inside its own folder
}
async function upscaleAsNew(obj) {
  const file = upscaleSource(obj);
  if (!file) { toast('Only stages and characters in their own D-Player folder can be upscaled', 3500); return; }
  const isStage = obj === state.stage;
  const base = file.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  const ans = await askUpscale(isStage ? 'stage' : 'character', base + ' HD');
  if (!ans) return;
  busy(true, 'Copying…');
  try {
    const r = await dp.cloneStage(file, ans.name);
    const dir = r.dir.replace(/\\/g, '/');
    // every picture in the copied folder (not the list icon), up to 512 px: bigger ones are sharp enough
    const pics = r.files.filter((f) => /\.(jpe?g|png|tga|bmp)$/i.test(f) && !(f.indexOf('/') < 0 && /\.bmp$/i.test(f)));
    let done = 0, made = 0;
    for (const rel of pics) {
      busy(true, `Upscaling textures with AI… ${++done} / ${pics.length}`);
      try {
        const src = await decodePicture(dir + '/' + rel);
        const w = src.width, h = src.height;
        if (Math.max(w, h) > 512 || Math.min(w, h) < 8) continue;
        const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(src, 0, 0);
        let k = ans.scale;
        while (k > 1 && Math.max(w, h) * k > 2048) k /= 2;      // D-Player: at most 2048
        if (k < 2) continue;
        const big = await upscaleCanvas(c, k, ans.model);
        await dp.writeFile(dir + '/' + rel, await encodeFor(rel, big));
        made++;
      } catch (e) { console.warn('upscale', rel, e); }
    }
    state.lib = await dp.scan(); renderLists();
    busy(false);
    const list = isStage ? state.lib.stages : state.lib.characters;
    const item = list.find((x) => x.path.replace(/\\/g, '/').toLowerCase() === r.main.replace(/\\/g, '/').toLowerCase());
    if (item) { if (isStage) await loadStage(item); else await loadCharacter(item); }
    setTexEdit(false);
    toast(`Saved "${ans.name}" with ${made} sharper texture${made === 1 ? '' : 's'}. The original ${isStage ? 'stage' : 'character'} is unchanged.`, 6000);
  } catch (err) { busy(false); toast('Could not upscale: ' + err.message, 7000); }
}
function askUpscale(what, value) {
  return new Promise((res) => {
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    const d = document.createElement('div'); d.className = 'askbox';
    d.innerHTML = `<div class="dlg"><b>Upscale textures (AI)</b>
      <label>Name of the new ${what}<input type="text" class="nm" value="${esc(value)}" spellcheck="false"></label>
      <label>Sharper by <select class="sc"><option value="2">2× (bigger textures, quicker)</option><option value="4" selected>4× (sharpest)</option></select></label>
      <label>Style <select class="md"><option value="anime">Painted / anime (cleaner)</option><option value="general">Photo / general (more detail)</option></select></label>
      <small style="opacity:.7">The ${what} is copied and every texture in the copy is made sharper. Nothing in the original changes.</small>
      <div class="ft"><button data-x>Cancel</button><button data-ok>Upscale</button></div></div>`;
    document.body.appendChild(d);
    const inp = d.querySelector('.nm'); inp.focus(); inp.select();
    const done = (ok) => { const v = { name: inp.value.trim(), scale: +d.querySelector('.sc').value, model: d.querySelector('.md').value }; d.remove(); res(ok && v.name ? v : null); };
    d.querySelector('[data-ok]').onclick = () => done(true);
    d.querySelector('[data-x]').onclick = () => done(false);
    d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
  });
}

// ---------------------------------------------------------------- picture editor for one texture slot
// the mesh's UV triangles that use this slot's material (drawn as a guide in the editor)
function slotUVs(s) {
  const g = s.mesh.geometry, uv = g && g.attributes.uv;
  if (!uv) return null;
  const idx = g.index, n = idx ? idx.count : uv.count;
  const groups = Array.isArray(s.mesh.material) && g.groups.length ? g.groups.filter((x) => x.materialIndex === s.index) : [{ start: 0, count: n }];
  const out = [];
  for (const gr of groups) {
    for (let i = gr.start; i + 2 < Math.min(n, gr.start + gr.count); i += 3) {
      for (let k = 0; k < 3; k++) { const v = idx ? idx.getX(i + k) : i + k; out.push(uv.getX(v), uv.getY(v)); }
      if (out.length > 1.2e6) break;
    }
  }
  return new Float32Array(out);
}
const safeName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'texture';
function editSlotPicture(s) {
  const tex = s.mat.map;
  const im = tex && tex.image;
  if (tex && (!im || !im.width)) { toast('This texture is still loading - try again in a moment', 2500); return; }
  const w = (im && im.width) || 512, h = (im && im.height) || 512;
  let start;
  if (im && im.width) start = texToCanvas(tex, w, h);
  else { start = document.createElement('canvas'); start.width = w; start.height = h; const g = start.getContext('2d'); g.fillStyle = '#' + (s.mat.color ? s.mat.color.getHexString() : 'ffffff'); g.fillRect(0, 0, w, h); }
  if (s.mat.userData.origMap === undefined) s.mat.userData.origMap = s.mat.map || null;
  const prevMap = s.mat.map, prevLock = s.mat.userData.lockMap;
  // one live texture, refreshed while painting
  let live = document.createElement('canvas'); live.width = w; live.height = h;
  let liveTex = textureFromCanvas(live, s.mat.userData.origMap || prevMap);
  let shown = false;
  // the picture got a new size (upscaled in the editor): a new live texture of that size
  const fitLive = (c) => {
    if (c.width === live.width && c.height === live.height) return;
    live = document.createElement('canvas'); live.width = c.width; live.height = c.height;
    const old = liveTex; liveTex = textureFromCanvas(live, s.mat.userData.origMap || prevMap);
    if (shown) { setSlotMap(s, liveTex); old.dispose(); }
  };
  const target = texEdit.target;
  openImageEditor({
    image: start, name: s.name, uv: slotUVs(s),
    doc: s.mat.userData.editDoc && s.mat.userData.editDoc.layers && s.mat.userData.editDoc.layers.every((l) => l.c instanceof HTMLCanvasElement) ? s.mat.userData.editDoc : null,
    readPicture: (f) => decodePicture(dp.pathForFile(f)),
    upscale: (c, k) => upscaleCanvas(c, k, state.config.hdModel || 'anime'),
    onLive: (c) => {
      fitLive(c);
      const g = live.getContext('2d'); g.clearRect(0, 0, live.width, live.height); g.drawImage(c, 0, 0);
      liveTex.needsUpdate = true;
      if (!shown) { setSlotMap(s, liveTex); shown = true; }
    },
    onApply: async (c, doc) => {
      // keep the result as a picture file in D-Player/TextureEdits, remembered for this model like "Replace…"
      const model = (target && target.userData.dpSource) || 'model';
      const base = model.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
      const file = state.lib.root + '/TextureEdits/' + safeName(base) + '/' + safeName(s.key.replace(':', '-') + ' ' + s.name.replace(/\.[^.]+$/, '')) + '.png';
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      const saved = await dp.writeFile(file, new Uint8Array(await blob.arrayBuffer()));
      fitLive(c);
      const g = live.getContext('2d'); g.clearRect(0, 0, live.width, live.height); g.drawImage(c, 0, 0); liveTex.needsUpdate = true;
      setSlotMap(s, liveTex); shown = true;
      s.mat.userData.editFile = saved;
      s.mat.userData.editDoc = doc;
      if (texEdit.target === target) saveTexEdit(s, saved);
      else { const keep = texEdit.target; texEdit.target = target; saveTexEdit(s, saved); texEdit.target = keep; }
      renderTexPanel();
    },
    onCancel: () => { if (shown) setSlotMap(s, prevMap, !!prevLock); renderTexPanel(); },
  });
}

// ---------------------------------------------------------------- save the edited stage as a new stage
async function saveAsNewStage() {
  const stage = state.stage, file = state.stageFile;
  if (!stage || !file) return;
  const edited = texSlots(stage).filter((s) => s.mat.userData.editFile);
  if (!edited.length) { toast('Change a texture of the stage first', 2500); return; }
  const oldName = (state.lib.stages.find((x) => x.path === file) || {}).name || file.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  const name = await askText('Save as new stage', 'Name of the new stage', oldName + ' 2');
  if (!name) return;
  busy(true, 'Saving the new stage…');
  try {
    const root = state.lib.root.replace(/\\/g, '/').toLowerCase();
    const inStages = file.replace(/\\/g, '/').toLowerCase().startsWith(root + '/stages/');
    const allFiles = edited.every((s) => s.mat.userData.texFile);
    let newMain;
    if (inStages && allFiles) {
      // classic stage: copy its folder and write the new pictures over the copied texture files (same format and size)
      const r = await dp.cloneStage(file, name);
      const norm = (p) => p.replace(/\\/g, '/');
      for (const s of edited) {
        const tf = norm(s.mat.userData.texFile);
        const rel = tf.slice(norm(r.srcDir).length);
        const src = await decodePicture(s.mat.userData.editFile);
        const [ow, oh] = fileSize(s, src);
        const c = document.createElement('canvas'); c.width = ow; c.height = oh;
        c.getContext('2d').drawImage(src, 0, 0, ow, oh);
        await dp.writeFile(norm(r.dir) + rel, await encodeFor(tf, c));
      }
      newMain = r.main;
    } else {
      // 3D stage (or textures inside the model file): write the whole stage, textures and all, as a .glb in Stages3D
      const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
      const copy = stage.clone(true);
      // plain copies of the materials: nothing of D-Player FX's own bookkeeping goes into the file
      const clean = (m) => { if (!m) return m; const c = m.clone(); c.userData = {}; if (c.map) { c.map = c.map.clone(); c.map.userData = {}; } return c; };
      copy.traverse((o) => {
        o.userData = {};
        if (o.isMesh) { const orig = lookMats.get(o) || o.material; o.material = Array.isArray(orig) ? orig.map(clean) : clean(orig); }
        if (o.isPoints || o.isLight || o.isCamera) o.visible = false;
      });
      copy.scale.set(1, 1, 1); copy.position.set(0, 0, 0); copy.rotation.set(0, 0, 0);
      const glb = await new GLTFExporter().parseAsync(copy, { binary: true, onlyVisible: true });
      newMain = await dp.writeFile(state.lib.root + '/Stages3D/' + safeName(name) + '.glb', new Uint8Array(glb));
    }
    // the original stage goes back to its own textures
    const all = Object.assign({}, state.config.texEdits || {}); delete all[file];
    state.config.texEdits = all; dp.setConfig({ texEdits: all });
    state.lib = await dp.scan(); renderLists();
    const item = state.lib.stages.find((x) => x.path.replace(/\\/g, '/').toLowerCase() === newMain.replace(/\\/g, '/').toLowerCase());
    busy(false);
    if (item) { await loadStage(item); texEdit.target = null; texEdit.slots = []; texEdit.sel = -1; renderTexPanel(); }
    toast('Saved as the new stage "' + name + '". The original stage is unchanged.', 5000);
  } catch (err) { busy(false); toast('Could not save the stage: ' + err.message, 7000); }
}
// small "type a name" dialog
function askText(title, label, value) {
  return new Promise((res) => {
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    const d = document.createElement('div'); d.className = 'askbox';
    d.innerHTML = `<div class="dlg"><b>${esc(title)}</b><label>${esc(label)}<input type="text" value="${esc(value)}" spellcheck="false"></label>
      <div class="ft"><button data-x>Cancel</button><button data-ok>Save</button></div></div>`;
    document.body.appendChild(d);
    const inp = d.querySelector('input'); inp.focus(); inp.select();
    const done = (v) => { d.remove(); res(v); };
    d.querySelector('[data-ok]').onclick = () => done(inp.value.trim());
    d.querySelector('[data-x]').onclick = () => done(null);
    d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(inp.value.trim()); if (e.key === 'Escape') done(null); });
  });
}


// ---------------------------------------------------------------- save a group character (like D-Player's "Save Character")
// Writes Characters/<name>/<name>.cfg (one line per dancer: path, position in mm, turn, dance slot) and <name>.bmp,
// the 46x46 icon D-Player shows in its character list. Icons of any character can be changed too.
const ICON = 46;
function iconFromSource(src, sw, sh) {
  const c = document.createElement('canvas'); c.width = c.height = ICON;
  const s = Math.min(sw, sh);
  c.getContext('2d').drawImage(src, (sw - s) / 2, (sh - s) / 2, s, s, 0, 0, ICON, ICON);
  return c;
}
// "Snap Shot": the view as a picture in D-Player's Photo folder
async function snapShot() {
  renderFrame();
  const blob = await new Promise((r) => renderer.domElement.toBlob(r, 'image/png'));
  const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
  const name = `DPlayerFX_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.png`;
  try { const f = await dp.writeFile(state.lib.root + '/Photo/' + name, new Uint8Array(await blob.arrayBuffer())); toast('Snap shot saved: Photo\\' + name, 4000); return f; }
  catch (e) { toast('Could not save the snap shot: ' + e.message, 5000); }
}
function iconFromView() {
  renderFrame();                    // same frame, so the drawing buffer still holds it
  const v = renderer.domElement;
  // a square around the dancers on screen (or the middle of the view)
  let cx = v.width / 2, cy = v.height / 2, s = Math.min(v.width, v.height) * 0.8;
  const box = new THREE.Box3().setFromObject(charHolder);
  if (!box.isEmpty()) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
      if (state.mirror) p.x = -p.x;
      const x = (p.x + 1) / 2 * v.width, y = (1 - p.y) / 2 * v.height;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (x1 > x0 && y1 > y0) { cx = (x0 + x1) / 2; cy = (y0 + y1) / 2; s = Math.min(Math.max(x1 - x0, y1 - y0) * 1.08, Math.min(v.width, v.height)); }
  }
  const c = document.createElement('canvas'); c.width = c.height = ICON;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, ICON, ICON);
  g.drawImage(v, cx - s / 2, cy - s / 2, s, s, 0, 0, ICON, ICON);
  return c;
}
async function iconFromFile(path) { const p = await decodePicture(path); return iconFromSource(p, p.width, p.height); }
function relPath(fromDir, file) {
  const a = norm(fromDir).split('/').filter(Boolean), b = norm(file).split('/').filter(Boolean);
  if (a[0] && b[0] && a[0].toLowerCase() !== b[0].toLowerCase()) return file.replace(/\//g, '\\');   // other drive
  let i = 0; while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('\\');
}
function iconDialog({ title, name, nameEditable, icon, onOk }) {
  document.querySelectorAll('.skinmenu').forEach((m) => m.remove());
  const d = document.createElement('div');
  d.id = 'prefs';
  d.innerHTML = `<div class="dlg sg">
    <div class="ttl"><span>${title}</span><button class="x" data-x>✕</button></div>
    <div class="sgbody">
      <div class="sgicon"><canvas width="${ICON}" height="${ICON}"></canvas>
        <div class="sgib"><button data-pick title="Use a picture">Picture…</button><button data-snap title="Use what the view shows now">Snapshot</button></div></div>
      <div class="sgbtns"><button data-ok>OK</button><button data-x>Cancel</button></div>
    </div>
    <label class="sgname">Character Name <input spellcheck="false" value="${String(name).replace(/"/g, '&quot;')}"${nameEditable ? '' : ' disabled'}></label>
    <div class="sgnote"></div>
    <input type="file" accept="image/*,.tga,.bmp" hidden>
  </div>`;
  document.body.appendChild(d);
  syncOverlay();
  const cv = d.querySelector('canvas'), g = cv.getContext('2d');
  let cur = icon;
  const show = () => { g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, ICON, ICON); if (cur) g.drawImage(cur, 0, 0); };
  show();
  const close = () => { d.remove(); syncOverlay(); };
  d.querySelectorAll('[data-x]').forEach((b) => b.onclick = close);
  const file = d.querySelector('input[type=file]');
  d.querySelector('[data-pick]').onclick = () => file.click();
  file.onchange = async () => { const f = file.files[0]; if (!f) return; try { cur = await iconFromFile(dp.pathForFile(f)); show(); } catch (e) { toast('Could not read that picture', 3000); } };
  d.querySelector('[data-snap]').onclick = () => { cur = iconFromView(); show(); };
  const nameIn = d.querySelector('.sgname input');
  const note = d.querySelector('.sgnote');
  d.querySelector('[data-ok]').onclick = async () => {
    try { if (await onOk(nameIn.value.trim(), cur, note) !== false) close(); }
    catch (e) { note.textContent = e.message; }
  };
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); if (e.key === 'Enter') d.querySelector('[data-ok]').click(); e.stopPropagation(); });
  setTimeout(() => { nameIn.focus(); nameIn.select(); }, 50);
  return { note };
}
function saveGroupDialog() {
  const figs = state.cast.flatMap((e) => e.figs);
  if (!figs.length) { toast('Put some characters on the stage first (click them in the Characters list)', 4000); return; }
  const groupOf = state.cast.length === 1 && extOf(state.cast[0].item.path) === 'cfg' ? state.cast[0].item : null;
  const defName = groupOf ? groupOf.name : state.cast.map((e) => e.item.name).join('+').slice(0, 40);
  let warned = false;
  iconDialog({
    title: 'Save Character : ' + defName, name: defName, nameEditable: true, icon: iconFromView(),
    onOk: async (name, icon, note) => {
      name = name.replace(/[\\/:*?"<>|]/g, '_').trim();
      if (!name) { note.textContent = 'Type a name first.'; return false; }
      const dir = state.lib.root.replace(/[\\/]+$/, '') + '/Characters/' + name;
      const cfgPath = dir + '/' + name + '.cfg';
      const exists = state.lib.characters.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (exists && !warned && !(groupOf && exists.path === groupOf.path)) { warned = true; note.textContent = `"${name}" already exists - press OK again to replace it.`; return false; }
      const lines = [';[character name path]\t[initial position(mm)]\t[inintial rotate(degree)]\t[default dance index]', ';..\\name\\name\t\tposX posY posZ\t\trotY\t\t\t\tindex', ''];
      let other = 0;
      for (const f of figs) {
        const src = f.root.userData.dpSource || '';
        if (!src) continue;
        let rel = relPath(dir, src);
        if (/\.dcz$/i.test(rel)) rel = rel.replace(/\.dcz$/i, ''); else other++;
        const p = f.wrapper.position;
        const deg = Math.round(THREE.MathUtils.radToDeg(f.wrapper.rotation.y));
        const mm = (v) => String(Math.round(v * 1000)).padStart(6);
        lines.push(`${rel}\t\t${mm(p.x)}\t${mm(p.y)}\t${mm(p.z)}\t${String(deg).padStart(6)}\t${String(f.danceSlot ?? 0).padStart(6)}`);
      }
      const text = lines.join('\r\n') + '\r\n';
      await dp.writeFile(cfgPath, new TextEncoder().encode(text));
      if (icon) await dp.writeFile(dir + '/' + name + '.bmp', encodeBMP(icon));
      state.lib = await dp.scan();
      renderLists(); markCast();
      toast(`Saved "${name}" (${figs.length} dancers)` + (other ? ' - the original D-Player can only use the .dcz characters in it' : ''), 5000);
    },
  });
}
// right-click a character in the list: change its icon
function changeIconDialog(item) {
  const dir = dirOf(item.path);
  const base = item.thumb ? item.thumb.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') : item.name;
  const target = item.thumb || dir + '/' + base + '.bmp';
  (async () => {
    let icon = null;
    if (item.thumb) { try { icon = await iconFromFile(item.thumb); } catch (e) { icon = null; } }
    iconDialog({
      title: 'Character icon : ' + item.name, name: item.name, nameEditable: false, icon,
      onOk: async (_n, ic) => {
        if (!ic) return true;
        const c = document.createElement('canvas'); c.width = c.height = ICON; c.getContext('2d').drawImage(ic, 0, 0);
        await dp.saveTexture(target, await encodeFor(target, c));     // keeps the old icon as .bak
        state.lib = await dp.scan();
        renderLists(); markCast();
        toast('Icon changed for ' + item.name, 3000);
      },
    });
  })();
}
$('#saveGroupBtn').onclick = saveGroupDialog;
$(listEls.dances).addEventListener('contextmenu', (e) => {
  const li = e.target.closest('li');
  const item = li && state.lib.dances.find((c) => c.path === li.dataset.path);
  if (!item) return;
  e.preventDefault(); e.stopPropagation();
  document.querySelectorAll('.skinmenu').forEach((m) => m.remove());
  const m = document.createElement('div'); m.className = 'skinmenu';
  const add = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { m.remove(); syncOverlay(); fn(); }; m.appendChild(b); };
  add('Choose music for this dance…', () => chooseDanceMusic(item));
  if ((state.config.danceMusic || {})[item.path]) add('Forget chosen music', () => forgetDanceMusic(item));
  m.style.left = Math.min(e.clientX, innerWidth - 240) + 'px'; m.style.top = Math.min(e.clientY, innerHeight - 90) + 'px';
  document.body.appendChild(m); syncOverlay();
  setTimeout(() => window.addEventListener('mousedown', function off(ev) { if (!m.contains(ev.target)) { m.remove(); syncOverlay(); window.removeEventListener('mousedown', off); } }), 0);
});
$(listEls.characters).addEventListener('contextmenu', (e) => {
  const li = e.target.closest('li');
  if (!li) return;
  const item = state.lib.characters.find((c) => c.path === li.dataset.path);
  if (!item) return;
  e.preventDefault(); e.stopPropagation();
  document.querySelectorAll('.skinmenu').forEach((m) => m.remove());
  const m = document.createElement('div');
  m.className = 'skinmenu';
  const add = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { m.remove(); syncOverlay(); fn(); }; m.appendChild(b); };
  add('Change icon…', () => changeIconDialog(item));
  if (state.cast.length) add('Save dancers on stage as a group…', saveGroupDialog);
  m.style.left = Math.min(e.clientX, innerWidth - 230) + 'px';
  m.style.top = Math.min(e.clientY, innerHeight - 90) + 'px';
  document.body.appendChild(m);
  syncOverlay();
  setTimeout(() => window.addEventListener('mousedown', function off(ev) { if (!m.contains(ev.target)) { m.remove(); syncOverlay(); window.removeEventListener('mousedown', off); } }), 0);
});


// ---------------------------------------------------------------- auto blink / auto face (Preferences > Face)
// Classic characters: their face pictures (face.txt) - the first is the normal face, the others expressions.
// A blink picture is taken from a face that already has the eyes closed, or drawn from the normal face.
// 3D models: their blend shapes (blink / smile / joy ...).
const BLINK_RE = /blink|まばたき|目閉じ|瞬き/i;
const isBlink = (n) => BLINK_RE.test(n) || (/eye/i.test(n) && /close/i.test(n) && !/mouth/i.test(n));
// happy-ish expressions first (English, VRM, MMD and Japanese romaji names like Uma Musume's "Warai")
const HAPPY_RE = /smile|happy|joy|fun|laugh|grin|笑|にこ|warai|egao|nikko|dere|doya|tanosi|ureshi/i;
const EXPR_RE = /smile|happy|joy|fun|laugh|grin|笑|にこ|warai|egao|nikko|dere|doya|tanosi|ureshi|wink|surprise|odoroki|angry|sorrow/i;
// "Eye_2_R(CloseA)[M_Face]" -> "CloseA": parts of one face share that tag (eyes, brows, mouth)
const morphTag = (n) => { const m = n.match(/\(([^)]+)\)/); return m ? m[1].replace(/_[LRN]$/i, '') : n.replace(/[._\s-]?[LR]$/i, ''); };
const SMALL = 128;
function imgData(tex, w, h) {
  const c = texToCanvas(tex, w, h);
  return c ? c.getContext('2d').getImageData(0, 0, w, h) : null;
}
function texReady(t) { return t && t.image && t.image.width > 0; }
// where the eyes are: in the normal face, a matching pair of dark blobs (iris + lashes) side by side
function lumOf(d) { const L = new Float32Array(SMALL * SMALL); for (let i = 0; i < L.length; i++) L[i] = d.data[i * 4] + d.data[i * 4 + 1] + d.data[i * 4 + 2]; return L; }
function findEyes(L) {
  const S = SMALL;
  const mid = [];
  for (let y = S / 4; y < (3 * S) / 4; y++) for (let x = S / 4; x < (3 * S) / 4; x++) mid.push(L[y * S + x]);
  mid.sort((p, q) => p - q);
  const upper = mid.slice(Math.floor(mid.length * 0.4));
  const skin = upper[Math.floor(upper.length / 2)];
  const dark = new Uint8Array(S * S);
  for (let y = 0; y < S * 0.8; y++) for (let x = 0; x < S; x++) if (L[y * S + x] < skin * 0.55) dark[y * S + x] = 1;
  // grow by one pixel, then group
  const on = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (dark[y * S + x]) { on[y * S + x] = 1; continue; }
    if ((x > 0 && dark[y * S + x - 1]) || (x < S - 1 && dark[y * S + x + 1]) || (y > 0 && dark[(y - 1) * S + x]) || (y < S - 1 && dark[(y + 1) * S + x])) on[y * S + x] = 1;
  }
  const lab = new Int32Array(S * S).fill(-1), comps = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || lab[i] >= 0) continue;
    const b = { x0: S, y0: S, x1: 0, y1: 0, n: 0, sx: 0, sy: 0 }, st = [i]; lab[i] = 0;
    while (st.length) {
      const j = st.pop(), x = j % S, y = (j / S) | 0;
      b.n++; b.sx += x; b.sy += y;
      b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
      if (x > 0 && on[j - 1] && lab[j - 1] < 0) { lab[j - 1] = 0; st.push(j - 1); }
      if (x < S - 1 && on[j + 1] && lab[j + 1] < 0) { lab[j + 1] = 0; st.push(j + 1); }
      if (y > 0 && on[j - S] && lab[j - S] < 0) { lab[j - S] = 0; st.push(j - S); }
      if (y < S - 1 && on[j + S] && lab[j + S] < 0) { lab[j + S] = 0; st.push(j + S); }
    }
    b.xc = b.sx / b.n; b.yc = b.sy / b.n; b.w = b.x1 - b.x0 + 1; b.h = b.y1 - b.y0 + 1; b.fill = b.n / (b.w * b.h);
    if (b.n >= 6 && b.n <= S * S * 0.06 && b.w <= S * 0.4 && b.h <= S * 0.3) comps.push(b);
  }
  let best = null, bc = Infinity;
  for (let i = 0; i < comps.length; i++) for (let j = i + 1; j < comps.length; j++) {
    let p = comps[i], q = comps[j];
    if (p.xc > q.xc) [p, q] = [q, p];
    const axis = (p.xc + q.xc) / 2;
    if (axis < S * 0.3 || axis > S * 0.7 || q.xc - p.xc < S * 0.12 || Math.abs(p.yc - q.yc) > S * 0.06) continue;
    const cost = Math.abs(p.yc - q.yc) * 2 + (Math.abs(p.n - q.n) / Math.max(p.n, q.n)) * 20 - (p.n + q.n) * 0.05 - (p.fill + q.fill) * 10 + Math.abs(p.h - q.h);
    if (cost < bc) { bc = cost; best = [p, q]; }
  }
  if (!best) return null;
  return best.map((c) => ({ x0: Math.max(0, c.x0 - c.w * 0.15), y0: Math.max(0, c.y0 - c.h * 0.2), x1: Math.min(S, c.x1 + 1 + c.w * 0.15), y1: Math.min(S, c.y1 + 1 + c.h * 0.2) }));
}
function darkIn(L, b) {
  let mx = 0;
  for (let y = Math.round(b.y0); y < Math.round(b.y1); y++) for (let x = Math.round(b.x0); x < Math.round(b.x1); x++) mx = Math.max(mx, L[y * SMALL + x]);
  let n = 0;
  for (let y = Math.round(b.y0); y < Math.round(b.y1); y++) for (let x = Math.round(b.x0); x < Math.round(b.x1); x++) if (L[y * SMALL + x] < mx * 0.55) n++;
  return n + 1e-9;
}
// a closed-eyes face: from a picture with both eyes shut, or a wink mirrored onto the other eye, or painted
function makeBlinkTex(frames) {
  if (!frames.every(texReady)) return undefined;          // not loaded yet: try again later
  const Ls = frames.map((t) => lumOf(imgData(t, SMALL, SMALL)));
  const boxes = findEyes(Ls[0]);
  if (!boxes) return null;
  const im = frames[0].image, W = im.width, H = im.height;
  const sc = (b) => { const x = Math.round((b.x0 * W) / SMALL), y = Math.round((b.y0 * H) / SMALL); return [x, y, Math.round((b.x1 * W) / SMALL) - x, Math.round((b.y1 * H) / SMALL) - y]; };
  const shut = Ls.map((L) => boxes.map((b) => darkIn(L, b) / darkIn(Ls[0], b) < 0.45));
  const c = texToCanvas(frames[0], W, H), g = c.getContext('2d');
  const both = shut.findIndex((s, f) => f > 0 && s[0] && s[1]);
  if (both > 0) {
    const src = texToCanvas(frames[both], W, H);
    for (const b of boxes) { const [x, y, w, h] = sc(b); g.drawImage(src, x, y, w, h, x, y, w, h); }
  } else {
    let f = -1, e = -1;
    shut.forEach((s, k) => { if (k > 0 && f < 0) { if (s[0]) { f = k; e = 0; } else if (s[1]) { f = k; e = 1; } } });
    if (f > 0) {
      // the shut eye of a wink, and the same eye mirrored onto the other side
      const src = texToCanvas(frames[f], W, H);
      const [ax, ay, aw, ah] = sc(boxes[e]), [bx, by, bw, bh] = sc(boxes[1 - e]);
      g.drawImage(src, ax, ay, aw, ah, ax, ay, aw, ah);
      g.save(); g.translate(bx + bw, by); g.scale(-1, 1); g.drawImage(src, ax, ay, aw, ah, 0, 0, bw, bh); g.restore();
    } else {
      // no shut eye anywhere: paint them shut (skin colour from around, then a lash line)
      for (const b of boxes) {
        const [x, y, w, h] = sc(b);
        const ring = g.getImageData(Math.max(0, x - 4), Math.max(0, y - 4), Math.min(W - x + 4, w + 8), Math.min(H - y + 4, h + 8)).data;
        let r = 0, gg = 0, bb = 0, n = 0;
        for (let i = 0; i < ring.length; i += 4) { const l = ring[i] + ring[i + 1] + ring[i + 2]; if (l > 330) { r += ring[i]; gg += ring[i + 1]; bb += ring[i + 2]; n++; } }
        if (!n) continue;
        g.fillStyle = `rgb(${(r / n) | 0},${(gg / n) | 0},${(bb / n) | 0})`;
        g.fillRect(x, y, w, h);
        g.strokeStyle = 'rgba(55,32,28,0.95)'; g.lineWidth = Math.max(1.5, h * 0.12); g.lineCap = 'round';
        g.beginPath(); g.moveTo(x + w * 0.1, y + h * 0.5); g.quadraticCurveTo(x + w * 0.5, y + h * 0.78, x + w * 0.9, y + h * 0.5); g.stroke();
      }
    }
  }
  return textureFromCanvas(c, frames[0]);
}
function faceRigOf(f) {
  if (f.faceRig) return f.faceRig;
  const rig = { classic: [], blink: [], expr: [], blinkTags: {} };
  f.root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(lookMats.get(o) || o.material)) if (m && m.userData.face && !rig.classic.some((x) => x.mat === m)) rig.classic.push({ mat: m, frames: m.userData.face.frames, at: m.userData.face.at, blinkTex: undefined });
    if (o.morphTargetDictionary && o.morphTargetInfluences) {
      for (const [name, idx] of Object.entries(o.morphTargetDictionary)) {
        const tag = morphTag(name);
        if (isBlink(name)) { (rig.blinkTags[tag] = rig.blinkTags[tag] || []).push([o, idx]); continue; }
        if (!EXPR_RE.test(tag) || /talk|offset|scale|range|hide|pupil|driven/i.test(tag)) continue;
        let e = rig.expr.find((x) => x.name === tag);
        if (!e) rig.expr.push(e = { name: tag, happy: HAPPY_RE.test(tag), t: [] });
        e.t.push([o, idx]);
      }
    }
  });
  // one set of closed-eye shapes (several "close" shapes at once would over-shut the eyes)
  const tags = Object.keys(rig.blinkTags).sort((p, q) => (/blink/i.test(q) - /blink/i.test(p)) || p.length - q.length || p.localeCompare(q));
  if (tags.length) rig.blink = rig.blinkTags[tags[0]];
  // mostly happy faces, sometimes another one
  const happy = rig.expr.filter((e) => e.happy);
  rig.exprPool = happy.length ? [...happy, ...happy, ...rig.expr.filter((e) => !e.happy)] : rig.expr;
  rig.nextBlink = performance.now() + 1500 + Math.random() * 2500;
  rig.nextFace = performance.now() + 2000 + Math.random() * 3000;
  rig.blinkAt = -1; rig.expr2 = 0; rig.exprUntil = 0; rig.exprW = 0;
  f.faceRig = rig;
  return rig;
}
function setMats(rec, tex) {
  const set = (m) => { if (m && m.map !== tex) { m.map = tex; m.needsUpdate = true; } };
  set(rec.mat);
  // the "Classic look" / "Light On" copy of the material
  state.character && state.character.figs.forEach((f) => f.root.traverse((o) => {
    if (!o.isMesh) return;
    const orig = [].concat(lookMats.get(o) || []), cur = [].concat(o.material);
    orig.forEach((m, k) => { if (m === rec.mat && cur[k] !== m) set(cur[k]); });
  }));
}
function updateFaces(now) {
  if (!state.character) return;
  const c = state.config;
  const blinkOn = !!c.autoBlink, faceOn = !!c.autoFace;
  const every = c.blinkEvery || 4, fevery = c.faceEvery || 5;
  // Preferences > Face > "Use on": classic characters, 3D models (FBX / GLB / VRM) or both
  const on = c.faceTargets || 'both', doClassic = on !== '3d', doMorph = on !== 'classic';
  for (const f of state.character.figs) {
    const rig = faceRigOf(f);
    if (!rig.classic.length && !rig.blink.length && !rig.expr.length) continue;
    // blink: ~150 ms, sometimes twice
    let closed = 0;
    if (blinkOn) {
      if (rig.blinkAt < 0 && now >= rig.nextBlink) rig.blinkAt = now;
      if (rig.blinkAt >= 0) {
        const t = (now - rig.blinkAt) / 170;
        closed = t < 1 ? Math.sin(Math.PI * t) : 0;
        if (closed > 0.5) rig.blinkShown = true;
        // slow frame rate: make sure the shut eyes are seen for at least one frame
        if (t >= 1 && !rig.blinkShown) { closed = 1; rig.blinkShown = true; }
        else if (t >= 1) {
          rig.blinkShown = false;
          rig.blinkAt = -1;
          const dbl = Math.random() < 0.15;
          rig.nextBlink = now + (dbl ? 180 : every * 1000 * (0.5 + Math.random()));
        }
      }
    }
    // this character's own face choices (Preferences > Face > Per character)
    const fc = faceCfgOf(f);
    const nc = rig.classic.length ? rig.classic[0].frames.length - 1 : 0;
    const allowC = [...Array(nc).keys()].map((i) => i + 1).filter((i) => !fc.use || fc.use.includes('f' + i));
    const allowM = rig.exprPool.filter((ex) => !fc.use || fc.use.includes(ex.name));
    const held = fc.fixed || null;
    const faceAll = faceOn || !!held;
    // expressions: hold one for a while, then back to the normal face
    if (held) {
      rig.expr2 = /^f\d+$/.test(held) ? +held.slice(1) : 1;
      rig.exprPick = rig.expr.find((ex) => ex.name === held) || null;
    } else if (faceOn) {
      if (now >= rig.nextFace) {
        if (rig.expr2 === 0 && (allowC.length || allowM.length)) {
          rig.expr2 = allowC.length ? allowC[Math.floor(Math.random() * allowC.length)] : 1;
          rig.exprPick = allowM.length ? allowM[Math.floor(Math.random() * allowM.length)] : null;
          rig.exprUntil = now + 900 + Math.random() * 2200;
        }
        rig.nextFace = now + fevery * 1000 * (0.6 + Math.random() * 0.8);
      }
      if (rig.expr2 && now >= rig.exprUntil) rig.expr2 = 0;
    } else rig.expr2 = 0;
    rig.exprW += ((rig.expr2 ? 1 : 0) - rig.exprW) * 0.15;
    // classic face pictures
    for (const rec of rig.classic) {
      const auto = (blinkOn || faceAll) && (doClassic || held);
      rec.mat.userData.faceAuto = auto && !rec.mat.userData.lockMap;
      if (!rec.mat.userData.faceAuto) continue;
      if (blinkOn && rec.blinkTex === undefined) rec.blinkTex = makeBlinkTex(rec.frames);
      let tex;
      const classicFace = held ? /^f\d+$/.test(held) || held === 'f0' : faceOn;
      if (classicFace) tex = rig.expr2 && (!held || /^f\d+$/.test(held)) ? rec.frames[Math.min(rig.expr2, rec.frames.length - 1)] : rec.frames[0];
      else tex = rec.at(now - state.danceStart);               // the character's own face loop
      if (closed > 0.5 && rec.blinkTex) tex = rec.blinkTex;
      setMats(rec, tex);
    }
    // blend shapes
    const morphBlink = blinkOn && doMorph;
    if (morphBlink || rig.blinkTouched) for (const [o, i] of rig.blink) o.morphTargetInfluences[i] = morphBlink ? closed : 0;
    rig.blinkTouched = morphBlink;
    if (rig.expr2 && rig.exprPick) rig.lastPick = rig.exprPick;
    if (held && !rig.exprPick) rig.lastPick = null;
    const morphFace = (faceOn && doMorph) || (held && !!rig.exprPick);
    rig.expr.forEach((ex) => {
      for (const [o, i] of ex.t) {
        if (morphFace) o.morphTargetInfluences[i] = rig.lastPick === ex ? rig.exprW : 0;
        else if (rig.touched) o.morphTargetInfluences[i] = 0;
      }
    });
    rig.touched = morphFace;
  }
}
function faceCfgOf(f) {
  const src = f.root.userData.dpSource || '';
  return (state.config.faceChar || {})[src] || {};
}
// list of a dancer's faces for the Preferences page: classic pictures (f1, f2...) and 3D expression shapes
function faceChoices(f) {
  const rig = faceRigOf(f);
  const out = [];
  if (rig.classic.length) rig.classic[0].frames.forEach((t, i) => { if (i) out.push({ key: 'f' + i, label: 'Face ' + i, tex: t }); });
  for (const ex of rig.expr) out.push({ key: ex.name, label: ex.name });
  return out;
}


// ---------------------------------------------------------------- physics for hair, clothes, ears, tails... (spring bones)
// Models with extra bones for swinging parts (Uma Musume "Sp_..." bones, VRM "J_Sec_...", MMD 髪/スカート, or bones
// named hair / skirt / tail / ribbon / bust ...) get those bones simulated: each bone's tip trails behind, springs back
// to its normal pose and is kept out of the body. The body is measured from the model itself (capsules around the
// limbs, torso and head, sized from the skin around each bone), and each part can only swing so far from its pose.
// Toggle: Physics button / Y / Preferences.
const SPRING_RE = /(^|[^a-z])(sp|sec|spring|dyn|phys)[_\s-]|hair|skirt|tail|ribbon|cloth|cape|coat|jacket|collar|bust|breast|(^|[_\s-])ear[_\s\d]|tie|scarf|sode|ahoge|cloak|robe|frill|tassel|string|chain_|kami|髪|スカート|しっぽ|尻尾|リボン|胸|袖|ネクタイ/i;
const SPRING_NOT = /handle|_end\b|end$|_end_|(^|[_\s-])ik([_\s-]|$)|target|locator|attach|offset|twist|roll|helper|ctrl|pole|eye|mouth|brow|cheek|tooth|teeth|tongue|lid|lip|jaw|nose|finger|thumb|index|middle|pinky|toe|line\d|shade|height/i;
// stiff: pull back to the pose (per second), drag: air/cloth damping, grav: how much it hangs, max: furthest swing (deg)
// stiff: pull back to the pose, drag: damping, follow: how much it simply moves with the body (the rest lags behind),
// max: furthest swing from the pose (deg), part: which Preferences switch it belongs to
const PHYS_PARTS = [['hair', 'Hair and ribbons'], ['clothes', 'Clothes (skirts, jackets, collars)'], ['tail', 'Tail'], ['ears', 'Ears'], ['chest', 'Chest']];
function springKind(name) {
  // stiff: pull back to the pose, drag: how fast a swing dies out, follow: how much of the body's movement is just carried along
  if (/bust|breast|胸/i.test(name)) return { stiff: 16, drag: 0.22, follow: 0.5, grav: 0, max: 10, part: 'chest' };
  if (/(^|[_\s-])ear|耳/i.test(name)) return { stiff: 14, drag: 0.2, follow: 0.5, grav: 0, max: 18, part: 'ears' };
  if (/skirt|スカート/i.test(name)) return { stiff: 7, drag: 0.14, follow: 0.2, grav: 0.05, max: 35, part: 'clothes' };
  if (/jacket|coat|cape|cloak|robe|cloth|frill|sode|袖/i.test(name)) return { stiff: 8, drag: 0.16, follow: 0.25, grav: 0.05, max: 28, part: 'clothes' };
  if (/collar|tie|scarf|ネクタイ/i.test(name)) return { stiff: 10, drag: 0.18, follow: 0.35, grav: 0.04, max: 22, part: 'clothes' };
  if (/tail|しっぽ|尻尾/i.test(name)) return { stiff: 6, drag: 0.16, follow: 0.25, grav: 0.04, max: 38, part: 'tail' };
  return { stiff: 5, drag: 0.12, follow: 0.15, grav: 0.05, max: 40, part: 'hair' };   // hair, ribbons ...
}
// body capsules: [from bone, to bone (or null = sphere), how much of the skin around it to wrap]
const BODY_CAPS = [
  ['hips', 'spine'], ['spine', 'spine1'], ['spine1', 'spine2'], ['spine2', 'neck'], ['spine1', 'neck'], ['neck', 'head'], ['head', null],
  ['leftupleg', 'leftleg'], ['leftleg', 'leftfoot'], ['rightupleg', 'rightleg'], ['rightleg', 'rightfoot'],
  ['leftarm', 'leftforearm'], ['leftforearm', 'lefthand'], ['rightarm', 'rightforearm'], ['rightforearm', 'righthand'],
];
function segDist(p, a, b, out) {
  // closest point on segment a-b to p -> out; returns distance
  const ab = _pv.s.copy(b).sub(a);
  const t = ab.lengthSq() > 1e-12 ? Math.max(0, Math.min(1, _pv.r.copy(p).sub(a).dot(ab) / ab.lengthSq())) : 0;
  out.copy(a).addScaledVector(ab, t);
  return p.distanceTo(out);
}
function measureBody(f, T) {
  // which humanoid bone each skin vertex mostly follows, and how far it is from that bone's capsule
  const caps = [];
  const wp = (n) => { const b = T.get(n); return b ? new THREE.Vector3().setFromMatrixPosition(b.matrixWorld) : null; };
  for (const [an, bn] of BODY_CAPS) {
    const A = T.get(an); if (!A) continue;
    if (bn && !T.get(bn)) continue;
    caps.push({ a: A, b: bn ? T.get(bn) : null, d: [], ra: 0 });
  }
  if (!caps.length) return caps;
  const owner = new Map();       // any bone -> nearest humanoid bone at or above it
  const mapped = new Set(T.values());
  const ownerOf = (bone) => { if (owner.has(bone)) return owner.get(bone); let o = bone; while (o && !mapped.has(o)) o = o.parent; owner.set(bone, o || null); return o || null; };
  const v = new THREE.Vector3(), q = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();
  f.root.traverse((m) => {
    if (!m.isSkinnedMesh) return;
    const g = m.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, n = g.attributes.position.count;
    const step = Math.max(1, Math.floor(n / 6000));
    for (let i = 0; i < n; i += step) {
      let bi = 0, bw = -1;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; bi = si.getComponent(i, k); } }
      const hb = ownerOf(m.skeleton.bones[bi]);
      if (!hb) continue;
      m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld);
      for (const c of caps) {
        if (c.a !== hb) continue;
        A.setFromMatrixPosition(c.a.matrixWorld);
        if (c.b) { B.setFromMatrixPosition(c.b.matrixWorld); c.d.push(segDist(v, A, B, q)); } else (c.pts = c.pts || []).push(v.clone());
      }
    }
  });
  const hips = wp('hips'), head = wp('head');
  const size = hips && head ? hips.distanceTo(head) / 0.55 : 1;
  const fallback = { hips: 0.12, spine: 0.11, spine1: 0.11, spine2: 0.11, neck: 0.05, head: 0.1, leftupleg: 0.075, rightupleg: 0.075, leftleg: 0.05, rightleg: 0.05, leftarm: 0.04, rightarm: 0.04, leftforearm: 0.035, rightforearm: 0.035 };
  for (const c of caps) {
    const name = [...T.entries()].find(([, b]) => b === c.a)[0];
    if (!c.b && c.pts && c.pts.length > 20) {
      // the head: a ball around the middle of the head mesh (the face), not around the neck joint
      const cen = new THREE.Vector3();
      for (const p of c.pts) cen.add(p);
      cen.divideScalar(c.pts.length);
      c.off = cen.clone().applyMatrix4(c.a.matrixWorld.clone().invert());
      c.d = c.pts.map((p) => p.distanceTo(cen));
      c.pts = null;
    }
    let r = (fallback[name] || 0.06) * size;
    if (c.d.length > 20) {
      c.d.sort((x, y) => x - y);
      // the body under the clothes: a middle share of the skin around the bone (the outer clothes sit further out)
      r = c.d[Math.floor(c.d.length * (name === 'head' ? 0.55 : 0.5))];
      r = Math.max(r, (fallback[name] || 0.05) * size * 0.5);
    }
    c.r = r; c.d = null;
  }
  return { caps, size };
}
function physRigOf(f) {
  if (f.physRig !== undefined) return f.physRig;
  const T = f.retarget && f.retarget.tmap;
  const mapped = new Set(T ? T.values() : []);
  const core = new Set();       // the humanoid skeleton and everything above it
  for (const b of mapped) { let o = b; while (o && !core.has(o)) { core.add(o); o = o.parent; } }
  // (MMD names: NFKC turns full-width "ＩＫ" into "IK"; IK helper bones never swing)
  const isSpring = (o) => o.isBone && !core.has(o) && SPRING_RE.test(o.name) && !SPRING_NOT.test(o.name) && !/IK$|ＩＫ/i.test(o.name.normalize('NFKC'));
  const joints = [];
  f.root.updateMatrixWorld(true);
  f.root.traverse((o) => {
    if (!isSpring(o)) return;
    // the tip: the next bone of the chain, or any child (handles, _end bones), or the bone continued
    const kids = o.children.filter((c) => c.isBone);
    const next = kids.find(isSpring) || kids.find((c) => c.position.lengthSq() > 1e-10) || null;
    const tipLocal = next ? next.position.clone() : o.position.clone().multiplyScalar(0.6);
    if (tipLocal.lengthSq() < 1e-12) return;
    const head = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    const tip = tipLocal.clone().applyMatrix4(o.matrixWorld);
    joints.push({ bone: o, rest: o.quaternion.clone(), tipLocal, axis: tipLocal.clone().normalize(), len: head.distanceTo(tip), cur: tip.clone(), prev: tip.clone(), k: springKind(o.name) });
  });
  if (!joints.length || !T) { f.physRig = null; return null; }
  // long chains (MMD twin-tails, long skirts with 6-10 joints): every joint's swing adds up along the chain,
  // so each joint gets a share of the swing a 3-joint chain would have
  const byBone = new Map(joints.map((j) => [j.bone, j]));
  const depthOf = (j) => { let d = 0; for (let o = j.bone.parent; o && byBone.has(o); o = o.parent) d++; return d; };
  const chainLen = new Map();
  for (const j of joints) { j.depth = depthOf(j); let top = j.bone; while (byBone.has(top.parent)) top = top.parent; chainLen.set(top, Math.max(chainLen.get(top) || 0, j.depth + 1)); j.top = top; }
  for (const j of joints) { const n = chainLen.get(j.top); j.maxScale = n > 3 ? 3 / n : 1; }
  const body = measureBody(f, T);
  const rig = { joints, caps: body.caps || [], size: body.size || 1, on: false };
  f.physRig = rig;
  return rig;
}
const _pv = { p: new THREE.Vector3(), q: new THREE.Quaternion(), pq: new THREE.Quaternion(), h: new THREE.Vector3(), d: new THREE.Vector3(), r: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), s: new THREE.Vector3(), c: new THREE.Vector3(), m: new THREE.Vector3() };
// keep point p out of every body capsule (each joint remembers how close its normal pose already is, so a skirt
// that is modelled tight against the legs is not pushed away from them)
function pushOut(rig, j, p, slot) {
  for (let i = 0; i < rig.caps.length; i++) {
    const c = rig.caps[i];
    const lim = j.lim[slot][i];
    if (lim <= 0) continue;
    const d = c.b ? segDist(p, c.A, c.B, _pv.c) : p.distanceTo(_pv.c.copy(c.A));
    if (d < lim && d > 1e-7) { _pv.m.copy(p).sub(_pv.c).multiplyScalar(lim / d); p.copy(_pv.c).add(_pv.m); }
  }
}
const PHYS_STEP = 1 / 90;
const _qid = new THREE.Quaternion();
const _mid = new THREE.Vector3(), _mid0 = new THREE.Vector3(), _restP = new THREE.Vector3(), _invM = new THREE.Matrix4();
function updatePhysics(dt) {
  if (!state.character) return;
  const gOn = state.config.physics !== false;
  for (const f of state.character.figs) {
    const rig = physRigOf(f);
    if (!rig) continue;
    // Preferences > Physics: a character can have its own amount / parts, or be left out
    const pc = physCfgOf(f);
    const on = gOn && !pc.off;
    const strength = pc.own ? (pc.strength ?? 1) : (state.config.physStrength ?? 1);
    const parts = pc.own ? (pc.parts || {}) : (state.config.physParts || {});
    if (!on) {
      if (rig.on) { for (const j of rig.joints) j.bone.quaternion.copy(j.rest); rig.on = false; }
      continue;
    }
    f.root.updateMatrixWorld(true);
    for (const c of rig.caps) {
      c.A = c.A || new THREE.Vector3();
      if (c.off) c.A.copy(c.off).applyMatrix4(c.a.matrixWorld); else c.A.setFromMatrixPosition(c.a.matrixWorld);
      if (c.b) c.B = (c.B || new THREE.Vector3()).setFromMatrixPosition(c.b.matrixWorld);
    }
    const fresh = !rig.on || rig.reset;
    if (fresh) {
      // start with the bones in their normal pose, and note how close that pose sits to the body
      for (const j of rig.joints) {
        j.bone.quaternion.copy(j.rest); j.bone.updateMatrixWorld(true);
        j.cur.copy(j.tipLocal).applyMatrix4(j.bone.matrixWorld); j.prev.copy(j.cur); j.lastRest = null;
        j.lim = [new Float32Array(rig.caps.length), new Float32Array(rig.caps.length)];
      }
      rig.on = true; rig.reset = false;
      rig.acc = 0;
    }
    // a big jump (seek, dancer dragged) - don't fling everything
    rig.acc = Math.min((rig.acc || 0) + Math.min(dt, 0.1), 0.1);
    const steps = Math.max(1, Math.floor(rig.acc / PHYS_STEP));
    rig.acc -= steps * PHYS_STEP;
    const h = PHYS_STEP;
    for (const j of rig.joints) {
      const b = j.bone, par = b.parent;
      par.updateMatrixWorld(false);
      // all in matrices (some rigs mirror bones with a negative scale, which quaternions can't express)
      const head = _pv.h.copy(b.position).applyMatrix4(par.matrixWorld);
      _restP.copy(j.tipLocal).multiply(b.scale).applyQuaternion(j.rest);           // rest tip offset, parent space
      const restTip = _pv.b.copy(_restP).add(b.position).applyMatrix4(par.matrixWorld);
      const restDir = _pv.d.copy(restTip).sub(head).normalize();
      // most of the body's own movement is simply carried along; only the rest makes the part lag and swing
      if (j.lastRest) { _pv.m.copy(restTip).sub(j.lastRest).multiplyScalar(j.k.follow); j.cur.add(_pv.m); j.prev.add(_pv.m); }
      (j.lastRest = j.lastRest || new THREE.Vector3()).copy(restTip);
      // how close to each body part this piece may come: its normal pose this frame is always allowed
      // (clothes modelled tight against the body are not pushed off it), anything further in is not
      _mid.copy(head).lerp(restTip, 0.5);
      for (let i = 0; i < rig.caps.length; i++) {
        const c = rig.caps[i], r = c.r + j.len * 0.08;
        for (let slot = 0; slot < 2; slot++) {
          const p = slot ? _mid : restTip;
          const d = c.b ? segDist(p, c.A, c.B, _pv.c) : p.distanceTo(c.A);
          j.lim[slot][i] = d >= r ? r : d * 0.97;
        }
      }
      for (let s = 0; s < steps; s++) {
        // velocity kept from the last step (less drag = swings longer), a spring back to the pose, a little gravity
        const vel = _pv.r.copy(j.cur).sub(j.prev).multiplyScalar(Math.pow(1 - j.k.drag, h * 30));
        const next = _pv.a.copy(j.cur).add(vel);
        next.addScaledVector(_pv.m.copy(restTip).sub(j.cur), Math.min(1, j.k.stiff * h * h * 60));
        next.y -= j.k.grav * 9.8 * rig.size * h * h;
        // keep the length
        next.sub(head).normalize();
        // not further from the pose than this part can go
        const ang = next.angleTo(restDir), max = THREE.MathUtils.degToRad(j.k.max * (j.maxScale || 1));
        if (ang > max) next.lerp(restDir, 1 - max / ang).normalize();
        next.multiplyScalar(j.len).add(head);
        // out of the body (tip and middle of the bone)
        pushOut(rig, j, next, 0);
        const mid = _mid.copy(head).lerp(next, 0.5);
        _mid0.copy(mid);
        pushOut(rig, j, mid, 1);
        if (mid.distanceToSquared(_mid0) > 0) next.add(mid.sub(_mid0).multiplyScalar(2));
        next.sub(head).normalize().multiplyScalar(j.len).add(head);
        j.prev.copy(j.cur); j.cur.copy(next);
      }
      // turn the bone so its tip points at the simulated tip (worked out in the parent's own space)
      _invM.copy(par.matrixWorld).invert();
      const wantLocal = _pv.a.copy(j.cur).applyMatrix4(_invM).sub(b.position).normalize();
      const restLocal = _pv.m.copy(_restP).normalize();
      const turn = new THREE.Quaternion().setFromUnitVectors(restLocal, wantLocal);
      // Preferences > Physics: how much of the swing is shown, and which parts swing at all
      const amt = parts[j.k.part] === false ? 0 : strength;
      if (amt < 1) turn.slerp(_qid, 1 - amt);
      b.quaternion.copy(turn).multiply(j.rest);
      b.updateMatrixWorld(true);
    }
  }
}
function physCfgOf(f) { return (state.config.physChar || {})[f.root.userData.dpSource || ''] || {}; }
function applyPhysicsBtn() { const b = document.querySelector('#physBtn'); if (b) b.classList.toggle('on', state.config.physics !== false); }

// ---------------------------------------------------------------- stage size
function stageScale() { return (state.stageFile && (state.config.stageScales || {})[state.stageFile]) || 1; }
function applyStageScale() {
  const s = stageScale();
  stageHolder.scale.setScalar(s);
  const box = $('#stageSizeBox');
  if (box) {
    box.hidden = !state.stage;
    $('#stageSize').value = Math.log2(s);
    // 0 = the stage's own size; +50 = half as big again, -50 = half the size
    const pct = Math.round((s - 1) * 100);
    $('#stageSizeVal').textContent = pct > 0 ? '+' + pct : String(pct);
  }
  controls.maxDistance = Math.max(controls.maxDistance, 2 * s);
}
$('#stageSize').oninput = (e) => {
  if (!state.stageFile) return;
  let s = Math.pow(2, +e.target.value);
  if (Math.abs(s - 1) < 0.04) s = 1;
  const all = Object.assign({}, state.config.stageScales || {});
  if (s === 1) delete all[state.stageFile]; else all[state.stageFile] = +s.toFixed(3);
  state.config.stageScales = all;
  applyStageScale();
  clearTimeout(applyStageScale._t);
  applyStageScale._t = setTimeout(() => dp.setConfig({ stageScales: all }), 300);
};
$('#stageSizeReset').onclick = () => { $('#stageSize').value = 0; $('#stageSize').oninput({ target: $('#stageSize') }); };

// ---------------------------------------------------------------- placing dancers with the mouse
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function floorPoint(clientX, clientY, plane = floorPlane) {
  const r = canvas.getBoundingClientRect();
  let x = ((clientX - r.left) / r.width) * 2 - 1;
  if (state.mirror) x = -x;
  ray.setFromCamera(new THREE.Vector2(x, -((clientY - r.top) / r.height) * 2 + 1), camera);
  const p = new THREE.Vector3();
  return ray.ray.intersectPlane(plane, p) ? p : null;
}
canvas.addEventListener('dragover', (e) => { const t = [...e.dataTransfer.types]; if (t.includes('text/dp-character') || t.includes('text/dp-prop')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
canvas.addEventListener('drop', (e) => {
  const pp = e.dataTransfer.getData('text/dp-prop');
  if (pp) {
    e.preventDefault(); e.stopPropagation();
    const it = state.lib.props.find((x) => x.path === pp);
    if (it) addProp(it, floorPoint(e.clientX, e.clientY) || new THREE.Vector3());
    return;
  }
  const p = e.dataTransfer.getData('text/dp-character');
  if (!p) return;
  e.preventDefault(); e.stopPropagation();
  const it = state.lib.characters.find((x) => x.path === p);
  const at = floorPoint(e.clientX, e.clientY);
  if (it) toggleCharacter(it, at || new THREE.Vector3());
});
// where a dancer really is right now: a box around their bones (the model's own box is its rest pose, which stays
// behind when a dance moves or bends them)
const _fb = new THREE.Vector3();
function figBox(f) {
  const box = new THREE.Box3();
  const bones = f.retarget && f.retarget.tBones;
  if (bones && bones.length > 3) {
    f.wrapper.updateMatrixWorld(true);
    for (const b of bones) box.expandByPoint(b.getWorldPosition(_fb));
    const s = box.getSize(_fb), m = Math.max(0.12, Math.max(s.x, s.y, s.z) * 0.12);
    box.min.x -= m; box.min.z -= m; box.max.x += m; box.max.z += m;
    box.min.y = Math.min(box.min.y - 0.08, f.wrapper.getWorldPosition(_fb).y); box.max.y += m * 1.2;     // feet and the top of the head
    return box;
  }
  return box.setFromObject(f.wrapper);
}
// ---- move / turn arrows for a dancer (click a dancer to show them)
const gizmo = new TransformControls(camera, canvas);
gizmo.setSize(0.85);
gizmo.showY = false;
scene.add(gizmo.getHelper ? gizmo.getHelper() : gizmo);
let gizmoEntry = null, gizmoLast = null;
const dancerPanel = document.createElement('div');
dancerPanel.id = 'dancerPanel';
dancerPanel.innerHTML = `<div class="ttl"><b id="dpName"></b><button id="dpClose" title="Done (Esc)">✕</button></div>
  <div class="row"><button id="dpMove" class="on" title="Arrows: move on the floor">↔ Move</button><button id="dpTurn" title="Ring: turn around">⟳ Turn</button><button id="dpReset" title="Back to the middle, facing front">Reset</button></div>
  <div class="row"><button id="dpParts" title="Show / hide body parts and accessories, copy them to other dancers">👕 Parts…</button></div>
  <small>Drag the arrows or the ring · or drag the dancer itself</small>`;
document.querySelector('main').appendChild(dancerPanel);
function selectDancer(entry) {
  gizmoEntry = entry || null;
  dancerPanel.classList.toggle('show', !!entry);
  if (!entry) { gizmo.detach(); return; }
  if (propSel) selectProp(null);
  $('#dpName').textContent = entry.item.name;
  gizmo.attach(entry.figs[0].wrapper);
  gizmoLast = { p: entry.figs[0].wrapper.position.clone(), r: entry.figs[0].wrapper.rotation.y };
}
function gizmoMode(m) {
  gizmo.setMode(m);
  gizmo.showX = m === 'translate'; gizmo.showZ = m === 'translate'; gizmo.showY = m === 'rotate';
  $('#dpMove').classList.toggle('on', m === 'translate'); $('#dpTurn').classList.toggle('on', m === 'rotate');
}
$('#dpMove').onclick = () => gizmoMode('translate');
$('#dpParts').onclick = () => openParts(gizmoEntry);
$('#dpTurn').onclick = () => gizmoMode('rotate');
$('#dpClose').onclick = () => selectDancer(null);
$('#dpReset').onclick = () => {
  if (!gizmoEntry) return;
  const i = state.cast.indexOf(gizmoEntry);
  gizmoEntry.base = null;
  for (const f of gizmoEntry.figs) f.wrapper.rotation.y = f.wrapper.userData.rotY0 || 0;
  moveEntry(gizmoEntry, new THREE.Vector3(castSlotX(Math.max(0, i)), 0, i > 0 ? -0.3 : 0));
  savePlacement(gizmoEntry); selectDancer(gizmoEntry);
};
gizmo.addEventListener('dragging-changed', (e) => {
  controls.enabled = !e.value; director.dragging = e.value;
  if (!e.value && gizmoEntry) { savePlacement(gizmoEntry); director.pauseUntil = performance.now() + 5000; director.shot = null; }
});
// a group moves and turns together around the dancer with the arrows
gizmo.addEventListener('objectChange', () => {
  if (!gizmoEntry || !gizmoLast) return;
  const main = gizmoEntry.figs[0].wrapper;
  main.position.y = gizmoLast.p.y;
  const dYaw = main.rotation.y - gizmoLast.r;
  for (const f of gizmoEntry.figs.slice(1)) {
    const rel = f.wrapper.position.clone().sub(gizmoLast.p).applyAxisAngle(new THREE.Vector3(0, 1, 0), dYaw);
    f.wrapper.position.copy(main.position).add(rel);
    f.wrapper.rotation.y += dYaw;
  }
  for (const f of gizmoEntry.figs) f.restMin = null;
  gizmoEntry.base = null;
  gizmoLast = { p: main.position.clone(), r: main.rotation.y };
});
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && gizmoEntry) selectDancer(null); });
// ---- where each dancer stands is remembered for next time
function savePlacement(entry) {
  if (!entry || !entry.item) return;
  const all = { ...(state.config.placements || {}) };
  all[entry.item.path] = entry.figs.map((f) => [+f.wrapper.position.x.toFixed(4), +f.wrapper.position.y.toFixed(4), +f.wrapper.position.z.toFixed(4), +f.wrapper.rotation.y.toFixed(4)]);
  state.config.placements = all; dp.setConfig({ placements: all });
}
function restorePlacement(entry) {
  const p = (state.config.placements || {})[entry.item.path];
  if (!p || p.length !== entry.figs.length) return false;
  entry.figs.forEach((f, i) => { f.wrapper.position.set(p[i][0], p[i][1], p[i][2]); f.wrapper.rotation.y = p[i][3] || 0; f.restMin = null; });
  return true;
}
// drag a dancer on the stage to move them
let dragFig = null, dragOff = null, dragPlane = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || ANIMATOR) return;
  const r = canvas.getBoundingClientRect();
  let x = ((e.clientX - r.left) / r.width) * 2 - 1;
  if (state.mirror) x = -x;
  ray.setFromCamera(new THREE.Vector2(x, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  if (gizmo.object && gizmo.axis) return;          // the move / turn arrows take this one
  let best = null, bd = Infinity;
  for (const entry of state.cast) for (const f of entry.figs) {
    const box = figBox(f);
    const hit = ray.ray.intersectBox(box, new THREE.Vector3());
    if (hit) { const d = hit.distanceTo(ray.ray.origin); if (d < bd) { bd = d; best = { entry, f, y: hit.y }; } }
  }
  // props: precise hit on their meshes
  const hits = ray.intersectObjects(state.props.map((p) => p.holder), true);
  if (hits.length && hits[0].distance < bd) {
    const prop = state.props.find((p) => { let o = hits[0].object; while (o && o !== p.holder) o = o.parent; return !!o; });
    if (prop) {
      selectProp(prop);
      dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -hits[0].point.y);
      const p = floorPoint(e.clientX, e.clientY, dragPlane);
      if (p) {
        dragFig = { prop }; director.dragging = true;
        dragOff = [new THREE.Vector3(prop.x, 0, prop.z).sub(p)];
        controls.enabled = false;
        e.stopImmediatePropagation();
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
      }
      return;
    }
  }
  if (!best) { if (propSel) selectProp(null); return; }
  // drag on a level plane at the grabbed height, so the dancer stays under the cursor
  dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -best.y);
  const p = floorPoint(e.clientX, e.clientY, dragPlane);
  if (!p) return;
  dragFig = best; director.dragging = true;
  dragFig.down = [e.clientX, e.clientY]; dragFig.moved = false;
  // a whole group moves together
  dragOff = best.entry.figs.map((f) => f.wrapper.position.clone().sub(p));
  controls.enabled = false;
  e.stopImmediatePropagation();          // the camera stays put while a dancer is dragged
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic event */ }
}, true);
canvas.addEventListener('pointermove', (e) => {
  if (!dragFig) return;
  const p = floorPoint(e.clientX, e.clientY, dragPlane);
  if (!p) return;
  if (dragFig.prop) { const pr = dragFig.prop; pr.x = p.x + dragOff[0].x; pr.z = p.z + dragOff[0].z; placeProp(pr); return; }
  if (!dragFig.moved && Math.hypot(e.clientX - dragFig.down[0], e.clientY - dragFig.down[1]) < 4) return;   // a click, not a drag (yet)
  dragFig.moved = true;
  dragFig.entry.figs.forEach((f, i) => { f.wrapper.position.x = p.x + dragOff[i].x; f.wrapper.position.z = p.z + dragOff[i].z; f.restMin = null; });
  dragFig.entry.base = null;
});
// after moving a dancer or prop the auto camera waits a few seconds before taking over again
const endDrag = () => { if (dragFig) {
  if (dragFig.prop) saveProps();
  else if (dragFig.entry) { if (dragFig.moved) savePlacement(dragFig.entry); else selectDancer(dragFig.entry); }
  dragFig = null; controls.enabled = true; director.dragging = false; director.pauseUntil = performance.now() + 5000; director.shot = null; } };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------------------------------------------------------------- credits
const about = document.createElement('div');
about.id = 'about';
about.innerHTML = '<div class="card"><h2>D-PLAYER <b>FX</b></h2><small>FBX / GLB / BVH dancers, classic D-Player characters, dances, stages, camera work and skins</small>' +
  '<div class="by">Created by <b>ChiakiMK</b></div><small>Built with Claude (Anthropic)</small>' +
  '<small>D-Player and iDance content © their original creators</small><button id="aboutClose">OK</button></div>';
document.body.appendChild(about);
const showAbout = () => about.classList.add('show');
$('#aboutClose').onclick = () => about.classList.remove('show');
about.onclick = (e) => { if (e.target === about) about.classList.remove('show'); };
$('#logo').onclick = showAbout;
$('#creditLine').onclick = showAbout;


// ---------------------------------------------------------------- song banner (bottom right)
// D-Player shows the song's title and singer for routines listed in Info/albuminfo.xml (and v2 routines that carry
// them). Off by default; Preferences > Banner turns it on and lets you change everything on it.
let albumInfo = null;
async function loadAlbumInfo() {
  albumInfo = new Map();
  try {
    const dir = state.lib.root.replace(/[\\/]+$/, '') + '/Info';
    const f = (await dp.listDir(dir)).find((n) => n.toLowerCase() === 'albuminfo.xml');
    if (!f) return;
    const txt = await readText(dir + '/' + f);
    for (const m of txt.matchAll(/<file\s+([^>]*?)\/?>/gi)) {
      const at = {};
      for (const k of m[1].matchAll(/(\w+)\s*=\s*"([^"]*)"/g)) at[k[1].toLowerCase()] = k[2];
      if (at.name) albumInfo.set(at.name.toLowerCase(), { title: at.title || '', singer: at.singer || '' });
    }
  } catch (e) { console.warn('albuminfo', e); }
}
const bannerEl = document.createElement('div');
bannerEl.id = 'banner';
$('main').appendChild(bannerEl);
function danceInfo() {
  const cur = state.current;
  if (!cur || !cur.item) return null;
  const file = cur.item.path.split(/[\\/]/).pop();
  const own = (state.config.bannerSongs || {})[file.toLowerCase()];
  if (own) return own;
  const a = albumInfo && albumInfo.get(file.toLowerCase());
  if (a) return a;
  const d = state.dances.get(cur.item.path);
  if (d && d.info) return { title: d.info.title, singer: d.info.singer };
  return null;
}
function bannerFill(tpl, v) { return (tpl || '').replace(/\{(\w+)\}/g, (_, k) => v[k.toLowerCase()] ?? ''); }
function updateBanner() {
  const c = state.config || {};
  const b = c.banner || {};
  const fs = document.body.classList.contains('fs');
  const info = danceInfo();
  const v = {
    title: info ? info.title : '', singer: info ? info.singer : '',
    dance: state.current && state.current.item ? state.current.item.name : '',
    character: ($('#charName').textContent || '').replace(/^—$/, ''),
    stage: $('#stageName').textContent || '',
  };
  const l1 = bannerFill(b.line1 ?? '{title}', v).trim();
  const l2 = bannerFill(b.line2 ?? '{singer}', v).trim();
  const custom = (b.line1 && !/\{(title|singer)\}/i.test(b.line1)) || (b.line2 && !/\{(title|singer)\}/i.test(b.line2)) || b.image;
  const show = c.bannerOn && (!b.fullOnly || fs) && (info || custom) && (l1 || l2 || b.image);
  bannerEl.classList.toggle('show', !!show);
  if (!show) return;
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  bannerEl.className = 'show pos-' + (b.pos || 'br');
  bannerEl.style.setProperty('--bfg', b.fg || '#ffffff');
  bannerEl.style.setProperty('--bbg', b.bg || '#e23b78');
  bannerEl.style.setProperty('--bop', b.opacity ?? 0.85);
  bannerEl.style.setProperty('--bsz', (b.size || 100) / 100);
  bannerEl.innerHTML = (b.image ? `<img src="${esc(toURL(b.image))}">` : '') +
    ((l1 || l2) ? `<div>${l1 ? `<b>${esc(l1)}</b>` : ''}${l2 ? `<span>${esc(l2)}</span>` : ''}</div>` : '');
}
if (dp.onFullscreen) dp.onFullscreen(() => setTimeout(updateBanner, 50));

// ---------------------------------------------------------------- preferences (like D-Player's Preferences dialog)
// Graphics: show stage, show shadow, light on, smooth shadow, background colour (skin / desktop / custom)
let desktopBg = '#000000';
function hexColor(c) { return '#' + c.map((v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0')).join(''); }
function skinBgHex() { return skinUI && skinUI.bg ? hexColor(skinUI.bg) : '#' + defaultBg.getHexString(); }
function applyGraphics() {
  const c = state.config || {};
  const show = c.showStage !== false;
  stageHolder.visible = show;
  defaultFloor.visible = show && !state.stage;
  const smooth = c.smoothShadow !== false;
  const type = smooth ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
  if (renderer.shadowMap.type !== type) {
    renderer.shadowMap.type = type;
    shadowLight.shadow.map?.dispose(); shadowLight.shadow.map = null;
    scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.needsUpdate = true; }); });
  }
  blob.material.opacity = smooth ? 1 : 0.75;
  const mode = c.bgMode || 'skin';
  const hex = mode === 'custom' ? (c.bgCustom || '#ffffff') : mode === 'desktop' ? desktopBg : skinBgHex();
  if (scene.background && scene.background.isColor) scene.background = new THREE.Color(hex);
}
// Full Screen Mode: the resolution the dance is drawn at in full screen (on the chosen monitor)
function applyFsRes() {
  const fs = document.body.classList.contains('fs');
  const m = state.config && state.config.fsMode;
  let r = Math.min(window.devicePixelRatio, 2);
  if (fs && m && m.w) r = Math.max(0.25, Math.min(3, m.w / window.screen.width));
  if (Math.abs(renderer.getPixelRatio() - r) > 1e-3) { renderer.setPixelRatio(r); renderer.setSize(canvas.clientWidth, canvas.clientHeight, false); }
}
// "Display contents information": a short card naming what was just loaded
const infoCard = document.createElement('div');
infoCard.id = 'contentInfo';
$('main').appendChild(infoCard);
function contentInfo(kind, name, sub) {
  if (state.config && state.config.contentInfo === false) return;
  const esc = (s) => String(s || '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  const small = sub && !/[\\/]/.test(sub) ? sub : (sub ? norm(sub).split('/').slice(-2, -1)[0] || '' : '');
  infoCard.innerHTML = `<i>${esc(kind)}</i><b>${esc(name)}</b>${small && small !== name ? `<small>${esc(small)}</small>` : ''}`;
  infoCard.classList.add('show');
  clearTimeout(contentInfo._t); contentInfo._t = setTimeout(() => infoCard.classList.remove('show'), 3500);
}
const FS_SIZES = [[7680, 4320], [5120, 2880], [3840, 2160], [3440, 1440], [2560, 1600], [2560, 1440], [2560, 1080], [1920, 1200], [1920, 1080], [1680, 1050], [1600, 900], [1440, 900], [1366, 768], [1280, 1024], [1280, 800], [1280, 720], [1024, 768], [800, 600], [640, 480]];
async function openPrefs() {
  document.querySelectorAll('.skinmenu').forEach((m) => m.remove());
  if ($('#prefs')) return;
  const c = state.config;
  const [skins, displays, dbg] = await Promise.all([listSkins(dp, state.lib.root), dp.displays ? dp.displays() : [], dp.desktopColor ? dp.desktopColor() : '#000000']);
  desktopBg = dbg || '#000000';
  const d = document.createElement('div');
  d.id = 'prefs';
  d.className = 'skinmenu-host';
  const modes = [];
  for (const [di, disp] of displays.entries()) {
    const sizes = FS_SIZES.filter(([w, h]) => w <= disp.width && h <= disp.height);
    if (!sizes.some(([w, h]) => w === disp.width && h === disp.height)) sizes.unshift([disp.width, disp.height]);
    sizes.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    for (const [w, h] of sizes) modes.push({ display: disp.id, w, h, label: (displays.length > 1 ? `Display ${di + 1}${disp.primary ? ' (main)' : ''}: ` : '') + `${w} x ${h} - 32 Colors - ${disp.hz} Hz` });
  }
  const cur = c.fsMode;
  let sel = modes.findIndex((m) => cur && m.display === cur.display && m.w === cur.w && m.h === cur.h);
  if (sel < 0) { const p = displays.find((x) => x.primary) || displays[0]; sel = modes.findIndex((m) => p && m.display === p.id && m.w === p.width && m.h === p.height); }
  const chk = (id, label, on, dis, tip) => `<label class="ck${dis ? ' dis' : ''}"${tip ? ` title="${tip}"` : ''}><input type="checkbox" id="${id}"${on ? ' checked' : ''}${dis ? ' disabled' : ''}> ${label}</label>`;
  const bgMode = c.bgMode || 'skin';
  const bn = c.banner || {};
  const escA = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const songNow = danceInfo() || {};
  d.innerHTML = `<div class="dlg">
  <div class="ttl"><span>${classicUI() ? 'D-Player Preferences' : 'D-Player FX Preferences'}</span>${classicUI() ? '<button class="q" title="Help" data-help>?</button>' : ''}<button class="x" data-x title="Close">✕</button></div>
  <div class="ptabs"><button data-p="g" class="on">Graphics</button><button data-p="u">User Interface</button><button data-p="s">Setting</button><button data-p="x">D-Player FX</button></div>
  <div class="page on" data-p="g">
    <fieldset><legend>Drawing Option</legend><div class="grid2">
      ${chk('pShowStage', 'Show Stage', c.showStage !== false)}${chk('pLight', 'Light On', c.lightOn !== false)}
      ${chk('pShadow', 'Show Shadow', c.shadows !== false)}${chk('pSmooth', 'Smooth Shadow', c.smoothShadow !== false)}

    </div>
    </fieldset>
    <fieldset><legend>Background Color</legend>
      <label class="rd"><input type="radio" name="pBg" value="skin"${bgMode === 'skin' ? ' checked' : ''}> Color from Skin Description <span class="sw" style="background:${skinBgHex()}"></span></label>
      <label class="rd"><input type="radio" name="pBg" value="desktop"${bgMode === 'desktop' ? ' checked' : ''}> Desktop Background Color <span class="sw" style="background:${desktopBg}"></span></label>
      <label class="rd"><input type="radio" name="pBg" value="custom"${bgMode === 'custom' ? ' checked' : ''}> Custom Color <input type="color" id="pBgCustom" class="sw" value="${c.bgCustom || '#ffffff'}"></label>
      <small class="note">Shows behind the dancers when the stage has no sky (or Show Stage is off).</small>
    </fieldset>
  </div>
  <div class="page" data-p="u">
    <fieldset><legend>Skin</legend>
      <select id="pSkin"><option value="">(D-Player FX look)</option>${skins.map((n) => `<option${c.skin === n ? ' selected' : ''}>${n}</option>`).join('')}</select>
    </fieldset>
    <fieldset class="grow"><legend>Full Screen Mode</legend>
      <select id="pFs" size="8">${modes.map((m, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${m.label}</option>`).join('')}</select>
    </fieldset>
  </div>
  <div class="page" data-p="s">
    <fieldset><legend>Option</legend>
      ${chk('pUpdate', 'Check for new versions of D-Player FX', false, true, 'There is no update server for D-Player FX yet')}
      ${chk('pMulti', 'Allow multiple instances', !!c.multiInstance)}
      ${chk('pTop', 'Always on Top Window', !!c.onTop)}
      ${chk('pInfo', 'Display contents Information', c.contentInfo !== false)}
      ${chk('pClassic', 'Classic windows (old Windows style menus, Preferences and Open dialogs)', c.classicUI === true)}
      <small class="note">Multiple instances takes effect the next time D-Player FX starts. With a classic skin, Classic windows is always on. (The "Classic look" button is only the lighting.)</small>
    </fieldset>
  </div>
  <div class="page" data-p="x">
    <div class="fxwrap"><div class="fxnav">${[['v', 'Graphics'], ['p', 'Playback'], ['b', 'Banner'], ['f', 'Face'], ['y', 'Physics'], ['c', 'Camera']].map(([k, t], i) => `<button data-f="${k}"${i ? '' : ' class="on"'}>${t}</button>`).join('')}</div>
    <div class="fxpages">
  <div class="fxpage on" data-f="v">
    <fieldset><legend>iDance look</legend>
      <label class="tx">Character shading <select id="pCharShade"><option value="normal"${(c.charShade || 'normal') !== 'idance' ? ' selected' : ''}>Normal (lit like a 3D model)</option><option value="idance"${c.charShade === 'idance' ? ' selected' : ''}>iDance (soft anime shading, rim light)</option></select></label>
      <label class="tx">Floor reflections <select id="pReflect">${[['off', 'Off (fastest)'], ['fast', 'Fast (half size, every other frame)'], ['full', 'Full (sharpest, slowest)']].map(([k, t]) => `<option value="${k}"${(c.floorReflect === false ? 'off' : (c.reflectQuality || 'fast')) === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <small class="note">On iDance stages with see-through glass floors, the floor mirrors the stage and dancers. It draws the scene twice: choose Off if your frame rate drops.</small>
      <button type="button" id="pIdancePreset" class="wide">Use the full iDance look (shading + reflections + glow)</button>
    </fieldset>
    <fieldset><legend>Screen</legend>
      <label class="ck"><input type="checkbox" id="pShowFps"${c.showFps ? ' checked' : ''}> Show the frame rate (fps) in the corner</label>
      <label class="ck"><input type="checkbox" id="pFsPopup"${c.fsPopup !== false ? ' checked' : ''}> In fullscreen, show the pop-up controls (Exit fullscreen / Show controls) when the mouse moves</label>
      <small class="note">Without the pop-up controls, Esc leaves fullscreen and H shows the controls.</small>
    </fieldset>
    <fieldset><legend>Shadow</legend>
    <label class="tx">Shadow <select id="pShadowStyle"><option value="long"${(c.shadowStyle || 'long') === 'long' ? ' selected' : ''}>Long, to the side (like D-Player)</option><option value="short"${c.shadowStyle === 'short' ? ' selected' : ''}>Short, under the dancers</option></select></label>
    </fieldset>
    <fieldset><legend>View Effect</legend>
      <label class="tx">Effect <select id="pViewFx">${[['none', 'None'], ['glow', 'Glow (lights and signs bleed light)'], ['strong', 'Strong glow'], ['soft', 'Soft focus']].map(([k, t]) => `<option value="${k}"${(c.viewEffect || 'none') === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    </fieldset>
    <fieldset><legend>HD textures</legend>
      <label class="tx">Sharper textures <select id="pHd">${[['off', 'Off (original)'], ['2', '2× (AI upscale)'], ['4', '4× (AI upscale, sharpest)']].map(([k, t]) => `<option value="${k}"${hdScale() === (k === 'off' ? 0 : +k) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="tx">Style <select id="pHdModel"><option value="anime"${(c.hdModel || 'anime') === 'anime' ? ' selected' : ''}>Painted / anime (cleaner)</option><option value="general"${c.hdModel === 'general' ? ' selected' : ''}>Photo / general (more detail)</option></select></label>
      <small class="note">Small textures are made sharper with AI when they load. The texture files are not changed; the results are kept so it's only slow the first time.</small>
    </fieldset>
  </div>
  <div class="fxpage" data-f="p">
    <fieldset><legend>Playback</legend>
      <label class="tx">When a dance ends <select id="pDanceEnd">${[['stop', 'Stop'], ['next', 'Play the next dance']].map(([k, t]) => `<option value="${k}"${(c.danceEnd || 'stop') === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <small class="note">Only when Repeat is off. With Repeat on the dance starts again; with Shuffle on a random dance follows.</small>
    </fieldset>
    <fieldset><legend>Picking characters and stages</legend>
      <label class="rd"><input type="radio" name="pPicker" value="list"${c.picker !== 'strip' ? ' checked' : ''}> List with tabs on the left (D-Player FX)</label>
      <label class="rd"><input type="radio" name="pPicker" value="strip"${c.picker === 'strip' ? ' checked' : ''}> iDance strip of pictures under the view</label>
    </fieldset>
  </div>
  <div class="fxpage" data-f="b">
    <fieldset><legend>Song banner</legend>
      <div class="grid2">${chk('pBanner', 'Show the banner', !!c.bannerOn)}${chk('pBannerFs', 'Only in full screen', !!bn.fullOnly)}</div>
      <label class="tx">Line 1 <input id="pBl1" value="${escA(bn.line1 ?? '{title}')}" spellcheck="false"></label>
      <label class="tx">Line 2 <input id="pBl2" value="${escA(bn.line2 ?? '{singer}')}" spellcheck="false"></label>
      <small class="note">{title} {singer} {dance} {character} {stage} — or type anything</small>
      <div class="brow"><span>Picture</span><button id="pBImg">${bn.image ? escA(bn.image.split(/[\\/]/).pop()) : 'Choose…'}</button><button id="pBImgX" title="No picture">✕</button><input type="file" id="pBFile" accept="image/*" hidden></div>
      <div class="brow"><span>Colors</span><input type="color" id="pBfg" value="${bn.fg || '#ffffff'}" title="Text"><input type="color" id="pBbg" value="${bn.bg || '#e23b78'}" title="Background">
        <select id="pBpos">${[['br', 'Bottom right'], ['bl', 'Bottom left'], ['tr', 'Top right'], ['tl', 'Top left']].map(([k, t]) => `<option value="${k}"${(bn.pos || 'br') === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <label class="tx">Size <input type="range" id="pBsize" min="60" max="220" value="${bn.size || 100}"></label>
      <label class="tx">Opacity <input type="range" id="pBop" min="0" max="1" step="0.05" value="${bn.opacity ?? 0.85}"></label>
    </fieldset>
    <fieldset><legend>This song${state.current && state.current.item ? ': ' + escA(state.current.item.name) : ''}</legend>
      <div class="grid2"><input id="pBtitle" placeholder="Title" value="${escA(songNow.title || '')}"${state.current ? '' : ' disabled'}><input id="pBsinger" placeholder="Singer" value="${escA(songNow.singer || '')}"${state.current ? '' : ' disabled'}></div>
    </fieldset>
  </div>
  <div class="fxpage" data-f="c">
    <fieldset><legend>Camera work (Auto cam / C)</legend>
      ${[['auto', 'The dance\'s own camera when it has one, otherwise follow the dancers'], ['follow', 'Follow the dancers (camera shots around them)'], ['own', 'The dance\'s own camera only (exactly like D-Player)'], ['both', 'Both: the dance\'s camera moves, aimed at the dancers']].map(([k, t]) => `<label class="rd"><input type="radio" name="pCamMode" value="${k}"${(c.camMode || 'auto') === k ? ' checked' : ''}> ${t}</label>`).join('')}
    </fieldset>
    <fieldset><legend>Smoothness</legend>
      <label class="tx">Smooth <input type="range" id="pCamSmooth" min="0" max="1" step="0.05" value="${c.camSmooth ?? 0.35}"></label>
      <small class="note">0 = cuts and moves exactly like D-Player. Higher = the camera glides between shots and follows softly.</small>
    </fieldset>
  </div>
  <div class="fxpage" data-f="y">
    <fieldset><legend>Physics</legend>
      ${chk('pPhys', 'Swing hair, clothes, ears and tails (Y)', c.physics !== false)}
      <label class="tx">Amount <input type="range" id="pPhysAmt" min="0.1" max="1" step="0.05" value="${c.physStrength ?? 1}"></label>
      <small class="note">Lower = calmer and closer to how the model was made (less clipping).</small>
    </fieldset>
    <fieldset><legend>Parts that swing</legend><div class="grid2">
      ${PHYS_PARTS.map(([k, t]) => `<label class="ck"><input type="checkbox" data-part="${k}"${(c.physParts || {})[k] === false ? '' : ' checked'}> ${t}</label>`).join('')}
    </div></fieldset>
    <fieldset><legend>Per character</legend>
      <select id="pPhysWho">${(state.character ? state.character.figs : []).map((f, i) => `<option value="${i}">${escA((f.root.userData.dpSource || 'Dancer ' + (i + 1)).split(/[\\/]/).pop())}</option>`).join('') || '<option value="">(no character on stage)</option>'}</select>
      <div id="pPhysOwn"></div>
    </fieldset>
  </div>
  <div class="fxpage" data-f="f">
    <fieldset><legend>Auto blink</legend>
      ${chk('pBlink', 'Blink every few seconds', !!c.autoBlink)}
      <label class="tx">Every <input type="range" id="pBlinkEvery" min="1.5" max="10" step="0.5" value="${c.blinkEvery || 4}"></label>
    </fieldset>
    <fieldset><legend>Auto face</legend>
      ${chk('pFace', 'Change expressions while dancing', !!c.autoFace)}
      <label class="tx">Every <input type="range" id="pFaceEvery" min="2" max="15" step="0.5" value="${c.faceEvery || 5}"></label>
    </fieldset>
    <fieldset><legend>Per character</legend>
      <select id="pFaceWho">${(state.character ? state.character.figs : []).map((f, i) => `<option value="${i}">${escA((f.root.userData.dpSource || 'Dancer ' + (i + 1)).split(/[\\/]/).pop())}</option>`).join('') || '<option value="">(no character on stage)</option>'}</select>
      <div id="pFaceList"></div>
      <small class="note">Tick the faces auto face may use. "Keep" shows that face all the time.</small>
    </fieldset>
    <label class="tx">Use on <select id="pFaceOn">${[['both', 'Classic and 3D (FBX / GLB / VRM)'], ['classic', 'Classic characters only'], ['3d', '3D models only (FBX / GLB / VRM)']].map(([k, t]) => `<option value="${k}"${(c.faceTargets || 'both') === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <small class="note">Classic characters use the face pictures in their folder (a closed-eye face is made when they have none). 3D models use their blink / smile blend shapes. Off = the character's own face animation.</small>
  </div>
    </div></div>
  </div>
  <div class="btns"><button data-ok>OK</button><button data-x>Cancel</button><button data-apply disabled>Apply</button></div>
</div>`;
  document.body.appendChild(d);
  document.body.classList.add('prefsopen');
  syncOverlay();
  const q = (s) => d.querySelector(s);
  d.querySelectorAll('.ptabs button').forEach((b) => b.onclick = () => {
    d.querySelectorAll('.ptabs button, .page').forEach((x) => x.classList.toggle('on', x.dataset.p === b.dataset.p));
  });
  d.querySelectorAll('.fxnav button').forEach((b) => b.onclick = () => {
    d.querySelectorAll('.fxnav button, .fxpage').forEach((x) => x.classList.toggle('on', x.dataset.f === b.dataset.f));
  });
  if (classicUI()) d.classList.add('classic');
  q('#pIdancePreset').onclick = () => { q('#pCharShade').value = 'idance'; if (q('#pReflect').value === 'off') q('#pReflect').value = 'fast'; q('#pViewFx').value = 'glow'; applyBtn.disabled = false; };
  const helpB = q('[data-help]'); if (helpB) helpB.onclick = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' }));
  const applyBtn = q('[data-apply]');
  d.addEventListener('input', () => { applyBtn.disabled = false; });
  d.addEventListener('change', () => { applyBtn.disabled = false; });
  q('#pBgCustom').addEventListener('click', () => { q('input[name=pBg][value=custom]').checked = true; });
  // per-character faces
  const faceCharEdit = JSON.parse(JSON.stringify(c.faceChar || {}));
  const renderFaceList = () => {
    const box = q('#pFaceList'); box.innerHTML = '';
    const f = state.character && state.character.figs[+q('#pFaceWho').value];
    if (!f) return;
    const src = f.root.userData.dpSource || '';
    const cur = faceCharEdit[src] || {};
    const ch = faceChoices(f);
    if (!ch.length) { box.innerHTML = '<small class="note">This character has no other faces.</small>'; return; }
    const row = (key, label, tex) => {
      const r = document.createElement('div'); r.className = 'frow';
      const used = !cur.use || cur.use.includes(key);
      r.innerHTML = `<label class="ck">${key === '' ? '' : `<input type="checkbox" data-use="${escA(key)}"${used ? ' checked' : ''}>`}<span class="fl"></span></label><label class="ck keep"><input type="radio" name="pFaceKeep" value="${escA(key)}"${(cur.fixed || '') === key ? ' checked' : ''}> ${key === '' ? 'Keep nothing (normal)' : 'Keep'}</label>`;
      const fl = r.querySelector('.fl');
      if (tex) { const t = texThumb(tex, 28); t.className = 'fth'; fl.appendChild(t); }
      fl.appendChild(document.createTextNode(label));
      box.appendChild(r);
    };
    row('', '', null);
    ch.forEach((x) => row(x.key, x.label, x.tex));
    box.onchange = () => {
      const use = [...box.querySelectorAll('[data-use]')].filter((i) => i.checked).map((i) => i.dataset.use);
      const keep = (box.querySelector('input[name=pFaceKeep]:checked') || {}).value || '';
      const v = {};
      if (use.length !== ch.length) v.use = use;
      if (keep) v.fixed = keep;
      if (Object.keys(v).length) faceCharEdit[src] = v; else delete faceCharEdit[src];
      applyBtn.disabled = false;
    };
  };
  q('#pFaceWho').onchange = renderFaceList;
  // per-character physics
  const physCharEdit = JSON.parse(JSON.stringify(c.physChar || {}));
  const renderPhysOwn = () => {
    const box = q('#pPhysOwn'); box.innerHTML = '';
    const f = state.character && state.character.figs[+q('#pPhysWho').value];
    if (!f) return;
    const src = f.root.userData.dpSource || '';
    const rig = physRigOf(f);
    const has = new Set((rig ? rig.joints : []).map((j) => j.k.part));
    if (!has.size) { box.innerHTML = '<small class="note">This character has no hair / cloth / tail bones, so physics doesn\'t move anything on it.</small>'; return; }
    const cur = physCharEdit[src] || {};
    const mode = cur.off ? 'off' : cur.own ? 'own' : 'all';
    box.innerHTML = `<div class="grid2">${[['all', 'Same as everyone'], ['own', 'Its own settings'], ['off', 'No physics']].map(([k, t]) => `<label class="ck"><input type="radio" name="pPhysMode" value="${k}"${mode === k ? ' checked' : ''}> ${t}</label>`).join('')}</div>
      <div class="pown"${mode === 'own' ? '' : ' hidden'}>
        <label class="tx">Amount <input type="range" id="pPhysOwnAmt" min="0.1" max="1" step="0.05" value="${cur.strength ?? 1}"></label>
        <div class="grid2">${PHYS_PARTS.filter(([k]) => has.has(k)).map(([k, t]) => `<label class="ck"><input type="checkbox" data-opart="${k}"${(cur.parts || {})[k] === false ? '' : ' checked'}> ${t}</label>`).join('')}</div>
      </div>`;
    const sync = () => {
      const m = box.querySelector('input[name=pPhysMode]:checked').value;
      box.querySelector('.pown').hidden = m !== 'own';
      if (m === 'all') delete physCharEdit[src];
      else if (m === 'off') physCharEdit[src] = { off: true };
      else physCharEdit[src] = { own: true, strength: +box.querySelector('#pPhysOwnAmt').value,
        parts: Object.fromEntries([...box.querySelectorAll('[data-opart]')].map((x) => [x.dataset.opart, x.checked])) };
      applyBtn.disabled = false;
    };
    box.onchange = sync; box.oninput = sync;
  };
  q('#pPhysWho').onchange = renderPhysOwn;
  renderPhysOwn();
  renderFaceList();
  let bImage = bn.image || '';
  q('#pBImg').onclick = () => q('#pBFile').click();
  q('#pBFile').onchange = (e) => { const f = e.target.files[0]; if (f) { bImage = dp.pathForFile(f); q('#pBImg').textContent = f.name; applyBtn.disabled = false; } };
  q('#pBImgX').onclick = () => { bImage = ''; q('#pBImg').textContent = 'Choose…'; applyBtn.disabled = false; };
  const close = () => { d.remove(); document.body.classList.remove('prefsopen'); syncOverlay(); };
  const apply = () => {
    const patch = {
      shadowStyle: q('#pShadowStyle').value, physics: q('#pPhys').checked,
      physStrength: +q('#pPhysAmt').value,
      camMode: q('input[name=pCamMode]:checked').value, camSmooth: +q('#pCamSmooth').value,
      physParts: Object.fromEntries([...d.querySelectorAll('[data-part]')].map((x) => [x.dataset.part, x.checked])),
      showStage: q('#pShowStage').checked, lightOn: q('#pLight').checked, shadows: q('#pShadow').checked, smoothShadow: q('#pSmooth').checked,
      bgMode: q('input[name=pBg]:checked').value, bgCustom: q('#pBgCustom').value,
      multiInstance: q('#pMulti').checked, danceEnd: q('#pDanceEnd').value, viewEffect: q('#pViewFx').value, charShade: q('#pCharShade').value, floorReflect: q('#pReflect').value !== 'off', reflectQuality: q('#pReflect').value === 'off' ? (c.reflectQuality || 'fast') : q('#pReflect').value,
      showFps: q('#pShowFps').checked, fsPopup: q('#pFsPopup').checked, classicUI: q('#pClassic').checked,
      picker: (q('input[name=pPicker]:checked') || {}).value || 'list', onTop: q('#pTop').checked, contentInfo: q('#pInfo').checked,
    };
    patch.autoBlink = q('#pBlink').checked; patch.autoFace = q('#pFace').checked;
    patch.faceTargets = q('#pFaceOn').value;
    patch.faceChar = faceCharEdit;
    patch.physChar = physCharEdit;
    patch.blinkEvery = +q('#pBlinkEvery').value; patch.faceEvery = +q('#pFaceEvery').value;
    patch.bannerOn = q('#pBanner').checked;
    patch.banner = { fullOnly: q('#pBannerFs').checked, line1: q('#pBl1').value, line2: q('#pBl2').value, image: bImage,
      fg: q('#pBfg').value, bg: q('#pBbg').value, pos: q('#pBpos').value, size: +q('#pBsize').value, opacity: +q('#pBop').value };
    if (state.current && state.current.item) {
      const key = state.current.item.path.split(/[\\/]/).pop().toLowerCase();
      const t = q('#pBtitle').value.trim(), s = q('#pBsinger').value.trim();
      const base = (() => { const o = state.config.bannerSongs; state.config.bannerSongs = Object.assign({}, o, { [key]: undefined }); const r = danceInfo() || {}; state.config.bannerSongs = o; return r; })();
      const songs = Object.assign({}, state.config.bannerSongs || {});
      if ((t || s) && (t !== (base.title || '') || s !== (base.singer || ''))) songs[key] = { title: t, singer: s }; else delete songs[key];
      patch.bannerSongs = songs;
    }
    const fm = modes[+q('#pFs').value];
    if (fm) patch.fsMode = { display: fm.display, w: fm.w, h: fm.h };
    patch.hdTex = q('#pHd').value; patch.hdModel = q('#pHdModel').value;
    const hdChanged = patch.hdTex !== (state.config.hdTex || 'off') || patch.hdModel !== (state.config.hdModel || 'anime');
    const reflChanged = patch.floorReflect !== (state.config.floorReflect !== false);
    Object.assign(state.config, patch);
    if (reflChanged && state.stage && /\.dsb$/i.test(state.stageFile || '')) { const it = state.lib.stages.find((x) => x.path === state.stageFile); if (it) loadStage(it); }
    dp.setConfig(patch);
    if (hdChanged) refreshHD();
    applyViewEffect(); applyPicker(); applyClassicUI();
    applyShadows(); applyLook(); applyFsRes(); updateBanner(); applyPhysicsBtn();
    dp.alwaysOnTop(patch.onTop); $('#ontop').classList.toggle('on', patch.onTop);
    applyBtn.disabled = true;
    const skin = q('#pSkin').value || null;
    if (skin !== (c.skin || null)) { close(); dp.setSkin(skin); return false; }
    return true;
  };
  applyBtn.onclick = apply;
  q('[data-ok]').onclick = () => { if (apply() !== false) close(); };
  d.querySelectorAll('[data-x]').forEach((b) => b.onclick = close);
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && e.target.tagName !== 'SELECT') q('[data-ok]').click(); e.stopPropagation(); });
  d.onmousedown = (e) => { if (e.target === d) close(); };
}
$('#prefsBtn').onclick = openPrefs;

// the original D-Player's look for dialogs and menus: with a skin on (or Preferences > D-Player FX > Graphics)
function classicUI() { return !!state.config.skin || state.config.classicUI === true; }
function applyClassicUI() {
  document.body.classList.toggle('classicui', state.config.classicUI === true);
  document.body.classList.toggle('showfps', !!state.config.showFps);
  if (state.stage) state.stage.userData.reflectQuality = state.config.reflectQuality || 'fast';
}

// ---------------------------------------------------------------- classic Windows "Open" dialog (Open Dance Sequence(s) / Open Sound)
const DANCE_EXT = ['dsq', 'fbx', 'glb', 'gltf', 'bvh', 'vmd'], SOUND_EXT = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'wma'];
function classicOpen({ title, dir, types, check, multi }) {
  return new Promise((res) => {
    const root = state.lib.root.replace(/\\/g, '/');
    let cur = (dir || root).replace(/\\/g, '/'), type = 0, items = [], sel = new Set(), back = [];
    const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    const d = document.createElement('div'); d.className = 'cod-wrap';
    d.innerHTML = `<div class="cod" role="dialog">
      <div class="cod-t"><span>${esc(title)}</span><button class="cod-q" title="Help">?</button><button class="cod-x" title="Close">✕</button></div>
      <div class="cod-body">
        <div class="cod-look"><label>Look <u>i</u>n:</label><select class="cod-in"></select>
          <button class="cod-b cod-back" title="Back"><svg viewBox="0 0 16 16"><path d="M10 3 5 8l5 5" fill="none" stroke="#2a61b8" stroke-width="2.2"/></svg></button>
          <button class="cod-b cod-up" title="Up One Level"><svg viewBox="0 0 16 16"><path d="M1 4h5l1 1h7v9H1z" fill="#f3d27a" stroke="#b28b2e"/><path d="M8 13V7M5 9.5 8 6.5l3 3" fill="none" stroke="#2a8a2a" stroke-width="1.6"/></svg></button>
          <button class="cod-b cod-new" title="Create New Folder"><svg viewBox="0 0 16 16"><path d="M1 4h5l1 1h7v9H1z" fill="#f3d27a" stroke="#b28b2e"/><path d="M12 1v4M10 3h4" stroke="#d99a00" stroke-width="1.4"/></svg></button>
          <button class="cod-b cod-view" title="View Menu"><svg viewBox="0 0 16 16"><path d="M2 3h4v4H2zm6 0h6v1.5H8zm0 2.5h4v1H8zM2 9h4v4H2zm6 0h6v1.5H8zm0 2.5h4v1H8z" fill="#4a6fa8"/></svg>▾</button>
        </div>
        <div class="cod-mid">
          <div class="cod-places">
            <button data-pl="recent"><i>🕘</i>Recent Places</button>
            <button data-pl="root"><i>🖥</i>D-Player</button>
            <button data-pl="seq"><i>🕺</i>Sequences</button>
            <button data-pl="music"><i>🎵</i>Music</button>
            <button data-pl="dances"><i>📁</i>Dances</button>
          </div>
          <div class="cod-list"><div class="cod-hd"><span>Name</span><span>Date modified</span><span>Type</span><span>Size</span></div><div class="cod-rows" tabindex="0"></div></div>
        </div>
        <div class="cod-f"><label>File <u>n</u>ame:</label><input class="cod-name" spellcheck="false"><button class="cod-ok">&nbsp;<u>O</u>pen&nbsp;</button></div>
        <div class="cod-f"><label>Files of <u>t</u>ype:</label><select class="cod-type">${types.map((t, i) => `<option value="${i}">${esc(t.label)}</option>`).join('')}</select><button class="cod-cancel">Cancel</button></div>
        ${check ? `<label class="cod-chk"><input type="checkbox" class="cod-c"${check.on ? ' checked' : ''}> ${esc(check.label)}</label>` : ''}
      </div></div>`;
    document.body.appendChild(d); syncOverlay();
    const q = (s) => d.querySelector(s), rows = q('.cod-rows'), nameI = q('.cod-name');
    const finish = (v) => { d.remove(); syncOverlay(); res(v); };
    const dt = (ms) => { if (!ms) return ''; const t = new Date(ms); const p = (n) => String(n).padStart(2, '0'); let h = t.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${t.getMonth() + 1}/${t.getDate()}/${t.getFullYear()} ${h}:${p(t.getMinutes())} ${ap}`; };
    const kb = (n) => n ? Math.max(1, Math.round(n / 1024)).toLocaleString() + ' KB' : '';
    const typeOf = (it) => it.dir ? 'File folder' : ({ dsq: 'DSQ File', mp3: 'MP3 Format Sound', wav: 'Wave Sound', ogg: 'OGG File', fbx: 'FBX File', bvh: 'BVH File', vmd: 'VMD File' }[extOf(it.name)] || extOf(it.name).toUpperCase() + ' File');
    const fillLook = () => {
      // the path from the drive down to the current folder, like Windows' "Look in" tree
      const parts = cur.split('/'); const opts = [];
      for (let i = 1; i <= parts.length; i++) { const p = parts.slice(0, i).join('/') || '/'; if (!parts[i - 1] && i > 1) continue; opts.push(p); }
      q('.cod-in').innerHTML = opts.map((p, i) => `<option value="${esc(p)}"${i === opts.length - 1 ? ' selected' : ''} style="padding-left:${i * 8}px">${'\u00a0'.repeat(i * 2)}${i ? '📁 ' : '💽 '}${esc(p.split('/').pop() || p)}</option>`).join('');
    };
    const go = async (p, push = true) => {
      const list = await dp.listDirStat(p);
      if (!list) { toast('That folder cannot be opened'); return; }
      if (push && p !== cur) back.push(cur);
      cur = p.replace(/\/+$/, '') || '/'; sel.clear(); fillLook(); render(list);
    };
    let raw = [];
    const render = (list) => {
      if (list) raw = list;
      const exts = types[type].exts;
      items = raw.filter((it) => !/^\./.test(it.name) && (it.dir || !exts || exts.includes(extOf(it.name))))
        .sort((x, y) => (y.dir - x.dir) || x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true }));
      rows.innerHTML = items.map((it, i) => `<div class="cod-r${sel.has(i) ? ' on' : ''}" data-i="${i}"><span><i>${it.dir ? '📁' : (SOUND_EXT.includes(extOf(it.name)) ? '🎵' : '📄')}</i>${esc(it.dir ? it.name : it.name)}</span><span>${dt(it.mtime)}</span><span>${typeOf(it)}</span><span>${it.dir ? '' : kb(it.size)}</span></div>`).join('') || '<div class="cod-empty">This folder is empty.</div>';
    };
    const pickedFiles = () => [...sel].map((i) => items[i]).filter((it) => it && !it.dir);
    const syncName = () => { const f = pickedFiles(); nameI.value = f.length > 1 ? f.map((x) => `"${x.name}"`).join(' ') : f.length ? f[0].name : nameI.value; };
    let anchor = -1;
    rows.onclick = (e) => {
      const r = e.target.closest('.cod-r'); if (!r) { sel.clear(); render(); return; }
      const i = +r.dataset.i;
      if (multi && e.shiftKey && anchor >= 0) { sel.clear(); for (let k = Math.min(anchor, i); k <= Math.max(anchor, i); k++) sel.add(k); }
      else if (multi && (e.ctrlKey || e.metaKey)) { sel.has(i) ? sel.delete(i) : sel.add(i); anchor = i; }
      else { sel.clear(); sel.add(i); anchor = i; }
      render(); syncName();
    };
    rows.ondblclick = (e) => { const r = e.target.closest('.cod-r'); if (!r) return; const it = items[+r.dataset.i]; if (it.dir) go(cur + '/' + it.name); else { sel.clear(); sel.add(+r.dataset.i); accept(); } };
    const accept = () => {
      let files = pickedFiles().map((it) => cur + '/' + it.name);
      if (!files.length) {
        const v = nameI.value.trim().replace(/^"|"$/g, ''); if (!v) return;
        const hit = items.find((it) => it.name.toLowerCase() === v.toLowerCase() || it.name.toLowerCase().replace(/\.[^.]+$/, '') === v.toLowerCase());
        if (hit && hit.dir) { go(cur + '/' + hit.name); nameI.value = ''; return; }
        if (!hit) { toast(`${v}\nFile not found.\nCheck the file name and try again.`, 3500); return; }
        files = [cur + '/' + hit.name];
      }
      finish({ files, check: check ? q('.cod-c').checked : false });
    };
    q('.cod-ok').onclick = accept;
    q('.cod-cancel').onclick = q('.cod-x').onclick = () => finish(null);
    q('.cod-q').onclick = () => toast('Pick a file and press Open. Double-click a folder to go into it.', 3500);
    q('.cod-up').onclick = () => { const p = cur.replace(/\/[^/]*$/, ''); if (p && p !== cur) go(p); };
    q('.cod-back').onclick = () => { if (back.length) go(back.pop(), false); };
    q('.cod-new').onclick = () => toast('New folders can be made in Explorer', 2500);
    q('.cod-view').onclick = () => d.querySelector('.cod').classList.toggle('icons');
    q('.cod-in').onchange = (e) => go(e.target.value);
    q('.cod-type').onchange = (e) => { type = +e.target.value; sel.clear(); render(); };
    const places = { root, seq: root + '/Sequences', music: root + '/Music', dances: root + '/Dances', recent: (state.config.lastOpenDir || cur) };
    d.querySelectorAll('.cod-places button').forEach((b) => b.onclick = () => go(places[b.dataset.pl]));
    d.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') finish(null);
      else if (e.key === 'Enter') accept();
      else if (e.key === 'Backspace' && document.activeElement !== nameI) q('.cod-up').click();
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && document.activeElement !== nameI && items.length) {
        const c = sel.size ? [...sel][0] : -1; const n = Math.max(0, Math.min(items.length - 1, c + (e.key === 'ArrowDown' ? 1 : -1)));
        sel.clear(); sel.add(n); anchor = n; render(); syncName(); rows.children[n]?.scrollIntoView({ block: 'nearest' }); e.preventDefault();
      }
    });
    // dragging by the title bar
    const t = q('.cod-t'), box = q('.cod');
    t.onpointerdown = (e) => {
      if (e.target.closest('button')) return;
      const r = box.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
      const mv = (ev) => { box.style.left = (ev.clientX - ox) + 'px'; box.style.top = Math.max(0, ev.clientY - oy) + 'px'; box.style.transform = 'none'; };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    };
    go(cur, false).then(() => { if (!raw.length && !items.length) {} rows.focus(); });
  });
}
const sameP = (x, y) => x.replace(/\\/g, '/').toLowerCase() === y.replace(/\\/g, '/').toLowerCase();
function danceItemFor(p) {
  return state.lib.dances.find((x) => sameP(x.path, p)) || { path: p, name: fileName(p), kind: extOf(p), classic: extOf(p) === 'dsq' };
}
async function openSequenceDialog() {
  const c = state.config, root = state.lib.root.replace(/\\/g, '/');
  const curDance = state.current && state.current.item && state.current.item.path;
  const start = c.lastSeqDir || (curDance ? dirOf(curDance) : root + '/Sequences');
  const r = await classicOpen({
    title: 'Open Dance Sequence(s)', dir: start, multi: true,
    types: [{ label: 'Sequence (.dsq)', exts: ['dsq'] }, { label: 'All dances (.dsq .fbx .bvh .vmd .glb)', exts: DANCE_EXT }, { label: 'All Files (*.*)', exts: null }],
    check: { label: 'Popup MP3 selection dialog', on: !!c.popupMp3 },
  });
  if (!r) return;
  c.popupMp3 = r.check; c.lastSeqDir = dirOf(r.files[0]); c.lastOpenDir = c.lastSeqDir;
  dp.setConfig({ popupMp3: r.check, lastSeqDir: c.lastSeqDir, lastOpenDir: c.lastOpenDir });
  const dances = r.files.filter((f) => DANCE_EXT.includes(extOf(f)));
  if (!dances.length) { toast('That is not a dance sequence', 3000); return; }
  if (dances.length > 1) state.openQueue = dances.slice(1).map(danceItemFor);
  await playDance(danceItemFor(dances[0]));
  if (r.check) await openSoundDialog();
}
async function openSoundDialog() {
  const c = state.config, root = state.lib.root.replace(/\\/g, '/');
  const r = await classicOpen({
    title: 'Open Sound', dir: c.lastSoundDir || root + '/Music',
    types: [{ label: 'Sound (.mp3 .wav .ogg)', exts: SOUND_EXT }, { label: 'All Files (*.*)', exts: null }],
  });
  if (!r) return;
  const f = r.files[0]; if (!SOUND_EXT.includes(extOf(f))) { toast('That is not a sound file', 3000); return; }
  c.lastSoundDir = dirOf(f); c.lastOpenDir = c.lastSoundDir; dp.setConfig({ lastSoundDir: c.lastSoundDir, lastOpenDir: c.lastOpenDir });
  playMusic(state.lib.music.find((x) => sameP(x.path, f)) || { path: f, name: fileName(f) });
}

// ---------------------------------------------------------------- iDance-style picker (strip of pictures)
// Characters / Stages (and Dances) as a row of thumbnails with pages, like iDance's "character select" panel.
// Shown as its own panel at the bottom of the view (Preferences > User Interface > Picker), and inside skins that
// have a <Selector> strip.
const picker = { mode: 'characters', page: 0, hosts: [] };
function pickerItems(mode) { return mode === 'stages' ? state.lib.stages : mode === 'dances' ? state.lib.dances : state.lib.characters; }
function pickerRender() {
  picker.hosts = picker.hosts.filter((h) => h.el.isConnected);
  for (const h of picker.hosts) h.render();
}
function pickerPick(it, e) {
  if (picker.mode === 'characters') { if (e.ctrlKey || e.shiftKey) toggleCharacter(it); else loadCharacter(it); }
  else if (picker.mode === 'stages') loadStage(it);
  else playDance(it);
  setTimeout(pickerRender, 400);
}
function pickerIsOn(it) {
  if (picker.mode === 'characters') return (state.cast || []).some((x) => x.item && x.item.path === it.path);
  if (picker.mode === 'stages') return state.stageFile === it.path;
  return state.current && state.current.item && state.current.item.path === it.path;
}
// strip of thumbnails in `el`; returns how many fit
function pickerStrip(el, { size = 52, frame = null } = {}) {
  const items = pickerItems(picker.mode);
  // a skin's selector can be a tall, narrow column: then the pictures go top to bottom
  const vert = el.clientHeight > el.clientWidth * 1.4;
  el.style.flexDirection = vert ? 'column' : '';
  el.style.flexWrap = 'nowrap';
  const per = Math.max(1, Math.floor(((vert ? el.clientHeight : el.clientWidth) - 4) / (size + 4)));
  const pages = Math.max(1, Math.ceil(items.length / per));
  picker.page = Math.max(0, Math.min(pages - 1, picker.page));
  el.innerHTML = '';
  for (const it of items.slice(picker.page * per, picker.page * per + per)) {
    const b = document.createElement('button');
    b.className = 'pk-item' + (pickerIsOn(it) ? ' on' : '');
    b.title = it.name + (picker.mode === 'characters' ? '\n(Ctrl+click: add to the stage)' : '');
    b.style.width = b.style.height = size + 'px';
    if (frame) b.style.backgroundImage = `url(${toURL(frame)})`;
    if (it.thumb) { const img = document.createElement('img'); img.src = toURL(it.thumb); img.loading = 'lazy'; b.appendChild(img); }
    else { const s = document.createElement('span'); s.textContent = it.name.slice(0, 8); b.appendChild(s); }
    b.onclick = (e) => pickerPick(it, e);
    el.appendChild(b);
  }
  el.onwheel = (e) => { e.preventDefault(); picker.page += e.deltaY > 0 ? 1 : -1; pickerRender(); };
  return { per, pages };
}
function pickerPanel() {
  let p = document.getElementById('picker');
  if (p) return p;
  p = document.createElement('div');
  p.id = 'picker';
  p.innerHTML = `<div class="pk-top"><button data-m="characters">Characters</button><button data-m="stages">Stages</button><button data-m="dances">Dances</button>
      <button class="pk-list" title="The full lists (music, props...)">List…</button><span class="pk-title">Play settings</span><label class="pk-vol">Volume <input type="range" min="0" max="1" step="0.01"></label><button class="pk-x" title="Close (back to the list)">✕</button></div>
    <div class="pk-strip"></div>
    <div class="pk-bot"><button class="pk-prev" title="Previous page">◀◀◀◀</button><button class="pk-next" title="Next page">▶▶▶▶</button><div class="pk-pages"></div>
      <span class="pk-round"><button data-a="repeat" title="Repeat">⟲</button><button data-a="info" title="Song information">i</button><button data-a="shadow" title="Shadow">S</button><button data-a="camera" title="Camera work">C</button></span></div>`;
  document.querySelector('main').appendChild(p);
  const strip = p.querySelector('.pk-strip');
  const vol = p.querySelector('.pk-vol input');
  vol.oninput = () => { $('#volume').value = vol.value; $('#volume').dispatchEvent(new Event('input')); };
  p.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => { picker.mode = b.dataset.m; picker.page = 0; pickerRender(); });
  p.querySelector('.pk-prev').onclick = () => { picker.page--; pickerRender(); };
  p.querySelector('.pk-next').onclick = () => { picker.page++; pickerRender(); };
  p.querySelector('.pk-list').onclick = () => document.body.classList.toggle('lib');
  if (!document.getElementById('libClose')) { const cl = document.createElement('button'); cl.id = 'libClose'; cl.textContent = '✕'; cl.title = 'Close'; cl.onclick = () => document.body.classList.remove('lib'); $('aside').appendChild(cl); }
  p.querySelector('.pk-x').onclick = () => { state.config.picker = 'list'; dp.setConfig({ picker: 'list' }); applyPicker(); };
  p.querySelector('[data-a=repeat]').onclick = () => { $('#repeat').click(); pickerRender(); };
  p.querySelector('[data-a=info]').onclick = () => { const c = state.config; c.bannerOn = !c.bannerOn; dp.setConfig({ bannerOn: c.bannerOn }); updateBanner(true); };
  p.querySelector('[data-a=shadow]').onclick = () => { $('#shadowBtn').click(); pickerRender(); };
  p.querySelector('[data-a=camera]').onclick = () => { $('#autocam').click(); pickerRender(); };
  picker.hosts.push({ el: p, render: () => {
    p.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === picker.mode));
    const { pages } = pickerStrip(strip);
    const pg = p.querySelector('.pk-pages'); pg.innerHTML = '';
    const first = Math.max(0, Math.min(picker.page - 3, pages - 7));
    for (let i = first; i < Math.min(pages, first + 7); i++) {
      const b = document.createElement('button'); b.textContent = i + 1; b.className = i === picker.page ? 'on' : '';
      b.onclick = () => { picker.page = i; pickerRender(); };
      pg.appendChild(b);
    }
    vol.value = state.music.volume;
    p.querySelector('[data-a=repeat]').classList.toggle('on', $('#repeat').classList.contains('on'));
    p.querySelector('[data-a=shadow]').classList.toggle('on', state.config.shadows !== false);
    p.querySelector('[data-a=camera]').classList.toggle('on', !!state.autoCam);
  } });
  new ResizeObserver(() => pickerRender()).observe(strip);
  return p;
}
// Preferences > User Interface > Picker: the list of tabs on the left, or the iDance strip under the view
function applyPicker() {
  const strip = state.config.picker === 'strip';
  document.body.classList.toggle('pickerstrip', strip);
  if (strip) pickerPanel(); else { const p = document.getElementById('picker'); if (p) p.remove(); }
  window.dispatchEvent(new Event('resize'));
  pickerRender();
}

// ---------------------------------------------------------------- native D-Player skins
let skinUI = null, lastStageItem = null;
function openLibrary(tab) {
  document.body.classList.add('lib');
  const b = document.querySelector(`.tabs button[data-tab="${tab}"]`);
  if (b) b.click();
}
function skinAct(fn, attrs) {
  const seekBy = (s) => { if (state.music.src && isFinite(state.music.duration)) state.music.currentTime = Math.max(0, state.music.currentTime + s); else if (state.current) state.current.action.time = Math.max(0, state.current.action.time + s); };
  switch (fn) {
    case 'play': setPlaying(true); break;
    case 'pause': setPlaying(!state.playing); break;
    case 'stop': setPlaying(false); if (state.music.src) state.music.currentTime = 0; if (state.current) state.current.action.time = 0; break;
    case 'rewind': case 'prior bar': seekBy(-5); break;
    case 'next bar': case 'forward': seekBy(5); break;
    case 'opensound': openSoundDialog(); break;
    case 'opensequence': openSequenceDialog(); break;
    case 'selectcharacter': if (skinUI && skinUI.hasSelector) { picker.mode = 'characters'; picker.page = 0; pickerRender(); } else openLibrary('characters'); break;
    case 'selectstage': if (skinUI && skinUI.hasSelector) { picker.mode = 'stages'; picker.page = 0; pickerRender(); } else openLibrary('stages'); break;
    case 'scrollupselector': picker.page--; pickerRender(); break;
    case 'scrolldownselector': picker.page++; pickerRender(); break;
    case 'snapshot': snapShot(); break;
    case 'loop': case 'loopall': $('#repeat').click(); break;
    case 'window': document.body.classList.toggle('lib'); break;
    case 'togglestage':
      if (state.stage) { lastStageItem = state.lib.stages.find((x) => x.path === state.stageFile) || null; clearStage(); }
      else if (lastStageItem) loadStage(lastStageItem); else openLibrary('stages');
      break;
    case 'mirrormode': $('#mirror').click(); break;
    case 'cameraanimation': $('#autocam').click(); break;
    case 'fullscreen': case 'fitscreen': dp.toggleFullscreen(); break;
    case 'minimize': dp.minimize(); break;
    case 'exit': dp.quit(); break;
    case 'originalspeed': setSpeed(1); break;
    case 'halfspeed': setSpeed(0.5); break;
    case 'quarterspeed': setSpeed(0.25); break;
    case 'preference': openPrefs(); break;
    case 'url': case 'about': showAbout(); break;          // the skins' logo / About buttons show our credits
    case 'toggleshadow': $('#shadowBtn').click(); break;
    case 'snow': $('#snowBtn').click(); break;
    case 'openstage': openLibrary('stages'); break;
    case 'openmulticharacter': openLibrary('characters'); break;
    default: toast('"' + (attrs.tooltip || fn) + '" is not available in D-Player FX');
  }
}
function setSpeed(v) { $('#speed').value = v; $('#speed').oninput({ target: $('#speed') }); }
// what the skins' knobs and sliders move (all as 0..1; speed 0.5 = normal, 0 = quarter, 1 = double)
const skinCtl = {
  get(kind) {
    if (kind === 'volume') return state.music.volume;
    if (kind === 'speed') { const s = state.speed || 1; return s <= 1 ? ((s - 0.25) / 0.75) * 0.5 : 0.5 + (s - 1) * 0.5; }
    const t = skinCtl.time(); return t.dur ? t.cur / t.dur : 0;
  },
  set(kind, v) {
    if (kind === 'volume') { $('#volume').value = v; $('#volume').dispatchEvent(new Event('input')); return; }
    if (kind === 'speed') { setSpeed(Math.round((v <= 0.5 ? 0.25 + (v / 0.5) * 0.75 : 1 + (v - 0.5) * 2) * 20) / 20); return; }
    const t = skinCtl.time();
    if (!t.dur) return;
    if (state.music.src && isFinite(state.music.duration)) state.music.currentTime = v * state.music.duration;
    else if (state.current) state.current.action.time = v * state.current.clip.duration;
  },
  time() {
    if (state.music.src && isFinite(state.music.duration)) return { cur: state.music.currentTime, dur: state.music.duration };
    if (state.current && state.current.clip) return { cur: state.current.action.time, dur: state.current.clip.duration };
    return { cur: 0, dur: 0 };
  },
  renderSelector(el, opt) {
    const inner = document.createElement('div'); inner.className = 'pk-strip pk-skin'; el.appendChild(inner);
    picker.hosts.push({ el: inner, render: () => pickerStrip(inner, { size: Math.max(24, Math.min(56, Math.min(el.clientWidth, el.clientHeight) - 6)), frame: null }) });
    setTimeout(pickerRender, 50);
  },
};
function skinIsOn(fn) {
  if (fn === 'mirrormode') return !!state.mirror;
  if (fn === 'cameraanimation') return !!state.autoCam;
  if (fn === 'togglestage') return !!state.stage;
  if (fn === 'toggleshadow') return state.config.shadows !== false;
  if (fn === 'snow') return !!state.config.snow;
  return false;
}
// While a menu or panel is open over a skin, the skin stops acting as a window-drag area:
// on Windows a drag area swallows every click, even on things drawn above it.
function syncOverlay() {
  const open = !!document.querySelector('.skinmenu, .ctxmenu, .cod-wrap, #mocap, #bonelinks, .askbox, #keyHelp.show') || !!document.querySelector('#prefs') || document.body.classList.contains('lib') || about.classList.contains('show');
  document.body.classList.toggle('overlay', open);
}
new MutationObserver(syncOverlay).observe(document.body, { attributes: true, attributeFilter: ['class'] });
new MutationObserver(syncOverlay).observe(about, { attributes: true, attributeFilter: ['class'] });
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { document.querySelectorAll('.skinmenu, .ctxmenu').forEach((m) => m.remove()); document.body.classList.remove('lib'); about.classList.remove('show'); syncOverlay(); }
});
async function skinMenu(x, y) {
  document.querySelectorAll('.skinmenu').forEach((m) => m.remove());
  const names = await listSkins(dp, state.lib.root);
  const m = document.createElement('div');
  m.className = 'skinmenu';
  m.style.left = Math.min(x, innerWidth - 200) + 'px'; m.style.top = Math.min(y, innerHeight - 40) + 'px';
  const add = (label, fn, on) => { const b = document.createElement('button'); b.textContent = (on ? '✓ ' : '') + label; b.onclick = () => { m.remove(); syncOverlay(); fn(); }; m.appendChild(b); };
  add('D-Player FX look (no skin)', () => dp.setSkin(null), !state.config.skin);
  for (const n of names) add('Skin: ' + n, () => dp.setSkin(n), state.config.skin === n);
  add('Preferences…  (P)', openPrefs);
  add('Save dancers as a group character…  (Ctrl+S)', saveGroupDialog);
  add((texEdit.on ? '✓ ' : '') + 'Texture editor  (E)', () => setTexEdit(!texEdit.on));
  add('About D-Player FX (ChiakiMK)', showAbout);
  if (state.config.skin) {
    add('Library (characters, dances…)', () => document.body.classList.toggle('lib'));
    add('Exit D-Player FX', () => dp.quit());
  }
  m.style.maxHeight = (innerHeight - 16) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - 16 - Math.min(m.childElementCount * 31 + 10, innerHeight - 16))) + 'px';
  document.body.appendChild(m);
  syncOverlay();
  setTimeout(() => window.addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { m.remove(); syncOverlay(); window.removeEventListener('mousedown', off); } }), 0);
}
// ---------------------------------------------------------------- the right-click menu (laid out like D-Player's)
// items: { label, fn, on (checkmark), sub (items or () => items), disabled, sep }
function popMenu(x, y, items, parent = null) {
  if (!parent) document.querySelectorAll('.ctxmenu').forEach((m) => m.remove());
  const m = document.createElement('div');
  m.className = 'ctxmenu' + (parent ? ' sub' : '');
  for (const it of items) {
    if (it.sep) { m.appendChild(document.createElement('hr')); continue; }
    const b = document.createElement('div');
    b.className = 'ci' + (it.disabled ? ' dis' : '') + (it.sub ? ' has' : '');
    b.innerHTML = `<i>${it.on ? '✓' : ''}</i><span></span><b>${it.sub ? '›' : it.key || ''}</b>`;
    b.querySelector('span').textContent = it.label;
    if (it.title) b.title = it.title;
    let child = null;
    const openSub = () => {
      m.querySelectorAll(':scope > .ci.open').forEach((o) => o.classList.remove('open'));
      document.querySelectorAll('.ctxmenu.sub').forEach((s) => { if (s.dataset.depth >= (+m.dataset.depth || 0) + 1) s.remove(); });
      if (!it.sub || it.disabled) return;
      b.classList.add('open');
      const r = b.getBoundingClientRect();
      child = popMenu(r.right - 2, r.top - 3, typeof it.sub === 'function' ? it.sub() : it.sub, m);
    };
    b.onmouseenter = () => { clearTimeout(m._t); m._t = setTimeout(openSub, it.sub ? 120 : 200); };
    b.onclick = (e) => {
      e.stopPropagation();
      if (it.disabled) return;
      if (it.sub) { openSub(); return; }
      closeMenus();
      it.fn && it.fn();
    };
    m.appendChild(b);
  }
  m.dataset.depth = parent ? (+parent.dataset.depth || 0) + 1 : 0;
  document.body.appendChild(m);
  // keep on screen; long lists scroll
  m.style.maxHeight = (innerHeight - 12) + 'px';
  const w = m.offsetWidth, h = Math.min(m.scrollHeight, innerHeight - 12);
  if (parent && x + w > innerWidth - 4) x = parent.getBoundingClientRect().left - w + 2;
  m.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - h - 6)) + 'px';
  if (!parent) {
    syncOverlay();
    setTimeout(() => window.addEventListener('mousedown', function off(e) { if (!e.target.closest('.ctxmenu')) { closeMenus(); window.removeEventListener('mousedown', off); } }), 0);
  }
  return m;
}
function closeMenus() { document.querySelectorAll('.ctxmenu').forEach((m) => m.remove()); syncOverlay(); }
const fileName = (p) => p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
async function mainMenu(x, y) {
  const c = state.config;
  const skins = await listSkins(dp, state.lib.root);
  const cur = state.current && state.current.item;
  const repeatOn = $('#repeat').classList.contains('on');
  const camMode = c.camMode || 'auto';
  const fx = c.viewEffect || 'none';
  const speed = state.speed || 1;
  popMenu(x, y, [
    { label: 'Login', disabled: true, title: 'The iDance online service has closed' },
    { sep: true },
    { label: 'Open Dance Sequence(s)…', fn: () => openSequenceDialog() },
    { label: 'Open Sound…', fn: () => openSoundDialog() },
    { sep: true },
    { label: 'Dance List', sub: () => state.lib.dances.map((d) => ({ label: d.name, on: cur && cur.path === d.path, fn: () => playDance(d) })) },
    { label: 'Characters', sub: () => state.lib.characters.map((d) => ({ label: d.name, on: (state.cast || []).some((e) => e.item && e.item.path === d.path), fn: () => loadCharacter(d) })) },
    { label: 'Stages', sub: () => [{ label: '(No stage)', on: !state.stage, fn: () => clearStage() }, ...state.lib.stages.map((d) => ({ label: d.name, on: state.stageFile === d.path, fn: () => loadStage(d) }))] },
    { sep: true },
    { label: 'Repeat', sub: [
      { label: 'Repeat Off', on: !repeatOn, fn: () => { if (repeatOn) $('#repeat').click(); } },
      { label: 'Repeat This Dance', on: repeatOn, fn: () => { if (!repeatOn) $('#repeat').click(); } }] },
    { label: 'Speed', sub: [[2, 'Double Speed'], [1.5, '1.5x Speed'], [1, 'Original Speed'], [0.5, 'Half Speed'], [0.25, 'Quarter Speed']].map(([v, t]) => ({ label: t, on: Math.abs(speed - v) < 0.01, fn: () => setSpeed(v) })) },
    { label: 'Camera(C)', sub: [
      { label: 'Camera Work', key: 'C', on: !!state.autoCam, fn: () => $('#autocam').click() },
      { sep: true },
      ...[['auto', 'Automatic'], ['follow', 'Follow the dancers'], ['own', 'Own camera'], ['both', 'Both']].map(([k, t]) => ({ label: t, on: camMode === k, fn: () => { c.camMode = k; dp.setConfig({ camMode: k }); } })),
      { sep: true },
      ...['Front', 'Back', 'Left', 'Right', 'Top', 'Close'].map((t) => ({ label: t + ' View', fn: () => pickView(t.toLowerCase()) })),
      { label: 'Free Cam', key: 'V', on: freeCam.on, fn: () => setFreeCam(!freeCam.on) }] },
    { label: 'Mirror Mode(M)', sub: [{ label: 'Mirror Off', on: !state.mirror, fn: () => { if (state.mirror) $('#mirror').click(); } }, { label: 'Mirror On', key: 'M', on: !!state.mirror, fn: () => { if (!state.mirror) $('#mirror').click(); } }] },
    { label: 'View Effect', sub: [['none', 'None'], ['glow', 'Glow'], ['strong', 'Strong Glow'], ['soft', 'Soft Focus']].map(([k, t]) => ({ label: t, on: fx === k, fn: () => { c.viewEffect = k; dp.setConfig({ viewEffect: k }); applyViewEffect(); } })) },
    { sep: true },
    { label: 'Snap Shot', fn: snapShot },
    { label: 'Loop All', on: c.danceEnd === 'next', title: 'When a dance ends, the next one plays', fn: () => { c.danceEnd = c.danceEnd === 'next' ? 'stop' : 'next'; dp.setConfig({ danceEnd: c.danceEnd }); } },
    { sep: true },
    { label: 'D-Player FX', sub: [
      { label: 'Preferences…', key: 'P', fn: openPrefs },
      { label: 'Skin', sub: [{ label: 'D-Player FX look (no skin)', on: !c.skin, fn: () => dp.setSkin(null) }, ...skins.map((n) => ({ label: n, on: c.skin === n, fn: () => dp.setSkin(n) }))] },
      { label: 'Picker', sub: [{ label: 'List (tabs on the left)', on: c.picker !== 'strip', fn: () => { c.picker = 'list'; dp.setConfig({ picker: 'list' }); applyPicker(); } },
        { label: 'iDance strip (pictures)', on: c.picker === 'strip', fn: () => { c.picker = 'strip'; dp.setConfig({ picker: 'strip' }); applyPicker(); } }] },
      ...(c.skin ? [{ label: 'Library (characters, dances…)', fn: () => document.body.classList.toggle('lib') }] : []),
      { label: 'Texture editor', key: 'E', on: texEdit.on, fn: () => setTexEdit(!texEdit.on) },
      { label: 'Show FPS', on: !!c.showFps, fn: () => { c.showFps = !c.showFps; dp.setConfig({ showFps: c.showFps }); applyClassicUI(); } },
      { label: 'Fullscreen pop-up controls', on: c.fsPopup !== false, fn: () => { c.fsPopup = c.fsPopup === false; dp.setConfig({ fsPopup: c.fsPopup }); } },
      { label: 'Motion capture (webcam / video / FreeMoCap)…', fn: () => openMocap() },
      { label: 'Open D-Player Animator', fn: () => { dp.openTool('animator'); toast('Opening the Animator…'); } },
      { label: 'Open D-Player Skin Maker', fn: () => { dp.openTool('skinmaker'); toast('Opening the Skin Maker…'); } },
      { label: 'Put shortcuts on the desktop', title: 'Shortcuts to D-Player FX, the Animator and the Skin Maker on the desktop (also in the Start menu)', fn: async () => { const r = await dp.makeShortcuts(); toast(r && r.length ? 'Shortcuts made on the desktop and in the Start menu (D-Player FX folder).' : 'Shortcuts can only be made by the installed Windows program.', 6000); } },
      { label: 'Save this dance as a classic D-Player dance (.dsq)…', disabled: !(state.current && state.current.item && !state.current.classic && !state.current.live), fn: async () => {
        const name = await askText('Save as a classic D-Player dance', 'Name of the dance', state.current.item.name);
        if (!name) return;
        busy(true, 'Saving the classic dance…');
        try { const r = await exportClassicDance(state.current.item, name); state.lib = await dp.scan(); renderLists(); toast(`Saved Sequences/${name}.dsq (${(r.frames / 30).toFixed(1)} s). It also plays in the original D-Player.`, 6000); }
        catch (e) { toast('Could not save it: ' + e.message, 6000); }
        busy(false);
      } },
      { label: 'Parts (body parts & accessories)…', disabled: !state.cast.length, fn: () => openParts() },
      { label: 'Bone links…', disabled: !(state.character && state.current && state.current.drvs), title: 'Connect dance bones to the character\'s bones by hand', fn: () => openBoneLinks() },
      { label: 'Upscale stage textures (AI)…', disabled: !(state.stage && upscaleSource(state.stage)), fn: () => upscaleAsNew(state.stage) },
      { label: 'Upscale character textures (AI)…', disabled: !(state.character && state.character.figs[0] && upscaleSource(state.character.figs[0].root)), fn: () => upscaleAsNew(state.character.figs[0].root) },
      { label: 'Save dancers as a group character…', key: 'Ctrl+S', fn: saveGroupDialog },
      { label: 'Keyboard shortcuts', key: 'F1', fn: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' })) },
      { label: 'About D-Player FX (ChiakiMK)', fn: showAbout }] },
    { label: 'Exit', fn: () => dp.quit() },
  ]);
}
$('#skinBtn').onclick = (e) => { const r = e.target.getBoundingClientRect(); mainMenu(r.left - 150, r.bottom + 4); };
$('aside').addEventListener('click', (e) => { if ((state.config.skin || state.config.picker === 'strip') && e.target.closest('li')) setTimeout(() => document.body.classList.remove('lib'), 200); });
// right-click: on a skin anywhere; in the D-Player FX look on the view (a right-drag still pans the camera)
let rDown = null;
canvas.addEventListener('pointerdown', (e) => { if (e.button === 2) rDown = { x: e.clientX, y: e.clientY }; }, true);
window.addEventListener('contextmenu', (e) => {
  if (e.target.closest('aside li, input, textarea, #prefs, .pe-work, #pe')) return;
  const onView = e.target === canvas || e.target.closest('#picker') === null && e.target.closest('main') !== null;
  if (state.config.skin || (onView && (!rDown || Math.hypot(e.clientX - rDown.x, e.clientY - rDown.y) < 5))) { e.preventDefault(); mainMenu(e.clientX, e.clientY); }
  rDown = null;
});
async function startSkin() {
  try {
    document.body.classList.add('skinned');
    skinUI = await applySkin({ dp, root: state.lib.root, name: state.config.skin, toURL, readText, act: skinAct, isOn: skinIsOn, canvasHost: $('main'), ctl: skinCtl });
    dp.skinSize(skinUI.width, skinUI.height);
    const close = document.createElement('button');
    close.id = 'libClose'; close.textContent = '✕'; close.title = 'Close';
    close.onclick = () => document.body.classList.remove('lib');
    $('aside').appendChild(close);
    window.dispatchEvent(new Event('resize'));
    setInterval(() => skinUI && skinUI.refresh(), 500);
    applyGraphics();
    setTimeout(() => toast('Right-click or press P for the menu and themes · F1 for keyboard shortcuts', 5000), 1200);
  } catch (e) {
    console.error(e);
    toast('Could not load the skin "' + state.config.skin + '": ' + e.message, 6000);
    document.body.classList.remove('skinned');
    dp.setSkin(null);
  }
}

// ---------------------------------------------------------------- start
(async function start() {
  state.config = await dp.getConfig();
  state.lib = await dp.scan();
  $('#rootPath').textContent = state.lib.root;
  if (state.config.volume != null) { state.music.volume = state.config.volume; $('#volume').value = state.config.volume; }
  if (state.config.inPlace) $('#inplace').classList.add('on');
  state.autoCam = state.config.autoCam !== false;
  $('#autocam').classList.toggle('on', state.autoCam);
  $('#ontop').classList.toggle('on', !!state.config.onTop);
  applyLook();
  renderLists();
  scanHandDances();
  await loadAlbumInfo();
  if (ANIMATOR) document.body.classList.add('animator');
  if (state.config.skin && !ANIMATOR) await startSkin();
  applyGraphics();
  applyViewEffect(); applyClassicUI();
  applyPicker();
  tick();
  const find = (arr, p) => p && arr.find((x) => x.path === p);
  const ch = find(state.lib.characters, state.config.lastCharacter) || state.lib.characters[0];
  const st = find(state.lib.stages, state.config.lastStage);
  if (st) await loadStage(st);
  if (ch) await loadCharacter(ch);
  for (const p of (state.config.lastCast || []).slice(1, 6)) { const it = find(state.lib.characters, p); if (it) await toggleCharacter(it); }
  const da = find(state.lib.dances, state.config.lastDance) || state.lib.dances[0];
  if (da && state.character && !ANIMATOR) await playDance(da);
  if (!ANIMATOR) await restoreProps();
  window.__dpfx = { mainMenu, openParts, partsOf, copyPart, setPartHidden, gizmo, savePlacement, selectDancer, skinCtl, toggleCharacter, exportClassicDance, openMocap, loadMediaPipe, parseFreeMoCapCSV, pointsToBVH, MP_NAMES, openBoneLinks, pickView, setFreeCam, freeCam, director, classicOpen, openSequenceDialog, openSoundDialog, upscaleAsNew, upscaleSource, openPrefs2: () => openPrefs(), picker, applyPicker, snapShot, physRigOf, updateFaces, faceRigOf, makeBlinkTex, updateBanner, setTexEdit, texEdit, texSlots, replaceSlot, saveSlotToFile, openPrefs, applyGraphics, addProp, removeProp, selectProp, state, loadModelFile, textureIndex, loadStage, loadCharacter, toggleCharacter, playDance, getDance, setCam, THREE, camera, renderer, scene, applyLook, controls, director, addPackage, applyFingers, fingerRig };
  document.body.classList.add('ready');
  if (ANIMATOR) startAnimator({ state, THREE, camera, renderer, scene, controls, canvas, loadCharacter, getDance, toURL, toast, askText, pickView, typeLabel, applyLook, songIntoSounds });
})();
