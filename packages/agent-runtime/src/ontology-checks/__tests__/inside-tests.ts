/**
 * Groups that lie in groups (#2215): goods lie in "Chairs", that lies in "Furniture", and that in "Garden". Each question goes up the tree on a real server, and the answer is the one that a walk through
 * the same rows gives here.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { type Askable, askableOf, belowToo, type CheckedQuestion, checkQuestion, everyTableOf, MOST_LEVELS } from '@nexgile/agent-spec/asked'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

type Engine = Extract<SqlEngine, 'postgresql' | 'mysql' | 'mariadb' | 'sqlserver' | 'oracle'> | 'sap'
/** The number, the title, and the one in which it lies. */
export const GROUPS: ReadonlyArray<readonly [no: string, title: string, upper: string | null]> = [
  ['G', 'Garden', null], ['GF', 'Furniture', 'G'], ['GFC', 'Chairs', 'GF'], ['GFCK', 'Folding chairs', 'GFC'], ['GFT', 'Tables', 'GF'], ['GT', 'Tools', 'G'],
  // some say of the highest one that it lies in itself
  ['H', 'House', 'H'], ['HK', 'Kitchen', 'H'], ['HKP', 'Pans', 'HK'],
  // the one above is not there, and one that is called nothing at all
  ['L', 'Lost', 'ZZ'],
  // two that lie in each other, by mistake
  ['RA', 'Round', 'RB'], ['RB', 'About', 'RA'],
  ...Array.from({ length: MOST_LEVELS }, (_, at) => [`D${at + 1}`, `Deep ${at + 1}`, at === 0 ? null : `D${at}`] as const),
]
/** Each group has sold something of its own, and one sale has no group. */
export const SALES: ReadonlyArray<readonly [no: number, group: string | null, amount: number]> = [...GROUPS.flatMap(([no], at) => [[2 * at, no, 2 ** at], [2 * at + 1, no, 0.25]] as const), [900, null, 5000], [901, 'NN', 7000]]

