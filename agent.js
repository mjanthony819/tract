// The Tract loop: plan -> resolve -> choose relation -> query -> judge -> verify.
// The model plans and interprets. The code decides what counts as evidence: a
// verdict of supported or contradicted must name a statement that came back from
// Wikidata in this run. Anything else is "not settled".

import { PROPERTIES, searchEntities, getValues, partOfChain, entityInfo } from './wd.js';
import { chat, parseJson } from './model.js';

const SYS = `You are Tract, a careful neuroscience research assistant. You never guess.
You answer only with the JSON object asked for, and nothing else.`;

const SINGLE_VALUED = new Set(['P276', 'P927']); // a structure has one location, one anatomical site

async function planClaim(claim) {
  const prompt = (strict) => [
    { role: 'system', content: SYS },
    { role: 'user', content: `Split this claim into the entity it is about, the relation it asserts, and the thing the relation points at.

Claim: "${claim}"

Rules:
- subject: the anatomical or biological entity the claim is about (1-4 words).
- relation: the relation in plain English, e.g. "part of", "contains", "located in", "is a kind of", "encoded by", "has symptom".
- object: the entity on the other side of the relation (1-4 words).
- A claim about brain anatomy, a brain structure, a neurotransmitter, a gene or a neurological condition is checkable. Set "ok" to false only if the claim is an opinion, a prediction, or not about biology at all.
${strict ? '- Your previous reply could not be read. Reply with the JSON object and nothing else.' : ''}

Reply with JSON only: {"ok":true,"subject":"...","relation":"...","object":"..."}` },
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await chat(prompt(attempt > 0), { maxTokens: 220, temperature: attempt === 0 ? 0.2 : 0 });
    const plan = parseJson(text);
    if (!plan) continue;                        // unparseable: ask again, do not guess
    if (plan.ok === false) return { ok: false, raw: text };
    if (!plan.subject || !plan.object) continue;
    return { ok: true, subject: String(plan.subject), relation: String(plan.relation || ''), object: String(plan.object) };
  }
  return { ok: false, raw: 'unparseable' };
}

async function candidateList(term) {
  const [a, b] = await Promise.all([
    searchEntities(term, 6).catch(() => []),
    searchEntities(term + ' brain', 6).catch(() => []),
  ]);
  const seen = new Set();
  const out = [];
  for (const c of [...a, ...b]) {
    if (seen.has(c.qid)) continue;
    seen.add(c.qid);
    out.push(c);
  }
  return out.slice(0, 8);
}

async function pickBoth(claim, plan, subjCands, objCands) {
  const fmt = list => list.map((c, i) => `  ${i}: ${c.label} - ${c.description || 'no description'}`).join('\n') || '  (no candidates)';
  const text = await chat([
    { role: 'system', content: SYS },
    { role: 'user', content: `A claim mentions two things. Pick the Wikidata item that is the anatomy or biology meaning of each.

Claim: "${claim}"
Subject term: "${plan.subject}"
Candidates:
${fmt(subjCands)}
Object term: "${plan.object}"
Candidates:
${fmt(objCands)}

Reply with JSON only: {"subject":<index>,"object":<index>,"reason":"<under 16 words>"}
Use -1 for either if none of its candidates is a biological or anatomical entity.` },
  ], { maxTokens: 150 });
  const parsed = parseJson(text);
  const pick = (idx, list) => (parsed && Number.isInteger(idx) && idx >= 0 && idx < list.length) ? list[idx] : null;
  return {
    subject: pick(parsed && parsed.subject, subjCands),
    object: pick(parsed && parsed.object, objCands),
    reason: (parsed && parsed.reason) || '',
  };
}

async function chooseProperty(claim, subject, object, tried = []) {
  const list = PROPERTIES.filter(p => !tried.includes(p.id))
    .map(p => `${p.id}: ${p.label}`).join('\n');
  const text = await chat([
    { role: 'system', content: SYS },
    { role: 'user', content: `Which single Wikidata property best expresses this claim? Answer with one id from the list.

Claim: "${claim}"
Subject: ${subject.label} (${subject.description})
Object: ${object.label} (${object.description})

Properties:
${list}

Reply with JSON only: {"property":"P###","reason":"<under 12 words>"}` },
  ], { maxTokens: 120 });
  const parsed = parseJson(text);
  const id = parsed && String(parsed.property || '').trim().toUpperCase();
  const found = PROPERTIES.find(p => p.id === id);
  if (!found || tried.includes(id)) return null;
  return { ...found, reason: (parsed && parsed.reason) || '' };
}

