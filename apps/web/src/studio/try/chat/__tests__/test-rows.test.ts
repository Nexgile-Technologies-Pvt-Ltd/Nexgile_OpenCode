/** Rows in a test that is made of a conversation (DAT-6). That such a test passes is tried with the real engine: apps/agent-runtime/src/package-tests/__tests__/rows.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { TestSchema } from '@nexgile/agent-spec/schema'
import type { TryTool } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { chatTestOf, holdsAnything, NOTHING_WANTED, proposedFor, testedTurns, type Wanted } from '../chat-test'
import type { TurnOfModel } from '../talk'
import { databasesOf, emptyRows, headsOf, isWorkedOut, type MadeUpTexts, NO_ROWS, problemOfMadeUp, problemOfWanted, proposedRows, wantedRows } from '../test-rows'
import { answer, packageOf, talk, tool } from './made-up'

setupI18n()
const FIGURES = packageOf('figures')
const { model } = FIGURES
const QUERY = "SELECT c.name, turnover FROM order o JOIN customer c ON o.customer = c.customer_no WHERE during('this year') GROUP BY c.name ORDER BY turnover DESC"
const ANSWER = { columns: [{ title: 'Name', kind: 'text' }, { title: 'Turnover', kind: 'number', unit: 'EUR', number: 'turnover' }], rows: [['Example, Ltd', '1200.50'], [null, '80']] }
const RAN = {
  system: 'postgresql', sql: 'select 1', values: [], tables: ['order', 'customer'], numbers: ['turnover'], today: '2027-06-01', most: { rows: 1000, bytes: 500_000_000 }, ms: 4, readBytes: 1, statedBytes: 1,
} as unknown as NonNullable<TryTool['query']>
/** The same where the customers lie in another source, and one question may go to both. */
const SEVERAL = {
  ...model, connections: { ...model.connections!, connections: { ...model.connections!.connections, crm: { kind: 'sql', title: 'The CRM', access: 'itself' } } },
  reads: { ...model.reads, 'ask-figures': { ...model.reads['ask-figures']!, call: { ...model.reads['ask-figures']!.call, across: ['crm'] } } },
  objects: { ...model.objects, customer: { ...model.objects.customer!, questions: { ...model.objects.customer!.questions!, connection: 'crm' } } },
} as typeof model
const ask = (more: Partial<TryTool> = {}): TryTool => tool({ key: 'ask', id: 'ask-figures', input: { value: { query: QUERY } }, output: { value: ANSWER }, query: RAN, ...more })
const turnOf = (tools: TryTool[]): TurnOfModel => {
  const said = answer(talk('Example, Ltd has bought the most.'), { more: { tools } })
  return { group: said.try.group, turn: 1, text: 'Who has bought the most?', files: [], answer: said }
}

function make(tools: TryTool[], wanted?: Partial<Wanted>, madeUp?: MadeUpTexts) {
  const turns = testedTurns([turnOf(tools)])
  const made = chatTestOf(FIGURES, { agent: 'figures', as: { roles: ['finance-lead'] } }, turns, new Map([[turns[0]!.group, wanted ? { ...NOTHING_WANTED, ...wanted } : proposedFor(turns[0]!, model)]]), 'The best customers', () => null, madeUp)
  if (!made.text.ok) throw new Error(made.text.problem)
  return TestSchema.parse(parse(made.text.text))
}

