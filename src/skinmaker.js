// D-Player Skin Maker: design player skins in the original D-Player format (Skins/<name>/Skin.txt + GIF pictures).
// The same files work in the original D-Player / iDance and in D-Player FX (src/skin.js reads them).
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { applySkin } from './skin.js';

const dp = window.dp;
const $ = (s, r = document) => r.querySelector(s);
const toastEl = $('#toast');
let toastT = 0;
function toast(m, ms = 3200) { toastEl.textContent = m; toastEl.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('show'), ms); }

// ------------------------------------------------------------ what can go on a skin
const BUTTONS = [
  ['Play', 'play', 'Play'], ['Pause', 'pause', 'Pause'], ['Stop', 'stop', 'Stop'], ['Rewind', 'rewind', 'Rewind'],
  ['Next Bar', 'forward', 'Forward'], ['openSequence', 'folder', 'Open dance'], ['OpenSound', 'note', 'Open song'],
  ['selectCharacter', 'person', 'Characters'], ['selectStage', 'stagepic', 'Stages'],
  ['ScrollUpSelector', 'left', 'Strip back'], ['ScrollDownSelector', 'right', 'Strip next'],
  ['mirrormode', 'mirror', 'Mirror', 1], ['toggleShadow', 'shadow', 'Shadow', 1], ['Snow', 'snow', 'Snow', 1],
  ['cameraanimation', 'camera', 'Camera moves', 1], ['toggleStage', 'stage', 'Stage on / off', 1], ['SEQUENCELOOP', 'loop', 'Loop song', 1],
  ['originalspeed', 'x1', 'Normal speed'], ['halfspeed', 'x2', 'Half speed'], ['quarterspeed', 'x4', 'Quarter speed'],
  ['preference', 'gear', 'Settings'], ['Minimize', 'min', 'Minimize'], ['Fullscreen', 'full', 'Full screen'], ['FitScreen', 'fit', 'Fit screen'], ['Exit', 'close', 'Close'],
].map(([fn, icon, name, toggle]) => ({ fn, icon, name, toggle: !!toggle }));
const WIDGETS = [
  { k: 'dance', name: 'Dance area', single: true, w: 420, h: 260 },
  { k: 'time', name: 'Time display', single: true, w: 92, h: 26 },
  { k: 'seek', name: 'Song position bar', single: true, w: 320, h: 14 },
  { k: 'speedbar', name: 'Speed slider', single: true, w: 120, h: 14 },
  { k: 'voldial', name: 'Volume knob', single: true, w: 46, h: 46 },
  { k: 'selector', name: 'Character / stage strip', single: true, w: 330, h: 58 },
  { k: 'text', name: 'Text / title', w: 180, h: 30 },
  { k: 'image', name: 'Picture / logo', w: 120, h: 70 },
];

// ------------------------------------------------------------ the skin being made
let P;
function blank(tpl = 'classic') {
  const p = {
    v: 1, name: 'My skin', w: 560, h: 440, shape: 'round', radius: 18,
    bg: { type: 'gradient', c1: '#2b2f5e', c2: '#0e1024', angle: 160, image: null, fit: 'cover' }, border: '#7a5cff', borderW: 2, gloss: true,
    style: { shape: 'round', icon: 60, btn: '#3a3f72', btn2: '#20234a', hover: '#5560b8', press: '#ff4f9a', iconC: '#ffffff', text: '#7fe3ff' },
    items: [],
  };
  const it = (o) => p.items.push(Object.assign({ id: Math.random().toString(36).slice(2, 9) }, o));
  if (tpl === 'compact') {
    Object.assign(p, { w: 420, h: 360, radius: 26 });
    it({ k: 'dance', x: 16, y: 40, w: 388, h: 230, bgc: '#5a8ee8' });
    it({ k: 'text', x: 18, y: 8, w: 200, h: 26, text: 'My skin', size: 16, bold: true, color: '#ffffff' });
    it({ k: 'btn', fn: 'Minimize', x: 340, y: 10, w: 22, h: 20 }); it({ k: 'btn', fn: 'Exit', x: 368, y: 10, w: 22, h: 20 });
    it({ k: 'seek', x: 20, y: 280, w: 380, h: 12 });
    ['Rewind', 'Play', 'Pause', 'Stop', 'openSequence', 'OpenSound', 'mirrormode', 'preference'].forEach((fn, i) => it({ k: 'btn', fn, x: 20 + i * 40, y: 302, w: 34, h: 34 }));
    it({ k: 'time', x: 342, y: 306, w: 62, h: 22 });
  } else if (tpl === 'wide') {
    Object.assign(p, { w: 760, h: 470, shape: 'rect', radius: 0, gloss: false });
    p.bg = { type: 'gradient', c1: '#1b1b1f', c2: '#050507', angle: 180, image: null, fit: 'cover' }; p.border = '#3cc8ff';
    p.style = { shape: 'flat', icon: 70, btn: '#24242c', btn2: '#16161c', hover: '#7fe3ff', press: '#3cc8ff', iconC: '#d8d8e0', text: '#3cc8ff' };
    it({ k: 'dance', x: 14, y: 36, w: 732, h: 344, bgc: '#202030' });
    it({ k: 'text', x: 16, y: 6, w: 260, h: 26, text: 'My skin', size: 16, bold: true, color: '#3cc8ff' });
    it({ k: 'btn', fn: 'Minimize', x: 680, y: 8, w: 22, h: 20 }); it({ k: 'btn', fn: 'Fullscreen', x: 704, y: 8, w: 22, h: 20 }); it({ k: 'btn', fn: 'Exit', x: 728, y: 8, w: 22, h: 20 });
    it({ k: 'seek', x: 16, y: 388, w: 728, h: 12 });
    ['Rewind', 'Play', 'Pause', 'Stop', 'Next Bar'].forEach((fn, i) => it({ k: 'btn', fn, x: 16 + i * 44, y: 412, w: 38, h: 38 }));
    ['openSequence', 'OpenSound', 'selectCharacter', 'selectStage', 'mirrormode', 'toggleShadow', 'Snow', 'cameraanimation', 'SEQUENCELOOP', 'preference'].forEach((fn, i) => it({ k: 'btn', fn, x: 250 + i * 34, y: 416, w: 30, h: 30 }));
    it({ k: 'time', x: 600, y: 416, w: 80, h: 26 }); it({ k: 'voldial', x: 696, y: 408, w: 44, h: 44 });
  } else {
    it({ k: 'dance', x: 20, y: 44, w: 520, h: 270, bgc: '#5a8ee8' });
    it({ k: 'text', x: 24, y: 10, w: 240, h: 28, text: 'My skin', size: 18, bold: true, color: '#ffffff' });
    it({ k: 'btn', fn: 'Minimize', x: 470, y: 12, w: 22, h: 20 }); it({ k: 'btn', fn: 'Fullscreen', x: 494, y: 12, w: 22, h: 20 }); it({ k: 'btn', fn: 'Exit', x: 518, y: 12, w: 22, h: 20 });
    it({ k: 'seek', x: 24, y: 324, w: 512, h: 14 });
    ['Rewind', 'Play', 'Pause', 'Stop'].forEach((fn, i) => it({ k: 'btn', fn, x: 24 + i * 46, y: 348, w: 40, h: 40 }));
    ['openSequence', 'OpenSound', 'mirrormode', 'toggleShadow', 'cameraanimation', 'preference'].forEach((fn, i) => it({ k: 'btn', fn, x: 214 + i * 36, y: 352, w: 32, h: 32 }));
    it({ k: 'time', x: 446, y: 356, w: 90, h: 26 }); it({ k: 'voldial', x: 494, y: 392, w: 40, h: 40 });
    it({ k: 'speedbar', x: 24, y: 400, w: 130, h: 12 });
    it({ k: 'text', x: 160, y: 396, w: 120, h: 20, text: 'speed', size: 11, color: '#9aa3d8' });
  }
  return p;
}

