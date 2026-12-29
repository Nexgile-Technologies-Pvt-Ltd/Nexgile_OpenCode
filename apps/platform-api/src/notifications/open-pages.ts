import type { OrgTx } from '@nexgile/db'
import { NOTIFICATIONS_CHANNEL } from './notify.ts'
import { uuidArray } from './preferences.ts'

/** What stands behind a person's id on the channel, in the place of the id of a notification. */
export const ME_CHANGED = 'me'

/**
 * The open pages of these people read again who they are and where they belong: their live stream sends `event: me` once this
 * transaction commits. Somebody who was taken out of an organisation else goes on seeing what their pages have read, until they press
 * something that asks the server.
 */
export async function tellOpenPages(tx: OrgTx, userIds: readonly string[]): Promise<void> {
  if (userIds.length === 0) return
  await tx.named('notifications.me_changed')`select pg_notify(${NOTIFICATIONS_CHANNEL}, person::text || ${`:${ME_CHANGED}`}) from unnest(${uuidArray(userIds)}::uuid[]) as person`
}