describe('the rows that have to come back', () => {
  test('are proposed from the last question that gave some, in its order when it has one', () => {
    const first = ask({ key: 'first', output: { value: { ...ANSWER, rows: [['x', '1']] } } })
    expect(proposedRows(model, [first, ask()])).toEqual({ isWanted: true, inOrder: true, text: '"Example, Ltd",1200.50\n,80' })
    expect(headsOf(model, [first, ask()])).toEqual(['Name', 'Turnover (EUR)'])
    expect(proposedRows(model, [first, ask({ key: 'b', state: 'failed', output: null, problem: { code: 'bad_query', message: 'No.' } as never })]).text).toBe('x,1')
    expect(proposedRows(model, [ask({ input: { value: { query: 'SELECT count(*) FROM order' } }, output: { value: { ...ANSWER, rows: [['x', '1'], ['y', '2']] } } })]).inOrder).toBe(false)
    expect(proposedRows(model, [])).toEqual(NO_ROWS)
  })

  test('are not ticked when nobody would read them all, or when some are missing', () => {
    const rows = Array.from({ length: 1_200 }, (_, at) => [`Customer ${at}`, String(at)])
    const long = proposedRows(model, [ask({ output: { value: { ...ANSWER, rows } } })])
    expect([long.isWanted, long.text.split('\n').length]).toEqual([false, 1_000])
    expect(proposedRows(model, [ask({ output: { value: { ...ANSWER, more: true } } })]).isWanted).toBe(false)
  })

  test('stand in the test', () => {
    const made = make([ask()])
    expect(made.talk).toEqual([{ says: 'Who has bought the most?', answer: { rows: [['Example, Ltd', '1200.50'], [null, '80']], in_order: true } }] as never)
    expect(made.recorded).toEqual([{ read: 'ask-figures', gave: ANSWER }] as never)
    expect(made.start).toBeUndefined()
  })

  test('are asked for only when the test works the question out: a database gives its old answer to any query', () => {
    expect(isWorkedOut(model, [ask()], new Map())).toBe(false)
    expect(isWorkedOut(model, [ask()], new Map([['warehouse', new Map()]]))).toBe(true)
    expect(isWorkedOut(packageOf('targets').model, [ask({ id: 'ask-targets' })], new Map())).toBe(true)
    expect(isWorkedOut(model, [tool({ key: 'x' })], new Map([['warehouse', new Map()]]))).toBe(false)
  })

  test('of several sources each one has its rows in the test, or its table came as a file', () => {
    const crm = [ask()]
    expect(isWorkedOut(SEVERAL, crm, new Map([['warehouse', new Map()]]))).toBe(false)
    expect(isWorkedOut(SEVERAL, crm, new Map([['warehouse', new Map()], ['crm', new Map()]]))).toBe(true)
    const withFile = { ...SEVERAL, connections: { ...SEVERAL.connections!, connections: { ...SEVERAL.connections!.connections, crm: { kind: 'tables', access: 'itself' } } } } as unknown as typeof model
    expect(isWorkedOut(withFile, crm, new Map([['warehouse', new Map()]]))).toBe(true)
    expect(databasesOf(withFile, crm).map(({ connection }) => connection)).toEqual(['warehouse'])
  })

  test('can be none at all: nothing may be found', () => {
    expect(make([ask()], { rows: { isWanted: true, inOrder: true, text: '' } }).talk![0]).toEqual({ says: 'Who has bought the most?', answer: { rows: [] } } as never)
    expect(holdsAnything({ ...NOTHING_WANTED, rows: { isWanted: true, inOrder: false, text: '' } })).toBe(false)
    expect(holdsAnything(NOTHING_WANTED)).toBe(true)
  })

  test('that cannot be read are said with their line', () => {
    const problem = (text: string) => problemOfWanted(i18n.t, { isWanted: true, inOrder: false, text })
    expect(problem('a,1\nb,"2')).toBe('Line 2 cannot be read: a quotation mark is never closed, or something stands behind it.')
    expect(problem(Array.from({ length: 1_001 }, () => '1').join('\n'))).toBe('A test has at most 1,000 rows here.')
    expect(problem('a\t1')).toBeNull()
    expect(problemOfWanted(i18n.t, { isWanted: false, inOrder: false, text: '"' })).toBeNull()
    expect(wantedRows({ isWanted: true, inOrder: false, text: '"' })).toBeUndefined()
  })
})

