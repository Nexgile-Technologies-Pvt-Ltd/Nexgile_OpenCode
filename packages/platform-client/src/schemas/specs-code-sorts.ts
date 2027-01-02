/**
 * OLD-2: which code of an old system is about the business and which only serves the machine
 * (docs/specs/business-or-technical.md; service: `apps/platform-api/src/specs/code-sorts`). Below
 * `/orgs/:orgId/spec-projects/:projectId/code-sorts`:
 *
 * GET    /                         specs.codeSorts.list    specs.document.read: the sortings, and the repositories that have none
 * POST   /                         specs.codeSorts.create  specs.document.edit (201): reads the code and cuts it into pieces, and costs nothing
 * GET    /:sortId                  specs.codeSorts.get     specs.document.read: how far it is, and the numbers
 * GET    /:sortId/pieces           specs.codeSorts.pieces  specs.document.read: the pieces, a page at a time
 * GET    /:sortId/pieces/:pieceId  specs.codeSorts.piece   specs.document.read: one piece with its code
 * POST   /:sortId/decisions        specs.codeSorts.decide  specs.document.edit: a person says what pieces are
 * POST   /:sortId/start, /stop     specs.codeSorts.start … specs.document.edit
 * DELETE /:sortId                  specs.codeSorts.delete  specs.document.edit (204)
 *
 * 409 `conflict` has `details.reason`: `repository_taken` (`details.sortId`), `no_repository`, `too_many_sorts`, `sort_state`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'

export const CODE_SORT_LIMITS = {
  /** Sortings of one project. */
  sorts: 20,
  /** Repositories of one sorting. */
  repositories: 200,
  /** Files of one repository; the ones after that, by path, are not read, and the answer says so. */
  files: 50_000,
  /** Kinds of file that an answer names, of those that nothing reads; the others are one entry. */
  unknownKinds: 8,
  /** What a sorting may cost, in US dollars. */
  budgetMinUsd: 1,
  budgetMaxUsd: 10_000,
  /** How often an agent is asked about a piece before its look counts as one without an answer. */
  tries: 2,
  /** Jobs that fail one after another before the sorting pauses. */
  failuresInARow: 3,
  whyChars: 300,
  /** Pieces that one decision may name. */
  decide: 200,
  /** Alike pieces that an answer lists. */
  alike: 50,
  /** Pieces of one page. */
  page: 100,
} as const
const L = CODE_SORT_LIMITS

/** What a piece of code is about; the words are those of `@nexgile/spec-model/code-kinds`. */
export const CODE_SORT_KINDS = ['business', 'technical', 'mixed'] as const
export type CodeSortKind = (typeof CODE_SORT_KINDS)[number]
export const CODE_SORT_STATES = ['draft', 'running', 'paused', 'stopped', 'done'] as const
export type CodeSortState = (typeof CODE_SORT_STATES)[number]
export const CODE_SORT_PAUSES = [
  'budget',
  /** The organisation's agent jobs reached the limit of the day: it goes on by itself. */
  'daily_limit',
  'failures',
  /** `error` says why: no AI connection, a switch that is off, or the person who started it may not any more. */
  'agent_unavailable',
] as const
export type CodeSortPause = (typeof CODE_SORT_PAUSES)[number]
/** Whether the code of a repository is cut into its pieces. */
export const CODE_SORT_READING = ['waiting', 'reading', 'read', 'failed'] as const
export type CodeSortReading = (typeof CODE_SORT_READING)[number]
/** `waiting`: for an agent; `person`: the agents do not agree, so somebody has to say it. */
export const CODE_PIECE_STATES = ['waiting', 'person', 'settled'] as const
export type CodePieceState = (typeof CODE_PIECE_STATES)[number]
/** Two agents that said the same, a third one that agreed with one of them, or a person. */
export const CODE_PIECE_DECIDERS = ['two', 'three', 'person'] as const
export type CodePieceDecider = (typeof CODE_PIECE_DECIDERS)[number]
export const CODE_SORT_REFUSALS = ['repository_taken', 'no_repository', 'too_many_sorts', 'sort_state'] as const
export type CodeSortRefusal = (typeof CODE_SORT_REFUSALS)[number]
/** What the audit entry `specs.code_sort.changed` says happened. */
export const CODE_SORT_CHANGES = ['created', 'read', 'started', 'continued', 'paused', 'stopped', 'done', 'decided', 'deleted'] as const
export type CodeSortChange = (typeof CODE_SORT_CHANGES)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const Kind = z.enum(CODE_SORT_KINDS)
const Sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
/** Pieces, and the lines of code in them: neither empty nor a comment. */
const Amount = z.strictObject({ pieces: Count, lines: Count })
export type CodeSortAmount = z.infer<typeof Amount>

