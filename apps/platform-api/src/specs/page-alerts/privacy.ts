/**
 * Alerts of a page and personal data (OPS-07, QAL-1). Whoever told the person who looks after a page about an alert reads "You told Kim" there,
 * with the name of that day (`spec_alert_answers.told_name`; several names when nobody looks after the page), as long as the page is there. When
 * Kim's account is deleted, the step `page_alerts.person` takes the name out: without any name left it reads "You told the person who looks after
 * it", as for somebody without a name. Where another member or guest is called the same it stays, for the row does not say whom of the two it means.
 * When Kim has another name from today (../../privacy/renamed.ts), that one stands there.
 */
import type { Db } from '@nexgile/db'
import { registerDeletionStep } from '../../privacy/deletion-job.ts'
import { organisationsNaming, type Renamed } from '../../privacy/person-name.ts'
import { registerRenameStep } from '../../privacy/renamed.ts'
import { TOLD_CHARS } from './answers.ts'

export const PAGE_ALERTS_DELETION_STEP = 'page_alerts.person'

/** The names of whom somebody told, as service.ts joins and cuts them, without `name` or with `now` in its place; null when none is left. */
export function toldWithout(told: string, name: string, now?: string): string | null {
  const last = told.lastIndexOf(', ') + 2
  // the last of a list that was too long ends in the middle
  const isCut = told.length >= TOLD_CHARS && last > 1 && name.startsWith(told.slice(last))
  if (now !== undefined) return [...`, ${isCut ? told.slice(0, last) + name : told}, `.replaceAll(`, ${name}, `, () => `, ${now}, `).slice(2, -2)].slice(0, TOLD_CHARS).join('')
  const whole = isCut ? told.slice(0, last - 2) : told
  let names = `, ${whole}, `
  while (names.includes(`, ${name}, `)) names = names.replace(`, ${name}, `, () => ', ')
  return names.slice(2, -2) || null
}

/** Takes the name of `userId` out of the alerts that others told them about, or writes the new one there. Idempotent. Returns how many it changed. */
export async function forgetNameInAlerts(db: Db, userId: string, renamed?: Renamed): Promise<number> {
  let changed = 0
  for (const { orgId, name, shared } of await organisationsNaming(db, userId, renamed)) {
    if (shared) continue
    changed += await db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('specs.alerts.told_naming')<{ id: string; told: string }>`
          select id, told_name as told from spec_alert_answers
          where org_id = ${orgId} and told_name is not null and (position(${name} in told_name) > 0 or length(told_name) >= ${TOLD_CHARS}) for update`
        let of = 0
        for (const { id, told } of rows) {
          const without = toldWithout(told, name, renamed?.now)
          if (without === told) continue
          await tx.named('specs.alerts.told_forget')`update spec_alert_answers set told_name = ${without} where org_id = ${orgId} and id = ${id}`
          of += 1
        }
        return of
      },
      { name: 'specs.alerts.told_forget' },
    )
  }
  return changed
}

let deletionRegistered = false

/** Adds `page_alerts.person` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerPageAlertsDeletionStep(): void {
  if (deletionRegistered) return
  registerDeletionStep(
    PAGE_ALERTS_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      return { alerts_changed: await forgetNameInAlerts(ctx.deps.db, ctx.request.subjectId) }
    },
    { subjects: ['user'] },
  )
  registerRenameStep(PAGE_ALERTS_DELETION_STEP, forgetNameInAlerts)
  deletionRegistered = true
}
