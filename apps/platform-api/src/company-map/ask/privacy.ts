/**
 * USE-10 (#2474) in exports. A person gets what they asked and how it was counted, in `map-questions.json`. An organisation gets who asked when, in which source and how it ended,
 * without the words: a question is its person's alone. What a source was asked stands in its record (`data_questions`). The columns are in export-columns.ts.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { MAP_ASK_ORG_COLUMNS } from './export-columns.ts'

export const MAP_ASK_EXPORT_PART = 'company-map-ask'
const PAGE = 500

const FILE: TableFile = {
  columns: MAP_ASK_ORG_COLUMNS.company_map_asked,
  page: (tx, after, limit) => tx.named('privacy.export_t_company_map_asked')<Record<string, unknown>>`
    select org_id, id, person_id, state, reasons, connection_id, model, rounds, usd::float8 as usd, created_at, ended_at from company_map_asked
    where org_id = ${tx.orgId} and not measured and (${(after?.id as string | undefined) ?? null}::uuid is null or id > ${(after?.id as string | undefined) ?? null}::uuid) order by id limit ${limit}`,
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  ctx.count(`${TABLE_COUNT}company_map_asked`, await writeTableFile(ctx, 'company_map_asked', FILE))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('map_ask.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'map_ask.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    for (let after: string | null = null; ; ) {
      const rows: Array<{ id: string }> = await ctx.db.withOrg(orgId, (tx) => tx.named('map_ask.export_mine')<{ id: string }>`
        select org_id, id, question, follows, state, reasons, plan, created_at from company_map_asked
        where org_id = ${tx.orgId} and person_id = ${ctx.userId} and not measured and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`, { name: 'map_ask.export_mine', userId: ctx.userId })
      mine.push(...rows.map((row) => ({ ...row })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson('map-questions.json', mine)
  ctx.count('mapQuestions', mine.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerMapAskExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', MAP_ASK_EXPORT_PART, orgPart)
  registerExportPart('personal', MAP_ASK_EXPORT_PART, minePart)
  isRegistered = true
}