export async function runClaim(claim, { onStep = () => {} } = {}) {
  const trace = [];
  const step = (kind, data = {}) => { const e = { kind, ...data, at: new Date().toISOString() }; trace.push(e); onStep(e); return e; };
  const verdict = (v, extra = {}) => ({ claim, verdict: v, trace, ...extra });

  step('plan', { message: 'reading the claim' });
  const plan = await planClaim(claim);
  if (!plan.ok) {
    step('plan_failed', { message: 'the claim could not be read as a factual statement about the nervous system' });
    return verdict('not settled', { reason: 'not a checkable neuroscience claim' });
  }
  step('plan', { message: `claim: ${plan.subject} - ${plan.relation} - ${plan.object}`, plan });

  step('resolve', { message: `looking up "${plan.subject}" and "${plan.object}"` });
  const [subjCands, objCands] = await Promise.all([candidateList(plan.subject), candidateList(plan.object)]);
  const picks = await pickBoth(claim, plan, subjCands, objCands);
  step('resolve', {
    message: picks.subject && picks.object
      ? `subject = ${picks.subject.label} (${picks.subject.qid}), object = ${picks.object.label} (${picks.object.qid})`
      : `could not resolve ${picks.subject ? plan.object : plan.subject}`,
    candidates: { subject: subjCands, object: objCands },
    pick: picks,
  });
  if (!picks.subject) return verdict('not settled', { reason: 'subject entity not identified', candidates: subjCands });
  if (!picks.object) return verdict('not settled', { reason: 'object entity not identified', candidates: objCands });

  const subject = picks.subject, object = picks.object;
  const tried = [];
  let lastSeen = { values: [], property: null };
  for (let attempt = 0; attempt < 2; attempt++) {
    const prop = await chooseProperty(claim, subject, object, tried);
    if (!prop) break;
    tried.push(prop.id);
    step('relation', { message: `testing "${subject.label} ${prop.label} ${object.label}"`, property: prop });

    const values = await getValues(subject.qid, prop.id);
    if (values.length) lastSeen = { values, property: { id: prop.id, label: prop.label } };
    step('query', {
      message: values.length ? `${values.length} statement(s) for ${prop.label}` : `no statement for ${prop.label}`,
      sparql: `wd:${subject.qid} p:${prop.id} ?stmt . ?stmt ps:${prop.id} ?value`,
      values,
    });

    const match = values.find(v => v.qid === object.qid);
    if (match) {
      const chain = await partOfChain(subject.qid).catch(() => []);
      step('verify', { message: `statement ${match.statement} matches the claim`, statement: match });
      return verdict('supported', {
        subject, object, property: prop, values, evidence: match, chain,
        sentence: `${subject.label} ${prop.label} ${object.label}`,
      });
    }

    // A part-of claim that runs backwards is a real, checkable contradiction:
    // walk the object's own chain, and if the subject turns up in it, the
    // statements say the opposite of the claim.
    if (prop.id === 'P361') {
      let cursor = object.qid, back = [];
      for (let hop = 0; hop < 4; hop++) {
        const up = await getValues(cursor, 'P361').catch(() => []);
        if (!up.length) break;
        back.push({ from: cursor, value: up[0] });
        if (up[0].qid === subject.qid) {
          // the chain as the data actually runs: object -> ... -> subject
          const path = [{ qid: object.qid, label: object.label }, ...back.map(b => ({ qid: b.value.qid, label: b.value.label }))];
          step('verify', { message: `the statements run the other way: ${object.label} is part of ${subject.label}`, statement: up[0] });
          const chain = await partOfChain(object.qid).catch(() => []);
          return verdict('contradicted', {
            subject, object, property: prop, values: back.map(b => b.value), evidence: up[0], chain, path,
            sentence: `${object.label} is part of ${back.map(b => b.value.label).join(', is part of ')} - the claim states the reverse`,
          });
        }
        cursor = up[0].qid;
      }
    }

    // A part-of claim can be true further up the chain: substantia nigra is part
    // of the cerebral peduncle, which is part of the midbrain. Walk it, and keep
    // the statements that make the path, so the verdict still points at data.
    if (prop.id === 'P361') {
      let cursor = subject.qid, path = [];
      for (let hop = 0; hop < 4; hop++) {
        const up = await getValues(cursor, 'P361').catch(() => []);
        if (!up.length) break;
        const next = up[0];
        path.push({ from: cursor, value: next });
        if (next.qid === object.qid) {
          step('verify', { message: `${subject.label} reaches ${object.label} through ${path.length} statement(s)`, statement: next });
          const chain = await partOfChain(subject.qid).catch(() => []);
          const pathLabels = [{ qid: subject.qid, label: subject.label }, ...path.map(p => ({ qid: p.value.qid, label: p.value.label }))];
          return verdict('supported', {
            subject, object, property: prop, values, evidence: next, chain, path: pathLabels,
            sentence: path.map(p => p.value.label).join(' is part of ') + ' - reached from ' + subject.label,
          });
        }
        cursor = next.qid;
      }
    }

    if (SINGLE_VALUED.has(prop.id) && values.length) {
      step('verify', { message: `${prop.label} is ${values.map(v => v.label).join(', ')} - not ${object.label}`, statement: values[0] });
      return verdict('contradicted', {
        subject, object, property: prop, values, evidence: values[0],
        sentence: `${subject.label} ${prop.label} ${values.map(v => v.label).join(', ')}`,
      });
    }

    step('retry', { message: `no statement settles it under "${prop.label}"${attempt === 0 ? ', trying another relation' : ''}` });
  }

  const chain = await partOfChain(subject.qid).catch(() => []);
  return verdict('not settled', {
    subject, object, reason: 'no statement in Wikidata settles this claim',
    values: lastSeen.values, property: lastSeen.property, chain,
  });
}
