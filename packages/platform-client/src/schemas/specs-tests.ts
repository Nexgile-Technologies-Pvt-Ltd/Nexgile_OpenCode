/**
 * Tests (TST-1): a project's test cases, written by the team and kept linked to acceptance criteria and work items.
 * TST-3 adds test runs and their results, TST-5 bugs.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases           specs.testCases.list      tests.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases           specs.testCases.create    tests.write
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/bulk      specs.testCases.bulk      tests.write (tests.manage to delete)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-criteria        specs.testCases.criteria  tests.read (a spec's criteria, their text and Active cases)
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId                            specs.testCases.get       tests.read
 * PATCH  /api/v1/orgs/:orgId/test-cases/:caseId                            specs.testCases.update    tests.write
 * DELETE /api/v1/orgs/:orgId/test-cases/:caseId                            specs.testCases.delete    tests.manage
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/history                    specs.testCases.history   tests.read
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/comments                   specs.testCases.comments  tests.read
 * POST   /api/v1/orgs/:orgId/test-cases/:caseId/comments                   specs.testCases.comment   tests.comment
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/attachments                specs.testCases.attachments  tests.read
 *
 * A case's files are SPC-17's attachments with target `test_case` (specs-attachments.ts): `specs.attachments.create`
 * with `tests.write`, 20 per case; this list holds the ready ones, oldest first.
 *
 * `:caseId` is a case's id. Who may do what comes from the person's project role (docs/specs/roles.md): every role
 * reads (`tests.read`), commenters and up comment (`tests.comment`), editors and up write cases (`tests.write`), admins
 * and owners delete them (`tests.manage`). A person without a role on the project, and anyone of another organisation,
 * gets 404. A personal API token takes the reads with `specs:read` and the writes with `specs:write`; deleting stays
 * with a signed-in person. Answers carry `allowed`, the caller's `tests.*` actions on the project, so the web app only
 * hides what it does not hold.
 *
 * Field limits answer 422 `invalid_test_case` naming the field (`details.field`, `details.rule`, `details.max`): a
 * blank title, no step, a step's action or expected result over 4,000 characters. A change names the `version` it read
 * (409 `version_conflict` with the case as it is now in `details.current`). Bulk changes are all or nothing: a case
 * that is not there (deleted meanwhile) changes nothing and is named in `details.missing` (404 `not_found`).
 *
 * While the kill switch `specs.tests` is off for the organisation every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { ATTACHMENT_LIMITS, AttachmentList } from './specs-attachments.ts'
import { COMMENT_LIMITS } from './specs-comments.ts'
import { WORK_ITEM_ACTOR_SOURCES, WORK_ITEM_KEY_PATTERN, WORK_ITEM_LIMITS, WORK_ITEM_REF_PATTERN, WORK_ITEM_STATUSES, WorkItemLabel } from './specs-work-items.ts'

/** Draft (new cases), Active (what a run picks), Deprecated (kept with its history, never in a new run). */
export const TEST_CASE_STATUSES = ['draft', 'active', 'deprecated'] as const
export type TestCaseStatus = (typeof TEST_CASE_STATUSES)[number]

/** Who makes a change: a person, or a program acting for one (as work items). */
export const TEST_ACTOR_SOURCES = WORK_ITEM_ACTOR_SOURCES
export type TestActorSource = (typeof TEST_ACTOR_SOURCES)[number]
/** A history row's source: an actor, or the platform (a person removed from the project loses their cases). */
export const TEST_EVENT_SOURCES = [...TEST_ACTOR_SOURCES, 'system'] as const
export type TestEventSource = (typeof TEST_EVENT_SOURCES)[number]

/** The Tests module's actions (PLT-04 resource-only actions given by the `tests_*` resolvers). */
export const TESTS_ACTIONS = ['tests.read', 'tests.comment', 'tests.write', 'tests.manage'] as const
export type TestsAction = (typeof TESTS_ACTIONS)[number]

/** A case's fields as its history names them. */
export const TEST_CASE_FIELDS = ['title', 'description', 'preconditions', 'steps', 'status', 'defaultAssignee', 'labels', 'workItems', 'criteria', 'deleted'] as const
export type TestCaseField = (typeof TEST_CASE_FIELDS)[number]

