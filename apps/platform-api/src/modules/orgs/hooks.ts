/**
 * What other issues plug into organisations (PLT-04):
 *
 * - `registerOnOrgDeleted(name, hook)`: called by the `org.on_deleted` job after an organisation is deleted
 *   (PLT-07 stops its runners, PLT-14 revokes its tokens, PLT-08 closes its gateway connections). A hook that throws
 *   fails the job, which the queue retries with backoff, so every hook must be safe to run again.
 * - `registerSeatsHook(hook)`: PLT-11's plans decide whether an organisation has a free seat. Until then the limit is
 *   `PLATFORM_DEFAULT_MAX_MEMBERS`, counting members plus open, unexpired invitations.
 */
import type { Db, OrgTx } from '@nexgile/db'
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

/** True when one more person fits. */
export type SeatsHook = (check: SeatCheck) => Promise<boolean>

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

/** Whether one more person fits: the registered hook, or `defaultMax` members plus open invitations. */
export async function seatsAvailable(check: SeatCheck, defaultMax: number): Promise<boolean> {
  if (seatsHook) return seatsHook(check)
  return (await seatsUsed(check)) < defaultMax
}
