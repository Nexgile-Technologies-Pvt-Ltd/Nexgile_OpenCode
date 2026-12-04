# Drift checks on pull requests

A drift check compares a pull request with the work items it names and with their spec, and shows the result on
GitHub as the check **Nexgile drift check**. When the code does something the spec does not say, it proposes changes
to the spec as suggestions that a person accepts or rejects. This page is for project Admins and Owners, for support,
and for the web app's help link. The service is `apps/platform-api/src/drift/` (SAG-06); when it stops working, the
runbook is [docs/runbooks/specs-drift-checks.md](../runbooks/specs-drift-checks.md).

It works for repositories that the organisation's GitHub App installation can read and write checks on (organisation
settings, Git) and that are connected to the project (project settings, Repositories). Nexgile reads and writes with
the App's installation token, never with a person's GitHub sign-in. The App needs the permissions listed in
[docs/cloud/github-app.md](../cloud/github-app.md) (checks write for the check run, issues write for the optional
comment).

## When a pull request is checked

A pull request gets a check when it is opened, reopened, marked ready for review, or gets a new commit, and:

- it names at least one of the project's work items: linked as described in
  [Pull requests and work items](pull-requests.md) (its title, description or branch names the item's key), or linked
  by hand;
- the project's **Check linked pull requests** is on (the default);
- it is not a draft and not closed;
- it does not come from a fork, unless **Check pull requests from forks** is on.

A pull request that names items of several projects is checked against the project with the most named items. Each
new commit gets its own check; the check of the older commit is cancelled ("A newer commit is checked instead").
**Re-run** on the check in GitHub checks the same commit again.

## What is read, and where it goes

The check is an agent job (see [Agent jobs](agent-jobs.md)) that runs in the project's agent workspace, on the
organisation's default shared AI connection. The agent reads:

- the pull request's title and description (read from GitHub for the check and never stored by Nexgile);
- the files the pull request changes compared with its base branch, at its head commit (the first 300 changed files;
  the agent is told when there are more, so it does not judge what it did not see);
- the linked work items (at most 50) and the spec they belong to: its requirements or bugfix document and its design
  document.

The pull request's text is written by whoever opened it, and may try to instruct the agent. The agent is told to treat
it as data. Whatever it answers, nothing in the spec changes without a person: proposed changes are suggestions, and
the conclusion follows the project's setting, never the pull request's text.

## What the check says

For each linked work item the agent gives a verdict, **Matches**, **Partial**, **Differs** or **Not addressed**, with
a short piece of evidence. It also lists changed files that no linked item covers, and the spec sections it would
update.

| Result | Conclusion on GitHub |
|---|---|
| every linked item matches, no spec update proposed, nothing unexpected | **Success** |
| anything else (an item differs, partly matches or is not addressed; a spec update; an unexpected change) | **Neutral** by default; **Failure** when the project chose it |
| the check could not run (the agent failed, a limit was reached, agent drafting or drift checks are turned off) | always **Neutral**, with the reason |

**Success is advice, not an approval.** It comes from a model that read text anyone opening the pull request can
write. Do not make **Nexgile drift check** a required status check in GitHub's branch protection, and do not merge
because it passed.

What GitHub shows depends on who can read the repository:

- **Private repository**: a table of the linked items (key with a link to the item in Nexgile, verdict, evidence of at
  most 300 characters), the changed files no linked item covers, how many spec sections would change in which
  document, and a link to review the suggestions. Never quoted spec text, never an item's title.
- **Public repository**: only the title (for example "1 of 2 work items match the spec"), the counts and the link to
  Nexgile. No evidence, no path, no item title, no spec text, and no comment whatever the setting says.

Every text is checked for secrets before it is sent (a key the diff contains is masked), and the agent's words are
shown as code, so a mention, a link or HTML in them does not render.

## Spec updates

When the code shows the spec is out of date, the agent proposes new text for one section of the requirements, bugfix
or design document. Nexgile turns it into suggestions on that section. They appear in the document's Suggestions tab
labelled **Drift check on #12** (the pull request's number), attributed to the project's responsible person (below).
The check run's **Review the suggested spec changes** link opens the document with only that check's suggestions
shown. Accepting them changes the spec; rejecting them leaves it as it was. A heading the agent names that is not in
the document, or that appears in it more than once, gets no suggestion.

## The settings

Project settings, **Drift checks**. Everyone who can see the project sees the tab and the project's recent checks;
project Admins and Owners change the settings.

| Setting | Default | What it does |
|---|---|---|
| Check linked pull requests | on | Off, no pull request gets a check from this project |
| When the code and the spec differ | Neutral | **Neutral** shows the differences without failing; **Failure** fails the check |
| Comment on pull requests | off | One comment on each checked pull request holds the latest result and is updated in place; it starts with the hidden marker `<!-- nexgile-drift-check -->`. Never on a public repository |
| Check pull requests from forks | off | Pull requests from forks are checked too. Their text and code come from outside the organisation |

The comment shows the same table as the check run: work item keys, verdicts and evidence, to everyone who can read the
repository.

## The responsible person

Drift checks and their suggestions are attributed to one person of the project: whoever last changed the drift
settings, or the project's creator until then. The tab names that person. When that person leaves the project or may
no longer suggest, checks complete **Neutral** with "Set who drift checks are attributed to in the project settings"
and no agent runs, until a project Admin or Owner changes a setting (and so becomes the responsible person); then use
**Re-run** on GitHub.

## Limits

- 20 checks per repository per hour (`DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR`). The 21st is **Skipped** with "Hourly
  limit for drift checks reached" and no agent runs; **Re-run** on GitHub checks it later.
- The organisation's agent job limits apply ([Agent jobs](agent-jobs.md)): its daily cost limit and daily job limit.
  A check refused at one completes **Neutral** naming it.
- 50 linked work items and 300 changed files per check; evidence of at most 300 characters on GitHub.
- See also [docs/cloud/limits.md](../cloud/limits.md).

## The "Drift checks" list

The tab lists the project's checks, newest first: the pull request, its head commit, the result or why nothing was
compared, what was found (for example "1 of 2 items match · 1 differs · 2 suggestions to review"), and a link to the
check run on GitHub.

When GitHub refused or did not answer the check's updates four times, the row says **GitHub not updated**: GitHub
still shows the check as it last was. **Retry** (Admins and Owners) sends the updates again. When GitHub refused
access, check the App's installation first (organisation settings, Git).

## Turning it off

- For one project: turn off **Check linked pull requests**. Checks already queued finish.
- For a pull request: none; a draft pull request is not checked.
- For the whole service: Nexgile's operators can pause drift checks for an organisation (the `specs.drift_checks`
  switch, [docs/runbooks/kill-switches.md](../runbooks/kill-switches.md)). Queued checks then complete **Neutral** with
  "Drift checks are turned off for now".
