# Urgent fixes

At two in the morning a fix goes live without a spec, and that is right. An urgent fix (IMP-5) makes sure that somebody
writes the spec down afterwards: it says who owes it until when, the agent drafts it from the code that was merged, and
reminders follow until it is done.

This page is for people who use the app, for project Admins and Owners, and for developers. An urgent fix changes
nothing about how code is deployed. Whether a fix made on a release branch is also on the main branch is in
[Fixes on release branches](release-fixes.md).

## Recording one

**Urgent fix** is on the project's home, on its **Work items** page and on each work item, for Editors and above. With the new screens on it is behind the three
dots of the pages **Requirements**, **Work** and of an item, and a button on the page of the urgent fixes.

- One line says what was fixed (at most 300 characters). That is enough.
- The **pull request** is optional: the address of a pull request on GitHub, Azure DevOps or Bitbucket or a merge request on GitLab, in a
  repository that is connected to the project. It can be added later.
- **Who writes the spec** is the person who records it, unless they choose another member of the project who may change
  work items. That person is told.

Recording makes a work item of the type Bug with the priority Urgent and the label `urgent`, assigned to the person who
owes the spec and linked to the pull request. From a work item, no second one is made: that item gets the label and the
priority, and an assignee when it had none.

The spec is owed three working days later. Working days are Monday to Friday, public holidays included, and days are UTC
days.

### With a label

