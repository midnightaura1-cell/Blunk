/* global monaco, require */
const N = window.nova;
const $ = (s) => document.querySelector(s);
const S = { root: null, open: new Set(), busy: false, known: new Set(), pending: [], mode: localStorage.getItem('nova:mode') || 'build', user: null };
const base = (p) => p.replace(/\/+$/, '').split('/').pop();
const view = $('#view');

// ---------- project ----------
async function setProject(dir) {
  if (!dir) return;
  S.root = dir; S.open = new Set([dir]); S.known = new Set();
  localStorage.setItem('nova:last', dir);
  $('#proj-name').textContent = '— ' + base(dir);
  N.watch(dir);
  await renderTree(true); await loadPreview();
}
async function newProject() {
  const name = await ask('Project name'); if (!name) return;
  setProject(await N.newProject(name));
}
async function openProject() { setProject(await N.openFolder()); }

function ask(label) {
  return new Promise(res => {
    const row = document.createElement('div'); row.className = 'node'; row.style.padding = '4px 10px'; row.style.height = 'auto';
    row.innerHTML = `<input placeholder="${label}" style="width:100%;background:#000;color:#fff;border:1px solid #fff;border-radius:6px;padding:6px 8px;outline:none;font:inherit">`;
    const tree = $('#tree'); tree.prepend(row);
    const inp = row.querySelector('input'); inp.focus();
    const done = (v) => { row.remove(); res(v); };
    inp.onkeydown = e => { if (e.key === 'Enter') done(inp.value.trim()); if (e.key === 'Escape') done(null); };
    inp.onblur = () => done(inp.value.trim() || null);
  });
}

// ---------- tree ----------
async function renderTree(first) {
  if (!S.root) return;
  const frag = document.createDocumentFragment();
  const walk = async (dir, depth) => {
    let items; try { items = await N.readDir(dir); } catch { return; }
    for (const it of items) {
      const open = S.open.has(it.path);
      const row = document.createElement('div');
      row.className = 'node' + (!first && !S.known.has(it.path) ? ' fresh' : '');
      S.known.add(it.path);
      row.style.paddingLeft = (10 + depth * 13) + 'px';
      row.innerHTML = `<span class="tw">${it.isDir ? (open ? '▾' : '▸') : ''}</span><span class="ic">${it.isDir ? '▢' : '◇'}</span><span class="nm"></span>`;
      row.querySelector('.nm').textContent = it.name; row.title = it.path;
      row.onclick = () => it.isDir ? (open ? S.open.delete(it.path) : S.open.add(it.path), renderTree()) : showFile(it.path);
      frag.appendChild(row);
      if (it.isDir && open) await walk(it.path, depth + 1);
    }
  };
  await walk(S.root, 0);
  const tree = $('#tree'); tree.innerHTML = '';
  if (!frag.childNodes.length) tree.innerHTML = '<div class="empty"><p>Empty project.<br>Tell Nova what to build →</p></div>';
  else tree.appendChild(frag);
}

// ---------- file viewer (Monaco) ----------
let editor;
require.config({ paths: { vs: '../../node_modules/monaco-editor/min/vs' } });
window.MonacoEnvironment = { getWorkerUrl: () => '../../node_modules/monaco-editor/min/vs/base/worker/workerMain.js' };
require(['vs/editor/editor.main'], () => {
  monaco.editor.defineTheme('nova', { base: 'vs-dark', inherit: true, rules: [], colors: { 'editor.background': '#000000', 'editor.lineHighlightBackground': '#0d0d0d', 'editorLineNumber.foreground': '#444444' } });
  editor = monaco.editor.create($('#v-editor'), { theme: 'nova', readOnly: true, automaticLayout: true, fontSize: 13, fontFamily: 'Menlo, monospace', minimap: { enabled: false } });
});
const LANG = { js: 'javascript', ts: 'typescript', json: 'json', html: 'html', css: 'css', md: 'markdown', py: 'python', swift: 'swift', sh: 'shell' };
async function showFile(p) {
  if (!editor) return;
  const text = await N.readFile(p).catch(e => '// cannot open: ' + e.message);
  const ext = p.split('.').pop().toLowerCase();
  editor.setModel(monaco.editor.createModel(text, LANG[ext] || 'plaintext'));
  $('#v-name').textContent = base(p); $('#viewer').classList.remove('hidden');
}
$('#v-close').onclick = () => $('#viewer').classList.add('hidden');
$('#viewer').onclick = (e) => { if (e.target.id === 'viewer') $('#viewer').classList.add('hidden'); };

