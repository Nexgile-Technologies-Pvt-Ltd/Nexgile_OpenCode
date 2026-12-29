/**
 * The notifications of a work item change (SPC-10 step 8), sent through PLT-12's notifier in the transaction of the
 * change, so a rolled-back change notifies nobody:
 *
 * - `specs.work_item.assigned` to the new assignee, unless they assigned themselves (or an agent acting for them did);
 * - `specs.work_item.unassigned` to the previous assignee when someone else takes the item over (assigns it to
 *   themselves, or an agent acting for them sends `takeOver: true`), gives it to a third person or takes it off them:
 *   somebody who comes back after two weeks learns why it is not on their list any more;
 * - `specs.work_item.blocked` to the assignee and the item's creator when an agent or another person sets Blocked, with
 *   the reason (an agent's setter is not left out: the person it acts for learns that it is blocked).
 *
 * - `specs.work_item.taken_back` to the assignee and the creator when a merged pull request took the item's change out of the code again
 *   (`notifyTakenBack`, from the pull request sync: nobody here did it), once per pull request.
 * - `specs.work_item.reworded` to the assignee of an item that is being built, when a new text of its requirements is approved and says
 *   something else than when the work on it began (begun-with.ts). Once for the same words, however often they are approved.
 *
 * A change of many items at once (SPC-11's bulk edit) tells each person once (`notifications/together.ts`): the first item, and how many more.
 *
 * Changes made by the document (`tasks_md`) or the platform (`system`: a person removed from the project) notify
 * nobody. `dedupeKey` is `work-item:<project id>:<key>:<type>:<5-minute window>`, so a burst of edits gives one
 * notification; the project id keeps apart items of the same key in two organisations (a dedupe key is unique per person,
 * not per organisation).
 * Payloads carry the project id and key, the item key, who acted and (Blocked) the reason: nothing else.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkItemEventSource } from '@nexgile/platform-client'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { tellTogether } from '../../notifications/together.ts'
import type { SpecsActor } from '../authz.ts'
import { rewordedToTell } from './begun-with.ts'
import { keyOf, type WorkItemRow } from './records.ts'

/** The window a burst of edits shares one notification in. */
export const NOTIFY_WINDOW_MS = 5 * 60_000

type Item = Pick<WorkItemRow, 'projectId' | 'projectKey' | 'number' | 'status' | 'assigneeId' | 'createdBy' | 'blockedReason'>

async function displayName(tx: OrgTx, userId: string): Promise<string | null> {
  const [row] = await tx.named('specs.work_items.actor_name')<{ displayName: string | null }>`select display_name as "displayName" from users where id = ${userId}`
  return row?.displayName ? row.displayName.slice(0, 200) : null
}

/**
 * Sends what `before` → `after` calls for (`before` null for a new item). `now` is the change's time, for the dedupe
 * window. Without a notifier (tests, scripts) nobody is notified.
 */
export async function notifyItemChange(tx: OrgTx, notifier: SpecsNotifier | undefined, actor: SpecsActor, before: Item | null, after: Item, source: WorkItemEventSource, now: number): Promise<void> {
  if (!notifier || source === 'tasks_md' || source === 'system') return
  const itemKey = keyOf(after)
  const window = Math.floor(now / NOTIFY_WINDOW_MS)
  const base = { projectId: after.projectId, projectKey: after.projectKey, itemKey }
  let name: string | null | undefined
  const actorName = async () => (name === undefined ? (name = await displayName(tx, actor.userId)) : name)
  const dedupe = (type: string) => `work-item:${after.projectId}:${itemKey}:${type}:${window}`

  const from = before?.assigneeId ?? null
  const to = after.assigneeId
  if (to && to !== from && to !== actor.userId) {
    await notifier.notify(tx, { type: 'specs.work_item.assigned', orgId: tx.orgId, recipients: [to], payload: { ...base, actorName: await actorName() }, actorId: actor.userId, dedupeKey: dedupe('assigned') })
  }
  if (from && to !== from && from !== actor.userId) {
    const now = to === actor.userId ? {} : to ? { to: 'somebody' as const, toName: await displayName(tx, to) } : { to: 'nobody' as const }
    await notifier.notify(tx, { type: 'specs.work_item.unassigned', orgId: tx.orgId, recipients: [from], payload: { ...base, actorName: await actorName(), ...now }, actorId: actor.userId, dedupeKey: dedupe('unassigned') })
  }
  if (after.status === 'blocked' && before !== null && before.status !== 'blocked' && after.blockedReason) {
    const recipients = [...new Set([after.assigneeId, after.createdBy].filter((id): id is string => !!id))]
    // a person is never told what they did; a program's setter is, since it acts for them
    const person = actor.source === 'person'
    const others = person ? recipients.filter((id) => id !== actor.userId) : recipients
    if (others.length > 0) {
      await notifier.notify(tx, {
        type: 'specs.work_item.blocked',
        orgId: tx.orgId,
        recipients: others,
        payload: { ...base, actorName: await actorName(), reason: after.blockedReason },
        actorId: person ? actor.userId : null,
        dedupeKey: dedupe('blocked'),
      })
    }
  }
}

/** Tells whoever has the item, and whoever made it, that the pull request `by` took its change out of the code again. */
export async function notifyTakenBack(tx: OrgTx, notifier: SpecsNotifier | undefined, item: Item, by: string, isStillDone: boolean): Promise<void> {
  const recipients = [...new Set([item.assigneeId, item.createdBy].filter((id): id is string => !!id))]
  if (!notifier || recipients.length === 0) return
  const itemKey = keyOf(item)
  await notifier.notify(tx, {
    type: 'specs.work_item.taken_back',
    orgId: tx.orgId,
    recipients,
    payload: { projectId: item.projectId, projectKey: item.projectKey, itemKey, pullRequest: by.slice(0, 200), isStillDone },
    actorId: null,
    dedupeKey: `work-item:${item.projectId}:${itemKey}:taken_back:${by.slice(0, 200)}`,
  })
}

/** The requirements of the spec were approved: tells whoever builds an item of it that says something else now than when they began. */
export async function notifyReworded(tx: OrgTx, notifier: SpecsNotifier | undefined, actor: Pick<SpecsActor, 'userId'>, specId: string): Promise<void> {
  if (!notifier) return
  const items = (await rewordedToTell(tx, specId)).filter((item) => item.assigneeId !== actor.userId)
  if (items.length === 0) return
  const actorName = await displayName(tx, actor.userId)
  const together = tellTogether(notifier, ['itemKey'])
  for (const { projectId, projectKey, key, assigneeId, words } of items)
    await together.notifier.notify(tx, { type: 'specs.work_item.reworded', orgId: tx.orgId, recipients: [assigneeId], payload: { projectId, projectKey, itemKey: key, actorName }, actorId: actor.userId, dedupeKey: `work-item:${projectId}:${key}:reworded:${words}` })
  await together.send(tx)
}
