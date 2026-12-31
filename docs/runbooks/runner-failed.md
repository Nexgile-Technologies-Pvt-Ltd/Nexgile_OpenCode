---
owner: PLT-07
last_reviewed: 2026-12-03
alerts: []
---
# A workspace stuck in `failed`, and restoring a deleted workspace

Status: Draft (OPS-09, #407), from PLT-07's [workspaces-and-runners.md](../cloud/workspaces-and-runners.md#runbook).
Started by people: a customer whose workspace shows "failed" and will not start, or who deleted a workspace by
mistake. The runner signals (`runner_failures_total{reason}`, `runner_provider_errors_total`) are listed in
[workspaces-and-runners.md](../cloud/workspaces-and-runners.md#jobs-logs-metrics-and-audit-events).

A workspace is `failed` when PLT-07's reconciler gave up starting it: `start_timeout` (the runner did not pass its
readiness checks in `RUNNER_START_TIMEOUT_SECONDS`), `provider_error` (the hosting provider kept refusing) or
`crash_loop` (the runner crashed `RUNNER_MAX_RESTARTS` times in 10 minutes). Its desired state becomes `stopped`, so
nothing wakes it by itself: not a connection, not a schedule. Its volume, files and chats are kept.

## When to use it

- A person's workspace page shows that the workspace failed, and **Start** fails again.
- Several customers report it at once: then check the runner image and the hosting first (step 3 below).
- A person deleted a workspace and wants it back, within `WORKSPACE_VOLUME_RETENTION_DAYS` (default 7) of the delete.

## A workspace stuck in `failed`

1. Ask for the workspace's address (`/o/<slug>/agents/w/<workspace id>`) or its id; the person can also give the
   reference shown with an error.
2. Read why, as the database owner (locally `docker exec nexgile-pg psql -U nexgile -d nexgile`):

   ```sql
   select state, state_reason, restart_count, provider_errors, retry_at, image from workspaces where id = '<id>';
   select at, from_state, to_state, reason from workspace_events where workspace_id = '<id>' order by at desc limit 20;
   ```

3. One workspace or many? `sum by (reason) (increase(runner_failures_total[1h]))` in Grafana Explore. Many
   `start_timeout`s after an image change are the image: roll the runner image setting back
   ([workspaces-and-runners.md](../cloud/workspaces-and-runners.md#the-runner-image)) before anything else.
4. By reason:
   - `start_timeout`: read the runner's own logs (`docker logs nexgile-runner-<instance id>` with Docker; the hosting
     provider's logs for the instance otherwise). A runner that exits at once with code 78 names the setting it
     refused (a bad `TZ`, a missing variable).
   - `provider_error`: `runner_provider_error` names the provider method that failed. Fix the host (the Docker
     daemon, a missing image, the network, a quota at the hosting provider).
   - `crash_loop`: the runner starts and dies. Its logs before each exit say why; a full disk shows as `diskFull` in
     its last heartbeat (RUN-09).
   - `machine_away`, `machine_removed`: the workspace runs on a machine that the organisation connected itself. Nothing of ours is broken: an administrator of
     the organisation looks at the machine under Settings, Your own machines ([own-machines.md](../cloud/own-machines.md)).
5. When the cause is fixed, someone with access to the workspace (or an organisation admin) presses **Start**
   (`POST /api/v1/orgs/:orgId/workspaces/:workspaceId/start`), which resets `restart_count`. Tell the person; do not
   start it for them unless they ask, since a start uses their organisation's running-workspace limit.

A workspace stuck in `stopping` needs nothing: after 5 minutes the reconciler removes the runner
(`runner_stop_forced`) and the workspace becomes `stopped` with its volume.

## Restoring a deleted workspace

The volume, the workspace's secrets and its keys stay until `runner.volume_delete` runs
`WORKSPACE_VOLUME_RETENTION_DAYS` after the delete, and that job does nothing for a workspace that is no longer
`deleted`. Only restore at the request of the organisation's owner or of the workspace's owner, written in the ticket:
someone else's request is not enough, and the requester is verified first (they write from the account's address, or
the owner confirms in the web app).

1. Check that it can still be restored: the job is still due in the future, and the volume exists.

   ```sql
   select org_id, name, state, deleted_at, volume_ref from workspaces where id = '<id>';
   select status, run_at from jobs where kind = 'runner.volume_delete' and payload->>'workspace_id' = '<id>' order by run_at desc limit 1;
   ```

   With Docker, `docker volume inspect <volume_ref>`; with the hosting provider, its volume list. A volume that is gone
   can only come back from a snapshot: deleted workspaces get none after the delete, so the newest one is from before
   it ([backups.md](../cloud/backups.md#workspace-volumes)). Restore it with `bun infra/dr/restore-volume.ts`
   ([backups.md](../cloud/backups.md#restore-tools)) and ask the PLT-07 owner to attach it.
2. Restore the row in one transaction:

   ```sql
   begin;
   update workspaces set state = 'stopped', desired_state = 'stopped', state_reason = 'restored', desired_reason = 'restored',
     deleted_at = null, state_changed_at = now(), provider_ref = null where id = '<id>' and state = 'deleted';
   insert into workspace_events (id, org_id, workspace_id, from_state, to_state, reason, actor_type, actor_id)
     select gen_random_uuid(), org_id, id, 'deleted', 'stopped', 'restored', 'operator', '<your name>' from workspaces where id = '<id>';
   commit;
   ```

3. The workspace is `stopped`, with its access list as it was; its owner starts it. It counts toward the
   organisation's workspace limit again, which the SQL does not check: tell the owner when they are over it.
4. Record the restore in the ticket: the audit log has the `workspace.deleted` row and no restore row.

## When to escalate

- More than a few workspaces fail within an hour for the same reason: page the PLT-07 owner (and the OPS-11 owner for
  the hosting), and post on the status page with [comms-templates.md](comms-templates.md).
- A volume that should exist is gone before its retention time: SEV2, page the PLT-07 owner; data may be lost.
- A restore is asked for by someone who is not the owner, or after the retention time: do not restore; answer with the
  support playbook's template and ask the organisation's owner.
