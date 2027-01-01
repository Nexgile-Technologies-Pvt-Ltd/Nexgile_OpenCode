/**
 * The numbers that show whether it helps in exports (CTL-11). Of an organisation: what it entered, and the facts of its pull requests, from which the sums are
 * made. Not whose they were, and not the sums by group: that would be the list of single people, and the numbers of groups of under five, that the page does not
 * show. Of a person: `benefit-days.json`, `benefit-pull-requests.json` and `benefit-threads.json`, what is counted of them.
 */
import type { OrgTx } from '@nexgile/db'
import { TABLE_COUNT, type TableFile, writeTableFile } from '../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'
import { BENEFIT_ORG_COLUMNS } from './export-columns.ts'

export const BENEFIT_EXPORT_PART = 'benefit'
const PAGE = 1_000

type Row = Record<string, unknown>

const FILES: Record<keyof typeof BENEFIT_ORG_COLUMNS, TableFile> = {
  benefit_orgs: {
    columns: BENEFIT_ORG_COLUMNS.benefit_orgs,
    page: async (tx, after) => after ? [] : tx.named('privacy.export_t_benefit_orgs')<Row>`
      select org_id, request_minutes, look_minutes, people_shown, people_shown_at, version, updated_by, updated_at, time_zone, began_on::text as began_on, counted_until::text as counted_until, counted_at from benefit_orgs where org_id = ${tx.orgId}`,
  },
  benefit_requests: {
    columns: BENEFIT_ORG_COLUMNS.benefit_requests,
    exact: ['merge_commit'],
    page: (tx, after, limit) => tx.named('privacy.export_t_benefit_requests')<Row>`
      select org_id, repository_id, number, state, made_by, work, to_jsonb(threads) as threads, opened_at, ended_at, is_changed, to_jsonb(takes_back) as takes_back, to_jsonb(takes_back_commits) as takes_back_commits, merge_commit, cost_microusd::float8 as cost_microusd
      from benefit_requests where org_id = ${tx.orgId} and (${(after?.repository_id as string | undefined) ?? null}::uuid is null or (repository_id, number) > (${(after?.repository_id as string | undefined) ?? null}::uuid, ${(after?.number as number | undefined) ?? 0}::int))
      order by repository_id, number limit ${limit}`,
  },
}

/** `cursor` orders the rows of one table, and is not written. */
interface Part {
  file: string
  count: string
  page: (tx: OrgTx, userId: string, after: string | null) => Promise<Array<Row & { cursor: string }>>
}

const PARTS: readonly Part[] = [
  {
    file: 'benefit-days.json', count: 'benefitDays',
    page: (tx, userId, after) => tx.named('benefit.export_days')<Row & { cursor: string }>`
      select id::text as cursor, day::text as day, place as "group", thread, work, microusd::float8 / 1000000 as usd from benefit_days where org_id = ${tx.orgId} and user_id = ${userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`,
  },
  {
    file: 'benefit-pull-requests.json', count: 'benefitPullRequests',
    page: (tx, userId, after) => tx.named('benefit.export_requests')<Row & { cursor: string }>`
      select repository_id::text || ' ' || number as cursor, repository_id as "repositoryId", number, state, made_by as "madeBy", work, place as "group", opened_at as "openedAt", ended_at as "endedAt" from benefit_requests
      where org_id = ${tx.orgId} and user_id = ${userId} and (${after}::text is null or (repository_id, number) > (split_part(${after}::text, ' ', 1)::uuid, split_part(${after}::text, ' ', 2)::int)) order by repository_id, number limit ${PAGE}`,
  },
  {
    file: 'benefit-threads.json', count: 'benefitThreads',
    page: (tx, userId, after) => tx.named('benefit.export_threads')<Row & { cursor: string }>`
      select workspace_id::text || ' ' || thread as cursor, workspace_id as "workspaceId", thread, ended_at as "endedAt", place as "group", repository_id as "repositoryId", work from benefit_threads
      where org_id = ${tx.orgId} and user_id = ${userId} and (${after}::text is null or (workspace_id, thread) > (split_part(${after}::text, ' ', 1)::uuid, substr(${after}::text, 38))) order by workspace_id, thread limit ${PAGE}`,
  },
]

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [table, file] of Object.entries(FILES)) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
}

export async function personalPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('benefit.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'benefit.export_orgs' },
  )
  for (const { file, count, page } of PARTS) {
    const mine: object[] = []
    for (const { id: orgId } of orgs) {
      for (let after: string | null = null; ; ) {
        const rows = await ctx.db.withOrg(orgId, (tx) => page(tx, ctx.userId, after), { name: 'benefit.export' })
        mine.push(...rows.map(({ cursor: _, ...row }) => ({ orgId, ...row })))
        if (rows.length < PAGE) break
        after = rows.at(-1)!.cursor
      }
    }
    ctx.archive.addRedactedJson(file, mine)
    ctx.count(count, mine.length)
  }
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerBenefitExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', BENEFIT_EXPORT_PART, orgPart)
  registerExportPart('personal', BENEFIT_EXPORT_PART, personalPart)
  isRegistered = true
}
