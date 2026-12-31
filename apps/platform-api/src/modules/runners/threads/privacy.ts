/**
 * MCH-1: the machines of threads that a person started or asked to keep, in their personal export: the part `thread_machines`
 * writes `thread-machines.json`, one entry for each with its workspace, the thread's id and times. The organisation's export has
 * everybody's (privacy/export-tables.ts). The columns it carries are `EXPORTED_COLUMNS.personal.thread_machines`.
 */
import { registerExportPart, type ExportPartContext } from '../../../privacy/index.ts'

export const THREAD_MACHINES_EXPORT_PART = 'thread_machines'

interface Row {
  org_id: string
  parent_id: string
  thread_id: string
  is_starter: boolean
  is_keeper: boolean
  created_at: Date
  over_at: Date | null
  kept_at: Date | null
  gone_at: Date | null
}

const time = (at: Date | null) => (at ? new Date(at).toISOString() : null)

/** The part: the machines of the person, oldest first, organisation by organisation. */
export async function threadMachinesPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('runner_threads.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'runner_threads.export_orgs' },
  )
  const rows: Row[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('runner_threads.export_mine')<Row>`
          select org_id, parent_id, thread_id, started_by is not distinct from ${ctx.userId} as is_starter, kept_by is not distinct from ${ctx.userId} as is_keeper,
            created_at, over_at, kept_at, gone_at
          from thread_machines where org_id = ${tx.orgId} and (started_by = ${ctx.userId} or kept_by = ${ctx.userId}) order by created_at, workspace_id`,
        { name: 'runner_threads.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'thread-machines.json',
    rows.map((r) => ({
      orgId: r.org_id, workspaceId: r.parent_id, threadId: r.thread_id, startedByMe: r.is_starter, keptByMe: r.is_keeper,
      createdAt: time(r.created_at), overAt: time(r.over_at), keptAt: r.is_keeper ? time(r.kept_at) : null, goneAt: time(r.gone_at),
    })),
  )
  ctx.count('thread_machines', rows.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerThreadMachinesExportPart(): void {
  if (registered) return
  registerExportPart('personal', THREAD_MACHINES_EXPORT_PART, threadMachinesPart)
  registered = true
}
