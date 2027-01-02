/**
 * How many rows are marked as deleted, and whether a line "Total" stands among the others, is asked beside the answer too (PRV-6, #2481). Whoever gets only some rows, or no value of these columns, hears
 * of these rows alone. What is right is worked out here from the rows, as in beside-rights.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type AcrossWorld, acrossWorld, ENTRIES } from './across-world.ts'

const may = (...agents_may: string[]) => ({ agents_may })
const text = (title: string) => ({ type: 'string', title, description: `${title}.`, ...may('show', 'group') })
const FIELDS = {
  region: text('Region'), branch: text('Branch'), month: text('Month'), net: { type: 'string', format: 'decimal', title: 'Net', description: 'Net.', ...may('show', 'add_up') },
  is_deleted: { type: 'boolean', title: 'Deleted', description: 'Deleted.', ...may('show', 'group') }, active: { type: 'integer', title: 'Active', description: 'Active.', ...may('show', 'group') },
}
const HEAD = { questions: { connection: 'erp', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] } }
interface Row { region: 'North' | 'South'; branch: string; month: string; net: number; is_deleted: boolean; active: 0 | 1 }
/** A spreadsheet has a line for each branch and month, and one more for each month. In the South another one stands below all of them. */
const linesOf = (region: Row['region'], branches: readonly string[], deleted: number, gone: number): Row[] => {
  const each = ['2026-01', '2026-02', '2026-03', '2026-04'].flatMap((month, at) => {
    const all = branches.map((branch, place): Row => ({ region, branch, month, net: (at + 1) * 10 + place, is_deleted: at * branches.length + place < deleted, active: (at * branches.length + place) % gone === 0 ? 0 : 1 }))
    return [...all, { region, branch: 'Total', month, net: all.reduce((sum, { net }) => sum + net, 0), is_deleted: false, active: 1 } satisfies Row]
  })
  return each
}
const SOUTH = linesOf('South', ['Neckar', 'Isar', 'Main'], 5, 2)
const ROWS: readonly Row[] = [...linesOf('North', ['Alster', 'Elbe'], 3, 4), ...SOUTH, { region: 'South', branch: 'Gesamt', month: 'all', net: SOUTH.reduce((sum, { branch, net }) => (branch === 'Total' ? sum + net : sum), 0), is_deleted: false, active: 1 }]
const WORDS = ['Total', 'Gesamt']

