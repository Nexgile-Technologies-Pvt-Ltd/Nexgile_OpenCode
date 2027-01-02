/**
 * TRC-1: the sources of a requirement: where it comes from, with the version and the words it rests on.
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/sources             specs.sources.list      specs.document.read
 * POST   /api/v1/orgs/:orgId/documents/:documentId/sources             specs.sources.create    specs.document.edit, or specs.document.suggest for one of the person's own pending suggestion (201; Idempotency-Key)
 * DELETE /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId   specs.sources.remove    the same
 * POST   /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/confirm   specs.sources.confirm   specs.document.edit, or who could edit the document were it not approved
 * PUT    /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/validity  specs.sources.validity.set   the same as confirm
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/sources-to-check      specs.sources.toCheck   specs.project.view, with a role on the project
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/requirements-without-source   specs.sources.without   the same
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
 * TRC-2: a new version of a knowledge file is compared with the passage each source quotes. One whose words changed, or
 * are gone, has a `change` with the passage before and now, until a person says that the place is still right, changes
 * the document, or removes the source. `specs.sources.toCheck` lists them for the project, lines of code included.
 *
 * DSI-5: a source of the kind `frame` names a frame in Figma by its link, of a file that the project reads frames of
 * (`schemas/specs-figma.ts`). Nexgile keeps what the frame shows and its picture (`frame`); while Figma lets us wait it is
 * `waiting`. When the frame shows something else, it is one of the sources to check, with both pictures.
 *
 * TRC-7: `specs.sources.without` lists the requirements that nobody named a source for, and how many of the project's
 * requirements have one. A source of a criterion is one of its requirement.
 *
 * TRC-3: a source in a file that was withdrawn (`withdrawn`) is one to check too, until a person says that the place still
 * holds, names another source instead (`replaces`), or the file comes back.
 *
 * JSY-3: a source of the kind `ticket` names words of a ticket that is copied from the organisation's Jira, or of a comment of it
 * by its number; the address leads to that comment. `ticket` says who wrote it, and whether the copy still says so.
 * DBR-2: a source of the kind `config_row` names a cell of a configuration table (`schemas/specs-config-tables.ts`): the
 * value and the day of its export (`configRow`). An import with another value there, or without the row, makes it one to check.
 *
 * What a source says is shown only to people who may open what it names, checked at each read: anyone else gets its
 * place, kind and date (`readable: false`), never a name, a quote or an address.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CODE_PATH_MAX_CHARS, CODE_REPOSITORY_MAX_CHARS, CodePath } from './code-path.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { ReleaseCoverageErrorSchema } from './specs-design-docs.ts'
import { KnowledgeOriginalPlace } from './knowledge-originals.ts'
import { KnowledgeStateMark } from './knowledge-states.ts'
import { KnowledgeTrustLevel } from './knowledge-trust.ts'
import { KnowledgeValidityBody, SourceValidity } from './knowledge-validity.ts'
import { KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS, KnowledgeWithdrawnMark } from './knowledge-withdrawals.ts'
import { CONFIG_TABLE_LIMITS, RequirementSourceConfigRow } from './specs-config-tables.ts'
import { FIGMA_LIMITS, RequirementSourceFrame } from './specs-figma.ts'
import { SPEC_PHASES } from './specs-approvals.ts'
import { RequirementSourceObservation } from './specs-lost-programs.ts'
import { RequirementSourceMeasurement } from './specs-measurements.ts'
import { RequirementSourceShared } from './specs-shared-requirements.ts'
import { OPEN_POINT_KINDS, OPEN_POINT_STATES } from './specs-open-point-kinds.ts'
import { SUGGESTION_SOURCES, SuggestionSourceRef } from './specs-suggestions.ts'
import { PicturePart } from './specs-taken.ts'

/**
 * What a person or an agent can name as a source: a knowledge file, a web page, a file attached to a chat, a work item, a
 * comment here, what a person said, lines of code, a frame in Figma, a ticket in Jira, or a cell of a
 * configuration table (`config_row`). `conclusion` (RUL-2) is named by agents only: why one concluded a rule
 * that no line of code says, in one sentence (`quote`).
 */
