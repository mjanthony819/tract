# Tract

Trace a claim about the brain back to the statement it stands on.

Paste a claim. An agent resolves the two entities it mentions, picks the relation the claim asserts, queries
Wikidata for that relation, and then decides: **supported**, **contradicted**, or **not settled**. Every verdict
carries the statement it rests on - the subject, the property, the value, and the Wikidata statement id - and, when
the claim is true further up the chain than one hop, the path of statements that gets there.

## Why this is not a fact-checker with a brain emoji

Three things make it a different tool from "ask a model if this is true":

1. **The model never decides the verdict.** It reads the claim, picks which Wikidata item each entity is, and picks
   which relation to test. The code then goes and gets the statements. A verdict of `supported` requires the object's
   QID to be in the statements that came back in this run; `contradicted` requires a single-valued property that
   disagrees, or a part-of claim whose statements run the other way. Nothing else can produce those two labels.
2. **The answer is a path, not a label.** "The substantia nigra is part of the midbrain" is not recorded in Wikidata as
   one statement. It is true because the substantia nigra is part of the cerebral peduncle and the cerebral peduncle is
   part of the mesencephalon. Tract walks that chain, keeps every hop, and draws it, so the reader learns the anatomy
   instead of receiving a verdict.
3. **It refuses.** If no statement settles a claim, the answer is `not settled` - with the statements the data does
   contain, so the reader can see what is missing. A missing statement is not evidence of falsehood, and Tract never
   pretends otherwise.

## How the loop works

1. **Plan** - the claim is split into subject, relation and object.
2. **Resolve** - both terms are looked up. Wikipedia's search decides which entity a reader means (Wikidata's own
   search returns ten species of seahorse for "hippocampus"), and each article carries its Wikidata id.
3. **Relate** - the model picks one property from a fixed neuroscience vocabulary: part of, has part, subclass of,
   instance of, location, anatomical location, encoded by, found in taxon, has symptom.
4. **Query** - the code asks Wikidata for every value of that property on the subject.
5. **Judge** - a direct match supports the claim; a walk up the `part of` chain can support it transitively, keeping
   the path; a reversed `part of` chain contradicts it; a single-valued property with a different value contradicts it.
6. **Retry** - if nothing settles the claim, the model may try one more relation before the answer becomes
   `not settled`.

Every step is visible in the trace pane as it happens, including the SPARQL shape that was sent.

## Recorded runs

The page opens on a recorded run: a real end-to-end run of this agent, saved with its full trace, the statements it
returned and the path it built, stamped with the time it was recorded and the model it ran on. Recorded runs need no
key and no model access, and they are real output, not mockups. Pick another from the selector.

## Live mode

Press **Model** to point the page at any OpenAI-compatible endpoint. The default is a public keyless endpoint with a
bursty free limit, so live runs sometimes wait or retry; a key makes them reliable. The key stays in `localStorage`
in your browser and is sent only to the endpoint you name.

## What it is not

- **Wikidata is not a primary source.** It is a structured summary of what sources say. Tract tells you what the
  graph contains, not what is true in the world.
- **Absence is not falsehood.** No statement means `not settled`.
- **One relation at a time.** A claim that needs two relations, arithmetic, or a comparison of quantities is out of
  scope and comes back `not settled`.
- **English labels only**, and only the properties in the vocabulary above.

## Layout

```
index.html        the page
styles.css
app.js            UI: recorded runs, trace pane, path drawing, live mode
agent.js          the loop: plan, resolve, relate, query, judge, retry
wd.js             Wikidata and Wikipedia access, entity resolution, part-of chains
model.js          model client: OpenAI-compatible, paced, retries, lenient JSON
record_runs.mjs   records real runs into runs.json
eval/             the claim set and the runner that scores it
```

## AI disclosure

The code was written with AI coding agents under my direction, and I can explain every part of it. The product is
itself an agent: the model plans and resolves and chooses the relation, and the code decides what counts as evidence.