// ---------- preview ----------
let devUrl = null;
async function loadPreview() {
  if (!S.root) return;
  const idx = S.root + '/index.html';
  const url = devUrl || (await N.exists(idx) ? 'file://' + idx : null);
  $('#blank').classList.toggle('hidden', !!url);
  $('#p-url').textContent = devUrl ? devUrl.replace(/^https?:\/\//, '') : url ? 'nova.local/' + base(S.root) + '/index.html' : 'nova.local';
  if (!url) { $('#p-title').textContent = 'Start Page'; $('#p-fav').textContent = '✦'; }
  if (url) { if (view.getURL && view.getURL() === url) view.reload(); else view.src = url; }
}
$('#p-reload').onclick = loadPreview;
$('#p-back').onclick = () => view.canGoBack() && view.goBack();
$('#p-fwd').onclick = () => view.canGoForward() && view.goForward();
$('#p-safari').onclick = () => { const u = view.getURL?.(); if (u && u !== 'about:blank') N.openSafari(u); };
$('#p-reveal').onclick = () => S.root && N.reveal(S.root + '/');

function engine(on) {
  $('#engine').classList.toggle('on', on); $('#progress').classList.toggle('on', on);
  mood(on ? 'busy' : 'happy'); setState(on ? 'building something for you…' : 'awake · listening');
  if (!on) setTimeout(() => mood(''), 2500);
  if (!on) { const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
}

// ---------- chat ----------
const chat = $('#chat');
function add(cls, text, html) {
  chat.querySelector('.hello')?.remove();
  const d = document.createElement('div'); d.className = cls;
  if (html) d.innerHTML = html; else d.textContent = text;
  chat.appendChild(d); chat.scrollTop = chat.scrollHeight; return d;
}
const esc = (s) => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function describe(tool, input = {}) {
  const f = input.file_path ? base(input.file_path) : '';
  switch (tool) {
    case 'Write': return ['✓ created', f];
    case 'Edit': case 'MultiEdit': return ['✎ edited', f];
    case 'Read': return ['◦ reading', f];
    case 'Bash': return ['$', (input.command || '').slice(0, 80)];
    case 'Glob': case 'Grep': return ['◦ searching', input.pattern || ''];
    case 'TodoWrite': return ['☰ planning', 'steps'];
    default: return ['•', tool];
  }
}

async function send(text) {
  text = text.trim(); if (!text || S.busy) return;
  if (!S.root) setProject(await N.newProject(text.split(/\s+/).slice(0, 3).join(' ')));
  while (!S.root) await new Promise(r => setTimeout(r, 50));
  const files = S.pending.splice(0); renderChips();
  const u = add('msg user', text);
  if (files.length) {
    const a = document.createElement('div'); a.className = 'att';
    files.forEach(f => a.insertAdjacentHTML('beforeend', /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name) ? `<img src="file://${encodeURI(f.abs)}">` : `<span>${esc(f.name)}</span>`));
    u.appendChild(a);
    text += '\n\nI uploaded these files (look at them): ' + files.map(f => f.rel).join(', ');
  }
  $('#prompt').value = ''; showTyping();
  S.busy = true; $('#b-send').disabled = true; $('#b-stop').classList.remove('hidden');
  $('#engine-file').textContent = 'thinking…';
  S.runMode = S.mode;
  if (S.mode === 'chat') { mood('busy'); setState('thinking with you…'); } else engine(true);
  const key = 'nova:conv:' + S.root;
  N.run({ cwd: S.root, message: text, resume: !!localStorage.getItem(key), plugins: pluginText(), mode: S.mode, userName: S.user?.name });
  localStorage.setItem(key, '1');
}
N.on('agent:event', (ev) => {
  if (ev.type !== 'system') hideTyping();
  if (ev.type === 'assistant' && ev.message?.content) {
    for (const c of ev.message.content) {
      if (c.type === 'text' && c.text.trim()) say(c.text.trim());
      if (c.type === 'tool_use') {
        const [verb, what] = describe(c.name, c.input);
        add('step', '', `${esc(verb)} <b>${esc(what)}</b>`);
        $('#engine-file').textContent = `${verb} ${what}`;
        const m = /localhost:(\d+)/.exec(c.input?.command || ''); if (m) devUrl = 'http://localhost:' + m[1];
      }
    }
  } else if (ev.type === 'result' && ev.is_error && !/not logged in|\/login/i.test(ev.result || '')) add('step err', String(ev.result || 'The build hit an error.'));
  else if (ev.type === 'raw') add('step', ev.text);
});
N.on('agent:done', ({ missing, stopped, code, err }) => {
  S.busy = false; $('#b-send').disabled = false; $('#b-stop').classList.add('hidden');
  hideTyping();
  if (missing) say( 'Nova needs its engine (Claude Code). In Terminal run:\n\nnpm install -g @anthropic-ai/claude-code\nclaude\n\nLog in once, then come back and try again.'); 
  if (missing) $('#heart').classList.remove('alive');
  else if (stopped) add('step err', '■ stopped');
  else if (code && err && !/not logged in|\/login/i.test(err)) add('step err', err.trim().split('\n').slice(-3).join('\n'));
  if (S.runMode === 'chat') { mood('happy'); setTimeout(() => mood(''), 2000); setState('awake · listening'); if (!stopped && !missing) offerBuild(); } else engine(false);
  renderTree(); setTimeout(loadPreview, 300);
});
N.on('fs:changed', () => { renderTree(); if (!S.busy) loadPreview(); else clearTimeout(S.t), S.t = setTimeout(loadPreview, 1200); });

$('#composer').onsubmit = (e) => { e.preventDefault(); send($('#prompt').value); };
$('#prompt').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send($('#prompt').value); } };
$('#b-stop').onclick = () => N.stop();
document.querySelectorAll('.ideas button').forEach(b => b.onclick = () => send('Build ' + b.textContent));

// ---------- buttons / menu / resizing ----------
['#b-new', '#e-new'].forEach(s => $(s).onclick = newProject);
['#b-open', '#e-open'].forEach(s => $(s).onclick = openProject);
$('#b-refresh').onclick = () => renderTree();
N.on('menu:new', newProject); N.on('menu:open', openProject); N.on('menu:reload', loadPreview);
document.querySelectorAll('.split').forEach(sp => {
  sp.onmousedown = (e) => {
    e.preventDefault(); const el = $('#' + sp.dataset.left); const x0 = e.clientX, w0 = el.offsetWidth;
    view.style.pointerEvents = 'none';
    const mv = (ev) => { el.style.width = Math.max(170, Math.min(800, w0 + ev.clientX - x0)) + 'px'; };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); view.style.pointerEvents = ''; };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  };
});

(async () => { const last = localStorage.getItem('nova:last'); if (last && await N.exists(last)) setProject(last); })();

// keep the preview's page size in sync with its panel (Electron webview quirk)
new ResizeObserver(() => {
  const r = $('#stage').getBoundingClientRect();
  view.style.width = Math.floor(r.width) + 'px'; view.style.height = Math.floor(r.height) + 'px';
}).observe($('#stage'));


