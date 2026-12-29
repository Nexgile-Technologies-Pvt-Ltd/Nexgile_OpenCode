/**
 * `bun run admin restore --user <email> --reason "<ticket>" --operator <email>` (OPS-07): support brings back an
 * account within the 7 days after its deletion, for a person who did not delete it themselves or changed their mind
 * (docs/runbooks/privacy-requests.md). They cannot do it: a deleted person cannot sign in. The open request is
 * cancelled and the person can sign in again, with their memberships; the sessions and API tokens the deletion ended
 * stay ended. What they looked after is theirs again, unless somebody took it meanwhile (SGN-9). An organisation deleted with
 * the account comes back when its owner opens the link in that email.
 *
 * Refused once the deletion job has started or its day has come, and while another account uses the address by now.
 */
import type { Tx } from '@nexgile/db'
import { dropLeftBy } from '../handover/store.ts'
import { guestOf } from '../privacy/account.ts'
import { cancelRequest, openRequest, type DeletionRequest } from '../privacy/requests.ts'
import { DeleteTargetNotFound, type AdminDeleteDeps } from './delete.ts'

export type AdminRestoreResult =
  | { kind: 'restored'; userId: string; request: DeletionRequest }
  | { kind: 'not_deleted'; userId: string }
  | { kind: 'too_late'; userId: string }
  | { kind: 'address_in_use'; userId: string }

/** The accounts with this email address: the one in use, if there is one, and the one deleted last. */
async function findAccounts(deps: AdminDeleteDeps, email: string): Promise<{ live: string | null; deleted: string | null }> {
  const rows = await deps.db.system(
    'privacy.deletion',
    (tx: Tx) =>
      tx.named('privacy.admin_restore_user')<{ id: string; deleted: boolean }>`
        select id, deleted_at is not null as deleted from users where lower(primary_email::text) = lower(${email.trim()}) order by deleted_at desc nulls first`,
    { name: 'privacy.admin_restore_user' },
  )
  if (rows.length === 0) throw new DeleteTargetNotFound('no person with that email address')
  return { live: rows.find((r) => !r.deleted)?.id ?? null, deleted: rows.find((r) => r.deleted)?.id ?? null }
}

export async function adminRestoreUser(deps: AdminDeleteDeps, email: string, change: { reason: string; operator: string }): Promise<AdminRestoreResult> {
  const found = await findAccounts(deps, email)
  const userId = found.deleted
  if (userId === null) return { kind: 'not_deleted', userId: found.live as string }
  if (found.live !== null) return { kind: 'address_in_use', userId }
  const at = new Date(deps.now())
  const request = await deps.db.withUser(
    userId,
    async (tx: Tx) => {
      await tx.named('privacy.admin_restore_lock')`select 1 from users where id = ${userId} for update`
      const open = await openRequest(tx, 'user', userId)
      // The job deletes step by step: once it runs, a part of the data may be gone already.
      if (!open || open.status !== 'scheduled' || at.getTime() >= open.hardDeleteAfter.getTime()) return null
      const cancelled = await cancelRequest(tx, 'user', userId, { at, audit: deps.auditSink, who: { actor: { type: 'operator', id: change.operator }, reason: change.reason } })
      // `disabled_at` is only ever set by a deletion (a suspension has columns of its own, which stay as they are).
      await tx.named('privacy.admin_restore')`update users set deleted_at = null, disabled_at = null where id = ${userId}`
      return cancelled
    },
    { name: 'privacy.admin_restore' },
  )
  if (!request) return { kind: 'too_late', userId }
  const orgs = await deps.db.withUser(userId, (tx: Tx) => tx.named('privacy.my_orgs')<{ orgId: string }>`select org_id::text as "orgId" from memberships where user_id = ${userId}`, { name: 'privacy.my_orgs' })
  for (const orgId of [...orgs.map((o) => o.orgId), ...(await guestOf(deps.db, userId))]) await deps.db.withOrg(orgId, (tx) => dropLeftBy(tx, userId, request.requestedAt), { name: 'privacy.restore_left' })
  deps.logger.info('Deleted account restored by an operator', { event: 'privacy.deletion_cancelled', deletion_request_id: request.id, subject_type: 'user' })
  return { kind: 'restored', userId, request }
}
