/**
 * TRC-9: the mark "Rests on restricted sources" of a document, with the strictest label of what it rests on.
 *
 * A document rests on a file
 *
 * - when one of its requirements names it as a source (`requirement_sources`), whoever wrote it, or names a ticket's comment that only
 *   some people may read;
 * - when a person let an agent's text from it through (`document_restricted_sources`): while the suggestion waits, and once it was
 *   accepted.
 *
 * What the file is now decides, not what it was: a label that an Admin made stricter is on the document at once, and a file that was
 * opened to everybody marks nothing. Only for a file that is gone counts what it was.
 *
 * An Admin of the project may take the mark away, with a reason. A source that comes later brings it back.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { DocumentMark, DocumentRestricted } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { SpecsChangeActor } from '../store.ts'
import { peopleOf, peopleOfOrg, restrictedAmong, strictestLabel, type RestrictedFile } from './files.ts'

interface SourceRow {
  documentId: string
  projectId: string
  /** What it is: a file, or the comment of a ticket. */
  fileId: string | null
  /** A ticket's comment that only some people may read, or what was kept of a file that is gone. */
  labelId: string | null
  limited: boolean
  kept: boolean
}

/** What the documents rest on by now, except what an Admin's removal covers. */
async function sourcesOf(tx: OrgTx, documentIds: readonly string[]): Promise<SourceRow[]> {
  if (documentIds.length === 0) return []
  const ids = textArray([...new Set(documentIds)])
  return tx.named('specs.restricted.sources')<SourceRow>`
    select d.id as "documentId", d.project_id as "projectId", s.file_id as "fileId", s.label_id as "labelId", s.limited, s.kept
    from spec_documents d left join document_mark_removals m on m.org_id = d.org_id and m.document_id = d.id
      cross join lateral (
        select r.file_id, null::uuid as label_id, false as limited, false as kept, r.activated_at as since from requirement_sources r
        where r.org_id = d.org_id and r.document_id = d.id and r.file_id is not null and r.activated_at is not null and r.removed_at is null
        union all
        select null, null, true, false, r.activated_at from requirement_sources r join tracker_comments c on c.org_id = r.org_id and c.id = r.ref_id
        where r.org_id = d.org_id and r.document_id = d.id and r.kind = 'ticket' and c.limited and r.activated_at is not null and r.removed_at is null
        union all
        select k.file_id, k.label_id, k.closed, true, k.added_at from document_restricted_sources k left join spec_suggestions g on g.org_id = k.org_id and g.id = k.suggestion_id
        where k.org_id = d.org_id and k.document_id = d.id and (k.suggestion_id is null or g.status in ('pending', 'accepted'))
      ) s
    where d.org_id = ${tx.orgId} and d.id = any(${ids}::uuid[]) and (m.removed_at is null or s.since > m.removed_at)`
}

/** Files that still have a row: whether they are restricted is asked anew. Whoever reads: it answers no more than that they are there. */
async function stillThere(tx: OrgTx, fileIds: readonly string[]): Promise<Set<string>> {
  if (fileIds.length === 0) return new Set()
  const rows = await tx.named('specs.restricted.there')<{ id: string }>`select id from knowledge_files_there(${textArray([...new Set(fileIds)])}::uuid[]) t(id)`
  return new Set(rows.map((r) => r.id))
}

/** What stands for the id of a file that is gone: only its label and that it was closed are kept. */
const GONE = 'kept:'

export interface MarkOptions {
  /** Who may see the text where it goes: the project's people, or everybody of the organisation once it leaves the project. */
  reach?: 'project' | 'organisation'
}

/** The marks of these documents, by document; one without a mark is not among them. */
export async function marksOf(tx: OrgTx, documentIds: readonly string[], { reach = 'project' }: MarkOptions = {}): Promise<Map<string, DocumentMark>> {
  const out = new Map<string, DocumentMark>()
  for (const [documentId, one] of await restingOn(tx, documentIds, reach)) out.set(documentId, await markOf(tx, one))
  return out
}