// ------------------------------------------------------------ drawing helpers
const hex = (h) => { const n = parseInt((h || '#000').slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix = (a, b, t) => { const A = hex(a), B = hex(b); return 'rgb(' + A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',') + ')'; };
function canvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
function shapePath(g, shape, x, y, w, h, r) {
  g.beginPath();
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (shape === 'ellipse' || shape === 'circle') g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (shape === 'cut') { g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.lineTo(x + w, y + r); g.lineTo(x + w, y + h - r); g.lineTo(x + w - r, y + h); g.lineTo(x + r, y + h); g.lineTo(x, y + h - r); g.lineTo(x, y + r); g.closePath(); }
  else if (shape === 'round' || shape === 'pill') { const rr = shape === 'pill' ? Math.min(w, h) / 2 : r; g.roundRect(x, y, w, h, rr); }
  else g.rect(x, y, w, h);
}
// is pixel (px, py) inside the shape (pixel-exact, for the masks: no soft edges allowed there)
function inside(shape, x, y, w, h, r, px, py) {
  const cx = px + 0.5, cy = py + 0.5;
  if (cx < x || cy < y || cx > x + w || cy > y + h) return false;
  if (shape === 'ellipse' || shape === 'circle') { const dx = (cx - x - w / 2) / (w / 2), dy = (cy - y - h / 2) / (h / 2); return dx * dx + dy * dy <= 1; }
  if (shape === 'cut') { r = Math.min(r, w / 2, h / 2); const dx = Math.min(cx - x, x + w - cx), dy = Math.min(cy - y, y + h - cy); return dx + dy >= r; }
  if (shape === 'round' || shape === 'pill') {
    const rr = Math.min(shape === 'pill' ? Math.min(w, h) / 2 : r, w / 2, h / 2);
    const qx = Math.max(x + rr - cx, 0, cx - (x + w - rr)), qy = Math.max(y + rr - cy, 0, cy - (y + h - rr));
    return qx * qx + qy * qy <= rr * rr;
  }
  return true;
}
function fill(g, x, y, w, h, c1, c2, angle) {
  if (!c2 || c1 === c2) { g.fillStyle = c1; return; }
  const a = (angle || 180) * Math.PI / 180, cx = x + w / 2, cy = y + h / 2, L = Math.abs(w * Math.sin(a)) / 2 + Math.abs(h * Math.cos(a)) / 2;
  const gr = g.createLinearGradient(cx - Math.sin(a) * L, cy + Math.cos(a) * L, cx + Math.sin(a) * L, cy - Math.cos(a) * L);
  gr.addColorStop(0, c1); gr.addColorStop(1, c2); g.fillStyle = gr;
}

// icons, drawn in a box of size s centred at (x, y)
function icon(g, name, x, y, s, col) {
  g.save(); g.translate(x, y); g.fillStyle = col; g.strokeStyle = col; g.lineWidth = Math.max(1.5, s * 0.11); g.lineCap = 'round'; g.lineJoin = 'round';
  const h = s / 2, tri = (ax, ay, bx, by, cx, cy) => { g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.lineTo(cx, cy); g.closePath(); g.fill(); };
  const txt = (t, sz = 0.62) => { g.font = `bold ${Math.round(s * sz)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 0, s * 0.04); };
  switch (name) {
    case 'play': tri(-h * 0.55, -h * 0.75, -h * 0.55, h * 0.75, h * 0.8, 0); break;
    case 'pause': g.fillRect(-h * 0.6, -h * 0.7, h * 0.42, h * 1.4); g.fillRect(h * 0.18, -h * 0.7, h * 0.42, h * 1.4); break;
    case 'stop': g.fillRect(-h * 0.6, -h * 0.6, h * 1.2, h * 1.2); break;
    case 'rewind': tri(0, -h * 0.6, 0, h * 0.6, -h * 0.9, 0); tri(h * 0.85, -h * 0.6, h * 0.85, h * 0.6, -0.05 * h, 0); break;
    case 'forward': tri(0, -h * 0.6, 0, h * 0.6, h * 0.9, 0); tri(-h * 0.85, -h * 0.6, -h * 0.85, h * 0.6, 0.05 * h, 0); break;
    case 'left': tri(h * 0.45, -h * 0.7, h * 0.45, h * 0.7, -h * 0.55, 0); break;
    case 'right': tri(-h * 0.45, -h * 0.7, -h * 0.45, h * 0.7, h * 0.55, 0); break;
    case 'folder': g.beginPath(); g.moveTo(-h * 0.85, -h * 0.5); g.lineTo(-h * 0.3, -h * 0.5); g.lineTo(-h * 0.15, -h * 0.3); g.lineTo(h * 0.85, -h * 0.3); g.lineTo(h * 0.85, h * 0.6); g.lineTo(-h * 0.85, h * 0.6); g.closePath(); g.fill(); break;
    case 'note': g.beginPath(); g.ellipse(-h * 0.35, h * 0.45, h * 0.3, h * 0.22, -0.4, 0, 7); g.fill(); g.fillRect(-h * 0.1, -h * 0.75, h * 0.14, h * 1.2); g.beginPath(); g.moveTo(-h * 0.1, -h * 0.75); g.quadraticCurveTo(h * 0.5, -h * 0.55, h * 0.55, -h * 0.05); g.stroke(); break;
    case 'person': g.beginPath(); g.arc(0, -h * 0.4, h * 0.3, 0, 7); g.fill(); g.beginPath(); g.ellipse(0, h * 0.55, h * 0.6, h * 0.45, 0, Math.PI, 0); g.fill(); break;
    case 'stagepic': g.beginPath(); g.moveTo(-h * 0.85, h * 0.6); g.lineTo(-h * 0.25, -h * 0.35); g.lineTo(h * 0.1, h * 0.15); g.lineTo(h * 0.35, -h * 0.1); g.lineTo(h * 0.85, h * 0.6); g.closePath(); g.fill(); g.beginPath(); g.arc(h * 0.45, -h * 0.55, h * 0.18, 0, 7); g.fill(); break;
    case 'mirror': g.fillRect(-h * 0.06, -h * 0.85, h * 0.12, h * 1.7); tri(-h * 0.2, -h * 0.5, -h * 0.2, h * 0.5, -h * 0.9, 0); tri(h * 0.2, -h * 0.5, h * 0.2, h * 0.5, h * 0.9, 0); break;
    case 'shadow': g.beginPath(); g.arc(-h * 0.1, -h * 0.25, h * 0.38, 0, 7); g.fill(); g.globalAlpha = 0.55; g.beginPath(); g.ellipse(h * 0.15, h * 0.55, h * 0.75, h * 0.2, 0, 0, 7); g.fill(); break;
    case 'snow': for (let i = 0; i < 3; i++) { g.save(); g.rotate(i * Math.PI / 3); g.beginPath(); g.moveTo(0, -h * 0.85); g.lineTo(0, h * 0.85); g.stroke(); g.restore(); } break;
    case 'camera': g.fillRect(-h * 0.85, -h * 0.4, h * 1.2, h * 0.9); tri(h * 0.35, -h * 0.05, h * 0.9, -h * 0.4, h * 0.9, h * 0.5); break;
    case 'stage': g.fillRect(-h * 0.85, h * 0.35, h * 1.7, h * 0.3); g.beginPath(); g.moveTo(-h * 0.7, -h * 0.75); g.lineTo(h * 0.7, -h * 0.75); g.lineTo(h * 0.5, h * 0.15); g.lineTo(-h * 0.5, h * 0.15); g.closePath(); g.fill(); break;
    case 'loop': g.beginPath(); g.arc(0, 0, h * 0.6, 0.3, Math.PI * 1.75); g.stroke(); tri(h * 0.55, -h * 0.75, h * 0.95, -h * 0.25, h * 0.25, -h * 0.2); break;
    case 'gear': for (let i = 0; i < 8; i++) { g.save(); g.rotate(i * Math.PI / 4); g.fillRect(-h * 0.13, -h * 0.85, h * 0.26, h * 0.4); g.restore(); } g.beginPath(); g.arc(0, 0, h * 0.55, 0, 7); g.fill(); g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(0, 0, h * 0.22, 0, 7); g.fill(); break;
    case 'min': g.fillRect(-h * 0.6, h * 0.25, h * 1.2, h * 0.22); break;
    case 'full': g.lineWidth = Math.max(1.5, s * 0.1); g.strokeRect(-h * 0.6, -h * 0.55, h * 1.2, h * 1.1); break;
    case 'fit': g.lineWidth = Math.max(1.5, s * 0.1); g.strokeRect(-h * 0.7, -h * 0.5, h * 1.4, h); g.fillRect(-h * 0.35, -h * 0.22, h * 0.7, h * 0.44); break;
    case 'close': g.lineWidth = Math.max(1.8, s * 0.14); g.beginPath(); g.moveTo(-h * 0.55, -h * 0.55); g.lineTo(h * 0.55, h * 0.55); g.moveTo(h * 0.55, -h * 0.55); g.lineTo(-h * 0.55, h * 0.55); g.stroke(); break;
    case 'x1': txt('1×'); break; case 'x2': txt('½', 0.75); break; case 'x4': txt('¼', 0.75); break;
    default: txt('?');
  }
  g.restore();
}

// ------------------------------------------------------------ build every picture of the skin
const imgCache = new Map();
function img(src) {
  if (!src) return null;
  let i = imgCache.get(src);
  if (!i) { i = new Image(); i.onload = () => redraw(); i.src = src; imgCache.set(src, i); }
  return i.complete && i.naturalWidth ? i : null;
}
function drawBase() {
  const W = P.w, H = P.h, c = canvas(W, H), g = c.getContext('2d');
  g.save(); shapePath(g, P.shape, 0, 0, W, H, P.radius); g.clip();
  const bg = P.bg;
  if (bg.type === 'image' && img(bg.image)) {
    const im = img(bg.image);
    g.fillStyle = bg.c2; g.fillRect(0, 0, W, H);
    if (bg.fit === 'stretch') g.drawImage(im, 0, 0, W, H);
    else if (bg.fit === 'center') g.drawImage(im, (W - im.width) / 2, (H - im.height) / 2);
    else { const k = Math.max(W / im.width, H / im.height); g.drawImage(im, (W - im.width * k) / 2, (H - im.height * k) / 2, im.width * k, im.height * k); }
  } else { fill(g, 0, 0, W, H, bg.c1, bg.type === 'gradient' ? bg.c2 : null, bg.angle); g.fillRect(0, 0, W, H); }
  if (P.gloss) { const gr = g.createLinearGradient(0, 0, 0, H * 0.45); gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, W, H * 0.45); }
  // wells under the controls: the dance screen frame, the time box, the slider tracks, the strip
  for (const it of P.items) {
    if (it.k === 'dance') { g.fillStyle = 'rgba(0,0,0,.55)'; shapePath(g, 'round', it.x - 3, it.y - 3, it.w + 6, it.h + 6, 8); g.fill(); g.fillStyle = it.bgc || '#5a8ee8'; g.fillRect(it.x, it.y, it.w, it.h); }
    if (it.k === 'time') { g.fillStyle = 'rgba(0,0,0,.55)'; shapePath(g, 'round', it.x, it.y, it.w, it.h, 5); g.fill(); }
    if (it.k === 'selector') { g.fillStyle = 'rgba(0,0,0,.35)'; shapePath(g, 'round', it.x - 3, it.y - 3, it.w + 6, it.h + 6, 8); g.fill(); }
    if (it.k === 'text') { g.fillStyle = it.color || '#fff'; g.font = `${it.bold ? 'bold ' : ''}${it.size || 16}px ${it.font || 'system-ui, sans-serif'}`; g.textBaseline = 'middle'; g.textAlign = it.align || 'left'; g.fillText(it.text || '', it.align === 'center' ? it.x + it.w / 2 : it.align === 'right' ? it.x + it.w : it.x, it.y + it.h / 2); }
    if (it.k === 'image' && img(it.image)) g.drawImage(img(it.image), it.x, it.y, it.w, it.h);
  }
  g.restore();
  if (P.borderW > 0) { g.strokeStyle = P.border; g.lineWidth = P.borderW; shapePath(g, P.shape, P.borderW / 2, P.borderW / 2, W - P.borderW, H - P.borderW, Math.max(0, P.radius - P.borderW / 2)); g.stroke(); }
  return c;
}
function btnShape(it) { const s = P.style.shape; return s === 'circle' ? 'ellipse' : s === 'flat' ? 'rect' : s; }
// 3 states stacked: normal, mouse over, pressed (a toggle shows its last state while on)
function drawButton(it, base) {
  const W = it.w, H = it.h, c = canvas(W, H * 3), g = c.getContext('2d');
  const st = P.style, info = BUTTONS.find((b) => b.fn === it.fn) || BUTTONS[0];
  for (let s = 0; s < 3; s++) {
    const y = s * H;
    g.drawImage(base, it.x, it.y, W, H, 0, y, W, H);
    const own = it.image && img(it.image);
    if (own) {
      if (it.strip3) g.drawImage(own, 0, (own.height / 3) * s, own.width, own.height / 3, 0, y, W, H);
      else { g.save(); g.filter = s === 1 ? 'brightness(1.25)' : s === 2 ? 'brightness(.8) saturate(1.3)' : 'none'; g.drawImage(own, 0, y + (s === 2 ? 1 : 0), W, H); g.restore(); }
      continue;
    }
    const shape = btnShape(it);
    if (st.shape !== 'flat') {
      g.save(); shapePath(g, shape, 0.5, y + 0.5, W - 1, H - 1, Math.min(W, H) * 0.28);
      const top = s === 0 ? st.btn : s === 1 ? st.hover : st.press, bot = s === 2 ? mix(st.press, '#000000', 0.35) : st.btn2;
      fill(g, 0, y, W, H, top, bot, 180); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 1; g.stroke();
      g.clip(); const gl = g.createLinearGradient(0, y, 0, y + H * 0.5); gl.addColorStop(0, 'rgba(255,255,255,.25)'); gl.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gl; g.fillRect(0, y, W, H * 0.5);
      g.restore();
    }
    const col = st.shape === 'flat' ? (s === 0 ? st.iconC : s === 1 ? st.hover : st.press) : st.iconC;
    const sz = Math.min(W, H) * (st.icon / 100);
    if (it.label) { g.fillStyle = col; g.font = `bold ${Math.round(Math.min(H * 0.5, 14))}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(it.label, W / 2, y + H / 2 + (s === 2 ? 1 : 0)); }
    else icon(g, info.icon, W / 2, y + H / 2 + (s === 2 ? 1 : 0), sz, col);
  }
  return c;
}
// digit strip: 0-9, blank, '-', ':' on pure white (white is see-through)
function drawDigits(it) {
  const gh = Math.max(8, Math.round(it.h * 0.78)), gw = Math.round(gh * 0.62), c = canvas(gw * 13, gh), g = c.getContext('2d');
  let col = hex(P.style.text); if (col.every((v) => v > 246)) col = [240, 240, 240];
  g.fillStyle = `rgb(${col.join(',')})`; g.font = `bold ${gh}px Consolas, "Courier New", monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
  '0123456789 -:'.split('').forEach((ch, i) => g.fillText(ch, i * gw + gw / 2, gh / 2 + 1));
  hardEdges(c, [255, 255, 255]);
  return c;
}
// drawn on a see-through canvas: every pixel becomes either the see-through key colour or solid (no halo),
// and nothing solid may be exactly the key colour
function hardEdges(c, key) {
  const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) {
    if (d.data[i + 3] < 128) { d.data[i] = key[0]; d.data[i + 1] = key[1]; d.data[i + 2] = key[2]; }
    else if (d.data[i] === key[0] && d.data[i + 1] === key[1] && d.data[i + 2] === key[2]) d.data[i + (key[0] > 127 ? 0 : 2)] += key[0] > 127 ? -3 : 3;
    d.data[i + 3] = 255;
  }
  g.putImageData(d, 0, 0);
}
function drawTrack(it, base) {
  const c = canvas(it.w, it.h), g = c.getContext('2d');
  g.drawImage(base, it.x, it.y, it.w, it.h, 0, 0, it.w, it.h);
  const th = Math.max(3, Math.round(it.h * 0.36));
  g.fillStyle = 'rgba(0,0,0,.6)'; shapePath(g, 'pill', 0, (it.h - th) / 2, it.w, th, th / 2); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 1; g.stroke();
  return c;
}
function drawThumb(it) {
  const s = it.h, c = canvas(s, s), g = c.getContext('2d');
  const st = P.style;
  g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 1, 0, 7); fill(g, 0, 0, s, s, st.press, mix(st.press, '#000000', 0.4), 180); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1; g.stroke();
  return c;
}
function drawDial(it) {
  const s = Math.min(it.w, it.h), c = canvas(s, s * 4), g = c.getContext('2d');
  const st = P.style;
  for (let k = 0; k < 4; k++) {
    const y = k * s;
    g.beginPath(); g.arc(s / 2, y + s / 2, s / 2 - 1, 0, 7);
    fill(g, 0, y, s, s, k === 1 ? st.hover : st.btn, st.btn2, 160); g.fill();
    g.strokeStyle = k === 2 ? st.press : 'rgba(255,255,255,.25)'; g.lineWidth = k === 2 ? 2 : 1; g.stroke();
    g.beginPath(); g.arc(s / 2, y + s / 2, s * 0.3, 0, 7); g.fillStyle = mix(k === 1 ? st.hover : st.btn, '#000000', 0.25); g.fill();
  }
  hardEdges(c, [0, 0, 0]);
  return c;
}
function drawDot(it) {
  const s = Math.max(5, Math.round(Math.min(it.w, it.h) * 0.16)), c = canvas(s, s * 4), g = c.getContext('2d');
  for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(s / 2, k * s + s / 2, s / 2 - 0.5, 0, 7); g.fillStyle = k === 1 ? '#ffffff' : P.style.press; g.fill(); }
  hardEdges(c, [0, 0, 0]);
  return c;
}
function drawFrame(it) {
  const s = it.h, c = canvas(s, s * 3), g = c.getContext('2d');
  for (let k = 0; k < 3; k++) {
    g.fillStyle = '#fff'; g.fillRect(0, k * s, s, s);
    g.strokeStyle = k === 0 ? '#000' : k === 1 ? P.style.hover : P.style.press; g.lineWidth = k ? 3 : 2; g.strokeRect(1, k * s + 1, s - 2, s - 2);
  }
  return c;
}
function drawFrameMask(it) { const s = it.h, c = canvas(s, s), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, s, s); g.strokeStyle = '#000'; g.lineWidth = 2; g.strokeRect(1, 1, s - 2, s - 2); return c; }

// mask colours: black = see-through, white = the window, one colour per control
function maskColour(i) {
  const r = 30 + (i * 67) % 200, gg = 30 + (i * 131 + 50) % 200, b = 30 + (i * 29 + 110) % 200;
  return [r, gg, b];
}
function drawMask() {
  const W = P.w, H = P.h, c = canvas(W, H), g = c.getContext('2d');
  const d = g.createImageData(W, H);
  const put = (shape, x, y, w, h, r, col) => {
    for (let py = Math.max(0, Math.floor(y)); py < Math.min(H, Math.ceil(y + h)); py++) for (let px = Math.max(0, Math.floor(x)); px < Math.min(W, Math.ceil(x + w)); px++) {
      if (!inside(shape, x, y, w, h, r, px, py)) continue;
      const o = (py * W + px) * 4; d.data[o] = col[0]; d.data[o + 1] = col[1]; d.data[o + 2] = col[2];
    }
  };
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255;
  put(P.shape, 0, 0, W, H, P.radius, [255, 255, 255]);
  const cols = {};
  let n = 1;
  for (const it of P.items) {
    if (it.k === 'text' || it.k === 'image') continue;
    const col = maskColour(n++); cols[it.id] = col;
    const shape = it.k === 'btn' ? btnShape(it) : 'rect';
    // a button's area is its own shape; everything else its box
    put(shape === 'ellipse' ? 'ellipse' : shape === 'round' || shape === 'pill' ? shape : 'rect', it.x, it.y, it.w, it.h, Math.min(it.w, it.h) * 0.28, col);
  }
  g.putImageData(d, 0, 0);
  return { c, cols };
}

// everything the skin is made of, as pictures + Skin.txt
function build() {
  const base = drawBase();
  const { c: mask, cols } = drawMask();
  const files = { 'base.gif': { c: base }, 'base_mask.gif': { c: mask, exact: true } };
  const rgb = (a) => a.join(' ');
  const lines = [`<skin`, `\tid\t= "${P.name.replace(/"/g, '')}"`, `\tgid\t= "SKINMAKER"`, `\tversion\t= "3.0" >`, `\t<Window`, `\t\tname\t\t= "base.gif"`, `\t>`];
  const seen = {};
  for (const it of P.items) {
    const col = cols[it.id];
    if (it.k === 'dance') lines.push(`\t<DanceWindow`, `\t\tmaskcolor\t= "${rgb(col)}"`, `\t\tbgcolor\t\t= "${rgb(hex(it.bgc || '#5a8ee8'))}"`, `\t/>`);
    else if (it.k === 'btn') {
      const info = BUTTONS.find((b) => b.fn === it.fn) || BUTTONS[0];
      let fname = 'btn_' + info.icon + '.gif'; seen[fname] = (seen[fname] || 0) + 1; if (seen[fname] > 1) fname = 'btn_' + info.icon + seen[fname] + '.gif';
      files[fname] = { c: drawButton(it, base) };
      lines.push(`\t<Button`, `\t\tname\t\t= "${fname}"`, `\t\tfunction\t= "${it.fn}"`, `\t\tmaskcolor\t= "${rgb(col)}"`, `\t\ttooltip\t\t= "${(it.tip || info.name).replace(/"/g, '')}"`, ...(info.toggle ? [`\t\ttype\t\t= "toggle"`] : []), `\t/>`);
    } else if (it.k === 'time') {
      files['timeNumber.gif'] = { c: drawDigits(it), key: [255, 255, 255] };
      lines.push(`\t<TimePanel`, `\t\tnumberbitmap\t= "timeNumber.gif"`, `\t\tmaskcolor\t= "${rgb(col)}"`, `\t\ttooltip\t\t= "Time"`, `\t/>`);
    } else if (it.k === 'seek' || it.k === 'speedbar') {
      const pre = it.k === 'seek' ? 'seek' : 'speed';
      files[pre + '_bg.gif'] = { c: drawTrack(it, base) };
      files[pre + '_thumb.gif'] = { c: drawThumb(it), alpha: true };
      lines.push(`\t<${it.k === 'seek' ? 'barScrollbar' : 'SpeedScrollbar'}`, `\t\tthumbbitmap\t= "${pre}_thumb.gif"`, `\t\tbgBitmap\t= "${pre}_bg.gif"`, `\t\tmaskcolor\t= "${rgb(col)}"`, `\t/>`);
    } else if (it.k === 'voldial') {
      files['volumedial.gif'] = { c: drawDial(it), key: [0, 0, 0] }; files['dialdot.gif'] = { c: drawDot(it), key: [0, 0, 0] };
      lines.push(`\t<VolumeDial`, `\t\tmaskcolor\t= "${rgb(col)}"`, `\t\tname\t\t= "volumedial.gif"`, `\t\tdot\t\t= "dialdot.gif"`, `\t\tdotcolorkey\t= "0 0 0"`, `\t\tdotplace\t= "0.62"`, `\t\tselfmask\t= "on"`, `\t\tsnaprange\t= "10.0"`, `\t\tsnapangles\t= "330.0"`, `\t/>`);
    } else if (it.k === 'selector') {
      files['frame.gif'] = { c: drawFrame(it) }; files['frame_mask.gif'] = { c: drawFrameMask(it), exact: true };
      lines.push(`\t<Selector`, `\t\tmaskcolor\t= "${rgb(col)}"`, `\t\tFrameBitmap\t= "frame.gif"`, `\t\tFrameMaskBitmap\t= "frame_mask.gif"`, `\t/>`);
    }
  }
  lines.push(`\t</Window>`, `</skin>`, '');
  return { files, skinTxt: lines.join('\r\n'), base, mask };
}

