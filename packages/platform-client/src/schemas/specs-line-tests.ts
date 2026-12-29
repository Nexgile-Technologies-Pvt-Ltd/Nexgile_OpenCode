/**
 * The tests of what an item is done when (WRK-3, docs/specs/tests.md#tests-in-a-work-item): for each line of an item's Done when,
 * the test cases that check it and how they went last.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/line-tests            specs.lineTests.list    tests.read
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/line-tests            specs.lineTests.change  tests.write (links cases to a line, or takes them off)
 *
 * A line is a criterion of the item's spec, whose tests are those the requirements document counts for it, or one of the
 * item's own lines, which is known by its words: it has no number of its own, and a case that was linked to it goes with it when
 * somebody words it anew (`changed` then says that somebody should look whether the case still fits).
 *
 * Only a result of the product itself counts, as in the list of test cases, and a run that was deleted does not. Somebody with a
 * part of the project only gets the number of tests: the runs are the whole project's, so `runs` is false and no result is said.
 *
 * `tried` is what the last cloud run found when an agent tried the line in the running application (CWK-4). It is no test: a line can
 * have both, or one of them. It is said to whoever sees the runs.
 *
 * Who ticked a line is with the item (`ticks` of `WorkItemDetail`, `specs.workItems.tick`): a tick is a person's, with tests or
 * without. `ticked` only says that there is one, and nothing here sets it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CLOUD_RUN_TRY_LIMITS } from './cloud-run-try.ts'
import { Id, Timestamp } from './common.ts'
import { TEST_CASE_KEY_PATTERN, TEST_LIMITS, TEST_RESULTS, TEST_RUN_LIMITS, TESTS_ACTIONS } from './specs-tests.ts'
import { WORK_ITEM_KEY_PATTERN, WORK_ITEM_LIMITS, WORK_ITEM_REF_PATTERN, WorkItemLine } from './specs-work-items.ts'

export const LINE_TEST_LIMITS = {
  /** Items one read names. */
  itemsPerRead: 50,
  /** Tests listed for a line; `counts` has them all. */
  testsPerLine: 50,
  /** Cases one change links or takes off. */
  casesPerChange: 50,
} as const

/**
 * What the tests of a line say together, the worst first: `failed`, `blocked`, `to_check` (the line has other words than
 * when a case was linked to it), `not_run` (no result yet, or Skipped or Invalid), `passed`. `none`: no Active case and no
 * draft; `draft`: only drafts. `hidden`: there are tests, and the person does not see runs.
 */
export const LINE_TEST_STATES = ['none', 'draft', 'failed', 'blocked', 'to_check', 'not_run', 'passed', 'hidden'] as const
export type LineTestState = (typeof LINE_TEST_STATES)[number]

/** A test case of a line, with its last result on the product. */
export const LineTest = z.strictObject({
  id: Id,
  key: z.string().regex(TEST_CASE_KEY_PATTERN),
  title: z.string().max(TEST_LIMITS.titleChars * 4),
  status: z.enum(['active', 'draft']),
  /** The line had other words when the case was linked to it. */
  changed: z.boolean(),
  /** Null: never run, or the person does not see runs. */
  last: z
    .strictObject({
      result: z.enum(TEST_RESULTS),
      finishedAt: Timestamp.nullable(),
      executionId: Id,
      runId: Id,
      runName: z.string().max(TEST_RUN_LIMITS.nameChars * 4),
      /** Where it ran, and in which version, as the run says it ("Staging, 2.4.1"); empty when it does not. */
      environment: z.string().max(TEST_RUN_LIMITS.environmentChars * 4),
      /** How many files of evidence it has. */
      evidence: z.number().int().min(0),
    })
    .nullable(),
})
export type LineTest = z.infer<typeof LineTest>

export const LineTestCounts = z.strictObject({
  /** The Active cases, the number that the tests area and the requirements document show. */
  active: z.number().int().min(0),
  drafts: z.number().int().min(0),
  /** Of the Active ones: */
  failed: z.number().int().min(0),
  blocked: z.number().int().min(0),
  toCheck: z.number().int().min(0),
  notRun: z.number().int().min(0),
  passed: z.number().int().min(0),
})
export type LineTestCounts = z.infer<typeof LineTestCounts>

