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

## Everything that a decision needs (SOU-4)

In full depth ([what a decision needs](../../../../docs/specs/knowledge.md#what-a-decision-needs)) the agent reads the meeting and then goes
through the cases of what was decided. `depth.ts` does both with a transcript and the pages of a product, three questions at a time as an
organisation may ask them, and says how long it took. The pages are an export of `bun run specs:depth new`
([the measurements](../../../../docs/test-scenarios/depth/README.md)).

```sh
cd apps/platform-api
DEEPSEEK_API_KEY=... bun bench/meetings/depth.ts --pages <run>/new --show
DEEPSEEK_API_KEY=... bun bench/meetings/depth.ts --pages <run>/new --thinking points=low,cases=low --meeting <file.vtt>
```

Measured on 2026-12-31 with `deepseek-flash`, the invoice product with 9 features and 94 criteria:

| Meeting | How the model thinks | Read in | All in | Decisions | Criteria and questions | Cost |
|---|---|---|---|---|---|---|
| 10 minutes, 12 decisions | as it does by itself, in the application | 120 s | 319 s | 20 | 1 and 25 | US$0.22 |
| the same | `low` | 89 s | more than 211 s | | | |
| the same | not at all, before the prompts asked for notes | 6 s | 12 s | 20 | 6 and 11 | US$0.021 |
| the same | not at all, with notes in its answer, 9 runs | 7 to 8 s | 17 to 22 s | 16 to 18 | 1 to 8 and 14 to 22 | US$0.025 |
| 45 minutes, the same decisions between other talk | the same, 3 runs | 10 to 11 s | 22 to 26 s | 15 to 25 | 2 to 6 and 16 to 19 | US$0.034 to 0.053 |

What we learned:

- **Nine tenths of the time was thinking**, and `low` was hardly less. A model that may not think first finds less: it called a rule that the
  meeting changed on purpose a contradiction, and it did not ask what happens when the deputy is away as well.
- **So the answer itself holds the notes**: what was talked about, how it ended and which statements it touches (`talked`); what a decision relies on
  (`relies`), and one short note for every case of the list (`looked`). With them it finds what it found by thinking, in a fifteenth of the time.
- **Notes as text in front of the answer are worse than notes in it.** They grew to 20,000 tokens, and once the answer itself never came.
- **Hundreds of short texts have a slip now and then**, such as a quote that is missing. The notes are cut out before the answer is read, and what is
  broken elsewhere costs its own entry. One answer in twenty had only the first of its decisions: the product asks for the others by itself.
- **A yes or no is a weak answer.** Asked whether the meeting knew of the old rule (`knew: true`), one answer in five said no about every page, although
  "in my brief version it gets one file each night" stood a line above. Asked for the words that prove it (`knewBy`), 8 answers of 8 found them. 31 December 2026.
- **Two answers in ten stopped after their notes**: ten decisions in `talked`, none or one in `points`. The product compares the two and asks once more.
- The 129 statements of six runs (90 different ones) were read by hand beside the meeting. One of them says what nobody said: it has the five seconds
  before the answer of the ledger and not after it. None has a number, a name or a reason of its own.

## Which sentences still tell an old rule (SOU-4)

When a meeting decided a rule anew, the other pages may tell the old one in words of their own
([a rule that a meeting decided anew](../../../../docs/specs/value-changes.md#a-rule-that-a-meeting-decided-anew)). `old-rules.ts` takes the pages
of an export and what was decided, picks the sentences as the product does, and prints which of them the model names and what it writes there.

```sh
DEEPSEEK_API_KEY=... bun apps/platform-api/bench/meetings/old-rules.ts --pages <run>/change --rules <what-was-decided.json> --thinking off
```

Measured on 2026-12-31 with `deepseek-flash`, the invoice product after its meeting: 13 pages, 17 decisions, 7 of them rules that other sentences may
contradict, 120 sentences asked about. By hand, 11 of these still told an old rule: 7 of the nightly file for the ledger, 4 of the first approval that
stays valid.

| How it is asked | Seconds | Found | Wrong | Cost |
|---|---|---|---|---|
| each rule alone, thinking a little | 58 | 11, the seven of the ledger up to five times each | 6: what the decision only adds was added | US$0.052 |
| all rules together, thinking a little | 67 | 11 | 0 | US$0.020 |
| all rules together, without thinking | 2 | 10 | 2 | US$0.003 |
| all rules together, thinking in the answer (`looked`) | 3 | 11 | 0 to 2 | US$0.004 |

The product asks in the last way. What is "wrong" there are two lines that leave credit notes out already and were to go; the prompt says since that a
place which agrees with a decision fits.