// ------------------------------------------------------------ GIF
function gif(c, opt = {}) {
  const g = c.getContext('2d'), { data } = g.getImageData(0, 0, c.width, c.height);
  let palette, index;
  if (opt.exact) {
    // every colour kept exactly (masks): build the palette from the colours used
    const map = new Map(); palette = []; index = new Uint8Array(c.width * c.height);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const k = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      let j = map.get(k);
      if (j == null) { if (palette.length >= 256) throw new Error('too many controls (at most 254)'); j = palette.length; map.set(k, j); palette.push([data[i], data[i + 1], data[i + 2]]); }
      index[p] = j;
    }
  } else {
    const rgba = new Uint8Array(data);
    if (opt.alpha) for (let i = 3; i < rgba.length; i += 4) rgba[i] = rgba[i] > 127 ? 255 : 0;
    palette = quantize(rgba, opt.alpha ? 255 : 256, { format: opt.alpha ? 'rgba4444' : 'rgb565', oneBitAlpha: !!opt.alpha });
    index = applyPalette(rgba, palette, opt.alpha ? 'rgba4444' : 'rgb565');
    if (opt.key) {
      // the see-through colour must stay exactly that colour
      const ki = palette.findIndex((p) => p[0] === opt.key[0] && p[1] === opt.key[1] && p[2] === opt.key[2]);
      let kk = ki;
      if (kk < 0) { if (palette.length < 256) { kk = palette.length; palette.push(opt.key.slice()); } else { kk = 0; palette[0] = opt.key.slice(); } }
      for (let i = 0, p = 0; i < data.length; i += 4, p++) if (data[i] === opt.key[0] && data[i + 1] === opt.key[1] && data[i + 2] === opt.key[2]) index[p] = kk;
    }
  }
  const enc = GIFEncoder();
  const tIdx = opt.alpha ? palette.findIndex((p) => p.length > 3 && p[3] === 0) : -1;
  enc.writeFrame(index, c.width, c.height, { palette: palette.map((p) => p.slice(0, 3)), transparent: tIdx >= 0, transparentIndex: Math.max(0, tIdx) });
  enc.finish();
  return enc.bytes();
}

