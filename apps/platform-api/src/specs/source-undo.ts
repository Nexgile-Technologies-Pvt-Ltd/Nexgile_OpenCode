/**
 * LIV-5: the sources of suggestions whose decision is undone (decision-undos.ts). A decision makes the sources that wait count, or deletes
 * them, and takes away those whose place they take (source-rows.ts). `keepSources` reads them before it, `restoreSourcesInTx` has them wait again.
 * RVW-4: the change of a finding that is taken back is withdrawn, and `takeSourcesBackInTx` ends what it named.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { followRememberedAnchors, sourceAnchorsOf } from '@nexgile/spec-model'
import { sourcesDue } from '../knowledge/version-texts.ts'
import { followCellsAgain } from './config-tables/store.ts'
import { askForSources } from './frames/store.ts'
import { followTargetsAgain } from './measurements/store.ts'
import { followNamedCode } from './rule-evidence/jobs.ts'
import { enqueueIfBehind } from './shared-requirements/queue.ts'

type Row = Record<string, unknown> & { id: string }

/** The tables of what one source has beside its own row, each with one row for it at most but the questions. */
const PARTS = {
  requirement_source_code: (tx: OrgTx) => tx.fragment`requirement_source_code`,
  requirement_source_files: (tx: OrgTx) => tx.fragment`requirement_source_files`,
  requirement_source_frames: (tx: OrgTx) => tx.fragment`requirement_source_frames`,
  requirement_source_config_rows: (tx: OrgTx) => tx.fragment`requirement_source_config_rows`,
  requirement_source_measurements: (tx: OrgTx) => tx.fragment`requirement_source_measurements`,
  requirement_source_shared: (tx: OrgTx) => tx.fragment`requirement_source_shared`,
  source_questions: (tx: OrgTx) => tx.fragment`source_questions`,
} as const
type Part = keyof typeof PARTS
const PART_NAMES = Object.keys(PARTS) as Part[]