describe('rows that somebody makes up for the tables of a database', () => {
  test('begin with the columns on which the answer rests', () => {
    const [database, ...more] = databasesOf(model, [ask(), ask({ key: 'again', input: { value: { query: 'SELECT count(*) FROM order WHERE shipped_day IS NULL' } }, query: { ...RAN, tables: ['order'], numbers: [] } })])
    expect([more, database!.connection, database!.tables.map(({ id, title }) => [id, title])]).toEqual([[], 'warehouse', [['order', 'Orders'], ['customer', 'Customers']]])
    const rows = emptyRows(database!)
    expect(rows.get('order')).toBe('order_no,order_day,customer,sales_person,region,net_amount,state,shipped_day\n')
    expect(rows.get('customer')).toBe('customer_no,name\n')
  })

  test('each source of a question has tables of its own', () => {
    expect(databasesOf(SEVERAL, [ask()]).map(({ connection, title, tables }) => [connection, title, tables.map(({ id }) => id)])).toEqual([['warehouse', 'The data warehouse', ['order']], ['crm', 'The CRM', ['customer']]])
    // an answer over several sources is written down whole, unless each of them has its rows
    const start = (...names: string[]) => {
      const madeUp: MadeUpTexts = new Map(databasesOf(SEVERAL, [ask()]).filter(({ connection }) => names.includes(connection)).map((one) => [one.connection, emptyRows(one)]))
      const turns = testedTurns([turnOf([ask()])])
      const made = chatTestOf({ ...FIGURES, model: SEVERAL }, { agent: 'figures', as: { roles: ['finance-lead'] } }, turns, new Map([[turns[0]!.group, NOTHING_WANTED]]), 'x', () => null, madeUp)
      const { recorded } = TestSchema.parse(parse(made.text.ok ? made.text.text : ''))
      return recorded?.map((one) => 'read' in one && one.read)
    }
    expect([start(), start('crm'), start('warehouse', 'crm')]).toEqual([['ask-figures'], ['ask-figures'], undefined])
  })

  test('take the place of what it answered, and the rest of the test stays', () => {
    const madeUp = new Map([['warehouse', new Map([['order', 'order_no;customer;net_amount\nO-1;C-1;10.50\nO-2;C-1;'], ['customer', 'customer_no,name\nC-1,"Example, Ltd"\n']])]])
    const other = ask({ key: 'stock', id: 'stock-of-a-part', input: { value: { part: 'P-1' } }, output: { value: [{ part: 'P-1' }] }, query: undefined })
    const with2 = { ...FIGURES, model: { ...model, reads: { ...model.reads, 'stock-of-a-part': { ...model.reads['ask-figures']!, id: 'stock-of-a-part', call: { table: 'trade.stock', columns: { part: 'part' }, limit: 1 } } } } } as unknown as typeof FIGURES
    const turns = testedTurns([turnOf([ask(), other])])
    const made = chatTestOf(with2, { agent: 'figures', as: { roles: ['finance-lead'] } }, turns, new Map([[turns[0]!.group, { ...NOTHING_WANTED, rows: { isWanted: true, inOrder: false, text: 'Example\\, Ltd' } }]]), 'x', () => null, madeUp)
    const read = TestSchema.parse(parse(made.text.ok ? made.text.text : ''))
    expect(read.start).toEqual({ warehouse: { order: [{ order_no: 'O-1', customer: 'C-1', net_amount: '10.50' }, { order_no: 'O-2', customer: 'C-1' }], customer: [{ customer_no: 'C-1', name: 'Example, Ltd' }] } } as never)
    expect(read.recorded!.map((one) => one.read)).toEqual(['stock-of-a-part'])
  })

  test('are said with their row when one does not fit', () => {
    const problem = (text: string) => problemOfMadeUp(i18n.t, model, 'order', text)
    expect(problem('order_no,net_amount\nO-1,10.50\n')).toBeNull()
    expect(problem('order_no,net_amount\nO-1,10.50\nO-2,"1.000,50"')).toStartWith('Row 2: "1.000,50" cannot stand in the field "net_amount"')
    expect(problem('order_no,nett\nO-1,10.50')).toStartWith('Row 1: The business object "order" has no field "nett".')
    expect(problem('order_no\nO-1\nO-1')).toStartWith('Row 2: This row has the same "order_no" as row 1')
    expect(problem('order_no,\nO-1,1')).toStartWith('Line 1 has an empty name.')
    expect(problem('order_no\nO-1,1')).toBe('Line 2 has more values than the first line has names.')
    expect(problem('order_no,order_no\n1,1')).toBe('Line 1 names a field twice.')
  })

  test('there are none for tables that came as a file, and none for a system that nobody asked', () => {
    const targets = packageOf('targets').model
    expect(databasesOf(targets, [ask({ id: 'ask-targets', query: { ...RAN, system: 'tables', tables: ['target'] } as never })])).toEqual([])
    expect(databasesOf(model, [ask({ state: 'failed' }), ask({ query: undefined }), tool({ key: 'x' })])).toEqual([])
    // a file that the person had added in that message is no table of the map
    expect(databasesOf(model, [ask({ query: { ...RAN, tables: ['constructor', 'my_list'] } })])).toEqual([])
  })
})
