/**
 * What uses a table, a column or a routine in a project's connected repository (DBR-4), from the code graph that the
 * project's agent has of the default branch.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/code-uses?repository=…&symbol=…   specs.codeUses.get     specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/code-uses/start                   specs.codeUses.start   specs.project.view (202)
 *
 * `repository` is the connection's id. The graph is on the machine of the project's agent, so an answer needs that
 * machine to run: `asleep` when it does not, and only `start` wakes it (a question never does). An answer has names, files
 * and lines, never source. Where several things have the name, `target` is null and one of `matches` is sent back as
 * `match`. A graph knows a table's columns but not which code uses which: with `column`, the uses are the table's, narrowed
 * to code whose own lines hold the word.
 *
 * 404 for a project the caller has no role on and for a repository that is not connected to it; 403 `forbidden` with
 * `details.reason` `repository_not_read` where the organisation lets the agent read only what the person can open on the
 * Git host, and they cannot open this one. At most 30 questions a minute. Both routes answer 403 `feature_disabled` while
 * `cloud.code_graph` is off.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const CODE_USES_LIMITS = {
  /** Characters of the name asked about, of a match and of a column. */
  symbolChars: 300,
  matchChars: 1_200,
  columnChars: 128,
  /** How many steps away a use may be: 1 is code that names the thing itself. */
  maxSteps: 5,
  /** Uses of one answer, and the most that are found of one thing. */
  pageSize: 200,
  maxUses: 5_000,
  /** Things of one name that are listed. */
  maxMatches: 50,
  /** Code that may use the thing that is listed. */
  maxMaybe: 50,
  /** Characters of a name and of a file's path in an answer. */
  nameChars: 500,
  fileChars: 1_024,
  requestsPerMinute: 30,
} as const

/** How code uses a thing, in the order they are listed. `uses` is any other mention, such as a type or an import. */
export const CODE_USE_KINDS = ['writes', 'reads', 'calls', 'runs', 'uses'] as const
export type CodeUseKind = (typeof CODE_USE_KINDS)[number]

/** Why the repository has no graph. `fetch_failed`: its Git host did not give the code; `off`: a person switched it off on the agent's machine. */
export const CODE_USES_NO_GRAPH = ['memory', 'too_large', 'no_memory', 'interrupted', 'timeout', 'disk_full', 'not_writable', 'unsafe_folder', 'folder_in_use', 'engine_error', 'not_available', 'fetch_failed', 'off'] as const
export type CodeUsesNoGraph = (typeof CODE_USES_NO_GRAPH)[number]

/** One line of text. */
// eslint-disable-next-line no-control-regex
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]*$/)
const count = z.number().int().nonnegative()

export const CodeUsesQuery = z.strictObject({
  repository: Id,
  symbol: line(CODE_USES_LIMITS.symbolChars),
  /** `match` of one of an answer's `matches`. */
  match: line(CODE_USES_LIMITS.matchChars).optional(),
  column: line(CODE_USES_LIMITS.columnChars).optional(),
  steps: z.coerce.number().int().min(1).max(CODE_USES_LIMITS.maxSteps).optional(),
  /** `false` leaves uses in tests out. */
  tests: z.enum(['true', 'false']).optional(),
  kind: z.enum(CODE_USE_KINDS).optional(),
  offset: z.coerce.number().int().min(0).max(CODE_USES_LIMITS.maxUses).optional(),
})
export type CodeUsesQuery = z.output<typeof CodeUsesQuery>

const name = z.string().max(CODE_USES_LIMITS.nameChars)
const file = z.string().max(CODE_USES_LIMITS.fileChars)

/** A thing that a name names. */
export const CodeUsesThing = z.strictObject({
  match: z.string().max(CODE_USES_LIMITS.matchChars),
  name,
  /** `table`, `procedure`, `class`, `step`, …, or `undeclared` for one that no file of the repository declares. */
  what: z.string().max(40),
  file: file.nullable(),
  line: count.nullable(),
  /** The file on its host. */
  url: z.string().max(2048).nullable(),
  /** The package, class or program it is a part of. */
  in: name.nullable(),
  /** In how many places the repository declares it. */
  places: count,
  /** How many pieces of code name it directly; null where one is not chosen from several. */
  uses: count.nullable(),
})
export type CodeUsesThing = z.output<typeof CodeUsesThing>

