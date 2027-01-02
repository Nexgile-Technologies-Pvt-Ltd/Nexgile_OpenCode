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
 *
 * When somebody has another name from today (../privacy/renamed.ts), the same notices get that name, and so do the emails that wait to be sent.
 */
import type { Db } from '@nexgile/db'
import { registerDeletionStep } from '../privacy/deletion-job.ts'
import { organisationsNaming, type Renamed } from '../privacy/person-name.ts'
import { registerRenameStep } from '../privacy/renamed.ts'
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

/**
 * Takes the name of `userId` out of the notices of others, in every organisation they are in or caused a notice in. Idempotent. Returns how many it changed.
 * With `renamed` it writes the new name there.
 */
export async function forgetNameInNotices(db: Db, userId: string, renamed?: Renamed): Promise<number> {
  let changed = 0
  for (const { orgId, name, shared } of await organisationsNaming(db, userId, renamed)) {
    const rows = await db.system(
      'privacy.deletion',
      (tx) => {
        const isTheirs = tx.fragment`(e.key = any(${FIELDS}::text[]) or e.key = 'by' and type = any(${WITH_BY}::text[])) and e.value = to_jsonb(${name}::text)`
        return tx.named('notifications.person_forget')<{ id: string }>`
          update notifications set payload = (
            select jsonb_object_agg(e.key, case when ${isTheirs} then coalesce(to_jsonb(${renamed?.now ?? null}::text), 'null'::jsonb) else e.value end)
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

/** Who did it stands beside the notice too, with the id of the person: in every organisation that they are in, whatever they were called then. */
async function renameActor(db: Db, userId: string, now: string): Promise<number> {
  const rows = await db.system(
    'privacy.deletion',
    (tx) => tx.named('notifications.actor_renamed')<{ id: string }>`
      update notifications n set actor_name = ${now} where n.actor_id = ${userId} and n.actor_name is distinct from ${now}
        and (exists (select 1 from memberships m where m.org_id = n.org_id and m.user_id = ${userId}) or exists (select 1 from org_guests g where g.org_id = n.org_id and g.user_id = ${userId}))
      returning n.id`,
    { name: 'notifications.actor_renamed' },
  )
  return rows.length
}

/** The emails that wait, for an hour or until the next morning. Those with data that only we can read are not looked at: they go out within a minute. */
async function renameInEmails(db: Db, userId: string, renamed: Renamed): Promise<number> {
  let changed = 0
  for (const { orgId, name, shared } of await organisationsNaming(db, userId, renamed)) {
    const rows = await db.system(
      'email.send',
      (tx) => {
        const isTheirs = tx.fragment`(e.key = any(${FIELDS}::text[]) or e.key = 'by' and o.template = any(${WITH_BY}::text[])) and e.value = to_jsonb(${name}::text)`
        return tx.named('notifications.emails_renamed')<{ id: string }>`
          update email_outbox o set data = (
            select jsonb_object_agg(e.key, case when ${isTheirs} then to_jsonb(${renamed.now}::text) else e.value end)
            from jsonb_each(o.data) e)
          where o.org_id = ${orgId} and o.status = 'pending' and o.data is not null
            and (${!shared} or exists (select 1 from notifications n where n.id = any(o.notification_ids) and n.actor_id = ${userId}))
            and exists (select 1 from jsonb_each(o.data) e where ${isTheirs})
          returning o.id`
      },
      { name: 'notifications.emails_renamed' },
    )
    changed += rows.length
  }
  return changed
}

/** Writes the name that `userId` has from today in the notices of others and in the emails that wait. The names first: who did it is where an older one is known from. */
export async function renameInNotices(db: Db, userId: string, renamed: Renamed): Promise<number> {
  const changed = (await forgetNameInNotices(db, userId, renamed)) + (await renameInEmails(db, userId, renamed))
  return changed + (await renameActor(db, userId, renamed.now))
}

let deletionRegistered = false

/** Adds `notifications.person` to the deletion job's steps for people, and its second half for another name; once per process (main.ts, the worker role). */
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
  registerRenameStep(NOTIFICATIONS_DELETION_STEP, renameInNotices)
  deletionRegistered = true
}
