/** OLD-8: what the pages of test data say of a row, a column, a file and a refusal, and what they send. */
import { describe, expect, test } from 'bun:test'
import {
  PlatformApiError,
  TEST_DATA_COLUMN_KINDS,
  TEST_DATA_COLUMN_RULES,
  TEST_DATA_FAILURES,
  TEST_DATA_LIMITS,
  TEST_DATA_STATES,
  TEST_DATA_USED_BY,
  TEST_DATA_WAYS,
  type TestDataCase,
  type TestDataColumn,
  type TestDataPlan,
  type TestDataRow,
  type TestDataTableFacts,
} from '@nexgile/platform-client'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { en } from '../../../__tests__/fixtures'
import { planWithMore } from '../TestDataSetPage'
import { fileNameOf } from '../RowsOfSet'
import {
  caseText,
  changeRule,
  dataBody,
  dataProblem,
  dayIn,
  FAILURE_KEYS,
  FILE_FAULT_KEYS,
  fileFault,
  firstDecisions,
  foundIn,
  isMoving,
  kindKey,
  linkedColumns,
  moreLike,
  nextLook,
  readColumns,
  RULE_KEYS,
  STATE_KEYS,
  STATE_TONES,
  tableName,
  USED_BY_KEYS,
  WAY_KEYS,
  withRows,
} from '../model'

const t = en
const said = (key: string): boolean => key in LOCALE_REGISTRY.en.messages || `${key}_other` in LOCALE_REGISTRY.en.messages

const row = (number: number, over: Partial<TestDataCase> | null): TestDataRow => ({
  number,
  cells: [`P-${number}`],
  case: over && { rule: 0, outcome: 'then', expected: 'ends', side: 'over', column: 'unpaid since', limit: '60', exception: null, isMore: false, reads: [], ...over },
})

test('every way, state, use, failure, kind and rule has words', () => {
  for (const way of TEST_DATA_WAYS) expect([said(WAY_KEYS[way].name), said(WAY_KEYS[way].text)]).toEqual([true, true])
  for (const state of TEST_DATA_STATES) expect([state, said(STATE_KEYS[state]), STATE_TONES[state] !== undefined]).toEqual([state, true, true])
  for (const one of TEST_DATA_USED_BY) expect(said(USED_BY_KEYS[one])).toBe(true)
  for (const failure of TEST_DATA_FAILURES) expect([failure, said(FAILURE_KEYS[failure])]).toEqual([failure, true])
  for (const kind of TEST_DATA_COLUMN_KINDS) expect([kind, said(kindKey(kind))]).toEqual([kind, true])
  for (const rule of TEST_DATA_COLUMN_RULES) expect([rule, said(RULE_KEYS[rule])]).toEqual([rule, true])
  for (const key of Object.values(FILE_FAULT_KEYS)) expect([key, said(key)]).toEqual([key, true])
})

describe('a set that the server works on', () => {
  test('is looked at again, often at first and then every ten seconds', () => {
    expect(TEST_DATA_STATES.filter(isMoving)).toEqual(['uploading', 'reading', 'working'])
    expect([0, 1, 2, 5, 6, 100].map(nextLook)).toEqual([1_000, 1_500, 2_250, 7_593.75, 10_000, 10_000])
  })
  test('days are counted in UTC, over a leap day', () => {
    const now = Date.parse('2028-02-28T23:30:00Z')
    expect([dayIn(now, 0), dayIn(now, 1), dayIn(now, 2), dayIn(now, 90)]).toEqual(['2028-02-28', '2028-02-29', '2028-03-01', '2028-05-28'])
  })
})

