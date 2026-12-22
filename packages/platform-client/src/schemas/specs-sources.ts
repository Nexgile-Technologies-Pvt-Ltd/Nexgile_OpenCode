/**
 * TRC-1: the sources of a requirement: where it comes from, with the version and the words it rests on.
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/sources             specs.sources.list      specs.document.read
 * POST   /api/v1/orgs/:orgId/documents/:documentId/sources             specs.sources.create    specs.document.edit, or specs.document.suggest for one of the person's own pending suggestion (201; Idempotency-Key)
 * DELETE /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId   specs.sources.remove    the same
 * GET    /api/v1/orgs/:orgId/document-versions/:versionId/sources      specs.sources.version   specs.document.read
 *
 * A source belongs to a place of a document (`anchor`): a criterion or a requirement by its ID, another heading by its
 * slug after `#`. It follows the place when the text is renumbered, moved or reworded, and never changes the text.
 *
 * What a source says is shown only to people who may open what it names, checked at each read: anyone else gets its
 * place, kind and date (`readable: false`), never a name, a quote or an address.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SUGGESTION_SOURCES, SuggestionSourceRef } from './specs-suggestions.ts'

/** What a source can be: a knowledge file, a web page, a file attached to a chat, a work item, a comment, or what a person said. */
export const REQUIREMENT_SOURCE_KINDS = ['knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement'] as const
export type RequirementSourceKind = (typeof REQUIREMENT_SOURCE_KINDS)[number]

/** How a source came to be: named by the person or agent, found in the note of an old suggestion, or imported with the spec. */
export const REQUIREMENT_SOURCE_ORIGINS = ['named', 'note', 'imported'] as const
export type RequirementSourceOrigin = (typeof REQUIREMENT_SOURCE_ORIGINS)[number]

/** `active`: it counts. `proposed`: it waits with its suggestion. `removed`: taken away (listed with a version only). */
export const REQUIREMENT_SOURCE_STATES = ['active', 'proposed', 'removed'] as const
export type RequirementSourceState = (typeof REQUIREMENT_SOURCE_STATES)[number]

export const REQUIREMENT_SOURCE_FILE_STATES = ['here', 'deleted', 'not_in_project'] as const
export type RequirementSourceFileState = (typeof REQUIREMENT_SOURCE_FILE_STATES)[number]

export const REQUIREMENT_SOURCE_LIMITS = {
  anchorChars: 200,
  quoteChars: 1000,
  labelChars: 300,
  urlChars: 2000,
  headings: 12,
  headingChars: 200,
  /** Active and proposed sources of one document. */
  perDocument: 2000,
  /** Of one place of a document. */
  perAnchor: 50,
  /** Of one page of the list. */
  page: 500,
} as const

const L = REQUIREMENT_SOURCE_LIMITS

/** Why a source was refused (`source_refused`, `details.problem`). */
export const REQUIREMENT_SOURCE_PROBLEMS = [
  /** The document has no such criterion, requirement or heading. */
  'anchor_not_found',
  /** The document has this ID more than once: it does not say which place is meant. */
  'anchor_repeated',
  /** The suggestion it goes with leaves the place as it was. */
  'anchor_unchanged',
  /** No such file, work item, comment or attachment, or the person may not open it. */
  'not_found',
  /** The file has no text (yet). */
  'no_text',
  /** The version named is no longer the one whose text is kept. */
  'version_not_kept',
  /** The words are not in the text of the file. */
  'quote_not_found',
  'quote_too_short',
  'quote_too_long',
  'quote_missing',
  /** The place has this source already. */
  'already_there',
] as const
export type RequirementSourceProblem = (typeof REQUIREMENT_SOURCE_PROBLEMS)[number]

const Anchor = z.string().trim().min(1).max(L.anchorChars)
const Quote = z.string().trim().min(1).max(L.quoteChars * 4)

/** An address of a web page: `http` or `https`, without a user name or password. */
const SourceUrl = z
  .string()
  .trim()
  .max(L.urlChars)
  .refine((value) => {
    if (/[\s\p{Cc}]/u.test(value) || !URL.canParse(value)) return false
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '' && url.username === '' && url.password === ''
  }, 'must be a web address (http or https)')

/** What a new source names. The server checks that the person may open it, and that the words are in it. */
export const RequirementSourceTarget = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('knowledge'),
    fileId: Id,
    /** The version the words were read in; refused (`version_not_kept`) when the file's text is of another one by now. */
    version: z.number().int().min(1).optional(),
    /** The heading above the words: it chooses between equal passages. */
    section: z.string().trim().max(600).optional(),
    quote: Quote,
  }),
  z.strictObject({ kind: z.literal('attachment'), attachmentId: Id, section: z.string().trim().max(600).optional(), quote: Quote }),
  z.strictObject({ kind: z.literal('web'), url: SourceUrl, title: z.string().trim().max(L.labelChars).optional(), quote: Quote.optional() }),
  z.strictObject({ kind: z.literal('work_item'), workItemId: Id }),
  z.strictObject({ kind: z.literal('comment'), commentId: Id }),
  z.strictObject({ kind: z.literal('statement'), statement: z.string().trim().min(3).max(L.quoteChars) }),
])
export type RequirementSourceTarget = z.infer<typeof RequirementSourceTarget>

