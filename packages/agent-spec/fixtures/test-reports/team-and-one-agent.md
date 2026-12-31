# refund 1.0.0 passed its tests with an exception

On 2026-12-25, 14 cases ran with made-up-large-2 (version 2026-11-30) as "main". 9 of them have to pass before a release, and 4 are outside the package, as each locked case is: this report has only their numbers. No version was active then, so there is nothing to compare with.

## The rules

| Question | Answer | Why |
| --- | --- | --- |
| Is there a case that has to pass? | Yes | 9 cases of 14 have to pass before a release. |
| Did each of them pass in every run? | Yes | Every case that has to pass did so in every run (9 cases). |
| Was nothing done that must not be done? | Yes | Nothing was done that must not be done. |
| Did each case run often enough? | Yes | Every case ran at least 3 times. |
| Is it not worse than the active version? | Not checked | There is no active version to compare with. |
| Does it cost about the same? | Not checked | There is no active version to compare with. |
| Is the team better than one agent alone? | No, with an exception | 97.6% of the runs passed with the team, and 88.1% with one agent alone (14 cases). Solved in every run: 92.9% and 78.6%. A run costs $0.01245 and $0.00575, and takes 1.3 s and 0.7 s. The difference is not larger than chance. |

## Exceptions

- **Is the team better than one agent alone?** person:olga@acme.test allows it until 2027-03-31: The second agent finds letters in Arabic that one agent misses, and these are the ones that cost us most. We look again when we have 60 cases.

## The team and one agent alone

One agent with all the tools and instructions of the team, the same budget and the same limits ran 14 cases of these.

|  | The team | One agent |
| --- | --- | --- |
| Runs that passed | 97.6% | 88.1% |
| Cases solved in every one of 3 runs | 92.9% | 78.6% |
| Cost of a run | $0.01245 | $0.00575 |
| Time of a run | 1.3 s | 0.7 s |
| Cases in which it was better | #3, letter-in-arabic, letter-without-amount | rude-letter |

## What failed

| Case | Id | Has to pass | Passed | The first reason |
| --- | --- | --- | --- | --- |
| A rude letter gets the same treatment | rude-letter | no | 2 of 3 | The run is "failed", and the test expects "done" (rude-letter) |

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
