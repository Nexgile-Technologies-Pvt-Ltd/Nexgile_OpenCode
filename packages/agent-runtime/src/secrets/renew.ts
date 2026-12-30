/**
 * The day by which a named secret should be renewed (TOL-1): the operators of the area read it 30, 7 and 1 days before on the page Problems, whoever has an alert
 * for what ends soon gets it there, and the history of the secret has it. docs/agents/named-secrets.md
 */
import type { Clock } from '../contracts/index.ts'
import { dayOf, hourOfDay } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { getArea, hasTrouble, holdSettings, settleTroubles, type Store } from '../store/index.ts'
import type { SecretSettings } from './named.ts'

/** So many days before, somebody hears of it, each time anew. */
export const RENEW_NOTICE_DAYS = [30, 7, 1] as const
/** As the page "Problems" has it. */
export const RENEW_TROUBLE = 'secret.renew_soon'

/** So many days are left until the end of this day of the calendar, as the area has it. 0: it is today. Fewer: it is over. */
export const daysUntil = (day: string, now: Date, timeZone: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${dayOf(now, timeZone)}T00:00:00Z`)) / 86_400_000)

/** `30`, `7`, `1`, or `0` when the day is over. Null: it is too early. */
export function noticeOf(days: number): number | null {
  if (days < 0) return 0
  return [...RENEW_NOTICE_DAYS].reverse().find((notice) => days <= notice) ?? null
}

export interface RenewDeps {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  /** Empty where the area has no named secrets, or the part is off. */
  settingsOf(areaId: string): SecretSettings
}

/** Looks at the days of the secrets of an area, once an hour. Several programs may do it at the same moment: each thing is said once. */
export async function tellSecretsToRenew({ store, clock, settingsOf }: RenewDeps, areaId: string): Promise<void> {
  const now = clock.now()
  const all = Object.entries(settingsOf(areaId)).flatMap(([name, { renewBy, ...more }]) => (renewBy === undefined ? [] : [{ name, renewBy, ...more }]))
  await store.inArea(areaId, async (tx) => {
    const { timeZone } = (await getArea(tx))!
    const near = all.flatMap(({ name, renewBy, title = name, owner }) => {
      const notice = noticeOf(daysUntil(renewBy, now, timeZone))
      if (notice === null) return []
      const message = `The secret "${title}" ${notice === 0 ? `should have been renewed by ${renewBy}` : `should be renewed by ${renewBy}`}.${owner === undefined ? '' : ` The role "${owner}" looks after it.`} Its page under "Secrets" shows who uses it, and tests the new value with each of them before it holds.`
      return [{ name, notice, renewBy, trouble: { code: RENEW_TROUBLE, about: { named: name, days: String(notice), until: hourOfDay(renewBy, 23, timeZone).toISOString(), ...(owner !== undefined && { owner }) }, message } }]
    })
    // two copies of the program would else both write it into the history
    if (near.length > 0) await holdSettings(tx)
    for (const { name, notice, renewBy, trouble } of near) {
      if (!(await hasTrouble(tx, trouble))) await addAreaEvent(tx, clock, { type: RENEW_TROUBLE, v: 1, actor: { kind: 'system' }, details: { named: name, days: notice, until: renewBy } })
    }
    await settleTroubles(tx, RENEW_TROUBLE, near.map(({ trouble: { about, message } }) => ({ about, message })), now, { firstWordsStay: true })
  }, 'named_secrets.renew')
}
