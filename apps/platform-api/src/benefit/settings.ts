/**
 * What an organisation enters for the numbers (CTL-11, docs/cloud/benefit.md): how long one small pull request, and looking at one, takes a person, for the
 * calculation of the hours; and whether a list of single people is shown. When that is switched on, every member is told at once, and the page Usage and plan
 * says it to everybody for as long as it is so.
 */
import type { OrgTx } from '@nexgile/db'
import type { BenefitSettings } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { Notifier } from '../notifications/notify.ts'
import { newOrg, readOrg, type OrgRow } from './store.ts'

export const settingsOf = ({ requestMinutes, lookMinutes, peopleShown, version }: OrgRow): BenefitSettings => ({ requestMinutes, lookMinutes, peopleShown, version })

export type SettingsChange = Omit<BenefitSettings, 'version'> & { expectedVersion: number }

export async function changeSettings(tx: OrgTx, o: { notifier: Pick<Notifier, 'notify'>; now: Date; userId: string }, asked: SettingsChange): Promise<{ before: BenefitSettings; after: BenefitSettings }> {
  await newOrg(tx)
  const row = await readOrg(tx, true)
  const before = settingsOf(row)
  if (before.version !== asked.expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: before.version } })
  const { requestMinutes, lookMinutes, peopleShown } = asked
  if (requestMinutes === before.requestMinutes && lookMinutes === before.lookMinutes && peopleShown === before.peopleShown) return { before, after: before }
  const isNews = peopleShown && !before.peopleShown
  await tx.named('benefit.settings')`
    update benefit_orgs set request_minutes = ${requestMinutes}, look_minutes = ${lookMinutes}, people_shown = ${peopleShown}, version = version + 1, updated_by = ${o.userId}, updated_at = ${o.now},
      people_shown_at = case when not ${peopleShown}::boolean then null when people_shown then people_shown_at else ${o.now}::timestamptz end where org_id = ${tx.orgId}`
  const after = { requestMinutes, lookMinutes, peopleShown, version: before.version + 1 }
  if (isNews) {
    const members = await tx.named('benefit.everybody')<{ id: string }>`select user_id::text as id from memberships where org_id = ${tx.orgId}`
    const [by] = await tx.named('benefit.by')<{ name: string | null }>`select nullif(btrim(left(display_name, 200)), '') as name from users where id = ${o.userId}`
    await o.notifier.notify(tx, { type: 'benefit.people_shown', orgId: tx.orgId, recipients: members.map((m) => m.id), payload: { byName: by?.name ?? null }, actorId: o.userId, dedupeKey: `benefit.people_shown:${tx.orgId}:${after.version}` })
  }
  return { before, after }
}

/** Somebody wants everything from this day on worked out again. The earliest day of several that ask counts. */
export async function askCount(tx: OrgTx, from: string, now: Date): Promise<void> {
  await newOrg(tx)
  await tx.named('benefit.ask_count')`update benefit_orgs set asked_from = least(asked_from, ${from}::date), asked_at = ${now} where org_id = ${tx.orgId}`
}
