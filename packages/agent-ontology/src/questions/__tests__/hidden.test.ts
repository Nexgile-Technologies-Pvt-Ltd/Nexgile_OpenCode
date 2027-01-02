/** What a question does with a value that the database hides from the account. What each real database hides, and says of it: `hidden-tests.ts` of the Runtime. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { checkNumber } from '@nexgile/agent-spec/meanings'
import type { ColumnDescription, TableDescription } from '../../from-sql/index.ts'
import { refusedForNumber } from '../hidden.ts'
import { hiddenIn, NotWritten, QUESTION_SQL, writeQuestion, type QuestionTable } from '../index.ts'

const field = (more: Record<string, unknown>) => ({ agents_may: ['show', 'group', 'add_up'], ...more })
const FIELDS = {
  id: field({ type: 'integer', agents_may: ['show', 'join'] }), branch: field({ type: 'string', agents_may: ['show', 'group'] }), total: field({ type: 'string', format: 'decimal', column: 'amount_total' }), email: field({ type: 'string', agents_may: ['show', 'group'] }),
  sale: field({ type: 'integer', agents_may: ['show', 'join'] }),
}
const object = (id: string, fields: (keyof typeof FIELDS)[]) => ({ id, title: id, key: ['id'], table: `s.${id}`, fields: Object.fromEntries(fields.map((name) => [name, FIELDS[name]])), questions: { connection: 'c', rows: [{ who: 'role:buyer', all: true }] } })
const ASKABLE = askableOf({
  objects: { sales: object('sales', ['id', 'branch', 'total', 'email']), calls: object('calls', ['id', 'sale', 'branch']) }, links: { one: { title: 'of', from: { object: 'calls', fields: ['sale'] }, to: { object: 'sales', fields: ['id'] }, many: 'from' } }, numbers: {}, examples: {},
} as never, ['sales', 'calls'], () => true)
const check = (query: string): CheckedQuestion => {
  const found = checkQuestion(query, ASKABLE, { today: '2027-01-01', limit: 100 })
  if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
  return found.question
}

type Masked = ColumnDescription['masked']
const column = (name: string, kind: string, masked: Masked) => ({ name, kind, type: kind, nullable: true, ...(masked && { masked }) })
const tables = ({ masked, callsMasked, someRowsOnly }: { masked?: Masked; callsMasked?: Masked; someRowsOnly?: true }): (question: CheckedQuestion) => Map<string, QuestionTable> => {
  const described = (id: string): TableDescription => ({
    schema: 's', name: id, kind: 'table', readable: true, rows: { count: 1, how: 'counted' }, primaryKey: ['id'], uniqueKeys: [], foreignKeys: [], ...(someRowsOnly && id === 'calls' && { someRowsOnly }),
    columns: [column('id', 'integer', undefined), column('sale', 'integer', undefined), column('branch', 'text', id === 'calls' ? callsMasked : undefined), column('amount_total', 'decimal', masked), column('email', 'text', masked)],
  } as unknown as TableDescription)
  return (question) => new Map(question.tables.map(({ as, id }) => [as, { alias: as, fields: ASKABLE.tables.find((one) => one.id === id)!.fields, table: described(id), clocks: { from: 'UTC', to: 'UTC' }, seen: null }]))
}
const look = (query: string, hides: Parameters<typeof tables>[0], said?: { rows: boolean; values: boolean }) => { const question = check(query); return hiddenIn(question, tables(hides)(question), said) }
const refused = (query: string, masked: Masked) => look(query, { masked }).refused

/** What the answer is made of, what it shows, and what only chooses its rows. */
const MADE = [
  'select sum(total) from sales', 'select avg(total) as a from sales', 'select max(total) as a from sales', 'select count(total) as n from sales', 'select count(distinct email) as n from sales', 'select email, count(*) as n from sales group by email', 'select distinct email from sales',
  'select sum(case when total > 5 then 1 else 0 end) as n from sales', 'select branch, count(*) as n from sales group by branch having sum(total) > 5', 'select branch from sales group by branch order by sum(total)', 'select total * 2 as twice from sales',
  'select s.email, count(*) as n from calls c join sales s on c.sale = s.id group by s.email',
]
const CHOSEN = ['select id from sales where total > 5', "select count(*) as n from sales where email = 'a@acme.test'", 'select id from sales order by total', "select count(*) as n from calls c join sales s on c.sale = s.id where s.email is not null"]

