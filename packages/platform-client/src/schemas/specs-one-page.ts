/**
 * One page for each feature (DPH-7, docs/specs/features.md#one-page-for-each-feature): what comes next for a feature, from its page to work
 * and to what is built, without a spec beside it.
 *
 * GET /api/v1/orgs/:orgId/documents/:documentId/next   specs.features.next   specs.document.read
 *
 * Switch `specs.full_depth`: while off the answer is 403 `feature_disabled`, and a page is as before.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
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
} as const
