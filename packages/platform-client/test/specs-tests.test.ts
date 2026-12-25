/** TST-1, TST-3 and TST-5: the test case, test run and bug schemas, limits and helpers of `schemas/specs-tests.ts`. */
import { describe, expect, test } from 'bun:test'
import {
  AddTestRunCasesBody,
  AssignTestExecutionsBody,
  BulkTestCasesBody,
  checkResultComment,
  checkTestCaseFields,
  checkTestBugFields,
  checkTestRunFields,
  CreateTestBugBody,
  CreateTestRunBody,
  CreateTestCaseBody,
  CreateTestCommentBody,
  criterionRef,
  LinkTestBugWorkItemBody,
  parseCriterionRef,
  resultNeedsComment,
  ROUTES,
  TEST_BUG_CASE_ORIGINS,
  TEST_BUG_KEY_PATTERN,
  TEST_BUG_LIMITS,
  TEST_BUG_STATUSES,
  TEST_CASE_KEY_PATTERN,
  TEST_LIMITS,
  TEST_RESULTS,
  TEST_RUN_LIMITS,
  TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN,
  TEST_AGENT_EVIDENCE_NAME_PATTERN,
  TEST_AGENT_LIMITS,
  TEST_AGENT_RUN_ERRORS,
  TEST_AGENT_RUN_STATUSES,
  StartTestAgentRunBody,
  TestAgentRun,
  TestAgentRunAnswer,
  TestBugCase,
  TestBugListQuery,
  TestCaseBug,
  testBugKey,
  testBugTitle,
  TestCaseListQuery,
  testCaseKey,
  TestExecutionListQuery,
  TestRunListQuery,
  UpdateTestBugBody,
  UpdateTestCaseBody,
  UpdateTestExecutionBody,
  UpdateTestRunBody,
} from '../src/index.ts'

const step = { action: 'Open the cart', expected: 'The cart shows 2 items' }

describe('TEST_LIMITS', () => {
  test('are the story numbers', () => {
    expect(TEST_LIMITS).toMatchObject({ casesPerProject: 5000, titleChars: 300, descriptionChars: 20_000, preconditionsChars: 20_000, stepsPerCase: 50, stepChars: 4000, labelsPerCase: 20, workItemsPerCase: 50, criteriaPerCase: 100, criterionIdChars: 32, attachmentsPerCase: 20, bulkIds: 100, pageMax: 100 })
  })
})

describe('keys and criterion references', () => {
  test('TC-<n> keys', () => {
    expect(testCaseKey(12)).toBe('TC-12')
    for (const ok of ['TC-1', 'TC-999999999']) expect(TEST_CASE_KEY_PATTERN.test(ok)).toBe(true)
    for (const bad of ['TC-0', 'TC-01', 'tc-1', 'TC-', 'TC-1234567890', 'NEX-1', 'TC-1 ']) expect(TEST_CASE_KEY_PATTERN.test(bad)).toBe(false)
  })

  test('<spec slug>:<criterion id>', () => {
    expect(criterionRef('cart', '2.3')).toBe('cart:2.3')
    expect(parseCriterionRef('cart:2.3')).toEqual({ specSlug: 'cart', criterionId: '2.3' })
    expect(parseCriterionRef('sign-in-links:AC-1.2')).toEqual({ specSlug: 'sign-in-links', criterionId: 'AC-1.2' })
    // the criterion id is the rest, colons included (SPC-10's form)
    expect(parseCriterionRef('cart:a:b')).toEqual({ specSlug: 'cart', criterionId: 'a:b' })
    for (const bad of ['cart', ':2.3', 'cart:', 'Cart:2.3', 'cart:.2', `cart:${'1'.repeat(33)}`, `${'a'.repeat(65)}:1`, 'cart:2 3']) expect(parseCriterionRef(bad)).toBeNull()
    expect(parseCriterionRef(`cart:${'1'.repeat(32)}`)).not.toBeNull()
  })
})