/** Whether the line held when a cloud run's change was tried out last in the running application (`cloud-run-try.ts`). */
export const LineTried = z.strictObject({
  result: z.enum(['holds', 'does_not_hold']),
  /** What the agent did and saw. */
  sentence: z.string().min(1).max(CLOUD_RUN_TRY_LIMITS.sentenceChars),
  at: Timestamp,
  /** The cloud run, whose page shows it. */
  runId: Id,
  /** Only the item's part of a criterion that other items do the rest of: the whole criterion may still not hold (`parts` of the question). */
  part: z.literal(true).optional(),
})
export type LineTried = z.infer<typeof LineTried>

export const LineTests = z.strictObject({
  /** The criterion's id in the item's spec; null for a line of the item's own. */
  criterion: z.string().max(32).nullable(),
  /** The line's words now; null for a criterion that its document no longer has. */
  text: z.string().max(4000).nullable(),
  state: z.enum(LINE_TEST_STATES),
  /** A person ticked the line in these words (`specs.workItems.tick`). */
  ticked: z.boolean(),
  counts: LineTestCounts,
  /** The Active ones first, each by its number. */
  tests: z.array(LineTest).max(LINE_TEST_LIMITS.testsPerLine),
  /**
   * Null: no run tried it, nobody could, a change was asked for or made since, the line has other words now, or the pull request was closed
   * without being merged. Absent from an older server.
   */
  tried: LineTried.nullable().optional(),
})
export type LineTests = z.infer<typeof LineTests>

export const ItemLineTests = z.strictObject({
  itemId: Id,
  key: z.string().regex(WORK_ITEM_KEY_PATTERN),
  /** Its own lines, then the criteria, in the order of the item. */
  lines: z.array(LineTests).max(WORK_ITEM_LIMITS.acceptanceLines + WORK_ITEM_LIMITS.requirementIds),
})
export type ItemLineTests = z.infer<typeof ItemLineTests>

const Item = z.string().regex(WORK_ITEM_REF_PATTERN, { message: 'must be a work item key such as NEX-12 or a work item id' })

export const LineTestsQuery = z.strictObject({
  /** An app of before knows no `part` of what was tried, so it is asked for; without it such a line has no `tried`. */
  parts: z.literal('true').optional(),
  item: z.preprocess((v) => (v === undefined || Array.isArray(v) ? v : [v]), z.array(Item).min(1).max(LINE_TEST_LIMITS.itemsPerRead)),
})

export const LineTestsAnswer = z.strictObject({
  /** The items that were asked for; one that is not in the project is left out. */
  items: z.array(ItemLineTests).max(LINE_TEST_LIMITS.itemsPerRead),
  /** Whether results are said: false for somebody with a part of the project. */
  runs: z.boolean(),
  /** The caller's `tests.*` actions on the project. */
  allowed: z.array(z.enum(TESTS_ACTIONS)).max(TESTS_ACTIONS.length),
})
export type LineTestsAnswer = z.infer<typeof LineTestsAnswer>

const Cases = z
  .array(z.string().refine((v) => TEST_CASE_KEY_PATTERN.test(v) || Id.safeParse(v).success, { message: 'must be a test case key such as TC-12 or a test case id' }))
  .max(LINE_TEST_LIMITS.casesPerChange)

export const ChangeLineTestsBody = z
  .strictObject({
    item: Item,
    line: WorkItemLine,
    /** Cases to link to the line; one that is linked already stays as it is. */
    add: Cases.optional(),
    /** Cases to take off the line; one that is not linked is left out. */
    remove: Cases.optional(),
    /** As in the question for the lines. */
    parts: z.literal(true).optional(),
  })
  .refine((b) => (b.add?.length ?? 0) + (b.remove?.length ?? 0) > 0, { message: 'must name a test case to add or to remove' })
export type ChangeLineTestsBody = z.input<typeof ChangeLineTestsBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_LINE_TEST_ROUTES = {
  'specs.lineTests.list': defineRoute({
    id: 'specs.lineTests.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/line-tests',
    params: ProjectParams,
    query: LineTestsQuery,
    response: LineTestsAnswer,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.lineTests.change': defineRoute({
    id: 'specs.lineTests.change',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/line-tests',
    params: ProjectParams,
    body: ChangeLineTestsBody,
    // the item with its tests as they are after the change
    response: LineTestsAnswer,
    idempotency: { refuse: 'linking a case twice links it once' },
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
  }),
} as const
