/**
 * RPL-8: two or three products become one (`docs/specs/merge-products.md`; service:
 * `apps/platform-api/src/specs/product-merges`). A merge belongs to the project of the product that stays or is built new.
 * Each old side is a parity plan of its own against that project (RPL-1). A row holds the features of the sides that do the
 * same, and people choose for it: from which side it is taken, or that it is built new or dropped.
 *
 * Below `/orgs/:orgId/spec-projects/:projectId/product-merges`:
 *
 * GET    /                    specs.productMerges.list     specs.document.read
 * POST   /                    specs.productMerges.create   specs.document.edit (201), and reading every side
 * GET    /:mergeId            specs.productMerges.get      specs.document.read
 * PATCH  /:mergeId            specs.productMerges.update   specs.document.edit
 * DELETE /:mergeId            specs.productMerges.delete   specs.project.manage (204)
 * GET    /:mergeId/rows       specs.productMerges.rows     specs.document.read
 * PATCH  /:mergeId/rows/:rowId  specs.productMerges.updateRow  specs.document.edit, and reading the sides of the row
 * POST   /:mergeId/choices    specs.productMerges.choose   the same
 * POST   /:mergeId/join       specs.productMerges.join     the same
 * POST   /:mergeId/split      specs.productMerges.split    the same
 * POST   /:mergeId/proposals  specs.productMerges.answer   the same
 * GET    /:mergeId/tree       specs.productMerges.tree     specs.document.read
 * POST   /:mergeId/tree       specs.productMerges.make     specs.document.edit, and reading every side
 *
 * Someone who may not read a side's documents sees the names of its features and what people typed and chose, as in a parity
 * plan, and none of its words: no rule, no clause of its contracts, and no description of a difference.
 *
 * Refusals are 409 `conflict` with `details.reason`, one of `PRODUCT_MERGE_REFUSALS`; a row that somebody else changed
 * since is 409 `version_conflict`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, PageQuery, Timestamp } from './common.ts'
import { PARITY_STATES } from './specs-parity.ts'

export const PRODUCT_MERGE_LIMITS = {
  /** Merges of one project (422 `limit_reached`, `product_merges_per_project`). Each takes a parity plan for every side. */
  perProject: 5,
  sides: 3,
  /** Rows chosen, or answered, in one request. */
  rowsPerChange: 100,
  /** Rows that become one in one request, and the features of a row. */
  rowsPerJoin: 20,
  nameChars: 100,
  featureNameChars: 200,
  reasonChars: 1_000,
  /** The difference of a row: at most three sentences. */
  differenceChars: 1_000,
  differenceSentences: 3,
  /** The rules a difference was read from. */
  differenceRules: 20,
  costChars: 100,
  customers: 1_000_000_000,
  sinceFrom: 1950,
  sinceTo: 2200,
  /** The clauses of contracts listed for one feature. */
  promisesListed: 20,
  /** The rows without a choice that the target tree lists by name. */
  openListed: 200,
  /** The variants named in the target's texts that it does not have: as many as a project can have. */
  variantsListed: 50,
} as const

export const MERGE_SIDES = ['a', 'b', 'c'] as const
export type MergeSide = (typeof MERGE_SIDES)[number]
export const MERGE_CHOICES = ['side', 'new', 'drop'] as const
export type MergeChoice = (typeof MERGE_CHOICES)[number]
export const MERGE_RISKS = ['low', 'medium', 'high'] as const
export type MergeRisk = (typeof MERGE_RISKS)[number]
/** What the rows can be narrowed to: by their choice, by the sides that have them, and by what waits for a person. */
export const MERGE_SHOWS = ['open', 'a', 'b', 'c', 'new', 'drop', 'common', 'alone', 'promised', 'proposed'] as const
export type MergeShow = (typeof MERGE_SHOWS)[number]

/** `details.reason` of the 409s of these routes. */
export const PRODUCT_MERGE_REFUSALS = [
  /** A side is chosen that has no feature in the row (`details.rows`). */
  'merge_side_missing',
  /** The row's feature is in the target already: its choice and its features stay (`details.rows`). */
  'merge_row_made',
  /** Rows have no choice (`details.open`): the target's features are made without them only when the person says so. */
  'merge_open_rows',
  /** Every choice was carried out. */
  'merge_nothing_to_make',
  /** The agent's proposal was answered, or the row changed since. */
  'merge_proposal_gone',
  /** Two sides have features in common. (A side in the target's own project: `parity_sides_overlap`.) */
  'merge_sides_overlap',
] as const
export type ProductMergeRefusal = (typeof PRODUCT_MERGE_REFUSALS)[number]

