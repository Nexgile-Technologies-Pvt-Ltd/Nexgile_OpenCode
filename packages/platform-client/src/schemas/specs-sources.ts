/**
 * TRC-1: the sources of a requirement: where it comes from, with the version and the words it rests on.
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/sources             specs.sources.list      specs.document.read
 * POST   /api/v1/orgs/:orgId/documents/:documentId/sources             specs.sources.create    specs.document.edit, or specs.document.suggest for one of the person's own pending suggestion (201; Idempotency-Key)
 * DELETE /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId   specs.sources.remove    the same
 * POST   /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/confirm   specs.sources.confirm   specs.document.edit, or who could edit the document were it not approved
 * GET    /api/v1/orgs/:orgId/documents/:documentId/code-files          specs.sources.codeFiles specs.document.read, with a role on the project
 * GET    /api/v1/orgs/:orgId/document-versions/:versionId/sources      specs.sources.version   specs.document.read
 *
 * A source belongs to a place of a document (`anchor`): a criterion or a requirement by its ID, another heading by its
 * slug after `#`. It follows the place when the text is renumbered, moved or reworded, and never changes the text.
 *
 * RUL-1: a source of the kind `code` names lines of a file of a connected repository at a commit; the server reads the
 * file and compares. While the host does not answer it is kept `unchecked` and compared later. A push that changes the
 * lines makes it `changed`, with what stands there now beside them (`now`), until a person says that it is still right.
 *
 * What a source says is shown only to people who may open what it names, checked at each read: anyone else gets its
 * place, kind and date (`readable: false`), never a name, a quote or an address.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { CodeCoverageErrorSchema } from './specs-design-docs.ts'
import { KnowledgeStateMark } from './knowledge-states.ts'
import { SUGGESTION_SOURCES, SuggestionSourceRef } from './specs-suggestions.ts'

/**
 * What a person or an agent can name as a source: a knowledge file, a web page, a file attached to a chat, a work item, a
 * comment, what a person said, or lines of code. `conclusion` (RUL-2) is named by agents only: why one concluded a rule
 * that no line of code says, in one sentence (`quote`).
 */
export const NAMED_SOURCE_KINDS = ['knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'conclusion'] as const
export type NamedSourceKind = (typeof NAMED_SOURCE_KINDS)[number]
/**
 * What a source can be. `open_point`: a point of the project that is not decided yet and concerns the place (REG-1);
 * once it is, a `statement` with the decision takes its place. Both name the point: `refId`, and its key in `name`.
 */
export const REQUIREMENT_SOURCE_KINDS = [...NAMED_SOURCE_KINDS, 'open_point'] as const
export type RequirementSourceKind = (typeof REQUIREMENT_SOURCE_KINDS)[number]

/** How a source came to be: named by the person or agent, found in the note of an old suggestion, or imported with the spec. */
export const REQUIREMENT_SOURCE_ORIGINS = ['named', 'note', 'imported'] as const
export type RequirementSourceOrigin = (typeof REQUIREMENT_SOURCE_ORIGINS)[number]

/** `active`: it counts. `proposed`: it waits with its suggestion. `removed`: taken away (listed with a version only). */
export const REQUIREMENT_SOURCE_STATES = ['active', 'proposed', 'removed'] as const
export type RequirementSourceState = (typeof REQUIREMENT_SOURCE_STATES)[number]

export const REQUIREMENT_SOURCE_FILE_STATES = ['here', 'deleted', 'not_in_project'] as const
export type RequirementSourceFileState = (typeof REQUIREMENT_SOURCE_FILE_STATES)[number]

/**
 * RUL-1: what is known of lines of code. `unchecked`: the host did not answer yet; `checked`: the lines hold the words;
 * `wrong`: they do not, found out later; `changed`: a push changed them; `gone`: a push took the file or the lines away.
 */
export const CODE_SOURCE_STATES = ['unchecked', 'checked', 'wrong', 'changed', 'gone'] as const
export type CodeSourceState = (typeof CODE_SOURCE_STATES)[number]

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
  /** RUL-1: lines of code. */
  codeLines: 20,
  codeChars: 4000,
  codePathChars: 1024,
  codeRepositoryChars: 512,
  codeRoutineChars: 200,
  codePartChars: 80,
  /** Files without evidence that are named for one repository. */
  filesNamed: 100,
  /** Reads of a document's files a minute per person (each may ask the host for the head of the default branch). */
  filesPerMinute: 30,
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
  // RUL-1, lines of code
  /** No repository of that name is connected to the project (or this answer may not read it). */
  'repository_not_connected',
  'commit_not_found',
  /** The repository has no such file at that commit. */
  'file_not_found',
  /** The file is larger than the server compares. */
  'file_too_large',
  /** The file has fewer lines (`details.lines`: how many). */
  'lines_outside',
  /** The words stand at other lines of the file (`details.places`). */
  'lines_wrong',
  'too_many_lines',
  /** The lines have more characters than one source may hold. */
  'lines_too_long',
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

/** A file of a repository: relative, with `/`, without `.` or `..`; a `./` or `/` in front is left out. */
export const CodePath = z
  .string()
  .trim()
  .max(L.codePathChars)
  .transform((value) => value.replace(/^(?:\.?\/)+/, ''))
  .refine((value) => value.length > 0 && !/[\p{Cc}\\]/u.test(value) && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..'), 'must be the path of a file in the repository, such as src/billing/refund.ts')

const CodeLine = z.number().int().min(1).max(10_000_000)
/** A whole commit id. */
export const CommitSha = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, 'must be a whole commit id (40 characters)')
const CodeWord = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/\p{Cc}/u.test(value), 'must be one line')

