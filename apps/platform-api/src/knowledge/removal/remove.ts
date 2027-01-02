/**
 * SRC-19: a file goes because its original had to: the source's rule says so (`source`), or an Admin deleted it for legal
 * reasons (`legal`). Unlike a person's **Delete**, nothing that quotes it keeps it here, and what is left of it is listed.
 *
 * In one transaction the file leaves search, the agents and every page, as with **Delete** (`deleteFile`), and:
 *
 * - the words that sources of requirements (TRC-1), open points (REG-1) and a document's earlier history (JSY-5) quote from
 *   it are gone, with its name and headings; `passage_removed_at` says since when;
 * - what was attached to it goes too: the files of a saved email always, and with a legal deletion also the originals of
 *   their own that are attached to a page;
 * - a legal deletion takes every copy of the original in the organisation, through whichever source it came, and
 *   `never-copied.ts` keeps it from coming back;
 * - of the copies and the attached files, also those that were deleted by hand and could still be brought back (KNW-2) go;
 * - each file has a row in `knowledge_removals`, without its name.
 *
 * SRC-6: an Admin deletes a file that they may read; one they may not read is not there for them. What goes with it goes whoever
 * may read that: the deletion holds for the original, so the question before it counts every copy.
 *
 * Its text and stored bytes wait for the job `knowledge.removal` (job.ts), which first looks where its words still stand.
 */
import type { OrgTx } from '@nexgile/db'
import { forgetInDrafts, forgetPaper } from '../../company-map/papers/forget.ts'
import { ApiError } from '../../http/errors.ts'
import { changeAuditActor, deleteFile, type KnowledgeContext, type SourceActor } from '../files.ts'
import { isKept, said, takeOut } from '../tree/deletions.ts'
import { neverCopyAgain, systemOf, type OriginalSystem } from './never-copied.ts'

/** Files deeper than an email in an email in an email are not made (DRD-11); a page's files are one level. */
const ATTACHED_DEPTH = 10

export type RemovalReason = { reason: 'source'; afterDays: number } | { reason: 'legal' }

interface GoingFile {
  id: string
  projectId: string | null
  sourceId: string | null
  externalId: string | null
  goneAt: Date | null
  attachedTo: string | null
  /** A note written in the editor: a document, with its own versions and comments. */
  isDocument: boolean
  /** Deleted by hand, and can still be brought back. */
  waits: boolean
  versions: number
  bytes: number
}

const idList = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The file and what goes with it, the attached ones first; the rows are locked. `own`: also attached files that are originals of a source. */
async function goingWith(tx: OrgTx, fileIds: readonly string[], own: boolean): Promise<GoingFile[]> {
  const rows = await tx.named('knowledge.removal.files')<GoingFile & { depth: number }>`
    with recursive going as (
      select f.id, 0 as depth from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${idList(fileIds)}::uuid[]) and ${isKept(tx)}
      union
      select f.id, g.depth + 1 from going g join knowledge_files f on f.attached_to = g.id and f.org_id = ${tx.orgId}
      where ${isKept(tx)} and g.depth < ${ATTACHED_DEPTH} and (${own} or f.source_id is null and f.deleted_from ->> 'source_id' is null)
    ),
    deepest as (select id, max(depth) as depth from going group by id)
    select f.id, f.project_id as "projectId", coalesce(f.source_id, said.source_id) as "sourceId", coalesce(f.external_id, said.external_id) as "externalId", f.source_gone_at as "goneAt", f.attached_to as "attachedTo", f.document_id is not null as "isDocument", f.deletion_id is not null as waits, d.depth,
      (select count(*)::int from knowledge_versions v where v.org_id = f.org_id and v.file_id = f.id) as versions,
      (select coalesce(sum(case when v.object_id is not null then v.size_bytes else v.text_bytes end), 0)::float8 from knowledge_versions v where v.org_id = f.org_id and v.file_id = f.id) as bytes
    from deepest d join knowledge_files f on f.id = d.id and f.org_id = ${tx.orgId} left join lateral ${said(tx)} on true
    order by f.id
    for update of f`
  // held by id, as every change of several files holds them; what is attached goes before what it is attached to
  return rows.map((r) => ({ ...r, bytes: Number(r.bytes) })).sort((a, b) => b.depth - a.depth)
}

