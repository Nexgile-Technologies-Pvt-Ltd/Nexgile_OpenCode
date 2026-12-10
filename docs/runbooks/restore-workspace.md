---
owner: OPS-06
last_reviewed: 2026-12-10
alerts: []
---
# Restore a workspace volume

Status: Draft (OPS-06, #496). Bringing back one workspace's disk (its config folder, sessions, threads and repository
checkout) from a volume snapshot, when the volume is lost or corrupted. RPO: the last stop snapshot, or 6 h while
running; RTO 30 minutes ([docs/cloud/backups.md](../cloud/backups.md#workspace-volumes)).

## When to use it

- A workspace does not start because its volume is gone or unreadable, and [runner-failed.md](runner-failed.md) found no
  other cause.
- A person reports threads or files gone from one workspace, and it was not their own delete.
- The monthly volume drill (three workspaces), into new workspaces.

Not for a deleted workspace: PLT-07's soft delete restores it within its retention time
([runner-failed.md](runner-failed.md)). Not for a whole region: [region-failover.md](region-failover.md).

## Steps

1. **Stop the workspace** (the web app, or `stop` from platform-api's operator routes), so nothing writes to the old
   volume while you look. Note its id and organisation id.
2. **Find the snapshot.** Snapshots carry `nexgile:workspace-id`; the newest `stop` snapshot is the best (a clean stop),
   then the newest `scheduled` one (crash consistent, like a power cut). Copies in the backup region carry the same
   tags.

   ```sh
   bun infra/dr/restore-volume.ts --env production --list
   ```

3. **Restore it as a new volume.** It refuses a workspace that already has a restored volume:

   ```sh
   bun infra/dr/restore-volume.ts --env production --workspace <workspace id> --snapshot <snapshot id>
   ```

   It prints `dr.restore.done kind=volume seconds=<n>`: the RTO of the volume.
4. **Attach it.** Point the workspace at the new volume (OPS-11's provider: the workspace's `volume_ref`) and start it.
   Check what the person sees: the threads open with the same message count as before the loss, and the workspace's
   stored AI connection still works (its credentials are encrypted with PLT-09's keys and decrypt on the restored
   volume, because the keys live in the database, not on the disk).
5. **Keep the old volume** until the person confirms, then delete it through OPS-11's provider. Never restore a volume
   over the one in use.

**In staging and production** steps 3 and 4 go through OPS-11's hosted `VolumeSnapshots`, which comes with OPS-11 M2;
until then `restore-volume.ts` refuses there with that reason, and the provider's console restores the snapshot (same
tags, same rules). **Locally** (`--env local`) it restores OPS-11's snapshot of the workspace's own Docker volume (the
tar files of `infra/.data/snapshots/`) as that volume, so the lost volume must be gone first (the local provider always
mounts the workspace's own volume name), and Start in the web app brings the workspace back on it: the drill log has
such a run, 69 s from the restore to the threads open. A workspace without such snapshots falls back to folder copies:
`--take <folder in infra/.data/>` takes one, and a restore lands in `infra/.data/dr/restored/<workspace>/`.

## When to escalate

- No snapshot of the workspace exists, or every one fails to restore: page the owner of OPS-06; the volume alerts
  ([backups.md](backups.md)) should have fired, so find why they did not.
- More than a few workspaces lost at once: it is a host or a region, not one volume. Follow
  [region-failover.md](region-failover.md) or OPS-11's host runbook.
