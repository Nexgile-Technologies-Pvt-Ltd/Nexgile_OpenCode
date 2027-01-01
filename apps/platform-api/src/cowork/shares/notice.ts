/**
 * SHW-4: a person with whom somebody shared a chat hears of it, with who did it, what they may do there and the way in. Not of a change later, nor that
 * it is over. The people of a group are not told one by one: whoever shares it with a group sends them the link.
 */
import type { OrgTx } from '@nexgile/db'
import type { SharedChatCan } from '@nexgile/platform-client'
import type { Notifier } from '../../notifications/notify.ts'

export async function tellPerson(tx: OrgTx, notifier: Notifier, actorId: string, share: { sharedChatId: string; title: string; userId: string; can: SharedChatCan; at: Date }): Promise<void> {
  const [actor] = await tx.named('shared_chats.notice')<{ name: string | null }>`select nullif(btrim(left(display_name, 200)), '') as name from users where id = ${actorId}::uuid`
  await notifier.notify(tx, {
    type: 'chat.shared',
    orgId: tx.orgId,
    recipients: [share.userId],
    payload: { sharedChatId: share.sharedChatId, title: share.title, can: share.can, actorName: actor?.name ?? null },
    actorId,
    // whose share was taken away and is given again hears of it again
    dedupeKey: `chat.shared:${share.sharedChatId}:${share.at.getTime()}`,
  })
}