const at = (no: string | null) => GROUPS.find(([own]) => own === no)
/** From a group up to the highest one. */
export const pathOf = (no: string | null, hidden: readonly string[] = []): Array<readonly [string, string]> => {
  const path: Array<readonly [string, string]> = []
  for (let one = at(no); one && !hidden.includes(one[0]) && path.length < MOST_LEVELS; one = one[2] === one[0] ? undefined : at(one[2])) path.push([one[0], one[1]])
  return path
}
const isIn = (group: string | null, ...titles: string[]): boolean => pathOf(group).some(([, title]) => titles.includes(title))
const levelOf = (group: string | null, level: number, hidden?: readonly string[]): string | null => { const path = pathOf(group, hidden); return path.length === 0 ? null : (path[Math.max(path.length - level, 0)]![1]) }
const sum = (only: (group: string | null) => boolean): string => String(SALES.filter(([, group]) => only(group)).reduce((all, [,, amount]) => all + amount, 0))
const grouped = (level: number, only: (group: string | null) => boolean = (group) => at(group) !== undefined): Array<[string, string]> => {
  const all = new Map<string, number>()
  for (const [, group, amount] of SALES) if (only(group)) { const name = levelOf(group, level)!; all.set(name, (all.get(name) ?? 0) + amount) }
  return [...all].map(([name, amount]): [string, string] => [name, String(amount)]).toSorted(([a], [b]) => (a < b ? -1 : 1))
}
const JOINED = 'from sale s join product_group g on g.no = s.group_no'
/** Without a circle: nobody can say which of the two is the higher one. */
const NO_CIRCLE = "g.no <> 'RA' and g.no <> 'RB'"
const notRound = (group: string | null): boolean => at(group) !== undefined && !['RA', 'RB'].includes(group!)
export const INSIDE_QUESTIONS: ReadonlyArray<readonly [string, () => unknown[][]]> = [
  [`select sum(s.amount) as total ${JOINED} where g.title = 'Garden'`, () => [[sum((group) => group === 'G')]]],
  [`select sum(s.amount) as total ${JOINED} where inside(g.title, 'Garden')`, () => [[sum((group) => isIn(group, 'Garden'))]]],
  [`select sum(s.amount) as total ${JOINED} where inside(g.no, 'GF')`, () => [[sum((group) => isIn(group, 'Furniture'))]]],
  ["select sum(sale.amount) as total from sale where inside(product_group.title, 'House')", () => [[sum((group) => isIn(group, 'House'))]]],
  [`select sum(s.amount) as total ${JOINED} where inside(g.title, 'Kitchen', 'Chairs')`, () => [[sum((group) => isIn(group, 'Kitchen', 'Chairs'))]]],
  [`select sum(s.amount) as total ${JOINED} where not inside(g.title, 'Garden')`, () => [[sum((group) => at(group) !== undefined && !isIn(group, 'Garden'))]]],
  [`select sum(s.amount) as total ${JOINED} where inside(g.title, 'Round')`, () => [[sum((group) => ['RA', 'RB'].includes(group ?? ''))]]],
  [`select sum(s.amount) as total ${JOINED} where inside(g.title, 'Deep 1') or s.no = 900`, () => [[sum((group) => isIn(group, 'Deep 1'))]]],
  [`select sum(s.amount) filter (where inside(g.title, 'Garden')) as garden, sum(case when inside(g.title, 'House') then s.amount else 0 end) as house, sum(s.amount) as total ${JOINED}`, () => [[sum((group) => isIn(group, 'Garden')), sum((group) => isIn(group, 'House')), sum((group) => at(group) !== undefined)]]],
  ["select g.title from product_group g where inside(g.title, 'Garden') order by g.title", () => GROUPS.filter(([no]) => isIn(no, 'Garden')).map(([, title]) => [title]).toSorted(([a], [b]) => (a! < b! ? -1 : 1))],
  ["select count(*) as n from product_group g where inside(g.title, 'Furniture')", () => [['4']]],
  [`select level(g.title, 1) as main, sum(s.amount) as total ${JOINED} where ${NO_CIRCLE} group by level(g.title, 1) order by main`, () => grouped(1, notRound)],
  [`select level(g.title, 2) as part, sum(s.amount) as total ${JOINED} where inside(g.title, 'Garden') group by 1 order by 1`, () => grouped(2, (group) => isIn(group, 'Garden'))],
  [`select level(g.title, 3) as part, sum(s.amount) as total ${JOINED} where ${NO_CIRCLE} group by 1 order by 1`, () => grouped(3, notRound)],
  [`select level(g.title, 1) as main, level(g.title, 2) as part, count(*) as n ${JOINED} where inside(g.title, 'House') group by 1, 2 order by n desc, 2`, () => [['House', 'Kitchen', '4'], ['House', 'House', '2']]],
  ["select count(*) as n from sale s where exists (select 1 from product_group g where g.no = s.group_no and inside(g.title, 'Garden'))", () => [[String(SALES.filter(([, group]) => isIn(group, 'Garden')).length)]]],
  ["select count(*) as n from product_group p where not exists (select 1 from sale s join product_group g on g.no = s.group_no where s.group_no = p.no and inside(g.title, 'Garden', 'House'))", () => [[String(GROUPS.filter(([no]) => !isIn(no, 'Garden', 'House')).length)]]],
  ["select g.no, level(g.title, 1) as main from product_group g where inside(g.no, 'HK', 'L') order by g.no", () => [['HK', 'House'], ['HKP', 'House'], ['L', 'Lost']]],
]
const LEFT = (group: string, below: string): string => `Below "${group}" of "Product group" ${below} does not count here.`
/** What whoever asks for one group alone hears of those below it. */
const INSIDE_NOTES: ReadonlyArray<readonly [string, ReadonlyArray<string | null>]> = [
  [`select sum(s.amount) as total ${JOINED} where g.title = 'Garden'`, [LEFT('Garden', 'lie 5 others, such as "Furniture", "Tools" and "Chairs", and what belongs to them')]],
  [`select sum(s.amount) as total ${JOINED} where g.title = 'House'`, [LEFT('House', 'lie 2 others, "Kitchen" and "Pans", and what belongs to them')]],
  [`select sum(s.amount) as total ${JOINED} where g.title like '%kitch%'`, [LEFT('kitch', 'lies 1 other, "Pans", and what belongs to it')]],
  ["select sum(s.amount) as total from sale s where s.group_no = 'D1'", [LEFT('D1', 'lie 9 others, such as "Deep 2", "Deep 10" and "Deep 3", and what belongs to them')]],
  [`select sum(s.amount) as total ${JOINED} where g.title = 'Pans'`, [null]],
  [`select g.title, sum(s.amount) as total ${JOINED} group by g.title`, ['Each line is one "Product group" alone, without what lies below it.']],
  [`select sum(s.amount) as total ${JOINED} where inside(g.title, 'Garden')`, ['2 of "Product group" lie deeper than 10 levels, or in a circle, and nobody looked higher than that.']],
]
/** What the source says to each of the small questions. */
export async function expectNotes(askable: Askable, ask: (question: CheckedQuestion) => unknown[][] | Promise<unknown[][]>): Promise<void> {
  for (const [query, wanted] of INSIDE_NOTES) {
    const found = checkQuestion(query, askable, { today: '2027-01-01', limit: 1000 })
    if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
    const notes: Array<string | null> = []
    for (const { asks, note } of belowToo(found.question, askable)) notes.push(note((await ask(asks)).map((row) => row.map((cell) => (cell === null ? null : String(cell))))))
    expect([query, notes]).toEqual([query, [...wanted]])
  }
}
export const insideObjects = (place: (table: string) => string, columnOf: (field: string) => string) => {
  const text = (name: string, more: object = {}) => ({ type: 'string', column: columnOf(name), agents_may: ['show', 'group', 'join'], ...more })
  const questions = { connection: 'c', time_zone: 'UTC', rows: [{ who: 'role:every', all: true }, { who: 'role:few', where: "title != 'Furniture'" }] }
  return {
    'product-group': { title: 'Product group', table: place('product_group'), key: ['no'], fields: { no: text('no'), title: text('title'), upper_no: text('upper_no', { nullable: true }) }, questions },
    sale: {
      title: 'Sale', table: place('sale'), key: ['no'], questions: { ...questions, rows: [{ who: 'role:few', all: true }] },
      fields: { no: { type: 'integer', column: columnOf('no'), agents_may: ['show', 'group', 'join'] }, group_no: text('group_no', { nullable: true }), amount: { type: 'string', format: 'decimal', column: columnOf('amount'), agents_may: ['show', 'add_up'], currency: 'EUR' } },
    },
  }
}
export const INSIDE_LINKS = {
  'group-in-group': { title: 'lies in', from: { object: 'product-group', fields: ['upper_no'] }, to: { object: 'product-group', fields: ['no'] }, many: 'from', inside: true },
  'group-of-sale': { title: 'is of', from: { object: 'sale', fields: ['group_no'] }, to: { object: 'product-group', fields: ['no'] }, many: 'from' },
}
/** 1.50 and 1.5 are the same. */
export const plainly = (rows: unknown[][]): unknown[][] => rows.map((row) => row.map((cell) => (typeof cell === 'string' && /^-?\d+(?:\.\d+)?$/.test(cell) ? String(Number(cell)) : cell)))

