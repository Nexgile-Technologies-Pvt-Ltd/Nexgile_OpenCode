# Abuse and suspension

Status: Draft (OPS-13 M2, #464). This page covers suspending and unsuspending a person, an organisation or a
workspace. OPS-13 M3 adds the abuse detector (`abuse_signals`, `bun run admin abuse list`) and its alerts, which will
name this runbook, with how to review each signal.

Cloud runs commands on Nexgile's machines for anyone who signs up, so on-call must be able to stop abuse (crypto mining,
spam, scanning, attacks on other networks) within minutes. A suspension stops the target and keeps its data:
nothing is deleted (deletion and data export are OPS-07's). Every suspension needs a reason and the operator's email,
and is kept in the audit log (`admin.suspended`, `admin.unsuspended`) and in the target's `suspended_by`.

| Target | Command | What it does at once | What people see |
|---|---|---|---|
| Organisation | `--org <slug>` | Every gateway connection of the organisation closes (4106 `org_suspended`); every workspace that should run is asked to stop (reason `suspended`, the worker stops its runner within 60 s); the owners get an email (`org.suspended`, without the reason) | Every route of the organisation answers 403 `org_suspended`; the web app shows "<name> is suspended" (`web.suspended.title`) on each of its pages; nothing of it starts or wakes. Members keep their accounts and their other organisations |
| Workspace | `--workspace <id>` | The workspace is asked to stop (reason `suspended`); its connections close when its runner stops (4102) | Starting it answers 403 `workspace_suspended`; opening it closes 4102 `workspace_suspended`. The organisation's other workspaces are untouched |
| Person | `--user <email>` | Every open session of the person ends (`user_suspended`), and with it their gateway connections (4106 `session_revoked`) | The next sign-in ends at `/sign-in?error=account_suspended` (no session, no cookie). Their organisations and workspaces keep running for the other members |

## What it means

Suspend when one of these says a customer is abusing the service, and stopping it cannot wait for a conversation:

- the hosting provider's abuse desk reports traffic from Nexgile's addresses (mining pools, port scans, spam, attacks);
- a customer or a third party reports abuse with enough detail to find the workspace or organisation;
- an OPS-13 abuse signal (from M3: mining is suspended by the detector itself; scanning waits for an operator's review);
- a security incident needs an account or an organisation frozen while it is investigated
  ([security-incident.md](security-incident.md)).

Choose the smallest target that stops the abuse: one workspace when only it misbehaves, the organisation when several of
its workspaces do or when it was made to abuse, the person when their account is the problem (a stolen or a throwaway
account) and their organisations are not.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- The command's line: Loki `{service_name="nexgile-platform-api"} | event = "admin.suspended"` or
  `| event = "admin.unsuspended"` (target kind and id, organisation, reason, runners stopped, sessions ended; never the
  operator's email, which is in the audit event).
- The stops: `| event = "workspace_state_changed" | workspace_id = "<id>"` (each runner going to `stopping`, then
  `stopped`), and `| event = "runner_reconcile_failed"` for a stop that keeps failing.
- The closed connections: `| event = "gateway_connection_closed" | reason = "org_suspended"`.
- Who suspended what and why: the audit log. An organisation's or a workspace's events are in that organisation's own
  log (its owners and admins see them too); a person's have no organisation.

## First 5 minutes

1. Identify the target from the report: the workspace id, the organisation's slug or the person's email address. Find
   the organisation of a workspace in the audit log or the report; never guess between two accounts.
2. Keep the evidence before acting: the time, the workspace and organisation ids, the destination hosts and ports or
   the signal, and the report's reference. Put ids in the ticket, never customer content, tokens or email addresses
   (the [README](README.md) rules).
3. Suspend (below) with a reason that names the report or ticket, so the audit event explains itself a year later.
4. Check that it took: the command prints how many runners it asked to stop; each of those workspaces reaches
   `stopped` within 60 s (`workspace_state_changed`). If one does not, see Mitigations.

## Mitigations

Commands run from the repository root locally, or as a one-off task of the platform-api image in staging and
production (`bun run admin <args>` from its `WORKDIR apps/platform-api`, with the service's environment and the OPS-02
operator role). Every command needs `--reason "<text>"` (at most 500 characters) and `--operator <your email>`.

```bash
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
  the next start or connection, a person signs in again. Stopped runners are not restarted for them. Lift a suspension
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

No drill has run yet: staging and its operator role come with OPS-02. The same steps against PostgreSQL run in
`apps/platform-api/test/suspension.integration.ts`, which fails when runners take 60 s or more to stop.
