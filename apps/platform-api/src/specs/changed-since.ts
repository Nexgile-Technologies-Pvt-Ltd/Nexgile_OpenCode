/**
 * Two people have the same thing open in a form that sends it whole (`OpenedAt` in the schemas): the second one to save is told
 * that somebody else was faster, instead of writing over what they do not know of.
 */
import { ApiError } from '../http/errors.ts'

/** The same for somebody's role, which is one word: `was` is the one that the page showed. */
export function refuseOtherRole(was: string | null | undefined, now: string | null): void {
  if (was === undefined || was === now) return
  throw new ApiError('version_conflict', 'Somebody else changed what this person may do since the page was read; nothing was changed.', { details: { role: now } })
}

/** `now`: when it was changed last; without it there is nothing (yet, or any more). */
export function refuseChangedSince(opened: string | null | undefined, now: Date | string | null | undefined): void {
  if (opened === undefined) return
  const at = now === null || now === undefined ? null : new Date(now)
  if ((opened === null ? null : Date.parse(opened)) === (at === null ? null : at.getTime())) return
  throw new ApiError('version_conflict', 'Somebody else changed this since it was opened; nothing was changed.', { details: { updatedAt: at === null ? null : at.toISOString() } })
}
