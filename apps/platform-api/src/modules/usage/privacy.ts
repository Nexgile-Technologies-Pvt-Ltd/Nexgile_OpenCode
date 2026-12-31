/**
 * CTL-12: what a person used, in their personal export: the part `own_use` writes `what-i-used.json`, one entry for each day (UTC), chat, kind of work and
 * model, with what it cost, how long agents worked, what the chat is called, and the thread and the project it belongs to; also a chat that is kept by its name
 * and cost nothing yet. The organisation's export has everybody's rows (privacy/export-tables.ts).
 * CTL-2: `asked-for-more.json` beside it: each request for more of a budget, with the person's reason and what was said.
 * The columns it carries are `EXPORTED_COLUMNS.personal.spend_entries`, `.spend_places` and `.spend_requests`.
 */
import { registerExportPart, type ExportPartContext } from '../../privacy/index.ts'
import { toUsd } from './budget-rules.ts'

export const OWN_USE_EXPORT_PART = 'own_use'

interface Row {
  day: string
  /** Null: a chat that is known by its name only. */
  work: string | null
  model: string | null
  workspace_id: string | null
  session_id: string | null
  thread_id: string | null
  project: string | null
  title: string | null
  microusd: number
  ms: number
}

interface Asked {
  scope: string
  work: string
  period: string
  amount: number
  until_at: Date
  reason: string
  state: string
  granted: number | null
  by_rule: boolean
  decided_at: Date | null
  created_at: Date
}

/** The part: the first day first, organisation by organisation. */
export async function ownUsePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('own_use.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'own_use.export_orgs' },
  )
  const all: object[] = []
  const asked: object[] = []
  for (const { org_id } of orgs) {
    const rows = await ctx.db.withOrg(
      org_id,
      (tx) => tx.named('own_use.export_mine')<Row>`
        select coalesce(e.day, (p.at at time zone 'UTC')::date)::text as day, e.work, e.model, coalesce(e.workspace_id, p.workspace_id)::text as workspace_id, coalesce(e.session_id, p.session_id) as session_id,
          coalesce(p.thread_id, e.thread_id) as thread_id, p.runner_project_id as project, p.title, coalesce(e.microusd, 0)::float8 as microusd, coalesce(e.ms, 0)::float8 as ms
        from (
          select (at at time zone 'UTC')::date as day, work, model, workspace_id, session_id, max(thread_id) as thread_id, sum(microusd) as microusd, sum(work_ms) as ms
          from spend_entries where org_id = ${tx.orgId} and user_id = ${ctx.userId} group by 1, 2, 3, 4, 5
        ) e full join (select * from spend_places where org_id = ${tx.orgId} and user_id = ${ctx.userId}) p on p.workspace_id = e.workspace_id and p.session_id = e.session_id
        order by 1, 4, 5, 2, 3`,
      { name: 'own_use.export', userId: ctx.userId },
    )
    all.push(
      ...rows.map((r) => ({
        orgId: org_id, day: r.day, work: r.work, model: r.model, workspaceId: r.workspace_id, sessionId: r.session_id, threadId: r.thread_id, project: r.project,
        chat: r.title, usedUsd: toUsd(r.microusd), seconds: Math.round(r.ms / 1000),
      })),
    )
    const requests = await ctx.db.withOrg(
      org_id,
      (tx) => tx.named('own_use.export_asked')<Asked>`
        select scope, work, period, amount_microusd::float8 as amount, until_at, reason, state, granted_microusd::float8 as granted, by_rule, decided_at, created_at
        from spend_requests where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by created_at, id`,
      { name: 'own_use.export', userId: ctx.userId },
    )
    asked.push(
      ...requests.map((r) => ({
        orgId: org_id, askedAt: r.created_at.toISOString(), budget: r.scope, work: r.work, period: r.period, moreUsd: toUsd(r.amount), until: r.until_at.toISOString(), reason: r.reason,
        state: r.state, givenUsd: r.granted === null ? null : toUsd(r.granted), byRule: r.by_rule, answeredAt: r.decided_at?.toISOString() ?? null,
      })),
    )
  }
  ctx.archive.addRedactedJson('what-i-used.json', all)
  ctx.archive.addRedactedJson('asked-for-more.json', asked)
  ctx.count('spend_entries', all.length)
  ctx.count('spend_requests', asked.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerOwnUseExportPart(): void {
  if (registered) return
  registerExportPart('personal', OWN_USE_EXPORT_PART, ownUsePart)
  registered = true
}