// ================= v2: Nova is alive =================
const face = $('#face');
function mood(m) { face.classList.remove('busy', 'happy'); if (m) face.classList.add(m); }
function setState(t) { $('#agent-state').textContent = t; }
let typingEl = null;
function showTyping() { hideTyping(); typingEl = document.createElement('div'); typingEl.className = 'typing'; typingEl.innerHTML = '<i></i><i></i><i></i>'; chat.appendChild(typingEl); chat.scrollTop = chat.scrollHeight; }
function hideTyping() { typingEl?.remove(); typingEl = null; }
// type text out like a human
const queue = []; let typingNow = false;
// Light Markdown, rendered the way Claude's replies read: paragraphs, **bold**, *italics*, `code`, lists, headings, code blocks
function md(src) {
  const e = (t) => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const inline = (t) => e(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  const out = []; const parts = String(src).split(/```[\w-]*\n?/);
  parts.forEach((part, i) => {
    if (i % 2) { out.push(`<pre><code>${e(part.replace(/\n$/, ''))}</code></pre>`); return; }
    part.split(/\n{2,}/).forEach(block => {
      const lines = block.split('\n').filter(l => l.trim()); if (!lines.length) return;
      if (lines.every(l => /^\s*[-•*]\s+/.test(l))) out.push('<ul>' + lines.map(l => `<li>${inline(l.replace(/^\s*[-•*]\s+/, ''))}</li>`).join('') + '</ul>');
      else if (lines.every(l => /^\s*\d+[.)]\s+/.test(l))) out.push('<ol>' + lines.map(l => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('') + '</ol>');
      else if (/^#{1,4}\s/.test(lines[0])) { out.push(`<h4>${inline(lines[0].replace(/^#+\s*/, ''))}</h4>`); if (lines.length > 1) out.push(`<p>${lines.slice(1).map(inline).join('<br>')}</p>`); }
      else out.push(`<p>${lines.map(inline).join('<br>')}</p>`);
    });
  });
  return out.join('');
}
function say(text) { queue.push(text); if (!typingNow) pump(); }
async function pump() {
  typingNow = true;
  while (queue.length) {
    const text = queue.shift(); const el = add('msg nova caret' + (S.busy && S.runMode === 'chat' ? ' planning' : ''), '');
    const words = text.split(/(\s+)/);
    for (const w of words) { el.textContent += w; chat.scrollTop = chat.scrollHeight; await new Promise(r => setTimeout(r, Math.min(70, 12 + w.length * 6) * (/[.!?]$/.test(w) ? 4 : 1))); }
    el.classList.remove('caret'); el.classList.add('md'); el.innerHTML = md(text);
  }
  typingNow = false;
}
async function typeInto(el, text, speed = 38) { el.classList.add('caret'); for (const ch of text) { el.textContent += ch; await new Promise(r => setTimeout(r, speed + (ch === '.' ? 260 : ch === ',' ? 120 : 0))); } el.classList.remove('caret'); }
// eyes follow the cursor
addEventListener('mousemove', (e) => {
  const r = face.getBoundingClientRect(); const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const d = Math.hypot(dx, dy) || 1; const k = Math.min(1.8, d / 80);
  face.querySelectorAll('.eye i').forEach(i => i.style.transform = `translate(${dx / d * k}px, ${dy / d * k}px)`);
  poke();
});
// natural blinking
(function blink() { setTimeout(() => { if (!face.classList.contains('asleep')) { face.classList.add('blink'); setTimeout(() => face.classList.remove('blink'), 140); if (Math.random() < .25) setTimeout(() => { face.classList.add('blink'); setTimeout(() => face.classList.remove('blink'), 120); }, 260); } blink(); }, 2200 + Math.random() * 4200); })();
// falls asleep when ignored, wakes when you come back
let idleT;
function poke() {
  clearTimeout(idleT);
  if (face.classList.contains('asleep') && S.awake) { face.classList.remove('asleep'); setState('oh — you\'re back · listening'); setTimeout(() => !S.busy && setState('awake · listening'), 2500); }
  idleT = setTimeout(() => { if (!S.busy) { face.classList.add('asleep'); setState('dozing… move to wake me'); } }, 120000);
}
addEventListener('keydown', poke);
// the wake-up moment
async function wake() {
  const h = new Date().getHours(); const tod = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  await new Promise(r => setTimeout(r, 900));
  setState('stretching…'); face.classList.remove('asleep'); face.classList.add('blink');
  await new Promise(r => setTimeout(r, 250)); face.classList.remove('blink');
  await new Promise(r => setTimeout(r, 200)); face.classList.add('blink'); await new Promise(r => setTimeout(r, 120)); face.classList.remove('blink');
  S.awake = true; mood('happy'); setTimeout(() => mood(''), 2000); poke();
  const alive = await N.engineCheck().catch(() => false);
  $('#heart').classList.toggle('alive', alive); $('#heart').title = alive ? 'Engine connected' : 'Engine not found — install Claude Code';
  setState(alive ? 'awake · listening' : 'awake · engine not connected');
  const g = $('#greet'), sub = $('#greet-sub');
  const first = (S.user?.name || '').split(' ')[0];
  if (g) { await typeInto(g, first ? `…mm. ${tod}, ${first}. I'm Nova.` : `…mm. ${tod}. I'm Nova.`); if (sub) await typeInto(sub, 'Chat with me to plan an idea, or switch to Build and I\'ll make it. Drop in images or files anytime.', 14); }
}

// ================= uploads =================
function renderChips() {
  const c = $('#chips'); c.innerHTML = '';
  S.pending.forEach((f, i) => {
    const d = document.createElement('div'); d.className = 'chip';
    d.innerHTML = (/\.(png|jpe?g|gif|webp|svg)$/i.test(f.name) ? `<img src="file://${encodeURI(f.abs)}">` : `<span class="fi">◇</span>`) + `<span></span><button title="Remove">✕</button>`;
    d.children[1].textContent = f.name; d.querySelector('button').onclick = () => { S.pending.splice(i, 1); renderChips(); };
    c.appendChild(d);
  });
}
async function ensureProject() { if (!S.root) await setProject(await N.newProject('my-project')); return S.root; }
async function addFiles(list) { if (!list.length) return; S.pending.push(...list); renderChips(); say(list.length === 1 ? `Got it — ${list[0].name}. What should I do with it?` : `Got ${list.length} files. What should I do with them?`); }
$('#b-attach').onclick = async () => addFiles(await N.pickFiles(await ensureProject()));
const comp = $('#composer');
['dragenter', 'dragover'].forEach(t => comp.addEventListener(t, e => { e.preventDefault(); comp.classList.add('drop'); }));
['dragleave', 'drop'].forEach(t => comp.addEventListener(t, () => comp.classList.remove('drop')));
comp.addEventListener('drop', async e => { e.preventDefault(); const fs = [...e.dataTransfer.files]; if (fs.length) addFiles(await N.importPaths(await ensureProject(), fs)); });
$('#prompt').addEventListener('paste', async e => {
  const imgs = [...e.clipboardData.items].filter(i => i.type.startsWith('image/')); if (!imgs.length) return;
  e.preventDefault(); const root = await ensureProject(); const out = [];
  for (const it of imgs) { const f = it.getAsFile(); out.push(await N.importBytes(root, `pasted-${Date.now()}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, new Uint8Array(await f.arrayBuffer()))); }
  addFiles(out);
});

// ================= plugins =================
const BUILTIN = [
  { id: 'motion', ico: '〰', name: 'Motion & Animations', desc: 'Smooth, delightful animations everywhere', text: 'Add tasteful CSS/JS animations, transitions and micro-interactions to everything you build.' },
  { id: 'mobile', ico: '▯', name: 'Mobile First', desc: 'Looks perfect on phones', text: 'Design mobile-first and fully responsive; test layouts at 375px wide.' },
  { id: 'bw', ico: '◐', name: 'Black & White Style', desc: 'Match Nova\'s monochrome look', text: 'Use a strict black and white monochrome visual style with elegant typography.' },
  { id: 'tailwind', ico: '≋', name: 'Tailwind CSS', desc: 'Style with Tailwind via CDN', text: 'Use Tailwind CSS via its CDN script for styling.' },
  { id: 'three', ico: '△', name: '3D (Three.js)', desc: 'Add 3D scenes and objects', text: 'When visuals help, use Three.js (from a CDN) for 3D scenes.' },
  { id: 'charts', ico: '▥', name: 'Charts & Data', desc: 'Beautiful charts with Chart.js', text: 'Use Chart.js from a CDN for any charts or data visualisation.' },
  { id: 'game', ico: '◈', name: 'Game Engine', desc: 'Canvas games with good controls', text: 'For games, use an HTML5 canvas game loop with keyboard and touch controls, score and restart.' },
  { id: 'seo', ico: '⌕', name: 'SEO & Sharing', desc: 'Meta tags, titles, social cards', text: 'Include proper title, meta description, Open Graph tags and semantic HTML.' },
  { id: 'save', ico: '⬒', name: 'Save Data', desc: 'Remember user data with localStorage', text: 'Persist user data in localStorage so nothing is lost on reload.' }
];
const plugState = () => JSON.parse(localStorage.getItem('nova:plugins') || '{"on":{},"custom":[]}');
const savePlug = (st) => { localStorage.setItem('nova:plugins', JSON.stringify(st)); updatePlugCount(); };
const allPlugins = () => [...BUILTIN, ...plugState().custom];
function pluginText() { const st = plugState(); return allPlugins().filter(p => st.on[p.id]).map(p => `- ${p.name}: ${p.text}`).join('\n'); }
function updatePlugCount() { const n = Object.values(plugState().on).filter(Boolean).length; const t = $('#plug-count'); t.textContent = n ? `⧉ ${n} on` : ''; t.title = 'Plugins active — manage in Integrations'; }
function renderPlugins() {
  const st = plugState(); const L = $('#pl-list'); L.innerHTML = '';
  allPlugins().forEach(p => {
    const d = document.createElement('div'); d.className = 'plug';
    d.innerHTML = `<div class="ico"></div><div class="tx"><b></b><small></small></div><div class="sw ${st.on[p.id] ? 'on' : ''}"></div>`;
    d.querySelector('.ico').textContent = p.ico || '⧉'; d.querySelector('b').textContent = p.name; d.querySelector('small').textContent = p.desc || p.text;
    d.querySelector('.sw').onclick = (e) => { const s2 = plugState(); s2.on[p.id] = !s2.on[p.id]; savePlug(s2); e.target.classList.toggle('on', s2.on[p.id]); };
    L.appendChild(d);
  });
}

$('#pl-close').onclick = () => $('#plugins').classList.add('hidden');
$('#plugins').onclick = (e) => { if (e.target.id === 'plugins') $('#plugins').classList.add('hidden'); };
$('#pl-save').onclick = () => {
  const name = $('#pl-name').value.trim(), text = $('#pl-text').value.trim(); if (!name || !text) return;
  const st = plugState(); const id = 'c' + Date.now(); st.custom.push({ id, name, text, ico: '✦', desc: text }); st.on[id] = true; savePlug(st);
  $('#pl-name').value = ''; $('#pl-text').value = ''; renderPlugins();
};
updatePlugCount();

// ================= Safari behaviour =================
view.addEventListener('did-start-loading', () => { const p = $('#progress'); if (p.classList.contains('on')) return; p.className = ''; void p.offsetWidth; p.className = 'load'; });
view.addEventListener('did-stop-loading', () => { const p = $('#progress'); if (!p.classList.contains('on')) p.className = 'done'; });
view.addEventListener('page-title-updated', (e) => { $('#p-title').textContent = e.title || base(S.root || 'Untitled'); });
view.addEventListener('page-favicon-updated', (e) => { const u = e.favicons?.[0]; $('#p-fav').innerHTML = u ? `<img src="${u}">` : '✦'; });
view.addEventListener('did-stop-loading', () => { setTimeout(() => { const t = view.getTitle?.(); if (S.root && view.getURL() !== 'about:blank' && (!t || t.startsWith('file:') || t.endsWith('.html'))) $('#p-title').textContent = base(S.root); }, 100); });

// ================= Figma =================
async function figmaRefresh() {
  const st = await N.figmaStatus().catch(() => ({}));
  const el = $('#fg-status');
  el.textContent = st.connected ? 'Connected — paste any Figma link and Nova builds it' : st.added ? 'Added — finish sign-in: in Terminal type /mcp → figma → Authenticate' : 'Not connected — Nova can build straight from your Figma designs';
  el.classList.toggle('ok', !!st.connected);
  $('#fg-off').classList.toggle('hidden', !st.added); $('#fg-remote').textContent = st.added ? 'Reconnect' : 'Connect';
  $('#figma-pill').classList.toggle('hidden', !st.connected);
  S.figma = !!st.connected; return st;
}
async function figmaConnect(mode) {
  $('#fg-status').textContent = 'connecting…';
  const r = await N.figmaConnect(mode);
  if (!r.ok) { $('#fg-status').textContent = 'Could not connect: ' + (r.out || '').trim().split('\n').pop(); return; }
  say(mode === 'desktop'
    ? 'Figma desktop linked. Open the Figma desktop app → Preferences → turn on "Dev Mode MCP Server". Then paste a Figma link and I\'ll build it.'
    : 'Connecting Figma…');
  if (mode !== 'desktop') N.mcpAuth('figma');
  setTimeout(figmaRefresh, 1500);
}
$('#fg-remote').onclick = () => figmaConnect('remote');
$('#fg-desktop').onclick = () => figmaConnect('desktop');
$('#fg-off').onclick = async () => { await N.figmaDisconnect(); figmaRefresh(); };

addEventListener('focus', () => { if (document.querySelector('#v-integ.on')) figmaRefresh(); });
// notice Figma links in the prompt
$('#prompt').addEventListener('input', () => {
  const v = $('#prompt').value;
  if (/figma\.com\/(design|file|proto)\//.test(v) && !S.figmaHinted) {
    S.figmaHinted = true;
    say(S.figma ? 'Ooh, a Figma design. Send it and I\'ll build it to match — layout, fonts, colors, everything.' : 'That\'s a Figma link! Connect Figma first (⧉ Plugins → Figma → Connect) so I can see the actual design.');
  }
});
setTimeout(figmaRefresh, 4000);

// ================= Settings: account, AI model, MCP =================
const MODELS = [
  { id: 'opus', name: 'Claude Opus', desc: 'Most capable — best for big apps and hard problems' },
  { id: 'sonnet', name: 'Claude Sonnet', desc: 'Fast and smart — great default for most builds' },
  { id: 'haiku', name: 'Claude Haiku', desc: 'Fastest and lightest — quick edits and small pages' },
  { id: '', name: 'Engine default', desc: 'Let Claude Code pick its default model' }
];
const MCP_PRESETS = [
  { name: 'figma', ico: '◐', title: 'Figma', desc: 'Read your Figma designs and build them', type: 'http', target: 'https://mcp.figma.com/mcp', auth: true },
  { name: 'playwright', ico: '◎', title: 'Browser (Playwright)', desc: 'Nova can open, click and test pages in a real browser', type: 'stdio', target: 'npx -y @playwright/mcp@latest' },
  { name: 'context7', ico: '▤', title: 'Context7 Docs', desc: 'Up-to-date docs for any library while building', type: 'stdio', target: 'npx -y @upstash/context7-mcp' },
  { name: 'notion', ico: '▣', title: 'Notion', desc: 'Use your Notion pages as specs and content', type: 'http', target: 'https://mcp.notion.com/mcp', auth: true },
  { name: 'linear', ico: '◇', title: 'Linear', desc: 'Build from your Linear issues', type: 'http', target: 'https://mcp.linear.app/mcp', auth: true },
  { name: 'memory', ico: '◌', title: 'Memory', desc: 'Nova remembers facts across builds', type: 'stdio', target: 'npx -y @modelcontextprotocol/server-memory' }
];
function openSettings(tab = 'acct') {
  $('#settings').classList.remove('hidden');
  document.querySelectorAll('.stabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  document.querySelectorAll('.spane').forEach(p => p.classList.toggle('hidden', p.id !== 't-' + tab));
  if (tab === 'acct') refreshAccount(); if (tab === 'model') renderModels(); if (tab === 'mcp') renderMcp();
}
$('#b-settings').onclick = () => openSettings();
$('#st-close').onclick = () => $('#settings').classList.add('hidden');
$('#settings').onclick = (e) => { if (e.target.id === 'settings') $('#settings').classList.add('hidden'); };
document.querySelectorAll('.stabs button').forEach(b => b.onclick = () => openSettings(b.dataset.t));
$('#model-pill').onclick = () => openSettings('model');

// account
async function refreshAccount() {
  if (typeof paintEngine === 'function') paintEngine();
  const el = $('#acct-status'); el.textContent = 'checking the engine…'; el.classList.remove('ok');
  const st = await N.accountStatus();
  el.textContent = st.ok ? `Connected ✓ (${st.how}) — Nova is ready to build` : st.missing ? 'Not installed yet — click Sign in and Nova sets it up' : 'Not connected yet — click Sign in';
  el.classList.toggle('ok', st.ok); $('#heart').classList.toggle('alive', st.ok);
  setState(st.ok ? 'awake · listening' : 'awake · needs sign-in');
  return st;
}
async function engineSignIn() {
  const eng = await N.engine();
  if (eng === 'key') { openSettings('acct'); return; }
  if (eng === 'nova') { openSettings('acct'); const c = await N.novaConfig(); if (c.provider === 'local') novaSetupLocal(); return; }
  $('#acct-status').textContent = 'Signing in…';
  say(eng === 'chatgpt' ? 'Connecting your ChatGPT account — sign in in the window that opens. No credits are used; it runs on your ChatGPT plan.' : 'Connecting your Claude account — sign in in the window that opens. No credits are used; it runs on your Claude plan.');
  eng === 'chatgpt' ? N.gptLogin() : N.login();
}
$('#acct-login').onclick = engineSignIn;
async function paintEngine() {
  const eng = await N.engine();
  document.querySelectorAll('#st-eng button').forEach(b => b.classList.toggle('on', b.dataset.e === eng));
  $('#acct-login').classList.toggle('hidden', eng === 'key' || eng === 'nova');
  document.querySelectorAll('#t-acct .card.col:not(#nova-set)').forEach(c => c.classList.toggle('hidden', eng !== 'key'));
  $('#nova-set').classList.toggle('hidden', eng !== 'nova'); if (eng === 'nova') paintNova();
  const pill0 = $('#model-pill'); if (pill0 && eng === 'nova') { const c = await N.novaConfig(); pill0.textContent = '✦ Nova · ' + c.model.split(':')[0]; }
  const pill = $('#model-pill'); if (pill && eng === 'chatgpt') pill.textContent = '◈ ChatGPT';
}
document.querySelectorAll('#st-eng button').forEach(b => b.onclick = async () => { await N.setEngine(b.dataset.e); await paintEngine(); const st = await refreshAccount(); if (!st.ok && b.dataset.e !== 'key') engineSignIn(); });
$('#acct-check').onclick = refreshAccount;
$('#acct-save').onclick = async () => { const k = $('#acct-key').value.trim(); if (!k) return; await N.setKey(k); $('#acct-key').value = ''; refreshAccount(); };
$('#acct-clear').onclick = async () => { await N.setKey(''); refreshAccount(); };
addEventListener('focus', () => { if (S.waitLogin) { S.waitLogin = false; refreshAccount().then(st => st.ok && say('You\'re signed in. I\'m fully awake now — what are we building?')); } });

// model
async function renderModels() {
  const cur = (await N.settings()).model; const box = $('#models'); box.innerHTML = '';
  MODELS.forEach(m => {
    const d = document.createElement('div'); d.className = 'model' + (m.id === cur ? ' on' : '');
    d.innerHTML = '<span class="dot"></span><div class="tx"><b></b><small></small></div>';
    d.querySelector('b').textContent = m.name; d.querySelector('small').textContent = m.desc;
    d.onclick = async () => { await N.setModel(m.id); renderModels(); updateModelPill(); };
    box.appendChild(d);
  });
}
async function updateModelPill() { const id = (await N.settings()).model; $('#model-pill').textContent = '◈ ' + (MODELS.find(m => m.id === id)?.name.replace('Claude ', '') || 'Default'); }

// mcp
async function renderMcp() {
  const list = $('#mcp-list'); list.innerHTML = '<small class="note">loading…</small>';
  const servers = await N.mcpList(); list.innerHTML = '';
  if (!servers.length) list.innerHTML = '<small class="note">No MCP servers yet — add one below.</small>';
  servers.forEach(s => {
    const ok = /connected|✓/i.test(s.status) && !/fail|✗|auth/i.test(s.status);
    const d = document.createElement('div'); d.className = 'srv';
    d.innerHTML = `<div class="tx"><b></b><small></small></div><span class="st ${ok ? 'ok' : ''}"></span>${/auth/i.test(s.status) ? '<button class="a">Sign in</button>' : ''}<button class="r">Remove</button>`;
    d.querySelector('b').textContent = s.name; d.querySelector('small').textContent = s.target; d.querySelector('.st').textContent = ok ? '● connected' : s.status.replace(/^[!✗✓]\s*/, '');
    d.querySelector('.r').onclick = async () => { await N.mcpRemove(s.name); renderMcp(); };
    d.querySelector('.a')?.addEventListener('click', () => N.mcpAuth(s.name));
    list.appendChild(d);
  });
  const names = new Set(servers.map(s => s.name)); const pre = $('#mcp-presets'); pre.innerHTML = '';
  MCP_PRESETS.forEach(p => {
    const d = document.createElement('div'); d.className = 'srv';
    d.innerHTML = `<span>${p.ico}</span><div class="tx"><b></b><small></small></div><button>${names.has(p.name) ? 'Added ✓' : '＋ Add'}</button>`;
    d.querySelector('b').textContent = p.title; d.querySelector('small').textContent = p.desc;
    d.querySelector('button').onclick = async (e) => {
      e.target.textContent = 'adding…'; const r = await N.mcpAdd(p);
      if (!r.ok) { e.target.textContent = 'failed'; $('#mcp-msg').textContent = r.out.trim().split('\n').pop(); return; }
      if (p.auth) N.mcpAuth(p.name);
      else say(`${p.title} is connected. I can use it in every build now.`);
      renderMcp();
    };
    pre.appendChild(d);
  });
}
$('#mcp-add').onclick = async () => {
  const name = $('#mcp-name').value.trim(), target = $('#mcp-target').value.trim(), type = $('#mcp-type').value;
  if (!name || !target) { $('#mcp-msg').textContent = 'Name and URL/command are required.'; return; }
  const env = $('#mcp-env').value.split(',').map(x => x.trim()).filter(x => /^\w+=/.test(x));
  $('#mcp-msg').textContent = 'adding…'; const r = await N.mcpAdd({ name, type, target, env });
  $('#mcp-msg').textContent = r.ok ? 'Added ✓' : 'Failed: ' + r.out.trim().split('\n').pop();
  if (r.ok) { $('#mcp-name').value = $('#mcp-target').value = $('#mcp-env').value = ''; renderMcp(); }
};


// friendly sign-in card when the engine says "Not logged in"
N.on('agent:done', ({ login }) => {
  if (!login) return;
  hideTyping(); $('#heart').classList.remove('alive'); setState('awake · needs sign-in');
  const c = document.createElement('div'); c.className = 'login-card';
  c.innerHTML = '<b>✦ I need to sign in before I can build</b><p>My AI engine isn\'t connected yet. Connect it once and I\'m ready.</p><div class="row2"><button class="pill">Connect now</button></div>';
  c.querySelector('button').onclick = () => engineSignIn();
  chat.appendChild(c); chat.scrollTop = chat.scrollHeight;
});
updateModelPill();
setTimeout(async () => { while (!S.user) await new Promise(r => setTimeout(r, 500)); await new Promise(r => setTimeout(r, 6000)); refreshAccount().then(st => { if (!st.ok) say('Heads up: your API key isn\'t working right now. Check it in ⚙ Settings → Engine.'); }); }, 0);


// ================= Chat ⇄ Build =================
function setMode(m) {
  S.mode = m; localStorage.setItem('nova:mode', m);
  $('#mode-ico').textContent = m === 'chat' ? '💬' : '⚒'; $('#mode-name').textContent = m === 'chat' ? 'Chat' : 'Build';
  $('#mode-btn').classList.toggle('chat', m === 'chat');
  document.querySelectorAll('#mode-menu button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  $('#composer').classList.toggle('chat', m === 'chat');
  $('#prompt').placeholder = m === 'chat' ? 'Chat with Nova — plan an idea, ask anything…' : 'Tell Nova what to build…';
}
$('#mode-btn').onclick = (e) => { e.stopPropagation(); $('#mode-menu').classList.toggle('hidden'); };
document.querySelectorAll('#mode-menu button').forEach(b => b.onclick = () => { setMode(b.dataset.m); $('#mode-menu').classList.add('hidden'); $('#prompt').focus(); });
addEventListener('click', (e) => { if (!e.target.closest('.modepick')) $('#mode-menu').classList.add('hidden'); });
$('#prompt').addEventListener('keydown', (e) => { if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); setMode(S.mode === 'chat' ? 'build' : 'chat'); } });
function offerBuild() {
  document.querySelectorAll('.plan-go').forEach(x => x.remove());
  const wait = setInterval(() => { if (typingNow) return; clearInterval(wait);
    const b = document.createElement('button'); b.className = 'plan-go'; b.textContent = '⚒ Build this plan';
    b.onclick = () => { b.remove(); setMode('build'); send('Great — build the plan we just discussed.'); };
    chat.appendChild(b); chat.scrollTop = chat.scrollHeight; }, 200);
}

// ================= Sign in / Register =================
let authMode = 'in';
function setAuthMode(m) {
  authMode = m; document.querySelectorAll('.auth-tabs button').forEach(b => b.classList.toggle('on', b.dataset.a === m));
  $('.auth-tabs').classList.toggle('up', m === 'up');
  document.querySelectorAll('.up-only').forEach(e => e.classList.toggle('hidden', m !== 'up'));
  $('#a-go').textContent = m === 'up' ? 'Create account' : 'Sign in';
  $('#auth-sub').textContent = m === 'up' ? 'Create your Nova account — it takes 10 seconds.' : 'Welcome back. Sign in to start building.';
  $('#a-pw').autocomplete = m === 'up' ? 'new-password' : 'current-password';
  if (typeof pickAuthEngine === 'function') pickAuthEngine(S.authEngine);
  $('#a-err').textContent = ''; (m === 'up' ? $('#a-name') : $('#a-email')).focus();
}
document.querySelectorAll('.auth-tabs button').forEach(b => b.onclick = () => setAuthMode(b.dataset.a));
S.authEngine = localStorage.getItem('nova:engine') || 'nova';
function pickAuthEngine(e) {
  S.authEngine = e; localStorage.setItem('nova:engine', e);
  document.querySelectorAll('#a-eng button').forEach(b => b.classList.toggle('on', b.dataset.e === e));
  showKeyField(e === 'key');
}
document.querySelectorAll('#a-eng button').forEach(b => b.onclick = () => pickAuthEngine(b.dataset.e));
function showKeyField(on) { on = on && S.authEngine === 'key'; $('#a-key-f').classList.toggle('hidden', !on); $('#a-key-note').classList.toggle('hidden', !on); if (on && authMode === 'in') $('#a-key').focus(); }
$('#a-getkey').onclick = (e) => { e.preventDefault(); N.openSafari('https://console.anthropic.com/settings/keys'); };
$('#a-eye').onclick = () => { const p = $('#a-pw'); p.type = p.type === 'password' ? 'text' : 'password'; $('#a-eye').textContent = p.type === 'password' ? 'show' : 'hide'; };
$('#a-pw').addEventListener('input', () => {
  const v = $('#a-pw').value; let sc = 0;
  if (v.length >= 8) sc++; if (/[A-Z]/.test(v) && /[a-z]/.test(v)) sc++; if (/\d/.test(v)) sc++; if (/[^\w]/.test(v) || v.length >= 14) sc++;
  document.querySelectorAll('.pw-meter i').forEach((i, n) => i.classList.toggle('on', n < sc));
  $('#pw-label').textContent = v ? ['too short', 'weak', 'okay', 'good', 'strong'][sc] : '';
});
function authError(msg) { const e = $('#a-err'); e.textContent = msg; e.classList.remove('shake'); void e.offsetWidth; e.classList.add('shake'); }
$('#auth-form').onsubmit = async (e) => {
  e.preventDefault(); const go = $('#a-go'); go.disabled = true;
  const data = { name: $('#a-name').value, email: $('#a-email').value, password: $('#a-pw').value, apiKey: S.authEngine === 'key' ? $('#a-key').value.trim() : '', engine: S.authEngine };
  go.textContent = 'Checking…';
  const r = authMode === 'up' ? await N.register(data) : await N.signIn(data);
  go.disabled = false; setAuthMode(authMode);
  if (r.needKey) { S.needKey = true; showKeyField(true); }
  if (r.error) return authError(r.error);
  $('#a-key').value = '';
  localStorage.setItem('nova:hasAccount', '1'); enterApp(r.user, authMode === 'up');
};
function enterApp(user, isNew) {
  S.user = user; $('#a-pw').value = '';
  $('#auth').classList.add('gone'); setTimeout(() => $('#auth').classList.add('hidden'), 650);
  fillProfile(); setMode(S.mode); wake();
  setTimeout(async () => { const st = await refreshAccount(); if (!st.ok) engineSignIn(); }, 1800);
  if (isNew) setTimeout(() => say(`Welcome to Nova Code, ${user.name.split(' ')[0]}! Try 💬 Chat to plan an idea together, then hit ⚒ Build this plan.`), 5500);
}
function fillProfile() {
  if (!S.user) return;
  $('#me-av').textContent = S.user.name.trim()[0]?.toUpperCase() || 'N';
  $('#me-name').textContent = S.user.name; $('#me-email').textContent = S.user.email;
  $('#me-since').textContent = 'Member since ' + new Date(S.user.created).toLocaleDateString();
}
$('#me-out').onclick = async () => { await N.signOut(); location.reload(); };
(async () => {
  const u = await N.session();
  if (u) { $('#auth').classList.add('hidden'); enterApp(u, false); }
  else setAuthMode(localStorage.getItem('nova:hasAccount') ? 'in' : 'up');
})();
N.on('noop', () => {});

N.on('login:status', (t) => { $('#acct-status').textContent = t; });
N.on('login:approving', () => say('I opened Claude in your browser. Click Authorize there — I\'ll bring you straight back here when it\'s done.'));
N.on('login:log', (t) => { S.loginLog = t; });
N.on('login:stuck', (t) => {
  const c = document.createElement('div'); c.className = 'msg nova login-card';
  c.innerHTML = '<b>The sign-in page didn\'t open</b><small>Here is what the engine said. Send this screen to Claude so it can fix it — or paste an API key in Settings → Engine.</small><pre style="white-space:pre-wrap;max-height:200px;overflow:auto;font-size:11px;background:#000;border:1px solid #333;border-radius:8px;padding:8px"></pre><div class="row2"><button class="pill ghost">Copy text</button><button class="pill">Try again</button></div>';
  c.querySelector('pre').textContent = (t || S.loginLog || '(nothing printed — is the engine installed?)').trim();
  const [cp, again] = c.querySelectorAll('button');
  cp.onclick = () => { navigator.clipboard.writeText(c.querySelector('pre').textContent); cp.textContent = 'Copied ✓'; };
  again.onclick = () => { c.remove(); $('#acct-login').click(); };
  $('#chat').appendChild(c); $('#chat').scrollTop = 1e9;
});
N.on('login:need-code', () => {
  const c = document.createElement('div'); c.className = 'msg nova login-card';
  c.innerHTML = '<b>Almost there</b><small>Copy the code shown on the sign-in page and paste it here.</small><div class="row2"><input placeholder="Paste code" style="flex:1;background:#000;color:#fff;border:1px solid #444;border-radius:8px;padding:8px"><button class="pill">Connect</button></div>';
  const inp = c.querySelector('input'); const go = () => { if (inp.value.trim()) { N.loginCode(inp.value); c.remove(); say('Got it — finishing sign-in…'); } };
  c.querySelector('button').onclick = go; inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  $('#chat').appendChild(c); $('#chat').scrollTop = 1e9; inp.focus();
});
N.on('login:done', async (r) => {
  const st = await refreshAccount();
  if (st && st.ok) say('You\'re signed in. I\'m fully awake now — what are we building?');
  else if (r && r.msg) say(r.msg + ' You can try again, or paste an API key in Settings → Engine.');
});

// ---------- in-app sign-in panel (no Safari) ----------
(() => {
  const sheet = $('#authsheet'), v = $('#as-view');
  const close = () => { sheet.classList.add('hidden'); try { v.stop(); } catch {} };
  N.on('auth:open', ({ url, title }) => {
    $('#as-title').textContent = title || 'Sign in'; $('#as-host').textContent = new URL(url).host;
    sheet.classList.remove('hidden'); v.src = url;
  });
  N.on('auth:close', () => setTimeout(close, 900));
  v.addEventListener('did-start-loading', () => $('#as-prog').classList.add('on'));
  v.addEventListener('did-stop-loading', () => $('#as-prog').classList.remove('on'));
  v.addEventListener('did-navigate', (e) => {
    try { const u = new URL(e.url); $('#as-host').textContent = u.host;
      if (/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) { $('#as-title').textContent = 'Linked ✓'; setTimeout(close, 1200); } } catch {}
  });
  $('#as-close').onclick = () => { close(); N.mcpAuthCancel(); N.loginCancel && N.loginCancel(); };
})();

// ---------- Nova Engine setup ----------
async function paintNova() {
  const c = await N.novaConfig();
  document.querySelectorAll('#nv-prov button').forEach(b => b.classList.toggle('on', b.dataset.p === c.provider));
  $('#nv-model').value = c.model;
  $('#nv-local').classList.toggle('hidden', c.provider !== 'local'); $('#nv-cloud').classList.toggle('hidden', c.provider === 'local');
  if (c.provider === 'local') {
    const l = await N.novaLocal(); const st = $('#nv-local-st');
    st.textContent = l.running && l.hasModel ? '✓ Ready — the AI runs on this Mac. Free, private, works offline.' : l.running ? 'AI runtime is running — the model still needs downloading.' : 'Not set up yet.';
    $('#nv-setup').classList.toggle('hidden', l.running && l.hasModel); $('#nv-setup').textContent = l.running ? 'Download the model' : 'Set up free AI on this Mac';
  } else {
    $('#nv-key').placeholder = c.provider === 'openai' ? 'sk-… (platform.openai.com)' : 'sk-ant-… (console.anthropic.com)';
    $('#nv-cloud-st').textContent = c.hasKey ? '✓ Key saved — Nova Engine is ready.' : 'Paste a key to use this provider (pay per use).';
  }
}
document.querySelectorAll('#nv-prov button').forEach(b => b.onclick = async () => { await N.novaSet({ provider: b.dataset.p }); await paintNova(); refreshAccount(); });
$('#nv-model-save').onclick = async () => { await N.novaSet({ model: $('#nv-model').value }); paintNova(); refreshAccount(); };
$('#nv-key-save').onclick = async () => { await N.novaSet({ key: $('#nv-key').value }); $('#nv-key').value = ''; paintNova(); refreshAccount(); };
async function novaSetupLocal() {
  const btn = $('#nv-setup'), st = $('#nv-local-st'); btn.disabled = true;
  let l = await N.novaLocal();
  if (!l.running) { st.textContent = 'Installing the free AI runtime…'; const r = await N.novaInstall(); if (!r.ok) { st.textContent = r.msg; btn.disabled = false; return; } }
  l = await N.novaLocal();
  if (!l.hasModel) {
    st.textContent = 'Downloading Nova\'s AI model…'; $('#nv-bar').classList.remove('hidden');
    say('I\'m downloading my own AI brain onto your Mac. It\'s a one-time download — after that I build for free, even offline.');
    const r = await N.novaPull(); $('#nv-bar').classList.add('hidden');
    if (!r.ok) { st.textContent = 'Download failed: ' + r.msg; btn.disabled = false; return; }
  }
  btn.disabled = false; await paintNova(); const a = await refreshAccount();
  if (a.ok) say('My own engine is ready ✦ I\'m running fully on your Mac now — no credits. What should we build?');
}
$('#nv-setup').onclick = novaSetupLocal;
N.on('nova:progress', (p) => {
  const st = $('#nv-local-st'); if (!st) return;
  if (p.total) { const pc = Math.round(100 * (p.completed || 0) / p.total); st.textContent = `Downloading Nova's AI model… ${pc}%  (${(p.completed / 1e9).toFixed(1)} / ${(p.total / 1e9).toFixed(1)} GB)`; $('#nv-bar i').style.width = pc + '%'; }
  else if (p.status) st.textContent = p.status;
});
