# Numbers that show whether it helps

After some months somebody asks what it brought. **Settings, Benefit** shows what agents have done, beside the work of people in the
same repositories: how many people use an agent, how many pull requests were opened and merged, how long that took, how many a
person changed afterwards, how many were taken back, and what each merged one cost. It shows numbers, not a verdict: beside each one
stands what it does not say.

Owners and administrators see the page (`usage.read`), nobody else. What was used and what it cost is under **Settings, Usage and
plan**; what may be spent stands there too, under Budgets.

## What the numbers mean

Every number is about a time: whole months, in the time zone of the organisation. Without a choice it is this month and the two
before it, up to the end of yesterday. The choices Group, Repository and Kind of work narrow all of them down.

| Number | What is counted | What it does not say |
| --- | --- | --- |
| **People who used an agent** | A person counts for a day on which an agent worked for them with a model: a chat, a thread, or an automation that acts for them. Each person counts once in a day, a week and a month. | Whether it was of use to them. |
| **Opened** | Pull requests that were opened in this time. | Whether anybody needed them. |
| **Merged** | Pull requests that were merged in this time, whenever they were opened. | How large they were. Small ones are more often given to agents. |
| **Until merged** | From opened to merged, the one in the middle: half of them took at most so long. | How long somebody worked on them, or that they waited for a person. |
| **Changed by people afterwards** | Of the merged ones, those to which a person added a commit after they were opened. Bringing the branch up to date does not count, nor does a commit of a program. | Whether the change was a correction or one more wish. |
| **Taken back within 14 days** | Of the merged ones, those that another merged pull request took back within 14 days. Only those that were merged at least 14 days ago count, because the others can still be taken back. | Mistakes that were repaired in another way. |
| **Cost for each merged one** | What the models cost in the threads of the pull requests that ended in this time, also of those that nobody merged, divided by the merged ones whose cost is known. | The time of the people who asked and who looked at it, and the machines. |
| **Finished threads** | Threads whose agent said that it is done, with a pull request or without. | Whether somebody used the result. |

**The share of all pull requests** is what agents had merged, of everything that was merged in those repositories: by agents, people
and other programs.

### Beside the work of people

The numbers of people are of the **same repositories**: those in which an agent opened a pull request, or had one merged, in this
time. A repository without an agent counts nowhere. So the page does not compare a team that uses agents with one that does other
work. It still does not compare like with like: who gives a task to an agent chooses which one.

### Who made it

| It is of | When |
| --- | --- |
| **an agent** | its branch is that of a thread (`nexgile/thread-…`), its text has the line that the app writes below it, a thread started from outside, a run for a work item or a repair opened it, or the platform's own account at the Git host did |
| **another program** | a program opened it, such as one that renews packages, or the platform wrote it by itself: an export of specifications, the wiki |
| **a person** | in every other case |

A pull request that somebody opens by hand from what an agent wrote in a chat counts for the person, because nobody can tell it from
their own.

The work of an agent counts for the person who asked for it, and for the group they counted in at that time. That is known from the
use of its thread. The pull request of a person counts for their group only when they
linked their account at the Git host under **Account**, **Git accounts**; else it counts in the organisation, and by group under "In no group".

### Groups

Each person counts in one group, the same as in the budgets: so the lines add up. A day keeps the group in which
somebody counted on it, also after they went to another one.

**A group of under five people has no numbers**, on the page, in the file and through the API. If only one group were left out, the
total less the others would tell its numbers, so the next smallest group is left out with it ("Left out, to protect a small group").
What is left out is decided for each month by the people who were in the group then. The numbers of the whole organisation are always
shown, also when it has under five people.

### Kinds of work

Started in the app, by an automation, for a ticket or a work item, from a message or a comment, to repair a weakness or an alarm,
through the API, or none of these.

## Hours, as a calculation

Nobody measured how long a person would have taken. The organisation enters what it believes: how long one small pull
request takes a person, in hours (1.5 for 90 minutes), and how many minutes it takes to look at one. The page multiplies: merged ones of agents × (the first − the second),
and says **An assumption, not measured** beside it. There is no value before somebody enters one, and the calculation is in no file.

The two fields stand on the page, under **Hours, as a calculation**, from the first day after an agent has worked. Before that there is nothing to
multiply, and the page has no fields.