describe('checkTestCaseFields', () => {
  test('a good case has no problem', () => {
    expect(checkTestCaseFields({ title: 'Checkout with two items', description: '# Why\n\nIt pays.', preconditions: '', steps: [step, step] })).toEqual([])
  })

  test('no title, a blank title, no step', () => {
    expect(checkTestCaseFields({ title: '', steps: [step] })).toEqual([{ field: 'body.title', rule: 'required' }])
    expect(checkTestCaseFields({ title: '   ', steps: [step] })).toEqual([{ field: 'body.title', rule: 'required' }])
    expect(checkTestCaseFields({ title: 'T', steps: [] })).toEqual([{ field: 'body.steps', rule: 'min_items' }])
  })

  test('the title: 300 characters, counted as people count them, on one line', () => {
    expect(checkTestCaseFields({ title: 'a'.repeat(300) })).toEqual([])
    expect(checkTestCaseFields({ title: 'a'.repeat(301) })).toEqual([{ field: 'body.title', rule: 'max_chars', max: 300 }])
    // emoji and other scripts are one character each
    expect(checkTestCaseFields({ title: '🧪'.repeat(300) })).toEqual([])
    expect(checkTestCaseFields({ title: 'テスト'.repeat(100) })).toEqual([])
    expect(checkTestCaseFields({ title: 'two\nlines' })).toEqual([{ field: 'body.title', rule: 'single_line' }])
    expect(checkTestCaseFields({ title: 'bell\u0007' })).toEqual([{ field: 'body.title', rule: 'control_characters' }])
  })

  test('description and preconditions: 20,000 characters, line breaks and tabs allowed', () => {
    expect(checkTestCaseFields({ description: 'x'.repeat(20_000), preconditions: 'line\n\tindented' })).toEqual([])
    expect(checkTestCaseFields({ description: 'x'.repeat(20_001) })).toEqual([{ field: 'body.description', rule: 'max_chars', max: 20_000 }])
    expect(checkTestCaseFields({ preconditions: 'x'.repeat(20_001) })).toEqual([{ field: 'body.preconditions', rule: 'max_chars', max: 20_000 }])
  })

  test('steps: 1 to 50, each action and expected result 1 to 4,000 characters', () => {
    expect(checkTestCaseFields({ steps: Array.from({ length: 50 }, () => step) })).toEqual([])
    expect(checkTestCaseFields({ steps: Array.from({ length: 51 }, () => step) })).toEqual([{ field: 'body.steps', rule: 'max_items', max: 50 }])
    expect(checkTestCaseFields({ steps: [{ action: 'a'.repeat(4000), expected: 'b'.repeat(4000) }] })).toEqual([])
    expect(checkTestCaseFields({ steps: [step, { action: 'a'.repeat(4001), expected: '' }] })).toEqual([
      { field: 'body.steps.1.action', rule: 'max_chars', max: 4000 },
      { field: 'body.steps.1.expected', rule: 'required' },
    ])
  })
})

