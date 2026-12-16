const { app, BrowserWindow, ipcMain, dialog, Menu, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { spawn } = require('child_process');
const novaEngine = require('./engine');

// ---------- built-in Node.js ----------
// Nova ships its own Node.js (bundled at build time). Every command Nova runs — the ChatGPT engine,
// app connections, npm/npx — uses it first, and global installs go to Nova's own folder (no admin rights).
const NODE_DIR = app.isPackaged ? path.join(process.resourcesPath, 'node') : path.join(__dirname, '..', 'runtime', 'node');
const NPM_HOME = path.join(app.getPath('userData'), 'npm-global');
const hasNode = fs.existsSync(path.join(NODE_DIR, 'bin', 'node'));
const EXTRA_PATH = [...(hasNode ? [path.join(NODE_DIR, 'bin')] : []), path.join(NPM_HOME, 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
const shellEnv = () => ({ NPM_CONFIG_PREFIX: NPM_HOME });
// login shells can rewrite PATH from the user's profile, so put Nova's paths in front inside the command itself
const withNova = (cmd) => `export PATH=${EXTRA_PATH.map(p => "'" + p.replace(/'/g, "'\\''") + "'").join(':')}:"$PATH"; export NPM_CONFIG_PREFIX='${NPM_HOME.replace(/'/g, "'\\''")}'; ${cmd}`;

let win, watcher, agent;
// ---------- settings (model, API key encrypted with macOS Keychain via safeStorage) ----------
const SETTINGS = () => path.join(app.getPath('userData'), 'nova-settings.json');
function loadSettings() { try { return JSON.parse(fs.readFileSync(SETTINGS(), 'utf8')); } catch { return {}; } }
function saveSettings(s) { fs.writeFileSync(SETTINGS(), JSON.stringify(s, null, 2)); }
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
// Nova accounts. The AI engine is chosen per account: 'nova' (Nova Engine) or 'chatgpt' (ChatGPT plan).
const encKey = (k) => safeStorage.encryptString(k).toString('base64');
const normEngine = (e) => e === 'chatgpt' ? 'chatgpt' : 'nova';
function startSession(u) { const s = loadSettings(); s.session = u.email; s.engine = normEngine(u.engine); delete s.key; saveSettings(s); return { user: pub(u), engine: s.engine }; }
ipcMain.handle('auth:session', () => { const s = loadSettings(); const u = readUsers()[s.session]; if (!u) return null; if (s.engine !== normEngine(s.engine)) { s.engine = normEngine(s.engine); saveSettings(s); } return pub(u); });
ipcMain.handle('auth:register', async (_e, { name, email, password, engine }) => {
  engine = normEngine(engine);
  email = String(email || '').trim().toLowerCase(); name = String(name || '').trim();
  if (!name) return { error: 'Please enter your name.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'Please enter a valid email.' };
  if (String(password || '').length < 8) return { error: 'Password must be at least 8 characters.' };
  if (readUsers()[email]) return { error: 'An account with this email already exists — sign in instead.' };
  const users = readUsers(); const salt = crypto.randomBytes(16).toString('hex');
  users[email] = { name, email, salt, hash: hashPw(password, salt), created: Date.now(), engine }; writeUsers(users);
  return startSession(users[email]);
});
ipcMain.handle('auth:login', async (_e, { email, password, engine }) => {
  email = String(email || '').trim().toLowerCase(); const users = readUsers(); const u = users[email];
  if (!u) return { error: 'No account with that email. Create one first.' };
  const a = Buffer.from(hashPw(String(password || ''), u.salt), 'hex'), b = Buffer.from(u.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { error: 'Wrong password. Try again.' };
  u.engine = normEngine(engine || u.engine); delete u.key; writeUsers(users);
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
ipcMain.handle('engine:get', () => normEngine(loadSettings().engine));
ipcMain.handle('engine:set', (_e, eng) => {
  if (!['chatgpt', 'nova'].includes(eng)) return false;
  const s = loadSettings(); s.engine = eng; saveSettings(s);
  const users = readUsers(); if (s.session && users[s.session]) { users[s.session].engine = eng; writeUsers(users); }
  return true;
});

// ---------- Skills: bundled playbooks + the user's own, built into Nova Engine's instructions ----------
const SKILL_SRC = path.join(__dirname, 'skills');
const SKILL_DST = path.join(app.getPath('userData'), 'skills');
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
function syncSkills() { /* skills are read directly by Nova Engine */ }
ipcMain.handle('skills:toggle', (_e, id, on) => {
  const s = loadSettings(); const off = new Set(s.skillsOff || []);
  if (bundledSkills().includes(id)) { on ? off.delete(id) : off.add(id); s.skillsOff = [...off]; saveSettings(s); }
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
const sh = (cmd) => new Promise(res => { let out = ''; const p = spawn(process.env.SHELL || '/bin/zsh', ['-lc', withNova(cmd)], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d); p.on('close', c => res({ ok: c === 0, out })); p.on('error', e => res({ ok: false, out: String(e) })); });
ipcMain.handle('figma:status', async () => {
  const l = (await mcpList()).find(x => x.name === 'figma');
  return { added: !!l, connected: !!l && l.status === 'connected', line: l ? l.status : '' };
});
ipcMain.handle('figma:connect', async (_e, mode) => {
  const inst = await ensureCodex(); if (!inst.ok) return { ok: false, out: inst.msg };
  await sh('codex mcp remove figma < /dev/null');
  const url = mode === 'desktop' ? 'http://127.0.0.1:3845/mcp' : 'https://mcp.figma.com/mcp';
  const r = await connectFlow('figma', `codex mcp add figma --url ${url}`);
  return { ok: r.ok || r.waiting, out: r.out || '' };
});
ipcMain.handle('figma:disconnect', () => sh('codex mcp remove figma < /dev/null'));
ipcMain.handle('settings:get', () => { const s = loadSettings(); return { model: s.model || '', hasKey: !!s.key }; });
ipcMain.handle('settings:model', (_e, model) => { const s = loadSettings(); s.model = model; saveSettings(s); return true; });
ipcMain.handle('account:status', async () => {
  const eng = normEngine(loadSettings().engine);
  if (eng === 'chatgpt') {
    const r = await sh('codex login status < /dev/null');
    if (/command not found|not found: codex/i.test(r.out)) return { ok: false, how: 'ChatGPT', missing: true };
    return /logged in/i.test(r.out) && !/not logged in/i.test(r.out) ? { ok: true, how: 'ChatGPT plan' } : { ok: false, how: 'ChatGPT' };
  }
  const c = novaCfg();
  if (c.provider === 'local') { const l = await novaEngine.localStatus(c.model);
    return l.running && l.hasModel ? { ok: true, how: 'Nova Engine · ' + c.model + ' on this Mac' } : { ok: false, how: 'Nova Engine', local: l }; }
  return c.key ? { ok: true, how: 'Nova Engine · ' + c.model } : { ok: false, how: 'Nova Engine', needKey: true };
});
const stripAnsi = (t) => t.replace(/\x1b\[\d*[CG]/g, ' ').replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b[()][A-Z0-9]/g, '');
async function ensureCodex(status) {
  if ((await sh('command -v codex')).ok) return { ok: true };
  status && status('Installing the ChatGPT engine (one time, ~30 s)…');
  const r = await sh('npm install -g @openai/codex 2>&1');
  return r.ok ? { ok: true } : { ok: false, msg: 'Could not install the ChatGPT engine: ' + r.out.trim().split('\n').pop() };
}
let gptLogin;
ipcMain.handle('chatgpt:login', async () => {
  if (gptLogin) { try { gptLogin.kill(); } catch {} }
  send('login:status', 'Preparing the ChatGPT engine…');
  const inst = await ensureCodex((t) => send('login:status', t));
  if (!inst.ok) { send('login:done', { ok: false, msg: inst.msg }); return false; }
  send('login:status', 'Opening ChatGPT sign-in…');
  const p = gptLogin = spawn(process.env.SHELL || '/bin/zsh', ['-lc', withNova('codex login')], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BROWSER: '/usr/bin/true' } });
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
ipcMain.handle('account:cancel', () => { if (gptLogin) gptLogin.kill(); return true; });
// ---------- App connections (MCP), managed with the ChatGPT engine's connection manager ----------
async function mcpList() {
  const r = await sh('codex mcp list --json < /dev/null 2>/dev/null');
  let arr = []; try { arr = JSON.parse(r.out.slice(r.out.indexOf('['))); } catch { return []; }
  return arr.map(x => ({ name: x.name, target: (x.transport && (x.transport.url || [x.transport.command, ...(x.transport.args || [])].join(' '))) || '',
    status: !x.enabled ? 'disabled' : x.auth_status === 'not_logged_in' ? 'needs sign-in' : 'connected' }));
}
ipcMain.handle('mcp:list', () => mcpList());
let appAuth;
function connectFlow(name, cmd) {
  // runs `codex mcp add|login`; its sign-in link opens in Nova's panel; the result comes back as app:auth
  if (appAuth) { try { appAuth.kill(); } catch {} }
  return new Promise(resolve => {
    const p = appAuth = spawn(process.env.SHELL || '/bin/zsh', ['-lc', withNova(cmd)], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BROWSER: '/usr/bin/true' } });
    let out = '', opened = false;
    const on = (d) => { out += stripAnsi(d.toString()); const m = /(https:\/\/\S+authori[sz]e\S*|https:\/\/\S+oauth\S*)/i.exec(out);
      if (m && !opened) { opened = true; send('app:auth', { name, waiting: true }); send('auth:open', { url: m[1], title: 'Sign in to ' + name.charAt(0).toUpperCase() + name.slice(1) }); resolve({ ok: true, waiting: true }); } };
    p.stdout.on('data', on); p.stderr.on('data', on);
    const timer = setTimeout(() => { try { p.kill(); } catch {} }, 10 * 60e3);
    p.on('exit', async (code) => {
      clearTimeout(timer); appAuth = null; if (opened) send('auth:close');
      const l = (await mcpList()).find(x => x.name === name); const good = !!l && l.status === 'connected';
      if (good && opened && win && !win.isDestroyed()) { win.show(); app.focus({ steal: true }); }
      if (opened || !good) send('app:auth', { name, ok: good, msg: good ? '' : (out.trim().split('\n').filter(x => !/WARNING/.test(x)).pop() || 'Sign-in did not finish.') });
      resolve({ ok: good, out });
    });
  });
}
const q = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";
ipcMain.handle('mcp:add', async (_e, { name, type, target, env }) => {
  const inst = await ensureCodex(); if (!inst.ok) return { ok: false, out: inst.msg };
  const safe = String(name).replace(/[^\w.-]/g, '');
  await sh(`codex mcp remove ${safe} < /dev/null`);
  const envs = (env || []).filter(Boolean).map(e => '--env ' + q(e)).join(' ');
  const cmd = type === 'stdio' ? `codex mcp add ${safe} ${envs} -- ${target}` : `codex mcp add ${safe} --url ${q(target)}`;
  const r = await connectFlow(safe, cmd);
  return { ok: r.ok || !!r.waiting, waiting: !!r.waiting, out: r.out || '' };
});
ipcMain.handle('mcp:remove', (_e, name) => sh(`codex mcp remove ${String(name).replace(/[^\w.-]/g, '')} < /dev/null`));
ipcMain.handle('mcp:auth', async (_e, name) => { name = String(name || '').replace(/[^\w.-]/g, ''); connectFlow(name, `codex mcp login ${name}`); return { ok: true }; });
ipcMain.handle('mcp:log', () => '');
ipcMain.handle('mcp:auth-cancel', () => { if (appAuth) appAuth.kill(); return true; });
ipcMain.handle('engineCheck', async () => true);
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

// ---------- agent: Nova Engine (default) or the ChatGPT engine ----------
function stopAgent() { if (agent) { agent.kill('SIGTERM'); agent = null; send('agent:done', { stopped: true }); } }
ipcMain.on('agent:stop', stopAgent);
ipcMain.on('agent:run', async (_e, { cwd, message, resume, plugins, mode, userName }) => {
  const chat = mode === 'chat';
  if (agent) return;
  const st = loadSettings();
  const sys = 'You are Nova, the build engine inside the Nova Code app. Build what the user asks as files in the current folder. ' +
    'For websites and small apps, always create a runnable index.html at the folder root (plain HTML/CSS/JS unless asked otherwise) so the live preview can show it. Keep replies short, warm and human — you are a friendly, curious builder. Files the user uploads are in ./uploads; use them. ' +
    'If the user gives a figma.com link and Figma tools are available, read that design first, then build it to match closely: same layout, spacing, fonts, colors and images — as a live, working project.' + (plugins ? '\n\nACTIVE PLUGINS:\n' + plugins : '');
  const sysFull = sys + (userName ? `\nThe user's name is ${userName}.` : '') + (chat
    ? '\n\nMODE: CHAT / PLAN. Do NOT create, edit or delete any files and do not run commands. Talk with the user like a thoughtful product partner: ask clarifying questions when useful, suggest ideas, and when ready write a clear numbered build plan (pages, features, design, files). End by asking if they want to build it.'
    : '\n\nMODE: BUILD. If an earlier plan was agreed in this conversation, follow it.');
  if (normEngine(st.engine) === 'chatgpt') return runChatGPT({ cwd, message, chat, sysFull });
  return runNova({ cwd, message, chat, sysFull, resume });
});

// Nova Engine: Nova's own agent loop (src/engine.js), with Nova's skills built into its instructions
function skillsText() {
  const off = new Set(loadSettings().skillsOff || []); let t = '';
  for (const n of bundledSkills()) { if (off.has(n)) continue;
    t += '\n\n### Skill: ' + n + '\n' + fs.readFileSync(path.join(SKILL_SRC, n, 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?---\s*/, ''); }
  try { for (const n of fs.readdirSync(SKILL_DST)) { const f = path.join(SKILL_DST, n, 'SKILL.md'); if (fs.existsSync(f)) t += '\n\n### Skill: ' + n + '\n' + fs.readFileSync(f, 'utf8').replace(/^---[\s\S]*?---\s*/, ''); } } catch {}
  return t;
}
function runNova({ cwd, message, chat, sysFull, resume }) {
  const system = sysFull +
    '\n\nYou work through your tools: list_files, read_file, write_file, edit_file (paths are relative to the project). Always write complete files. When done, reply with one or two short sentences.' +
    '\n\nYOUR BUILT-IN SKILLS (follow the ones that apply):' + skillsText();
  const h = novaEngine.run({ cwd, message, system, chat, cfg: novaCfg(), resume,
    emit: (e) => send('agent:event', e),
    done: (info) => { agent = null; if (info.err && !info.login) send('agent:event', { type: 'result', is_error: true, result: info.err }); send('agent:done', { ...info, engine: 'nova' }); } });
  agent = { kill: () => h.stop() };
}
// ChatGPT engine: OpenAI's Codex CLI signed in with the user's ChatGPT plan. Its JSON events are
// translated into Nova's event shape, so the chat, steps and preview work unchanged.
function runChatGPT({ cwd, message, chat, sysFull }) {
  const prompt = sysFull + '\n\n---\nUSER: ' + message;
  const cmd = `codex exec --json --skip-git-repo-check -s ${chat ? 'read-only' : 'workspace-write'} -C "$NOVA_CWD" "$NOVA_MSG"`;
  agent = spawn(process.env.SHELL || '/bin/zsh', ['-lc', withNova(cmd)], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NOVA_MSG: prompt, NOVA_CWD: cwd } });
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
