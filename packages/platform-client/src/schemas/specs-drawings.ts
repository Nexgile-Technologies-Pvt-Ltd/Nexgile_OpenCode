/**
 * KNW-5 (#1944): clickable designs and slides as pages (docs/specs/clickable-designs.md).
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/drawings          specs.drawings.list
 * POST   …/spec-projects/:projectId/drawings                           specs.drawings.create
 * GET    /api/v1/orgs/:orgId/documents/:documentId/drawings             specs.drawings.ofDocument
 * GET    /api/v1/orgs/:orgId/drawings/:drawingId                        specs.drawings.get
 * PATCH  …/:drawingId                                                   specs.drawings.update
 * DELETE …/:drawingId                                                   specs.drawings.delete
 * GET    …/:drawingId/versions/:number                                  specs.drawings.html
 * POST   …/:drawingId/versions                                          specs.drawings.addVersion
 * POST   …/:drawingId/versions/:number/keep                             specs.drawings.keep
 * DELETE …/:drawingId/versions/:number                                  specs.drawings.drop
 * POST   …/:drawingId/comments                                          specs.drawings.comment
 * PATCH  …/:drawingId/comments/:commentId                               specs.drawings.changeComment
 * DELETE …/:drawingId/comments/:commentId                               specs.drawings.deleteComment
 *
 * A drawing is one HTML page in versions, of a requirement (then who reads its document sees it, a guest too) or of the project. A person
 * uploads a page, or the agent of a chat makes one (`propose_drawing`). What the agent makes is a draft: only the person who asked for it
 * sees it, until they keep it; nobody else can, and after 7 days it is gone.
 *
 * - Read: `specs.document.read` on its document, or `specs.project.view`. Comments: `specs.document.comment`. A new page, a new version,
 *   a new name and deleting: `specs.document.edit`.
 * - A page is text to the service: at most 2 MB of UTF-8 without a credential (400 `validation_failed`, `details.reason` = `secret`). The web app draws it in the frame of
 *   the frames origin only, where it has no network, no cookies and no way out; `reaches` names what it would have loaded.
 * - While the kill switch `specs.drawings` is off, what there is can be read and deleted, and nothing is made (403 `feature_disabled`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { HTML_REACHES_MAX } from './specs-attachments.ts'

export const DRAWING_KINDS = ['clickable', 'slides'] as const
export type DrawingKind = (typeof DRAWING_KINDS)[number]

export const DRAWINGS_LIMITS = {
  /** Drawings of a project. */
  perProject: 200,
  /** Versions of one drawing. */
  versions: 50,
  htmlBytes: 2 * 1024 * 1024,
  /** A page in a body: each character may need six in JSON. */
  bodyBytes: 13 * 1024 * 1024,
  titleChars: 200,
  noteChars: 500,
  slides: 20,
  marks: 200,
  /** Comments of one drawing, and the characters of one. */
  comments: 200,
  commentChars: 4000,
  /** The words of the part that was pressed. */
  placeChars: 120,
  /** Criteria that stand beside a drawing. */
  criteria: 200,
  /** A draft that nobody kept goes after so many days. */
  draftDays: 7,
} as const

const Line = (max: number) =>
  z.string().trim().min(1).max(max).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).refine(isOneLine, { message: ONE_LINE_MESSAGE })
const CriterionId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/, { message: 'must be the id of a requirement or a criterion, such as 1.2' })
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable()

/** Where in the page a comment is: the place that was pressed, as shares of the page's size, and what stands there. */
export const DrawingPlace = z.strictObject({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  /** The words of the part; empty where nothing is written. */
  words: z.string().max(DRAWINGS_LIMITS.placeChars),
  criterion: CriterionId.nullable(),
  /** Slides: which one, from 1. */
  slide: z.number().int().min(1).max(DRAWINGS_LIMITS.slides).nullable(),
})
export type DrawingPlace = z.infer<typeof DrawingPlace>

