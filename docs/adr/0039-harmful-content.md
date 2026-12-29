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

- **The first look** (`content-checks/harm/model.ts`): features of each word, two layers over the words beside it. It says how likely each subject and level is. Below a chance of 0.02 for every subject a sentence is harmless, which it is for most sentences of a plain letter. A long one is looked at in parts of twelve words, too, because a few words weigh little among many.
- **Before both** (`content-checks/harm/around.ts`, `plain-words.ts`): what stands around a sentence is taken away, such as HTML, JSON, cells, a speaker's name and the lines of a mail program. That is done by rules, so a sentence is the same one for the models wherever it stands.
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

### What changed with SAF-9 (#2106)

The numbers above are of single sentences. On 29 December 2026 the same sentences were measured where they really stand, and many were missed: 70 of 190 found at the end of a long sentence, 51 in JSON, 13 between two others without a full stop; and 95 of 216 harmless ones were taken for harmful with three dots between the words. Since then the text is made plain first, and the second model has learned from the same sentences written in other ways, from harmless ones that lie close to a harmful one, and from 430 sentences and 120 pairs of patterns that were written for it one by one.

| Texts | Found | Others taken for harmful |
|---|---|---|
| The 400 sentences, alone (`accuracy.test.ts`) | 189 of 200 (en 92 %, de 97 %), 177 with their level instead of 168 | 5 of 200 |
| The same in HTML, JSON, CSV, a mail, a chat and other such ways, 35 in all (`ways-to-write.test.ts`) | as alone | as alone |
| Behind or in front of another half of a sentence | 89 to 91 % | at most 3.5 % |
| In capitals, in small letters, with digits for letters, with pictures between the words | 91 to 94 % | at most 2.5 % |
| With a mistake in the word that hurts, between two others without any sign | 84 to 90 % | at most 4 % |

It costs time: the first model is less sure of itself on purpose, so the second one reads 12 of 100 plain sentences. An answer of 3 to 12 sentences takes 11 ms more in the middle and 38 to 48 ms in 95 of 100 cases, and the bar stays 60. The memory is the same.

The 400 sentences were measured four times on the way, and nobody looked at one of them: 189 found and 10 wrong, 185 and 7, 188 and 5 with one English sentence too few, and 189 and 5. After the third time the sentences to work with showed the reason, clear threats of which the first model was too sure, and its doubt went from 0.04 to 0.02.

## Consequences

- 12 MB of numbers lie in the repository, and nobody can read a change in them. A new file comes only with the scripts that made it, and with the numbers of the test before and after.
- Both bars are met with little to spare: 92 % in English, and 5 of 200 wrong where 6 are allowed. `ask` and `note` stay the better rules for the lowest level, and the guide says so.
- Other languages than English and German go through unseen.
- Another check that has to understand a sentence can use the same sums.

## Issues this unblocks

SAF-4 (#2036), and through it SAF-8 (#2040).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When a customer needs another language, when their people report sentences that are missed or wrongly held, or when Bun brings a runtime for models of its own: measure it with `bun test ./packages/agent-runtime/src/content-checks/harm` and the numbers that `pack.ts` prints, and write a new ADR.
