/**
 * TRC-2: the sources of requirements whose file or lines of code changed and that nobody looked at yet, in the database.
 *
 * - A knowledge file: `requirement_source_files` says what became of the passage (job.ts). `specs.source_changes` off:
 *   nothing of it is shown, counted or taken over; what is stored stays.
 * - Lines of code: `requirement_source_code` (RUL-1.2), while `specs.rule_evidence` is on.
 * - TRC-3: a file that was withdrawn, for as long as nobody says that the place still holds, or the file comes back. Nothing
 *   is stored for it: the file says since when, and the source when it was last confirmed. A file that another one counts
 *   instead of is not asked about: its passages are looked for in that one.
 * - Frames in Figma: `requirement_source_frames` (DSI-5, ../frames/store.ts), while `specs.figma_frames` is on.
 * - Cells of configuration tables: `requirement_source_config_rows` (DBR-2, ../config-tables/store.ts), while
 *   `specs.config_tables` is on.
 * - What was measured of today's system: `requirement_source_measurements` (IMP-8, ../measurements/store.ts), while
 *   `specs.measurements` is on.
 * - Requirements of other projects that have a newer version or were withdrawn: nothing is stored for a change, it follows from
 *   `requirement_source_shared` and `shared_requirements` (SGN-6, ../shared-requirements/store.ts), while
 *   `specs.shared_requirements` is on.
 *
 * SRC-6: which places wait, and how many, is the same for everybody, also where few people read the file, so a person who may
 * not read it does not approve past it. The words and the name are for who reads the file: `sourcesFor` leaves them out.
 *
 * - TRC-4: what holds until a day, from 30 days before it, and once more from the day after it (validity.ts).
 * - QAL-2: lines of code of which somebody said already which side is wrong wait for nobody (known-differences.ts); the list says how many.
 *
 * Locks, always in this order: the files' rows, the source's row. The job locks a file before it writes its sources.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type KnowledgeWithdrawalReason, type RequirementSource, type RequirementSourceChange, type SourceChangeState } from '@nexgile/platform-client'
import { textKey } from '@nexgile/spec-model'
import { replacesIt } from '../../knowledge/needs.ts'
import { sourcesDue } from '../../knowledge/version-texts.ts'
import { asksNow } from '../../knowledge/withdrawals/store.ts'
import { asksOfShared } from '../shared-requirements/open.ts'
import { pathWithoutNames } from '../speaker-names.ts'
import { isDecided } from './known-differences.ts'
import { codeChangesShown, configChangesShown, fileChangesShown, frameChangesShown, measurementChangesShown, sharedChangesShown, validityShown, withdrawalsShown } from './switch.ts'
import { asksOfValidity, asksSince } from './validity.ts'

const L = REQUIREMENT_SOURCE_LIMITS
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('source_changes: not an id')
  return `{${ids.join(',')}}`
}
const textArray = (values: readonly string[]) => `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`
const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

export interface StoredChange {
  state: SourceChangeState
  changedAt: Date
  readBetter: boolean
  was: string | null
  now: { fileId: string; version: number; headingPath: string[]; passage: string; quote: string } | null
}

/** What became of the passages these sources quote; those that stand as they were are left out. With their words, whoever asks: `sourcesFor` knows who reads them. */
export async function changesOf(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, StoredChange>> {
  if (sourceIds.length === 0 || !fileChangesShown(tx.orgId)) return new Map()
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.source_changes.read')<{ id: string; state: SourceChangeState; changedAt: Date; readBetter: boolean; was: string | null; fileId: string | null; version: number; path: string[] | null; passage: string | null; quote: string | null }>`
    select source_id as id, state, changed_at as "changedAt", read_better as "readBetter", was, now_file_id as "fileId", now_version as version, now_heading_path as path, now_passage as passage, now_quote as quote
    from requirement_source_files where org_id = ${tx.orgId} and source_id = any(${uuidArray(sourceIds)}::uuid[]) and state <> 'same'`)
  return new Map(
    rows.map((r) => [
      r.id,
      { state: r.state, changedAt: r.changedAt, readBetter: r.readBetter, was: r.was, now: r.state === 'changed' && r.fileId ? { fileId: r.fileId, version: r.version, headingPath: r.path!, passage: r.passage!, quote: r.quote! } : null },
    ]),
  )
}

/** A change as a reader sees it: `nameOf` answers the name of a file they may open. */
export function changeJson(change: StoredChange | undefined, nameOf: (fileId: string) => string | undefined, hasSpeakers = true): RequirementSourceChange | null {
  if (!change) return null
  const name = change.now ? nameOf(change.now.fileId) : undefined
  return { state: change.state, changedAt: change.changedAt.toISOString(), readBetter: change.readBetter, was: change.was, now: change.now && name !== undefined ? { ...change.now, ...(hasSpeakers ? {} : { headingPath: pathWithoutNames(change.now.headingPath) }), fileName: name } : null }
}

/**
 * The files of a source, before the source itself: the job that compares a file (job.ts) has the file and then asks for the sources that quote it. Whoever had the source
 * already would wait for the job, and the job for them.
 */
export async function lockFilesOf(tx: OrgTx, sourceId: string): Promise<void> {
  await tx.readFilesAs('platform', () => tx.named('specs.source_changes.lock_files_of')`
    select 1 from knowledge_files where org_id = ${tx.orgId} and id = any(array(
      select file_id from requirement_sources where org_id = ${tx.orgId} and id = ${sourceId}
      union select now_file_id from requirement_source_files where org_id = ${tx.orgId} and source_id = ${sourceId})) order by id for no key update`)
}

/**
 * "Still right": the passage of today takes the place of the one the source quoted. `again`: it changed since the person
 * looked; `as_it_was`: there is nothing to say, or somebody said it already; `gone`: nothing stands in its place.
 */
export async function takePassageOfNow(tx: OrgTx, sourceId: string, changedAt: Date): Promise<'taken' | 'again' | 'as_it_was' | 'gone'> {
  if (!fileChangesShown(tx.orgId)) return 'as_it_was'
  const read = () => tx.named('specs.source_changes.files')<{ fileId: string; nowFileId: string | null }>`
    select file_id as "fileId", now_file_id as "nowFileId" from requirement_source_files where org_id = ${tx.orgId} and source_id = ${sourceId}`
  const [files] = await read()
  if (!files) return 'as_it_was'
  const fileIds = [...new Set([files.fileId, ...(files.nowFileId ? [files.nowFileId] : [])])]
  await tx.named('specs.source_changes.lock_files')`select 1 from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(fileIds)}::uuid[]) order by id for no key update`
  await tx.named('specs.source_changes.lock_source')`select 1 from requirement_sources where org_id = ${tx.orgId} and id = ${sourceId} for no key update`
  const change = (await changesOf(tx, [sourceId])).get(sourceId)
  if (!change) return 'as_it_was'
  // the file that counts instead of its own may be another one by now
  if (change.changedAt.getTime() !== changedAt.getTime() || (change.now && !fileIds.includes(change.now.fileId))) return 'again'
  if (!change.now) return 'gone'
  const { fileId, version, headingPath } = change.now
  const quote = Array.from(change.now.quote).slice(0, L.quoteChars).join('').trim()
  await tx.named('specs.source_changes.take_now')`
    update requirement_sources set file_id = ${fileId}, file_version = ${version}, heading_path = ${textArray(headingPath)}::text[], quote = ${quote}, quote_sha256 = ${sha256Hex(quote)}
    where org_id = ${tx.orgId} and id = ${sourceId}`
  await tx.named('specs.source_changes.settle')`
    update requirement_source_files set state = 'same', file_id = ${fileId}, passage = now_passage, passage_key = now_key, read_better = false, was = null,
      now_file_id = null, now_version = null, now_heading_path = null, now_passage = null, now_key = null, now_quote = null, changed_at = null, told_at = null, checked_at = now()
    where org_id = ${tx.orgId} and source_id = ${sourceId}`
  // a run of the job that read the source before this does not write what it found, and the next one follows the new words
  await sourcesDue(tx, [fileId])
  return 'taken'
}

/** TRC-3: people are asked whether what the source `r` says of the file `f` still holds, although the file was withdrawn. */
export const asksOfWithdrawn = (tx: OrgTx) => tx.fragment`(${withdrawalsShown(tx.orgId)} and f.source_state = 'withdrawn' and f.withdrawn_at is not null and (r.confirmed_at is null or r.confirmed_at < f.withdrawn_at)
  and ${asksNow(tx)} and not exists (select 1 from knowledge_files w where ${replacesIt(tx)}))`

/** Of these sources, those whose file is withdrawn; with the reason and the note, whoever asks: `sourcesFor` knows who reads them. */
export async function withdrawnSources(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, NonNullable<RequirementSource['withdrawn']>>> {
  if (sourceIds.length === 0 || !withdrawalsShown(tx.orgId)) return new Map()
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.source_changes.withdrawn')<{ id: string; at: Date; reason: KnowledgeWithdrawalReason | null; note: string | null; toCheck: boolean }>`
    select r.id, f.withdrawn_at as at, f.withdrawn_reason as reason, f.withdrawn_note as note, ${asksOfWithdrawn(tx)} as "toCheck"
    from requirement_sources r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(sourceIds)}::uuid[]) and f.source_state = 'withdrawn' and f.withdrawn_at is not null`)
  return new Map(rows.map(({ id, at, ...r }) => [id, { at: at.toISOString(), ...r }]))
}

/**
 * "Still right" of a source whose file was withdrawn and whose words are the same: the file stays withdrawn, and nobody is
 * asked of this source again unless it is withdrawn once more. `again`: that happened since the person looked.
 */
export async function stillHolds(tx: OrgTx, sourceId: string, withdrawnAt: Date): Promise<'taken' | 'again' | 'as_it_was'> {
  if (!withdrawalsShown(tx.orgId)) return 'as_it_was'
  const read = () => tx.named('specs.source_changes.withdrawal')<{ fileId: string; at: Date | null; open: boolean }>`
    select f.id as "fileId", case when f.source_state = 'withdrawn' then f.withdrawn_at end as at, (r.confirmed_at is null or r.confirmed_at < f.withdrawn_at) as open
    from requirement_sources r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id where r.org_id = ${tx.orgId} and r.id = ${sourceId}`
  const [before] = await read()
  if (!before) return 'as_it_was'
  await tx.named('specs.source_changes.lock_files')`select 1 from knowledge_files where org_id = ${tx.orgId} and id = ${before.fileId} for no key update`
  await tx.named('specs.source_changes.lock_source')`select 1 from requirement_sources where org_id = ${tx.orgId} and id = ${sourceId} for no key update`
  const now = (await read())[0]
  if (!now?.at || !now.open) return 'as_it_was'
  return now.at.getTime() === withdrawnAt.getTime() ? 'taken' : 'again'
}

/** What counts as a source to check, for a statement that joins the tables as `s`, `c`, `g`, `v`, `m` and `w`, the shared requirement as `q` and the file as `f`. */
const isOpen = (tx: OrgTx) =>
  tx.fragment`((${fileChangesShown(tx.orgId)} and s.state <> 'same') or (${codeChangesShown(tx.orgId)} and c.state in ('changed', 'gone', 'wrong') and not ${isDecided(tx)}) or ${asksOfWithdrawn(tx)} or ${asksOfValidity(tx)} or (${frameChangesShown(tx.orgId)} and g.state <> 'same')
    or (${configChangesShown(tx.orgId)} and v.state <> 'same') or (${measurementChangesShown(tx.orgId)} and m.state <> 'same')
    or (${sharedChangesShown(tx.orgId)} and ${asksOfShared(tx)}))`

/** The tables that `isOpen` reads, beside the source `r`. */
const OF_SOURCES = (tx: OrgTx) => tx.fragment`
      left join requirement_source_files s on s.source_id = r.id and s.org_id = r.org_id
      left join requirement_source_code c on c.source_id = r.id and c.org_id = r.org_id
      left join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id
      left join requirement_source_frames g on g.source_id = r.id and g.org_id = r.org_id
      left join requirement_source_config_rows v on v.source_id = r.id and v.org_id = r.org_id
      left join requirement_source_measurements m on m.source_id = r.id and m.org_id = r.org_id
      left join requirement_source_shared w on w.source_id = r.id and w.org_id = r.org_id
      left join shared_requirements q on q.id = w.shared_id and q.org_id = w.org_id`
const isToCheck = (tx: OrgTx, documentIds: readonly string[]) => tx.fragment`
    r.org_id = ${tx.orgId} and r.document_id = any(${uuidArray(documentIds)}::uuid[]) and r.kind in ('knowledge', 'code', 'frame', 'config_row', 'measurement', 'shared')
      and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null and ${isOpen(tx)}`

/** Of each document, how many of its sources changed since somebody looked (those without any are left out). */
export async function changedSourcesOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, number>> {
  if (documentIds.length === 0) return new Map()
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.source_changes.of_documents')<{ documentId: string; n: number }>`
    select r.document_id::text as "documentId", count(*)::int as n from requirement_sources r ${OF_SOURCES(tx)}
    where ${isToCheck(tx, documentIds)}
    group by 1`)
  return new Map(rows.map((r) => [r.documentId, r.n]))
}

/** The same sources one by one: which, and since when they wait to be looked at. */
export async function changedSources(tx: OrgTx, documentIds: readonly string[]): Promise<Array<{ documentId: string; id: string; since: Date }>> {
  if (documentIds.length === 0) return []
  return tx.readFilesAs('platform', () => tx.named('specs.source_changes.each_of_documents')<{ documentId: string; id: string; since: Date }>`
    select r.document_id::text as "documentId", r.id, coalesce(s.changed_at, case when ${asksOfWithdrawn(tx)} then f.withdrawn_at end, case when ${asksOfValidity(tx)} then ${asksSince(tx)} end,
      c.changed_at, c.checked_at, g.changed_at, v.changed_at, m.changed_at, q.changed_at, r.created_at) as since
    from requirement_sources r ${OF_SOURCES(tx)}
    where ${isToCheck(tx, documentIds)}
    order by 1, 3, 2`)
}

/** The sources of a document that quote a file whose words changed, that was withdrawn, or whose last day is near or over, the newest change first. */
export async function openSourcesOfDocument(tx: OrgTx, documentId: string): Promise<string[]> {
  if (!fileChangesShown(tx.orgId) && !withdrawalsShown(tx.orgId) && !validityShown(tx.orgId)) return []
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.source_changes.of_document')<{ id: string }>`
    select r.id from requirement_sources r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id left join requirement_source_files s on s.source_id = r.id and s.org_id = r.org_id
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
      and ((${fileChangesShown(tx.orgId)} and s.state <> 'same') or ${asksOfWithdrawn(tx)} or ${asksOfValidity(tx)})
    order by coalesce(s.changed_at, f.withdrawn_at, ${asksSince(tx)}) desc, r.id desc`)
  return rows.map((r) => r.id)
}

/** The entry of `handover_things` (`h`) that says who looks after the document `d`: that of its spec, else its own (SGN-9, DFT-5). */
export const keptOf = (tx: OrgTx) => tx.fragment`h.org_id = d.org_id and h.kind = case when d.spec_id is not null then 'spec' when d.kind = 'system_design' then 'design' else 'feature' end
    and h.object_id = case when d.spec_id is null then d.id else d.spec_id end::text and h.state = 'kept'`

/**
 * Who looks after the document `d` (of the spec `s`, or of none): the person it was given to (SGN-9, DFT-5), else who made the
 * spec, else who first wrote the document.
 */
export const ownerOf = (tx: OrgTx) => tx.fragment`coalesce(
  (select h.owner_user_id from handover_things h where ${keptOf(tx)}),
  s.created_by,
  (select v.created_by from spec_document_versions v where v.org_id = d.org_id and v.document_id = d.id and v.created_by is not null order by v.created_at, v.id limit 1))`

export interface OpenSourcesPage {
  ids: Array<{ id: string; documentId: string }>
  /** Where the next page begins; null on the last. */
  next: OpenSourcesAfter | null
}
export interface OpenSourcesAfter {
  approved: boolean
  /** As the database writes it, to the microsecond. */
  changedAt: string
  id: string
}

/** The sources to check of a project's live documents. Their numbers are small beside all sources of the project. */
const openSources = (tx: OrgTx, projectId: string, documentId: string | null) => tx.fragment`
  with open as materialized (
    select source_id as id, file_id, changed_at from requirement_source_files where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'same' and ${fileChangesShown(tx.orgId)}
    union all
    select source_id, null::uuid, coalesce(changed_at, checked_at, updated_at) from requirement_source_code
    where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('changed', 'gone', 'wrong') and ${codeChangesShown(tx.orgId)}
    union all
    -- in a withdrawn file, or in one whose last day is near or over; one whose words changed before that is there already
    select r.id, r.file_id, case when ${asksOfWithdrawn(tx)} then f.withdrawn_at else ${asksSince(tx)} end from requirement_sources r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and (${asksOfWithdrawn(tx)} or ${asksOfValidity(tx)})
      and not (${fileChangesShown(tx.orgId)} and exists (select 1 from requirement_source_files s where s.org_id = r.org_id and s.source_id = r.id and s.state <> 'same'))
    union all
    select source_id, null::uuid, changed_at from requirement_source_frames where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'same' and ${frameChangesShown(tx.orgId)}
    union all
    select source_id, null::uuid, changed_at from requirement_source_config_rows where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'same' and ${configChangesShown(tx.orgId)}
    union all
    select source_id, null::uuid, changed_at from requirement_source_measurements where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'same' and ${measurementChangesShown(tx.orgId)}
    union all
    select w.source_id, null::uuid, q.changed_at from requirement_source_shared w join shared_requirements q on q.id = w.shared_id and q.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and ${sharedChangesShown(tx.orgId)} and ${asksOfShared(tx)}
  ),
  listed as (
    select r.id, r.document_id, o.file_id, d.lock = 'approved' as approved, o.changed_at, ${isDecided(tx)} as decided from open o
      join requirement_sources r on r.id = o.id and r.org_id = ${tx.orgId}
      join spec_documents d on d.id = r.document_id and d.org_id = r.org_id
      left join specs p on p.id = d.spec_id and p.org_id = d.org_id
    where r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null and d.deleted_at is null and d.retired_at is null and (d.spec_id is null or p.deleted_at is null)
      and (${documentId}::uuid is null or d.id = ${documentId}::uuid)
  )`

/** One page: approved documents first, then the newest change first. */
export async function openSourcesPage(tx: OrgTx, input: { projectId: string; documentId: string | null; after: OpenSourcesAfter | null; limit: number }): Promise<OpenSourcesPage> {
  const { after, limit } = input
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.source_changes.page')<OpenSourcesAfter & { documentId: string }>`
    ${openSources(tx, input.projectId, input.documentId)}
    select id, document_id as "documentId", approved, to_char(changed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "changedAt" from listed l
    where not l.decided and (${after === null} or (l.approved, l.changed_at, l.id) < (${after?.approved ?? false}::boolean, ${after?.changedAt ?? '1970-01-01T00:00:00Z'}::timestamptz, ${after?.id ?? '00000000-0000-0000-0000-000000000000'}::uuid))
    order by l.approved desc, l.changed_at desc, l.id desc limit ${limit + 1}`)
  const page = rows.slice(0, limit)
  const last = rows.length > limit ? page[page.length - 1] : undefined
  return { ids: page.map((r) => ({ id: r.id, documentId: r.documentId })), next: last ? { approved: last.approved, changedAt: last.changedAt, id: last.id } : null }
}

/** How many there are, of approved documents and of each file (null: lines of code, frames, cells, measurements and shared requirements). `decided`: how many more somebody answered already. */
export async function openSourcesByFile(tx: OrgTx, projectId: string, documentId: string | null): Promise<Array<{ fileId: string | null; all: number; approved: number; decided: number }>> {
  return tx.readFilesAs('platform', () => tx.named('specs.source_changes.by_file')<{ fileId: string | null; all: number; approved: number; decided: number }>`
    ${openSources(tx, projectId, documentId)}
    select file_id as "fileId", (count(*) filter (where not decided))::int as all, (count(*) filter (where approved and not decided))::int as approved, (count(*) filter (where decided))::int as decided from listed group by 1`)
}

/**
 * A suggestion was accepted that names the new words: the source it was made for no longer counts, so its entry closes.
 * `sourceIds`: the sources that count since the decision. Only the same file, at the same place, and words that lie in
 * the passage that took the old one's place: another passage of the file is another source.
 */
export async function closeTakenOver(tx: OrgTx, documentId: string, sourceIds: readonly string[], at: Date): Promise<number> {
  if (sourceIds.length === 0 || !fileChangesShown(tx.orgId)) return 0
  const pairs = await tx.readFilesAs('platform', () => tx.named('specs.source_changes.taken_over')<{ id: string; quote: string; passage: string; nowQuote: string }>`
    select o.id, n.quote, s.now_passage as passage, s.now_quote as "nowQuote" from requirement_sources n
      join requirement_sources o on o.org_id = n.org_id and o.document_id = n.document_id and o.anchor = n.anchor and o.id <> n.id and o.kind = 'knowledge' and o.removed_at is null and o.activated_at is not null
      join requirement_source_files s on s.source_id = o.id and s.org_id = o.org_id and s.state = 'changed' and s.now_file_id = n.file_id
    where n.org_id = ${tx.orgId} and n.document_id = ${documentId} and n.id = any(${uuidArray(sourceIds)}::uuid[]) and n.kind = 'knowledge' and n.quote is not null and n.anchor_gone_at is null`)
  const taken = [...new Set(pairs.filter((p) => { const quote = textKey(p.quote); return textKey(p.passage).includes(quote) || quote.includes(textKey(p.nowQuote)) }).map((p) => p.id))]
  if (taken.length > 0) await tx.named('specs.source_changes.close')`update requirement_sources set removed_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(taken)}::uuid[]) and removed_at is null`
  return taken.length
}