// ------------------------------------------------------------ editor
const ed = $('#ed'), eg = ed.getContext('2d');
let zoom = 1, selId = null;
function redraw() {
  if (!P) return;
  const { files } = build();
  ed.width = P.w; ed.height = P.h;
  ed.style.width = P.w * zoom + 'px'; ed.style.height = P.h * zoom + 'px';
  eg.clearRect(0, 0, P.w, P.h);
  eg.drawImage(files['base.gif'].c, 0, 0);
  const btnNames = Object.keys(files).filter((f) => f.startsWith('btn_'));
  let bi = 0;
  for (const it of P.items) {
    if (it.k === 'btn') {
      const f = files[btnNames[bi++]]; if (!f) continue;
      eg.save(); shapePath(eg, btnShape(it) === 'ellipse' ? 'ellipse' : btnShape(it), it.x, it.y, it.w, it.h, Math.min(it.w, it.h) * 0.28); eg.clip();
      eg.drawImage(f.c, 0, 0, it.w, it.h, it.x, it.y, it.w, it.h); eg.restore();
    } else if (it.k === 'time') {
      const dg = files['timeNumber.gif'].c, gw = dg.width / 13, sc = Math.min(1, it.h / dg.height), w = gw * sc;
      const tmp = canvas(dg.width, dg.height); tmp.getContext('2d').drawImage(dg, 0, 0); keyOut(tmp, [255, 255, 255]);
      const txt = '01:23', x0 = it.x + (it.w - w * txt.length) / 2;
      [...txt].forEach((ch, i) => eg.drawImage(tmp, (ch === ':' ? 12 : +ch) * gw, 0, gw, dg.height, x0 + i * w, it.y + (it.h - dg.height * sc) / 2, w, dg.height * sc));
    } else if (it.k === 'seek' || it.k === 'speedbar') {
      const pre = it.k === 'seek' ? 'seek' : 'speed';
      eg.drawImage(files[pre + '_bg.gif'].c, it.x, it.y);
      const th = files[pre + '_thumb.gif'].c; eg.drawImage(th, it.x + (it.w - th.width) * (it.k === 'seek' ? 0.3 : 0.5), it.y + (it.h - th.height) / 2);
    } else if (it.k === 'voldial') {
      const dl = files['volumedial.gif'].c, s = dl.width, tmp = canvas(s, s); tmp.getContext('2d').drawImage(dl, 0, 0, s, s, 0, 0, s, s); keyOut(tmp, [0, 0, 0]);
      eg.drawImage(tmp, it.x + (it.w - s) / 2, it.y + (it.h - s) / 2);
    } else if (it.k === 'selector') {
      const fr = files['frame.gif'].c, s = fr.width;
      for (let x = it.x + 4; x + s <= it.x + it.w; x += s + 6) { eg.fillStyle = '#556'; eg.fillRect(x, it.y + (it.h - s) / 2, s, s); eg.drawImage(fr, 0, 0, s, s, x, it.y + (it.h - s) / 2, s, s); }
    }
  }
  // the dance area and the selection
  for (const it of P.items) {
    if (it.k === 'dance') { eg.fillStyle = 'rgba(255,79,154,.18)'; eg.fillRect(it.x, it.y, it.w, it.h); eg.fillStyle = 'rgba(255,255,255,.7)'; eg.font = 'bold 14px system-ui'; eg.textAlign = 'center'; eg.textBaseline = 'middle'; eg.fillText('Dance area', it.x + it.w / 2, it.y + it.h / 2); }
    if (it.id === selId) {
      eg.save(); eg.strokeStyle = '#ff4f9a'; eg.lineWidth = 2 / zoom; eg.setLineDash([5 / zoom, 3 / zoom]); eg.strokeRect(it.x - 1, it.y - 1, it.w + 2, it.h + 2);
      eg.setLineDash([]); eg.fillStyle = '#ff4f9a'; const hs = 8 / zoom; eg.fillRect(it.x + it.w - hs / 2, it.y + it.h - hs / 2, hs, hs); eg.restore();
    }
  }
}
function keyOut(c, key) { const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height); for (let i = 0; i < d.data.length; i += 4) if (d.data[i] === key[0] && d.data[i + 1] === key[1] && d.data[i + 2] === key[2]) d.data[i + 3] = 0; g.putImageData(d, 0, 0); }

