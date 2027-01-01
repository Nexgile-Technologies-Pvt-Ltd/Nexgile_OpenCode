/**
 * One page for each feature (DPH-7, docs/specs/features.md#one-page-for-each-feature): what comes next for a feature, from its page to work
 * and to what is built, without a spec beside it.
 *
 * GET  /api/v1/orgs/:orgId/documents/:documentId/next                       specs.features.next         specs.document.read
 *
 * A project from before has pairs: a feature, and an unfinished spec of the same name that holds its requirements. A person joins them, one pair
 * with each call, and has 30 days to take one back.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/feature-pairs           specs.featurePairs.list     specs.document.edit
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/feature-pairs/join      specs.featurePairs.join     specs.document.edit
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/feature-pairs/take-back specs.featurePairs.takeBack specs.document.edit
 *
 * Switch `specs.full_depth`: while off the answer is 403 `feature_disabled`, and a page is as before.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { FEATURE_WORK_STATES } from './specs-page-depth.ts'
import { WORK_ITEM_STATUSES } from './specs-work-items.ts'

/** The work items that the page of a feature lists; the others are in the list of work items. */
export const FEATURE_NEXT_ITEMS = 20

const Count = z.number().int().min(0)

export const FeatureNext = z.strictObject({
  documentId: Id,
  /** Nothing of it is built and nobody approved it: what is said about it goes into this page. */
  isDraft: z.boolean(),
  work: z.enum(FEATURE_WORK_STATES),
  /** The requirements of the page itself. */
  requirements: Count,
  /** The live work items that were made from the page, without those of its changes, by number. */
  items: z
    .array(
      z.strictObject({
        id: Id,
        key: z.string().max(16),
        title: z.string().max(1200),
        status: z.enum(WORK_ITEM_STATUSES),
        /** The project's own name for the status; null: the built-in one. */
        statusName: z.string().max(40).nullable(),
      }),
    )
    .max(FEATURE_NEXT_ITEMS),
  counts: z.strictObject({ items: Count, done: Count }),
  /** The key of the first of them that can be built now; null when none can. */
  toBuild: z.string().max(16).nullable(),
  /** A project from before: the unfinished spec of the same name, in which its requirements stand until a person joins the two. */
  pair: z.strictObject({ specId: Id, slug: z.string().max(64), title: z.string().max(200) }).nullable(),
})
export type FeatureNext = z.infer<typeof FeatureNext>

/** The pairs, and the joins that can be taken back, that one answer lists; `total` counts all of them. */
export const FEATURE_PAIRS_LISTED = 200

/**
 * Why the two of a pair cannot be joined now: a work item of the spec is being built, an agent works on one of them, suggestions wait, the spec
 * says of rules that it changes them, tasks of its list are no work items, the page is approved, both have a design, the spec was signed, somebody
 * may read only one of them, or something that is kept elsewhere stands on the spec (`uses`).
 */
export const PAIR_REASONS = ['building', 'agent', 'suggestions', 'rule_changes', 'tasks', 'page_approved', 'two_designs', 'signed', 'access', 'used'] as const
/** What stands on a spec and would have nothing to stand on: a release, a publication, what comes first, a goal, a requirement that other projects share, an API contract, … */
export const PAIR_USES = ['release', 'publication', 'priorities', 'goals', 'shared', 'tracker', 'request', 'feedback', 'move', 'contract', 'api', 'examples', 'rehearsal', 'retirement', 'summary'] as const
export type PairUse = (typeof PAIR_USES)[number]

export const PairReason = z.strictObject({
  reason: z.enum(PAIR_REASONS),
  /** How many work items, suggestions, rules or tasks. */
  count: z.number().int().min(1).optional(),
  uses: z.array(z.enum(PAIR_USES)).min(1).optional(),
})
export type PairReason = z.infer<typeof PairReason>

export const FeaturePair = z.strictObject({
  featureId: Id,
  featureName: z.string().max(64),
  featureTitle: z.string().max(200),
  specId: Id,
  specSlug: z.string().max(64),
  specTitle: z.string().max(200),
  /** Empty: the two can be joined now. */
  reasons: z.array(PairReason),
  /** Joining these two stopped in the middle, and goes on with the next call. */
  isBegun: z.boolean(),
  /** What goes from the spec to the page of the feature. */
  counts: z.strictObject({ requirements: Count, comments: Count, items: Count, tests: Count }),
  /** Somebody approved a document of the spec, or was asked to; the page of the feature is not approved by joining, and nobody is asked for it. */
  approval: z.enum(['given', 'asked']).nullable(),
})
export type FeaturePair = z.infer<typeof FeaturePair>

export const JoinedFeature = z.strictObject({
  joinId: Id,
  featureId: Id,
  featureName: z.string().max(64),
  featureTitle: z.string().max(200),
  specSlug: z.string().max(64),
  specTitle: z.string().max(200),
  joinedAt: Timestamp,
  /** Until then the join can be taken back. */
  until: Timestamp,
  /** Taking it back stopped in the middle, and goes on with the next call. */
  isBeingTakenBack: z.boolean(),
})
export type JoinedFeature = z.infer<typeof JoinedFeature>

export const FeaturePairs = z.strictObject({
  pairs: z.array(FeaturePair).max(FEATURE_PAIRS_LISTED),
  total: Count,
  /** The latest first. */
  joined: z.array(JoinedFeature).max(FEATURE_PAIRS_LISTED),
  joinedTotal: Count,
})
export type FeaturePairs = z.infer<typeof FeaturePairs>

/** The answer to an old address of a spec that was joined with its feature (`details.movedTo` of the 404). */
export interface SpecMovedTo {
  featureId: string
  featureName: string
  featureTitle: string
  /** The design of the feature that the design of the spec became. */
  design: { id: string; name: string } | null
  /**
   * Where the parts of the requirements are that an address can name: `2` is `REQ-MAT-002` now, `2.1` is `AC-MAT-002.1`, and the heading
   * `introduction` is `overview`. Those that have the same name as before are left out.
   */
  places: Record<string, string>
}

export const SPECS_ONE_PAGE_ROUTES = {
  'specs.features.next': defineRoute({
    id: 'specs.features.next',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/next',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    response: FeatureNext,
    auth: 'session',
    scope: 'org',
  }),
  'specs.featurePairs.list': defineRoute({
    id: 'specs.featurePairs.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feature-pairs',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: FeaturePairs,
    auth: 'session',
    scope: 'org',
  }),
  'specs.featurePairs.join': defineRoute({
    id: 'specs.featurePairs.join',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feature-pairs/join',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    body: z.strictObject({ featureId: Id, specId: Id }),
    /** `isNew` false: somebody else had joined the two already. */
    response: z.strictObject({ joinId: Id, featureId: Id, isNew: z.boolean() }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.featurePairs.takeBack': defineRoute({
    id: 'specs.featurePairs.takeBack',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/feature-pairs/take-back',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    body: z.strictObject({ joinId: Id }),
    response: z.strictObject({ featureId: Id, specSlug: z.string().max(64), isNew: z.boolean() }),
    auth: 'session',
    scope: 'org',
  }),
} as const
