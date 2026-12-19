/**
 * System design documents and the links of every document (SPC-09 step 3). System design documents are made and
 * changed through SPC-08's project document routes (`specs-project-docs.ts`, `kind: 'system_design'`); these routes
 * read them and their links.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/design-documents   specs.designDocs.list       specs.document.read
 * GET  /api/v1/orgs/:orgId/documents/:documentId/links                  specs.designDocs.links      specs.document.read
 * GET  /api/v1/orgs/:orgId/documents/:documentId/backlinks              specs.designDocs.backlinks  specs.document.read
 * POST /api/v1/orgs/:orgId/documents/:documentId/links/check            specs.designDocs.check      specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/paths?q=
 *                                                                        specs.designDocs.paths      specs.project.view
 * GET  /api/v1/orgs/:orgId/documents/:documentId/mentions               specs.designDocs.mentions        specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/mentions?kind=&ref= specs.designDocs.mentionedIn     specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/mention-targets?q=&kind=
 *                                                                        specs.designDocs.mentionTargets  specs.document.read
 *
 * The check asks for a check of the document's code links against its repository's default branch now (202: a job
 * runs it; the links route then shows the result), and the paths route gives the 50 best matches of `q` (1 to 200
 * characters) among the files and folders of a connected repository's default branch, for the link picker (60 a
 * minute per person). Both read GitHub, so both are off while the `specs.repo_sync` kill switch is (403
 * `feature_disabled`).
 *
 * A link is a plain relative Markdown link, as it works in the repository and on GitHub: relative to the document's
 * own file there (a system design document's export path; `<specs_root>/<slug>/<kind>.md` for a spec's documents;
 * `<steering_root>/<name>.md` for product and steering documents), with an optional line anchor `#L10` or `#L10-L20`.
 * `#[[file:path]]` and `#[[folder:path]]` references are relative to the repository root. A link to another document's
 * file is a `document` link; any other path a `code` link; a link with a scheme (`https:`, `mailto:`, …) is `external`
 * and is never fetched. Its `href` is stored as written: one that `isSafeHref` refuses (`javascript:`, `data:`) is
 * shown as text, never as a link.
 *
 * Mentions (DOC-4) are such links too, as `@` writes them: a document or one of its headings is the relative link to
 * its file (`…/requirements.md#session-timeout`); a work item, knowledge file, feedback item or theme is a link to its
 * address in the web app with its key (or the file's name) as text. `mentions` gives a document's mentions with what
 * they name now (the chips), `mentionedIn` the documents of a project that mention one of its items ("Mentioned in"),
 * and `mentionTargets` what `@` offers for a query.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SpecDocumentKindSchema } from './specs.ts'
import { DESIGN_EXPORT_PATH_CHARS, DesignScopeSchema } from './specs-project-docs.ts'

export const DOCUMENT_LINK_KINDS = ['code', 'document', 'external'] as const
export const DocumentLinkKindSchema = z.enum(DOCUMENT_LINK_KINDS)
export type DocumentLinkKind = z.infer<typeof DocumentLinkKindSchema>

/**
 * `ok`: the path is on the default branch (a line anchor within the file); `missing`: it is not (or the anchor is past
 * the last line); `outside_repo`: it leaves the repository root (never sent to GitHub); `unchecked`: not checked yet,
 * not checkable (an outside address, a link past the 500 checked) or not visible in a truncated tree.
 */
export const DOCUMENT_LINK_STATUSES = ['ok', 'missing', 'outside_repo', 'unchecked'] as const
export const DocumentLinkStatusSchema = z.enum(DOCUMENT_LINK_STATUSES)
export type DocumentLinkStatus = z.infer<typeof DocumentLinkStatusSchema>