// undo
const undo = [], redoS = [];
const snap = () => JSON.stringify(P);
function remember() { undo.push(snap()); if (undo.length > 150) undo.shift(); redoS.length = 0; dirty = true; }
let dirty = false;
$('#bUndo').onclick = () => { if (!undo.length) return; redoS.push(snap()); P = JSON.parse(undo.pop()); syncForm(); redraw(); showProps(); };
$('#bRedo').onclick = () => { if (!redoS.length) return; undo.push(snap()); P = JSON.parse(redoS.pop()); syncForm(); redraw(); showProps(); };

// pointer: pick, move, resize
let drag = null;
const at = (e) => { const r = ed.getBoundingClientRect(); return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }; };
ed.addEventListener('pointerdown', (e) => {
  const p = at(e);
  const sel = P.items.find((i) => i.id === selId);
  if (sel && Math.abs(p.x - (sel.x + sel.w)) < 8 / zoom && Math.abs(p.y - (sel.y + sel.h)) < 8 / zoom) { remember(); drag = { it: sel, resize: true, p0: p, w0: sel.w, h0: sel.h }; }
  else {
    // topmost first; the big dance area last so small things on it can be picked
    const hit = [...P.items].reverse().sort((a, b) => (a.k === 'dance') - (b.k === 'dance')).find((i) => p.x >= i.x && p.y >= i.y && p.x <= i.x + i.w && p.y <= i.y + i.h);
    selId = hit ? hit.id : null;
    if (hit) { remember(); drag = { it: hit, p0: p, x0: hit.x, y0: hit.y }; }
    showProps();
  }
  try { ed.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
  redraw();
});
ed.addEventListener('pointermove', (e) => {
  const p = at(e);
  const sel = P.items.find((i) => i.id === selId);
  ed.style.cursor = sel && Math.abs(p.x - (sel.x + sel.w)) < 8 / zoom && Math.abs(p.y - (sel.y + sel.h)) < 8 / zoom ? 'nwse-resize' : drag ? 'grabbing' : 'default';
  if (!drag) return;
  const it = drag.it;
  if (drag.resize) { it.w = Math.max(6, Math.round(drag.w0 + p.x - drag.p0.x)); it.h = Math.max(6, Math.round(drag.h0 + p.y - drag.p0.y)); if (it.k === 'voldial') it.h = it.w; }
  else { it.x = Math.round(Math.max(-it.w + 4, Math.min(P.w - 4, drag.x0 + p.x - drag.p0.x))); it.y = Math.round(Math.max(-it.h + 4, Math.min(P.h - 4, drag.y0 + p.y - drag.p0.y))); }
  redraw(); showProps(false);
});
ed.addEventListener('pointerup', () => { if (drag && drag.p0 && !drag.moved) {} drag = null; });
window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  const sel = P.items.find((i) => i.id === selId);
  if (c && k === 'z') { $('#bUndo').click(); e.preventDefault(); return; }
  if (c && k === 'y') { $('#bRedo').click(); e.preventDefault(); return; }
  if (c && k === 's') { save(); e.preventDefault(); return; }
  if (!sel) return;
  const step = e.shiftKey ? 10 : 1;
  if (k === 'delete' || k === 'backspace') { remember(); P.items = P.items.filter((i) => i !== sel); selId = null; showProps(); redraw(); }
  else if (c && k === 'd') { remember(); const n = JSON.parse(JSON.stringify(sel)); n.id = Math.random().toString(36).slice(2, 9); n.x += 12; n.y += 12; if (!WIDGETS.find((w) => w.k === n.k && w.single)) { P.items.push(n); selId = n.id; } showProps(); redraw(); }
  else if (k.startsWith('arrow')) { remember(); if (k === 'arrowleft') sel.x -= step; if (k === 'arrowright') sel.x += step; if (k === 'arrowup') sel.y -= step; if (k === 'arrowdown') sel.y += step; redraw(); showProps(false); }
  else return;
  e.preventDefault();
});

