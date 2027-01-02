/**
 * The suppression list (PLT-12 steps 5 and 14): addresses that must not get email, kept as the SHA-256 of the
 * lower-cased address (`email_suppressions` is global and only `Db.system('email.send')` reaches it).
 *
 * - `recordEmailEvent` is what a provider adapter calls for a bounce or complaint its (signature-checked) webhook
 *   reports, and what an operator's `scripts/emails.ts suppress` calls until one exists;
 * - the sending job suppresses an address whose send ended in `EmailPermanentError('bounced')`;
 * - `unsubscribed_all` is of the time when "Unsubscribe from all emails" suppressed the address; it writes the switches
 *   of its organisation now (`unsubscribe.ts`). A row that is left holds back only emails that have a switch, and
 *   turning email back on removes it.
 *
 * Every change is audited on the platform chain (`email.suppressed`, `email.unsuppressed`), with the address hash
 * as the target id.
 */
import { createHash } from 'node:crypto'
import type { Db, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { noteTold } from '../../feedback/told.ts'

export type SuppressionReason = 'bounce' | 'complaint' | 'unsubscribed_all'
export type SuppressionSource = 'provider' | 'send' | 'operator'

export function addressHash(address: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(address.trim().toLowerCase(), 'utf8').digest())
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

/** The reason an address is suppressed, or null. */
export async function suppressionOf(tx: Tx, address: string): Promise<SuppressionReason | null> {
  const rows = await tx.named('email.suppression_get')<{ reason: SuppressionReason }>`select reason from email_suppressions where address_hash = ${addressHash(address)}`
  return rows[0]?.reason ?? null
}

/** The person's own address when no email goes there any more, because one came back or was called spam. Null: emails go out, or they have no address. */
export async function heldBackAddressOf(db: Db, userId: string): Promise<string | null> {
  return db.system('email.send', async (tx) => {
    const [person] = await tx.named('notifications.person_address')<{ primary_email: string | null }>`select primary_email::text as primary_email from users where id = ${userId}`
    const reason = person?.primary_email ? await suppressionOf(tx, person.primary_email) : null
    return reason === 'bounce' || reason === 'complaint' ? person!.primary_email : null
  }, { name: 'notifications.held_back' })
}

/** Adds the address (a no-op when it is already there, also with another reason); audited when added. */
export async function suppressIn(tx: Tx, auditSink: AuditSink, address: string, reason: SuppressionReason, source: SuppressionSource, actor: { type: 'system' | 'operator' | 'user'; id: string | null }): Promise<boolean> {
  const hash = addressHash(address)
  const rows = await tx.named('email.suppression_add')`insert into email_suppressions (address_hash, reason) values (${hash}, ${reason}) on conflict (address_hash) do nothing returning address_hash`
  if (rows.length === 0) return false
  await auditSink.record({ action: 'email.suppressed', orgId: null, actor, target: { type: 'email_address', id: hex(hash) }, outcome: 'success', details: { reason, source } }, tx)
  return true
}

/** Removes the address; `onlyReason` removes it only when suppressed for that reason (turning email back on). */
export async function unsuppressIn(tx: Tx, auditSink: AuditSink, address: string, source: 'operator' | 'preferences', actor: { type: 'system' | 'operator' | 'user'; id: string | null }, onlyReason?: SuppressionReason): Promise<SuppressionReason | null> {
  const hash = addressHash(address)
  const rows = onlyReason
    ? await tx.named('email.suppression_remove')<{ reason: SuppressionReason }>`delete from email_suppressions where address_hash = ${hash} and reason = ${onlyReason} returning reason`
    : await tx.named('email.suppression_remove')<{ reason: SuppressionReason }>`delete from email_suppressions where address_hash = ${hash} returning reason`
  const reason = rows[0]?.reason ?? null
  if (reason !== null) {
    await auditSink.record({ action: 'email.unsuppressed', orgId: null, actor, target: { type: 'email_address', id: hex(hash) }, outcome: 'success', details: { reason, source } }, tx)
  }
  return reason
}

export interface EmailEvent {
  type: 'bounce' | 'complaint'
  address: string
  /** The provider's id of the message the event is about (kept in the outbox row's `last_error`). */
  providerMessageId?: string
}

/**
 * A bounce or complaint reported by the provider (D9's adapter, after it checked the webhook's signature; or an
 * operator). Suppresses the address and marks the outbox row of that message `failed`.
 */
export async function recordEmailEvent(deps: { db: Db; auditSink: AuditSink }, event: EmailEvent, actor: { type: 'system' | 'operator'; id: string | null } = { type: 'system', id: null }): Promise<void> {
  await deps.db.system(
    'email.send',
    async (tx) => {
      await suppressIn(tx, deps.auditSink, event.address, event.type, actor.type === 'operator' ? 'operator' : 'provider', actor)
      if (event.providerMessageId) {
        // FDB-3: the page says of a message to somebody who wrote feedback that it did not arrive
        const rows = await tx.named('email.provider_event_rows')<{ id: string }>`select id from email_outbox where provider_message_id = ${event.providerMessageId} and status = 'sent' and template = 'feedback.live'`
        if (rows.length > 0) await noteTold(tx, rows.map((r) => r.id), event.type === 'bounce' ? 'bounced' : 'blocked', new Date())
        await tx.named('email.provider_event')`
          update email_outbox set status = 'failed', last_error = ${event.type === 'bounce' ? 'bounced (reported by the provider)' : 'complaint (reported by the provider)'}
          where provider_message_id = ${event.providerMessageId} and status = 'sent'`
      }
    },
    { name: 'email.record_event' },
  )
}