export const NAMED_SOURCE_KINDS = ['knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'conclusion', 'frame', 'ticket', 'config_row'] as const
export type NamedSourceKind = (typeof NAMED_SOURCE_KINDS)[number]
/**
 * What a source can be. `open_point`: a point of the project that is not decided yet and concerns the place (REG-1);
 * once it is, a `statement` with the decision takes its place. Both name the point: `refId`, and its key in `name`.
 * `change` (DBR-3.2): why the code of a rule was changed, kept from the answer to "Why?" (specs-rule-why.ts): the words
 * of a commit, a pull request, a ticket or a comment (`quote`), its `name` with the date of the change, and its `url`.
 * `measurement` (IMP-8): what was measured of the system that runs today (specs-measurements.ts). It comes with the target
 * that is set from it, never by itself.
 * `shared` (SGN-6): a requirement of another project whose text the place has (specs-shared-requirements.ts). It comes with
 * that text, never by itself.
 * `observation` (DBR-10): what was seen on a screen of a program whose source is lost (specs-lost-programs.ts). It comes with
 * the rule that is made from it, never by itself.
 */
export const REQUIREMENT_SOURCE_KINDS = [...NAMED_SOURCE_KINDS, 'open_point', 'change', 'measurement', 'shared', 'observation'] as const
export type RequirementSourceKind = (typeof REQUIREMENT_SOURCE_KINDS)[number]

/** How a source came to be: named by the person or agent, found in the note of an old suggestion, or imported with the spec. */
export const REQUIREMENT_SOURCE_ORIGINS = ['named', 'note', 'imported'] as const
export type RequirementSourceOrigin = (typeof REQUIREMENT_SOURCE_ORIGINS)[number]

/** `active`: it counts. `proposed`: it waits with its suggestion. `removed`: taken away (listed with a version only). */
export const REQUIREMENT_SOURCE_STATES = ['active', 'proposed', 'removed'] as const
export type RequirementSourceState = (typeof REQUIREMENT_SOURCE_STATES)[number]

export const REQUIREMENT_SOURCE_FILE_STATES = ['here', 'deleted', 'removed', 'not_in_project'] as const
export type RequirementSourceFileState = (typeof REQUIREMENT_SOURCE_FILE_STATES)[number]

/**
 * RUL-1: what is known of lines of code. `unchecked`: the host did not answer yet; `checked`: the lines hold the words;
 * `wrong`: they do not, found out later; `changed`: a push changed them; `gone`: a push took the file or the lines away.
 */
export const CODE_SOURCE_STATES = ['unchecked', 'checked', 'wrong', 'changed', 'gone'] as const
export type CodeSourceState = (typeof CODE_SOURCE_STATES)[number]
/** DBR-7: lines of a test, and whether its file says that it runs: one that is switched off proves nothing. */
export const TEST_CODE_STATES = ['on', 'off'] as const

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
  codePathChars: CODE_PATH_MAX_CHARS,
  codeRepositoryChars: CODE_REPOSITORY_MAX_CHARS,
  codeRoutineChars: 200,
  codePartChars: 80,
  /** TRC-2: a paragraph, list item or table row of a file, and the words in place of a quote. */
  passageChars: 3000,
  nowQuoteChars: 2000,
  /** What a person writes when they say that a place is still right. */
  confirmNoteChars: 500,
  /** Values of one quote that can be read in two ways. */
  twoWays: 20,
  /** One page of the sources to check, and the names of people who can open one that the reader cannot. */
  toCheckPage: 50,
  openers: 5,
  /** One page of the requirements without a source. */
  withoutPage: 100,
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
  /** The repository's `.nexgileignore` keeps the file from the agent that named it. */
  'file_hidden',
  /** The file is larger than the server compares. */
  'file_too_large',
  /** The file has fewer lines (`details.lines`: how many). */
  'lines_outside',
  /** The words stand at other lines of the file (`details.places`). */
  'lines_wrong',
  'too_many_lines',
  /** The lines have more characters than one source may hold. */
  'lines_too_long',
  /** DBR-7: the lines are of a test that its file switches off (`details.places`: with which line). */
  'test_off',
  // DSI-5, frames in Figma
  /** The address is not that of a frame in Figma. */
  'link_invalid',
  /** The project reads no frames of that file: an Owner or Admin of the organisation chooses it first. */
  'figma_file_not_chosen',
  /** The file has nothing there, or a whole page. */
  'frame_not_found',
  /** The project takes only frames that are marked ready for development. */
  'frame_not_ready',
  /** The same, and Figma does not answer now, so nobody knows whether it is. */
  'frame_not_read',
  'frame_too_large',
  // JSY-3, words of a ticket copied from Jira
  /** No ticket of this key is copied into the project, or its copy has no such comment (or this person may not read them). */
  'ticket_not_found',
  /** The ticket, or the comment, does not say these words, as of the last reading. */
  'ticket_words_not_found',
  // DBR-2, configuration tables
  /** The project has no such table (or not only one of that name). */
  'config_table_not_found',
  /** No row, or several, with these values in the columns named. */
  'config_row_not_found',
  'config_column_not_found',
  /** The cell has another value than the one named. */
  'config_value_differs',
  // DPH-8, lines that the agent took from a picture or notes
  /** The chat has no line of this id. */
  'line_not_found',
  /** The person struck it. */
  'line_struck',
  /** The person did not answer its lists yet, or left them. */
  'line_not_agreed',
] as const
export type RequirementSourceProblem = (typeof REQUIREMENT_SOURCE_PROBLEMS)[number]

