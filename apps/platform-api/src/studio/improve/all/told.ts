/**
 * How each person hears of findings, and what an organisation has fixed for everybody (EVA-8, docs/agents/improve.md#messages). The ways of a message are the
 * switches of the page of notices (`notification_preferences`), so a person sees the same here and there. When the message of the day comes, and whether it is about all
 * agents, stands in `studio_finding_choices`.
 */
import type { OrgTx } from '@nexgile/db'
import type {  StudioFindingNews, StudioFindingsTold, StudioToldFix, StudioToldSet, StudioToldWays } from '@nexgile/platform-client'
import type { AuditSink } from '../../../audit/sink.ts'
import { type Who } from '../../../authz/own-roles.ts'
import { memberAllows } from '../../../authz/policy.ts'
import { ApiError } from '../../../http/errors.ts'
import type { NotificationChannel, NotificationType } from '../../../notifications/catalogue.ts'
import { channelEnabled, preferencesFor, writePreferences, type PreferenceRow } from '../../../notifications/preferences.ts'
import type { StudioActor } from '../../projects/service.ts'
import { isTimeZone, wrongZone } from '../days.ts'
import { chatJson } from './chats.ts'
import { listChats } from './chats-store.ts'
import * as db from './digest-store.ts'

export const TYPES = {
  critical: 'studio.finding.critical', back: 'studio.finding.back', given: 'studio.finding.given', digest: 'studio.findings.digest',
} as const satisfies Record<StudioFindingNews, NotificationType>
const NEWS = Object.keys(TYPES) as StudioFindingNews[]
const WAYS = [['inApp', 'in_app'], ['email', 'email']] as const satisfies ReadonlyArray<readonly [keyof StudioToldWays, NotificationChannel]>

export interface ToldEnv {
  now(): number
  audit: AuditSink
}
type Person = StudioActor & { userId: string }

const byNews = <T>(of: (news: StudioFindingNews) => T): Record<StudioFindingNews, T> => ({ critical: of('critical'), back: of('back'), given: of('given'), digest: of('digest') })

export async function toldPage(tx: OrgTx, userId: string, who: Who): Promise<StudioFindingsTold> {
  const rows = new Map<StudioFindingNews, PreferenceRow[]>()
  for (const news of NEWS) rows.set(news, await preferencesFor(tx, [userId], TYPES[news]))
  const own = byNews((news): StudioToldWays => {
    const mine = rows.get(news)!.filter(({ isFixed }) => !isFixed)
    return { inApp: channelEnabled(TYPES[news], 'in_app', tx.orgId, mine), email: channelEnabled(TYPES[news], 'email', tx.orgId, mine) }
  })
  const isFixed = (news: StudioFindingNews, channel: NotificationChannel): boolean => rows.get(news)!.some((row) => row.isFixed && row.channel === channel)
  const { every, atHour, timeZone, ofAll, version } = (await db.readChoice(tx, userId)) ?? db.USUAL
  return {
    mine: { ...own, digest: { ...own.digest, every, atHour, timeZone }, ofAll, version },
    fixed: byNews((news) => ({ inApp: isFixed(news, 'in_app'), email: isFixed(news, 'email') })),
    chats: (await listChats(tx)).map(chatJson), maySet: memberAllows(who, 'studio.runtime.manage'),
  }
}

/** `isEmailOn`: an email was turned on now, so whoever wanted none at all before wants some again. */
export async function setTold(env: ToldEnv, tx: OrgTx, actor: Person, who: Who, { version, ofAll, ...set }: StudioToldSet): Promise<{ told: StudioFindingsTold; isEmailOn: boolean }> {
  const { every, atHour, timeZone } = set.digest
  if (!isTimeZone(timeZone)) throw wrongZone('body.digest.timeZone')
  const now = new Date(env.now())
  const before = (await toldPage(tx, actor.userId, who)).mine
  const wanted = NEWS.flatMap((news) => WAYS.filter(([way]) => before[news][way] !== set[news][way]).map(([way, channel]) => ({ type: TYPES[news], channel, enabled: set[news][way] })))
  const isSame = wanted.length === 0 && before.ofAll === ofAll && before.digest.every === every && before.digest.atHour === atHour && before.digest.timeZone === timeZone
  // pressed twice, or in two tabs
  if (isSame && before.version >= version) return { told: await toldPage(tx, actor.userId, who), isEmailOn: false }
  if (before.version !== version || !(await db.putChoice(tx, actor.userId, { every, atHour, timeZone, ofAll, version }, now))) {
    throw new ApiError('conflict', 'You have changed this somewhere else in the meantime. Look at it again.', { details: { reason: 'changed', version: before.version } })
  }
  const changed = await writePreferences(tx, actor.userId, tx.orgId, wanted, now)
  if (changed.length > 0) {
    await env.audit.record({
      action: 'notification.preferences_changed', orgId: tx.orgId, actor: actor.audit, target: { type: 'user', id: actor.userId }, outcome: 'success', ...actor.meta,
      details: { changes: changed.map(({ type, channel, enabled }) => ({ type, channel, enabled })) },
    }, tx)
  }
  return { told: await toldPage(tx, actor.userId, who), isEmailOn: changed.some(({ channel, enabled }) => channel === 'email' && enabled) }
}

/**
 * What everybody hears whom it is for, whatever they have chosen. Turned off here, each person's own choice holds again. `was`: what the person saw. What
 * they left as it was stays as it is now, so two people who change different ones at the same time keep both.
 */
export async function fixTold(env: ToldEnv, tx: OrgTx, actor: Person, who: Who, { was, ...set }: StudioToldFix): Promise<StudioFindingsTold> {
  const now = new Date(env.now())
  await tx.named('studio.findings.rules_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-finding-rules:${tx.orgId}`}, 0))`
  const { fixed: before } = await toldPage(tx, actor.userId, who)
  const wanted = (news: StudioFindingNews, way: keyof StudioToldWays): boolean => (was && was[news][way] === set[news][way] ? before : set)[news][way]
  let isChanged = false
  for (const news of NEWS) {
    for (const [way, channel] of WAYS) {
      if (before[news][way] === wanted(news, way)) continue
      isChanged = true
      if (wanted(news, way)) await tx.named('studio.findings.rule_put')`insert into notification_rules (org_id, type, channel, set_by, set_at) values (${tx.orgId}, ${TYPES[news]}, ${channel}, ${actor.userId}, ${now}) on conflict do nothing`
      else await tx.named('studio.findings.rule_delete')`delete from notification_rules where org_id = ${tx.orgId} and type = ${TYPES[news]} and channel = ${channel}`
    }
  }
  if (isChanged) {
    await env.audit.record({
      action: 'studio.findings.told_fixed', orgId: tx.orgId, actor: actor.audit, target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...actor.meta,
      details: { fixed: NEWS.flatMap((news) => WAYS.filter(([way]) => wanted(news, way)).map(([, channel]) => `${news}:${channel}` as const)) },
    }, tx)
  }
  return toldPage(tx, actor.userId, who)
}