/** How the list groups its cases. */
export const TEST_CASE_GROUPS = ['none', 'status', 'assignee', 'label'] as const
export type TestCaseGroup = (typeof TEST_CASE_GROUPS)[number]

/** Limits of TST-1 step 1 (characters are Unicode code points, as PostgreSQL's `char_length` counts them). */
export const TEST_LIMITS = {
  /** Live (not deleted) cases of a project. */
  casesPerProject: 5000,
  titleChars: WORK_ITEM_LIMITS.titleChars,
  descriptionChars: 20_000,
  preconditionsChars: 20_000,
  stepsPerCase: 50,
  /** A step's action, and its expected result, each. */
  stepChars: 4000,
  labelsPerCase: 20,
  workItemsPerCase: 50,
  criteriaPerCase: 100,
  /** A criterion's id (`2.3`), as work items' `requirementIds`. */
  criterionIdChars: 32,
  /** The criteria route lists this many of a spec's criteria, each text cut to `criterionTextChars`. */
  criteriaListed: 2000,
  criterionTextChars: 300,
  attachmentsPerCase: ATTACHMENT_LIMITS.perTestCase,
  /** A comment: SPC-05's 4,000 characters and 10 mentions. */
  commentChars: COMMENT_LIMITS.bodyChars,
  mentionsPerComment: 10,
  /** Comments one case holds. */
  commentsPerCase: 1000,
  /** Cases one bulk change names. */
  bulkIds: 100,
  /** Cases, history rows and comments one page holds. */
  pageMax: 100,
  queryChars: 200,
} as const

/** A case's key: `TC-<number>`, per project. */
export const TEST_CASE_KEY_PATTERN = /^TC-[1-9][0-9]{0,8}$/
export const testCaseKey = (number: number): string => `TC-${number}`

/**
 * A criterion a case checks, as work items name them: the spec's slug and the criterion's id (`cart:2.3`). The id is
 * what `parseRequirements` or `parseBugfix` gives the criterion in the spec's requirements or bugfix document.
 */
export const CRITERION_REF_PATTERN = /^([a-z0-9][a-z0-9-]{0,63}):([A-Za-z0-9][A-Za-z0-9._:-]{0,31})$/
export const criterionRef = (specSlug: string, criterionId: string): string => `${specSlug}:${criterionId}`
/** The slug and id of a criterion reference, or null. */
export function parseCriterionRef(ref: string): { specSlug: string; criterionId: string } | null {
  const m = CRITERION_REF_PATTERN.exec(ref)
  return m ? { specSlug: m[1]!, criterionId: m[2]! } : null
}

/** Control characters other than line breaks and tabs. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
const LINE_BREAK = /[\r\n]/

const codePoints = (s: string): number => {
  let n = 0
  for (const _ of s) n++
  return n
}

/** What `checkTestCaseFields` finds wrong with one field: its path (`body.steps.2.action`) and the rule it breaks. */
export interface TestFieldProblem {
  field: string
  rule: 'required' | 'max_chars' | 'control_characters' | 'single_line' | 'min_items' | 'max_items'
  max?: number
}

export interface TestStep {
  action: string
  expected: string
}

export interface TestCaseFields {
  title?: string
  description?: string
  preconditions?: string
  steps?: readonly TestStep[]
}

function text(field: string, value: string, opts: { max: number; singleLine?: boolean; required?: boolean }): TestFieldProblem | null {
  if (value.trim().length === 0) return opts.required ? { field, rule: 'required' } : null
  if (codePoints(value) > opts.max) return { field, rule: 'max_chars', max: opts.max }
  if (CONTROL.test(value)) return { field, rule: 'control_characters' }
  if (opts.singleLine && LINE_BREAK.test(value)) return { field, rule: 'single_line' }
  return null
}

/**
 * TST-1's limits on the fields given (a create gives title and steps at least): title 1 to 300 characters on one line,
 * description and preconditions at most 20,000, 1 to 50 steps each with an action and an expected result of 1 to
 * 4,000 characters. Every problem, in the order of the fields (empty when they are fine).
 */
