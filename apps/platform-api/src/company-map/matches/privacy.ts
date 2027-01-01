/**
 * ONE-3 (#2443) in exports. An organisation gets which matches ran, who started them, what came out in numbers, for which ones pairs are kept, and
 * what people said about doubtful ones (ONE-4). A person gets in `map-matches.json` which ones they started, whose pairs are kept with their rights, and what they said themselves. The keys of
 * the pairs are in neither: they belong to the sources.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'
import { MATCH_ORG_COLUMNS } from './export-columns.ts'

export const MATCH_EXPORT_PART = 'company-map-matches'
const PAGE = 500

type Row = Record<string, unknown>
const at = (after: Row | null, key = 'id') => (after?.[key] as string | undefined) ?? null

const FILES: Record<keyof typeof MATCH_ORG_COLUMNS, TableFile> = {
  company_match_runs: {
    columns: MATCH_ORG_COLUMNS.company_match_runs,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_match_runs')<Row>`
      select org_id, id, entry_id, from_connection_id, to_connection_id, why, person_id, state, kind, numbers, news, reason, details, tries, created_at, begun_at, ended_at from company_match_runs
      where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
  company_match_keeps: {
    columns: MATCH_ORG_COLUMNS.company_match_keeps,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_match_keeps')<Row>`
      select org_id, entry_id, from_connection_id, to_connection_id, person_id, since, paused, numbers, matched_at, full_at, next_at, lessons, taught_at, answers_since from company_match_keeps
      where org_id = ${tx.orgId} and (${at(after, 'entry_id')}::text is null or entry_id > ${at(after, 'entry_id')}::text) order by entry_id limit ${limit}`,
  },
  company_match_pairs: {
    columns: MATCH_ORG_COLUMNS.company_match_pairs,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_match_pairs')<Row>`
      select org_id, id, entry_id, result, pairs from company_match_pairs
      where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
  company_match_answers: {
    columns: MATCH_ORG_COLUMNS.company_match_answers,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_match_answers')<Row>`
      select org_id, id, entry_id, from_connection_id, to_connection_id, answer, was, sure, person_id, answered_at from company_match_answers
      where org_id = ${tx.orgId} and (${at(after)}::uuid is null or id > ${at(after)}::uuid) order by id limit ${limit}`,
  },
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [name, file] of Object.entries(FILES)) ctx.count(`${TABLE_COUNT}${name}`, await writeTableFile(ctx, name, file))
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('company_map.match_export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'company_map.match_export_orgs' },
  )
  const started: object[] = []
  const kept: object[] = []
  const said: object[] = []
  for (const { id: orgId } of orgs) {
    const pages: Array<[object[], (after: string | null) => Promise<Array<{ id: string }>>]> = [
      [started, (after) => ctx.db.withOrg(orgId, (tx) => tx.named('company_map.match_export_runs')<{ id: string }>`
        select org_id, id, entry_id, why, state, created_at, ended_at from company_match_runs
        where org_id = ${tx.orgId} and person_id = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`, { name: 'company_map.match_export_runs', userId: ctx.userId })],
      [said, (after) => ctx.db.withOrg(orgId, (tx) => tx.named('company_map.match_export_answers')<{ id: string }>`
        select org_id, id, entry_id, answer, answered_at from company_match_answers
        where org_id = ${tx.orgId} and person_id = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`, { name: 'company_map.match_export_answers', userId: ctx.userId })],
    ]
    for (const [into, page] of pages) {
      for (let after: string | null = null; ; ) {
        const rows = await page(after)
        into.push(...rows.map((row) => ({ ...row })))
        if (rows.length < PAGE) break
        after = rows.at(-1)!.id
      }
    }
    const rows = await ctx.db.withOrg(orgId, (tx) => tx.named('company_map.match_export_keeps')<Row>`
      select org_id, entry_id, since, paused from company_match_keeps where org_id = ${tx.orgId} and person_id = ${ctx.userId} order by entry_id`, { name: 'company_map.match_export_keeps', userId: ctx.userId })
    kept.push(...rows.map((row) => ({ ...row })))
  }
  ctx.archive.addRedactedJson('map-matches.json', { started, kept, said })
  ctx.count('mapMatches', started.length + kept.length + said.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerMatchExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', MATCH_EXPORT_PART, orgPart)
  registerExportPart('personal', MATCH_EXPORT_PART, minePart)
  isRegistered = true
}
