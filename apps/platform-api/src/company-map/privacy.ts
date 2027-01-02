/**
 * The company map in exports (CMP-1). An organisation gets the whole of it: every entry as it is written, every text that counted and in which versions, which place works with it, what was decided by whom, and what changed in a source for it. A
 * person gets what they decided themselves, in `company-map-decisions.json`, by the id of the entry: its name can be one that they may not see any more. In `company-map-tokens.json` are the numbers
 * that they chose for API tokens, which ask them in this person's name (USE-9).
 *
 * What is worked out of the texts for the lists (words, names, which sources somebody has to be allowed to ask) is in no export. Nothing of a source is in the map, and so nothing in here.
 */
import { TABLE_COUNT, type TableFile, writeTableFile } from '../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'
import { COMPANY_MAP_ORG_COLUMNS as COLUMNS } from './export-columns.ts'

export const COMPANY_MAP_EXPORT_PART = 'company_map'
const DECISIONS_FILE = 'company-map-decisions.json'
const TOKENS_FILE = 'company-map-tokens.json'

type Row = Record<string, unknown>
const at = (after: Row | null, key: string) => (after ? (after[key] as string) : null)
const number = (after: Row | null, key: string) => (after ? (after[key] as number) : null)

export const COMPANY_MAP_FILES: Record<string, TableFile> = {
  company_maps: {
    columns: COLUMNS.company_maps,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_maps')<Row>`
      select org_id, version, version_at, people_for_final, other_tools from company_maps where org_id = ${tx.orgId} and ${after === null} limit ${limit}`,
  },
  company_map_entries: {
    columns: COLUMNS.company_map_entries,
    // its digest is what people approved
    exact: ['content'],
    // an entry can have 4 MB
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_entries')<Row>`
      select org_id, kind, entry_id, state, revision, content, digest, about, counts_from, title, owner, area, risk, rank, alone, counts, leaving, beside, to_jsonb(sources) as sources, updated_at
      from company_map_entries where org_id = ${tx.orgId} and (${at(after, 'kind')}::text is null or (kind, entry_id) > (${at(after, 'kind')}::text, ${at(after, 'entry_id')}::text collate "C"))
      order by kind, entry_id limit ${limit}`,
  },
  company_map_texts: {
    columns: COLUMNS.company_map_texts,
    exact: ['content'],
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_texts')<Row>`
      select org_id, kind, entry_id, from_version, to_version, state, revision, content, digest, about, valid_from::text as valid_from, valid_until::text as valid_until, title, owner, area, risk, rank, alone, to_jsonb(sources) as sources, updated_at
      from company_map_texts where org_id = ${tx.orgId}
        and (${at(after, 'kind')}::text is null or (kind, entry_id, from_version) > (${at(after, 'kind')}::text, ${at(after, 'entry_id')}::text collate "C", ${number(after, 'from_version')}::int))
      order by kind, entry_id, from_version limit ${limit}`,
  },
  company_map_versions: {
    columns: COLUMNS.company_map_versions,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_versions')<Row>`
      select org_id, version, decision, made_by, made_at, entries, note from company_map_versions where org_id = ${tx.orgId} and version > ${number(after, 'version') ?? 0}::int order by version limit ${limit}`,
  },
  company_map_uses: {
    columns: COLUMNS.company_map_uses,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_uses')<Row>`
      select org_id, part, target_id, kind, entry_id, version_at, used_at from company_map_uses where org_id = ${tx.orgId}
        and (${at(after, 'part')}::text is null or (part, target_id, kind, entry_id) > (${at(after, 'part')}::text, ${at(after, 'target_id')}::text, ${at(after, 'kind')}::text, ${at(after, 'entry_id')}::text collate "C"))
      order by part, target_id, kind, entry_id limit ${limit}`,
  },
  company_map_decisions: {
    columns: COLUMNS.company_map_decisions,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_decisions')<Row>`
      select id, org_id, kind, entry_id, decision, digest, digest_after, revision, person_id, decided_at, note, version
      from company_map_decisions where org_id = ${tx.orgId} and (${at(after, 'id')}::uuid is null or id > ${at(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // DRF-3: on which documents of Knowledge the entries rest
  company_map_papers: {
    columns: COLUMNS.company_map_papers,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_papers')<Row>`
      select org_id, ref, file_id, read_version, looked_at, dated::text as dated from company_map_papers where org_id = ${tx.orgId}
        and (${at(after, 'file_id')}::uuid is null or (file_id, ref) > (${at(after, 'file_id')}::uuid, ${at(after, 'ref')}::text)) order by file_id, ref limit ${limit}`,
  },
  // CMP-8: of an entry that is right there is nothing to tell but when somebody looked
  company_map_watched: {
    columns: COLUMNS.company_map_watched,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_watched')<Row>`
      select org_id, kind, entry_id, source, digest, right_at, state, until, found_at, changes, answers
      from company_map_watched where org_id = ${tx.orgId}
        and (${at(after, 'kind')}::text is null or (kind, entry_id, source) > (${at(after, 'kind')}::text, ${at(after, 'entry_id')}::text collate "C", ${at(after, 'source')}::text))
      order by kind, entry_id, source limit ${limit}`,
  },
  // and how many keys of an entry find their partner in another source, and how many rows have a word of the map: numbers, and the names of tables
  company_map_key_counts: {
    columns: COLUMNS.company_map_key_counts,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_key_counts')<Row>`
      select org_id, kind, entry_id, digest, pairs, words, counted_at, fields, fields_at from company_map_key_counts where org_id = ${tx.orgId}
        and (${at(after, 'kind')}::text is null or (kind, entry_id) > (${at(after, 'kind')}::text, ${at(after, 'entry_id')}::text collate "C"))
      order by kind, entry_id limit ${limit}`,
  },
  // USE-9: which repository the map has as its home. What its files say stands in the repository
  company_map_homes: {
    columns: COLUMNS.company_map_homes,
    page: (tx, after, limit) => tx.named('privacy.export_t_company_map_homes')<Row>`
      select org_id, repository_id, branch, folder, chosen_by, chosen_at, commit_id, came_at, looked_at, request from company_map_homes where org_id = ${tx.orgId} and ${after === null} limit ${limit}`,
  },
  api_token_numbers: {
    columns: COLUMNS.api_token_numbers,
    page: (tx, after, limit) => tx.named('privacy.export_t_api_token_numbers')<Row>`
      select org_id, token_id, number_id, to_jsonb(split_by) as split_by, named_by, named_at from api_token_numbers
      where org_id = ${tx.orgId} and (${at(after, 'token_id')}::uuid is null or (token_id, number_id) > (${at(after, 'token_id')}::uuid, ${at(after, 'number_id')}::text collate "C"))
      order by token_id, number_id limit ${limit}`,
  },
}

async function orgPart(ctx: ExportPartContext): Promise<void> {
  for (const [table, file] of Object.entries(COMPANY_MAP_FILES)) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
}

interface Decided {
  kind: string
  entry: string
  decision: string
  at: Date
  note: string
  version: number | null
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('company_map.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'company_map.export_orgs' },
  )
  const mine: object[] = []
  const ofTokens: object[] = []
  for (const { id: orgId } of orgs) {
    const rows = await ctx.db.withOrg(
      orgId,
      (tx) => tx.named('company_map.export_mine')<Decided>`
        select kind, entry_id as entry, decision, decided_at as at, note, version from company_map_decisions where org_id = ${tx.orgId} and person_id = ${ctx.userId} order by decided_at, id`,
      { name: 'company_map.export_mine' },
    )
    mine.push(...rows.map(({ at: when, ...decided }) => ({ orgId, ...decided, at: when.toISOString() })))
    const chosen = await ctx.db.withOrg(
      orgId,
      (tx) => tx.named('company_map.export_token_numbers')<{ token: string; number: string; by: string[]; at: Date }>`
        select token_id as token, number_id as number, to_jsonb(split_by) as by, named_at as at from api_token_numbers where org_id = ${tx.orgId} and named_by = ${ctx.userId} order by token_id, number_id`,
      { name: 'company_map.export_token_numbers' },
    )
    ofTokens.push(...chosen.map(({ at: when, ...one }) => ({ orgId, ...one, at: when.toISOString() })))
  }
  ctx.archive.addRedactedJson(DECISIONS_FILE, mine)
  ctx.count('companyMapDecisions', mine.length)
  ctx.archive.addRedactedJson(TOKENS_FILE, ofTokens)
  ctx.count('companyMapTokenNumbers', ofTokens.length)
}

let isRegistered = false
/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerCompanyMapExportParts(): void {
  if (isRegistered) return
  registerExportPart('org', COMPANY_MAP_EXPORT_PART, orgPart)
  registerExportPart('personal', COMPANY_MAP_EXPORT_PART, minePart)
  isRegistered = true
}
