// D-Player FX - main process
const { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu, screen, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Readable } = require('stream');
const MIME = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.bmp': 'image/bmp', '.gif': 'image/gif', '.webp': 'image/webp', '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

protocol.registerSchemesAsPrivileged([
  { scheme: 'dp', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const CONFIG = () => path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG(), 'utf8')); } catch { return {}; }
}
function saveConfig(c) {
  try { fs.mkdirSync(path.dirname(CONFIG()), { recursive: true }); fs.writeFileSync(CONFIG(), JSON.stringify(c, null, 2)); } catch {}
}
let config = {};

// The app lives in <D-Player>/D-Player FX/ so the D-Player folder is one level up.
function defaultRoot() {
  const candidates = [];
  if (process.env.DPLAYER_ROOT) candidates.push(process.env.DPLAYER_ROOT);
  const exeDir = path.dirname(process.execPath);
  candidates.push(path.dirname(exeDir), exeDir, path.dirname(path.dirname(exeDir)));
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'Stages')) || fs.existsSync(path.join(c, 'D-Player20.exe'))) return c;
  }
  return path.dirname(exeDir);
}
function root() { return config.root && fs.existsSync(config.root) ? config.root : defaultRoot(); }

const FOLDERS = { characters: 'Characters3D', dances: 'Dances', stages3d: 'Stages3D', stages: 'Stages', music: 'Music', props: 'Props' };
const EXT = {
  characters: ['.fbx', '.glb', '.gltf', '.vrm', '.pmx', '.pmd', '.dpo'],
  dances: ['.fbx', '.glb', '.gltf', '.bvh', '.vmd'],
  stages3d: ['.glb', '.gltf', '.fbx', '.obj', '.dsz', '.dsb', '.bsp', '.pmx', '.pmd'],
  music: ['.mp3', '.ogg', '.wav', '.m4a', '.flac', '.aac'],
  props: ['.fbx', '.glb', '.gltf', '.obj', '.stl', '.dae', '.dsz', '.dsb', '.bsp', '.vrm', '.pmx', '.pmd'],
};

function walk(dir, exts, depth = 3, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) walk(p, exts, depth - 1, out); }
    else if (exts.includes(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}

function findThumb(dir, base) {
  for (const ext of ['.png', '.jpg', '.bmp']) {
    const p = path.join(dir, base + ext);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// D-Player content packages (.sdz / .scz / .skz ...) are plain zip files laid out like the D-Player folder
function unzipInto(zipPath, destRoot, overwrite = false) {
  const zlib = require('zlib');
  const b = fs.readFileSync(zipPath);
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const n = b.readUInt16LE(e + 10);
  let p = b.readUInt32LE(e + 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) break;
    const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20);
    const nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32);
    const lho = b.readUInt32LE(p + 42);
    const name = b.slice(p + 46, p + 46 + nl).toString('latin1').replace(/\\/g, '/');
    p += 46 + nl + xl + cl;
    if (name.endsWith('/') || name.includes('..')) continue;
    const dst = path.join(destRoot, ...name.split('/'));
    if (!overwrite && fs.existsSync(dst)) { out.push(dst); continue; }
    const lnl = b.readUInt16LE(lho + 26), lxl = b.readUInt16LE(lho + 28);
    const data = b.slice(lho + 30 + lnl + lxl, lho + 30 + lnl + lxl + csize);
    const buf = method === 8 ? zlib.inflateRawSync(data) : data;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, buf);
    out.push(dst);
  }
  return out;
}
const PKG = /\.(sdz|scz|stz|skz|ssz)$/i;
// where a package's files go: entries starting with a D-Player folder name go to the D-Player folder,
// otherwise by package type (.skz skin -> Skins, .scz character -> Characters, .stz stage -> Stages)
function installPackage(file, overwrite = false) {
  const r = root();
  const b = fs.readFileSync(file);
  const top = new Set();
  try {
    // peek first-level names
    let e = b.length - 22;
    while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
    const n = b.readUInt16LE(e + 10);
    let p = b.readUInt32LE(e + 16);
    for (let i = 0; i < n && b.readUInt32LE(p) === 0x02014b50; i++) {
      const nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32);
      top.add(b.slice(p + 46, p + 46 + nl).toString('latin1').replace(/\\/g, '/').split('/')[0].toLowerCase());
      p += 46 + nl + xl + cl;
    }
  } catch (e) { /* unzipInto reports it */ }
  const known = ['sequences', 'sounds', 'music', 'characters', 'stages', 'skins', 'characters3d', 'stages3d', 'dances', 'waves'];
  let dest = r;
  if (![...top].some((t) => known.includes(t))) {
    const ext = path.extname(file).toLowerCase();
    dest = path.join(r, { '.skz': 'Skins', '.scz': 'Characters', '.stz': 'Stages', '.ssz': 'Stages', '.sdz': 'Sequences' }[ext] || '');
  }
  return unzipInto(file, dest, overwrite);
}
function installPackages() {
  // packages dropped into the D-Player folder (or Dances / Sequences) get unpacked once
  const r = root();
  for (const d of [r, path.join(r, 'Dances'), path.join(r, 'Sequences'), path.join(r, 'Skins'), path.join(r, 'Characters'), path.join(r, 'Stages')]) {
    let list = [];
    try { list = fs.readdirSync(d); } catch { continue; }
    for (const f of list) {
      if (!PKG.test(f)) continue;
      const full = path.join(d, f);
      const key = 'pkg:' + full.toLowerCase();
      if (config[key]) continue;
      try { installPackage(full); config[key] = 1; saveConfig(config); } catch (e) { /* not a package */ }
    }
  }
}
function ensureFolders() {
  const r = root();
  for (const k of ['characters', 'dances', 'stages3d', 'props']) {
    const d = path.join(r, FOLDERS[k]);
    if (!fs.existsSync(d)) { try { fs.mkdirSync(d, { recursive: true }); } catch {} }
  }
  // copy bundled samples the first time
  const samples = path.join(__dirname, 'samples');
  if (!config.samplesInstalled && fs.existsSync(samples)) {
    const map = { characters: 'characters', dances: 'dances', stages3d: 'stages3d' };
    for (const [k, sub] of Object.entries(map)) {
      const src = path.join(samples, sub);
      if (!fs.existsSync(src)) continue;
      for (const f of fs.readdirSync(src)) {
        const dst = path.join(r, FOLDERS[k], f);
        if (!fs.existsSync(dst)) { try { fs.writeFileSync(dst, fs.readFileSync(path.join(src, f))); } catch {} }
      }
    }
    config.samplesInstalled = true;
    saveConfig(config);
  }
}

