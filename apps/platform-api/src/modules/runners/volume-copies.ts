/**
 * Copies of a workspace's volume for its threads (MCH-1): a capability of a `RunnerProvider`, next to `VolumeSnapshots`,
 * which is for backups. A thread's machine starts on a volume made from a copy, so it has the code, the installed packages
 * and the caches of its workspace, and nothing it writes reaches the workspace.
 *
 * | | A copy is | A thread's volume is | The copy is needed |
 * | --- | --- | --- | --- |
 * | Docker (`providers/docker-copies.ts`) | a plain volume with the files | an overlay on it, made at once | as long as the volume |
 * | Fly.io (`providers/fly-machines-host.ts`) | a fork of the volume | a fork of the copy | until the machine has started |
 * | Kubernetes (`providers/kubernetes-host.ts`) | a VolumeSnapshot | a claim whose source is the snapshot | until the machine has started |
 *
 * **Taken while the workspace works.** `begin` does what can be done meanwhile. Then the caller asks the workspace's runner
 * to hold (`machine:hold`: every program that could write stands still, and what was written is on the disk), calls `cut`,
 * and lets go. So the copy is one moment of the disk at which nobody was in the middle of a write call: what Git and a
 * database find after all their processes were killed, and what both are built to open. A host that needs longer than
 * `holdMaxMs` to name that moment gives a copy that is thrown away, never one that is used.
 *
 * Rules every implementation keeps:
 * - A ref is `newCopyRef()`'s and is stored before `begin`, so whatever a crash leaves behind has a row that names it.
 * - `begin` on a ref that has a copy, whole or torn, starts again from nothing.
 * - `deleteCopy` returns once the copy is gone; an unknown one succeeds, one that a volume still needs is refused.
 * - `listCopies` names only copies that this platform made. Several platforms may share a host (Fly.io's app).
 * - A volume is never made without its copy: a missing copy is `copy_missing`, not an empty disk.
 */
export interface CopySource {
  orgId: string
  workspaceId: string
  /** The disk of a build (MCH-3): new workspaces get everything that it installed. Without it: for a thread's machine. */
  isEnvironment?: boolean
  /** Copies with what is in its databases did not go through (more of them changes than the workspace can stand still for, or the host has no room): a thread's machine fills them again. */
  withoutDatabases?: boolean
}

export interface StartedCopy {
  /** Makes the state of this moment the copy's. The workspace's writers are held by the caller. Resolves when they may go on. */
  cut(): Promise<void>
  /** Resolves when volumes can be made from the copy. */
  settled(): Promise<void>
  /** Gives up. What there is of the copy is removed by `deleteCopy`. */
  abandon(): Promise<void>
}

export interface CopyRef {
  copyRef: string
  /** ISO 8601. */
  createdAt: string
}

export interface VolumeCopies {
  /** The longest time `cut` may need the workspace to stand still. */
  readonly holdMaxMs: number
  readonly neededUntil: 'volume_deleted' | 'started'
  /** The host copies what is on its disk, not what the kernel of the machine still keeps in memory: the runner writes that first. */
  readonly copiesBlocks: boolean
  begin(copyRef: string, source: CopySource): Promise<StartedCopy>
  deleteCopy(copyRef: string): Promise<void>
  listCopies(): Promise<CopyRef[]>
}

export type VolumeCopyErrorCode =
  /** The host has no room for the copy. */
  | 'no_space'
  /** The copy that a volume is to be made from is not there. */
  | 'copy_missing'
  /** A volume still needs the copy. */
  | 'in_use'
  /** The workspace has no volume. */
  | 'no_source'
  | 'invalid'
  | 'failed'

export class VolumeCopyError extends Error {
  constructor(
    readonly code: VolumeCopyErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'VolumeCopyError'
  }
}

export const COPY_PREFIX = 'nexgile-copy-'
/** 80 random bits: a Fly volume's name has 30 characters, and holds the scope of the platform beside them. */
const COPY_REF = /^nexgile-copy-[0-9a-f]{20}$/

export const isCopyRef = (ref: string): boolean => COPY_REF.test(ref)

export function newCopyRef(): string {
  return `${COPY_PREFIX}${Buffer.from(crypto.getRandomValues(new Uint8Array(10))).toString('hex')}`
}

export function checkCopyRef(ref: string): void {
  if (!isCopyRef(ref)) throw new VolumeCopyError('invalid', `a copy's ref is ${COPY_PREFIX}<20 hex digits>`)
}
