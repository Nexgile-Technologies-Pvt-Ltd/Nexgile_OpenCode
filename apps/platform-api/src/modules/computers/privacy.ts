/** CLI-7 in a person's own export, `computers.json`: the computers whose folders they let the cloud use. The columns are `EXPORTED_COLUMNS.personal`. */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const COMPUTERS_EXPORT_PART = 'computers'

export async function computersPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('computers.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'computers.export_orgs' },
  )
  const computers: object[] = []
  for (const { id } of orgs) {
    computers.push(...(await ctx.db.withOrg(id, (tx) => tx.named('computers.export')<object>`
      select org_id, id, name, system, may_write, may_run, created_at, shared_at, until, used_at, ended_at, end_reason from computers where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by created_at, id`,
    { name: 'computers.export', userId: ctx.userId })))
  }
  ctx.archive.addRedactedJson('computers.json', { computers })
  ctx.count(COMPUTERS_EXPORT_PART, computers.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerComputersExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', COMPUTERS_EXPORT_PART, computersPart)
  isRegistered = true
}
