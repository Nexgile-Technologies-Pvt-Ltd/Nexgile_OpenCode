/**
 * Notices and personal data (OPS-07, QAL-1). What a person got goes with their account, by the rows. What *others* got names them, though:
 * the payload of a notice holds the name of whoever did it, asked, stands in for somebody, or was given it, as it was then (`actorName`,
 * `personName`, `standsInFor`, …).
 *
 * When OPS-07 deletes a person's account, the deletion step `notifications.person` takes that name out of them, so the notice says
 * "somebody", as it does for a name it never knew. A payload has the name only, not whose it is: where another member or guest of the
 * organisation is called the same, only the notices that the person caused change (`actor_id`), so that nobody else loses their name.
 * It runs before the person leaves their organisations, which say where to look. Emails and messages on
 * phones need no such step: what they were written from is emptied after 7 days at the latest (email-data.ts, push/jobs.ts), and an
 * account goes after 7 days.
 */
import type { Db } from '@nexgile/db'
import { registerDeletionStep } from '../privacy/deletion-job.ts'
import { organisationsNaming } from '../privacy/person-name.ts'
import type { NotificationType } from './catalogue.ts'

export const NOTIFICATIONS_DELETION_STEP = 'notifications.person'

/** The fields of a payload that hold the name of a person. `catalogue.test.ts` keeps every other field whose name ends the same in its own list. */
export const PERSON_NAME_FIELDS = [
  'actorName',
  'byName',
  'deciderName',
  'deputyName',
  'guestName',
  'inviterName',
  'memberName',
  'ownerName',
  'personName',
  'requestedByName',
  'standsInFor',
  'toName',
] as const

/** The messages whose `by` is a name (USE-6: who watches the number). In others, `by` is a word of ours. `catalogue.test.ts` finds one that is missing here. */
export const NAMED_BY = ['company_map.number_told'] as const satisfies readonly NotificationType[]

const FIELDS = `{${PERSON_NAME_FIELDS.join(',')}}`
const WITH_BY = `{${NAMED_BY.join(',')}}`

/** Takes the name of `userId` out of the notices of others, in every organisation they are in or caused a notice in. Idempotent. Returns how many it changed. */
export async function forgetNameInNotices(db: Db, userId: string): Promise<number> {
  let changed = 0
  for (const { orgId, name, shared } of await organisationsNaming(db, userId)) {
    const rows = await db.system(
      'privacy.deletion',
      (tx) => {
        const isTheirs = tx.fragment`(e.key = any(${FIELDS}::text[]) or e.key = 'by' and type = any(${WITH_BY}::text[])) and e.value = to_jsonb(${name}::text)`
        return tx.named('notifications.person_forget')<{ id: string }>`
          update notifications set payload = (
            select jsonb_object_agg(e.key, case when ${isTheirs} then 'null'::jsonb else e.value end)
            from jsonb_each(payload) e)
          where org_id = ${orgId} and (${!shared} or actor_id = ${userId})
            and exists (select 1 from jsonb_each(payload) e where ${isTheirs})
          returning id`
      },
      { name: 'notifications.person_forget' },
    )
    changed += rows.length
  }
  return changed
}

let deletionRegistered = false

/** Adds `notifications.person` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerNotificationsDeletionStep(): void {
  if (deletionRegistered) return
  registerDeletionStep(
    NOTIFICATIONS_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      return { notices_changed: await forgetNameInNotices(ctx.deps.db, ctx.request.subjectId) }
    },
    { subjects: ['user'] },
  )
  deletionRegistered = true
}
