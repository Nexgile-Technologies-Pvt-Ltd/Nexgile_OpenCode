/**
 * DOR-1: the threads that work for a person and were started from outside the app, in their personal export: the part
 * `cowork_threads` writes `threads-from-outside.json`, with their titles, how each stands and what it reported last. What was asked,
 * and the messages, are forgotten as soon as the runner has them: they are in the workspace's own export of its chats.
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal.cowork_threads` (privacy/export-tables.ts), held equal to the data
 * inventory by privacy/__tests__/export.test.ts. When an account is deleted, its threads stop and stay with their workspace,
 * without the person.
 */
import { registerExportPart, type ExportPartContext } from '../../privacy/index.ts'

export const COWORK_THREADS_EXPORT_PART = 'cowork_threads'

interface Row {
  id: string
  org_id: string
  workspace_id: string
  door: string
  from_name: string | null
  from_url: string | null
  title: string
  state: string
  report: string | null
  branch: string | null
  pr_url: string | null
  created_at: Date
  ended_at: Date | null
}

export async function coworkThreadsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('cowork.threads.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'cowork.threads.export_orgs' },
  )
  const rows: Row[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('cowork.threads.export_mine')<Row>`
          select id, org_id, workspace_id, door, from_name, from_url, title, state, report, branch, pr_url, created_at, ended_at from cowork_threads
          where org_id = ${tx.orgId} and acts_for = ${ctx.userId} order by created_at, id`,
        { name: 'cowork.threads.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'threads-from-outside.json',
    rows.map((r) => ({
      id: r.id,
      orgId: r.org_id,
      workspaceId: r.workspace_id,
      door: r.door,
      from: r.from_name,
      fromUrl: r.from_url,
      title: r.title,
      state: r.state,
      report: r.report,
      branch: r.branch,
      pullRequest: r.pr_url,
      createdAt: new Date(r.created_at).toISOString(),
      endedAt: r.ended_at ? new Date(r.ended_at).toISOString() : null,
    })),
  )
  ctx.count('cowork_threads', rows.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerCoworkThreadsExportPart(): void {
  if (registered) return
  registerExportPart('personal', COWORK_THREADS_EXPORT_PART, coworkThreadsPart)
  registered = true
}
