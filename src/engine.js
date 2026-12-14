// Nova Engine — Nova's own AI build engine.
// An agent loop that runs inside the app: the model plans and calls Nova's own tools
// (list / read / write / edit files in the project). Works with a free local model on the Mac
// (Ollama), or with an OpenAI or Anthropic key. Emits the same event shape as the other engines,
// so the chat, the build steps and the live preview work unchanged.
const fs = require('fs');
const path = require('path');

const PROVIDERS = {
  local: { label: 'On this Mac (free)', base: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-coder:7b' },
  openai: { label: 'OpenAI key', base: 'https://api.openai.com/v1', model: 'gpt-4.1' },
  anthropic: { label: 'Anthropic key', base: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5' }
};

const TOOLS = [
  { name: 'list_files', description: 'List files and folders in the project (recursive, skips node_modules).', params: { type: 'object', properties: { dir: { type: 'string', description: 'Folder relative to the project root. Default "."' } } } },
  { name: 'read_file', description: 'Read a text file from the project.', params: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'write_file', description: 'Create or overwrite a file in the project with the full content.', params: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
  { name: 'edit_file', description: 'Replace one exact snippet of text in a file with new text.', params: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'] } }
];

// keep each project's conversation so follow-up messages continue the same build
const histories = new Map();

function safePath(root, p) {
  const full = path.resolve(root, String(p || '.'));
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error('Path is outside the project: ' + p);
  return full;
}
function listFiles(root, dir) {
  const out = []; const start = safePath(root, dir || '.');
  const walk = (d, depth) => {
    if (depth > 6 || out.length > 400) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (/^(node_modules|\.git|\.DS_Store|\.nova-logs)$/.test(e.name)) continue;
      const f = path.join(d, e.name); const rel = path.relative(root, f);
      if (e.isDirectory()) { out.push(rel + '/'); walk(f, depth + 1); } else out.push(rel);
    }
  };
  if (fs.existsSync(start)) walk(start, 0);
  return out.join('\n') || '(empty project)';
}
function runTool(root, name, a, chat) {
  if (chat && (name === 'write_file' || name === 'edit_file')) return 'Not allowed in chat/plan mode — describe the change instead.';
  switch (name) {
    case 'list_files': return listFiles(root, a.dir);
    case 'read_file': { const f = safePath(root, a.path); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').slice(0, 60000) : 'File not found: ' + a.path; }
    case 'write_file': { const f = safePath(root, a.path); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(a.content ?? '')); return 'Wrote ' + a.path; }
    case 'edit_file': {
      const f = safePath(root, a.path); if (!fs.existsSync(f)) return 'File not found: ' + a.path;
      const t = fs.readFileSync(f, 'utf8'); if (!t.includes(a.old_text)) return 'old_text was not found in ' + a.path + ' — read the file and try again.';
      fs.writeFileSync(f, t.replace(a.old_text, a.new_text)); return 'Edited ' + a.path;
    }
    default: return 'Unknown tool ' + name;
  }
}
const SHOW = { list_files: 'Glob', read_file: 'Read', write_file: 'Write', edit_file: 'Edit' };

async function callOpenAI(cfg, system, messages) {
  const r = await fetch(cfg.base + '/chat/completions', {
    method: 'POST', signal: cfg.signal,
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (cfg.key || 'local') },
    body: JSON.stringify({ model: cfg.model, messages: [{ role: 'system', content: system }, ...messages],
      tools: TOOLS.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.params } })) })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || `HTTP ${r.status}`);
  const m = j.choices[0].message;
  return {
    text: m.content || '',
    calls: (m.tool_calls || []).map(c => { let a = {}; try { a = JSON.parse(c.function.arguments || '{}'); } catch {} return { id: c.id, name: c.function.name, args: a }; }),
    push: (results) => { messages.push({ role: 'assistant', content: m.content || '', tool_calls: m.tool_calls });
      results.forEach(x => messages.push({ role: 'tool', tool_call_id: x.id, content: x.out })); }
  };
}
async function callAnthropic(cfg, system, messages) {
  const r = await fetch(cfg.base + '/messages', {
    method: 'POST', signal: cfg.signal,
    headers: { 'content-type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: cfg.model, max_tokens: 16000, system, messages,
      tools: TOOLS.map(t => ({ name: t.name, description: t.description, input_schema: t.params })) })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
  const blocks = j.content || [];
  return {
    text: blocks.filter(b => b.type === 'text').map(b => b.text).join('\n'),
    calls: blocks.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, args: b.input || {} })),
    push: (results) => { messages.push({ role: 'assistant', content: blocks });
      if (results.length) messages.push({ role: 'user', content: results.map(x => ({ type: 'tool_result', tool_use_id: x.id, content: x.out })) }); }
  };
}

// run one user turn; returns { stop() } — emit(event) gets Claude-shaped events, done(info) at the end
function run({ cwd, message, system, chat, cfg, resume, emit, done }) {
  const ctrl = new AbortController(); cfg = { ...cfg, signal: ctrl.signal };
  const key = cwd + '|' + cfg.provider;
  if (!resume || !histories.has(key)) histories.set(key, []);
  const messages = histories.get(key);
  messages.push({ role: 'user', content: message });
  const call = cfg.provider === 'anthropic' ? callAnthropic : callOpenAI;
  emit({ type: 'system', subtype: 'init' });
  (async () => {
    try {
      for (let step = 0; step < 40; step++) {
        const res = await call(cfg, system, messages);
        if (res.text.trim()) emit({ type: 'assistant', message: { content: [{ type: 'text', text: res.text.trim() }] } });
        if (!res.calls.length) { res.push([]); break; }
        const results = res.calls.map(c => {
          const shown = { file_path: c.args.path ? path.join(cwd, c.args.path) : cwd };
          emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: SHOW[c.name] || c.name, input: shown }] } });
          let out; try { out = runTool(cwd, c.name, c.args, chat); } catch (e) { out = 'Error: ' + e.message; }
          return { id: c.id, out };
        });
        res.push(results);
      }
      done({ code: 0 });
    } catch (e) {
      if (ctrl.signal.aborted) return;
      const msg = String(e.message || e);
      const offline = /fetch failed|ECONNREFUSED/i.test(msg) && cfg.provider === 'local';
      const login = /401|invalid.*key|authentication|unauthorized/i.test(msg);
      done({ code: 1, err: offline ? 'The local AI model is not running. Open Settings → Engine → Nova Engine to set it up.' : msg, login, local: offline });
    }
  })();
  return { stop: () => ctrl.abort() };
}

// ----- local model helpers (Ollama) -----
async function localStatus(model) {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags'); const j = await r.json();
    const names = (j.models || []).map(m => m.name);
    return { running: true, hasModel: names.some(n => n === model || n.split(':')[0] === model.split(':')[0] && model.endsWith(n.split(':')[1] || 'latest')), models: names };
  } catch { return { running: false, hasModel: false, models: [] }; }
}
async function pullModel(model, onProgress) {
  const r = await fetch('http://127.0.0.1:11434/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }) });
  if (!r.ok || !r.body) throw new Error('Could not start the download (HTTP ' + r.status + ')');
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
      try { const j = JSON.parse(line); if (j.error) throw new Error(j.error); onProgress(j); } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
    }
  }
}

module.exports = { run, PROVIDERS, localStatus, pullModel, histories };
