/**
 * The searches in exports (SCN-2). `tables/code_searches.jsonl` and `tables/code_search_settings.jsonl` of an organisation hold them for the repositories that whoever asked may open;
 * `code-searches.json` of a person holds those that they started. What a search found is in the list of findings (security/findings/privacy.ts). The parts that agents
 * read are left out: they are notes on the way, and go after a month.
 *
 * The columns are in `EXPORTED_COLUMNS` (privacy/export-tables.ts), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts.
 */
import type { PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { openRepositories, type OpenRepositories } from '../findings/access.ts'
import { inOpenRepository } from '../findings/rows.ts'
import { SEARCH_ORG_COLUMNS } from './export-columns.ts'

export const SEARCH_EXPORT_PART = 'code_searches'
const MINE_FILE = 'code-searches.json'
const PAGE = 1_000

type Row = Record<string, unknown>

const files = (open: OpenRepositories): Record<string, TableFile> => ({
  code_searches: {
    columns: SEARCH_ORG_COLUMNS.code_searches,
    exact: ['commit_sha', 'since_sha'],
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_code_searches')<Row>`
      select t.org_id, t.id, t.repository_id, t.search, t.scope, t.trigger, t.requested_by, t.branch, t.commit_sha, t.since_sha, t.status, t.step, t.reason, t.limit_usd::float8 as limit_usd, t.estimate_usd::float8 as estimate_usd,
        t.expected_usd::float8 as expected_usd, t.cost_usd::float8 as cost_usd, t.input_tokens::float8 as input_tokens, t.output_tokens::float8 as output_tokens, t.model, t.facts, t.picture, t.notes, t.counts, t.not_read,
        t.worked_ms::float8 as worked_ms, t.created_at, t.started_at, t.updated_at, t.finished_at
      from code_searches t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${(after?.id as string) ?? null}::uuid is null or t.id > ${(after?.id as string) ?? null}::uuid)
      order by t.id limit ${limit}`,
  },
  code_search_settings: {
    columns: SEARCH_ORG_COLUMNS.code_search_settings,
    page: (tx, after, limit) => tx.named('privacy.export_t_code_search_settings')<Row>`
      select t.org_id, t.repository_id, t.search, t.at_night, t.each_month, t.before_version, t.version_branches, t.time_zone, t.limit_usd::float8 as limit_usd, t.night_limit_usd::float8 as night_limit_usd, t.notes, t.next_at,
        t.version_due_at, t.version_due_branch, t.version, t.changed_by, t.changed_at
      from code_search_settings t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)}
        and (${(after?.repository_id as string) ?? null}::uuid is null or (t.repository_id, t.search) > (${(after?.repository_id as string) ?? null}::uuid, ${(after?.search as string) ?? null}))
      order by t.repository_id, t.search limit ${limit}`,
  },
})

async function orgPart(ctx: ExportPartContext, git: PersonAccessDeps['git']): Promise<void> {
  const open = await openRepositories({ db: ctx.db, git, now: () => ctx.now.getTime() }, { orgId: ctx.orgId!, userId: ctx.userId })
  for (const [table, file] of Object.entries(files(open))) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
  if (open.ids !== null) ctx.note(SEARCH_EXPORT_PART, 'only the searches of repositories that the person who asked may open on the Git host, as the organisation says')
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('code_search.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'code_search.export_orgs' },
  )
  const mine: Row[] = []
  for (const { id: orgId } of orgs) {
    for (let after: string | null = null; ; ) {
      const page: Row[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('code_search.export_mine')<Row>`
          select org_id, id, repository_id, search, scope, trigger, requested_by, branch, commit_sha, since_sha, status, step, reason, limit_usd::float8 as limit_usd, estimate_usd::float8 as estimate_usd,
            expected_usd::float8 as expected_usd, cost_usd::float8 as cost_usd, input_tokens::float8 as input_tokens, output_tokens::float8 as output_tokens, model, worked_ms::float8 as worked_ms, created_at, started_at,
            updated_at, finished_at
          from code_searches where org_id = ${tx.orgId} and requested_by = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`,
        { name: 'code_search.export_mine' },
      )
      mine.push(...page)
      if (page.length < PAGE) break
      after = page.at(-1)!.id as string
    }
  }
  ctx.archive.addRedactedJson(MINE_FILE, mine)
  ctx.count('codeSearches', mine.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerSearchExportParts(git: PersonAccessDeps['git']): void {
  if (isRegistered) return
  registerExportPart('org', SEARCH_EXPORT_PART, (ctx) => orgPart(ctx, git))
  registerExportPart('personal', SEARCH_EXPORT_PART, minePart)
  isRegistered = true
}