export function insideTests(engine: Engine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const column = (field: string): string => columnIn(engine as SqlEngine, field)
  let server: MeaningsServer
  let opened: OpenedDatabase
  const tables = new Map<string, QuestionTable['table']>()
  const objects = insideObjects((table) => `x.${column(table)}`, column)
  const askableFor = (roles?: string[]): Askable => ({ ...askableOf({ objects, links: INSIDE_LINKS, numbers: {}, examples: {} } as never, Object.keys(objects), () => true, roles), isAcross: true })

  beforeAll(async () => {
    server = await start()
    const letters = engine === 'oracle' ? 'varchar2(40)' : 'varchar(40)'
    const amount = engine === 'postgresql' ? 'numeric(18, 2)' : engine === 'oracle' ? 'number(18, 2)' : 'decimal(18, 2)'
    const make = async (table: string, columns: Record<string, string>, rows: ReadonlyArray<ReadonlyArray<string | number | null>>): Promise<void> => {
      const place = `${sql.quoted(server.schema)}.${sql.quoted(column(table))}`
      await server.run(`create table ${place} (${Object.entries(columns).map(([name, type]) => `${sql.quoted(column(name))} ${type}`).join(', ')})`)
      for (const row of rows) await server.run(`insert into ${place} values (${row.map((value) => (value === null ? 'null' : typeof value === 'number' ? value : `'${value}'`)).join(', ')})`)
    }
    await make('product_group', { no: `${letters} not null primary key`, title: letters, upper_no: letters }, GROUPS)
    await make('sale', { no: 'int not null primary key', group_no: letters, amount }, SALES)
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const found = await opened.reader.describe(['product_group', 'sale'].map((name) => ({ schema: server.schema, name: column(name) })))
    expect(found.notRead).toEqual([])
    for (const table of found.tables) tables.set(table.name, table)
  }, 300_000)
  afterAll(async () => { await opened?.close(); await server?.close() }, 60_000)

  const ask = async (question: string, roles?: string[]): Promise<unknown[][]> => {
    const askable = askableFor(roles)
    const found = checkQuestion(question, askable, { today: '2027-01-01', limit: 1000 })
    if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
    return answerTo(found.question, askable)
  }
  const answerTo = async (question: CheckedQuestion, askable: Askable): Promise<unknown[][]> => {
    const own = (id: string) => askable.tables.find((one) => one.id === id)!
    const asked: WrittenQuestion = writeQuestion(sql, question, new Map(everyTableOf(question).map(({ as, id }) => [as, { alias: as, fields: own(id).fields, table: tables.get(own(id).place.slice(2))!, clocks: { from: 'UTC', to: 'UTC' }, seen: own(id).seen?.where ?? null }])), { today: '2027-01-01', person: { id: 'p', email: 'p@acme.test' } })
    const text = asked.parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join('')
    const rows = await opened.connection.query(text, asked.values)
    return rows.map((row) => asked.read(asked.names.map((one) => { const cell = row[one] ?? row[one.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) })) as unknown[])
  }

  describe(`groups that lie in groups, on ${engine}`, () => {
    test('a group with everything below it, and the main group of each row', async () => {
      for (const [question, wanted] of INSIDE_QUESTIONS) expect([question, plainly(await ask(question))]).toEqual([question, plainly(wanted())])
    }, 120_000)

    test('whoever asks for one group hears what lies below it', async () => { const askable = askableFor(); await expectNotes(askable, (question) => answerTo(question, askable)) }, 60_000)

    // the made-up SAP answers questions, and describes its tables by itself
    test.skipIf(engine === 'sap')('a draft counts how the rows lie in each other', async () => {
      const above = (no: string | null) => { const own = at(no); return own && own[2] !== own[0] ? at(own[2]) : undefined }
      const lower = GROUPS.filter(([no]) => above(no))
      expect(await opened.reader.treeShape!(tables.get(column('product_group'))!, column('upper_no'), column('no'))).toEqual({ lower: lower.length, uppers: new Set(lower.map(([,, upper]) => upper)).size, deeper: lower.filter(([,, upper]) => above(upper)).length })
    }, 60_000)

    test('nobody learns of a group that they may not see, and what lies below it stands alone', async () => {
      const hidden = ['GF']
      const seen = (group: string | null): boolean => at(group) !== undefined && !hidden.includes(group!)
      expect(plainly(await ask(`select sum(s.amount) as total ${JOINED} where inside(g.title, 'Garden')`, ['few']))).toEqual([[sum((group) => group === 'G' || group === 'GT')]])
      expect(plainly(await ask(`select sum(s.amount) as total ${JOINED} where inside(g.title, 'Furniture')`, ['few']))).toEqual([['0']])
      const names = await ask(`select g.title, level(g.title, 1) as main from product_group g where ${NO_CIRCLE} order by g.title`, ['few'])
      expect(names).toEqual(GROUPS.filter(([no]) => seen(no) && notRound(no)).map(([no, title]) => [title, levelOf(no, 1, hidden)]).toSorted(([a], [b]) => (a! < b! ? -1 : 1)))
      expect(names).toContainEqual(['Folding chairs', 'Chairs'])
    }, 60_000)
  })
}
