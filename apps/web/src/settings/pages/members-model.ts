/**
 * The Members page's rules (WEB-07 step 3), apart from the page so they are unit-tested (`members-page.test.ts`):
 *
 * - Which controls a row shows for the person looking at it. The server decides (PLT-04: `member.role.update` and
 *   `member.remove` for owners and admins, admins never to or from owner, the last owner stays); the page mirrors it,
 *   so an admin sees no Owner option and no controls on an owner's row, and a person's own row offers Leave.
 * - The Invite form: the email checked with PLT-13's `Email` before anything is sent, one request at a time (a double click sends one), and a 429's wait keeping Invite disabled.
 * - The words of every refusal by its code (`settingsProblem`), with the field it belongs under.
 */
import { AUDITOR_ACTIONS, Email, isOwner, mayChangeMember, mayGiveRole, memberAllows, MEMBERSHIP_DAYS_MAX, ORG_ROLES, roleAllows, STUDIO_APPROVER_ACTIONS, type InvitableRole, type InvitationStartRef, type InvitationSummary, type Member, type MemberStanding, type OrgRole, type PlatformClient } from '@nexgile/platform-client'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { isHandledBySession } from '../../shell/errors'
import { handoverProblem } from '../../specs/handover/model'
import { folded } from '../../shell/find-words'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

/** How often an open Members page reads its tables again (and on focus), so a new member shows without a reload. */
export const MEMBERS_REFRESH_MS = 20_000

export interface MemberRowControls {
  /** The roles the role select offers (the row's own role included); empty: no select. */
  roleOptions: readonly OrgRole[]
  /** Remove (someone else's row). */
  canRemove: boolean
  /** Leave (the person's own row). */
  canLeave: boolean
  self: boolean
}

const NONE: MemberRowControls = { roleOptions: [], canRemove: false, canLeave: false, self: false }

/** The controls of one member's row, for `who` with the id `viewerId`. The server decides by the same functions. */
export function memberRowControls(who: MemberStanding, viewerId: string, member: Pick<Member, 'userId' | 'role'>): MemberRowControls {
  const self = member.userId === viewerId
  // Admins never change an owner or make one (PLT-04's owner_protected), and nobody gives a role that opens more than they may do (CTL-3)
  const protectedRow = !mayChangeMember(who, member.role)
  const roleOptions = memberAllows(who, 'member.role.update') && !protectedRow ? ORG_ROLES.filter(role => role === member.role || mayGiveRole(who, role, member.role)) : []
  if (self) return { ...NONE, self, roleOptions, canLeave: memberAllows(who, 'member.leave') }
  if (protectedRow) return NONE
  return { roleOptions, canRemove: memberAllows(who, 'member.remove'), canLeave: false, self }
}

/** CTL-3: whether the viewer sees what somebody may do and through what: everybody of themselves, of others who gives roles. */
export const maySeeRightsOf = (who: MemberStanding, viewerId: string, member: Pick<Member, 'userId'>): boolean => member.userId === viewerId || memberAllows(who, 'role.manage') || memberAllows(who, 'member.role.update')

/** Whether the viewer may invite, and so see the Invite button and the pending invitations. */
export function canInvite(who: MemberStanding): boolean {
  return memberAllows(who, 'member.invite')
}

/** SGN-9: whether the viewer passes on what somebody looks after: who may remove people, and for an owner only an owner. */
export function mayPassOnThings(who: MemberStanding, member?: Pick<Member, 'role'>): boolean {
  return memberAllows(who, 'member.remove') && (!member || mayChangeMember(who, member.role))
}

export type EmailFault = 'required' | 'invalid'

/** PLT-13's `Email` check, so `not-an-email` never reaches the server. */
export function checkInviteEmail(email: string): EmailFault | undefined {
  const trimmed = email.trim()
  if (trimmed.length === 0) return 'required'
  return Email.safeParse(trimmed).success ? undefined : 'invalid'
}

/** A refusal to show, and the field it belongs under: the address, or what the person sees first. */
export interface MembersProblem extends SettingsProblem {
  field?: 'email' | 'start'
}

/** The words for a refused Invite, Resend, role change, Remove or Leave. */
export function membersProblem(error: unknown): MembersProblem {
  const problem: MembersProblem = settingsProblem(error)
  if (problem.key === 'web.settings.members.alreadyMember') return { ...problem, field: 'email' }
  if (problem.key === 'web.settings.invalid' && problem.fields?.includes('email')) return { key: 'web.settings.members.emailInvalid', field: 'email' }
  if (problem.key === 'web.settings.invalid' && problem.fields?.some(field => field.startsWith('start'))) return { key: 'web.settings.invite.startGone', field: 'start' }
  return problem
}

/** The first and the last day a membership may end on (UTC, as the server counts them). */
export function membershipDays(now: number): { min: string; max: string } {
  const day = (at: number) => new Date(at).toISOString().slice(0, 10)
  return { min: day(now), max: day(now + MEMBERSHIP_DAYS_MAX * 86_400_000) }
}

/** What is wrong with a last day; null for one the server takes. */
export function lastDayFault(value: string, now: number): 'required' | 'over' | 'tooLate' | null {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN
  // a day the month does not have reads as one of the next month
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== value) return 'required'
  const { min, max } = membershipDays(now)
  return value < min ? 'over' : value > max ? 'tooLate' : null
}