// palette
const pal = $('#palette');
for (const w of WIDGETS) { const b = document.createElement('button'); b.textContent = '＋ ' + w.name; b.onclick = () => add({ k: w.k, w: w.w, h: w.h, text: w.k === 'text' ? 'My skin' : undefined, size: 18, color: '#ffffff', bold: true, bgc: '#5a8ee8' }, w.single); pal.appendChild(b); }
for (const bt of BUTTONS) { const b = document.createElement('button'); b.textContent = '◉ ' + bt.name; b.onclick = () => add({ k: 'btn', fn: bt.fn, w: 34, h: 34 }); pal.appendChild(b); }
function add(o, single) {
  if (single && P.items.some((i) => i.k === o.k)) { selId = P.items.find((i) => i.k === o.k).id; showProps(); redraw(); return toast('This skin already has one — it is selected'); }
  remember();
  const it = Object.assign({ id: Math.random().toString(36).slice(2, 9), x: Math.round(P.w / 2 - o.w / 2), y: Math.round(P.h / 2 - o.h / 2) }, o);
  P.items.push(it); selId = it.id; showProps(); redraw();
}

// right panel
function showProps(rebuild = true) {
  const it = P.items.find((i) => i.id === selId);
  const box = $('#props');
  if (!it) { $('#selTitle').textContent = 'Nothing selected'; if (rebuild) box.innerHTML = '<p class="note">Click something on the skin to change it. The pink area is where the dancers appear.</p>'; return; }
  const info = it.k === 'btn' ? BUTTONS.find((b) => b.fn === it.fn) : WIDGETS.find((w) => w.k === it.k);
  $('#selTitle').textContent = it.k === 'btn' ? 'Button: ' + info.name : info.name;
  if (!rebuild && box.dataset.id === it.id) { for (const k of ['x', 'y', 'w', 'h']) { const inp = box.querySelector(`[data-p="${k}"]`); if (inp && document.activeElement !== inp) inp.value = it[k]; } return; }
  box.dataset.id = it.id;
  let h = `<div class="grid2">${['x', 'y', 'w', 'h'].map((k) => `<label>${{ x: 'Left', y: 'Top', w: 'Width', h: 'Height' }[k]}<input type="number" data-p="${k}" value="${it[k]}"></label>`).join('')}</div>`;
  if (it.k === 'btn') {
    h += `<h3>Does</h3><select data-p="fn">${BUTTONS.map((b) => `<option value="${b.fn}"${b.fn === it.fn ? ' selected' : ''}>${b.name}${b.toggle ? ' (on/off)' : ''}</option>`).join('')}</select>
      <div class="grid2"><label>Tooltip<input data-p="tip" value="${(it.tip || '').replace(/"/g, '&quot;')}" placeholder="${info.name}"></label><label>Text instead of icon<input data-p="label" value="${(it.label || '').replace(/"/g, '&quot;')}"></label></div>
      <h3>Own picture</h3><div class="row"><button data-act="pic">Choose picture…</button>${it.image ? '<button data-act="nopic">Remove</button>' : ''}</div>
      <label class="row"><input type="checkbox" data-p="strip3"${it.strip3 ? ' checked' : ''}> my picture already has 3 states (normal / over / pressed, top to bottom)</label>`;
  } else if (it.k === 'text') {
    h += `<h3>Text</h3><input data-p="text" value="${(it.text || '').replace(/"/g, '&quot;')}"><div class="grid2"><label>Size<input type="number" data-p="size" value="${it.size || 16}"></label><label>Colour<input type="color" data-p="color" value="${it.color || '#ffffff'}"></label>
      <label>Align<select data-p="align"><option value="left">Left</option><option value="center"${it.align === 'center' ? ' selected' : ''}>Centre</option><option value="right"${it.align === 'right' ? ' selected' : ''}>Right</option></select></label><label>Font<select data-p="font">${['system-ui, sans-serif', 'Georgia, serif', 'Impact, sans-serif', 'Consolas, monospace', '"Comic Sans MS", cursive', 'Arial Black, sans-serif'].map((f) => `<option${it.font === f ? ' selected' : ''}>${f}</option>`).join('')}</select></label></div>
      <label class="row"><input type="checkbox" data-p="bold"${it.bold ? ' checked' : ''}> Bold</label>`;
  } else if (it.k === 'image') {
    h += `<h3>Picture</h3><div class="row"><button data-act="pic">Choose picture…</button></div>`;
  } else if (it.k === 'dance') {
    h += `<h3>Dance area</h3><label class="row">Colour before a stage loads <input type="color" data-p="bgc" value="${it.bgc || '#5a8ee8'}"></label>`;
  } else if (it.k === 'time') h += '<p class="note">Shows the song time. Its colour is "Text / digits" on the left.</p>';
  else if (it.k === 'voldial') h += '<p class="note">Drag round to change the volume. Keep it square.</p>';
  else if (it.k === 'selector') h += '<p class="note">Shows the character / stage pictures. Add "Characters", "Stages", "Strip back" and "Strip next" buttons to go with it.</p>';
  h += `<div class="row" style="margin-top:10px"><button data-act="dup">Duplicate</button><button data-act="front">To front</button><button data-act="del">Delete</button></div>`;
  box.innerHTML = h;
  box.querySelectorAll('[data-p]').forEach((inp) => {
    inp.onfocus = () => remember();
    const apply = () => {
      const k = inp.dataset.p;
      it[k] = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? Math.round(+inp.value || 0) : inp.value;
      if (k === 'fn') showProps();
      redraw();
    };
    inp.oninput = apply; inp.onchange = apply;
  });
  box.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
    const a = b.dataset.act;
    if (a === 'pic') { const url = await pickImage(); if (url) { remember(); it.image = url; if (it.k === 'image') { const im = await loadImg(url); const k = Math.min(1, 200 / Math.max(im.width, im.height)); it.w = Math.round(im.width * k); it.h = Math.round(im.height * k); } showProps(); redraw(); } }
    if (a === 'nopic') { remember(); it.image = null; showProps(); redraw(); }
    if (a === 'del') { remember(); P.items = P.items.filter((i) => i !== it); selId = null; showProps(); redraw(); }
    if (a === 'front') { remember(); P.items = P.items.filter((i) => i !== it).concat(it); redraw(); }
    if (a === 'dup') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true }));
  });
}
const loadImg = (u) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = u; });
function pickImage() {
  return new Promise((res) => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => { const f = inp.files[0]; if (!f) return res(null); const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); };
    inp.click();
  });
}

