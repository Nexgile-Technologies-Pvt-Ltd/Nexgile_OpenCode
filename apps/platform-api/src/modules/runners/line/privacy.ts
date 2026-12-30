/**
 * TIM-4: what a person asked for that needed a workspace, in their personal export: the part `workspace_line` writes
 * `workspace-requests.json`, one entry for each request of the last 30 days with its kind and times. The organisation's export has everybody's
 * (privacy/export-tables.ts). The columns it carries are `EXPORTED_COLUMNS.personal.workspace_line`.
 */
import { registerExportPart, type ExportPartContext } from '../../../privacy/index.ts'

export const WORKSPACE_LINE_EXPORT_PART = 'workspace_line'

interface Row {
  org_id: string
  project_id: string | null
  kind: string
  state: string
  asked_at: Date
  started_at: Date | null
  ended_at: Date | null
}

const time = (at: Date | null) => (at ? new Date(at).toISOString() : null)

/** The part: the requests of the person, oldest first, organisation by organisation. */
export async function workspaceLinePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('runner_line.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'runner_line.export_orgs' },
  )
  const rows: Row[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('runner_line.export_mine')<Row>`
          select org_id, project_id, kind, state, asked_at, started_at, ended_at from workspace_line
          where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by asked_at, id`,
        { name: 'runner_line.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'workspace-requests.json',
    rows.map((r) => ({ orgId: r.org_id, projectId: r.project_id, kind: r.kind, state: r.state, askedAt: time(r.asked_at), startedAt: time(r.started_at), endedAt: time(r.ended_at) })),
  )
  ctx.count('workspace_line', rows.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerWorkspaceLineExportPart(): void {
  if (registered) return
  registerExportPart('personal', WORKSPACE_LINE_EXPORT_PART, workspaceLinePart)
  registered = true
}
