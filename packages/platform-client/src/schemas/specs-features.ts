/**
 * Living feature documents (DOC-1, decision SD-1): a feature document (`kind: 'feature'`, made through the project
 * documents routes) says what one feature does today; specs are the changes. A spec names the features it changes:
 *
 * GET  /api/v1/orgs/:orgId/specs/:specId/features             specs.features.ofSpec      specs.document.read
 * PUT  /api/v1/orgs/:orgId/specs/:specId/features             specs.features.setForSpec  specs.document.edit (Editors and above)
 * GET  /api/v1/orgs/:orgId/documents/:documentId/changes      specs.features.changes     specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/features/tree  specs.features.tree  specs.document.read
 * PATCH /api/v1/orgs/:orgId/documents/:documentId/position     specs.features.move        specs.document.edit (Editors and above)
 *
 * PUT replaces the spec's features with the documents it names (at most {@link SPEC_FEATURE_LIMITS.perSpec}; the same
 * id twice counts once): each one a live feature document of the spec's project, else 404. New spec
 * (`specs.specs.create`) takes the same list as `features`. A feature's changes are the specs linked to it that are
 * not deleted, newest link first, each with its workflow, its work item counts and whether it is finished (every phase
 * approved and every work item Done or Canceled, one Done at least: `@nexgile/spec-model/features` `specFinished`).
 * `changes` on a document that is not a feature answers 409 `conflict` (`details.reason: 'not_feature'`).
 *
 * DOC-1.2: when a spec is finished, the agent suggests the edits that bring each feature it changes up to date (an
 * agent job of kind `feature_update`, once per finish; a person can also start one, `specs.agentJobs.create`). Each
 * change says when the spec was finished and what that finish did to the feature (`update`).
 *
 * DOC-2.1: the features form a tree. A feature sits under another feature of its project (`parentId`, at most
 * {@link FEATURE_TREE_MAX_DEPTH} levels) at an order key among its siblings (`position`, `@nexgile/spec-model/order-key`).
 * The tree answers every live feature in its order (depth first, siblings by position), each with its level, the
 * person's unread comment threads on it, and the live specs linked to it (open ones first). A move names the new
 * parent (null: the top) and the sibling to go before or after (neither: last); it answers 409 `tree_invalid` with
 * `details.reason` `cycle` (under itself or one of its own sub-features), `too_deep` (past
 * {@link FEATURE_TREE_MAX_DEPTH} levels, `details.max`) or `not_sibling` (`before`/`after` is not a feature under that
 * parent). A deleted feature's sub-features move up to its parent.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SpecTypeSchema, SpecWorkflow } from './specs.ts'

/** The features of one spec, and a project's feature documents (`@nexgile/spec-model/features`; a test keeps them equal). */
export const SPEC_FEATURE_LIMITS = { perSpec: 20, perProject: 200 } as const

/** Most specs a feature's changes list (newer links first). */
export const FEATURE_CHANGES_MAX = 1000

/** A feature a spec changes. */
export const SpecFeature = z.strictObject({
  /** The feature document. */
  id: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  linkedAt: Timestamp,
  /** Who linked it; null once that person was deleted. */
  linkedBy: Id.nullable(),
})

export const SpecFeatureList = z.strictObject({
  items: z.array(SpecFeature).max(SPEC_FEATURE_LIMITS.perSpec),
})

export const SetSpecFeaturesBody = z.strictObject({
  /**
   * The feature documents the spec changes, replacing the ones it had; empty removes them all. More than
   * `SPEC_FEATURE_LIMITS.perSpec` different ids is 422 `limit_reached` (`features_per_spec`).
   */
  documentIds: z.array(Id).max(SPEC_FEATURE_LIMITS.perSpec * 2),
})

/** Where a linked spec stands: still open, or finished (`specFinished`). */
export const FEATURE_CHANGE_STATES = ['open', 'finished'] as const
export const FeatureChangeStateSchema = z.enum(FEATURE_CHANGE_STATES)

/**
 * What the spec's latest finish did to the feature (DOC-1.2): `none` (not finished, or linked after it was), `queued`
 * (its update is about to start), `running` (the agent works on it), `updated` (the agent's suggestions are on the
 * feature, `suggestionCount` of them: 0 when the spec changed nothing it describes) or `not_updated` (nothing ran, or
 * the agent's job ended without suggestions: `reason`, such as `feature_disabled` while the agent is turned off, or the
 * job's error code).
 */
export const FEATURE_UPDATE_STATES = ['none', 'queued', 'running', 'updated', 'not_updated'] as const
export const FeatureUpdateStateSchema = z.enum(FEATURE_UPDATE_STATES)

export const FeatureUpdate = z.strictObject({
  state: FeatureUpdateStateSchema,
  /** For `not_updated`: a short code, never text. */
  reason: z.string().max(40).nullable(),
  /** The agent job, for `running`, `updated` and a job that ended without suggestions; null once its row is gone. */
  jobId: Id.nullable(),
  /** For `updated`: the suggestions the job made. */
  suggestionCount: z.number().int().min(0).nullable(),
  /** When the update last changed state; null for `none`. */
  at: Timestamp.nullable(),
})

