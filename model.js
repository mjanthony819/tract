// Model client: OpenAI-compatible, keyless default endpoint, serialised calls.
// The endpoint is a public service with a bursty free limit, so every call goes
// through one queue and retries on 402/429 instead of failing the run.

const DEFAULT_ENDPOINT = 'https://text.pollinations.ai/openai';
const DEFAULT_MODEL = 'openai';
let chain = Promise.resolve();

export function settings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem('tract.settings') || '{}'); } catch {}
  return { endpoint: s.endpoint || DEFAULT_ENDPOINT, key: s.key || '', model: s.model || DEFAULT_MODEL };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function once(messages, { endpoint, key, model, temperature = 0.2, maxTokens = 700 }) {
  const body = { model, messages, temperature, max_tokens: maxTokens };
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers['Authorization'] = 'Bearer ' + key;
  const res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
  if (res.status === 402 || res.status === 429) {
    const err = new Error('rate limited (' + res.status + ')');
    err.retryable = true;
    throw err;
  }
  if (!res.ok) throw new Error('model ' + res.status + ' ' + (await res.text()).slice(0, 160));
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new Error('model returned no text');
  return text;
}

// One model call at a time, with backoff. The caller sees a plain string.
let lastCall = 0;
const MIN_GAP_MS = 4000;

export function chat(messages, opts = {}) {
  const cfg = { ...settings(), ...opts };
  const run = async () => {
    let lastErr;
    for (let attempt = 0; attempt < 8; attempt++) {
      const wait = Math.max(0, MIN_GAP_MS - (Date.now() - lastCall));
      if (wait) await sleep(wait);
      lastCall = Date.now();
      try {
        return await once(messages, cfg);
      } catch (e) {
        lastErr = e;
        if (!e.retryable) throw e;
        await sleep(5000);
      }
    }
    throw lastErr;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

// The model is asked for JSON; models still wrap it in prose or fences, so the
// first balanced object wins. Anything else is a parse failure the caller must
// treat as "the model did not answer", never as a silent default.
export function parseJson(text) {
  if (typeof text !== 'string') return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [];
  if (fenced) candidates.push(fenced[1]);
  candidates.push(text);
  for (const c of candidates) {
    const start = c.indexOf('{');
    if (start < 0) continue;
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < c.length; i++) {
      const ch = c[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(c.slice(start, i + 1)); } catch { break; }
        }
      }
    }
  }
  return null;
}