A pull request or merge request with the label `urgent-fix` records itself, through the webhook of
[GitHub](../cloud/github-app.md), [GitLab or Azure DevOps](../cloud/git-hosts.md#webhooks). Upper and lower case do not matter.
Bitbucket has no labels: record a pull request there by its address. Nexgile hears of a merge at once through the webhook, and
within a day where there is none.

- The person who owes the spec is the author, when they connected that GitHub or GitLab account to Nexgile and may change
  the project's work items. Otherwise it is the [responsible person](drift-checks.md#the-responsible-person) of the
  project's drift checks, and without one an Owner or Admin of the project.
- When several projects use the repository with the same label, it is recorded in the one whose work items the pull
  request names, else in the first by its key. A project that is archived, or whose system was
  [switched off](close-old-system.md), is left out.
- One pull request is recorded once in a project. Taking the label off changes nothing; a withdrawn one is not recorded
  again by its label.
- A pull request that was closed without a merge is not recorded.

### Its drift check

The [drift check](drift-checks.md) of such a pull request does not compare it. It is neutral and says "Urgent, spec owed
by 12 March 2027", so it stops no merge. The same holds for a pull request that had its check already when it was
recorded. Once the urgent fix is closed while the pull request is still open, it is checked like any other.

## What the agent writes

Once the pull request is merged, the agent reads its difference, the changed files as the fix left them (at most ten, without
tests; a file of more than 60,000 characters is left out), and the project's feature documents, those whose linked
code it changed first, and writes:

- what is different for the people who use the product;
- which rules of the features changed, are gone or are new, with their words before and after;
- which test files the pull request brought; a test file that the agent does not name is listed too.

Its edits of the feature documents are [suggestions](suggestions.md). Nothing changes until a person accepts them. A changed
rule keeps its number, and a new one gets the next number of its feature where the rules have numbers. A
feature that is approved takes no suggestion: the page names the rule, and somebody changes it by hand.

The agent works for the person who owes the spec, with the project's AI connection and its limits
([agent-jobs.md](agent-jobs.md)). When it cannot, the page says why and offers **Try again**. Nexgile looks once a day
for merges that no webhook told it about, and tries again where a daily limit stopped the draft. A second draft adds to the
record: the rules that the first one changed stay listed as long as the features say so, also when the second one fails.

Without a pull request there is nothing to read. Then write the spec by hand and say where when you finish.

## Finishing

An urgent fix is done when both are true:

1. every suggestion of the draft is accepted or rejected;
2. a test shows the fix: a [test case](tests.md) of the project, a test file the pull request brought, or, when there is
   none, the reason why.

While a suggestion is open or the agent still writes, it cannot be closed. Where the agent wrote no draft, a note must
say where the spec was written.

Where a project asks for a [change request](change-requests.md#reopening-after-a-frozen-version) before a phase of a frozen
version is reopened, an open urgent fix does not need one: its suggestions are accepted, and a phase can be reopened for it. The
page **Changes** lists it beside the requests.

**It was no urgent fix** withdraws one, with a reason. It stays in the list and in the export. Both can be undone with
**Open again**, which keeps the date.

## Reminders

| When | Who | What |
| --- | --- | --- |
| Recorded, or given to somebody else | the person who owes the spec, unless they did it themselves | that they owe it, and until when |
| The draft is there | the person who owes the spec | that its suggestions wait |
| On the date, from 06:00 UTC | the person who owes the spec; the project's Owners and Admins when that person can no longer change work items | that it is owed today |
| Two working days later | the project's Owners and Admins | that it is overdue |
| Each Monday | the project's Owners and Admins | how many are overdue in the project |

Each is sent once for a date, in the app and by email ([notifications](../cloud/notifications.md)). They name the work
item and the date, never what was fixed. Another date starts them over.

Overdue ones also show under **Waits for you** (**Needs attention** without the new screens) on the project's home, for everyone who may change work items.

## Settings

**Project settings**, tab **Urgent fixes**. Everyone on the project reads them; its Admins and Owners change them.

| Setting | Default | |
| --- | --- | --- |
| Label of a pull request | `urgent-fix` | at most 50 characters |
| Working days until the spec is owed | 3 | 1 to 30 |
| Stop new urgent fixes | off | while a number of them is open (1 to 100, proposed: 5) |

When too many are open, **Urgent fix** says so and records nothing. A pull request with the label is not recorded
either: its drift check says why, and is neutral or a failure, as the project decided for
[a difference](drift-checks.md#the-settings). Closing one makes room.

A change holds for urgent fixes recorded after it. The date of one that exists is changed on its page, by the project's
Admins and Owners.

## For an audit

**Export for an audit**, at the bottom of the list, saves a CSV file with every urgent fix that was recorded in a
quarter, open and withdrawn ones too: what was fixed, by whom and when, its pull request and when it was merged, who owed
the spec until when, and when, by whom and with which test it was closed. Everyone who can see the project can save it.
The app offers the last eight quarters; the address takes any (`?quarter=2027-Q1`). One file holds at most 5,000 rows.

The organisation's [audit log](../cloud/audit-log.md) has every step (`specs.urgent_fix.*`) with ids, dates and numbers,
never the text, a reason or a note.

## Who can do what

| | Viewer, Commenter | Editor | Admin, Owner |
| --- | --- | --- | --- |
| Read them, their settings, and export a quarter | yes | yes | yes |
| Record, change, ask for a draft, finish, withdraw, open again | no | yes | yes |
| Change the date and the settings | no | no | yes |

A label on GitHub or GitLab needs no role in Nexgile: whoever may put it on a pull request there records the urgent fix.

## When it does not work

- **The label did nothing.** Is the repository connected to the project, and is it the label of the settings? Does the
  GitHub App still have access, or the GitLab connection? Nexgile looks at pull requests when their webhook arrives.
- **There is no draft.** The page says why. After "The repository has no pull request with this number", correct the address
  with **Change**, or press **Try again** when it is right. After "Nexgile can no longer read the repository", check the
  connection and press **Try again**.
- **It can't be finished.** The page names the feature documents whose suggestions wait.

The kill switch `specs.urgent_fixes` hides the pages and buttons and stops the label, the drafts and the reminders. What
was recorded stays and is there again when it is turned on ([runbook](../runbooks/kill-switches.md)).

For developers: the module is `apps/platform-api/src/specs/urgent-fixes/`
([README](../../apps/platform-api/README.md)), its words and rules are in `packages/spec-model/src/urgent-fix.ts`, and
its pages in `apps/web/src/specs/urgent/`.
