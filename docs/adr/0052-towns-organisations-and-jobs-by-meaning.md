# 0052. A second small model of our own finds towns, countries, regions, organisations and jobs

- Status: Accepted
- Date: 2026-12-31
- Decision: D52
- Decided by: dev223, in GRD-7, as the plan #2112 of the owner asks for these kinds; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2185

It stands beside [ADR 0038](0038-personal-data-by-meaning.md), whose model goes on finding names, addresses and user names as it did.

## Context

GRD-7 (#2185) asks for towns, countries, regions, organisations and jobs as kinds of personal data that an area switches on one by one, "by a list and the small model, judged by the sentence": `Reading` is a town in "I moved to Reading" and none in "I like reading", `Paris` none in "Paris Hilton". The bar: 95 % of 200 found for each kind, fewer than 2 % wrong alarms, the old kinds not one worse, less than 10 ms more for 5,000 characters, and nothing that leaves the server.

The small model of ADR 0038 (`packages/agent-runtime/src/content-checks/meaning/model.bin`) knows three kinds. Every area that hides names depends on its numbers.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A second model of the same build, asked only where an area has a rule for one of its kinds | 3.1 MB in the repository, about 25 MB of memory in the process that is there already | The old kinds stay as they are, to the last letter. Whoever does not ask pays nothing | Two models can speak of the same words, so a rule has to say who holds |
| B. The first model trained again with eight kinds | One file | One answer for each word | Every number of ADR 0038 moves a little, for areas that never asked for a town |
| C. Lists alone | No training | Fast, and easy to read | "Essen", "Hof", "Nice", "Orange" and "Reading" are hidden everywhere, and no list has the firm that was founded last week |
| D. A multilingual transformer | Half a gigabyte of memory, a quarter of a second for a page on one core | The best numbers in an encyclopedia | ADR 0038 and ADR 0020 say why not |

## Recommendation

A. "Not one of the old kinds worse" can be promised only when the old model stays as it is.

## Decision

Accepted on 2026-12-31.

- **What it is.** The same linear chain (a conditional random field, `meaning/chain.ts`) with other features: the word and its neighbours, which names of seven lists stand there as one phrase (large towns, places, countries, regions, well-known firms, organisations, jobs), what the lists of the first model know of the word, and the whole row of words with a capital that it belongs to, with what stands before and behind that (`places/features.ts`). The last one finds a firm that no list knows: "Coast Road Baptist Church", "Theater Laterne".
- **A few rules beside it** (`places/find-places.ts`, `places/houses.ts`, `places/labels.ts`): what a field or the head of a column says of its value; a word that says what kind of house or club a name with capitals belongs to ("Rettungswache Barmen", "Union Steam Laundry"), where a little of the model's sureness is enough; a name of a person goes before a town of the same name ("Florence was a wonderful hostess"); and in German who is named by what they lead ("ist Einkaufsleitung").
- **The lists hold no word that can be read out of them** (Bloom filters, `meaning/known-words.ts`). A name of a list is a hint and never hides anything alone.
- **Where it runs.** In the process of the first model, read from the disk when the first text of an area needs it (`meaning/worker.ts`). When it cannot run, nothing goes on unlooked, as in ADR 0038.
- **Who holds where both speak of the same words** (`meaning/by-meaning.ts`): a name inside of an organisation is a part of it ("Weber GmbH"), a person with a first and a family name stays a person ("Anna Essen"), and a kind with which the area is stricter never gives way to one that it treats milder.

### What it was trained with

`scripts/personal-data/places/prepare.py` names each source with its licence: Nemotron-PII and WikiNER (CC BY 4.0), two sets of made-up texts (Apache-2.0, MIT), towns, regions and countries of GeoNames (CC BY 4.0), organisations, regions and jobs of Wikidata (CC0), names of firms in the register of legal entities of the GLEIF (CC0), names of occupations of ESCO (European Commission, CC BY 4.0) and of O*NET (CC BY 4.0), sentences of every day from Tatoeba (CC BY 2.0 FR), and 150,000 texts that `made-up-texts.ts` puts together out of frames, with values from the lists and with names of organisations that nobody has. Four models learned from it, three of them without 10, 20 and 30 of 100 names of the lists, so that they do not take a word for nothing because no list has it. The model in the repository is the mean of the four, without the numbers that say next to nothing. No text of a customer, and no line of these sources is in the repository. [NOTICE](../../NOTICE) names them.

### What was measured

On 2026-12-31, on a machine with four processors. Every letter or note of the sets holds one of each kind. Found means that a rule for this kind alone hides all of it.

| Set | Towns | Countries | Regions | Organisations | Jobs |
|---|---|---|---|---|---|
| First set, English and German, 200 of each kind | 199 | 200 | 199 | 197 | 199 |
| ... taken by mistake, in 200 texts without any | 3 | 0 | 1 | 2 | 1 |
| Second set, 200 of each kind (210 towns, 201 jobs) | 209 | 199 | 200 | 199 | 198 |
| ... taken by mistake, in 201 texts without any | 1 | 0 | 1 | 2 | 1 |
| Third set, 100 of each kind | 100 | 98 | 98 | 97 | 98 |
| ... taken by mistake, in 100 texts without any | 0 | 1 | 0 | 0 | 0 |
| Fourth set, 202 of each kind (204 jobs), **as it was read the first time** | 194 | 202 | **184** | **183** | **186** |
| ... taken by mistake, in 200 texts without any | 8 | 1 | 6 | 4 | 4 |
| The same set, after a few rules were written because of it | 197 | 202 | 185 | 193 | 187 |
| ... taken by mistake | 5 | 1 | 3 | 4 | 4 |

The first three sets were read while the model was made. The fourth one was written before that and read when the model was ready. So the bar of 95 % holds for towns and countries in texts that nobody has read, and for regions, organisations and jobs only in those that the model was made with: of these three it finds about 91 of 100 in new texts. It is the second model. The first one, of the same day, had learned from fewer names of firms and jobs and was read once with the third set: 85 of 100 organisations and 84 of 100 jobs. In the fourth set it finds 178 organisations and 160 jobs.

In texts of others that were kept out of the training it finds, of towns, countries, regions and organisations: 91, 99, 98 and 84 of 100 in 2,000 sentences of the German Wikipedia and 90, 95, 89 and 80 in as many of the English one (WikiNER, whose own marks are partly wrong), and 96, 100, 94 and 97 in 1,500 made-up business papers (Nemotron-PII, jobs 90).

| | |
|---|---|
| A text of 5,000 characters | 6.3 ms, 7.3 ms at most in 95 of 100, beside 5.6 ms of the first model |
| A document of a million characters | 1.1 s |
| Memory of the process | 25 MB more |
| The kinds of ADR 0038 | Not one letter of what they find changed: the same file, the same code |

## Consequences

- An area that hides organisations hides its own name too until it stands in `readable`. The guide says so.
- 3.1 MB more of numbers that nobody can read a change in. So a new `model.bin` comes only with the script that made it, and with the numbers of the test before and after.
- German and English were measured. French and Spanish have fewer made-up texts, and are only as good as the open sets say.
- Towns that are a word of every day, a firm of one plain word, and jobs that are a role for the moment ("the driver") are missed or taken wrongly now and then.

## Issues this unblocks

GRD-7 (#2185), and through it END-3 (#2213).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When a customer needs another language, or shows a kind of firm or town that is missed often: add frames and lists, train with `scripts/personal-data/places/train.ts`, write a fifth set of texts before anything is learned, read it once at the end, and compare the numbers of `bun test places`.