describe('a value that the database hides', () => {
  test.each(MADE)('makes no answer: %s', (query) => {
    for (const masked of ['shown', 'everywhere'] as const) expect(refused(query, masked)).toMatch(/^The database does not show this connection what stands in "sales\.(total|email)": it gives something else in its place/)
    // it says that there is a mask, and not whether it hides something from this account
    expect(look(query, { masked: 'maybe' })).toMatchObject({ refused: null, notes: [expect.stringMatching(/^The database has a rule \(a mask\) .*"sales\.(total|email)", and does not say whether it did so/)] })
    expect(look(query, {})).toEqual({ refused: null, notes: [] })
  })

  test.each(CHOSEN)('chooses rows only where the database still goes by the real one: %s', (query) => {
    expect(refused(query, 'shown')).toBeNull()
    expect(refused(query, 'everywhere')).toMatch(/"sales\.(total|email)"/)
  })

  test('is shown when it is a text, and never when it is a number, which would look like a real one', () => {
    expect(look('select id, email from sales', { masked: 'shown' })).toEqual({ refused: null, notes: [expect.stringMatching(/^The database hides what stands in "sales\.email" from this connection/)] })
    expect(refused('select id, total from sales', 'shown')).toContain('"sales.total"')
    expect(refused("select id, total from sales where email = 'a@acme.test'", 'everywhere')).toContain('"sales.total" and "sales.email"')
  })

  test('changes nothing in a question that does not name it', () => {
    for (const query of ['select count(*) as n from sales', 'select branch, count(*) as n from sales group by branch', 'select id from calls']) expect(look(query, { masked: 'everywhere' })).toEqual({ refused: null, notes: [] })
  })

  test('the query is not written then', () => {
    const question = check('select sum(total) from sales')
    expect(() => writeQuestion(QUESTION_SQL.sqlserver, question, tables({ masked: 'shown' })(question), { today: '2027-01-01' })).toThrow(NotWritten)
  })
})

describe('a database that says after a question what it has hidden', () => {
  const [sum, names] = ['select sum(total) from sales', 'select id, email from sales']
  test('nothing: the mask that it names was not for this account', () => {
    expect(look(sum, { masked: 'maybe' }, { rows: false, values: false })).toEqual({ refused: null, notes: [] })
  })
  test('a value: an answer that is made of it goes to nobody', () => {
    expect(look(sum, { masked: 'maybe' }, { rows: false, values: true }).refused).toContain('"sales.total"')
    expect(look(names, { masked: 'maybe' }, { rows: false, values: true })).toMatchObject({ refused: null, notes: [expect.stringContaining('"sales.email"')] })
  })
  test('a value of a view, which names no mask: it can be any of them', () => {
    expect(look("select branch, sum(total) as n from sales where email = 'a@acme.test' group by branch", {}, { rows: false, values: true }).refused).toContain('"sales.branch", "sales.total" or "sales.email"')
    expect(look('select branch, email from sales', {}, { rows: false, values: true })).toMatchObject({ refused: null, notes: [expect.stringContaining('"sales.branch" or "sales.email"')] })
    // the one that is named is the one
    expect(look("select c.branch, count(*) as n from calls c join sales s on c.sale = s.id where s.email = 'a@acme.test' group by c.branch", { masked: 'maybe' }, { rows: false, values: true }).refused).not.toContain('calls.branch')
  })
  test('rows: of each table of the question, because it does not say of which', () => {
    expect(look('select count(*) as n from calls', {}, { rows: true, values: false }).notes).toEqual([expect.stringMatching(/^The database has rules for the rows of "calls", and shows this connection only those/)])
    expect(look('select count(*) as n from calls', { someRowsOnly: true }, { rows: false, values: false }).notes).toEqual([])
  })
})

test('a table with rules for its rows says so, and only that one', () => {
  expect(look('select count(*) as n from calls c join sales s on c.sale = s.id', { someRowsOnly: true })).toEqual({ refused: null, notes: [expect.stringMatching(/^The database has rules for the rows of "calls", and .* takes it for all of "calls"\.$/)] })
  expect(look('select count(*) as n from sales', { someRowsOnly: true }).notes).toEqual([])
})

test('a number with one meaning is not worked out of hidden values either', () => {
  const number = (formula: string, where?: string) => {
    const found = checkNumber({ object: 'sales', formula, ...(where !== undefined && { where }) } as never, { fields: object('sales', ['id', 'branch', 'total', 'email']).fields as never })
    expect(found.problems).toEqual([])
    return found
  }
  const at = (masked: Masked) => { const question = check('select id from sales'); return tables({ masked })(question).get('t0')! }
  expect(refusedForNumber(number('sum(total)'), at('shown'))).toContain('"total"')
  expect(refusedForNumber(number('sum(total)'), at('maybe'))).toBeNull()
  expect(refusedForNumber(number('count()', 'total > 5'), at('shown'))).toBeNull()
  expect(refusedForNumber(number('count()', 'total > 5'), at('everywhere'))).toContain('"total"')
  expect(refusedForNumber(number('count()'), at('everywhere'), 'email')).toContain('"email"')
  expect(refusedForNumber(number('count()'), at('everywhere'))).toBeNull()
})
