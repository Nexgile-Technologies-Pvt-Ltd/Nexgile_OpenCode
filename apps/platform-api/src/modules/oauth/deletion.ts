/**
 * OPS-07's deletion step `oauth.person` (HND-06 step 12a): when a person's account is deleted, every grant they have
 * is revoked with every token family (`revoked_reason` `account_deleted`, one `oauth.grant_revoked` each, actor the
 * deletion job), then their authorization requests, codes, tokens and grants are deleted. One transaction in
 * `Db.system('oauth.clients')`: the codes and tokens are not readable by the request role. Idempotent: a second run
 * finds nothing and returns zeros, so a request that resumes after a crash is safe.
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { DELETION_ACTOR, registerDeletionStep } from '../../privacy/deletion-job.ts'
import { revokeGrantsWhere } from './grants.ts'

export const OAUTH_DELETION_STEP = 'oauth.person'

export interface OAuthPersonDeleted {
  grants_revoked: number
  grants_deleted: number
  tokens_deleted: number
  codes_deleted: number
  requests_deleted: number
}

export async function deleteOAuthPerson(db: Db, audit: AuditSink, userId: string, now: Date): Promise<OAuthPersonDeleted> {
  return db.system(
    'oauth.clients',
    async (tx) => {
      const grantsRevoked = await revokeGrantsWhere(tx, audit, { userId }, 'account_deleted', DELETION_ACTOR, now)
      const codes = await tx.named('oauth.person.codes')`
        delete from oauth_codes where grant_id in (select id from oauth_grants where user_id = ${userId})
          or request_id in (select id from oauth_requests where user_id = ${userId})
        returning 1`
      const tokens = await tx.named('oauth.person.tokens')`
        delete from oauth_tokens where grant_id in (select id from oauth_grants where user_id = ${userId}) returning 1`
      const requests = await tx.named('oauth.person.requests')`delete from oauth_requests where user_id = ${userId} returning 1`
      const grants = await tx.named('oauth.person.grants')`delete from oauth_grants where user_id = ${userId} returning 1`
      return {
        grants_revoked: grantsRevoked,
        grants_deleted: grants.length,
        tokens_deleted: tokens.length,
        codes_deleted: codes.length,
        requests_deleted: requests.length,
      }
    },
    { name: 'oauth.person.delete' },
  )
}

let registered = false

/** Adds `oauth.person` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerOAuthDeletionStep(): void {
  if (registered) return
  registerDeletionStep(
    OAUTH_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      const deleted = await deleteOAuthPerson(ctx.deps.db, ctx.deps.auditSink, ctx.request.subjectId, ctx.now)
      return { ...deleted }
    },
    { subjects: ['user'] },
  )
  registered = true
}