function scan() {
  const r = root();
  const lib = { root: r, characters: [], dances: [], stages: [], music: [], props: [] };
  for (const p of walk(path.join(r, FOLDERS.characters), EXT.characters))
    lib.characters.push({ path: p, name: path.basename(p, path.extname(p)), thumb: findThumb(path.dirname(p), path.basename(p, path.extname(p))) });
  // classic D-Player characters: Characters/<name>/<name>.dcz, or a .cfg group in the folder
  const charRoot = path.join(r, 'Characters');
  let charDirs = [];
  try { charDirs = fs.readdirSync(charRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch {}
  for (const name of charDirs) {
    const dir = path.join(charRoot, name);
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    const cfg = files.find((f) => f.toLowerCase() === (name + '.cfg').toLowerCase()) || files.find((f) => /\.cfg$/i.test(f));
    const dczs = files.filter((f) => /\.dcz$/i.test(f));
    const thumb = findThumb(dir, name);
    if (cfg) lib.characters.push({ path: path.join(dir, cfg), name, kind: 'cfg', classic: true, thumb });
    else if (dczs.length === 1) lib.characters.push({ path: path.join(dir, dczs[0]), name, kind: 'dcz', classic: true, thumb: thumb || findThumb(dir, path.basename(dczs[0], '.dcz')) });
    else for (const f of dczs) lib.characters.push({ path: path.join(dir, f), name: name + ' / ' + path.basename(f, '.dcz'), kind: 'dcz', classic: true, thumb });
  }
  // classic dance routines: Sequences/*.dsq (with their own songs)
  const seqRoot = path.join(r, 'Sequences');
  for (const p of walk(seqRoot, ['.dsq'], 3)) {
    const rel = path.relative(seqRoot, path.dirname(p));
    if (/motion pool/i.test(rel)) continue;
    const name = path.basename(p, path.extname(p));
    lib.dances.push({ path: p, name: rel ? rel.split(path.sep).join(' / ') + ' / ' + name : name, kind: 'dsq', classic: true });
  }
  for (const p of walk(path.join(r, FOLDERS.dances), EXT.dances))
    lib.dances.push({ path: p, name: path.basename(p, path.extname(p)) });
  // classic stages: Stages/<name>/<name>.dsz
  for (const p of walk(path.join(r, FOLDERS.stages), ['.dsz', '.dsb', '.bsp'], 2)) {
    const ext = path.extname(p), dir = path.dirname(p), base = path.basename(p, ext);
    lib.stages.push({ path: p, name: path.basename(dir), kind: ext.slice(1).toLowerCase(), thumb: findThumb(dir, base) });
  }
  for (const p of walk(path.join(r, FOLDERS.stages3d), EXT.stages3d)) {
    const base = path.basename(p, path.extname(p));
    lib.stages.push({ path: p, name: base, kind: path.extname(p).slice(1).toLowerCase(), thumb: findThumb(path.dirname(p), base), custom: true });
  }
  for (const p of walk(path.join(r, FOLDERS.music), EXT.music, 4))
    lib.music.push({ path: p, name: path.basename(p, path.extname(p)) });
  // props: anything to put on the stage (Props folder, any depth)
  for (const p of walk(path.join(r, FOLDERS.props), EXT.props, 4)) {
    const base = path.basename(p, path.extname(p));
    lib.props.push({ path: p, name: base, kind: path.extname(p).slice(1).toLowerCase(), thumb: findThumb(path.dirname(p), base) });
  }
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  for (const k of ['characters', 'dances', 'stages', 'music', 'props']) lib[k].sort(byName);
  lib.dances.sort((a, b) => (a.classic ? 1 : 0) - (b.classic ? 1 : 0) || byName(a, b));
  lib.characters.sort((a, b) => (a.classic ? 1 : 0) - (b.classic ? 1 : 0) || byName(a, b));
  lib.stages.sort((a, b) => (b.custom ? 1 : 0) - (a.custom ? 1 : 0) || byName(a, b));
  return lib;
}

// the same program opens as one of its tools: D-Player FX, the Animator (--animator) or the Skin Maker (--skinmaker)
const MODE = process.argv.includes('--animator') ? 'animator' : process.argv.includes('--skinmaker') ? 'skinmaker' : 'player';
// its own taskbar button and icon for each of the three programs
if (process.platform === 'win32') app.setAppUserModelId('ChiakiMK.DPlayerFX' + (MODE === 'player' ? '' : '.' + MODE));
const TITLES = { player: 'D-Player FX — by ChiakiMK', animator: 'D-Player Animator — by ChiakiMK', skinmaker: 'D-Player Skin Maker — by ChiakiMK' };
let win;
function createWindow() {
  const skinned = MODE === 'player' && !!config.skin;
  win = new BrowserWindow(skinned ? {
    // native D-Player skin: a shaped, frameless window the size of the skin picture
    width: (config.skinSize && config.skinSize[0]) || 600,
    height: (config.skinSize && config.skinSize[1]) || 500,
    frame: false, transparent: true, resizable: false, hasShadow: false,
    backgroundColor: '#00000000',
    title: 'D-Player FX — by ChiakiMK',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, additionalArguments: ['--dp-mode=' + MODE] },
  } : {
    width: MODE === 'player' ? config.width || 1280 : 1440,
    height: MODE === 'player' ? config.height || 760 : 880,
    minWidth: 900,
    minHeight: 560,
    backgroundColor: '#0b0d16',
    title: TITLES[MODE],
    icon: MODE !== 'player' ? path.join(__dirname, 'renderer', MODE + '.png') : undefined,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, additionalArguments: ['--dp-mode=' + MODE] },
  });
  win.loadFile(path.join(__dirname, 'renderer', MODE === 'skinmaker' ? 'skinmaker.html' : 'index.html'), MODE === 'animator' ? { query: { mode: 'animator' } } : undefined);
  if (MODE !== 'player') win.maximize();
  if (config.onTop) win.setAlwaysOnTop(true);
  win.setMenuBarVisibility(false);
  // Esc / F11 always get you out of fullscreen, whatever has the keyboard focus
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if ((input.key === 'Escape' || input.key === 'F11') && isFs()) { setFs(false); e.preventDefault(); }
    else if (input.key === 'F11') { setFs(true); e.preventDefault(); }
    // emergency exit from a skin: Ctrl+Shift+D always goes back to the normal look
    else if (input.control && input.shift && (input.key === 'D' || input.key === 'd') && config.skin) { e.preventDefault(); setTimeout(() => setSkin(null), 0); }
  });
  // the Animator and Skin Maker warn about unsaved work when closing. Electron shows no box for that and silently
  // cancelled the close, so the windows could not be closed: ask here instead
  win.webContents.on('will-prevent-unload', (e) => {
    const r = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Close without saving', 'Cancel'], defaultId: 1, cancelId: 1,
      title: TITLES[MODE], message: 'You have changes that are not saved.', detail: 'Close anyway? (Cancel, then press Save to keep them.)',
    });
    if (r === 0) e.preventDefault();          // preventDefault here = let the window close
  });
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
  win.on('close', () => {
    if (config.skin || MODE !== 'player') return;
    const [w, h] = win.getSize();
    config.width = w; config.height = h; saveConfig(config);
  });
}


