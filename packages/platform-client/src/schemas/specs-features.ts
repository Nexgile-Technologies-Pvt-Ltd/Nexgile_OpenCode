/**
 * Living feature documents (DOC-1, decision SD-1): a feature document (`kind: 'feature'`, made through the project
 * documents routes) says what one feature does today; specs are the changes. A spec names the features it changes:
 *
 * GET  /api/v1/orgs/:orgId/specs/:specId/features             specs.features.ofSpec      specs.document.read
 * PUT  /api/v1/orgs/:orgId/specs/:specId/features             specs.features.setForSpec  specs.document.edit (Editors and above)
 * GET  /api/v1/orgs/:orgId/documents/:documentId/changes      specs.features.changes     specs.document.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/features/tree  specs.features.tree  specs.document.read
 * GET  /api/v1/orgs/:orgId/documents/:documentId/connected    specs.features.connected   specs.document.read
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
 *
 * DOC-6: what is connected to a feature, in groups: the specs that change it (open ones first), their design
 * documents, the system design documents it links to or that link to it, its specs' work items with their status, its
 * own code links with their status, the test cases that check its specs' criteria (TST-1), and the feedback themes it
 * mentions or that are linked to its specs or their work items, and (FB-2) the themes whose feature it is. Only what the person may read is in it: the test
 * cases need `tests.read` and the Tests module on (`testCases: null` otherwise), the themes `feedback.read`
 * (`themes: null`); a person with only a share of the feature gets 404, as for its links. Each group holds at most
 * {@link FEATURE_CONNECTED_MAX} rows; `counts` has the whole numbers. 409 `conflict` (`not_feature`) for a document
 * that is not a feature.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { SpecTypeSchema, SpecWorkflow } from './specs.ts'
import { DOCUMENT_LINK_STATUSES, DESIGN_DOC_LIMITS, LinkRepository } from './specs-design-docs.ts'
import { DESIGN_EXPORT_PATH_CHARS } from './specs-project-docs.ts'
import { THEME_STATUSES } from './specs-feedback.ts'
import { RoomLeft } from './specs-room.ts'
import { TEST_CASE_STATUSES } from './specs-tests.ts'
import { WORK_ITEM_STATUSES } from './specs-work-items.ts'

/** The features of one spec, and a project's live feature documents (`@nexgile/spec-model/features`; a test keeps them equal). */
export const SPEC_FEATURE_LIMITS = { perSpec: 20, perProject: 1_000 } as const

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
  /** The features the page had read: when somebody else changed them meanwhile, nothing changes and the answer is 409 `conflict` with `details: { reason: 'settings_changed', current }`. */
  expected: z.array(Id).max(SPEC_FEATURE_LIMITS.perSpec * 2).optional(),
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
  /** DPH-1: how many of its requirements wait on the feature as suggestions, word for word; absent when none does. */
  requirementsWaiting: z.number().int().min(1).optional(),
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
  /** Changes of its text that somebody or an agent suggested and that nobody accepted or rejected yet. */
  suggestions: z.number().int().min(0).default(0),
  /** The live specs linked to it: open ones first, then by title; at most {@link FEATURE_TREE_SPECS_MAX}. */
  specs: z.array(FeatureTreeSpec).max(FEATURE_TREE_SPECS_MAX),
  specCount: z.number().int().min(0),
  /** IMP-11: its end is approved, for this day; absent for the others. */
  retireOn: z.iso.date().optional(),
})

/** IMP-11: a feature the product no longer has. Its page can still be read. */
export const RetiredFeature = z.strictObject({
  id: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  retiredAt: Timestamp,
  /** The title of the feature that took its place. */
  replacedBy: z.string().max(200).nullable(),
})
export type RetiredFeature = z.infer<typeof RetiredFeature>

