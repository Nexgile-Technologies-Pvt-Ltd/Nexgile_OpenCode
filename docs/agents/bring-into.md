# Bring one branch into another

What somebody did in a [branch](branches.md) of a project comes into the branch from which the work is released. That is a decision of a person, made with open eyes: they see what becomes different in words, as a picture and in the
files, what the tests of it said, and who has to say yes. A place that both branches changed waits until somebody says whose words stand there. Nothing is decided in silence, and what was brought in can be brought back.

Switch: `studio.gaps.lib` ([kill switches](../runbooks/kill-switches.md)), as for the branches. While it is off, nobody brings a branch into another one, and what waits stays as it is.

The code is in `apps/platform-api/src/studio/promotions`, the schemas are in `packages/platform-client/src/schemas/studio-promotions.ts`.

## What comes over

Everything that the branch has up to its version, and that the other one does not have. It becomes one new version of the other branch. The branch itself stays as it was.

- **What the other branch changed meanwhile stays.** Both changes stand there afterwards, also in the same file: in a table row by row, in a flow step by step, in a text paragraph by paragraph, as when
  [two people change the same project](projects.md#when-two-people-change-the-same-project).
- **A place that both changed is asked about.** The question shows what stood there before and what each of the two made of it. The person takes the one or the other for each place. The answer holds for exactly these words: when somebody
  changes one of them, it is asked again.
- **What went over before is known.** Studio knows of each version which branch has it, also by way of a third branch, so nothing comes twice, and a place that somebody decided is not asked again.
- **The entries of the [business map](business-map.md) keep what people approved.** An entry that comes over as it was approved is approved in the other branch too. One that changes on the way waits for its person again.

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

## Bring it back

Each thing that came into a branch can be brought back, by whoever could bring it in. That makes a new version, which says what the branch said before. What others changed since then stays. Where somebody changed the same place later, the
question is the same as above: whose words stand there now.

What was brought in later and stands on it goes first, and the answer names it. Approvals of the business map that went away with it come back.

The branch that came is not changed by that. When it is brought in again, all of it comes again.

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

What is refused has a `details.reason` of `STUDIO_PROMOTION_CONFLICTS`: `both_changed` with the places, `newer_version` with the branch that has one, `nothing_new`, `waits_already`, `ended`, `is_undone`, `later_first` with those that go
first, `not_yours`, `no_repository`, `changed_there`, `needs_yes`, `head_moved`, `not_open`, `account` with the account that is missing, and `host` with the words of the Git server.

[Limits](../cloud/limits.md): the message and a note have 500 characters each, and one thing that is brought can hold 5,000 decisions.

## On the record

Audit: `studio.promotion.asked`, `studio.promotion.answered`, `studio.promotion.renewed`, `studio.promotion.done`, `studio.promotion.merged`, `studio.promotion.ended` and `studio.promotion.undone`, each at the project, with
the numbers of versions and no names or words ([audit log](../cloud/audit-log.md)). Whoever decided about a place counts among the writers of the version, so nobody [approves in a release](studio-releases.md) what they decided alone.

## How it is worked out

`history.ts` is a pure program: it knows branches, versions and what went where, and says which versions two branches have in common, what is new, and what has to be taken out so that one of them can be brought back. `trees.ts` applies that
to the files, and reads only those that are different.

What was brought is in `studio_promotions` ([database](../cloud/database.md)); a row is never deleted while the project is there, because what two branches have in common is worked out from all of them. The job
`studio.promotions.request` works on one pull request, one job at a time, and keeps each step as soon as the Git server has done it. `studio.promotions.requests` looks every minute for those that nobody told of.

## Tests

`apps/platform-api/src/studio/promotions/__tests__`:

- `history.test.ts` makes up histories with up to six branches and compares each answer with one that a person can check by hand: 60,000 short ones, and 1,500 long ones (`TIMES`, `SEED`).
- `by-chance.integration.ts` brings 300 changes between branches by chance, with a database, and looks after each one that no change is lost and none is there twice (`SEED=<number>` for others).
- `promotions.integration.ts` has the rights, the yes, the decisions, bringing back and the history.
- `promotions-git.integration.ts` does it on all five made-up Git servers (`TALKING_HOST=<name>` for one).

This was tried with made-up servers that keep to the documents of the makers, not with real accounts.
