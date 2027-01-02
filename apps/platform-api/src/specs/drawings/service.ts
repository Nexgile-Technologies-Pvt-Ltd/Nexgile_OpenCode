/**
 * Clickable designs and slides (KNW-5, docs/specs/clickable-designs.md): what changes them. Each function works in the caller's
 * transaction, after the route or the tool asked for the right.
 *
 * - A page is checked before it is stored (`pageOf`): UTF-8 of at most 2 MB, something of HTML, no credential. Its scripts are not
 *   refused: nothing of a page runs anywhere but in the frame of the frames origin, which has no network, no cookies and no way out.
 *   What the page would load from outside is noted (`reaches`), so that the web app can say why something is missing.
 * - What the agent makes is a draft of the person who asked for it (`made_by`, `kept_at` null): a drawing changes for others only when
 *   that person keeps it. A new draft stands on the one before it; keeping it keeps those too, so that the versions tell what happened.
 * - A drawing is locked while it changes. Whoever changed what somebody else changed in the meantime is told (409 `newer_version`).
 * - Activity and audit name ids, kinds and counts, never a title, a word of a page or of a comment. A draft is in neither.
 */
import type { OrgTx } from '@nexgile/db'
import { DRAWINGS_LIMITS, type DrawingKind, type DrawingPlace } from '@nexgile/platform-client'
import { isHtmlPage, marksOfDrawing, slidesOfDrawing } from '@nexgile/spec-model/drawings'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { htmlNetworkReaches, inspectAttachment } from '../attachment-inspect.ts'
import type { SpecsChangeActor, SpecsContext, SpecsLimitName } from '../store.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { findDrawing, requireDrawing, type DrawingRow } from './store.ts'

export const DRAWINGS_FLAG = 'specs.drawings'

/** The documents that a drawing is of. A note of the knowledge can be closed to some of its project, so none is. */
export const DRAWN_KINDS: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'feature', 'design', 'system_design', 'product', 'steering'])

export type DrawingsContext = Pick<SpecsContext, 'audit' | 'onActivityJob' | 'onLimit' | 'now'>

export interface CheckedPage {
  html: string
  marks: string[]
  reaches: string[]
  slides: number | null
}

const refusal = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('validation_failed', message, { details: { reason, field: 'body.html', ...more } })

/** The page as it is stored, or 400 `validation_failed` with `details.reason`: `empty`, `too_large`, `not_html`, `not_text`, `secret`, `no_slides`, `too_many_slides`. */
export function pageOf(kind: DrawingKind, given: string): CheckedPage {
  const html = given.charCodeAt(0) === 0xfeff ? given.slice(1) : given
  if (html.trim() === '') throw refusal('empty', 'The page is empty.')
  const bytes = new TextEncoder().encode(html)
  if (bytes.length > DRAWINGS_LIMITS.htmlBytes) throw refusal('too_large', 'The page is larger than 2 MB.', { max: DRAWINGS_LIMITS.htmlBytes, size: bytes.length })
  const verdict = inspectAttachment(bytes, 'text/html')
  if (!verdict.ok) {
    if (verdict.reason === 'secret_in_attachment') throw refusal('secret', 'The page looks like it holds a password or a key.', verdict.rule ? { rule: verdict.rule } : {})
    throw refusal('not_text', 'The file is not a page in UTF-8.')
  }
  if (!isHtmlPage(html)) throw refusal('not_html', 'The file is not an HTML page.')
  const slides = kind === 'slides' ? slidesOfDrawing(html) : null
  if (slides === 0) throw refusal('no_slides', 'The page has no slide: each is a <section data-slide>.')
  if (slides !== null && slides > DRAWINGS_LIMITS.slides) throw refusal('too_many_slides', `The page has more than ${DRAWINGS_LIMITS.slides} slides.`, { max: DRAWINGS_LIMITS.slides, slides })
  return { html, marks: marksOfDrawing(html), reaches: htmlNetworkReaches(html), slides }
}

export interface DrawingOf {
  projectId: string
  documentId: string | null
  requirement: string | null
}

/** The document of a new drawing, in its project; 400 for one that has no drawings. */
async function checkDocument(tx: OrgTx, of: DrawingOf): Promise<void> {
  if (!of.documentId) return
  const [document] = await tx.named('specs.drawings.document')<{ kind: string }>`
    select d.kind from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${of.documentId} and d.project_id = ${of.projectId} and d.deleted_at is null and s.deleted_at is null`
  if (!document) throw new ApiError('not_found')
  if (!DRAWN_KINDS.has(document.kind)) throw new ApiError('validation_failed', 'This kind of document has no drawings.', { details: { reason: 'document_kind', field: 'body.documentId' } })
}