export function checkTestCaseFields(input: TestCaseFields, prefix = 'body'): TestFieldProblem[] {
  const out: TestFieldProblem[] = []
  const push = (p: TestFieldProblem | null) => {
    if (p) out.push(p)
  }
  if (input.title !== undefined) push(text(`${prefix}.title`, input.title, { max: TEST_LIMITS.titleChars, singleLine: true, required: true }))
  if (input.description !== undefined) push(text(`${prefix}.description`, input.description, { max: TEST_LIMITS.descriptionChars }))
  if (input.preconditions !== undefined) push(text(`${prefix}.preconditions`, input.preconditions, { max: TEST_LIMITS.preconditionsChars }))
  if (input.steps !== undefined) {
    if (input.steps.length === 0) out.push({ field: `${prefix}.steps`, rule: 'min_items' })
    else if (input.steps.length > TEST_LIMITS.stepsPerCase) out.push({ field: `${prefix}.steps`, rule: 'max_items', max: TEST_LIMITS.stepsPerCase })
    else
      input.steps.forEach((step, i) => {
        push(text(`${prefix}.steps.${i}.action`, step.action, { max: TEST_LIMITS.stepChars, required: true }))
        push(text(`${prefix}.steps.${i}.expected`, step.expected, { max: TEST_LIMITS.stepChars, required: true }))
      })
  }
  return out
}

// ---- what the routes take ----

/**
 * The binder's own checks are wide (each string at most four times its limit, a few more steps than allowed): the
 * handler applies TST-1's limits with `checkTestCaseFields`, so a field over its limit answers 422
 * `invalid_test_case` naming the field.
 */
const Loose = (max: number) => z.string().max(max * 4)
export const TestStepInput = z.strictObject({ action: Loose(TEST_LIMITS.stepChars), expected: Loose(TEST_LIMITS.stepChars) })
const StepsInput = z.array(TestStepInput).max(TEST_LIMITS.stepsPerCase * 2)

/** A label of the project's work item catalogue, by name (a name it does not have yet is added to it, as for work items). */
const LabelName = z.string().trim().min(1).max(WORK_ITEM_LIMITS.labelChars).regex(/^[^\p{Cc}]*$/u, { message: 'must not contain control characters' })
const LabelNames = z
  .array(LabelName)
  .max(TEST_LIMITS.labelsPerCase)
  .refine((names) => new Set(names.map((n) => n.toLowerCase())).size === names.length, { message: 'must not repeat a label' })
/** Work items of the same project, by key (`NEX-12`) or id. */
const WorkItemRefs = z
  .array(z.string().max(36).regex(WORK_ITEM_REF_PATTERN, { message: 'is not a work item key or id' }))
  .max(TEST_LIMITS.workItemsPerCase)
  .refine((refs) => new Set(refs.map((r) => r.toUpperCase())).size === refs.length, { message: 'must not repeat a work item' })
export const CriterionRef = z.string().max(100).regex(CRITERION_REF_PATTERN, { message: 'is not a criterion such as cart:2.3' })
const CriterionRefs = z
  .array(CriterionRef)
  .max(TEST_LIMITS.criteriaPerCase)
  .refine((refs) => new Set(refs).size === refs.length, { message: 'must not repeat a criterion' })

/**
 * `POST …/test-cases`: title and at least one step; a new case is Draft unless `status` says otherwise. A missing title
 * or steps are empty ones here, so the handler's check answers 422 `invalid_test_case` naming the field (`required`,
 * `min_items`), as for a blank title.
 */
export const CreateTestCaseBody = z.strictObject({
  title: Loose(TEST_LIMITS.titleChars).default(''),
  description: Loose(TEST_LIMITS.descriptionChars).optional(),
  preconditions: Loose(TEST_LIMITS.preconditionsChars).optional(),
  steps: StepsInput.default([]),
  status: z.enum(TEST_CASE_STATUSES).optional(),
  /** A member of the project who may write test cases, or null. */
  defaultAssigneeId: Id.nullable().optional(),
  labels: LabelNames.optional(),
  workItems: WorkItemRefs.optional(),
  criteria: CriterionRefs.optional(),
})
export type CreateTestCaseBody = z.infer<typeof CreateTestCaseBody>

