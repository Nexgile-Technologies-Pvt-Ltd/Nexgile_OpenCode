/**
 * The sources of the company map in exports (CMP-3). An organisation gets the list: what each source is called, its key, its ways, who is responsible and who sees it, and what
 * somebody said not to be the same. A person gets those that they are responsible for or brought into the list, in `company-sources.json`. What is in a source is not in it: that is read
 * there again; and neither is the secret of the marks.
 *
 * The columns are in `EXPORTED_COLUMNS` (privacy/export-tables.ts), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { SOURCES_ORG_COLUMNS } from './export-columns.ts'

export const SOURCES_EXPORT_PART = 'company_sources'
const MINE_FILE = 'company-sources.json'

type Row = Record<string, unknown>
const at = (after: Row | null, key = 'id') => (after ? (after[key] as string) : null)

const FILES: Record<string, TableFile> = {
  company_sources: {
    columns: SOURCES_ORG_COLUMNS.company_sources,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_sources')<Row>`
      select t.id, t.org_id, t.name, t.about, t.system, t.owner_id, t.audience, t.into_id, t.version, t.created_by, t.created_at, t.updated_at
      from company_sources t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  company_source_people: {
    columns: SOURCES_ORG_COLUMNS.company_source_people,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_source_people')<Row>`
      select org_id, source_id, user_id from company_source_people
      where org_id = ${tx.orgId} and (${at(after, 'source_id')}::uuid is null or (source_id, user_id) > (${at(after, 'source_id')}::uuid, ${at(after, 'user_id')}::uuid)) order by source_id, user_id limit ${limit}`,
  },
  company_source_keys: {
    columns: SOURCES_ORG_COLUMNS.company_source_keys,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_source_keys')<Row>`
      select org_id, key, source_id from company_source_keys where org_id = ${tx.orgId} and (${at(after, 'key')}::text is null or key > ${at(after, 'key')}::text) order by key limit ${limit}`,
  },
  company_source_ways: {
    columns: SOURCES_ORG_COLUMNS.company_source_ways,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_source_ways')<Row>`
      select t.id, t.org_id, t.source_id, t.kind, t.connection_id, t.runtime_id, t.area, t.connection, t.name, t.created_by, t.created_at
      from company_source_ways t where t.org_id = ${tx.orgId} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  company_sources_apart: {
    columns: SOURCES_ORG_COLUMNS.company_sources_apart,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_sources_apart')<Row>`
      select org_id, one, other, said_by, said_at from company_sources_apart
      where org_id = ${tx.orgId} and (${at(after, 'one')}::text is null or (one, other) > (${at(after, 'one')}::text, ${at(after, 'other')}::text)) order by one, other limit ${limit}`,
  },
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [table, file] of Object.entries(FILES)) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('company_sources.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'company_sources.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    const rows = await ctx.db.withOrg(
      orgId,
      (tx) => tx.named('company_sources.export_mine')<{ name: string; about: string; system: string; isResponsible: boolean; isMadeByMe: boolean }>`
        select name, about, system, owner_id is not distinct from ${ctx.userId}::uuid as "isResponsible", created_by is not distinct from ${ctx.userId}::uuid as "isMadeByMe" from company_sources
        where org_id = ${tx.orgId} and (owner_id = ${ctx.userId} or created_by = ${ctx.userId}) order by id`,
      { name: 'company_sources.export_mine' },
    )
    mine.push(...rows.map((row) => ({ orgId, ...row })))
  }
  ctx.archive.addRedactedJson(MINE_FILE, mine)
  ctx.count('companySources', mine.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerSourcesExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', SOURCES_EXPORT_PART, orgPart)
  registerExportPart('personal', SOURCES_EXPORT_PART, minePart)
  isRegistered = true
}