export const Drawing = z.strictObject({
  id: Id,
  projectId: Id,
  kind: z.enum(DRAWING_KINDS),
  title: z.string().max(DRAWINGS_LIMITS.titleChars),
  /** What it draws; null: something of the whole project. */
  document: z.strictObject({ id: Id, kind: z.string().max(40), title: z.string().max(300), specSlug: z.string().max(100).nullable(), /** Of a document of the project itself. */ name: z.string().max(200).nullable() }).nullable(),
  requirement: z.string().max(40).nullable(),
  /** The newest version that the caller sees. */
  version: z.number().int().min(1),
  /** That version is the agent's, and the caller has not kept it. */
  isDraft: z.boolean(),
  openComments: z.number().int().min(0),
  updatedAt: Timestamp,
})
export type Drawing = z.infer<typeof Drawing>

export const DrawingVersion = z.strictObject({
  number: z.number().int().min(1),
  isByAgent: z.boolean(),
  /** What changed, in the words of who made it. */
  note: z.string().max(DRAWINGS_LIMITS.noteChars),
  madeBy: Person,
  madeAt: Timestamp,
  /** Null: a draft. */
  keptAt: Timestamp.nullable(),
  /** The criteria that its parts carry. */
  marks: z.array(z.string().max(40)).max(DRAWINGS_LIMITS.marks),
  reaches: z.array(z.string().max(255)).max(HTML_REACHES_MAX),
  slides: z.number().int().min(1).max(DRAWINGS_LIMITS.slides).nullable(),
})
export type DrawingVersion = z.infer<typeof DrawingVersion>

export const DrawingComment = z.strictObject({
  id: Id,
  version: z.number().int().min(1),
  body: z.string().max(DRAWINGS_LIMITS.commentChars),
  place: DrawingPlace.nullable(),
  author: Person,
  createdAt: Timestamp,
  doneAt: Timestamp.nullable(),
  doneBy: Person,
  /** The caller wrote it, or may moderate the comments. */
  mayDelete: z.boolean(),
})
export type DrawingComment = z.infer<typeof DrawingComment>

export const DrawingDetail = Drawing.extend({
  /** The title of the requirement now; null without one, or when the document has it no more. */
  requirementTitle: z.string().max(300).nullable(),
  /** The criteria of the requirement (of the whole document without one) as they are now. */
  criteria: z.array(z.strictObject({ id: z.string().max(40), text: z.string().max(4000) })).max(DRAWINGS_LIMITS.criteria),
  /** Newest first, with the drafts of the caller. */
  versions: z.array(DrawingVersion).min(1).max(DRAWINGS_LIMITS.versions),
  comments: z.array(DrawingComment).max(DRAWINGS_LIMITS.comments),
  may: z.strictObject({ comment: z.boolean(), edit: z.boolean() }),
})
export type DrawingDetail = z.infer<typeof DrawingDetail>

export const DrawingList = z.strictObject({
  items: z.array(Drawing).max(DRAWINGS_LIMITS.perProject),
  /** The kill switch: while it is off nothing is made. */
  enabled: z.boolean(),
  mayEdit: z.boolean(),
})
export type DrawingList = z.infer<typeof DrawingList>

const Html = z.string().min(1).max(DRAWINGS_LIMITS.htmlBytes)

export const CreateDrawingBody = z
  .strictObject({
    kind: z.enum(DRAWING_KINDS),
    title: Line(DRAWINGS_LIMITS.titleChars),
    html: Html,
    documentId: Id.optional(),
    requirement: CriterionId.optional(),
  })
  .refine((b) => b.requirement === undefined || b.documentId !== undefined, { message: 'a requirement needs its document', path: ['documentId'] })
export type CreateDrawingBody = z.input<typeof CreateDrawingBody>

export const AddDrawingVersionBody = z
  .strictObject({
    /** The newest version that the caller saw: 409 `conflict` (`reason: 'newer_version'`) when somebody made one since. */
    after: z.number().int().min(1),
    /** A page … */
    html: Html.optional(),
    /** … or an earlier version, brought back as the newest. */
    from: z.number().int().min(1).optional(),
    note: Line(DRAWINGS_LIMITS.noteChars).optional(),
  })
  .refine((b) => (b.html === undefined) !== (b.from === undefined), { message: 'must have either html or from' })
export type AddDrawingVersionBody = z.input<typeof AddDrawingVersionBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DrawingParams = z.strictObject({ orgId: Id, drawingId: Id })
const VersionParams = DrawingParams.extend({ number: z.coerce.number().int().min(1).max(100_000) })
const CommentParams = DrawingParams.extend({ commentId: Id })
const Nothing = z.strictObject({})
const READ = { auth: 'session_or_token', scopes: ['specs:read'], scope: 'org' } as const
/** People change drawings in the web app; the agent of a chat only proposes. */
const PERSON = { auth: 'session', scope: 'org' } as const
const PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId/drawings'
const ONE = '/api/v1/orgs/:orgId/drawings/:drawingId'