/** `PATCH …/test-cases/:caseId`: the fields to change and the `version` they were read at. Lists replace the case's. */
export const UpdateTestCaseBody = z
  .strictObject({
    version: z.number().int().min(1),
    title: Loose(TEST_LIMITS.titleChars).optional(),
    description: Loose(TEST_LIMITS.descriptionChars).optional(),
    preconditions: Loose(TEST_LIMITS.preconditionsChars).optional(),
    steps: StepsInput.optional(),
    status: z.enum(TEST_CASE_STATUSES).optional(),
    defaultAssigneeId: Id.nullable().optional(),
    labels: LabelNames.optional(),
    workItems: WorkItemRefs.optional(),
    criteria: CriterionRefs.optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version'), { message: 'must change at least one field' })
export type UpdateTestCaseBody = z.infer<typeof UpdateTestCaseBody>

/**
 * `POST …/test-cases/bulk`: one change of up to 100 cases, all or nothing (one history row per case and field). `delete`
 * soft-deletes them (`tests.manage`) and goes alone.
 */
export const BulkTestCasesBody = z
  .strictObject({
    ids: z
      .array(Id)
      .min(1)
      .max(TEST_LIMITS.bulkIds)
      .refine((ids) => new Set(ids).size === ids.length, { message: 'must not repeat a case' }),
    status: z.enum(TEST_CASE_STATUSES).optional(),
    defaultAssigneeId: Id.nullable().optional(),
    labelsAdd: LabelNames.optional(),
    labelsRemove: LabelNames.optional(),
    delete: z.literal(true).optional(),
  })
  .refine((b) => b.status !== undefined || b.defaultAssigneeId !== undefined || b.labelsAdd !== undefined || b.labelsRemove !== undefined || b.delete === true, {
    message: 'must change something',
  })
  .refine((b) => b.delete !== true || (b.status === undefined && b.defaultAssigneeId === undefined && b.labelsAdd === undefined && b.labelsRemove === undefined), {
    message: 'delete goes alone',
  })
export type BulkTestCasesBody = z.infer<typeof BulkTestCasesBody>

/**
 * The list's filters: a search of title and key (`TC-12` finds that case), status, default assignee (`me`, `none` or a
 * person's id), label (its id), work item (key or id), criterion (`cart:2.3`), and the grouping (`groups` counts the
 * whole filtered list). Cases come by number.
 */
export const TestCaseListQuery = z.strictObject({
  q: z.string().trim().min(1).max(TEST_LIMITS.queryChars).optional(),
  status: z.enum(TEST_CASE_STATUSES).optional(),
  assignee: z.union([Id, z.literal('me'), z.literal('none')]).optional(),
  label: Id.optional(),
  workItem: z.string().max(36).regex(WORK_ITEM_REF_PATTERN, { message: 'is not a work item key or id' }).optional(),
  criterion: CriterionRef.optional(),
  groupBy: z.enum(TEST_CASE_GROUPS).default('none'),
  limit: z.coerce.number().int().min(1).max(TEST_LIMITS.pageMax).default(50),
  cursor: z.string().min(1).max(512).optional(),
})
export type TestCaseListQuery = z.infer<typeof TestCaseListQuery>

/** Markdown of at most 4,000 characters with at most 10 mentions `@[Name](user:<uuid>)` of project members. */
export const CreateTestCommentBody = z.strictObject({
  body: z
    .string()
    .max(TEST_LIMITS.commentChars)
    .regex(/^(?:[^\p{Cc}]|[\t\n\r])*$/u, { message: 'must not contain control characters other than line breaks and tabs' })
    .refine((b) => b.trim().length > 0, { message: 'must not be empty' }),
})
export type CreateTestCommentBody = z.infer<typeof CreateTestCommentBody>

export const TestPageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(TEST_LIMITS.pageMax).default(50),
  cursor: z.string().min(1).max(512).optional(),
})

/** `GET …/test-criteria?specId=`: the counts of one spec's criteria. */
export const TestCriteriaQuery = z.strictObject({ specId: Id })

// ---- what the routes answer ----

export const TestPerson = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
export type TestPerson = z.infer<typeof TestPerson>

export const TestStepView = z.strictObject({ action: z.string().max(TEST_LIMITS.stepChars * 4), expected: z.string().max(TEST_LIMITS.stepChars * 4) })
export type TestStepView = z.infer<typeof TestStepView>

