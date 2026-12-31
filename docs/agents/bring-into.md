# Bring one branch into another

What somebody did in a [branch](branches.md) of a project comes into the branch from which the work is released. That is a decision of a person, made with open eyes: they see what becomes different in words, as a picture and in the
files, what the tests of it said, and who has to say yes. A place that both branches changed waits until somebody says whose words stand there. Nothing is decided in silence, and what was brought in can be brought back.

Switch: `studio.gaps.lib` ([kill switches](../runbooks/kill-switches.md)), as for the branches. While it is off, nobody brings a branch into another one, and what waits stays as it is.

The code is in `apps/platform-api/src/studio/promotions`, the schemas are in `packages/platform-client/src/schemas/studio-promotions.ts`, the page in `apps/web/src/studio/promotions`.

## The page

**Project → Git** has it beside the list of branches. *Bring into…* at a branch, or in the head of the page, begins it with this branch.

1. **Choose the other branch.** Studio proposes the main one, or the branch that is next in the [way of the organisation](ways.md).
2. **See what comes.** How many versions and files, the first changes in words, what the other branch has more, the tests of this version, and what is still missing before it can come in. *Look at it in words*, *Look at the picture* and *Look at the files* show the
   rest, as between two versions.
3. **Go through what both changed.** One place after the other, each with what stood there before and what each branch says now: a row of a table as this row with its columns, a step as this step on the picture, a text as its sentences. The person takes
   the one or the other. A decision can be changed until it is brought in, and nothing is chosen beforehand.
4. **Bring it**, directly or as a pull request, with a few words about it.

What waits has a page of its own: who can say yes, what was decided and by whom, the pull request with its checks, reviewers and conversations, and what changed since. Below stands the history. The address holds which one is open, so it can be sent to somebody.

## What comes over

Everything that the branch has up to its version, and that the other one does not have. It becomes one new version of the other branch. The branch itself stays as it was.