describe('what a row is there for', () => {
  test('in words', () => {
    const words = (over: Partial<TestDataCase>) => caseText(t, row(0, over).case!)
    expect(words({})).toBe('unpaid since just over 60')
    expect(words({ side: 'at' })).toBe('unpaid since on the border, 60')
    expect(words({ side: 'under' })).toBe('unpaid since just under 60')
    expect(words({ side: 'equal', column: 'state', limit: 'closed' })).toBe('state is closed')
    expect(words({ side: 'other', column: 'state', limit: 'closed' })).toBe('state is not closed')
    expect(words({ side: 'other', column: 'date of birth', limit: null })).toBe('date of birth is filled in')
    expect(words({ side: 'empty', column: 'date of birth', limit: null })).toBe('no date of birth')
    expect(words({ side: 'ordinary', column: null, limit: null })).toBe('an ordinary row')
    expect(words({ side: 'at', column: 'date of birth', limit: '80', exception: 0 })).toBe('the exception: date of birth on the border, 80')
    expect(words({ exception: 1, isMore: true })).toBe('one more: the exception: unpaid since just over 60')
    // a name with signs of a page, or of our own strings, stays text
    expect(words({ column: '<b>unpaid</b>', limit: '$t(specs.title)' })).toBe('<b>unpaid</b> just over $t(specs.title)')
  })
  test('the columns that the rules read, each once, days and years apart', () => {
    const reads = (...all: Array<[string, 'days' | 'years' | null]>) => ({ reads: all.map(([column, since]) => ({ column, since, value: '1' })) })
    expect(readColumns([row(0, reads(['unpaid since', 'days'])), row(1, reads(['unpaid since', 'days'], ['birth', 'years'])), row(2, null), row(3, reads(['birth', null]))])).toEqual([
      { key: 'days:unpaid since', column: 'unpaid since', since: 'days' },
      { key: 'years:birth', column: 'birth', since: 'years' },
      { key: ':birth', column: 'birth', since: null },
    ])
    expect(readColumns([])).toEqual([])
  })
  test('"More like" is offered for the chosen row, else for the first one of which the rule says nothing, else for the last', () => {
    const rows = [row(0, {}), row(1, { outcome: 'unknown', expected: null }), row(2, { outcome: 'unknown', expected: null }), row(3, {}), row(4, null)]
    expect(moreLike(rows, new Set())!.number).toBe(1)
    expect(moreLike(rows, new Set([3]))!.number).toBe(3)
    // of several chosen rows it is not clear which
    expect(moreLike(rows, new Set([0, 3]))).toBeNull()
    // a row that only belongs to another one tests nothing
    expect(moreLike(rows, new Set([4]))).toBeNull()
    expect(moreLike([rows[0]!, rows[3]!, rows[4]!], new Set())!.number).toBe(3)
    expect(moreLike([], new Set())).toBeNull()
  })
  test('more of the same row is one entry that grows to the limit', () => {
    const plan: TestDataPlan = { day: '2026-12-28', tables: [{ name: 'policies', columns: [{ name: 'policy', type: 'id' }] }], rules: [] }
    const once = planWithMore(plan, 'policies', 'P-1')
    expect(once.more).toEqual([{ table: 'policies', id: 'P-1', rows: 3 }])
    expect(planWithMore(planWithMore(once, 'policies', 'P-1'), 'policies', 'P-2').more).toEqual([{ table: 'policies', id: 'P-1', rows: 6 }, { table: 'policies', id: 'P-2', rows: 3 }])
    expect(planWithMore({ ...plan, more: [{ table: 'policies', id: 'P-1', rows: 49 }] }, 'policies', 'P-1').more![0]!.rows).toBe(50)
    expect(plan.more).toBeUndefined()
  })
})

// ---- columns ----

const column = (name: string, over: Partial<TestDataColumn> = {}): TestDataColumn => ({ name, kind: 'code', filled: 10, distinct: 10, link: null, rules: ['keep', 'mix', 'replace', 'remove'], proposal: 'replace', known: false, ...over }) as TestDataColumn
const FACTS: TestDataTableFacts[] = [
  { name: 'customers', rows: 10, person: 0, columns: [column('id'), column('born', { kind: 'date', rules: ['keep', 'mix', 'shift', 'round', 'remove'], proposal: 'shift', known: true })] },
  { name: 'policies', rows: 20, person: 1, columns: [column('id'), column('customer', { link: { table: 0, column: 0 } }), column('premium', { kind: 'number', rules: ['keep', 'mix', 'round', 'remove'], proposal: 'round' })] },
  { name: 'payments', rows: 40, person: null, columns: [column('policy', { link: { table: 1, column: 0 } }), column('payer', { link: { table: 0, column: 0 }, rules: ['keep', 'remove'] })] },
] as TestDataTableFacts[]

