/**
 * Fixes on release branches (RPO-14): changes that were made on a branch of a release, and whether they are on the
 * repository's default branch too.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/release-fixes                    specs.releaseFixes.list      specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/release-fixes/:fixId/work-item   specs.releaseFixes.makeItem  specs.workItem.write
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/release-fixes/:fixId/close       specs.releaseFixes.close     specs.workItem.write
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/release-fixes/:fixId/open        specs.releaseFixes.open      specs.workItem.write
 *
 * Which branches are watched is said by the project's automations: a code push trigger with `releaseBranches`. A fix is
 * listed once, whatever the number of pushes and release branches it is on. It closes by itself: when a later push brings
 * it to the default branch (`on_main`), or takes it back on its release branch (`taken_back`). A person closes one that the
 * default branch does not need, with a reason (`not_needed`), and may open it again.
 *
 * While the kill switch `specs.release_fixes` is off the list answers the state `off` with nothing in it, and every other
 * route here answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { GIT_PROVIDERS } from './git.ts'

export const RELEASE_FIX_LIMITS = {
  /** Open fixes of a project: more are not taken in. */
  open: 200,
  /** Closed ones that are listed, the last closed first. */
  closed: 20,
  /** Files named for one fix. */
  files: 20,
  /** Release branches named beside the one a fix was found on. */
  alsoOn: 5,
  /** Branches listed as watched. */
  branches: 50,
  /** Why the default branch does not need a fix. */
  reasonChars: 500,
} as const

/** Whether a change is on the default branch: it is, it is not, or that cannot be told because the code there is another. */
export const RELEASE_FIX_ANSWERS = ['there', 'missing', 'unclear'] as const
export type ReleaseFixAnswer = (typeof RELEASE_FIX_ANSWERS)[number]

export const RELEASE_FIX_OUTCOMES = ['on_main', 'taken_back', 'not_needed'] as const
export type ReleaseFixOutcome = (typeof RELEASE_FIX_OUTCOMES)[number]

const Commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const Branch = z.string().min(1).max(255)

export const ReleaseFixFile = z.strictObject({
  path: z.string().min(1).max(4096),
  /** The first place in the file that is not on the default branch, or else the first one; null for a whole file. */
  line: z.number().int().min(1).nullable(),
  /** The place in the fix's commit, on the Git host's own page. */
  url: z.string().max(4096).nullable(),
  answer: z.enum(RELEASE_FIX_ANSWERS),
})

export const ReleaseFix = z.strictObject({
  id: Id,
  repositoryId: Id,
  repository: z.string().min(1).max(512),
  provider: z.enum(GIT_PROVIDERS).nullable(),
  /** The release branch it was found on, and others that have the same change. */
  branch: Branch,
  alsoOn: z.array(Branch).max(RELEASE_FIX_LIMITS.alsoOn),
  /** The project's releases of that branch. */
  releases: z.array(z.string().max(200)).max(5),
  /** The branch was deleted. */
  branchGone: z.boolean(),
  /** The branch it should be on too, as the repository calls it. */
  mainBranch: Branch.nullable(),
  commit: Commit,
  commitUrl: z.string().max(2048).nullable(),
  answer: z.enum(['missing', 'unclear']),
  /** Files that have a place of the change which is not on the default branch, or cannot be told, first. */
  files: z.array(ReleaseFixFile).max(RELEASE_FIX_LIMITS.files),
  moreFiles: z.number().int().min(0),
  foundAt: Timestamp,
  /** The work item somebody made of it. */
  item: z.strictObject({ key: z.string().max(32), title: z.string().max(1000), status: z.string().max(32) }).nullable(),
  closed: z
    .strictObject({
      at: Timestamp,
      outcome: z.enum(RELEASE_FIX_OUTCOMES),
      /** The commit of the default branch that has it (`on_main`). */
      commit: Commit.nullable(),
      commitUrl: z.string().max(2048).nullable(),
      /** Who closed it, and why (`not_needed`); the name is null when the account is gone. */
      by: z.string().max(200).nullable(),
      reason: z.string().max(RELEASE_FIX_LIMITS.reasonChars).nullable(),
    })
    .nullable(),
})
export type ReleaseFix = z.infer<typeof ReleaseFix>

/** A branch that the project's releases name, for a trigger that watches them. */
export const ReleaseBranch = z.strictObject({
  repositoryId: Id,
  /** The repository as the triggers of automations name it. */
  gitRepositoryId: Id,
  branch: Branch,
  releases: z.array(z.string().max(200)).max(5),
  /** It was deleted at the host: nothing is watched until it is pushed again. */
  gone: z.boolean(),
  /** An automation of the project watches it, by its releases or by a pattern. */
  watched: z.boolean(),
})
export type ReleaseBranch = z.infer<typeof ReleaseBranch>

export const ReleaseFixes = z.strictObject({
  state: z.enum(['off', 'ready']),
  /** An automation of the project watches release branches of a connected repository. */
  watched: z.boolean(),
  branches: z.array(ReleaseBranch).max(RELEASE_FIX_LIMITS.branches),
  /** Missing ones first, then the ones that cannot be told, the oldest first. */
  open: z.array(ReleaseFix).max(RELEASE_FIX_LIMITS.open),
  closed: z.array(ReleaseFix).max(RELEASE_FIX_LIMITS.closed),
})
export type ReleaseFixes = z.infer<typeof ReleaseFixes>

export const CloseReleaseFixBody = z.strictObject({ reason: z.string().trim().min(1).max(RELEASE_FIX_LIMITS.reasonChars) })

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FixParams = z.strictObject({ orgId: Id, projectId: Id, fixId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/release-fixes'

export const SPECS_RELEASE_FIXES_ROUTES = {
  'specs.releaseFixes.list': defineRoute({
    id: 'specs.releaseFixes.list',
    method: 'GET',
    path: PATH,
    params: ProjectParams,
    response: ReleaseFixes,
    auth: 'session',
    scope: 'org',
  }),
  'specs.releaseFixes.makeItem': defineRoute({
    id: 'specs.releaseFixes.makeItem',
    method: 'POST',
    path: `${PATH}/:fixId/work-item`,
    params: FixParams,
    response: ReleaseFixes,
    auth: 'session',
    scope: 'org',
  }),
  'specs.releaseFixes.close': defineRoute({
    id: 'specs.releaseFixes.close',
    method: 'POST',
    path: `${PATH}/:fixId/close`,
    params: FixParams,
    body: CloseReleaseFixBody,
    response: ReleaseFixes,
    auth: 'session',
    scope: 'org',
  }),
  'specs.releaseFixes.open': defineRoute({
    id: 'specs.releaseFixes.open',
    method: 'POST',
    path: `${PATH}/:fixId/open`,
    params: FixParams,
    response: ReleaseFixes,
    auth: 'session',
    scope: 'org',
  }),
} as const
