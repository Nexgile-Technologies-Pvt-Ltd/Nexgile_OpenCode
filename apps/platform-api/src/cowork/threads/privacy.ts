/**
 * DOR-1: the threads that work for a person and were started from outside the app, in their personal export: the part
 * `cowork_threads` writes `threads-from-outside.json`, with their titles, how each stands and what it reported last. What was asked,
 * and the messages, are forgotten as soon as the runner has them: they are in the workspace's own export of its chats. DOR-2: with the host
 * that hears of a thread's changes, and in `threads-from-outside-settings.json` the workspaces that the person named for service tokens and
 * the hosts that they allowed.
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal.cowork_threads` and the ones beside it (privacy/export-tables.ts), held equal to the data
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
  callback_host: string | null
}

interface Settings {
  tokenWorkspaces: Array<{ orgId: string; tokenId: string; workspaceId: string; namedAt: string }>
  callbackHosts: Array<{ orgId: string; host: string; addedAt: string }>
  closedDoors: Array<{ orgId: string; door: string; closedAt: string }>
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
  const settings: Settings = { tokenWorkspaces: [], callbackHosts: [], closedDoors: [] }
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('cowork.threads.export_mine')<Row>`
          select t.id, t.org_id, t.workspace_id, t.door, t.from_name, t.from_url, t.title, t.state, t.report, t.branch, t.pr_url, t.created_at, t.ended_at, b.host as callback_host
          from cowork_threads t left join cowork_thread_callbacks b on b.org_id = t.org_id and b.thread_id = t.id
          where t.org_id = ${tx.orgId} and t.acts_for = ${ctx.userId} order by t.created_at, t.id`,
        { name: 'cowork.threads.export', userId: ctx.userId },
      )),
    )
    const [named, hosts, doors] = await ctx.db.withOrg(
      org_id,
      async (tx) => [
        await tx.named('cowork.threads.export_token_workspaces')<{ token_id: string; workspace_id: string; named_at: Date }>`
          select token_id, workspace_id, named_at from api_token_workspaces where org_id = ${tx.orgId} and named_by = ${ctx.userId} order by token_id, workspace_id`,
        await tx.named('cowork.threads.export_callback_hosts')<{ host: string; created_at: Date }>`
          select host, created_at from cowork_callback_hosts where org_id = ${tx.orgId} and added_by = ${ctx.userId} order by host collate "C"`,
        await tx.named('cowork.threads.export_closed_doors')<{ door: string; closed_at: Date }>`
          select door, closed_at from cowork_closed_doors where org_id = ${tx.orgId} and closed_by = ${ctx.userId} order by door`,
      ] as const,
      { name: 'cowork.threads.export_settings', userId: ctx.userId },
    )
    settings.tokenWorkspaces.push(...named.map((r) => ({ orgId: org_id, tokenId: r.token_id, workspaceId: r.workspace_id, namedAt: new Date(r.named_at).toISOString() })))
    settings.callbackHosts.push(...hosts.map((r) => ({ orgId: org_id, host: r.host, addedAt: new Date(r.created_at).toISOString() })))
    settings.closedDoors.push(...doors.map((r) => ({ orgId: org_id, door: r.door, closedAt: new Date(r.closed_at).toISOString() })))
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
      toldTo: r.callback_host,
      createdAt: new Date(r.created_at).toISOString(),
      endedAt: r.ended_at ? new Date(r.ended_at).toISOString() : null,
    })),
  )
  ctx.count('cowork_threads', rows.length)
  ctx.archive.addRedactedJson('threads-from-outside-settings.json', settings)
  ctx.count('api_token_workspaces', settings.tokenWorkspaces.length)
  ctx.count('cowork_callback_hosts', settings.callbackHosts.length)
  ctx.count('cowork_closed_doors', settings.closedDoors.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerCoworkThreadsExportPart(): void {
  if (registered) return
  registerExportPart('personal', COWORK_THREADS_EXPORT_PART, coworkThreadsPart)
  registered = true
}
