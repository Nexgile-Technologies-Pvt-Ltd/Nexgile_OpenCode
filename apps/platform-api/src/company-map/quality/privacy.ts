/**
 * PRV-2 (#2477) in exports. An organisation gets its questions with their known answers, and what each measurement found: a verdict, and how it was counted. A person gets in `map-quality.json` the
 * questions that they wrote and the measurements that they started, without the known answers: those are values of a source that they may not be allowed to ask any more.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { QUALITY_ORG_COLUMNS } from './export-columns.ts'

export const QUALITY_EXPORT_PART = 'company-map-quality'
const PAGE = 500

type Row = Record<string, unknown>
const at = (after: Row | null, key = 'id') => (after?.[key] as string | undefined) ?? null

const FILES: Record<keyof typeof QUALITY_ORG_COLUMNS, TableFile> = {
  company_map_questions: {
    columns: QUALITY_ORG_COLUMNS.company_map_questions,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_questions')<Row>`
      select org_id, id, question, known, page_id, needs, revision, added_by, added_at, changed_at from company_map_questions
      where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
  company_map_measures: {
    columns: QUALITY_ORG_COLUMNS.company_map_measures,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_measures')<Row>`
      select org_id, id, why, person_id, state, ended, version, version_at, model, time_zone, created_at, ended_at from company_map_measures
      where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
  company_map_measured: {
    columns: QUALITY_ORG_COLUMNS.company_map_measured,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_measured')<Row>`
      select org_id, measure_id, question_id, question_revision, verdict, is_warned, is_worse, why, connection_id, plan, usd::float8 as usd, rounds, measured_at from company_map_measured
      where org_id = ${tx.orgId} and (${at(after, 'measure_id')}::uuid is null or (measure_id, question_id) > (${at(after, 'measure_id')}::uuid, ${at(after, 'question_id')}::uuid)) order by measure_id, question_id limit ${limit}`,
  },
  company_map_gates: {
    columns: QUALITY_ORG_COLUMNS.company_map_gates,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_gates')<Row>`
      select org_id, state, counts_version, model, person_id, measure_id, since, touched_at, not_measured, not_measured_at from company_map_gates
      where org_id = ${tx.orgId} and ${at(after, 'org_id')}::uuid is null limit ${limit}`,
  },
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [name, file] of Object.entries(FILES)) ctx.count(`${TABLE_COUNT}${name}`, await writeTableFile(ctx, name, file))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('map_quality.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'map_quality.export_orgs' },
  )
  const questions: object[] = []
  const measures: object[] = []
  for (const { id: orgId } of orgs) {
    for (let after: string | null = null; ; ) {
      const rows: Array<{ id: string }> = await ctx.db.withOrg(orgId, (tx) => tx.named('map_quality.export_questions')<{ id: string }>`
        select org_id, id, question, added_at, changed_at from company_map_questions
        where org_id = ${tx.orgId} and added_by = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`, { name: 'map_quality.export_questions', userId: ctx.userId })
      questions.push(...rows.map((row) => ({ ...row })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
    for (let after: string | null = null; ; ) {
      const rows: Array<{ id: string }> = await ctx.db.withOrg(orgId, (tx) => tx.named('map_quality.export_measures')<{ id: string }>`
        select org_id, id, why, state, model, created_at, ended_at from company_map_measures
        where org_id = ${tx.orgId} and person_id = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`, { name: 'map_quality.export_measures', userId: ctx.userId })
      measures.push(...rows.map((row) => ({ ...row })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson('map-quality.json', { questions, measures })
  ctx.count('mapQuality', questions.length + measures.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerQualityExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', QUALITY_EXPORT_PART, orgPart)
  registerExportPart('personal', QUALITY_EXPORT_PART, minePart)
  isRegistered = true
}
