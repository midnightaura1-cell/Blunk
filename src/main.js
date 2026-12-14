const { app, BrowserWindow, ipcMain, dialog, Menu, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { spawn } = require('child_process');
const novaEngine = require('./engine');

let win, watcher, agent;
// ---------- settings (model, API key encrypted with macOS Keychain via safeStorage) ----------
const SETTINGS = () => path.join(app.getPath('userData'), 'nova-settings.json');
function loadSettings() { try { return JSON.parse(fs.readFileSync(SETTINGS(), 'utf8')); } catch { return {}; } }
function saveSettings(s) { fs.writeFileSync(SETTINGS(), JSON.stringify(s, null, 2)); }
function getApiKey() { const s = loadSettings(); if (!s.key) return ''; try { return safeStorage.decryptString(Buffer.from(s.key, 'base64')); } catch { return ''; } }
const PROJECTS = path.join(os.homedir(), 'NovaProjects');

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 920, minWidth: 1000, minHeight: 600,
    backgroundColor: '#000000', titleBarStyle: 'hiddenInset', title: 'Nova Code',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, webviewTag: true }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}
const send = (ch, ...a) => win && !win.isDestroyed() && win.webContents.send(ch, ...a);

function buildMenu() {
  const m = (ch) => () => send(ch);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'New Project…', accelerator: 'CmdOrCtrl+N', click: m('menu:new') },
      { label: 'Open Folder…', accelerator: 'CmdOrCtrl+O', click: m('menu:open') } ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { label: 'Reload Preview', accelerator: 'CmdOrCtrl+R', click: m('menu:reload') },
      { label: 'Stop Agent', accelerator: 'CmdOrCtrl+.', click: () => stopAgent() },
      { type: 'separator' }, { role: 'toggleDevTools' }, { role: 'togglefullscreen' } ] },
    { role: 'windowMenu' }
  ]));
}

