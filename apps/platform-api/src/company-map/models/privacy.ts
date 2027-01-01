/**
 * DRF-4 (#2449) in exports. An organisation gets which models of other programs came into its map, from where, and what somebody said about a number that the map had already. A person gets
 * which ones they took in, in `map-models.json`, without the names: they can be those of sources that this person may not ask any more. The file of a model is kept nowhere, so it is in neither.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { MODELS_ORG_COLUMNS } from './export-columns.ts'

export const MODELS_EXPORT_PART = 'company-map-models'

const FILE: TableFile = {
  columns: MODELS_ORG_COLUMNS.company_map_models,
  page: (tx, after, limit) => tx.named('privacy.export_t_company_map_models')<Record<string, unknown>>`
    select org_id, name, format, came_from, repository_id, branch, path, commit_id, to_jsonb(sources) as sources, numbers_taken, numbers_left, choices, taken_by, taken_at from company_map_models
    where org_id = ${tx.orgId} and (${(after?.name as string | undefined) ?? null}::text is null or name > ${(after?.name as string | undefined) ?? null}::text collate "C") order by name limit ${limit}`,
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  ctx.count(`${TABLE_COUNT}company_map_models`, await writeTableFile(ctx, 'company_map_models', FILE))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('map_models.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'map_models.export_orgs' },
  )
  const mine: object[] = []
  // an organisation has at most 500 (store.ts)
  for (const { id: orgId } of orgs) {
    const rows = await ctx.db.withOrg(orgId, (tx) => tx.named('map_models.export_mine')<Record<string, unknown>>`
      select org_id, format, came_from, numbers_taken, numbers_left, taken_at from company_map_models where org_id = ${tx.orgId} and taken_by = ${ctx.userId} order by taken_at, name`, { name: 'map_models.export_mine' })
    mine.push(...rows.map((row) => ({ ...row })))
  }
  ctx.archive.addRedactedJson('map-models.json', mine)
  ctx.count('mapModels', mine.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerCompanyModelExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', MODELS_EXPORT_PART, orgPart)
  registerExportPart('personal', MODELS_EXPORT_PART, minePart)
  isRegistered = true
}