describe('the route bodies', () => {
  test('create: a missing title or steps reach the handler as empty (its 422 names the field); status, links and labels are optional', () => {
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step] }).success).toBe(true)
    expect(CreateTestCaseBody.parse({ steps: [step] }).title).toBe('')
    expect(CreateTestCaseBody.parse({ title: 'T' }).steps).toEqual([])
    expect(checkTestCaseFields(CreateTestCaseBody.parse({}))).toEqual([
      { field: 'body.title', rule: 'required' },
      { field: 'body.steps', rule: 'min_items' },
    ])
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step], status: 'active', labels: ['smoke'], workItems: ['NEX-1'], criteria: ['cart:2.3'] }).success).toBe(true)
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step], status: 'done' }).success).toBe(false)
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step], extra: 1 }).success).toBe(false)
  })

  test("create: the binder's checks are wide, so an over-long field reaches the handler's 422", () => {
    expect(CreateTestCaseBody.safeParse({ title: 'a'.repeat(301), steps: [{ action: 'a'.repeat(4001), expected: 'b' }] }).success).toBe(true)
  })

  test('create: a label, a work item or a criterion named twice is refused', () => {
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step], labels: ['Smoke', 'smoke'] }).success).toBe(false)
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step], workItems: ['NEX-1', 'nex-1'] }).success).toBe(false)
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step], criteria: ['cart:1', 'cart:1'] }).success).toBe(false)
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step], labels: Array.from({ length: 21 }, (_, i) => `l${i}`) }).success).toBe(false)
    expect(CreateTestCaseBody.safeParse({ title: 'T', steps: [step], criteria: ['not a criterion'] }).success).toBe(false)
  })

  test('update: version and at least one field', () => {
    expect(UpdateTestCaseBody.safeParse({ version: 1, status: 'active' }).success).toBe(true)
    expect(UpdateTestCaseBody.safeParse({ version: 1 }).success).toBe(false)
    expect(UpdateTestCaseBody.safeParse({ status: 'active' }).success).toBe(false)
    expect(UpdateTestCaseBody.safeParse({ version: 1, defaultAssigneeId: null }).success).toBe(true)
  })

  test('bulk: 1 to 100 ids and one change; delete goes alone', () => {
    const id = '01a2273d-97a2-7000-9e62-918f72541c01'
    expect(BulkTestCasesBody.safeParse({ ids: [id], status: 'active' }).success).toBe(true)
    expect(BulkTestCasesBody.safeParse({ ids: [id] }).success).toBe(false)
    expect(BulkTestCasesBody.safeParse({ ids: [], status: 'active' }).success).toBe(false)
    expect(BulkTestCasesBody.safeParse({ ids: Array.from({ length: 101 }, () => id), status: 'active' }).success).toBe(false)
    expect(BulkTestCasesBody.safeParse({ ids: [id], delete: true }).success).toBe(true)
    expect(BulkTestCasesBody.safeParse({ ids: [id], delete: true, status: 'active' }).success).toBe(false)
  })

  test('list: filters and grouping; groupBy none and 50 a page by default', () => {
    expect(TestCaseListQuery.parse({})).toEqual({ groupBy: 'none', limit: 50 })
    expect(TestCaseListQuery.safeParse({ assignee: 'me', groupBy: 'label', limit: '100', criterion: 'cart:2.3', workItem: 'NEX-12', q: 'TC-2' }).success).toBe(true)
    expect(TestCaseListQuery.safeParse({ limit: '101' }).success).toBe(false)
    expect(TestCaseListQuery.safeParse({ groupBy: 'priority' }).success).toBe(false)
    expect(TestCaseListQuery.safeParse({ assignee: 'someone' }).success).toBe(false)
  })

  test('comment: 4,000 characters, not blank', () => {
    expect(CreateTestCommentBody.safeParse({ body: 'Looks right' }).success).toBe(true)
    expect(CreateTestCommentBody.safeParse({ body: '   ' }).success).toBe(false)
    expect(CreateTestCommentBody.safeParse({ body: 'x'.repeat(4001) }).success).toBe(false)
  })
})