export const CreateRequirementSourceBody = z.strictObject({
  /** `1.2`, `REQ-CHK-003`, `#payment-rules`, as the document writes it. */
  anchor: Anchor,
  target: RequirementSourceTarget,
  /** One of the person's own pending suggestions of the document: the source counts once it is accepted. */
  suggestionId: Id.optional(),
})
export type CreateRequirementSourceBody = z.infer<typeof CreateRequirementSourceBody>

export const RequirementSource = z.strictObject({
  id: Id,
  documentId: Id,
  anchor: z.string().max(L.anchorChars),
  /** The words of its place when they were last read (the document's own text), so an open editor finds it at once. */
  anchorText: z.string().max(1000),
  /** The place is no longer in the document (its criterion was deleted); the source comes back with it. */
  anchorGone: z.boolean(),
  state: z.enum(REQUIREMENT_SOURCE_STATES),
  kind: z.enum(REQUIREMENT_SOURCE_KINDS),
  createdAt: Timestamp,
  /** Whether the reader may open what it names. When not, everything below is null. */
  readable: z.boolean(),
  /** The suggestion it was named with. */
  suggestionId: Id.nullable(),
  /** The file's name, the page's title, the work item's key and title, the comment's author; null for a statement. */
  name: z.string().max(L.labelChars).nullable(),
  /** The knowledge file; null for one that is not in this organisation (an import) or that was deleted for good. */
  fileId: Id.nullable(),
  fileVersion: z.number().int().min(1).nullable(),
  /** The file's version now, to say that a newer one exists. */
  fileCurrentVersion: z.number().int().min(1).nullable(),
  /** The work item, the comment or the attachment. */
  refId: Id.nullable(),
  url: z.string().max(L.urlChars).nullable(),
  headingPath: z.array(z.string().max(L.headingChars)).max(L.headings).nullable(),
  /** The words it rests on; what a person said; the comment as it is now (its start). */
  quote: z.string().max(L.quoteChars).nullable(),
  origin: z.enum(REQUIREMENT_SOURCE_ORIGINS).nullable(),
  /** The suggestion's words were changed after the source was named and before it was accepted. */
  changedAfterNamed: z.boolean().nullable(),
  /** Of a knowledge file: `here`; `deleted`; or `not_in_project`, for one that an imported spec named and that is not here. Null for another kind. */
  fileState: z.enum(REQUIREMENT_SOURCE_FILE_STATES).nullable(),
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  source: z.enum(SUGGESTION_SOURCES).nullable(),
  sourceRef: SuggestionSourceRef.nullable(),
})
export type RequirementSource = z.infer<typeof RequirementSource>

export const ListRequirementSourcesQuery = z.strictObject({
  /** Only one place of the document. */
  anchor: Anchor.optional(),
  /** `active` (default): what counts; `proposed`: what waits with a suggestion; `all`: both. */
  state: z.enum(['active', 'proposed', 'all']).default('active'),
  limit: z.coerce.number().int().min(1).max(L.page).default(L.page),
  cursor: z.string().min(1).max(512).optional(),
})
export type ListRequirementSourcesQuery = z.input<typeof ListRequirementSourcesQuery>

export const RequirementSourceList = z.strictObject({
  items: z.array(RequirementSource).max(L.page),
  nextCursor: z.string().min(1).max(512).nullable(),
})
export type RequirementSourceList = z.infer<typeof RequirementSourceList>

export const VersionRequirementSources = z.strictObject({ items: z.array(RequirementSource).max(L.perDocument) })
export type VersionRequirementSources = z.infer<typeof VersionRequirementSources>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

export const SPECS_SOURCES_ROUTES = {
  'specs.sources.list': defineRoute({
    id: 'specs.sources.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/sources',
    params: DocumentParams,
    query: ListRequirementSourcesQuery,
    response: RequirementSourceList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.sources.create': defineRoute({
    id: 'specs.sources.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/sources',
    params: DocumentParams,
    body: CreateRequirementSourceBody,
    response: RequirementSource,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.sources.remove': defineRoute({
    id: 'specs.sources.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId',
    params: z.strictObject({ orgId: Id, documentId: Id, sourceId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  /** The sources a version of the document had. */
  'specs.sources.version': defineRoute({
    id: 'specs.sources.version',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/document-versions/:versionId/sources',
    params: z.strictObject({ orgId: Id, versionId: Id }),
    response: VersionRequirementSources,
    auth: 'session',
    scope: 'org',
  }),
} as const
