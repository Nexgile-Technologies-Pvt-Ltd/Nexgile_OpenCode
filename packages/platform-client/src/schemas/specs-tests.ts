/**
 * Tests (TST-1): a project's test cases, written by the team and kept linked to acceptance criteria and work items.
 * TST-3 adds test runs and their results, TST-5 bugs.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases           specs.testCases.list      tests.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases           specs.testCases.create    tests.write
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/bulk      specs.testCases.bulk      tests.write (tests.manage to delete)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/imports   specs.testCases.importTools  tests.read (specs-test-imports.ts)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/imports   specs.testCases.import    tests.write (specs-test-imports.ts)
 * …      /api/v1/orgs/:orgId/…/test-cases/…/rules and …/rule-links                 specs.testCaseRules.*     tests.read, tests.write (specs-test-rules.ts)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-criteria        specs.testCases.criteria  tests.read (a spec's criteria, their text and Active cases)
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId                            specs.testCases.get       tests.read
 * PATCH  /api/v1/orgs/:orgId/test-cases/:caseId                            specs.testCases.update    tests.write
 * DELETE /api/v1/orgs/:orgId/test-cases/:caseId                            specs.testCases.delete    tests.manage
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/history                    specs.testCases.history   tests.read
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/comments                   specs.testCases.comments  tests.read
 * POST   /api/v1/orgs/:orgId/test-cases/:caseId/comments                   specs.testCases.comment   tests.comment
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/attachments                specs.testCases.attachments  tests.read
 * GET    /api/v1/orgs/:orgId/test-cases/:caseId/executions                 specs.testCases.executions   tests.read (the case in every run)
 *
 * Test runs (TST-3):
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-runs            specs.testRuns.list       tests.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-runs            specs.testRuns.create     tests.write
 * GET    /api/v1/orgs/:orgId/test-runs/:runId                              specs.testRuns.get        tests.read
 * PATCH  /api/v1/orgs/:orgId/test-runs/:runId                              specs.testRuns.update     tests.write (a new owner: the owner or tests.manage)
 * DELETE /api/v1/orgs/:orgId/test-runs/:runId                              specs.testRuns.delete     tests.manage
 * POST   /api/v1/orgs/:orgId/test-runs/:runId/cases                        specs.testRuns.addCases   tests.write
 * POST   /api/v1/orgs/:orgId/test-runs/:runId/start                        specs.testRuns.start      tests.write
 * POST   /api/v1/orgs/:orgId/test-runs/:runId/end                          specs.testRuns.end        tests.write, and the run's owner or tests.manage
 * GET    /api/v1/orgs/:orgId/test-runs/:runId/executions                   specs.testRuns.executions tests.read
 * POST   /api/v1/orgs/:orgId/test-runs/:runId/executions/assign            specs.testRuns.assign     tests.write, and the run's owner or tests.manage
 * GET    /api/v1/orgs/:orgId/test-runs/:runId/export.csv                   specs.testRuns.export     tests.read (every execution, as CSV)
 * (RUL-8's routes, for the files of a script and the environments of the project: specs-rule-tests.ts)
 * GET    /api/v1/orgs/:orgId/test-runs/:runId/agent-run                    specs.testRuns.agentRunGet  tests.read (TST-4: the latest agent run)
 * POST   /api/v1/orgs/:orgId/test-runs/:runId/agent-run                    specs.testRuns.agentRun     tests.write (TST-4: Run with agent)
 * POST   /api/v1/orgs/:orgId/test-runs/:runId/agent-run/stop               specs.testRuns.agentRunStop tests.write (its starter, the run's owner or tests.manage)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts        specs.testAccounts.get      tests.read (#793: the approval and the keys set)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/file   specs.testAccounts.file     tests.manage (#793: what the agent workspace's file allows)
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/approval  specs.testAccounts.approve  tests.manage (#793)
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/approval  specs.testAccounts.revoke   tests.manage (#793)
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/secrets/:key  specs.testAccounts.setSecret     tests.manage (#793)
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/secrets/:key  specs.testAccounts.deleteSecret  tests.manage (#793)
 * GET    /api/v1/orgs/:orgId/test-executions/:executionId                  specs.testExecutions.get    tests.read
 * PATCH  /api/v1/orgs/:orgId/test-executions/:executionId                  specs.testExecutions.update tests.write (another tester's: the run's owner or tests.manage)
 * GET    /api/v1/orgs/:orgId/test-executions/:executionId/attachments      specs.testExecutions.attachments tests.read (its evidence, TST-3.2)
 *
 * Bugs (TST-5):
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-bugs            specs.testBugs.list       tests.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-bugs            specs.testBugs.create     tests.write
 * GET    /api/v1/orgs/:orgId/test-bugs/:bugId                              specs.testBugs.get        tests.read
 * PATCH  /api/v1/orgs/:orgId/test-bugs/:bugId                              specs.testBugs.update     tests.write
 * DELETE /api/v1/orgs/:orgId/test-bugs/:bugId                              specs.testBugs.delete     tests.manage
 * POST   /api/v1/orgs/:orgId/test-bugs/:bugId/work-items                   specs.testBugs.linkWorkItem   tests.write (to create one: specs.workItem.write too)
 * DELETE /api/v1/orgs/:orgId/test-bugs/:bugId/work-items/:workItemId       specs.testBugs.unlinkWorkItem tests.write
 * GET    /api/v1/orgs/:orgId/test-bugs/:bugId/history                      specs.testBugs.history    tests.read
 * GET    /api/v1/orgs/:orgId/test-bugs/:bugId/comments                     specs.testBugs.comments   tests.read
 * POST   /api/v1/orgs/:orgId/test-bugs/:bugId/comments                     specs.testBugs.comment    tests.comment
 * GET    /api/v1/orgs/:orgId/test-bugs/:bugId/attachments                  specs.testBugs.attachments tests.read
 * POST   /api/v1/orgs/:orgId/test-bugs/:bugId/regression-case              specs.testBugs.regressionCase tests.write (TST-7)
 *
 * A bug needs a description (422 `invalid_test_bug`, rule `required`). `PATCH …/test-executions/:executionId` with
 * `fileBug` records the result and files its bug in one change. Linking a work item moves an Unresolved bug to
 * Planned; once every live linked item is Done, an Unresolved or Planned bug becomes Resolved by itself, with a comment
 * that a retest is still needed (a Declined one never changes by itself).
 *
 * SCP-10: a case can be only for some variants of the project (`variants`), and a run for one of them (`variant`): then it
 * takes the cases that are for it, and each case keeps a result for each variant. Neither changes with a run once it is made.
 *
 * A run picks Active cases only (422 `cases_not_active` naming the Draft, Deprecated or deleted ones, unless
 * `skipInactive` leaves them out and the answer names them in `skipped`), at most 500. Each execution copies its case's
 * title, preconditions and steps. A result other than Pass needs a comment (422 `comment_required`); Untested clears
 * the comment and deletes the evidence. Ending a run (its owner or a project admin) locks its results: a later change
 * answers 409 `run_completed`, and ending a run that is not in progress 409 `run_not_in_progress`.
 *
 * A case's files are SPC-17's attachments with target `test_case` (specs-attachments.ts): `specs.attachments.create`
 * with `tests.write`, 20 per case; this list holds the ready ones, oldest first. An execution's evidence is the same
 * with target `test_execution` (TST-3.2): 10 files, MP4 and WebM videos too, uploaded by whoever may record on it while
 * its run is not Completed.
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
import { Id, noBidiControls, SpreadsheetQuery, Timestamp } from './common.ts'
import { TimeZone } from './workspaces.ts'
import { ATTACHMENT_LIMITS, AttachmentList } from './specs-attachments.ts'
import { SPECS_TEST_DATA_ROUTES } from './specs-test-data.ts'
import { SPECS_TEST_IMPORT_ROUTES, TestCaseOrigin } from './specs-test-imports.ts'
import { SPECS_TEST_RULE_ROUTES } from './specs-test-rules.ts'
import { RULE_TEST_LIMITS, TEST_SYSTEMS, TestSystemName, type TestSystem } from './specs-rule-tests.ts'
import { SPEC_VARIANT_LIMITS, SpecVariantCode, SpecVariantMark, SpecVariantParam } from './specs-variant-codes.ts'
import { WORK_ITEM_ACTOR_SOURCES, WORK_ITEM_KEY_PATTERN, WORK_ITEM_LIMITS, WORK_ITEM_REF_PATTERN, WORK_ITEM_STATUSES, WorkItemLabel } from './specs-work-items.ts'
import { COMMENT_LIMITS, TEST_BUG_STATUSES, TEST_CASE_STATUSES } from './limits-and-names.ts'

export { TEST_CASE_STATUSES, TEST_BUG_STATUSES } from './limits-and-names.ts'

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
export const TEST_CASE_FIELDS = ['title', 'description', 'preconditions', 'steps', 'status', 'defaultAssignee', 'labels', 'workItems', 'criteria', 'rules', 'variants', 'deleted'] as const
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
  // SEC-013: a name that reads differently than it is, in the list and in the question before Delete
  if (opts.singleLine && !noBidiControls(value)) return { field, rule: 'control_characters' }
  return null
}

/**
 * TST-1's limits on the fields given (a create gives title and steps at least): title 1 to 300 characters on one line
 * without bidirectional controls (SEC-013),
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
  /** SCP-10: only for some variants of the project, or for all but some; null: for all. */
  variants: SpecVariantMark.nullable().optional(),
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
    /** Criteria of the case that have other words since: somebody looked, and the case still fits them. */
    criteriaFit: CriterionRefs.optional(),
    variants: SpecVariantMark.nullable().optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version'), { message: 'must change at least one field' })
  .refine((b) => b.criteria === undefined || b.criteriaFit === undefined, { message: 'criteriaFit goes without criteria' })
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
    /** Only cases that still have this version change, by the case's id: another one, or one that is gone, stays and is in `kept` (Undo, #1865). */
    versions: z.record(Id, z.number().int().min(1)).optional(),
  })
  .refine((b) => b.status !== undefined || b.defaultAssigneeId !== undefined || b.labelsAdd !== undefined || b.labelsRemove !== undefined || b.delete === true, {
    message: 'must change something',
  })
  .refine((b) => b.versions === undefined || (b.delete !== true && b.ids.every((id) => b.versions![id] !== undefined) && Object.keys(b.versions).length === b.ids.length), {
    message: 'must name each case of ids and no other',
    path: ['versions'],
  })
  .refine((b) => b.delete !== true || (b.status === undefined && b.defaultAssigneeId === undefined && b.labelsAdd === undefined && b.labelsRemove === undefined), {
    message: 'delete goes alone',
  })