describe('TST-3: test runs', () => {
  const id = '01a2273d-97a2-7000-9e62-918f72541c01'
  const other = '01a2273d-97a2-7000-9e62-918f72541c02'

  test('a comment is needed for every result but Pass and Untested', () => {
    expect(TEST_RESULTS.filter(resultNeedsComment)).toEqual(['fail', 'blocked', 'skipped', 'invalid'])
  })

  test("a result's comment: 10,000 characters (code points), line breaks and tabs but no other control character", () => {
    expect(checkResultComment('Fails on step 2:\n\tthe total is 0')).toBeNull()
    expect(checkResultComment('😀'.repeat(TEST_RUN_LIMITS.commentChars))).toBeNull()
    expect(checkResultComment('x'.repeat(TEST_RUN_LIMITS.commentChars + 1))).toEqual({ field: 'body.comment', rule: 'max_chars', max: 10_000 })
    expect(checkResultComment('bell\u0007')).toEqual({ field: 'body.comment', rule: 'control_characters' })
  })

  test("a run's name: required, one line, 200 characters; the environment may be empty", () => {
    expect(checkTestRunFields({ name: 'Release 2.4 — 回归 ✅', environment: '' })).toEqual([])
    expect(checkTestRunFields({ name: '   ' })).toEqual([{ field: 'body.name', rule: 'required' }])
    expect(checkTestRunFields({ name: 'a\nb' })).toEqual([{ field: 'body.name', rule: 'single_line' }])
    expect(checkTestRunFields({ name: 'n'.repeat(201), environment: 'e'.repeat(201) })).toEqual([
      { field: 'body.name', rule: 'max_chars', max: 200 },
      { field: 'body.environment', rule: 'max_chars', max: 200 },
    ])
  })

  test('create: a missing name reaches the handler as empty; ids at most 500 and never twice', () => {
    expect(CreateTestRunBody.parse({}).name).toBe('')
    expect(CreateTestRunBody.parse({ name: 'R' }).caseIds).toEqual([])
    expect(CreateTestRunBody.safeParse({ name: 'R', caseIds: [id, id] }).success).toBe(false)
    expect(CreateTestRunBody.safeParse({ name: 'R', caseIds: Array.from({ length: 501 }, (_, i) => `01a2273d-97a2-7000-9e62-${String(i).padStart(12, '0')}`) }).success).toBe(false)
    expect(CreateTestRunBody.safeParse({ name: 'R', caseIds: [id], skipInactive: true, testerId: null, testers: [{ caseId: id, testerId: other }] }).success).toBe(true)
    expect(CreateTestRunBody.safeParse({ name: 'R', extra: 1 }).success).toBe(false)
  })

  test('update, add, assign: their required fields', () => {
    expect(UpdateTestRunBody.safeParse({ version: 1 }).success).toBe(false)
    expect(UpdateTestRunBody.safeParse({ version: 1, ownerId: other }).success).toBe(true)
    expect(AddTestRunCasesBody.safeParse({ caseIds: [] }).success).toBe(false)
    expect(AssignTestExecutionsBody.safeParse({ ids: [id] }).success).toBe(false)
    expect(AssignTestExecutionsBody.safeParse({ ids: [id], testerId: null }).success).toBe(true)
  })

  test('a result: version and a change; startedAt alone is not one', () => {
    expect(UpdateTestExecutionBody.safeParse({ version: 1, result: 'pass' }).success).toBe(true)
    expect(UpdateTestExecutionBody.safeParse({ version: 1, startedAt: '2026-12-19T10:00:00.000Z' }).success).toBe(false)
    expect(UpdateTestExecutionBody.safeParse({ version: 1, result: 'passed' }).success).toBe(false)
    expect(UpdateTestExecutionBody.safeParse({ version: 1, testerId: null }).success).toBe(true)
  })

  test('the lists: their filters and defaults', () => {
    expect(TestRunListQuery.parse({})).toEqual({ limit: 50 })
    expect(TestRunListQuery.safeParse({ status: 'completed', owner: 'me', createdAfter: '2026-12-01T00:00:00.000Z' }).success).toBe(true)
    expect(TestRunListQuery.safeParse({ status: 'done' }).success).toBe(false)
    expect(TestExecutionListQuery.parse({})).toEqual({ groupBy: 'none', limit: 100 })
    expect(TestExecutionListQuery.safeParse({ tester: 'none', result: 'fail', groupBy: 'tester', q: 'TC-3' }).success).toBe(true)
    expect(TestExecutionListQuery.safeParse({ groupBy: 'status' }).success).toBe(false)
  })
})