export const SPECS_DRAWING_ROUTES = {
  'specs.drawings.list': defineRoute({ id: 'specs.drawings.list', method: 'GET', path: PROJECT, params: ProjectParams, response: DrawingList, ...READ }),
  'specs.drawings.create': defineRoute({
    id: 'specs.drawings.create',
    method: 'POST',
    path: PROJECT,
    params: ProjectParams,
    body: CreateDrawingBody,
    maxBodyBytes: DRAWINGS_LIMITS.bodyBytes,
    response: DrawingDetail,
    status: 201,
    idempotency: 'supported',
    ...PERSON,
  }),
  'specs.drawings.ofDocument': defineRoute({
    id: 'specs.drawings.ofDocument',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/drawings',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    response: DrawingList,
    ...READ,
  }),
  'specs.drawings.get': defineRoute({ id: 'specs.drawings.get', method: 'GET', path: ONE, params: DrawingParams, response: DrawingDetail, ...READ }),
  'specs.drawings.update': defineRoute({
    id: 'specs.drawings.update',
    method: 'PATCH',
    path: ONE,
    params: DrawingParams,
    /** `was`: what the person saw. When somebody else gave another title since, nothing changes: 409 `conflict`, reason `changed_meanwhile`, with what stands there `now`. */
    body: z.strictObject({ title: Line(DRAWINGS_LIMITS.titleChars), was: z.strictObject({ title: z.string().max(1000) }).optional() }),
    response: DrawingDetail,
    ...PERSON,
  }),
  'specs.drawings.delete': defineRoute({ id: 'specs.drawings.delete', method: 'DELETE', path: ONE, params: DrawingParams, response: Nothing, ...PERSON }),
  'specs.drawings.html': defineRoute({
    id: 'specs.drawings.html',
    method: 'GET',
    path: `${ONE}/versions/:number`,
    params: VersionParams,
    // JSON, so that no browser reads it as a page of the app's origin
    response: z.strictObject({ number: z.number().int().min(1), html: z.string().max(DRAWINGS_LIMITS.htmlBytes) }),
    ...READ,
  }),
  'specs.drawings.addVersion': defineRoute({
    id: 'specs.drawings.addVersion',
    method: 'POST',
    path: `${ONE}/versions`,
    params: DrawingParams,
    body: AddDrawingVersionBody,
    maxBodyBytes: DRAWINGS_LIMITS.bodyBytes,
    response: DrawingDetail,
    status: 201,
    idempotency: 'supported',
    ...PERSON,
  }),
  'specs.drawings.keep': defineRoute({ id: 'specs.drawings.keep', method: 'POST', path: `${ONE}/versions/:number/keep`, params: VersionParams, response: DrawingDetail, ...PERSON }),
  // a drawing whose only version was the draft goes with it
  'specs.drawings.drop': defineRoute({ id: 'specs.drawings.drop', method: 'DELETE', path: `${ONE}/versions/:number`, params: VersionParams, response: z.strictObject({ drawing: DrawingDetail.nullable() }), ...PERSON }),
  'specs.drawings.comment': defineRoute({
    id: 'specs.drawings.comment',
    method: 'POST',
    path: `${ONE}/comments`,
    params: DrawingParams,
    body: z.strictObject({ version: z.number().int().min(1), body: z.string().trim().min(1).max(DRAWINGS_LIMITS.commentChars), place: DrawingPlace.optional() }),
    response: DrawingDetail,
    status: 201,
    idempotency: 'supported',
    ...PERSON,
  }),
  'specs.drawings.changeComment': defineRoute({
    id: 'specs.drawings.changeComment',
    method: 'PATCH',
    path: `${ONE}/comments/:commentId`,
    params: CommentParams,
    body: z.strictObject({ done: z.boolean() }),
    response: DrawingDetail,
    ...PERSON,
  }),
  'specs.drawings.deleteComment': defineRoute({ id: 'specs.drawings.deleteComment', method: 'DELETE', path: `${ONE}/comments/:commentId`, params: CommentParams, response: DrawingDetail, ...PERSON }),
} as const
