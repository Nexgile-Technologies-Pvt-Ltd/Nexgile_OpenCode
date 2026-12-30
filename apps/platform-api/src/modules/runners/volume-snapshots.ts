/**
 * Workspace volume snapshots (OPS-11 step 2): a capability next to PLT-07's `RunnerProvider`, which has none. OPS-06's
 * scheduler takes, copies and prunes snapshots through it, and its restore tool restores one.
 *
 * Implementations: `providers/docker-snapshots.ts` (the local Docker daemon; a tar file per snapshot under
 * `infra/.data/snapshots/`) and `providers/hosted.ts` (the production adapter, through the host's volume snapshots).
 * Both pass `volume-snapshots-contract.ts`.
 *
 * Rules every implementation keeps:
 * - A restore always makes a new volume (the target workspace's volume name) and refuses one that exists, so a
 *   restore never overwrites data. To restore a workspace in place, stop it and delete its volume first (OPS-06's
 *   runbook), or restore into a new workspace.
 * - Snapshots carry the tags `nexgile:workspace-id`, `nexgile:org-id` and `nexgile:reason` (OPS-06, OPS-08's cost per
 *   workspace). Tags hold ids only; `snapshotTags` builds them and `checkSnapshotTags` refuses anything else.
 * - `deleteSnapshot` returns only once the snapshot is gone; deleting an unknown snapshot succeeds.
 * - Ids, refs and tags are the only values passed to the host or the Docker CLI.
 */

/** `environment`: the disk of a build that new workspaces start from (MCH-3). It outlives the workspace of the build. */
export type SnapshotReason = 'scheduled' | 'stop' | 'manual' | 'environment'

export const SNAPSHOT_REASONS: readonly SnapshotReason[] = Object.freeze(['scheduled', 'stop', 'manual', 'environment'])

export interface SnapshotRef {
  id: string
  volumeRef: string
  /** ISO 8601. */
  takenAt: string
  region: string
  reason: SnapshotReason
}

export interface RestoreTarget {
  workspaceId: string
  /** GiB of the new volume. Without it as large as the volume that the snapshot is of. Never smaller than what the snapshot needs. */
  sizeGiB?: number
}

export interface VolumeSnapshots {
  snapshotVolume(volumeRef: string, reason: SnapshotReason, tags: Record<string, string>): Promise<SnapshotRef>
  /** Always a new volume, named for `target.workspaceId`; refuses a volume that already exists. */
  restoreVolume(snapshot: SnapshotRef, target: RestoreTarget): Promise<{ volumeRef: string }>
  /** The snapshots of a volume in every region, newest first. */
  listSnapshots(volumeRef: string): Promise<SnapshotRef[]>
  deleteSnapshot(snapshotId: string): Promise<void>
  copySnapshotToRegion(snapshotId: string, region: string): Promise<SnapshotRef>
}

export const SNAPSHOT_TAG_KEYS = Object.freeze(['nexgile:workspace-id', 'nexgile:org-id', 'nexgile:reason'] as const)

/** An id of the platform (a UUID) or an id-like ref: never a value a person typed. */
const ID = /^[0-9a-fA-F][0-9a-fA-F-]{7,63}$/
/** A region name as providers spell them (`eu-west-1`, `europe-west1`, `local`). */
export const REGION = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/

/** The tags of a snapshot of a workspace's volume. */
export function snapshotTags(workspace: { orgId: string; workspaceId: string }, reason: SnapshotReason): Record<string, string> {
  return { 'nexgile:workspace-id': workspace.workspaceId, 'nexgile:org-id': workspace.orgId, 'nexgile:reason': reason }
}

export class SnapshotError extends Error {
  constructor(
    readonly code: 'not_found' | 'exists' | 'invalid' | 'failed',
    message: string,
  ) {
    super(message)
    this.name = 'SnapshotError'
  }
}

/** Refuses tags other than the three keys, values that are not ids, and a reason tag that differs from `reason`. */
export function checkSnapshotTags(tags: Record<string, string>, reason: SnapshotReason): void {
  if (!SNAPSHOT_REASONS.includes(reason)) throw new SnapshotError('invalid', `snapshot reason must be one of ${SNAPSHOT_REASONS.join(', ')}`)
  const keys = Object.keys(tags).sort()
  if (keys.join(',') !== [...SNAPSHOT_TAG_KEYS].sort().join(',')) throw new SnapshotError('invalid', `snapshot tags must be exactly ${SNAPSHOT_TAG_KEYS.join(', ')}`)
  if (!ID.test(tags['nexgile:workspace-id'] ?? '') || !ID.test(tags['nexgile:org-id'] ?? '')) throw new SnapshotError('invalid', 'snapshot tags hold the workspace and organisation ids only')
  if (tags['nexgile:reason'] !== reason) throw new SnapshotError('invalid', 'the nexgile:reason tag must equal the snapshot reason')
}

export function checkRegion(region: string): void {
  if (!REGION.test(region)) throw new SnapshotError('invalid', 'region must be 3 to 32 lower-case letters, digits or hyphens')
}

export function checkWorkspaceId(workspaceId: string): void {
  if (!ID.test(workspaceId)) throw new SnapshotError('invalid', 'the target workspace id must be an id')
}

export function checkRestoreSize(sizeGiB: number | undefined): void {
  if (sizeGiB !== undefined && (!Number.isInteger(sizeGiB) || sizeGiB < 1)) throw new SnapshotError('invalid', 'the size of the new volume is a whole number of GiB from 1')
}

/** Newest first, then by id, so equal times still list in one order. */
export function newestFirst(a: SnapshotRef, b: SnapshotRef): number {
  return a.takenAt === b.takenAt ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.takenAt < b.takenAt ? 1 : -1
}
