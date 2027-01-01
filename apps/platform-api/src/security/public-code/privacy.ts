/**
 * The check of public code in exports (SCN-7): `tables/public_code_settings.jsonl` and `tables/public_code_checks.jsonl` of an organisation, the checks of the
 * repositories that whoever asked may open. A person's own export has none: a check belongs to a branch and names nobody.
 */
import type { PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { openOf, type OpenRepositories } from '../findings/access.ts'
import { inOpenRepository } from '../findings/rows.ts'
import { PUBLIC_CODE_ORG_COLUMNS } from './export-columns.ts'
import { checkedRepositories } from './store.ts'

export const PUBLIC_CODE_EXPORT_PART = 'public_code'

type Row = Record<string, unknown>

const files = (open: OpenRepositories): Record<keyof typeof PUBLIC_CODE_ORG_COLUMNS, TableFile> => ({
  public_code_settings: {
    columns: PUBLIC_CODE_ORG_COLUMNS.public_code_settings,
    page: async (tx, after) => (after ? [] : tx.named('privacy.export_t_public_code_settings')<Row>`
      select org_id, is_on, rules, waits_for_check, allowed, service_address, service_agreed_by, service_agreed_at, service_problem, version, changed_by, changed_at from public_code_settings where org_id = ${tx.orgId}`),
  },
  public_code_checks: {
    columns: PUBLIC_CODE_ORG_COLUMNS.public_code_checks,
    exact: ['commit_sha'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_public_code_checks')<Row>`
      select t.org_id, t.id, t.repository_id, t.workspace_id, t.branch, t.commit_sha, t.pr_number, t.pr_url, t.state, t.whys, t.outcome, t.hits, t.lines, t.files, t.set_made, t.service, t.created_at, t.updated_at
      from public_code_checks t where t.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)} and (${(after?.id as string) ?? null}::uuid is null or t.id > ${(after?.id as string) ?? null}::uuid)
      order by t.id limit ${limit}`,
  },
})

async function orgPart(ctx: ExportPartContext, git: PersonAccessDeps['git']): Promise<void> {
  const orgId = ctx.orgId!
  const checked = await ctx.db.withOrg(orgId, checkedRepositories, { name: 'public_code.export_repositories' })
  const open = await openOf({ db: ctx.db, git, now: () => ctx.now.getTime() }, { orgId, userId: ctx.userId }, checked)
  for (const [table, file] of Object.entries(files(open))) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
  if (open.ids !== null) ctx.note(PUBLIC_CODE_EXPORT_PART, 'only the checks of repositories that the person who asked may open on the Git host, as the organisation says')
}

let isRegistered = false

/** Adds the part, once in a process (main.ts, at the start of the worker). */
export function registerPublicCodeExportPart(git: PersonAccessDeps['git']): void {
  if (isRegistered) return
  registerExportPart('org', PUBLIC_CODE_EXPORT_PART, (ctx) => orgPart(ctx, git))
  isRegistered = true
}