- **What the other branch changed meanwhile stays.** Both changes stand there afterwards, also in the same file: in a table row by row, in a flow step by step, in a text paragraph by paragraph, as when
  [two people change the same project](projects.md#when-two-people-change-the-same-project).
- **A place that both changed is asked about.** The question shows what stood there before and what each of the two made of it. The person takes the one or the other for each place. The answer holds for exactly these words: when somebody
  changes one of them, it is asked again.
- **What went over before is known.** Studio knows of each version which branch has it, also by way of a third branch, so nothing comes twice, and a place that somebody decided is not asked again.
- **The entries of the [business map](business-map.md) keep what people approved.** An entry that comes over as it was approved is approved in the other branch too. One that changes on the way waits for its person again.
- **[Test sets](test-sets.md) and [marked cases of a step](scores.md#are-the-scores-right) come along**, with their locks and with what people decided about them. Each of them comes once, also by way of a third branch. When people decided about the same case in both branches, the other branch keeps its own word. A set that somebody deleted over there does not come again. A mark that somebody takes away again, and another decision of the past that is added to a case, stay in their branch.

When the other branch has everything already, there is nothing to bring, and the answer says so.

A line that two branches took away, each by itself, belongs to both of them. When one of the two is brought back later, the line can come again, and the look shows that before anybody presses.

## Directly, or as a pull request

| | Directly | Pull request |
| --- | --- | --- |
| Who can | whoever may change the project | the same, when the project is in a [repository](git.md) |
| Where it is looked at | in Studio | at the Git server, and in Studio |
| When it is there | at once; into a protected branch when somebody who may release the project says yes | when somebody merges it |

A [protected](branches.md#protected-and-may-be-released) branch takes something only from somebody who may release the project. Whoever may do that and brings it themselves has said yes with it. For everybody else it waits, and the page names
the people who can say yes. They say yes or no with a few words, and see the same as whoever asked. When the branch gets something new, or a decision changes, a yes from before does not hold any more.

Between the same two branches one thing waits at a time. Whoever may change the project takes it back, or renews it with the newest version of the branch.

## The way of the organisation

When an organisation has said [which steps its work goes through](ways.md), bringing a branch keeps to it. The page shows the two steps, and beside each condition whether it holds.

- From an earlier step to a later one nothing is left out: `skips_step` names the step that lies between.
- Tests or judges that a step asks for have to be there before anybody asks or says yes. Until then the answer is `step_not_ready`, and no yes helps.
- A second person or a named one is a yes that somebody has to give. The page names those who can.
- A [value of the step](ways.md#values-of-a-step) stays as it is in the branch into which something goes. The look lists such values as kept, not as changes or questions.
- The branch of a later step is protected, whatever its own rules say.

## As a pull request

Studio puts what the other branch would be into a branch of its own in the repository, `nexgile/studio/<branch>-into-<other branch>-…`, and opens a pull request from there. Its text says which version of which project it is,
who asks for it, how many files change and about how many places a person decided, and leads to the page in Studio with the rest. The branches of the people are never written for this.

- **Checks, reviewers and conversations** of the pull request are read from the Git server and shown in Studio.
- **Merging** goes there as always, or in Studio with one's own account at the Git server ([linked account](../cloud/github-app.md#a-persons-github-account)). Studio never merges by itself, and never with the account of the organisation.
- **What was merged is in Studio** as soon as the Git server tells of it. For those that tell of nothing, Studio looks every 45 seconds.
- **Closed without merging** ends it. Nothing changes in either branch, and it can be brought again.
- **Something newer** in the branch goes into the open pull request with *renew*. When somebody else has pushed to the pull request, Studio writes nothing over that; and a protected branch wants a new yes, because what would be merged is not
  what was looked at.
- **Into a protected branch** the merge at the Git server is not enough. The merge comes into Studio when somebody who may release the project has said yes, or merged it with their linked account. Until then the
  [connection](git.md#when-both-changed) says `protected_here`, as with every commit for such a branch.

When something keeps it from going on, the pull request says what: the other branch has versions that are not in the repository yet, both changed the same place, a file holds what looks like a password, or the Git server refused, in its own
words. What passes by itself is tried again.

It works with GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center. A plain Git server has no pull requests.

## Who is told

| What happens | Who hears of it | Notice |
| --- | --- | --- |
| Something waits for a yes | everybody whose yes it needs: the same people whom the page names, and never whoever asked. The email goes out at once | `studio.promotion.waits` |
| Somebody renews it | the same people once more, because what they said before does not hold any more. The unread notice from before is archived | `studio.promotion.waits` |
| A yes is not all that it needs | those who can say the rest, and have not been told | `studio.promotion.waits` |
| A yes or a no | whoever asked. When the yes brings it in at once, that is one notice | `studio.promotion.decided` |
| It came in, ended without that, was withdrawn, or was brought back | whoever asked, and whoever had said yes | `studio.promotion.decided`. The email waits ten minutes, so that a yes and the merge are often one |

Nobody hears of what they did themselves, or of a project that is shut to them. A notice has the project, the two branches and who did it. What people wrote and what changes is on the page only ([notifications](../cloud/notifications.md)).

## Bring it back

Each thing that came into a branch can be brought back, by whoever could bring it in. That makes a new version, which says what the branch said before. What others changed since then stays. Where somebody changed the same place later, the
question is the same as above: whose words stand there now.

What was brought in later and stands on it goes first, and the answer names it. Approvals of the business map that went away with it come back. Test cases and marked cases that came along stay: they are no part of a version.

The branch that came is not changed by that. When it is brought in again, all of it comes again.

What was brought back stays away, also when a third branch still has it: when that one is brought in, Studio takes out what somebody brought back here. A value from which something was taken out says again what the branch said there last, in the words
of a change that is still there, and never the words of one that was brought back too. A paragraph has no place of its own, so in the rare case that nobody can tell which one belongs there, a person decides about the text.

## The history

The list has everything that went from one branch of the project to another, the newest first: who asked, who said yes, when it came, which version it made, and whether it was brought back. It can be searched by the name of a branch and by the
words. A branch that was deleted keeps its name there.

## For programs

All routes are below `…/studio/projects/:projectId/promotions`. `:projectId` is the branch that is brought somewhere, and any branch of the project for the list and for one of its entries.

| Route | Who | What it does |
| --- | --- | --- |
| `GET /` | who sees the project | the history: `search`, `state` (`waits`, `done`, `undone`), `limit`, `before` |
| `POST /look` | who sees the project | what would change, the places that both changed, the tests, who has to say yes. Writes nothing |
| `POST /compare` | who sees the project | the same in words and as a picture, as [two versions](projects.md#versions) |
| `POST /files` | who sees the project | the words of files before and after |
| `POST /` | who may change the project | brings it: `into`, `way`, the versions of both that the person saw, `message`, `decisions` |
| `GET /:promotionId` | who sees the project | one of them, with what it still needs and what the person may do |
| `POST /:promotionId/answer` | who may release the project | `said`: `yes` with the version of the other branch that they saw, or `no` with a reason |
| `POST /:promotionId/renew` | who may change the project | the newest version, or other decisions |
| `POST /:promotionId/withdraw` | who may change the project | takes it back before it is there |
| `POST /:promotionId/undo` | who may change the project, and release it when the branch is protected | brings it back |
| `GET /:promotionId/request` | who sees the project | the pull request as the Git server has it now |
| `POST /:promotionId/merge` | who may change the project | merges it with the person's own account: `head`, the newest commit that they saw, and `way` |

A decision names a place by `file`, `path`, `what` and `nth`, and has `seen`, which the look gives: it changes with the words. `take` is `theirs` for the branch into which it goes, and `mine` for the one that comes.

The look takes `waiting`, the id of one that waits between the two: what was decided for it counts too, and `chosen` has the first 20 decided places with both sides, so that whoever has to say yes sees them. `needs.step` has the step of the way with each condition, and `kept`
the values that stay.

What is refused has a `details.reason` of `STUDIO_PROMOTION_CONFLICTS`: `both_changed` with the places, `newer_version` with the branch that has one, `nothing_new`, `waits_already`, `ended`, `is_undone`, `later_first` with those that go
first, `skips_step` with the step that lies between, `step_not_ready` with what is `missing`, `not_yours`, `no_repository`, `changed_there`, `needs_yes`, `head_moved`, `not_open`, `account` with the account that is missing, and `host` with the words of the Git server.

[Limits](../cloud/limits.md): the message and a note have 500 characters each, and one thing that is brought can hold 5,000 decisions.

## On the record

Audit: `studio.promotion.asked`, `studio.promotion.answered`, `studio.promotion.renewed`, `studio.promotion.done`, `studio.promotion.merged`, `studio.promotion.ended` and `studio.promotion.undone`, each at the project, with
the numbers of versions and no names or words ([audit log](../cloud/audit-log.md)). Whoever decided about a place counts among the writers of the version, so nobody [approves in a release](studio-releases.md) what they decided alone.

## How it is worked out

`history.ts` is a pure program: it knows branches, versions and what went where, and says which versions two branches have in common, what is new, and what has to be taken out so that one of them can be brought back. `trees.ts` applies that
to the files, and reads only those that are different. `past.ts` reads what a file said in earlier versions, and only when something was taken out of it. Two tests play thousands of histories by chance, one with numbers alone and one with files, and
look after each step whether every change is there once and whether the words at a place that everybody writes are still there.

What is in no file goes by itself (`along.ts`). A test case, a marked case, and each decision about one say in which branch they began and when, and `seen.ts` says up to when a branch has seen each other one, directly or by way of a third
one. So a case that is older than the last time that two branches met still comes when the other one could not know it.

What was brought is in `studio_promotions` ([database](../cloud/database.md)); a row is never deleted while the project is there, because what two branches have in common is worked out from all of them. The job
`studio.promotions.request` works on one pull request, one job at a time, and keeps each step as soon as the Git server has done it. `studio.promotions.requests` looks every minute for those that nobody told of.

## Tests

`apps/platform-api/src/studio/promotions/__tests__`:

- `history.test.ts` makes up histories with up to six branches and compares each answer with one that a person can check by hand: 60,000 short ones, and 1,500 long ones (`TIMES`, `SEED`).
- `along.integration.ts` looks after what comes along beside the files: approvals, test sets with their decisions, and marked cases, also by way of a third branch and after one was brought back; `seen.test.ts` is the rule behind it.
- `by-chance.integration.ts` brings 300 changes between branches by chance, with a database, and looks after each one that no change is lost and none is there twice (`SEED=<number>` for others).
- `promotions.integration.ts` has the rights, the yes, the decisions, bringing back and the history.
- `notices.integration.ts` has who is told and who is not.
- `promotions-git.integration.ts` does it on all five made-up Git servers (`TALKING_HOST=<name>` for one).

`apps/web/src/studio/promotions/__tests__` has 60 places that two branches changed, over every kind of file of a package, and holds what the page says about each of them without the code. `apps/web/e2e/studio/bring-into.e2e.ts` decides each of them in the browser, and goes
the whole way on the local stack: by hand, with the keyboard alone, with a yes of somebody else, with a pull request, and with everything that can go wrong in between.

This was tried with made-up servers that keep to the documents of the makers, not with real accounts.
