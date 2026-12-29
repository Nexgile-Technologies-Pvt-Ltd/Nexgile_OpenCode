/** The pieces of the page for a table in which several rows fit (FLW-4) as HTML. In the browser: apps/web/e2e/studio/table-ways.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { readDmn } from '@nexgile/agent-spec/dmn'
import { FITS, type Fits, type Rule } from '@nexgile/agent-spec/schema'
import { changeFits, columnsIn, columnsOf, draftOf, sidesOf, type TableDraft } from '@nexgile/agent-spec/tables'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { answerTable } from '../checking'
import { DmnFound } from '../DmnDialog'
import { isSameDraft } from '../edits'
import { Findings } from '../Findings'
import { OrderEditor } from '../OrderEditor'
import { givesIn } from '../result-words'
import type { TableRule } from '../rule-file'
import { Decision } from '../TryIt'
import { POLICY, waysFor, wayWords } from '../ways'
import { WaysPanel } from '../WaysPanel'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => {
  const plain = text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
  // Every text of the page is a text, and none is the name of one
  expect(plain).not.toMatch(/\{\{|studio\.|undefined|\[object/)
  return plain
}
const nothing = () => {}
const integer = (title: string) => ({ type: 'integer' as const, title, minimum: 0 })
/** How bad a delay is: the table of the picture in the issue. */
const rule = {
  id: 'delay', title: 'How bad the delay is', state: 'draft', source: { kind: 'person', ref: 'Cora' }, owner: 'role:head', valid: { from: '2027-01-01', until: null },
  input: { type: 'object', properties: { days: integer('Days late'), orders: integer('Orders'), key: { type: 'boolean', title: 'Key account' } }, required: ['days', 'orders', 'key'] },
  output: { type: 'object', properties: { points: integer('Points') }, required: ['points'] },
  table: {
    fits: 'sum',
    rows: [
      { id: 'late', when: { days: { at_least: 3 } }, then: { points: 10 } },
      { id: 'very-late', when: { days: { at_least: 10 } }, then: { points: 30 } },
      { id: 'many', when: { orders: { at_least: 5 } }, then: { points: 20 } },
      { id: 'key', when: { key: true }, then: { points: 25 } },
    ],
  },
} as Rule as TableRule
const CASE = { days: 12, orders: 6, key: true }
const read = (fits: Fits): TableDraft => changeFits(rule, draftOf(rule), fits)
const tried = (draft: TableDraft, input: object, of = rule) => {
  const [result] = answerTable({ rule: of, draft, cases: [{ input: input as never, at: '2027-03-01T12:00:00Z' }] }).results ?? []
  return html(<Decision result={result} gives={givesIn(sidesOf(of, draft).output, draft.fits)} draft={draft} onShow={nothing} />)
}

test('every way has the words of the standard, and without the switch there are the two of before', () => {
  expect(Object.keys(POLICY).sort()).toEqual([...FITS].sort())
  const inFile = (said: string) => { const [policy, operator] = said.split(', '); return { hitPolicy: policy!, aggregation: operator?.toUpperCase() } }
  for (const [fits, said] of Object.entries(POLICY)) {
    const { hitPolicy, aggregation } = inFile(said)
    const file = `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" name="x" namespace="y"><decision id="a" name="A"><decisionTable hitPolicy="${hitPolicy}" ${aggregation ? `aggregation="${aggregation}"` : ''}>
      <input label="n"><inputExpression typeRef="number"><text>n</text></inputExpression></input><output name="o" typeRef="number"/><rule><inputEntry><text>-</text></inputEntry><outputEntry><text>1</text></outputEntry></rule></decisionTable></decision></definitions>`
    const found = readDmn(file)
    expect([fits, found.ok && found.tables[0]?.draft.fits]).toEqual([fits, fits])
  }
  expect(waysFor(true, 'one')).toHaveLength(FITS.length)
  expect([waysFor(false, 'one'), waysFor(false, 'first')]).toEqual([['one', 'first'], ['one', 'first']])
  // a table that came with another way says it, and can keep it
  expect(waysFor(false, 'sum')).toEqual(['one', 'first', 'sum'])
  const t = i18n.t.bind(i18n)
  expect([wayWords(t, 'one', false), wayWords(t, 'one', true), wayWords(t, 'sum', false)]).toEqual(['Exactly one row has to fit', 'One row fits, and two are an error (UNIQUE)', 'Add up what they give (COLLECT, sum)'])
})

test('all ways that the standard knows stand beside the table, and the one of this table is marked', () => {
  const page = html(<WaysPanel fits="largest" />)
  expect(words(page)).toBe('Unique One row fits Any Several fit, all give the same First The upper row wins Priority The most important answer wins Collect A list, sum, count, smallest, largest (this table) Rule order A list, in the order of the rows Output order A list, the most important first')
  expect(page.match(/data-is-this/g)).toHaveLength(1)
  expect(FITS.map((fits) => /data-way="([a-z_]+)" data-is-this/.exec(html(<WaysPanel fits={fits} />))?.[1])).toEqual(['unique', 'any', 'first', 'priority', 'collect', 'rule_order', 'output_order', 'collect', 'collect', 'collect', 'collect'])
})