// ---------- Nova accounts (stored on this Mac, passwords scrypt-hashed) ----------
const crypto = require('crypto');
const USERS = () => path.join(app.getPath('userData'), 'nova-users.json');
const readUsers = () => { try { return JSON.parse(fs.readFileSync(USERS(), 'utf8')); } catch { return {}; } };
const writeUsers = (u) => fs.writeFileSync(USERS(), JSON.stringify(u, null, 2), { mode: 0o600 });
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const pub = (u) => u && ({ name: u.name, email: u.email, created: u.created });
// One sign-in for both Nova and the AI engine: each account carries its own Anthropic API key (Keychain-encrypted).
const encKey = (k) => safeStorage.encryptString(k).toString('base64');
async function checkKey(key) {
  key = String(key || '').trim();
  if (!/^sk-ant-[\w-]{20,}$/.test(key)) return { error: 'That doesn\'t look like an Anthropic API key — it starts with sk-ant-' };
  try {
    const r = await fetch('https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } });
    if (r.status === 401 || r.status === 403) return { error: 'Anthropic says this key isn\'t valid. Copy it again from console.anthropic.com.' };
  } catch { /* offline: accept, it will be checked on first build */ }
  return { key };
}
function startSession(u) { const s = loadSettings(); s.session = u.email; s.engine = u.engine || 'key'; if (u.key) s.key = u.key; else delete s.key; saveSettings(s); return { user: pub(u), engine: s.engine }; }
ipcMain.handle('auth:session', () => { const s = loadSettings(); const u = readUsers()[s.session]; if (!u) return null; const eng = u.engine || 'key'; if (eng === 'key' && !(u.key && s.key)) return null; return pub(u); });
ipcMain.handle('auth:register', async (_e, { name, email, password, apiKey, engine }) => {
  engine = ['key', 'claude', 'chatgpt', 'nova'].includes(engine) ? engine : 'key';
  email = String(email || '').trim().toLowerCase(); name = String(name || '').trim();
  if (!name) return { error: 'Please enter your name.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'Please enter a valid email.' };
  if (String(password || '').length < 8) return { error: 'Password must be at least 8 characters.' };
  if (readUsers()[email]) return { error: 'An account with this email already exists — sign in instead.' };
  let key;
  if (engine === 'key') { const k = await checkKey(apiKey); if (k.error) return { error: k.error, field: 'key' }; key = encKey(k.key); }
  const users = readUsers(); const salt = crypto.randomBytes(16).toString('hex');
  users[email] = { name, email, salt, hash: hashPw(password, salt), created: Date.now(), engine, ...(key ? { key } : {}) }; writeUsers(users);
  return startSession(users[email]);
});
ipcMain.handle('auth:login', async (_e, { email, password, apiKey, engine }) => {
  email = String(email || '').trim().toLowerCase(); const users = readUsers(); const u = users[email];
  if (!u) return { error: 'No account with that email. Create one first.' };
  const a = Buffer.from(hashPw(String(password || ''), u.salt), 'hex'), b = Buffer.from(u.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { error: 'Wrong password. Try again.' };
  if (engine && ['claude', 'chatgpt', 'nova'].includes(engine)) { u.engine = engine; writeUsers(users); }
  else if (engine === 'key') { u.engine = 'key'; }
  if ((u.engine || 'key') === 'key' && (apiKey || !u.key)) {
    if (!apiKey) return { error: 'Add your Anthropic API key to finish signing in — you only do this once.', needKey: true };
    const k = await checkKey(apiKey); if (k.error) return { error: k.error, needKey: true };
    u.key = encKey(k.key); u.engine = 'key'; writeUsers(users);
  }
  return startSession(u);
});
ipcMain.handle('auth:logout', () => { const s = loadSettings(); delete s.session; delete s.key; delete s.engine; saveSettings(s); return true; });
function novaCfg() {
  const s = loadSettings(); const n = s.nova || {}; const provider = n.provider || 'local';
  let key = ''; if (n.key) { try { key = safeStorage.decryptString(Buffer.from(n.key, 'base64')); } catch {} }
  return { provider, model: n.model || novaEngine.PROVIDERS[provider].model, base: novaEngine.PROVIDERS[provider].base, key };
}
ipcMain.handle('nova:config', () => { const c = novaCfg(); return { provider: c.provider, model: c.model, hasKey: !!c.key, providers: novaEngine.PROVIDERS }; });
ipcMain.handle('nova:set', (_e, { provider, model, key }) => {
  const s = loadSettings(); s.nova = s.nova || {};
  if (provider && novaEngine.PROVIDERS[provider]) { if (s.nova.provider !== provider) { delete s.nova.model; delete s.nova.key; } s.nova.provider = provider; }
  if (model !== undefined) { if (model) s.nova.model = String(model).trim(); else delete s.nova.model; }
  if (key !== undefined) { if (key) s.nova.key = encKey(String(key).trim()); else delete s.nova.key; }
  saveSettings(s); return true;
});
ipcMain.handle('nova:local', () => novaEngine.localStatus(novaCfg().model));
ipcMain.handle('nova:install-local', async () => {
  // download the free local AI runtime (Ollama) and start it — macOS only
  if (process.platform !== 'darwin') { shell.openExternal('https://ollama.com/download'); return { ok: false, msg: 'Install Ollama from ollama.com/download' }; }
  send('nova:progress', { status: 'Downloading the local AI runtime…' });
  const r = await sh('cd /tmp && curl -fsSL -o NovaOllama.zip https://ollama.com/download/Ollama-darwin.zip && ditto -xk NovaOllama.zip /Applications && rm -f NovaOllama.zip && open -a Ollama');
  if (!r.ok) { shell.openExternal('https://ollama.com/download'); return { ok: false, msg: 'Automatic install failed — the download page is open; install it, then come back.' }; }
  for (let i = 0; i < 30; i++) { await new Promise(res => setTimeout(res, 1000)); if ((await novaEngine.localStatus('x')).running) return { ok: true }; }
  return { ok: false, msg: 'Installed — open the Ollama app once, then try again.' };
});
ipcMain.handle('nova:pull', async () => {
  const m = novaCfg().model;
  try { await novaEngine.pullModel(m, (j) => send('nova:progress', { status: j.status, completed: j.completed, total: j.total })); return { ok: true }; }
  catch (e) { return { ok: false, msg: String(e.message || e) }; }
});
ipcMain.handle('engine:get', () => loadSettings().engine || 'key');
ipcMain.handle('engine:set', (_e, eng) => {
  if (!['key', 'claude', 'chatgpt', 'nova'].includes(eng)) return false;
  const s = loadSettings(); s.engine = eng; saveSettings(s);
  const users = readUsers(); if (s.session && users[s.session]) { users[s.session].engine = eng; writeUsers(users); }
  return true;
});

// ---------- Skills (bundled, installed into ~/.claude/skills so the engine loads them) ----------
const SKILL_SRC = path.join(__dirname, 'skills');
const SKILL_DST = path.join(os.homedir(), '.claude', 'skills');
function bundledSkills() {
  try { return fs.readdirSync(SKILL_SRC).filter(n => fs.existsSync(path.join(SKILL_SRC, n, 'SKILL.md'))); } catch { return []; }
}
function parseSkill(txt) { const d = /description:\s*(.+)/.exec(txt); const n = /name:\s*(.+)/.exec(txt); return { name: n && n[1].trim(), description: d && d[1].trim() }; }
ipcMain.handle('skills:list', () => {
  const st = loadSettings(); const off = new Set(st.skillsOff || []);
  const bundled = bundledSkills().map(n => ({ ...parseSkill(fs.readFileSync(path.join(SKILL_SRC, n, 'SKILL.md'), 'utf8')), id: n, bundled: true, on: !off.has(n) }));
  let custom = [];
  try { custom = fs.readdirSync(SKILL_DST).filter(n => !bundled.find(b => b.id === n) && fs.existsSync(path.join(SKILL_DST, n, 'SKILL.md')))
    .map(n => ({ ...parseSkill(fs.readFileSync(path.join(SKILL_DST, n, 'SKILL.md'), 'utf8')), id: n, bundled: false, on: true })); } catch {}
  return [...bundled, ...custom];
});
function syncSkills() {
  const off = new Set(loadSettings().skillsOff || []);
  fs.mkdirSync(SKILL_DST, { recursive: true });
  for (const n of bundledSkills()) {
    const dst = path.join(SKILL_DST, n);
    if (off.has(n)) fs.rmSync(dst, { recursive: true, force: true });
    else { fs.mkdirSync(dst, { recursive: true }); fs.copyFileSync(path.join(SKILL_SRC, n, 'SKILL.md'), path.join(dst, 'SKILL.md')); }
  }
}
ipcMain.handle('skills:toggle', (_e, id, on) => {
  const s = loadSettings(); const off = new Set(s.skillsOff || []);
  if (bundledSkills().includes(id)) { on ? off.delete(id) : off.add(id); s.skillsOff = [...off]; saveSettings(s); syncSkills(); }
  else if (!on) fs.rmSync(path.join(SKILL_DST, id), { recursive: true, force: true });
  return true;
});
ipcMain.handle('skills:add', (_e, { name, description, body }) => {
  const id = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!id) return { error: 'Give the skill a name.' };
  const dir = path.join(SKILL_DST, id); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${id}\ndescription: ${String(description || 'Use when relevant.').replace(/\n/g, ' ')}\n---\n\n${body || ''}\n`);
  return { id };
});
// ---------- Projects ----------
ipcMain.handle('projects:list', async () => {
  try {
    const names = await fsp.readdir(PROJECTS);
    const out = [];
    for (const n of names) {
      const p = path.join(PROJECTS, n); const st = await fsp.stat(p).catch(() => null);
      if (!st || !st.isDirectory()) continue;
      out.push({ name: n, path: p, modified: st.mtimeMs, preview: fs.existsSync(path.join(p, 'index.html')) });
    }
    return out.sort((a, b) => b.modified - a.modified);
  } catch { return []; }
});
ipcMain.handle('projects:trash', (_e, p) => p.startsWith(PROJECTS) ? shell.trashItem(p).then(() => true) : false);

// ---------- files ----------
ipcMain.handle('openFolder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('newProject', async (_e, name) => {
  const safe = String(name || 'project').trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-') || 'project';
  let dir = path.join(PROJECTS, safe), i = 2;
  while (fs.existsSync(dir)) dir = path.join(PROJECTS, `${safe}-${i++}`);
  await fsp.mkdir(dir, { recursive: true });
  return dir;
});
ipcMain.handle('readDir', async (_e, dir) => {
  const items = await fsp.readdir(dir, { withFileTypes: true });
  return items.filter(e => !['.DS_Store', 'node_modules', '.git'].includes(e.name))
    .map(e => ({ name: e.name, path: path.join(dir, e.name), isDir: e.isDirectory() }))
    .sort((a, b) => (b.isDir - a.isDir) || a.name.localeCompare(b.name));
});
ipcMain.handle('readFile', (_e, p) => fsp.readFile(p, 'utf8'));
ipcMain.handle('exists', (_e, p) => fs.existsSync(p));
ipcMain.handle('pickFiles', async (_e, root) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  if (r.canceled) return [];
  return Promise.all(r.filePaths.map(f => importFile(root, f)));
});
ipcMain.handle('importPaths', (_e, root, paths) => Promise.all(paths.map(f => importFile(root, f))));
ipcMain.handle('importBytes', async (_e, root, name, bytes) => {
  const dir = path.join(root, 'uploads'); await fsp.mkdir(dir, { recursive: true });
  const dest = path.join(dir, name); await fsp.writeFile(dest, Buffer.from(bytes)); return { name, rel: 'uploads/' + name, abs: dest };
});
async function importFile(root, src) {
  const dir = path.join(root, 'uploads'); await fsp.mkdir(dir, { recursive: true });
  const name = path.basename(src).replace(/\s+/g, '-'); const dest = path.join(dir, name);
  await fsp.copyFile(src, dest); return { name, rel: 'uploads/' + name, abs: dest };
}
ipcMain.handle('openSafari', (_e, url) => {
  if (process.platform === 'darwin') spawn('open', ['-a', 'Safari', url]); else shell.openExternal(url);
});
// ---------- Figma (official Figma MCP server, plugged into the engine) ----------
const sh = (cmd) => new Promise(res => { let out = ''; const p = spawn(process.env.SHELL || '/bin/zsh', ['-lc', cmd], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d); p.on('close', c => res({ ok: c === 0, out })); p.on('error', e => res({ ok: false, out: String(e) })); });
ipcMain.handle('figma:status', async () => {
  const r = await sh('claude mcp list'); const line = r.out.split('\n').find(l => /^figma/i.test(l.trim())) || '';
  return { added: !!line, connected: /✓|connected/i.test(line) && !/needs auth|failed|✗/i.test(line), line: line.trim() };
});
ipcMain.handle('figma:connect', async (_e, mode) => {
  await sh('claude mcp remove figma --scope user');
  const url = mode === 'desktop' ? 'http://127.0.0.1:3845/mcp' : 'https://mcp.figma.com/mcp';
  const r = await sh(`claude mcp add --scope user --transport http figma ${url}`);
  return r;
});
ipcMain.handle('figma:disconnect', () => sh('claude mcp remove figma --scope user'));
ipcMain.handle('settings:get', () => { const s = loadSettings(); return { model: s.model || '', hasKey: !!s.key }; });
ipcMain.handle('settings:model', (_e, model) => { const s = loadSettings(); s.model = model; saveSettings(s); return true; });
ipcMain.handle('settings:key', (_e, key) => {
  const s = loadSettings();
  if (!key) delete s.key; else s.key = encKey(key.trim());
  saveSettings(s);
  const users = readUsers(); if (s.session && users[s.session]) { users[s.session].key = s.key; writeUsers(users); }
  return true;
});
ipcMain.handle('account:status', async () => {
  const eng = loadSettings().engine || 'key';
  if (eng === 'nova') {
    const c = novaCfg();
    if (c.provider === 'local') { const l = await novaEngine.localStatus(c.model);
      return l.running && l.hasModel ? { ok: true, how: 'Nova Engine · ' + c.model + ' on this Mac' } : { ok: false, how: 'Nova Engine', local: l }; }
    return c.key ? { ok: true, how: 'Nova Engine · ' + c.model } : { ok: false, how: 'Nova Engine', needKey: true };
  }
  if (eng === 'chatgpt') {
    const r = await sh('codex login status < /dev/null');
    if (/command not found|not found: codex/i.test(r.out)) return { ok: false, how: 'ChatGPT', missing: true };
    return /logged in/i.test(r.out) && !/not logged in/i.test(r.out) ? { ok: true, how: 'ChatGPT plan' } : { ok: false, how: 'ChatGPT' };
  }
  if (eng === 'key' && getApiKey()) return { ok: true, how: 'API key' };
  const r = await sh('claude -p "reply with: ok" --max-turns 1 < /dev/null');
  if (/not logged in|\/login|authentication|invalid api key/i.test(r.out)) return { ok: false };
  return { ok: r.ok, how: 'Claude account', out: r.out.slice(-200) };
});
const LOGIN_URL_FILE = path.join(os.tmpdir(), 'nova-login-url.txt');
let loginPoll;
let loginWin;
function watchLoginUrl(cb) {
  clearInterval(loginPoll); const t0 = Date.now();
  loginPoll = setInterval(() => {
    if (Date.now() - t0 > 10 * 60e3) return clearInterval(loginPoll);
    let url; try { url = fs.readFileSync(LOGIN_URL_FILE, 'utf8').trim(); } catch { return; }
    if (!/^https:\/\//.test(url)) return;
    clearInterval(loginPoll); try { fs.unlinkSync(LOGIN_URL_FILE); } catch {}
    cb(url);
  }, 400);
}
function openLoginWindow(url) {
  const w = loginWin = new BrowserWindow({ width: 520, height: 720, parent: win, title: 'Sign in to Claude — Nova Code', backgroundColor: '#000',
    webPreferences: { contextIsolation: true, sandbox: true, partition: 'persist:nova-login' } });
  w.setMenuBarVisibility(false);
  // when the page returns to the engine's local callback, sign-in is complete
  w.webContents.on('did-navigate', (_e, u) => { if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(u)) setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 1500); });
  w.webContents.setWindowOpenHandler(({ url: u }) => { w.loadURL(u); return { action: 'deny' }; });
  w.loadURL(url); w.focus();
}
// Runs the engine's sign-in hidden in the background (macOS `script` gives it a terminal),
// answers its menus automatically, and shows the sign-in page inside Nova. No Terminal window.
let loginProc;
const stripAnsi = (t) => t.replace(/\x1b\[\d*[CG]/g, ' ').replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b[()][A-Z0-9]/g, '');
ipcMain.handle('account:login', () => {
  if (loginProc) { try { loginProc.kill(); } catch {} }
  const hook = path.join(os.tmpdir(), 'nova-open-url.sh');
  fs.writeFileSync(hook, `#!/bin/sh\nprintf '%s' "$1" > "${LOGIN_URL_FILE}"\n`, { mode: 0o755 });
  try { fs.unlinkSync(LOGIN_URL_FILE); } catch {}
  fs.mkdirSync(PROJECTS, { recursive: true });
  // mark Nova's projects folder as trusted so the engine skips its trust question
  try {
    const cfgPath = path.join(os.homedir(), '.claude.json');
    const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
    cfg.projects = cfg.projects || {}; cfg.projects[PROJECTS] = { ...(cfg.projects[PROJECTS] || {}), hasTrustDialogAccepted: true };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  } catch {}
  // give the hidden terminal a real size (very wide so the sign-in link is not wrapped)
  const inner = 'stty cols 1000 rows 50 2>/dev/null; exec claude /login';
  const cmd = process.platform === 'darwin' ? `exec script -q /dev/null /bin/zsh -lc '${inner}'` : `exec script -qfc "${inner}" /dev/null`;
  const p = loginProc = spawn(process.env.SHELL || '/bin/zsh', ['-lc', cmd], { cwd: PROJECTS, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER: hook, TERM: 'xterm-256color', COLUMNS: '200', LINES: '50' } });
  let trusted = false, buf = '', urlSeen = false, codeAsked = false, done = false, idle, presses = 0;
  const status = (t) => send('login:status', t);
  const finish = (ok, msg) => {
    if (done) return; done = true; clearInterval(loginPoll); clearTimeout(idle);
    try { p.stdin.write('/exit\r'); } catch {}
    setTimeout(() => { try { p.kill(); } catch {} }, 800);
    if (loginWin && !loginWin.isDestroyed()) loginWin.close();
    if (ok && win && !win.isDestroyed()) { win.show(); app.focus({ steal: true }); win.focus(); }
    send('auth:close'); send('login:done', { ok, msg });
  };
  const gotUrl = (url) => {
    if (urlSeen) return; urlSeen = true;
    // open in the user's own browser, where they're already signed in to Claude — approve there, then Nova comes back
    status('Waiting for you to sign in…');
    send('auth:open', { url, title: 'Sign in to Claude' });
  };
  watchLoginUrl(gotUrl);
  status('Starting the engine…');
  setTimeout(() => { if (!urlSeen && !done) send('login:stuck', stripAnsi(buf).slice(-1200)); }, 25000);
  const onData = (d) => {
    buf = (buf + stripAnsi(d.toString())).slice(-8000);
    send('login:log', buf.slice(-1500));
    // "Do you trust this folder?" defaults to "No, exit" — choose Yes instead
    if (!trusted && /trust this folder/i.test(buf)) { trusted = true; clearTimeout(idle); p.stdin.write('\x1b[B'); setTimeout(() => p.stdin.write('\r'), 400); buf = ''; return; }
    if (/login\s*successful|logged\s*in\s*as|successfully\s*(logged|signed)/i.test(buf)) return finish(true);
    if (/command not found|not found: claude/i.test(buf)) return finish(false, 'The engine is not installed yet.');
    if (urlSeen && !codeAsked && /paste\s*code/i.test(buf)) { codeAsked = true; send('login:need-code'); }
    clearTimeout(idle);
    // Before the sign-in link appears, accept each screen's default choice (theme, account type, trust).
    if (!urlSeen) idle = setTimeout(() => { if (!urlSeen && presses < 8) { presses++; p.stdin.write('\r'); } }, 1500);
  };
  p.stdout.on('data', onData); p.stderr.on('data', onData);
  p.on('exit', () => { loginProc = null; if (!done) { done = true; send('login:done', { ok: null }); } });
  setTimeout(() => finish(false, 'Sign-in timed out.'), 10 * 60e3);
  return true;
});
let gptLogin;
ipcMain.handle('chatgpt:login', async () => {
  if (gptLogin) { try { gptLogin.kill(); } catch {} }
  send('login:status', 'Preparing the ChatGPT engine…');
  const has = await sh('command -v codex');
  if (!has.ok) {
    send('login:status', 'Installing the ChatGPT engine (one time, ~30 s)…');
    const r = await sh('npm install -g @openai/codex 2>&1');
    if (!r.ok) { send('login:done', { ok: false, msg: 'Could not install the ChatGPT engine: ' + r.out.trim().split('\n').pop() }); return false; }
  }
  send('login:status', 'Opening ChatGPT sign-in…');
  const p = gptLogin = spawn(process.env.SHELL || '/bin/zsh', ['-lc', 'codex login'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BROWSER: '/usr/bin/true' } });
  let buf = '', opened = false;
  const on = (d) => {
    buf += stripAnsi(d.toString());
    const m = /(https:\/\/auth\.openai\.com\/oauth\/authorize\S+)/.exec(buf);
    if (m && !opened) { opened = true; send('auth:open', { url: m[1], title: 'Sign in to ChatGPT' }); }
  };
  p.stdout.on('data', on); p.stderr.on('data', on);
  p.on('exit', async (code) => {
    gptLogin = null; send('auth:close');
    const st = await sh('codex login status < /dev/null');
    const ok = /logged in/i.test(st.out) && !/not logged in/i.test(st.out);
    if (ok && win && !win.isDestroyed()) { win.show(); app.focus({ steal: true }); }
    send('login:done', { ok, msg: ok ? '' : 'ChatGPT sign-in did not finish.' });
  });
  setTimeout(() => { if (gptLogin) gptLogin.kill(); }, 10 * 60e3);
  return true;
});
ipcMain.handle('account:code', (_e, code) => { if (loginProc) loginProc.stdin.write(String(code).trim() + '\r'); return !!loginProc; });
ipcMain.handle('account:cancel', () => { if (gptLogin) gptLogin.kill(); if (loginProc) loginProc.kill(); if (loginWin && !loginWin.isDestroyed()) loginWin.close(); return true; });
// ---------- MCP servers (managed through the engine) ----------
async function mcpList() {
  const r = await sh('claude mcp list < /dev/null');
  return r.out.split('\n').map(l => l.trim()).map(l => /^([\w.-]+):\s+(.+?)\s+-\s+(.+)$/.exec(l)).filter(Boolean)
    .map(m => ({ name: m[1], target: m[2], status: m[3] }));
}
ipcMain.handle('mcp:list', () => mcpList());
ipcMain.handle('mcp:add', async (_e, { name, type, target, env }) => {
  const safe = String(name).replace(/[^\w.-]/g, '');
  const q = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";
  const envs = (env || []).filter(Boolean).map(e => '-e ' + q(e)).join(' ');
  const cmd = type === 'stdio'
    ? `claude mcp add --scope user ${envs} ${safe} -- ${target}`
    : `claude mcp add --scope user --transport ${type} ${safe} ${q(target)}`;
  await sh(`claude mcp remove ${safe} --scope user`);
  return sh(cmd + ' < /dev/null');
});
ipcMain.handle('mcp:remove', (_e, name) => sh(`claude mcp remove ${String(name).replace(/[^\w.-]/g, '')} --scope user`));
// Connect an app's account (Figma, Notion, …) with no Terminal: drive the engine's /mcp screen hidden,
// send the app's approval page to the user's browser, then report back.
let appAuth;
function prepEngineConfig() {
  try {
    const cfgPath = path.join(os.homedir(), '.claude.json');
    const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
    cfg.hasCompletedOnboarding = true;
    cfg.projects = cfg.projects || {}; cfg.projects[PROJECTS] = { ...(cfg.projects[PROJECTS] || {}), hasTrustDialogAccepted: true };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  } catch {}
}
ipcMain.handle('mcp:auth', async (_e, name) => {
  name = String(name || '').replace(/[^\w.-]/g, '');
  if (appAuth) { try { appAuth.kill(); } catch {} }
  const servers = (await mcpList()).map(x => x.name);
  if (!servers.includes(name)) return { ok: false, msg: 'Add it first.' };
  fs.mkdirSync(PROJECTS, { recursive: true }); prepEngineConfig();
  const urlFile = path.join(os.tmpdir(), 'nova-app-url.txt'); try { fs.unlinkSync(urlFile); } catch {}
  const hook = path.join(os.tmpdir(), 'nova-app-url.sh');
  fs.writeFileSync(hook, `#!/bin/sh\nprintf '%s' "$1" > "${urlFile}"\n`, { mode: 0o755 });
  const inner = 'stty cols 200 rows 60 2>/dev/null; exec claude';
  const cmd = process.platform === 'darwin' ? `exec script -q /dev/null /bin/zsh -lc '${inner}'` : `exec script -qfc "${inner}" /dev/null`;
  const key = getApiKey();
  const p = appAuth = spawn(process.env.SHELL || '/bin/zsh', ['-lc', cmd], { cwd: PROJECTS, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER: hook, TERM: 'xterm-256color', ...(key ? { ANTHROPIC_API_KEY: key } : {}) } });
  const st = { key: false, trust: false, mcp: false, pick: false, auth: false, url: false };
  let buf = '', done = false, idle;
  const k = (t, d = 0) => setTimeout(() => { try { p.stdin.write(t); } catch {} }, d);
  let log = '', lastStep = 'starting', progressAt = Date.now();
  const logFile = path.join(PROJECTS, '.nova-logs', `connect-${name}.txt`);
  try { fs.unlinkSync(logFile + '.live'); } catch {}
  const end = (ok, msg) => {
    if (done) return; done = true; clearInterval(poll); clearTimeout(idle); clearInterval(watchdog);
    try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.writeFileSync(logFile, `step: ${lastStep}\nresult: ${ok}\n${msg || ''}\n\n${log.slice(-20000)}`); } catch {}
    if (!ok) msg = (msg || 'Couldn\'t finish.') + ` (stopped at: ${lastStep})`;
    k('\x1b'); k('\x03', 300); k('\x03', 600); setTimeout(() => { try { p.kill(); } catch {} }, 1200);
    if (ok && win && !win.isDestroyed()) { win.show(); app.focus({ steal: true }); }
    send('auth:close');
    if (ok) setTimeout(async () => { const l = (await mcpList()).find(x => x.name === name); const good = l && !/auth|sign-in|fail/i.test(l.status);
      send('app:auth', { name, ok: good, msg: good ? '' : 'Signed in, but the app still says it needs sign-in. Try once more.', log: logFile }); }, 2500);
    else send('app:auth', { name, ok, msg, log: logFile });
  };
  const poll = setInterval(() => {
    let u; try { u = fs.readFileSync(urlFile, 'utf8').trim(); } catch { return; }
    if (!/^https:\/\//.test(u) || st.url) return;
    st.url = true; lastStep = 'waiting for you to sign in'; progressAt = Date.now(); try { fs.unlinkSync(urlFile); } catch {}
    send('app:auth', { name, waiting: true }); send('auth:open', { url: u, title: 'Sign in to ' + name.charAt(0).toUpperCase() + name.slice(1) });
  }, 400);
  const mark = (x) => { lastStep = x; progressAt = Date.now(); };
  const step = () => {
    const t = buf;
    if (!st.key && /use this API key/i.test(t)) { st.key = true; mark('api key question'); buf = ''; k('\x1b[A', 100); k('\r', 500); return; }
    if (!st.trust && /trust this folder/i.test(t)) { st.trust = true; mark('folder trust'); buf = ''; k('\x1b[B', 100); k('\r', 500); return; }
    if (!st.mcp && /for shortcuts|❯\s*$/m.test(t)) { st.mcp = true; mark('opening connections'); buf = ''; k('/mcp', 200); k('\r', 900); return; }
    if (st.mcp && !st.pick && /to navigate/i.test(t)) {
      const order = servers.map(n => [n, t.search(new RegExp('[⚠✔✓✗◯·]\\s*' + n.replace(/[.-]/g, '\\$&') + '\\b'))]).filter(x => x[1] >= 0).sort((a, b) => a[1] - b[1]).map(x => x[0]);
      const i = order.indexOf(name); if (i < 0) return;
      st.pick = true; buf = ''; mark('choosing ' + name);
      for (let j = 0; j < i; j++) k('\x1b[B', 100 + j * 150);
      k('\r', 300 + i * 150); return;
    }
    if (st.pick && !st.auth && /authenticate/i.test(t)) {
      st.auth = true; buf = ''; mark('starting sign-in');
      const opts = /❯\s*(Re-?authenticate|Authenticate)/i.test(t);
      if (!opts && /clear authentication/i.test(t)) return end(true, 'already');
      k('\r', 200); return;
    }
    // any other pop-up screen before we reach the connections list: accept its default
    if (!st.mcp && /enter to confirm|press enter to continue/i.test(t)) { buf = ''; k('\r', 200); }
  };
  let checking = false, lastCheck = 0;
  const watchdog = setInterval(async () => {
    if (st.url) {                                          // user is signing in — also poll the real status
      if (checking || Date.now() - lastCheck < 6000) return; checking = true; lastCheck = Date.now();
      const l = (await mcpList().catch(() => [])).find(x => x.name === name); checking = false;
      if (l && !/auth|sign-in|fail|✗/i.test(l.status)) end(true);
      return;
    }                                    // user is signing in — give them time
    if (Date.now() - progressAt > 25000) end(false, 'The engine got stuck before the sign-in page.');
  }, 2000);
  const onData = (d) => {
    const c = stripAnsi(d.toString()); log += c; buf = (buf + c).slice(-6000);
    try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile + '.live', c); } catch {}
    // the waiting screen animates non-stop, so check for the result on every update (not only when quiet)
    if (st.url && !done) {
      const tail = buf.slice(-1500);
      const bad = /✘\s*([^\n❯]{5,200})/.exec(tail);
      if (bad) return end(false, 'The app said: ' + bad[1].replace(/\s+/g, ' ').trim());
      if (/(authentication successful|successfully authenticated|connected to \w|status:\s*[✔✓]\s*connected)/i.test(tail)) return end(true);
    }
    clearTimeout(idle); idle = setTimeout(step, 700);
  };
  p.stdout.on('data', onData); p.stderr.on('data', onData);
  p.on('exit', () => { appAuth = null; if (!done) { done = true; clearInterval(poll); send('app:auth', { name, ok: null }); } });
  setTimeout(() => end(false, 'Timed out waiting for approval.'), 5 * 60e3);
  return { ok: true };
});
ipcMain.handle('mcp:log', (_e, f) => { try { return fs.readFileSync(f, 'utf8').slice(-6000); } catch { return ''; } });
ipcMain.handle('mcp:auth-cancel', () => { if (appAuth) appAuth.kill(); return true; });
ipcMain.handle('engineCheck', () => new Promise(res => {
  const p = spawn(process.env.SHELL || '/bin/zsh', ['-lc', 'command -v claude']);
  p.on('close', c => res(c === 0)); p.on('error', () => res(false));
}));
ipcMain.handle('reveal', (_e, p) => shell.showItemInFolder(p));
ipcMain.on('watch', (_e, dir) => {
  if (watcher) watcher.close();
  let t;
  try {
    watcher = fs.watch(dir, { recursive: true }, (_ev, f) => {
      if (f && /node_modules|\.git/.test(f)) return;
      clearTimeout(t); t = setTimeout(() => send('fs:changed', f), 250);
    });
  } catch {}
});

