/**
 * Two people have the same thing open in a form that sends it whole (`OpenedAt` in the schemas): the second one to save is told
 * that somebody else was faster, instead of writing over what they do not know of.
 */
import { ApiError } from '../http/errors.ts'

/** `now`: when it was changed last; without it there is nothing (yet, or any more). */
export function refuseChangedSince(opened: string | null | undefined, now: Date | string | null | undefined): void {
  if (opened === undefined) return
  const at = now === null || now === undefined ? null : new Date(now)
  if ((opened === null ? null : Date.parse(opened)) === (at === null ? null : at.getTime())) return
  throw new ApiError('version_conflict', 'Somebody else changed this since it was opened; nothing was changed.', { details: { updatedAt: at === null ? null : at.toISOString() } })
}