/** Limits of the links (the limits catalogue lists them). */
export const DESIGN_DOC_LIMITS = {
  /** Distinct links stored per document; the rest are not stored. */
  linksStored: 1000,
  /** Links checked against the repository per document; the rest stay `unchecked`. */
  linksChecked: 500,
  /** "Check again" requests a minute per person. */
  checksPerMinute: 6,
  /** Characters of a stored link (`href`); a longer one is not stored. */
  hrefChars: 2048,
  /** Links listed per document in one backlink. */
  backlinkHrefs: 20,
  /** Documents listed by the backlinks route. */
  backlinks: 500,
} as const

export const DocumentLink = z.strictObject({
  id: Id,
  kind: DocumentLinkKindSchema,
  /** The link as written in the document. */
  href: z.string().min(1).max(DESIGN_DOC_LIMITS.hrefChars),
  /** The repository path it points at; null for an outside address or a path leaving the repository. */
  targetPath: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS).nullable(),
  /** The document whose file that path is (a `document` link). */
  targetDocumentId: Id.nullable(),
  lineFrom: z.number().int().min(1).nullable(),
  lineTo: z.number().int().min(1).nullable(),
  status: DocumentLinkStatusSchema,
  /** The default branch commit the status was read at. */
  checkedCommitSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  checkedAt: Timestamp.nullable(),
})
export type DocumentLink = z.infer<typeof DocumentLink>

/** Why the last check of a document's links failed (its links keep their last status). */
export const LINK_CHECK_ERRORS = ['github_unavailable', 'rate_limited', 'installation_suspended', 'installation_removed', 'repository_removed', 'no_repository'] as const
export const LinkCheckErrorSchema = z.enum(LINK_CHECK_ERRORS)

/** The last check of a document's links against its repository's default branch. */
export const LinkCheckState = z.strictObject({
  repositoryId: Id.nullable(),
  /** When the last check succeeded, and the commit it read. */
  checkedAt: Timestamp.nullable(),
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  /** When a check was last tried. */
  attemptedAt: Timestamp.nullable(),
  /** When the next check runs: one queued after a change (the end of its minute), by "Check again", or a retry. */
  nextCheckAt: Timestamp.nullable(),
  error: LinkCheckErrorSchema.nullable(),
  /** True while checks are switched off (`specs.repo_sync`): "Link checks are paused". */
  paused: z.boolean(),
})
export type LinkCheckState = z.infer<typeof LinkCheckState>

export const DocumentLinkList = z.strictObject({
  items: z.array(DocumentLink).max(DESIGN_DOC_LIMITS.linksStored),
  check: LinkCheckState,
  /** The document's own file in its repository, which its relative links start from (the link picker); null without one. */
  filePath: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS).nullable(),
  /** The connected repository its code links point into (a system design document's own, else the project's first); the path picker searches it. */
  repositoryId: Id.nullable(),
})
export type DocumentLinkList = z.infer<typeof DocumentLinkList>

/** Counts of a document's links: by kind, and the code and document links by status. */
export const DocumentLinkCounts = z.strictObject({
  code: z.number().int().min(0),
  document: z.number().int().min(0),
  external: z.number().int().min(0),
  ok: z.number().int().min(0),
  missing: z.number().int().min(0),
  outsideRepo: z.number().int().min(0),
  unchecked: z.number().int().min(0),
})
export type DocumentLinkCounts = z.infer<typeof DocumentLinkCounts>

export const DesignDocumentSummary = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  scope: DesignScopeSchema,
  exportPath: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS),
  repositoryId: Id.nullable(),
  revision: z.number().int().min(1),
  links: DocumentLinkCounts,
  /** When its links were last checked (null before the first check). */
  checkedAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type DesignDocumentSummary = z.infer<typeof DesignDocumentSummary>

export const DesignDocumentList = z.strictObject({
  items: z.array(DesignDocumentSummary).max(1000),
})
export type DesignDocumentList = z.infer<typeof DesignDocumentList>

export const ListDesignDocsQuery = z.strictObject({
  scope: DesignScopeSchema.optional(),
})

