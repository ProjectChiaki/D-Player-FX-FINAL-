// Native D-Player skins (Skins/<name>/Skin.txt + base.gif + base_mask.gif + button strips).
// The mask picture paints every control in its own colour; Skin.txt says which colour is which button.
// Button pictures are vertical strips: normal / mouse-over / pressed (toggles: off / over / on).

function parseSkinTxt(text) {
  // tiny tag parser: <Tag a="b" ...> ... </Tag>  and  <Tag ... />
  const root = { tag: 'root', attrs: {}, kids: [] };
  const stack = [root];
  const re = /<\s*(\/?)\s*([A-Za-z_]+)([^>]*?)(\/?)\s*>/g;
  let m;
  while ((m = re.exec(text))) {
    const [, close, tag, body, self] = m;
    if (close) {
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag.toLowerCase() === tag.toLowerCase()) { stack.length = i; break; }
      continue;
    }
    const attrs = {};
    body.replace(/([A-Za-z_]+)\s*=\s*"([^"]*)"/g, (_, k, v) => { attrs[k.toLowerCase()] = v; return ''; });
    const node = { tag: tag.toLowerCase(), attrs, kids: [] };
    stack[stack.length - 1].kids.push(node);
    if (!self) stack.push(node);
  }
  return root;
}

const loadImg = (url) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
function pixels(img) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}
const rgb = (s) => (s || '').trim().split(/\s+/).map(Number);
function boxOf(mask, col) {
  const [r, g, b] = col;
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  const d = mask.data, W = mask.width;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - r) < 3 && Math.abs(d[i + 1] - g) < 3 && Math.abs(d[i + 2] - b) < 3) {
      const p = i / 4, x = p % W, y = (p / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
// alpha picture (data URL) of the pixels that have one mask colour inside a box
function regionMask(mask, col, box) {
  const c = document.createElement('canvas');
  c.width = box.w; c.height = box.h;
  const g = c.getContext('2d');
  const out = g.createImageData(box.w, box.h);
  const [r, gg, b] = col;
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const i = ((box.y + y) * mask.width + box.x + x) * 4, o = (y * box.w + x) * 4;
    const hit = Math.abs(mask.data[i] - r) < 3 && Math.abs(mask.data[i + 1] - gg) < 3 && Math.abs(mask.data[i + 2] - b) < 3;
    out.data[o + 3] = hit ? 255 : 0;
  }
  g.putImageData(out, 0, 0);
  return c.toDataURL();
}

export async function listSkins(dp, root) {
  const dir = root + '/Skins';
  let names = [];
  try { names = await dp.listDir(dir); } catch (e) { return []; }
  const out = [];
  for (const n of names) {
    if (/\.[a-z0-9]{2,4}$/i.test(n)) continue;
    try { const f = await dp.listDir(dir + '/' + n); if (f.some((x) => x.toLowerCase() === 'skin.txt')) out.push(n); } catch (e) {}
  }
  return out;
}

// Build the skinned player. `act(fn, el, attrs)` performs a button's function; `isOn(fn)` gives toggle state.
// a picture with one colour made see-through (dials, dots: "dotcolorkey" / "selfmask")
async function keyed(url, key = [0, 0, 0], tol = 8) {
  const img = await loadImg(url);
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) if (Math.abs(d.data[i] - key[0]) < tol && Math.abs(d.data[i + 1] - key[1]) < tol && Math.abs(d.data[i + 2] - key[2]) < tol) d.data[i + 3] = 0;
  g.putImageData(d, 0, 0);
  return c;
}

