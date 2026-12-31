/**
 * The code index of the connected repositories on the platform (WIS-1, docs/cloud/code-index-on-the-platform.md): built after each push to the default branch by a
 * machine without people, and searched without a workspace. Behind `cloud.platform_code_index`. (`code-index.ts` has the index of a workspace.)
 *
 * GET    /api/v1/orgs/:orgId/code-index                                      codeIndex.list    repo.list
 * PATCH  /api/v1/orgs/:orgId/code-index                                      codeIndex.update  git.installation.manage
 * GET    /api/v1/orgs/:orgId/code-index/repositories/:repositoryId           codeIndex.get     repo.list
 * POST   /api/v1/orgs/:orgId/code-index/repositories/:repositoryId/build     codeIndex.build   git.installation.manage
 * DELETE /api/v1/orgs/:orgId/code-index/repositories/:repositoryId           codeIndex.remove  git.installation.manage
 *
 * Reading takes a token with `code_index:read`, changing one with `code_index:write`. Everybody sees only the repositories that they may open: where the organisation
 * lets the Git host decide that, a repository that is not open answers 404, as one that is not there, to an administrator as well, and a service token opens none.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, PageQuery, Timestamp } from './common.ts'

/**
 * `waiting`: a build is to come. `working`: it runs, `step` says at what. `ready`. `failed`: `error` says why; there may still be the index of an earlier commit.
 * `off`: nobody wants one. `over_limit`: the plan has no room for it.
 */
export const HOSTED_CODE_STATES = ['waiting', 'working', 'ready', 'failed', 'off', 'over_limit'] as const
export type HostedCodeState = (typeof HOSTED_CODE_STATES)[number]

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

const Org = z.strictObject({ orgId: Id })
const InRepository = Org.extend({ repositoryId: Id })
const base = '/api/v1/orgs/:orgId/code-index' as const
const one = `${base}/repositories/:repositoryId` as const
const reads = { auth: 'session_or_token', scopes: ['code_index:read'], scope: 'org' } as const
const writes = { auth: 'session_or_token', scopes: ['code_index:write'], scope: 'org' } as const
const Answer = z.strictObject({ index: HostedCodeIndex })

export const HOSTED_CODE_ROUTES = {
  'codeIndex.list': defineRoute({
    id: 'codeIndex.list', method: 'GET', path: base, params: Org, query: PageQuery.extend({ query: z.string().trim().min(1).max(100).optional(), state: z.enum(HOSTED_CODE_STATES).optional() }),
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
  'codeIndex.remove': defineRoute({ id: 'codeIndex.remove', method: 'DELETE', path: one, params: InRepository, response: Answer, ...writes }),
} as const
