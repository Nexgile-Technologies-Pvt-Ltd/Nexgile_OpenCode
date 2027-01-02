/**
 * DRF-1 (#2446) in exports. An organisation gets which drafts an agent made, over which sources, what they cost, what it asked and what it wrote. A person gets in `map-drafts.json` which ones they
 * started and which questions they answered. What was found in between is in neither: it is gone when a run ends.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { DRAFT_ORG_COLUMNS } from './export-columns.ts'

export const DRAFT_EXPORT_PART = 'company-map-drafts'
const PAGE = 500

type Row = Record<string, unknown>
const at = (after: Row | null, key: string) => (after?.[key] as string | undefined) ?? null

const FILES: Record<keyof typeof DRAFT_ORG_COLUMNS, TableFile> = {
  company_draft_runs: {
    columns: DRAFT_ORG_COLUMNS.company_draft_runs,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_draft_runs')<Row>`
      select org_id, id, person_id, about, model, most_usd, usd, tokens_in, tokens_out, asked_model, asked_sources, state, why, steps, left_out, open_points, numbers, created_at, begun_at, worked_ms, ended_at from company_draft_runs
      where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  company_draft_sources: {
    columns: DRAFT_ORG_COLUMNS.company_draft_sources,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_draft_sources')<Row>`
      select org_id, run_id, place, source_key, connection_id from company_draft_sources
      where org_id = ${tx.orgId} and (${at(after, 'run_id')}::uuid is null or (run_id, source_key) > (${at(after, 'run_id')}::uuid, ${at(after, 'source_key')}::text)) order by run_id, source_key limit ${limit}`,
  },
  // the sentences that it took out of a document stand in the entries
  company_draft_papers: {
    columns: DRAFT_ORG_COLUMNS.company_draft_papers,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_draft_papers')<Row>`
      select org_id, run_id, file_id, place, state, dated::text as dated, used, dropped, newer from company_draft_papers
      where org_id = ${tx.orgId} and (${at(after, 'run_id')}::uuid is null or (run_id, file_id) > (${at(after, 'run_id')}::uuid, ${at(after, 'file_id')}::uuid)) order by run_id, file_id limit ${limit}`,
  },
  company_draft_questions: {
    columns: DRAFT_ORG_COLUMNS.company_draft_questions,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_draft_questions')<Row>`
      select org_id, run_id, id, place, asks, question, asked_at, answer, answered_by, answered_at from company_draft_questions
      where org_id = ${tx.orgId} and (${at(after, 'run_id')}::uuid is null or (run_id, id) > (${at(after, 'run_id')}::uuid, ${at(after, 'id')}::uuid)) order by run_id, id limit ${limit}`,
  },
  company_draft_entries: {
    columns: DRAFT_ORG_COLUMNS.company_draft_entries,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_draft_entries')<Row>`
      select org_id, run_id, kind, entry_id, part, title, place, written_at from company_draft_entries
      where org_id = ${tx.orgId} and (${at(after, 'run_id')}::uuid is null or (run_id, kind, entry_id) > (${at(after, 'run_id')}::uuid, ${at(after, 'kind')}::text, ${at(after, 'entry_id')}::text)) order by run_id, kind, entry_id limit ${limit}`,
  },
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [name, file] of Object.entries(FILES)) ctx.count(`${TABLE_COUNT}${name}`, await writeTableFile(ctx, name, file))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('company_map.draft_export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'company_map.draft_export_orgs' },
  )
  const started: object[] = []
  const answered: object[] = []
  for (const { id: orgId } of orgs) {
    for (let after: string | null = null; ; ) {
      const rows: Array<{ id: string }> = await ctx.db.withOrg(orgId, (tx) => tx.named('company_map.draft_export_runs')<{ id: string }>`
        select org_id, id, about, model, most_usd, state, created_at, ended_at from company_draft_runs
        where org_id = ${tx.orgId} and person_id = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`, { name: 'company_map.draft_export_runs', userId: ctx.userId })
      started.push(...rows.map((row) => ({ ...row })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
    for (let after: string | null = null; ; ) {
      const rows: Array<{ id: string }> = await ctx.db.withOrg(orgId, (tx) => tx.named('company_map.draft_export_answers')<{ id: string }>`
        select org_id, run_id, id, answer, answered_at from company_draft_questions
        where org_id = ${tx.orgId} and answered_by = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`, { name: 'company_map.draft_export_answers', userId: ctx.userId })
      answered.push(...rows.map((row) => ({ ...row })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson('map-drafts.json', { started, answered })
  ctx.count('mapDrafts', started.length + answered.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerDraftExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', DRAFT_EXPORT_PART, orgPart)
  registerExportPart('personal', DRAFT_EXPORT_PART, minePart)
  isRegistered = true
}