/** Every copy of the original in the organisation: the same id in the same system, through another source or in another project. */
async function sameOriginals(tx: OrgTx, of: OriginalSystem, externalId: string): Promise<string[]> {
  const rows = await tx.named('knowledge.removal.same_original')<{ id: string; sourceId: string }>`
    select f.id, f.source_id as "sourceId" from knowledge_files f join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id
    where f.org_id = ${tx.orgId} and f.external_id = ${externalId} and s.kind = ${of.kind} and f.status <> 'deleted'
    union all
    select f.id, s.id from knowledge_files f cross join lateral ${said(tx)} join knowledge_sources s on s.id = said.source_id and s.org_id = f.org_id
    where f.org_id = ${tx.orgId} and f.deletion_id is not null and said.external_id = ${externalId} and s.kind = ${of.kind}`
  const out: string[] = []
  for (const row of rows) {
    const there = await systemOf(tx, row.sourceId)
    if (there && (there.system === null || of.system === null || there.system.toLowerCase() === of.system.toLowerCase())) out.push(row.id)
  }
  return out
}

/** The words that are kept elsewhere because someone quoted them, with the name and the headings that stood above them. `isGone`: false when only its contents go, and its name stays here. */
export async function clearQuotes(tx: OrgTx, fileId: string, now: Date, isGone = true): Promise<number> {
  const [row] = await tx.named('knowledge.removal.quotes')<{ n: number }>`
    with sources as (
      update requirement_sources set quote = null, quote_sha256 = null, label = null, heading_path = '{}', part = null, read_as = null, passage_removed_at = ${now}
      where org_id = ${tx.orgId} and file_id = ${fileId} returning 1
    ),
    sides as (
      update open_point_sides set quote = null, quote_sha256 = null, label = null, heading_path = '{}', passage_keys = '{}', passage_removed_at = ${now}
      where org_id = ${tx.orgId} and file_id = ${fileId} returning 1
    ),
    history as (
      update spec_past_versions set quote = null, proof_file_id = null, proof_file_version = null, proof_file_name = null, proof_url = null, proof_removed_at = ${now}
      where org_id = ${tx.orgId} and proof_file_id = ${fileId} and state = 'taken_over' returning 1
    )
    select ((select count(*) from sources) + (select count(*) from sides) + (select count(*) from history))::int as n`
  // LIV-5: undoing a decision brings its suggestions back, without the sources that quoted the file
  await tx.named('knowledge.removal.decision_undos')`update spec_decision_undos set sources = null where org_id = ${tx.orgId} and sources->'files' ? ${fileId}`
  // RVW-1: a comment that says that these words contradict a document keeps what it says, without the words. SOU-2: and a flag its question, without what it said of the file
  await tx.named('knowledge.removal.comment_places')`
    update spec_comment_threads set other = other - 'quote', flag = flag - 'says' where org_id = ${tx.orgId} and other ->> 'type' = 'file' and other ->> 'fileId' = ${fileId}`
  // RVW-6: so does an answer of the agent about a comment, whose places are in the same form
  await tx.named('knowledge.removal.comment_checks')`
    update spec_comments c set read_places = (
      select jsonb_agg(case when p ->> 'type' = 'file' and p ->> 'fileId' = ${fileId} then p - 'quote' else p end order by i) from jsonb_array_elements(c.read_places) with ordinality as x(p, i))
    where c.org_id = ${tx.orgId} and c.read_places @> jsonb_build_array(jsonb_build_object('type', 'file', 'fileId', ${fileId}::text))`
  // the sections of a customer's list that were read from it: their headings are its words
  await tx.named('knowledge.removal.sections')`update demand_sections set title = '', heading_path = '{}' where org_id = ${tx.orgId} and file_id = ${fileId}`
  // IMP-9: the names that a vendor's notes gave a component. That there was one stays, as for a file that the reader cannot open
  await tx.named('knowledge.removal.upgrade_names')`
    update vendor_upgrade_findings f set names = (
      select jsonb_agg(case when n ->> 'file' = ${fileId} then jsonb_build_object('name', '-', 'goes', n -> 'goes', 'file', null, 'passage', 0) else n end order by i)
      from jsonb_array_elements(f.names) with ordinality as x(n, i))
    where f.org_id = ${tx.orgId} and (f.project_id, f.upgrade_id) in (select u.project_id, u.upgrade_id from vendor_upgrade_notes u where u.org_id = ${tx.orgId} and u.file_id = ${fileId})
      and f.names @> jsonb_build_array(jsonb_build_object('file', ${fileId}::text))`
  // DRF-3: the sentences of it in the company map, in its earlier versions and in drafts that an agent makes. An entry keeps what people wrote
  await forgetPaper(tx, fileId, { now, isGone })
  await forgetInDrafts(tx, fileId)
  return Number(row?.n ?? 0)
}

