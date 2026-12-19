/**
 * Living feature documents (DOC-1, decision SD-1): a feature document (`kind: 'feature'`, made through the project
 * documents routes) says what one feature does today; specs are the changes. A spec names the features it changes:
 *
 * GET  /api/v1/orgs/:orgId/specs/:specId/features             specs.features.ofSpec      specs.document.read
 * PUT  /api/v1/orgs/:orgId/specs/:specId/features             specs.features.setForSpec  specs.document.edit (Editors and above)
 * GET  /api/v1/orgs/:orgId/documents/:documentId/changes      specs.features.changes     specs.document.read
 *
 * PUT replaces the spec's features with the documents it names (at most {@link SPEC_FEATURE_LIMITS.perSpec}; the same
 * id twice counts once): each one a live feature document of the spec's project, else 404. New spec
 * (`specs.specs.create`) takes the same list as `features`. A feature's changes are the specs linked to it that are
 * not deleted, newest link first, each with its workflow, its work item counts and whether it is finished (every phase
 * approved and every work item Done or Canceled, one Done at least: `@nexgile/spec-model/features` `specFinished`).
 * `changes` on a document that is not a feature answers 409 `conflict` (`details.reason: 'not_feature'`).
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

const SpecParams = z.strictObject({ orgId: Id, specId: Id })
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
} as const