/** What the activity and the audit log say about a change (`specs.product_merge.changed`). */
export const PRODUCT_MERGE_CHANGES = ['started', 'renamed', 'deleted', 'chosen', 'opened', 'row_changed', 'joined', 'split', 'proposed', 'proposal_accepted', 'proposal_refused', 'made'] as const
export type ProductMergeChange = (typeof PRODUCT_MERGE_CHANGES)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
// eslint-disable-next-line no-control-regex
const TEXT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
// a rule and not a pattern: the agent's tool lists its input as JSON Schema, whose patterns know no `\p`
const words = (max: number, controls: (v: string) => boolean) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !controls(v), { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const line = (max: number) => words(max, (v) => !NO_CONTROLS.test(v))
const text = (max: number) => words(max, (v) => TEXT_CONTROLS.test(v))
const Side = z.enum(MERGE_SIDES)
const Name = line(PRODUCT_MERGE_LIMITS.nameChars)
const FeatureName = line(PRODUCT_MERGE_LIMITS.featureNameChars)
const Reason = text(PRODUCT_MERGE_LIMITS.reasonChars)
export const MergeDifferenceText = text(PRODUCT_MERGE_LIMITS.differenceChars)
const Version = z.number().int().min(1)
const Count = z.number().int().min(0)
const Title = z.string().max(300)
const Person = z.strictObject({ id: Id, name: z.string().nullable() })

// ---- a merge ----

export const ProductMergeSide = z.strictObject({
  side: Side,
  /** The product: its project's name, and the folder of its feature tree when only that is merged. */
  name: z.string(),
  folder: Title.nullable(),
  /** Null: the project was purged. `key` is null for somebody without a role on it. */
  project: z.strictObject({ id: Id, key: z.string().nullable() }).nullable(),
  state: z.enum(['live', 'project_gone', 'folder_gone']),
  mayRead: z.boolean(),
  /** Its parity list against the target. */
  planId: Id,
  /** Its features by what was chosen for them: `total` is always the sum of the others. `other`: another side's is taken. */
  features: z.strictObject({ total: Count, taken: Count, other: Count, new: Count, drop: Count, open: Count }),
  /**
   * Its features by how they stand in its parity list; `waiting` are open ones whose drop somebody still has to agree to,
   * `notDropped` open ones whose drop nobody agreed to, or that were opened again there.
   */
  parity: z.strictObject({ kept: Count, changed: Count, dropped: Count, open: Count, waiting: Count, notDropped: Count }),
})
export type ProductMergeSide = z.infer<typeof ProductMergeSide>

export const ProductMergeCounts = z.strictObject({
  rows: Count,
  /** Rows with features of more than one side. */
  common: Count,
  open: Count,
  a: Count,
  b: Count,
  c: Count,
  new: Count,
  drop: Count,
  /** Rows whose choice was carried out in the target. */
  made: Count,
  /** Rows with a proposal of the agent that waits. */
  proposed: Count,
})
export type ProductMergeCounts = z.infer<typeof ProductMergeCounts>

export const ProductMerge = z.strictObject({
  id: Id,
  version: Version,
  name: z.string(),
  target: z.strictObject({ name: z.string(), key: z.string(), folder: Title.nullable() }),
  sides: z.array(ProductMergeSide).min(1).max(PRODUCT_MERGE_LIMITS.sides),
  counts: ProductMergeCounts,
  /** They edit the target's documents and read every side: they can make the target's features. */
  mayMake: z.boolean(),
  mayEdit: z.boolean(),
  mayDelete: z.boolean(),
  createdBy: Person.nullable(),
  createdAt: Timestamp,
})
export type ProductMerge = z.infer<typeof ProductMerge>

export const ProductMergeList = z.strictObject({
  /** False while the switch `specs.product_merge` is off: everything can be read, and nothing changes. */
  enabled: z.boolean(),
  mayCreate: z.boolean(),
  items: z.array(z.strictObject({ id: Id, name: z.string(), sides: z.array(z.string()).max(PRODUCT_MERGE_LIMITS.sides), rows: Count, open: Count })).max(PRODUCT_MERGE_LIMITS.perProject),
})
export type ProductMergeList = z.infer<typeof ProductMergeList>

const SideInput = z.strictObject({
  projectId: Id,
  /** A feature document of that project: it and everything below it. Absent or null: the whole tree. */
  folderId: Id.nullable().optional(),
})
export const CreateProductMergeBody = z.strictObject({
  name: Name,
  sides: z.array(SideInput).min(2).max(PRODUCT_MERGE_LIMITS.sides),
  /** Where the target's features go: below this feature of the project. Absent or null: at the top. */
  targetFolderId: Id.nullable().optional(),
})
export type CreateProductMergeBody = z.infer<typeof CreateProductMergeBody>
export const UpdateProductMergeBody = z.strictObject({ version: Version, name: Name })
export type UpdateProductMergeBody = z.infer<typeof UpdateProductMergeBody>

// ---- its rows ----

const Customers = z.number().int().min(0).max(PRODUCT_MERGE_LIMITS.customers)
const Since = z.number().int().min(PRODUCT_MERGE_LIMITS.sinceFrom).max(PRODUCT_MERGE_LIMITS.sinceTo)
const Cost = line(PRODUCT_MERGE_LIMITS.costChars)

/** A clause of a contract that asks for the feature, or for one above it. */
export const MergePromise = z.strictObject({ listId: Id, list: z.string(), demandId: Id, number: z.string().nullable(), text: z.string() })
export type MergePromise = z.infer<typeof MergePromise>

export const MergeFeature = z.strictObject({
  id: Id,
  side: Side,
  title: Title,
  /** The features above it in its product, from the top. */
  above: z.array(Title),
  gone: z.boolean(),
  /** Null: for somebody who does not read this side, and for a deleted feature. */
  document: z.strictObject({ id: Id, name: z.string() }).nullable(),
  rules: Count.nullable(),
  /** Typed by people: how many customers use it, since which year it is there, the risk and the cost of taking it. */
  customers: Customers.nullable(),
  since: Since.nullable(),
  risk: z.enum(MERGE_RISKS).nullable(),
  cost: z.string().nullable(),
  promises: z.array(MergePromise).max(PRODUCT_MERGE_LIMITS.promisesListed),
  /** Clauses of contracts that are only for named people, or past the listed ones: that they ask for it is no secret. */
  morePromises: Count,
  /** How it stands in its side's parity list. */
  parity: z.strictObject({ state: z.enum(PARITY_STATES), waiting: z.boolean() }),
})
export type MergeFeature = z.infer<typeof MergeFeature>

/** A rule that a difference was read from, with the first place in the code that it rests on. */
export const MergeRule = z.strictObject({ side: Side, ruleId: Id, featureId: Id, ref: z.string().nullable(), text: z.string(), code: z.string().nullable() })
export type MergeRule = z.infer<typeof MergeRule>

export const ProductMergeRow = z.strictObject({
  id: Id,
  version: Version,
  /** How its feature is called in the target: `newName`, else as on the side it is taken from, else as on the first side. */
  name: Title,
  newName: Title.nullable(),
  features: z.array(MergeFeature),
  /** Whether the person reads the documents of every side in the row. */
  mayRead: z.boolean(),
  choice: z.strictObject({ kind: z.enum(MERGE_CHOICES), side: Side.nullable(), reason: z.string(), owner: Person.nullable(), by: Person.nullable(), at: Timestamp }).nullable(),
  /** The customers of the features that are not taken, as they were typed; `unknown`: features without a number. Null: no choice. */
  touched: z.strictObject({ customers: Count, unknown: Count }).nullable(),
  difference: z
    .strictObject({ text: z.string(), from: z.enum(['agent', 'person']), by: Person.nullable(), at: Timestamp, rules: z.array(MergeRule), outOfDate: z.boolean() })
    .nullable(),
  /** What the agent proposes: the difference, or that another row is the same feature. */
  proposal: z.strictObject({ difference: z.string().nullable(), rules: z.array(MergeRule), same: z.strictObject({ row: Id, version: Version, name: Title, sides: z.array(Side) }).nullable() }).nullable(),
  /** Its feature in the target; `document` is null once that was deleted. `at` alone: a dropped row that the sides' lists know. */
  made: z.strictObject({ at: Timestamp, document: z.strictObject({ id: Id, name: z.string(), title: Title }).nullable() }).nullable(),
})
export type ProductMergeRow = z.infer<typeof ProductMergeRow>

export const ProductMergeRowsQuery = PageQuery.extend({ show: z.enum(MERGE_SHOWS).optional(), q: z.string().trim().max(200).optional() })
export type ProductMergeRowsQuery = z.infer<typeof ProductMergeRowsQuery>
export const ProductMergeRowList = z.strictObject({ items: z.array(ProductMergeRow), nextCursor: z.string().nullable(), total: Count })
export type ProductMergeRowList = z.infer<typeof ProductMergeRowList>

/** What every change answers: the merge, the rows that changed, and those that became part of another one. */
export const ProductMergeChanged = z.strictObject({ merge: ProductMerge, rows: z.array(ProductMergeRow), gone: z.array(Id) })
export type ProductMergeChanged = z.infer<typeof ProductMergeChanged>

const RowRef = z.strictObject({ id: Id, version: Version })
const once = { message: 'names one twice' }
const rowRefs = (min: number, max: number) =>
  z
    .array(RowRef)
    .min(min)
    .max(max)
    .refine((rows) => new Set(rows.map((r) => r.id.toLowerCase())).size === rows.length, once)

/** `open` takes the choice back. */
export const ChooseMergeRowsBody = z
  .strictObject({
    rows: rowRefs(1, PRODUCT_MERGE_LIMITS.rowsPerChange),
    choice: z.enum([...MERGE_CHOICES, 'open']),
    side: Side.optional(),
    reason: Reason.optional(),
    /** Who looks after it: somebody with a role on the target. Absent: who chooses. */
    ownerId: Id.optional(),
  })
  .refine((b) => (b.choice === 'side') === (b.side !== undefined), { message: 'goes with the choice of a side', path: ['side'] })
  .refine((b) => (b.choice === 'open') === (b.reason === undefined), { message: 'is needed for a choice', path: ['reason'] })
export type ChooseMergeRowsBody = z.infer<typeof ChooseMergeRowsBody>

export const UpdateMergeRowBody = z
  .strictObject({
    version: Version,
    newName: FeatureName.nullable().optional(),
    /** A person's own words; null takes the difference away. */
    difference: MergeDifferenceText.nullable().optional(),
    features: z
      .array(z.strictObject({ id: Id, customers: Customers.nullable().optional(), since: Since.nullable().optional(), risk: z.enum(MERGE_RISKS).nullable().optional(), cost: Cost.nullable().optional() }))
      .min(1)
      .max(PRODUCT_MERGE_LIMITS.rowsPerJoin * PRODUCT_MERGE_LIMITS.sides)
      .refine((list) => new Set(list.map((f) => f.id.toLowerCase())).size === list.length, once)
      .optional(),
  })
  .refine((b) => b.newName !== undefined || b.difference !== undefined || b.features !== undefined, { message: 'names nothing to change' })
export type UpdateMergeRowBody = z.infer<typeof UpdateMergeRowBody>

/** The rows become the first of them. */
export const JoinMergeRowsBody = z.strictObject({ rows: rowRefs(2, PRODUCT_MERGE_LIMITS.rowsPerJoin) })
export type JoinMergeRowsBody = z.infer<typeof JoinMergeRowsBody>
/** These features leave the row and make one of their own. */
export const SplitMergeRowBody = z.strictObject({ row: RowRef, features: z.array(Id).min(1).max(PRODUCT_MERGE_LIMITS.rowsPerJoin * PRODUCT_MERGE_LIMITS.sides) })
export type SplitMergeRowBody = z.infer<typeof SplitMergeRowBody>
/** `accept` keeps a proposed difference, or joins the two rows; `refuse` only takes the proposal away. */
export const AnswerMergeProposalsBody = z.strictObject({ rows: rowRefs(1, PRODUCT_MERGE_LIMITS.rowsPerChange), answer: z.enum(['accept', 'refuse']) })
export type AnswerMergeProposalsBody = z.infer<typeof AnswerMergeProposalsBody>

// ---- the target ----

export const MergeTreeNode = z.strictObject({
  row: Id,
  name: Title,
  /** 1 at the top of the target's folder. */
  level: z.number().int().min(1),
  /** The side it is taken from; null: built new. */
  side: Side.nullable(),
  /** Its feature in the target, when it is there: made by this merge, or paired with one of the row's features before. */
  document: z.strictObject({ id: Id, name: z.string(), title: Title }).nullable(),
})
export type MergeTreeNode = z.infer<typeof MergeTreeNode>
export const ProductMergeTree = z.strictObject({
  /** The features of the target as the choices make them, each below its parent. */
  nodes: z.array(MergeTreeNode),
  /** The rows without a choice, which are not in the tree. */
  open: z.strictObject({ total: Count, rows: z.array(z.strictObject({ row: Id, name: Title })).max(PRODUCT_MERGE_LIMITS.openListed) }),
  /** Rows whose choice is not carried out yet: features to make, and drops to ask for in the sides' lists. */
  waiting: z.strictObject({ features: Count, drops: Count }),
  /** The codes of variants that its features name and the target does not have: they came along with the old texts. */
  variants: z.array(z.string()).max(PRODUCT_MERGE_LIMITS.variantsListed),
})
export type ProductMergeTree = z.infer<typeof ProductMergeTree>
/** `version`: of the merge, so that nobody makes a tree they did not see. `leaveOpen`: although rows have no choice. */
export const MakeMergeTreeBody = z.strictObject({ version: Version, leaveOpen: z.boolean().default(false) })
export type MakeMergeTreeBody = z.infer<typeof MakeMergeTreeBody>
/** `made`: features that are new in the target. `dropped`: old features whose drop was asked for. */
export const MergeTreeMade = z.strictObject({ merge: ProductMerge, tree: ProductMergeTree, made: Count, dropped: Count })
export type MergeTreeMade = z.infer<typeof MergeTreeMade>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const MergeParams = ProjectParams.extend({ mergeId: Id })
const RowParams = MergeParams.extend({ rowId: Id })
const MERGES = '/api/v1/orgs/:orgId/spec-projects/:projectId/product-merges'
const MERGE = `${MERGES}/:mergeId` as const
const session = { auth: 'session', scope: 'org' } as const
const changes = { ...session, method: 'POST', params: MergeParams, response: ProductMergeChanged } as const

export const SPECS_PRODUCT_MERGE_ROUTES = {
  'specs.productMerges.list': defineRoute({ id: 'specs.productMerges.list', method: 'GET', path: MERGES, params: ProjectParams, response: ProductMergeList, ...session }),
  'specs.productMerges.create': defineRoute({ id: 'specs.productMerges.create', method: 'POST', path: MERGES, params: ProjectParams, body: CreateProductMergeBody, response: ProductMerge, status: 201, idempotency: 'supported', ...session }),
  'specs.productMerges.get': defineRoute({ id: 'specs.productMerges.get', method: 'GET', path: MERGE, params: MergeParams, response: ProductMerge, ...session }),
  'specs.productMerges.update': defineRoute({ id: 'specs.productMerges.update', method: 'PATCH', path: MERGE, params: MergeParams, body: UpdateProductMergeBody, response: ProductMerge, ...session }),
  'specs.productMerges.delete': defineRoute({ id: 'specs.productMerges.delete', method: 'DELETE', path: MERGE, params: MergeParams, response: z.undefined(), status: 204, ...session }),
  'specs.productMerges.rows': defineRoute({ id: 'specs.productMerges.rows', method: 'GET', path: `${MERGE}/rows`, params: MergeParams, query: ProductMergeRowsQuery, response: ProductMergeRowList, ...session }),
  'specs.productMerges.updateRow': defineRoute({ id: 'specs.productMerges.updateRow', method: 'PATCH', path: `${MERGE}/rows/:rowId`, params: RowParams, body: UpdateMergeRowBody, response: ProductMergeChanged, ...session }),
  'specs.productMerges.choose': defineRoute({ id: 'specs.productMerges.choose', path: `${MERGE}/choices`, body: ChooseMergeRowsBody, ...changes }),
  'specs.productMerges.join': defineRoute({ id: 'specs.productMerges.join', path: `${MERGE}/join`, body: JoinMergeRowsBody, ...changes }),
  'specs.productMerges.split': defineRoute({ id: 'specs.productMerges.split', path: `${MERGE}/split`, body: SplitMergeRowBody, ...changes }),
  'specs.productMerges.answer': defineRoute({ id: 'specs.productMerges.answer', path: `${MERGE}/proposals`, body: AnswerMergeProposalsBody, ...changes }),
  'specs.productMerges.tree': defineRoute({ id: 'specs.productMerges.tree', method: 'GET', path: `${MERGE}/tree`, params: MergeParams, response: ProductMergeTree, ...session }),
  'specs.productMerges.make': defineRoute({ id: 'specs.productMerges.make', method: 'POST', path: `${MERGE}/tree`, params: MergeParams, body: MakeMergeTreeBody, response: MergeTreeMade, ...session }),
} as const