## Single people

There is no list of single people. An owner or administrator can switch it on, on the page itself. Then:

- **everybody is told**: each member gets the notification *People: numbers of single people are shown*, and as long as it is on
  the page Usage and plan, which every member can open, says so;
- it stands in the audit log (`benefit.settings_changed`), with who did it;
- who sees the page, sees the list. When it is switched off, it is gone at once, also from the file and the API.

It cannot be switched on where the organisation shows nobody what single people do (Settings, Members).

## Once a day

The job `benefit.due` looks every 15 minutes for organisations whose day has been over for half an hour, and orders `benefit.run`.

1. **It asks the Git hosts** (GitHub, GitLab, Azure DevOps, Bitbucket): which pull requests are open, and which were merged or closed
   since the last look. Each one that ended is read once, with its commits. It reads only repositories in which an agent has worked.
   Titles and texts are looked through and not kept.
2. **It counts** in one transaction: who used an agent on which day (`benefit_days`, from the use that the runners report), which
   threads finished (`benefit_threads`), whose work each pull request was and what it cost (`benefit_requests`), and from that the sums
   (`benefit_sums`, `benefit_people`) that the page reads.

The first count goes back to the first day of the month two months ago. **Work out again** counts from an earlier month on; the use
is kept 400 days, and the numbers 25 months.

The numbers hold whole days only. An organisation that was made today sees its first ones after midnight in its time zone, and the page says so.

- **A night that was missed** is made up for by the next one, with the same numbers. The last 35 days are worked out again each
  time, because a workspace that was without a connection reports late.
- **A Git host that does not answer** holds nothing up. The page names the repository ("not read since …"), and the next look reads
  what happened since. A repository that was removed keeps its past.
- **Two copies of the platform** order one job; a second count at the same moment waits and gives the same numbers.
- **What a thread costs** goes, for each day, to the first of its pull requests that ended on this day or later. What it uses after
  its last one was merged belongs to none.

## As a file and through the API

**As a file** gives the table that is shown, by group, month, repository, kind of work or person, as CSV. Each file is in the audit
log (`benefit.exported`).

| Route | Right | What it gives |
| --- | --- | --- |
| `GET /api/v1/orgs/:orgId/benefit` | `usage.read` | the numbers of the page |
| `GET /api/v1/orgs/:orgId/benefit/lines?by=…` | `usage.read` | a table, 50 lines a page |
| `GET /api/v1/orgs/:orgId/benefit/lines.csv?by=…` | `usage.read` | the file |
| `GET /api/v1/orgs/:orgId/benefit/people-shown` | `org.read` | whether single people are shown |
| `PUT /api/v1/orgs/:orgId/benefit/settings` | `org.update`, in the app | the two values, and the list of single people |
| `POST /api/v1/orgs/:orgId/benefit/count` | `org.update`, in the app, 6 an hour | works them out again |

The first four also take an API token (Settings, API tokens) with the scope `usage:read`. The choices are `from` and `to` (`2026-10`),
`group`, `repository` and `work`.

## What is kept, and for how long

No title, no text and no code. When a person is
deleted, their rows stay without them, so that the numbers of the past stay right. When an organisation is deleted, everything goes.
A person's own export has what is counted of them (`benefit-days.json`, `benefit-pull-requests.json`, `benefit-threads.json`); the
organisation's has the pull requests, without whose they were.

## For whoever runs the platform

The page is behind the switch `cloud.adoption_numbers` (off by default, CTL-11; `docs/runbooks/kill-switches.md`). While it is off,
nothing is asked of the Git hosts and nothing is counted; after it is on again, the days in between are made up for.

`benefit.counted` in the log has the time that a count took, `benefit.not_read` a host that did not answer. A year of 300 people
(9,000 pull requests) is counted in about 6 seconds, one of 1,500 people (45,000 pull requests) in about 10. What rows there are
is in `docs/privacy/data-inventory.md`.

The code is in `apps/platform-api/src/benefit/`, the routes in `packages/platform-client/src/schemas/benefit.ts`, the page in
`apps/web/src/settings/pages/BenefitPage.tsx` and `apps/web/src/benefit/`. `bun scripts/seed-benefit.ts` in `apps/platform-api`
gives an organisation of a local database a made-up past, to look at the page with.