describe('deciding about columns', () => {
  test('begins with what is proposed, or with what was decided before', () => {
    const first = firstDecisions(FACTS, null)
    expect(first[1]).toEqual({ person: 1, columns: [{ rule: 'replace', step: null, known: false }, { rule: 'replace', step: null, known: false }, { rule: 'round', step: 10, known: false }] })
    const before = first.map((d) => ({ ...d, person: null }))
    expect(firstDecisions(FACTS, before)).toEqual(before)
    // decisions that do not fit the files say nothing
    expect(firstDecisions(FACTS, [{ person: null, columns: [] }])).toEqual(first)
  })
  test('both ends of a link change together, and only where the rule is allowed', () => {
    const next = changeRule(FACTS, firstDecisions(FACTS, null), { table: 1, column: 1 }, 'mix')
    expect(next.map((d) => d.columns.map((c) => c.rule))).toEqual([['mix', 'shift'], ['replace', 'mix', 'round'], ['replace', 'replace']])
    const removed = changeRule(FACTS, next, { table: 0, column: 0 }, 'remove')
    expect(removed.map((d) => d.columns.map((c) => c.rule))).toEqual([['remove', 'shift'], ['replace', 'remove', 'round'], ['replace', 'remove']])
  })
  test('rounding gets a step, and loses it with the rule', () => {
    const rounded = changeRule(FACTS, firstDecisions(FACTS, null), { table: 0, column: 1 }, 'round')
    expect(rounded[0]!.columns[1]).toEqual({ rule: 'round', step: 'month', known: true })
    expect(changeRule(FACTS, rounded, { table: 0, column: 1 }, 'keep')[0]!.columns[1]).toEqual({ rule: 'keep', step: null, known: true })
  })
  test('a circle of links ends', () => {
    const circle = [{ ...FACTS[0]!, columns: [column('a', { link: { table: 1, column: 0 } })] }, { ...FACTS[1]!, columns: [column('b', { link: { table: 0, column: 0 } })] }] as TestDataTableFacts[]
    expect(changeRule(circle, firstDecisions(circle, null), { table: 0, column: 0 }, 'keep')).toHaveLength(2)
  })
  test('says which columns belong together', () => {
    expect(linkedColumns(FACTS, { table: 0, column: 0 })).toEqual([{ table: 'policies', column: 'customer' }, { table: 'payments', column: 'payer' }])
    expect(linkedColumns(FACTS, { table: 2, column: 0 })).toEqual([{ table: 'policies', column: 'id' }])
    expect(linkedColumns(FACTS, { table: 1, column: 2 })).toEqual([])
  })
  test('what the check found stands at its column', () => {
    const checks = { found: [{ table: 0, column: 1, kind: 'birth_date', count: 3 }], originals: [{ table: 0, column: 1, count: 2 }, { table: 0, column: 1, count: 5 }], groups: [] } as unknown as Parameters<typeof foundIn>[0]
    expect(foundIn(checks, { table: 0, column: 1 })).toEqual({ personal: [{ kind: 'birth_date', count: 3 }], originals: 7 })
    expect(foundIn(checks, { table: 1, column: 1 })).toEqual({ personal: [], originals: 0 })
    expect(foundIn(null, { table: 0, column: 1 })).toEqual({ personal: [], originals: 0 })
  })
})

// ---- test cases ----

describe('the rows of a test case', () => {
  test('rows of a table that it names already join them, each once and in order', () => {
    const items = [{ setId: 'a', table: 0, rows: [4, 1] }, { setId: 'a', table: 1, rows: [0] }]
    expect(withRows(items, { setId: 'a', table: 0, rows: [2, 1] })).toEqual({ items: [{ setId: 'a', table: 0, rows: [1, 2, 4] }, items[1]!] })
    expect(withRows(items, { setId: 'b', table: 0, rows: [2] })).toEqual({ items: [...items, { setId: 'b', table: 0, rows: [2] }] })
    expect(withRows([], { setId: 'b', table: 0, rows: [2, 2] })).toEqual({ items: [{ setId: 'b', table: 0, rows: [2] }] })
  })
  test('never more than a case can name', () => {
    const many = Array.from({ length: TEST_DATA_LIMITS.caseRows }, (_, i) => i)
    expect(withRows([], { setId: 'a', table: 0, rows: many })).toHaveProperty('items')
    expect(withRows([{ setId: 'a', table: 0, rows: many }], { setId: 'a', table: 0, rows: [3] })).toHaveProperty('items')
    expect(withRows([{ setId: 'a', table: 0, rows: many }], { setId: 'a', table: 0, rows: [99] })).toEqual({ fault: 'too_many_rows' })
    const full = Array.from({ length: 10 }, (_, table) => ({ setId: 'a', table, rows: [0] }))
    expect(withRows(full, { setId: 'b', table: 0, rows: [0] })).toEqual({ fault: 'too_many_tables' })
    expect(withRows(full, { setId: 'a', table: 9, rows: [1] })).toHaveProperty('items')
  })
  test('is sent as numbers, never with the cells', () => {
    expect(dataBody([{ setId: 'a', setName: 'x', way: 'made_up', keepUntil: null, table: 2, tableName: 'p', columns: ['c'], rows: [row(3, null), row(1, {})] }])).toEqual([{ setId: 'a', table: 2, rows: [3, 1] }])
  })
})

// ---- files ----