let a: AcrossWorld
beforeAll(async () => {
  a = await acrossWorld(async ({ erpShop }) => {
    await erpShop.admin.query(`create table sales.figures (region text, branch text, month text, net numeric(20, 2), is_deleted boolean, active int, primary key (region, branch, month)); grant select on sales.figures to ${erpShop.reader}`)
    await erpShop.admin.query('insert into sales.figures select * from json_populate_recordset(null::sales.figures, $1)', [JSON.stringify(ROWS)])
  }, undefined, { entries: { ...ENTRIES, 'object/figure': { title: 'Figure', table: 'sales.figures', key: ['region', 'branch', 'month'], ...HEAD, fields: FIELDS } } })
  await a.fields(a.editor, { region: ['North'] })
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

type Said = 'deleted' | 'active' | 'total'
const QUESTIONS: ReadonlyArray<readonly [query: string, says: readonly Said[], takes?: (row: Row) => boolean]> = [
  ['SELECT sum(net) AS n FROM figure', ['deleted', 'active', 'total']],
  ['SELECT count(*) AS n FROM figure', ['deleted', 'active', 'total']],
  ['SELECT avg(net) AS n FROM figure', ['deleted', 'active', 'total']],
  ['SELECT branch, sum(net) AS n FROM figure GROUP BY branch ORDER BY n DESC', ['deleted', 'active', 'total']],
  ["SELECT sum(net) AS n FROM figure WHERE month = '2026-01'", ['deleted', 'active', 'total'], ({ month }) => month === '2026-01'],
  ['SELECT sum(net) AS n FROM figure WHERE NOT is_deleted', ['active', 'total'], ({ is_deleted }) => !is_deleted],
  ['SELECT count(*) AS n FROM figure WHERE active = 1', ['deleted', 'total'], ({ active }) => active === 1],
  ["SELECT sum(net) AS n FROM figure WHERE branch <> 'Total'", ['deleted', 'active', 'total'], ({ branch }) => branch !== 'Total'],
]
const OWN_ROWS = { rows: { by: 'column', tables: [{ schema: 'sales', name: 'figures', sees: 'own', column: 'region', is: 'field', field: 'region' }] } } as const
/** What the sentences say of marked rows and of lines with a total: `deleted 3`, `Total 4`. */
const heard = (notes: readonly string[]): string[] => notes.flatMap((note) => {
  const marked = /^"(Deleted|Active)" of "Figure" is (?:yes|no) for (\d+) of these rows/.exec(note)
  return marked ? [`${marked[1]!.toLowerCase()} ${marked[2]}`] : note.includes('has lines that hold a total of the others') ? [...note.matchAll(/"([^"]*)" (\d+)/g)].map(([, value, many]) => `${value} ${many}`) : []
}).toSorted()
const held = (rows: readonly Row[], says: readonly Said[], takes: (row: Row) => boolean = () => true): string[] => {
  const all = rows.filter(takes)
  const many = (word: string, is: (row: Row) => boolean): string[] => { const n = all.filter(is).length; return n === 0 ? [] : [`${word} ${n}`] }
  return says.flatMap((one) => (one === 'deleted' ? many(one, ({ is_deleted }) => is_deleted) : one === 'active' ? many(one, ({ active }) => active === 0) : WORDS.flatMap((word) => many(word, ({ branch }) => branch === word)))).toSorted()
}

test('whoever gets only some rows hears how many of these are marked and which of these hold a total, and who reads along hears no more', async () => {
  const north = ROWS.filter(({ region }) => region === 'North')
  await a.set(a.erp, OWN_ROWS as never)
  await a.fields(a.admin, { region: ['North', 'South'] })
  for (const [query, says, takes] of QUESTIONS) {
    for (const [who, rows, more] of [['one of both', ROWS, { who: a.admin }], ['one of the North', north, {}], ['one of both, and one of the North reads it', north, { who: a.admin, readers: [a.admin.userId, a.editor.userId] }], ['one of both again', ROWS, { who: a.admin }]] as const) {
      const { question, answer } = await a.ask(query, more)
      expect([who, query, question.message, heard(answer?.notes ?? [])]).toEqual([who, query, null, held(rows, says, takes)])
      const sent = await a.sent(question.id)
      expect([who, query, sent.length > 1, new Set(sent.map(({ state }) => state)), new Set(sent.map(({ userId }) => userId))]).toEqual([who, query, true, new Set(['ok']), new Set([('who' in more ? a.admin : a.editor).userId])])
    }
  }
  await a.fields(a.admin, {})
}, 120_000)

test('no number of a hidden column is said, and nobody is written down as refused for a look that they never asked for', async () => {
  const hidden = ['is_deleted', 'active', 'branch'] as const
  const denied = async (): Promise<number> => Number((await a.sql`select count(*) as n from audit_events where action = 'data.asked' and outcome = 'denied'`)[0]!.n)
  for (const shown of ['nothing', 'whether', 'last_four'] as const) {
    await a.set(a.erp, { hidden: hidden.map((column) => ({ schema: 'sales', table: 'figures', column, shown })) })
    const before = await denied()
    for (const more of [{}, { isForOthers: true, isProgram: true }]) for (const [query] of QUESTIONS.filter(([one]) => !hidden.some((column) => one.includes(column)))) {
      const { question, answer } = await a.ask(query, more)
      expect([shown, query, question.message, heard(answer?.notes ?? [])]).toEqual([shown, query, null, []])
      // that nobody looked is said all the same
      expect([shown, query, answer!.notes.filter((note) => note.startsWith('Nothing here looks at whether ')).length]).toEqual([shown, query, 2])
      expect([shown, query, (await a.sent(question.id)).filter(({ state }) => state !== 'ok')]).toEqual([shown, query, []])
    }
    expect([shown, await denied() - before]).toEqual([shown, 0])
  }
}, 120_000)
