/**
 * With what the disk of a new workspace begins (MCH-3): empty, as ever, or as the copy of the disk of a build of its environment
 * (docs/cloud/environments.md). The choice is made once, in the step before the volume is made, and stored in `workspaces.environment_build_id`: the
 * volume, and what the runner is told about it, then follow from the row, also when this process ends in between.
 *
 * A workspace always starts. When the copy is not there any more, or the host makes no volume of it, the disk begins empty and the repositories are
 * cloned, as without an environment.
 */
import type { OrgTx } from '@nexgile/db'
import { RESOURCE_CLASSES, type RunnerVolumeSpec, volumeSpec } from './provider.ts'
import { takeFolders } from './repository-folders.ts'
import type { WorkspaceRow } from './store.ts'

export interface DiskStart {
  buildId: string
  copyRef: string
  /** The workspace that built it: whose volume the copy says it is, until the new workspace takes it over. */
  builderId: string
  /** The size of the disk that was copied: no host makes a smaller volume of it. */
  sizeGiB: number
}

/** The build whose disk a new workspace begins with, or null: an empty one. It is held until the end of the transaction. */
export type ChooseDisk = (tx: OrgTx, ws: WorkspaceRow) => Promise<string | null>

/** Volumes that the host did not make of a copy before the workspace begins with an empty disk. */
export const DISK_START_TRIES = 3

export async function diskStartOf(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'kind'>): Promise<DiskStart | null> {
  if (ws.kind !== 'interactive') return null
  const [row] = await tx.named('runners.disk_start')<{ buildId: string; copyRef: string; builderId: string; resourceClass: keyof typeof RESOURCE_CLASSES }>`
    select b.id as "buildId", b.copy_ref as "copyRef", b.disk_of as "builderId", b.resource_class as "resourceClass"
    from workspaces w join environment_builds b on b.org_id = w.org_id and b.id = w.environment_build_id
    where w.org_id = ${tx.orgId} and w.id = ${ws.id} and b.copy_ref is not null and b.disk_of is not null`
  return row ? { buildId: row.buildId, copyRef: row.copyRef, builderId: row.builderId, sizeGiB: RESOURCE_CLASSES[row.resourceClass].diskGiB } : null
}

/** Null: an empty disk. */
export async function setDiskStart(tx: OrgTx, workspaceId: string, buildId: string | null): Promise<void> {
  await tx.named('runners.disk_start_set')`update workspaces set environment_build_id = ${buildId} where org_id = ${tx.orgId} and id = ${workspaceId}`
  await takeFolders(tx, workspaceId, buildId)
}

/** The volume of a runner: made from the copy as long as the workspace has none. */
export function volumeOf(ws: Pick<WorkspaceRow, 'resourceClass' | 'volumeRef'>, start: DiskStart | null): RunnerVolumeSpec {
  const volume = volumeSpec(ws.resourceClass)
  if (!start) return volume
  return { ...volume, sizeGiB: Math.max(volume.sizeGiB, start.sizeGiB), ...(ws.volumeRef ? {} : { from: { copyRef: start.copyRef } }) }
}
