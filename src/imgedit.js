// D-Player FX picture editor: a small Photopea-style paint program for model / stage textures.
// Layers with blend modes, selections, brush / eraser / clone / bucket / gradient / shapes / text, adjustments,
// undo history and a UV layout guide. The flattened picture is handed back live while editing.

const BLENDS = [
  ['source-over', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'],
  ['darken', 'Darken'], ['lighten', 'Lighten'], ['color-dodge', 'Color Dodge'], ['color-burn', 'Color Burn'],
  ['hard-light', 'Hard Light'], ['soft-light', 'Soft Light'], ['difference', 'Difference'], ['exclusion', 'Exclusion'],
  ['hue', 'Hue'], ['saturation', 'Saturation'], ['color', 'Color'], ['luminosity', 'Luminosity'],
];
const SVG = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const TOOLS = [
  ['move', 'V', 'Move', SVG('<path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/>')],
  ['marquee', 'M', 'Rectangle select', SVG('<rect x="4" y="5" width="16" height="14" stroke-dasharray="3 2"/>')],
  ['ellipse', 'M', 'Ellipse select', SVG('<ellipse cx="12" cy="12" rx="9" ry="7" stroke-dasharray="3 2"/>')],
  ['wand', 'W', 'Magic wand', SVG('<path d="M4 20L15 9M14 4v3M18 6l-2 2M20 10h-3M11 6l1.5 1.5"/>')],
  ['brush', 'B', 'Brush', SVG('<path d="M18 3l3 3-9 9-3-3zM9 12l-3 1c-2 1-2 4-3 7 3-1 6-1 7-3l1-3"/>')],
  ['pencil', 'N', 'Pencil (hard pixels)', SVG('<path d="M4 20l1-5L16 4l4 4L9 19zM14 6l4 4"/>')],
  ['eraser', 'E', 'Eraser', SVG('<path d="M8 20h12M5 15l9-9 5 5-8 9H8z"/>')],
  ['clone', 'S', 'Clone stamp (Alt+click to pick the source)', SVG('<path d="M9 3h6v5l3 3v3H6v-3l3-3zM5 17h14v4H5z"/>')],
  ['bucket', 'G', 'Paint bucket', SVG('<path d="M5 11l7-7 7 7-7 7zM19 15c1 2 2 3 1 4s-2 0-2-1 1-3 1-3z"/>')],
  ['gradient', 'G', 'Gradient', SVG('<rect x="3" y="5" width="18" height="14"/><path d="M7 5v14M11 5v14" stroke-opacity=".6"/><path d="M15 5v14" stroke-opacity=".3"/>')],
  ['rect', 'U', 'Rectangle', SVG('<rect x="4" y="6" width="16" height="12" fill="currentColor" fill-opacity=".35"/>')],
  ['oval', 'U', 'Ellipse', SVG('<ellipse cx="12" cy="12" rx="8" ry="6" fill="currentColor" fill-opacity=".35"/>')],
  ['text', 'T', 'Text', SVG('<path d="M5 5h14M12 5v14M9 19h6"/>')],
  ['picker', 'I', 'Eyedropper', SVG('<path d="M14 4l6 6-2 2-6-6zM12 8l-8 8v4h4l8-8"/>')],
  ['hand', 'H', 'Hand (or hold Space)', SVG('<path d="M8 13V5a1.5 1.5 0 013 0v6M11 11V4a1.5 1.5 0 013 0v7M14 11V5a1.5 1.5 0 013 0v8c0 4-2 7-6 7-3 0-4-1-6-4l-2-3a1.5 1.5 0 012-2l2 2"/>')],
  ['zoom', 'Z', 'Zoom (Alt = out)', SVG('<circle cx="10" cy="10" r="6"/><path d="M15 15l5 5M8 10h4M10 8v4"/>')],
];

let styled = false;
function addStyle() {
  if (styled) return; styled = true;
  const s = document.createElement('style');
  s.textContent = `
#pe { position: fixed; inset: 0; z-index: 9000; background: #2b2b2b; color: #ddd; display: grid; font: 12px/1.3 "Segoe UI", system-ui, sans-serif;
  grid-template-rows: 26px 34px 1fr 22px; grid-template-columns: 40px 1fr 250px; grid-template-areas: "menu menu menu" "opts opts opts" "tools work side" "stat stat side"; user-select: none; }
#pe button { font: inherit; color: inherit; }
#pe .pe-menu { grid-area: menu; display: flex; align-items: stretch; background: #1f1f1f; border-bottom: 1px solid #111; }
#pe .pe-menu > div { position: relative; }
#pe .pe-menu > div > b { display: block; padding: 5px 10px; font-weight: 400; cursor: default; }
#pe .pe-menu > div:hover > b, #pe .pe-menu > div.open > b { background: #3a3a3a; }
#pe .pe-drop { display: none; position: absolute; top: 100%; left: 0; min-width: 230px; background: #2f2f2f; border: 1px solid #111; box-shadow: 0 6px 18px #0008; padding: 4px 0; z-index: 3; }
#pe .pe-menu > div.open .pe-drop { display: block; }
#pe .pe-drop a { display: flex; justify-content: space-between; gap: 18px; padding: 5px 14px; color: #ddd; text-decoration: none; cursor: default; }
#pe .pe-drop a:hover { background: #1b6ac9; color: #fff; }
#pe .pe-drop a.dis { color: #777; pointer-events: none; }
#pe .pe-drop a i { font-style: normal; color: #999; }
#pe .pe-drop hr { border: 0; border-top: 1px solid #444; margin: 4px 0; }
#pe .pe-title { margin-left: auto; padding: 5px 12px; color: #9aa; }
#pe .pe-opts { grid-area: opts; display: flex; align-items: center; gap: 14px; padding: 0 10px; background: #333; border-bottom: 1px solid #1a1a1a; white-space: nowrap; overflow: hidden; }
#pe .pe-opts label { display: flex; align-items: center; gap: 6px; }
#pe .pe-opts input[type=range] { width: 110px; }
#pe .pe-opts input[type=number] { width: 52px; background: #222; color: #ddd; border: 1px solid #555; border-radius: 3px; padding: 2px 4px; }
#pe select, #pe input[type=text], #pe textarea { background: #222; color: #ddd; border: 1px solid #555; border-radius: 3px; padding: 2px 4px; font: inherit; }
#pe .pe-opts .tname { font-weight: 600; color: #fff; min-width: 90px; }
#pe .pe-tools { grid-area: tools; background: #333; border-right: 1px solid #1a1a1a; display: flex; flex-direction: column; align-items: center; padding: 4px 0; gap: 1px; overflow: auto; }
#pe .pe-tools button { width: 32px; height: 30px; border: 0; background: transparent; border-radius: 3px; display: grid; place-items: center; color: #ccc; }
#pe .pe-tools button:hover { background: #444; }
#pe .pe-tools button.on { background: #1b6ac9; color: #fff; }
#pe .pe-sw { position: relative; width: 34px; height: 34px; margin-top: 8px; }
#pe .pe-sw span { position: absolute; width: 20px; height: 20px; border: 1px solid #000; outline: 1px solid #888; }
#pe .pe-sw .fg { left: 2px; top: 2px; z-index: 1; } #pe .pe-sw .bg { right: 2px; bottom: 2px; }
#pe .pe-sw b { position: absolute; right: 0; top: -2px; font-size: 11px; cursor: pointer; color: #aaa; font-weight: 400; }
#pe .pe-work { grid-area: work; position: relative; overflow: hidden; background: #1e1e1e; }
#pe .pe-work canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
#pe .pe-stat { grid-area: stat; background: #262626; border-top: 1px solid #111; display: flex; gap: 18px; align-items: center; padding: 0 10px; color: #aaa; }
#pe .pe-side { grid-area: side; background: #2f2f2f; border-left: 1px solid #1a1a1a; display: flex; flex-direction: column; min-height: 0; }
#pe .pe-pane { display: flex; flex-direction: column; min-height: 0; border-bottom: 1px solid #1a1a1a; }
#pe .pe-pane > b { background: #262626; padding: 5px 8px; font-weight: 600; color: #bbb; }
#pe .pe-hist { flex: 0 0 150px; } #pe .pe-layers { flex: 1; }
#pe .pe-list { overflow: auto; flex: 1; }
#pe .pe-hist .pe-list div { padding: 3px 10px; cursor: default; } #pe .pe-hist .pe-list div.on { background: #3d4a5c; } #pe .pe-hist .pe-list div.fut { color: #777; }
#pe .pe-lrow { display: flex; align-items: center; gap: 6px; padding: 3px 6px; border-bottom: 1px solid #262626; cursor: default; }
#pe .pe-lrow.on { background: #3d4a5c; }
#pe .pe-lrow canvas { width: 36px; height: 36px; background: repeating-conic-gradient(#888 0 25%, #bbb 0 50%) 0 0 / 8px 8px; border: 1px solid #111; flex: none; }
#pe .pe-lrow .eye { width: 20px; text-align: center; cursor: pointer; color: #ccc; } #pe .pe-lrow .eye.off { color: #555; }
#pe .pe-lrow span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#pe .pe-lprops { display: flex; gap: 6px; padding: 5px 6px; align-items: center; background: #2a2a2a; }
#pe .pe-lprops select { flex: 1; min-width: 0; } #pe .pe-lprops input { width: 70px; }
#pe .pe-lbtns { display: flex; justify-content: flex-end; gap: 2px; padding: 4px; background: #262626; }
#pe .pe-lbtns button, #pe .pe-btns button { background: #3c3c3c; border: 1px solid #222; border-radius: 3px; padding: 3px 7px; cursor: pointer; }
#pe .pe-lbtns button:hover, #pe .pe-btns button:hover { background: #4a4a4a; }
#pe .pe-btns { display: flex; gap: 6px; padding: 8px; background: #262626; }
#pe .pe-btns button { flex: 1; padding: 6px; }
#pe .pe-btns button.pri { background: #1b6ac9; border-color: #0d4a96; color: #fff; }
#pe .pe-dlg { position: absolute; z-index: 5; left: 50%; top: 70px; transform: translateX(-50%); background: #333; border: 1px solid #111; box-shadow: 0 10px 30px #000a; min-width: 300px; }
#pe .pe-dlg > b { display: block; background: #262626; padding: 6px 10px; }
#pe .pe-dlg .bd { padding: 10px 12px; display: grid; gap: 8px; }
#pe .pe-dlg label { display: grid; grid-template-columns: 90px 1fr 44px; align-items: center; gap: 8px; }
#pe .pe-dlg label.wide { grid-template-columns: 90px 1fr; }
#pe .pe-dlg .ft { display: flex; justify-content: flex-end; gap: 6px; padding: 8px 10px; background: #2a2a2a; }
#pe .pe-dlg .ft button { background: #3c3c3c; border: 1px solid #222; border-radius: 3px; padding: 4px 14px; cursor: pointer; }
#pe .pe-dlg .ft button.pri { background: #1b6ac9; color: #fff; }
`;
  document.head.appendChild(s);
}

const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const cloneC = (c) => { const d = mk(c.width, c.height); d.getContext('2d').drawImage(c, 0, 0); return d; };
const hexRGB = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgbHex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

// opts: { image: canvas, name, uv: [Float32Array of triangle uv triples] | null, onLive(canvas), onApply(canvas, doc),
//         onCancel(), doc (layers kept from an earlier session), readPicture(file) -> canvas }
export function openImageEditor(opts) {
  addStyle();
  let W = opts.image.width, H = opts.image.height;
  const doc = opts.doc && opts.doc.layers && opts.doc.layers.length ? opts.doc : {
    w: W, h: H, active: 0,
    layers: [{ name: 'Background', c: cloneC(opts.image), visible: true, opacity: 1, blend: 'source-over' }],
  };
  doc.sel = null;
  if (doc.w !== W || doc.h !== H) { W = doc.w; H = doc.h; }      // kept layers may be bigger (upscaled earlier)
  const st = {
    tool: 'brush', fg: '#ff4fa0', bg: '#ffffff',
    size: 24, hard: 0.8, opac: 1, tol: 32, contig: true, allLayers: false, gradMode: 'fgbg', shapeFill: true, shapeLine: 4,
    font: 'Arial', fsize: 48, bold: true, cloneSrc: null, cloneOff: null, aligned: true, uv: !!(opts.uv && opts.uv.length), zoom: 1, px: 0, py: 0,
  };
  const hist = []; let hpos = -1;
  const root = document.createElement('div'); root.id = 'pe';
  root.innerHTML = `
  <div class="pe-menu"></div>
  <div class="pe-opts"></div>
  <div class="pe-tools"></div>
  <div class="pe-work"><canvas></canvas></div>
  <div class="pe-stat"><span class="z"></span><span class="sz">${W} × ${H} px</span><span class="pos"></span><span class="hint"></span></div>
  <div class="pe-side">
    <div class="pe-pane pe-hist"><b>History</b><div class="pe-list"></div></div>
    <div class="pe-pane pe-layers"><b>Layers</b>
      <div class="pe-lprops"><select class="blend">${BLENDS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
        <span>Opacity</span><input type="number" class="lop" min="0" max="100" step="1"></div>
      <div class="pe-list"></div>
      <div class="pe-lbtns"><button data-l="new" title="New layer (Ctrl+Shift+N)">＋</button><button data-l="file" title="Picture from file as a new layer">🖼</button><button data-l="dup" title="Duplicate (Ctrl+J)">⧉</button><button data-l="up" title="Move up">▲</button><button data-l="down" title="Move down">▼</button><button data-l="merge" title="Merge down (Ctrl+E)">⤓</button><button data-l="del" title="Delete layer">🗑</button></div>
    </div>
    <div class="pe-btns"><button class="cancel">Cancel</button><button class="pri done">Done</button></div>
  </div>
  <input type="file" class="pe-file" accept="image/*,.tga,.bmp" hidden><input type="color" class="pe-col" hidden>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const view = $('.pe-work canvas'), vg = view.getContext('2d');
  const work = $('.pe-work');
  const comp = mk(W, H), cg = comp.getContext('2d');           // flattened picture
  let preview = null;                                          // { layer index, canvas } shown instead of a layer
  let dirty = true, closed = false;

  // ------------------------------------------------------------------ menus
  const MENUS = [
    ['File', [['Open picture as layer…', 'Ctrl+O', () => $('.pe-file').click()], ['Export PNG…', 'Ctrl+Shift+S', exportPNG], null,
      ['Apply to model', 'Ctrl+S', () => apply(false)], ['Done', 'Enter', () => apply(true)], ['Cancel', 'Esc', cancel]]],
    ['Edit', [['Undo', 'Ctrl+Z', undo], ['Redo', 'Ctrl+Shift+Z', redo], null,
      ['Copy', 'Ctrl+C', copy], ['Paste as layer', 'Ctrl+V', pasteClip], null,
      ['Fill with foreground', 'Alt+Del', () => fillSel(st.fg)], ['Fill with background', 'Ctrl+Del', () => fillSel(st.bg)], ['Clear', 'Del', clearSel]]],
    ['Image', [['Brightness / Contrast…', '', () => adjust('bc')], ['Hue / Saturation…', 'Ctrl+U', () => adjust('hs')], ['Colorize…', '', () => adjust('tint')],
      ['Levels…', 'Ctrl+L', () => adjust('lv')], null, ['Invert', 'Ctrl+I', () => quick('Invert', 'invert(1)')], ['Desaturate', 'Ctrl+Shift+U', () => quick('Desaturate', 'grayscale(1)')],
      ['Sepia', '', () => quick('Sepia', 'sepia(1)')], null,
      ['Upscale ×2 (AI, sharper)', '', () => resizeDoc(2, true)], ['Upscale ×4 (AI, sharper)', '', () => resizeDoc(4, true)], ['Image size…', 'Ctrl+Alt+I', imageSizeDlg], null,
      ['Flip canvas horizontal', '', () => flipAll(true)], ['Flip canvas vertical', '', () => flipAll(false)], ['Rotate canvas 180°', '', rotAll]]],
    ['Layer', [['New layer', 'Ctrl+Shift+N', () => layerOp('new')], ['Duplicate layer', 'Ctrl+J', () => layerOp('dup')], ['Delete layer', '', () => layerOp('del')], null,
      ['Merge down', 'Ctrl+E', () => layerOp('merge')], ['Flatten image', '', flatten], null, ['Flip layer horizontal', '', () => flipLayer(true)], ['Flip layer vertical', '', () => flipLayer(false)]]],
    ['Select', [['All', 'Ctrl+A', selAll], ['Deselect', 'Ctrl+D', () => setSel(null, 'Deselect')], ['Inverse', 'Ctrl+Shift+I', selInverse], null, ['Layer pixels', '', selLayer]]],
    ['Filter', [['Gaussian blur…', '', () => adjust('blur')], ['Sharpen', '', sharpen], ['Add noise…', '', () => adjust('noise')], ['Posterize…', '', () => adjust('post')], ['Pixelate…', '', () => adjust('pix')]]],
    ['View', [['Zoom in', 'Ctrl++', () => zoomAt(1.25)], ['Zoom out', 'Ctrl+-', () => zoomAt(0.8)], ['Fit on screen', 'Ctrl+0', fit], ['Actual pixels', 'Ctrl+1', () => { st.zoom = 1; center(); }], null,
      [() => (st.uv ? '✓ ' : '') + 'UV layout guide', 'Ctrl+;', () => { st.uv = !st.uv; dirty = true; }]]],
  ];
  const menu = $('.pe-menu');
  for (const [t, items] of MENUS) {
    const m = document.createElement('div');
    m.innerHTML = `<b>${t}</b><div class="pe-drop"></div>`;
    const drop = m.querySelector('.pe-drop');
    const fill = () => {
      drop.innerHTML = '';
      for (const it of items) {
        if (!it) { drop.appendChild(document.createElement('hr')); continue; }
        const a = document.createElement('a');
        if (typeof it[0] === 'function' && !uvPath) a.className = 'dis';
        a.innerHTML = `<span>${typeof it[0] === 'function' ? it[0]() : it[0]}</span><i>${it[1]}</i>`;
        a.onclick = () => { closeMenus(); it[2](); };
        drop.appendChild(a);
      }
    };
    m.querySelector('b').onmousedown = (e) => { e.preventDefault(); const was = m.classList.contains('open'); closeMenus(); if (!was) { fill(); m.classList.add('open'); } };
    m.onmouseenter = () => { if (menu.querySelector('.open') && !m.classList.contains('open')) { closeMenus(); fill(); m.classList.add('open'); } };
    menu.appendChild(m);
  }
  const ttl = document.createElement('span'); ttl.className = 'pe-title'; ttl.textContent = opts.name || 'texture'; menu.appendChild(ttl);
  function closeMenus() { menu.querySelectorAll('.open').forEach((x) => x.classList.remove('open')); }
  root.addEventListener('mousedown', (e) => { if (!e.target.closest('.pe-menu')) closeMenus(); });

  // ------------------------------------------------------------------ tools + options bar
  const tbar = $('.pe-tools');
  for (const [k, key, title, icon] of TOOLS) {
    const b = document.createElement('button'); b.dataset.t = k; b.title = `${title} (${key})`; b.innerHTML = icon;
    b.onclick = () => setTool(k);
    tbar.appendChild(b);
  }
  const sw = document.createElement('div'); sw.className = 'pe-sw';
  sw.innerHTML = '<span class="fg" title="Foreground colour"></span><span class="bg" title="Background colour"></span><b title="Swap (X)">⇄</b>';
  tbar.appendChild(sw);
  const colIn = $('.pe-col'); let colFor = 'fg';
  sw.querySelector('.fg').onclick = () => { colFor = 'fg'; colIn.value = st.fg; colIn.click(); };
  sw.querySelector('.bg').onclick = () => { colFor = 'bg'; colIn.value = st.bg; colIn.click(); };
  sw.querySelector('b').onclick = () => { [st.fg, st.bg] = [st.bg, st.fg]; paintSwatches(); };
  colIn.oninput = () => { st[colFor] = colIn.value; paintSwatches(); };
  function paintSwatches() { sw.querySelector('.fg').style.background = st.fg; sw.querySelector('.bg').style.background = st.bg; const f = $('.pe-opts .ofg'); if (f) f.value = st.fg; }

  const optsBar = $('.pe-opts');
  function setTool(t) {
    st.tool = t;
    tbar.querySelectorAll('button[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    const T = TOOLS.find((x) => x[0] === t);
    const num = (k, label, min, max, step, scale = 1) => `<label>${label} <input type="range" data-o="${k}" min="${min}" max="${max}" step="${step}" value="${st[k] * scale}" data-s="${scale}"><input type="number" data-o="${k}" min="${min}" max="${max}" step="${step}" value="${Math.round(st[k] * scale)}" data-s="${scale}"></label>`;
    const chk = (k, label) => `<label><input type="checkbox" data-c="${k}"${st[k] ? ' checked' : ''}> ${label}</label>`;
    let h = `<span class="tname">${T[2].replace(/ \(.*/, '')}</span>`;
    if (['brush', 'pencil', 'eraser', 'clone'].includes(t)) h += num('size', 'Size', 1, 400, 1) + (t === 'pencil' ? '' : num('hard', 'Hardness', 0, 100, 1, 100)) + num('opac', 'Opacity', 1, 100, 1, 100);
    if (t === 'clone') h += chk('aligned', 'Aligned') + `<span class="hint2">${st.cloneSrc ? 'Source set' : 'Alt+click to set the source'}</span>`;
    if (t === 'bucket' || t === 'wand') h += num('tol', 'Tolerance', 0, 255, 1) + chk('contig', 'Contiguous') + chk('allLayers', 'Sample all layers');
    if (t === 'bucket') h += num('opac', 'Opacity', 1, 100, 1, 100);
    if (t === 'gradient') h += `<label>Type <select data-sel="gradMode"><option value="fgbg">Foreground → Background</option><option value="fgt">Foreground → Transparent</option><option value="radial">Radial FG → BG</option></select></label>` + num('opac', 'Opacity', 1, 100, 1, 100);
    if (t === 'rect' || t === 'oval') h += chk('shapeFill', 'Filled') + num('shapeLine', 'Line', 1, 60, 1) + num('opac', 'Opacity', 1, 100, 1, 100);
    if (t === 'text') h += `<label>Font <select data-sel="font">${['Arial', 'Arial Black', 'Impact', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana', 'Comic Sans MS', 'Segoe UI', 'Malgun Gothic', 'Meiryo'].map((f) => `<option${f === st.font ? ' selected' : ''}>${f}</option>`).join('')}</select></label>` + num('fsize', 'Size', 6, 400, 1) + chk('bold', 'Bold');
    if (['marquee', 'ellipse', 'wand'].includes(t)) h += '<span class="hint2">Shift = add, Alt = subtract</span>';
    if (['brush', 'pencil', 'bucket', 'rect', 'oval', 'text'].includes(t)) h += `<label>Colour <input type="color" class="ofg" value="${st.fg}"></label>`;
    optsBar.innerHTML = h;
    const gs = optsBar.querySelector('[data-sel="gradMode"]'); if (gs) gs.value = st.gradMode;
    optsBar.querySelectorAll('[data-o]').forEach((inp) => inp.oninput = () => {
      const k = inp.dataset.o, v = +inp.value / +inp.dataset.s;
      st[k] = v;
      optsBar.querySelectorAll(`[data-o="${k}"]`).forEach((o) => { if (o !== inp) o.value = Math.round(v * +o.dataset.s); });
    });
    optsBar.querySelectorAll('[data-c]').forEach((inp) => inp.onchange = () => { st[inp.dataset.c] = inp.checked; });
    optsBar.querySelectorAll('[data-sel]').forEach((inp) => inp.onchange = () => { st[inp.dataset.sel] = inp.value; });
    const of = optsBar.querySelector('.ofg'); if (of) of.oninput = () => { st.fg = of.value; paintSwatches(); };
    view.style.cursor = { hand: 'grab', zoom: 'zoom-in', move: 'move', text: 'text', picker: 'crosshair' }[t] || 'crosshair';
    dirty = true;
  }

  // ------------------------------------------------------------------ history
  function snap(label) {
    hist.length = hpos + 1;
    hist.push({ label, active: doc.active, sel: doc.sel ? cloneC(doc.sel) : null, w: W, h: H,
      layers: doc.layers.map((l) => ({ ...l, c: cloneC(l.c) })) });
    if (hist.length > 40) hist.shift();
    hpos = hist.length - 1;
    renderHist();
  }
  function restore(i) {
    const h = hist[i]; if (!h) return;
    hpos = i;
    if (h.w !== W || h.h !== H) setSize(h.w, h.h);
    doc.layers = h.layers.map((l) => ({ ...l, c: cloneC(l.c) }));
    doc.active = Math.min(h.active, doc.layers.length - 1);
    doc.sel = h.sel ? cloneC(h.sel) : null; selEdge = null;
    changed(); renderLayers(); renderHist();
  }
  // every change: record the state AFTER it (the first entry is the opened picture)
  function commit(label) { snap(label); changed(); renderLayers(); }
  function undo() { if (hpos > 0) restore(hpos - 1); }
  function redo() { if (hpos < hist.length - 1) restore(hpos + 1); }
  function renderHist() {
    const box = $('.pe-hist .pe-list'); box.innerHTML = '';
    hist.forEach((h, i) => { const d = document.createElement('div'); d.textContent = h.label; d.className = i === hpos ? 'on' : i > hpos ? 'fut' : ''; d.onclick = () => restore(i); box.appendChild(d); });
    const on = box.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }

  // ------------------------------------------------------------------ layers
  const L = () => doc.layers[doc.active];
  function renderLayers() {
    const box = $('.pe-layers .pe-list'); box.innerHTML = '';
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i];
      const r = document.createElement('div'); r.className = 'pe-lrow' + (i === doc.active ? ' on' : '');
      const th = mk(36, 36); th.getContext('2d').drawImage(l.c, 0, 0, 36, 36);
      r.innerHTML = `<b class="eye${l.visible ? '' : ' off'}" title="Show / hide">👁</b>`;
      r.appendChild(th);
      const sp = document.createElement('span'); sp.textContent = l.name; r.appendChild(sp);
      r.onclick = (e) => { if (e.target.classList.contains('eye')) return; doc.active = i; renderLayers(); };
      r.querySelector('.eye').onclick = () => { l.visible = !l.visible; commit(l.visible ? 'Show layer' : 'Hide layer'); };
      sp.ondblclick = () => {
        const inp = document.createElement('input'); inp.type = 'text'; inp.value = l.name; sp.replaceWith(inp); inp.focus(); inp.select();
        const done = () => { const v = inp.value.trim(); if (v && v !== l.name) { l.name = v; commit('Rename layer'); } else renderLayers(); };
        inp.onblur = done; inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = l.name; inp.blur(); } };
      };
      box.appendChild(r);
    }
    $('.pe-lprops .blend').value = L().blend;
    $('.pe-lprops .lop').value = Math.round(L().opacity * 100);
  }
  $('.pe-lprops .blend').onchange = (e) => { L().blend = e.target.value; commit('Blend mode'); };
  $('.pe-lprops .lop').onchange = (e) => { L().opacity = Math.max(0, Math.min(1, +e.target.value / 100)); commit('Layer opacity'); };
  root.querySelectorAll('.pe-lbtns button').forEach((b) => b.onclick = () => b.dataset.l === 'file' ? $('.pe-file').click() : layerOp(b.dataset.l));
  function addLayer(name, c, at = doc.active + 1) {
    doc.layers.splice(at, 0, { name, c: c || mk(W, H), visible: true, opacity: 1, blend: 'source-over' });
    doc.active = at;
  }
  let nLayer = 1;
  function layerOp(op) {
    const i = doc.active;
    if (op === 'new') { addLayer('Layer ' + nLayer++); commit('New layer'); }
    if (op === 'dup') { const l = L(); addLayer(l.name + ' copy', cloneC(l.c)); Object.assign(L(), { opacity: l.opacity, blend: l.blend }); commit('Duplicate layer'); }
    if (op === 'del') { if (doc.layers.length < 2) return; doc.layers.splice(i, 1); doc.active = Math.max(0, i - 1); commit('Delete layer'); }
    if (op === 'up' && i < doc.layers.length - 1) { [doc.layers[i], doc.layers[i + 1]] = [doc.layers[i + 1], doc.layers[i]]; doc.active++; commit('Move layer'); }
    if (op === 'down' && i > 0) { [doc.layers[i], doc.layers[i - 1]] = [doc.layers[i - 1], doc.layers[i]]; doc.active--; commit('Move layer'); }
    if (op === 'merge' && i > 0) {
      const a = doc.layers[i], b = doc.layers[i - 1];
      if (a.visible) { const g = b.c.getContext('2d'); g.globalAlpha = a.opacity; g.globalCompositeOperation = a.blend; g.drawImage(a.c, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
      doc.layers.splice(i, 1); doc.active = i - 1; commit('Merge down');
    }
  }
  function flatten() { compose(); doc.layers = [{ name: 'Background', c: cloneC(comp), visible: true, opacity: 1, blend: 'source-over' }]; doc.active = 0; commit('Flatten image'); }
  async function layerFromFile(f) {
    try {
      const pic = await opts.readPicture(f);
      const c = mk(W, H); const g = c.getContext('2d');
      // fit inside the canvas, centred
      const s = Math.min(W / pic.width, H / pic.height, 1), w = pic.width * s, h = pic.height * s;
      g.drawImage(pic, (W - w) / 2, (H - h) / 2, w, h);
      addLayer((f.name || 'Picture').replace(/\.[^.]+$/, ''), c); commit('Place picture');
      setTool('move');
    } catch (e) { hint('Could not read that picture'); }
  }
  $('.pe-file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) layerFromFile(f); };

  // ------------------------------------------------------------------ selection (a mask canvas, white = selected)
  let selEdge = null;
  function setSel(c, label) { doc.sel = c; selEdge = null; if (label) commit(label); else dirty = true; }
  function selAll() { const c = mk(W, H); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); setSel(c, 'Select all'); }
  function selInverse() { const c = mk(W, H); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); if (doc.sel) { g.globalCompositeOperation = 'destination-out'; g.drawImage(doc.sel, 0, 0); } setSel(c, 'Inverse selection'); }
  function selLayer() { const c = mk(W, H); const g = c.getContext('2d'); g.drawImage(L().c, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); setSel(c, 'Select layer pixels'); }
  function combineSel(shape, mode) {
    // shape: canvas (white where picked); mode: new / add / sub
    let c;
    if (mode === 'new' || !doc.sel) c = shape;
    else { c = cloneC(doc.sel); const g = c.getContext('2d'); g.globalCompositeOperation = mode === 'add' ? 'source-over' : 'destination-out'; g.drawImage(shape, 0, 0); }
    if (mode === 'sub' && !doc.sel) return;
    setSel(isEmpty(c) ? null : c, mode === 'new' ? 'Select' : mode === 'add' ? 'Add to selection' : 'Subtract from selection');
  }
  function isEmpty(c) { const d = c.getContext('2d').getImageData(0, 0, W, H).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return false; return true; }
  function edgePath() {
    if (selEdge || !doc.sel) return selEdge;
    const d = doc.sel.getContext('2d').getImageData(0, 0, W, H).data;
    const on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] > 127;
    const p = new Path2D();
    for (let y = 0; y <= H; y++) {        // horizontal edges, merged into runs
      let run = -1;
      for (let x = 0; x <= W; x++) {
        const e = x < W && on(x, y) !== on(x, y - 1);
        if (e && run < 0) run = x;
        if (!e && run >= 0) { p.moveTo(run, y); p.lineTo(x, y); run = -1; }
      }
    }
    for (let x = 0; x <= W; x++) {
      let run = -1;
      for (let y = 0; y <= H; y++) {
        const e = y < H && on(x, y) !== on(x - 1, y);
        if (e && run < 0) run = y;
        if (!e && run >= 0) { p.moveTo(x, run); p.lineTo(x, y); run = -1; }
      }
    }
    return (selEdge = p);
  }
  // draw `src` (doc-sized) onto the active layer, only inside the selection
  function masked(src) {
    if (!doc.sel) return src;
    const t = cloneC(src); const g = t.getContext('2d'); g.globalCompositeOperation = 'destination-in'; g.drawImage(doc.sel, 0, 0);
    return t;
  }
  function fillSel(color) {
    const c = mk(W, H); const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, W, H);
    L().c.getContext('2d').drawImage(masked(c), 0, 0); commit('Fill');
  }
  function clearSel() {
    const g = L().c.getContext('2d');
    if (doc.sel) { g.globalCompositeOperation = 'destination-out'; g.drawImage(doc.sel, 0, 0); g.globalCompositeOperation = 'source-over'; }
    else g.clearRect(0, 0, W, H);
    commit('Clear');
  }

  // ------------------------------------------------------------------ composing + view
  function compose() {
    cg.clearRect(0, 0, W, H);
    doc.layers.forEach((l, i) => {
      if (!l.visible) return;
      cg.globalAlpha = l.opacity; cg.globalCompositeOperation = l.blend;
      cg.drawImage(preview && preview.i === i ? preview.c : l.c, 0, 0);
    });
    cg.globalAlpha = 1; cg.globalCompositeOperation = 'source-over';
    return comp;
  }
  let liveT = 0;
  function changed() { dirty = true; const n = performance.now(); if (n - liveT > 90) { liveT = n; opts.onLive && opts.onLive(compose()); } else { clearTimeout(changed.t); changed.t = setTimeout(() => { liveT = performance.now(); opts.onLive && opts.onLive(compose()); }, 100); } }
  const checker = (() => { const c = mk(16, 16), g = c.getContext('2d'); g.fillStyle = '#ccc'; g.fillRect(0, 0, 16, 16); g.fillStyle = '#fff'; g.fillRect(0, 0, 8, 8); g.fillRect(8, 8, 8, 8); return c; })();
  let uvPath = null;
  function buildUV() {
  uvPath = null;
  if (opts.uv && opts.uv.length) {
    uvPath = new Path2D();
    const u = opts.uv;
    for (let i = 0; i + 5 < u.length; i += 6) {
      // keep each triangle in one tile (wrapping textures repeat)
      const ox = Math.floor(Math.min(u[i], u[i + 2], u[i + 4])), oy = Math.floor(Math.min(u[i + 1], u[i + 3], u[i + 5]));
      const P = (k) => [(u[i + k] - ox) * W, (1 - (u[i + k + 1] - oy)) * H];
      const a = P(0), b = P(2), c = P(4);
      uvPath.moveTo(a[0], a[1]); uvPath.lineTo(b[0], b[1]); uvPath.lineTo(c[0], c[1]); uvPath.closePath();
    }
  }
  }
  buildUV();
  // the picture's size changes (upscale / image size): everything sized by it follows
  function setSize(w, h) {
    W = w; H = h; doc.w = w; doc.h = h;
    comp.width = w; comp.height = h;
    doc.sel = null; selEdge = null; preview = null;
    buildUV();
    $('.pe-stat .sz').textContent = `${W} × ${H} px`;
  }
  let resizing = false;
  async function resizeDoc(scale, ai, w2, h2) {
    if (resizing) return;
    const nw = w2 || Math.round(W * scale), nh = h2 || Math.round(H * scale);
    if (nw * nh > 4096 * 4096) { hint('That would be bigger than 4096 × 4096'); return; }
    resizing = true; hint(ai ? 'Upscaling with AI… (the first time takes a little longer)' : 'Resizing…');
    try {
      const out = [];
      for (const l of doc.layers) {
        let c;
        if (ai && opts.upscale && !isEmpty(l.c)) c = await opts.upscale(l.c, scale);
        if (!c || c.width !== nw || c.height !== nh) {
          const t = mk(nw, nh), g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c || l.c, 0, 0, nw, nh); c = t;
        }
        out.push(c);
      }
      setSize(nw, nh);
      doc.layers.forEach((l, i) => { l.c = out[i]; });
      commit(ai ? `Upscale ×${scale} (AI)` : `Image size ${nw} × ${nh}`);
      fit();
      hint(ai ? `Now ${W} × ${H}` : '');
    } catch (e) { hint('Upscaling failed: ' + e.message); }
    resizing = false;
  }
  function imageSizeDlg() {
    const box = document.createElement('div'); box.className = 'pe-dlg';
    box.innerHTML = `<b>Image size</b><div class="bd">
      <label class="wide">Width <input type="number" class="iw" min="8" max="4096" value="${W}"></label>
      <label class="wide">Height <input type="number" class="ih" min="8" max="4096" value="${H}"></label>
      <label class="wide"><span></span><span><input type="checkbox" class="lk" checked> Keep proportions</span></label>
      <label class="wide">Method <select class="mt"><option value="ai">AI upscale (sharper, for making it bigger)</option><option value="smooth">Smooth</option><option value="pixel">Pixel (nearest)</option></select></label></div>
      <div class="ft"><button class="x">Cancel</button><button class="pri ok">OK</button></div>`;
    work.appendChild(box);
    const iw = box.querySelector('.iw'), ih = box.querySelector('.ih'), lk = box.querySelector('.lk');
    iw.oninput = () => { if (lk.checked) ih.value = Math.round(+iw.value * H / W); };
    ih.oninput = () => { if (lk.checked) iw.value = Math.round(+ih.value * W / H); };
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') box.querySelector('.ok').click(); if (e.key === 'Escape') box.remove(); });
    box.querySelector('.x').onclick = () => box.remove();
    box.querySelector('.ok').onclick = async () => {
      const nw = Math.max(8, Math.min(4096, +iw.value | 0)), nh = Math.max(8, Math.min(4096, +ih.value | 0)), m = box.querySelector('.mt').value;
      box.remove();
      if (nw === W && nh === H) return;
      if (m === 'pixel') {
        doc.layers.forEach((l) => { const t = mk(nw, nh), g = t.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(l.c, 0, 0, nw, nh); l.c = t; });
        setSize(nw, nh); commit(`Image size ${nw} × ${nh}`); fit(); return;
      }
      const ai = m === 'ai' && (nw > W || nh > H);
      await resizeDoc(ai ? (Math.max(nw / W, nh / H) > 2 ? 4 : 2) : 1, ai, nw, nh);
    };
  }
  let antsOff = 0, cursor = null, overlay = null;   // overlay(g): extra drawing in doc space while dragging
  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const r = work.getBoundingClientRect();
    if (view.width !== Math.round(r.width * dpr) || view.height !== Math.round(r.height * dpr)) { view.width = Math.round(r.width * dpr); view.height = Math.round(r.height * dpr); }
    const g = vg;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#1e1e1e'; g.fillRect(0, 0, view.width, view.height);
    g.setTransform(dpr * st.zoom, 0, 0, dpr * st.zoom, dpr * st.px, dpr * st.py);
    g.fillStyle = '#000'; g.fillRect(-1 / st.zoom * 2, -1 / st.zoom * 2, W + 4 / st.zoom, H + 4 / st.zoom);
    g.save(); g.setTransform(dpr, 0, 0, dpr, dpr * st.px, dpr * st.py);
    g.fillStyle = g.createPattern(checker, 'repeat'); g.fillRect(0, 0, W * st.zoom, H * st.zoom); g.restore();
    g.imageSmoothingEnabled = st.zoom < 2;
    g.drawImage(compose(), 0, 0);
    const lw = 1 / st.zoom;
    if (st.uv && uvPath) { g.lineWidth = lw; g.strokeStyle = 'rgba(0,255,200,.55)'; g.stroke(uvPath); }
    if (overlay) overlay(g, lw);
    if (doc.sel) {
      const p = edgePath();
      g.lineWidth = lw; g.setLineDash([4 * lw, 4 * lw]);
      g.strokeStyle = '#000'; g.lineDashOffset = -antsOff * lw; g.stroke(p);
      g.strokeStyle = '#fff'; g.lineDashOffset = (-antsOff + 4) * lw; g.stroke(p);
      g.setLineDash([]);
    }
    if (cursor && ['brush', 'pencil', 'eraser', 'clone'].includes(st.tool)) {
      g.lineWidth = lw; g.strokeStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.arc(cursor.x, cursor.y, Math.max(0.5, st.size / 2), 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(cursor.x, cursor.y, Math.max(0.5, st.size / 2) + lw, 0, Math.PI * 2); g.stroke();
      if (st.tool === 'clone' && st.cloneSrc) {
        const s = st.cloneOff && drag ? { x: cursor.x + st.cloneOff.x, y: cursor.y + st.cloneOff.y } : st.cloneSrc;
        g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(s.x - 6 * lw, s.y); g.lineTo(s.x + 6 * lw, s.y); g.moveTo(s.x, s.y - 6 * lw); g.lineTo(s.x, s.y + 6 * lw); g.stroke();
      }
    }
    $('.pe-stat .z').textContent = Math.round(st.zoom * 100) + '%';
  }
  let raf = 0, tick = 0;
  const loop = () => {
    if (closed) return;
    raf = requestAnimationFrame(loop);
    if (doc.sel && ++tick % 8 === 0) { antsOff = (antsOff + 1) % 8; dirty = true; }
    if (dirty) { dirty = false; draw(); }
  };
  function fit() {
    const r = work.getBoundingClientRect();
    st.zoom = Math.min((r.width - 40) / W, (r.height - 40) / H);
    const steps = [0.0625, 0.125, 0.25, 0.333, 0.5, 0.667, 1, 1.5, 2, 3, 4, 6, 8, 12, 16];
    st.zoom = steps.filter((s) => s <= st.zoom).pop() || st.zoom;
    center();
  }
  function center() { const r = work.getBoundingClientRect(); st.px = (r.width - W * st.zoom) / 2; st.py = (r.height - H * st.zoom) / 2; dirty = true; }
  function zoomAt(f, sx, sy) {
    const r = work.getBoundingClientRect();
    if (sx == null) { sx = r.width / 2; sy = r.height / 2; }
    const z = Math.max(0.03, Math.min(32, st.zoom * f));
    st.px = sx - (sx - st.px) * (z / st.zoom); st.py = sy - (sy - st.py) * (z / st.zoom); st.zoom = z; dirty = true;
  }
  const toDoc = (e) => { const r = view.getBoundingClientRect(); return { x: (e.clientX - r.left - st.px) / st.zoom, y: (e.clientY - r.top - st.py) / st.zoom, sx: e.clientX - r.left, sy: e.clientY - r.top }; };

  // ------------------------------------------------------------------ painting
  function dab(size, hard, color) {
    const r = Math.max(0.5, size / 2), n = Math.ceil(r * 2) + 2, c = mk(n, n), g = c.getContext('2d');
    if (hard >= 0.99 || size <= 2) { g.fillStyle = color; g.beginPath(); g.arc(n / 2, n / 2, r, 0, Math.PI * 2); g.fill(); return c; }
    const [R, G, B] = hexRGB(color);
    const gr = g.createRadialGradient(n / 2, n / 2, r * hard, n / 2, n / 2, r);
    gr.addColorStop(0, `rgba(${R},${G},${B},1)`); gr.addColorStop(1, `rgba(${R},${G},${B},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, n, n);
    return c;
  }
  let drag = null;                     // the stroke / drag in progress
  function strokeTo(p) {
    const s = drag, sg = s.sc.getContext('2d');
    const dx = p.x - s.last.x, dy = p.y - s.last.y, dist = Math.hypot(dx, dy);
    const step = Math.max(st.tool === 'pencil' ? 0.5 : 1, st.size * 0.12);
    let t = s.carry;
    while (t <= dist) {
      const x = s.last.x + (dist ? dx * t / dist : 0), y = s.last.y + (dist ? dy * t / dist : 0);
      if (st.tool === 'pencil') {
        sg.fillStyle = st.fg; const sz = Math.max(1, Math.round(st.size));
        sg.fillRect(Math.round(x - sz / 2), Math.round(y - sz / 2), sz, sz);
      } else if (st.tool === 'clone') {
        const n = s.dab.width, t2 = s.tmp, g2 = t2.getContext('2d');
        g2.globalCompositeOperation = 'copy';
        g2.drawImage(s.src, -(x + st.cloneOff.x - n / 2), -(y + st.cloneOff.y - n / 2));
        g2.globalCompositeOperation = 'destination-in'; g2.drawImage(s.dab, 0, 0);
        sg.drawImage(t2, x - n / 2, y - n / 2);
      } else sg.drawImage(s.dab, x - s.dab.width / 2, y - s.dab.height / 2);
      if (!dist) break;
      t += step;
    }
    s.carry = dist ? t - dist : step;
    s.last = p;
    showStroke();
  }
  function showStroke() {
    const s = drag, c = cloneC(L().c), g = c.getContext('2d');
    g.globalAlpha = st.opac; g.globalCompositeOperation = st.tool === 'eraser' ? 'destination-out' : 'source-over';
    g.drawImage(masked(s.sc), 0, 0);
    preview = { i: doc.active, c };
    changed();
  }
  function endStroke() {
    if (preview) { L().c = preview.c; preview = null; }
    commit({ brush: 'Brush', pencil: 'Pencil', eraser: 'Eraser', clone: 'Clone stamp' }[st.tool]);
  }
  function floodMask(x, y) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    const src = st.allLayers ? compose() : L().c;
    const d = src.getContext('2d').getImageData(0, 0, W, H).data;
    const o = (y * W + x) * 4, r0 = d[o], g0 = d[o + 1], b0 = d[o + 2], a0 = d[o + 3], tol = st.tol;
    const near = (i) => Math.abs(d[i] - r0) <= tol && Math.abs(d[i + 1] - g0) <= tol && Math.abs(d[i + 2] - b0) <= tol && Math.abs(d[i + 3] - a0) <= tol;
    const m = new Uint8Array(W * H);
    if (!st.contig) { for (let i = 0; i < W * H; i++) if (near(i * 4)) m[i] = 1; }
    else {
      const stack = [x, y];
      while (stack.length) {
        const yy = stack.pop(), xx0 = stack.pop();
        let xx = xx0;
        while (xx >= 0 && !m[yy * W + xx] && near((yy * W + xx) * 4)) xx--;
        xx++;
        let up = false, dn = false;
        while (xx < W && !m[yy * W + xx] && near((yy * W + xx) * 4)) {
          m[yy * W + xx] = 1;
          if (yy > 0) { const n = !m[(yy - 1) * W + xx] && near(((yy - 1) * W + xx) * 4); if (n && !up) { stack.push(xx, yy - 1); up = true; } else if (!n) up = false; }
          if (yy < H - 1) { const n = !m[(yy + 1) * W + xx] && near(((yy + 1) * W + xx) * 4); if (n && !dn) { stack.push(xx, yy + 1); dn = true; } else if (!n) dn = false; }
          xx++;
        }
      }
    }
    const c = mk(W, H), g = c.getContext('2d'), id = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) if (m[i]) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = 255; id.data[i * 4 + 3] = 255; }
    g.putImageData(id, 0, 0);
    return c;
  }
  function pickColor(p) {
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const d = compose().getContext('2d').getImageData(x, y, 1, 1).data;
    st.fg = rgbHex(d[0], d[1], d[2]); paintSwatches();
  }
  function shapeCanvas(a, b, kind, fillIt, color, line) {
    const c = mk(W, H), g = c.getContext('2d');
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    g.beginPath();
    if (kind === 'rect' || kind === 'marquee') g.rect(x, y, w, h); else g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    if (fillIt) { g.fillStyle = color; g.fill(); } else { g.strokeStyle = color; g.lineWidth = line; g.stroke(); }
    return c;
  }
  function gradientCanvas(a, b) {
    const c = mk(W, H), g = c.getContext('2d');
    const gr = st.gradMode === 'radial' ? g.createRadialGradient(a.x, a.y, 0, a.x, a.y, Math.hypot(b.x - a.x, b.y - a.y) || 1) : g.createLinearGradient(a.x, a.y, b.x, b.y);
    const [r, gg, bb] = hexRGB(st.fg);
    gr.addColorStop(0, st.fg); gr.addColorStop(1, st.gradMode === 'fgt' ? `rgba(${r},${gg},${bb},0)` : st.bg);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    return c;
  }
  function onLayer(src, label, op = 'source-over') {
    const c = cloneC(L().c), g = c.getContext('2d');
    g.globalAlpha = st.opac; g.globalCompositeOperation = op; g.drawImage(masked(src), 0, 0);
    L().c = c; commit(label);
  }

  // ------------------------------------------------------------------ text
  function textTool(p) {
    const box = document.createElement('div'); box.className = 'pe-dlg';
    box.innerHTML = `<b>Text</b><div class="bd"><textarea rows="3" style="width:100%" placeholder="Type here"></textarea>
      <div style="display:flex;gap:8px;align-items:center">Colour <input type="color" class="tc" value="${st.fg}"> Align <select class="ta"><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></div></div>
      <div class="ft"><button class="x">Cancel</button><button class="pri ok">OK</button></div>`;
    work.appendChild(box);
    const ta = box.querySelector('textarea'); ta.focus();
    const at = doc.layers.length;
    addLayer('Text', mk(W, H), doc.active + 1);
    const lay = L();
    const render = () => {
      const g = lay.c.getContext('2d'); g.clearRect(0, 0, W, H);
      g.fillStyle = box.querySelector('.tc').value; g.textBaseline = 'top'; g.textAlign = box.querySelector('.ta').value;
      g.font = `${st.bold ? 'bold ' : ''}${st.fsize}px "${st.font}"`;
      ta.value.split('\n').forEach((ln, i) => g.fillText(ln, p.x, p.y + i * st.fsize * 1.15));
      lay.name = 'Text: ' + (ta.value.split('\n')[0] || '').slice(0, 18);
      changed();
    };
    ta.oninput = render; box.querySelector('.tc').oninput = render; box.querySelector('.ta').onchange = render;
    const close = (ok) => {
      box.remove();
      if (ok && ta.value.trim()) { render(); commit('Text'); setTool('move'); }
      else { doc.layers.splice(doc.layers.indexOf(lay), 1); doc.active = Math.min(doc.active, doc.layers.length - 1); renderLayers(); changed(); }
    };
    box.querySelector('.ok').onclick = () => close(true);
    box.querySelector('.x').onclick = () => close(false);
    ta.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && e.ctrlKey) close(true); if (e.key === 'Escape') close(false); };
    void at;
  }

  // ------------------------------------------------------------------ adjustments (live preview on the active layer)
  function filtered(src, filter) { const c = mk(W, H), g = c.getContext('2d'); g.filter = filter; g.drawImage(src, 0, 0); g.filter = 'none'; return c; }
  // adjusted copy of the layer, inside the selection only
  function inSel(orig, adj) {
    if (!doc.sel) return adj;
    const c = cloneC(orig), g = c.getContext('2d');
    g.globalCompositeOperation = 'destination-out'; g.drawImage(doc.sel, 0, 0);
    g.globalCompositeOperation = 'source-over'; g.drawImage(masked(adj), 0, 0);
    return c;
  }
  function pixels(src, fn) {
    const c = cloneC(src), g = c.getContext('2d'), id = g.getImageData(0, 0, W, H); fn(id.data); g.putImageData(id, 0, 0); return c;
  }
  const ADJ = {
    bc: ['Brightness / Contrast', [['b', 'Brightness', -100, 100, 0], ['c', 'Contrast', -100, 100, 0]], (s, v) => filtered(s, `brightness(${100 + v.b}%) contrast(${100 + v.c}%)`)],
    hs: ['Hue / Saturation', [['h', 'Hue', -180, 180, 0], ['s', 'Saturation', -100, 100, 0], ['l', 'Lightness', -100, 100, 0]], (s, v) => filtered(s, `hue-rotate(${v.h}deg) saturate(${100 + v.s}%) brightness(${100 + v.l}%)`)],
    tint: ['Colorize', [['col', 'Colour', 0, 0, '#ff4fa0'], ['k', 'Strength', 0, 100, 80]], (s, v) => {
      const c = cloneC(s), g = c.getContext('2d');
      g.globalAlpha = v.k / 100; g.globalCompositeOperation = 'color'; g.fillStyle = v.col; g.fillRect(0, 0, W, H);
      g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.drawImage(s, 0, 0); return c;
    }],
    lv: ['Levels', [['lo', 'Black point', 0, 254, 0], ['hi', 'White point', 1, 255, 255], ['gm', 'Gamma ×100', 10, 300, 100]], (s, v) => pixels(s, (d) => {
      const lut = new Uint8Array(256), lo = Math.min(v.lo, v.hi - 1), span = Math.max(1, v.hi - lo), gm = 100 / v.gm;
      for (let i = 0; i < 256; i++) lut[i] = Math.round(255 * Math.pow(Math.max(0, Math.min(1, (i - lo) / span)), gm));
      for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
    })],
    blur: ['Gaussian blur', [['r', 'Radius (px)', 0, 40, 3]], (s, v) => filtered(s, `blur(${v.r}px)`)],
    noise: ['Add noise', [['n', 'Amount', 0, 100, 15]], (s, v) => pixels(s, (d) => { const a = v.n * 1.28; for (let i = 0; i < d.length; i += 4) { const r = (Math.random() * 2 - 1) * a; d[i] += r; d[i + 1] += r; d[i + 2] += r; } })],
    post: ['Posterize', [['n', 'Levels', 2, 32, 6]], (s, v) => pixels(s, (d) => { const k = 255 / (v.n - 1); for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) d[i + j] = Math.round(Math.round(d[i + j] / k) * k); })],
    pix: ['Pixelate', [['n', 'Cell size', 2, 64, 8]], (s, v) => {
      const sw2 = Math.max(1, Math.round(W / v.n)), sh2 = Math.max(1, Math.round(H / v.n)), t = mk(sw2, sh2);
      t.getContext('2d').drawImage(s, 0, 0, sw2, sh2);
      const c = mk(W, H), g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(t, 0, 0, W, H); return c;
    }],
  };
  function adjust(kind) {
    const [title, fields, fn] = ADJ[kind];
    const orig = L().c, v = {};
    const box = document.createElement('div'); box.className = 'pe-dlg';
    box.innerHTML = `<b>${title}</b><div class="bd">${fields.map(([k, t, a, b, d]) => (v[k] = d, typeof d === 'string'
      ? `<label class="wide">${t}<input type="color" data-k="${k}" value="${d}"></label>`
      : `<label>${t}<input type="range" data-k="${k}" min="${a}" max="${b}" value="${d}"><input type="number" data-n="${k}" min="${a}" max="${b}" value="${d}"></label>`)).join('')}
      <label class="wide"><span></span><span><input type="checkbox" class="pv" checked> Preview</span></label></div>
      <div class="ft"><button class="x">Cancel</button><button class="pri ok">OK</button></div>`;
    work.appendChild(box);
    const run = () => { preview = box.querySelector('.pv').checked ? { i: doc.active, c: inSel(orig, fn(orig, v)) } : null; changed(); };
    box.querySelectorAll('[data-k]').forEach((i) => i.oninput = () => { v[i.dataset.k] = i.type === 'color' ? i.value : +i.value; const n = box.querySelector(`[data-n="${i.dataset.k}"]`); if (n) n.value = i.value; run(); });
    box.querySelectorAll('[data-n]').forEach((i) => i.onchange = () => { v[i.dataset.n] = +i.value; box.querySelector(`[data-k="${i.dataset.n}"]`).value = i.value; run(); });
    box.querySelector('.pv').onchange = run;
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') box.querySelector('.ok').click(); if (e.key === 'Escape') box.querySelector('.x').click(); });
    box.querySelector('.ok').onclick = () => { L().c = inSel(orig, fn(orig, v)); preview = null; box.remove(); commit(title); };
    box.querySelector('.x').onclick = () => { preview = null; box.remove(); changed(); };
    run();
  }
  function quick(label, filter) { L().c = inSel(L().c, filtered(L().c, filter)); commit(label); }
  function sharpen() {
    const src = L().c, s = src.getContext('2d').getImageData(0, 0, W, H).data;
    const out = pixels(src, (d) => {
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = (y * W + x) * 4;
        for (let j = 0; j < 3; j++) d[i + j] = 5 * s[i + j] - s[i + j - 4] - s[i + j + 4] - s[i + j - W * 4] - s[i + j + W * 4];
      }
    });
    L().c = inSel(src, out); commit('Sharpen');
  }
  function flipC(c, h) { const t = mk(W, H), g = t.getContext('2d'); if (h) { g.translate(W, 0); g.scale(-1, 1); } else { g.translate(0, H); g.scale(1, -1); } g.drawImage(c, 0, 0); return t; }
  function flipLayer(h) { L().c = flipC(L().c, h); commit(h ? 'Flip layer horizontal' : 'Flip layer vertical'); }
  function flipAll(h) { doc.layers.forEach((l) => { l.c = flipC(l.c, h); }); if (doc.sel) setSel(flipC(doc.sel, h)); commit(h ? 'Flip canvas horizontal' : 'Flip canvas vertical'); }
  function rotAll() { doc.layers.forEach((l) => { l.c = flipC(flipC(l.c, true), false); }); if (doc.sel) setSel(flipC(flipC(doc.sel, true), false)); commit('Rotate 180°'); }

  // ------------------------------------------------------------------ clipboard + export
  function copy() {
    const src = masked(L().c);
    src.toBlob((b) => { try { navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); hint('Copied'); } catch (e) { hint('Could not copy'); } }, 'image/png');
  }
  async function pasteClip() {
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const t = it.types.find((x) => x.startsWith('image/'));
        if (!t) continue;
        const bmp = await createImageBitmap(await it.getType(t));
        const c = mk(W, H); c.getContext('2d').drawImage(bmp, Math.max(0, (W - bmp.width) / 2), Math.max(0, (H - bmp.height) / 2));
        addLayer('Pasted', c); commit('Paste'); setTool('move');
        return;
      }
      hint('There is no picture on the clipboard');
    } catch (e) { hint('There is no picture on the clipboard'); }
  }
  function exportPNG() {
    compose().toBlob((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = (opts.name || 'texture').replace(/\.[^.]+$/, '') + '.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/png');
  }
  let hintT = 0;
  function hint(t) { const h = $('.pe-stat .hint'); h.textContent = t; clearTimeout(hintT); hintT = setTimeout(() => { h.textContent = ''; }, 3000); }

  // ------------------------------------------------------------------ pointer
  let space = false;
  view.addEventListener('pointerdown', (e) => {
    closeMenus();
    if (root.querySelector('.pe-dlg')) return;
    view.setPointerCapture(e.pointerId);
    const p = toDoc(e);
    let tool = st.tool;
    if (space || e.button === 1) tool = 'hand';
    if (e.altKey && ['brush', 'pencil', 'bucket', 'gradient', 'rect', 'oval'].includes(tool)) tool = 'picker';
    if (tool === 'hand') { drag = { tool, sx: e.clientX, sy: e.clientY, px: st.px, py: st.py }; view.style.cursor = 'grabbing'; return; }
    if (tool === 'zoom') { zoomAt(e.altKey ? 0.5 : 2, p.sx, p.sy); return; }
    if (tool === 'picker') { pickColor(p); drag = { tool }; return; }
    if (!L().visible && !['marquee', 'ellipse', 'wand', 'hand', 'zoom'].includes(tool)) { hint('This layer is hidden'); return; }
    const mode = e.shiftKey ? 'add' : e.altKey ? 'sub' : 'new';
    if (tool === 'wand') { const m = floodMask(p.x, p.y); if (m) combineSel(m, mode); return; }
    if (tool === 'bucket') {
      const m = floodMask(p.x, p.y); if (!m) return;
      const g = m.getContext('2d'); g.globalCompositeOperation = 'source-in'; g.fillStyle = st.fg; g.fillRect(0, 0, W, H);
      onLayer(m, 'Paint bucket'); return;
    }
    if (tool === 'text') { textTool(p); return; }
    if (tool === 'clone') {
      if (e.altKey) { st.cloneSrc = { x: p.x, y: p.y }; st.cloneOff = null; setTool('clone'); hint('Clone source set'); return; }
      if (!st.cloneSrc) { hint('Alt+click first to choose where to copy from'); return; }
      if (!st.cloneOff || !st.aligned) st.cloneOff = { x: st.cloneSrc.x - p.x, y: st.cloneSrc.y - p.y };
    }
    if (['brush', 'pencil', 'eraser', 'clone'].includes(tool)) {
      drag = { tool, sc: mk(W, H), last: p, carry: 0, dab: dab(st.size, tool === 'pencil' ? 1 : st.hard, tool === 'eraser' || tool === 'clone' ? '#ffffff' : st.fg) };
      if (tool === 'clone') { drag.src = cloneC(L().c); drag.tmp = mk(drag.dab.width, drag.dab.height); }
      if (e.shiftKey && strokeTo.lastEnd) { drag.last = strokeTo.lastEnd; }     // Shift: straight line from the last stroke
      strokeTo(p);
      return;
    }
    if (tool === 'move') {
      const l = L();
      drag = { tool, a: p, orig: l.c };
      if (doc.sel) {
        // lift the selected pixels and move them (with the selection)
        const fl = masked(l.c), rest = cloneC(l.c), g = rest.getContext('2d');
        g.globalCompositeOperation = 'destination-out'; g.drawImage(doc.sel, 0, 0);
        drag.float = fl; drag.rest = rest; drag.sel0 = doc.sel;
      }
      return;
    }
    drag = { tool, a: p, b: p, mode };    // marquee / ellipse / gradient / shapes
  });
  view.addEventListener('pointermove', (e) => {
    const p = toDoc(e);
    cursor = p; dirty = true;
    $('.pe-stat .pos').textContent = p.x >= 0 && p.y >= 0 && p.x < W && p.y < H ? `${Math.floor(p.x)}, ${Math.floor(p.y)}` : '';
    if (!drag) return;
    const t = drag.tool;
    if (t === 'hand') { st.px = drag.px + e.clientX - drag.sx; st.py = drag.py + e.clientY - drag.sy; return; }
    if (t === 'picker') { pickColor(p); return; }
    if (['brush', 'pencil', 'eraser', 'clone'].includes(t)) { strokeTo(p); return; }
    if (t === 'move') {
      const dx = Math.round(p.x - drag.a.x), dy = Math.round(p.y - drag.a.y);
      const c = mk(W, H), g = c.getContext('2d');
      if (drag.float) {
        g.drawImage(drag.rest, 0, 0); g.drawImage(drag.float, dx, dy);
        const s = mk(W, H); s.getContext('2d').drawImage(drag.sel0, dx, dy); doc.sel = s; selEdge = null;
      } else g.drawImage(drag.orig, dx, dy);
      preview = { i: doc.active, c }; drag.moved = dx || dy; changed();
      return;
    }
    drag.b = e.shiftKey && ['marquee', 'ellipse', 'rect', 'oval'].includes(t)
      ? { x: drag.a.x + Math.sign(p.x - drag.a.x) * Math.max(Math.abs(p.x - drag.a.x), Math.abs(p.y - drag.a.y)), y: drag.a.y + Math.sign(p.y - drag.a.y) * Math.max(Math.abs(p.x - drag.a.x), Math.abs(p.y - drag.a.y)) }
      : p;
    const a = drag.a, b = drag.b;
    if (t === 'marquee' || t === 'ellipse') {
      overlay = (g, lw) => { g.lineWidth = lw; g.setLineDash([4 * lw, 4 * lw]); g.strokeStyle = '#fff'; g.beginPath();
        if (t === 'marquee') g.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        else g.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
        g.stroke(); g.setLineDash([]); };
    } else if (t === 'gradient') {
      const gc = gradientCanvas(a, b), c = cloneC(L().c), g = c.getContext('2d'); g.globalAlpha = st.opac; g.drawImage(masked(gc), 0, 0);
      preview = { i: doc.active, c }; changed();
      overlay = (g2, lw) => { g2.lineWidth = lw * 1.5; g2.strokeStyle = '#fff'; g2.beginPath(); g2.moveTo(a.x, a.y); g2.lineTo(b.x, b.y); g2.stroke(); };
    } else if (t === 'rect' || t === 'oval') {
      const sc = shapeCanvas(a, b, t, st.shapeFill, st.fg, st.shapeLine), c = cloneC(L().c), g = c.getContext('2d'); g.globalAlpha = st.opac; g.drawImage(masked(sc), 0, 0);
      preview = { i: doc.active, c }; changed();
    }
  });
  const up = (e) => {
    if (!drag) return;
    const d = drag; drag = null; overlay = null;
    if (d.tool === 'hand') { view.style.cursor = st.tool === 'hand' ? 'grab' : view.style.cursor; setTool(st.tool); return; }
    if (d.tool === 'picker') return;
    if (['brush', 'pencil', 'eraser', 'clone'].includes(d.tool)) { strokeTo.lastEnd = d.last; endStroke(); return; }
    if (d.tool === 'move') { if (preview && d.moved) { L().c = preview.c; preview = null; commit('Move'); } else { preview = null; if (d.sel0) doc.sel = d.sel0; selEdge = null; changed(); } return; }
    const a = d.a, b = d.b;
    const tiny = Math.abs(b.x - a.x) < 1 && Math.abs(b.y - a.y) < 1;
    if (d.tool === 'marquee' || d.tool === 'ellipse') {
      if (tiny) { if (d.mode === 'new' && doc.sel) setSel(null, 'Deselect'); else dirty = true; return; }
      combineSel(shapeCanvas(a, b, d.tool, true, '#fff', 1), d.mode); return;
    }
    if (tiny) { preview = null; changed(); return; }
    if (preview) { L().c = preview.c; preview = null; }
    commit({ gradient: 'Gradient', rect: 'Rectangle', oval: 'Ellipse' }[d.tool]);
    void e;
  };
  view.addEventListener('pointerup', up);
  view.addEventListener('pointercancel', up);
  view.addEventListener('pointerleave', () => { cursor = null; dirty = true; });
  view.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = toDoc(e);
    if (e.ctrlKey || e.altKey || !e.shiftKey) zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.sx, p.sy);
    else { st.px -= e.deltaY; dirty = true; }
  }, { passive: false });
  view.addEventListener('contextmenu', (e) => e.preventDefault());
  work.addEventListener('dragover', (e) => e.preventDefault());
  work.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) layerFromFile(f); });

  // ------------------------------------------------------------------ keys (nothing reaches the main window while open)
  const keyTools = {};
  for (const [k, key] of TOOLS) (keyTools[key.toLowerCase()] = keyTools[key.toLowerCase()] || []).push(k);
  const onKey = (e) => {
    if (closed) return;
    const inField = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox';
    e.stopImmediatePropagation();
    if (e.type === 'keyup') { if (e.code === 'Space') { space = false; setTool(st.tool); } return; }
    if (inField || root.querySelector('.pe-dlg')) return;
    const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
    const run = (f) => { e.preventDefault(); f(); };
    if (e.code === 'Space') { if (!space) { space = true; view.style.cursor = 'grab'; } e.preventDefault(); return; }
    if (c && k === 'z') return run(e.shiftKey ? redo : undo);
    if (c && k === 'y') return run(redo);
    if (c && k === 'a') return run(selAll);
    if (c && k === 'd') return run(() => setSel(null, 'Deselect'));
    if (c && e.altKey && k === 'i') return run(imageSizeDlg);
    if (c && e.shiftKey && k === 'i') return run(selInverse);
    if (c && k === 'i') return run(() => quick('Invert', 'invert(1)'));
    if (c && e.shiftKey && k === 'u') return run(() => quick('Desaturate', 'grayscale(1)'));
    if (c && k === 'u') return run(() => adjust('hs'));
    if (c && k === 'l') return run(() => adjust('lv'));
    if (c && k === 'j') return run(() => layerOp('dup'));
    if (c && e.shiftKey && k === 'n') return run(() => layerOp('new'));
    if (c && k === 'e') return run(() => layerOp('merge'));
    if (c && k === 'c') return run(copy);
    if (c && k === 'v') return run(pasteClip);
    if (c && k === 'o') return run(() => $('.pe-file').click());
    if (c && e.shiftKey && k === 's') return run(exportPNG);
    if (c && k === 's') return run(() => apply(false));
    if (c && (k === '+' || k === '=')) return run(() => zoomAt(1.25));
    if (c && k === '-') return run(() => zoomAt(0.8));
    if (c && k === '0') return run(fit);
    if (c && k === '1') return run(() => { st.zoom = 1; center(); });
    if (c && k === ';') return run(() => { st.uv = !st.uv; dirty = true; });
    if (c) return;
    if (k === 'escape') return run(() => { if (doc.sel) setSel(null, 'Deselect'); else cancel(); });
    if (k === 'enter') return run(() => apply(true));
    if (k === 'delete' || k === 'backspace') return run(() => (e.altKey ? fillSel(st.fg) : clearSel()));
    if (k === '[') return run(() => { st.size = Math.max(1, Math.round(st.size * 0.85)); setTool(st.tool); });
    if (k === ']') return run(() => { st.size = Math.min(400, Math.round(st.size * 1.18) + 1); setTool(st.tool); });
    if (k === 'x') return run(() => { [st.fg, st.bg] = [st.bg, st.fg]; paintSwatches(); });
    if (k === 'd') return run(() => { st.fg = '#000000'; st.bg = '#ffffff'; paintSwatches(); });
    if (keyTools[k]) return run(() => { const l = keyTools[k]; setTool(l[(l.indexOf(st.tool) + 1) % l.length]); });
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  const onResize = () => { dirty = true; };
  window.addEventListener('resize', onResize);

  // ------------------------------------------------------------------ finish
  function shut() {
    closed = true; cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKey, true); window.removeEventListener('resize', onResize);
    root.remove();
  }
  async function apply(close) {
    preview = null;
    const out = cloneC(compose());
    try { await opts.onApply(out, doc); } catch (e) { hint('Could not apply: ' + e.message); return; }
    if (close) shut(); else hint('Applied to the model');
  }
  function cancel() { shut(); opts.onCancel && opts.onCancel(); }
  $('.done').onclick = () => apply(true);
  $('.cancel').onclick = cancel;

  setTool('brush'); paintSwatches(); renderLayers();
  snap('Open');
  requestAnimationFrame(() => { fit(); loop(); });
  return { close: shut, doc, state: st, setTool, undo, redo, compose, adjust, layerOp, root };
}