describe('a case that somebody tries', () => {
  test('a sum says every row with what it gives, and what comes out', () => {
    const page = tried(read('sum'), CASE)
    expect(words(page)).toBe('4 rows fit: Row 1 (late), Row 2 (very-late), Row 3 (many), and Row 4 (key). Points: 85 Row 1: 10 + Row 2: 30 + Row 3: 20 + Row 4: 25 = 85 Points')
    expect([...page.matchAll(/data-try-row="([^"]+)"/g)].map(([, row]) => row)).toEqual(['late', 'very-late', 'many', 'key'])
    expect(words(tried(read('sum'), { days: 0, orders: 0, key: false }))).toBe('No row fits. The result is then Points: 0. No row fits. The result is then Points: 0.')
  })
  test('the other ways', () => {
    expect(words(tried(read('count'), CASE))).toBe('4 rows fit: Row 1 (late), Row 2 (very-late), Row 3 (many), and Row 4 (key). count: 4 Row 1 Row 2 Row 3 Row 4 → 4 count')
    expect(words(tried(read('largest'), CASE))).toContain('Row 2: 30 Row 3: 20 Row 4: 25 → 30 Points')
    expect(words(tried(read('smallest'), { ...CASE, days: 0 }))).toBe('2 rows fit: Row 3 (many) and Row 4 (key). Points: 20 Row 3: 20 Row 4: 25 → 20 Points')
    expect(words(tried(read('list_by_row'), { ...CASE, key: false }))).toEndWith('Row 1: 10 Row 2: 30 Row 3: 20')
    // the most important first: here in the order in which the rows gave their values
    expect(words(tried(read('list_by_priority'), CASE))).toEndWith('Row 1: 10 Row 2: 30 Row 3: 20 Row 4: 25')
    expect(words(tried(read('priority'), CASE))).toBe('Row 1 (late) decides: Points: 10 Row 2 (very-late), Row 3 (many), and Row 4 (key) fit too. Show the row')
    expect(words(tried(read('first'), CASE))).toBe('Row 1 (late) decides: Points: 10 Show the row')
    expect(words(tried(read('any'), CASE))).toBe('These rows fit and do not give the same: Row 1 (late), Row 2 (very-late), Row 3 (many), and Row 4 (key).')
    expect(words(tried(read('one'), CASE))).toBe('More than one row fits: Row 1 (late), Row 2 (very-late), Row 3 (many), and Row 4 (key).')
  })
  test('a list of objects names the fields of each entry', () => {
    const output = { type: 'object', properties: { reasons: { type: 'array', title: 'Reasons', items: { type: 'object', properties: { why: { type: 'string', title: 'Why' }, days: { type: 'integer' } }, required: ['why'] } } }, required: ['reasons'] }
    const of = { ...rule, output, table: { fits: 'list', rows: [{ id: 'a', when: {}, then: { why: 'late', days: 3 } }, { id: 'b', when: { key: true }, then: { why: 'key account' } }] } } as unknown as TableRule
    expect(words(tried(draftOf(of), CASE, of))).toBe('2 rows fit: Row 1 (a) and Row 2 (b). Reasons: Why: late, days: 3; Why: key account Row 1: Why: late, days: 3 Row 2: Why: key account')
    const none = { ...of, table: { ...of.table, rows: [of.table.rows[1]!] } }
    expect(words(tried(draftOf(none), { ...CASE, key: false }, none))).toStartWith('No row fits. The result is then Reasons: an empty list.')
    expect(words(tried(draftOf(of), { ...CASE, key: false }, of))).toStartWith('One row fits, Row 1 (a).')
  })
})

describe('what the check found', () => {
  const found = (draft: TableDraft, of = rule) => html(<Findings columns={columnsIn(of, draft)} draft={draft} findings={answerTable({ rule: of, draft, cases: null }).findings} mayEdit onGo={nothing} onAddRow={nothing} onAny={nothing} onWriting={nothing} />)
  test('rows of a sum may overlap, and a case without a row is said with what comes out', () => {
    expect(words(found(read('sum')))).toBe('The check found nothing wrong. In this table it is right that rows overlap. The check looks for something else: a case that no row fits. No row fits these cases The result is then 0. That may be right. When Days late is ≤ 2, Orders is ≤ 4, and Key account is no. For example: Days late 2, Orders 4, Key account no. Add a row for it')
    expect(words(found(read('list_by_row')))).toContain('The list is then empty. That may be right.')
    // the largest of nothing is nothing, and the rule has to give a number
    expect(words(found(read('largest')))).toContain('No row fits these cases When')
    expect(words(found(read('largest')))).not.toContain('That may be right.')
    const all = { ...read('sum'), otherwise: ['', '', '', '0'] }
    expect(words(found(all))).toBe('Every case that can come is decided. In this table it is right that rows overlap. The check looks for something else: a case that no row fits.')
  })
  test('rows that may both fit and disagree', () => {
    expect(words(found(read('any')))).toContain('These rows fit the same case and do not give the same Row 1 (late) and Row 2 (very-late) both fit')
    expect(words(found(read('one')))).toContain('These rows overlap')
    expect(words(found({ ...read('priority'), rows: read('priority').rows.concat({ id: 'always', cells: ['any', 'any', 'any', '40'], note: '' }) }))).not.toContain('These rows overlap')
  })
  test('a row that more important ones always beat', () => {
    const draft = read('priority')
    const less = { ...draft, columns: draft.columns!.map((column) => (column.kind === 'output' ? { ...column, order: [30, 10, 20, 25, 1] } : column)), rows: [...draft.rows, { id: 'small', cells: ['>= 10', 'any', 'any', '1'], note: '' }] }
    expect(words(found(less))).toContain('Row 5 (small) never decides: more important rows decide all its cases. They are Row 1 (late).')
  })
  test('nobody said what is more important, and more than one number', () => {
    const { columns: _columns, ...bare } = read('priority')
    expect(words(found(bare))).toContain('Nobody said yet what is more important.')
    const two = { ...rule, output: { ...rule.output, properties: { ...rule.output.properties, why: { type: 'string' } } }, table: { ...rule.table, fits: 'one' } } as TableRule
    expect(words(found(changeFits(two, draftOf(two), 'sum'), two))).toContain('Only one number, or one day, can come out of all rows.')
  })
})

describe('what is more important', () => {
  const show = (draft: TableDraft, mayEdit = true) => html(<OrderEditor columns={columnsIn(rule, draft)} draft={draft} mayEdit={mayEdit} onSay={nothing} />)
  test('the values in their order, with a way to move and to add one', () => {
    const draft = read('priority')
    expect(words(show(draft))).toBe('The most important first Points: 1. 10 2. 30 3. 20 4. 25')
    const next = { ...draft, rows: draft.rows.with(0, { ...draft.rows[0]!, cells: ['>= 3', 'any', 'any', '7'] }) }
    expect(words(show(next))).toEndWith('Rows give these too, and nobody said how important they are: Add 7')
    expect(words(show(next, false))).toEndWith('how important they are: 7')
    expect(show(next, false)).not.toContain('<button')
    // the first one cannot become more important, and the last one not less
    expect(show(draft).match(/disabled=""/g)).toHaveLength(2)
  })
  test('without an order, each result is offered', () => {
    const { columns: _columns, ...bare } = read('priority')
    expect(words(show(bare))).toBe('The most important first Go by Points')
  })
})

test('another order, and another name for the list, are changes', () => {
  const draft = read('list_by_priority')
  const other = { ...draft, columns: draft.columns!.map((column) => (column.order ? { ...column, order: [...column.order].reverse() } : column)) }
  expect([isSameDraft(draft, { ...draft }), isSameDraft(draft, other), isSameDraft(draft, { ...draft, whole: { ...draft.whole!, name: 'other' } })]).toEqual([true, false, false])
})

test('a DMN file: with the switch every way is taken over, and without it only one row can decide', () => {
  const decision = (id: string, policy: string) => `<decision id="${id}" name="${id}"><decisionTable ${policy}><input label="n"><inputExpression typeRef="number"><text>n</text></inputExpression></input><output name="o" typeRef="number"/><rule><inputEntry><text>-</text></inputEntry><outputEntry><text>1</text></outputEntry></rule></decisionTable></decision>`
  const file = `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" name="x" namespace="y">${decision('sums', 'hitPolicy="COLLECT" aggregation="SUM"')}${decision('counts', 'hitPolicy="COLLECT" aggregation="COUNT"')}${decision('same', 'hitPolicy="ANY"')}</definitions>`
  const page = (oneRow: boolean) => words(html(<DmnFound found={readDmn(file, { oneRow })} />))
  expect(page(false)).toBe('The file has 3 tables that can be opened. sums 1 row, 2 columns All of it is taken over. counts 1 row, one column The rows are counted here. What o gives stands in the notes of the rows. same 1 row, 2 columns All of it is taken over.')
  expect(page(true)).toBe('The file has one table that can be opened. same 1 row, 2 columns In the file, several rows may fit when all of them say the same. Here, the first row that fits decides. Not taken over sums : The table joins its rows in a way that no table here can (COLLECT SUM). counts : The table joins its rows in a way that no table here can (COLLECT COUNT).')
})

test('the columns of the made-up rule are the ones that these tests name', () => {
  expect(columnsOf(rule).map(({ kind, title }) => `${kind} ${title}`)).toEqual(['input Days late', 'input Orders', 'input Key account', 'output Points'])
})