/** What the sync keeps of originals: their names and addresses. A run that is copying one finds its row empty. */
export async function forgetListed(tx: OrgTx, sourceId: string, externalIds: readonly string[]): Promise<void> {
  if (externalIds.length === 0) return
  const these = () => tx.fragment`(select jsonb_array_elements_text((${{ ids: externalIds }}::jsonb) -> 'ids'))`
  await tx.named('knowledge.removal.sync_items')`
    delete from knowledge_sync_items i where i.org_id = ${tx.orgId} and i.source_id = ${sourceId} and i.external_id in ${these()}
      and not (i.state in ('pending', 'placing') and exists (select 1 from knowledge_sync_runs r where r.org_id = i.org_id and r.id = i.run_id and r.finished_at is null))`
  await tx.named('knowledge.removal.sync_item')`
    update knowledge_sync_items set item = item - 'url' - 'by' || '{"name": "-"}'::jsonb where org_id = ${tx.orgId} and source_id = ${sourceId} and external_id in ${these()}`
  await tx.named('knowledge.removal.nodes')`
    update knowledge_source_nodes set name = '-', url = null where org_id = ${tx.orgId} and source_id = ${sourceId} and node_id in ${these()}`
}

/** People wrote it here, in the editor: it is deleted there, as a document with its versions and comments. */
const noteIsDocument = () => new ApiError('conflict', 'A note written in the editor is deleted as a document.', { details: { reason: 'note_is_document' } })

export interface Removed {
  /** The rows of the report, the file itself last. */
  removals: Array<{ id: string; fileId: string; projectId: string | null }>
}

/** Holds these files and what goes with them, before `removeFile` takes one after the other. */
export async function holdFiles(tx: OrgTx, fileIds: readonly string[]): Promise<void> {
  if (fileIds.length > 1) await goingWith(tx, fileIds, false)
}

/**
 * Removes the file with all that goes with it. The caller holds the knowledge lock and queues the job. 404 when the file is
 * not here (any more).
 */
export async function removeFile(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, actor: SourceActor, fileId: string, why: RemovalReason, now: Date): Promise<Removed> {
  const [file] = await goingWith(tx, [fileId], false).then((files) => files.filter((f) => f.id === fileId))
  if (!file || file.waits) throw new ApiError('not_found')
  if (file.isDocument) throw noteIsDocument()
  return tx.readFilesAs('platform', () => removeAll(tx, ctx, actor, file, why, now))
}