/** SGN-10: whether the viewer sets a last day for this member: never an owner's, and whoever may change roles. */
export function mayEndMembership(who: MemberStanding, member: Pick<Member, 'role'>): boolean {
  return !isOwner(member.role) && memberAllows(who, 'member.role.update') && mayChangeMember(who, member.role)
}

/** What owners and admins let a member do on top of the role (docs/cloud/organisations-and-roles.md, "Extra rights"). */
export const EXTRA_RIGHTS = ['studioApprover', 'auditor'] as const
export type ExtraRight = (typeof EXTRA_RIGHTS)[number]
const RIGHT_ACTIONS: Record<ExtraRight, readonly string[]> = { studioApprover: STUDIO_APPROVER_ACTIONS, auditor: AUDITOR_ACTIONS }

/** The rights that say something about this member: those the role does not give already, and Studio's only while Studio is on. */
export function extraRightsFor(member: Pick<Member, 'role'>, studioOn: boolean): ExtraRight[] {
  return EXTRA_RIGHTS.filter(right => (right !== 'studioApprover' || studioOn) && !RIGHT_ACTIONS[right].every(action => roleAllows(member.role, action)))
}

/** Whether the viewer gives and takes them: whoever may change roles. */
export const mayGiveRights = (who: MemberStanding): boolean => memberAllows(who, 'member.role.update')

/** The body of the change, with only what is another than before; null: nothing is. */
export function changedRights(member: Pick<Member, ExtraRight>, has: Readonly<Record<ExtraRight, boolean>>): Partial<Record<ExtraRight, boolean>> | null {
  const changed = EXTRA_RIGHTS.filter(right => (member[right] === true) !== has[right])
  return changed.length === 0 ? null : Object.fromEntries(changed.map(right => [right, has[right]]))
}

/** The words for a refused Remove that passes things on with it: the only field a person fills in is the new person. */
export function removeProblem(error: unknown): MembersProblem {
  const problem = membersProblem(error)
  return problem.key === 'web.settings.invalid' ? handoverProblem(error) : problem
}

/** What a search holds at most (the server takes no more), and how long typing must stop before it is asked for. */
export const MEMBERS_SEARCH_MAX = 200
export const MEMBERS_SEARCH_WAIT_MS = 250

/** The members of `items` that a search and a role filter show, by the server's rule: a part of the name or email, without case or accents. */
export function matchingMembers(items: readonly Member[], search: string, role: OrgRole | ''): Member[] {
  const needle = folded(search.trim())
  return items.filter(m => (!role || m.role === role) && (!needle || [m.displayName, m.email].some(text => folded(text ?? '').includes(needle))))
}

/** "Invited by": the inviter's name from the members list, else their email, else "a former member". */
export function inviterName(invitedBy: string, members: readonly Pick<Member, 'userId' | 'displayName' | 'email'>[]): string | null {
  const member = members.find(m => m.userId === invitedBy)
  if (!member) return null
  return member.displayName || member.email || null
}

/** The invitations the pending table shows: open first by when they expire, expired ones last. */
export function sortInvitations(items: readonly InvitationSummary[]): InvitationSummary[] {
  return [...items].sort((a, b) => Number(a.expired) - Number(b.expired) || a.expiresAt.localeCompare(b.expiresAt, shownLocale()))
}

export type InviteOutcome =
  | { kind: 'invalid'; fault: EmailFault }
  | { kind: 'busy' }
  | { kind: 'invited'; invitation: InvitationSummary; acceptUrl: string; emailed: boolean }
  | { kind: 'failed'; problem: MembersProblem }
  /** A 401: the session signs the tab in again; the form shows nothing. */
  | { kind: 'handled' }

export interface InviteDeps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  now?: () => number
}

/**
 * One open "Invite people": at most one request in flight (a second press while it runs is ignored), and a 429's wait
 * during which Invite stays disabled. The route refuses idempotency keys (its answer holds the token), so the guard
 * is here.
 */
export class InviteForm {
  private busy = false
  private holdUntil = 0
  private readonly now: () => number

  constructor(private readonly deps: InviteDeps) {
    this.now = deps.now ?? (() => Date.now())
  }

  get inFlight(): boolean {
    return this.busy
  }

  /** Seconds left of a 429's wait (0 when Invite may send). */
  heldSeconds(): number {
    return Math.max(0, Math.ceil((this.holdUntil - this.now()) / 1000))
  }

  async submit({ email, ...values }: { email: string; role: InvitableRole; start?: InvitationStartRef; sendEmail?: boolean }): Promise<InviteOutcome> {
    if (this.busy || this.heldSeconds() > 0) return { kind: 'busy' }
    const fault = checkInviteEmail(email)
    if (fault) return { kind: 'invalid', fault }
    this.busy = true
    try {
      const answer = await this.deps.client.call('orgs.invitations.create', { params: { orgId: this.deps.orgId }, body: { email: email.trim(), ...values } })
      return { kind: 'invited', invitation: answer.invitation, acceptUrl: answer.acceptUrl, emailed: answer.emailed !== false }
    } catch (error) {
      if (isHandledBySession(error)) return { kind: 'handled' }
      const problem = membersProblem(error)
      if (problem.retryAfterSeconds) this.holdUntil = this.now() + problem.retryAfterSeconds * 1000
      return { kind: 'failed', problem }
    } finally {
      this.busy = false
    }
  }
}
