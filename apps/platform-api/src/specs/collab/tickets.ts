/**
 * Collaboration tickets (SPC-02 step 2): `POST …/documents/:documentId/collab-ticket` gives a person a random
 * 32-byte ticket that opens one collaboration socket on that document within 60 s. The ticket is single use and
 * bound to the person, the session that asked for it and the document; `spec_collab_tickets` keeps only its SHA-256.
 *
 * `access` is `write` when the person has `specs.document.edit` on the document (`mayEditDocument`, never on a
 * locked document), else `read`: people who may only suggest or comment send their changes through SPC-04 and
 * SPC-05, never as CRDT updates.
 * It is what the person may do when the ticket is given; what they may do when it is used decides (`CollabService.open`).
 * While OPS-16's `specs.coediting` kill switch is off for the organisation every ticket is `read` (`coediting`).
 */
import type { OrgTx, SpecCollabAccess } from '@nexgile/db'
import { isTokenShape, randomToken, sha256 } from '../../modules/identity/tokens.ts'
import { mayEditDocument } from '../authz.ts'

/** The SHA-256 of a ticket as stored (hex). */
export function ticketHash(ticket: string): string {
  return Buffer.from(sha256(ticket)).toString('hex')
}

export interface IssuedTicket {
  ticket: string
  expiresAt: Date
  access: SpecCollabAccess
}

export interface TicketInput {
  userId: string
  sessionId: string
  documentId: string
  nowMs: number
  ttlSeconds: number
  /** False while OPS-16's `specs.coediting` is off for the organisation (every document opens read-only). */
  coediting: boolean
}

/** The access a person gets on a document now: `write` when they may edit it and it is not locked. */
export async function accessOf(tx: OrgTx, userId: string, documentId: string, coediting = true): Promise<SpecCollabAccess> {
  if (!coediting) return 'read'
  return (await mayEditDocument(tx, { userId }, documentId)) ? 'write' : 'read'
}

/** A new ticket for a document the caller may read (the route checked `specs.document.read`). */
export async function issueTicket(tx: OrgTx, input: TicketInput): Promise<IssuedTicket> {
  const access = await accessOf(tx, input.userId, input.documentId, input.coediting)
  const ticket = randomToken()
  const expiresAt = new Date(input.nowMs + input.ttlSeconds * 1000)
  await tx.named('specs.collab.ticket.insert')`
    insert into spec_collab_tickets (ticket_hash, org_id, document_id, user_id, session_id, access, expires_at, created_at)
    values (${ticketHash(ticket)}, ${tx.orgId}, ${input.documentId}, ${input.userId}, ${input.sessionId}, ${access}, ${expiresAt}, ${new Date(input.nowMs)})`
  return { ticket, expiresAt, access }
}

export interface UsedTicket {
  documentId: string
  userId: string
  sessionId: string
  access: SpecCollabAccess
}

export type ConsumeResult = { ok: true; ticket: UsedTicket } | { ok: false; reason: 'malformed' | 'unknown' | 'used' | 'expired' }

/**
 * Marks a ticket used and returns what it is for, in the transaction of the organisation of the socket's path. A
 * ticket of another organisation is not visible there (row-level security), so it is `unknown`. Only the first
 * call for a ticket gets it; every later one gets `used`.
 */
export async function consumeTicket(tx: OrgTx, ticket: string, nowMs: number): Promise<ConsumeResult> {
  if (!isTokenShape(ticket)) return { ok: false, reason: 'malformed' }
  const hash = ticketHash(ticket)
  const now = new Date(nowMs)
  const rows = await tx.named('specs.collab.ticket.use')<{ documentId: string; userId: string; sessionId: string; access: SpecCollabAccess }>`
    update spec_collab_tickets set used_at = ${now}
    where ticket_hash = ${hash} and org_id = ${tx.orgId} and used_at is null and expires_at > ${now}
    returning document_id as "documentId", user_id as "userId", session_id as "sessionId", access`
  if (rows[0]) return { ok: true, ticket: rows[0] }
  const [row] = await tx.named('specs.collab.ticket.why')<{ used: boolean }>`
    select used_at is not null as used from spec_collab_tickets where ticket_hash = ${hash} and org_id = ${tx.orgId}`
  if (!row) return { ok: false, reason: 'unknown' }
  return { ok: false, reason: row.used ? 'used' : 'expired' }
}
