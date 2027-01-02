/**
 * The code index of the connected repositories on the platform (WIS-1, docs/cloud/code-index-on-the-platform.md): built after each push to the default branch by a
 * machine without people, and searched without a workspace. Behind `cloud.platform_code_index`. (`code-index.ts` has the index of a workspace.)
 *
 * GET    /api/v1/orgs/:orgId/code-index                                      codeIndex.list    repo.list
 * PATCH  /api/v1/orgs/:orgId/code-index                                      codeIndex.update  git.installation.manage
 * GET    /api/v1/orgs/:orgId/code-index/repositories/:repositoryId           codeIndex.get     repo.list
 * POST   /api/v1/orgs/:orgId/code-index/repositories/:repositoryId/build     codeIndex.build   git.installation.manage
 * DELETE /api/v1/orgs/:orgId/code-index/repositories/:repositoryId           codeIndex.remove  git.installation.manage
 * POST   /api/v1/orgs/:orgId/code-index/search                               codeIndex.search  repo.list
 *
 * Reading takes a token with `code_index:read`, changing one with `code_index:write`. Everybody sees only the repositories that they may open: where the organisation
 * lets the Git host decide that, a repository that is not open answers 404, as one that is not there, to an administrator as well, and a service token opens none.
 * A question is sent as a body, so that its words are in no address and in no log of addresses.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, PageQuery, Timestamp } from './common.ts'
import { CODE_USES_LIMITS, CodeUsesAnswered } from './specs-code-uses.ts'

/**
 * `waiting`: a build is to come. `working`: it runs, `step` says at what. `ready`. `failed`: `error` says why; there may still be the index of an earlier commit.
 * `off`: nobody wants one. `over_limit`: the plan has no room for it.
 */
export const HOSTED_CODE_STATES = ['waiting', 'working', 'ready', 'failed', 'off', 'over_limit'] as const
export type HostedCodeState = (typeof HOSTED_CODE_STATES)[number]

/** What a list can be narrowed to: one state, or `wanted`, every state but `off`. */
export const HOSTED_CODE_FILTERS = [...HOSTED_CODE_STATES, 'wanted'] as const
export type HostedCodeFilter = (typeof HOSTED_CODE_FILTERS)[number]

export const HOSTED_CODE_STEPS = ['place', 'starting', 'cloning', 'indexing', 'writing', 'storing'] as const
export type HostedCodeStep = (typeof HOSTED_CODE_STEPS)[number]

/** Why an index, or its graph, could not be made. */
export const HOSTED_CODE_ERRORS = [
  'unknown_repository', 'fetch_failed', 'auth_failed', 'not_found', 'too_large', 'empty', 'commit_not_found', 'index_failed', 'low_disk', 'memory', 'not_available',
  'kept_out', 'machine_failed', 'machine_lost', 'runner_too_old', 'not_stored',
] as const
export type HostedCodeError = (typeof HOSTED_CODE_ERRORS)[number]

export const HostedCodeIndex = z.strictObject({
  repositoryId: Id,
  fullName: z.string(),
  htmlUrl: z.string(),
  state: z.enum(HOSTED_CODE_STATES),
  /** Whether somebody said so of this repository by name; null: it goes with what holds for all. */
  choice: z.enum(['in', 'out']).nullable(),
  step: z.enum(HOSTED_CODE_STEPS).nullable(),
  /** The index that questions are answered from now; null while there is none. */
  index: z
    .strictObject({
      commit: z.string(),
      /** Its page on the Git host; null: the page of this kind of host is not known. */
      commitUrl: z.string().nullable().optional(),
      /** When the push came that it is made of; null: nobody knows, as for the first one. */
      pushedAt: Timestamp.nullable(),
      builtAt: Timestamp,
      files: z.number().int().min(0),
      /** Files of the repository that belong in it. More than `files`: it was too large for all of them. */
      filesTotal: z.number().int().min(0),
      /** Of the index and the graph together. */
      bytes: z.number().int().min(0),
      /** Whether it can say who calls something. */
      hasGraph: z.boolean(),
    })
    .nullable(),
  /** A push came that is not in it yet. */
  isBehind: z.boolean(),
  error: z.enum(HOSTED_CODE_ERRORS).nullable(),
  graphError: z.enum(HOSTED_CODE_ERRORS).nullable(),
  /** After a failure: when it is tried again by itself. */
  againAt: Timestamp.nullable(),
})
export type HostedCodeIndex = z.infer<typeof HostedCodeIndex>

