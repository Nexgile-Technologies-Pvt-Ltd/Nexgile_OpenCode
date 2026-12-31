/**
 * MAP-4: how each feature works inside (docs/specs/features.md#how-a-feature-works-inside; service: `apps/platform-api/src/specs/feature-designs`):
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/feature-designs   specs.featureDesigns.list    specs.document.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/feature-designs   specs.featureDesigns.write   specs.document.edit (202)
 * GET    …/feature-designs/places/:name                                 specs.featureDesigns.place   specs.document.read
 * POST   …/feature-designs/places                                       specs.featureDesigns.begin   specs.spec.create (201)
 *
 * A feature has one design document at most: a system design document of the scope `feature`. A finished spec brings it up to date by
 * itself, as it does the feature's own document: the agent's changes come as suggestions. The list says of each feature whether its design
 * is as new as the last finished spec that changes the feature.
 *
 * `write` asks the agent for the design of the chosen features. One without a design gets a new document, and the agent proposes its text
 * from the designs of the finished specs and from the code. One that is behind is brought up to date with the specs it is behind. What the
 * agent works on already is not started twice.
 *
 * DGN-5, behind `specs.full_depth`: a feature without a design has the **place** of one. It is in no table: `place` says of which feature the
 * place at an address is, and `begin` makes the page with the first words that somebody writes there.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { FeatureUpdate } from './specs-features.ts'
import { ProjectDocumentSummary } from './specs-project-docs.ts'

export const FEATURE_DESIGN_LIMITS = {
  /** Features in one request. */
  chosen: 20,
  /** Specs that the list names for each design that is behind (`behindCount` says how many there are). */
  behind: 20,
  /** Characters of the first words of a design (DGN-5): what somebody types before the page is there. */
  firstWords: 20_000,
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

/** DGN-5: the place of a design that nobody has written yet. */
const EmptyPlace = z.strictObject({
  /** The name that the document will have, so also its address. */
  name: z.string().max(64),
  /** The page of the feature has a text that somebody wrote, so there is something to draft the design from. */
  hasText: z.boolean(),
})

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
  /** Nothing of the feature is built, and its page says something else since the design was written: when it was last changed. Absent from an older server. */
  pageChangedAt: Timestamp.nullable().optional(),
  /** Suggestions of the agent that wait on the design. */
  suggestions: z.number().int().min(0),
  /** The finished specs of the feature that have a design: what a first text is written from. */
  finishedSpecs: z.number().int().min(0),
  /** QAL-2: a value that a rule of the feature has no more, "14 days", and this design still says; null when there is none. Absent from an older server. */
  oldValue: z.strictObject({ rule: z.string().max(200), was: z.string().max(200), now: z.string().max(200).nullable() }).nullable().optional(),
  /** DGN-5: with the state `none`, where it will stand. Absent: the switch `specs.full_depth` is off, or the feature only holds others together. */
  place: EmptyPlace.optional(),
})
export type FeatureDesign = z.infer<typeof FeatureDesign>

/** DGN-5: a feature in the tree of the designs, in the order of the features: its design, the place of one, or its name alone where it only holds others together. */
export const FeatureOfDesigns = z.strictObject({
  featureId: Id,
  /** The feature's. */
  title: z.string().max(200),
  /** How deep it stands in the tree of the features, from 1. */
  level: z.number().int().min(1),
  /** The name of the design, or the one that it will have. Null: the feature only holds others together, and has none. */
  name: z.string().max(64).nullable(),
  /** Nobody has written it yet. */
  isPlace: z.boolean(),
  /** Of a place: the page of the feature has a text that somebody wrote. */
  hasText: z.boolean().optional(),
})
export type FeatureOfDesigns = z.infer<typeof FeatureOfDesigns>

export const DesignPlace = EmptyPlace.extend({
  featureId: Id,
  featureName: z.string().max(64),
  featureTitle: z.string().max(200),
  /** What belongs there: the sentence and the sections that the page will start with, in the language of the project or as its own template has them. */
  intro: z.string(),
  sections: z.array(z.strictObject({ heading: z.string(), hint: z.string() })),
})
export type DesignPlace = z.infer<typeof DesignPlace>

export const BeginFeatureDesignBody = z.strictObject({
  featureId: Id,
  text: z.string().max(FEATURE_DESIGN_LIMITS.firstWords).refine((text) => text.trim() !== '', { message: 'must hold a word' }),
})
export type BeginFeatureDesignBody = z.infer<typeof BeginFeatureDesignBody>

/** `isNew` false: somebody else began it a moment before, and the words are not in it. */
export const BegunFeatureDesign = z.strictObject({ document: ProjectDocumentSummary, isNew: z.boolean() })
export type BegunFeatureDesign = z.infer<typeof BegunFeatureDesign>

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
  'specs.featureDesigns.place': defineRoute({
    id: 'specs.featureDesigns.place',
    method: 'GET',
    path: `${PATH}/places/:name`,
    params: ProjectParams.extend({ name: z.string().min(1).max(64) }),
    auth: 'session',
    scope: 'org',
    response: DesignPlace,
  }),
  'specs.featureDesigns.begin': defineRoute({
    id: 'specs.featureDesigns.begin',
    method: 'POST',
    path: `${PATH}/places`,
    params: ProjectParams,
    auth: 'session',
    scope: 'org',
    body: BeginFeatureDesignBody,
    response: BegunFeatureDesign,
    status: 201,
    idempotency: { refuse: 'a feature has one design, so a repeated request answers with the one that the first made' },
  }),
} as const