async function removeAll(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, actor: SourceActor, file: GoingFile, why: RemovalReason, now: Date): Promise<Removed> {
  const legal = why.reason === 'legal'
  const of = legal && file.sourceId && file.externalId ? await systemOf(tx, file.sourceId) : null
  const files = await goingWith(tx, of ? [...new Set([file.id, ...(await sameOriginals(tx, of, file.externalId!))])] : [file.id], legal)
  const removals: Removed['removals'] = []
  for (const f of files) {
    const id = Bun.randomUUIDv7()
    const system = f.sourceId ? await systemOf(tx, f.sourceId) : null
    // the text of the current version stays with the others until the job has looked where it is quoted
    await tx.named('knowledge.removal.keep_text')`
      insert into knowledge_version_texts (org_id, file_id, version, passages)
      select c.org_id, c.file_id, c.version, jsonb_agg(jsonb_build_object('h', to_jsonb(c.heading_path), 't', c.text) order by c.ordinal)
      from knowledge_chunks c join knowledge_versions v on v.file_id = c.file_id and v.version = c.version and v.org_id = c.org_id
      where c.org_id = ${tx.orgId} and c.file_id = ${f.id} group by c.org_id, c.file_id, c.version
      on conflict (file_id, version) do update set passages = excluded.passages`
    const quotes = await clearQuotes(tx, f.id, now)
    if (f.sourceId && f.externalId) await forgetListed(tx, f.sourceId, [f.externalId])
    await takeOut(tx, f.id)
    await deleteFile(tx, f.id, { required: true })
    await tx.named('knowledge.removal.add')`
      insert into knowledge_removals (id, org_id, project_id, file_id, reason, source_id, source_kind, with_file_id, gone_at, after_days, asked_by, asked_at, versions, bytes, quotes_cleared)
      values (${id}, ${tx.orgId}, ${f.projectId}::uuid, ${f.id}, ${why.reason}, ${f.sourceId}::uuid, ${system?.kind ?? null}, ${files.some((o) => o.id === f.attachedTo) ? f.attachedTo : null}::uuid, ${f.goneAt}::timestamptz,
        ${why.reason === 'source' ? why.afterDays : null}::int, ${actor.userId}::uuid, ${now}, ${f.versions}, ${f.bytes}, ${quotes})`
    if (legal && system && f.externalId) await neverCopyAgain(tx, system, f.externalId, id)
    await ctx.audit.record(
      {
        action: 'specs.knowledge.file_removed',
        orgId: tx.orgId,
        actor: changeAuditActor(actor),
        target: { type: 'knowledge_file', id: f.id },
        outcome: 'success',
        details: { project_id: f.projectId, reason: why.reason, removal_id: id, versions: f.versions, quotes_cleared: quotes, never_copied: legal && f.externalId !== null },
        requestId: actor.meta?.requestId ?? null,
        ip: actor.meta?.ip ?? null,
        userAgent: actor.meta?.userAgent ?? null,
      },
      tx,
    )
    removals.push({ id, fileId: f.id, projectId: f.projectId })
  }
  return { removals }
}

/** What a legal deletion of the file would take, for the question before it. */
export interface LegalPreview {
  versions: number
  bytes: number
  /** Files attached to it. */
  attached: number
  /** Copies of the same original in other places of the organisation. */
  copies: number
  /** Sources, sides of open points and history entries that quote these files. */
  quotes: number
  /** Whether it has an original that would not be copied again. */
  hasOriginal: boolean
}

export async function legalPreview(tx: OrgTx, fileId: string): Promise<LegalPreview> {
  const [file] = await tx.named('knowledge.removal.preview_file')<{ sourceId: string | null; externalId: string | null; isDocument: boolean }>`
    select source_id as "sourceId", external_id as "externalId", document_id is not null as "isDocument" from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted'`
  if (!file) throw new ApiError('not_found')
  if (file.isDocument) throw noteIsDocument()
  return tx.readFilesAs('platform', () => countAll(tx, fileId, file))
}

async function countAll(tx: OrgTx, fileId: string, file: { sourceId: string | null; externalId: string | null }): Promise<LegalPreview> {
  const of = file.sourceId && file.externalId ? await systemOf(tx, file.sourceId) : null
  const tops = of ? [...new Set([fileId, ...(await sameOriginals(tx, of, file.externalId!))])] : [fileId]
  const files = await goingWith(tx, tops, true)
  const ids = idList(files.map((f) => f.id))
  const [quotes] = await tx.named('knowledge.removal.preview_quotes')<{ n: number }>`
    select ((select count(*) from requirement_sources where org_id = ${tx.orgId} and file_id = any(${ids}::uuid[]) and removed_at is null)
      + (select count(*) from open_point_sides where org_id = ${tx.orgId} and file_id = any(${ids}::uuid[]))
      + (select count(*) from spec_past_versions where org_id = ${tx.orgId} and proof_file_id = any(${ids}::uuid[]) and state = 'taken_over'))::int as n`
  return {
    versions: files.reduce((n, f) => n + f.versions, 0),
    bytes: files.reduce((n, f) => n + f.bytes, 0),
    attached: files.filter((f) => !tops.includes(f.id)).length,
    copies: tops.length - 1,
    quotes: Number(quotes?.n ?? 0),
    hasOriginal: of !== null,
  }
}
