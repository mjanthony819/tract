# Tract - NeuroQuest 2026 submission

## Project name
Tract

## One line
Trace a claim about the brain back to the statement it stands on.

## The claim that made me build it

The hippocampus is part of the frontal lobe.

That sentence is wrong, and a student who writes it will lose marks for it. Now ask a chatbot, and you get a confident
paragraph explaining that the hippocampus is actually in the temporal lobe - correct, unarguable, and completely
uncheckable. You cannot see where the answer came from, so the only thing you can do is trust it or don't.

Tract does something different with the same claim. It looks up the hippocampus and the frontal lobe, asks Wikidata what
the hippocampus is part of, and finds two statements: part of the temporal lobe, and part of the limbic system. Then it
says **not settled** - because no statement it fetched says the claim is false, and absence of a statement is not proof.
Beside the verdict it draws the anatomy: hippocampus, temporal lobe, limbic system, brain.

That is the whole idea. A claim about the brain is only as good as the statement under it, so the tool's job is to show
you the statement - or to refuse.

## What it does

Paste a claim about the brain. The agent:

1. **Reads it** into a subject, a relation and an object.
2. **Resolves both entities** - through Wikipedia's primary-topic search, then each article's Wikidata id. This matters:
   Wikidata's own search returns ten species of seahorse for "hippocampus".
3. **Picks one relation** from a fixed neuroscience vocabulary: part of, has part, subclass of, instance of, location,
   anatomical location, encoded by, found in taxon, has symptom.
4. **Asks Wikidata** for every value of that relation on the subject.
5. **Decides**, under rules the code enforces, not the model:
   - *supported* - the object's id is in the statements that came back, or it is reachable up the part-of chain, in
     which case the whole path is kept and drawn;
   - *contradicted* - a single-valued relation (location, anatomical location) returns a different value, or a part-of
     claim's statements run the other way;
   - *not settled* - anything else, with the statements the data does contain shown beside it.
6. **Retries once** with a different relation before it gives up.

Every step appears in the trace pane as it happens, including the query shape that was sent.

## Why the path is the point

"The substantia nigra is part of the midbrain" is not a statement in Wikidata. It is true because the substantia nigra
is part of the cerebral peduncle, and the cerebral peduncle is part of the mesencephalon, which is the midbrain. Tract
walks that chain, keeps each hop with its statement id, and draws it. The reader does not get a verdict, they get the
anatomy and the two statements that make the verdict true. Turn the claim around - "the midbrain is part of the
substantia nigra" - and the same walk finds the chain running the other way, so the answer is contradicted.

## How I built it

No framework, no build step, no dependencies: `index.html`, `styles.css`, and ES modules.

- `wd.js` - Wikidata and Wikipedia access. One CORS-clean SPARQL endpoint for the graph, Wikipedia for entity
  resolution, retries on Wikidata's rate limits, and the part-of chain walk.
- `model.js` - OpenAI-compatible client, serialised so the free endpoint is not hammered, paced and backed off.
- `agent.js` - the loop above, with the verdict rules in code.
- `app.js` - the page: recorded-run selector, verdict card, the path drawing in SVG, trace pane, statements table, live
  mode with model settings kept in localStorage.
- `record_runs.mjs` and `eval/` - the recorder and the scored claim set.

## What it scored, including the miss

Seven claims, each labelled by hand before it was run. **Six matched.** The full table and the statement behind every
row are in the README and in `eval/results.json`.

The miss: "the cerebellum is part of the brain" came back **not settled** when I had labelled it supported. Wikidata's
chain runs cerebellum, metencephalon, rhombencephalon, encephalon - and "brain" is a separate item that the chain never
reaches. The claim is true and a reader would call it supported. The tool will not, because no statement it fetched
says so. That is the honest failure mode of checking against a graph, and it is in the README rather than dropped from
the table.

## Challenges

- **Entity resolution was the real work.** Anatomy words are ambiguous ("hippocampus" is a fish genus), and Wikidata's
  search is built for its own editors, not for a reader's meaning. Routing through Wikipedia's primary topic fixed it.
- **Rate limits that look like wrong answers.** Wikidata throttles bursts; a silently empty chain walk turned a
  contradiction into "not settled" until the queries were retried. I only caught it because the same claim behaved
  differently on a second run.
- **Resisting the temptation to be confident.** Every honest rule here made the tool answer "not settled" more often,
  which looks worse in a demo and is the entire point of the product.

## What it is not

- Wikidata is not a primary source, and a missing statement is not evidence of falsehood.
- One relation at a time; claims needing arithmetic, comparison or two relations come back not settled.
- English labels only, four hops up the chain, and the fixed vocabulary above.

## Links

Live: https://mjanthony819.github.io/tract/
Code: https://github.com/mjanthony819/tract
Video: https://youtu.be/ga4jX2ctmaA

## AI disclosure

The code was written with AI coding agents under my direction, and I can explain every part of it. The product is
itself an agent: the model plans, resolves entities and chooses the relation; the code fetches the statements and
decides what counts as evidence.