describe('TST-5: bugs', () => {
  test('keys and limits', () => {
    expect(testBugKey(3)).toBe('BUG-3')
    expect(TEST_BUG_KEY_PATTERN.test('BUG-3')).toBe(true)
    for (const k of ['BUG-0', 'BUG-03', 'bug-3', 'BUG-1234567890', 'TC-3']) expect(TEST_BUG_KEY_PATTERN.test(k)).toBe(false)
    expect(TEST_BUG_LIMITS).toMatchObject({ bugsPerProject: 20_000, titleChars: 300, descriptionChars: 20_000, declinedReasonChars: 2000, workItemsPerBug: 20, attachmentsPerBug: 20, evidencePerBug: 10, agentBugsPerTurn: 10 })
  })

  test("the title shown: its own, else the description's first line without a heading or list marker, one line, 300 characters", () => {
    expect(testBugTitle({ title: ' Own title ', description: 'x' })).toBe('Own title')
    expect(testBugTitle({ title: '', description: '\n\n## Checkout\ttotal   is wrong\nmore' })).toBe('Checkout total is wrong')
    expect(testBugTitle({ title: '   ', description: '- The cart forgets 🐞' })).toBe('The cart forgets 🐞')
    expect([...testBugTitle({ title: '', description: '🐞'.repeat(400) })]).toHaveLength(300)
    expect(testBugTitle({ title: '', description: '   ' })).toBe('')
    // without the marks of Markdown: a title is shown as plain words
    expect(testBugTitle({ title: '', description: 'The service answers **200** with no `password`, see [the log](https://x.test/a_(1)) of __today__' })).toBe('The service answers 200 with no password, see the log of today')
    expect(testBugTitle({ title: '', description: '```sh\ncurl /cart\n```' })).toBe('curl /cart')
    // what only looks like a mark stays, and so does a title somebody wrote
    expect(testBugTitle({ title: '', description: '2 ** 3 is not a ** b, [x] and snake__case' })).toBe('2 ** 3 is not a ** b, [x] and snake__case')
    expect(testBugTitle({ title: 'Own **title**', description: 'x' })).toBe('Own **title**')
  })

  test('the fields: a description is required (20,000 code points), a title one line of 300, a reason 2,000', () => {
    expect(checkTestBugFields({ description: 'x' })).toEqual([])
    expect(checkTestBugFields({ description: '   ' })[0]).toMatchObject({ field: 'body.description', rule: 'required' })
    expect(checkTestBugFields({ description: '🐞'.repeat(20_000) })).toEqual([])
    expect(checkTestBugFields({ description: 'x'.repeat(20_001) })[0]).toMatchObject({ field: 'body.description' })
    expect(checkTestBugFields({ description: 'x', title: 'two\nlines' })[0]).toMatchObject({ field: 'body.title' })
    expect(checkTestBugFields({ description: 'x', title: 'x'.repeat(301) })[0]).toMatchObject({ field: 'body.title' })
    expect(checkTestBugFields({ declinedReason: 'x'.repeat(2001) }, 'body.fileBug')[0]).toMatchObject({ field: 'body.fileBug.declinedReason' })
  })

  test('the bodies: create needs a description field; update a version and a change; promote names one work item or create', () => {
    expect(CreateTestBugBody.safeParse({ description: 'x' }).success).toBe(true)
    expect(CreateTestBugBody.safeParse({}).success).toBe(false)
    expect(CreateTestBugBody.safeParse({ description: 'x', runId: 'nope' }).success).toBe(false)
    expect(UpdateTestBugBody.safeParse({ version: 1 }).success).toBe(false)
    expect(UpdateTestBugBody.safeParse({ version: 1, status: 'declined', declinedReason: 'Works as designed' }).success).toBe(true)
    expect(UpdateTestBugBody.safeParse({ version: 1, status: 'closed' }).success).toBe(false)
    expect(LinkTestBugWorkItemBody.safeParse({ workItem: 'NEX-12' }).success).toBe(true)
    expect(LinkTestBugWorkItemBody.safeParse({ workItem: '01900000-0000-7000-8000-000000000001' }).success).toBe(true)
    expect(LinkTestBugWorkItemBody.safeParse({ create: true }).success).toBe(true)
    expect(LinkTestBugWorkItemBody.safeParse({ workItem: 'NEX-12', create: true }).success).toBe(false)
    expect(LinkTestBugWorkItemBody.safeParse({}).success).toBe(false)
    expect(LinkTestBugWorkItemBody.safeParse({ create: false }).success).toBe(false)
    expect(UpdateTestExecutionBody.safeParse({ version: 1, result: 'fail', comment: 'x', fileBug: { description: 'x' } }).success).toBe(true)
    expect(UpdateTestExecutionBody.safeParse({ version: 1, fileBug: { title: 'x' } }).success).toBe(false)
  })

  test('the list: filters by status, assignee (an id, me, none), reporter, run; 50 a page', () => {
    expect(TestBugListQuery.parse({})).toEqual({ limit: 50 })
    expect(TestBugListQuery.safeParse({ status: 'planned', assignee: 'none', reporter: 'me', q: 'BUG-3' }).success).toBe(true)
    expect(TestBugListQuery.safeParse({ assignee: 'nobody' }).success).toBe(false)
    expect(TestBugListQuery.safeParse({ reporter: 'none' }).success).toBe(false)
    expect(TestBugListQuery.safeParse({ limit: 101 }).success).toBe(false)
  })

  test('twelve routes (TST-7 adds regressionCase): reads take specs:read, writes specs:write, delete a session only; create, promote, comment and Create regression test take an Idempotency-Key', () => {
    const ids = Object.keys(ROUTES).filter((id) => id.startsWith('specs.testBugs.'))
    expect(ids.sort()).toEqual(['attachments', 'comment', 'comments', 'create', 'delete', 'get', 'history', 'linkWorkItem', 'list', 'regressionCase', 'unlinkWorkItem', 'update'].map((x) => `specs.testBugs.${x}`))
    for (const id of ids) {
      const r = ROUTES[id as keyof typeof ROUTES] as { method: string; auth: string; scopes?: readonly string[]; idempotency?: string }
      if (id === 'specs.testBugs.delete') expect(r.auth).toBe('session')
      else expect(r.scopes).toEqual([r.method === 'GET' ? 'specs:read' : 'specs:write'])
      expect(r.idempotency === 'supported').toBe(['specs.testBugs.create', 'specs.testBugs.linkWorkItem', 'specs.testBugs.comment', 'specs.testBugs.regressionCase'].includes(id))
    }
  })
})

