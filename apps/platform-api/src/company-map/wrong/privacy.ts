/**
 * DRF-5 (#2450) in exports. An organisation gets the answers that somebody called wrong, with what people said of them and what became of it. A person gets in `wrong-answers.json` what they said
 * themselves, with the number that they wrote down.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { WRONG_ORG_COLUMNS } from './export-columns.ts'

export const WRONG_EXPORT_PART = 'company-map-wrong-answers'
const PAGE = 500

type Row = Record<string, unknown>
const at = (after: Row | null) => (after?.id as string | undefined) ?? null

const FILES: Record<keyof typeof WRONG_ORG_COLUMNS, TableFile> = {
  company_wrong_answers: {
    columns: WRONG_ORG_COLUMNS.company_wrong_answers,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_wrong_answers')<Row>`
      select org_id, id, question, connection_id, plan, needs, state, cause, reason, sentence, entry, change, time_zone, looker_id, model, usd::float8 as usd, rounds, created_at, looked_at, proposed_at, ended_at, ended_by from company_wrong_answers
      where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
  company_wrong_said: {
    columns: WRONG_ORG_COLUMNS.company_wrong_said,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_wrong_said')<Row>`
      select org_id, id, wrong_id, person_id, about_kind, about_id, question, said, right_is, right_row, at from company_wrong_said
      where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [name, file] of Object.entries(FILES)) ctx.count(`${TABLE_COUNT}${name}`, await writeTableFile(ctx, name, file))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('map_wrong.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'map_wrong.export_orgs' },
  )
  const said: object[] = []
  for (const { id: orgId } of orgs) {
    for (let after: string | null = null; ; ) {
      const rows: Array<{ id: string }> = await ctx.db.withOrg(orgId, (tx) => tx.named('map_wrong.export_said')<{ id: string }>`
        select org_id, id, about_kind, about_id, question, said, right_is, right_row, at from company_wrong_said
        where org_id = ${tx.orgId} and person_id = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`, { name: 'map_wrong.export_said', userId: ctx.userId })
      said.push(...rows.map((row) => ({ ...row })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson('wrong-answers.json', { said })
  ctx.count('wrongAnswers', said.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerWrongExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', WRONG_EXPORT_PART, orgPart)
  registerExportPart('personal', WRONG_EXPORT_PART, minePart)
  isRegistered = true
}