export interface MadeBy {
  /** The agent of a chat, for the person who asked: a draft until they keep it. */
  agent: boolean
  /** What changed. */
  note: string
}

async function insertVersion(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, drawingId: string, number: number, page: CheckedPage, by: MadeBy): Promise<void> {
  const at = new Date(c.now())
  await tx.named('specs.drawings.insert_version')`
    insert into spec_drawing_versions (org_id, drawing_id, number, html, is_by_agent, note, marks, reaches, slides, made_by, made_at, kept_by, kept_at)
    values (${tx.orgId}, ${drawingId}, ${number}, ${page.html}, ${by.agent}, ${by.note}, ${page.marks}::jsonb, ${page.reaches}::jsonb, ${page.slides}, ${actor.userId}::uuid, ${at},
      ${by.agent ? null : actor.userId}::uuid, ${by.agent ? null : at})`
}

const touch = (tx: OrgTx, c: DrawingsContext, id: string) => tx.named('specs.drawings.touch')`update spec_drawings set updated_at = ${new Date(c.now())} where org_id = ${tx.orgId} and id = ${id}`

function limitReached(c: DrawingsContext, limit: SpecsLimitName, max: number, message: string): ApiError {
  c.onLimit?.(limit)
  return new ApiError('limit_reached', message, { details: { limit, max } })
}

export async function createDrawing(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, of: DrawingOf, input: { kind: DrawingKind; title: string; html: string }, by: MadeBy): Promise<string> {
  const page = pageOf(input.kind, input.html)
  await checkDocument(tx, of)
  // one new drawing of a project at a time, so that the count holds until the transaction ends
  await tx.named('specs.drawings.project')`select pg_advisory_xact_lock(hashtextextended(${`specs.drawings:${of.projectId}`}, 0))`
  const [row] = await tx.named('specs.drawings.count')<{ count: number }>`select count(*)::int as count from spec_drawings where org_id = ${tx.orgId} and project_id = ${of.projectId}`
  if ((row?.count ?? 0) >= DRAWINGS_LIMITS.perProject) throw limitReached(c, 'drawings_per_project', DRAWINGS_LIMITS.perProject, `A project has at most ${DRAWINGS_LIMITS.perProject} clickable designs and slides.`)
  const id = Bun.randomUUIDv7()
  const at = new Date(c.now())
  await tx.named('specs.drawings.insert')`
    insert into spec_drawings (id, org_id, project_id, kind, title, document_id, requirement, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${of.projectId}, ${input.kind}, ${input.title}, ${of.documentId}::uuid, ${of.requirement}, ${actor.userId}::uuid, ${at}, ${at})`
  await insertVersion(tx, c, actor, id, 1, page, by)
  if (!by.agent) await record(tx, c, actor, 'specs.drawing.created', { id, projectId: of.projectId, documentId: of.documentId, kind: input.kind }, 1, false)
  return id
}

type Recorded = Pick<DrawingRow, 'id' | 'projectId' | 'documentId' | 'kind'>