// ---- shortcuts for the three programs (Windows): Start menu + the D-Player folder every start, the desktop on request.
// The Animator and Skin Maker are this same program started with --animator / --skinmaker, so a shortcut is the
// only thing that makes them look like their own apps; the program writes (and repairs) its own.
const TOOL_LINKS = [
  { mode: 'player', name: 'D-Player FX', args: '', desc: 'D-Player FX by ChiakiMK' },
  { mode: 'animator', name: 'D-Player Animator', args: '--animator', desc: 'Make dances for D-Player and D-Player FX' },
  { mode: 'skinmaker', name: 'D-Player Skin Maker', args: '--skinmaker', desc: 'Make player skins for D-Player and D-Player FX' },
];
const AUMID = (mode) => 'ChiakiMK.DPlayerFX' + (mode === 'player' ? '' : '.' + mode);
function toolIcon(mode) {
  if (mode === 'player') return process.execPath;
  // Windows reads shortcut icons from real files: copy ours out of the app once
  for (const dir of [path.join(path.dirname(process.execPath), 'icons'), path.join(app.getPath('userData'), 'icons')]) {
    const dst = path.join(dir, mode + '.ico');
    try {
      if (!fs.existsSync(dst)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dst, fs.readFileSync(path.join(__dirname, 'renderer', 'icons', mode + '.ico'))); }
      return dst;
    } catch (e) { /* not writable here: try the next place */ }
  }
  return process.execPath;
}
function makeShortcuts(where) {
  if (process.platform !== 'win32' || !app.isPackaged) return [];
  const made = [];
  for (const dir of where) {
    for (const t of TOOL_LINKS) {
      if (t.mode === 'player' && dir.inRoot) continue;           // the D-Player folder already has its own player
      try {
        fs.mkdirSync(dir.path, { recursive: true });
        const file = path.join(dir.path, t.name + '.lnk');
        const ok = shell.writeShortcutLink(file, fs.existsSync(file) ? 'replace' : 'create', {
          target: process.execPath, args: t.args, cwd: path.dirname(process.execPath),
          icon: toolIcon(t.mode), iconIndex: 0, description: t.desc, appUserModelId: AUMID(t.mode),
        });
        if (ok) made.push(file);
      } catch (e) { /* a folder we may not write to */ }
    }
  }
  return made;
}
const startMenuDir = () => ({ path: path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'D-Player FX') });

