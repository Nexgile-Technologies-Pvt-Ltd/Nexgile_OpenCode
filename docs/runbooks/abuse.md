---
owner: OPS-13
last_reviewed: 2026-12-10
alerts: [AbuseMining, AbuseSignal, AbuseDetectorStale, AbuseSourceFailing]
---
# Abuse and suspension

Status: Draft (OPS-13, #464). This page covers the abuse detector's alerts (`AbuseMining`, `AbuseSignal`,
`AbuseDetectorStale`, `AbuseSourceFailing`, infra/observability/alerts/abuse.yaml) and suspending and unsuspending a
person, an organisation or a workspace.

The alerts go to OPS-04's backend, Grafana Cloud (D10): its Prometheus-compatible ruler loads
`infra/observability/alerts/*.yaml` as written, and Grafana IRM pages (`severity: page`) and opens tickets. Alerts are
tested in the IRM integration `nexgile-staging-test`, which pages no one (the owner's decision on #464).

Cloud runs commands on Nexgile's machines for anyone who signs up, so on-call must be able to stop abuse (crypto mining,
spam, scanning, attacks on other networks) within minutes. A suspension stops the target and keeps its data:
nothing is deleted (deletion and data export are OPS-07's). Every suspension needs a reason and the operator's email,
and is kept in the audit log (`admin.suspended`, `admin.unsuspended`) and in the target's `suspended_by`.

| Target | Command | What it does at once | What people see |
|---|---|---|---|
| Organisation | `--org <slug>` | Every gateway connection of the organisation closes (4106 `org_suspended`); every workspace that should run is asked to stop (reason `suspended`, the worker stops its runner within 60 s); the owners get an email (`org.suspended`, without the reason) | Every route of the organisation answers 403 `org_suspended`; the web app shows "<name> is suspended" (`web.suspended.title`) on each of its pages; nothing of it starts or wakes. What the platform does for it by the clock rests too: questions to its databases, watched numbers, the company map, wikis, looks at its repositories, scanners and plugins. Members keep their accounts and their other organisations |
| Workspace | `--workspace <id>` | The workspace is asked to stop (reason `suspended`); its connections close when its runner stops (4102) | Starting it answers 403 `workspace_suspended`; opening it closes 4102 `workspace_suspended`. The organisation's other workspaces are untouched |
| Person | `--user <email>` | Every open session of the person ends (`user_suspended`), and with it their gateway connections (4106 `session_revoked`). The threads that they started from outside (chat, ticket, comment, API, another AI tool) stop as soon as the worker comes to it | The next sign-in ends at `/sign-in?error=account_suspended` (no session, no cookie). Nothing that they write in a chat, a ticket or a comment starts work. Their organisations and workspaces keep running for the other members |

## What it means

Suspend when one of these says a customer is abusing the service, and stopping it cannot wait for a conversation:

- the hosting provider's abuse desk reports traffic from Nexgile's addresses (mining pools, port scans, spam, attacks);
- a customer or a third party reports abuse with enough detail to find the workspace or organisation;
- an abuse signal of the detector (below): mining is suspended by the detector itself; the other signals wait for an
  operator's review;
- a security incident needs an account or an organisation frozen while it is investigated
  ([security-incident.md](security-incident.md)).

### The abuse detector

The worker's `abuse.detect` job runs every 5 minutes (apps/platform-api/src/modules/abuse/detector.ts). It reads the
runners' CPU and RUN-09's egress gateway decisions through its source (`PLATFORM_ABUSE_SOURCE`: `docker` locally,
OPS-11's hosted source in staging and production once it exists, D2) and writes one `abuse_signals` row per finding:

| Rule | Signal | What the detector does | Alert |
|---|---|---|---|
| `mining` | a connection attempt, allowed or refused, to a host or a port of `infra/abuse/blocklist.txt` (mining pools, Stratum ports) | suspends the workspace (`suspended_by` `abuse.detect`, the reason names the signal) and stops its runner at once | `AbuseMining`, page |
| `compute` | CPU at 90 percent or more of the runner's limit for 30 minutes with no agent turn running (a terminal or a dev server is not one) | a ticket at 30 minutes; at 60 minutes it stops the runner (stop reason `abuse`; the workspace is not suspended) | `AbuseSignal`, ticket |
| `scanning` | 100 or more distinct destination hosts within 10 minutes | nothing: an operator decides | `AbuseSignal`, ticket |
| `mail` | 20 or more attempts to port 25 within an hour (RUN-09 refuses them) | nothing | `AbuseSignal`, ticket |
| `egress_denials` | 200 or more refused connections within 10 minutes | nothing | `AbuseSignal`, ticket |

A signal holds host names, ports, counts and times, never command text or file content; signals are kept a year. Each
finding is signalled once: a rule looks only at what happened after its last signal for the workspace. A source that
cannot be read makes the detector act on nothing it could not read (`AbuseSourceFailing`); a detector that stopped
running opens `AbuseDetectorStale`.

Choose the smallest target that stops the abuse: one workspace when only it misbehaves, the organisation when several of
its workspaces do or when it was made to abuse, the person when their account is the problem (a stolen or a throwaway
account) and their organisations are not.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- The signals: `bun run admin abuse list --since 24h` (below), or Loki `{service_name="nexgile-platform-api"} | event =
  "abuse.signal"` (signal id, organisation, workspace, rule, action, hosts, ports, counts). Prometheus:
  `sum by (rule, action) (increase(abuse_signals_total[1h]))`.
- The detector itself: `| event = "abuse_detect_pass"` (one line per cycle: workspaces looked at, signals written,
  inputs that failed, duration), `| event = "abuse.source_failed"` (the input and the error), and
  `abuse_detector_last_run_timestamp`, `abuse_detector_last_success_timestamp`, `abuse_detector_run_seconds`.

- The command's line: Loki `{service_name="nexgile-platform-api"} | event = "admin.suspended"` or
  `| event = "admin.unsuspended"` (target kind and id, organisation, reason, runners stopped, sessions ended; never the
  operator's email, which is in the audit event).
- The stops: `| event = "workspace_state_changed" | workspace_id = "<id>"` (each runner going to `stopping`, then
  `stopped`), and `| event = "runner_reconcile_failed"` for a stop that keeps failing.
- The closed connections: `| event = "gateway_connection_closed" | reason = "org_suspended"`.
- Who suspended what and why: the audit log. An organisation's or a workspace's events are in that organisation's own
  log (its owners and admins see them too); a person's have no organisation.

## First 5 minutes

For `AbuseMining` (a page): the detector has already suspended the workspace and asked its runner to stop.

1. `bun run admin abuse list --since 1h` shows the signal: the workspace, its organisation, the hosts and ports it tried.
2. Check that the runner stopped: `| event = "workspace_state_changed" | workspace_id = "<id>"` reaches `stopped`
   within a minute. Starting the workspace answers 403 `workspace_suspended`.
3. Decide whether the organisation must be suspended too (several of its workspaces, a throwaway sign-up, or the
   same person's other organisations) and do it below; otherwise leave the workspace suspended until the owner has
   answered support.

For a report or any other signal:

1. Identify the target from the report: the workspace id, the organisation's slug or the person's email address. Find
   the organisation of a workspace in the audit log or the report; never guess between two accounts.
2. Keep the evidence before acting: the time, the workspace and organisation ids, the destination hosts and ports or
   the signal, and the report's reference. Put ids in the ticket, never customer content, tokens or email addresses
   (the [README](README.md) rules).
3. Suspend (below) with a reason that names the report or ticket, so the audit event explains itself a year later.
4. Check that it took: the command prints how many runners it asked to stop; each of those workspaces reaches
   `stopped` within 60 s (`workspace_state_changed`). If one does not, see Mitigations.

## Mitigations

### Reviewing a signal

`AbuseSignal` names the rule. Look at the signal (`bun run admin abuse list --since 1h`, or `--org <slug>`) and at the
workspace's other signals, then:

- **compute**: a long build, a test suite or a model run with no agent turn is normal for some customers. At 60
  minutes the detector stops the runner itself; it starts again on the next connection. Suspend only when it keeps
  coming back with nothing a person does (mining that avoids the blocklist looks like this).
- **scanning**: 100 hosts in 10 minutes can be a crawler or a dependency mirror; ports 22, 23, 3389 or many ports on
  one network are not. Suspend the workspace when it is scanning.
- **mail**: RUN-09 refuses port 25, so nothing was sent; repeated attempts mean a spam tool. Suspend the workspace.
- **egress_denials**: usually a tool misconfigured for the allow-list (the hosts show which); the owner can add the
  host in the organisation's egress settings. Suspend only with another signal.

A signal that was wrong (a host that should not be on the blocklist): lift the suspension (`unsuspend --workspace`)
with a reason that says so, and change `infra/abuse/blocklist.txt` through a reviewed pull request; the list is read
when the worker starts, so the change takes effect with the next deploy.

### The detector is not running

`AbuseDetectorStale`: no cycle finished for 15 minutes on any worker that runs the detector (a worker that just
started counts from its start, so a restart opens nothing). Check that a worker
instance is up and claims jobs (`jobs_claimed_total`, `| event = "job_failed" | kind = "abuse.detect"`); a worker
that cannot read `infra/abuse/blocklist.txt` refuses to start and says which line is wrong. Until it runs again,
review egress denials by hand in the gateway logs.

### The source is failing

`AbuseSourceFailing`: two cycles in a row could not read the source. `abuse.source_failed` names the input (`cpu` or
`egress`) and the error. Locally (`docker`) the Docker daemon is down or unreachable; with the hosted source, the
provider's metrics or the log backend is. The rules of the other input still run. Nothing is stopped on what could
not be read, so watch the runners' egress by hand until the source answers.

### Suspending and unsuspending

Commands run from the repository root locally, or as a one-off task of the platform-api image in staging and
production (`bun run admin <args>` from its `WORKDIR apps/platform-api`, with the service's environment and the OPS-02
operator role). Every command needs `--reason "<text>"` (at most 500 characters) and `--operator <your email>`.

```bash
bun run admin abuse list [--org <slug>] [--since 24h|90m|7d|<ISO time>] [--limit <n>]
bun run admin suspend   --org <slug> --reason "<report or ticket>" --operator <your email>
bun run admin suspend   --workspace <id> --reason "<report or ticket>" --operator <your email>
bun run admin suspend   --user <email> --reason "<report or ticket>" --operator <your email>
bun run admin unsuspend --org <slug> | --workspace <id> | --user <email> --reason "<why it is lifted>" --operator <your email>
```

- **Idempotent.** Suspending what is already suspended prints "already suspended", changes nothing, writes no second
  audit event and exits 0; unsuspending what is not suspended prints "not suspended". So a command that timed out can
  simply be run again.
- **Exit codes.** 0 done (or nothing to do), 1 when the target does not exist or the database refused (nothing was
  changed), 2 for a usage mistake.
- **A runner that does not stop.** The stop is retried by the worker (`runner.reconcile`, three attempts, then every
  reconciler pass) until the runner reports stopped; the workspace cannot start meanwhile. A provider that refuses the
  stop logs `runner_provider_error` (method `stop`) and is tried again with backoff
  ([workspaces-and-runners.md](../cloud/workspaces-and-runners.md), "Provider errors"); the suspension itself holds
  whatever the provider does.
- **Unsuspending.** The columns are cleared: the organisation's routes answer again at once, its workspaces start on
  the next start or connection, a person signs in again. Stopped runners are not restarted for them. What is done by the
  clock goes on with its next time; a time that passed by more than half a day before is left out. Lift a suspension
  only with the reason it was imposed resolved, and say so in `--reason`.
- **The owners.** An organisation's owners get one email when it is suspended ("Contact Nexgile support"); the reason is
  not sent. Answer them through support with what you may share.

## When to escalate

- Mining, attacks on other networks or anything that looks like a compromised account: open a security incident
  ([security-incident.md](security-incident.md)) after suspending.
- The hosting provider asked for a reply, or the traffic reached other networks: report what was done (times, the
  suspension, that the runners are stopped) to the provider's abuse desk through the support owner, within the deadline
  the provider gave.
- A request to delete or hand over the data, or from law enforcement: do not act on it here; it goes to the owner of
  OPS-07 (data requests) and OPS-05 (security).
- Many organisations at once (a wave of sign-ups made for abuse): turn off new accounts with the `cloud.signup` kill
  switch ([kill-switches.md](kill-switches.md)) and suspend the organisations one by one.

## Drill log

The suspension drill (OPS-13, gate G10) runs on staging with the `nexgile-synthetic` organisation (OPS-04) and the
OPS-02 operator role: suspend it, watch its synthetic checks fail, and measure the time to stopped runners; unsuspend
it and measure the time to restored access (the synthetic checks passing again). Each drill adds a row.

| Date | Environment | Target | Time to stopped runners | Time to restored access | Operator ticket |
|---|---|---|---|---|---|
| 2026-12-10 | local staging (`NEXGILE_DEV_RUNNERS=provider`, `--web=dist`) | an `E2E` test organisation with two running workspaces, by `bun run admin suspend --org` | 3.7 s | 0.4 s (its routes answer); 6.2 s to a workspace running again on its next open | [#464](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/464) |

The first row ran on local staging, the stand-in for staging until its AWS accounts exist (#580, item A); the drill on
staging with `nexgile-synthetic` and the operator role waits there. Running `suspend` and `unsuspend` a second time
changed nothing, the open workspace page said the organisation was suspended within 4 s, and the owners got the email.
The same steps against PostgreSQL run in `apps/platform-api/test/suspension.integration.ts`, which fails when runners
take 60 s or more to stop.