describe('TST-7: regression tests from bugs', () => {
  const id = '01a28d88-8345-71d6-8b52-ac338e9add21'
  const at = '2026-12-19T10:00:00.000Z'

  test('a case lists the bugs it guards against with the four bug statuses; a bug lists its cases with how each came', () => {
    expect(TestCaseBug.shape.status.options).toEqual([...TEST_BUG_STATUSES])
    expect(TestCaseBug.parse({ id, key: 'BUG-4', title: 'Dark mode 🌙', status: 'resolved', deleted: false }).key).toBe('BUG-4')
    for (const key of ['BUG-0', 'TC-4', 'bug-4']) expect(TestCaseBug.safeParse({ id, key, title: 'x', status: 'resolved', deleted: false }).success).toBe(false)
    expect(TEST_BUG_CASE_ORIGINS).toEqual(['created', 'agent'])
    const c = { id, key: 'TC-7', title: 'Dark mode stays fixed', status: 'draft' as const, origin: 'created' as const, deleted: false, linkedAt: at }
    expect(TestBugCase.parse(c)).toEqual(c)
    expect(TestBugCase.safeParse({ ...c, origin: 'mcp' }).success).toBe(false)
    expect(TestBugCase.safeParse({ ...c, key: 'BUG-7' }).success).toBe(false)
    expect(TestBugCase.safeParse({ ...c, extra: 1 }).success).toBe(false)
    expect(TEST_BUG_LIMITS).toMatchObject({ casesPerBug: 50, bugsListedPerCase: 100 })
  })

  test('Create regression test: POST on the bug, 201 with the new case, specs:write, an Idempotency-Key, and no body', () => {
    const r = ROUTES['specs.testBugs.regressionCase']
    expect([r.method, r.path, r.status, r.auth, r.scopes, r.idempotency]).toEqual(['POST', '/api/v1/orgs/:orgId/test-bugs/:bugId/regression-case', 201, 'session_or_token', ['specs:write'], 'supported'])
    expect('body' in r && r.body !== undefined).toBe(false)
  })
})