const Anchor = z.string().trim().min(1).max(L.anchorChars)
const Quote = z.string().trim().min(1).max(L.quoteChars * 4)

/** An address of a web page: `http` or `https`, without a user name or password; as it is stored (`URL.href`) a sign outside of ASCII takes up to nine. */
const SourceUrl = z
  .string()
  .trim()
  .max(L.urlChars)
  .refine((value) => {
    if (/[\s\p{Cc}]/u.test(value) || !URL.canParse(value)) return false
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '' && url.username === '' && url.password === '' && url.href.length <= L.urlChars
  }, `must be a web address (http or https) of at most ${L.urlChars} characters`)

export { CodePath }

const CodeLine = z.number().int().min(1).max(10_000_000)
/** A whole commit id. */
export const CommitSha = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, 'must be a whole commit id (40 characters)')
const CodeWord = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/\p{Cc}/u.test(value), 'must be one line')

/**
 * The key of a ticket: `SHOP-14` in Jira, in any case; `#1234` in Azure DevOps; `shop#14` in GitHub; `contoso/shop#14` in
 * GitLab, and `contoso&5` for an epic there. The number alone with its `#` also names an issue of the copied repository.
 */
export const TicketKey = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^(?:[\p{L}][\p{L}\p{N}_]*-\d{1,18}|(?:[\p{L}\p{N}_][\p{L}\p{N}_.-]*(?:\/[\p{L}\p{N}_][\p{L}\p{N}_.-]*)*)?[#&]\d{1,15})$/u, 'must be the key of a ticket, such as SHOP-14, #1234 or shop#14')
export const CommentNumber = z.number().int().min(1).max(1_000_000)
/** What the tracker numbers a comment by, in the address that "Copy link to comment" gives. */
export const TicketCommentId = z.string().regex(/^\d{1,18}$/)

/**
 * The ticket and the comment that somebody typed or pasted: `SHOP-14`, `SHOP-14 #3`, or an address in Jira such as
 * `https://acme.atlassian.net/browse/SHOP-14?focusedCommentId=10042`; in Azure DevOps `#1234`, `#1234 #3`, or an address such
 * as `https://dev.azure.com/acme/Shop/_workitems/edit/1234#5678`; in GitHub `shop#14`, `shop#14 #3`, or an address such as
 * `https://github.com/acme/shop/issues/14#issuecomment-99`; in GitLab `acme/shop#14` or an address such as
 * `https://gitlab.com/acme/shop/-/issues/14#note_99`. `shop-2#14` is a comment of SHOP-2 here; the server, which knows what is
 * copied, tries the issue of a repository with that name too. Null for anything else.
 */
export function ticketPlaceOf(typed: string): { ticket: string; comment?: number; commentId?: string } | null {
  const text = typed.trim()
  const plain = [/^(\S+?)(?:\s*#(\d{1,6}))?$/, /^(\S+)(?:\s+#(\d{1,6}))?$/].map((way) => way.exec(text)).find((m) => m && TicketKey.safeParse(m[1]).success)
  const named = plain ? TicketKey.safeParse(plain[1]) : null
  if (plain && named?.success) {
    const comment = plain[2] === undefined ? undefined : CommentNumber.safeParse(Number(plain[2]))
    return comment && !comment.success ? null : { ticket: named.data, ...(comment ? { comment: comment.data } : {}) }
  }
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return null
  const url = new URL(text)
  // the address of a work item, or of a board or a query with a work item open in it
  const item = /\/_workitems\/edit\/(\d{1,15})(?:\/|$)/i.exec(url.pathname)?.[1] ?? (/\/_[a-z]+(?:\/|$)/i.test(url.pathname) ? /^\d{1,15}$/.exec(url.searchParams.get('workitem') ?? '')?.[0] : undefined)
  if (item !== undefined) return { ticket: `#${item}`, ...(/^#\d{1,18}$/.test(url.hash) ? { commentId: url.hash.slice(1) } : {}) }
  const issue = issueAt(url)
  if (issue) return issue
  const key = TicketKey.safeParse(url.pathname.split('/').filter(Boolean).at(-1) ?? '')
  const asked = url.searchParams.get('selectedIssue') ? TicketKey.safeParse(url.searchParams.get('selectedIssue')) : key
  if (!asked.success) return null
  const commentId = TicketCommentId.safeParse(url.searchParams.get('focusedCommentId') ?? url.searchParams.get('focusedId') ?? '')
  return { ticket: asked.data, ...(commentId.success ? { commentId: commentId.data } : {}) }
}

/** An issue in GitHub or GitLab, which has epics too and calls all of them work items by now, with the comment its address goes to. */
function issueAt(url: URL): { ticket: string; commentId?: string } | null {
  const path = decoded(url.pathname)
  const [, epics, group, inGroup] = /^\/(groups)\/(.+)\/-\/(?:epics|work_items)\/(\d{1,15})\/?$/.exec(path) ?? []
  const [, project, inProject] = epics ? [] : (/^\/(.+)\/-\/(?:issues|work_items)\/(\d{1,15})\/?$/.exec(path) ?? [])
  const [, repository, inRepository] = /^\/[^/]+\/([^/]+)\/issues\/(\d{1,15})\/?$/.exec(path) ?? []
  const key = TicketKey.safeParse(group ? `${group}&${inGroup}` : project ? `${project}#${inProject}` : `${repository}#${inRepository}`)
  if (!key.success) return null
  const comment = /^#(?:issuecomment-|note_)(\d{1,18})$/.exec(url.hash)?.[1]
  return { ticket: key.data, ...(comment === undefined ? {} : { commentId: comment }) }
}
function decoded(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** JSY-3: whose words a source of the kind `ticket` quotes, and what became of them in Jira, as of the last reading. */
export const RequirementSourceTicket = z.strictObject({
  key: z.string().max(L.labelChars),
  /** The comment's number on the day it was named; null: the ticket's own text. */
  comment: z.number().int().min(1).nullable(),
  author: z.string().max(255).nullable(),
  /** When the comment was written. */
  at: Timestamp.nullable(),
  /** `changed`: it does not say these words any more; `gone`: it is not in the copy any more; null: nobody looks at the moment. */
  state: z.enum(['here', 'changed', 'gone']).nullable(),
})
export type RequirementSourceTicket = z.infer<typeof RequirementSourceTicket>

/** What a new source names, all but lines of code and frames: also what a side of an open point can name (REG-1). */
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
  z.strictObject({ kind: z.literal('web'), url: SourceUrl, title: z.string().trim().max(L.labelChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(), quote: Quote.optional() }),
  z.strictObject({ kind: z.literal('work_item'), workItemId: Id }),
  z.strictObject({ kind: z.literal('comment'), commentId: Id }),
  /**
   * `ticket`: its key, such as SHOP-14; `comment`: the number of a comment of it, or `commentId`, the number in its address in Jira
   * (`focusedCommentId`); without both, the words are the ticket's own.
   */
  z.strictObject({ kind: z.literal('ticket'), ticket: TicketKey, comment: CommentNumber.optional(), commentId: TicketCommentId.optional(), quote: Quote }),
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
  /** The link that Figma gives for a frame (**Copy link to selection**). */
  z.strictObject({ kind: z.literal('frame'), link: z.string().trim().min(1).max(FIGMA_LIMITS.linkChars) }),
  /** A cell of a configuration table of the project: its row by the values of the table's key, in their order. */
  z.strictObject({
    kind: z.literal('config_row'),
    tableId: Id,
    key: z.array(z.string().max(CONFIG_TABLE_LIMITS.cellChars)).min(1).max(CONFIG_TABLE_LIMITS.keyColumns),
    column: z.string().min(1).max(CONFIG_TABLE_LIMITS.columnChars),
  }),
])
export type RequirementSourceTarget = z.infer<typeof RequirementSourceTarget>

export const CreateRequirementSourceBody = z.strictObject({
  /** `1.2`, `REQ-CHK-003`, `#payment-rules`, as the document writes it. */
  anchor: Anchor,
  target: RequirementSourceTarget,
  /** One of the person's own pending suggestions of the document: the source counts once it is accepted. */
  suggestionId: Id.optional(),
  /** TRC-3: a source of the same place that this one takes the place of: it is removed with the same call. */
  replaces: Id.optional(),
}).refine((b) => b.replaces === undefined || b.suggestionId === undefined, { path: ['replaces'], message: 'not with a suggestion' })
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
  /** DBR-7: the lines are a test's; `off`: somebody switched it off, so no rule counts as read by it. Absent for other code. */
  test: z.enum(TEST_CODE_STATES).optional(),
  /** The lines were named for words that the rule no longer has: they show nothing of what it says now. */
  earlier: z.literal(true).optional(),
  /** Of a `changed` one: what stands in the place of the lines now. */
  now: z
    .strictObject({
      path: z.string().max(L.codePathChars),
      lineFrom: z.number().int().min(1),
      lineTo: z.number().int().min(1),
      commit: z.string().max(64),
      text: z.string().max(L.codeChars + 1000),
      url: z.string().max(4096).nullable(),
      /** The lines on the host with who wrote each of them last. Absent for a host whose page for it is not known. */
      authorsUrl: z.string().max(4096).optional(),
    })
    .nullable(),
})
export type RequirementSourceCode = z.infer<typeof RequirementSourceCode>

/** TRC-2: what a new version of the file did to the passage a source quotes. */
export const SOURCE_CHANGE_STATES = ['changed', 'gone'] as const
export type SourceChangeState = (typeof SOURCE_CHANGE_STATES)[number]

const HeadingPath = z.array(z.string().max(L.headingChars)).max(L.headings)

export const RequirementSourceChange = z.strictObject({
  /** `changed`: other words stand in its place; `gone`: nothing does. */
  state: z.enum(SOURCE_CHANGE_STATES),
  changedAt: Timestamp,
  /** The file itself is the same: only its text was read again, or corrected by a person. */
  readBetter: z.boolean(),
  /** The passage as it was; null when it is not known, or the reader may not open the file. */
  was: z.string().max(L.passageChars).nullable(),
  /** What stands in its place, in the file that counts now. Null when it is gone, or the reader may not open that file. */
  now: z
    .strictObject({
      fileId: Id,
      fileName: z.string().max(L.labelChars),
      version: z.number().int().min(1),
      headingPath: HeadingPath,
      passage: z.string().max(L.passageChars),
      /** The words in place of the quote. */
      quote: z.string().max(L.nowQuoteChars),
    })
    .nullable(),
})
export type RequirementSourceChange = z.infer<typeof RequirementSourceChange>

/** TRC-2: who said last that the place is still right after its source changed. */
export const RequirementSourceConfirmed = z.strictObject({
  at: Timestamp,
  by: Id.nullable(),
  byName: z.string().max(200).nullable(),
  note: z.string().max(L.confirmNoteChars).nullable(),
})
export type RequirementSourceConfirmed = z.infer<typeof RequirementSourceConfirmed>

/** Who wrote a comment for its author: `person` themselves, or the program it names (`commentAuthor` puts it in words). */
export const RequirementSourceComment = z.strictObject({ source: z.enum(SUGGESTION_SOURCES), sourceRef: SuggestionSourceRef })
export type RequirementSourceComment = z.infer<typeof RequirementSourceComment>

const TwoWaysText = z.string().min(1).max(120)
/** #2547: what a quote says in a way that can be two things (docs/specs/sources.md#when-a-passage-can-be-read-in-two-ways). */
export const RequirementSourceTwoWays = z.strictObject({
  values: z.array(z.strictObject({
    kind: z.enum(['day', 'amount']),
    /** As the passage writes it: `03/04/2027`, `1.500`. */
    written: TwoWaysText,
    /** Both, each in the way that can be one only. */
    readings: z.tuple([TwoWaysText, TwoWaysText]),
    /** The same two for a program: `2027-04-03`, `1500 EUR`. */
    values: z.tuple([TwoWaysText, TwoWaysText]),
    /** Which of `values` is meant, as a person said. */
    meant: TwoWaysText.optional(),
    /** The other value of the same file that they said it of: one letter writes its days in one way, and its amounts. Absent when they said it of this one. */
    like: TwoWaysText.optional(),
  })).min(1).max(L.twoWays),
  /** Who said it last. */
  said: z.strictObject({ byName: z.string().max(200).nullable(), at: Timestamp }).optional(),
})
export type RequirementSourceTwoWays = z.infer<typeof RequirementSourceTwoWays>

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
  /** Whether the reader may open what it names. When not, everything below is null, and a `change` says only when. */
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
  /** The work item, the comment or the attachment; of a `change`, the project's repository. */
  refId: Id.nullable(),
  url: z.string().max(L.urlChars).nullable(),
  headingPath: z.array(z.string().max(L.headingChars)).max(L.headings).nullable(),
  /** KNW-4: of words that were said in a meeting: the second of its recording, and who said them, null when nobody is named or the project keeps no names. Absent for everything else. */
  spoken: z.object({ second: z.number().int().min(0), speaker: z.string().max(200).nullable() }).optional(),
  /** The words it rests on; what a person said; the comment as it is now (its start); why a rule was concluded. */
  quote: z.string().max(L.quoteChars).nullable(),
  /** DPH-8: of a picture (a file, a page of one, or a frame): the part it rests on, and where that is. Absent for everything else. */
  part: PicturePart.optional(),
  origin: z.enum(REQUIREMENT_SOURCE_ORIGINS).nullable(),
  /** The suggestion's words were changed after the source was named and before it was accepted. */
  changedAfterNamed: z.boolean().nullable(),
  /**
   * Of a knowledge file: `here`; `deleted`; `removed`, for one whose original had to go, its name and its words with it (SRC-19);
   * or `not_in_project`, for one that an imported spec named and that is not here. Null for another kind.
   */
  fileState: z.enum(REQUIREMENT_SOURCE_FILE_STATES).nullable(),
  /** SRC-19: since when the passage of a `removed` file is gone from here. */
  passageRemovedAt: Timestamp.nullable(),
  /** REG-3: whether the file is a draft, valid or replaced now; null while nothing says so, and for another kind. */
  documentState: KnowledgeStateMark.nullable(),
  /** The lines of a source of the kind `code`; null for another kind. */
  code: RequirementSourceCode.nullable(),
  /** DSI-5: of a source of the kind `frame`; null for another kind, and when what was read is not kept any more. */
  frame: RequirementSourceFrame.nullable(),
  /** DBR-2: of a source of the kind `config_row`; null for another kind, and for one of a project that is not here (an import). */
  configRow: RequirementSourceConfigRow.nullable(),
  /** TRC-2: the words it quotes are not in the file any more as they were; null while they are, and for another kind. */
  change: RequirementSourceChange.nullable(),
  /**
   * TRC-3: the file was withdrawn: since when, why, and what a person wrote about it (both null when the reader may not open
   * it). `toCheck`: nobody has said since that the place still holds, and it is time to ask. Null for a file that counts,
   * and for another kind.
   */
  withdrawn: KnowledgeWithdrawnMark.extend({ note: z.string().max(KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS).nullable(), toCheck: z.boolean() }).nullable(),
  /**
   * TRC-4: from which and until which day the passage holds: its own days, or its file's. Absent while nobody says any and its
   * words name none, and for another kind. Of one the reader may not open only whether people are asked about it (`asks`).
   */
  validity: SourceValidity.optional(),
  /** SRC-16: how much the file counts when another one says something else. Absent for another kind, and while the capability is switched off. */
  trust: KnowledgeTrustLevel.optional(),
  /** SRC-11: this version's text alone is kept here: nothing to download, the file is there. Absent while its bytes are here, and for another kind. */
  atSource: KnowledgeOriginalPlace.optional(),
  /** SRC-8: not readable, because the file's source is not shared with this project any more. */
  notShared: z.literal(true).optional(),
  confirmed: RequirementSourceConfirmed.nullable(),
  /**
   * QAL-2: of lines of code (those of now, when a push changed them): somebody has to say, or said, that they and this text say different things. While it
   * is so, nobody can say that the lines are still right (`specs.sources.confirm`). Absent when nobody found one, and once it was decided in another way.
   */
  difference: z.strictObject({ number: z.number().int().min(1), state: z.enum(['open', 'asked', 'code_wrong']) }).optional(),
  /** REG-4: of an open point: which one, and whether it is an assumption that nobody confirmed or that was wrong. Absent for another kind. */
  point: z.strictObject({ number: z.number().int().min(1), kind: z.enum(OPEN_POINT_KINDS), state: z.enum(OPEN_POINT_STATES) }).optional(),
  /** JSY-3: of a source of the kind `ticket`. Absent for another kind. */
  ticket: RequirementSourceTicket.optional(),
  /** IMP-8: of a source of the kind `measurement`. Absent for another kind. */
  measurement: RequirementSourceMeasurement.optional(),
  /** SGN-6: of a source of the kind `shared`. Absent for another kind. */
  shared: RequirementSourceShared.optional(),
  /** DBR-10: of a source of the kind `observation`. Absent for another kind. */
  observation: RequirementSourceObservation.optional(),
  /** Of a source of the kind `comment`: whether its author wrote it, or a program for them (their agent, an automation). Absent for another kind. */
  comment: RequirementSourceComment.optional(),
  /** TRC-5: of a statement taken from a reply to a question (`refId`, the comment): who wrote it, and when. Absent for any other. */
  said: z.strictObject({ byName: z.string().max(200).nullable(), at: Timestamp }).optional(),
  /** #2547: days and amounts of the quoted words that can be two, and which one is meant where a person said it. Absent when there are none. */
  twoWays: RequirementSourceTwoWays.optional(),
  /** SOU-4: of a statement that is the answer to a question which a meeting left open: asked, not said. The file and the second of its decision for whoever may open it. */
  asked: z.strictObject({ fileId: Id.nullable(), second: z.number().int().min(0).nullable() }).optional(),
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

/** RUL-1.2, TRC-2, DSI-5, DBR-2, IMP-8, SGN-6: "still right": the lines, the passage, the frame, the value, the measurement or the version of now take the place of the old ones; or lines of code that are as they were do what the reworded rule says now. */
export const ConfirmRequirementSourceBody = z
  .strictObject({
    /** The change the person looked at (`code.changedAt`, `change.changedAt`, else `withdrawn.at`, `validity.asks.since`, `frame.changedAt`,
     * `configRow.changedAt`, `measurement.changedAt`, `shared.changedAt`): when it changed again since, it is refused. */
    changedAt: Timestamp.optional(),
    /** In its place, of lines that no push changed and that were named for earlier words (`code.earlier`): the words of the rule that the person
     * read beside them (`anchorText`); when the rule was reworded again since, it is refused. */
    words: z.string().min(1).max(1000).optional(),
    /** In its place: which of two `values` a value of the passage means (`twoWays`). `instead`: what somebody said before, to say something else. */
    reading: z.strictObject({ written: TwoWaysText, value: TwoWaysText, instead: TwoWaysText.optional() }).optional(),
    /** Why it is still right, for who reads it later. */
    note: z.string().trim().min(1).max(L.confirmNoteChars).optional(),
  })
  .refine((b) => [b.changedAt, b.words, b.reading].filter((v) => v !== undefined).length === 1, { message: 'Send one of changedAt, words (for lines that were named for an earlier wording) and reading.' })
export type ConfirmRequirementSourceBody = z.infer<typeof ConfirmRequirementSourceBody>

/**
 * TRC-2: what the reader may do with a source to check. `replace`: name another source instead (TRC-3); `reopen`: the document is
 * approved, and they may reopen its phase.
 */
export const SOURCE_CHECK_ACTIONS = ['confirm', 'suggest', 'replace', 'reopen', 'remove'] as const
export type SourceCheckAction = (typeof SOURCE_CHECK_ACTIONS)[number]

/** A source whose file, lines or frame changed, or whose file was withdrawn, with the document it belongs to. */
export const SourceToCheck = z.strictObject({
  source: RequirementSource,
  document: z.strictObject({
    id: Id,
    kind: z.string().max(40),
    /** A product, steering, design, skill or feature document's name; null for a spec's document. */
    name: z.string().max(200).nullable(),
    title: z.string().max(4000),
    specId: Id.nullable(),
    specSlug: z.string().max(200).nullable(),
    specTitle: z.string().max(4000).nullable(),
    approved: z.boolean(),
    /** The phase the document belongs to; null for a document that is not a spec's. */
    phase: z.enum(SPEC_PHASES).nullable(),
    /** Who looks after it: whom it was passed on to (SGN-9), who made the spec, or who first wrote the document; null when nobody is known. */
    ownerName: z.string().max(200).nullable(),
  }),
  /** Of one the reader cannot open: people who can. */
  openers: z.array(z.string().max(200)).max(L.openers),
  allowed: z.array(z.enum(SOURCE_CHECK_ACTIONS)).max(SOURCE_CHECK_ACTIONS.length),
})
export type SourceToCheck = z.infer<typeof SourceToCheck>

export const ListSourcesToCheckQuery = z.strictObject({
  /** Only one document. */
  document: Id.optional(),
  limit: z.coerce.number().int().min(1).max(L.toCheckPage).default(L.toCheckPage),
  cursor: z.string().min(1).max(512).optional(),
})
export type ListSourcesToCheckQuery = z.input<typeof ListSourcesToCheckQuery>

/** The sources to check of a project: approved documents first, then the newest change first. */
export const SourcesToCheck = z.strictObject({
  items: z.array(SourceToCheck).max(L.toCheckPage),
  /**
   * Of the whole list, not of the page. `hidden`: how many the reader cannot open. `decided` (QAL-2): how many more are not listed, because
   * a difference about their lines says already which side has to change; absent when there is none, and from an older server.
   */
  counts: z.strictObject({ all: z.number().int().min(0), approved: z.number().int().min(0), hidden: z.number().int().min(0), decided: z.number().int().min(1).optional() }),
  nextCursor: z.string().min(1).max(512).nullable(),
})
export type SourcesToCheck = z.infer<typeof SourcesToCheck>

export const ListRequirementsWithoutSourceQuery = z.strictObject({
  /** Only one document. */
  document: Id.optional(),
  limit: z.coerce.number().int().min(1).max(L.withoutPage).default(L.withoutPage),
  cursor: z.string().min(1).max(512).optional(),
})
export type ListRequirementsWithoutSourceQuery = z.input<typeof ListRequirementsWithoutSourceQuery>

/** How many requirements there are, and how many of them have a source. */
export const SourceCounts = z.strictObject({ requirements: z.number().int().min(0), withSource: z.number().int().min(0) })
export type SourceCounts = z.infer<typeof SourceCounts>

/** The requirements without a source: the newest spec first, each document's in the order of its text. */
export const RequirementsWithoutSource = z.strictObject({
  /** Of the whole list, not of the page. */
  counts: SourceCounts,
  /** The project asks for a source for every requirement (`WritingStandard.sourceRequired`). */
  required: z.boolean(),
  /** The documents of the page's items. */
  documents: z
    .array(z.strictObject({ id: Id, specId: Id, specSlug: z.string().max(200), specTitle: z.string().max(500), approved: z.boolean(), counts: SourceCounts }))
    .max(L.withoutPage),
  items: z
    .array(
      z.strictObject({
        documentId: Id,
        /** Its place: `3`, `REQ-CHK-003`, `3~2` for the second one with the number 3. */
        anchor: z.string().max(L.anchorChars),
        title: z.string().max(1_000),
      }),
    )
    .max(L.withoutPage),
  nextCursor: z.string().min(1).max(512).nullable(),
})
export type RequirementsWithoutSource = z.infer<typeof RequirementsWithoutSource>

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
      error: ReleaseCoverageErrorSchema.nullable(),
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
  'specs.sources.validity.set': defineRoute({
    id: 'specs.sources.validity.set',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/validity',
    params: z.strictObject({ orgId: Id, documentId: Id, sourceId: Id }),
    body: KnowledgeValidityBody,
    response: RequirementSource,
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
  /** TRC-2: the project's sources whose file or lines changed since somebody last looked. */
  'specs.sources.toCheck': defineRoute({
    id: 'specs.sources.toCheck',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/sources-to-check',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: ListSourcesToCheckQuery,
    response: SourcesToCheck,
    auth: 'session',
    scope: 'org',
  }),
  /** TRC-7: the project's requirements that nobody named a source for. */
  'specs.sources.without': defineRoute({
    id: 'specs.sources.without',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/requirements-without-source',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: ListRequirementsWithoutSourceQuery,
    response: RequirementsWithoutSource,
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