export const HostedCodeSettings = z.strictObject({
  /** `picked`: only the repositories that an administrator adds. */
  scope: z.enum(['all', 'picked']),
  /** Repositories that the plan has room for; null: no limit. */
  limit: z.number().int().min(0).nullable(),
  /** How many repositories are in each state, also of those that the caller may not open. */
  counts: z.record(z.enum(HOSTED_CODE_STATES), z.number().int().min(0)),
  /** False: this installation runs no machines, so nothing is built. */
  supported: z.boolean(),
  mayManage: z.boolean(),
})
export type HostedCodeSettings = z.infer<typeof HostedCodeSettings>

export const HOSTED_CODE_SEARCH_LIMITS = {
  queryChars: 300,
  /** Repositories that a question names, and of which it says who uses something. */
  repositories: 200,
  callersRepositories: 5,
  hits: 50,
  textChars: 4_000,
  urlChars: 3_000,
  /** Repositories that are named as not searched. */
  named: 50,
  perMinute: 60,
} as const

const oneLine = (min: number) => z.string().trim().min(min).max(HOSTED_CODE_SEARCH_LIMITS.queryChars).regex(/^[^\u0000-\u001f\u007f]*$/, 'must be one line without control characters')
const inRepositories = (max: number) => z.array(Id).min(1).max(max).refine((ids) => new Set(ids).size === ids.length, 'names a repository twice').optional()
const atMost = (fallback: number) => z.number().int().min(1).max(HOSTED_CODE_SEARCH_LIMITS.hits).default(fallback)

/**
 * `words`: passages of the code with the words of `query`. `names`: what is defined under a name, or a part of one. `callers`: who calls or uses what has exactly this
 * name. Without `repositoryIds` all repositories are asked that the caller may open; for `callers` the first ones that define the name.
 */
export const HostedCodeQuestion = z.discriminatedUnion('of', [
  z.strictObject({ of: z.literal('words'), query: oneLine(1), repositoryIds: inRepositories(HOSTED_CODE_SEARCH_LIMITS.repositories), limit: atMost(30) }),
  z.strictObject({ of: z.literal('names'), query: oneLine(2), repositoryIds: inRepositories(HOSTED_CODE_SEARCH_LIMITS.repositories), limit: atMost(20) }),
  z.strictObject({
    of: z.literal('callers'), query: oneLine(2), repositoryIds: inRepositories(HOSTED_CODE_SEARCH_LIMITS.callersRepositories),
    /** How far away a caller may be: 1 names the thing itself. */
    steps: z.number().int().min(1).max(CODE_USES_LIMITS.maxSteps).default(1),
    /** False leaves callers in tests out. */
    tests: z.boolean().default(true),
    /** Of each repository. */
    limit: atMost(HOSTED_CODE_SEARCH_LIMITS.hits), offset: z.number().int().min(0).max(CODE_USES_LIMITS.maxUses).default(0),
  }),
])
export type HostedCodeQuestion = z.input<typeof HostedCodeQuestion>

const line = z.number().int().min(0)
/** The file on its Git host, at the commit of the index and at the line. */
const url = z.string().max(HOSTED_CODE_SEARCH_LIMITS.urlChars).nullable()

export const HostedCodePassage = z.strictObject({
  repositoryId: Id, path: z.string(), startLine: line, endLine: line,
  /** The first line with one of the words. */
  line,
  symbols: z.array(z.string()),
  /** How many of the words are in it. */
  matched: z.number().int().min(0),
  /** The lines around the words, with credentials masked. */
  text: z.string().max(HOSTED_CODE_SEARCH_LIMITS.textChars),
  url,
})
export type HostedCodePassage = z.infer<typeof HostedCodePassage>

export const HostedCodeName = z.strictObject({
  repositoryId: Id, name: z.string(), kind: z.string(), path: z.string(), line,
  /** The table of a trigger, the package of a procedure. */
  of: z.string().nullable(),
  url,
})
export type HostedCodeName = z.infer<typeof HostedCodeName>

