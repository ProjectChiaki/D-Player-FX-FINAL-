// Quake 3 BSP stages (IBSP v46) -> THREE.Group.
// iDance / D-Player ".dsb" stages are a Q3 BSP inside a zip; plain .bsp files work too.
// Units are D-Player millimetres (Z up), so 1 unit = 1 mm.
import * as THREE from 'three';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
const _sz = new THREE.Vector2();
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

const LUMPS = { entities: 0, textures: 1, models: 7, vertexes: 10, meshverts: 11, faces: 13, lightmaps: 14 };

let zipShaders = '';
export function unpackBsp(bytes) {
  zipShaders = '';
  // zipped (.dsb): take the first file inside
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = unzipSync(bytes);
    const name = Object.keys(files).find((n) => !n.endsWith('/') && files[n].length > 8 && String.fromCharCode(...files[n].subarray(0, 4)) === 'IBSP')
      || Object.keys(files).find((n) => !n.endsWith('/'));
    if (!name) throw new Error('empty stage archive');
    for (const n of Object.keys(files)) if (/\.shader$/i.test(n)) zipShaders += '\n' + new TextDecoder('latin1').decode(files[n]);
    bytes = files[name];
  }
  return bytes;
}

// ---------------------------------------------------------------- Quake 3 shaders
// iDance stages carry Q3 shader scripts (appended after the BSP lumps): extra layers drawn over a surface,
// blended (add / filter / blend), with moving texture coordinates (tcMod scroll / rotate / scale / stretch /
// turb) and pulsing colours (rgbGen wave). That's how the glowing floors, blinking signs and scrolling lights work.
const shaderKey = (n) => n.toLowerCase().replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\.(tga|jpe?g|png|bmp|dds)$/, '');
export function parseShaders(text) {
  const out = new Map();
  const tok = [];
  // tokens, keeping line breaks (a stage keyword's arguments run to the end of its line)
  for (const line of text.replace(/\/\/[^\n]*/g, '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    for (const w of t.match(/[{}]|[^\s{}]+/g) || []) tok.push(w);
    tok.push('\n');
  }
  let i = 0;
  const skipNL = () => { while (tok[i] === '\n') i++; };
  const line = () => { const r = []; while (i < tok.length && tok[i] !== '\n' && tok[i] !== '{' && tok[i] !== '}') r.push(tok[i++]); return r; };
  while (i < tok.length) {
    skipNL();
    if (i >= tok.length) break;
    const name = tok[i++];
    skipNL();
    if (tok[i] !== '{') { line(); continue; }
    i++;
    const sh = { name, stages: [], cull: 'front' };
    let depth = 1, st = null;
    while (i < tok.length && depth > 0) {
      const w = tok[i];
      if (w === '\n') { i++; continue; }
      if (w === '{') { depth++; i++; if (depth === 2) { st = { tcMods: [], blend: null, rgb: null, alphaFunc: null, map: null, anim: null }; sh.stages.push(st); } continue; }
      if (w === '}') { depth--; i++; if (depth === 1) st = null; continue; }
      i++;
      const args = line();
      const k = w.toLowerCase();
      if (st) {
        if (k === 'map' || k === 'clampmap') { st.map = args[0]; st.clamp = k === 'clampmap'; }
        else if (k === 'animmap') st.anim = { freq: +args[0] || 1, maps: args.slice(1) };
        else if (k === 'blendfunc') st.blend = args.map((x) => x.toLowerCase());
        else if (k === 'rgbgen') st.rgb = args.map((x) => x.toLowerCase());
        else if (k === 'alphafunc') st.alphaFunc = (args[0] || '').toLowerCase();
        else if (k === 'tcmod') {
          let a2 = args.map((x) => x.toLowerCase());
          while (a2[0] === 'tcmod') a2 = a2.slice(1);             // "tcmod tcMod rotate 30" happens
          if (a2.length) st.tcMods.push(a2);
        } else if (k === 'depthwrite') st.depthWrite = true;
        else if (k === 'tcgen') st.tcGen = (args[0] || '').toLowerCase();
      } else if (k === 'cull') sh.cull = (args[0] || 'front').toLowerCase();
      else if (k === 'surfaceparm' && /^nodraw$/i.test(args[0] || '')) sh.nodraw = true;
    }
    out.set(shaderKey(name), sh);
  }
  return out;
}
// "tcGen environment": the picture is a chrome / shine map looked up by the reflection of the view on the surface
function envMapped(m) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      #ifdef USE_MAP
      {
        vec4 envP = modelViewMatrix * vec4(position, 1.0);
        vec3 envN = normalize(normalMatrix * normal);
        vec3 envR = reflect(normalize(envP.xyz), envN);
        float envM = 2.0 * sqrt(envR.x * envR.x + envR.y * envR.y + (envR.z + 1.0) * (envR.z + 1.0));
        vMapUv = (mapTransform * vec3(envR.x / envM + 0.5, envR.y / envM + 0.5, 1.0)).xy;
      }
      #endif`);
  };
  m.customProgramCacheKey = () => 'q3-tcgen-env';
}
const WAVE = {
  sin: (x) => Math.sin(x * Math.PI * 2),
  square: (x) => (x - Math.floor(x) < 0.5 ? 1 : -1),
  triangle: (x) => { const f = x - Math.floor(x); return f < 0.5 ? f * 4 - 1 : 3 - f * 4; },
  sawtooth: (x) => x - Math.floor(x),
  inversesawtooth: (x) => 1 - (x - Math.floor(x)),
  noise: () => Math.random() * 2 - 1,
};
const wave = (a, t) => { const f = WAVE[a[0]] || WAVE.sin; return (+a[1] || 0) + (+a[2] || 0) * f(((+a[3] || 0) + t * (+a[4] || 0))); };
const GLF = {
  gl_one: THREE.OneFactor, gl_zero: THREE.ZeroFactor, gl_src_alpha: THREE.SrcAlphaFactor, gl_one_minus_src_alpha: THREE.OneMinusSrcAlphaFactor,
  gl_dst_color: THREE.DstColorFactor, gl_one_minus_dst_color: THREE.OneMinusDstColorFactor, gl_src_color: THREE.SrcColorFactor,
  gl_one_minus_src_color: THREE.OneMinusSrcColorFactor, gl_dst_alpha: THREE.DstAlphaFactor, gl_one_minus_dst_alpha: THREE.OneMinusDstAlphaFactor,
};
function blendOf(b) {
  if (!b) return null;
  if (b[0] === 'add') return [THREE.OneFactor, THREE.OneFactor];
  if (b[0] === 'filter') return [THREE.DstColorFactor, THREE.ZeroFactor];
  if (b[0] === 'blend') return [THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor];
  if (GLF[b[0]] !== undefined && GLF[b[1]] !== undefined) return [GLF[b[0]], GLF[b[1]]];
  return null;
}
// a stage's texture-coordinate transform at time t, in three.js uv space (our v = 1 - Quake's t)
const _m = new THREE.Matrix3(), _a = new THREE.Matrix3();
function tcMatrix(mods, t, out) {
  out.identity();
  const pre = (m) => out.premultiply(m);
  for (const m of mods) {
    const n = (k) => +m[k] || 0;
    if (m[0] === 'scroll') { let s = n(1) * t, u = n(2) * t; s -= Math.floor(s); u -= Math.floor(u); pre(_a.set(1, 0, s, 0, 1, u, 0, 0, 1)); }
    else if (m[0] === 'rotate') {
      // about the middle of the picture: move the centre to 0, turn, move back
      const r = (-n(1) * t * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
      pre(_a.set(1, 0, -0.5, 0, 1, -0.5, 0, 0, 1)); pre(_m.set(c, -sn, 0, sn, c, 0, 0, 0, 1)); pre(_a.set(1, 0, 0.5, 0, 1, 0.5, 0, 0, 1));
    }
    else if (m[0] === 'scale') pre(_a.set(n(1) || 1, 0, 0, 0, n(2) || 1, 0, 0, 0, 1));
    else if (m[0] === 'stretch') { const p = 1 / (wave(m.slice(1), t) || 1); pre(_a.set(1, 0, -0.5, 0, 1, -0.5, 0, 0, 1)); pre(_m.set(p, 0, 0, 0, p, 0, 0, 0, 1)); pre(_a.set(1, 0, 0.5, 0, 1, 0.5, 0, 0, 1)); }
    else if (m[0] === 'turb') { const amp = n(2), ph = n(3) + t * n(4); pre(_a.set(1, 0, amp * Math.sin(ph * Math.PI * 2), 0, 1, amp * Math.sin((ph + 0.25) * Math.PI * 2), 0, 0, 1)); }
    else if (m[0] === 'transform') pre(_a.set(n(1), n(3), n(5), n(2), n(4), n(6), 0, 0, 1));
  }
  // Quake t runs down the picture, three's v up: flip, transform, flip back
  _a.set(1, 0, 0, 0, -1, 1, 0, 0, 1);
  return out.premultiply(_a).multiply(_a);
}

export function parseBsp(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== 'IBSP') throw new Error('not a Quake 3 BSP (' + magic + ')');
  const ver = dv.getInt32(4, true);
  const lump = (i) => ({ off: dv.getInt32(8 + i * 8, true), len: dv.getInt32(12 + i * 8, true) });
  const str = (o, n) => { let s = ''; for (let i = 0; i < n && bytes[o + i]; i++) s += String.fromCharCode(bytes[o + i]); return s; };

  const T = lump(LUMPS.textures);
  const textures = [];
  for (let o = T.off; o + 72 <= T.off + T.len; o += 72) textures.push({ name: str(o, 64), flags: dv.getInt32(o + 64, true), contents: dv.getInt32(o + 68, true) });

  const V = lump(LUMPS.vertexes);
  const nv = Math.floor(V.len / 44);
  const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), lm = new Float32Array(nv * 2), nrm = new Float32Array(nv * 3), col = new Uint8Array(nv * 4);
  for (let i = 0; i < nv; i++) {
    const o = V.off + i * 44;
    for (let c = 0; c < 3; c++) pos[i * 3 + c] = dv.getFloat32(o + c * 4, true);
    uv[i * 2] = dv.getFloat32(o + 12, true); uv[i * 2 + 1] = dv.getFloat32(o + 16, true);
    lm[i * 2] = dv.getFloat32(o + 20, true); lm[i * 2 + 1] = dv.getFloat32(o + 24, true);
    for (let c = 0; c < 3; c++) nrm[i * 3 + c] = dv.getFloat32(o + 28 + c * 4, true);
    for (let c = 0; c < 4; c++) col[i * 4 + c] = bytes[o + 40 + c];
  }
  const M = lump(LUMPS.meshverts);
  const meshverts = new Int32Array(Math.floor(M.len / 4));
  for (let i = 0; i < meshverts.length; i++) meshverts[i] = dv.getInt32(M.off + i * 4, true);

  const F = lump(LUMPS.faces);
  const faces = [];
  for (let o = F.off; o + 104 <= F.off + F.len; o += 104) {
    faces.push({
      texture: dv.getInt32(o, true), type: dv.getInt32(o + 8, true),
      vertex: dv.getInt32(o + 12, true), nVertexes: dv.getInt32(o + 16, true),
      meshvert: dv.getInt32(o + 20, true), nMeshverts: dv.getInt32(o + 24, true),
      lmIndex: dv.getInt32(o + 28, true), size: [dv.getInt32(o + 96, true), dv.getInt32(o + 100, true)],
    });
  }
  const L = lump(LUMPS.lightmaps);
  const lightmaps = [];
  for (let o = L.off; o + 49152 <= L.off + L.len; o += 49152) lightmaps.push(bytes.subarray(o, o + 49152));
  let dataEnd = 8 + 17 * 8;
  for (let i = 0; i < 17; i++) { const l = lump(i); if (l.len > 0) dataEnd = Math.max(dataEnd, l.off + l.len); }
  return { ver, textures, pos, uv, lm, nrm, col, meshverts, faces, lightmaps, dataEnd };
}