async function record(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, verb: 'specs.drawing.created' | 'specs.drawing.changed', of: Recorded, version: number, byAgent: boolean): Promise<void> {
  await recordSpecsEvent(tx, c, {
    projectId: of.projectId,
    verb,
    objectType: 'spec_drawing',
    objectId: of.id,
    ...(of.documentId ? { documentId: of.documentId } : {}),
    ...eventActor(actor),
    data: { kind: of.kind, version, byAgent },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

const newerVersion = () => new ApiError('conflict', 'Somebody made a newer version in the meantime. Look at it, then try again.', { details: { reason: 'newer_version' } })

/** The number of the next version, after the one that the caller saw (`after`); the drawing is locked. */
async function nextNumber(tx: OrgTx, c: DrawingsContext, row: DrawingRow & { version: number }, after: number): Promise<number> {
  if (row.version !== after) throw newerVersion()
  const [all] = await tx.named('specs.drawings.numbers')<{ count: number; top: number }>`
    select count(*)::int as count, max(number)::int as top from spec_drawing_versions where org_id = ${tx.orgId} and drawing_id = ${row.id}`
  if (all!.count >= DRAWINGS_LIMITS.versions) throw limitReached(c, 'drawing_versions', DRAWINGS_LIMITS.versions, `A drawing has at most ${DRAWINGS_LIMITS.versions} versions: make a new one of the newest.`)
  return all!.top + 1
}

/** A new version: a page, or an earlier version brought back. */
export async function addVersion(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, id: string, input: { after: number; html: string } | { after: number; from: number }, by: MadeBy): Promise<number> {
  const row = await requireDrawing(tx, actor.userId, id, { lock: true })
  const number = await nextNumber(tx, c, row, input.after)
  let html: string
  if ('html' in input) html = input.html
  else {
    const [old] = await tx.named('specs.drawings.old')<{ html: string }>`
      select html from spec_drawing_versions where org_id = ${tx.orgId} and drawing_id = ${id} and number = ${input.from} and (kept_at is not null or made_by = ${actor.userId}::uuid)`
    if (!old) throw new ApiError('not_found')
    html = old.html
  }
  // a person changes what they look at: a draft of theirs below it stays as the version it is
  if (!by.agent) await keepUpTo(tx, c, actor, id, number)
  await insertVersion(tx, c, actor, id, number, pageOf(row.kind, html), by)
  if (!by.agent) {
    await touch(tx, c, id)
    await record(tx, c, actor, 'specs.drawing.changed', row, number, false)
  }
  return number
}

async function keepUpTo(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, id: string, number: number): Promise<number> {
  const kept = await tx.named('specs.drawings.keep')`
    update spec_drawing_versions set kept_at = ${new Date(c.now())}, kept_by = ${actor.userId}::uuid
    where org_id = ${tx.orgId} and drawing_id = ${id} and number <= ${number} and kept_at is null and made_by = ${actor.userId}::uuid returning number`
  return kept.length
}

/**
 * The person keeps the agent's draft: from now on everybody sees it. Keeping it twice keeps it once. When somebody else made a version
 * since, the draft becomes the newest (409 would leave the person with something nobody else can see and no way on), and theirs stays
 * in the list of versions.
 */
export async function keepVersion(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, id: string, number: number): Promise<void> {
  const row = await requireDrawing(tx, actor.userId, id, { lock: true })
  const [version] = await tx.named('specs.drawings.draft')<{ isKept: boolean; isKnown: boolean }>`
    select v.kept_at is not null as "isKept", exists (select 1 from spec_drawing_versions k where k.org_id = v.org_id and k.drawing_id = v.drawing_id and k.kept_at is not null) as "isKnown"
    from spec_drawing_versions v where v.org_id = ${tx.orgId} and v.drawing_id = ${id} and v.number = ${number} and (v.kept_at is not null or v.made_by = ${actor.userId}::uuid)`
  if (!version) throw new ApiError('not_found')
  if (version.isKept) return
  if ((await keepUpTo(tx, c, actor, id, number)) === 0) return
  let newest = number
  if (row.version > number && !row.isDraft) {
    const [all] = await tx.named('specs.drawings.top')<{ top: number }>`select max(number)::int as top from spec_drawing_versions where org_id = ${tx.orgId} and drawing_id = ${id}`
    newest = all!.top + 1
    await tx.named('specs.drawings.renumber')`update spec_drawing_versions set number = ${newest} where org_id = ${tx.orgId} and drawing_id = ${id} and number = ${number}`
    await tx.named('specs.drawings.renumber_comments')`update spec_drawing_comments set version = ${newest} where org_id = ${tx.orgId} and drawing_id = ${id} and version = ${number}`
  }
  await touch(tx, c, id)
  await record(tx, c, actor, version.isKnown ? 'specs.drawing.changed' : 'specs.drawing.created', row, newest, true)
}

/** The person does not want the draft. A drawing that has nothing else goes with it: answers whether it is still there. */
export async function dropVersion(tx: OrgTx, actor: SpecsChangeActor, id: string, number: number): Promise<boolean> {
  await requireDrawing(tx, actor.userId, id, { lock: true })
  const [version] = await tx.named('specs.drawings.dropped')<{ isKept: boolean }>`
    select kept_at is not null as "isKept" from spec_drawing_versions where org_id = ${tx.orgId} and drawing_id = ${id} and number = ${number} and (kept_at is not null or made_by = ${actor.userId}::uuid)`
  if (!version) throw new ApiError('not_found')
  if (version.isKept) throw new ApiError('conflict', 'This version is kept already.', { details: { reason: 'kept' } })
  await tx.named('specs.drawings.drop')`delete from spec_drawing_versions where org_id = ${tx.orgId} and drawing_id = ${id} and number = ${number}`
  await tx.named('specs.drawings.drop_comments')`delete from spec_drawing_comments where org_id = ${tx.orgId} and drawing_id = ${id} and version = ${number}`
  const left = await tx.named('specs.drawings.left')`select 1 from spec_drawing_versions where org_id = ${tx.orgId} and drawing_id = ${id} limit 1`
  if (left.length === 0) await tx.named('specs.drawings.delete_empty')`delete from spec_drawings where org_id = ${tx.orgId} and id = ${id}`
  return (await findDrawing(tx, actor.userId, id)) !== null
}

export async function renameDrawing(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, id: string, title: string, was?: { title: string }): Promise<void> {
  const row = await requireDrawing(tx, actor.userId, id, { lock: true })
  refuseOverwriting({ title: row.title }, { title }, was)
  if (row.title === title) return
  await tx.named('specs.drawings.rename')`update spec_drawings set title = ${title}, updated_at = ${new Date(c.now())} where org_id = ${tx.orgId} and id = ${id}`
  if (!(row.isDraft && row.version === 1)) await record(tx, c, actor, 'specs.drawing.changed', row, row.version, false)
}

export async function deleteDrawing(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, id: string): Promise<void> {
  const row = await requireDrawing(tx, actor.userId, id, { lock: true })
  await tx.named('specs.drawings.delete')`delete from spec_drawings where org_id = ${tx.orgId} and id = ${id}`
  await recordSpecsEvent(tx, c, {
    projectId: row.projectId,
    verb: 'specs.drawing.deleted',
    objectType: 'spec_drawing',
    objectId: id,
    ...(row.documentId ? { documentId: row.documentId } : {}),
    ...eventActor(actor),
    data: { kind: row.kind, versions: row.version },
    // one of a document, or one that was never shown to anybody, stays unnamed for who may not open it
    ...(row.documentId || (row.isDraft && row.version === 1) ? {} : { objectName: row.title }),
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

export async function addComment(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, id: string, input: { version: number; body: string; place: DrawingPlace | null }): Promise<string> {
  // locked, so that the count holds
  const row = await requireDrawing(tx, actor.userId, id, { lock: true })
  const [version] = await tx.named('specs.drawings.commented')`
    select 1 from spec_drawing_versions where org_id = ${tx.orgId} and drawing_id = ${id} and number = ${input.version} and (kept_at is not null or made_by = ${actor.userId}::uuid)`
  if (!version) throw new ApiError('not_found')
  const [all] = await tx.named('specs.drawings.comment_count')<{ count: number }>`select count(*)::int as count from spec_drawing_comments where org_id = ${tx.orgId} and drawing_id = ${id}`
  if (all!.count >= DRAWINGS_LIMITS.comments) throw limitReached(c, 'drawing_comments', DRAWINGS_LIMITS.comments, `A drawing has at most ${DRAWINGS_LIMITS.comments} comments: delete some first.`)
  const commentId = Bun.randomUUIDv7()
  await tx.named('specs.drawings.insert_comment')`
    insert into spec_drawing_comments (id, org_id, drawing_id, version, body, place, author_id, created_at)
    values (${commentId}, ${tx.orgId}, ${id}, ${input.version}, ${input.body}, ${input.place}::jsonb, ${actor.userId}::uuid, ${new Date(c.now())})`
  if (!row.isDraft) {
    await recordSpecsEvent(tx, c, {
      projectId: row.projectId,
      verb: 'specs.drawing.commented',
      objectType: 'spec_drawing',
      objectId: id,
      ...(row.documentId ? { documentId: row.documentId } : {}),
      ...eventActor(actor),
      data: { kind: row.kind, commentId, hasPlace: input.place !== null },
      ...(actor.meta ? { meta: actor.meta } : {}),
    })
  }
  return commentId
}

/** Done, or open again. Doing it twice, or two people at once, leaves the first one's name. */
export async function setCommentDone(tx: OrgTx, c: DrawingsContext, actor: SpecsChangeActor, id: string, commentId: string, isDone: boolean): Promise<void> {
  await requireDrawing(tx, actor.userId, id)
  const rows = await tx.named('specs.drawings.comment_done')`
    update spec_drawing_comments set done_at = case when ${isDone} then coalesce(done_at, ${new Date(c.now())}) end, done_by = case when not ${isDone} then null when done_at is null then ${actor.userId}::uuid else done_by end
    where org_id = ${tx.orgId} and drawing_id = ${id} and id = ${commentId} returning id`
  if (rows.length === 0) throw new ApiError('not_found')
}

export async function deleteComment(tx: OrgTx, actor: SpecsChangeActor, id: string, commentId: string, moderates: boolean): Promise<void> {
  await requireDrawing(tx, actor.userId, id)
  const [comment] = await tx.named('specs.drawings.comment_of')<{ authorId: string | null }>`
    select author_id as "authorId" from spec_drawing_comments where org_id = ${tx.orgId} and drawing_id = ${id} and id = ${commentId}`
  if (!comment) throw new ApiError('not_found')
  if (!moderates && comment.authorId !== actor.userId) throw new ApiError('forbidden', 'Whoever wrote a comment deletes it, or somebody who may edit the document.')
  await tx.named('specs.drawings.delete_comment')`delete from spec_drawing_comments where org_id = ${tx.orgId} and id = ${commentId}`
}
