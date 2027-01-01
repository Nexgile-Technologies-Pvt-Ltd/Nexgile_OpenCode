# The numbers, night by night

Every night a real model writes the two made-up products of [README.md](README.md) through the real product, and a program
counts what it wrote ([numbers.md](numbers.md)). This page is about what happens then: one page of numbers in the morning, a
comparison of two runs, and a release that waits for a person when a number fell. The task is #2235 of the plan "Specs in full
depth" (#2219).

```sh
bun run specs:depth night             # counts the newest run, keeps its numbers, writes the page of numbers
bun run specs:depth report            # writes the page again
bun run specs:depth compare <a> <b>   # what got better and worse between two runs
bun run specs:depth gate              # may a release go out?
bun run specs:depth fetch             # brings the nights here that GitHub keeps
```

## The page of numbers

`night` writes `infra/.data/specs-depth/nights/index.html`: one file, which opens without a server and asks nobody.

- **On top stands what got worse**, with the commits since the run before. Those that changed what the agent is told and may
  do come first.
- **Each number leads to its sentences** with one press: what was not found, which statement no source supports, which criterion
  names no source. The address of a number can be sent to somebody (`#<run>/<number>`).
- **A planted mistake that was not found** says where it was planted (the file, the line and its words), on which feature the answer
  sheet expects it, and which pages of this run are nearest to it: there somebody should have noticed it.
- **What nobody judged** has a list of its own beside the others ("Not judged"), and counts neither for a number nor against it.
- **The last 30 runs** can be opened, two of one night as well. A night without a run has a gap in its line. A file that cannot
  be read is left out, and the page names it.
- **A part that failed** stands above everything, with the step at which it ended. Numbers without a value say why.

A run is compared with the newest one before it that had the same switches on.

## When is a number worse?

A model never writes the same twice. So a number is called worse when one of these holds:

1. It met its target in the run before, and does not any more.
2. It lost more than 15 percent of itself, and more than chance explains: more than 2.8 standard errors of a difference.
   So 10 of 20 mistakes after 12 of 20 is no alarm, and 700 of 1,000 criteria with a source after 900 is one.

How far chance goes was read off two runs of one commit on 30 December 2026. They named a source for 43 and for 71 percent of
their criteria, and no page was worse. That is why three things are counted in:

- **A page is one throw.** The agent names a source for every criterion of a page or for none, so 500 criteria on 25 pages say
  as much as 25, not as 500. Each night keeps how far its pages are apart (`spread`).
- **A product may grow.** The shop has sources and the invoice product has few, so the number moves when one of them is longer.
  The comparison takes every product as large in one run as in the other, and says both values where they differ.
- **Money and time** vary by a tenth from run to run.

Ten made-up runs drawn from the pages of those two raise one wrong alarm at most (`scripts/__tests__/specs-depth-nights.test.ts`),
and a program that answers a third fewer cases is named every time. Of 40 planted mistakes, only a fall by more than half is
sure to be seen in one night: look at its line over several nights.

Pages, requirements, criteria, open questions and comments are never better or worse: more of them is not good by itself.

## A release

`gate` reads the last run and starts none. It ends with 0 when the release may go out, and with 1 when a person has to look:

| What it finds | Then |
| --- | --- |
| A number with a target, a wrong statement or a source is worse than at the last stable release | It waits |
| A number that the last release had is missing, a part of the last run failed, or the run is older than 7 days | It waits |
| There is no run at all, and a key is set | It waits |
| It costs or takes more than 15 percent more than at the last release, by chance or not | It waits |
| A target was missed at the last release already, or a loss may be chance | It passes, and says so |
| No key for a model is set, so nobody can measure | It passes, and says so |

**To let a waiting release go,** look at the page of numbers. Then say in one sentence why it is all right:
`--because="We cut the examples, and I read ten pages."` In the workflow: Actions, Release, Run workflow, choose the tag, switch
dry run off, and write the sentence into `depth_reason`. It stands in the summary of the run. A word such as "ok" is no sentence.

## The nightly workflow

`.github/workflows/specs-depth-nightly.yml` runs at 01:00 UTC and by hand. It starts the local stack, lets the model write both
products (`all`), counts, and writes the numbers into the summary of the run. The summary never holds a sentence of a page.

- **The file is not on `main` yet.** Files of workflows cannot be pushed from where this was built. The patch is in a comment of
  #2235; it holds the step of the release too.
- **It needs the secret `DEEPSEEK_API_KEY`**, which the owner sets, with a spending cap at the provider. Without it the run is
  green, skipped, and says so in one sentence.
- **A night costs less than $15**, or it ends there. What the last ones cost stands on the page.
- **When a part failed the run is red** and names the part and the step. It counts what there is all the same.
- **It keeps** `specs-depth-nights` (the page and the last 30 nights) and `specs-depth-exports` (what the model wrote, for
  30 days). To see the page, download the first one and open `index.html`.

To see the same on your machine: `bun run specs:depth fetch --repo=<owner/name>` with a token in `GH_TOKEN`, then
`bun run specs:depth report`.

## The first real numbers

[`results.json`](results.json) holds the numbers that were measured before the first night, without their sentences: those of the
morning of 30 December 2026, counted by hand before the work of the plan began, and the first runs of all four parts. They
stand on every page of numbers. `night --write` adds a run.

## Where things are

| | |
| --- | --- |
| `scripts/specs-depth/nights/night.ts` | `makeNight`: a run as numbers |
| `scripts/specs-depth/nights/keep.ts` | `keepNight`, `readNights`, `readResults`, `commitsBetween` |
| `scripts/specs-depth/nights/change.ts` | `changesOf`: what is worse, and how far chance goes |
| `scripts/specs-depth/nights/spread.ts` | `spreadsOf`: how far the pages of a night are apart |
| `scripts/specs-depth/nights/page-app.ts` | the page, as it runs in the browser |
| `scripts/specs-depth/page.ts`, `compare.ts`, `gate.ts` | `nightsPage` and `comparisonPage`, `compareNights`, `judgeRelease` |
