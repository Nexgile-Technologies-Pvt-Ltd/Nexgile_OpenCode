/**
 * The searches of whole repositories in Cowork (SCN-2, SCN-5, docs/cloud/code-searches.md): agents read all of a repository, or what changed in it, and what
 * they can show goes into the list of findings (code-findings.ts), each kind of search into an area of its own.
 *
 * GET  /api/v1/orgs/:orgId/code-searches                                          codeSearches.list      security.read
 * GET  /api/v1/orgs/:orgId/code-searches/repositories/:repositoryId               codeSearches.of        security.read
 * PUT  /api/v1/orgs/:orgId/code-searches/repositories/:repositoryId/:search       codeSearches.settings  security.manage
 * POST /api/v1/orgs/:orgId/code-searches/estimate                                 codeSearches.estimate  security.write
 * POST /api/v1/orgs/:orgId/code-searches                                          codeSearches.start     security.write
 * GET  /api/v1/orgs/:orgId/code-searches/:searchId                                codeSearches.get       security.read
 * POST /api/v1/orgs/:orgId/code-searches/:searchId/stop                           codeSearches.stop      security.write
 * POST /api/v1/orgs/:orgId/code-searches/:searchId/continue                       codeSearches.continue  security.write
 *
 * A repository that the person may not open is answered as one that is not there.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CodeAmount, TestCoverage } from './code-findings.ts'
import { Id, Timestamp } from './common.ts'
import { TimeZone } from './workspaces.ts'

/**
 * What a search looks for. `weaknesses`: places where somebody gets in, for the page Security. `slow_places`: work that grows with the data. `unused_code`: code
 * that nobody uses. `missing_tests`: behaviour that no test looks at. `barriers`: what stops people who use a keyboard or a screen reader.
 */
export const CODE_SEARCHES = ['weaknesses', 'slow_places', 'unused_code', 'missing_tests', 'barriers'] as const
export type CodeSearchKind = (typeof CODE_SEARCHES)[number]
/** The area of the list of findings that each search writes to. */
export const CODE_SEARCH_AREAS = { weaknesses: 'security', slow_places: 'speed', unused_code: 'unused', missing_tests: 'tests', barriers: 'accessibility' } as const satisfies Record<CodeSearchKind, string>
/** All of the repository, or what changed since the last search that came to its end. */
export const CODE_SEARCH_SCOPES = ['all', 'changed'] as const
export type CodeSearchScope = (typeof CODE_SEARCH_SCOPES)[number]
/** `token`: a program with a token of the organisation asked for it. `night`, `month`, `version`: the settings of the repository. */
export const CODE_SEARCH_TRIGGERS = ['person', 'token', 'night', 'month', 'version'] as const
export type CodeSearchTrigger = (typeof CODE_SEARCH_TRIGGERS)[number]
/** `queued`: it waits for its turn, a workspace or tomorrow. `stopping`: the parts at work come to their end. */
export const CODE_SEARCH_STATUSES = ['queued', 'running', 'stopping', 'stopped', 'completed', 'failed'] as const
export type CodeSearchStatus = (typeof CODE_SEARCH_STATUSES)[number]
export const CODE_SEARCH_OPEN: ReadonlySet<CodeSearchStatus> = new Set(['queued', 'running', 'stopping'])
/** The stages of each search, as the page shows them. Code that nobody uses is listed by a program, so nobody reads the parts for it. */
export const CODE_SEARCH_STAGES = {
  weaknesses: ['understand', 'decide', 'follow', 'disprove', 'write'],
  slow_places: ['count_work', 'decide_busy', 'follow_work', 'disprove', 'write'],
  unused_code: ['ask_graph', 'seek_users', 'write'],
  missing_tests: ['match_tests', 'decide_untested', 'read_behaviour', 'disprove', 'write'],
  barriers: ['list_pages', 'decide_pages', 'walk_pages', 'disprove', 'write'],
} as const satisfies Record<CodeSearchKind, readonly string[]>
export type CodeSearchStage = (typeof CODE_SEARCH_STAGES)[CodeSearchKind][number]
const ALL_STAGES = [...new Set(CODE_SEARCHES.flatMap((search): CodeSearchStage[] => [...CODE_SEARCH_STAGES[search]]))] as [CodeSearchStage, ...CodeSearchStage[]]
/** Why a search waits, stands still, or ended early. */
export const CODE_SEARCH_REASONS = [
  'turn', 'runner_busy', 'day_cost_limit', 'runner_unavailable', 'host_unavailable', 'model_unavailable', 'no_ai_connection', 'budget_ended', 'person_stopped', 'person_left', 'switched_off', 'runner_too_old',
  'plan_limit', 'branch_gone', 'commit_gone', 'too_many_files', 'limit_reached', 'interrupted', 'internal', 'code_graph_off', 'code_graph_failed', 'language_unknown',
] as const
export type CodeSearchReason = (typeof CODE_SEARCH_REASONS)[number]
/**
 * Why nobody read a part. `limit`: the limit in dollars had no room for it. `part_limit`: the agent used up what one part may cost. `no_answer`: the model
 * gave no answer that can be used. `timeout`: it took too long. `too_much`: the repository has more parts than one search takes.
 */