/** A document whose links point at this one ("Linked from"). */
export const Backlink = z.strictObject({
  documentId: Id,
  kind: SpecDocumentKindSchema,
  title: z.string().max(200),
  /** A project document's name; null for a spec's document. */
  name: z.string().max(64).nullable(),
  specId: Id.nullable(),
  specSlug: z.string().max(64).nullable(),
  specTitle: z.string().max(200).nullable(),
  /** Its links to this document, as written (at most 20). */
  links: z
    .array(z.strictObject({ href: z.string().min(1).max(DESIGN_DOC_LIMITS.hrefChars), lineFrom: z.number().int().min(1).nullable(), lineTo: z.number().int().min(1).nullable() }))
    .max(DESIGN_DOC_LIMITS.backlinkHrefs),
})
export type Backlink = z.infer<typeof Backlink>

export const BacklinkList = z.strictObject({
  items: z.array(Backlink).max(DESIGN_DOC_LIMITS.backlinks),
})
export type BacklinkList = z.infer<typeof BacklinkList>

/** The answer to "check again now": the check as it stands; the job's result shows in the links route. */
export const LinkCheckStarted = z.strictObject({
  check: LinkCheckState,
})
export type LinkCheckStarted = z.infer<typeof LinkCheckStarted>

/** Limits of the path picker (the limits catalogue lists them). */
export const REPOSITORY_PATH_LIMITS = {
  /** Characters of a query. */
  queryChars: 200,
  /** Paths in one answer. */
  results: 50,
  /** Searches a minute per person. */
  searchesPerMinute: 60,
} as const

export const RepositoryPathsQuery = z.strictObject({
  q: z.string().min(1).max(REPOSITORY_PATH_LIMITS.queryChars),
})

export const REPOSITORY_PATH_TYPES = ['file', 'folder'] as const

export const RepositoryPath = z.strictObject({
  path: z.string().min(1).max(4096),
  type: z.enum(REPOSITORY_PATH_TYPES),
})
export type RepositoryPath = z.infer<typeof RepositoryPath>

export const RepositoryPathList = z.strictObject({
  /** The best matches first. */
  items: z.array(RepositoryPath).max(REPOSITORY_PATH_LIMITS.results),
  /** The default branch commit searched. */
  commitSha: z.string().regex(/^[0-9a-f]{40,64}$/),
  /** GitHub listed only part of the repository's files (over 100,000): some paths cannot be found. */
  truncated: z.boolean(),
})
export type RepositoryPathList = z.infer<typeof RepositoryPathList>

// ---- mentions (DOC-4) ----

/** Limits of mentions (the limits catalogue lists them). */
export const MENTION_LIMITS = {
  /** Item mentions stored per document (one per item). */
  stored: 1000,
  /** Links to other documents a document's chips resolve. */
  documentChips: 1000,
  /** Documents listed under "Mentioned in". */
  mentionedIn: 500,
  /** Matches of each kind the picker offers. */
  targetsPerKind: 8,
  /** Characters of the picker's query. */
  queryChars: 200,
} as const

/** What `@` can name: a document (or one of its headings), or an item of the project. */
export const MENTION_TARGET_KINDS = ['document', 'work_item', 'knowledge', 'feedback', 'theme'] as const
export const MentionTargetKindSchema = z.enum(MENTION_TARGET_KINDS)
export type MentionTargetKind = z.infer<typeof MentionTargetKindSchema>

/** The items a mention can name (not a document). */
export const MENTION_ITEM_KINDS = ['work_item', 'knowledge', 'feedback', 'theme'] as const
export const MentionItemKindSchema = z.enum(MENTION_ITEM_KINDS)

/** An item's key (`NEX-41`, `FB-7`, `THM-2`) or a knowledge file's id. */
const MentionRef = z.string().min(1).max(64)