/** The files behind the marks of these documents, each once: for who needs more than the mark (publishing). */
export async function restrictedUnder(tx: OrgTx, documentIds: readonly string[], { reach = 'project' }: MarkOptions = {}): Promise<RestrictedFile[]> {
  const files = new Map([...(await restingOn(tx, documentIds, reach)).values()].flatMap((one) => [...one.files]))
  return [...files.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
}

/** One mark for several documents that go out together, and for `quoted` files whose words go with them; null when none of them has one. */
export async function markOfAll(tx: OrgTx, documentIds: readonly string[], options: MarkOptions = {}, quoted: { projectId: string; fileIds: readonly string[] } | null = null): Promise<DocumentMark | null> {
  const all = [...(await restingOn(tx, documentIds, options.reach ?? 'project')).values()]
  const people = all[0]?.people ?? (options.reach === 'organisation' ? await peopleOfOrg(tx) : quoted ? await peopleOf(tx, quoted.projectId) : [])
  const others = quoted ? await restrictedAmong(tx, quoted.projectId, people, quoted.fileIds) : []
  if (all.length === 0 && others.length === 0) return null
  return markOf(tx, { people, comments: all.reduce((n, one) => n + one.comments, 0), files: new Map([...all.flatMap((one) => [...one.files]), ...others.map((f) => [f.id, f] as const)]) })
}

interface Resting {
  people: string[]
  /** Comments of tickets that only some people may read. */
  comments: number
  files: Map<string, RestrictedFile>
}

async function restingOn(tx: OrgTx, documentIds: readonly string[], reach: 'project' | 'organisation'): Promise<Map<string, Resting>> {
  const rows = await sourcesOf(tx, documentIds)
  const out = new Map<string, Resting>()
  if (rows.length === 0) return out
  const there = await stillThere(tx, rows.flatMap((r) => (r.kept && r.fileId ? [r.fileId] : [])))
  for (const projectId of new Set(rows.map((r) => r.projectId))) {
    const ofProject = rows.filter((r) => r.projectId === projectId)
    const people = reach === 'project' ? await peopleOf(tx, projectId) : await peopleOfOrg(tx)
    const now = new Map((await restrictedAmong(tx, projectId, people, ofProject.flatMap((r) => (r.fileId ? [r.fileId] : [])))).map((f) => [f.id, f]))
    for (const row of ofProject) {
      const found: RestrictedFile | null = row.fileId !== null && now.has(row.fileId) ? now.get(row.fileId)! : row.kept && !(row.fileId && there.has(row.fileId)) ? { id: row.fileId ?? `${GONE}${row.labelId ?? ''}`, labelId: row.labelId, readers: row.limited ? [] : null } : null
      const isComment = !row.kept && row.fileId === null
      if (!found && !isComment) continue
      const one = out.get(row.documentId) ?? { people, comments: 0, files: new Map() }
      if (found) one.files.set(found.id, found)
      else one.comments += 1
      out.set(row.documentId, one)
    }
  }
  return out
}

async function markOf(tx: OrgTx, { people, comments, files }: Resting): Promise<DocumentMark> {
  const all = [...files.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
  const closed = all.flatMap((f) => (f.readers === null ? [] : [f.readers]))
  return {
    files: all.length + comments,
    label: (await strictestLabel(tx, all.map((f) => f.labelId)))?.name ?? null,
    limited: closed.length > 0 || comments > 0,
    readers: closed.length === 0 || comments > 0 ? null : people.filter((id) => closed.every((readers) => readers.includes(id))).length,
    people: people.length,
    mark: createHash('sha256').update(JSON.stringify([all.map((f) => [f.id, f.labelId, f.readers !== null]), comments])).digest('hex'),
  }
}

/** The mark that a text with these files would give its document: what the person is asked about, and what they answer. */
export const markOfFiles = (tx: OrgTx, people: string[], files: readonly RestrictedFile[]): Promise<DocumentMark> => markOf(tx, { people, comments: 0, files: new Map(files.map((f) => [f.id, f])) })

/** The mark of one document, as its page shows it to `viewerId`. Somebody from outside learns that it has one, not how many people there are. */
export async function documentRestricted(tx: OrgTx, documentId: string, viewerId: string, mayRemove: boolean): Promise<DocumentRestricted> {
  const found = (await marksOf(tx, [documentId])).get(documentId) ?? null
  const mark = found && !(await peopleOfOrg(tx)).includes(viewerId) ? { ...found, readers: null, people: 0 } : found
  const [removed] = mayRemove
    ? await tx.named('specs.restricted.removal')<{ name: string | null; reason: string; at: Date }>`
        select left(u.display_name, 200) as name, m.reason, m.removed_at as at from document_mark_removals m left join users u on u.id = m.removed_by where m.org_id = ${tx.orgId} and m.document_id = ${documentId}`
    : []
  return { mark, mayRemove, removed: removed ? { personName: removed.name, reason: removed.reason, at: removed.at.toISOString() } : null }
}

/** Takes the mark away that the Admin saw: with another source since, they look again first. */
export async function removeMark(tx: OrgTx, audit: AuditSink, actor: SpecsChangeActor, document: { id: string; projectId: string }, seen: string, reason: string, now: Date): Promise<void> {
  await tx.named('specs.restricted.lock_document')`select id from spec_documents where org_id = ${tx.orgId} and id = ${document.id} for update`
  const mark = (await marksOf(tx, [document.id])).get(document.id)
  if (!mark || mark.mark !== seen) throw new ApiError('stale', 'What the document rests on has changed. Look at it again before you take the mark away.')
  await tx.named('specs.restricted.remove_mark')`
    insert into document_mark_removals (org_id, document_id, removed_by, reason, removed_at) values (${tx.orgId}, ${document.id}, ${actor.userId}, ${reason}, ${now})
    on conflict (org_id, document_id) do update set removed_by = excluded.removed_by, reason = excluded.reason, removed_at = excluded.removed_at`
  await audit.record(
    {
      action: 'specs.restricted.mark_removed',
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'spec_document', id: document.id },
      outcome: 'success',
      details: { project_id: document.projectId, document_id: document.id, sources: mark.files, label: mark.label !== null },
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

/** What a person let through goes into this document: with a suggestion, or as the text of a new document. */
export async function noteSources(tx: OrgTx, documentId: string, suggestionId: string | null, files: readonly RestrictedFile[], now: Date): Promise<void> {
  if (files.length === 0) return
  await tx.named('specs.restricted.note')`
    insert into document_restricted_sources (id, org_id, document_id, file_id, suggestion_id, label_id, closed, added_at)
    select gen_random_uuid(), ${tx.orgId}, ${documentId}, f.id, ${suggestionId}::uuid, f.label_id, f.closed, ${now}
    from jsonb_to_recordset(${JSON.stringify(files.map((f) => ({ id: f.id.startsWith(GONE) ? null : f.id, label_id: f.labelId, closed: f.readers !== null })))}::text::jsonb) f(id uuid, label_id uuid, closed boolean)
    on conflict do nothing`
}

/** The copy of a project has the marks of what was copied: its people did not see the question, and the text is the same. */
export async function copyMarks(tx: OrgTx, copies: ReadonlyMap<string, string>, now: Date): Promise<void> {
  for (const [source, { files, comments }] of await restingOn(tx, [...copies.keys()], 'project')) {
    // what is gone is one row together: it has no file of its own any more
    const gone = [...files.values()].filter((f) => f.id.startsWith(GONE))
    const label = await strictestLabel(tx, gone.map((f) => f.labelId))
    const closed = comments > 0 || gone.some((f) => f.readers !== null)
    await noteSources(tx, copies.get(source)!, null, [...[...files.values()].filter((f) => !gone.includes(f)), ...(label || closed ? [{ id: GONE, labelId: label?.id ?? null, readers: closed ? [] : null }] : [])], now)
  }
}
