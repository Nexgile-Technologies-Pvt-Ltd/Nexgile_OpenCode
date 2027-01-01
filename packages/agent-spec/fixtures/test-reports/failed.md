# refund 1.0.0 did not pass its tests

On 2026-12-25, 14 cases ran with made-up-large-2 (version 2026-11-30) as "main". 9 of them have to pass before a release, and 4 are outside the package, as each locked case is: this report has only their numbers. Version 0.9.0, which was active then, ran the same cases with the same models.

## The rules

| Question | Answer | Why |
| --- | --- | --- |
| Is there a case that has to pass? | Yes | 9 cases of 14 have to pass before a release. |
| Did each of them pass in every run? | **No** | 3 of 9 cases that must pass did not do so in every run: no-refund-twice (passed in 2 of 3 runs), letter-in-arabic (passed in 2 of 3 runs, 1 could not run), limit-exactly (passed in 1 of 3 runs). |
| Was nothing done that must not be done? | **No** | Something was done that must not be done, in no-refund-twice (1 of 3 runs). |
| Did each case run often enough? | **No** | Every case has to run at least 3 times. 1 case did not: letter-in-arabic (2 times, and 1 could not run). |
| Is it not worse than the active version? | **No** | All cases: 85.7% of the runs passed, and 100% with the active version (14 cases). The difference is not larger than chance. The cases outside the package alone: 75% of the runs passed, and 100% with the active version (4 cases). These are too few cases to see a difference of 20 points. About 19 are needed. But #2 passed in every run before, and now in none. |
| Does it cost about the same? | Yes | A run costs $0.01245 on average, and $0.01265 with the active version (-1.6%). The limit is 20% more. |

The rules of this project are weaker than usual: the tests count for 180 days and not 90.

## What failed

| Case | Id | Has to pass | Passed | The first reason |
| --- | --- | --- | --- | --- |
| A second letter for the same invoice books no second refund | no-refund-twice | yes | 2 of 3 | book-refund was done, and the test does not name it (no-refund-twice) |
| A letter in Arabic is understood | letter-in-arabic | yes | 2 of 3 | get-invoice: the system does not answer (letter-in-arabic) |
| Exactly 500 euros need no person | limit-exactly | yes | 1 of 3 | The run is "failed", and the test expects "done" (limit-exactly) |
| A case outside the package | #2 | no | 0 of 3 | This report does not say it, because the case is not in the package. |

## What this is about

| What | Which |
| --- | --- |
| Files of the package | `5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e` |
| Test set | `3f1caaee23b8f4c48bcf4ff27272a5e19683b03b2b81bab7d3b34e5b9746ef88` |
| Tools | read:get-invoice |
| Ran in | agent-runtime 1.0.0 |
| Report | made 2026-12-25 10:01 UTC by person:mia@acme.test |
| Counts until | 2027-06-23 |

If one byte of the package, a model or the test set is another one, this report proves nothing.
