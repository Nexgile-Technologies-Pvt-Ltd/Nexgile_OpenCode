/**
 * A guest's pages as data (SGN-2): the words for where an approval stands, the order of the list, how a guest's
 * approval reads, and the sentences of the refusals a guest can meet. No React here.
 */
import { isSpecPhase, type GuestApprovalState, type GuestDocument, type GuestDocumentDetail, type GuestGrantRole, type GuestRole } from '@nexgile/platform-client'
import { dateTimeFormat } from '../format'
import { shortName } from '../shell/display'
import { codeOf, detailString, reasonOf } from '../shell/errors'
import { approvalProblem, type ApprovalProblem } from '../specs/approvals/model'
import { sharedFileName } from '../specs/shares/model'

export type GuestSigningView = NonNullable<GuestDocumentDetail['signing']>

export const GUEST_ROLE_KEYS: Readonly<Record<GuestGrantRole, string>> = {
  approver: 'specs.guests.role.approver',
  commenter: 'specs.guests.role.commenter',
  viewer: 'specs.guests.role.viewer',
  editor: 'specs.guests.role.editor',
}

/** A document in a question about it, as the guest's list names it. A contract is known by its file. */
export function nameOfDocument(doc: Pick<GuestDocument, 'kind' | 'name' | 'title' | 'specTitle'>): string {
  if (doc.kind === 'contract') return sharedFileName(doc)
  return shortName(doc.specTitle ? `${doc.specTitle}: ${doc.title}` : doc.title, 80)
}

/** What a guest may do, in words of their own (the list and the document's page). */
export const GUEST_MAY_KEYS: Readonly<Record<GuestGrantRole, string>> = {
  approver: 'web.guest.may.approver',
  commenter: 'web.guest.may.commenter',
  viewer: 'web.guest.may.viewer',
  editor: 'web.guest.may.editor',
}

/** What the guest may do with this document: only the text of a phase is approved, so an Approver of another page reads it and comments on it. */
export const mayDo = (doc: Pick<GuestDocument, 'role' | 'kind'>): GuestRole => (doc.role === 'approver' && !isSpecPhase(doc.kind) ? 'commenter' : doc.role)

/** What the invitation's page is headed: one document or several, a part of a project (SGN-7), or a whole one (SGN-10); none is known before it was looked up. */
export function guestInviteTitleKey(invitation: { wholeProject?: true | undefined; withArea?: true | undefined; titles?: readonly string[] } | null): string {
  if (!invitation) return 'web.guest.invite.titleAny'
  if (invitation.wholeProject) return 'specs.guests.projectInviteTitle'
  if (invitation.withArea) return 'specs.guests.partInviteTitle'
  return (invitation.titles?.length ?? 0) > 1 ? 'web.guest.invite.titleDocuments' : 'web.guest.invite.title'
}

/** Where the approval of a document stands, in the list. */
export const LIST_STATE_KEYS: Readonly<Record<GuestApprovalState, string>> = {
  turn: 'web.guest.list.turn',
  changed: 'web.guest.list.changed',
  waiting: 'web.guest.list.waiting',
  given: 'web.guest.list.given',
  approved: 'web.guest.list.approved',
  later: 'web.guest.list.later',
}

/** Whether the document waits for the guest: their approval, a first one or one of the changed text. */
export function waitsForMe(state: GuestApprovalState | null): boolean {
  return state === 'turn' || state === 'changed'
}

/** The list in three, each in the server's order: what waits for the guest, what is only there to be read because its system was switched off (RPL-9), and the rest. */
export function splitDocuments(items: readonly GuestDocument[]): { waiting: GuestDocument[]; others: GuestDocument[]; resting: GuestDocument[] } {
  const live = items.filter(d => d.switchedOffOn === undefined)
  return { waiting: live.filter(d => waitsForMe(d.approval)), others: live.filter(d => !waitsForMe(d.approval)), resting: items.filter(d => d.switchedOffOn !== undefined) }
}

/** A last day (`2027-03-23`, a day of UTC) in the person's language; never the day before in a zone west of it. */
export function lastDay(day: string, locale: string): string {
  const at = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(at) ? dateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(at)) : day
}

/** Why the policy lets nobody approve yet: open comments (the guest's to see, or the members' own), pending suggestions, open points (REG-1.3), sources that changed (TRC-2), what the design touches (IMP-1); null when nothing is in the way. */
export function blockedKey(blockedBy: GuestSigningView['blockedBy']): string | null {
  if (blockedBy.comments > 0) return 'web.guest.signing.blockedByComments'
  if (blockedBy.suggestions > 0) return 'web.guest.signing.blockedBySuggestions'
  if (blockedBy.openPoints > 0) return 'web.guest.signing.blockedByPoints'
  if (blockedBy.sources) return 'web.guest.signing.blockedBySources'
  if (blockedBy.membersOnly) return 'web.guest.signing.blockedByMembers'
  return blockedBy.impact ? 'web.guest.signing.blockedByImpact' : null
}

export interface GuestProblem extends ApprovalProblem {
  /** The guest has no name yet: an approval shows one. */
  nameMissing?: true
}

/** The sentence of a failed approval of a guest's: what a member's says, and the ones only a guest meets. */
export function guestApprovalProblem(error: unknown): GuestProblem {
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'name_missing') return { key: 'web.guest.signing.nameMissing', nameMissing: true }
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'not_written') return { key: 'web.guest.signing.later' }
  const problem = approvalProblem(error)
  // a guest writes no reasons: somebody of the organisation has to, and approves first
  if (problem.key === 'specs.contracts.approval.reasonsMissing') return { key: 'web.guest.signing.reasonsMissing', contract: true }
  // IMP-1: nor can they look at what the spec touches
  if (codeOf(error) === 'impact_not_looked_at') return { key: 'web.guest.signing.blockedByImpact' }
  return problem
}

export type GuestInviteProblem =
  | { kind: 'noLongerValid' }
  | { kind: 'wrongEmail' }
  | { kind: 'emailUnverified' }
  /** The person is a member of the organisation: they need no invitation. */
  | { kind: 'member'; orgId?: string }
  /** The organisation has no guests now, or none from this mail domain. */
  | { kind: 'notAllowed' }

/** The refusals of an invitation that only a guest's has; null for one every invitation has (`invite.ts`). */
export function guestInviteRefusal(error: unknown): GuestInviteProblem | null {
  const code = codeOf(error)
  if (code === 'guest_not_allowed') return { kind: 'notAllowed' }
  if (code === 'conflict' && reasonOf(error) === 'already_member') {
    const orgId = detailString(error, 'orgId')
    return orgId ? { kind: 'member', orgId } : { kind: 'member' }
  }
  return null
}