describe('SPECS_TESTS_ROUTES', () => {
  const ids = Object.keys(ROUTES).filter((id) => id.startsWith('specs.testCases.') || id.startsWith('specs.testCaseRules.') || id.startsWith('specs.testRuns.') || id.startsWith('specs.testExecutions.'))

  test('thirty-nine routes, in ROUTES', () => {
    expect(ids.sort()).toEqual([
      'specs.testCaseRules.decide',
      'specs.testCaseRules.find',
      'specs.testCaseRules.link',
      'specs.testCaseRules.list',
      'specs.testCaseRules.ofCase',
      'specs.testCaseRules.unlink',
      'specs.testCases.attachments',
      'specs.testCases.bulk',
      'specs.testCases.comment',
      'specs.testCases.comments',
      'specs.testCases.create',
      'specs.testCases.criteria',
      'specs.testCases.delete',
      'specs.testCases.executions',
      'specs.testCases.get',
      'specs.testCases.history',
      'specs.testCases.import',
      'specs.testCases.importTools',
      'specs.testCases.list',
      'specs.testCases.update',
      'specs.testExecutions.attachments',
      'specs.testExecutions.get',
      'specs.testExecutions.update',
      'specs.testRuns.addCases',
      'specs.testRuns.agentRun',
      'specs.testRuns.agentRunGet',
      'specs.testRuns.agentRunStop',
      'specs.testRuns.assign',
      'specs.testRuns.create',
      'specs.testRuns.delete',
      'specs.testRuns.end',
      'specs.testRuns.executions',
      'specs.testRuns.export',
      'specs.testRuns.exportCases',
      'specs.testRuns.get',
      'specs.testRuns.importResults',
      'specs.testRuns.list',
      'specs.testRuns.start',
      'specs.testRuns.update',
    ])
  })

  test('reads take specs:read, writes specs:write, and the two deletes a session only', () => {
    for (const id of ids) {
      const r = ROUTES[id as keyof typeof ROUTES] as { method: string; auth: string; scopes?: readonly string[] }
      if (id === 'specs.testCases.delete' || id === 'specs.testRuns.delete') expect(r.auth).toBe('session')
      else expect(r.scopes).toEqual([r.method === 'GET' ? 'specs:read' : 'specs:write'])
    }
  })
})

