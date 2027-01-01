/**
 * CMP-6 (#2438) in exports. An organisation gets what became of each note and each term, beside the notes and the terms themselves (data-connections/privacy.ts, specs). A person gets when they
 * decided or asked about one, in `map-notes.json`, without the words of somebody else and without the entry: it can be one that this person may not see any more.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { NOTES_ORG_COLUMNS } from './export-columns.ts'

export const NOTES_EXPORT_PART = 'company-map-notes'

const FILE: TableFile = {
  columns: NOTES_ORG_COLUMNS.company_map_notes,
  page: (tx, after, limit) => tx.named('privacy.export_t_company_map_notes')<Record<string, unknown>>`
    select org_id, id, note_id, term_id, became, reason, kind, entry_id, place, differs_by, read_version, entry_digest, by_model, read_at, decided_by, decided_at, asked_by, asked_at, version from company_map_notes
    where org_id = ${tx.orgId} and (${(after?.id as string | undefined) ?? null}::uuid is null or id > ${(after?.id as string | undefined) ?? null}::uuid) order by id limit ${limit}`,
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  ctx.count(`${TABLE_COUNT}company_map_notes`, await writeTableFile(ctx, 'company_map_notes', FILE))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('map_notes.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'map_notes.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    const rows = await ctx.db.withOrg(orgId, (tx) => tx.named('map_notes.export_mine')<Record<string, unknown>>`
      select org_id, case when decided_by = ${ctx.userId} then became end as decided, case when decided_by = ${ctx.userId} then decided_at end as decided_at, case when asked_by = ${ctx.userId} then asked_at end as asked_at
      from company_map_notes where org_id = ${tx.orgId} and (decided_by = ${ctx.userId} or asked_by = ${ctx.userId}) order by id`, { name: 'map_notes.export_mine' })
    mine.push(...rows.map((row) => ({ ...row })))
  }
  ctx.archive.addRedactedJson('map-notes.json', mine)
  ctx.count('mapNotes', mine.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerCompanyNoteExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', NOTES_EXPORT_PART, orgPart)
  registerExportPart('personal', NOTES_EXPORT_PART, minePart)
  isRegistered = true
}
