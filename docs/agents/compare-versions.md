# Compare two versions

A model answers differently each time. "Yesterday 82%, today 85%" can be chance. `compareVersions` of `@nexgile/agent-spec/compare` takes the
results of two versions that ran the same tests and says whether the new one is better, worse, or whether nobody can say (EVL-2, #1424).

[`nexgile-agents test --before <package>`](tests.md#how-often) runs the tests with both versions and compares them. In code:

```ts
import { compareVersions } from '@nexgile/agent-spec/compare'

const result = compareVersions(
  [{ caseId: 'small-refund', runs: [{ result: 'passed', costUsd: '0.012', ms: 4100 }] } /* ... */], // the old version
  [{ caseId: 'small-refund', runs: [{ result: 'failed', costUsd: '0.009', ms: 3900 }] } /* ... */], // the new one
)
result.verdict // 'better' | 'worse' | 'no_clear_difference' | 'too_few_cases'
```

It is a pure function: the same results and the same seed give the same answer, bit for bit, in Bun, in Node.js and in a browser.

## The four answers

| Answer | When |
| --- | --- |
| `better`, `worse` | The test below gives a likelihood of at most 5%, **and** the range of the difference leaves out 0 |
| `too_few_cases` | Neither, and with these cases a difference of 20 points could be missed. `casesNeeded` says about how many are needed, always at least 14 |
| `no_clear_difference` | Neither, and there are enough cases to see a difference of 20 points (`matters`). A smaller one can still be there: the range says how large |

## The numbers behind it

- **`passed`**: the share of passed runs, as the average over the cases, and the range in which the true difference lies with a confidence of
  95%. The range comes from a paired bootstrap: the cases are drawn again 10,000 times. The *cases*, not the runs: five runs of one case say
  nothing about other cases.
- **`everyRun`**: the share of the cases that are solved in **every** run. This is what a customer feels. A version that solves each case in 9
  of 10 runs solves only 73% of the cases three times in a row. With 3 runs in one version and 5 in the other, both are counted for 3.
- **`test`**: how likely a difference this large is when both versions are equally good. With one run each it is McNemar's exact test. With
  several runs the two versions change places within the cases, which is the same idea.
- **`cost`** and **`time`**: the average cost of a run, and the median time with the longest run. A case without a known price is left out of
  the cost and counted. There is no factor (`ratio`) from free to paid.
- **`changed`**: the cases that got worse and those that got better.

## What is compared

Only the cases that both versions have and that ran in both. The others are named in `cases`. A run that **could not run**, because the test
itself broke, is neither passed nor failed. In `everyRun` its case does not count as solved, because nobody saw it.

## How many cases and runs

`casesNeeded({ errorRate: 0.01 })` says how many cases without a failure are needed to claim an error rate below 1%: 299. For 5% it is 59, for
10% 29. `errorRateBelow({ failures: 3, cases: 100 })` turns the question round: 7.6%.

Run each case at least three times. The simulations of `src/compare/__tests__/fair.test.ts` say why (100 cases, the new version solves 20
points more):

| | Found |
| --- | --- |
| 3 runs of each case | 99% and more |
| 1 run, from 60% to 80% or higher | 82% to 97% |
| 1 run, from 40% to 60%, each case like the throw of a coin | 75% |

Two versions that are the same were called better or worse in 0.3% to 4.1% of the comparisons, also with 1 run against 5 or 2 against 6. With
the range alone, and without the exact test, it would be 4.5% to 9.9%.

## What it cannot do

- It says nothing about work that the tests do not hold. Ten new cases from real life are worth more than ten more runs.
- Whoever compares again and again until the answer is `better` will get it by chance: up to one in 40 comparisons of two equal versions says so.
- Two versions of a test are two tests. Run both versions on the same one.