export const CodeUse = z.strictObject({
  name,
  what: z.string().max(40),
  file,
  line: count,
  url: z.string().max(2048).nullable(),
  how: z.enum(CODE_USE_KINDS),
  /** 1: it names the thing itself; 2: it uses such code; and so on. */
  steps: count,
  /** From two steps on, what it uses on the way. */
  through: name.nullable(),
  in: name.nullable(),
  test: z.boolean(),
})
export type CodeUse = z.output<typeof CodeUse>

export const CodeUsesAnswered = z.strictObject({
  state: z.literal('answered'),
  graph: z.strictObject({
    commit: z.string().max(64).nullable(),
    builtAt: Timestamp,
    files: count,
    /** The repository's code is newer than the graph. */
    newer: z.boolean(),
  }),
  name,
  /** What the uses are of; null while one of `matches` has to be chosen, and when nothing has the name. */
  target: CodeUsesThing.nullable(),
  /** For a column: how many pieces of code use the table without naming it, and whether not every file was read. */
  column: z.strictObject({ name, without: count, cut: z.boolean() }).nullable(),
  matches: z.array(CodeUsesThing).max(CODE_USES_LIMITS.maxMatches),
  matchesTotal: count,
  /** Things with a name like it, when nothing has the name. */
  similar: z.array(CodeUsesThing).max(CODE_USES_LIMITS.maxMatches),
  uses: z.array(CodeUse).max(CODE_USES_LIMITS.pageSize),
  /** Of all uses that `tests` and `kind` leave. */
  total: count,
  /** By kind, of all uses that `tests` leaves. */
  counts: z.strictObject({ writes: count, reads: count, calls: count, runs: count, uses: count }),
  /** Uses in tests, whether they are left out or not. */
  inTests: count,
  /** There are more than `maxUses`: the counts are of the nearest ones. */
  more: z.boolean(),
  /**
   * Code that calls something of the thing's name on what has no type in the code (`self.store.load()`): it may be the
   * thing, and the graph has no link. In no count above; the nearest first, tests last.
   */
  maybe: z.strictObject({ uses: z.array(CodeUse).max(CODE_USES_LIMITS.maxMaybe), total: count }),
})
export type CodeUsesAnswered = z.output<typeof CodeUsesAnswered>

/** Why the code graph cannot be asked now. */
export const CODE_NOT_ANSWERED = [
  /** The agent's machine is stopped, or was never started: `start` wakes it. */
  z.strictObject({ state: z.literal('asleep') }),
  /** It is starting, or fetches the repository. */
  z.strictObject({ state: z.literal('starting') }),
  /** It runs without this repository, which was connected later: `start` has it fetched. */
  z.strictObject({ state: z.literal('not_fetched') }),
  /** The first graph of the repository is being built. */
  z.strictObject({ state: z.literal('building'), current: count, total: count }),
  z.strictObject({ state: z.literal('no_graph'), reason: z.enum(CODE_USES_NO_GRAPH) }),
  /**
   * `too_many_repositories`: it is not one of the five the project's agent keeps open (RPO-5: a project admin chooses
   * them); `old_version`: the machine runs a version without this answer until its next start.
   */
  z.strictObject({ state: z.literal('unavailable'), reason: z.enum(['start_failed', 'too_many_repositories', 'old_version', 'timeout', 'no_answer']) }),
] as const

export const CodeUsesAnswer = z.discriminatedUnion('state', [CodeUsesAnswered, ...CODE_NOT_ANSWERED])
export type CodeUsesAnswer = z.output<typeof CodeUsesAnswer>

const OrgProject = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_CODE_USES_ROUTES = {
  'specs.codeUses.get': defineRoute({
    id: 'specs.codeUses.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-uses',
    params: OrgProject,
    query: CodeUsesQuery,
    response: CodeUsesAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.codeUses.start': defineRoute({
    id: 'specs.codeUses.start',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-uses/start',
    params: OrgProject,
    response: z.strictObject({ state: z.enum(['starting', 'running']) }),
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
