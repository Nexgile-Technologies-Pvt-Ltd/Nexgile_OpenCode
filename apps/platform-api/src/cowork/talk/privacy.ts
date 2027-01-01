/** EVR-4 in a person's own export, `talk-days.json`: how long they talked with the agent on each day. The columns are `EXPORTED_COLUMNS.personal`. */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const TALK_EXPORT_PART = 'talk-days'

export async function talkPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('talk.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'talk.export_orgs' },
  )
  const days: object[] = []
  for (const { id } of orgs) {
    days.push(...(await ctx.db.withOrg(id, (tx) => tx.named('talk.export')<object>`
      select org_id, to_char(day, 'YYYY-MM-DD') as day, seconds, seen_at from talk_days where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by day`,
    { name: 'talk.export', userId: ctx.userId })))
  }
  ctx.archive.addRedactedJson('talk-days.json', { days })
  ctx.count(TALK_EXPORT_PART, days.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerTalkExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', TALK_EXPORT_PART, talkPart)
  isRegistered = true
}