// left panel <-> P
const form = {
  pName: ['name'], pW: ['w', 'n'], pH: ['h', 'n'], pShape: ['shape'], pRad: ['radius', 'n'], pBgType: ['bg.type'], pBgAngle: ['bg.angle', 'n'], pBg1: ['bg.c1'], pBg2: ['bg.c2'],
  pBorder: ['border'], pBorderW: ['borderW', 'n'], pBgFit: ['bg.fit'], pGloss: ['gloss', 'b'], sShape: ['style.shape'], sIcon: ['style.icon', 'n'], sBtn: ['style.btn'], sBtn2: ['style.btn2'], sHover: ['style.hover'],
  sPress: ['style.press'], sIconC: ['style.iconC'], sText: ['style.text'],
};
const getp = (path) => path.split('.').reduce((o, k) => o[k], P);
const setp = (path, v) => { const ks = path.split('.'), last = ks.pop(); ks.reduce((o, k) => o[k], P)[last] = v; };
function syncForm() { for (const [id, [path, t]] of Object.entries(form)) { const el = $('#' + id); const v = getp(path); if (t === 'b') el.checked = !!v; else el.value = v; } }
for (const [id, [path, t]] of Object.entries(form)) {
  const el = $('#' + id);
  el.onfocus = () => remember();
  const apply = () => { setp(path, t === 'n' ? Math.max(0, Math.round(+el.value || 0)) : t === 'b' ? el.checked : el.value); if (id === 'pW' || id === 'pH') { P.w = Math.max(200, Math.min(1600, P.w)); P.h = Math.max(150, Math.min(1200, P.h)); } redraw(); };
  el.oninput = apply; el.onchange = apply;
}
$('#pBgImg').onclick = async () => { const u = await pickImage(); if (!u) return; remember(); P.bg.image = u; P.bg.type = 'image'; syncForm(); redraw(); };
$('#pTpl').onchange = () => { const t = $('#pTpl').value; if (!t) return; if (dirty && !confirm('Start again from the "' + t + '" template? This skin is replaced.')) { $('#pTpl').value = ''; return; } remember(); const name = P.name; P = blank(t); P.name = name; selId = null; syncForm(); redraw(); showProps(); $('#pTpl').value = ''; };
$('#zoom').oninput = () => { zoom = +$('#zoom').value / 100; $('#zoomV').textContent = $('#zoom').value + '%'; redraw(); };

