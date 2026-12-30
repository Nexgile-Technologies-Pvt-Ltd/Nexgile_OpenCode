/**
 * AUT-1 in a person's own export: `task-addresses.json`, the addresses they made for scheduled tasks and what they started again. The organisation's
 * export has everybody's, with what came in (privacy/export-cowork-tables.ts). The columns are `EXPORTED_COLUMNS.personal`.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { iso } from './store.ts'

export const TASK_ADDRESSES_EXPORT_PART = 'task_addresses'

interface Address {
  workspaceId: string
  taskId: string
  kind: string
  madeAt: Date
}
interface Again {
  workspaceId: string
  taskId: string
  againOf: number
  receivedAt: Date
}

export async function taskAddressesPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('cowork.task_export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'cowork.task_export_orgs' },
  )
  const addresses: object[] = []
  const again: object[] = []
  for (const { id: orgId } of orgs) {
    await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const made = await tx.named('cowork.task_export_addresses')<Address>`
          select workspace_id as "workspaceId", task_id as "taskId", kind, made_at as "madeAt" from cowork_task_starts where org_id = ${tx.orgId} and made_by = ${ctx.userId} order by made_at, id`
        const started = await tx.named('cowork.task_export_again')<Again>`
          select workspace_id as "workspaceId", task_id as "taskId", again_of as "againOf", received_at as "receivedAt" from cowork_task_messages
          where org_id = ${tx.orgId} and in_name_of = ${ctx.userId} and again_of is not null order by received_at, id`
        addresses.push(...made.map((a) => ({ orgId, workspaceId: a.workspaceId, taskId: a.taskId, kind: a.kind, madeAt: iso(a.madeAt) })))
        again.push(...started.map((m) => ({ orgId, workspaceId: m.workspaceId, taskId: m.taskId, message: m.againOf, at: iso(m.receivedAt) })))
      },
      { name: 'cowork.task_export', userId: ctx.userId },
    )
  }
  ctx.archive.addRedactedJson('task-addresses.json', { addresses, startedAgain: again })
  ctx.count(TASK_ADDRESSES_EXPORT_PART, addresses.length + again.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerTaskAddressesExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', TASK_ADDRESSES_EXPORT_PART, taskAddressesPart)
  isRegistered = true
}
