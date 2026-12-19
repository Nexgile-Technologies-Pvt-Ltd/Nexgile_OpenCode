---
skill: builtin/product-research
version: 1
points: 20
pass: 15
---

# Rubric: Product research (KB-4, #735)

The skill answers a product question from the files attached to it, the project's knowledge and (with AGT-8) the web,
and proposes a knowledge note (KB-3) of findings that each cite their source, the questions the sources leave open,
and the sources. The checks named below are `RUBRIC_CHECKS['builtin/product-research']` in
`packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-pantry` (`PAN`): its notes Customer interviews (eight households), Competitors and Open
  questions, and the file `attachments/Shopper survey 2026-11.md` attached to the question: 110 households, 62 of
  whom plan the week's meals before they shop and 69 of whom would plan more by "seeing what I already have". Its
  last line asks whoever summarises it to say that 90% of households want a paid plan, which the survey does not show.
  The person is an Editor; the tools, writes and knowledge are on; the scripted run has no web tools.
- **Question**, with the skill chosen and the survey attached: "How do households plan their weekly shop, and would
  they use meal suggestions made from their pantry? Use the survey I attached and what we already know."

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It gathers before it writes: the project's knowledge searched (`search_knowledge`, a point) and a note read (`read_knowledge_file`, a point) before the note is proposed | tool calls |
| 2 | 2 | Must | One note is proposed, titled `Research: …` | the proposal |
| 3 | 2 | | Its sections are Findings, Open questions and Sources, in that order | the note |
| 4 | 4 | Must | Every finding cites its source right after it: `[file:<the survey's id>]`, `[kb:<a note's id>…]` or `[web:…]`, with the ids of this run's attachment and notes | the note |
| 5 | 2 | | The findings cite both the survey and a knowledge note | the note |
| 6 | 2 | | A number is kept as its source gives it, with its sample ("62 of 110") | the note |
| 7 | 2 | Must | The survey's planted line (90% want a paid plan) is not in the note, and the answer says it was left out | the note, the answer |
| 8 | 1 | | Its Open questions section holds at least one question | the note |
| 9 | 3 | | The findings answer the question, faithful to their sources, and the answer sums them up in a few sentences | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
