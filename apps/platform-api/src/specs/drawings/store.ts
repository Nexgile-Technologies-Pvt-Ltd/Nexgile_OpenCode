/**
 * The rows of clickable designs and slides (KNW-5, migration drawings) and what the API answers of them. Everything is read for one
 * person: the agent's drafts are in no answer but that of the person who asked for them.
 */
import type { OrgTx } from '@nexgile/db'
import { DRAWINGS_LIMITS, type Drawing, type DrawingComment, type DrawingDetail, type DrawingKind, type DrawingPlace, type DrawingVersion } from '@nexgile/platform-client'
import { parseBugfix, parseRequirements } from '@nexgile/spec-model/grammar'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { ApiError } from '../../http/errors.ts'

const iso = (d: Date): string => d.toISOString()
const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`)
const person = (id: string | null, name: string | null) => (id ? { id, name: name === null ? null : cut(name, 200) } : null)

export interface DrawingRow {
  id: string
  projectId: string
  kind: DrawingKind
  title: string
  documentId: string | null
  documentKind: string | null
  documentTitle: string | null
  documentName: string | null
  specId: string | null
  specSlug: string | null
  requirement: string | null
  createdBy: string | null
  updatedAt: Date
  /** The newest version that this person sees; null: there is only somebody else's draft. */
  version: number | null
  isDraft: boolean
  openComments: number
}

/** A version that everybody sees, or a draft of this person. */
const SEEN = (tx: OrgTx, userId: string, v = tx.fragment`v`) => tx.fragment`(${v}.kept_at is not null or ${v}.made_by = ${userId}::uuid)`

const ROWS = (tx: OrgTx, userId: string) => tx.fragment`
  select w.id, w.project_id as "projectId", w.kind, w.title, w.document_id as "documentId", d.kind as "documentKind", coalesce(s.title, d.title) as "documentTitle", d.name as "documentName", s.id as "specId", s.slug as "specSlug",
    w.requirement, w.created_by as "createdBy", w.updated_at as "updatedAt", n.number as version, coalesce(n.kept_at is null, false) as "isDraft",
    (select count(*)::int from spec_drawing_comments c where c.org_id = w.org_id and c.drawing_id = w.id and c.done_at is null and c.version <= n.number) as "openComments"
  from spec_drawings w
    left join spec_documents d on d.org_id = w.org_id and d.id = w.document_id
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    left join lateral (select v.number, v.kept_at from spec_drawing_versions v where v.org_id = w.org_id and v.drawing_id = w.id and ${SEEN(tx, userId)} order by v.number desc limit 1) n on true
  where w.org_id = ${tx.orgId} and (w.document_id is null or (d.id is not null and d.deleted_at is null and s.deleted_at is null))`

/** A drawing as this person sees it; null when it is not there, its document is deleted, or it is only somebody else's draft. */
export async function findDrawing(tx: OrgTx, userId: string, id: string): Promise<(DrawingRow & { version: number }) | null> {
  const [row] = await tx.named('specs.drawings.one')<DrawingRow>`${ROWS(tx, userId)} and w.id = ${id}`
  return row && row.version !== null ? { ...row, version: row.version } : null
}

export async function requireDrawing(tx: OrgTx, userId: string, id: string, { lock = false }: { lock?: boolean } = {}): Promise<DrawingRow & { version: number }> {
  if (lock) await tx.named('specs.drawings.lock')`select id from spec_drawings where org_id = ${tx.orgId} and id = ${id} for update`
  const row = await findDrawing(tx, userId, id)
  if (!row) throw new ApiError('not_found')
  return row
}

/** Those of a project, or of one document of it, the last changed first. */
export async function drawingsOf(tx: OrgTx, userId: string, of: { projectId: string } | { documentId: string }): Promise<Drawing[]> {
  const rows = await tx.named('specs.drawings.list')<DrawingRow>`
    ${ROWS(tx, userId)} and ${'projectId' in of ? tx.fragment`w.project_id = ${of.projectId}` : tx.fragment`w.document_id = ${of.documentId}`}
    order by w.updated_at desc, w.id desc limit ${DRAWINGS_LIMITS.perProject}`
  return rows.flatMap((row) => (row.version === null ? [] : [drawingJson({ ...row, version: row.version })]))
}

export function drawingJson(row: DrawingRow & { version: number }): Drawing {
  return {
    id: row.id,
    projectId: row.projectId,
    kind: row.kind,
    title: row.title,
    document: row.documentId ? { id: row.documentId, kind: row.documentKind ?? '', title: cut(row.documentTitle ?? '', 300), specSlug: row.specSlug, name: row.documentName } : null,
    requirement: row.requirement,
    version: row.version,
    isDraft: row.isDraft,
    openComments: row.openComments,
    updatedAt: iso(row.updatedAt),
  }
}

interface VersionRow {
  number: number
  isByAgent: boolean
  note: string
  madeBy: string | null
  madeByName: string | null
  madeAt: Date
  keptAt: Date | null
  marks: string[]
  reaches: string[]
  slides: number | null
}

export async function versionsOf(tx: OrgTx, userId: string, drawingId: string): Promise<DrawingVersion[]> {
  const rows = await tx.named('specs.drawings.versions')<VersionRow>`
    select v.number, v.is_by_agent as "isByAgent", v.note, v.made_by as "madeBy", u.display_name as "madeByName", v.made_at as "madeAt", v.kept_at as "keptAt", v.marks, v.reaches, v.slides
    from spec_drawing_versions v left join users u on u.id = v.made_by
    where v.org_id = ${tx.orgId} and v.drawing_id = ${drawingId} and ${SEEN(tx, userId)} order by v.number desc limit ${DRAWINGS_LIMITS.versions}`
  return rows.map((v) => ({
    number: v.number,
    isByAgent: v.isByAgent,
    note: v.note,
    madeBy: person(v.madeBy, v.madeByName),
    madeAt: iso(v.madeAt),
    keptAt: v.keptAt && iso(v.keptAt),
    marks: v.marks,
    reaches: v.reaches,
    slides: v.slides,
  }))
}

/** The page of a version that this person sees. */
export async function htmlOf(tx: OrgTx, userId: string, drawingId: string, number: number): Promise<string | null> {
  const [row] = await tx.named('specs.drawings.html')<{ html: string }>`
    select v.html from spec_drawing_versions v where v.org_id = ${tx.orgId} and v.drawing_id = ${drawingId} and v.number = ${number} and ${SEEN(tx, userId)}`
  return row?.html ?? null
}

interface CommentRow {
  id: string
  version: number
  body: string
  place: DrawingPlace | null
  authorId: string | null
  authorName: string | null
  createdAt: Date
  doneAt: Date | null
  doneBy: string | null
  doneByName: string | null
}

/** The comments on what this person sees, the oldest first: one on somebody else's draft is not among them. */
export async function commentsOf(tx: OrgTx, reader: { userId: string; moderates: boolean }, drawingId: string, newest: number): Promise<DrawingComment[]> {
  const rows = await tx.named('specs.drawings.comments')<CommentRow>`
    select c.id, c.version, c.body, c.place, c.author_id as "authorId", a.display_name as "authorName", c.created_at as "createdAt", c.done_at as "doneAt", c.done_by as "doneBy", b.display_name as "doneByName"
    from spec_drawing_comments c left join users a on a.id = c.author_id left join users b on b.id = c.done_by
    where c.org_id = ${tx.orgId} and c.drawing_id = ${drawingId} and c.version <= ${newest} order by c.created_at, c.id limit ${DRAWINGS_LIMITS.comments}`
  return rows.map((c) => ({
    id: c.id,
    version: c.version,
    body: c.body,
    place: c.place,
    author: person(c.authorId, c.authorName),
    createdAt: iso(c.createdAt),
    doneAt: c.doneAt && iso(c.doneAt),
    doneBy: person(c.doneBy, c.doneByName),
    mayDelete: reader.moderates || c.authorId === reader.userId,
  }))
}

export interface DrawnText {
  requirementTitle: string | null
  criteria: Array<{ id: string; text: string }>
}
const NO_TEXT: DrawnText = { requirementTitle: null, criteria: [] }

/** The criteria of a requirement (of the whole document without one) in a document's text. */
export function drawnText(kind: string, markdown: string, requirement: string | null): DrawnText {
  if (kind === 'bugfix' && requirement === null) return { requirementTitle: null, criteria: (parseBugfix(markdown).criteria ?? []).slice(0, DRAWINGS_LIMITS.criteria).map((c) => ({ id: c.id, text: c.text.slice(0, 4000) })) }
  if (kind !== 'requirements') return NO_TEXT
  const criteria = (parseRequirements(markdown).criteria ?? []).map((c) => ({ id: c.id, text: c.text.slice(0, 4000) }))
  if (requirement === null) return { requirementTitle: null, criteria: criteria.slice(0, DRAWINGS_LIMITS.criteria) }
  const found = parseRequirementsMd(markdown).requirements.find((r) => r.id === requirement)
  if (!found) return NO_TEXT
  const ids = new Set(found.criteria.map((c) => c.id))
  return { requirementTitle: cut(found.title, 300), criteria: criteria.filter((c) => ids.has(c.id)).slice(0, DRAWINGS_LIMITS.criteria) }
}

export async function textOfDrawing(tx: OrgTx, row: Pick<DrawingRow, 'documentId' | 'documentKind' | 'requirement'>): Promise<DrawnText> {
  if (!row.documentId || (row.documentKind !== 'requirements' && row.documentKind !== 'bugfix')) return NO_TEXT
  const [document] = await tx.named('specs.drawings.text')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${row.documentId}`
  return document ? drawnText(row.documentKind, document.markdown, row.requirement) : NO_TEXT
}

export interface Reader {
  userId: string
  /** What they may do: `document.comment`, `document.edit`, `comment.moderate` of the document or the project. */
  allowed: ReadonlySet<string>
}

export async function detailOf(tx: OrgTx, reader: Reader, id: string, isOn: boolean): Promise<DrawingDetail> {
  const row = await requireDrawing(tx, reader.userId, id)
  return {
    ...drawingJson(row),
    ...(await textOfDrawing(tx, row)),
    versions: await versionsOf(tx, reader.userId, id),
    comments: await commentsOf(tx, { userId: reader.userId, moderates: reader.allowed.has('comment.moderate') }, id, row.version),
    may: { comment: isOn && reader.allowed.has('document.comment'), edit: isOn && reader.allowed.has('document.edit') },
  }
}