export type BulkTestCasesBody = z.infer<typeof BulkTestCasesBody>

/** An execution's result: Untested (new, or reset) until a tester records one of the five others. */
export const TEST_RESULTS = ['untested', 'pass', 'fail', 'blocked', 'skipped', 'invalid'] as const
export type TestResult = (typeof TEST_RESULTS)[number]

/**
 * The list's filters: a search of title and key (`TC-12` finds that case; an imported one by its key and folder in the other tool too), status, default assignee (`me`, `none` or a
 * person's id), label (its id), work item (key or id), criterion (`cart:2.3`), and the grouping (`groups` counts the
 * whole filtered list). Cases come by number.
 */
export const TestCaseListQuery = z.strictObject({
  q: z.string().trim().min(1).max(TEST_LIMITS.queryChars).optional(),
  status: z.enum(TEST_CASE_STATUSES).optional(),
  /** The case's last result, in any run that is not deleted; `untested` for a case that has none. */
  result: z.enum(TEST_RESULTS).optional(),
  assignee: z.union([Id, z.literal('me'), z.literal('none')]).optional(),
  label: Id.optional(),
  workItem: z.string().max(36).regex(WORK_ITEM_REF_PATTERN, { message: 'is not a work item key or id' }).optional(),
  criterion: CriterionRef.optional(),
  /** DBR-7: only cases that no rule and no criterion is linked to, or a rule proposed for. */
  noRule: z.enum(['true', 'false']).optional(),
  /** RUL-8: the cases of one rule, or of every rule of a feature document (their ids). */
  rule: Id.optional(),
  feature: Id.optional(),
  /** SCP-10: the cases that are for this variant (`DE`, or `DE,PRO`). */
  variant: SpecVariantParam.optional(),
  groupBy: z.enum(TEST_CASE_GROUPS).default('none'),
  limit: z.coerce.number().int().min(1).max(TEST_LIMITS.pageMax).default(50),
  cursor: z.string().min(1).max(512).optional(),
})
export type TestCaseListQuery = z.infer<typeof TestCaseListQuery>
/** What a caller sends: `variant` as the address has it. */
export type TestCaseListFilters = z.input<typeof TestCaseListQuery>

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

/**
 * A criterion a case checks; `text` is the criterion's text in the spec now, null when the spec has no such criterion.
 * `changed`: it has other words than when somebody linked the case to it, or last said that the case still fits.
 */
export const TestCaseCriterion = z.strictObject({
  ref: z.string().max(100),
  specId: Id,
  specSlug: z.string().max(64),
  criterionId: z.string().max(TEST_LIMITS.criterionIdChars),
  text: z.string().max(4000).nullable(),
  changed: z.boolean(),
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
  /** SCP-10: null for a case that is for all variants. */
  variants: SpecVariantMark.nullable(),
  stepCount: z.number().int().min(0),
  version: z.number().int().min(1),
  /** DBR-7: the tool it was imported from, and its key there; null for a case that was written here. */
  origin: TestCaseOrigin.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
})
export type TestCaseSummary = z.infer<typeof TestCaseSummary>

/**
 * TST-7: a bug a case guards against (the case was made from it, or the agent proposed it for it); `deleted` when the
 * bug was deleted since. Its title as it shows now.
 */
export const TestCaseBug = z.strictObject({
  id: Id,
  key: z.string().regex(/^BUG-[1-9][0-9]{0,8}$/),
  title: z.string().max(TEST_LIMITS.titleChars * 4),
  // TEST_BUG_STATUSES, which this file declares further down
  status: z.enum(['unresolved', 'planned', 'declined', 'resolved']),
  deleted: z.boolean(),
})
export type TestCaseBug = z.infer<typeof TestCaseBug>

/** A run's variant (SCP-10): one code of each dimension at most; empty for a run that is for none. */
const RunVariant = z.array(z.string().max(SPEC_VARIANT_LIMITS.codeChars)).max(SPEC_VARIANT_LIMITS.dimensions)

/** SCP-10: the latest result of a case in the runs for one variant. */
export const TestCaseVariantResult = z.strictObject({
  variant: RunVariant,
  // TEST_RESULTS without Untested, which this file declares above
  result: z.enum(TEST_RESULTS),
  runId: Id,
  runName: z.string().max(4 * 200),
  finishedAt: Timestamp.nullable(),
})
export type TestCaseVariantResult = z.infer<typeof TestCaseVariantResult>

/** A case with what its page shows. */
export const TestCase = TestCaseSummary.extend({
  description: z.string().max(TEST_LIMITS.descriptionChars * 4),
  preconditions: z.string().max(TEST_LIMITS.preconditionsChars * 4),
  steps: z.array(TestStepView).max(TEST_LIMITS.stepsPerCase),
  workItems: z.array(TestCaseWorkItem).max(TEST_LIMITS.workItemsPerCase),
  criteria: z.array(TestCaseCriterion).max(TEST_LIMITS.criteriaPerCase),
  source: z.enum(TEST_ACTOR_SOURCES),
  /** For source `mcp`, the MCP client's name; for a case Ask the agent drafted (TST-2), `agent-chat:<chat id>`; null otherwise. */
  sourceRef: z.string().max(300).nullable(),
  createdBy: TestPerson.nullable(),
  /** TST-7: the bugs it guards against, newest link first (at most 100). */
  bugs: z.array(TestCaseBug).max(100),
  /** SCP-10: its latest result for each variant that a run was made for. */
  variantResults: z.array(TestCaseVariantResult).max(100),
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
  /** On the first page: every label that a case of the project has, whatever the filters are, by name. */
  labels: z.array(WorkItemLabel).max(WORK_ITEM_LIMITS.labelsPerProject).optional(),
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
})
export type TestCasePage = z.infer<typeof TestCasePage>

