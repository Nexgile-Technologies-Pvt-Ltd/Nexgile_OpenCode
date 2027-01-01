/**
 * What other issues plug into organisations (PLT-04):
 *
 * - `registerOnOrgDeleted(name, hook)`: called by the `org.on_deleted` job after an organisation is deleted
 *   (PLT-07 stops its runners, PLT-14 revokes its tokens, PLT-08 closes its gateway connections). A hook that throws
 *   fails the job, which the queue retries with backoff, so every hook must be safe to run again.
 * - `registerOnMemberRemoved(name, hook)`: called inside the transaction that removes a member or records that they
 *   left (`member.removed`, `member.left`), after the membership row is deleted, so what a hook changes commits or
 *   rolls back with the removal (PLT-07 removes their workspace access and stops the workspaces they owned). A hook
 *   that throws fails the removal.
 * - `registerOnMemberLeaving(name, read)`: called before the membership row is deleted, for a hook that needs what goes with the row. What it
 *   answers is called with the removed member's hooks, after them (ORG-3 finds the units that nobody looks after then).
 * - `registerOnMemberRoleChanged(name, hook)`: called inside the transaction that changes a member's organisation role
 *   (`member.role_changed`), after the row is updated (SPC-07 withdraws the open approvals of a person who may no
 *   longer approve). A hook that throws fails the change.
 * - `registerOnRightsLost(name, hook)`: called inside the transaction that takes an own role or a right of one from people (CTL-3), who may
 *   still have the same right through something else, so a hook asks what each may do now. Whoever has a hook for a changed role has one for this.
 * - `registerOnOrgCreated(name, hook)`: called inside the transaction that creates an organisation or a personal space
 *   (`org.created`), after its owner's membership row is inserted, so what a hook writes commits or rolls back with
 *   the new organisation (CAG-2 enqueues the seeding of the Skills Library's built-in skills). A hook that throws
 *   fails the creation, so a hook only writes rows in the transaction and leaves slow work to a job.
 * - `registerSeatsHook(hook)`: PLT-11's plans decide whether an organisation has a free seat. Until then the limit is
 *   `PLATFORM_DEFAULT_MAX_MEMBERS`, counting members plus open, unexpired invitations.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { OrgRole } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'

export interface OrgDeletedContext {
  db: Db
  log: Logger
  now(): Date
}

export type OrgDeletedHook = (orgId: string, ctx: OrgDeletedContext) => Promise<void>

const DELETED_HOOKS = new Map<string, OrgDeletedHook>()

/** Register an `onOrgDeleted` hook under a unique name. Returns a function that removes it (tests). */
export function registerOnOrgDeleted(name: string, hook: OrgDeletedHook): () => void {
  if (DELETED_HOOKS.has(name)) throw new Error(`an onOrgDeleted hook named "${name}" is already registered`)
  DELETED_HOOKS.set(name, hook)
  return () => {
    if (DELETED_HOOKS.get(name) === hook) DELETED_HOOKS.delete(name)
  }
}

/** The registered hooks, in registration order. */
export function orgDeletedHooks(): Array<[string, OrgDeletedHook]> {
  return [...DELETED_HOOKS.entries()]
}

export interface MemberRemoved {
  orgId: string
  /** The person who is no longer a member. */
  userId: string
  /** Their name: the organisation does not read their account any more. */
  name: string | null
  /** Their organisation role before. */
  role: OrgRole
  /** `left`: they removed themselves; `removed`: an owner or admin removed them, or the last day of their membership is over (SGN-10). */
  reason: 'left' | 'removed'
  /** Who did it (the person themselves when they left; null: the last day was over), for the hooks' own audit rows (`auditActorOf`). */
  actor: { userId: string | null; requestId: string | null; ip: string | null; userAgent: string | null }
  /** The company's directory did it: the token it called with (modules/directory/). */
  byDirectory?: { tokenId: string }
  at: Date
  /** The audit sink of the removal, so the hooks' rows join the same transaction. */
  audit: AuditSink
}

/** The actor of a hook's audit row: the person who removed the member, the directory's token, or the job that ends memberships. */
export const auditActorOf = (event: Pick<MemberRemoved, 'actor' | 'byDirectory'>) => {
  if (event.byDirectory) return { type: 'api_token' as const, id: event.byDirectory.tokenId }
  return event.actor.userId === null ? { type: 'system' as const, id: MEMBERSHIP_ENDS } : { type: 'user' as const, id: event.actor.userId }
}
export const MEMBERSHIP_ENDS = 'memberships.end'

export type MemberRemovedHook = (tx: OrgTx, event: MemberRemoved) => Promise<void>