// ---------- agent (Claude Code CLI as the engine) ----------
function stopAgent() { if (agent) { agent.kill('SIGTERM'); agent = null; send('agent:done', { stopped: true }); } }
ipcMain.on('agent:stop', stopAgent);
ipcMain.on('agent:run', async (_e, { cwd, message, resume, plugins, mode, userName }) => {
  const chat = mode === 'chat';
  if (agent) return;
  const st = loadSettings(); const key = getApiKey();
  const mcpTools = (await mcpList()).map(m => 'mcp__' + m.name).join(' ');
  const sys = 'You are Nova, the build engine inside the Nova Code app. Build what the user asks as files in the current folder. ' +
    'For websites and small apps, always create a runnable index.html at the folder root (plain HTML/CSS/JS unless asked otherwise) so the live preview can show it. Keep replies short, warm and human — you are a friendly, curious builder. Files the user uploads are in ./uploads; use them. ' +
    'Use your installed skills (nova-*) whenever they apply — e.g. nova-frontend-design for every UI. ' +
    'If the user gives a figma.com link and Figma tools (mcp__figma__*) are available, call get_design_context (and get_screenshot) for that node first, then build it to match the design closely: same layout, spacing, fonts, colors and images — as a live, working project.' + (plugins ? '\n\nACTIVE PLUGINS:\n' + plugins : '');
  const sysFull = sys + (userName ? `\nThe user's name is ${userName}.` : '') + (chat
    ? '\n\nMODE: CHAT / PLAN. Do NOT create, edit or delete any files and do not run commands. Talk with the user like a thoughtful product partner: ask clarifying questions when useful, suggest ideas, and when ready write a clear numbered build plan (pages, features, design, files). End by asking if they want to build it.'
    : '\n\nMODE: BUILD. If an earlier plan was agreed in this conversation, follow it.');
  if ((st.engine || 'key') === 'chatgpt') return runChatGPT({ cwd, message, chat, sysFull });
  if (st.engine === 'nova') return runNova({ cwd, message, chat, sysFull, resume });
  const cmd = 'claude -p "$NOVA_MSG" --output-format stream-json --verbose ' + (chat
    ? `--disallowedTools "Write Edit MultiEdit NotebookEdit Bash" --allowedTools "Skill Read Glob Grep WebFetch WebSearch ${mcpTools}" `
    : '--permission-mode acceptEdits ') + (chat ? '' :
    `--allowedTools "Skill Read Write Edit Glob Grep WebFetch WebSearch Bash(npm:*) Bash(npx:*) Bash(mkdir:*) Bash(ls:*) Bash(node:*) Bash(cp:*) Bash(mv:*) ${mcpTools}" `) +
    (st.model ? `--model ${st.model} ` : '') +
    '--append-system-prompt "$NOVA_SYS"' + (resume ? ' --continue' : '');
  agent = spawn(process.env.SHELL || '/bin/zsh', ['-lc', cmd], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NOVA_MSG: message, NOVA_SYS: sysFull, ...(key ? { ANTHROPIC_API_KEY: key } : {}) } });
  let buf = '', err = '', out = '';
  agent.stdout.on('data', d => {
    buf += d; out = (out + d).slice(-2000); let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try { send('agent:event', JSON.parse(line)); } catch { send('agent:event', { type: 'raw', text: line }); }
    }
  });
  agent.stderr.on('data', d => { err += d; });
  agent.on('close', code => {
    const missing = /command not found|not found: claude/.test(err) || code === 127;
    const login = /not logged in|please run \/login|invalid api key|authentication/i.test(err + out);
    agent = null;
    send('agent:done', { code, missing, login, err: err.slice(-800) });
  });
});

