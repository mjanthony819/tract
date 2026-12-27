// Records real end-to-end runs into runs.json. One claim per invocation so a slow
// endpoint or a killed process never loses a finished run.
//   node record_runs.mjs "The hippocampus is part of the frontal lobe."
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const { runClaim } = await import('./agent.js');
const { settings } = await import('./model.js');

const claim = process.argv[2];
if (!claim) { console.error('usage: node record_runs.mjs "<claim>"'); process.exit(1); }

const path = './runs.json';
const runs = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
const t0 = Date.now();
const r = await runClaim(claim, { onStep: s => console.log(new Date().toISOString().slice(11, 19), s.kind, '-', s.message || '') });
const cfg = settings();
const entry = {
  claim: r.claim,
  verdict: r.verdict,
  sentence: r.sentence || null,
  reason: r.reason || null,
  subject: r.subject || null,
  object: r.object || null,
  property: r.property ? { id: r.property.id, label: r.property.label } : null,
  values: r.values || [],
  evidence: r.evidence || null,
  chain: r.chain || [],
  path: r.path || [],
  trace: r.trace,
  seconds: Math.round((Date.now() - t0) / 1000),
  recorded_at: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }) + ' IST',
  model: cfg.model,
  endpoint: cfg.endpoint,
};
const existing = runs.findIndex(x => x.claim === entry.claim);
if (existing >= 0) runs[existing] = entry; else runs.push(entry);
writeFileSync(path, JSON.stringify(runs, null, 2));
console.log('\nVERDICT:', entry.verdict, '|', entry.seconds + 's');
if (entry.sentence) console.log('SENTENCE:', entry.sentence);
if (entry.evidence) console.log('EVIDENCE:', entry.evidence.label, entry.evidence.statement);
console.log('runs.json now has', runs.length, 'run(s)');
