---
owner: RUN-04
last_reviewed: 2026-12-10
alerts: [RunnerVolumeOfAnotherWorkspace]
---
# A runner was given another workspace's volume

Status: Draft (OPS-04 M2, #463, for RUN-04). Alert: `RunnerVolumeOfAnotherWorkspace` (page), in
`infra/observability/alerts/runners.yaml`. How the volume is claimed is the header of
`apps/cloud-runner/src/volume.ts`; restores are [docs/cloud/backups.md](../cloud/backups.md#workspace-volumes).

## What it means

A runner started with a `/data` volume whose identity file (`.nexgile-volume.json`) names another workspace
(`runner_volume_claim_total{result="other_workspace"}`). The runner refused it before writing anything and exited 78,
so no data crossed: the person's workspace does not start (it ends `failed`, `crash_loop` or `start_timeout`), and the
other workspace's files were not shown to anyone.

It pages because it should never happen: every volume is named after its workspace (`volumeName(workspaceId)` in the
Docker provider, the same rule in the hosted one). A mix-up means the platform's bookkeeping or a restore pointed at
the wrong volume, and the next mistake might not be caught by the runner.

Related results that do not page: `no_identity` (a volume with data and no identity file), `unreadable_identity`,
`in_use` and `lease_*` (two runners on one volume; RUN-04's lease).

## Dashboard

The runners dashboard. In Explore:

- `sum by (nexgile_workspace_id, result) (increase(runner_volume_claim_total{job="nexgile-runner"}[1h]))`.
- Logs: `{service_name="nexgile-runner"} | json | event="volume.claim"` with `result="other_workspace"`: it names
  both workspace ids (`workspaceId`, the runner's; `volumeWorkspaceId`, the volume's).
- platform-api's lines for both workspaces: `{service_name="nexgile-platform-api"} | json | workspace_id="<id>"`
  (`workspace_state_changed`, `runner_provider_error`), and any restore or snapshot job of the last day.

## First 5 minutes

1. Note both ids. Do the two workspaces belong to the same organisation? A volume of another organisation's
   workspace is the serious case.
2. Was a volume restored, cloned or moved in the last day (OPS-06's `infra/dr/restore-volume.ts`, the snapshot
   scheduler, an operator by hand)? A restore with the wrong target is the likeliest cause.
3. Is the other workspace running now, on its own volume? If it cannot start either, the two volumes may have been
   swapped.
4. Only one workspace, or several since a deploy of the provider code (platform-api) or a change in the hosting
   (OPS-02)?

## Mitigations

- **Stop both workspaces** from starting again while you look: `bun run admin suspend --workspace <id> --reason
  "<incident>" --operator <you>` for each (OPS-13); their data is kept.
- **A restore to the wrong target**: restore each workspace's own volume from its snapshot
  ([docs/cloud/backups.md](../cloud/backups.md#workspace-volumes)), check each identity file names its own workspace,
  then unsuspend.
- **A provider or bookkeeping bug**: stop new creates and wakes (`cloud.workspace.create`, `cloud.runner.wake`,
  [kill-switches.md](kill-switches.md)) until the cause is known if more than one workspace is affected.
- Never edit an identity file to make a runner accept a volume.

## When to escalate

- Two organisations involved: follow [security-incident.md](security-incident.md), SEV2 at least, even though the
  runner refused: the owner of OPS-05 decides whether anything was exposed.
- More than one workspace affected: SEV1, page the second person and call the owners of RUN-04 and PLT-07.
- One workspace after an operator's restore: the owner of OPS-06, to fix the procedure.
