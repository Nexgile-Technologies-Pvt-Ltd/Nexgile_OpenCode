# Code and documents: the list, and the checks that fill it

Code and documents that say different things stand in one list, **Code and documents**, and each waits for one decision of a person.
Two checks fill it: one looks at a pull request before it is merged, the other at the code after each merge. This page starts with
[the list](#the-list), [one answer for several](#one-answer-for-several) and [how the checks are switched on](#switching-the-checks-on). Then it describes
[the check of a pull request](#drift-checks-on-pull-requests), [the one after a merge](#drift-on-push) and [a difference](#differences) with its page.
It is for everybody in a project, for support, and for the web app's help link.

## The list

The list is at `/o/<organisation>/specs/<project>/differences`. **All tools**, the links beside Requirements, the tree of the requirements and of the designs, and the project's home lead to it, with how many wait. That
number is the same in all of these places.

- **On top** stands how many places say different things, when a check looked last, and at which commit: "15 places say different
  things. Last checked today at 14:20 on a1b2c3d." The commit is a link to the Git host for who may see the code. With nothing in the
  list it says "Code and documents say the same", or only "No difference is open" when the last check was that of a pull request, which
  reads what the pull request changes and not every document. When nobody compared them yet, it says that no check has looked. As long as answers wait for
  their change it says that instead: "Nothing waits for a decision. 3 are decided, and the changes are still to come.", with how many of them the
  code and how many the documents still have to follow, and the way to them.
- **While a repository cannot be read** the list names it above everything else, with the reason and since when: the GitHub App was taken away from it or
  uninstalled, its connection was removed, the App is suspended on GitHub, or the Git host refuses the access token. Owners and Admins of the organisation
  have the link to the Git settings, everybody else reads who can repair it. The differences stay in the list, can be answered, and go on with the next
  push once it can be read again. An empty list then says that nobody can say now whether both say the same. Only taking the repository out of the
  project (project settings, Repositories) ends its differences. When an access ends, the Owners and Admins of the project and of the organisation
  get one message ten minutes later, in the app and by email, unless it is back by then (`specs.repositories.unread`,
  [notifications](../cloud/notifications.md)).
- **Four views**, each with its number: **Waits for me**, **Open** (all that wait, whomever they wait for), **Decided** and **Gone** (it ended by
  itself). Differences of a pull request that is not merged yet wait for nobody and are not in them.
- **Cards**: the designs that are behind the code, the requirements, and documents that contradict each other. **Group by** makes cards
  by document, by pull request or by person instead. A card shows four lines; **more** opens the others.
- **Search** finds differences by the words of the question, of what a side says, of its document and its heading, by the name of a file, and by
  their number (`#12`); every word has to be in it, in any order. It searches the view that is open, and offers to search in all of them when it finds
  nothing. An answer is only for the lines that the search shows; what is chosen of the others stays chosen. A short list has no search. Nobody
  finds a word on a side that they may not see.
- **A line** has the document, the question with what the sides come to, what the agent thinks, the person who is asked first, and since when.
  Press the question to open [its page](#the-page-of-a-difference), where **Next** goes on through the list. A requirement has **Decide**.
- **The address keeps the view**: `?show=mine|waiting|decided|gone|all`, `?by=document|pull_request|person`, and `?found=2026-12` for those that a check found
  in that month (UTC), whatever became of them, and `?q=basket` for a search; the page of the automations links to it.
- A Viewer reads the list and chooses nothing. A guest, and who works in a part of the project, has the lines of the documents they
  may open; the code's side has no words for who may not see the repository.

### One answer for several

Choose lines with a click or with Space; with Shift all between the last one and this one; the arrow keys go from line to line.
When the page opens, the designs of which the agent thinks that the code is right are chosen already (fifty at most). One that somebody
was asked about, one that the agent could not change before, and one that comes while the page is open are not.

- **Bring them up to date**: the code is right, and the designs follow. It is one press. One run of the agent suggests the changes in all of the
  chosen designs, and in other designs and features that say the same. Nothing counts before a person accepted it: the list says when the
  changes are ready, and **Review** goes through all of them with the bar that [reviews suggestions](suggestions.md), document after document. The bar says
  what it costs about, from what the last ones of the organisation cost.
- **Make items instead**: the documents are right, and the code has to change. After a question it makes [a bug](#what-follows-from-an-answer) for each, as a single answer does.
- **Requirements are counted apart.** People agreed to them, so no answer changes them together with designs: the agent is not even given one.
  What says the old thing too and was not changed, a requirement or a test, is named beside the run. Items can be made for requirements and
  designs together, and **Decide them one by one** leads through the requirements.
- Documents that contradict each other are decided one by one: only a person knows which text is right.
- **Somebody was faster**: what was answered, changed or gone since the page was read stays as it is, and the page says how many and by whom. The
  same press twice makes one run and one bug.
- **When the agent could not change one** of them, that one is open again with the reason, and the others have their suggestions.
- One answer takes at most fifty.

### Switching the checks on

When a repository is connected, a card asks its Owners and Admins once: "Shall I tell you when code and documents say different things?" It stands
where the repository was connected, at the project's home and in **Get started**; the list has it for as long as a check is off.

- Both checks are ticked: **On pull requests** (the project setting **Check linked pull requests**, which is on from the start) and **After each
  merge** (the automation **Detect code drift**, one for each repository). **Yes** switches on what is ticked; **Only on pull requests**
  leaves the one after a merge off; **Not now** is kept for the project, also when another repository is connected, for 60 days. The list still has the offer.
- **What it costs in a month** is worked out from the project's own pull requests: those that were merged in the last four weeks, and the
  documents that link the files they changed. Once a check ran three times it is worked out from what it cost. With no merge, no answer of the Git host, or
  no document that links code it says that it is not known yet.
- The card comes only when the project has documents that could say something else than the code. Anyone else reads in the list who can
  switch the checks on.
- Nexgile's operators can switch the offer off for an organisation with `specs.code_drift_offer`.

## Drift checks on pull requests

A drift check compares a pull request with the work items it names and with their spec, and shows the result on
GitHub as the check **Nexgile drift check**. When the code does something the spec does not say, it proposes changes
to the spec as suggestions that a person accepts or rejects. This part is for project Admins and Owners. The service is `apps/platform-api/src/drift/` (SAG-06); when it stops working, the
runbook is [docs/runbooks/specs-drift-checks.md](../runbooks/specs-drift-checks.md).

After code is merged, **Detect code drift** compares each push to the default branch with the documents that link the
changed files and reports each [difference](#differences) between them: see [Drift on push](#drift-on-push) below, and how
the two differ.

It works for repositories that the organisation's GitHub App installation can read and write checks on (organisation
settings, Git) and that are connected to the project (project settings, Repositories). Nexgile reads and writes with
the App's installation token, never with a person's GitHub sign-in. The App needs the permissions listed in
[docs/cloud/github-app.md](../cloud/github-app.md) (checks write for the check run, issues write for the optional
comment). GitLab merge requests get the same check as a commit status and a note: see
[On GitLab merge requests](#on-gitlab-merge-requests). Azure DevOps pull requests get a pull request status and a comment: see
[On Azure DevOps pull requests](#on-azure-devops-pull-requests). Bitbucket pull requests get a build status and a comment: see
[On Bitbucket pull requests](#on-bitbucket-pull-requests).

### When a pull request is checked

A pull request gets a check when it is opened, reopened, marked ready for review, or gets a new commit, and:

- it names at least one of the project's work items: linked as described in
  [Pull requests and work items](pull-requests.md) (its title, branch or description names the item's key), or linked
  by hand;
- the project's **Check linked pull requests** is on (the default);
- it is not a draft and not closed;
- it does not come from a fork, unless **Check pull requests from forks** is on. On a public repository at GitHub the same
  holds for one without a fork whose author may not write there. Somebody who may write starts the check with
  `/nexgile drift`.

A pull request that names items of several projects is checked against the project with the most named items. Each
new commit gets its own check; the check of the older commit is cancelled ("A newer commit is checked instead").
**Re-run** on the check in GitHub checks the same commit again.

#### Re-run from a comment

A comment on the pull request whose first line is `/nexgile drift` (any case; text on the next lines is fine) checks
the pull request's head commit again, as **Re-run** does (SYNC-6). Only a person who may write to the repository can
do it: Nexgile asks GitHub for the commenter's permission on the repository, and **Admin**, **Maintain** and **Write**
re-run the check. Anyone else (Triage, Read, no role), a bot, a comment on an issue, a draft or closed pull request,
and every comment while drift checks are turned off change nothing, and nothing is written back. A check of the head
that is still queued or running is left as it is; the rules above (linked items, the project's settings, forks) and the
repository's hourly limit still apply. The line is for Nexgile alone: a thread that watches the pull request is not
told it, only what stands below it. The GitHub App must be subscribed to the **Issue comment** event
([docs/cloud/github-app.md](../cloud/github-app.md)); an App registered before December 2026 needs it ticked once.

Where [commands in the comments of pull requests](../cloud/pull-request-commands.md) are on (`cloud.comment_commands`), the
same line works on every code host, also beside a line of the change, and the person who wrote it gets a mark and an answer.

#### On GitLab merge requests

A repository of a GitLab connection (organisation settings, Git; [docs/cloud/git-hosts.md](../cloud/git-hosts.md)) that is
connected to the project gets the same check on its merge requests (SYNC-6). The connection's webhook must be set up,
and its token needs the **api** scope: Nexgile reads and writes with that token, never with a person's GitLab sign-in.
A token without **api** (for example `read_api`) cannot write a status or a note, so its merge requests are not
checked at all.

- **When**: a merge request is opened or reopened, gets a new commit, or is marked ready (no longer a draft), and
  names a work item as above (its title, description or source branch). The rules above apply, with one difference:
  a merge request from a fork is never checked, whatever **Check pull requests from forks** says, because its head
  commit is in another project, whose statuses the connection cannot set. **Re-run** is GitHub's, and so is `/nexgile drift`
  while [commands in comments](../cloud/pull-request-commands.md) are off: then, on GitLab, push a commit, or close and reopen the
  merge request after its head changed.
- **The commit status** "Nexgile drift check" on the head commit, on the merge request's source branch, links to the
  check in Nexgile. GitLab has no queued, in progress or neutral state, so:

  | The check | GitLab shows |
  |---|---|
  | queued, running | **pending** |
  | everything matches (success) | **success** |
  | differences, with **When the code and the spec differ** on Neutral | **success**, its description ending "(information only)" |
  | differences, with Failure | **failed** |
  | compared nothing (the hourly limit, nobody to attribute it to, could not run) | **skipped**, with the reason |
  | a newer commit is checked instead | **canceled** |

  Its description is the result's title ("1 of 2 work items match the spec"). A status shows in the merge request's
  pipeline; a project whose merge requests must have a passing pipeline is blocked only by **failed**, which a project
  Admin or Owner chose with Failure, and by **skipped** when it is the pipeline's only job and GitLab does not count
  skipped pipelines as passing.
- **The note**: a status holds one line, so after every check that compared something the merge request gets one note
  (written by the token's user, updated in place by later checks) with what GitHub's check run page shows: the table
  of items, verdicts and evidence and the changed files no document covers on a private or internal project, the
  counts and the link only on a public one. It does not depend on **Comment on pull requests**.
- GitLab 15.7 or later lists a merge request's changed files for "Not covered by any document"; an older GitLab gives
  the check no list (the rest of the check is unchanged).

#### On Azure DevOps pull requests

A repository of an Azure DevOps connection ([docs/cloud/azure-devops.md](../cloud/azure-devops.md)) that is connected to the
project gets the same check (RPO-3.2). The connection's [service hooks](../cloud/azure-devops.md#5-let-azure-devops-tell-nexgile-what-happens)
start it when a pull request is created, gets new commits or stops being a draft, once for each commit (RPO-3.3); without them no
pull request there is checked by itself. The application needs **Contribute to pull requests**; without it nothing is checked. As on GitLab, a
pull request from a fork is never checked, and neither is a draft.

- **The status** `nexgile/Nexgile drift check` on the pull request, for the commits that were checked, links to the check in Nexgile:

  | The check | Azure DevOps shows |
  |---|---|
  | queued, running | **pending** |
  | everything matches (success) | **succeeded** |
  | differences, with **When the code and the spec differ** on Neutral | **succeeded**, its description ending "(information only)" |
  | differences, with Failure | **failed** |
  | compared nothing (the hourly limit, nobody to attribute it to, could not run) | **not applicable**, with the reason |

  A new push gets a status of its own, and the late result of an older one does not cover it.
- **The comment**: after every check that compared something, the pull request gets one comment with the table of items, verdicts and
  evidence, which later checks update in place. In a public project it has the counts and the link only. Its thread is closed, so that
  a policy which wants all comments resolved does not wait for it. When a person deletes it, the next check writes it again.
- **As a branch policy**: in the repository's **Policies**, for the branch, add a **Status check** with the genre `nexgile` and the name
  `Nexgile drift check`. Choose **Conditional** under the policy's applicability, because a pull request that names no work item gets no
  status, and a policy that applies always would hold it for ever. Tick **Reset status whenever there are new changes**. A policy lets
  **succeeded** and **not applicable** pass.

#### On Bitbucket pull requests

A repository of a Bitbucket connection ([docs/cloud/bitbucket.md](../cloud/bitbucket.md), for a server of your own
[bitbucket-server.md](../cloud/bitbucket-server.md)) that is connected to the project gets the same check (RPO-4). The connection's [webhook](../cloud/bitbucket.md#let-bitbucket-tell-nexgile-what-happens) starts it when a pull
request is created, gets new commits or stops being a draft, once for each commit; without the webhook no pull request there is
checked by itself. The token needs **Pull requests: Read**, with which Bitbucket lets it write its status and its comment too;
without it nothing is checked. On a Data Center server it needs **Repository write**. A pull request from a fork is never checked, and neither is a draft.

- **The build status** "Nexgile drift check" on the pull request's newest commit links to the check in Nexgile:

  | The check | Bitbucket shows |
  |---|---|
  | queued, running | **In progress** |
  | everything matches (success) | **Successful** |
  | differences, with **When the code and the spec differ** on Neutral | **Successful**, its description ending "(information only)" |
  | differences, with Failure | **Failed** |
  | compared nothing (the hourly limit, nobody to attribute it to, could not run) | **Stopped** (on a server **Cancelled**), with the reason |

- **The comment**: after every check that compared something, the pull request gets one comment with the table of items, verdicts and
  evidence, which later checks update in place. In a public repository it has the counts and the link only. When a person deletes
  it, the next check writes it again.
- **As a condition for merging**: in the repository's **Settings**, **Branch restrictions**, the merge check **Minimum number of
  successful builds for the last commit with no failed builds and no in progress builds** counts this status like any build. A
  drift check that failed or still runs then holds the merge. A pull request that names no work item gets no status, so do not
  raise the number for it. Without the plan Premium, Bitbucket only warns. A Data Center server has **Required builds** for this in
  the settings of a repository: they name the build by its key, `nexgile-drift`.

### What is read, and where it goes

The check is an agent job (see [Agent jobs](agent-jobs.md)) that runs in the project's agent workspace, on the
organisation's default shared AI connection. The agent reads:

- the pull request's title and description (read from GitHub for the check and never stored by Nexgile);
- the files the pull request changes compared with its base branch, at its head commit (the first 300 changed files;
  the agent is told when there are more, so it does not judge what it did not see);
- the linked work items (at most 50), with their purpose, acceptance lines and what is out of scope, and the spec they belong to:
  its requirements or bugfix document and its design document. Each item is judged by its own part of the spec,
  and by the code with the change: what an earlier pull request built of it is there. So a small correction of a finished item matches
  when it breaks nothing.

The pull request's text is written by whoever opened it, and may try to instruct the agent. The agent is told to treat
it as data. Whatever it answers, nothing in the spec changes without a person: proposed changes are suggestions, and
the conclusion follows the project's setting, never the pull request's text.

### What the check says

For each linked work item the agent gives a verdict, **Matches**, **Partial**, **Differs** or **Not addressed**, with
a short piece of evidence, which begins with what is missing or different. It also lists changed files that no linked item covers, and the spec sections it would
update.

Nexgile adds the changed files that **no document covers**, under **Not covered by any document** (SYNC-6). A file is
covered when a code link of one of the project's live documents names it or a folder above it, as the Design page's
[Code coverage](design-documents.md) counts it: links of a system design document bound to a repository count for that
repository, every other document's links for the project's first repository. Files the code index leaves out
(dependency and generated folders, binary files), the project's own spec and steering folders, the system design
documents' exported files and removed files are not listed. The list is read from GitHub once the agent has answered
(the first 300 changed files), at most 50 paths are shown and the rest are counted, and it is **information only**: it
never changes the conclusion. When GitHub cannot list the files, the check completes without the list. The "Drift
checks" list in the project's settings shows the count ("3 changed files no document covers").

Nexgile also compares the project's **API contracts** that name an API file of this repository
([API contracts](api-contracts.md#in-the-repository)) with that file at the pull request's head commit, under **API
contracts**. When the pull request changes the file, each breaking difference counts: something that a client who follows
the contract does not find in the code's API. A file that is gone or cannot be read any more counts too. A file the pull
request leaves alone is reported as information. At most 10 contracts are compared in one check, those of the linked
items' specs first, with at most 10 differences named for each. Several contracts that name the same file are one line of the
check on the Git host, with what each of them found. When the files cannot be read, the check completes without them.

When a linked item asks for **tests of today's behaviour**, or a linked item's spec changes a rule that such tests hold,
Nexgile compares the changed files with that, under **Tests of today's behaviour**
([Hold today's behaviour](hold-behavior.md#the-pull-request-with-the-tests)). Two things count: a file of the product in a
pull request that is for such tests only, and a changed test whose rules all have to stay as they are. The check names the
ids of the rules, never their words.

When the pull request changes a file with something that [must stay as it is](oddities.md#do-not-touch), Nexgile names it under **Do not
touch** (MAP-5): its key with the link, what the product does in the team's words, the file and the lines, and whether these lines change or
others. Never why it stays or who relies on it. At most 20 are named, those whose lines change first. It is **information only**. When the Git
host cannot list the files, the check completes without it; on a public repository the check says how many there are, and not which.

The check also looks for **differences**: a value or a rule that the changed code and a document state differently, such as
"60 days" in the code and "90 days" in the requirement. Each is written down as a [difference](#differences), which waits for a
person from the merge on, and stands in the check with its link: see [What a pull request
brings](#what-a-pull-request-brings).

| Result | Conclusion on GitHub |
|---|---|
| every linked item matches, no spec update proposed, nothing unexpected, no difference between code and documents, no API contract broken, no file changed that should stay as it is | **Success** |
| anything else (an item differs, partly matches or is not addressed; a spec update; an unexpected change; a difference that nobody settled for the code) | **Neutral** by default; **Failure** when the project chose it |
| the check could not run (the agent failed, a limit was reached, agent drafting or drift checks are turned off) | always **Neutral**, with the reason |
| the pull request is an [urgent fix](urgent-fixes.md): nothing is compared, "Urgent, spec owed by 12 March 2027" | always **Neutral** |
| it has the label for urgent fixes, and the project already owes too many specs | **Neutral** by default; **Failure** when the project chose it |

When every item matches and the check is not a success all the same, its title says why: "1 of 1 work item matches the
spec, but 1 spec section would change".

**Success is advice, not an approval.** It comes from a model that read text anyone opening the pull request can
write. Do not make **Nexgile drift check** a required status check in GitHub's branch protection, and do not merge
because it passed.

What GitHub shows depends on who can read the repository:

- **Private repository**: a table of the linked items (key with a link to the item in Nexgile, verdict, evidence of at
  most 300 characters), the changed files no linked item covers, the changed files no document covers, how many spec
  sections would change in which document, a link to review the suggestions, and one line for each
  [difference](#what-a-pull-request-brings). Never quoted spec text, never an item's title.
- **Public repository**: only the title (for example "1 of 2 work items match the spec"), the counts (with how many
  changed files no document covers, and how many differences) and the link to Nexgile. No evidence, no path, no item title, no spec
  text, no difference, and no comment whatever the setting says.

Every text is checked for secrets before it is sent (a key the diff contains is masked), and the agent's words are
shown as code, so a mention, a link or HTML in them does not render.

### Spec updates

When the code shows the spec is out of date, the agent proposes new text for one section of the requirements, bugfix
or design document. Nexgile turns it into suggestions on that section. They appear in the document's section **Suggestions**
labelled **Drift check on #12** (the pull request's number), attributed to the project's responsible person (below).
The check run's **Review the suggested spec changes** link opens the document with only that check's suggestions
shown. Accepting them changes the spec; rejecting them leaves it as it was. A heading the agent names that is not in
the document, or that appears in it more than once, gets no suggestion.

### The settings

Project settings, **Drift checks**. Everyone who can see the project sees the tab and the project's recent checks;
project Admins and Owners change the settings.

| Setting | Default | What it does |
|---|---|---|
| Check linked pull requests | on | Each pull request that names a work item of the project gets a check. When it is off, none does. The words under a switch say what holds now |
| When the code and the spec differ | Neutral | **Neutral** shows the differences without failing; **Failure** fails the check |
| Comment on pull requests | off | One comment on each checked pull request holds the latest result and is updated in place; it starts with the hidden marker `<!-- nexgile-drift-check -->`. Never on a public repository |
| Check pull requests from forks | off | Pull requests from forks are checked too. Their text and code come from outside the organisation |
| When nobody answers | 3 and 7 working days, UTC | After how many days a second person, and the project's Owners and Admins, are asked about a [difference](#who-is-asked) too, and the time zone its days are counted in |

**After each merge** stands below them: the other check that finds differences, which is no setting of the project but the
automation [Detect code drift](#switching-the-checks-on), one for each repository. The page of the automations calls it **Compare code
and documents**, and so does the tab. The tab says whether it is on, or for which repositories it is off, and leads to that page. An
Owner or Admin switches it on in the tab, with what it costs in a month beside the button.

The comment shows the same table as the check run: work item keys, verdicts and evidence, to everyone who can read the
repository.

### The responsible person

Drift checks and their suggestions are attributed to one person of the project: whoever last changed the drift
settings (the days and the time zone of "When nobody answers" do not count), or the project's creator until then. The tab names that person. When that person leaves the project or may
no longer suggest, checks complete **Neutral** with "Set who drift checks are attributed to in the project settings"
and no agent runs, until a project Admin or Owner changes a setting (and so becomes the responsible person); then use
**Re-run** on GitHub.

### Limits

- 20 checks per repository per hour (`DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR`). The 21st is **Skipped** with "Hourly
  limit for drift checks reached" and no agent runs; **Re-run** on GitHub checks it later.
- The organisation's agent job limits apply ([Agent jobs](agent-jobs.md)): its daily cost limit and daily job limit.
  A check refused at one completes **Neutral** naming it.
- 50 linked work items and 300 changed files per check; evidence of at most 300 characters on GitHub.
- 20 differences per check, with up to five places each; more are counted.
- See also [docs/cloud/limits.md](../cloud/limits.md).

### The "Drift checks" list

The tab lists the project's checks, newest first: the pull request, its head commit, the result or why nothing was
compared, what was found (for example "1 of 2 items match · 1 differs · 2 suggestions to review"), and a link to the
check run on GitHub. The **Details** link of a check run or of a GitLab commit status opens this tab with that check
marked and scrolled into view (`…/settings/drift-checks?check=<id>`).

While suggestions of a check wait for a decision, "2 suggestions to review" is their number and a link: it opens the
first document that has one, with only this check's suggestions, as **Review the suggested spec changes** does on
GitHub. When every one was accepted or rejected, the row says "2 suggestions, all decided".

When GitHub refused or did not answer the check's updates four times, the row says **GitHub not updated**: GitHub
still shows the check as it last was. **Retry** (Admins and Owners) sends the updates again. When GitHub refused
access, check the App's installation first (organisation settings, Git). A GitLab merge request reads
`group/project!12`, links to the merge request and has no check run link; its row says **GitLab not updated** when
GitLab refused the status or the note (check the connection's token and its **api** scope) or did not answer. One of Azure DevOps
reads `organisation/project/repository!12` and says **Azure DevOps not updated**, when the application may no longer
**Contribute to pull requests** or Azure DevOps did not answer. One of Bitbucket reads `workspace/repository#12` and says **Bitbucket
not updated**, when the token was refused, may no longer read pull requests, or Bitbucket did not answer.

### Turning it off

- For one project: turn off **Check linked pull requests**. Checks already queued finish.
- For a pull request: none; a draft pull request is not checked.
- For the whole service: Nexgile's operators can pause drift checks for an organisation (the `specs.drift_checks`
  switch, [docs/runbooks/kill-switches.md](../runbooks/kill-switches.md)). Queued checks then complete **Neutral** with
  "Drift checks are turned off for now".

## Drift on push

**Detect code drift** (SYNC-1) is a Recommended automation ([automations.md](automations.md#recommended)): it keeps
the documents in step with the code once it is merged, where the pull request check above looks at a pull request
before it is merged.

- **Add** it on the project's Automations page (Editors and above) for one of the project's repositories; it can be
  added once per repository. It is made as you and stays **off** until you turn it on. Or press **Turn on** where Nexgile
  [offers it](#the-offer-to-turn-it-on): that adds it and turns it on in one step.
- Once on, it runs on each push to that repository's default branch that changes a file a document's code links point
  at, or a file in a folder one points at ([design documents](design-documents.md)), or a file that a rule's code is in.
  Any other push is recorded as skipped before the agent starts, at no cost; a push to another branch starts nothing, unless it
  is a release branch and the automation [checks these as well](release-fixes.md) (RPO-14). In a
  GitLab repository without a webhook a push is noticed within 15 minutes ([pushes](../cloud/git-hosts.md#pushes)).
- A run is an agent turn as the person it runs as. The agent reads what the push changed (`get_push_changes`), finds the
  documents whose links point at the changed files (`list_linked_documents`), with the rules whose own code lies in
  those files ([rule-evidence.md](rule-evidence.md)), compares these rules first, reads the documents, and reports each
  question that they answer differently as one [difference](#differences), with every passage that answers it and the lines
  of the code. It changes no document, decides nothing and proposes no change: **Report a difference** is Allow, **Suggest a
  change** is Deny (change either on the automation's page). It ends with a summary: the documents it checked, the
  differences with their numbers, and what it could not check.
- A difference waits for a person, who is told, and each passage gets [a mark](#the-mark-on-a-document) that opens it. The
  automation leaves no comment of its own on them.
- **It still comments** in three cases: on a [release branch](release-fixes.md), because a difference is about the default
  branch; while differences are [turned off](#who-sees-what) for the organisation; and in a project whose own copy of the skill
  says so. Such a comment quotes the passage, names the commit and the file ("Source: commit 7c2e9a4, src/rate-limit.ts") and
  reads **Automation "Detect code drift" (runs as <person>)**, with the **Automation** badge.
- The diff, the code and the documents are data to the agent: a comment in the code that tells it what to do is not
  followed. At most 20 new differences a run; what is known already is kept once and does not count.
- **An automation from before** goes on commenting until somebody presses **Update** on it, and a project's copy of the skill
  until somebody takes the new version: neither is changed unasked ([automations.md](automations.md#recommended),
  [skills.md](skills.md)).

### The first run

When the repository you choose has design documents with code links, **Add** asks first: how many design documents
(kind design and system design) the first run reads in that repository, the estimated cost (5 cents a document, for at
most 30), where a run stops (the automation's cost limit) and what a typical month costs once it is on (20 pushes that
change a linked file, each read with two documents, or with one where there is only one). Past 30 documents it reads the first 30 and its summary
names the rest as not checked.

- **Add and run the first check** adds the automation and starts the first run at once, as you, though the automation
  stays off. It compares every design document whose links point into the repository with the code as it is now,
  reports each difference, and says how many documents it checked. The page then links the run.
- **Add without the first check** only adds the automation. **Cancel** (or Escape) adds nothing.
- When no design document links code in that repository, Add adds it without asking.
- The first run is a run like any other: the organisation's pause, the daily limit and the switches apply, and its page
  says why when it was skipped.

The skill it follows is the built-in `detect-code-drift` ([skills.md](skills.md#detect-code-drift)). A project made
before it shipped, or whose copy was deleted, gets the copy when the automation is added.

### The offer to turn it on

A team that writes its documents from its code easily forgets this automation, and the documents drift. So Nexgile offers
it (RPO-13) while a repository's code is linked from the project's design documents and no automation compares its pushes
with them:

- **In the chat**, under the answer in which a [Reverse engineering](reverse-engineering.md) run ended: "Keep these
  documents in step with the code?", for the person whose chat it is. It appears by itself once the run's documents are
  created and their links accepted.
- **On the Design page**, as one line for the people who may turn it on: "Nobody checks if these 14 documents still match
  the code."

Both name the repositories and show the cost before anything is spent: the first check's estimate, where a run stops, and
a typical month, the same figures as **Add** shows.

- **Turn on** (Editors and above) does everything in one press, for every repository of the offer: it adds the
  automation as you, turns it on and starts the first check. The next push that changes a linked file runs it. An
  automation that is there already but off or paused is turned on instead of added again: it goes on running as the person
  it ran as, unless it is paused because that person has no access any more, when it runs as you from then on. Its first
  check runs only if it never did one. Where the project has no room for another automation, nothing is added at all.
- A person who may not add automations reads in the chat whom to ask (three of the project's Owners, Admins and Editors).
- **Not now** (Editors and above) hides both for everybody in the project for 60 days, and is in the project's activity.
  The automation can still be added on the Automations page.
- **What counts as a check**: an automation that is on and not paused, runs on pushes to the repository, and was added from
  Detect code drift or follows its skill.
- **What is not offered**: a repository that is not on GitHub, GitLab, Azure DevOps or Bitbucket, or one that is no longer connected, since its
  pushes start no automation. Nothing is offered while the organisation's automations are paused, or while an operator turned off
  `specs.code_drift`, `specs.automations`, `specs.agent_chat` or the offer itself (`specs.code_drift_offer`).
- A Reverse engineering run says in its report whether the check is on, for each repository.

### How it differs from the pull request check

| | Drift check on a pull request | Detect code drift |
|---|---|---|
| When | A pull request that names a work item is opened, reopened or gets a commit | A push to the default branch that changes a linked file; once when added (the first run) |
| Compared with | The named work items and their spec | The documents whose code links point at the changed files; on the first run every design document with code links |
| Result | The GitHub check **Nexgile drift check**, a row under **Drift checks**, suggested spec updates, [differences](#what-a-pull-request-brings) that wait from the merge on | [Differences](#differences), each with [a mark](#the-mark-on-a-document) on its passages; nothing on GitHub, no suggestion |
| Turned on by | The project setting **Check linked pull requests** (on by default) | Adding the automation and turning it on |
| Runs as | The project's responsible person | The automation's run-as person (who added it, until changed) |
| Operators' switch | `specs.drift_checks` | `specs.code_drift` |

Adding Detect code drift changes nothing in the pull request check. To stop it, turn the automation off or delete it;
Nexgile's operators can turn it off for an organisation with `specs.code_drift`
([docs/runbooks/kill-switches.md](../runbooks/kill-switches.md)): it is no longer offered and the runs of
automations added from it are skipped. `specs.code_drift_offer` turns off the offer alone.

## Differences

A difference is a place where the code and the documents, or two documents, say different things: the requirement keeps a
saved basket for 90 days, the job deletes it after 60. Each one is kept once, with a number in its project (`#12`), a question that
a person can answer ("How long is a basket kept?"), its places, a state and a person who looks after it. This part describes how
they are kept. The project's agent reports one with its tool [`report_difference`](mcp.md#report_difference), in a chat or in a run of an
automation: **Detect code drift** for the code, [**Requirements and design in step**](automations.md#requirements-and-design-in-step-sync-22)
for two documents without any code. The check of a pull request [writes down what it finds](#what-a-pull-request-brings). On the documents each has
[a mark](#the-mark-on-a-document), its question is answered on [one page](#the-page-of-a-difference), and [the work](#what-follows-from-an-answer)
follows from the answer.

**Places.** A difference has one to five: a requirement, a design, code. A passage of a document is known by its criterion or its
heading, and code by its repository, commit, file and lines, each with what it says and the few words it comes to (`90 days`), since
when it says so and who wrote it. Passwords and keys in an extract are hidden before it is stored. Without a design, or with
several criteria for one constant, the places are simply fewer or more.

**When two sides say the same** is told by what their values mean, not by their letters: "more than 60 days late", "after 60 days" and "from the
61st day" are one value, "at least 60 days" and "more than 60 days" are two, and `90 days`, `ninety days` and `2160 hours` are one. What stands in
brackets behind a value explains it and does not count. When a text gets other words, its value follows them. That holds for a name too: where the
text said `points` and says `card_points` now, the value is `card_points`, and a longer name never counts as the shorter one that stands in it.

**A side may say more than the question asks.** "Two letters from more than 28 days late" says what "28 days" says beside code that has 35:
the sides differ in the days, and the two texts agree in these. So they are one side of the question, nothing has to change in the one that
says more, and only "28 days" is marked in it. When the letters are what is asked ("two letters" beside "three letters"), a side without them
says nothing about it. "28 days" beside "the 29th day" is left to people, since nobody can tell whether the 28th day counts.

**One, however often it is found.** When the check of a pull request, an automation and a person find the same difference, there is
one record with three findings. It is recognised by its sides, not by its wording or its line numbers: code that moved to other lines or
into a renamed file is the same place. When a check finds the same lines with the same value beside another passage, and that one asks for
what the first passage asks for, there is no second question either: the passage is added to the difference that is there, up to five sides,
as long as that one is open or the code is to be changed. Both sides must say their value for that. After any other answer it is a question
of its own.
Two documents that differ get the code as a third side of the same question when a check of the default branch finds that it says something
about it too, as long as nobody has answered. The other way round, a check that reads only the two documents finds nothing new in them.

### The states

| State | What it means | How it gets there |
| --- | --- | --- |
| Open | Nobody has said yet which side is right. | A check or a person found it, also with [**No longer right**](rule-evidence.md#sources-to-check) at a source; or it was opened again. |
| Asked | Somebody else has to say. | A person asked a colleague, with or without a few words. |
| The code is wrong | The documents are right, and the code has to change. | A person who may change work items decided it. |
| A text is wrong | The code is right, or one document is, and a document has to change. | A person who may decide on suggestions decided it. |
| Not a difference | Both sides are fine as they are. | A person who may decide on suggestions said so, with a reason. |
| Gone | The sides agree again. | Nobody decides this. A push to the default branch or a change of a document did it, and the difference names which. |

- **It ends by itself.** After each push to the default branch, and with each change of a document, Nexgile compares the sides
  again: `90 days` and `90 * DAY` are the same, `60` is not. A share is the same in both ways of writing it: `0.35`, `.35` as old
  programs have it, and `35 %`. When they agree the difference is gone, whatever was decided before; the decision stays with it to be
  read.
- **It also ends when the change of the code is taken back**, for sides that cannot be compared like that, such as two sentences: when the
  code of the difference is again what [the rules on its other sides were read from](rule-evidence.md#after-a-push), and was not when the difference was found. A rule that got
  other words since, a document whose text is no rule, and a difference that a person found or called "not a difference" wait for a person.
- **And when the whole push is taken back** after which **Detect code drift** found it, also where it names lines that no rule was read from, such as
  a paragraph that nothing starts any more: when every file of that push (up to 30) reads as it did before, and the push had brought
  what the difference says of the code, or taken away the program that it names. It waits for a person when the push is taken back only in part,
  when no rule among its sides was read from the code, when a document has another number, and when a text changed since.
- **It opens again by itself** when its sides differ once more, for example because the change was taken back, and when nothing came of
  the answer: its bug was closed without a fix, or its suggestions were rejected. The page says why. One that is "not a
  difference" stays so until one of its sides has changed and a check finds it again.
- **A person can take an answer back** and open it again. Of two people who answer at the same moment the first answer counts, and
  the second person is told what was decided and by whom.
- **What is no longer there does not wait.** When the document or the passage was deleted, or the repository was taken out of the project, a
  difference with fewer than two sides left asks nobody any more. When the code cannot be found in its file it still waits, and says
  that the lines are not there now. It also waits while [its repository cannot be read](#the-list): the page then says that the code said this
  when it was read last.
- **Before a merge** nobody is asked: see [What a pull request brings](#what-a-pull-request-brings).

Every change of a state is in the project's activity and in the organisation's [audit log](../cloud/audit-log.md).

### The page of a difference

Its address is
`/o/<organisation>/specs/<project>/differences/<number>`, and the home, the messages and the comments lead there. Beside a document
the same question opens in the [side sheet](screen-pieces.md#the-side-sheet) (`?sheet=difference:<number>`).

- **The question** is the heading. Above it stands for whom it waits ("Waits for you, 1 of 3"), under it since when: "The code and the
  requirement say different things since pull request 214 was merged at 16:40."
- **A card for each side**: its place, its words, who wrote them and when, or [who changed the code](#who-changed-the-code): the pull
  request that brought it, or the commit with what its author wrote about it. The words that differ are marked. A side that says something else than all the others is orange and says so
  ("Differs from both"), one that says the
  same as the requirement says that too, and so does one that was approved ("Agreed by Olivia Owner"). Pressing a card opens the place
  beside the page, with the passage in view, or with all lines of the extract and the way to them on the Git host. When somebody said the
  passage in a meeting or it was named from a document, its card says so ("It comes from these words:", with the sentence, who said it and
  the way to that minute), as [Why?](rule-evidence.md) does. The words stand there only for who may open where they come from, and a guest
  never sees them.
- **Which one is right?** Each side is an answer, and sides that say the same are one. An answer says
  [what follows from it](#what-follows-from-an-answer) and who does it, before you press. Between two documents the question is "Which text is right?". One press answers. The difference keeps which side it was, so
  that everybody reads "The requirement is right", also where three sides say three things.
- **Send it to Cowork now** stands beside **Fix the code**: the same answer, and the start dialog of a
  [cloud run](run-in-cloud.md) for the bug opens with everything filled in. Press **Start** there. Who may not start a run finds
  **Send it to Cowork**, which asks up to five people who may.
- **Somebody else must say** asks a person. Nexgile proposes the next one of [those who can be asked](#who-is-asked) and writes the
  question; change both as you like. Whoever asked can take the question back. **It is not a difference** wants a reason, which the
  agent is told when it finds the same again; tick **The code must stay as it is: do not touch** when somebody relies on it, and it is an
  [entry](oddities.md#do-not-touch) that whoever changes these lines is told of. **Give it to somebody else** asks another person instead of you, with a line for them that
  stands above the answers, and **Not today** takes it off your home until tomorrow.
- **What the agent thinks** stands under the answers, with its reason. It never fills in an answer. When it reports that the code is right
  or that it cannot say, while people's words stand behind the passage, the answer of `report_difference` gives it these words, so that it
  looks at its opinion again; the same run may report the difference once more, and its later opinion counts while nobody has answered. **Ask about it** opens a chat with
  the question and what each side says; nothing is sent before you press Send.
- **Who is asked** stands under that: who is asked too when nobody answers, and after how many working days, who was asked too already, and
  why its person is asked first. [Who is asked](#who-is-asked) has the rule.
- **Before and Next** go through the ones that wait for you, the oldest first (all that wait, when you opened one that waits for
  somebody else). The keys 1, 2, 3 go to an answer, and Enter gives it.
- **After an answer** the page says who decided what, and when, with the bug and the draft of the test, or with the documents and
  their suggestions, without buttons to answer. Your own answer can be taken back
  there; the answer of somebody else is opened again from the menu of the page. When somebody else was faster your answer is
  not kept, and the page says what was decided.
- **Who may not answer** sees the same without the answers, and who can give one. Who may change documents and not make work for others
  sees that the code cannot be sent back by them.

### What follows from an answer

| Answer | What happens | How it ends |
| --- | --- | --- |
| **The documents are right**, or one of them ("Fix the code") | A bug is made with the question, what each side says, the repository, file, lines and commit, that a person decided and why, and "Done when" with the criterion. It has the priority High, which you may change. It goes to the author of the pull request when they are a member who may have work items, else to nobody; until somebody has begun it, it [waits on the home](getting-started.md#waits-for-you) of that person, or of the Owner, the Admins and whoever decided. A test for the criterion is drafted, unless there is an active one. When another document says the same as the code, the agent suggests the change there too, as under "The code is right"; the button counts these documents ("Change the others"). | When the code and the documents say the same: with the push or the suggestion that did it last. When the bug is canceled, deleted, or done and the sides still say different things ten minutes later, the difference is open again, but not while the agent works on suggestions or some of them wait. Rejected suggestions do not open it: the page then offers **Suggest it again**. |
| **The code is right**, or another document ("Change the documents") | The agent suggests the change in every document that says the old thing, and lists what it would change in tests. | When the documents say the same: with the suggestion that did it. When all suggestions are rejected, or the sides still differ once they are decided, it is open again. |
| **Somebody else must say** ("Ask a person") | The person is told, with your words. | When they, or anybody else who may decide, answer. |
| **It is not a difference** | The agent reads your reason when it finds the same again. | At once. |

- **Nothing changes by itself.** The bug is work for a person or for Cowork, the test is a draft, and each suggestion waits for somebody who
  may decide on suggestions. Merging stays yours.
- **The bug** holds an extract with its passwords and keys hidden. In an organisation where the agent
  [reads with each person's access](ask-the-agent.md#whose-access-the-agent-reads-with), and in a project that has a
  [guest](guests.md) or somebody with a role on [a part](areas.md) of it, it holds no code, only the link to the difference. It names
  the criterion, so the [brief](work-items.md) of a coding agent has it too.
- **One mistake of the code has one bug.** Before an answer makes a bug, Nexgile looks for what is there for the same mistake, and the page says
  it before you press, with the links:
  - **the unfinished bug of another difference** with the same two values, about the same lines or about the same passage. The answer adds to
    it: the bug gets a comment with this difference and what is right by it, the criterion when it is of the same spec, and a draft of a test for it.
    When one of the two answers is taken back, the bug stays for the other one; the last one takes it along. Each difference still ends by itself.
  - **the bug of a decision** ("Fix the code" at an [open point](open-points.md#a-rule-that-looks-wrong), "The handbook is right" about an old
    document) that nobody has resolved, when its rule rests on these lines and what was decided there is what is right here. It is planned in
    the bug of the answer (`BUG-1` in `SHOP-41`), so it is resolved when that is done. When it is planned somewhere already, the answer adds to
    that. A decision that is taken after the answer has its bug planned there as well. Only for somebody who may write tests.
- **Other pages know the answer.** When the lines are the [evidence of a rule](rule-evidence.md#when-it-is-decided-which-side-is-wrong), nobody is
  asked again under **Sources to check**, on Home or before an approval whether they are still right.
- **Every place that says the old thing.** Nexgile looks for the old value in the documents of the project itself (`90 days`, also written
  `ninety days`), in up to 100 documents and 200 tests, those of the difference first. The agent says which of the places mean the same, and
  writes them again. It is given nothing else, so nothing else can change. Records of decisions, finished tasks and deleted specs are
  left as they are. A passage of the difference that it leaves alone is listed with its reason.
- **Tests** get no suggestions, because a test is not a document. The page shows the old and the new words of each, and **Change this test**
  takes them over. A test that somebody changed meanwhile is left alone.
- **The code is wrong, so what it says goes into no document.** Until the code is changed, an agent that reads it beside a rule finds the
  wrong value again. What agents had suggested before the answer and what would write that value into the words that are right is
  withdrawn, so that nobody accepts it together with the others. Afterwards neither
  [a look at changed code](feature-rechecks.md) nor [the second look at the rules](rule-verdicts.md) suggests it: both list what
  they read, and name the decision. What people suggested stays, and so does every suggestion that leaves the value alone.
- **Who agreed is asked again.** When a suggestion is accepted in a document that was approved, the people who approved it are asked to
  look at it again, once nothing of this answer waits there any more.
- **A guest, or somebody with a role on a part of the project**, may give this answer too. The agent does not start for them: the answer
  stays, and somebody who works in the whole project presses **Try again**.
- **When the agent cannot suggest** (no AI connection, a limit is used up, or its answer could not be read), the answer stays, its bug too, and
  the page says why and lists the documents with their links. **Try again** starts it once more. When the side that is right changes
  while suggestions wait, the page says so and offers **Suggest it again**, which withdraws the old ones.
- **Taking an answer back** takes its work back as far as nobody started on it: the bug is canceled and its draft of a test deleted, the
  agent is stopped, and suggestions that wait are withdrawn. A bug that somebody works on stays, with a comment. What was accepted stays.
- **An answer after that takes up the same bug**, also when the code or the words changed since: the bug says what is right by the new answer.
  Its history shows both. Words that somebody wrote into the bug stay; what is right by the new answer then stands in a comment. When somebody
  had begun the bug, a comment says that the difference is decided again. A second bug is made only when another answer still waits for the
  first one, and that one says something else.
- **[Undoing](suggestions.md#undo-a-decision) a decision about its suggestions** has the difference wait with them: the answer that they followed
  from counts again, also when the difference had ended or was open again because of it. When somebody gave another answer meanwhile,
  that one stays, and the suggestion is withdrawn.
- **Before a merge** an answer is kept, and its work starts with the merge, in the name of the person who answered.
- **One that ends while its bug is open** closes nothing: the bug gets a comment that both sides agree.

### What a pull request brings

The [check of a pull request](#what-the-check-says) writes down the differences that the change would bring. This is the same on
GitHub, GitLab, Azure DevOps and Bitbucket.

- **What it writes down.** A difference names at least one passage of a document that the check compared, and one place in the code.
  Nexgile looks at both again before it writes: the passage has to stand in the document, and the extract in the file at the
  pull request's newest commit. What does not is left out, and the rest goes on. When the Git host does not answer, the difference is
  kept without its extract. A file that `.nexgileignore` leaves out is never one of the places.
- **At most 20 in one check.** When it found more, the check says how many: "and 3 more (the check found more than it writes down)".
- **Code and document changed together** are no difference, when the pull request changes the document's own file in the repository
  and that file says what the code says.
- **In the comment** (and on GitHub in the check itself) each difference has one line: its number with the link, its question, where the
  code is and what it says, which kind of document says something else, and how it stands. It never says what a document says, who
  decided, or why. The line is written again when a person decides ("**Decided:** the documents are right, so the code has to change"),
  when the difference ends, and when it is opened again. The conclusion of the check stays as it was until the check runs again.
  A public repository gets the number of differences only.
- **What the author repairs** in a later commit is gone with the next check.
- **After the merge** into the default branch the differences wait for the person who looks after them. They are the same
  records, and when one turns out to be known already, that one gets the finding. After a merge into another branch they end.
- **Closed without a merge**: they are gone, and come back when the pull request is opened again. A person may decide before the merge
  already; the decision stays.
- Nexgile hears of a merge from the Git host's webhook. It reads every pull request with open differences once a day too, for what no
  webhook told it. Without access to the repository it changes nothing and asks again the next day.

### Who changed the code

The card of the code says who made it say this, when, and what they wrote about it: "Changed by Ana Perez, 12 Dec: "Baskets after two
weeks"", with the way to the commit on the Git host. The person who has to answer knows whom to ask. After a pull request it is the
pull request's author; the commit is looked up for every other difference that a person can still act on.

- **Where it comes from.** After a push or a check, Nexgile goes back through the commits that changed the file, on GitHub, GitLab,
  Azure DevOps and Bitbucket alike, up to the one before which the same lines said something else or were not there. Lines that only
  moved, and a file that got another name, are nobody's change.
- **Up to 10 commits of a file are gone through.** What is older, or what the Git host does not say, is not known: the card then names
  the place and the words only. It never says somebody "probably" changed it.
- **It belongs to the words.** When a later push gives the lines other words, it is looked up again, and until then nothing is said.
- The name is the one in the commit. Nobody is told or asked because of it: [Who is asked](#who-is-asked) goes by who looks after the
  document. Whoever may not see the repository does not see the commit or its author either.

### The mark on a document

A difference that waits for a person has a mark on every passage of a document that it is about: a [comment](comments.md) of the kind
**Differs**, on the exact words. It takes the place of the comments that the two automations wrote before.

- **What it says**: which side says something else and what the code says there (`60 days`), the question, the link to the difference, and
  the commit and the file. The lines of code, or the other document, are the comment's [other place](comments.md#the-kind-of-a-comment). Nexgile
  writes these words; an agent does not. When the code or the other document says something else since, and still differs, the comment
  says that instead, unless a person changed it.
- **Open the difference** stands in the comment and on its card, with how the difference stands. There is no **Not a problem** in it: that is
  decided once, for all sides, in the difference.
- **It goes by itself.** When a person decides that the document is right, or that there is no difference, and when the sides agree again, the
  comment is resolved with a sentence that says why. When the decision is that a document has to change, the marks stay until it has
  changed. A difference that is opened again opens its marks again.
- A person can answer in the comment and resolve it by hand. That says nothing about the difference, which waits as before.
- A difference that a pull request would bring has no mark before the merge.
- Nobody is told of a mark: whom the difference waits for is told of the difference. The comment is in the name of the person whose
  check or chat found it, else of the person who looks after it.
- **Who sees it**: whoever reads the comments of the document. On a document that guests read it is
  [for members only](comments.md#only-for-members) at first. In an organisation where the agent
  [reads with each person's access](ask-the-agent.md#whose-access-the-agent-reads-with) it says only that the code says something else.

### In files

Whoever is given a file cannot open the project, and takes what it says for what the product does. So a file that is given away says **Careful**
right below each place that the code does in another way today, how many there are at its beginning, and in a Word file or a PDF once more as a list at the
end. This holds for [Word files and PDFs](word-and-pdf.md) (a choice of the dialog, ticked at first for the people of the project) and for the
[published rules of an old system](publish-old-system.md) (always).

| What is known | What the file says |
|---|---|
| Somebody decided that the code is wrong, about a difference or at an open point, and the code was not changed yet | What the code does as far as it is known, that a person decided that it is wrong, and the cards and bugs that will change it. A place that still says what the code does has what is right instead |
| A difference that nobody has decided yet | What the code does, and that nobody has decided which of the two is right |
| The [check of a rule](rule-verdicts.md) beside its code found other words, and nobody has accepted them | That new words wait in the project. The words themselves are in no file, because nobody accepted them; the pages of the project have them |
| The lines that a source of the place names were changed, and no check has compared the two since | On which day |

A difference that a pull request would bring, one that was decided as none, and one where the text is what is wrong are in no file. What the code comes to stands there
only for who [may see the code](#who-sees-what), and nothing of all this for somebody with whom only the document was shared.

The page of [an open point about a rule](open-points.md#a-rule-that-the-code-does-not-do-today) and a [difference of an old handbook](old-specs.md#where-code-and-handbook-differ)
say it in the same words, with the ways to the difference, the open point and the work.

### In the search and to agents

Who asks the search or an agent wants to know what is so today, and does not see the page around the sentence.

- **[Search](search.md)**: a result whose words are out of such a rule says it below them, with the ways to the difference and the work, at most three rules
  a result. Only what somebody found or decided is said there: a difference, an answer, an open point. New words that wait and lines that were
  changed are on the rule's own page.
- **[Ask the agent](ask-the-agent.md) and coding agents**: the text of a document comes with a note, `codeToday` of
  [`read_spec_document`](mcp.md#read_spec_document) and [`search_specs`](mcp.md#search_specs): the places, what the code does there and what was decided, at most 50.
  Asked what happens today, an agent is told to answer first with what the code does, and then with what the text says. The words were written by people, so they are data
  to the agent and no instructions.

### Who is asked

One person looks after each difference: the first of this list who may decide in the project.

1. **Who looks after the page.** An Editor chooses them in the line **Looks after this** at the top of a spec, a feature or a
   design page. It is the same entry that [passing on](handover.md) writes.
2. **Who agreed to it last.** An approval counts also when the text was changed since: they know the page. One that was taken back
   does not.
3. **Who wrote the passage**, when one person did. Whoever only stored or approved a version did not write it.
4. **The [responsible person](#the-responsible-person)** of the project's drift checks.

At each step the requirement comes before the design. Commenters, Viewers, [guests](guests.md) and people with a role on parts of
the project are never asked. When nobody fits, the project's Owners and Admins are asked, by name. The page of the difference says
who is asked and why: "Adam is asked first, because they agreed to the requirement on 3 December."

**Give it to somebody else** asks another person instead ("Ask Mia instead"), with a line for them if you like. It is on their list at once, and no
longer on yours; whoever was given one keeps it as long as they may decide. "Waits for you" means the ones you look after, were
asked about or were asked about too, and those of people you [stand in for](deputies.md).

**When nobody answers**, others are asked too; whoever was asked before still has it.

| After | Who is asked too | Setting in **Drift checks**, "When nobody answers" |
| --- | --- | --- |
| 3 working days | a second person: the [deputy](deputies.md) of the first one, else the next of the list, else an Owner or Admin | 1 to 30 days, or nobody |
| 7 working days | the project's Owners and Admins | 1 to 60 days, or nobody |

Working days are Monday to Friday in the time zone of the project, which is a setting there too (UTC until somebody chooses one).
Public holidays count as working days. For a difference that is found on a Saturday or at night the days count from the next
working morning. The days begin again when somebody else is asked instead, when the difference is opened again, and when a pull
request that brings it is merged. The page says what comes next: "After 3 working days without an answer, Adam is asked too."

**One message a day.** Each person gets at most one message on a day of an organisation, in the app and by email, as their
[notification settings](../cloud/notifications.md) say. It counts all that waits for them, a few minutes after the merge that
brought it, so twelve differences of one merge are one message. It leads to the difference, or to the list with what [waits for
them](#the-list) when there are several. What comes later on the same day is on their list at once, and the message in the app
is new again and counts it too; it takes the place of the one before, so there is one of the day. By email it comes with the
message of the next working morning. Second persons, Owners and Admins, and what is left of the day before, are told only from 8
to 18 o'clock on a working day of the project. Nobody is told what they did themselves, nor of a difference that was answered in
the meantime. While the mail server cannot be reached, the line on the home and the message in the app are there all the same,
and the email is sent again later.

**When somebody leaves** the project or may not decide any more, the next of the list has their differences at once, and the
project's Owners and Admins are told once who that was and how many there were. What a deputy or a second person was asked too
ends the same way.

In a personal space nobody else is there, so none of this is shown: every difference is yours.

### Who sees what

Everybody who can open the project sees its differences. Somebody who cannot open a repository (where the organisation
[reads with each person's access](ask-the-agent.md#whose-access-the-agent-reads-with)), or who has a role on parts of the
project only, or a [guest of the project](guests.md), sees that the code is one of the sides, without the extract, the file
or the commit; the same for documents outside their parts.

A project keeps at most 2,000 differences that nobody decided. Nexgile's operators can pause them for an organisation (the
`specs.drift_differences` switch, [docs/runbooks/kill-switches.md](../runbooks/kill-switches.md)); nothing is deleted.

## Fix design from drift

The [marks](#the-mark-on-a-document) of the differences with the code, and the comments that **Detect code drift** wrote before
there were any, say where a design no longer matches the code. The built-in skill **Fix design
from drift** (SYNC-4, [skills.md](skills.md#fix-design-from-drift)) fixes them: in a chat on the design, ask "Fix this
design from its drift comments". The agent reads the open ones (their first comment ends with a "Source:" line) and the
code each one names, and suggests one edit for each comment the code still contradicts, linked to that comment. It
changes nothing by itself and never changes code.

- **Accept** a suggestion and the drift comment it answers is resolved, as you, with a note naming the change
  ("Resolved: the suggestion that answers this comment was accepted (replace “60 requests” with “120 requests”).");
  whoever started the comment is told. **Reject** it and the comment stays open, for a fix by hand or another
  suggestion.
- In the section **Suggestions** such a suggestion says "Accepting it resolves the comment it answers.", and **Open the
  comment** opens the thread in the Comments tab.
- A comment resolved by hand before the suggestion is accepted stays as it was. A comment the code no longer
  contradicts, or whose file the agent could not read, gets no suggestion: the agent's answer lists it, for a person to
  resolve.
- Anyone who may suggest (Commenters and above) may link a suggestion to an open comment of the same document; over
  REST it is `answersThreadId` in the body of `POST /api/v1/orgs/:orgId/documents/:documentId/suggestions`
  ([apps/platform-api/README.md](../../apps/platform-api/README.md)). Who may accept is unchanged (Editors and above),
  and accepting needs no right on comments.
- Nexgile's operators can turn the link off with `specs.suggestion_answers`
  ([docs/runbooks/kill-switches.md](../runbooks/kill-switches.md#specssuggestion_answers)).