// ctl: { get(kind) -> 0..1, set(kind, 0..1), time() -> { cur, dur } (seconds), renderSelector(el) }
//   kinds: 'speed' (0..1 with 0.5 = normal), 'volume', 'seek'
export async function applySkin({ dp, root, name, toURL, readText, act, isOn, canvasHost, ctl = null }) {
  const dir = root + '/Skins/' + name;
  const files = await dp.listDir(dir);
  const find = (n) => { const h = n && files.find((f) => f.toLowerCase() === n.toLowerCase()); return h ? dir + '/' + h : null; };
  const tree = parseSkinTxt(await readText(find('Skin.txt')));
  const skinNode = tree.kids.find((k) => k.tag === 'skin') || tree;
  const win = skinNode.kids.find((k) => k.tag === 'window');
  if (!win) throw new Error('This skin has no main window');
  const baseName = win.attrs.name;
  const base = await loadImg(toURL(find(baseName)));
  const maskFile = find(baseName.replace(/\.[^.]+$/, '_mask$&')) || find(baseName.replace(/\.[^.]+$/, '_mask.gif'));
  const mask = maskFile ? pixels(await loadImg(toURL(maskFile))) : null;

  const W = base.width, H = base.height;
  // window shape: black in the mask = see-through
  const bp = pixels(base);
  if (mask) for (let i = 0; i < bp.data.length; i += 4) {
    if (mask.data[i] < 4 && mask.data[i + 1] < 4 && mask.data[i + 2] < 4) bp.data[i + 3] = 0;
  }
  const bc = document.createElement('canvas'); bc.width = W; bc.height = H;
  bc.getContext('2d').putImageData(bp, 0, 0);

  const host = document.createElement('div');
  host.id = 'skin';
  host.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;background:url(${bc.toDataURL()}) no-repeat;-webkit-app-region:drag;z-index:50;`;
  document.body.appendChild(host);

  // the dance window
  const dw = win.kids.find((k) => k.tag === 'dancewindow');
  if (dw && mask) {
    const col = rgb(dw.attrs.maskcolor);
    const b = boxOf(mask, col);
    if (b) {
      canvasHost.style.cssText = `position:fixed;left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;z-index:51;` +
        `-webkit-mask-image:url(${regionMask(mask, col, b)});-webkit-mask-size:100% 100%;-webkit-app-region:no-drag;`;
    }
  }

  const buttons = [];
  for (const k of win.kids) {
    if (!['button', 'urlbutton', 'windowbutton'].includes(k.tag) || !k.attrs.maskcolor || !mask) continue;
    const b = boxOf(mask, rgb(k.attrs.maskcolor));
    const imgFile = find(k.attrs.name);
    if (!b || !imgFile) continue;
    const img = await loadImg(toURL(imgFile));
    const states = Math.max(1, Math.round(img.height / b.h));
    const fh = img.height / states;
    const el = document.createElement('div');
    el.className = 'skinbtn';
    el.title = k.attrs.tooltip || '';
    const fn = (k.attrs.function || (k.tag === 'urlbutton' ? 'url' : k.tag === 'windowbutton' ? 'window' : '')).toLowerCase();
    el.style.cssText = `position:absolute;left:${b.x}px;top:${b.y}px;width:${img.width}px;height:${fh}px;` +
      `background:url(${toURL(imgFile)}) no-repeat;-webkit-app-region:no-drag;cursor:pointer;` +
      `-webkit-mask-image:url(${regionMask(mask, rgb(k.attrs.maskcolor), { x: b.x, y: b.y, w: img.width, h: Math.round(fh) })});`;
    let hover = false, down = false;
    const toggle = (k.attrs.type || '').toLowerCase() === 'toggle';
    const paint = () => {
      let s = 0;
      if (down) s = Math.min(2, states - 1);
      else if (hover) s = Math.min(1, states - 1);
      if (toggle && isOn(fn) && !hover && !down) s = states - 1;
      el.style.backgroundPosition = `0 ${-s * fh}px`;
    };
    el.onmouseenter = () => { hover = true; paint(); };
    el.onmouseleave = () => { hover = false; down = false; paint(); };
    el.onmousedown = () => { down = true; paint(); };
    el.onmouseup = () => { down = false; paint(); };
    el.onclick = () => { act(fn, k.attrs); setTimeout(() => buttons.forEach((p) => p()), 50); };
    paint();
    buttons.push(paint);
    host.appendChild(el);
  }
  // ---- dials (speed / volume knobs): drag round, wheel, double-click = back to the snap point
  // angles are measured clockwise from straight down: 30 = minimum (7 o'clock) ... 330 = maximum (5 o'clock)
  const live = [];
  for (const k of win.kids) {
    if (!ctl || !mask || !/^(speeddial|volumedial)$/.test(k.tag) || !k.attrs.maskcolor) continue;
    const kind = k.tag === 'speeddial' ? 'speed' : 'volume';
    const b = boxOf(mask, rgb(k.attrs.maskcolor));
    const dialFile = find(k.attrs.name), dotFile = find(k.attrs.dot);
    if (!b || !dialFile) continue;
    const key = rgb(k.attrs.dotcolorkey || '0 0 0');
    const dial = /on|1|true/i.test(k.attrs.selfmask || '') ? await keyed(toURL(dialFile), [0, 0, 0]) : await keyed(toURL(dialFile), [-99, -99, -99]);
    const states = Math.max(1, Math.round(dial.height / dial.width));
    const fh = dial.height / states;
    const dot = dotFile ? await keyed(toURL(dotFile), key) : null;
    const dotStates = dot ? Math.max(1, Math.round(dot.height / dot.width)) : 1;
    const el = document.createElement('canvas');
    el.width = dial.width; el.height = fh;
    el.className = 'skindial';
    el.title = kind === 'speed' ? 'Speed (drag round, double-click = normal)' : 'Volume (drag round, double-click = full)';
    el.style.cssText = `position:absolute;left:${b.x + (b.w - dial.width) / 2}px;top:${b.y + (b.h - fh) / 2}px;width:${dial.width}px;height:${fh}px;-webkit-app-region:no-drag;cursor:grab;touch-action:none;`;
    const g = el.getContext('2d');
    const snapAt = +k.attrs.snapangles || (kind === 'speed' ? 180 : 330), snapRange = +k.attrs.snaprange || 10;
    const place = +k.attrs.dotplace || 0.6;
    const toAng = (v) => 30 + Math.max(0, Math.min(1, v)) * 300;
    const toVal = (a) => (Math.max(30, Math.min(330, a)) - 30) / 300;
    let st = 0;
    const paint = () => {
      g.clearRect(0, 0, el.width, el.height);
      g.drawImage(dial, 0, st * fh, dial.width, fh, 0, 0, dial.width, fh);
      if (dot) {
        const a = (toAng(ctl.get(kind)) * Math.PI) / 180, R = (Math.min(el.width, fh) / 2) * place;
        const dw2 = dot.width, dh = dot.height / dotStates;
        const cx = el.width / 2 - Math.sin(a) * R, cy = fh / 2 + Math.cos(a) * R;
        g.drawImage(dot, 0, Math.min(st, dotStates - 1) * dh, dw2, dh, cx - dw2 / 2, cy - dh / 2, dw2, dh);
      }
    };
    const angleAt = (e) => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
      let a = (Math.atan2(-x, y) * 180) / Math.PI;          // 0 = down, clockwise positive
      if (a < 0) a += 360;
      if (Math.abs(a - snapAt) < snapRange) a = snapAt;
      return a;
    };
    let drag = false;
    el.onpointerenter = () => { if (!drag) { st = 1; paint(); } };
    el.onpointerleave = () => { if (!drag) { st = 0; paint(); } };
    el.onpointerdown = (e) => { drag = true; st = Math.min(2, states - 1); try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ } ctl.set(kind, toVal(angleAt(e))); paint(); e.preventDefault(); };
    el.onpointermove = (e) => { if (drag) { ctl.set(kind, toVal(angleAt(e))); paint(); } };
    el.onpointerup = () => { drag = false; st = 1; paint(); };
    el.ondblclick = () => { ctl.set(kind, toVal(snapAt)); paint(); };
    el.onwheel = (e) => { e.preventDefault(); ctl.set(kind, Math.max(0, Math.min(1, ctl.get(kind) - Math.sign(e.deltaY) * 0.04))); paint(); };
    paint();
    live.push(paint);
    host.appendChild(el);
  }
  // ---- sliders: barScrollbar = position in the song, SpeedScrollbar / VolumeScrollbar
  for (const k of win.kids) {
    if (!ctl || !mask || !/^(barscrollbar|speedscrollbar|volumescrollbar)$/.test(k.tag) || !k.attrs.maskcolor) continue;
    const kind = k.tag === 'barscrollbar' ? 'seek' : k.tag === 'speedscrollbar' ? 'speed' : 'volume';
    const b = boxOf(mask, rgb(k.attrs.maskcolor));
    const thumbFile = find(k.attrs.thumbbitmap), bgFile = find(k.attrs.bgbitmap);
    if (!b || !thumbFile) continue;
    const thumb = await loadImg(toURL(thumbFile));
    const vertical = b.h > b.w * 1.5;
    const el = document.createElement('div');
    el.className = 'skinslider';
    el.title = kind === 'seek' ? 'Position' : kind === 'speed' ? 'Speed' : 'Volume';
    el.style.cssText = `position:absolute;left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;-webkit-app-region:no-drag;cursor:pointer;touch-action:none;` +
      (bgFile ? `background:url(${toURL(bgFile)}) no-repeat;` : '');
    const tStates = Math.max(1, Math.round(vertical ? thumb.width / b.w : thumb.height / Math.max(1, Math.min(b.h, thumb.height))));
    const th = document.createElement('div');
    const tw = vertical ? thumb.width / tStates : thumb.width, tH = vertical ? thumb.height : thumb.height / tStates;
    th.style.cssText = `position:absolute;width:${tw}px;height:${tH}px;background:url(${toURL(thumbFile)}) no-repeat;pointer-events:none;`;
    el.appendChild(th);
    const paint = () => {
      const v = Math.max(0, Math.min(1, ctl.get(kind)));
      if (vertical) { th.style.left = (b.w - tw) / 2 + 'px'; th.style.top = (1 - v) * (b.h - tH) + 'px'; }
      else { th.style.top = (b.h - tH) / 2 + 'px'; th.style.left = v * (b.w - tw) + 'px'; }
    };
    const at = (e) => { const r = el.getBoundingClientRect(); return vertical ? 1 - (e.clientY - r.top - tH / 2) / (r.height - tH) : (e.clientX - r.left - tw / 2) / (r.width - tw); };
    let drag = false;
    el.onpointerdown = (e) => { drag = true; try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ } ctl.set(kind, Math.max(0, Math.min(1, at(e)))); paint(); e.preventDefault(); };
    el.onpointermove = (e) => { if (drag) { ctl.set(kind, Math.max(0, Math.min(1, at(e)))); paint(); } };
    el.onpointerup = () => { drag = false; };
    paint();
    live.push(paint);
    host.appendChild(el);
  }
  // ---- time panel: mm:ss drawn with the skin's digit strip (0-9 then ':')
  for (const k of win.kids) {
    if (!ctl || !mask || k.tag !== 'timepanel' || !k.attrs.maskcolor) continue;
    const b = boxOf(mask, rgb(k.attrs.maskcolor));
    const numFile = find(k.attrs.numberbitmap);
    if (!b || !numFile) continue;
    // the digit strip: 0-9, (blank), -, :  on pure white, which is see-through
    const digits = await keyed(toURL(numFile), [255, 255, 255], 1);
    const n = Math.max(11, Math.min(13, Math.round(digits.width / (digits.height * 0.6)) || 13));
    const gw = digits.width / n, colon = n - 1;
    const el = document.createElement('canvas');
    el.width = b.w; el.height = b.h;
    el.style.cssText = `position:absolute;left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;pointer-events:none;`;
    const g = el.getContext('2d');
    let last = '';
    const paint = () => {
      const t = ctl.time();
      const s = Math.max(0, Math.floor(t.cur || 0));
      const txt = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      if (txt === last) return;
      last = txt;
      g.clearRect(0, 0, el.width, el.height);
      const scale = Math.min(1, b.h / digits.height), w = gw * scale, x0 = (b.w - w * txt.length) / 2;
      [...txt].forEach((ch, i) => { const idx = ch === ':' ? colon : +ch; g.drawImage(digits, idx * gw, 0, gw, digits.height, x0 + i * w, (b.h - digits.height * scale) / 2, w, digits.height * scale); });
    };
    paint();
    live.push(paint);
    host.appendChild(el);
  }
  // ---- selector: the skin's strip of character / stage pictures (filled in by D-Player FX)
  for (const k of win.kids) {
    if (!ctl || !mask || k.tag !== 'selector' || !k.attrs.maskcolor || !ctl.renderSelector) continue;
    const b = boxOf(mask, rgb(k.attrs.maskcolor));
    if (!b) continue;
    const el = document.createElement('div');
    el.className = 'skinselector';
    el.style.cssText = `position:absolute;left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;-webkit-app-region:no-drag;`;
    host.appendChild(el);
    ctl.renderSelector(el, { frame: k.attrs.framebitmap ? find(k.attrs.framebitmap) : null });
  }
  if (live.length) setInterval(() => live.forEach((p) => p()), 250);

  const bg = dw && dw.attrs.bgcolor ? rgb(dw.attrs.bgcolor) : null;   // "Color from Skin Description"
  return { width: W, height: H, bg: bg && bg.length === 3 && bg.every((v) => v >= 0) ? bg : null, refresh: () => { buttons.forEach((p) => p()); live.forEach((p) => p()); },
    hasSelector: win.kids.some((k) => k.tag === 'selector') };
}