/** Files that nothing here reads. `ending`: with its dot, empty for a name without one; null: all the other endings together. */
export const CodeSortUnknown = z.strictObject({ ending: z.string().max(40).nullable(), files: Count })
export type CodeSortUnknown = z.infer<typeof CodeSortUnknown>

export const CodeSortRepository = z.strictObject({
  /** The project's connection. */
  id: Id,
  fullName: z.string().max(400),
  state: z.enum(CODE_SORT_READING),
  /** With `failed`: why its code cannot be read, a code. */
  error: z.string().max(80).nullable(),
  /** The commit whose code is cut into pieces. */
  commitSha: Sha.nullable(),
  /** Files with code, and those of them that could not be read: too large, or without text. */
  files: Count,
  unreadable: Count,
  /** There are more files than one sorting takes, or the host did not list all. */
  truncated: z.boolean(),
  /** Files that are not counted above, because they are of a kind that nothing reads: some of them can be code. The most files first. */
  unknown: z.array(CodeSortUnknown).max(CODE_SORT_LIMITS.unknownKinds + 1),
  pieces: Count,
  readAt: Timestamp.nullable(),
})
export type CodeSortRepository = z.infer<typeof CodeSortRepository>

export const CodeSort = z.strictObject({
  id: Id,
  state: z.enum(CODE_SORT_STATES),
  pause: z.enum(CODE_SORT_PAUSES).nullable(),
  error: z.string().max(80).nullable(),
  budgetUsd: Usd.nullable(),
  spentUsd: Usd,
  createdAt: Timestamp,
  createdBy: Person.nullable(),
  startedAt: Timestamp.nullable(),
  startedBy: Person.nullable(),
  endedAt: Timestamp.nullable(),
  repositories: z.array(CodeSortRepository).max(L.repositories),
  all: Amount,
  /** By what they are, of the settled ones. */
  kinds: z.strictObject({ business: Amount, technical: Amount, mixed: Amount }),
  /** By who settled them. */
  settledBy: z.strictObject({ two: Amount, three: Amount, person: Amount }),
  /** For an agent, and for a person. */
  waiting: Amount,
  person: Amount,
  /** The part of the settled code that is about the business, whole or in part, in percent: of its lines, and of its pieces. Null before anything is settled. */
  businessShare: z.strictObject({ lines: z.number().min(0).max(100), pieces: z.number().min(0).max(100) }).nullable(),
  /** What the pieces that wait will cost; null when none does. */
  estimate: z.strictObject({ lowUsd: Usd, highUsd: Usd, measured: z.boolean() }).nullable(),
  allowed: z.array(z.enum(['start', 'stop', 'decide', 'delete'])),
})
export type CodeSort = z.infer<typeof CodeSort>

export const CodeSorts = z.strictObject({
  sorts: z.array(CodeSort).max(L.sorts),
  /** Connected repositories without a sorting. */
  repositories: z.array(z.strictObject({ id: Id, fullName: z.string().max(400) })),
  enabled: z.boolean(),
  mayRun: z.boolean(),
})
export type CodeSorts = z.infer<typeof CodeSorts>

const Look = z.strictObject({ kind: Kind, why: z.string().max(L.whyChars) })
export const CodeSortPiece = z.strictObject({
  id: Id,
  repositoryId: Id,
  path: z.string().max(4_096),
  /** What the code calls it; of what has no name the file's own. */
  name: z.string().max(200),
  /** `paragraph`, `function`, `step`, `declarations` … */
  what: z.string().max(20),
  /** Which part of a piece that is too long for one agent. */
  part: z.strictObject({ nth: Count, of: Count }).nullable(),
  lineFrom: z.number().int().min(1),
  lineTo: z.number().int().min(1),
  codeLines: Count,
  commitSha: Sha,
  /** The lines on the Git host. */
  url: z.string().max(8_000).nullable(),
  state: z.enum(CODE_PIECE_STATES),
  kind: Kind.nullable(),
  /** One sentence for the kind; null until it has one, and when a person said something that no agent did. */
  why: z.string().max(L.whyChars).nullable(),
  settledBy: z.enum(CODE_PIECE_DECIDERS).nullable(),
  decidedBy: Person.nullable(),
  decidedAt: Timestamp.nullable(),
  /** What each agent said; null: not asked yet, or it gave no usable answer. */
  looks: z.strictObject({ first: Look.nullable(), second: Look.nullable(), third: Look.extend({ sure: z.boolean() }).nullable() }),
})
export type CodeSortPiece = z.infer<typeof CodeSortPiece>
export const CodeSortPieces = z.strictObject({ pieces: z.array(CodeSortPiece).max(L.page), nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable() })
export type CodeSortPieces = z.infer<typeof CodeSortPieces>

