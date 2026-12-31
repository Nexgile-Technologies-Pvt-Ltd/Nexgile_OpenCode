/**
 * The machine of a workspace, for platform-api only (MCH-1). While the volume of a workspace is copied for a thread, its
 * programs stand still for a moment:
 *
 * - `machine:hold` (`MachineHoldRequest`) → `MachineHoldAnswer`, once every program that could write is stopped.
 * - `machine:release` (`{ id }`) → `MachineReleaseAnswer`.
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