/** A mention in a document, with what it names now (its chip). */
export const DocumentMention = z.strictObject({
  /** The link as written. */
  href: z.string().min(1).max(DESIGN_DOC_LIMITS.hrefChars),
  target: MentionTargetKindSchema,
  /** The item's key, or the knowledge file's id; null for a document. */
  ref: MentionRef.nullable(),
  /** A document mention: the document, and where the web app shows it. */
  documentId: Id.nullable(),
  documentKind: SpecDocumentKindSchema.nullable(),
  documentName: z.string().max(64).nullable(),
  specSlug: z.string().max(64).nullable(),
  /** A heading link: the heading's slug. */
  heading: z.string().max(1000).nullable(),
  /** The item's title (a knowledge file's name) or the document's title now; null when the item is gone. */
  title: z.string().max(1000).nullable(),
  /** The item's status now (a work item's, feedback item's, theme's or knowledge file's); null for a document. */
  status: z.string().max(32).nullable(),
  /** False: the item is gone, or the heading is no longer in the document (a broken link). */
  found: z.boolean(),
})
export type DocumentMention = z.infer<typeof DocumentMention>

export const DocumentMentionList = z.strictObject({
  items: z.array(DocumentMention).max(MENTION_LIMITS.stored + MENTION_LIMITS.documentChips),
})
export type DocumentMentionList = z.infer<typeof DocumentMentionList>

export const MentionedInQuery = z.strictObject({
  kind: MentionItemKindSchema,
  ref: MentionRef,
})

export const MentionTargetsQuery = z.strictObject({
  q: z.string().trim().min(1).max(MENTION_LIMITS.queryChars),
  kind: MentionTargetKindSchema.optional(),
})

/** Something `@` offers. */
export const MentionTarget = z.strictObject({
  kind: MentionTargetKindSchema,
  /** The item's key, or the knowledge file's id; null for a document. */
  ref: MentionRef.nullable(),
  documentId: Id.nullable(),
  documentKind: SpecDocumentKindSchema.nullable(),
  documentName: z.string().max(64).nullable(),
  specSlug: z.string().max(64).nullable(),
  specTitle: z.string().max(200).nullable(),
  /** The document's or item's title, or the knowledge file's name. */
  title: z.string().max(1000),
  status: z.string().max(32).nullable(),
  /** A document's file in the repository, which a relative link points at; null for an item. */
  path: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS).nullable(),
})
export type MentionTarget = z.infer<typeof MentionTarget>

export const MentionTargetList = z.strictObject({
  items: z.array(MentionTarget).max(MENTION_LIMITS.targetsPerKind * MENTION_TARGET_KINDS.length),
})
export type MentionTargetList = z.infer<typeof MentionTargetList>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const RepositoryParams = z.strictObject({ orgId: Id, projectId: Id, repositoryId: Id })

export const SPECS_DESIGN_DOCS_ROUTES = {
  'specs.designDocs.list': defineRoute({
    id: 'specs.designDocs.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-documents',
    params: ProjectParams,
    query: ListDesignDocsQuery,
    response: DesignDocumentList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.links': defineRoute({
    id: 'specs.designDocs.links',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/links',
    params: DocumentParams,
    response: DocumentLinkList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.backlinks': defineRoute({
    id: 'specs.designDocs.backlinks',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/backlinks',
    params: DocumentParams,
    response: BacklinkList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.check': defineRoute({
    id: 'specs.designDocs.check',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/links/check',
    params: DocumentParams,
    response: LinkCheckStarted,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.designDocs.paths': defineRoute({
    id: 'specs.designDocs.paths',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/paths',
    params: RepositoryParams,
    query: RepositoryPathsQuery,
    response: RepositoryPathList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.mentions': defineRoute({
    id: 'specs.designDocs.mentions',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/mentions',
    params: DocumentParams,
    response: DocumentMentionList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.mentionedIn': defineRoute({
    id: 'specs.designDocs.mentionedIn',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/mentions',
    params: ProjectParams,
    query: MentionedInQuery,
    response: BacklinkList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.designDocs.mentionTargets': defineRoute({
    id: 'specs.designDocs.mentionTargets',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/mention-targets',
    params: ProjectParams,
    query: MentionTargetsQuery,
    response: MentionTargetList,
    auth: 'session',
    scope: 'org',
  }),
} as const
