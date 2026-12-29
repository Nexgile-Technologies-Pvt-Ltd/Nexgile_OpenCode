/**
 * OLD-8: the pages of test data with the English strings: the three ways, the list, a set in each of its states and for each kind of
 * reader, the columns to decide, small groups, and the rows of a test case. The dialogs and
 * the clicks are in `e2e/specs/specs-test-data.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import {
  TEST_DATA_STATES,
  TestCaseData,
  TestDataSet,
  TestDataSetDetail,
  type TestDataCase,
  type TestDataColumn,
  type TestDataRow,
  type TestDataRows,
  type TestDataSetList,
} from '@nexgile/platform-client'
import { project as aProject, render, textOf } from '../../../__tests__/fixtures'
import { TestsNav } from '../../parts'
import { CaseTestDataView, type CaseTestDataViewProps } from '../CaseTestData'
import { ColumnsForm, SmallGroups } from '../ColumnsForm'
import { RealDataNote, WayCards } from '../parts'
import { RowsTable, type RowsTableProps } from '../RowsOfSet'
import { TestDataView } from '../TestDataPage'
import { SetView } from '../TestDataSetPage'

const noop = () => undefined
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const AT = { orgSlug: 'acme-dev', projectKey: 'SHO' }
const T0 = '2026-12-28T06:00:00.000Z'
const ME = id(1)
const never = { call: () => new Promise<never>(() => undefined) } as never

const set = (n: number, over: Partial<TestDataSet> = {}): TestDataSet =>
  TestDataSet.parse({
    id: id(10 + n),
    projectId: id(500),
    name: `Set ${n} <b>bold</b>`,
    way: 'made_up',
    state: 'ready',
    usedBy: 'project',
    keepUntil: null,
    tables: [{ name: 'policies', columns: ['policy', 'customer'], rows: 6 }, { name: 'customers', columns: ['customer'], rows: 6 }],
    rows: 12,
    cases: 0,
    createdBy: { id: ME, name: 'Eddie Editor' },
    createdAt: T0,
    updatedAt: T0,
    version: 2,
    ...over,
  })
const whole = (over: Partial<TestDataSetDetail> = {}): TestDataSetDetail =>
  TestDataSetDetail.parse({
    ...set(1),
    plan: {
      day: '2026-12-28',
      tables: [{ name: 'policies', columns: [{ name: 'policy', type: 'id', shape: 'P-000' }] }, { name: 'customers', columns: [{ name: 'customer', type: 'id' }] }],
      rules: [{ text: 'A policy unpaid for more than 60 days <i>ends</i>.', ref: 'BR-4117', table: 'policies', when: [{ column: 'policy', is: 'filled' }], then: 'ends', otherwise: 'goes on' }],
    },
    seed: '20261227',
    facts: null,
    decisions: null,
    checks: null,
    failure: null,
    reason: null,
    filesDeletedBy: null,
    filesDeletedAt: null,
    keptBy: null,
    keptAt: null,
    may: { edit: true, delete: true },
    ...over,
  })
const one = (over: Partial<TestDataCase> = {}): TestDataCase => ({ rule: 0, side: 'over', column: 'unpaid since', limit: '60', exception: null, outcome: 'then', expected: 'ends', reads: [{ column: 'unpaid since', since: 'days', value: '61' }], isMore: false, ...over })
const row = (number: number, cells: string[], of: TestDataCase | null): TestDataRow => ({ number, cells, case: of })
const ROWS: TestDataRows = {
  table: { name: 'policies', columns: ['policy', 'unpaid since', 'note'], rows: 3 },
  items: [
    row(0, ['P-061', '2026-10-28', '<script>x</script>'], one({ related: [{ table: 'payments', rows: 3 }] })),
    row(1, ['P-065', '2026-10-28', ''], one({ outcome: 'unknown', expected: null, side: 'empty', column: 'date of birth', limit: null, reads: [{ column: 'unpaid since', since: 'days', value: '400' }, { column: 'date of birth', since: 'years', value: null }], related: [{ table: 'payments', rows: 0 }] })),
    row(2, ['P-066', '2026-12-28', 'x'], null),
  ],
  next: null,
}

describe('the three ways', () => {
  const cards = (over: Partial<Parameters<typeof WayCards>[0]> = {}) => render(<WayCards current={null} real="off" hrefOf={(way) => `/new/${way}`} {...over} />)
  test('stand in the order of the picture, and the way of an open set is marked', () => {
    const markup = cards({ current: 'made_up' })
    expect([...markup.matchAll(/data-way="(\w+)"/g)].map((m) => m[1])).toEqual(['made_up', 'harmless', 'real'])
    expect(markup.match(/aria-current="true"/g)).toHaveLength(1)
    expect(textOf(markup)).toMatch(/Made up Best start .* Made harmless Needs a look .* Real Off for your organisation/)
  })
  test('real data has a way in only for an owner where the organisation allows it', () => {
    expect(cards()).not.toContain('data-way-new="real"')
    const owners = cards({ real: 'owners_only' })
    expect(owners).not.toContain('data-way-new="real"')
    expect(textOf(owners)).toContain('Owners only')
    const allowed = cards({ real: 'allowed' })
    expect(allowed).toContain('href="/new/real"')
    expect(textOf(allowed)).toContain('Needs a reason')
  })
  test('for a reader they say what there is, and are no links', () => expect(cards({ hrefOf: null, real: 'allowed' })).not.toContain('<a '))
})

describe('the list', () => {
  const list = (over: Partial<TestDataSetList> = {}): TestDataSetList => ({ items: [], enabled: true, mayWrite: true, mayManage: false, real: 'off', ...over })
  const view = (over: Partial<TestDataSetList> = {}, me: string | null = ME) => render(<TestDataView list={list(over)} at={AT} me={me} onEdit={noop} onDelete={noop} />)
  test('says of each set how it was made, how large it is, who uses it, and what it waits for', () => {
    const markup = view({ items: [set(1), set(2, { way: 'real', usedBy: 'editors', keepUntil: '2027-01-31', cases: 2 }), set(3, { way: 'harmless', state: 'checked', rows: 1, tables: [{ name: 'a', columns: ['b'], rows: 1 }] })] })
    const text = textOf(markup)
    expect(text).toContain('Made up · 12 rows in 2 tables')
    expect(text).toContain('Real · 12 rows in 2 tables · Used by 2 test cases · Only people who write tests')
    expect(text).toContain('Until')
    expect(text).toContain('Made harmless · 1 row in 1 table')
    expect(markup).toContain('data-chip="real"')
    expect(markup).toContain('data-chip="checked"')
    expect(markup).toContain('Set 1 &lt;b&gt;bold&lt;/b&gt;')
    expect(markup).toContain(`/o/acme-dev/specs/SHO/tests/data/${id(11)}`)
  })
  test('empty, for those who make some and for those who read', () => {
    expect(textOf(view())).toContain('Choose one of the three ways above')
    const reader = view({ mayWrite: false })
    expect(textOf(reader)).toContain('No test data yet.')
    expect(reader).not.toContain('data-way-new')
  })
  test('while the switch is off the sets stay, and nothing new begins', () => {
    const markup = view({ enabled: false, items: [set(1)] })
    expect(textOf(markup)).toContain('Test data is off for your organisation.')
    expect(markup).not.toContain('data-way-new')
    expect(markup).toContain('Set 1')
  })
})

describe('the tab', () => {
  test('stands beside the test cases', () => expect(render(<TestsNav orgSlug="acme-dev" projectKey="SHO" current="cases" />)).toContain('href="/o/acme-dev/specs/SHO/tests/data"'))
})

describe('the rows', () => {
  const table = (over: Partial<RowsTableProps> = {}) => render(<RowsTable rows={ROWS} view="tests" chosen={new Set([1])} onChoose={noop} label="policies" {...over} />)
  test('what each tests, as the rule counts it, and what should happen', () => {
    const markup = table()
    const text = textOf(markup)
    expect(text).toContain('policy unpaid since, days date of birth, years payments What it tests Should happen')
    expect(text).toContain('P-061 61 3, fit together unpaid since just over 60 ends')
    expect(text).toContain('P-065 400 empty none no date of birth not known, the rule says nothing')
    expect(text).toContain('P-066 belongs to another row')
    expect([...markup.matchAll(/data-chip="(\w+)"/g)].map((m) => m[1])).toEqual(['then', 'unknown'])
    expect(markup.match(/checked=""/g)).toHaveLength(1)
    expect(markup).toContain('aria-label="Choose P-065"')
    // a region that scrolls has a name and takes the keyboard
    expect(markup).toMatch(/role="region" aria-label="policies" tabindex="0"/)
  })
  test('all columns, with their text as text', () => {
    const markup = table({ view: 'all', onChoose: null })
    expect(markup).toContain('&lt;script&gt;x&lt;/script&gt;')
    expect(markup).not.toContain('<script>')
    expect(markup).not.toContain('type="checkbox"')
    expect(textOf(markup)).toContain('P-065 2026-10-28 empty')
  })
  test('a row is named by its id, wherever that column stands', () => {
    const rows = { ...ROWS, items: [row(0, ['x', 'P-9', ''], one())] }
    expect(table({ rows, idAt: 1 })).toContain('aria-label="Choose P-9"')
    expect(table({ rows: { ...ROWS, items: [row(7, ['', '', ''], null)] } })).toContain('aria-label="Choose 8"')
  })
})

describe('a set', () => {
  const org = { orgId: id(900), slug: 'acme-dev', role: 'member' } as never
  const project = aProject({ id: id(500), key: 'SHO' })
  const view = (of: TestDataSetDetail, over: { isOn?: boolean } = {}) => render(<SetView org={org} project={project} client={never} set={of} real="off" isOn={over.isOn ?? true} onSet={noop} onAgain={noop} />)
  const FILES = { plan: null, seed: null, way: 'harmless' as const, tables: [], rows: 0, filesDeletedBy: '2026-12-29T06:00:00.000Z' }
  const column = (name: string, over: Partial<TestDataColumn> = {}): TestDataColumn => ({ name, kind: 'code', format: null, filled: 10, distinct: 10, isKey: false, link: null, rules: ['keep', 'mix', 'replace', 'remove'], proposal: 'replace', known: false, ...over })
  const FACTS = [{ name: 'people', rows: 10, person: 0, columns: [column('id'), column('e-mail', { kind: 'email' }), column('born', { kind: 'date', rules: ['keep', 'round', 'remove'], proposal: 'round', known: true }), column('', { kind: 'empty', filled: 0, distinct: 0 })] }]

  test('made up: the rule with its number, the seed, and how long a draft stays', () => {
    const markup = view(whole({ state: 'draft' }))
    const text = textOf(markup)
    expect(text).toContain('BR-4117 A policy unpaid for more than 60 days <i>ends</i>.')
    expect(text).toContain('policies: 6 rows for BR-4117')
    expect(text).toContain('Seed 20261227, the same rows each time')
    expect(text).toContain('Deleted after 7 days if nobody keeps it')
    expect(text).toContain('Keep all 12 rows')
    expect(markup).toContain('data-way="made_up"')
  })
  test('kept: nothing to keep; somebody who only reads gets the rows and the files', () => {
    const markup = view(whole({ keptBy: { id: ME, name: 'Olivia Owner' }, keptAt: T0, cases: 1 }))
    expect(markup).not.toContain('data-keep')
    expect(textOf(markup)).toContain('Kept by Olivia Owner')
    expect(textOf(markup)).toContain('Used by 1 test case')
    const reader = view(whole({ may: { edit: false, delete: false } }))
    expect(reader).not.toContain('data-use-in-case')
    expect(reader).not.toContain('data-way-new')
    expect(reader).toContain('data-download="csv"')
    expect(reader).toContain('data-download="sql"')
  })
  test('while the switch is off a draft cannot be kept', () => expect(view(whole({ state: 'draft' }), { isOn: false })).not.toContain('data-keep'))
  test('every state says what is going on, and what a person can do', () => {
    const texts = new Map(TEST_DATA_STATES.filter((s) => s !== 'draft' && s !== 'ready').map((state) => [state, view(whole({ ...FILES, state, facts: FACTS, checks: { found: [], originals: [], groups: [] }, failure: state === 'failed' ? { code: 'damaged_row', table: 'people', row: 1200 } : null }))]))
    for (const state of ['uploading', 'reading', 'working'] as const) expect(texts.get(state)).toContain(`data-moving="${state}"`)
    expect(texts.get('deciding')).toContain('data-columns-form')
    expect(textOf(texts.get('stopped')!)).toContain('Nothing was saved. Change the marked columns and try again.')
    expect(texts.get('stopped')).toContain('data-columns-form')
    expect(textOf(texts.get('checked')!)).toContain('It cannot say that the data is anonymous in the sense of a law. A person must judge that.')
    expect(texts.get('checked')).toContain('data-keep')
    expect(texts.get('checked')).toContain('data-change-columns')
    expect(textOf(texts.get('failed')!)).toContain('Row 1,200 of people is damaged.')
    expect(textOf(texts.get('deciding')!)).toContain('Your files are deleted by')
  })
  test('once the files are gone the columns cannot be changed any more, but what is checked can be kept', () => {
    const markup = view(whole({ ...FILES, state: 'checked', facts: FACTS, filesDeletedBy: null, filesDeletedAt: T0 }))
    expect(markup).not.toContain('data-change-columns')
    expect(markup).toContain('data-keep')
    expect(markup).toContain('data-files-deleted')
  })
  test('somebody who does not write tests decides nothing', () => {
    const markup = view(whole({ ...FILES, state: 'deciding', facts: FACTS, may: { edit: false, delete: false } }))
    expect(markup).not.toContain('data-columns-form')
    expect(textOf(markup)).toContain('Somebody who writes tests decides about the columns.')
  })
  test('real data is marked first, with the reason as text and the last day', () => {
    const markup = view(whole({ plan: null, seed: null, way: 'real', usedBy: 'editors', keepUntil: '2027-01-31', reason: 'The bank <b>asked</b> for it.' }))
    expect(markup.startsWith('<div role="note"')).toBe(true)
    expect(textOf(markup)).toMatch(/^Real data, until .*2027.* These rows are about real people.* Reason: The bank <b>asked<\/b> for it\./)
  })

  test('the columns: headings, kinds and counts, the proposed rule, and never a value', () => {
    const form = (over: Partial<TestDataSetDetail> = {}) => render(<ColumnsForm set={whole({ ...FILES, state: 'deciding', facts: FACTS, ...over })} busy={false} onDecide={noop} />)
    const markup = form()
    const text = textOf(markup)
    expect(text).toContain('people: 10 rows')
    expect(text).toContain('e-mail Email addresses · 10 filled in · 10 different values')
    expect(text).toContain('Column 4 Empty')
    expect([...markup.matchAll(/data-rule="(\w+)"/g)].map((m) => m[1])).toEqual(['replace', 'replace', 'round', 'replace'])
    expect(text).toContain('Replace by made-up values (proposed)')
    expect(markup).toContain('data-step')
    expect(markup).toContain('aria-label="Rule for e-mail in people"')
    const found = form({ state: 'stopped', checks: { found: [{ table: 0, column: 1, kind: 'email', count: 2 }], originals: [{ table: 0, column: 1, from: { table: 0, column: 0 }, count: 1 }], groups: [] } })
    expect(textOf(found)).toContain('Still found: 2 email addresses. 1 value of your file is still there.')
    expect(found.match(/data-found/g)).toHaveLength(1)
  })
  test('small groups are listed with their values, and say what to do', () => {
    const none = render(<SmallGroups set={{ facts: FACTS, checks: { found: [], originals: [], groups: [{ table: 0, columns: [2], counts: 'people', groups: 0, size: 5, listed: [] }] } }} />)
    expect(textOf(none)).toBe('No small groups: every mix of values that others can know has at least 5 rows.')
    const some = render(<SmallGroups set={{ facts: FACTS, checks: { found: [], originals: [], groups: [{ table: 0, columns: [2], counts: 'people', groups: 101, size: 5, listed: [{ values: ['1901-02'], count: 1 }, { values: [''], count: 2 }] }] } }} />)
    const text = textOf(some)
    expect(text).toContain('people: 101 groups of fewer than 5 people with the same born')
    expect(text).toContain('born People 1901-02 1 empty 2')
    expect(text).toContain('and 99 more groups')
  })
})

test('real data without a day says so', () => expect(textOf(render(<RealDataNote keepUntil={null} />))).toStartWith('Real data These rows'))

describe('the rows of a test case', () => {
  const data = (over: Partial<TestCaseData['items'][number]> = {}): TestCaseData =>
    TestCaseData.parse({ mayWrite: true, items: [{ setId: id(11), setName: 'Old <i>policies</i>', way: 'made_up', keepUntil: null, table: 1, tableName: 'policies', columns: ROWS.table.columns, rows: ROWS.items.slice(0, 1), ...over }] })
  const view = (over: Partial<CaseTestDataViewProps> = {}) => render(<CaseTestDataView data={data()} at={AT} place="case" mayChange busy={false} problem={null} onRemove={noop} onDownload={noop} {...over} />)
  test('the rows with what should happen, their set, and the files', () => {
    const markup = view()
    expect(textOf(markup)).toContain('1 row of policies from Old <i>policies</i>')
    expect(textOf(markup)).toContain('P-061 61 3, fit together unpaid since just over 60 ends')
    expect(markup).toContain(`/tests/data/${id(11)}?table=1`)
    for (const part of ['data-case-download="csv"', 'data-case-download="sql"', 'data-case-data-remove', 'data-case-data-more']) expect(markup).toContain(part)
    expect(markup).toContain('<h2')
  })
  test('in a run it is a part of the steps, and nothing is changed there', () => {
    const markup = view({ place: 'run', mayChange: false })
    expect(markup).toContain('<h3')
    expect(markup).not.toContain('data-case-data-remove')
    expect(markup).not.toContain('data-case-data-more')
  })
  test('real rows are marked, with the first day on which one is gone', () => {
    const [first] = data({ way: 'real', keepUntil: '2027-02-28' }).items
    const markup = view({ data: { mayWrite: false, items: [first!, { ...first!, table: 0, keepUntil: '2027-01-31' }] } })
    expect(markup.match(/data-real-data/g)).toHaveLength(1)
    expect(textOf(markup)).toMatch(/Real data, until Jan(uary)? 31, 2027/)
  })
  test('none: whoever writes tests is shown the way', () => expect(textOf(view({ data: { items: [], mayWrite: true } }))).toBe('Test data This test case uses no rows yet. Choose or make test data'))
})
