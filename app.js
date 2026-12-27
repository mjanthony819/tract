import { runClaim } from './agent.js';
import { settings } from './model.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

let runs = [];
let current = null;

function setBadge(text) {
  const b = $('source-badge');
  if (!text) { b.hidden = true; return; }
  b.hidden = false;
  b.innerHTML = text;
}

function renderVerdict(run) {
  const card = $('verdict-card');
  card.dataset.verdict = run.verdict;
  $('verdict-label').textContent = run.verdict === 'not settled' ? 'Not settled' : run.verdict;
  $('verdict-time').textContent = run.seconds ? run.seconds + 's' : '';
  $('verdict-claim').textContent = '"' + run.claim + '"';
  let sentence = run.sentence || '';
  if (!sentence && run.verdict === 'not settled') {
    const trace = run.trace || [];
    let lastQ = -1;
    trace.forEach((t, i) => { if (t.kind === 'query' && t.values && t.values.length) lastQ = i; });
    const vals = (run.values && run.values.length) ? run.values : (lastQ >= 0 ? trace[lastQ].values : null);
    let prop = run.property;
    if (!prop && lastQ >= 0) { for (let i = lastQ; i >= 0; i--) if (trace[i].kind === 'relation' && trace[i].property) { prop = trace[i].property; break; } }
    if (vals && vals.length && run.subject && prop) {
      sentence = 'What the data does say: ' + run.subject.label + ' ' + prop.label + ' ' + vals.map(v => v.label).join(', ') + '. No statement settles the claim.';
    } else {
      sentence = run.reason || '';
    }
  }
  $('verdict-sentence').textContent = sentence;
  const ev = $('verdict-evidence');
  ev.innerHTML = '';
  if (run.evidence) {
    const link = document.createElement('a');
    link.href = 'https://www.wikidata.org/wiki/Special:EntityData/' + run.evidence.statement + '.json';
    link.target = '_blank'; link.rel = 'noopener';
    link.textContent = run.evidence.statement;
    ev.append('statement ', link, ' · ' + (run.property ? run.property.id + ' ' + run.property.label : ''));
  }
}

function normalisePath(run) {
  const out = [];
  const push = (qid, label) => { if (qid && !out.some(o => o.qid === qid)) out.push({ qid, label: label || qid }); };
  const src = run.path && run.path.length ? run.path : (run.chain || []);
  for (const p of src) {
    if (!p) continue;
    if (typeof p === 'string') { push(p, null); continue; }
    if (p.qid) { push(p.qid, p.label); continue; }
    if (p.value) { push(p.from, null); push(p.value.qid, p.value.label); continue; }
    if (p.from) push(p.from, null);
  }
  const last = src.length ? (src[src.length - 1].value ? src[src.length - 1].value : src[src.length - 1]) : null;
  if (last && last.qid) push(last.qid, last.label);
  const hasPath = run.path && run.path.length;
  const containsSubject = run.subject && out.some(o => o.qid === run.subject.qid);
  if (run.subject && !hasPath && !containsSubject) out.unshift({ qid: run.subject.qid, label: run.subject.label });
  if (run.subject && !out.length) out.push({ qid: run.subject.qid, label: run.subject.label });
  return out;
}

function renderPath(run) {
  const box = $('path');
  box.innerHTML = '';
  const nodes0 = normalisePath(run);
  const labels = new Map();
  if (run.subject) labels.set(run.subject.qid, run.subject.label);
  if (run.object) labels.set(run.object.qid, run.object.label);
  for (const c of (run.chain || [])) labels.set(c.qid, c.label);
  for (const v of (run.values || [])) labels.set(v.qid, v.label);
  for (const n of nodes0) if (n.label && n.label !== n.qid) labels.set(n.qid, n.label);
  const nodes = nodes0.map(n => labels.get(n.qid) || n.qid);
  if (!nodes.length) {
    box.append(el('p', 'empty', 'No path: the data did not connect these two structures.'));
    return;
  }
  const W = 420, rowH = 54, H = Math.max(120, nodes.length * rowH + 16);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  nodes.forEach((label, i) => {
    const y = 10 + i * rowH;
    const w = Math.min(330, 40 + label.length * 7.4);
    const x = 18;
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', w); r.setAttribute('height', 34);
    r.setAttribute('rx', 9); r.setAttribute('class', 'node' + (i === 0 || i === nodes.length - 1 ? ' hit' : ''));
    svg.append(r);
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('x', x + 12); t.setAttribute('y', y + 22);
    t.textContent = label.length > 42 ? label.slice(0, 41) + '…' : label;
    svg.append(t);
    if (i < nodes.length - 1) {
      const cx = x + 16;
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', `M${cx} ${y + 34} L ${cx} ${y + rowH}`);
      p.setAttribute('class', 'edge');
      svg.append(p);
      const l = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      l.setAttribute('x', cx + 10); l.setAttribute('y', y + 48);
      l.setAttribute('class', 'edge-label');
      l.textContent = 'part of';
      svg.append(l);
    }
  });
  box.append(svg);
}

