/**
 * Notifications of guests (SGN-2, docs/specs/guests.md): somebody who is not a member of the organisation gets only the
 * types that say so (`guests` in the catalogue), and only about a document given to them now. Asked when it is made and
 * again when its email is sent.
 *
 * A guest with a role on a whole project (SGN-10) gets every type whose resource they may see in it, as the project's people do.
 */
import type { OrgTx } from '@nexgile/db'
import type { Authorizer } from '../authz/authorize.ts'
import { notificationTypeSpec, type NotificationType } from './catalogue.ts'

/** How a guest comes to a notification: by a role on its project (the links are then those of its people), or by the document. */
export async function guestReceives(tx: OrgTx, authorizer: Pick<Authorizer, 'check' | 'checkGuest'>, userId: string, type: NotificationType, payload: unknown): Promise<'project' | 'document' | null> {
  const { resource } = notificationTypeSpec(type)
  if (resource) {
    // as on a transaction of theirs: a guest is somebody to the authorizer only there
    const decision = await authorizer.check({ ...tx, areasOf: userId }, { kind: 'user', userId, sessionId: 'notifier' }, resource.action, { orgId: tx.orgId, resource: resource.of(payload as never, tx.orgId) })
    if (decision.allow) return 'project'
  }
  return (await guestMayReceive(tx, authorizer, userId, type, payload)) ? 'document' : null
}

export async function guestMayReceive(tx: OrgTx, authorizer: Pick<Authorizer, 'checkGuest'>, userId: string, type: NotificationType, payload: unknown): Promise<boolean> {
  const { guests } = notificationTypeSpec(type)
  if (!guests) return false
  const resource = { type: 'spec_document_shared', id: guests(payload as never), orgId: tx.orgId }
  return (await authorizer.checkGuest(tx, userId, 'specs.document.read', { orgId: tx.orgId, resource })).allow
}