// quadratic Bezier patch -> triangles
function tessellate(ctrl, w, h, L = 8) {
  const out = { v: [], i: [] };
  const q = (a, b, c, t) => a * (1 - t) * (1 - t) + 2 * b * (1 - t) * t + c * t * t;
  for (let py = 0; py + 2 < h; py += 2) {
    for (let px = 0; px + 2 < w; px += 2) {
      const base = out.v.length;
      const cp = (x, y) => ctrl[(py + y) * w + (px + x)];
      for (let j = 0; j <= L; j++) {
        const tv = j / L;
        for (let i = 0; i <= L; i++) {
          const tu = i / L;
          const rows = [0, 1, 2].map((y) => {
            const a = cp(0, y), b = cp(1, y), c = cp(2, y);
            return a.map((_, k) => q(a[k], b[k], c[k], tu));
          });
          out.v.push(rows[0].map((_, k) => q(rows[0][k], rows[1][k], rows[2][k], tv)));
        }
      }
      for (let j = 0; j < L; j++) for (let i = 0; i < L; i++) {
        const a = base + j * (L + 1) + i, b = a + 1, c = a + L + 1, d = c + 1;
        out.i.push(a, c, b, b, c, d);
      }
    }
  }
  return out;
}

export async function loadBspStage(bytes, ctx) {
  const raw = unpackBsp(bytes);
  const s = parseBsp(raw);
  let shaderText = zipShaders;
  if (s.dataEnd < raw.length - 8) shaderText += '\n' + new TextDecoder('latin1').decode(raw.subarray(s.dataEnd));
  let shaders = new Map();
  try { shaders = parseShaders(shaderText); } catch (e) { console.warn('stage shaders', e); }
  const group = new THREE.Group();
  group.name = 'bsp-stage';
  const texLoader = new THREE.TextureLoader(), tgaLoader = new TGALoader();
  const listing = new Map();
  async function findFile(rel) {
    rel = rel.replace(/\\/g, '/').replace(/^\.?\//, '');
    let cur = ctx.dir;
    for (const part of rel.split('/')) {
      if (!listing.has(cur)) listing.set(cur, (await ctx.listDir(cur)) || []);
      const hit = listing.get(cur).find((e) => e.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      cur = cur + '/' + hit;
    }
    return cur;
  }
  // a shader name has no extension: try the usual image types
  async function findTexture(name) {
    for (const ext of ['', '.tga', '.jpg', '.jpeg', '.png', '.bmp', '.dds']) {
      const f = await findFile(name + ext);
      if (f && /\.(tga|jpe?g|png|bmp)$/i.test(f)) return f;
    }
    const base = name.split('/').pop();
    if (base !== name) return findTexture(base);
    return null;
  }
  // a shader can name a picture the stage does not ship (chrome_env.jpg when only chrome_env2.jpg is there):
  // take the same name with a number after it
  async function findTextureLoose(name) {
    const f = await findTexture(name);
    if (f) return f;
    const rel = name.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\.(tga|jpe?g|png|bmp|dds)$/i, '');
    const parts = rel.split('/'), stem = parts.pop().toLowerCase();
    for (const dir of [parts.length ? await findFile(parts.join('/')) : ctx.dir, ctx.dir]) {
      if (!dir) continue;
      if (!listing.has(dir)) listing.set(dir, (await ctx.listDir(dir)) || []);
      const hit = listing.get(dir).find((e) => /\.(tga|jpe?g|png|bmp)$/i.test(e) && new RegExp('^' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\d_-]*\\.', 'i').test(e));
      if (hit) return dir + '/' + hit;
    }
    return null;
  }
  const lmTex = s.lightmaps.map((d) => {
    const rgba = new Uint8Array(128 * 128 * 4);
    for (let i = 0; i < 128 * 128; i++) {
      // Q3 lightmaps are dark; brighten (overbright) like the engine does
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.min(255, d[i * 3 + c] * 2);
      rgba[i * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(rgba, 128, 128); t.needsUpdate = true; t.flipY = false;
    return t;
  });

  // collect triangles per (texture, lightmap)
  const buckets = new Map();
  const bucket = (f) => {
    const k = f.texture + ':' + (f.lmIndex >= 0 && lmTex[f.lmIndex] ? f.lmIndex : -1);
    if (!buckets.has(k)) buckets.set(k, { tex: f.texture, lm: f.lmIndex >= 0 && lmTex[f.lmIndex] ? f.lmIndex : -1, P: [], U: [], L: [], C: [], I: [] });
    return buckets.get(k);
  };
  const vert = (i) => [s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2], s.uv[i * 2], s.uv[i * 2 + 1], s.lm[i * 2], s.lm[i * 2 + 1],
    s.col[i * 4], s.col[i * 4 + 1], s.col[i * 4 + 2]];
  // iDance .dsb stages are already in D-Player space (Y up, millimetres); a Quake 3 .bsp map is Z up in
  // Quake units (about an inch each)
  const q3 = !!ctx.quake;
  const k = q3 ? 0.0254 : 0.001;
  const push = (b, v) => {
    if (q3) b.P.push(v[0] * k, v[2] * k, -v[1] * k); else b.P.push(v[0] * k, v[1] * k, v[2] * k);
    b.U.push(v[3], 1 - v[4]); b.L.push(v[5], v[6]);
    b.C.push(v[7] / 255, v[8] / 255, v[9] / 255);
  };
  for (const f of s.faces) {
    const tex = s.textures[f.texture];
    if (tex && /^(noshader|textures\/common\/|common\/)/i.test(tex.name) && /(clip|trigger|nodraw|caulk|hint|skip)/i.test(tex.name)) continue;
    const b = bucket(f);
    if (f.type === 1 || f.type === 3 || f.type === 0) {     // 0: iDance writes plain meshes with type 0
      const base = b.P.length / 3;
      for (let k = 0; k < f.nVertexes; k++) push(b, vert(f.vertex + k));
      for (let k = 0; k < f.nMeshverts; k += 3) {
        // Q3 winding is clockwise; flip to three's counter-clockwise
        b.I.push(base + s.meshverts[f.meshvert + k], base + s.meshverts[f.meshvert + k + 2], base + s.meshverts[f.meshvert + k + 1]);
      }
    } else if (f.type === 2) {
      const ctrl = [];
      for (let k = 0; k < f.nVertexes; k++) ctrl.push(vert(f.vertex + k));
      const t = tessellate(ctrl, f.size[0], f.size[1]);
      const base = b.P.length / 3;
      for (const v of t.v) push(b, v);
      for (let k = 0; k < t.i.length; k += 3) b.I.push(base + t.i[k], base + t.i[k + 2], base + t.i[k + 1]);
    }
  }
  const texCache = new Map();
  // iDance hands TGA rows to the card as stored (a normal TGA keeps its bottom row first) while JPGs come top row
  // first, so in a .dsb a bottom-up TGA shows the other way up than three draws it (people / signs upside down)
  const headCache = new Map();
  const tgaHead = (file) => {
    if (!headCache.has(file)) headCache.set(file, fetch(ctx.url(file)).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b, 0, 18)).catch(() => null));
    return headCache.get(file);
  };
  const fixTgaRows = async (t, file) => {
    if (q3 || !/\.tga$/i.test(file)) return;
    const h = await tgaHead(file);
    if (h && !(h[17] & 0x20)) { t.flipY = false; t.needsUpdate = true; }
  };
  // shader layers: pictures loaded completely before each layer gets its own copy (own moving uv transform)
  const layerCache = new Map();
  const loadTex = async (name) => {
    const file = await findTextureLoose(name.replace(/\.(tga|jpe?g|png|bmp|dds)$/i, ''));
    if (!file) return null;
    if (!layerCache.has(file)) {
      layerCache.set(file, (async () => {
        const isTga = /\.tga$/i.test(file);
        const t = await (isTga ? tgaLoader : texLoader).loadAsync(ctx.url(file));
        // iDance draws run-length-compressed TGAs (type 10) without their alpha: the floor grids of its stages
        // rely on that (they would turn see-through otherwise)
        if (isTga && t.image && t.image.data) {
          await fixTgaRows(t, file);
        }
        t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
        t.userData.texFile = file;
        return t;
      })().catch(() => null));
    }
    return layerCache.get(file);
  };
  const layers = [];          // shader layers to animate: { mat, tex, mods, rgb, anim }
  const glassFloors = [];     // see-through floor tiles: iDance shows a mirror image of the stage under them
  for (const b of buckets.values()) {
    if (!b.I.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.U, 2));
    g.setAttribute('uv1', new THREE.Float32BufferAttribute(b.L, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.C, 3));
    g.setIndex(b.I);
    g.computeVertexNormals();
    const name = s.textures[b.tex] ? s.textures[b.tex].name : '';
    // "surfaceparm nodraw": a helper surface the engine never draws
    if (name && !q3) { const sh0 = shaders.get(shaderKey(name)); if (sh0 && sh0.nodraw) continue; }
    const file = name ? await findTexture(name) : null;
    // vertex colours carry the baked lighting when there is no lightmap; ignore them if they are all black
    let lit = false;
    for (let i = 0; i < b.C.length; i++) if (b.C[i] > 0.02) { lit = true; break; }
    // stage pictures are shown as they are (like the engine): no film-style tone mapping, which makes them pale
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, vertexColors: lit && b.lm < 0, toneMapped: false });
    if (file) {
      if (!texCache.has(file)) {
        const t = (/\.tga$/i.test(file) ? tgaLoader : texLoader).load(ctx.url(file), (tx) => fixTgaRows(tx, file));
        t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
        texCache.set(file, t);
      }
      mat.map = texCache.get(file);
      mat.userData.texFile = file;
      if (/\.(tga|png)$/i.test(file)) { mat.transparent = true; mat.alphaTest = 0.05; mat.depthWrite = !/glass|water|cloud/i.test(name); }
    } else mat.color.set(0x888888);
    if (b.lm >= 0) { mat.lightMap = lmTex[b.lm]; mat.lightMapIntensity = 1; }
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    if (mat.transparent) mesh.renderOrder = 2;
    group.add(mesh);
    // Quake 3 shader: the first stage is this surface; every further stage is one more layer drawn over it
    const sh = name ? shaders.get(shaderKey(name)) : null;
    if (sh && sh.stages.length) {
      if (sh.cull === 'none' || sh.cull === 'disable' || sh.cull === 'twosided') mat.side = THREE.DoubleSide;
      for (let si = 0; si < sh.stages.length; si++) {
        const st = sh.stages[si];
        if (st.map && /^\$(lightmap|whiteimage)/i.test(st.map)) continue;
        const frames = st.anim ? (await Promise.all(st.anim.maps.map(loadTex))).filter(Boolean) : null;
        const base = frames && frames.length ? frames[0] : st.map ? await loadTex(st.map) : null;
        if (!base) continue;
        const own = base.clone(); own.matrixAutoUpdate = false; own.userData = { ...base.userData }; own.needsUpdate = true;
        const bl = blendOf(st.blend);
        let m;
        if (si === 0) {
          m = mat; m.map = own; m.userData.texFile = base.userData.texFile;
          if (bl && !(bl[0] === THREE.OneFactor && bl[1] === THREE.ZeroFactor)) {
            m.transparent = true; m.depthWrite = false; m.blending = THREE.CustomBlending; m.blendSrc = bl[0]; m.blendDst = bl[1]; m.alphaTest = 0;
            mesh.renderOrder = 3;
            if (bl[0] === THREE.SrcAlphaFactor && !q3) {
              // mostly facing up = a floor
              const n = g.getAttribute('normal'); let up = 0;
              for (let i = 0; i < n.count; i++) if (Math.abs(n.getY(i)) > 0.9) up++;
              if (up > n.count * 0.8) glassFloors.push(mesh);
            }
          } else if (!st.alphaFunc && !/\.(tga|png)$/i.test(base.userData.texFile || '')) { m.transparent = false; m.alphaTest = 0; m.depthWrite = true; }
          if (st.alphaFunc) { m.transparent = false; m.alphaTest = st.alphaFunc === 'ge128' ? 0.5 : st.alphaFunc === 'lt128' ? 0.5 : 0.01; }
        } else {
          m = new THREE.MeshBasicMaterial({ map: own, side: mat.side, transparent: true, depthWrite: false, toneMapped: false });
          if (bl) { m.blending = THREE.CustomBlending; m.blendSrc = bl[0]; m.blendDst = bl[1]; }
          else m.blending = THREE.NormalBlending;
          if (st.alphaFunc) m.alphaTest = 0.5;
          if (st.tcGen === 'environment') envMapped(m);
          const layer = new THREE.Mesh(g, m);
          layer.name = name + ' #' + si;
          layer.renderOrder = 4 + si;
          layer.userData.shaderLayer = true;
          group.add(layer);
        }
        const moving = st.tcMods.length || (st.rgb && st.rgb[0] === 'wave') || (frames && frames.length > 1);
        if (st.rgb && st.rgb[0] === 'const') m.color.setRGB(+st.rgb[1] || 0, +st.rgb[2] || 0, +st.rgb[3] || 0);
        if (moving) layers.push({ mat: m, tex: own, mods: st.tcMods, rgb: st.rgb && st.rgb[0] === 'wave' ? st.rgb.slice(1) : null, frames, freq: st.anim ? st.anim.freq : 0 });
        else own.matrix.identity();
      }
    }
  }
  group.userData.shaderLayers = layers.length;
  // the mirror under see-through floors (only the lowest ones: the dance floor)
  if (glassFloors.length && ctx.reflections !== false) {
    const box = new THREE.Box3(), b = new THREE.Box3();
    let low = Infinity;
    for (const m of glassFloors) { b.setFromObject(m); low = Math.min(low, b.min.y); }
    const floors = glassFloors.filter((m) => { b.setFromObject(m); return b.min.y < low + 0.05; });
    for (const m of floors) box.union(b.setFromObject(m));
    // a decal lying on a solid floor is not a glass floor: no mirror there. Compare the real floor area under the
    // glass (grid lines between glass tiles are fine, a whole solid floor is not)
    const upArea = (mesh, inBox) => {
      // stage meshes sit untransformed in the group: positions are already stage space
      const P = mesh.geometry.getAttribute('position').array, I = mesh.geometry.getIndex().array;
      const y0 = box.min.y, x0 = box.min.x, x1 = box.max.x, z0 = box.min.z, z1 = box.max.z;
      let sum = 0;
      for (let i = 0; i < I.length; i += 3) {
        const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const n2 = nx * nx + ny * ny + nz * nz;
        if (n2 < 1e-18 || ny * ny < 0.81 * n2) continue;
        if (inBox) {
          const cx = (P[a] + P[b] + P[c]) / 3, cy = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
          if (Math.abs(cy - y0) > 0.03 || cx < x0 || cx > x1 || cz < z0 || cz > z1) continue;
        }
        sum += Math.sqrt(n2) / 2;
      }
      return sum;
    };
    const glassArea = floors.reduce((s, m) => s + upArea(m, false), 0);
    let solidArea = 0;
    group.traverse((o) => {
      if (!o.isMesh || floors.includes(o) || o.userData.shaderLayer || o.material.transparent || !o.geometry.getIndex()) return;
      solidArea += upArea(o, true);
    });
    const solid = solidArea > glassArea * 0.6;
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    if (!solid) {
    const mirror = new Reflector(new THREE.PlaneGeometry(size.x + 0.02, size.z + 0.02), {
      textureWidth: 1024, textureHeight: 1024, color: 0x4fb3e6, clipBias: 0.003,
    });
    mirror.rotation.x = -Math.PI / 2;
    mirror.position.set(mid.x, box.min.y - 0.002, mid.z);
    mirror.name = 'floor reflection';
    mirror.renderOrder = 1;
    mirror.userData.floorMirror = true;
    // the floor itself would hide the mirror image (seen from below): leave it out of the reflection
    const draw = mirror.onBeforeRender;
    // cost control: "fast" draws the mirror at half the screen size, every other frame, without redrawing the
    // shadow maps for it (the dancers' shadows are already on the floor); "full" every frame at full size
    let frame = 0;
    mirror.onBeforeRender = function (renderer, ...rest) {
      if (group.userData.noReflect) return;
      const full = group.userData.reflectQuality === 'full';
      if (!full && (frame++ & 1)) return;
      const rt = this.getRenderTarget(), sz = renderer.getDrawingBufferSize(_sz);
      const w = Math.max(256, Math.min(full ? 2048 : 1024, Math.round(sz.x * (full ? 1 : 0.5)))), h = Math.max(256, Math.min(full ? 2048 : 1024, Math.round(sz.y * (full ? 1 : 0.5))));
      if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
      const shadowAuto = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      for (const m of floors) m.visible = false;
      try { draw.call(this, renderer, ...rest); } finally { for (const m of floors) m.visible = true; renderer.shadowMap.autoUpdate = shadowAuto; }
    };
    group.add(mirror);
    group.userData.floorMirror = mirror;
    }
  }
  group.userData.update = (timeMs) => {
    const t = timeMs / 1000;
    for (const L of layers) {
      if (L.mat.userData.lockMap) continue;
      if (L.frames && L.frames.length > 1) {
        const f = L.frames[Math.floor(t * L.freq) % L.frames.length];
        if (L.tex.source !== f.source) { L.tex.source = f.source; L.tex.version++; }
      }
      if (L.mods.length) tcMatrix(L.mods, t, L.tex.matrix);
      if (L.rgb) { const v = Math.max(0, Math.min(1, wave(L.rgb, t))); L.mat.color.setRGB(v, v, v); }
    }
  };
  return group;
}
