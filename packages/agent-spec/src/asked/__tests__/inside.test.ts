/** END-5 (#2215): "Garden" has groups below it. What a query says of them, and what whoever asks for one of them hears. Real databases answer the same in `ontology-checks/__tests__/inside-tests.ts`. */
import { describe, expect, test } from 'bun:test'
import { object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, belowToo, checkQuestion, MOST_LEVELS } from '../index.ts'
import { read } from './world.ts'

type Field = Parameters<typeof object>[3][string]
const field = (title: string, more: object = {}) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'], ...more }) as Field
const group = { ...object('product-group', 'erp', ['no'], { no: field('Number'), title: field('Title'), upper_no: field('Upper group', { nullable: true }) }), title: 'Product group' }
const sale = { ...object('sale', 'erp', ['no'], { no: field('Number'), group_no: field('Group', { nullable: true }), town: field('Town'), amount: field('Amount', { format: 'decimal', agents_may: ['show', 'add_up'] }) }), title: 'Sales' }
const person = { ...object('person', 'erp', ['no'], { no: field('Number'), name: field('Name', { personal: true }), boss_no: field('Boss', { nullable: true }) }), title: 'People' }
const LINKS = {
  tree: { title: 'lies in', from: { object: 'product-group', fields: ['upper_no'] }, to: { object: 'product-group', fields: ['no'] }, many: 'from', inside: true },
  sold: { title: 'is of', from: { object: 'sale', fields: ['group_no'] }, to: { object: 'product-group', fields: ['no'] }, many: 'from' },
  boss: { title: 'works for', from: { object: 'person', fields: ['boss_no'] }, to: { object: 'person', fields: ['no'] }, many: 'from', inside: true },
}
const mapOf = (links: object): Askable => askableOf({ objects: { 'product-group': group, sale, person }, links, numbers: {}, things: {}, matches: {}, examples: {} } as never, ['product-group', 'sale', 'person'], () => true, ['sales'])
const askable = mapOf(LINKS)
const checked = (query: string, map = askable) => {
  const found = checkQuestion(query, map, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
const refused = (query: string, map = askable): string => { const found = checkQuestion(query, map, { today: '2026-12-31', limit: 500 }); return found.ok ? 'goes' : found.problems.map(({ message }) => message).join(' ') }
const FROM = 'FROM sale s JOIN product_group g ON g.no = s.group_no'

describe('inside() and level()', () => {
  test('bring the rows above along, once for each table, and a question without them stays as it is', () => {
    const question = checked(`SELECT level(g.title, 1) AS main, sum(s.amount) AS total ${FROM} WHERE inside(g.title, 'Garden') GROUP BY 1`)
    expect(question.tables.map(({ as, isAbove, isOptional }) => [as, isAbove ?? false, isOptional])).toEqual([['t0', false, false], ['t1', false, false], ...Array.from({ length: MOST_LEVELS - 1 }, (_, at) => [`t${at + 2}`, true, true])] as never)
    expect(checked(`SELECT sum(s.amount) AS total ${FROM} WHERE g.title = 'Garden'`).tables).toHaveLength(2)
  })
  test('say how they are written when something is wrong with them', () => {
    for (const [query, says] of [
      [`SELECT count(*) AS n ${FROM} WHERE inside(g.title)`, "Write inside(group.title, 'Garden')"],
      [`SELECT count(*) AS n ${FROM} WHERE inside('Garden', g.title)`, "Write inside(group.title, 'Garden')"],
      [`SELECT level(g.title, 0) AS main, count(*) AS n ${FROM} GROUP BY 1`, 'There are 10 levels at most.'],
      [`SELECT level(g.title) AS main, count(*) AS n ${FROM} GROUP BY 1`, 'Write level(group.title, 1)'],
      ["SELECT count(*) AS n FROM sale WHERE inside(town, 'Berlin')", 'The map says so of product_group and person: bring it in with JOIN, and name a column of it.'],
    ] as const) expect([query, refused(query)]).toEqual([query, expect.stringContaining(says)])
    const { tree: _, boss: __, ...others } = LINKS
    expect(refused(`SELECT count(*) AS n ${FROM} WHERE inside(g.title, 'Garden')`, mapOf(others))).toContain('The map names no table whose rows lie in each other.')
  })
})

describe('whoever asks for one of them hears what lies below it', () => {
  const beside = (query: string, map = askable) => belowToo(checked(query, map), map)
  const notes = (query: string, ...rows: Array<Array<string | null>>) => beside(query).map(({ note }) => note(rows))
  const BELOW = `SELECT sum(s.amount) AS total ${FROM} WHERE`
  const five = [['0', 'Furniture', '1'], ['0', 'Tools', '1'], ['1', 'Chairs', '1'], ['1', 'Folding chairs', '1'], ['1', 'Tables', '1']]
  test('with their names, the nearest ones first', () => {
    expect(notes(`${BELOW} g.title = 'Garden'`, ...five)).toEqual(['Below "Garden" of "Product group" lie 5 others, such as "Furniture", "Tools" and "Chairs", and what belongs to them does not count here.'])
    expect(notes(`${BELOW} g.title = 'Tools'`, ['0', 'Saws', '1'])).toEqual(['Below "Tools" of "Product group" lies 1 other, "Saws", and what belongs to it does not count here.'])
    expect(notes(`${BELOW} g.title <> 'Garden'`, ...five.slice(0, 2))).toEqual(['Below "Garden" of "Product group" lie 2 others, "Furniture" and "Tools", and what belongs to them counts here all the same.'])
    expect(notes(`${BELOW} g.title = 'Chairs'`)).toEqual([null])
  })
  test('however the question names it', () => {
    for (const where of ["g.title IN ('Garden', 'House')", "lower(g.title) = 'garden'", "g.title LIKE '%Garden%'", "g.title = 'Garden' OR g.title = 'House'", "s.group_no = 'G'", "g.no = 'G'", "NOT g.title = 'Garden'"]) expect([where, beside(`${BELOW} ${where}`)]).toEqual([where, [expect.anything()]])
    expect(beside(`SELECT sum(s.amount) FILTER (WHERE g.title = 'Garden') AS garden, sum(CASE WHEN g.title = 'House' THEN s.amount ELSE 0 END) AS house ${FROM}`)).toHaveLength(2)
  })
  test('the source is asked about the groups alone, for those below and not for the one itself', () => {
    const [{ asks }] = beside(`${BELOW} g.title = 'Garden' AND s.town = 'Ulm'`) as [ReturnType<typeof beside>[number]]
    expect(asks.tables.map(({ id }) => id)).toEqual(Array.from({ length: MOST_LEVELS }, () => 'product-group'))
    expect(read(asks.where)).toStartWith('(((((')
    expect(read(asks.where)).toEndWith(' and (is_missing(t0.title) or not (t0.title == "Garden")))')
    expect(read(asks.where)).not.toContain('town')
  })
  test('nothing is asked when the question takes them already, names no group, or asks for those right below one', () => {
    for (const where of ["inside(g.title, 'Garden')", 'g.title IS NULL', "g.upper_no = 'G'", "s.town = 'Ulm'"]) expect([where, beside(`${BELOW} ${where}`).filter(({ asks }) => asks.keys.length > 0)]).toEqual([where, []])
    const { tree: { inside: _, ...tree }, ...others } = LINKS
    const plain = mapOf({ ...others, tree })
    expect(beside(`${BELOW} g.title = 'Garden'`, plain)).toEqual([])
  })
  test('no name is read out that is personal', () => {
    expect(notes("SELECT count(*) AS n FROM person WHERE no = '7'", ['3'])).toEqual(['Below "7" of "People" lie 3 others, and what belongs to them does not count here.'])
  })
  test('a line for each of them is one of them alone', () => {
    const query = `SELECT g.title, sum(s.amount) AS total ${FROM} GROUP BY g.title`
    expect(notes(query, ['4'])).toEqual(['Each line is one "Product group" alone, without what lies below it.'])
    expect(notes(query, ['0'])).toEqual([null])
    expect(notes(`SELECT level(g.title, 1) AS main, sum(s.amount) AS total ${FROM} GROUP BY 1`, ['0'])).toEqual([null])
  })
  test('what lies deeper than anybody looks is said', () => {
    expect(notes(`${BELOW} inside(g.title, 'Garden')`, ['2'])).toEqual(['2 of "Product group" lie deeper than 10 levels, or in a circle, and nobody looked higher than that.'])
    expect(notes(`${BELOW} inside(g.title, 'Garden')`, ['1'])).toEqual(['1 of "Product group" lies deeper than 10 levels, or in a circle, and nobody looked higher than that.'])
  })
})
