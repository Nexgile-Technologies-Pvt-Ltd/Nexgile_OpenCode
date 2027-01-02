# Approving small pull requests by a rule

Some teams want a corrected sentence or a small text to go through without waiting for a person. Others must be able to forbid that for good. An organisation decides
it here: with a lock that is closed until an Owner opens it, with rules that say exactly what may be approved, and with a record of each approval (PRQ-9).

The switch of the product is `cloud.auto_approve`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudauto_approve)). It needs the
[automatic review](automatic-review.md) (`cloud.auto_review`): only what the review looked at can be approved.

**What gets approved is decided by a program that counts files, lines, findings and checks. No agent is asked, so no text in a pull request can talk its way through.**
**A rule approves, and never merges.** Whether an approval is enough for a merge is for the rules of the branch at the code host.

## The lock

**Settings**, **Git**, **Automatic review**, **Approve by rule** shows **Locked: agents never approve** until somebody opens it.

- Only an Owner opens the lock, right after a sign-in. An Owner or Admin closes it at any time.
- When it is closed, everything that rules approved and nobody merged yet is taken back, and every rule that approved watches again for 14 days.
- With the lock closed, rules can be made and watch. They write down what they would have done.
- Opening and closing stand in the [audit log](audit-log.md).

## A rule

An Owner or Admin makes a rule for one repository, right after a sign-in:

| Field | What it says |
| --- | --- |
| Files | Which files may be changed, written as in a `.gitignore`: `docs/**`, `*.md`. Every changed file has to be one of them, also under the name that it had before it was moved. |
| Lines | At most so many lines, those that came and those that went together: up to 500. |
| Accounts | Whose pull requests, by the names of the code host. Empty means every person who may write to the repository. A program, such as a bot for new versions, fits only by its whole name. Only accounts that are named, and whoever opened the pull request, may have pushed to it ([Who pushed](#who-pushed)). |
| Checks | Checks that must have passed, by their whole names. Whatever stands here: no check may have failed or still run, and at least one other than our own must have passed. |
| In a day | At most so many approvals in a day, by UTC: up to 100. |

A rule has three states:

1. **Watches.** It only writes down what it would have approved. A new rule watches for at least 14 days, and so does one whose files, lines, accounts, checks or number
   in a day are changed. The page counts how often people decided the same way (they merged it) and how often otherwise (they closed it, asked for changes, or took it back).
2. **Approves.** An Owner or Admin says so after the 14 days, while the lock is open. By the clock of the service: what a browser says of the time changes nothing.
3. **Off.** Nothing is looked at, and what it approved is taken back.

When two rules fit, one approval is given, by the rule that was made first. An organisation can have 100 rules.

## What a rule never approves

- **What has an owner.** A file with a line in `CODEOWNERS` of the branch that the pull request goes into waits for that owner. All places where GitHub, GitLab and
  Bitbucket look for this file count; when one cannot be read, nothing is approved.
- **What our own account wrote, or an agent with it.** Then the approval would come from whoever made the change. The page says so at the rule.
- **What has a finding that must or should be fixed.** Also when somebody closed the finding as no problem: then a person has looked, and a person approves. Also what the review
  could not read to the end.
- **Files that steer something:** names that begin with a dot, `CODEOWNERS`, `REVIEW.md`, `AGENTS.md` and its like, the files of pipelines and of their steps (`action.yml`, `build.gitlab-ci.yml`), and
  `renovate.json`, wherever they are.
- **What is no small text:** symbolic links, submodules, a changed right to run a file, files that are not text, more than 50 files, or a change that the code host does not show in full.
- **Drafts, pull requests from forks,** and those of an account that may not write to the repository any more. Azure DevOps and Bitbucket do not tell who may write.
- **A pull request for which somebody asks for changes,** or whose approval by a rule a person took back.
- **A pull request without any check.** Nothing says then that it works.

## Who pushed

Everybody who may write to a repository can put a commit on the branch of somebody else's pull request. So a rule that names accounts does not stop at who opened it: it asks
the code host who pushed each commit that is in the pull request now. The name in a commit does not count, since anybody can write any name there.

- One push by somebody whom the rule does not name, and who did not open the pull request, and the rule says no. That holds as long as the commit is in the pull request, whoever pushes after it.
  It fits again when the commits are replaced by a forced push of a named account.
- Pressing the code host's button that brings a branch up to date is a push too, by whoever pressed it.
- When the code host does not say who pushed, the rule waits, and a person approves. Rules without accounts are for everybody who may write, and ask nothing.

| | Where Nexgile reads it | What it does not tell |
| --- | --- | --- |
| GitHub | the activity of the branch | |
| GitLab | the pushes among the events of the project, the newest 1,000 | a push that changed many branches at once |
| Azure DevOps | the pushes to the branch | |
| Bitbucket Cloud | the activity of the pull request | pushes before the pull request was opened: they count for whoever opened it |
| Bitbucket Data Center | the activities of the pull request | the same |

## After the approval

- **A new commit takes it away.** The approval holds for one commit. The new one is reviewed, its checks run, and the rules look at it again.
- It also goes when a check fails, when somebody asks for changes, when the pull request becomes a draft, and when the rule or the lock changes.
- **Take it back** at the record does the same by hand. An Editor or above can press it. No rule approves that pull request again.
- An approval that our account gave without a rule is taken back, where the code host says that the account belongs to a program.

## The record

Each pull request that a rule looked at has a record for each commit: the rule as it was then, the files and lines, the findings, the checks, who took it back and why, or
what the code host said when it refused. The text of the approval at the code host links to it.

Everybody in the organisation can read the records of the repositories that they may open. A token with the scope `repos:read` reads them too; no token changes anything here.
Records are kept for a year, those of pull requests that did not fit for 90 days. The export of the organisation holds them.

## What each code host does

| | GitHub | GitLab | Azure DevOps | Bitbucket Cloud | Bitbucket Data Center |
| --- | --- | --- | --- | --- | --- |
| Who approves | the App | the account of the token | the account of the connection | the account of the token | the account of the token |
| Holds for one commit there too | yes | the call names the commit | no: Nexgile compares it right before | no: Nexgile compares it right before | the call names the commit |
| Where it says by which rule | in the approval | in one comment | in one comment | in one comment | in one comment |
| Taking it back | the approval is dismissed; without the right to do so, changes are requested | the approval goes | the vote goes | the approval goes | the approval goes |
| Checks that ended are noticed | at once | within 5 minutes | within 5 minutes | within 5 minutes | within 5 minutes |
| Nexgile knows that the account is a program | yes | yes, that of a project or group token | no | yes, that of an access token | yes, that of a project or repository token |

- **Connect with an account of its own.** With the token of a person, approvals would stand there in that person's name. Where the account belongs to somebody who linked it in
  Nexgile, no rule approves.
- **GitLab counts who may approve by its own settings.** A pipeline for the merged result belongs to another commit than the one that is approved, so it does not count: the rule waits.
- **Azure DevOps shows the build of an earlier push as the state of a branch policy** until the next one is queued. Such a build does not count, nor does a status that was written before the last push and
  names none. So the connection has to be allowed to see builds ("View builds", or "Build (Read)" of a personal token) where a policy asks for one. Without it, nothing is approved, and the record says why.
- The code host has the last word. When it refuses, the record says what it said, and it is asked again only for a new commit.
- Within 5 minutes holds for the first hour of a commit. A pull request that waits longer is asked for less often, at least every 6 hours, and at once when something else happens to it.
  GitHub tells of each check and each review at once, so there the looks in between come only every half an hour, for what got lost on the way.
- It was tried with made-up services that answer and refuse as the documents of each vendor say, not yet with a real account.

## When something goes wrong

| What happened | What Nexgile does |
| --- | --- |
| The code host is away | Nothing is approved. It asks again, and first looks whether an earlier call got through: one approval, not two. |
| Somebody pushes while the approval is on its way | The approval is for the commit that was read, and is taken back at once. |
| Nexgile is restarted in the middle | What was about to be approved is written down before the code host is asked. The next look finds it and goes on. |
| The switch `cloud.auto_approve` is turned off | Nothing is approved any more, and what stands is taken back within 10 minutes. |
| An agent tries to approve in its workspace | It is refused, in every mode, also with the account of the person it works for. |

## For developers

Everything is in `apps/platform-api/src/review/approvals`.

| Part | File |
| --- | --- |
| Whether a pull request fits a rule, without asking anybody | `rules.ts` (`judge`) |
| Who brought the commits of a pull request to its branch | `rules.ts` (`pushersOf`), `ReviewApprovals.pushes` of each host |
| Who owns a file | `owners.ts` |
| What is read of the pull request, at one commit | `facts.ts` |
| A look at a pull request, giving, taking back, and the look at everything that waits | `job.ts` (`handleApproval`, `approvalSweep`) |
| What the code hosts tell | `watch.ts` |
| Rows, the lock, and the locks between two looks | `store.ts` |
| The page in Settings | `apps/web/src/settings/pages/automatic-review/Approvals.tsx` and the files beside it that begin with `Approval` |
| The routes under `/api/v1/orgs/:orgId/review/approvals` | `handlers.ts`, `packages/platform-client/src/schemas/review-approvals.ts` |
| Approving at a code host | `ReviewApprovals` in `../host.ts`, and each host's file |
| An agent's own approvals are refused | `packages/shared/src/agent/core/person-rights.ts`, `apps/cloud-runner/src/agent-approvals.ts`, `apps/cloud-runner/src/person-git/github-api.ts` |

- **The table holds the 14 days too.** A row that approves earlier is refused by the constraint `review_approval_rules_watched`.
- **One approval.** Whoever gives it takes the settings, the rule and the pull request's records under locks, in this order, writes `approving`, and only then asks the
  code host. Closing the lock takes the same first lock, so nothing is given after it closed.

```sh
bun test ./apps/platform-api/src/review/__tests__/approval-rules.test.ts   # what fits, also with made-up pull requests by chance
bun run test:platform review-approvals                                     # rules, lock, days, new commits, routes
bun run test:platform review-hosts-approvals                               # the same on all five products
bun run test:e2e:web -- approval-rules.e2e.ts --project=chromium            # the page; `-g @slow` with real workspaces
```