export const CodeSortPieceDetail = z.strictObject({
  piece: CodeSortPiece,
  /** Its lines at its commit, credentials masked; null when they cannot be shown: `codeError` says why. */
  code: z.string().nullable(),
  codeError: z.enum(['not_yours', 'host']).nullable(),
})
export type CodeSortPieceDetail = z.infer<typeof CodeSortPieceDetail>

export const CodeSortDecision = z.strictObject({
  decided: z.array(CodeSortPiece).max(L.decide),
  /** Pieces that are called the same or hold the same code and are not of this kind: to follow, or to leave. */
  alike: z.strictObject({ total: Count, pieces: z.array(CodeSortPiece).max(L.alike) }),
})
export type CodeSortDecision = z.infer<typeof CodeSortDecision>

/** Without `repositoryIds`: every connected repository that has no sorting. */
export const CreateCodeSortBody = z.strictObject({ repositoryIds: z.array(Id).min(1).max(L.repositories).optional() })
export type CreateCodeSortBody = z.input<typeof CreateCodeSortBody>
/** What the sorting may cost in all, with what it cost before. */
export const StartCodeSortBody = z.strictObject({ budgetUsd: z.number().min(L.budgetMinUsd).max(L.budgetMaxUsd) })
export type StartCodeSortBody = z.input<typeof StartCodeSortBody>
export const DecideCodeSortBody = z.strictObject({
  kind: Kind,
  pieceIds: z.array(Id).min(1).max(L.decide),
  /**
   * The `decidedAt` that stood at the piece when the person pressed, null for none. What another person decided since stays as it is and comes
   * back so, for the page to say; without it the last one who decides counts.
   */
  seen: Timestamp.nullable().optional(),
})
export type DecideCodeSortBody = z.input<typeof DecideCodeSortBody>
export const ListCodeSortPiecesQuery = z.strictObject({
  state: z.enum(CODE_PIECE_STATES).optional(),
  kind: Kind.optional(),
  settledBy: z.enum(CODE_PIECE_DECIDERS).optional(),
  repository: Id.optional(),
  /** Pieces of this file, or of the files in this folder. */
  path: z.string().min(1).max(1_000).optional(),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})
export type ListCodeSortPiecesQuery = z.input<typeof ListCodeSortPiecesQuery>

const SORTS = '/api/v1/orgs/:orgId/spec-projects/:projectId/code-sorts'
const SORT = `${SORTS}/:sortId`
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SortParams = z.strictObject({ orgId: Id, projectId: Id, sortId: Id })
const PieceParams = z.strictObject({ orgId: Id, projectId: Id, sortId: Id, pieceId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_CODE_SORTS_ROUTES = {
  'specs.codeSorts.list': defineRoute({ id: 'specs.codeSorts.list', method: 'GET', path: SORTS, params: ProjectParams, response: CodeSorts, ...session }),
  'specs.codeSorts.create': defineRoute({ id: 'specs.codeSorts.create', method: 'POST', path: SORTS, params: ProjectParams, body: CreateCodeSortBody, response: CodeSort, status: 201, idempotency: 'supported', ...session }),
  'specs.codeSorts.get': defineRoute({ id: 'specs.codeSorts.get', method: 'GET', path: SORT, params: SortParams, response: CodeSort, ...session }),
  'specs.codeSorts.pieces': defineRoute({ id: 'specs.codeSorts.pieces', method: 'GET', path: `${SORT}/pieces`, params: SortParams, query: ListCodeSortPiecesQuery, response: CodeSortPieces, ...session }),
  'specs.codeSorts.piece': defineRoute({ id: 'specs.codeSorts.piece', method: 'GET', path: `${SORT}/pieces/:pieceId`, params: PieceParams, response: CodeSortPieceDetail, ...session }),
  'specs.codeSorts.decide': defineRoute({ id: 'specs.codeSorts.decide', method: 'POST', path: `${SORT}/decisions`, params: SortParams, body: DecideCodeSortBody, response: CodeSortDecision, ...session }),
  'specs.codeSorts.start': defineRoute({ id: 'specs.codeSorts.start', method: 'POST', path: `${SORT}/start`, params: SortParams, body: StartCodeSortBody, response: CodeSort, ...session }),
  'specs.codeSorts.stop': defineRoute({ id: 'specs.codeSorts.stop', method: 'POST', path: `${SORT}/stop`, params: SortParams, response: CodeSort, ...session }),
  'specs.codeSorts.delete': defineRoute({ id: 'specs.codeSorts.delete', method: 'DELETE', path: SORT, params: SortParams, response: z.undefined(), status: 204, ...session }),
} as const
