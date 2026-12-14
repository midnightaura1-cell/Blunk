/* App shell: rail navigation, Home, Projects, Skills, Integrations */
(() => {
  const VIEWS = ['home', 'work', 'projects', 'skills', 'integ'];
  const NAMES = { home: 'Home', work: 'Build', projects: 'Projects', skills: 'Skills', integ: 'Integrations' };
  let cur = null;
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ago = (t) => { const m = (Date.now() - t) / 60000; return m < 1 ? 'just now' : m < 60 ? `${m | 0} min ago` : m < 1440 ? `${(m / 60) | 0} h ago` : `${(m / 1440) | 0} d ago`; };

  // move Plugins/Figma and MCP into Integrations (handlers stay attached)
  const pbox = $('#plugins .pbox'); pbox.querySelector('.vhead')?.remove();
  [...pbox.children].forEach(c => $('#i-plug').appendChild(c));
  [...$('#t-mcp').children].forEach(c => $('#i-mcp').appendChild(c));
  $('#t-mcp').remove(); $('#plugins').remove();
  document.querySelectorAll('.itabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('.itabs button').forEach(x => x.classList.toggle('on', x === b));
    $('#i-plug').classList.toggle('hidden', b.dataset.i !== 'plug'); $('#i-mcp').classList.toggle('hidden', b.dataset.i !== 'mcp');
    if (b.dataset.i === 'mcp') renderMcp();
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
    if (v === 'integ') { renderPlugins(); figmaRefresh(); }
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
