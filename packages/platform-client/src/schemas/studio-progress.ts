/**
 * How far the agents of an organisation are (docs/agents/projects.md, "The five steps"): what is done of the way from a written procedure to a
 * release that works. Studio works it out from what is there and stores nothing about it, so it can never say something else than the project.
 *
 * GET /api/v1/orgs/:orgId/studio/progress    studio.progress.list    studio.project.view
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { StudioAgentPlace } from './studio-agents.ts'
import { STUDIO_RELEASE_STATES } from './studio-releases.ts'
import { STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioRead } from './studio-rights.ts'

export const STUDIO_PROGRESS_LIMITS = {
  /** Projects of one answer, those that changed last first. */
  projects: 12,
  /** So many of them when nothing is said. */
  shown: 5,
  places: 20,
} as const
const L = STUDIO_PROGRESS_LIMITS

/**
 * In the order in which people go them:
 *
 * - `procedure`: the project has an agent or a workflow;
 * - `rules`: every entry of the business map in the package is approved for what its file says;
 * - `try`: somebody tried it, and one try came to its end;
 * - `tests`: the tests of exactly these files passed, and still count;
 * - `release`: exactly these files are released for the real work.
 *
 * A change takes `rules`, `tests` and `release` back by itself.
 */
export const STUDIO_STEPS = ['procedure', 'rules', 'try', 'tests', 'release'] as const
export type StudioStep = (typeof STUDIO_STEPS)[number]

/** `none`: nobody ran them with these files. `too_old`: they passed, and have to run again. */
export const STUDIO_PROGRESS_TESTS = ['none', 'failed', 'too_old', 'passed'] as const

const Count = z.number().int().min(0)
const ProjectVersion = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)

export const StudioProgress = z.strictObject({
  project: z.strictObject({ id: Id, title: z.string(), version: ProjectVersion, updatedAt: Timestamp }),
  createdBy: StudioPerson.nullable(),
  /** Who made the newest version. */
  updatedBy: StudioPerson.nullable(),
  /** The steps that are done for the newest version, in their order. */
  done: z.array(z.enum(STUDIO_STEPS)).max(STUDIO_STEPS.length),
  /** The entries of the business map in the package, and the drafts that wait beside it. No release needs those. */
  rules: z.strictObject({ checked: Count, total: Count, waiting: Count }),
  /** Tries that came to their end. */
  tries: Count,
  tests: z.enum(STUDIO_PROGRESS_TESTS),
  /** The last request or release for the real work that still counts. `isNewest`: it is about exactly the files of the newest version. */
  release: z.strictObject({ id: Id, version: z.string(), state: z.enum(STUDIO_RELEASE_STATES), isNewest: z.boolean() }).nullable(),
  /** The areas in which a release of the project is active now, those with real work first. */
  places: z.array(StudioAgentPlace).max(L.places),
})
export type StudioProgress = z.infer<typeof StudioProgress>

export const StudioProgressQuery = z.strictObject({
  /** Only this one. */
  project: Id.optional(),
  limit: z.coerce.number().int().min(1).max(L.projects).default(L.shown),
})

export const StudioProgressList = z.strictObject({
  projects: z.array(StudioProgress).max(L.projects),
  /** How many the organisation has. */
  total: Count,
})
export type StudioProgressList = z.infer<typeof StudioProgressList>

export const STUDIO_PROGRESS_ROUTES = {
  'studio.progress.list': defineRoute({
    id: 'studio.progress.list', ...studioRead, method: 'GET', path: '/api/v1/orgs/:orgId/studio/progress', params: z.strictObject({ orgId: Id }), query: StudioProgressQuery, response: StudioProgressList,
  }),
} as const