describe('files', () => {
  const file = (name: string, size = 10) => ({ name, size })
  test('the name of the table is that of the file', () => {
    expect([tableName('policies.csv'), tableName('Old Policies.2026.CSV'), tableName('a.tsv'), tableName('b.txt'), tableName('.csv'), tableName('a\u0000b\u202e.csv')]).toEqual(['policies', 'Old Policies.2026', 'a', 'b', '', 'a b'])
    expect(tableName(`${'x'.repeat(200)}.csv`)).toHaveLength(100)
  })
  test('what is wrong is said before anything is sent', () => {
    expect(fileFault([file('a.csv'), file('b.tsv')])).toBeNull()
    expect(fileFault([])).toBeNull()
    expect(fileFault([file('a.xlsx')])).toEqual({ fault: 'notCsv', name: 'a.xlsx' })
    expect(fileFault([file('a.csv', 0)])).toEqual({ fault: 'empty', name: 'a.csv' })
    expect(fileFault([file('.csv')])).toEqual({ fault: 'name', name: '.csv' })
    expect(fileFault([file('A.csv'), file('a.tsv')])).toEqual({ fault: 'twice', name: 'a' })
    expect(fileFault([file('a.csv', TEST_DATA_LIMITS.bytes)])).toBeNull()
    expect(fileFault([file('a.csv', TEST_DATA_LIMITS.bytes), file('b.csv', 1)])).toEqual({ fault: 'tooLarge', name: '' })
    expect(fileFault(Array.from({ length: TEST_DATA_LIMITS.files + 1 }, (_, i) => file(`${i}.csv`)))).toEqual({ fault: 'tooMany', name: '' })
  })
  test('the name of a download, with every letter', () => {
    expect(fileNameOf(`attachment; filename="K_se.csv"; filename*=UTF-8''K%C3%A4se.csv`)).toBe('Käse.csv')
    expect(fileNameOf('attachment; filename="a.sql"')).toBe('a.sql')
    expect(fileNameOf(`attachment; filename="a.sql"; filename*=UTF-8''%E0%A4%A`)).toBe('a.sql')
    expect([fileNameOf(null), fileNameOf('attachment')]).toEqual([null, null])
  })
})

// ---- refusals ----

describe('a refusal in words', () => {
  const refusal = (code: string, details: Record<string, unknown> = {}, status = 409) => dataProblem(new PlatformApiError({ status, code: code as never, message: 'never shown', requestId: 'r', details }))
  const words = (p: ReturnType<typeof dataProblem>) => t(p.key, p.values)
  test('each has a sentence of its own, and says whether the page has to be read again', () => {
    expect(refusal('feature_disabled', {}, 403)).toMatchObject({ key: 'specs.tests.data.errors.off', stale: true })
    for (const reason of ['version', 'state']) expect(refusal('conflict', { reason })).toMatchObject({ key: 'specs.tests.data.errors.changed', stale: true })
    expect(words({ ...refusal('conflict', { reason: 'files_deleted' }), values: { hours: 24 } })).toContain('were deleted after 24 hours')
    expect(refusal('forbidden', { reason: 'real_data_off' }, 403)).toMatchObject({ key: 'specs.tests.data.errors.realOff', stale: true })
    expect(refusal('forbidden', { reason: 'owners_only' }, 403)).toMatchObject({ key: 'specs.tests.data.errors.ownersOnly', stale: true })
    expect(words(refusal('payload_too_large', {}, 413))).toBe('The files are larger than 50 MB together.')
    expect(words(refusal('limit_reached', { limit: 'test_data_per_project', max: 200 }))).toBe('A project has at most 200 sets of test data. Delete one first.')
    expect(words(refusal('invalid_test_data', { rule: 'too_late', max: 90 }, 422))).toBe('Real data is kept for at most 90 days.')
    for (const rule of ['past', 'required', 'name_twice', 'decisions', 'unknown_set', 'something_new']) {
      const p = refusal('invalid_test_data', { rule }, 422)
      expect([rule, said(p.key), words(p).includes('{{')]).toEqual([rule, true, false])
    }
    expect(words(refusal('quota_exceeded', {}, 403))).toContain('no storage left')
  })
  test('anything else is said as everywhere, and never with the message of the server', () => {
    for (const error of [refusal('not_found', {}, 404), refusal('internal', {}, 500), dataProblem(new TypeError('fetch failed')), refusal('conflict', { reason: 'other' })]) {
      expect(said(error.key)).toBe(true)
      expect(words(error)).not.toContain('never shown')
    }
    expect(refusal('not_found', {}, 404).gone).toBe(true)
  })
})
