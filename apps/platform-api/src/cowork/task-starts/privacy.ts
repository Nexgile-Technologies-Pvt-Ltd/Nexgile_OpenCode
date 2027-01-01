/**
 * AUT-1 in a person's own export: `task-addresses.json`, the addresses they made for scheduled tasks, what they started again, the checks that
 * they set (AUT-4) and what they answered when one asked. The organisation's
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

interface Check {
  workspaceId: string
  taskId: string
  kind: string
  madeAt: Date
}
interface Decided {
  workspaceId: string
  taskId: string
  number: number | null
  state: string
  decidedAt: Date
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
  const checks: object[] = []
  const answered: object[] = []
  for (const { id: orgId } of orgs) {
    await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const made = await tx.named('cowork.task_export_addresses')<Address>`
          select workspace_id as "workspaceId", task_id as "taskId", kind, made_at as "madeAt" from cowork_task_starts where org_id = ${tx.orgId} and made_by = ${ctx.userId} order by made_at, id`
        const started = await tx.named('cowork.task_export_again')<Again>`
          select workspace_id as "workspaceId", task_id as "taskId", again_of as "againOf", received_at as "receivedAt" from cowork_task_messages
          where org_id = ${tx.orgId} and in_name_of = ${ctx.userId} and again_of is not null order by received_at, id`
        const checked = await tx.named('cowork.task_export_checks')<Check>`
          select workspace_id as "workspaceId", task_id as "taskId", kind, made_at as "madeAt" from cowork_task_checks where org_id = ${tx.orgId} and made_by = ${ctx.userId} order by made_at, workspace_id, task_id`
        const decided = await tx.named('cowork.task_export_answers')<Decided>`
          select workspace_id as "workspaceId", task_id as "taskId", number, state, decided_at as "decidedAt" from cowork_task_messages
          where org_id = ${tx.orgId} and decided_by = ${ctx.userId} and decided_at is not null order by decided_at, id`
        addresses.push(...made.map((a) => ({ orgId, workspaceId: a.workspaceId, taskId: a.taskId, kind: a.kind, madeAt: iso(a.madeAt) })))
        again.push(...started.map((m) => ({ orgId, workspaceId: m.workspaceId, taskId: m.taskId, message: m.againOf, at: iso(m.receivedAt) })))
        checks.push(...checked.map((c) => ({ orgId, workspaceId: c.workspaceId, taskId: c.taskId, kind: c.kind, savedAt: iso(c.madeAt) })))
        answered.push(...decided.map((m) => ({ orgId, workspaceId: m.workspaceId, taskId: m.taskId, message: m.number, state: m.state, at: iso(m.decidedAt) })))
      },
      { name: 'cowork.task_export', userId: ctx.userId },
    )
  }
  ctx.archive.addRedactedJson('task-addresses.json', { addresses, startedAgain: again, checks, answered })
  ctx.count(TASK_ADDRESSES_EXPORT_PART, addresses.length + again.length + checks.length + answered.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerTaskAddressesExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', TASK_ADDRESSES_EXPORT_PART, taskAddressesPart)
  isRegistered = true
}
