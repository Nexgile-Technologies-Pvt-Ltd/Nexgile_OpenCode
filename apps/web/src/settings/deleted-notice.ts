/**
 * After the owner deletes the organisation (WEB-07 step 2), `/welcome` says so: the organisation's name and, once
 * OPS-07 answers `hardDeleteAfter`, until when its owners can restore it (in the person's time zone). Both travel in
 * the address of `/welcome`, which removes them once shown, so a reload or Back does not show it again.
 */
/** The query `/welcome` reads after a delete. */
export const DELETED_PARAM = 'orgDeleted'
export const RESTORE_UNTIL_PARAM = 'restoreUntil'

/** Where the owner goes after deleting: `/welcome` with the name and, when the answer has it, `hardDeleteAfter`. */
export function deletedWelcomePath(name: string, answer: object): string {
  const query = new URLSearchParams({ [DELETED_PARAM]: name })
  const until = (answer as { hardDeleteAfter?: unknown }).hardDeleteAfter
  if (typeof until === 'string' && Number.isFinite(Date.parse(until))) query.set(RESTORE_UNTIL_PARAM, until)
  return `/welcome?${query.toString()}`
}

export interface DeletedNotice {
  name: string
  /** When the organisation stops being restorable (OPS-07), or null. */
  restoreUntil: Date | null
}

/** The notice `/welcome` shows from its query, or null. */
export function deletedNoticeOf(search: string): DeletedNotice | null {
  const query = new URLSearchParams(search)
  const name = query.get(DELETED_PARAM)
  if (!name) return null
  const until = query.get(RESTORE_UNTIL_PARAM)
  const at = until ? Date.parse(until) : NaN
  return { name: name.slice(0, 80), restoreUntil: Number.isFinite(at) ? new Date(at) : null }
}
