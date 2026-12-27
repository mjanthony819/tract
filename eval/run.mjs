// Scores the claim set. Resumable: each finished claim is written to results.json,
// so a slow endpoint or a killed process never loses work.
//   node eval/run.mjs          run every claim that has no result yet
//   node eval/run.mjs 2        run at most two
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const { runClaim } = await import('../agent.js');
const { settings } = await import('../model.js');

const claims = JSON.parse(readFileSync(new URL('./claims.json', import.meta.url), 'utf8'));
const resultsPath = new URL('./results.json', import.meta.url);
const results = existsSync(resultsPath) ? JSON.parse(readFileSync(resultsPath, 'utf8')) : [];
const limit = process.argv[2] ? Number(process.argv[2]) : claims.length;

let done = 0;
for (const c of claims) {
  if (done >= limit) break;
  if (results.some(r => r.claim === c.claim)) continue;
  const t0 = Date.now();
  console.log(new Date().toISOString().slice(11, 19), 'RUN:', c.claim);
  let r;
  try {
    r = await runClaim(c.claim, { onStep: st => console.log('   ', st.kind, '-', st.message || '') });
  } catch (e) {
    console.log('  failed:', e.message);
    continue;
  }
  const row = {
    claim: c.claim, gold: c.gold, verdict: r.verdict, note: c.note,
    seconds: Math.round((Date.now() - t0) / 1000),
    evidence: r.evidence || null,
    sentence: r.sentence || r.reason || null,
    matched: r.verdict === c.gold,
    at: new Date().toISOString(),
    model: settings().model,
  };
  results.push(row);
  writeFileSync(resultsPath, JSON.stringify(results, null, 2));
  done++;
  console.log('  ->', row.verdict, '(gold', c.gold + ')', row.matched ? 'MATCH' : 'MISS', row.seconds + 's');
}
const total = results.length;
const matched = results.filter(r => r.matched).length;
console.log(`\n${matched} of ${total} finished claims match the hand label (${claims.length} in the set)`);