let secondCopy = false;
// Preferences > Setting > "Allow multiple instances": off = a second launch just brings this window forward
{
  let multi = false;
  try { multi = !!loadConfig().multiInstance; } catch (e) {}
  // the Animator and the Skin Maker open next to D-Player FX, never instead of it
  if (MODE === 'player' && !multi && !app.requestSingleInstanceLock()) { secondCopy = true; app.quit(); }
  else app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
}
app.whenReady().then(() => {
  if (secondCopy) return;
  config = loadConfig();
  Menu.setApplicationMenu(null);
  // the Start menu and the D-Player folder always have working shortcuts to all three programs
  if (MODE === 'player') setTimeout(() => { try { makeShortcuts([startMenuDir(), { path: root(), inRoot: true }]); } catch (e) {} }, 3000);
  protocol.handle('dp', (req) => {
    // dp://f/<encoded absolute path>
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1); // windows drive
    // serve with Content-Length + Range so songs get a real length and can be seeked
    let st;
    try { st = fs.statSync(p); } catch (e) { return new Response('not found', { status: 404 }); }
    const type = MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.get('range');
    let start = 0, end = st.size - 1, status = 200;
    const m = range && /bytes=(\d*)-(\d*)/.exec(range);
    if (m && st.size > 0) {
      if (m[1] === '' && m[2] !== '') { start = Math.max(0, st.size - parseInt(m[2], 10)); }
      else { start = parseInt(m[1] || '0', 10); if (m[2] !== '') end = Math.min(end, parseInt(m[2], 10)); }
      if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
      status = 206;
    }
    const headers = { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    const stream = st.size ? Readable.toWeb(fs.createReadStream(p, { start, end })) : null;
    return new Response(stream, { status, headers });
  });
  ensureFolders();
  createWindow();
});
app.on('window-all-closed', () => { if (!switchingSkin) app.quit(); });
let switchingSkin = false;