// ------------------------------------------------------------ save / open
let ROOT = null;
async function root() { if (!ROOT) ROOT = (await dp.scan()).root; return ROOT; }
const safe = (s) => (s || '').replace(/[\\/:*?"<>|]/g, '').trim() || 'My skin';
async function save() {
  if (!P.items.some((i) => i.k === 'dance')) return toast('Add a Dance area first (left, "Add to the skin")');
  const name = safe(P.name); P.name = name; $('#pName').value = name;
  const dir = (await root()) + '/Skins/' + name;
  try {
    const { files, skinTxt } = build();
    for (const [f, o] of Object.entries(files)) await dp.writeFile(dir + '/' + f, gif(o.c, o));
    await dp.writeFile(dir + '/Skin.txt', Uint8Array.from([...skinTxt].map((c) => c.charCodeAt(0) & 255)));
    await dp.writeFile(dir + '/skinmaker.json', new TextEncoder().encode(JSON.stringify(P)));
    dirty = false;
    toast('Saved Skins/' + name + ' — pick it in the original D-Player (Skins) or in D-Player FX (right-click › Skins)', 6000);
  } catch (e) { console.error(e); toast('Could not save: ' + e.message, 6000); }
}
$('#bSave').onclick = save;
$('#bNew').onclick = () => { if (dirty && !confirm('Start a new skin? Changes not saved are lost.')) return; P = blank('classic'); selId = null; undo.length = 0; syncForm(); redraw(); showProps(); dirty = false; };
$('#bOpen').onclick = async () => {
  const dir = (await root()) + '/Skins';
  let names = [];
  try { names = await dp.listDir(dir); } catch (e) { /* none */ }
  const mine = [];
  for (const n of names) { try { const f = await dp.listDir(dir + '/' + n); if (f.includes('skinmaker.json')) mine.push(n); } catch (e) { /* a file */ } }
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="box"><h3>Open a skin made here</h3><div class="list">${mine.length ? mine.map((n) => `<button data-n="${encodeURIComponent(n)}">${n.replace(/</g, '&lt;')}</button>`).join('') : '<p class="note">No skins made with the Skin Maker yet.</p>'}</div><div class="row" style="justify-content:flex-end;margin-top:10px"><button data-x>Cancel</button></div></div>`;
  document.body.appendChild(m);
  m.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b && e.target !== m) return; m.remove();
    if (b && b.dataset.n) {
      if (dirty && !confirm('Open another skin? Changes not saved are lost.')) return;
      P = JSON.parse(new TextDecoder().decode(await dp.readFile(dir + '/' + decodeURIComponent(b.dataset.n) + '/skinmaker.json')));
      selId = null; undo.length = 0; syncForm(); redraw(); showProps(); dirty = false; toast('Opened ' + P.name);
    }
  };
};

// ------------------------------------------------------------ test with the real skin engine (in memory, nothing saved)
$('#bTest').onclick = async () => {
  if (!P.items.some((i) => i.k === 'dance')) return toast('Add a Dance area first');
  const { files, skinTxt } = build();
  const urls = {};
  for (const [f, o] of Object.entries(files)) urls[f] = URL.createObjectURL(new Blob([gif(o.c, o)], { type: 'image/gif' }));
  const names = [...Object.keys(files), 'Skin.txt'];
  const fake = { listDir: async () => names };
  const host = document.createElement('div'); host.id = 'testDance';
  host.style.background = 'linear-gradient(160deg,#6aa0ff,#c26cff)'; host.innerHTML = '<div style="display:grid;place-items:center;height:100%;color:#fff;font:bold 16px system-ui;text-shadow:0 2px 6px #0008">Dancers appear here</div>';
  document.body.appendChild(host);
  const on = {}; let vol = 0.8, speed = 0.5, t0 = performance.now();
  const veil = document.createElement('div'); veil.style.cssText = 'position:fixed;inset:0;background:#0b0d16;z-index:40';
  const bar = document.createElement('div'); bar.style.cssText = 'position:fixed;right:16px;top:12px;z-index:200;display:flex;gap:8px;align-items:center;color:#aab';
  bar.innerHTML = '<span id="testMsg">Testing — click the buttons</span><button id="testClose" class="primary">Close test</button>';
  document.body.append(veil, bar);
  try {
    await applySkin({
      dp: fake, root: '', name: 'test', toURL: (p) => urls[p.split('/').pop()], readText: async () => skinTxt, canvasHost: host,
      act: (fn) => { const b = BUTTONS.find((x) => x.fn.toLowerCase() === fn); if (b && b.toggle) on[fn] = !on[fn]; $('#testMsg').textContent = 'Clicked: ' + (b ? b.name : fn) + (b && b.toggle ? (on[fn] ? ' (on)' : ' (off)') : ''); },
      isOn: (fn) => !!on[fn],
      ctl: { get: (k) => (k === 'volume' ? vol : k === 'speed' ? speed : ((performance.now() - t0) / 1000 % 60) / 60), set: (k, v) => { if (k === 'volume') vol = v; if (k === 'speed') speed = v; $('#testMsg').textContent = k + ': ' + Math.round(v * 100) + '%'; },
        time: () => ({ cur: (performance.now() - t0) / 1000, dur: 60 }),
        renderSelector: (el) => { el.innerHTML = ''; el.style.display = 'flex'; el.style.gap = '6px'; el.style.alignItems = 'center'; for (let i = 0; i < 6; i++) { const d = document.createElement('div'); d.style.cssText = `width:${el.clientHeight - 8}px;height:${el.clientHeight - 8}px;background:hsl(${i * 55},60%,60%);border-radius:4px`; el.appendChild(d); } } },
    });
  } catch (e) { console.error(e); toast('The skin engine could not show it: ' + e.message, 6000); }
  $('#testClose').onclick = () => { document.querySelectorAll('#skin').forEach((x) => x.remove()); host.remove(); veil.remove(); bar.remove(); Object.values(urls).forEach(URL.revokeObjectURL); };
};

window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

// ------------------------------------------------------------ go
P = blank('classic');
syncForm();
zoom = Math.min(1.6, Math.max(0.5, Math.min(($('#main').clientWidth - 80) / P.w, ($('#main').clientHeight - 80) / P.h)));
$('#zoom').value = Math.round(zoom * 100); $('#zoomV').textContent = Math.round(zoom * 100) + '%';
redraw();
window.__sm = { get P() { return P; }, set P(v) { P = v; }, build, gif, save, redraw, select: (id) => { selId = id; showProps(); redraw(); } };
