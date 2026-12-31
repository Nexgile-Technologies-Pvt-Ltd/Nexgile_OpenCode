/**
 * Who hears of a branch that somebody brings into another one (BLD-9, docs/agents/bring-into.md#who-is-told), in the app and by email. Each notice is written
 * in the transaction of its step, so a step that is refused or fails tells nobody.
 *
 * - One that waits: everybody whose yes makes true what is not true yet, the same people whom the page names. After something newer they hear again, because
 *   what they said before does not hold any more. When a yes leaves something open that other people can say, those hear of it then.
 * - What became of it: whoever asked. When it ended or somebody brought it back, whoever had said yes too.
 *
 * A notice names the project, the two branches and who did it. What somebody wrote and what changes is on the page, which also shows how it stands by now.
 */
import type { OrgTx } from '@nexgile/db'
import type { NotificationPayload } from '../../notifications/catalogue.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { findProject } from '../projects/store.ts'
import { namesOf } from '../releases/store.ts'
import type { PromotionRow } from './store.ts'

type Env = { notifier: Notifier }
type Told = Pick<PromotionRow, 'id' | 'projectId' | 'sourceName' | 'targetName'>
export type PromotionOutcome = NotificationPayload<'studio.promotion.decided'>['what']

async function about(tx: OrgTx, by: string | null, row: Told): Promise<NotificationPayload<'studio.promotion.waits'>> {
  return {
    projectId: row.projectId, promotionId: row.id, name: (await findProject(tx, row.projectId))?.title ?? '', from: row.sourceName, into: row.targetName,
    actorName: by === null ? null : (await namesOf(tx, [by])).get(by) ?? null,
  }
}

/** It waits for these people. What they have not read of it yet is said by this one. */
export async function tellThoseWhoCan(env: Env, tx: OrgTx, by: string, row: Told, people: readonly string[]): Promise<void> {
  if (people.length === 0) return
  await env.notifier.notify(tx, {
    type: 'studio.promotion.waits', orgId: tx.orgId, recipients: people, actorId: by, payload: await about(tx, by, row),
    outdates: { types: ['studio.promotion.waits'], field: 'promotionId', value: row.id },
  })
}

/** What became of it. `by`: null when it happened at the host. */
export async function tellWhoeverAsked(env: Env, tx: OrgTx, by: string | null, row: Told & Pick<PromotionRow, 'askedBy' | 'sourceVersion' | 'answers'>, what: PromotionOutcome): Promise<void> {
  const isAnswer = what === 'yes' || what === 'no'
  const people = [row.askedBy, ...(isAnswer ? [] : row.answers.flatMap(({ userId, said }) => (said === 'yes' ? [userId] : [])))]
  await env.notifier.notify(tx, {
    type: 'studio.promotion.decided', orgId: tx.orgId, recipients: [...new Set(people.filter((id) => id !== null))], actorId: by,
    // the same press twice tells once, and a yes to something newer is another one
    dedupeKey: `studio:promotion:${what}:${row.id}${isAnswer ? `:${row.sourceVersion}:${by}` : ''}`, payload: { ...(await about(tx, by, row)), what },
  })
}
