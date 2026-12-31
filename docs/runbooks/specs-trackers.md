---
owner: JSY-2
last_reviewed: 2026-12-23
alerts: [SpecsTrackerWebhooksNotRenewed, SpecsTrackerChangesNotSent, SpecsTrackerJobsDead]
---
# Work items and their tickets are not in step

This page says Jira. For a project of **Azure DevOps Boards** (JSY-4, `tracker_projects.kind = 'azure_devops'`) everything is the same: its
webhooks are the five service hooks of the project, its status page is [status.dev.azure.com](https://status.dev.azure.com), and the
messages come to `/api/v1/webhooks/azure-boards/:hookId`. What is different is in
[docs/specs/azure-boards.md](../specs/azure-boards.md).

The same goes for **GitHub Issues** (`github_issues`, messages to `/api/v1/webhooks/github-issues/:hookId`, status page
[githubstatus.com](https://www.githubstatus.com)) and **GitLab Issues** (`gitlab_issues`, `/api/v1/webhooks/gitlab-issues/:hookId`,
[status.gitlab.com](https://status.gitlab.com)). Their webhooks are always made by a person there, so none has to be renewed:
[docs/specs/github-gitlab-issues.md](../specs/github-gitlab-issues.md).

And for **Linear** (`linear`, `/api/v1/webhooks/linear/:hookId`, [linearstatus.com](https://linearstatus.com)). Linear thinks of the secret of a webhook itself: while
`hook_problem` is `secret_needed`, nobody brought it yet, and every message is refused. A message that is older than a minute is refused too, which the log and the audit log name `old`: one
that Linear sends again after an hour is such a one, and the next question finds the change. [docs/specs/linear.md](../specs/linear.md).

Status: Proposed with JSY-2 (#1089). Alerts: `SpecsTrackerWebhooksNotRenewed`, `SpecsTrackerChangesNotSent` and
`SpecsTrackerJobsDead` (all ticket), in `infra/observability/alerts/specs-trackers.yaml`. Kill switches: `specs.tracker_sending`
(changes that go to Jira), `specs.tracker_sync` (the work items, and the sending with them) and `specs.trackers` (reading Jira
at all) ([kill-switches.md](kill-switches.md#specstracker_sync)). How it works: the section
"Tickets from Jira" of [apps/platform-api/README.md](../../apps/platform-api/README.md#tickets-from-jira); what people see:
[docs/specs/jira.md](../specs/jira.md#work-items-that-follow-their-tickets).

## What it means

A Jira project that a Specs project copies can set fields of the work items that link its tickets. A change in Jira gets
here in two ways, and it does not matter by which, how often or in which order:

- **A question** every five minutes: `trackers.read` asks for what changed since the last one.
- **A message** of a Jira webhook: `trackers.hear` reads the tickets it names, usually within seconds.

Then `trackers.apply` sets the fields. Each ticket and its item are a *pair* (`tracker_links`), which remembers what was
applied last.

The other way round, `trackers.send` compares each pair whose item or ticket is another than the last time, and gives the ticket
what it lacks, in the fields that Nexgile sets. It runs after each change of such an item and is one at a time for a project.
`trackers.send_due` starts it every minute for whatever is still due.

- **`SpecsTrackerWebhooksNotRenewed`**: Nexgile looks once a day whether each webhook that it made is still in Jira, and makes
  a missing one again. For two hours the hourly tries failed. No change is lost, but it takes up to five minutes instead of
  seconds.
- **`SpecsTrackerChangesNotSent`**: for an hour, the sending of at least one project failed for a reason of ours. No change is
  lost: they stay due. What Jira refuses, a Jira that is away and a token that has ended are not counted here; people see them.
- **`SpecsTrackerJobsDead`**: a job failed its last try. The two sides may differ until the next question, or the next minute.

## Dashboard

In Explore of Grafana (locally `http://127.0.0.1:3300`):

- What tickets do to work items: `sum by (result) (increase(tracker_changes_total{job="nexgile-platform-api"}[1h]))`
  (`changed`, `unchanged`, `gone`, `failed`).
- Messages of webhooks: `sum by (result) (increase(tracker_webhooks_total{job="nexgile-platform-api"}[1h]))` (`heard`;
  `ignored`: about nothing we read; `dropped`: more than 50 a second for one project; `refused`: a wrong signature or an
  unknown address; `not_json`).
- What was sent to tickets: `sum by (result) (increase(tracker_sends_total{job="nexgile-platform-api"}[1h]))` (`sent`; `refused`:
  Jira did not take all of it; `failed`: we could not).
- Looks at webhooks: `sum by (result) (increase(tracker_webhook_checks_total{job="nexgile-platform-api"}[1d]))` (`there`,
  `made_again`, `turned_off` by a person in Jira, `not_allowed`, `failed`).
- Waiting jobs: `sum by (kind) (jobs_queue_depth{kind=~"trackers\\..*"})`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event =~ "trackers\\..*"`: `trackers.webhook` (one message),
  `trackers.webhook_looked_at`, `trackers.applied`, `trackers.sent`, `trackers.send_error`, `trackers.hear_stopped`,
  `trackers.run_ended`. They hold ids, counts and
  words of ours, never a key, a title, a name, an address or a secret.

## First 5 minutes

1. One organisation or many? `trackers.webhook_looked_at` and `job_dead` lines have the `org_id`. One is nearly always its Jira
   or its rights; many at once are Atlassian ([status.atlassian.com](https://status.atlassian.com)), our way out of the
   network, the database or a deploy.
2. How is the project? As the organisation: `begin; set local app.org_id = '<org>'; select t.id, t.state, t.read_at,
   t.next_read_at, s.state as sync, s.hook_heard_at, s.hook_problem, s.hook_check_at, s.hear_at from tracker_projects t left
   join tracker_sync s on s.tracker_id = t.id; rollback;`.
3. How are the pairs? `select state, problems, count(*) from tracker_links where tracker_id = '<tracker>' group by 1, 2 order by
   3 desc`. `gone` means that Jira does not show the ticket any more; `problems` are for the people of the project, and the
   work item says them.
4. Is the question itself behind (`next_read_at` in the past by more than ten minutes)? Then the webhook is not the matter: look
   at the last rows of `tracker_runs`, and at the connection under **Settings, Connections**.
5. Do changes not get to Jira? `select sending, send_at, send_by, send_problem, sent_at from tracker_sync where tracker_id =
   '<tracker>'`, and what is left: `select count(*) filter (where send_problems <> '[]'::jsonb) from tracker_links where tracker_id =
   '<tracker>'`. A `send_problem` with a `send_at` in the future is a Jira that asked to wait or is away.

## Mitigations

### Webhooks

The code of the `trackers.webhook_looked_at` line says why:

| Code | What to do |
|---|---|
| `credential_refused`, `credential_expired` | The organisation replaces the sign-in under **Settings, Connections**. |
| `unreachable`, `too_many_requests` | Its Jira is down or slows us. The next hourly look mends it. |
| `internal` | A fault of ours: raise it with the owner of JSY-2. |

`not_allowed` and `turned_off` raise no alert: the project's page says what its Jira administrator can do. Nexgile never turns a
webhook on that a person turned off.

- **Many messages are `refused`**: a webhook in Jira still has an old secret or address, which its Jira administrator
  replaces (the page says so when the address is a real one), or somebody tries addresses. Nothing was read or changed.
- **Many messages are `dropped`**: a big change in Jira. Nothing to do; the next question finds the rest.

### Changes that are not sent

The project's page says what a person can do: a new token, a right that is missing, words of Jira on the work item. For the rest:

| What you see | What to do |
|---|---|
| `trackers.send_error` lines with an `sql_state` | The database: [platform-tickets.md](platform-tickets.md). The changes stay due. |
| `trackers.send_error` lines without one, always the same `pair_id` | A fault of ours with this ticket or its work item (`tracker_links.id`). All others still get their changes. Raise it with the owner of JSY-2. |
| `send_by` is set and `send_at` is some minutes ahead, but no `trackers.send` runs | The job died. Its turn ends by itself after three minutes at most. |
| The same ticket gets comments of Nexgile again and again | A rule in that Jira sets a field that Nexgile sets. After five times in an hour Nexgile gives up by itself; the organisation takes the rule away, or lets Jira set the field. |

**Wrong values in Jira**: `bun run admin flags set specs.tracker_sending --deny-org <slug> …`, or `kill` for all. It counts before the
next call. The history of the work item, and the one of the ticket (under the name of the account that writes), say what was
there before. Nexgile cannot take changes back: the organisation does it, with **Jira sets it** for the field while it does.

### Dead jobs

- `trackers.read`, `trackers.hear`: the next question (at most five minutes) finds the same changes. A run whose job is gone is
  ended and started again by itself.
- `trackers.apply`: the next change of any ticket of the project applies everything that is due. To do it at once, the project's
  **Read now**.
- `trackers.webhooks`: runs again every ten minutes.
- `trackers.send`, `trackers.send_due`: what is due is started again within a minute.
- `trackers.remove`: the rest of a deleted copy is still in the database. Queue it again with the payload of the dead job
  ([jobs-dead.md](jobs-dead.md)).

**Work items get wrong values**: turn it off for the organisation, `bun run admin flags set specs.tracker_sync --deny-org <slug>
…`, or for all with `kill`. Nothing is applied from then on, reading goes on, and nothing is lost: once it is on again each
item gets the values its ticket has then. The history of each item says what a ticket changed (source `tracker`, with the
ticket's key) and what was there before.

It is over when the hourly looks end `there` or `made_again`, changes are `sent` and none `failed`, or no `trackers.*` job has
died for an hour.

## When to escalate

- Tickets of many organisations get wrong values, or an agent's change got to a ticket around the rules of its work item: turn
  `specs.tracker_sending` off and raise it with the owner of JSY-2.
- Items of many projects end as `failed`, or the same value is written again and again: turn `specs.tracker_sync` off and raise it
  with the owner of JSY-2.
- A ticket's text shows in another organisation or project, or a secret, a key or a title is in a log line, an audit row or a
  metric label: turn `specs.trackers` off, call the owner of JSY-2, and follow [security-incident.md](security-incident.md).