/** What a new source names, all but lines of code: also what a side of an open point can name (REG-1). */
export const WordsTarget = z.discriminatedUnion('kind', [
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
/** What a new source names. The server checks that the person may open it, and that the words are in it. */
export const RequirementSourceTarget = z.discriminatedUnion('kind', [
  ...WordsTarget.options,
  z.strictObject({
    kind: z.literal('code'),
    /** `owner/name` of a connected repository; without it the project's first one. */
    repository: z.string().trim().min(1).max(L.codeRepositoryChars).optional(),
    path: CodePath,
    lineFrom: CodeLine,
    lineTo: CodeLine,
    /** The commit the lines were read at; without it the head of the default branch. */
    commit: CommitSha.optional(),
    /** The lines, or the part of them that decides; without it the lines are taken as the file has them. */
    quote: z.string().min(1).max(L.codeChars * 2).optional(),
    routine: CodeWord(L.codeRoutineChars).optional(),
    /** A word for what the lines show: "the limit", "the exception". */
    part: CodeWord(L.codePartChars).optional(),
  }),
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

/** RUL-1: the lines of code a source names. */
export const RequirementSourceCode = z.strictObject({
  repository: z.string().max(L.codeRepositoryChars),
  /** The project's connection to it; null once it was taken away. */
  repositoryId: Id.nullable(),
  path: z.string().max(L.codePathChars),
  lineFrom: z.number().int().min(1),
  lineTo: z.number().int().min(1),
  /** Null while it was not named and the host has not answered yet. */
  commit: z.string().max(64).nullable(),
  routine: z.string().max(L.codeRoutineChars).nullable(),
  part: z.string().max(L.codePartChars).nullable(),
  /** The file's own lines, credentials masked; of an unchecked one what was copied, or null. */
  text: z.string().max(L.codeChars + 1000).nullable(),
  state: z.enum(CODE_SOURCE_STATES),
  checkedAt: Timestamp.nullable(),
  /** The lines on the repository's host, at the commit; null as well when the commit is gone. */
  url: z.string().max(4096).nullable(),
  /** When a push changed the lines last, or took them away; null while they are as they were read. */
  changedAt: Timestamp.nullable(),
  /** A forced push took the commit out of the default branch: `text` is what is left of it. */
  commitGone: z.boolean(),
  /** Of a `changed` one: what stands in the place of the lines now. */
  now: z
    .strictObject({
      path: z.string().max(L.codePathChars),
      lineFrom: z.number().int().min(1),
      lineTo: z.number().int().min(1),
      commit: z.string().max(64),
      text: z.string().max(L.codeChars + 1000),
      url: z.string().max(4096).nullable(),
    })
    .nullable(),
})
export type RequirementSourceCode = z.infer<typeof RequirementSourceCode>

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
  /** The words it rests on; what a person said; the comment as it is now (its start); why a rule was concluded. */
  quote: z.string().max(L.quoteChars).nullable(),
  origin: z.enum(REQUIREMENT_SOURCE_ORIGINS).nullable(),
  /** The suggestion's words were changed after the source was named and before it was accepted. */
  changedAfterNamed: z.boolean().nullable(),
  /** Of a knowledge file: `here`; `deleted`; or `not_in_project`, for one that an imported spec named and that is not here. Null for another kind. */
  fileState: z.enum(REQUIREMENT_SOURCE_FILE_STATES).nullable(),
  /** REG-3: whether the file is a draft, valid or replaced now; null while nothing says so, and for another kind. */
  documentState: KnowledgeStateMark.nullable(),
  /** The lines of a source of the kind `code`; null for another kind. */
  code: RequirementSourceCode.nullable(),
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

/** RUL-1.2: "still right": the lines that stand there now take the place of the old ones. */
export const ConfirmRequirementSourceBody = z.strictObject({
  /** The change the person looked at (`code.changedAt`): when a push changed the lines again since, it is refused. */
  changedAt: Timestamp,
})
export type ConfirmRequirementSourceBody = z.infer<typeof ConfirmRequirementSourceBody>

/**
 * RUL-1: how many of the files that a document's code links cover hold evidence of its rules, in each repository it
 * links (information only). `files` and `withEvidence` are null when the repository could not be read (`error`).
 */
export const DocumentCodeFiles = z.strictObject({
  repositories: z.array(
    z.strictObject({
      repositoryId: Id,
      fullName: z.string().max(512),
      files: z.number().int().min(0).nullable(),
      withEvidence: z.number().int().min(0).nullable(),
      /** The first of the files without evidence, by path. */
      without: z.array(z.string().max(4096)).max(L.filesNamed),
      error: CodeCoverageErrorSchema.nullable(),
    }),
  ),
})
export type DocumentCodeFiles = z.infer<typeof DocumentCodeFiles>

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
  'specs.sources.confirm': defineRoute({
    id: 'specs.sources.confirm',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/confirm',
    params: z.strictObject({ orgId: Id, documentId: Id, sourceId: Id }),
    body: ConfirmRequirementSourceBody,
    response: RequirementSource,
    auth: 'session',
    scope: 'org',
  }),
  /** RUL-1: the files of the document's code links, and how many of them hold evidence. */
  'specs.sources.codeFiles': defineRoute({
    id: 'specs.sources.codeFiles',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/code-files',
    params: DocumentParams,
    response: DocumentCodeFiles,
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