export const FeatureTree = z.strictObject({
  /** Every live feature of the project, depth first, siblings by position. */
  items: z.array(FeatureTreeNode).max(SPEC_FEATURE_LIMITS.perProject * 2),
  /** The retired ones, the newest first; absent when there is none. */
  retired: z.array(RetiredFeature).max(1_000).optional(),
  /** BIG-1: once little room is left for more features; absent before, and for somebody with a part of the project. */
  room: RoomLeft.optional(),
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

/** DOC-6: most rows of each group of a feature's Connected tab (`counts` says how many there are). */
export const FEATURE_CONNECTED_MAX = { specs: 100, designs: 100, systemDesigns: 100, workItems: 500, codeLinks: 200, testCases: 200, themes: 100 } as const

/** How a system design document is connected to the feature: the feature links to it, it links to the feature, or both. */
export const CONNECTED_DIRECTIONS = ['to', 'from', 'both'] as const
/** How a feedback theme is connected: the feature's text mentions it, or it is linked to one of its specs or their work items. */
/** How a theme is connected to a feature: FB-2's theme set to it, a mention in its text, a link to one of its specs or work items. */
export const CONNECTED_THEME_VIA = ['feature', 'mention', 'spec', 'work_item'] as const

export const FeatureConnected = z.strictObject({
  feature: z.strictObject({ id: Id, name: z.string().max(64), title: z.string().max(200) }),
  /** The live specs that change it: open ones first, then by title. */
  specs: z
    .array(
      z.strictObject({
        id: Id,
        slug: z.string().max(64),
        title: z.string().max(200),
        type: SpecTypeSchema,
        state: FeatureChangeStateSchema,
        finishedAt: Timestamp.nullable(),
        workItems: z.strictObject({ total: z.number().int().min(0), done: z.number().int().min(0), canceled: z.number().int().min(0) }),
      }),
    )
    .max(FEATURE_CONNECTED_MAX.specs),
  /** Those specs' design documents, in the order of the specs. */
  designs: z.array(z.strictObject({ documentId: Id, specId: Id, specSlug: z.string().max(64), specTitle: z.string().max(200), title: z.string().max(200) })).max(FEATURE_CONNECTED_MAX.designs),
  /** The project's system design documents the feature links to or that link to it, by title. */
  systemDesigns: z.array(z.strictObject({ documentId: Id, name: z.string().max(64), title: z.string().max(200), direction: z.enum(CONNECTED_DIRECTIONS) })).max(FEATURE_CONNECTED_MAX.systemDesigns),
  /** The live work items of its specs, by spec (as `specs`) and number; after them those that were made from the page itself (`specId` null, DPH-7). */
  workItems: z
    .array(
      z.strictObject({
        id: Id,
        key: z.string().max(16),
        title: z.string().max(1200),
        /** The status's category; `statusName` is the project's own name for it (null: the built-in one). */
        status: z.enum(WORK_ITEM_STATUSES),
        statusName: z.string().max(40).nullable(),
        specId: Id.nullable(),
      }),
    )
    .max(FEATURE_CONNECTED_MAX.workItems),
  /** The feature's own links into the code, in the order of its text, with the status of their last check. */
  codeLinks: z
    .array(
      z.strictObject({
        id: Id,
        href: z.string().min(1).max(DESIGN_DOC_LIMITS.hrefChars),
        /** RPO-1: the repository the link names; absent for a link into the feature's own repository. */
        repository: LinkRepository.optional(),
        targetPath: z.string().min(1).max(DESIGN_EXPORT_PATH_CHARS).nullable(),
        lineFrom: z.number().int().min(1).nullable(),
        lineTo: z.number().int().min(1).nullable(),
        status: z.enum(DOCUMENT_LINK_STATUSES),
      }),
    )
    .max(FEATURE_CONNECTED_MAX.codeLinks),
  /** The live test cases linked to its specs' criteria, or to its own rules (their ids, or the first words of one without: DBR-7), by number; null when the person may not read tests here or Tests are off. */
  testCases: z
    .array(z.strictObject({ id: Id, number: z.number().int().min(1), title: z.string().max(1200), status: z.enum(TEST_CASE_STATUSES), criteria: z.array(z.string().max(32)).max(50), rules: z.array(z.string().max(200)).max(50) }))
    .max(FEATURE_CONNECTED_MAX.testCases)
    .nullable(),
  /** The feedback themes it mentions or that are linked to its specs or their work items, by number; null without `feedback.read`. */
  themes: z
    .array(z.strictObject({ id: Id, number: z.number().int().min(1), title: z.string().max(200), status: z.enum(THEME_STATUSES), via: z.array(z.enum(CONNECTED_THEME_VIA)).min(1).max(CONNECTED_THEME_VIA.length) }))
    .max(FEATURE_CONNECTED_MAX.themes)
    .nullable(),
  /** How many there are of each (a group past its most lists the first ones). */
  counts: z.strictObject({
    specs: z.number().int().min(0),
    designs: z.number().int().min(0),
    systemDesigns: z.number().int().min(0),
    workItems: z.number().int().min(0),
    codeLinks: z.number().int().min(0),
    testCases: z.number().int().min(0).nullable(),
    themes: z.number().int().min(0).nullable(),
  }),
})
export type FeatureConnected = z.infer<typeof FeatureConnected>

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
  'specs.features.connected': defineRoute({
    id: 'specs.features.connected',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/connected',
    params: DocumentParams,
    response: FeatureConnected,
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