export const CODE_SEARCH_NOT_READ = ['limit', 'part_limit', 'no_answer', 'timeout', 'too_much', 'too_many_files', 'not_finished'] as const
export type CodeSearchNotRead = (typeof CODE_SEARCH_NOT_READ)[number]
/** Code that a program left out before any agent read: it is not the team's own, or no person wrote it. */
export const CODE_SEARCH_LEFT_OUT = ['library', 'generated', 'test', 'ignored', 'too_large', 'not_read'] as const

export const CODE_SEARCH_LIMITS = {
  /** US dollars that one search may cost at the least and at the most. */
  minUsd: 0.5,
  maxUsd: 1_000,
  /** What the page offers first. */
  usd: 20,
  nightUsd: 5,
  notes: 20_000,
  branches: 200,
  perPage: 100,
  notReadShown: 200,
} as const
const L = CODE_SEARCH_LIMITS

const Search = z.enum(CODE_SEARCHES)
const Usd = z.number().nonnegative()
const LimitUsd = z.number().min(L.minUsd).max(L.maxUsd).multipleOf(0.01)
const Count = z.number().int().nonnegative()
const Commit = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/)
const Branch = z.string().trim().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f~^:?*[\\]+$/)
const PersonRef = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
const RepositoryRef = z.strictObject({ id: Id, fullName: z.string().max(512) })

export const CodeSearchStageRow = z.strictObject({
  stage: z.enum(ALL_STAGES),
  state: z.enum(['waits', 'works', 'done']),
  /**
   * What is said behind it. The first: ways in that were found, or what else a program listed. `decide…`: parts that matter most. `follow…`: marked places that were
   * looked at, of how many. `disprove`, `seek_users`: suspicions that were checked, of how many. `write`: findings that hold. Null: nobody knows yet.
   */
  done: Count.nullable(),
  total: Count.nullable(),
})

export const CodeSearchCounts = z.strictObject({
  /** Files with code, and their lines. */
  files: Count,
  lines: Count,
  parts: Count,
  partsRead: Count,
  suspicions: Count,
  disproved: Count,
  /** Suspicions that nobody checked, because the limit had no room. They are shown nowhere. */
  unchecked: Count,
  /** What holds, and what of it is new, was back, or is gone. */
  holds: Count,
  added: Count,
  back: Count,
  gone: Count,
  /** A person said before that they are no problem, or accepted. */
  quiet: Count,
})

