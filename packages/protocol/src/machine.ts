/**
 * The machine of a workspace, for platform-api only (MCH-1). While the volume of a workspace is copied for a thread, its
 * programs stand still for a moment:
 *
 * - `machine:hold` (`MachineHoldRequest`) → `MachineHoldAnswer`, once every program that could write is stopped.
 * - `machine:release` (`{ id }`) → `MachineReleaseAnswer`.
 *
 * And `machine:load` (`MachineLoadRequest`) → `MachineLoad`: how much of the machine is in use.
 *
 * Between a workspace and the machines of its threads (MCH-2), which reach each other through platform-api alone:
 *
 * - `machine:thread` (`MachineThreadCall`) on the thread's machine: what its workspace asks of it.
 * - `machine:home` (`MachineHomeCall`) on the workspace: what the machine of one of its threads tells it.
 *
 * Refused with a reason: `held` (another hold runs), `too_slow` (the disk needed longer than `maxMs`), `busy`, `sync_failed`.
 */
export interface MachineHoldRequest {
  /** The caller's name for this hold. The same id again answers for the same hold. */
  id: string
  /** The workspace goes on by itself after this time, also when nobody lets it go. */
  maxMs: number
  /** Bring what was written to the disk first, for a host that copies blocks. */
  sync: boolean
}

export interface MachineHoldAnswer {
  /** How many processes stand still. */
  stopped: number
}

export interface MachineReleaseAnswer {
  /** How long the workspace stood still. */
  heldMs: number
  /** It went on by itself before the release: what was copied after that is not of one moment. */
  isExpired: boolean
}

/** `machine:load`: what the machine of a thread uses now, for the card of the thread. */
export interface MachineLoadRequest {
  /** The size of the disk that the workspace was given. */
  diskMaxBytes: number
}

export interface MachineLoad {
  /** Processors in use, 1.5 for one and a half; null where it cannot be measured. */
  cpus: number | null
  /** Without what the system only keeps in memory to read it faster the next time. */
  memoryBytes: number | null
  diskBytes: number | null
}

/** What a workspace asks of the machine of one of its threads. */
export interface MachineThreadCall {
  /** The person for whom it is done, with the role that they have in the workspace now, as platform-api read it. Null: nobody, the thread itself. */
  as: { userId: string; name: string | null; role: 'owner' | 'editor' | 'viewer'; /** Only of somebody who does not have all that the role allows (`cloud-rights.ts`). */ rights?: readonly string[] } | null
  message: unknown
}

/** What the machine of a thread tells its workspace. platform-api says which one it is. */
export interface MachineHomeCall {
  machineId: string
  threadId: string
  message: unknown
}
