/**
 * A new client secret for the OpenID Connect provider that is on, without a gap (END-5, docs/cloud/single-sign-on.md, "A new client secret").
 *
 * The secret of a client ends by itself, in Entra ID after two years at the latest, and then nobody of the organisation can sign in. An owner gives the
 * next one while the one before still works. Each sign-in tries it first. When the identity provider does not know it, the sign-in goes on with the one
 * before: a mistake, or a secret that the provider itself does not know everywhere yet, locks nobody out. The first sign-in that works with it puts it in
 * the place of the one before, which is deleted then.
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import { settleNextSecret, type ProviderRow } from './providers-store.ts'

/** So long after a refusal nobody tries the next one: some identity providers take minutes until they know a new secret everywhere. */
export const NEXT_SECRET_AGAIN_MS = 10 * 60_000

/** Whether a sign-in tries the secret that waits. */
export const triesNextSecret = ({ nextClientSecret: next }: Pick<ProviderRow, 'nextClientSecret'>, now: number): boolean =>
  next !== null && (next.refusedAt === null || now - next.refusedAt.getTime() >= NEXT_SECRET_AGAIN_MS)

export interface SettleDeps {
  db: Db
  auditSink: AuditSink
  now: () => number
}

/** Writes down what the identity provider said to the secret that waits. The sign-in of a person never fails because of it. */
export async function settleClientSecret({ db, auditSink, now }: SettleDeps, log: Logger, row: Pick<ProviderRow, 'id' | 'orgId' | 'nextClientSecret'>, worked: boolean): Promise<void> {
  const { nextClientSecret: next } = row
  if (next === null) return
  try {
    const settled = await db.withOrg(
      row.orgId,
      async (tx) => {
        if (!(await settleNextSecret(tx, row.id, next.since, worked, new Date(now())))) return false
        if (worked) await auditSink.record({ action: 'sso.provider.secret_changed', orgId: tx.orgId, actor: { type: 'system', id: null }, target: { type: 'org_identity_provider', id: row.id }, outcome: 'success', details: {} }, tx)
        return true
      },
      { name: 'sso.client_secret_settle' },
    )
    if (!settled) return
    if (worked) log.info('People sign in with the new client secret of the identity provider', { event: 'sso_client_secret_changed', provider_id: row.id })
    else log.warn('The identity provider does not know the new client secret, and people sign in with the one before', { event: 'sso_client_secret_refused', provider_id: row.id })
  } catch (err) {
    log.error('What the identity provider said to a new client secret could not be kept', { event: 'sso_client_secret_not_settled', provider_id: row.id, err })
  }
}