/** A work item a case checks; `key` and `title` as they are now. */
export const TestCaseWorkItem = z.strictObject({
  id: Id,
  key: z.string().regex(WORK_ITEM_KEY_PATTERN),
  title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4),
  status: z.enum(WORK_ITEM_STATUSES),
})
export type TestCaseWorkItem = z.infer<typeof TestCaseWorkItem>

/** A criterion a case checks; `text` is the criterion's text in the spec now, null when the spec has no such criterion. */
export const TestCaseCriterion = z.strictObject({
  ref: z.string().max(100),
  specId: Id,
  specSlug: z.string().max(64),
  criterionId: z.string().max(TEST_LIMITS.criterionIdChars),
  text: z.string().max(4000).nullable(),
})
export type TestCaseCriterion = z.infer<typeof TestCaseCriterion>

/** One line of the list. */
export const TestCaseSummary = z.strictObject({
  id: Id,
  key: z.string().regex(TEST_CASE_KEY_PATTERN),
  number: z.number().int().min(1),
  projectId: Id,
  title: z.string().max(TEST_LIMITS.titleChars * 4),
  status: z.enum(TEST_CASE_STATUSES),
  defaultAssignee: TestPerson.nullable(),
  labels: z.array(WorkItemLabel).max(TEST_LIMITS.labelsPerCase),
  stepCount: z.number().int().min(0),
  version: z.number().int().min(1),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type TestCaseSummary = z.infer<typeof TestCaseSummary>

/** A case with what its page shows. */
export const TestCase = TestCaseSummary.extend({
  description: z.string().max(TEST_LIMITS.descriptionChars * 4),
  preconditions: z.string().max(TEST_LIMITS.preconditionsChars * 4),
  steps: z.array(TestStepView).max(TEST_LIMITS.stepsPerCase),
  workItems: z.array(TestCaseWorkItem).max(TEST_LIMITS.workItemsPerCase),
  criteria: z.array(TestCaseCriterion).max(TEST_LIMITS.criteriaPerCase),
  source: z.enum(TEST_ACTOR_SOURCES),
  /** For source `mcp`, the MCP client's name; null otherwise. */
  sourceRef: z.string().max(300).nullable(),
  createdBy: TestPerson.nullable(),
})
export type TestCase = z.infer<typeof TestCase>

export const TestCaseAnswer = z.strictObject({
  testCase: TestCase,
  /** The caller's `tests.*` actions on the case's project. */
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
})
export type TestCaseAnswer = z.infer<typeof TestCaseAnswer>

/** A group of the whole filtered list: its value (a status, a person's id, a label's id; null for none) and its size. */
export const TestCaseGroupCount = z.strictObject({ value: z.string().max(40).nullable(), count: z.number().int().min(0) })
export type TestCaseGroupCount = z.infer<typeof TestCaseGroupCount>

export const TestCasePage = z.strictObject({
  items: z.array(TestCaseSummary).max(TEST_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(512).nullable(),
  /** Cases the filters match, on every page. */
  total: z.number().int().min(0),
  /** With `groupBy` other than `none`: each group's size (a case with two labels counts in both). */
  groups: z.array(TestCaseGroupCount).max(1000),
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
})
export type TestCasePage = z.infer<typeof TestCasePage>

export const BulkTestCasesAnswer = z.strictObject({
  /** Cases that changed (a case already as asked is counted out). */
  changed: z.number().int().min(0),
  deleted: z.number().int().min(0),
})
export type BulkTestCasesAnswer = z.infer<typeof BulkTestCasesAnswer>

export const TestCaseEvent = z.strictObject({
  id: Id,
  field: z.string().max(40),
  /** The values before and after (Markdown fields and steps are recorded without their text). */
  old: z.unknown(),
  new: z.unknown(),
  source: z.enum(TEST_EVENT_SOURCES),
  actorUserId: Id.nullable(),
  actorName: z.string().max(200).nullable(),
  sourceRef: z.string().max(300).nullable(),
  at: Timestamp,
})
export type TestCaseEvent = z.infer<typeof TestCaseEvent>
export const TestCaseEventsPage = z.strictObject({ items: z.array(TestCaseEvent).max(TEST_LIMITS.pageMax), nextCursor: z.string().min(1).max(512).nullable() })
export type TestCaseEventsPage = z.infer<typeof TestCaseEventsPage>

export const TestComment = z.strictObject({
  id: Id,
  authorUserId: Id.nullable(),
  authorName: z.string().max(200).nullable(),
  source: z.enum(TEST_ACTOR_SOURCES),
  sourceRef: z.string().max(300).nullable(),
  body: z.string().max(TEST_LIMITS.commentChars),
  mentions: z.array(Id).max(TEST_LIMITS.mentionsPerComment),
  createdAt: Timestamp,
})
export type TestComment = z.infer<typeof TestComment>
export const TestCommentsPage = z.strictObject({ items: z.array(TestComment).max(TEST_LIMITS.pageMax), nextCursor: z.string().min(1).max(512).nullable() })
export type TestCommentsPage = z.infer<typeof TestCommentsPage>
export const TestCommentAnswer = z.strictObject({ comment: TestComment })

/** One criterion of a spec and the Active cases that check it (the requirements page's "2 tests"). */
export const TestCriterionCount = z.strictObject({ criterionId: z.string().max(TEST_LIMITS.criterionIdChars), active: z.number().int().min(0) })
export type TestCriterionCount = z.infer<typeof TestCriterionCount>
/** A criterion of the spec's requirements (or bugfix) document now, its text cut to `criterionTextChars` (the case page's picker). */
export const TestSpecCriterion = z.strictObject({ id: z.string().max(128), text: z.string().max(TEST_LIMITS.criterionTextChars) })
export type TestSpecCriterion = z.infer<typeof TestSpecCriterion>
export const TestCriteriaAnswer = z.strictObject({
  specId: Id,
  specSlug: z.string().max(64),
  /** Criteria with at least one Active case; a criterion that is not listed has none. */
  counts: z.array(TestCriterionCount).max(10_000),
  /** The spec's criteria in the document's order (requirements, then bugfix), at most `criteriaListed`. */
  criteria: z.array(TestSpecCriterion).max(TEST_LIMITS.criteriaListed),
})
export type TestCriteriaAnswer = z.infer<typeof TestCriteriaAnswer>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const CaseParams = z.strictObject({ orgId: Id, caseId: Id })

export const SPECS_TESTS_ROUTES = {
  'specs.testCases.list': defineRoute({
    id: 'specs.testCases.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-cases',
    params: ProjectParams,
    query: TestCaseListQuery,
    response: TestCasePage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCases.create': defineRoute({
    id: 'specs.testCases.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-cases',
    params: ProjectParams,
    body: CreateTestCaseBody,
    response: TestCaseAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 1024 * 1024,
  }),
  'specs.testCases.bulk': defineRoute({
    id: 'specs.testCases.bulk',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/bulk',
    params: ProjectParams,
    body: BulkTestCasesBody,
    response: BulkTestCasesAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testCases.criteria': defineRoute({
    id: 'specs.testCases.criteria',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-criteria',
    params: ProjectParams,
    query: TestCriteriaQuery,
    response: TestCriteriaAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCases.get': defineRoute({
    id: 'specs.testCases.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId',
    params: CaseParams,
    response: TestCaseAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCases.update': defineRoute({
    id: 'specs.testCases.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId',
    params: CaseParams,
    body: UpdateTestCaseBody,
    response: TestCaseAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    maxBodyBytes: 1024 * 1024,
  }),
  'specs.testCases.delete': defineRoute({
    id: 'specs.testCases.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId',
    params: CaseParams,
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.testCases.history': defineRoute({
    id: 'specs.testCases.history',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId/history',
    params: CaseParams,
    query: TestPageQuery,
    response: TestCaseEventsPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCases.comments': defineRoute({
    id: 'specs.testCases.comments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId/comments',
    params: CaseParams,
    query: TestPageQuery,
    response: TestCommentsPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCases.attachments': defineRoute({
    id: 'specs.testCases.attachments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId/attachments',
    params: CaseParams,
    response: AttachmentList,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCases.comment': defineRoute({
    id: 'specs.testCases.comment',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId/comments',
    params: CaseParams,
    body: CreateTestCommentBody,
    response: TestCommentAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