/** Why a repository was not searched. `off`: it has no index, because nobody wants one or the plan has no room. `loading`: ask again in a moment. */
export const HOSTED_CODE_NOT_SEARCHED = ['building', 'failed', 'off', 'loading', 'not_available'] as const
export type HostedCodeNotSearched = (typeof HOSTED_CODE_NOT_SEARCHED)[number]

const about = {
  /** The repositories of what was found, and those of which only a part is indexed. */
  repositories: z.array(z.strictObject({ repositoryId: Id, fullName: z.string(), htmlUrl: z.string(), commit: z.string(), builtAt: Timestamp, isPartly: z.boolean() })),
  searched: z.number().int().min(0),
  notSearched: z.array(z.strictObject({ repositoryId: Id, fullName: z.string(), why: z.enum(HOSTED_CODE_NOT_SEARCHED) })).max(HOSTED_CODE_SEARCH_LIMITS.named),
  problem: z.enum(['not_linked', 'host_unavailable']).nullable(),
}
export const HostedCodeAnswer = z.discriminatedUnion('of', [
  z.strictObject({
    of: z.literal('words'),
    /** How many words of the question can be looked for; 0: they are too common, or hold no letters. */
    words: z.number().int().min(0),
    passages: z.array(HostedCodePassage), ...about,
  }),
  z.strictObject({ of: z.literal('names'), names: z.array(HostedCodeName), ...about }),
  z.strictObject({
    of: z.literal('callers'), callers: z.array(z.strictObject({ repositoryId: Id, answer: CodeUsesAnswered })),
    /** What has a name like it, where nothing has exactly this one. */
    similar: z.array(HostedCodeName), ...about,
  }),
])
export type HostedCodeAnswer = z.infer<typeof HostedCodeAnswer>

const Org = z.strictObject({ orgId: Id })
const InRepository = Org.extend({ repositoryId: Id })
const base = '/api/v1/orgs/:orgId/code-index' as const
const one = `${base}/repositories/:repositoryId` as const
const reads = { auth: 'session_or_token', scopes: ['code_index:read'], scope: 'org' } as const
const writes = { auth: 'session_or_token', scopes: ['code_index:write'], scope: 'org' } as const
const Answer = z.strictObject({ index: HostedCodeIndex })

export const HOSTED_CODE_ROUTES = {
  'codeIndex.list': defineRoute({
    id: 'codeIndex.list', method: 'GET', path: base, params: Org, query: PageQuery.extend({ query: z.string().trim().min(1).max(100).optional(), state: z.enum(HOSTED_CODE_FILTERS).optional() }),
    response: z.strictObject({
      settings: HostedCodeSettings,
      /** By name. A page may have fewer than were asked for, also none, while there is a next one: the caller may not open the others. */
      items: z.array(HostedCodeIndex),
      nextCursor: z.string().nullable(),
      /** Why some are not here, when the caller can do something about it. */
      problem: z.enum(['not_linked', 'host_unavailable']).nullable(),
    }),
    ...reads,
  }),
  'codeIndex.update': defineRoute({ id: 'codeIndex.update', method: 'PATCH', path: base, params: Org, body: z.strictObject({ scope: z.enum(['all', 'picked']) }), response: z.strictObject({ settings: HostedCodeSettings }), ...writes }),
  'codeIndex.get': defineRoute({ id: 'codeIndex.get', method: 'GET', path: one, params: InRepository, response: Answer, ...reads }),
  /** Builds it now; a repository that has none is added by it. One that is being built goes on. */
  'codeIndex.build': defineRoute({ id: 'codeIndex.build', method: 'POST', path: `${one}/build`, params: InRepository, response: Answer, status: 202, idempotency: 'supported', ...writes }),
  /** Deletes it, and makes none again until somebody builds one. */
  'codeIndex.remove': defineRoute({ id: 'codeIndex.remove', method: 'DELETE', path: one, params: InRepository, response: Answer, ...writes, idempotency: 'supported' }),
  'codeIndex.search': defineRoute({ id: 'codeIndex.search', method: 'POST', path: `${base}/search`, params: Org, body: HostedCodeQuestion, response: HostedCodeAnswer, ...reads }),
} as const
