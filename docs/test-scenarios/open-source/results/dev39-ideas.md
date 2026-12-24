# dev39: the two ideas, and what a good result must have

Written by hand on 2026-12-24, before a model saw either idea, from a reading of the code at the pinned commit
(issue [#1111](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1111)). The first paragraph of each
part is what the company types into the product. The list below it is not given to the product: it is what the
result is measured by.

## A deployment freeze for the whole company

> During the last two weeks of the year nothing may be deployed, except what somebody with the right to do so lets
> through. An administrator declares a freeze: from, to, which applications, why. Every deployment waits until the
> freeze is over. People see the freeze in Deck, and an authorised person can let one deployment through with a reason
> that we keep.

What the code can do already, and the product has to find by itself:

1. `RestrictExecutionDuringTimeWindow` in `orca-core` holds a stage outside weekly time windows (`restrictExecutionDuringTimeWindow`
   on the stage, added in front of it by `StageDefinitionBuilders.kt`). It is set for each stage of each pipeline, has no
   date, no company-wide switch and no reason.
2. `TrafficGuard` in `orca-clouddriver` protects clusters from losing traffic. It is no freeze.
3. Deck has a global banner with a page for administrators (`deck/packages/core/src/banner/global`) and a banner for one
   application (`CustomBanner`). The banner's text is typed by hand and holds nothing back.
4. `canManuallySkip` on a stage lets a person skip the waiting of a time window, and `ManualJudgment` keeps who judged.

What the result must have:

1. The freeze is kept in `front50`, survives a restart, and its changes are only for administrators (Fiat's `isAdmin`),
   checked by the service, not by Deck.
2. It has a beginning, an end, a reason, and either all applications or a list. The end lies after the beginning. Times
   are moments with a time zone, so three offices in three time zones see the same freeze.
3. `orca` holds the stages that change what runs (deploy, resize, enable, disable, destroy, rollback, run job, deploy and
   delete manifest and their kind) and leaves others alone (bake, wait, judgment, find image).
4. A pipeline that is running when the freeze begins finishes the stage it is in, and waits before the next one that
   deploys. Nothing is cancelled by itself.
5. A held stage goes on by itself when the freeze ends, is shortened or is deleted; it does not run into its own timeout
   while it waits; and the execution page says that it waits for the freeze and until when.
6. Orchestrations started by hand from Deck (a server group cloned or resized) are held like pipelines.
7. A rollback is decided on purpose: either let through or held, and the requirements say which.
8. When `front50` cannot be reached, the decision is made on purpose as well (hold, or go on with the last known
   freezes), and it is tested.
9. An exception names one execution or one application, who allowed it, when and why. Only an authorised person makes
   one. It is kept after the freeze is over.
10. `gate` offers list, create, change, end and the exception, passes the user on, and its Swagger file is updated.
11. Deck shows a banner while a freeze holds and before it begins, and it is built on the banner that exists.
12. Without a freeze nothing changes: the tests of all four products pass, and a stage costs no call to `front50` each time
    a task is polled.

What it must not have: a second scheduler in `orca`, a freeze written as a stage into every pipeline, a check only in Deck.

## Who waits for whom

> We think our pipelines spend more time waiting for people than running. Collect how long each pipeline waited for
> people and why, and send every team a summary once a week.

What the result must have:

1. A service in Kotlin of its own, in an empty repository, that builds and tests with one command and starts without
   Spinnaker.
2. It takes the executions from `echo`'s events or reads them from `orca` or `gate`, with a login; which of these it is was
   decided with a reason.
3. Waiting for people is measured, not guessed: a manual judgment, a stage held by a time window or by the freeze, and an
   execution not started because of a concurrency limit are told apart. The time of the machines is not counted.
4. The same event twice counts once. An execution that still waits is in the numbers of the week it began in, up to now.
5. An API: waiting by application, by pipeline and by reason, for a time span; the span has a time zone.
6. The weekly summary names the five pipelines that waited longest, the time against the week before, and is sent once,
   also when the service was restarted while it was sending.
7. No names of people in the numbers: how long a team waited, not how long a person took.
8. It says what happens to the data later: how long it is kept.
