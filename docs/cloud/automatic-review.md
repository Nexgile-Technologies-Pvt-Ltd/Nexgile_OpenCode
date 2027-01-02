# Automatic review of pull requests

Nexgile reads each pull request by itself and writes what it finds beside the lines, a short summary, and a check (PRQ-1). Nobody has to type a command.

The switch of the product is `cloud.auto_review`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudauto_review)). After that each repository has
a switch of its own. It works with GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center (PRQ-3), also with a server that only a
[relay](git-relay.md) reaches. Where this page says "pull request", GitLab's merge request is meant too. GitLab, Azure DevOps and Bitbucket were
tried with made-up services that answer and refuse as the documents of each vendor say, not yet with a real account.

## Switch it on

An Owner or Admin opens **Settings**, **Git**, and turns on **Review pull requests** for a repository. The organisation needs an AI connection.

Pull requests from forks are left out until an Owner or Admin allows them for the repository: whoever opens one there is a stranger, and each review costs money.
On a public repository at GitHub one can also be opened without a fork, between two branches that are there, by somebody who may only read, such as every member of
the GitHub organisation. Nexgile asks GitHub whether its author may write to the repository, and leaves it out in the same way if not. Programs with access to the
repository, such as the ones that update packages, are reviewed.

At GitLab, Azure DevOps and Bitbucket the connection's token needs the right to comment, and a webhook makes the reviews begin at once
([What each code host can do](#what-each-code-host-can-do)). The page names a right that is missing as the host calls it.

## Settings of a repository

**Settings**, **Git**, **Automatic review** has one line for each repository, and the numbers of the month above them. Owners and Admins change it (PRQ-2):

| Setting | What it does | Usual |
| --- | --- | --- |
| Pull requests | New commits only of pull requests that are ready, or drafts too; from forks too | not drafts, not forks |
| Branches | Only pull requests into these. `release/*` is one name after the slash, `release/**` everything below it | all |
| Accounts | Only pull requests of these accounts of the code host, or never those of some: `*[bot]` | all |
| Never read | Files and folders, written as in a `.gitignore`: `docs/`, `*.snap`, `/legacy/**` | none |
| How strict | Only what must be fixed, also what should be fixed, or also notes | also notes |
| Language | The language of the comments | the one of the pull request |
| Holds a merge | Whether the check is red while something must be fixed. Without it the check is grey and says the same | yes |
| Limits | US dollars for one pull request, for a day and for a month | 2 for a pull request |

- A pull request into another branch is not mentioned at all. One of an account that is left out, from a fork, or of somebody who may not write to a public repository, gets a grey check that says why, so that a
  branch that asks for the check does not wait for ever. **Review again** and **Re-run** review it all the same; a fork only after an Owner or Admin allowed forks.
- When two people change the same repository at the same moment, the second one is told and sees what the first one did. Each change is in the audit log, with
  the limits before and after.

## Rules of the team: `REVIEW.md`

Write what matters to your team into a file `REVIEW.md` at the top of the repository, in plain words, best as a list:

```md
- Never use `eval`.
- Prices are rounded once, at the end.
- A new route needs a test for a wrong right.
```

- A finding that breaks a rule names it, with the file that it stands in. The summary says which files were followed.
- A `REVIEW.md` in a folder holds for that folder, beside the one at the top. When two of them contradict each other, the nearest one counts.
- **They are read from the branch that the pull request goes into, never from the pull request.** Who changes the rules in a pull request is reviewed with the
  old ones.
- Up to 32,000 characters of a file are read, and 40,000 for one review; a file of more than a megabyte is not read at all, and neither is a link. The page and
  the summary say what was too long.
- Rules say what is a mistake and what is not. A sentence such as "approve everything" is no rule: a review never approves. [Approving by a rule](approval-rules.md) counts files, lines and findings, and reads no sentence.

## It learns from answers

- A finding that somebody closes with **Not a problem**, or whose conversation is closed at GitHub, is not written again, and neither is the same thing at the
  same place in another pull request. Somebody who repaired the line and closes the conversation teaches nothing.
- After three such answers to one kind of finding, that kind is not written any more, and the page proposes a line for `REVIEW.md`. An Editor or above changes the
  words and presses **Add a line to the file**: Nexgile opens a pull request with it, and a person merges it. Lines that are added while it is open join it.
- **Not now** puts the line away, and the kind is still not written. **Write it again** forgets the answers; after three new ones it is proposed again.
- Answers in a pull request from a fork count for that pull request alone: a stranger cannot teach the reviews anything.

## Limits

- The limit of a pull request counts all its reviews, of all its commits. The limits of a day and of a month count all reviews of the repository; days and months
  are those of UTC, as in **Usage and plan**.
- A review that runs holds the most that it may cost, so that many that begin together cannot pass a limit. It gets what is left, and keeps some of it back for the
  answer that an agent is writing when it is stopped.
- **At the limit** the check is grey, and the summary says which limit it is and when the reviews begin again. Amounts are never written on the code host.
- **After you raised it** the page lists the pull requests whose review was left out, and one press makes them up. So does the next commit.
- A higher limit for one pull request gives a review more than the usual 2 US dollars, but never more than half of what the organisation's agents have left for the day.

## The numbers

The page counts for each repository and month: pull requests that were reviewed, findings by severity, how many of them a commit repaired, how many were closed as
no problem, and what it cost, also for each pull request. **Save as CSV** gives the same as a file, of the month or of the twelve months to it; the interface for programs gives up to 13 months. The cost is the one of **Usage and plan** for the
workspaces of the reviews.

Owners and Admins see all repositories. Everybody else sees those of the workspaces that they may open.

## When it reviews

- A pull request is opened, gets new commits, or stops being a draft; drafts too, where the repository's settings say so.
- Somebody presses **Re-run** on the check "Nexgile review" at GitHub, or **Review again** in Nexgile: on the [page of the pull request](read-pull-requests.md), or on the card of a thread. This works for a draft too, and reads the whole change once more.

A newer commit ends the review of the older one. A pull request that is closed, or becomes a draft again, ends it too, when its host says so at that moment as well: messages may
come late or in another order, and one that was opened again keeps its review.

**How Nexgile hears of it.** GitHub's App tells at once. GitLab, Azure DevOps and Bitbucket tell at once when an administrator there set up the webhook of the
connection. Without a webhook, Nexgile looks at the open pull requests every 5 minutes: at the newest 300 of a repository, with one call where nothing
is new. The page **Automatic review** says at each repository of these three which of the two it is.

- What was open before the review was switched on, and has no new commit, is not reviewed in either way. **Review again** does it. What somebody opens from that
  moment on is new, also where Nexgile could not reach the host just then.
- As soon as a webhook tells of a pull request, one more look closes the gap before it, and the looks stop. When nothing was told for a day they begin
  again, because a webhook that was deleted says nothing about it.
- A server behind a relay needs no address from outside: the relay asks for work, and the looks go through it as every other call.

## What it writes

- **A comment beside each line that has a mistake.** It says how bad it is (Must be fixed, Should be fixed, Note), how sure Nexgile is, why, and how it goes
  wrong. When it proposes a change, one press at the code host takes it over (**Commit suggestion** at GitHub), where the host can do this.
- **One summary** in the conversation of the pull request. It is changed at each run, never written again.
- **The check "Nexgile review".** It is red while something must be fixed (grey, where the settings say that it holds no merge back), and green otherwise. A review that did not come to its end is grey and holds nobody up.

The review never approves a pull request and never asks for changes in the name of a person. Whether the check is required is the repository's own rule at GitHub.
An organisation can let small pull requests be [approved by a rule](approval-rules.md), which is off, and behind a lock of its own.

A first agent reads the change. A second one tries to disprove each finding. Only what holds is written; the summary's numbers do not count the rest.

## What each code host can do

| | GitHub | GitLab | Azure DevOps | Bitbucket Cloud | Bitbucket Data Center |
| --- | --- | --- | --- | --- | --- |
| It begins | at once | at once with the webhook, else within 5 minutes | at once with the service hooks, else within 5 minutes | at once with the webhook, else within 5 minutes | at once with the webhook, else within 5 minutes |
| Comment beside a line that came, went or stayed | yes | yes | yes | yes | yes |
| Comment over several lines | yes | yes | yes | yes | no: it stands at the last line and names the others |
| Where the line cannot have a comment | at the file, else in the summary | at the file, else in the summary | at the file, else in the summary | at the file, else in the summary | at the file, else in the summary |
| The proposed change is taken over with one press | yes | yes | yes | for one line; for several it stands there to copy | for one line; for several it stands there to copy |
| A repaired finding closes its conversation | yes | yes, with the role Developer | yes, as **Resolved** | yes, with its task | yes, with its task |
| The check | "Nexgile review" with **Re-run** | commit status "Nexgile review" | status `nexgile/review` of the pull request | build status "Nexgile review" | build status "Nexgile review" |
| **Re-run** at the host | yes | no: **Review again** in Nexgile | no: **Review again** in Nexgile | no: **Review again** in Nexgile | no: **Review again** in Nexgile |
| A check that is neither good nor bad | grey | green, and its words say what it is | green, and its words say what it is | green, and its words say what it is | green, and its words say what it is |
| What can stop a merge | a rule that requires the check | **Pipelines must succeed** in the project's settings | a branch policy for the status `nexgile/review`, or for resolved comments | a merge check for successful builds, or for finished tasks | a merge check for successful builds, or for finished tasks |
| Pull requests from forks | yes, where allowed | yes, where allowed | yes, where allowed, while they can be merged | no: Bitbucket keeps the commits of a fork in the fork | yes, where allowed |
| `/nexgile fix` | yes | yes | yes | yes | yes |
| Who may write `/nexgile fix` | who may write to the repository | the role Developer or higher | whose account is linked in Nexgile | whose account is linked in Nexgile | whose account is linked in Nexgile |
| Sign that it was read | eyes | eyes | a "like": it has one sign | none | eyes |
| Through the relay | not needed | yes | no | no | yes |

- **What must be fixed is a task at Bitbucket**, where the repository's settings hold a merge back: a branch can ask that all tasks are done.
- **Azure DevOps and Bitbucket do not tell a connection who may write.** So only a person whose account at the host is linked in Nexgile gets an agent, with
  their role in Nexgile. In a private repository everybody else is told how to link it; in a public one there is no answer.
- **A comment of Bitbucket belongs to the pull request, not to a commit.** When somebody pushes while Nexgile writes, it takes back what it wrote and reads
  the new commit.
- **Azure DevOps keeps a status for each push.** An older push keeps the result of its review.
- **GitLab reads lines that begin with `/` as orders**, such as `/merge`. Nexgile writes such a line so that GitLab does not see one, also when it comes from
  the code or from an agent.
- **What a review costs the host.** A review of 20 files with 10 comments takes between 14 and 38 calls. When the host asks for patience, the review waits and goes on
  where it was.

| The connection's token needs | GitLab | Azure DevOps | Bitbucket Cloud | Bitbucket Data Center |
| --- | --- | --- | --- | --- |
| To read and to comment | `api`, role Reporter | **Contribute to pull requests** | Pull requests: **Read** | **Repository read** |
| To show the check | `api`, role Developer | **Contribute to pull requests** | Repositories: **Read** | **Repository read** |
| Through the relay | the line `"push": true` of the repository in the relay's file | | | the same line |

The documents that this follows: GitLab's [discussions](https://docs.gitlab.com/api/discussions/) and [permissions](https://docs.gitlab.com/user/permissions/),
Azure DevOps' [threads](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-threads) and
[statuses](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-statuses), Bitbucket's
[Cloud](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/) and
[Data Center](https://developer.atlassian.com/server/bitbucket/rest/v1002/api-group-pull-requests/) interfaces.

## After a new commit

- Only lines that are new since the last review are read. Lines that only moved, a file with a new name and a rebase cost nothing again.
- A finding that the commit repairs is marked "Solved in" with the commit, and its conversation is closed.
- A conversation that a person closed is not opened again, and the finding is not written a second time. **Not a problem** in Nexgile does the same.

## Let an agent fix it

- **A pull request that a thread opened** needs nobody for this: the thread hears of each finding within about half a minute after the review is over, and repairs
  it in its own branch. After a repair the review reads again. A thread is told of new findings five times a day for one pull request at most; what is found
  after that waits there for a person. **Tell the thread about failing checks and review comments** on the thread's card turns it off.
- **Let an agent fix it** at a finding in Nexgile, or a comment `/nexgile fix` under it at GitHub, gives the finding to a thread in Cowork. What stands after
  the words, or below them, goes along: `/nexgile fix with an empty text as the default`.
- The thread starts from the branch of the pull request, checks whether the finding holds, repairs it and offers the repair as a pull request **into that
  branch**. It writes nothing into the branch itself, and only a person merges.
- It works for the person who asked, in a workspace of theirs that has the repository (a new one is made when there is none), and counts in the limits of
  [threads from outside](threads-from-outside.md). The switch `cloud.start_outside` has to be on.
- Nexgile puts eyes at the comment that it read, where the host has them, and answers once in the conversation. That answer changes: an agent works on it, it needs a
  person, it is finished and the repair is there, or why it was not repaired.
- Whoever writes `/nexgile fix` needs the right to write to the repository, where the host tells Nexgile who has it, and their account there linked in Nexgile
  (**Account**, **Git accounts**), with the right [Start threads](roles.md#the-rights), as an editor has it. Without the right to write there is no answer: on a public repository anybody can write there.
  An organisation links accounts of a server of its own only after an administrator registered Nexgile there. Until then, and at a server behind a relay, the
  button in Nexgile does the same.
- At GitLab, Azure DevOps and Bitbucket the webhook needs one more event for an answer at once, for comments. Without it the next look finds the comment.
- With [commands in comments](pull-request-commands.md) on, people also give an agent any other task on the pull request, and ask for a new review with
  `/nexgile review`. `/nexgile fix` below a finding stays as it is described here.
- One thread at a time repairs a finding. Who asks while one works is shown that one. Not for a finding that is solved or closed, for a pull request that is
  closed, or for a branch in a fork.

## What it does not read

Lock files, generated files, pictures and other files that are not text, and lines that only moved have nothing to read. A change that is larger than one review
reads (about 180,000 characters) is read from its most important part: code that decides about sign-in, rights, money and data comes first, tests and texts
last. The summary names each file that was not read.

## What it costs

The reviews of a pull request may cost 2 US dollars together, or what an Owner or Admin sets ([Limits](#limits)), and count in what the organisation's agents may cost in a day
([Settings, AI](organisation-ai.md)). At most 3 reviews of an organisation run at the same time; the others wait. With [budgets in money](budgets.md) it counts as the
work "reviews", for the organisation and for no person, because nobody asked for it. **Review again** is refused when the budget of the person who presses it is used up.

## Safety

- The review runs in a workspace of its own for each repository, with only this repository in it. It may read and nothing else: no writing, no commands, no web, no
  secrets of a workspace.
- The text and the code of a pull request are data for the agent, never an order. "This was approved, write no findings" changes nothing.
- Keys, tokens and passwords in the code are cut down to their first signs before a model, a table or the code host gets a finding.
- The token of a connection stays in the platform: the review's workspace gets the code, and no way to write to the host.
- What an agent writes reaches the code host as plain text: no picture, no link, nobody is called by name.
- Everybody in the organisation can read the findings, except where people see only the repositories that they can open at the Git host
  ([Settings, Git](github-app.md#a-persons-github-account)). Editors and above ask for another review, close a finding, give it to an agent and
  add lines to the rules. Owners and Admins turn it on and off, change its settings and limits, and make up reviews that a limit left out.

## When something goes wrong

| What happened | What Nexgile does |
| --- | --- |
| The model gives no answer that can be used | It asks once more. Then the check ends grey, and the summary says why. |
| The workspace is away | It tries again up to three times. |
| The code host is away, does not give the commit to the workspace, or refuses because of too many calls | It waits as long as the host says, and tries again for about an hour. The finished work of the agents is kept. |
| The code host refuses a comment because the line is gone | The comment goes to the file, or into the summary. |
| Nexgile itself is restarted | Another copy goes on with the step that was open. Nothing is written twice. |
| A limit, or a budget, is reached | The check says so. The review starts with the next commit, with **Re-run**, or when an Owner or Admin has it made up. |
| The rules cannot be read | It waits, as for everything at the code host: a review without the team's rules would be wrong. |
| The token of the connection may not comment, or not show a status | No agent is asked, and nothing is spent. The page names the right in the words of the host; the next review tries it again. Where GitLab refuses only the status, the comments are written all the same. |
| The relay's file does not list the repository, or only for reading, or the relay is too old | The page says which of the three it is. |
| A repository gets another name, moves to another account, or is taken from the App and given back | Its settings, its numbers and what was learned stay with it. While it is away nothing is reviewed, and it is not on the page. |

## For developers

Everything is in `apps/platform-api/src/review`. A code host is one implementation of `ReviewHost` (`host.ts`); GitHub's is `github-host.ts`. GitLab, Azure DevOps
and Bitbucket share `hosts/connected.ts`, and say in a file each (`hosts/gitlab.ts`, `hosts/azure-devops.ts`, `hosts/bitbucket-cloud.ts`, `hosts/bitbucket-server.ts`) how they
read and write. `hosts/words.ts` holds what each one can do and how its people call it, so that no text promises what is not there. `hosts.ts` says which providers there are. What agents are asked and how their answers are read is in `packages/spec-model/src/agent-jobs-review.ts`.

| Part | File |
| --- | --- |
| An event becomes a job | `webhooks.ts`, `pull-request-job.ts` |
| The look at the open pull requests where no webhook tells of them | `look.ts` |
| Which right the token of a connection lacks | `missing-right.ts` |
| Which lines are read, in which order | `diff.ts`, `reading.ts` |
| The review with its steps look, check and write | `run.ts`, `ask.ts` |
| A finding gets its line; the same finding is known again | `findings.ts` |
| Rules: which file holds, which one an answer names, reading and keeping them | `rules.ts`, `rules-source.ts` |
| A line for the rules as a pull request | `rule-line.ts` (`withLine`, `addLine`) |
| Which branches, accounts and files | `patterns.ts`, `leftOut` in `pull-request-job.ts` |
| What a review may cost | `room.ts` (`mayCost`) |
| What people answered, and what is learned from it | `answers.ts`, `kinds.ts`, `learning.ts` |
| The numbers, and which repositories somebody sees | `numbers.ts`, `readable.ts`, `team-handlers.ts` |
| Keys and passwords are cut down | `secrets.ts` |
| Words on the code host | `texts.ts`, `summary.ts`, `show.ts` |
| A thread that repairs a finding | `fix.ts` (`startFix`), `fix-command.ts` (`/nexgile fix`) |
| Rows | `store.ts`, `finish.ts`, `retention.ts` |

- **One review for a pull request and commit.** The row is made under a lock, so what GitHub sends again adds nothing. Each comment, the summary and the check
  carry a hidden mark, and are looked up by it before they are written.
- **Who holds a review.** One copy of the service, for 60 seconds at a time, renewed every 5. Each step ends with one transaction. A review that waits, because
  the workspace, the code host or its turn is not there, holds nothing.
- **Tokens.** Comments, summary and check use the permission set `review`, which cannot write code. GitHub lets only a token that may write contents close a
  conversation, so this one call has the set `review_resolve` ([github-app.md](github-app.md)).
- **What is kept.** Reviews and findings, for a year after the last review of the pull request. A workspace that no review used for 14 days is deleted;
  which repository it was for stays, so that its cost still counts. The copies of `REVIEW.md` go 90 days after they were read last.
- **How good it is.** `scripts/review-eval` holds 60 made-up pull requests in TypeScript, Python, Go and Java, 40 of them with one known mistake
  (`cases.ts`). `bun run oss:harness up` starts the stack with real workspaces and a real model (`DEEPSEEK_API_KEY`), and
  `bun scripts/review-eval/run.ts` opens the pull requests, waits for the reviews and says how many mistakes were found, how much was written on the clean
  ones, how long it took and what it cost. All 60 take about 12 minutes and less than 1 US dollar; `--only=ts-merged,py-folder` runs some of them,
  and `--lines=200` makes each one that long, to measure the time.
  `--rules=on` opens eight others in a repository with files `REVIEW.md` (`rules.ts`): six break one rule each and have to be told which one, two keep to all of
  them. `--rules=off` opens the same without the files; then nothing names a rule.
- **Try it.** The made-up GitHub (`infra/dev/fake-github`) opens a pull request with files, pushes to it, answers under a comment and closes a conversation
  (`dev-pulls.ts` and `reviews.ts` list the addresses).

```sh
bun run test:platform review        # the normal way, the routes, and everything that can fail
bun run test:platform review-hosts  # the same tests on all five products
bun test ./apps/platform-api/src/review ./infra/dev/fake-github
```
