/**
 * How complete the features of a project are, and what is open on them (EAS-1, DPH-6, docs/specs/features.md#how-complete-a-page-is).
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/features/numbers   specs.features.numbers   specs.document.read
 *
 * One row for each live feature that the caller may read: its own requirements and criteria, the cases of them without an answer (`open`) and
 * the ones nobody looked at (`unchecked`), the flags that wait for a decision, how far its work is, whether a test case checks it, whether the
 * caller looks after it, and the places in the code that are named for it. A feature with sub-features stands for all of them:
 * `treeDepths` of `@nexgile/spec-model/page-depth` adds them up, here for `total` and on the screen for each row.
 *
 * Switch `specs.full_depth`: while off the answer is 403 `feature_disabled`, and the list of features is as before.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { SPEC_FEATURE_LIMITS } from './limits-and-names.ts'

const Count = z.number().int().min(0)

/** Equal to `DEPTH_STATES` of `@nexgile/spec-model/page-depth`; a test keeps them so. */
export const PAGE_DEPTH_STATES = ['empty', 'open', 'unchecked', 'partly', 'complete'] as const

export const PageDepth = z.strictObject({
  requirements: Count,
  criteria: Count,
  /** Cases of its requirements without an answer: missing, or a question. */
  open: Count,
  /** Cases that nobody looked at yet. */
  unchecked: Count,
  /** Of the page alone, without its sub-features. */
  state: z.enum(PAGE_DEPTH_STATES),
})
export type PageDepth = z.infer<typeof PageDepth>

/** All features of a project together (DPH-6), as the home of the project says them. */
export const ProjectDepth = z.strictObject({ features: Count, requirements: Count, criteria: Count, open: Count, unchecked: Count })
export type ProjectDepth = z.infer<typeof ProjectDepth>

/**
 * How far the work on a feature is. `doing`: an open change of it has work that began; `planned`: it has an open change and none of its work
 * began; `built`: no open change, and a finished one, code, or finished work from the past that made it; `not_built`: none of these.
 */
export const FEATURE_WORK_STATES = ['not_built', 'planned', 'doing', 'built'] as const
export type FeatureWorkState = (typeof FEATURE_WORK_STATES)[number]

export const FEATURE_NUMBERS_LIMITS = {
  /** Places in the code that a row names; `code.count` says how many there are. */
  paths: 3,
} as const

export const FeatureNumbers = z.strictObject({
  id: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  parentId: Id.nullable(),
  /** The letters of its numbers: `BAS` of `REQ-BAS-001`. Null while it has none. */
  letters: z.string().max(64).nullable(),
  /** What it is about, in the first sentence of its page. */
  sentence: z.string().max(200).nullable(),
  depth: PageDepth,
  /** Open comments on its page that say what is wrong: contradicts, missing, unclear, written twice, differs. */
  flags: Count,
  work: z.enum(FEATURE_WORK_STATES),
  /** A finished change or code says that it is there, whatever else is planned for it. */
  isBuilt: z.boolean(),
  /** Whether a test case checks one of its rules, or a criterion of a change of it. Null for somebody who may not read the tests. */
  hasTests: z.boolean().nullable(),
  /** The caller looks after it: they were named for it, or they wrote it first and nobody was. */
  isMine: z.boolean(),
  code: z.strictObject({ paths: z.array(z.string().max(1024)).max(FEATURE_NUMBERS_LIMITS.paths), count: Count }),
})
export type FeatureNumbers = z.infer<typeof FeatureNumbers>

export const FeaturesNumbers = z.strictObject({
  items: z.array(FeatureNumbers).max(SPEC_FEATURE_LIMITS.perProject * 2),
  /** All of them together; `complete`: how many features are complete with everything below them. */
  total: z.strictObject({ features: Count, complete: Count, requirements: Count, criteria: Count, open: Count, unchecked: Count, flags: Count }),
})
export type FeaturesNumbers = z.infer<typeof FeaturesNumbers>

export const SPECS_PAGE_DEPTH_ROUTES = {
  'specs.features.numbers': defineRoute({
    id: 'specs.features.numbers',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/features/numbers',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: FeaturesNumbers,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
} as const