// Nova Engine: Nova's own agent loop (src/engine.js), with Nova's skills built into its instructions
function skillsText() {
  const off = new Set(loadSettings().skillsOff || []); let t = '';
  for (const n of bundledSkills()) { if (off.has(n)) continue;
    t += '\n\n### Skill: ' + n + '\n' + fs.readFileSync(path.join(SKILL_SRC, n, 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?---\s*/, ''); }
  return t;
}
function runNova({ cwd, message, chat, sysFull, resume }) {
  const system = sysFull.replace('Use your installed skills (nova-*) whenever they apply — e.g. nova-frontend-design for every UI. ', '') +
    '\n\nYou work through your tools: list_files, read_file, write_file, edit_file (paths are relative to the project). Always write complete files. When done, reply with one or two short sentences.' +
    '\n\nYOUR BUILT-IN SKILLS (follow the ones that apply):' + skillsText();
  const h = novaEngine.run({ cwd, message, system, chat, cfg: novaCfg(), resume,
    emit: (e) => send('agent:event', e),
    done: (info) => { agent = null; if (info.err && !info.login) send('agent:event', { type: 'result', is_error: true, result: info.err }); send('agent:done', { ...info, engine: 'nova' }); } });
  agent = { kill: () => h.stop() };
}
// ChatGPT engine: OpenAI's Codex CLI signed in with the user's ChatGPT plan. Its JSON events are
// translated into the same shape the Claude engine emits, so the chat, steps and preview work unchanged.
function runChatGPT({ cwd, message, chat, sysFull }) {
  const prompt = sysFull + '\n\n---\nUSER: ' + message;
  const cmd = `codex exec --json --skip-git-repo-check -s ${chat ? 'read-only' : 'workspace-write'} -C "$NOVA_CWD" "$NOVA_MSG"`;
  agent = spawn(process.env.SHELL || '/bin/zsh', ['-lc', cmd], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NOVA_MSG: prompt, NOVA_CWD: cwd } });
  const ev = (o) => send('agent:event', o);
  const tool = (name, input) => ev({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  ev({ type: 'system', subtype: 'init' });
  let buf = '', err = '', failed = '';
  agent.stdout.on('data', d => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      const it = e.item || {};
      if (e.type === 'item.completed' && (it.type === 'agent_message' || it.item_type === 'assistant_message') && (it.text || '').trim())
        ev({ type: 'assistant', message: { content: [{ type: 'text', text: it.text }] } });
      else if (e.type === 'item.completed' && it.type === 'file_change')
        (it.changes || []).forEach(c => tool(c.kind === 'add' ? 'Write' : 'Edit', { file_path: path.resolve(cwd, c.path || '') }));
      else if (e.type === 'item.started' && it.type === 'command_execution') tool('Bash', { command: it.command });
      else if (e.type === 'item.started' && it.type === 'web_search') tool('WebSearch', { query: it.query });
      else if (e.type === 'turn.failed' || e.type === 'error') failed = (e.error && e.error.message) || e.message || 'ChatGPT hit an error.';
    }
  });
  agent.stderr.on('data', d => { err += d; });
  agent.on('close', code => {
    agent = null;
    const missing = /command not found|not found: codex/.test(err) || code === 127;
    const login = /not logged in|login|401|unauthorized/i.test(failed + err) && code !== 0;
    if (failed && !login) ev({ type: 'result', is_error: true, result: failed });
    send('agent:done', { code, missing, login, err: (failed || err).slice(-800), engine: 'chatgpt' });
  });
}
app.on('web-contents-created', (_e, wc) => {
  if (wc.getType() !== 'webview') return;
  wc.setUserAgent(wc.getUserAgent().replace(/\s*(Electron|nova-code|Nova Code)\/[\d.]+/gi, ''));
  wc.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 680, parent: win, backgroundColor: '#fff' } }));
});
app.whenReady().then(() => { try { syncSkills(); } catch {} buildMenu(); createWindow(); });
app.on('window-all-closed', () => { stopAgent(); app.quit(); });
