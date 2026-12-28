/**
 * "Not today" (SHL-3): an entry of "Waits for you" that a person put off is not in their list until their next day begins, on all of
 * their devices. The day is that of the device: at 23:59 it is a minute, at 00:01 the whole day. Nothing runs when it ends: a row
 * counts while its moment is still to come.
 */
import type { OrgTx } from '@nexgile/db'
import { dateInTimeZone, type ProjectWaitKind } from '@nexgile/platform-client'
import { dayAfter, startOfDay } from '../deputies/days.ts'

/** The first moment of the day after today, where the person is. */
export const nextDay = (now: number, timeZone: string): Date => startOfDay(dayAfter(dateInTimeZone(now, timeZone)), timeZone)

/** What the person put off in the project, by kind. */
export async function putOffs(tx: OrgTx, projectId: string, userId: string, now: Date): Promise<Map<ProjectWaitKind, string[]>> {
  const rows = await tx.named('specs.home.put_offs')<{ kind: ProjectWaitKind; id: string }>`
    select kind, subject_id::text as id from spec_put_offs where org_id = ${tx.orgId} and project_id = ${projectId} and user_id = ${userId} and until > ${now} order by kind, subject_id`
  const out = new Map<ProjectWaitKind, string[]>()
  for (const { kind, id } of rows) out.set(kind, [...(out.get(kind) ?? []), id])
  return out
}

/** Hides the entry until `until`, or shows it again. The rows of the person in this project whose day has come go with it. */
export async function putOff(tx: OrgTx, projectId: string, userId: string, entry: { kind: ProjectWaitKind; id: string }, until: Date | null, now: Date): Promise<void> {
  await tx.named('specs.home.put_offs_over')`
    delete from spec_put_offs where org_id = ${tx.orgId} and project_id = ${projectId} and user_id = ${userId}
      and (until <= ${now} or (${until === null}::boolean and kind = ${entry.kind} and subject_id = ${entry.id}))`
  if (until === null) return
  await tx.named('specs.home.put_off')`
    insert into spec_put_offs (org_id, project_id, user_id, kind, subject_id, until, created_at)
    values (${tx.orgId}, ${projectId}, ${userId}, ${entry.kind}, ${entry.id}, ${until}, ${now})
    on conflict (org_id, project_id, user_id, kind, subject_id) do update set until = excluded.until`
}