const searchShape = {
  id: Id,
  repository: RepositoryRef,
  search: Search,
  scope: z.enum(CODE_SEARCH_SCOPES),
  trigger: z.enum(CODE_SEARCH_TRIGGERS),
  /** Who asked for it; null: it began by itself, or they have no account any more. */
  requestedBy: PersonRef.nullable(),
  branch: z.string().max(255),
  commit: Commit.nullable(),
  /** Only what changed after this commit was read. */
  since: Commit.nullable(),
  status: z.enum(CODE_SEARCH_STATUSES),
  reason: z.enum(CODE_SEARCH_REASONS).nullable(),
  /** When it goes on, for one that waits for something with a time. */
  waitsUntil: Timestamp.nullable(),
  stages: z.array(CodeSearchStageRow).min(3).max(5),
  costUsd: Usd,
  /** What it will cost in all, as far as anybody can say; at the end what was expected before it began. */
  expectedUsd: Usd.nullable(),
  limitUsd: Usd,
  model: z.string().max(200).nullable(),
  /** Without the time that it stood still. */
  workedSeconds: Count,
  counts: CodeSearchCounts,
  notRead: Count,
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  /** Whoever asks may stop it now, or let it go on. */
  mayStop: z.boolean(),
  mayContinue: z.boolean(),
}
export const CodeSearchRow = z.strictObject(searchShape)
export const CodeSearch = z.strictObject({
  ...searchShape,
  /** The parts that nobody read, the first `notReadShown` of them. */
  notReadParts: z.array(z.strictObject({ title: z.string().max(1_200), files: Count, why: z.enum(CODE_SEARCH_NOT_READ) })).max(L.notReadShown),
  leftOut: z.array(z.strictObject({ why: z.enum(CODE_SEARCH_LEFT_OUT), files: Count, examples: z.array(z.string().max(4_096)).max(5) })).max(CODE_SEARCH_LEFT_OUT.length),
  /** What the agents found out about the program. */
  picture: z.strictObject({ program: z.string().max(2_000), callers: z.string().max(2_000) }).nullable(),
  /** Whether what the team wrote was read: in the repository, and on this page. */
  notes: z.strictObject({ file: z.string().max(200).nullable(), page: z.boolean() }),
  /** Languages of the repository that this search has no marks for: an agent reads such code, and a program shows it no place. */
  unknownLanguages: z.array(z.string().max(100)).max(30),
  /** What tests there are, for `missing_tests`; null: the search looks for something else, or has not looked yet. */
  tests: z.strictObject({ files: Count, coverage: TestCoverage.nullable() }).nullable(),
})

export const CodeSearchesQuery = z.strictObject({
  repositoryId: Id.optional(), search: Search.optional(), limit: z.coerce.number().int().min(1).max(L.perPage).default(30), cursor: z.string().min(1).max(512).optional(),
})
export const CodeSearchesPage = z.strictObject({ items: z.array(CodeSearchRow).max(L.perPage), nextCursor: z.string().min(1).max(512).nullable() })

const settingsShape = {
  /** Each night what changed; each month all of it. */
  atNight: z.boolean(),
  eachMonth: z.boolean(),
  /** What changed, when a branch that fits `versionBranches` gets a push. */
  beforeVersion: z.boolean(),
  versionBranches: z.string().trim().min(1).max(L.branches).regex(/^[^\s,\u0000-\u001f\u007f]+(?:,\s*[^\s,\u0000-\u001f\u007f]+)*$/),
  /** Whose night it is. */
  timeZone: TimeZone,
  /** The most that one search costs that reads everything or that a person starts, and one that begins by itself and reads what changed. */
  limitUsd: LimitUsd,
  nightLimitUsd: LimitUsd,
  /** What a search should know: what is trusted, what can be reached from outside, what is known and accepted. */
  notes: z.string().max(L.notes),
}
export const CodeSearchSettings = z.strictObject({ ...settingsShape, timeZone: z.string().max(64), version: Count, changedAt: Timestamp.nullable(), nextAt: Timestamp.nullable() })
export const SetCodeSearchSettingsBody = z.strictObject({ ...settingsShape, version: Count })

export const RepositoryCodeSearches = z.strictObject({
  repository: z.strictObject({ ...RepositoryRef.shape, defaultBranch: z.string().max(255).nullable() }),
  searches: z.array(z.strictObject({
    search: Search,
    settings: CodeSearchSettings,
    /** The open one, or else the newest. */
    latest: CodeSearch.nullable(),
    /** When one came to its end last: from then on what changed is known. */
    lastAt: Timestamp.nullable(),
    /** What of it is in the list and open now. Null: none came to its end yet. */
    open: z.strictObject({
      findings: Count,
      /** Files that they are in. */
      files: Count,
      /** The worst of them, as far as it has a number. */
      worst: CodeAmount.nullable(),
      /** Lines of code that nobody uses. */
      lines: Count.nullable(),
      coverage: TestCoverage.nullable(),
    }).nullable(),
    /** Why this one cannot begin though others can. */
    notReady: z.enum(['no_code_graph']).nullable(),
  })).max(20),
  /** Why no search can begin now; null: one can. */
  notReady: z.enum(['no_ai_connection', 'no_runners', 'repository_gone', 'no_branch']).nullable(),
  mayStart: z.boolean(),
  mayManage: z.boolean(),
})

