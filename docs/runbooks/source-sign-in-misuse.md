---
owner: WEB-16
last_reviewed: 2026-12-01
alerts: [SourceSignInMisuse]
---
# Source sign-in links misused

Status: Draft (WEB-16, #442). Alert: `SourceSignInMisuse` (ticket), in `infra/observability/alerts/sources.yaml`. How
source sign-ins work: [sources.md](../cloud/sources.md).

When a person signs in to a source (Slack, Google, an MCP server) from a cloud workspace, the provider sends their browser
back to `/api/v1/oauth/source-callback` with a one-time code. That link works once, for 10 minutes, and only for the person
who started the sign-in: anyone else who opens it gets "This sign-in was started by someone else" and the code is never
used.

## What it means

More than 10 sign-in links in the last hour were opened by someone other than the person who started them
(`source_sign_ins_total{result="wrong_account"}`), or reached a runner for a flow or workspace that does not match
(`runner_source_oauth_total{step="complete",result="state_mismatch"}`). Nobody's source was connected by those links:
the check runs before the code reaches the runner, so the cost is people seeing an error page.

The likely causes, most likely first:

- someone is sending people a provider sign-in link they started themselves, hoping a victim approves it and connects
  the victim's account to the sender's workspace (phishing);
- people share a sign-in link in a chat or ticket by mistake ("open this to connect Slack"), which fails for everyone
  but its starter;
- after a deploy, platform-api checks the wrong person (a bug), which shows as `wrong_account` for everyone.

It does not mean a code or a token leaked: neither is ever logged, stored or put in a metric.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Callbacks by result: `sum by (result) (increase(source_sign_ins_total{job="nexgile-platform-api"}[1h]))`. A rise of
  `wrong_account` alone points at links handed around; `wrong_account` close to all of `ok` points at a bug.
- The runners' side: `sum by (result) (increase(runner_source_oauth_total{job="nexgile-runner",step="complete"}[1h]))`.
- Who and where: Loki `{service_name="nexgile-platform-api"} | json | event = "source_sign_in_callback" | result = "wrong_account"`
  (each line has `org_id`, `workspace_id` and `flow_id` of the sign-in and `user_id` of the person who opened it, never
  the code or the state); the runners' `{service_name="nexgile-runner"} | json | event = "source.signin" | result = "state_mismatch"`.
- The organisation's audit log: `authz.denied` with `details.reason = not_sign_in_starter` (a member who opened another
  member's link; an outsider's row is in the platform's log, with the organisation as its target), and
  `source.signed_in` rows of the same workspace ([audit-log.md](../cloud/audit-log.md#searching)).

## First 5 minutes

1. Look at the `ok` rate next to `wrong_account`. If almost every callback is `wrong_account` since a deploy, it is a
   bug: go to Mitigations, "A bug".
2. Group the `source_sign_in_callback` lines by `workspace_id` and `org_id` of the sign-in. One or a few workspaces whose
   links many different `user_id`s open: one person is handing out links. Many workspaces, each with one or two: people
   share links by mistake.
3. For the workspace in question, find who started the sign-ins: the runner's `source.signin` lines with `step: start`
   and the same flow id (`flowId`; their `sub` is the person), or that workspace's owner and editors (only they can
   start one).

## Mitigations

- **Links handed out from one workspace (phishing):** treat it as a security incident and follow
  [security-incident.md](security-incident.md). Stop the workspace (its runner's flows are in memory, so every pending
  link of it ends) and, when the organisation itself is the attacker, suspend it as [abuse.md](abuse.md) says. Tell the
  people who opened the links that nothing was connected.
- **People sharing links by mistake:** nothing to stop; the links fail safely. If one organisation keeps doing it, tell
  its admins that each person signs in from their own browser and that a source's sign-in is shared by the whole
  workspace anyway ([sources.md](../cloud/sources.md)).
- **A bug:** deploy the previous platform-api release again ([deploy.md](../cloud/deploy.md); the rollback workflow comes
  with its M3); sign-ins are refused, not wrongly accepted, so there is no data to repair.

## When to escalate

- At once to the security owner (SEV2 at least) when the links come from one workspace or organisation, or when any
  `source.signed_in` row with `result: ok` appears for a person who did not start the sign-in (that would mean the check
  failed, not just fired).
- To the owner of WEB-16 when the cause looks like a bug or the alert keeps firing with no pattern you can find.