export interface KeptSources {
  /** The knowledge files they name: when one of them is removed, what is kept here goes with it (`clearQuotes`). */
  files: string[]
  /** The sources that waited, as they were, with what each has beside its row. */
  rows: Array<{ row: Row; parts: Array<{ part: Part; row: Record<string, unknown> }> }>
  /** The sources that count no more since, and the suggestions whose sources took their place. */
  replaced: Array<{ id: string; by: string[] }>
  /** DBR-10: what a rejection had a screen remember as turned down. */
  turnedDown: Array<{ id: string; seen: string[] }>
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The sources that wait with these suggestions, before a decision on them; null when there are none. */
export async function keepSources(tx: OrgTx, suggestionIds: readonly string[], decision: 'accept' | 'reject'): Promise<KeptSources | null> {
  if (suggestionIds.length === 0) return null
  // the platform's own copy: it reaches nobody, and comes back as the rows that it was made of
  const { rows, parts } = await tx.readFilesAs('platform', async () => {
    const waiting = await tx.named('specs.sources.keep')<{ row: Row }>`
      select to_jsonb(r) as row from requirement_sources r where r.org_id = ${tx.orgId} and r.suggestion_id = any(${uuidArray(suggestionIds)}::uuid[]) and r.activated_at is null order by r.id`
    const ids = uuidArray(waiting.map(({ row }) => row.id))
    const beside: Array<{ part: Part; row: Record<string, unknown> }> = []
    for (const part of waiting.length > 0 ? PART_NAMES : []) {
      const found = await tx.named('specs.sources.keep_part')<{ row: Record<string, unknown> }>`select to_jsonb(p) as row from ${PARTS[part](tx)} p where p.org_id = ${tx.orgId} and p.source_id = any(${ids}::uuid[])`
      beside.push(...found.map(({ row }) => ({ part, row })))
    }
    return { rows: waiting.map(({ row }) => row), parts: beside }
  })
  if (rows.length === 0) return null
  const screens = decision === 'reject' ? rows.filter((r) => r.kind === 'observation' && r.quote) : []
  const turnedDown = screens.length === 0 ? [] : await tx.named('specs.sources.keep_screens')<{ id: string; seen: string[] }>`
    select s.id, to_json(array(select distinct x.quote from jsonb_to_recordset((${{ v: screens.map((r) => ({ id: r.ref_id, quote: r.quote })) }}::jsonb) -> 'v') as x (id uuid, quote text) where x.id = s.id and x.quote <> all(s.turned_down))) as seen
    from lost_program_screens s where s.org_id = ${tx.orgId} and s.id = any(${uuidArray([...new Set(screens.flatMap((r) => (r.ref_id ? [String(r.ref_id)] : [])))])}::uuid[])`
  return {
    files: [...new Set(rows.flatMap((r) => (r.file_id ? [String(r.file_id)] : [])))],
    rows: rows.map((row) => ({ row, parts: parts.filter((p) => p.row.source_id === row.id) })),
    replaced: [],
    turnedDown: turnedDown.filter((s) => s.seen.length > 0),
  }
}

/** Once they count: the sources whose place they took at `now`. */
export async function keepReplaced(tx: OrgTx, documentId: string, kept: KeptSources, now: Date): Promise<KeptSources> {
  const replaced = await tx.named('specs.sources.keep_replaced')<{ id: string; by: string[] }>`
    select o.id, to_json(array_agg(distinct r.suggestion_id)) as by from requirement_sources o
    join requirement_sources r on r.org_id = o.org_id and r.document_id = o.document_id and r.anchor = o.anchor and r.id = any(${uuidArray(kept.rows.map(({ row }) => row.id))}::uuid[])
    where o.org_id = ${tx.orgId} and o.document_id = ${documentId} and o.removed_at = ${now} group by o.id`
  return { ...kept, replaced }
}

type TextsOfUndo = Pick<UndoneSources, 'documentId' | 'kind' | 'before' | 'after'>

/** Puts sources that count again (`rows`, as they were) at their places in the text of now: nobody followed these while they did not count. */
async function standAgain(tx: OrgTx, rows: ReadonlyArray<{ id: string; anchor: string; text: string }>, of: TextsOfUndo): Promise<void> {
  if (rows.length === 0) return
  const at = followRememberedAnchors(rows.map(({ anchor, text }) => ({ anchor, text, gone: false })), sourceAnchorsOf(of.before, of.kind), sourceAnchorsOf(of.after, of.kind))
  await tx.named('specs.sources.count_again_at')`
    update requirement_sources r set anchor = c.anchor, anchor_text = c.text, anchor_gone_at = case when c.gone then now() end
    from jsonb_to_recordset((${{ v: rows.map(({ id }, i) => ({ id, ...at[i]! })) }}::jsonb) -> 'v') as c (id uuid, anchor text, text text, gone boolean)
    where r.org_id = ${tx.orgId} and r.id = c.id`
}

/** The files that these sources quote, held before the sources are: whoever follows a file holds it first, too (source-changes/job.ts). */
async function holdFiles(tx: OrgTx, fileIds: readonly string[]): Promise<void> {
  await tx.named('specs.sources.hold_files')`select 1 from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(fileIds)}::uuid[]) order by id for no key update`
}

/**
 * What changed while these sources did not count, or were not there, was followed by nobody: their files, frames, code and shared requirements are looked at
 * again by the jobs that follow them, and what an import brought is held against them at once.
 */
async function followAgain(tx: OrgTx, documentId: string, sourceIds: readonly string[], fileIds: readonly string[], now: Date): Promise<void> {
  if (sourceIds.length === 0) return
  const [of] = await tx.named('specs.sources.project_of')<{ projectId: string }>`select project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  if (!of) return
  await sourcesDue(tx, fileIds)
  await askForSources(tx, sourceIds, now)
  await enqueueIfBehind(tx, sourceIds, now.getTime())
  await followTargetsAgain(tx, of.projectId, sourceIds, now)
  await followCellsAgain(tx, of.projectId, sourceIds, now)
  const code = await tx.named('specs.sources.code_again')<{ repositoryId: string | null; commit: string | null }>`
    select repository_id as "repositoryId", coalesce(seen_commit_sha, commit_sha) as commit from requirement_source_code
    where org_id = ${tx.orgId} and source_id = any(${uuidArray(sourceIds)}::uuid[]) and state in ('checked', 'changed', 'gone')`
  await followNamedCode(tx, of.projectId, code.map((c) => ({ ...c, state: 'checked' })), now.getTime())
}

/** Whether sources that these suggestions named count now. */
export async function sourcesCountWith(tx: OrgTx, suggestionIds: readonly string[]): Promise<boolean> {
  if (suggestionIds.length === 0) return false
  const rows = await tx.named('specs.sources.counts_with')<{ counts: boolean }>`
    select exists (select 1 from requirement_sources where org_id = ${tx.orgId} and suggestion_id = any(${uuidArray(suggestionIds)}::uuid[]) and activated_at is not null and removed_at is null) as counts`
  return rows[0]!.counts
}

/**
 * RVW-4: the sources of accepted suggestions that are taken back (`taken`, as they were decided) count no more, as if `userId` had taken
 * them away. An older source of the same place that gave way to one of them since its file changed (`closeTakenOver`) counts again.
 */
export async function takeSourcesBackInTx(tx: OrgTx, userId: string, taken: ReadonlyArray<{ id: string; decidedAt: Date | null }>, of: TextsOfUndo, now: Date): Promise<void> {
  await tx.readFilesAs('platform', async () => {
    const quoted = await tx.named('specs.sources.files_of_document')<{ id: string }>`
      select distinct file_id as id from requirement_sources where org_id = ${tx.orgId} and document_id = ${of.documentId} and file_id is not null and removed_at is not null and removed_by is null`
    const files = quoted.map((f) => f.id)
    await holdFiles(tx, files)
    const rows = await tx.named('specs.sources.gave_way')<{ id: string; anchor: string; text: string }>`
      update requirement_sources o set removed_at = null
      from requirement_sources n join jsonb_to_recordset((${{ v: taken.map(({ id, decidedAt }) => ({ id, at: decidedAt?.toISOString() ?? null })) }}::jsonb) -> 'v') as s (id uuid, at timestamptz) on s.id = n.suggestion_id
      where n.org_id = ${tx.orgId} and n.document_id = ${of.documentId} and n.kind = 'knowledge' and n.activated_at is not null and n.removed_at is null
        and o.org_id = n.org_id and o.document_id = n.document_id and o.anchor = n.anchor and o.id <> n.id and o.kind = 'knowledge' and o.removed_by is null and date_trunc('milliseconds', o.removed_at) = date_trunc('milliseconds', s.at)
        and exists (select 1 from requirement_source_files f where f.org_id = o.org_id and f.source_id = o.id and f.now_file_id = n.file_id)
      returning o.id, o.anchor, o.anchor_text as text`
    await tx.named('specs.sources.taken_back')`
      update requirement_sources set removed_at = ${now}, removed_by = ${userId}
      where org_id = ${tx.orgId} and document_id = ${of.documentId} and suggestion_id = any(${uuidArray(taken.map((s) => s.id))}::uuid[]) and activated_at is not null and removed_at is null`
    await standAgain(tx, rows, of)
    await followAgain(tx, of.documentId, rows.map((r) => r.id), files, now)
  })
}

export interface UndoneSources {
  documentId: string
  kind: SpecDocumentKind
  /** The document's text before and after the decision was undone. */
  before: string
  after: string
  undone: ReadonlySet<string>
}

/**
 * The sources of the suggestions `undone` wait with them as before, and those whose place they took count again, at their place in the
 * text of now. One that a person took away since stays away, and one whose file was removed stays gone with its words.
 */
export async function restoreSourcesInTx(tx: OrgTx, kept: KeptSources, decidedAt: Date, of: UndoneSources, now: Date): Promise<void> {
  const theirs = kept.rows.filter(({ row }) => of.undone.has(String(row.suggestion_id)))
  const ids = uuidArray(theirs.map(({ row }) => row.id))
  const back = kept.replaced.flatMap(({ id, by }) => (by.every((one) => of.undone.has(one)) ? [id] : []))
  const files = await tx.readFilesAs('platform', async () => {
    const quoted = await tx.named('specs.sources.files_of')<{ id: string }>`select distinct file_id as id from requirement_sources where org_id = ${tx.orgId} and id = any(${uuidArray(back)}::uuid[]) and file_id is not null`
    const all = [...new Set([...kept.files, ...quoted.map((f) => f.id)])]
    await holdFiles(tx, all)
    return all
  })
  await tx.named('specs.sources.wait_again')`
    update requirement_sources r set activated_at = null, anchor = c.anchor, anchor_text = c.anchor_text, anchor_gone_at = null, text_changed = false
    from jsonb_to_recordset((${{ v: theirs.map(({ row }) => ({ id: row.id, anchor: row.anchor, anchor_text: row.anchor_text })) }}::jsonb) -> 'v') as c (id uuid, anchor text, anchor_text text)
    where r.org_id = ${tx.orgId} and r.id = c.id and r.activated_at is not null and r.removed_at is null`
  const present = await tx.readFilesAs('platform', () => tx.named('specs.sources.still_there')<{ id: string }>`
    select id from requirement_sources where org_id = ${tx.orgId} and id = any(${ids}::uuid[])
    union all select id from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(kept.files)}::uuid[])`)
  const there = new Set(present.map((r) => r.id))
  const missing = theirs.filter(({ row }) => !there.has(row.id) && (!row.file_id || there.has(String(row.file_id))))
  if (missing.length > 0) {
    await tx.named('specs.sources.back')`
      insert into requirement_sources select (jsonb_populate_record(null::requirement_sources, x.row)).* from jsonb_array_elements((${{ v: missing.map(({ row }) => row) }}::jsonb) -> 'v') as x (row)`
    for (const part of PART_NAMES) {
      const rows = missing.flatMap(({ parts }) => parts.flatMap((p) => (p.part === part ? [p.row] : [])))
      if (rows.length > 0) await tx.named('specs.sources.back_part')`insert into ${PARTS[part](tx)} select (jsonb_populate_record(null::${PARTS[part](tx)}, x.row)).* from jsonb_array_elements((${{ v: rows }}::jsonb) -> 'v') as x (row)`
    }
  }
  const rows = back.length === 0 ? [] : await tx.named('specs.sources.count_again')<{ id: string; anchor: string; text: string }>`
    update requirement_sources set removed_at = null where org_id = ${tx.orgId} and id = any(${uuidArray(back)}::uuid[]) and removed_at = ${decidedAt}
    returning id, anchor, anchor_text as text`
  await standAgain(tx, rows, of)
  await followAgain(tx, of.documentId, [...theirs.map(({ row }) => row.id), ...rows.map((r) => r.id)], files, now)
  if (kept.turnedDown.length > 0 && kept.rows.every(({ row }) => of.undone.has(String(row.suggestion_id)))) {
    await tx.named('specs.lost_programs.not_turned_down')`
      update lost_program_screens s set turned_down = array(select t from unnest(s.turned_down) t where t <> all(array(select jsonb_array_elements_text(c.seen))) order by 1)
      from jsonb_to_recordset((${{ v: kept.turnedDown }}::jsonb) -> 'v') as c (id uuid, seen jsonb)
      where s.org_id = ${tx.orgId} and s.id = c.id`
  }
}
