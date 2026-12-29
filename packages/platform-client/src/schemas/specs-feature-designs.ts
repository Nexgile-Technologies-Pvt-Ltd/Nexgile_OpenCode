/**
 * MAP-4: how each feature works inside (docs/specs/features.md#how-a-feature-works-inside; service: `apps/platform-api/src/specs/feature-designs`):
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feature-designs   specs.featureDesigns.list    specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/feature-designs   specs.featureDesigns.write   specs.document.edit (202)
 *
 * A feature has one design document at most: a system design document of the scope `feature`. A finished spec brings it up to date by
 * itself, as it does the feature's own document: the agent's changes come as suggestions. The list says of each feature whether its design
 * is as new as the last finished spec that changes the feature.
 *
 * `write` asks the agent for the design of the chosen features. One without a design gets a new document, and the agent proposes its text
 * from the designs of the finished specs and from the code. One that is behind is brought up to date with the specs it is behind. What the
 * agent works on already is not started twice.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { FeatureUpdate } from './specs-features.ts'

export const FEATURE_DESIGN_LIMITS = {
  /** Features in one request. */
  chosen: 20,
  /** Specs that the list names for each design that is behind (`behindCount` says how many there are). */
  behind: 20,
} as const

/**
 * `none`: the feature has no design. `empty`: it has one that nobody wrote yet. `running`: the agent works on it. `behind`: a spec that has
 * a design was finished since, and its decisions are not in it. `suggested`: they wait as suggestions. `up_to_date`: neither.
 */
export const FEATURE_DESIGN_STATES = ['none', 'empty', 'running', 'behind', 'suggested', 'up_to_date'] as const
export const FeatureDesignStateSchema = z.enum(FEATURE_DESIGN_STATES)
export type FeatureDesignState = z.infer<typeof FeatureDesignStateSchema>

/** A finished spec whose design is not in the design of the feature. */
export const SpecNotInDesign = z.strictObject({
  specId: Id,
  slug: z.string().max(64),
  title: z.string().max(200),
  finishedAt: Timestamp,
  /** What became of it: `none` when it was finished before there was a design, `not_updated` with the reason when no job ran. */
  update: FeatureUpdate,
})
export type SpecNotInDesign = z.infer<typeof SpecNotInDesign>

export const FeatureDesign = z.strictObject({
  /** The feature's document. */
  featureId: Id,
  featureName: z.string().max(64),
  featureTitle: z.string().max(200),
  design: z.strictObject({ documentId: Id, name: z.string().max(64), title: z.string().max(200), changedAt: Timestamp }).nullable(),
  state: FeatureDesignStateSchema,
  /** The newest first. */
  behind: z.array(SpecNotInDesign).max(FEATURE_DESIGN_LIMITS.behind),
  behindCount: z.number().int().min(0),
  /** Suggestions of the agent that wait on the design. */
  suggestions: z.number().int().min(0),
  /** The finished specs of the feature that have a design: what a first text is written from. */
  finishedSpecs: z.number().int().min(0),
  /** QAL-2: a value that a rule of the feature has no more, "14 days", and this design still says; null when there is none. Absent from an older server. */
  oldValue: z.strictObject({ rule: z.string().max(200), was: z.string().max(200), now: z.string().max(200).nullable() }).nullable().optional(),
})
export type FeatureDesign = z.infer<typeof FeatureDesign>

/** One for each live feature that the reader sees, in the order of their titles. */
export const FeatureDesignList = z.strictObject({ items: z.array(FeatureDesign) })
export type FeatureDesignList = z.infer<typeof FeatureDesignList>

export const FeatureDesignsQuery = z.strictObject({
  /** Only this feature. */
  featureId: Id.optional(),
})

export const WriteFeatureDesignsBody = z.strictObject({
  featureIds: z.array(Id).min(1).max(FEATURE_DESIGN_LIMITS.chosen),
})
export type WriteFeatureDesignsBody = z.infer<typeof WriteFeatureDesignsBody>

/** Why the agent does not work on a feature's design: nothing new to write (`up_to_date`), or the refusal of the job. */
export const WrittenFeatureDesign = z.strictObject({
  featureId: Id,
  documentId: Id.nullable(),
  /** The agent job that works on it; null with a `reason`. */
  jobId: Id.nullable(),
  reason: z.string().max(40).nullable(),
})
export type WrittenFeatureDesign = z.infer<typeof WrittenFeatureDesign>

/** In the order of the request, a feature named twice once. */
export const WrittenFeatureDesigns = z.strictObject({ items: z.array(WrittenFeatureDesign).max(FEATURE_DESIGN_LIMITS.chosen) })
export type WrittenFeatureDesigns = z.infer<typeof WrittenFeatureDesigns>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/feature-designs'

export const SPECS_FEATURE_DESIGN_ROUTES = {
  'specs.featureDesigns.list': defineRoute({
    id: 'specs.featureDesigns.list',
    method: 'GET',
    path: PATH,
    params: ProjectParams,
    query: FeatureDesignsQuery,
    auth: 'session',
    scope: 'org',
    response: FeatureDesignList,
  }),
  'specs.featureDesigns.write': defineRoute({
    id: 'specs.featureDesigns.write',
    method: 'POST',
    path: PATH,
    params: ProjectParams,
    auth: 'session',
    scope: 'org',
    body: WriteFeatureDesignsBody,
    response: WrittenFeatureDesigns,
    status: 202,
    idempotency: { refuse: 'a feature has one design and the agent works on it once, so a repeated request answers what the first one did' },
  }),
} as const