function renderTrace(trace) {
  const list = $('trace');
  list.innerHTML = '';
  if (!trace || !trace.length) { list.append(el('li', 'empty', 'No run yet.')); return; }
  for (const s of trace) {
    const li = document.createElement('li');
    li.append(el('span', 'kind ' + s.kind, s.kind.replace(/_/g, ' ')));
    li.append(el('span', 'what', s.message || ''));
    list.append(li);
  }
}

function renderStatements(run) {
  const tb = $('statements').querySelector('tbody');
  tb.innerHTML = '';
  let rows = run.values || [];
  if (!rows.length) {
    for (const s of (run.trace || [])) if (s.kind === 'query' && s.values && s.values.length) rows = s.values;
  }
  if (!rows.length) { const tr = document.createElement('tr'); const td = el('td', 'empty', 'No statements returned.'); td.colSpan = 3; tr.append(td); tb.append(tr); return; }
  for (const v of rows) {
    const tr = document.createElement('tr');
    tr.append(el('td', null, v.label));
    tr.append(el('td', null, run.property ? run.property.label : ''));
    tr.append(el('td', null, v.statement || ''));
    tb.append(tr);
  }
}

function showRun(run, meta) {
  current = run;
  renderVerdict(run);
  renderPath(run);
  renderTrace(run.trace);
  renderStatements(run);
  setBadge(meta);
  if (run.claim) $('claim').value = run.claim;
}

async function loadRuns() {
  try {
    const res = await fetch('runs.json', { cache: 'no-store' });
    runs = await res.json();
  } catch { runs = []; }
  const picker = $('run-picker');
  picker.innerHTML = '';
  runs.forEach((r, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = 'Recorded: ' + r.claim.slice(0, 54) + (r.claim.length > 54 ? '…' : '');
    picker.append(o);
  });
  const live = document.createElement('option');
  live.value = 'live';
  live.textContent = 'Live run (your own claim)';
  picker.append(live);
  const wanted = new URLSearchParams(location.search).get('run');
  const startIndex = wanted != null && runs[Number(wanted)] ? Number(wanted) : 0;
  if (runs.length) {
    picker.value = String(startIndex);
    const r = runs[startIndex];
    showRun(r, `<b>recorded run</b> · ${r.recorded_at} · ${r.model || 'model'} · ${r.endpoint || ''}`);
  }
}

$('run-picker').addEventListener('change', e => {
  const v = e.target.value;
  if (v === 'live') {
    setBadge('live run · your model settings');
    $('claim').value = '';
    $('claim').focus();
    return;
  }
  const r = runs[Number(v)];
  if (r) showRun(r, `<b>recorded run</b> · ${r.recorded_at} · ${r.model || 'model'} · ${r.endpoint || ''}`);
});

$('settings-toggle').addEventListener('click', () => {
  const s = $('settings');
  s.hidden = !s.hidden;
  const cfg = settings();
  $('s-endpoint').value = cfg.endpoint;
  $('s-model').value = cfg.model;
  $('s-key').value = cfg.key;
});

$('s-save').addEventListener('click', () => {
  const cfg = { endpoint: $('s-endpoint').value.trim(), model: $('s-model').value.trim(), key: $('s-key').value.trim() };
  localStorage.setItem('tract.settings', JSON.stringify(cfg));
  $('s-status').textContent = 'Saved in this browser.';
});

$('run').addEventListener('click', async () => {
  const claim = $('claim').value.trim();
  if (!claim) { $('claim').focus(); return; }
  const btn = $('run');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  setBadge('live run · ' + (settings().model || 'model'));
  const trace = [];
  renderTrace([]);
  const t0 = Date.now();
  try {
    const run = await runClaim(claim, { onStep: s => { trace.push(s); renderTrace(trace); } });
    run.seconds = Math.round((Date.now() - t0) / 1000);
    run.recorded_at = new Date().toLocaleString();
    run.model = settings().model;
    showRun(run, `live run · ${run.seconds}s · ${settings().model}`);
  } catch (err) {
    $('verdict-label').textContent = 'The run failed';
    $('verdict-sentence').textContent = String(err.message || err);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Check the claim';
  }
});

loadRuns();