const startShape = { repositoryId: Id, search: Search, scope: z.enum(CODE_SEARCH_SCOPES), /** Left out: the default branch. */ branch: Branch.optional() }
export const EstimateCodeSearchBody = z.strictObject(startShape)
export const CodeSearchEstimate = z.strictObject({
  /** What it will probably cost; null: nobody can say before it begins (`why`). */
  usd: Usd.nullable(),
  why: z.enum(['plain_server', 'host_unavailable']).nullable(),
  /** `changed` becomes `all` when no search came to its end yet. */
  scope: z.enum(CODE_SEARCH_SCOPES),
  files: Count,
  parts: Count,
  /** The limit that has room for all of it. */
  suggestedLimitUsd: LimitUsd,
  model: z.string().max(200).nullable(),
  /** Nobody entered what this model costs, so the usual price of a large one is counted. */
  isPriceKnown: z.boolean(),
})
export const StartCodeSearchBody = z.strictObject({ ...startShape, limitUsd: LimitUsd })
export const ContinueCodeSearchBody = z.strictObject({ /** A new limit; left out: the one it has. */ limitUsd: LimitUsd.optional() })

const OrgParams = z.strictObject({ orgId: Id })
const SearchParams = z.strictObject({ orgId: Id, searchId: Id })
const RepositoryParams = z.strictObject({ orgId: Id, repositoryId: Id })
const PATH = '/api/v1/orgs/:orgId/code-searches'
const read = { auth: 'session_or_token', scopes: ['security:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['security:write'], scope: 'org' } as const

export const CODE_SEARCH_ROUTES = {
  'codeSearches.list': defineRoute({ id: 'codeSearches.list', method: 'GET', path: PATH, params: OrgParams, query: CodeSearchesQuery, response: CodeSearchesPage, ...read }),
  'codeSearches.of': defineRoute({ id: 'codeSearches.of', method: 'GET', path: `${PATH}/repositories/:repositoryId`, params: RepositoryParams, response: RepositoryCodeSearches, ...read }),
  'codeSearches.settings': defineRoute({
    id: 'codeSearches.settings', method: 'PUT', path: `${PATH}/repositories/:repositoryId/:search`, params: z.strictObject({ orgId: Id, repositoryId: Id, search: Search }),
    body: SetCodeSearchSettingsBody, response: CodeSearchSettings, auth: 'session', scope: 'org',
    idempotency: 'supported',
  }),
  'codeSearches.estimate': defineRoute({ id: 'codeSearches.estimate', method: 'POST', path: `${PATH}/estimate`, params: OrgParams, body: EstimateCodeSearchBody, response: CodeSearchEstimate, ...write }),
  'codeSearches.start': defineRoute({ id: 'codeSearches.start', method: 'POST', path: PATH, params: OrgParams, body: StartCodeSearchBody, response: CodeSearch, status: 202, idempotency: 'supported', ...write }),
  'codeSearches.get': defineRoute({ id: 'codeSearches.get', method: 'GET', path: `${PATH}/:searchId`, params: SearchParams, response: CodeSearch, ...read }),
  'codeSearches.stop': defineRoute({ id: 'codeSearches.stop', method: 'POST', path: `${PATH}/:searchId/stop`, params: SearchParams, response: CodeSearch, ...write }),
  'codeSearches.continue': defineRoute({ id: 'codeSearches.continue', method: 'POST', path: `${PATH}/:searchId/continue`, params: SearchParams, body: ContinueCodeSearchBody, response: CodeSearch, status: 202, idempotency: 'supported', ...write }),
} as const

export type CodeSearchRow = z.infer<typeof CodeSearchRow>
export type CodeSearch = z.infer<typeof CodeSearch>
export type CodeSearchCounts = z.infer<typeof CodeSearchCounts>
export type CodeSearchStageRow = z.infer<typeof CodeSearchStageRow>
export type CodeSearchSettings = z.infer<typeof CodeSearchSettings>
export type SetCodeSearchSettingsBody = z.input<typeof SetCodeSearchSettingsBody>
export type RepositoryCodeSearches = z.infer<typeof RepositoryCodeSearches>
export type EstimateCodeSearchBody = z.input<typeof EstimateCodeSearchBody>
export type CodeSearchEstimate = z.infer<typeof CodeSearchEstimate>
export type StartCodeSearchBody = z.input<typeof StartCodeSearchBody>
export type ContinueCodeSearchBody = z.input<typeof ContinueCodeSearchBody>