describe('Run with agent (TST-4)', () => {
  const ID = '01a2273d-97a2-7000-9e62-918f72541cb1'
  const agentRun = {
    id: ID,
    runId: ID,
    projectId: ID,
    status: 'running',
    startedBy: { id: ID, name: 'Eddie Editor' },
    environmentUrl: 'https://app.example.test/',
    browserEnvironment: 'staging',
    executionIds: [ID],
    done: 0,
    currentExecutionId: ID,
    costUsd: 0.0123,
    maxCostUsd: 20,
    errorCode: null,
    stoppedBy: null,
    createdAt: '2026-12-19T10:00:00.000Z',
    startedAt: '2026-12-19T10:00:01.000Z',
    finishedAt: null,
  }

  test("the limits are the story's: 10 minutes and 1 USD a turn, 100 executions and 20 USD a run, one at a time", () => {
    expect(TEST_AGENT_LIMITS).toMatchObject({ executionTimeoutMs: 600_000, executionMaxCostUsd: 1, executionsPerRun: 100, runMaxCostUsd: 20, activePerProject: 1 })
    expect(TEST_AGENT_RUN_STATUSES).toEqual(['queued', 'running', 'finished', 'stopped', 'failed'])
    expect(TEST_AGENT_RUN_ERRORS).toContain('feature_disabled')
    expect(TEST_AGENT_RUN_ERRORS).toContain('run_cost_limit')
  })

  test('the start body: an address, optional executions (at most 100, no duplicates), an environment name and notes (the route counts their characters)', () => {
    expect(StartTestAgentRunBody.safeParse({ environmentUrl: 'https://app.example.test' }).success).toBe(true)
    expect(StartTestAgentRunBody.safeParse({ environmentUrl: 'https://app.example.test', executionIds: [ID], browserEnvironment: 'staging', notes: 'Use the coupon SAVE10 🎟️' }).success).toBe(true)
    expect(StartTestAgentRunBody.safeParse({}).success).toBe(false)
    // an empty pick is the route's to refuse (422 invalid_agent_run, none_untested), as is a repeated id here
    expect(StartTestAgentRunBody.safeParse({ environmentUrl: 'https://app.example.test', executionIds: [ID, ID] }).success).toBe(false)
    expect(StartTestAgentRunBody.safeParse({ environmentUrl: 'https://app.example.test', executionIds: Array.from({ length: 101 }, (_, i) => `01a2273d-97a2-7000-9e62-${String(i).padStart(12, '0')}`) }).success).toBe(false)
    // notes: 4,000 characters, counted by the route (code points); the schema bounds the bytes it reads
    expect(StartTestAgentRunBody.safeParse({ environmentUrl: 'https://app.example.test', notes: 'x'.repeat(16_001) }).success).toBe(false)
    expect(StartTestAgentRunBody.safeParse({ environmentUrl: 'https://app.example.test', unexpected: true }).success).toBe(false)
  })

  test('names: environments of browser.json, and the evidence files of a turn', () => {
    for (const name of ['staging', 'Prod_2', 'a-b']) expect(TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN.test(name)).toBe(true)
    for (const name of ['', '2fast', 'has space', 'x'.repeat(33), 'ünï']) expect(TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN.test(name)).toBe(false)
    for (const name of ['recording.webm', 'recording-5.gif', 'final-screenshot.png']) expect(TEST_AGENT_EVIDENCE_NAME_PATTERN.test(name)).toBe(true)
    for (const name of ['recording.mov', 'final-screenshot.svg', 'x/recording.webm']) expect(TEST_AGENT_EVIDENCE_NAME_PATTERN.test(name)).toBe(false)
  })

  test('the answer: the latest agent run (or none) and what the caller may do', () => {
    expect(TestAgentRunAnswer.safeParse({ agentRun, mayStart: false, mayStop: true }).success).toBe(true)
    expect(TestAgentRunAnswer.safeParse({ agentRun: null, mayStart: true, mayStop: false }).success).toBe(true)
    expect(TestAgentRun.safeParse({ ...agentRun, status: 'paused' }).success).toBe(false)
    expect(TestAgentRun.safeParse({ ...agentRun, notes: 'never answered' }).success).toBe(false)
  })

  test('the three routes: read with specs:read, start (201, idempotent) and stop with specs:write', () => {
    expect(ROUTES['specs.testRuns.agentRunGet']).toMatchObject({ method: 'GET', path: '/api/v1/orgs/:orgId/test-runs/:runId/agent-run' })
    expect(ROUTES['specs.testRuns.agentRun']).toMatchObject({ method: 'POST', path: '/api/v1/orgs/:orgId/test-runs/:runId/agent-run', status: 201, idempotency: 'supported' })
    expect(ROUTES['specs.testRuns.agentRunStop']).toMatchObject({ method: 'POST', path: '/api/v1/orgs/:orgId/test-runs/:runId/agent-run/stop' })
  })
})