/** A spec that changes the feature. */
export const FeatureChange = z.strictObject({
  specId: Id,
  slug: z.string().max(64),
  title: z.string().max(200),
  type: SpecTypeSchema,
  workflow: SpecWorkflow,
  /** The spec's work items: how many, and how many are Done or Canceled. */
  workItems: z.strictObject({ total: z.number().int().min(0), done: z.number().int().min(0), canceled: z.number().int().min(0) }),
  state: FeatureChangeStateSchema,
  /** DOC-1.2: when the spec was found finished (null while it is open, and for a spec finished before DOC-1.2). */
  finishedAt: Timestamp.nullable(),
  /** DOC-1.2: what the spec's latest finish did to this feature. */
  update: FeatureUpdate,
  linkedAt: Timestamp,
  linkedBy: Id.nullable(),
})

export const FeatureChangeList = z.strictObject({
  items: z.array(FeatureChange).max(FEATURE_CHANGES_MAX),
})

export type SpecFeature = z.infer<typeof SpecFeature>
export type SpecFeatureList = z.infer<typeof SpecFeatureList>
export type SetSpecFeaturesBody = z.infer<typeof SetSpecFeaturesBody>
export type FeatureChange = z.infer<typeof FeatureChange>
export type FeatureChangeList = z.infer<typeof FeatureChangeList>
export type FeatureChangeState = z.infer<typeof FeatureChangeStateSchema>
export type FeatureUpdate = z.infer<typeof FeatureUpdate>
export type FeatureUpdateState = z.infer<typeof FeatureUpdateStateSchema>

/** DOC-2.1: the deepest a feature sits (a top-level feature is level 1). */
export const FEATURE_TREE_MAX_DEPTH = 5
/** DOC-2.1: most specs the tree lists under one feature (open ones first); `specCount` says how many there are. */
export const FEATURE_TREE_SPECS_MAX = 50

export const FEATURE_TREE_INVALID_REASONS = ['cycle', 'too_deep', 'not_sibling'] as const
export type FeatureTreeInvalidReason = (typeof FEATURE_TREE_INVALID_REASONS)[number]

/** A live spec linked to a feature, as the tree lists it. */
export const FeatureTreeSpec = z.strictObject({
  id: Id,
  slug: z.string().max(64),
  title: z.string().max(200),
  type: SpecTypeSchema,
  state: FeatureChangeStateSchema,
  finishedAt: Timestamp.nullable(),
  updatedAt: Timestamp,
  /** Open comment threads on the spec's documents where someone else wrote since the person last opened them. */
  unreadThreads: z.number().int().min(0),
})

export const FeatureTreeNode = z.strictObject({
  id: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  /** The feature it sits under; null at the top (also for one whose parent is not live). */
  parentId: Id.nullable(),
  /** Its order key among its siblings. */
  position: z.string().max(64),
  /** 1 at the top, at most {@link FEATURE_TREE_MAX_DEPTH}. */
  level: z.number().int().min(1).max(FEATURE_TREE_MAX_DEPTH),
  updatedAt: Timestamp,
  /** Open comment threads on the feature where someone else wrote since the person last opened them. */
  unreadThreads: z.number().int().min(0),
  /** The live specs linked to it: open ones first, then by title; at most {@link FEATURE_TREE_SPECS_MAX}. */
  specs: z.array(FeatureTreeSpec).max(FEATURE_TREE_SPECS_MAX),
  specCount: z.number().int().min(0),
})

export const FeatureTree = z.strictObject({
  /** Every live feature of the project, depth first, siblings by position. */
  items: z.array(FeatureTreeNode).max(SPEC_FEATURE_LIMITS.perProject * 2),
})

/** Where a feature goes: under `parentId` (null: the top), before or after a sibling there (neither: last). */
export const MoveFeatureBody = z
  .strictObject({
    parentId: Id.nullable(),
    before: Id.optional(),
    after: Id.optional(),
  })
  .refine((b) => b.before === undefined || b.after === undefined, { message: 'give at most one of before and after' })

/** A feature's place after a move. */
export const FeaturePlace = z.strictObject({
  id: Id,
  parentId: Id.nullable(),
  position: z.string().max(64),
  level: z.number().int().min(1).max(FEATURE_TREE_MAX_DEPTH),
})

export type FeatureTreeSpec = z.infer<typeof FeatureTreeSpec>
export type FeatureTreeNode = z.infer<typeof FeatureTreeNode>
export type FeatureTree = z.infer<typeof FeatureTree>
export type MoveFeatureBody = z.infer<typeof MoveFeatureBody>
export type FeaturePlace = z.infer<typeof FeaturePlace>

const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })

export const SPECS_FEATURE_ROUTES = {
  'specs.features.ofSpec': defineRoute({
    id: 'specs.features.ofSpec',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/features',
    params: SpecParams,
    response: SpecFeatureList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.features.setForSpec': defineRoute({
    id: 'specs.features.setForSpec',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/specs/:specId/features',
    params: SpecParams,
    body: SetSpecFeaturesBody,
    response: SpecFeatureList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.features.changes': defineRoute({
    id: 'specs.features.changes',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/changes',
    params: DocumentParams,
    response: FeatureChangeList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.features.tree': defineRoute({
    id: 'specs.features.tree',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/features/tree',
    params: ProjectParams,
    response: FeatureTree,
    auth: 'session',
    scope: 'org',
  }),
  'specs.features.move': defineRoute({
    id: 'specs.features.move',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/documents/:documentId/position',
    params: DocumentParams,
    body: MoveFeatureBody,
    response: FeaturePlace,
    auth: 'session',
    scope: 'org',
  }),
} as const
