/**
 * Asking for a person's account to be deleted (OPS-07 step 3), by the person (`DELETE /api/v1/me`) or by support
 * (`bun run admin delete --user <email>`). Refused while the person is the only owner of an organisation that has other
 * members (`SoleOwnerError`). Otherwise, at once:
 *
 * 1. every organisation where they are the only member is deleted, each with its own request (source `account`);
 * 2. the person is marked deleted, their request is made (hard delete 7 days later) and an email to them is queued;
 * 3. what they looked after in their other organisations, also as a guest, is written down, and whoever manages it is told (SGN-9): they stay a
 *    member there while support can bring the account back, and cannot sign in;
 * 4. they are disabled (`disableUser`): every session ends, and the job does the rest.
 */
import type { Db, Tx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import { isOwnerRow } from '../authz/own-roles.ts'
import { accountDeleted } from '../handover/service.ts'
import type { AppDeps } from '../http/deps.ts'
import { disableUser } from '../modules/identity/disable.ts'
import { OrgStore, type Actor } from '../modules/orgs/store.ts'
import { enqueueAccountDeletedEmail } from './account-email.ts'
import { createOrgDeletionRequest, createUserDeletionRequest, type DeletionRequest, type DeletionSource, type RequestedBy } from './requests.ts'
import { isOwner, type OrgRole } from '@nexgile/platform-client'

export type AccountDeletionDeps = Pick<AppDeps, 'db' | 'config' | 'now' | 'logger' | 'auditSink'> & Partial<Pick<AppDeps, 'flags'>>

interface MembershipFacts {
  orgId: string
  name: string
  role: OrgRole
  members: number
  owners: number
}

/** The person is the only owner of these organisations, which have other members: someone else must own them first. */
export class SoleOwnerError extends Error {
  override readonly name = 'SoleOwnerError'
  constructor(readonly orgs: Array<{ id: string; name: string }>) {
    super(`the only owner of ${orgs.length} organisation(s) with other members`)
  }
}

/** The person's organisations that are not deleted, with how many members and owners each has. */
async function membershipFacts(deps: AccountDeletionDeps, userId: string): Promise<MembershipFacts[]> {
  const mine = await deps.db.withUser(
    userId,
    (tx) => tx.named('privacy.my_orgs')<{ org_id: string; role: OrgRole }>`select org_id, role from memberships where user_id = ${userId} order by org_id`,
    { name: 'privacy.my_orgs' },
  )
  const out: MembershipFacts[] = []
  for (const m of mine) {
    const facts = await deps.db.withOrg(
      m.org_id,
      // somebody else whose account is deleted already is a member for some days more, and cannot come: they do not count
      (tx) => tx.named('privacy.org_counts')<{ name: string; members: number; owners: number }>`
        select o.name, here.members, here.owners
        from organizations o, lateral (
          select count(*)::int as members, (count(*) filter (where ${isOwnerRow(tx)}))::int as owners
          from memberships m join users u on u.id = m.user_id where m.org_id = o.id and (u.deleted_at is null or m.user_id = ${userId})) here
        where o.id = ${m.org_id} and o.deleted_at is null`,
      { name: 'privacy.org_counts', userId },
    )
    if (facts[0]) out.push({ orgId: m.org_id, role: m.role, ...facts[0] })
  }
  return out
}

/** The organisations somebody is a guest of (SGN-10), also those that let no guest in at the moment. */
export const guestOf = async (db: Db, userId: string): Promise<string[]> =>
  (await db.withUser(userId, (tx: Tx) => tx.named('privacy.guest_of')<{ orgId: string }>`select org_id::text as "orgId" from org_guests where user_id = ${userId}::uuid and ended_at is null order by 1`, { name: 'privacy.guest_of' })).map((r) => r.orgId)

export interface AccountDeletionInput {
  /** `api` (the person) or `operator` (support). */
  source: Extract<DeletionSource, 'api' | 'operator'>
  /** Who asked, for the audit rows. */
  who: RequestedBy
  /** The request that asked, for the `org.deleted` rows of the organisations deleted with the account. */
  requestId: string | null
  ip: string | null
  userAgent: string | null
}

export interface AccountDeletion {
  request: DeletionRequest
  /** Whether this call made the request (false: one was already open). */
  created: boolean
  orgsDeleted: number
  sessionsEnded: number
}

export async function requestAccountDeletion(deps: AccountDeletionDeps, userId: string, input: AccountDeletionInput): Promise<AccountDeletion> {
  const at = new Date(deps.now())
  const facts = await membershipFacts(deps, userId)
  const soleOwner = facts.filter((f) => isOwner(f.role) && f.owners === 1 && f.members > 1)
  if (soleOwner.length > 0) throw new SoleOwnerError(soleOwner.map((f) => ({ id: f.orgId, name: f.name })))

  const store = new OrgStore(deps.db, deps.now, deps.config.orgs, deps.auditSink)
  const actor: Actor = {
    userId,
    requestId: input.requestId,
    ip: input.ip,
    userAgent: input.userAgent,
    ...(input.who.actor.type !== 'user' && input.who.actor.id ? { auditActor: { type: input.who.actor.type, id: input.who.actor.id } } : {}),
  }
  const requestedBy = input.source === 'api' ? userId : null
  const alone = facts.filter((f) => f.members === 1)
  for (const f of alone) {
    await deps.db.withOrg(
      f.orgId,
      async (tx) => {
        await store.markDeleted(tx, actor)
        await createOrgDeletionRequest(tx, { requestedBy, source: 'account', at, audit: deps.auditSink as AuditSink, who: input.who })
      },
      { name: 'privacy.account_org_delete', userId },
    )
  }
  const made = await deps.db.withUser(
    userId,
    async (tx: Tx) => {
      await tx.named('privacy.user_mark_deleted')`update users set deleted_at = coalesce(deleted_at, ${at}) where id = ${userId}`
      return createUserDeletionRequest(tx, userId, { requestedBy, source: input.source, at, audit: deps.auditSink, who: input.who })
    },
    { name: 'privacy.user_delete_request' },
  )
  await enqueueAccountDeletedEmail(deps.db, made.request)
  if (made.created) {
    for (const orgId of [...facts.filter((f) => f.members > 1).map((f) => f.orgId), ...(await guestOf(deps.db, userId))]) {
      if (deps.flags && !deps.flags.isEnabled('specs.handover', { orgId })) continue
      // not as this person: a guest's transaction sees only what the guest may see
      const count = await deps.db.withOrg(orgId, (tx) => accountDeleted(tx, userId, made.request.requestedAt), { name: 'privacy.account_left' })
      if (count > 0) deps.logger.info('A deleted account left things nobody looks after', { event: 'handover.left', org_id: orgId, user_id: userId, count })
    }
  }
  // Every session ends now and the person cannot sign in again; the job does the rest.
  const sessionsEnded = await disableUser(deps, userId, 'account_deleted')
  return { request: made.request, created: made.created, orgsDeleted: alone.length, sessionsEnded }
}
