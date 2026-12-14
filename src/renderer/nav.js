/* App shell: rail navigation, Home, Projects, Skills, Integrations */
(() => {
  const VIEWS = ['home', 'work', 'projects', 'skills', 'integ'];
  const NAMES = { home: 'Home', work: 'Build', projects: 'Projects', skills: 'Skills', integ: 'Connect' };
  let cur = null;
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ago = (t) => { const m = (Date.now() - t) / 60000; return m < 1 ? 'just now' : m < 60 ? `${m | 0} min ago` : m < 1440 ? `${(m / 60) | 0} h ago` : `${(m / 1440) | 0} d ago`; };

  // move Plugins/Figma and MCP into Integrations (handlers stay attached)
  const pbox = $('#plugins .pbox'); pbox.querySelector('.vhead')?.remove();
  [...pbox.children].forEach(c => $('#i-plug').appendChild(c));
  [...$('#t-mcp').children].forEach(c => $('#i-mcp').appendChild(c));
  $('#t-mcp').remove(); $('#plugins').remove();
  $('#figma-card').classList.add('hidden');           // Figma now lives in the Apps grid
  ['#mcp-list', '#mcp-presets', '#mcp-auth'].forEach(s => $(s)?.classList.add('hidden'));
  document.querySelectorAll('#i-mcp .sub').forEach(e => e.remove());

  // ---------- Apps (real connections) ----------
  const L = (bg, inner, fg = '#fff') => `<svg viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="${bg}"/>${inner.replace(/FG/g, fg)}</svg>`;
  const APPS = [
    { name: 'figma', title: 'Figma', desc: 'Build straight from your Figma designs and frames.', type: 'http', target: 'https://mcp.figma.com/mcp', auth: true,
      logo: L('#1e1e1e', '<circle cx="23" cy="20" r="4" fill="#1abcfe"/><path d="M13 28a4 4 0 0 1 4-4h4v4a4 4 0 0 1-8 0z" fill="#0acf83"/><path d="M17 16h4v8h-4a4 4 0 0 1 0-8z" fill="#a259ff"/><path d="M17 8h4v8h-4a4 4 0 0 1 0-8z" fill="#f24e1e"/><path d="M21 8h4a4 4 0 0 1 0 8h-4z" fill="#ff7262"/>') },
    { name: 'notion', title: 'Notion', desc: 'Use your Notion pages as specs, copy and content.', type: 'http', target: 'https://mcp.notion.com/mcp', auth: true,
      logo: L('#fff', '<path d="M13 11h9l6 1v17l-6 1h-9z" fill="none" stroke="#000" stroke-width="2"/><path d="M16 15v11M16 15l7 11M23 15v11" stroke="#000" stroke-width="2" fill="none"/>') },
    { name: 'linear', title: 'Linear', desc: 'Turn your Linear issues into finished features.', type: 'http', target: 'https://mcp.linear.app/mcp', auth: true,
      logo: L('#5e6ad2', '<circle cx="20" cy="20" r="10" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M12 22l6 6M11 18l11 11M13 14l13 13" stroke="#fff" stroke-width="2"/>') },
    { name: 'supabase', title: 'Supabase', desc: 'Real databases, sign-in and storage for your apps.', type: 'http', target: 'https://mcp.supabase.com/mcp', auth: true,
      logo: L('#1c1c1c', '<path d="M22 8L11 23h9l-2 9 11-15h-9z" fill="#3ecf8e"/>') },
    { name: 'stripe', title: 'Stripe', desc: 'Add real payments and checkout to what you build.', type: 'http', target: 'https://mcp.stripe.com', auth: true,
      logo: L('#635bff', '<path d="M24 15.5c-1-.6-2.4-1-3.8-1-1.4 0-2.2.5-2.2 1.3 0 2.4 7 1.3 7 6 0 2.8-2.3 4.4-5.6 4.4-1.6 0-3.3-.4-4.6-1.1l.6-3c1.3.7 2.8 1.2 4.1 1.2 1.3 0 2-.5 2-1.3 0-2.5-7-1.4-7-6 0-2.6 2.2-4.3 5.4-4.3 1.5 0 2.9.3 4.1.9z" fill="#fff"/>') },
    { name: 'vercel', title: 'Vercel', desc: 'Put your projects online with one sentence.', type: 'http', target: 'https://mcp.vercel.com', auth: true,
      logo: L('#000', '<path d="M20 11l10 17H10z" fill="#fff"/>') },
    { name: 'playwright', title: 'Browser', desc: 'Nova opens, clicks and tests your pages in a real browser.', type: 'stdio', target: 'npx -y @playwright/mcp@latest',
      logo: L('#2d4552', '<circle cx="20" cy="20" r="9" fill="none" stroke="#fff" stroke-width="2"/><path d="M11 20h18M20 11c-4 5-4 13 0 18M20 11c4 5 4 13 0 18" stroke="#fff" stroke-width="1.6" fill="none"/>') },
    { name: 'context7', title: 'Live Docs', desc: 'Up-to-date docs for any library, so code is never outdated.', type: 'stdio', target: 'npx -y @upstash/context7-mcp',
      logo: L('#0b0b0b', '<path d="M12 12h7a3 3 0 0 1 3 3v14a3 3 0 0 0-3-3h-7zM28 12h-6v17a3 3 0 0 1 3-3h3z" fill="none" stroke="#fff" stroke-width="2"/>') },
    { name: 'memory', title: 'Memory', desc: 'Nova remembers your preferences across every build.', type: 'stdio', target: 'npx -y @modelcontextprotocol/server-memory',
      logo: L('#f5f5f5', '<circle cx="20" cy="20" r="3" fill="#000"/><circle cx="20" cy="20" r="8" fill="none" stroke="#000" stroke-width="1.6" stroke-dasharray="3 3"/>') }
  ];
  let pending = null;
  async function renderApps() {
    const G = $('#apps'); if (!G.children.length) G.innerHTML = '<div class="empty">Checking your connections…</div>';
    const servers = await N.mcpList().catch(() => []); const by = Object.fromEntries(servers.map(s => [s.name, s]));
    G.innerHTML = '';
    APPS.forEach(a => {
      const s = by[a.name];
      const state = pending === a.name ? 'wait' : !s ? 'off' : /auth|sign-in/i.test(s.status) ? 'auth' : /fail|✗/i.test(s.status) ? 'err' : 'on';
      const label = { off: 'Not connected', auth: 'Needs sign-in', err: 'Couldn\'t reach', on: 'Connected', wait: 'Signing in…' }[state];
      const btn = { off: 'Connect', auth: 'Sign in', err: 'Retry', on: '', wait: 'Cancel' }[state];
      const d = document.createElement('div'); d.className = 'app ' + state;
      d.innerHTML = `<div class="alogo">${a.logo}</div><div class="atx"><b>${a.title}</b><small>${a.desc}</small><span class="ast"><i></i>${label}</span></div>
        <div class="aact">${btn ? `<button class="pill ${state === 'wait' ? 'ghost' : ''}">${btn}</button>` : '<button class="pill ghost dis">Disconnect</button>'}</div>`;
      const b = d.querySelector('button');
      b.onclick = async () => {
        if (state === 'on') { b.textContent = '…'; await N.mcpRemove(a.name); return renderApps(); }
        if (state === 'wait') { await N.mcpAuthCancel(); pending = null; return renderApps(); }
        b.textContent = 'Connecting…'; b.disabled = true;
        let started = false;
        if (state === 'off' || state === 'err') { if (state === 'err') await N.mcpRemove(a.name); const r = await N.mcpAdd(a); if (!r.ok) { b.textContent = 'Failed'; return; } started = r.waiting; }
        if (started) pending = a.name;                      // adding already opened the sign-in
        else if (a.auth && state !== 'off') { pending = a.name; await N.mcpAuth(a.name); }
        else say(`${a.title} is connected. I'll use it whenever it helps.`);
        renderApps();
      };
      G.appendChild(d);
    });
  }
  window.renderApps = renderApps;
  N.on('app:auth', (e) => {
    const t = (APPS.find(a => a.name === e.name) || { title: e.name }).title;
    if (e.waiting) { say(`Sign in to ${t} in the window that just opened — it closes by itself once you're linked.`); return; }
    pending = null;
    if (e.ok) { say(`${t} is connected ✓ I can use it in every build now.`); figmaRefresh(); }
    else if (e.msg) {
      say(`${t} didn't connect: ${e.msg}`);
      if (e.log) setTimeout(async () => {
        const txt = await N.mcpLog(e.log);
        const c = document.createElement('div'); c.className = 'msg nova login-card';
        c.innerHTML = '<b>Connection details</b><small>Copy this if you need help with the connection.</small><pre style="white-space:pre-wrap;max-height:180px;overflow:auto;font-size:11px;background:#000;border:1px solid #333;border-radius:8px;padding:8px"></pre><div class="row2"><button class="pill">Copy details</button></div>';
        c.querySelector('pre').textContent = txt.trim().slice(-2500);
        const b = c.querySelector('button'); b.onclick = () => { navigator.clipboard.writeText(txt); b.textContent = 'Copied ✓'; };
        if (document.querySelector('#v-integ.on')) $('#apps').before(c); else { $('#chat').appendChild(c); $('#chat').scrollTop = 1e9; }
      }, 1200);
    }
    renderApps();
  });

  function go(v) {
    if (!VIEWS.includes(v)) return;
    if (v !== cur) {
      document.querySelectorAll('.view').forEach(el => el.classList.toggle('on', el.id === 'v-' + v));
      document.querySelectorAll('#rail [data-v]').forEach(b => b.classList.toggle('on', b.dataset.v === v));
      cur = v; localStorage.setItem('nova:view', v);
    }
    $('#crumb').textContent = '›  ' + NAMES[v];
    $('#proj-name').style.display = v === 'work' ? '' : 'none';
    if (v === 'home') renderHome();
    if (v === 'projects') renderProjects();
    if (v === 'skills') renderSkills();
    if (v === 'integ') { renderPlugins(); renderApps(); figmaRefresh(); }
    if (v === 'work') setTimeout(() => $('#prompt').focus(), 50);
  }
  window.go = go;
  document.querySelectorAll('#rail [data-v]').forEach(b => b.onclick = () => go(b.dataset.v));
  $('#rail-set').onclick = () => openSettings();
  $('#rail-me').onclick = () => openSettings('me');
  $('#plug-count').onclick = () => go('integ');
  addEventListener('keydown', (e) => {
    if (!e.metaKey && !e.ctrlKey) return;
    const n = +e.key; if (n >= 1 && n <= 5) { e.preventDefault(); go(VIEWS[n - 1]); }
    if (e.key === ',') { e.preventDefault(); openSettings(); }
  });

  // ---------- project cards ----------
  function card(p) {
    const d = document.createElement('div'); d.className = 'pcard';
    d.innerHTML = `<div class="thumb">${p.preview ? '<iframe tabindex="-1" sandbox></iframe>' : '<span>✦</span>'}</div>
      <div class="pmeta"><b>${esc(p.name)}</b><small>${ago(p.modified)}</small></div>
      <div class="pact"><button data-a="reveal" title="Show in Finder">⌕</button><button data-a="trash" title="Move to Trash">🗑</button></div>`;
    if (p.preview) d.querySelector('iframe').src = 'file://' + p.path + '/index.html';
    d.onclick = async (e) => {
      const a = e.target.dataset.a;
      if (a === 'reveal') return N.reveal(p.path);
      if (a === 'trash') { if (confirm(`Move "${p.name}" to the Trash?`)) { await N.trashProject(p.path); if (S.root === p.path) { S.root = null; localStorage.removeItem('nova:last'); } renderProjects(); renderHome(); } return; }
      await setProject(p.path); go('work');
    };
    return d;
  }
  async function renderProjects() {
    const list = await N.projects(); const q = $('#pj-q').value.toLowerCase(); const G = $('#pj-grid'); G.innerHTML = '';
    const f = list.filter(p => p.name.toLowerCase().includes(q));
    if (!f.length) G.innerHTML = `<div class="empty">${list.length ? 'No match.' : 'No projects yet — start one from Home.'}</div>`;
    f.forEach(p => G.appendChild(card(p)));
  }
  $('#pj-q').oninput = renderProjects;
  $('#pj-new').onclick = async () => { await newProject(); if (S.root) go('work'); };
  $('#pj-open').onclick = async () => { await openProject(); if (S.root) go('work'); };

  // ---------- home ----------
  const IDEAS = ['A landing page for my startup', 'A todo app with dark mode', 'A snake game', 'A portfolio site', 'A budget tracker', 'A restaurant menu site'];
  IDEAS.forEach(t => { const b = document.createElement('button'); b.className = 'idea'; b.textContent = t; b.onclick = () => { $('#home-in').value = t; $('#home-in').focus(); }; $('#home-ideas').appendChild(b); });
  async function renderHome() {
    const h = new Date().getHours(); const first = S.user ? S.user.name.split(' ')[0] : '';
    $('#home-hi').textContent = `${h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}${first ? ', ' + first : ''}.`;
    const list = (await N.projects()).slice(0, 4); const G = $('#home-recent'); G.innerHTML = '';
    if (!list.length) G.innerHTML = '<div class="empty">Your projects will show up here.</div>';
    list.forEach(p => G.appendChild(card(p)));
  }
  async function start(mode) {
    const t = $('#home-in').value.trim(); if (!t) return $('#home-in').focus();
    setMode(mode); $('#home-in').value = '';
    await setProject(await N.newProject(t.split(/\s+/).slice(0, 3).join(' ')));
    go('work'); send(t);
  }
  $('#home-go').onclick = () => start('build');
  $('#home-chat').onclick = () => start('chat');
  $('#home-in').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); start(S.mode); } };
  $('#home-all').onclick = () => go('projects');

  // ---------- skills ----------
  async function renderSkills() {
    const L = $('#sk-list'); const sk = await N.skills(); L.innerHTML = '';
    sk.forEach(s => {
      const d = document.createElement('div'); d.className = 'plug';
      d.innerHTML = `<div class="ico">◆</div><div class="tx"><b>${esc(s.id.replace(/^nova-/, '').replace(/-/g, ' '))}</b><small>${esc(s.description || '')}</small></div><span class="tag">${s.bundled ? 'built-in' : 'yours'}</span><div class="sw ${s.on ? 'on' : ''}"></div>`;
      d.querySelector('.sw').onclick = async (e) => {
        const on = !e.target.classList.contains('on');
        if (!s.bundled && !on && !confirm(`Remove your skill "${s.id}"?`)) return;
        await N.skillToggle(s.id, on); renderSkills();
      };
      L.appendChild(d);
    });
  }
  $('#sk-add').onclick = async () => {
    const r = await N.skillAdd({ name: $('#sk-name').value, description: $('#sk-desc').value, body: $('#sk-body').value });
    $('#sk-msg').textContent = r.error || `✓ Nova learned "${r.id}"`;
    if (!r.error) { $('#sk-name').value = $('#sk-desc').value = $('#sk-body').value = ''; renderSkills(); }
  };

  // avatar + first view after sign-in
  const fill = () => { if (S.user) $('#rail-av').textContent = S.user.name.trim()[0]?.toUpperCase() || 'N'; };
  const wait = setInterval(() => { if (S.user) { clearInterval(wait); fill(); go(localStorage.getItem('nova:view') || 'home'); } }, 100);
  window.addEventListener('nova:nav', (e) => go(e.detail));
})();
