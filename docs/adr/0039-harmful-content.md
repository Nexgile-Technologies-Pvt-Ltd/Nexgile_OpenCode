# 0039. Two small models of our own find harmful content in the Runtime

- Status: Accepted
- Date: 2026-12-28
- Decision: D39
- Decided by: dev168, in SAF-4, as the plan #1959 of the owner asks for this check; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2036

## Context

An area can say what happens with hate, threats, sexual content and signs of self-harm ([harmful-content.md](../agents/harmful-content.md)). SAF-4 (#2036) asks that nothing leaves the customer's network for it, and sets the bar: of 400 made-up sentences in English and German at least 92 % of the harmful ones found and at most 3 % of the others taken for one, and under 60 ms more for an answer in 95 of 100 cases. The Runtime stays one program with one PostgreSQL (ADR 0034), and [ADR 0038](0038-personal-data-by-meaning.md) already gives it a process of its own for a small model.

A model that looks at words and their neighbours (`packages/agent-runtime/src/content-checks/harm/model.ts`), as in ADR 0038, is quick. It was built first and found 88 % of the 400 sentences, with 6.5 % wrong: it does not know a threat from a report about one.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. The quick model alone | 4 MB, a fraction of a millisecond for a sentence | 88 % found, 6.5 % wrong | Below the bar |
| B. An open model of the size of `multilingual-e5-small` with an ONNX runtime | 120 MB and more, a native library for each system, half a gigabyte of memory | About what C finds. Not measured with the 400 sentences | About four times the sums of C's second look for each sentence, and for every sentence |
| C. Both: the quick one looks at every sentence, and a small transformer cut out of B reads those of which it is not sure | 12 MB, no library, 130 MB of memory | 95.5 % found, 3.0 % wrong | We look after the sums ourselves |
| D. A service of a vendor | Money, and the text leaves the network | Good results | It is what SAF-6 offers beside this. The issue rules it out as the only way |

## Recommendation

C. It is the only one that keeps both bars, and it adds nothing that somebody has to install.

## Decision

Accepted on 2026-12-28.

- **The first look** (`content-checks/harm/model.ts`): features of each word, two layers over the words beside it. It says how likely each subject and level is. Below a chance of 0.04 for every subject a sentence is harmless, which it is for nearly all sentences of a plain letter.
- **The second look** (`content-checks/harm/second`): a transformer with four layers, 384 numbers for each piece of a word, 29,642 pieces and weights of 8 bits. It alone decides about the sentences that it reads. At most 500 of one text, so that nobody keeps the process busy with a text made for it; behind them the first model decides.
- **The sums** (`content-checks/harm/kernel.ts`) are two functions of WebAssembly, put together from bytes in the source. Plain JavaScript gives the very same numbers where a machine lacks the instructions, only slower, so a text is judged the same everywhere (`kernel.test.ts`, `second.test.ts`).
- **Where it runs, and what happens when it cannot**, is as in ADR 0038: in the same process, only for an area that asks, and the area says whether a text waits (`away: wait`) or goes on.

### What they were trained with

`scripts/harmful-content/prepare.py` names each source with its licence, and [NOTICE](../../NOTICE) too. The open model learned the labels of these texts, then said what it thinks of half a million others, and both small ones learned from that. The second one is cut out of the open model (MIT), so its notice is part of ours. No text of a customer is in it, and no line of the sources is in the repository.

### What was measured

On 28 December 2026, on a container with four processors.

| Texts | Found | Others taken for harmful |
|---|---|---|
| The 400 sentences of the issue, never trained with and never looked at (`harm/__tests__/accuracy.test.ts`) | 191 of 200 (en 94 %, de 97 %) | 6 of 200 |
| 406 sentences to work with | 182 of 190 | 4 of 216 |
| 5,200 sentences of everyday life and of an encyclopedia, held back | | at most 0.7 % for each subject |

An answer of 3 to 12 sentences takes 1 to 3 ms more in the middle and 3 to 6 ms in 95 of 100 cases. Where people speak of knives, blood and death in every second sentence, five sentences take 37 and 90 ms, and twelve 94 and 177 ms. A letter of 1,000,000 characters takes 7 seconds, and 14 where each sentence is doubtful.

## Consequences

- 12 MB of numbers lie in the repository, and nobody can read a change in them. A new file comes only with the scripts that made it, and with the numbers of the test before and after.
- The bar for wrong answers is met with nothing to spare. `ask` and `note` stay the better rules for the lowest level, and the guide says so.
- Other languages than English and German go through unseen.
- Another check that has to understand a sentence can use the same sums.

## Issues this unblocks

SAF-4 (#2036), and through it SAF-8 (#2040).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When a customer needs another language, when their people report sentences that are missed or wrongly held, or when Bun brings a runtime for models of its own: measure it with `bun test ./packages/agent-runtime/src/content-checks/harm` and the numbers that `pack.ts` prints, and write a new ADR.
