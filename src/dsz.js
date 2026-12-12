// Loader for classic D-Player 2.0 stages (.dsz) -> THREE.Group
import * as THREE from 'three';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import pako from 'pako';

// iDance files end with "www.idance.co.kr" + an ID after the scrambled data
function stripIdanceTag(b) {
  const tag = [0x77, 0x77, 0x77, 0x2e, 0x69, 0x64, 0x61, 0x6e, 0x63, 0x65];   // "www.idance"
  for (let i = b.length - tag.length; i >= Math.max(0, b.length - 128); i--) {
    let ok = true; for (let j = 0; j < tag.length; j++) if (b[i + j] !== tag[j]) { ok = false; break; }
    if (ok) return b.subarray(0, i);
  }
  return b;
}
function unscramble(b) {
  b = stripIdanceTag(b);
  const k = b[b.length - 1];
  const g = b.subarray(0, b.length - 1);
  const n = g.length;
  const d = Uint8Array.from(g);
  for (let i = 0; i < k; i++) { d[i] = g[n - 1 - i]; d[n - k + i] = g[k - 1 - i]; }
  return d;
}

export function decodeDsz(bytes) {
  if (bytes[0] === 0x78) {
    try { return pako.inflateRaw(bytes.subarray(2)); } catch (e) { /* scrambled after all */ }
  }
  return pako.inflateRaw(unscramble(bytes).subarray(2));
}

export function parseDsz(raw) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let p = 0;
  const ver = raw[0]; p = 1;
  if (ver >= 0x83) { const ln = dv.getUint32(p, true); p += 4 + ln; }
  const n = dv.getUint32(p, true); p += 4;
  const nv = Math.floor(n / 3);
  const pos = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    for (let c = 0; c < 3; c++) {
      let v;
      if (ver >= 0x88) { v = dv.getFloat32(p, true); p += 4; }
      else if (ver >= 0x85) { v = dv.getInt32(p, true); p += 4; }
      else { v = dv.getInt16(p, true); p += 2; }
      pos[i * 3 + c] = v;
    }
  }
  if (ver >= 0x86) p += 4 * n;
  if (ver >= 0x88) p += Math.floor(Math.floor((4 * n) / 3) / 2);
  const m = dv.getUint32(p, true); p += 4;
  const uv = new Float32Array(nv * 2);
  for (let i = 0; i < Math.min(nv, m / 2); i++) {
    uv[i * 2] = dv.getFloat32(p + i * 8, true);
    uv[i * 2 + 1] = dv.getFloat32(p + i * 8 + 4, true);
  }
  p += 4 * m;
  const k = dv.getUint32(p, true); p += 4 + 4 * k;
  const nm = dv.getUint16(p, true); p += 2;
  const mats = [];
  const dec = new TextDecoder('euc-kr');
  for (let i = 0; i < nm; i++) {
    const flags = dv.getUint16(p, true); const sl = dv.getUint16(p + 2, true); p += 4;
    const name = dec.decode(raw.subarray(p, p + sl)); p += sl;
    const ni = dv.getUint32(p + 4, true); p += 8;
    const idx = new Uint16Array(ni);
    for (let j = 0; j < ni; j++) idx[j] = dv.getUint16(p + j * 2, true);
    p += ni * 2;
    mats.push({ name, flags, idx });
  }
  return { version: ver, pos, uv, mats };
}

// Animated texture description (<map> / <time> lines in "<texture>.txt")
export function parseAnimTxt(txt) {
  const maps = {}; const times = []; let loop = 1;
  for (const line of txt.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const parts = [...t.matchAll(/<([^>]*)>/g)].map((m) => m[1].trim());
    if (parts[0] === 'map' && parts.length >= 3) maps[parts[2]] = parts[1];
    else if (parts[0] === 'time' && parts.length >= 3) times.push([parseFloat(parts[1]), parts[2]]);
    else if (parts[0] === 'loop') loop = parseInt(parts[1], 10);
  }
  times.sort((a, b) => a[0] - b[0]);
  return { maps, times, loop };
}

// ctx: { dir, url(path), listDir(path), readText(path) }
export async function loadDszStage(bytes, ctx) {
  const s = parseDsz(decodeDsz(bytes));
  const group = new THREE.Group();
  group.name = 'dsz-stage';
  const texLoader = new THREE.TextureLoader();
  const tgaLoader = new TGALoader();

  // case-insensitive file lookup inside the stage folder
  const listing = new Map();
  async function findFile(rel) {
    rel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
    const parts = rel.split('/');
    let cur = ctx.dir;
    for (const part of parts) {
      if (!listing.has(cur)) listing.set(cur, await ctx.listDir(cur));
      const hit = listing.get(cur).find((e) => e.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      cur = cur + '/' + hit;
    }
    return cur;
  }
  const texCache = new Map();
  function loadTex(path) {
    if (texCache.has(path)) return texCache.get(path);
    const loader = path.toLowerCase().endsWith('.tga') ? tgaLoader : texLoader;
    const tex = loader.load(ctx.url(path));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    texCache.set(path, tex);
    return tex;
  }

  const animated = [];
  for (const m of s.mats) {
    // build a compact geometry per material
    const remap = new Map();
    const P = [], U = [], I = [];
    for (const vi of m.idx) {
      let ni = remap.get(vi);
      if (ni === undefined) {
        ni = P.length / 3; remap.set(vi, ni);
        P.push(s.pos[vi * 3] / 1000, s.pos[vi * 3 + 1] / 1000, s.pos[vi * 3 + 2] / 1000);
        U.push(s.uv[vi * 2], s.uv[vi * 2 + 1]);
      }
      I.push(ni);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setIndex(I);
    g.computeVertexNormals();
    const file = await findFile(m.name);
    const isTga = m.name.toLowerCase().endsWith('.tga');
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    if (file) { mat.map = loadTex(file); mat.userData.texFile = file; }
    else mat.color.set(0x777777);
    if (isTga) { mat.transparent = true; mat.depthWrite = false; }
    // animated texture?
    const stem = m.name.replace(/\\/g, '/').split('/').pop().replace(/\.[^.]+$/, '');
    const txt = await findFile(stem + '.txt');
    if (txt) {
      try {
        const a = parseAnimTxt(await ctx.readText(txt));
        if (a.times.length > 1) {
          const frames = [];
          for (const [t, id] of a.times) {
            const f = a.maps[id] && (await findFile(a.maps[id]));
            if (f) frames.push([t, loadTex(f)]);
          }
          if (frames.length > 1) { animated.push({ mat, frames, loop: a.loop, len: frames[frames.length - 1][0] }); mat.userData.allMaps = [mat.map, ...frames.map((x) => x[1])]; }
        }
      } catch (e) { /* ignore broken txt */ }
    }
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = m.name;
    if (isTga) mesh.renderOrder = 2;
    mesh.receiveShadow = !isTga;
    group.add(mesh);
  }
  group.userData.update = (timeMs) => {
    for (const a of animated) {
      if (a.mat.userData.lockMap) continue;
      let t = timeMs;
      if (a.len > 0) t = a.loop ? t % (a.len + 1) : Math.min(t, a.len);
      let cur = a.frames[0][1];
      for (const [ft, tex] of a.frames) if (ft <= t) cur = tex;
      if (a.mat.map !== cur) { a.mat.map = cur; a.mat.needsUpdate = true; }
    }
  };
  return group;
}