const MEMBER_REMOVED_HOOKS = new Map<string, MemberRemovedHook>()

/**
 * Register an `onMemberRemoved` hook under a unique name. Returns a function that removes it (tests). `first`: it runs
 * before the others, whenever they were registered, since it reads what they forget (SGN-9).
 */
export function registerOnMemberRemoved(name: string, hook: MemberRemovedHook, o: { first?: true } = {}): () => void {
  if (MEMBER_REMOVED_HOOKS.has(name)) throw new Error(`an onMemberRemoved hook named "${name}" is already registered`)
  const others = o.first ? [...MEMBER_REMOVED_HOOKS] : []
  if (o.first) MEMBER_REMOVED_HOOKS.clear()
  MEMBER_REMOVED_HOOKS.set(name, hook)
  for (const [other, theirs] of others) MEMBER_REMOVED_HOOKS.set(other, theirs)
  return () => {
    if (MEMBER_REMOVED_HOOKS.get(name) === hook) MEMBER_REMOVED_HOOKS.delete(name)
  }
}

/** Runs every `onMemberRemoved` hook in registration order (`first` ones before), in the removal's transaction. */
export async function runMemberRemovedHooks(tx: OrgTx, event: MemberRemoved): Promise<void> {
  for (const [name, hook] of MEMBER_REMOVED_HOOKS) {
    try {
      await hook(tx, event)
    } catch (err) {
      throw new Error(`onMemberRemoved hook "${name}" failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
}

/** Reads what goes with the membership row. Its answer runs once the row is gone. Null: there is nothing to do then. */
export type MemberLeavingHook = (tx: OrgTx, leaving: Pick<MemberRemoved, 'orgId' | 'userId'>) => Promise<MemberRemovedHook | null>

const MEMBER_LEAVING_HOOKS = new Map<string, MemberLeavingHook>()

/** Register an `onMemberLeaving` hook under a unique name. Returns a function that removes it (tests). */
export function registerOnMemberLeaving(name: string, hook: MemberLeavingHook): () => void {
  if (MEMBER_LEAVING_HOOKS.has(name)) throw new Error(`an onMemberLeaving hook named "${name}" is already registered`)
  MEMBER_LEAVING_HOOKS.set(name, hook)
  return () => {
    if (MEMBER_LEAVING_HOOKS.get(name) === hook) MEMBER_LEAVING_HOOKS.delete(name)
  }
}

/** Asks every `onMemberLeaving` hook, before the row is deleted. The answer runs what they want done, after the `onMemberRemoved` hooks. */
export async function runMemberLeavingHooks(tx: OrgTx, leaving: Pick<MemberRemoved, 'orgId' | 'userId'>): Promise<(event: MemberRemoved) => Promise<void>> {
  const after: Array<[string, MemberRemovedHook]> = []
  const failed = (name: string, err: unknown) => new Error(`onMemberLeaving hook "${name}" failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  for (const [name, hook] of MEMBER_LEAVING_HOOKS) {
    try {
      const then = await hook(tx, leaving)
      if (then) after.push([name, then])
    } catch (err) {
      throw failed(name, err)
    }
  }
  return async (event) => {
    for (const [name, then] of after) {
      try {
        await then(tx, event)
      } catch (err) {
        throw failed(name, err)
      }
    }
  }
}

export interface OrgCreated {
  orgId: string
  /** The person who created it, its owner. */
  createdBy: string
  /** A person's personal space (ADR 0014). */
  personal: boolean
  at: Date
}

export type OrgCreatedHook = (tx: OrgTx, event: OrgCreated) => Promise<void>

const CREATED_HOOKS = new Map<string, OrgCreatedHook>()

/** Register an `onOrgCreated` hook under a unique name. Returns a function that removes it (tests). */
export function registerOnOrgCreated(name: string, hook: OrgCreatedHook): () => void {
  if (CREATED_HOOKS.has(name)) throw new Error(`an onOrgCreated hook named "${name}" is already registered`)
  CREATED_HOOKS.set(name, hook)
  return () => {
    if (CREATED_HOOKS.get(name) === hook) CREATED_HOOKS.delete(name)
  }
}

/** Runs every `onOrgCreated` hook in registration order, in the creation's transaction. */
export async function runOrgCreatedHooks(tx: OrgTx, event: OrgCreated): Promise<void> {
  for (const [name, hook] of CREATED_HOOKS) {
    try {
      await hook(tx, event)
    } catch (err) {
      throw new Error(`onOrgCreated hook "${name}" failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
}

export interface MemberRoleChanged {
  orgId: string
  userId: string
  from: OrgRole
  to: OrgRole
  at: Date
  /** The audit sink of the change, so the hooks' rows join the same transaction. */
  audit: AuditSink
}

export type MemberRoleChangedHook = (tx: OrgTx, event: MemberRoleChanged) => Promise<void>

const ROLE_CHANGED_HOOKS = new Map<string, MemberRoleChangedHook>()

/** Register an `onMemberRoleChanged` hook under a unique name. Returns a function that removes it (tests). */
export function registerOnMemberRoleChanged(name: string, hook: MemberRoleChangedHook): () => void {
  if (ROLE_CHANGED_HOOKS.has(name)) throw new Error(`an onMemberRoleChanged hook named "${name}" is already registered`)
  ROLE_CHANGED_HOOKS.set(name, hook)
  return () => {
    if (ROLE_CHANGED_HOOKS.get(name) === hook) ROLE_CHANGED_HOOKS.delete(name)
  }
}

/** Runs every `onMemberRoleChanged` hook in registration order, in the change's transaction. */
export async function runMemberRoleChangedHooks(tx: OrgTx, event: MemberRoleChanged): Promise<void> {
  for (const [name, hook] of ROLE_CHANGED_HOOKS) {
    try {
      await hook(tx, event)
    } catch (err) {
      throw new Error(`onMemberRoleChanged hook "${name}" failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
}

export interface RightsLost {
  /** Everybody who had the role: at most the organisation's people, so a hook asks for all of them in one statement first. */
  userIds: readonly string[]
  at: Date
}
export type RightsLostHook = (tx: OrgTx, event: RightsLost) => Promise<void>

const RIGHTS_LOST_HOOKS = new Map<string, RightsLostHook>()

/** Register an `onRightsLost` hook under a unique name. Returns a function that removes it (tests). */
export function registerOnRightsLost(name: string, hook: RightsLostHook): () => void {
  if (RIGHTS_LOST_HOOKS.has(name)) throw new Error(`an onRightsLost hook named "${name}" is already registered`)
  RIGHTS_LOST_HOOKS.set(name, hook)
  return () => {
    if (RIGHTS_LOST_HOOKS.get(name) === hook) RIGHTS_LOST_HOOKS.delete(name)
  }
}

/** Runs every `onRightsLost` hook in registration order, in the change's transaction. */
export async function runRightsLostHooks(tx: OrgTx, event: RightsLost): Promise<void> {
  for (const [name, hook] of RIGHTS_LOST_HOOKS) {
    try {
      await hook(tx, event)
    } catch (err) {
      throw new Error(`onRightsLost hook "${name}" failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
}

export interface SeatCheck {
  tx: OrgTx
  orgId: string
  /** The clock of the request (invitations past `expires_at` hold no seat). */
  now: Date
  /** An invitation that does not count (the one being accepted or resent). */
  excludeInvitationId?: string
  /** An address whose open invitation does not count (it is about to be replaced). */
  excludeEmail?: string
}

/** Null when one more person fits, else the number of seats the organisation has. */
export type SeatsHook = (check: SeatCheck) => Promise<{ max: number } | null>

let seatsHook: SeatsHook | null = null

/** PLT-11 registers its plan check; a second registration throws. Returns a function that removes it (tests). */
export function registerSeatsHook(hook: SeatsHook): () => void {
  if (seatsHook) throw new Error('a seats hook is already registered')
  seatsHook = hook
  return () => {
    if (seatsHook === hook) seatsHook = null
  }
}

/** Members plus open, unexpired invitations, not counting the excluded ones. */
export async function seatsUsed(check: SeatCheck): Promise<number> {
  const rows = await check.tx.named('orgs.seats_used')<{ n: number }>`
    select (select count(*) from memberships where org_id = ${check.orgId})::int
      + (select count(*) from invitations
         where org_id = ${check.orgId} and accepted_at is null and revoked_at is null and expires_at > ${check.now}
           and (${check.excludeInvitationId ?? null}::uuid is null or id <> ${check.excludeInvitationId ?? null}::uuid)
           and (${check.excludeEmail ?? null}::citext is null or email <> ${check.excludeEmail ?? null}::citext))::int as n`
  return rows[0]?.n ?? 0
}

/**
 * Null when one more person fits, else the number of seats that are all taken: the plan's through the registered hook,
 * or `defaultMax` members plus open invitations.
 */
export async function seatsFull(check: SeatCheck, defaultMax: number): Promise<{ max: number } | null> {
  if (seatsHook) return seatsHook(check)
  return (await seatsUsed(check)) < defaultMax ? null : { max: defaultMax }
}
