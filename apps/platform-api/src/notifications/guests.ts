/**
 * Notifications of guests (SGN-2, docs/specs/guests.md): somebody who is not a member of the organisation gets only the
 * types that say so (`guests` in the catalogue), and only about a document given to them now. Asked when it is made and
 * again when its email is sent.
 */
import type { OrgTx } from '@nexgile/db'
import type { Authorizer } from '../authz/authorize.ts'
import { notificationTypeSpec, type NotificationType } from './catalogue.ts'

export async function guestMayReceive(tx: OrgTx, authorizer: Pick<Authorizer, 'checkGuest'>, userId: string, type: NotificationType, payload: unknown): Promise<boolean> {
  const { guests } = notificationTypeSpec(type)
  if (!guests) return false
  const resource = { type: 'spec_document_shared', id: guests(payload as never), orgId: tx.orgId }
  return (await authorizer.checkGuest(tx, userId, 'specs.document.read', { orgId: tx.orgId, resource })).allow
}
