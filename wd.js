// Wikidata access for Tract. One CORS-clean endpoint (query.wikidata.org) for
// everything: entity search goes through the mwapi service inside SPARQL,
// because www.wikidata.org/w/api.php does not send CORS headers.

const ENDPOINT = 'https://query.wikidata.org/sparql';
const UA = 'Tract/1.0 (neuroscience claim checker; hackathon project)';

export const PROPERTIES = [
  { id: 'P361', label: 'part of',              ask: 'is it part of' },
  { id: 'P527', label: 'has part',             ask: 'does it contain' },
  { id: 'P279', label: 'subclass of',          ask: 'is it a kind of' },
  { id: 'P31',  label: 'instance of',          ask: 'is it an instance of' },
  { id: 'P276', label: 'location',             ask: 'is it located in' },
  { id: 'P927', label: 'anatomical location',  ask: 'is its anatomical location' },
  { id: 'P1343', label: 'described by source', ask: 'is it described by' },
  { id: 'P702', label: 'encoded by',           ask: 'is it encoded by' },
  { id: 'P682', label: 'found in taxon',       ask: 'is it found in' },
  { id: 'P780', label: 'has symptom',          ask: 'does it have the symptom' },
];

export async function sparql(query) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, 1500 * attempt));
    try {
      const res = await fetch(ENDPOINT + '?format=json', {
        method: 'POST',
        headers: { 'Accept': 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
        body: 'query=' + encodeURIComponent(query),
      });
      if (res.status === 429 || res.status >= 500) { lastErr = new Error('SPARQL ' + res.status); continue; }
      if (!res.ok) throw new Error('SPARQL ' + res.status + ' ' + (await res.text()).slice(0, 200));
      const data = await res.json();
      return data.results.bindings.map(row => {
        const out = {};
        for (const [k, v] of Object.entries(row)) out[k] = v.value;
        return out;
      });
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

const qidOf = uri => (uri || '').split('/').pop();

const NEURO = /brain|neuro|cerebr|cortex|lobe|nucleus|gangli|nerve|synap|axon|dendrit|anatomical|anatomy|organ|gland|receptor|neuron|spinal|structure|region of the brain/i;
const WP = 'https://en.wikipedia.org/w/api.php';

// Wikipedia is the entity resolver: its search picks the primary topic a reader
// means ("hippocampus" is the brain structure there, a genus of fish on Wikidata's
// own search), and every article carries its Wikidata id. Both endpoints send CORS
// headers, so this works from the page itself.
async function wikiCandidates(text, limit) {
  const search = await fetch(`${WP}?action=query&list=search&srsearch=${encodeURIComponent(text)}&srlimit=${limit}&format=json&origin=*`).then(r => r.json()).catch(() => null);
  const titles = (search?.query?.search || []).map(s => s.title);
  if (!titles.length) return [];
  const props = await fetch(`${WP}?action=query&prop=pageprops&titles=${encodeURIComponent(titles.join('|'))}&format=json&origin=*`).then(r => r.json()).catch(() => null);
  const pages = Object.values(props?.query?.pages || {});
  const out = [];
  for (const p of pages) {
    const qid = p.pageprops?.wikibase_item;
    if (qid) out.push({ qid, label: p.title, description: '', title: p.title });
  }
  return out;
}

async function wikidataSearch(text, limit) {
  const safe = String(text).replace(/["\\]/g, ' ').slice(0, 80);
  return sparql(`SELECT ?item ?itemLabel ?desc WHERE {
  SERVICE wikibase:mwapi {
    bd:serviceParam wikibase:api "EntitySearch";
                    wikibase:endpoint "www.wikidata.org";
                    mwapi:search "${safe}";
                    mwapi:language "en".
    ?item wikibase:apiOutputItem mwapi:item.
  }
  OPTIONAL { ?item schema:description ?desc FILTER(lang(?desc)="en") }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT ${limit}`).then(rows => rows.map(r => ({ qid: qidOf(r.item), label: r.itemLabel || qidOf(r.item), description: r.desc || '' })))
    .catch(() => []);
}

export async function searchEntities(text, limit = 8) {
  const [fromWiki, fromWikidata] = await Promise.all([wikiCandidates(text, 5), wikidataSearch(text, 8)]);
  const merged = new Map();
  for (const c of [...fromWiki, ...fromWikidata]) {
    if (!merged.has(c.qid)) merged.set(c.qid, { ...c, score: c.title ? 3 : (NEURO.test(c.description) ? 1 : 0) });
  }
  const list = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  // Fill in descriptions for the shortlist so the model can choose on meaning.
  if (list.length) {
    const values = list.map(c => `wd:${c.qid}`).join(' ');
    const rows = await sparql(`SELECT ?item ?itemLabel ?desc WHERE {
  VALUES ?item { ${values} }
  OPTIONAL { ?item schema:description ?desc FILTER(lang(?desc)="en") }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`).catch(() => []);
    const byQid = new Map(rows.map(r => [qidOf(r.item), r]));
    for (const c of list) {
      const r = byQid.get(c.qid);
      if (r) { c.label = r.itemLabel || c.label; c.description = r.desc || c.description; }
    }
  }
  return list;
}

export async function getValues(qid, propId, limit = 25) {
  const q = `SELECT ?value ?valueLabel ?stmt WHERE {
  wd:${qid} p:${propId} ?stmt .
  ?stmt ps:${propId} ?value .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT ${limit}`;
  const rows = await sparql(q);
  return rows.map(r => ({ qid: qidOf(r.value), label: r.valueLabel || qidOf(r.value), statement: qidOf(r.stmt) }));
}

export async function partOfChain(qid, depth = 4) {
  const chain = [];
  let current = qid;
  for (let i = 0; i < depth; i++) {
    const rows = await sparql(`SELECT ?item ?itemLabel WHERE {
  wd:${current} wdt:P361 ?item .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT 1`);
    if (!rows.length) break;
    chain.push({ qid: qidOf(rows[0].item), label: rows[0].itemLabel });
    current = qidOf(rows[0].item);
  }
  return chain;
}

export async function entityInfo(qid) {
  const rows = await sparql(`SELECT ?label ?desc WHERE {
  OPTIONAL { wd:${qid} rdfs:label ?label FILTER(lang(?label)="en") }
  OPTIONAL { wd:${qid} schema:description ?desc FILTER(lang(?desc)="en") }
} LIMIT 1`);
  const r = rows[0] || {};
  return { qid, label: r.label || qid, description: r.desc || '' };
}