/** What a case had before a bulk change, of the fields that it set, and the version it got: what Undo gives back (#1865). */
export const TestCaseBefore = z.strictObject({
  id: Id,
  version: z.number().int().min(1),
  status: z.enum(TEST_CASE_STATUSES).optional(),
  defaultAssigneeId: Id.nullable().optional(),
  labels: z.array(z.string().max(200)).max(TEST_LIMITS.labelsPerCase).optional(),
})
export type TestCaseBefore = z.infer<typeof TestCaseBefore>

export const BulkTestCasesAnswer = z.strictObject({
  /** Cases that changed (a case already as asked is counted out). */
  changed: z.number().int().min(0),
  deleted: z.number().int().min(0),
  /** Of each case that changed, what it had. */
  before: z.array(TestCaseBefore).max(TEST_LIMITS.bulkIds).optional(),
  /** With `versions`: the cases that somebody changed or deleted since. They stay as they are. */
  kept: z.array(Id).max(TEST_LIMITS.bulkIds).optional(),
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

/** One criterion of a spec and the Active cases that check it (the requirements page's "2 tests"); `changed`: how many of them were linked to other words. */
export const TestCriterionCount = z.strictObject({ criterionId: z.string().max(TEST_LIMITS.criterionIdChars), active: z.number().int().min(0), changed: z.number().int().min(0) })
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

// ---- test runs (TST-3) ----

/** Draft (made, not started), In progress (started, or a first result recorded), Completed (ended: results locked). */
export const TEST_RUN_STATUSES = ['draft', 'in_progress', 'completed'] as const
export type TestRunStatus = (typeof TEST_RUN_STATUSES)[number]

/** How a result was recorded: a person in the web app, the agent, an MCP client or a program with a token. */
export const TEST_RESULT_SOURCES = ['person', 'agent', 'mcp', 'api'] as const
export type TestResultSource = (typeof TEST_RESULT_SOURCES)[number]

/** How a run's executions are grouped. */
export const TEST_EXECUTION_GROUPS = ['none', 'result', 'tester'] as const
export type TestExecutionGroup = (typeof TEST_EXECUTION_GROUPS)[number]

/** An execution's fields as its history names them. */
export const TEST_EXECUTION_FIELDS = ['created', 'result', 'comment', 'tester', 'evidence'] as const
export type TestExecutionField = (typeof TEST_EXECUTION_FIELDS)[number]

/** Limits of TST-3 (characters are Unicode code points). */
export const TEST_RUN_LIMITS = {
  nameChars: 200,
  environmentChars: 200,
  /** Executions of one run (each a case). */
  executionsPerRun: 500,
  /** Cases one create or add names, and executions one assignment names. */
  idsPerRequest: 500,
  /** A result's comment (Markdown). */
  commentChars: 10_000,
  /** Evidence files of one execution (TST-3.2): `ATTACHMENT_LIMITS.perTestExecution`. */
  evidencePerExecution: ATTACHMENT_LIMITS.perTestExecution,
  pageMax: 100,
  queryChars: 200,
} as const

// ---- bugs (TST-5) ----

export type TestBugStatus = (typeof TEST_BUG_STATUSES)[number]

/** The fields a bug's history and activity name. */
export const TEST_BUG_FIELDS = ['created', 'title', 'description', 'status', 'assignee', 'workItems', 'deleted'] as const
export type TestBugField = (typeof TEST_BUG_FIELDS)[number]

/** How a bug came to name a work item: an existing one linked, or one made from the bug (Promote to work item). */
export const TEST_BUG_LINK_ORIGINS = ['linked', 'created'] as const
export type TestBugLinkOrigin = (typeof TEST_BUG_LINK_ORIGINS)[number]

export const TEST_BUG_LIMITS = {
  /** Live (not deleted) bugs of a project. */
  bugsPerProject: 20_000,
  titleChars: TEST_LIMITS.titleChars,
  descriptionChars: 20_000,
  declinedReasonChars: 2000,
  /** Work items one bug is planned in. */
  workItemsPerBug: 20,
  /** Comments of one bug's discussion (as a case's). */
  commentsPerBug: TEST_LIMITS.commentsPerCase,
  /** Files of one bug (SPC-17's attachments, target `test_bug`): `ATTACHMENT_LIMITS.perTestBug`. */
  attachmentsPerBug: ATTACHMENT_LIMITS.perTestBug,
  /** Evidence files of the execution a bug links (TST-3.2's limit). */
  evidencePerBug: ATTACHMENT_LIMITS.perTestExecution,
  pageMax: 100,
  queryChars: 200,
  /** Bugs one Ask the agent turn may file with `file_bug` (the agent's own bound; the project's limit holds too). */
  agentBugsPerTurn: 10,
  /** TST-7: test cases that guard one bug (Create regression test, or a proposal the agent made for it). */
  casesPerBug: 50,
  /** TST-7: bugs a case's page lists (the newest links first). */
  bugsListedPerCase: 100,
} as const

/** A bug's key: `BUG-<number>`, per project. */
export const TEST_BUG_KEY_PATTERN = /^BUG-[1-9][0-9]{0,8}$/
export const testBugKey = (number: number): string => `BUG-${number}`

/**
 * TST-5's limits on a bug's fields: a description of 1 to 20,000 characters (required), a title of at most 300 on one
 * line (optional: the web app shows the description's first line), a decline reason of at most 2,000.
 */
export function checkTestBugFields(input: { title?: string; description?: string; declinedReason?: string }, prefix = 'body'): TestFieldProblem[] {
  const out: TestFieldProblem[] = []
  const push = (p: TestFieldProblem | null) => {
    if (p) out.push(p)
  }
  if (input.title !== undefined) push(text(`${prefix}.title`, input.title, { max: TEST_BUG_LIMITS.titleChars, singleLine: true }))
  if (input.description !== undefined) push(text(`${prefix}.description`, input.description, { max: TEST_BUG_LIMITS.descriptionChars, required: true }))
  if (input.declinedReason !== undefined) push(text(`${prefix}.declinedReason`, input.declinedReason, { max: TEST_BUG_LIMITS.declinedReasonChars }))
  return out
}

/**
 * The title a bug shows: its own, or the first line of its description without the marks of Markdown, its tabs and runs of
 * spaces made one space (cut to 300 characters).
 */
export function testBugTitle(bug: { title: string; description: string }): string {
  const own = bug.title.trim()
  if (own) return own
  // A fence of code is no words, and what Markdown writes around a word is not part of a title.
  const first = bug.description.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0 && !/^(?:`{3,}|~{3,})\w*$/.test(l)) ?? ''
  const cleaned = first
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/!?\[([^\]]+)\]\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return [...cleaned].slice(0, TEST_BUG_LIMITS.titleChars).join('')
}

/** Whether a result needs a comment: every one but Pass and Untested. */
export function resultNeedsComment(result: TestResult): boolean {
  return result !== 'pass' && result !== 'untested'
}

/** What `checkTestRunFields` finds wrong (the same shape as a case's). */
export function checkTestRunFields(input: { name?: string; environment?: string; system?: TestSystem | null; systemName?: string | null }, prefix = 'body'): TestFieldProblem[] {
  const out: TestFieldProblem[] = []
  if (input.name !== undefined) {
    const p = text(`${prefix}.name`, input.name, { max: TEST_RUN_LIMITS.nameChars, singleLine: true, required: true })
    if (p) out.push(p)
  }
  if (input.environment !== undefined) {
    const p = text(`${prefix}.environment`, input.environment, { max: TEST_RUN_LIMITS.environmentChars, singleLine: true })
    if (p) out.push(p)
  }
  // RUL-8: a system that is neither the new nor the old one has a name
  if (input.system === 'other') {
    const p = text(`${prefix}.systemName`, input.systemName ?? '', { max: RULE_TEST_LIMITS.systemNameChars, singleLine: true, required: true })
    if (p) out.push(p)
  }
  return out
}

/** A result's comment: at most 10,000 characters, no control characters but line breaks and tabs. */
export function checkResultComment(comment: string, field = 'body.comment'): TestFieldProblem | null {
  return text(field, comment, { max: TEST_RUN_LIMITS.commentChars })
}

const RunIdsOf = (max: number) =>
  z
    .array(Id)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'must not repeat an id' })
const RunIds = RunIdsOf(TEST_RUN_LIMITS.idsPerRequest)

/**
 * `POST …/test-runs`: a name, an environment, the cases to run (Active ones: 422 `cases_not_active` names the others,
 * unless `skipInactive` leaves them out) and who tests them (`testerId` for every execution, `testers` per case; a
 * tester must be a project member who may write tests). The person who makes the run owns it. A new run is Draft.
 */
export const CreateTestRunBody = z.strictObject({
  name: Loose(TEST_RUN_LIMITS.nameChars).default(''),
  environment: Loose(TEST_RUN_LIMITS.environmentChars).optional(),
  /** RUL-8: which system the run tests (without it nobody said: its results count as the product's); `systemName` counts with `other` only. */
  system: z.enum(TEST_SYSTEMS).optional(),
  systemName: TestSystemName.optional(),
  caseIds: RunIds.default([]),
  skipInactive: z.boolean().optional(),
  /** SCP-10: the variant the run is for (one code of each dimension at most). Its cases are then those for it: others are left out, and named in `skipped`. */
  variant: z.array(SpecVariantCode).min(1).max(SPEC_VARIANT_LIMITS.dimensions).optional(),
  testerId: Id.nullable().optional(),
  testers: z
    .array(z.strictObject({ caseId: Id, testerId: Id.nullable() }))
    .max(TEST_RUN_LIMITS.idsPerRequest)
    .optional(),
})
export type CreateTestRunBody = z.infer<typeof CreateTestRunBody>

/** `PATCH …/test-runs/:runId`: name, environment or owner, with the `version` they were read at. Not once completed. */
export const UpdateTestRunBody = z
  .strictObject({
    version: z.number().int().min(1),
    name: Loose(TEST_RUN_LIMITS.nameChars).optional(),
    environment: Loose(TEST_RUN_LIMITS.environmentChars).optional(),
    system: z.enum(TEST_SYSTEMS).optional(),
    /** Null for a system that has no name of its own. */
    systemName: TestSystemName.nullable().optional(),
    ownerId: Id.optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version'), { message: 'must change at least one field' })
export type UpdateTestRunBody = z.infer<typeof UpdateTestRunBody>

/** `POST …/test-runs/:runId/cases`: more Active cases (a case already in the run is left as it is). */
export const AddTestRunCasesBody = z.strictObject({
  caseIds: RunIds.min(1),
  skipInactive: z.boolean().optional(),
  testerId: Id.nullable().optional(),
})
export type AddTestRunCasesBody = z.infer<typeof AddTestRunCasesBody>

/** `POST …/test-runs/:runId/executions/assign`: one tester (or none) for up to 500 executions of the run, all or nothing. */
export const AssignTestExecutionsBody = z.strictObject({ ids: RunIds.min(1), testerId: Id.nullable() })
export type AssignTestExecutionsBody = z.infer<typeof AssignTestExecutionsBody>

/** `PATCH …/test-executions/:executionId`: a result (with its comment), a comment, or a tester, with the `version` read. */
export const UpdateTestExecutionBody = z
  .strictObject({
    version: z.number().int().min(1),
    result: z.enum(TEST_RESULTS).optional(),
    comment: z.string().max(TEST_RUN_LIMITS.commentChars * 4).optional(),
    testerId: Id.nullable().optional(),
    /** When the tester began (the panel opened), kept with the first result to give its duration; the result's time when absent. */
    startedAt: Timestamp.optional(),
    /**
     * TST-5: file a bug with the result, in the same change (**Report & file bug**): its description (required) and
     * optional title and assignee. The bug keeps the run, the execution, the case and the execution's evidence. Only
     * with a result other than Pass and Untested (or on an execution that has one).
     */
    fileBug: z
      .strictObject({
        title: z.string().max(TEST_BUG_LIMITS.titleChars * 4).optional(),
        description: z.string().max(TEST_BUG_LIMITS.descriptionChars * 4),
        assigneeId: Id.nullable().optional(),
      })
      .optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version' && k !== 'startedAt'), { message: 'must change at least one field' })
export type UpdateTestExecutionBody = z.infer<typeof UpdateTestExecutionBody>

/** The run list's filters: words of the name, status, owner (`me` or an id), made in a period. Newest first. */
export const TestRunListQuery = z.strictObject({
  q: z.string().trim().min(1).max(TEST_RUN_LIMITS.queryChars).optional(),
  status: z.enum(TEST_RUN_STATUSES).optional(),
  owner: z.union([Id, z.literal('me')]).optional(),
  system: z.enum(TEST_SYSTEMS).optional(),
  createdAfter: Timestamp.optional(),
  createdBefore: Timestamp.optional(),
  limit: z.coerce.number().int().min(1).max(TEST_RUN_LIMITS.pageMax).default(50),
  cursor: z.string().min(1).max(512).optional(),
})
export type TestRunListQuery = z.infer<typeof TestRunListQuery>

/** A run's executions: words of the case's title or its key (`TC-3`), result, tester (`me`, `none` or an id), grouping. By case number. */
export const TestExecutionListQuery = z.strictObject({
  q: z.string().trim().min(1).max(TEST_RUN_LIMITS.queryChars).optional(),
  result: z.enum(TEST_RESULTS).optional(),
  tester: z.union([Id, z.literal('me'), z.literal('none')]).optional(),
  groupBy: z.enum(TEST_EXECUTION_GROUPS).default('none'),
  limit: z.coerce.number().int().min(1).max(TEST_RUN_LIMITS.pageMax).default(100),
  cursor: z.string().min(1).max(512).optional(),
})
export type TestExecutionListQuery = z.infer<typeof TestExecutionListQuery>

/** How many executions of a run have each result, and in all. */
export const TestResultCounts = z.strictObject({
  untested: z.number().int().min(0),
  pass: z.number().int().min(0),
  fail: z.number().int().min(0),
  blocked: z.number().int().min(0),
  skipped: z.number().int().min(0),
  invalid: z.number().int().min(0),
  total: z.number().int().min(0),
})
export type TestResultCounts = z.infer<typeof TestResultCounts>

export const TestRun = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().max(TEST_RUN_LIMITS.nameChars * 4),
  environment: z.string().max(TEST_RUN_LIMITS.environmentChars * 4),
  /** RUL-8: null where nobody said it (a run from before it was asked); its results count as the product's. */
  system: z.enum(TEST_SYSTEMS).nullable(),
  systemName: TestSystemName.nullable(),
  variant: RunVariant,
  status: z.enum(TEST_RUN_STATUSES),
  owner: TestPerson.nullable(),
  counts: TestResultCounts,
  version: z.number().int().min(1),
  createdBy: TestPerson.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  startedAt: Timestamp.nullable(),
  completedAt: Timestamp.nullable(),
  completedBy: TestPerson.nullable(),
})
export type TestRun = z.infer<typeof TestRun>

export const TestRunAnswer = z.strictObject({
  run: TestRun,
  /** The caller's `tests.*` actions on the run's project. */
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
  /** Whether the caller may end the run, assign its testers and record on anyone's execution: its owner or `tests.manage`. */
  mayManage: z.boolean(),
})
export type TestRunAnswer = z.infer<typeof TestRunAnswer>

/** A case a create or an add left out (`skipInactive`), and why. */
export const SkippedTestCase = z.strictObject({ caseId: Id, key: z.string().regex(TEST_CASE_KEY_PATTERN).nullable(), reason: z.enum(['draft', 'deprecated', 'deleted', 'other_variant']) })
export type SkippedTestCase = z.infer<typeof SkippedTestCase>

export const CreateTestRunAnswer = TestRunAnswer.extend({ skipped: z.array(SkippedTestCase).max(TEST_RUN_LIMITS.idsPerRequest) })
export type CreateTestRunAnswer = z.infer<typeof CreateTestRunAnswer>

export const AddTestRunCasesAnswer = TestRunAnswer.extend({
  added: z.number().int().min(0),
  /** Cases the run had already. */
  already: z.number().int().min(0),
  skipped: z.array(SkippedTestCase).max(TEST_RUN_LIMITS.idsPerRequest),
})
export type AddTestRunCasesAnswer = z.infer<typeof AddTestRunCasesAnswer>

export const TestRunPage = z.strictObject({
  items: z.array(TestRun).max(TEST_RUN_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(512).nullable(),
  /** Runs the filters match, on every page. */
  total: z.number().int().min(0),
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
})
export type TestRunPage = z.infer<typeof TestRunPage>

/** One execution as the run's table lists it. */
export const TestExecutionSummary = z.strictObject({
  id: Id,
  runId: Id,
  caseId: Id,
  /** The case's key and title when the execution was made. */
  caseKey: z.string().regex(TEST_CASE_KEY_PATTERN),
  caseTitle: z.string().max(TEST_LIMITS.titleChars * 4),
  /** The case was changed since the execution copied it (its page offers the case as it is now). */
  caseChanged: z.boolean(),
  /** The case was deleted since; the copy is what this run checks. */
  caseDeleted: z.boolean(),
  tester: TestPerson.nullable(),
  result: z.enum(TEST_RESULTS),
  hasComment: z.boolean(),
  /** Who recorded the result: a person on the page, the test agent (TST-4: the run page marks it "Agent"), an MCP client or the API; null while Untested. */
  recordedSource: z.enum(TEST_RESULT_SOURCES).nullable(),
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  version: z.number().int().min(1),
})
export type TestExecutionSummary = z.infer<typeof TestExecutionSummary>

/** An execution with what its panel shows: the case as copied, the comment and who recorded the result. */
export const TestExecution = TestExecutionSummary.extend({
  runName: z.string().max(TEST_RUN_LIMITS.nameChars * 4),
  runStatus: z.enum(TEST_RUN_STATUSES),
  runSystem: z.enum(TEST_SYSTEMS).nullable(),
  runSystemName: TestSystemName.nullable(),
  casePreconditions: z.string().max(TEST_LIMITS.preconditionsChars * 4),
  caseSteps: z.array(TestStepView).max(TEST_LIMITS.stepsPerCase),
  comment: z.string().max(TEST_RUN_LIMITS.commentChars * 4),
  recordedBy: TestPerson.nullable(),
})
export type TestExecution = z.infer<typeof TestExecution>

export const TestExecutionAnswer = z.strictObject({
  execution: TestExecution,
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
  /** Whether the caller may record a result here: `tests.write` on an execution of theirs or nobody's, else the run's owner or `tests.manage`; never once the run is completed. */
  mayRecord: z.boolean(),
  /** Whether the caller may change its tester (the run's owner or `tests.manage`). */
  mayAssign: z.boolean(),
  /** The next Untested execution of the same tester in the run (by case number, after this one, then from the start); null when there is none. */
  nextUntestedId: Id.nullable(),
  /** TST-5: the bug a change filed with its result (`fileBug`); absent otherwise. */
  filedBug: z.strictObject({ id: Id, key: z.string().regex(/^BUG-[1-9][0-9]{0,8}$/) }).optional(),
})
export type TestExecutionAnswer = z.infer<typeof TestExecutionAnswer>

/** A group of the whole filtered list: a result or a tester's id (null: nobody), and its size. */
export const TestExecutionGroupCount = z.strictObject({ value: z.string().max(40).nullable(), count: z.number().int().min(0) })
export type TestExecutionGroupCount = z.infer<typeof TestExecutionGroupCount>

export const TestExecutionPage = z.strictObject({
  items: z.array(TestExecutionSummary).max(TEST_RUN_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(512).nullable(),
  total: z.number().int().min(0),
  groups: z.array(TestExecutionGroupCount).max(1000),
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
  mayManage: z.boolean(),
})
export type TestExecutionPage = z.infer<typeof TestExecutionPage>

export const EndTestRunAnswer = TestRunAnswer
export const AssignTestExecutionsAnswer = z.strictObject({ changed: z.number().int().min(0) })
export type AssignTestExecutionsAnswer = z.infer<typeof AssignTestExecutionsAnswer>

/** A case in a run (the case page's execution history), newest run first. */
export const TestCaseExecution = z.strictObject({
  id: Id,
  runId: Id,
  runName: z.string().max(TEST_RUN_LIMITS.nameChars * 4),
  runStatus: z.enum(TEST_RUN_STATUSES),
  runSystem: z.enum(TEST_SYSTEMS).nullable(),
  runSystemName: TestSystemName.nullable(),
  variant: RunVariant,
  result: z.enum(TEST_RESULTS),
  tester: TestPerson.nullable(),
  finishedAt: Timestamp.nullable(),
  createdAt: Timestamp,
})
export type TestCaseExecution = z.infer<typeof TestCaseExecution>
export const TestCaseExecutionsPage = z.strictObject({ items: z.array(TestCaseExecution).max(TEST_LIMITS.pageMax), nextCursor: z.string().min(1).max(512).nullable() })
export type TestCaseExecutionsPage = z.infer<typeof TestCaseExecutionsPage>

// ---- bugs: what the routes take and answer (TST-5) ----

/**
 * `POST …/test-bugs`: a description (required), an optional title and assignee (a project member who may write tests),
 * and where it was found: an execution (which gives its run and case, and links its evidence), a run, or neither.
 * The person who files it is its reporter. A new bug is Unresolved.
 */
export const CreateTestBugBody = z.strictObject({
  title: z.string().max(TEST_BUG_LIMITS.titleChars * 4).optional(),
  description: z.string().max(TEST_BUG_LIMITS.descriptionChars * 4),
  assigneeId: Id.nullable().optional(),
  runId: Id.optional(),
  executionId: Id.optional(),
})
export type CreateTestBugBody = z.infer<typeof CreateTestBugBody>

/** `PATCH …/test-bugs/:bugId`: the fields to change, with the `version` read. Declined takes a reason. */
export const UpdateTestBugBody = z
  .strictObject({
    version: z.number().int().min(1),
    title: z.string().max(TEST_BUG_LIMITS.titleChars * 4).optional(),
    description: z.string().max(TEST_BUG_LIMITS.descriptionChars * 4).optional(),
    status: z.enum(TEST_BUG_STATUSES).optional(),
    declinedReason: z.string().max(TEST_BUG_LIMITS.declinedReasonChars * 4).optional(),
    assigneeId: Id.nullable().optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version'), { message: 'must change at least one field' })
export type UpdateTestBugBody = z.infer<typeof UpdateTestBugBody>

/**
 * `POST …/test-bugs/:bugId/work-items` (**Promote to work item**): link an existing work item of the project
 * (`workItem`, its key such as `NEX-12` or its id), or make one (`create: true`, type `bug`, in the project's backlog,
 * with the bug's description, the case's steps, the expected and actual result and a link back). Either moves an
 * Unresolved bug to Planned.
 */
export const LinkTestBugWorkItemBody = z
  .strictObject({
    workItem: z.string().max(36).regex(WORK_ITEM_REF_PATTERN, { message: 'is not a work item key or id' }).optional(),
    create: z.literal(true).optional(),
    /**
     * With `create`: the ids of the bug's work items that the person saw beside the button. Has somebody made or linked
     * another one since, nothing is made: 409 `conflict`, `details.reason: "made_meanwhile"`.
     */
    seen: z.array(Id).max(TEST_BUG_LIMITS.workItemsPerBug).optional(),
  })
  .refine((b) => (b.workItem === undefined) !== (b.create === undefined), { message: 'must name a work item or ask to create one, not both' })
  .refine((b) => b.seen === undefined || b.create === true, { message: 'goes with create', path: ['seen'] })
export type LinkTestBugWorkItemBody = z.infer<typeof LinkTestBugWorkItemBody>

/** The bug list's filters: words of the title or description, or a key (`BUG-3`); status, assignee, reporter, where it was found. Newest first. */
export const TestBugListQuery = z.strictObject({
  q: z.string().trim().min(1).max(TEST_BUG_LIMITS.queryChars).optional(),
  status: z.enum(TEST_BUG_STATUSES).optional(),
  assignee: z.union([Id, z.literal('me'), z.literal('none')]).optional(),
  reporter: z.union([Id, z.literal('me')]).optional(),
  run: Id.optional(),
  execution: Id.optional(),
  case: Id.optional(),
  limit: z.coerce.number().int().min(1).max(TEST_BUG_LIMITS.pageMax).default(50),
  cursor: z.string().min(1).max(512).optional(),
})
export type TestBugListQuery = z.infer<typeof TestBugListQuery>

/** A work item a bug is planned in; `deleted` when the item is gone (it no longer counts for the bug's resolution). */
export const TestBugWorkItem = z.strictObject({
  id: Id,
  key: z.string().regex(WORK_ITEM_KEY_PATTERN),
  title: z.string().max(WORK_ITEM_LIMITS.titleChars * 4).nullable(),
  status: z.enum(WORK_ITEM_STATUSES).nullable(),
  origin: z.enum(TEST_BUG_LINK_ORIGINS),
  deleted: z.boolean(),
  linkedAt: Timestamp,
})
export type TestBugWorkItem = z.infer<typeof TestBugWorkItem>

export const TestBugSummary = z.strictObject({
  id: Id,
  projectId: Id,
  number: z.number().int().min(1),
  key: z.string().regex(TEST_BUG_KEY_PATTERN),
  /** The bug's own title, empty when it has none (`displayTitle` is what to show). */
  title: z.string().max(TEST_BUG_LIMITS.titleChars * 4),
  displayTitle: z.string().max(TEST_BUG_LIMITS.titleChars * 4),
  status: z.enum(TEST_BUG_STATUSES),
  assignee: TestPerson.nullable(),
  reporter: TestPerson.nullable(),
  run: z.strictObject({ id: Id, name: z.string().max(TEST_RUN_LIMITS.nameChars * 4) }).nullable(),
  execution: z.strictObject({ id: Id, result: z.enum(TEST_RESULTS) }).nullable(),
  case: z.strictObject({ id: Id, key: z.string().regex(TEST_CASE_KEY_PATTERN), title: z.string().max(TEST_LIMITS.titleChars * 4) }).nullable(),
  workItemCount: z.number().int().min(0),
  source: z.enum(TEST_ACTOR_SOURCES),
  version: z.number().int().min(1),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  resolvedAt: Timestamp.nullable(),
})
export type TestBugSummary = z.infer<typeof TestBugSummary>

/** How a case came to guard a bug: made from it (Create regression test), or by an Ask the agent proposal for it. */
export const TEST_BUG_CASE_ORIGINS = ['created', 'agent'] as const
export type TestBugCaseOrigin = (typeof TEST_BUG_CASE_ORIGINS)[number]

/** TST-7: a test case that guards against a bug coming back; `deleted` when the case was deleted since. */
export const TestBugCase = z.strictObject({
  id: Id,
  key: z.string().regex(TEST_CASE_KEY_PATTERN),
  title: z.string().max(TEST_LIMITS.titleChars * 4),
  status: z.enum(TEST_CASE_STATUSES),
  origin: z.enum(TEST_BUG_CASE_ORIGINS),
  deleted: z.boolean(),
  linkedAt: Timestamp,
})
export type TestBugCase = z.infer<typeof TestBugCase>

export const TestBug = TestBugSummary.extend({
  description: z.string().max(TEST_BUG_LIMITS.descriptionChars * 4),
  declinedReason: z.string().max(TEST_BUG_LIMITS.declinedReasonChars * 4),
  workItems: z.array(TestBugWorkItem).max(TEST_BUG_LIMITS.workItemsPerBug),
  /** TST-7: the test cases that guard against it, in the order they were linked. */
  regressionCases: z.array(TestBugCase).max(TEST_BUG_LIMITS.casesPerBug),
  /** The execution's evidence files the bug was filed with that are still there (the same files, not copies). */
  evidence: AttachmentList.shape.items,
  sourceRef: z.string().max(300).nullable(),
})
export type TestBug = z.infer<typeof TestBug>

export const TestBugAnswer = z.strictObject({
  bug: TestBug,
  /** The caller's `tests.*` actions on the bug's project. */
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
  /** Whether the caller may make a work item from it (`specs.workItem.write` on the project besides `tests.write`). */
  mayCreateWorkItem: z.boolean(),
})
export type TestBugAnswer = z.infer<typeof TestBugAnswer>

export const TestBugPage = z.strictObject({
  items: z.array(TestBugSummary).max(TEST_BUG_LIMITS.pageMax),
  nextCursor: z.string().min(1).max(512).nullable(),
  /** Every bug the filters match (not only this page). */
  total: z.number().int().min(0),
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
})
export type TestBugPage = z.infer<typeof TestBugPage>

export const TestBugEvent = TestCaseEvent
export type TestBugEvent = TestCaseEvent
export const TestBugEventsPage = TestCaseEventsPage

// ---- the test agent (TST-4) ----

/**
 * TST-4's limits of Run with agent. The time and cost ones are the defaults of platform-api's settings
 * `SPECS_TEST_AGENT_*` (docs/cloud/limits.md), which an operator may lower or raise; the others are fixed.
 */
export const TEST_AGENT_LIMITS = {
  /** One execution's turn: the runner stops it here and the execution is recorded Blocked ("stopped at the time limit"). */
  executionTimeoutMs: 10 * 60_000,
  /** One execution's turn: the runner stops it at this model cost and the execution is recorded Blocked ("cost limit"). */
  executionMaxCostUsd: 1,
  /** Executions one agent run takes. */
  executionsPerRun: 100,
  /** What one agent run may cost: no execution starts once the run spent this. */
  runMaxCostUsd: 20,
  /** Agent runs running (or about to) at once in one project. */
  activePerProject: 1,
  /** The test environment's address. */
  environmentUrlChars: 2048,
  /** The setup notes the person gives the agent (test data, what to know about the environment). */
  notesChars: 4000,
} as const

/** Queued (made, its first execution not begun), Running, Finished (every execution had its turn), Stopped (Stop, the kill switch, the run ended), Failed. */
export const TEST_AGENT_RUN_STATUSES = ['queued', 'running', 'finished', 'stopped', 'failed'] as const
export type TestAgentRunStatus = (typeof TEST_AGENT_RUN_STATUSES)[number]

/** Why an agent run stopped or failed: a person pressed Stop, the kill switch, the run left In progress, a limit, the AI connection, the person who started it lost the right to record (or their account), the runner, a limit of the organisation's plan, a budget in money, or its turn. */
export const TEST_AGENT_RUN_ERRORS = ['stopped', 'feature_disabled', 'project_read_only', 'run_not_in_progress', 'run_cost_limit', 'agent_not_ready', 'not_allowed', 'runner_unavailable', 'lost', 'turn_failed', 'production_environment', 'running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended'] as const
export type TestAgentRunError = (typeof TEST_AGENT_RUN_ERRORS)[number]

/**
 * The names of the evidence files a test agent turn makes on the runner (TST-4.1, `@nexgile/shared/specs/test-execution-runner`):
 * its recordings (`recording.webm`, `recording-2.gif`, … at most 5) and its final screenshot.
 */
export const TEST_AGENT_EVIDENCE_NAME_PATTERN = /^(recording(-[2-9])?\.(webm|gif)|final-screenshot\.(png|jpg))$/
/** Evidence files one turn names in `record_test_result` (5 recordings and the final screenshot). */
export const TEST_AGENT_EVIDENCE_PER_TURN = 6

/** An environment name of `.nexgile/browser.json` (BRW-12): the agent types fill names of its accounts. */
export const TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/

/**
 * `POST …/test-runs/:runId/agent-run`: the executions to run (default: every Untested one, by case number), the test
 * environment's address (http or https; its host must be on the organisation's network allow-list, 422
 * `host_not_allowed`), the environment of `.nexgile/browser.json` whose test accounts the agent may sign in with, and
 * setup notes. At most `TEST_AGENT_LIMITS.executionsPerRun` executions.
 */
export const StartTestAgentRunBody = z.strictObject({
  executionIds: RunIdsOf(TEST_AGENT_LIMITS.executionsPerRun).optional(),
  environmentUrl: z.string().max(TEST_AGENT_LIMITS.environmentUrlChars * 2),
  browserEnvironment: z.string().max(64).optional(),
  notes: Loose(TEST_AGENT_LIMITS.notesChars).optional(),
  /** RUL-8: the person says that the address is a test system; without it 422 `invalid_agent_run`, rule `not_confirmed`. */
  testSystem: z.boolean().optional(),
})
export type StartTestAgentRunBody = z.infer<typeof StartTestAgentRunBody>

/** One agent run of a test run: what it takes, where it stands and what it cost. Never the notes' text in a list. */
export const TestAgentRun = z.strictObject({
  id: Id,
  runId: Id,
  projectId: Id,
  status: z.enum(TEST_AGENT_RUN_STATUSES),
  startedBy: TestPerson.nullable(),
  environmentUrl: z.string().max(TEST_AGENT_LIMITS.environmentUrlChars),
  browserEnvironment: z.string().max(32).nullable(),
  /** The executions it takes, in the order it runs them. */
  executionIds: z.array(Id).max(TEST_AGENT_LIMITS.executionsPerRun),
  /** How many of them had their turn. */
  done: z.number().int().min(0),
  /** The execution whose turn runs now; null before the first and after the last. */
  currentExecutionId: Id.nullable(),
  /** What the turns cost so far, in USD. */
  costUsd: z.number().min(0),
  maxCostUsd: z.number().min(0),
  errorCode: z.enum(TEST_AGENT_RUN_ERRORS).nullable(),
  stoppedBy: TestPerson.nullable(),
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
})
export type TestAgentRun = z.infer<typeof TestAgentRun>

/** The test run's latest agent run (null before the first), and whether the caller may start one now or stop it. */
export const TestAgentRunAnswer = z.strictObject({
  agentRun: TestAgentRun.nullable(),
  mayStart: z.boolean(),
  mayStop: z.boolean(),
  /** What the agent may cost at most when it is started now, in US dollars: for one test case, and for the whole run. Absent when it cannot be started, and from an older server. */
  mostUsd: z.strictObject({ perCase: z.number().min(0), run: z.number().min(0) }).optional(),
})
export type TestAgentRunAnswer = z.infer<typeof TestAgentRunAnswer>

// ---- the test agent's test accounts (#793, ADR 0016 option (c)) ----

/**
 * #793's limits: the cloud's rules for test accounts (RUN-18), which the runner checks again. A key is what a
 * `secret:<key>` of `.nexgile/browser.json` names, without a slash.
 */
export const TEST_ACCOUNT_LIMITS = {
  keyChars: 100,
  valueBytes: 4 * 1024,
  secretsPerProject: 200,
} as const
export const TEST_ACCOUNT_KEY_PATTERN = /^[A-Za-z0-9._-]{1,100}$/
export const TEST_ACCOUNT_DIGEST_PATTERN = /^[0-9a-f]{64}$/

/** A project admin's approval of the content of the agent workspace's `.nexgile/browser.json`: its sha256, who and when. */
export const TestAccountsApproval = z.strictObject({
  digest: z.string().regex(TEST_ACCOUNT_DIGEST_PATTERN),
  approvedBy: TestPerson.nullable(),
  approvedAt: Timestamp,
})
export type TestAccountsApproval = z.infer<typeof TestAccountsApproval>

/** A `secret:<key>` value a project admin set: its key and when, never the value. */
export const TestAccountSecret = z.strictObject({
  key: z.string().regex(TEST_ACCOUNT_KEY_PATTERN),
  updatedBy: TestPerson.nullable(),
  updatedAt: Timestamp,
})
export type TestAccountSecret = z.infer<typeof TestAccountSecret>

/** `GET …/test-accounts`: the approval (null before one), the keys with a value, and whether the caller may change them. */
export const TestAccountsAnswer = z.strictObject({
  approval: TestAccountsApproval.nullable(),
  secrets: z.array(TestAccountSecret).max(TEST_ACCOUNT_LIMITS.secretsPerProject),
  mayManage: z.boolean(),
})
export type TestAccountsAnswer = z.infer<typeof TestAccountsAnswer>

export const TEST_ACCOUNT_SOURCES = ['secret', 'env', 'op', 'vault', 'seed', 'generate', 'literal', 'invalid'] as const
export type TestAccountSource = (typeof TEST_ACCOUNT_SOURCES)[number]

/** One account field as the file names it: where its value comes from and the name the agent types; never a value. */
export const TestAccountsFileField = z.strictObject({
  field: z.enum(['email', 'username', 'password', 'authenticator']),
  source: z.enum(TEST_ACCOUNT_SOURCES),
  /** The ref as written (`secret:staging-admin`, a plain email or user name); null for an entry that is not valid. */
  ref: z.string().max(512).nullable(),
  fillName: z.string().max(200),
})
export type TestAccountsFileField = z.infer<typeof TestAccountsFileField>

const FileText = (max: number) => z.string().max(max)

/** What the agent workspace's `.nexgile/browser.json` allows, as the runner's browser reads it (`specs:testAccountsFile`). */
export const TestAccountsFile = z.strictObject({
  repository: z.string().max(200).nullable(),
  path: FileText(500),
  exists: z.boolean(),
  digest: z.string().regex(TEST_ACCOUNT_DIGEST_PATTERN).optional(),
  errors: z.array(FileText(500)).max(50),
  warnings: z.array(FileText(500)).max(50),
  sites: z.array(FileText(300)).max(200),
  block: z.array(FileText(300)).max(200),
  environments: z
    .array(
      z.strictObject({
        name: z.string().max(32),
        kind: z.enum(['local', 'dev', 'staging', 'preview', 'production']),
        url: FileText(300).optional(),
        sites: z.array(FileText(300)).max(200),
        accounts: z.array(z.strictObject({ name: z.string().max(32), fields: z.array(TestAccountsFileField).max(4) })).max(100),
        siteSignIn: z.boolean(),
      }),
    )
    .max(50),
  commands: z.array(FileText(2048)).max(50),
})
export type TestAccountsFile = z.infer<typeof TestAccountsFile>

/**
 * Where the file stands: `approved` (its digest is the approved one), `not_approved` (no approval yet), `changed` (an
 * approval of an earlier content), `allows_nothing` (no environment, site or vault: nothing to approve, or not valid),
 * `missing` (no checkout has one), `no_repositories` (the project has none, so the agent has no checkout), and
 * `no_agent_workspace` (the project's agent has not started yet: it starts with the first agent job or Run with agent).
 */
export const TEST_ACCOUNTS_FILE_STATES = ['approved', 'not_approved', 'changed', 'allows_nothing', 'missing', 'no_repositories', 'no_agent_workspace'] as const
export type TestAccountsFileState = (typeof TEST_ACCOUNTS_FILE_STATES)[number]

/** `GET …/test-accounts/file`: the file as the agent workspace reads it now (null when there is none to read). */
export const TestAccountsFileAnswer = z.strictObject({
  state: z.enum(TEST_ACCOUNTS_FILE_STATES),
  file: TestAccountsFile.nullable(),
  approval: TestAccountsApproval.nullable(),
})
export type TestAccountsFileAnswer = z.infer<typeof TestAccountsFileAnswer>

/** `PUT …/test-accounts/approval`: the digest of the file the admin reviewed (409 `test_accounts_file_changed` when it changed since). */
export const ApproveTestAccountsBody = z.strictObject({ digest: z.string().regex(TEST_ACCOUNT_DIGEST_PATTERN) })
export type ApproveTestAccountsBody = z.infer<typeof ApproveTestAccountsBody>

/** `PUT …/test-accounts/secrets/:key`: the value (1 to 4 KiB of UTF-8), typed by the agent workspace's browser only. */
export const SetTestAccountSecretBody = z.strictObject({ value: z.string().min(1).max(TEST_ACCOUNT_LIMITS.valueBytes) })
export type SetTestAccountSecretBody = z.infer<typeof SetTestAccountSecretBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const TestAccountSecretParams = z.strictObject({ orgId: Id, projectId: Id, key: z.string().regex(TEST_ACCOUNT_KEY_PATTERN) })
const BugParams = z.strictObject({ orgId: Id, bugId: Id })
const BugWorkItemParams = z.strictObject({ orgId: Id, bugId: Id, workItemId: Id })
const CaseParams = z.strictObject({ orgId: Id, caseId: Id })
const RunParams = z.strictObject({ orgId: Id, runId: Id })
const ExecutionParams = z.strictObject({ orgId: Id, executionId: Id })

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
  ...SPECS_TEST_IMPORT_ROUTES,
  ...SPECS_TEST_DATA_ROUTES,
  ...SPECS_TEST_RULE_ROUTES,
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
  'specs.testCases.executions': defineRoute({
    id: 'specs.testCases.executions',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-cases/:caseId/executions',
    params: CaseParams,
    query: TestPageQuery,
    response: TestCaseExecutionsPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testRuns.list': defineRoute({
    id: 'specs.testRuns.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-runs',
    params: ProjectParams,
    query: TestRunListQuery,
    response: TestRunPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testRuns.create': defineRoute({
    id: 'specs.testRuns.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-runs',
    params: ProjectParams,
    body: CreateTestRunBody,
    response: CreateTestRunAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.testRuns.get': defineRoute({
    id: 'specs.testRuns.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-runs/:runId',
    params: RunParams,
    response: TestRunAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testRuns.update': defineRoute({
    id: 'specs.testRuns.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/test-runs/:runId',
    params: RunParams,
    body: UpdateTestRunBody,
    response: TestRunAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testRuns.delete': defineRoute({
    id: 'specs.testRuns.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/test-runs/:runId',
    params: RunParams,
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.testRuns.addCases': defineRoute({
    id: 'specs.testRuns.addCases',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/cases',
    params: RunParams,
    body: AddTestRunCasesBody,
    response: AddTestRunCasesAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testRuns.start': defineRoute({
    id: 'specs.testRuns.start',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/start',
    params: RunParams,
    response: TestRunAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testRuns.end': defineRoute({
    id: 'specs.testRuns.end',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/end',
    params: RunParams,
    response: EndTestRunAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testRuns.executions': defineRoute({
    id: 'specs.testRuns.executions',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/executions',
    params: RunParams,
    query: TestExecutionListQuery,
    response: TestExecutionPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testRuns.assign': defineRoute({
    id: 'specs.testRuns.assign',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/executions/assign',
    params: RunParams,
    body: AssignTestExecutionsBody,
    response: AssignTestExecutionsAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testRuns.export': defineRoute({
    id: 'specs.testRuns.export',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/export.csv',
    params: RunParams,
    query: SpreadsheetQuery.extend({ /** The clock of the times in the table. Left out, they stay as they are in JSON. */ timeZone: TimeZone.optional() }),
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  // ---- the test agent (TST-4) ----
  'specs.testRuns.agentRunGet': defineRoute({
    id: 'specs.testRuns.agentRunGet',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/agent-run',
    params: RunParams,
    response: TestAgentRunAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testRuns.agentRun': defineRoute({
    id: 'specs.testRuns.agentRun',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/agent-run',
    params: RunParams,
    body: StartTestAgentRunBody,
    response: TestAgentRunAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.testRuns.agentRunStop': defineRoute({
    id: 'specs.testRuns.agentRunStop',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-runs/:runId/agent-run/stop',
    params: RunParams,
    response: TestAgentRunAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  // ---- the test agent's test accounts (#793) ----
  'specs.testAccounts.get': defineRoute({
    id: 'specs.testAccounts.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts',
    params: ProjectParams,
    response: TestAccountsAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testAccounts.file': defineRoute({
    id: 'specs.testAccounts.file',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/file',
    params: ProjectParams,
    response: TestAccountsFileAnswer,
    auth: 'session',
    scope: 'org',
    answerSeconds: 110,
  }),
  'specs.testAccounts.approve': defineRoute({
    id: 'specs.testAccounts.approve',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/approval',
    params: ProjectParams,
    body: ApproveTestAccountsBody,
    response: TestAccountsAnswer,
    auth: 'session',
    scope: 'org',
    answerSeconds: 110,
  }),
  'specs.testAccounts.revoke': defineRoute({
    id: 'specs.testAccounts.revoke',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/approval',
    params: ProjectParams,
    response: TestAccountsAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.testAccounts.setSecret': defineRoute({
    id: 'specs.testAccounts.setSecret',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/secrets/:key',
    params: TestAccountSecretParams,
    body: SetTestAccountSecretBody,
    response: TestAccountsAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.testAccounts.deleteSecret': defineRoute({
    id: 'specs.testAccounts.deleteSecret',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-accounts/secrets/:key',
    params: TestAccountSecretParams,
    response: TestAccountsAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.testExecutions.get': defineRoute({
    id: 'specs.testExecutions.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-executions/:executionId',
    params: ExecutionParams,
    response: TestExecutionAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testExecutions.attachments': defineRoute({
    id: 'specs.testExecutions.attachments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-executions/:executionId/attachments',
    params: ExecutionParams,
    response: AttachmentList,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testExecutions.update': defineRoute({
    id: 'specs.testExecutions.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/test-executions/:executionId',
    params: ExecutionParams,
    body: UpdateTestExecutionBody,
    response: TestExecutionAnswer,
    idempotency: 'supported',
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),

  // ---- bugs (TST-5) ----
  'specs.testBugs.list': defineRoute({
    id: 'specs.testBugs.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-bugs',
    params: ProjectParams,
    query: TestBugListQuery,
    response: TestBugPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testBugs.create': defineRoute({
    id: 'specs.testBugs.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/test-bugs',
    params: ProjectParams,
    body: CreateTestBugBody,
    response: TestBugAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.testBugs.get': defineRoute({
    id: 'specs.testBugs.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId',
    params: BugParams,
    response: TestBugAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testBugs.update': defineRoute({
    id: 'specs.testBugs.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId',
    params: BugParams,
    body: UpdateTestBugBody,
    response: TestBugAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testBugs.delete': defineRoute({
    id: 'specs.testBugs.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId',
    params: BugParams,
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.testBugs.linkWorkItem': defineRoute({
    id: 'specs.testBugs.linkWorkItem',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId/work-items',
    params: BugParams,
    body: LinkTestBugWorkItemBody,
    response: TestBugAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  /**
   * TST-7: **Create regression test**: a Draft case prefilled from the bug (a title ending "stays fixed" for the person
   * to rewrite; the preconditions and steps of the case copy of the execution it was found in, the last step expecting
   * what the bug's description says was expected; one empty step without an execution), linked to the bug and to the
   * criteria of the case it was found in. Answers the new case.
   */
  'specs.testBugs.regressionCase': defineRoute({
    id: 'specs.testBugs.regressionCase',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId/regression-case',
    params: BugParams,
    response: TestCaseAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.testBugs.unlinkWorkItem': defineRoute({
    id: 'specs.testBugs.unlinkWorkItem',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId/work-items/:workItemId',
    params: BugWorkItemParams,
    response: TestBugAnswer,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
  'specs.testBugs.history': defineRoute({
    id: 'specs.testBugs.history',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId/history',
    params: BugParams,
    query: TestPageQuery,
    response: TestBugEventsPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testBugs.comments': defineRoute({
    id: 'specs.testBugs.comments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId/comments',
    params: BugParams,
    query: TestPageQuery,
    response: TestCommentsPage,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testBugs.comment': defineRoute({
    id: 'specs.testBugs.comment',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId/comments',
    params: BugParams,
    body: CreateTestCommentBody,
    response: TestCommentAnswer,
    status: 201,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.testBugs.attachments': defineRoute({
    id: 'specs.testBugs.attachments',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/test-bugs/:bugId/attachments',
    params: BugParams,
    response: AttachmentList,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
} as const
