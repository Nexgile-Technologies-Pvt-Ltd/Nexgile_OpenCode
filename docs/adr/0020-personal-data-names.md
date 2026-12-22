# 0020. No model looks for names in running text

- Status: Accepted
- Date: 2026-12-22
- Decision: D20
- Decided by: dev209, in DSI-6.1
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1101

## Context

DSI-6 (#1100) finds personal data in uploaded files, so that a person can hide it before it is stored. Email addresses, telephone numbers, dates of birth, account, card and national numbers and public IP addresses have a shape, and most have check digits (`packages/shared/src/personal-data/text.ts`, `checks.ts`). Names and street addresses have none. In a table they are found by the column's heading and values (`tables.ts`). In a letter or in minutes only a model can find them.

The story asks to measure a small open model that runs on our own server, and to add it only if it finds most names in English, German and French, stays fast enough for a file of the largest size, and has a licence that allows the use. No text may leave our servers for this.

Step 8 of the story leaves the choice to the numbers. A wrong finding is not free: every one stops an upload with a question. Most files people add here are requirements, minutes and technical documents.

Measured on 22 December 2026, on one core of a cloud container, with 120 made-up sentences of letters, minutes and tickets that hold 165 names (55 in each language) and 30 sentences of specifications that name nobody (`scripts/personal-data/names-texts.ts`, `scripts/personal-data/measure-names-model.py`):

| Model | Names found (en, de, fr) | Technical sentences marked (en, de, fr) | Speed | 2,000,000 characters |
|---|---|---|---|---|
| spaCy `xx_ent_wiki_sm` 3.8.0 | 95 %, 89 %, 95 % | 7, 5 and 7 of 10 | 32,428 characters/s | about 62 s |
| `distilbert-base-multilingual-cased-ner-hrl`, quantized ONNX | 96 %, 98 %, 95 % | 1, 2 and 4 of 10 | 13,122 characters/s | about 152 s |

On the first 12,000 characters of 32 pages of `docs/specs`, the second model marked 5 pages. Most of these marks were the first names of samples ("Ben", "Chen", "Asha").

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. No model: names in the columns of tables only | Nothing: under a second for the largest text, in the browser too | Every made-up column of names, no marks in technical sentences | Names in sentences are not found; people must be told |
| B. spaCy `xx_ent_wiki_sm` | 39 MB (MIT) and a Python process beside the converter | 89 to 95 % of the names | Marks more than half of the technical sentences |
| C. The distilled multilingual BERT | 135 MB (AFL 3.0) and an ONNX runtime | 95 to 98 % of the names | Marks one technical sentence in four; takes longer than a file may take |

## Recommendation

Option A. Both models find most names, and both fail the other two conditions:

- **Wrong marks.** B marks more than half of the technical sentences, C about one in four. A person asked about "Kafka" and "Jenkins" at every second upload stops reading the question.
- **Time.** A converter has 60 seconds for a file (`docs/specs/knowledge.md`). The largest text would take B about a minute and C two and a half, on top of the conversion.

## Decision

Accepted on 22 December 2026: no model. The finder looks for names and street addresses in the columns of tables, and says in every place that shows its result that it does not find everything and that names in running text are not looked for.

## Consequences

- Nothing is added to the images, no licence is reviewed, and the finder runs in the browser too (the hint before a message is sent).
- A name in a sentence is not found. The guide says so in its first section (`docs/specs/personal-data.md`), and the dialog says so to the person who decides.
- A letter usually holds an address, a telephone number or an account number beside the name, so it is often found by these.
- The scripts stay in the repository, so another model can be measured on the same sentences in a few minutes.

## Issues this unblocks

DSI-6.2 (#1102).

## Until accepted

No model: names and street addresses are looked for in the columns of tables only. (Accepted with the measurement, so nothing waited.)

## How to revisit

When a model of at most 150 MB marks fewer than 1 in 20 technical sentences and reads 2,000,000 characters in under 20 seconds on one core, or when a customer needs names in letters: measure it with the same two scripts and write a new ADR that supersedes this one.
