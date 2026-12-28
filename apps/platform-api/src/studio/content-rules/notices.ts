/**
 * Who hears of a version of the organisation's content rules (SAF-1), in the app and by email. Each notice is written in the transaction of its
 * step, so a step that is refused or fails tells nobody. It names the number of the version and who did it, and never a word of a rule.
 */
import type { OrgTx } from '@nexgile/db'
import type { NotificationPayload } from '../../notifications/catalogue.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { namesOf } from '../releases/store.ts'
import type { RulesActor } from './env.ts'
import type { RulesRow } from './store.ts'

type Env = Pick<ReleaseEnv, 'notifier' | 'now'>
const about = async (tx: OrgTx, actor: RulesActor, { number }: RulesRow): Promise<NotificationPayload<'studio.rules.waits'>> => ({ number, actorName: (await namesOf(tx, [actor.userId])).get(actor.userId) ?? null })
/** A draft can be asked for again after somebody took it back or said no, and the number of one that was thrown away comes again. */
const keyOf = (env: Env, what: string, row: RulesRow): string => `studio:rules:${what}:${row.id}:${env.now()}`

/** Somebody asks for the approval: `others` are the people who may give it. */
export async function tellWaits(env: Env, tx: OrgTx, actor: RulesActor, row: RulesRow, others: readonly string[]): Promise<void> {
  await env.notifier.notify(tx, { type: 'studio.rules.waits', orgId: tx.orgId, recipients: others, actorId: actor.userId, dedupeKey: keyOf(env, 'waits', row), payload: await about(tx, actor, row) })
}

/** What became of it: to everybody who wrote in it, to whoever asked, and to whoever had approved it. */
export async function tellDecided(env: Env, tx: OrgTx, actor: RulesActor, row: RulesRow, what: NotificationPayload<'studio.rules.decided'>['what']): Promise<void> {
  const people = [...new Set([...row.writtenBy, row.askedBy, row.approvedBy])].filter((id) => id !== null)
  await env.notifier.notify(tx, { type: 'studio.rules.decided', orgId: tx.orgId, recipients: people, actorId: actor.userId, dedupeKey: keyOf(env, what, row), payload: { ...(await about(tx, actor, row)), what } })
}
