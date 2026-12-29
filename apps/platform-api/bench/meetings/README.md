# What a real model reads out of a meeting (KNW-4)

The panel **From this meeting** ([what a meeting decided](../../../../docs/specs/knowledge.md#what-a-meeting-decided)) stands on
the answer of a model. `run.ts` gives a model the three made-up meetings of
`packages/spec-model/src/__tests__/fixtures/meetings.ts` with the prompt of the product, reads its answer as the product does, and
counts. The meetings hold what goes wrong in real ones: a decision that is said twice, one that is taken back later, one that is the
opposite of what a page says, a talk without a result, two languages, nobody who is named, and a sentence that sounds like an
instruction to whoever reads it. Nobody and nothing in them is real.

```sh
ANTHROPIC_API_KEY=... bun apps/platform-api/bench/meetings/run.ts --model <model> --times 5 --show
OTHER_API_KEY=... bun apps/platform-api/bench/meetings/run.ts --kind openai-compatible --address https://... --key OTHER_API_KEY --model <model> --prices <in>,<out>
```

Only a key of your own counts, never one of a customer. The command ends with 1 when the middle one of the runs misses a target.

## Measured on 2026-12-29

14 decisions in three meetings of 5 to 8 minutes; the worst and the best of the runs:

| | Target | `deepseek-flash`, 5 runs | `deepseek-v4-pro`, 3 runs |
|---|---|---|---|
| Decisions found | 12 | 13 to 14 | 13 |
| On the right page | 11 | 12 to 13 | 12 |
| The time right within 10 seconds | 12 | 13 to 14 | 13 |
| That nobody made | at most 1 | 0 | 0 |
| Only talked about, and taken as decided | at most 1 | 0 | 0 |
| Cost of a meeting | | US$0.007 | US$0.032 |

What this says:

- **The larger model is no better here**, at five times the price.
- **What is missed** is the same in nearly every run: in the meeting about returns, one of the two decisions about who pays the
  shipping. A person finds it when they read the text beside the cards.
- **What is on another page:** "Invoice payment waits until February" is about a page that does not exist yet. Some answers call it
  "Pay by invoice", some give it no page: then it becomes a note of the phase of the plan.
- **The time was right for 9 of 14 before**, because a transcript in which nobody is named has a time for each paragraph only, up to
  87 seconds before the words. Now a pause of 10 seconds gives the words after it a time of their own, and the place of a sentence in
  its paragraph says about when it was said (`saidIn` in `packages/file-readers/src/transcript-text.ts`).

What this does not say: how a meeting of an hour with ten people is read, and one that a speech model wrote down with mistakes.
