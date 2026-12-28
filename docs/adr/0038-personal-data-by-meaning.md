# 0038. A small model of our own finds names, addresses and user names in the Runtime

- Status: Accepted
- Date: 2026-12-28
- Decision: D38
- Decided by: dev168, in SAF-3, as the plan #1959 of the owner asks for these kinds; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2035

It supersedes [ADR 0020](0020-personal-data-names.md) for the Runtime. Specs stays as ADR 0020 says: no model looks at files that people upload there.

## Context

The checks of texts in the Runtime found what has a shape: cards, IBANs, keys, email addresses, phone numbers (`packages/agent-runtime/src/content-checks`, SHP-3). A name, a postal address and a user name have none, so they went to the vendor of the model as they were, and the Console said so. Whoever buys the Runtime for insurance claims or a hospital asks for this first.

SAF-3 (#2035) asks for these kinds "with the same model and lists as ADR 0020". There is no such model: ADR 0020 measured two and took neither, because one marked more than half of the technical sentences and the other a quarter, and both were too slow. Its last section says when to look again: a model of at most 150 MB that marks fewer than 1 in 20 technical sentences and reads 2,000,000 characters in under 20 seconds on one core, or a customer who needs names in letters.

The issue sets the bar: 95 % of names and addresses in 1,000 made-up texts in four languages, at most 3 % of other words hidden, under 80 ms more for a page in 95 of 100 cases, in the customer's network, and one program with one PostgreSQL (ADR 0034).

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A small model of our own: weights for features of each word and its neighbours, lists of names and words, and rules | 2 MB in the repository, 70 MB of memory, no library. We train it | 98 to 99 % of the names in our texts, 9 ms for a page | We look after it. It knows less of the world than a large model |
| B. A multilingual transformer (135 to 700 MB) with an ONNX runtime | An image twice as large, half a gigabyte of memory and more | Good names. No addresses and no user names without training | A quarter of a second for a page on one core, and one technical sentence in four marked: the smaller of the two in ADR 0020 |
| C. The model of the customer, asked for names before each call | Nothing to ship | Good names | Seconds and money for each text. An area without a model of its own would have to send the names out to ask whether they are names |
| D. A service of the customer that we call | An interface | Whatever they have | Nothing works on the first day. It is what SAF-6 and SAF-7 build, beside this |

## Recommendation

A. The bar for time and size rules out B on the servers that customers have, and C sends out what it should hide.

## Decision

Accepted on 2026-12-28.

- **What it is.** A linear model over hashed features with the best chain of labels for each sentence (a conditional random field), `meaning/model.ts`. Six lists (given names, family names, each frequent and rare, words written small, nouns) lie in it as bits. Rules before and behind it know titles, greetings, forms, postcodes and the names of streets (`meaning/find-meanings.ts`). The weights and the lists are one file, `meaning/model.bin`.
- **Where it runs.** In a process of its own that the Runtime starts when the first text of an area needs it (`meaning/finder.ts`), over its standard input and output, without a key and without an address in its environment. The Runtime stays one program: nobody installs or watches anything else.
- **Only for an area that asks.** With no such kind in the settings, no process starts and nothing changes.
- **When it cannot run, nothing goes on unlooked.** The area takes nothing in, and its open steps wait (`names_not_possible`).
- **No person decides about its version.** It is a file of the source, so each version of the Runtime finds the same in the same text.

### What it was trained with

`scripts/personal-data/meaning/prepare.py` names each source with its licence: WikiNER and Nemotron-PII (CC BY 4.0), two sets of made-up texts (Apache-2.0, MIT), names with their number of bearers from Wikidata (CC0), towns of GeoNames (CC BY 4.0), counts of words from Wikipedia and Tatoeba, and 60,000 texts that `made-up-texts.ts` puts together. No text of a customer, and no line of these sources is in the repository. [NOTICE](../../NOTICE) names them.

### What was measured

On 28 December 2026, on a container with four processors. A name counts as found when every letter of it is hidden; a title before it may stay.

| Texts | Names hidden completely | Addresses | Other words hidden |
|---|---|---|---|
| 1,000 made-up texts of ours, de, en, fr, es (`__tests__/personal-data.test.ts`) | 98.7, 99.0, 99.3, 99.3 % | 100 % | 0.05, 0.23, 0.27, 0.78 % |
| The sentences of ADR 0020, 55 names each in de, en, fr | 54, 54, 55 | | 1 of 30 technical sentences marked |
| Made-up messages with mistakes in the typing (`nym`, 400 for each language, not trained with) | 96.7, 98.0, 98.5, 98.1 % | 94, 83, 82, 94 % | 0.2 to 0.6 % |
| Made-up contracts, forms and files (`gretel`, the same) | 95.3, 95.5, 93.1, 93.2 % | 92, 95, 96, 92 % | 0.6 to 1.2 % |
| Sentences of an encyclopedia (WikiNER, the same) | 87.7, 94.5, 93.5, 84.1 % | | 0.2 to 0.8 % |
| The guides of this repository, 670,000 words | | | 0.25 %, most of them "Nexgile" |

A page of 3,000 characters takes 8 ms more in the middle and 14 ms in 95 of 100 cases, 2,000,000 characters take 3 seconds.

## Consequences

- Names stay readable now and then. The guide says how often, and says that this does not replace a contract with a vendor.
- "Nexgile" and other names of companies are sometimes taken for people. The list `readable` of an area is for that.
- 2 MB of numbers lie in the repository, and nobody can read a change in them. So a new `model.bin` comes only with the script that made it, and with the numbers of the test before and after.
- Names in Arabic, Chinese and other scripts are not found.
- The next kind by meaning, such as harmful content (SAF-4), can use the same process and the same way of training.

## Issues this unblocks

SAF-3 (#2035), and through it FIN-4 (#2090).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When a customer needs a language that is missing, when a text of theirs shows a kind of name that is missed often, or when a transformer of 50 MB reads a page in 50 ms on one core: measure it with `bun test personal-data` and the tests that `train.ts` prints, and write a new ADR.