function setSkin(name) {
  config.skin = name || null; saveConfig(config);
  const old = win;
  switchingSkin = true;
  createWindow();
  old.destroy();
  switchingSkin = false;
  return true;
}
ipcMain.handle('set-skin', (_e, name) => setSkin(name));
ipcMain.handle('skin-size', (_e, w, h) => {
  config.skinSize = [w, h]; saveConfig(config);
  if (config.skin && !win.isFullScreen()) win.setContentSize(Math.round(w), Math.round(h));
});
ipcMain.handle('minimize', () => win.minimize());
ipcMain.handle('quit', () => app.quit());
// open the Animator / Skin Maker as their own windows (the same program, started again in that mode)
ipcMain.handle('make-shortcuts', () => makeShortcuts([{ path: app.getPath('desktop') }, startMenuDir(), { path: root(), inRoot: true }]));
ipcMain.handle('open-tool', (_e, mode) => {
  if (!['animator', 'skinmaker'].includes(mode)) return false;
  const keep = process.argv.filter((a) => a === '--no-sandbox' || a.startsWith('--enable-unsafe-swiftshader'));
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), '--' + mode, ...keep];
  const child = require('child_process').spawn(process.execPath, args, { detached: true, stdio: 'ignore', cwd: path.dirname(process.execPath) });
  child.unref();
  return true;
});
ipcMain.handle('open-url', (_e, u) => { if (/^https?:\/\//i.test(u)) shell.openExternal(u); });
ipcMain.handle('scan', () => { ensureFolders(); installPackages(); return scan(); });
ipcMain.handle('get-config', () => config);
ipcMain.handle('set-config', (_e, patch) => { Object.assign(config, patch); saveConfig(config); return config; });
ipcMain.handle('choose-root', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose your D-Player folder', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  config.root = r.filePaths[0]; saveConfig(config); ensureFolders();
  return scan();
});
ipcMain.handle('open-folder', (_e, kind) => {
  const d = path.join(root(), FOLDERS[kind] || '');
  fs.mkdirSync(d, { recursive: true });
  shell.openPath(d);
});
ipcMain.handle('import-files', async (_e, kind, files) => {
  // copy dropped / picked files into the right library folder (with their textures folder if any)
  if (!files) {
    const filters = { characters: EXT.characters, dances: EXT.dances, stages3d: EXT.stages3d, music: EXT.music, props: EXT.props }[kind];
    const r = await dialog.showOpenDialog(win, {
      title: 'Add files', properties: ['openFile', 'multiSelections'],
      filters: [{ name: kind, extensions: [...filters.map((e) => e.slice(1)), 'sdz', 'scz', 'stz', 'skz', 'ssz'] }],
    });
    if (r.canceled) return null;
    files = r.filePaths;
  }
  const destDir = path.join(root(), FOLDERS[kind]);
  fs.mkdirSync(destDir, { recursive: true });
  const copied = [];
  for (const f of files) {
    if (PKG.test(f)) { try { copied.push(...installPackage(f, true)); } catch (e) {} continue; }
    const base = path.basename(f);
    const dst = path.join(destDir, base);
    try {
      fs.copyFileSync(f, dst);
      copied.push(dst);
      // bring along a sibling textures folder (Mixamo/Blender style "<name>.fbm" or "textures")
      const stem = path.basename(f, path.extname(f));
      for (const sib of [stem + '.fbm', 'textures', 'Textures', 'tex']) {
        const s = path.join(path.dirname(f), sib);
        if (fs.existsSync(s) && fs.statSync(s).isDirectory() && !fs.existsSync(path.join(destDir, sib)))
          fs.cpSync(s, path.join(destDir, sib), { recursive: true });
      }
    } catch (e) { /* skip */ }
  }
  return { lib: scan(), copied };
});
ipcMain.handle('pool-map', () => {
  // motion pool id -> file, for classic .dsq routines
  const map = {};
  for (const p of walk(path.join(root(), 'Sequences'), ['.dmp', '.dcp'], 3)) {
    try {
      const fd = fs.openSync(p, 'r'); const b = Buffer.alloc(7); fs.readSync(fd, b, 0, 7, 0); fs.closeSync(fd);
      if (b[0] === 0x4d && b[1] === 0x50) { const id = b.readUInt32LE(3); if (!(id in map)) map[id] = p; }
      // camera pools (Sequences/Camera Pool/*.dcp) live in their own id space
      if (b[0] === 0x43 && b[1] === 0x50) { const id = 'c' + b.readUInt32LE(3); if (!(id in map)) map[id] = p; }
    } catch {}
  }
  return map;
});
// which motion pools carry hand movements ("MMFING" after a motion's bone data); remembered per file
ipcMain.handle('hand-pools', async () => {
  const zlib = require('zlib');
  const cacheFile = path.join(app.getPath('userData'), 'handpools.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch {}
  const unscramble = (b) => { const k = b[b.length - 1], g = b.subarray(0, b.length - 1), n = g.length, d = Buffer.from(g); for (let i = 0; i < k; i++) { d[i] = g[n - 1 - i]; d[n - k + i] = g[k - 1 - i]; } return d; };
  const inflate = (b) => { if (b[0] === 0x78) { try { return zlib.inflateRawSync(b.subarray(2)); } catch {} } return zlib.inflateRawSync(unscramble(b).subarray(2)); };
  const out = {}, seen = {};
  let changed = false;
  for (const p of walk(path.join(root(), 'Sequences'), ['.dmp'], 3)) {
    try {
      const st = fs.statSync(p), key = st.size + ':' + Math.round(st.mtimeMs);
      let c = cache[p];
      if (!c || c.key !== key) {
        const b = await fs.promises.readFile(p);
        if (b[0] !== 0x4d || b[1] !== 0x50) continue;
        const id = b.readUInt32LE(3), n = b.readUInt16LE(7);
        let q = 9 + 4 * n, hands = false;
        for (let i = 0; i < n && !hands; i++) {
          const size = b.readUInt32LE(9 + 4 * i), cs = b.readUInt32LE(q + 4);
          try {
            const raw = inflate(b.subarray(q + 8, q + 8 + cs));
            const fr = raw.readUInt16LE(1), end = 3 + fr * 6 + 19 * fr * 8;
            if (raw.length > end + 6 && raw.toString('latin1', end, end + 6) === 'MMFING') hands = true;
          } catch {}
          q += size;
        }
        c = cache[p] = { key, id, hands }; changed = true;
        await new Promise((r) => setImmediate(r));
      }
      seen[p] = 1;
      if (c.hands) out[c.id] = true;
    } catch {}
  }
  for (const k of Object.keys(cache)) if (!seen[k]) { delete cache[k]; changed = true; }
  if (changed) try { fs.writeFileSync(cacheFile, JSON.stringify(cache)); } catch {}
  return out;
});
// "Save as new stage": copy a classic stage folder (Stages/<name>/...) to Stages/<new name>/, renaming the files
// called like the stage (the stage file itself, its picture), so the copy can get its own textures
ipcMain.handle('clone-stage', (_e, mainFile, newName) => {
  const r = path.resolve(root());
  const src = path.dirname(path.resolve(mainFile));
  // a stage folder (Stages/<name>/) or a character folder (Characters/<name>/)
  const kind = ['Stages', 'Characters'].find((k) => src.toLowerCase().startsWith(path.join(r, k).toLowerCase() + path.sep));
  if (!kind) throw new Error('only stages in the Stages folder and characters in the Characters folder can be copied');
  newName = String(newName).replace(/[\\/:*?"<>|]/g, '').trim();
  if (!newName) throw new Error('no name');
  const dst = path.join(r, kind, newName);
  if (fs.existsSync(dst)) throw new Error('"' + newName + '" already exists');
  const oldBase = path.basename(mainFile, path.extname(mainFile)).toLowerCase();
  fs.cpSync(src, dst, { recursive: true });
  // files from old D-Player CDs are often read-only: the copy must be writable
  const unlock = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) unlock(p); else try { fs.chmodSync(p, 0o666); } catch {} } };
  unlock(dst);
  for (const f of fs.readdirSync(dst)) {
    const ext = path.extname(f);
    if (path.basename(f, ext).toLowerCase() === oldBase) fs.renameSync(path.join(dst, f), path.join(dst, newName + ext));
  }
  for (const f of fs.readdirSync(dst)) if (/\.bak$/i.test(f)) fs.rmSync(path.join(dst, f));
  const files = [];
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name), rel + e.name + '/'); else files.push(rel + e.name); } };
  walk(dst, '');
  return { dir: dst, main: path.join(dst, newName + path.extname(mainFile)), srcDir: src, files, kind };
});
// HD textures: AI-upscaled copies kept outside the D-Player folder (the original files are never changed)
const hdDir = () => path.join(app.getPath('userData'), 'hdtex');
ipcMain.handle('hd-get', (_e, key) => { try { return fs.readFileSync(path.join(hdDir(), String(key).replace(/[^\w.-]/g, '') + '.png')); } catch { return null; } });
ipcMain.handle('hd-put', (_e, key, bytes) => { fs.mkdirSync(hdDir(), { recursive: true }); fs.writeFileSync(path.join(hdDir(), String(key).replace(/[^\w.-]/g, '') + '.png'), Buffer.from(bytes)); return true; });
ipcMain.handle('hd-clear', () => { try { fs.rmSync(hdDir(), { recursive: true, force: true }); } catch {} return true; });
ipcMain.handle('read-file', (_e, p) => fs.promises.readFile(p));
ipcMain.handle('exists', (_e, p) => fs.existsSync(p));
// new files inside the D-Player folder (group characters, icons)
ipcMain.handle('write-file', (_e, p, bytes) => {
  const r = path.resolve(root()).toLowerCase() + path.sep;
  const full = path.resolve(p);
  if (!full.toLowerCase().startsWith(r)) throw new Error('only files inside the D-Player folder can be written');
  fs.mkdirSync(path.dirname(full), { recursive: true });
  if (fs.existsSync(full)) try { fs.chmodSync(full, 0o666); } catch {}
  fs.writeFileSync(full, Buffer.from(bytes));
  return full;
});
// texture editor: write a replaced texture back into the D-Player folder (keeps a .bak of the original once)
ipcMain.handle('save-texture', (_e, p, bytes) => {
  const r = path.resolve(root()).toLowerCase() + path.sep;
  const full = path.resolve(p);
  if (!full.toLowerCase().startsWith(r)) throw new Error('only files inside the D-Player folder can be replaced');
  if (fs.existsSync(full) && !fs.existsSync(full + '.bak')) fs.copyFileSync(full, full + '.bak');
  if (fs.existsSync(full)) try { fs.chmodSync(full, 0o666); } catch {}
  fs.writeFileSync(full, Buffer.from(bytes));
  return true;
});
ipcMain.handle('restore-texture', (_e, p) => {
  const full = path.resolve(p);
  if (!fs.existsSync(full + '.bak')) return false;
  fs.copyFileSync(full + '.bak', full);
  return true;
});
ipcMain.handle('list-dir', (_e, p) => { try { return fs.readdirSync(p); } catch { return []; } });
// for the classic open dialog: names with folder flag, date and size
ipcMain.handle('list-dir-stat', (_e, p) => {
  try {
    return fs.readdirSync(p, { withFileTypes: true }).map((e) => {
      let st = null; try { st = fs.statSync(path.join(p, e.name)); } catch {}
      return { name: e.name, dir: st ? st.isDirectory() : e.isDirectory(), mtime: st ? st.mtimeMs : 0, size: st ? st.size : 0 };
    });
  } catch { return null; }
});
// music finder: a dance whose song is missing looks for it by name in D-Player's Sounds / Music and in the
// user's own Music, Downloads, Desktop and Videos folders (a few levels deep)
const AUDIO = /\.(mp3|ogg|wav|m4a|aac|flac|opus|webm|mp4)$/i;
function musicDirs() {
  const out = [path.join(root(), 'Sounds'), path.join(root(), 'Music')];
  for (const k of ['music', 'downloads', 'desktop', 'videos']) { try { out.push(app.getPath(k)); } catch (e) {} }
  return [...new Set(out)];
}
function listAudio(dir, depth, acc) {
  if (acc.length > 20000) return acc;
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0 && !e.name.startsWith('.') && !/^(node_modules|\$recycle)/i.test(e.name)) listAudio(p, depth - 1, acc); }
    else if (AUDIO.test(e.name)) acc.push(p);
  }
  return acc;
}
const words = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])(\d)/g, '$1 $2').toLowerCase().split(/[^a-z0-9À-￿]+/).filter((w) => w.length > 1);
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9À-￿]/g, '');
ipcMain.handle('find-music', (_e, keys) => {
  const files = [];
  for (const d of musicDirs()) listAudio(d, 3, files);
  let best = null, bestScore = 0;
  for (const f of files) {
    const stem = path.basename(f).replace(/\.[^.]+$/, '');
    const fs_ = squash(stem), fw = new Set(words(stem));
    let score = 0;
    for (const k of keys || []) {
      const ks = squash(k);
      if (ks.length < 3) continue;
      if (fs_ === ks) score = Math.max(score, 100);
      else if (ks.length >= 5 && fs_.includes(ks)) score = Math.max(score, 50 + ks.length);
      const kw = words(k);
      if (kw.length) {
        const hit = kw.filter((w) => fw.has(w) || (w.length > 3 && fs_.includes(w)));
        const share = hit.length / kw.length;
        if (share >= 0.75) score = Math.max(score, 30 * share + hit.join('').length);
      }
    }
    if (/\.(mp4|webm)$/i.test(f)) score -= 5;            // prefer real audio files
    if (score > bestScore) { bestScore = score; best = f; }
  }
  return bestScore >= 40 ? { path: best, score: bestScore } : null;
});
ipcMain.handle('copy-into', (_e, src, dest) => {
  const r = path.resolve(root()).toLowerCase() + path.sep;
  const full = path.resolve(dest);
  if (!full.toLowerCase().startsWith(r)) throw new Error('only inside the D-Player folder');
  if (fs.existsSync(full)) return false;
  fs.copyFileSync(src, full);
  return true;
});
// Full screen. A skinned window is see-through and fixed-size, which Windows won't put in real full screen,
// so for skins the window itself is stretched over the whole monitor and the skin hidden (the dance fills it).
let fakeFs = null;
function isFs() { return !!fakeFs || win.isFullScreen(); }
function fsDisplay() {
  // Preferences > User Interface > Full Screen Mode picks the monitor
  const want = config.fsMode && screen.getAllDisplays().find((d) => d.id === config.fsMode.display);
  return want || screen.getDisplayMatching(win.getBounds());
}
function setFs(on) {
  if (on === isFs()) return isFs();
  if (config.skin) {
    if (on) {
      fakeFs = { bounds: win.getBounds() };
      const d = fsDisplay();
      win.setResizable(true);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setBounds(d.bounds);
      win.focus();
    } else {
      const b = fakeFs.bounds; fakeFs = null;
      win.setBounds(b);
      win.setResizable(false);
      win.setAlwaysOnTop(!!config.onTop);
    }
    win.webContents.send('fullscreen', on);
    return on;
  }
  if (on) {
    const d = fsDisplay();
    if (screen.getDisplayMatching(win.getBounds()).id !== d.id) {
      const b = d.workArea; win.setBounds({ x: b.x + 40, y: b.y + 40, width: Math.min(win.getBounds().width, b.width - 80), height: Math.min(win.getBounds().height, b.height - 80) });
    }
  }
  win.setFullScreen(on);
  return on;
}
ipcMain.handle('toggle-fullscreen', () => setFs(!isFs()));
ipcMain.handle('always-on-top', (_e, on) => { win.setAlwaysOnTop(!!on); config.onTop = !!on; saveConfig(config); return win.isAlwaysOnTop(); });
ipcMain.handle('displays', () => {
  const prim = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d) => ({
    id: d.id, primary: d.id === prim, scale: d.scaleFactor,
    width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor),
    hz: Math.round(d.displayFrequency || 60), depth: d.colorDepth || 24, label: d.label || '',
  }));
});
ipcMain.handle('desktop-color', () => {
  try { if (process.platform === 'win32') return systemPreferences.getColor('desktop').slice(0, 7); } catch (e) {}
  return '#000000';
});
ipcMain.handle('capture', async (_e, outPath) => {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(outPath, img.toPNG());
  return true;
});
