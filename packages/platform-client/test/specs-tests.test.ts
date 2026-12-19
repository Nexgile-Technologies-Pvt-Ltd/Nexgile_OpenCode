/** TST-1: the test case schemas, limits and helpers of `schemas/specs-tests.ts`. */
import { describe, expect, test } from 'bun:test'
import {
  BulkTestCasesBody,
  checkTestCaseFields,
  CreateTestCaseBody,
  CreateTestCommentBody,
  criterionRef,
  parseCriterionRef,
  ROUTES,
  TEST_CASE_KEY_PATTERN,
  TEST_LIMITS,
  TestCaseListQuery,
  testCaseKey,
  UpdateTestCaseBody,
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

describe('SPECS_TESTS_ROUTES', () => {
  const ids = Object.keys(ROUTES).filter((id) => id.startsWith('specs.testCases.'))

  test('eleven routes, in ROUTES', () => {
    expect(ids.sort()).toEqual(['specs.testCases.attachments', 'specs.testCases.bulk', 'specs.testCases.comment', 'specs.testCases.comments', 'specs.testCases.create', 'specs.testCases.criteria', 'specs.testCases.delete', 'specs.testCases.get', 'specs.testCases.history', 'specs.testCases.list', 'specs.testCases.update'])
  })

  test('reads take specs:read, writes specs:write, and delete a session only', () => {
    for (const id of ids) {
      const r = ROUTES[id as keyof typeof ROUTES] as { method: string; auth: string; scopes?: readonly string[] }
      if (id === 'specs.testCases.delete') expect(r.auth).toBe('session')
      else expect(r.scopes).toEqual([r.method === 'GET' ? 'specs:read' : 'specs:write'])
    }
  })
})
