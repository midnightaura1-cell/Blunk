const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { spawn } = require('child_process');

let win, watcher, agent;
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
const sh = (cmd) => new Promise(res => { let out = ''; const p = spawn(process.env.SHELL || '/bin/zsh', ['-lc', cmd]);
  p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d); p.on('close', c => res({ ok: c === 0, out })); p.on('error', e => res({ ok: false, out: String(e) })); });
ipcMain.handle('figma:status', async () => {
  const r = await sh('claude mcp list'); const line = r.out.split('\n').find(l => /^figma/i.test(l.trim())) || '';
  return { added: !!line, connected: /✓|connected/i.test(line) && !/needs auth|failed|✗/i.test(line), line: line.trim() };
});
ipcMain.handle('figma:connect', async (_e, mode) => {
  await sh('claude mcp remove figma --scope user');
  const url = mode === 'desktop' ? 'http://127.0.0.1:3845/mcp' : 'https://mcp.figma.com/mcp';
  const r = await sh(`claude mcp add --scope user --transport http figma ${url}`);
  if (r.ok && mode !== 'desktop' && process.platform === 'darwin') {
    // sign-in to Figma happens once inside Claude Code's /mcp screen
    spawn('osascript', ['-e', 'tell application "Terminal" to activate', '-e', 'tell application "Terminal" to do script "clear; echo \"✦ Nova: type /mcp, press Enter, choose figma, then Authenticate. Close this window when done.\"; claude"']);
  }
  return r;
});
ipcMain.handle('figma:disconnect', () => sh('claude mcp remove figma --scope user'));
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
ipcMain.on('agent:run', (_e, { cwd, message, resume, plugins }) => {
  if (agent) return;
  const sys = 'You are Nova, the build engine inside the Nova Code app. Build what the user asks as files in the current folder. ' +
    'For websites and small apps, always create a runnable index.html at the folder root (plain HTML/CSS/JS unless asked otherwise) so the live preview can show it. Keep replies short, warm and human — you are a friendly, curious builder. Files the user uploads are in ./uploads; use them. ' +
    'If the user gives a figma.com link and Figma tools (mcp__figma__*) are available, call get_design_context (and get_screenshot) for that node first, then build it to match the design closely: same layout, spacing, fonts, colors and images — as a live, working project.' + (plugins ? '\n\nACTIVE PLUGINS:\n' + plugins : '');
  const cmd = 'claude -p "$NOVA_MSG" --output-format stream-json --verbose --permission-mode acceptEdits ' +
    '--allowedTools "Read Write Edit Glob Grep Bash(npm:*) Bash(npx:*) Bash(mkdir:*) Bash(ls:*) Bash(node:*) mcp__figma" ' +
    '--append-system-prompt "$NOVA_SYS"' + (resume ? ' --continue' : '');
  agent = spawn(process.env.SHELL || '/bin/zsh', ['-lc', cmd], { cwd, env: { ...process.env, NOVA_MSG: message, NOVA_SYS: sys } });
  let buf = '', err = '';
  agent.stdout.on('data', d => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try { send('agent:event', JSON.parse(line)); } catch { send('agent:event', { type: 'raw', text: line }); }
    }
  });
  agent.stderr.on('data', d => { err += d; });
  agent.on('close', code => {
    const missing = /command not found|not found: claude/.test(err) || code === 127;
    agent = null;
    send('agent:done', { code, missing, err: err.slice(-800) });
  });
});

app.whenReady().then(() => { buildMenu(); createWindow(); });
app.on('window-all-closed', () => { stopAgent(); app.quit(); });
