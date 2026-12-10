/**
 * `bun run admin delete --user <email> --reason "<ticket>" --operator <email>` (OPS-07): support deletes an account a
 * person asked for by email, after checking who they are (docs/runbooks/privacy-requests.md). It is what
 * `DELETE /api/v1/me` does (privacy/account.ts), with source `operator`: refused while the person is the only owner of
 * an organisation with other members; otherwise their sole-member organisations are deleted with them, every session
 * ends, and the `privacy.deletion` job deletes the data after 7 days. The audit rows name the operator and the ticket.
 */
import type { Db, Tx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { PlatformConfig } from '../config.ts'
import type { Logger } from '../observability/logger.ts'
import { requestAccountDeletion, SoleOwnerError } from '../privacy/account.ts'
import { openRequest, type DeletionRequest } from '../privacy/requests.ts'

export class DeleteTargetNotFound extends Error {
  override readonly name = 'DeleteTargetNotFound'
}

export interface AdminDeleteDeps {
  db: Db
  config: PlatformConfig
  logger: Logger
  auditSink: AuditSink
  now: () => number
}

export type AdminDeleteResult =
  | { kind: 'requested'; userId: string; request: DeletionRequest; orgsDeleted: number; sessionsEnded: number }
  | { kind: 'already'; userId: string; request: DeletionRequest | null }
  | { kind: 'sole_owner'; userId: string; orgs: Array<{ id: string; name: string }> }

/** The account with this email address (one, not guessed between two), and whether it is already deleted. */
async function findUser(db: Db, email: string): Promise<{ id: string; deleted: boolean }> {
  const rows = await db.system(
    'privacy.deletion',
    (tx: Tx) =>
      tx.named('privacy.admin_user')<{ id: string; deleted: boolean }>`
        select id, deleted_at is not null as deleted from users where lower(primary_email::text) = lower(${email.trim()}) order by created_at limit 2`,
    { name: 'privacy.admin_user' },
  )
  if (rows.length !== 1) throw new DeleteTargetNotFound(rows.length === 0 ? 'no person with that email address' : 'two accounts have that email address; delete by hand')
  return rows[0] as { id: string; deleted: boolean }
}

export async function adminDeleteUser(deps: AdminDeleteDeps, email: string, change: { reason: string; operator: string }): Promise<AdminDeleteResult> {
  const user = await findUser(deps.db, email)
  if (user.deleted) {
    const request = await deps.db.withUser(user.id, (tx) => openRequest(tx, 'user', user.id), { name: 'privacy.admin_open_request' })
    return { kind: 'already', userId: user.id, request }
  }
  try {
    const made = await requestAccountDeletion(deps, user.id, {
      source: 'operator',
      who: { actor: { type: 'operator', id: change.operator }, reason: change.reason },
      requestId: null,
      ip: null,
      userAgent: null,
    })
    deps.logger.info('Account deletion requested by an operator', {
      event: 'privacy.deletion_requested',
      deletion_request_id: made.request.id,
      subject_type: 'user',
      source: 'operator',
      orgs_deleted: made.orgsDeleted,
    })
    return { kind: 'requested', userId: user.id, request: made.request, orgsDeleted: made.orgsDeleted, sessionsEnded: made.sessionsEnded }
  } catch (e) {
    if (e instanceof SoleOwnerError) return { kind: 'sole_owner', userId: user.id, orgs: e.orgs }
    throw e
  }
}
