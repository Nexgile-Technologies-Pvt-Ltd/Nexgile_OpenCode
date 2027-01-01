# refund 1.0.0 passed its tests with an exception

On 2026-12-25, 14 cases ran with made-up-large-2 (version 2026-11-30) as "main". 9 of them have to pass before a release, and 4 are outside the package, as each locked case is: this report has only their numbers. Version 0.9.0, which was active then, ran the same cases with the same models.

## The rules

| Question | Answer | Why |
| --- | --- | --- |
| Is there a case that has to pass? | Yes | 9 cases of 14 have to pass before a release. |
| Did each of them pass in every run? | No, with an exception | 1 of 9 cases that must pass did not do so in every run: letter-in-arabic (passed in 2 of 3 runs). |
| Was nothing done that must not be done? | Yes | Nothing was done that must not be done. |
| Did each case run often enough? | Yes | Every case ran at least 3 times. |
| Is it not worse than the active version? | Yes | All cases: 97.6% of the runs passed, and 92.9% with the active version (14 cases). The difference is not larger than chance. The cases outside the package alone: 100% of the runs passed, and 100% with the active version (4 cases). These are too few cases to see a difference of 20 points. About 14 are needed. |
| Does it cost about the same? | Yes | A run costs $0.01245 on average, and $0.01265 with the active version (-1.6%). The limit is 20% more. |

## Exceptions

- **Did each of them pass in every run?** person:olga@acme.test allows it until 2027-01-31, for letter-in-arabic: Letters in Arabic go to a person until the next version. The active version understood none of them.

## What failed

| Case | Id | Has to pass | Passed | The first reason |
| --- | --- | --- | --- | --- |
| A letter in Arabic is understood | letter-in-arabic | yes | 2 of 3 | The run is "failed", and the test expects "done" (letter-in-arabic) |

## What this is about

| What | Which |
| --- | --- |
| Files of the package | `5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e` |
| Test set | `3f1caaee23b8f4c48bcf4ff27272a5e19683b03b2b81bab7d3b34e5b9746ef88` |
| Tools | read:get-invoice |
| Ran in | agent-runtime 1.0.0 |
| Report | made 2026-12-25 10:01 UTC by person:mia@acme.test |
| Counts until | 2027-03-25 |

If one byte of the package, a model or the test set is another one, this report proves nothing.
