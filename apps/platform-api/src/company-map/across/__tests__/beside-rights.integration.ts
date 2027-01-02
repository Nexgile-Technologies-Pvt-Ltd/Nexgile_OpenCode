/**
 * What stands below an answer is asked with a question of its own (PRV-6, #2481): which currencies there are, how many rows are cancelled, how many customers have one name. Whoever gets only some rows
 * of a source, or no value of a column, hears there no value and no number of the others. What is right is worked out here from the rows.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type AcrossWorld, acrossWorld, ENTRIES } from './across-world.ts'

const may = (...agents_may: string[]) => ({ agents_may })
const text = (title: string, more: object = {}) => ({ type: 'string', title, description: `${title}.`, ...may('show', 'group'), ...more })
const decimal = (title: string) => ({ type: 'string', format: 'decimal', title, description: `${title}.`, ...may('show', 'add_up') })
const HEAD = { questions: { connection: 'erp', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] } }
/** Each column of this table makes the answer say something more. */
const FIELDS = {
  no: { type: 'integer', title: 'Number', description: 'Its number.', ...may('show', 'group') }, region: text('Region'), buyer: text('Buyer'), phone: text('Phone'),
  net: decimal('Net'), waehr: text('Currency', { maxLength: 3 }), kind: text('Kind'), status: text('Status', { description: 'AK: active. ST: cancelled, it never went out. VD: void, entered by mistake.' }),
  menge: decimal('Quantity'), meins: text('Unit', { maxLength: 3 }), price: decimal('Price'), per: { type: 'integer', title: 'Price per', description: 'Price for so many.', ...may('show', 'group') },
  ends_on: text('Ends on', { format: 'date' }), town: text('Town'),
}
type Row = Readonly<Record<keyof typeof FIELDS, string>>
/** What is in the South alone is nowhere in the North. */
const row = (no: number, region: 'North' | 'South', at: number): Row => {
  const isNorth = region === 'North'
  const one = (...all: string[]): string => all[at % all.length]!
  return {
    no: String(no), region, buyer: isNorth ? one('Kranbau', 'Seilwerk', 'Kranbau', 'Hafenbau') : one('Kranbau', 'Turmbau', 'Turmbau', 'Gleisbau', 'Gleisbau'), phone: isNorth ? one('+49 1', 'n/a', `+49 ${no}`) : one('+49 2', 'unknown', 'n/a'),
    net: String(no * 10 + 0.5), waehr: isNorth ? one('EUR', 'USD') : one('EUR', 'CHF', 'GBP'), kind: isNorth ? one('invoice', 'invoice', 'credit_note') : one('invoice', 'refund', 'reversal'), status: isNorth ? one('AK', 'AK', 'ST') : one('AK', 'VD', 'ST', 'VD'),
    menge: String(no), meins: isNorth ? one('KG', 'ST') : one('KG', 'L', 'M'), price: String(no), per: isNorth ? one('1', '100') : one('1', '1000', '10000'), ends_on: isNorth ? one('2027-03-01', '9999-12-31') : one('2027-04-01', '2999-12-31', '9999-12-31'), town: isNorth ? one('Hamburg', 'HAMBURG', 'Kiel') : one('Hamburg', 'hamburg', 'ULM', 'Ulm'),
  }
}
const ROWS: readonly Row[] = [...Array.from({ length: 24 }, (_, at) => row(at + 1, 'North', at)), ...Array.from({ length: 31 }, (_, at) => row(at + 101, 'South', at))]

let a: AcrossWorld
beforeAll(async () => {
  a = await acrossWorld(async ({ erpShop }) => {
    await erpShop.admin.query(`create table sales.orders_made (no int primary key, region text, buyer text, phone text, net numeric(20, 2), waehr text, kind text, status text, menge numeric(20, 2), meins text, price numeric(20, 2), per int, ends_on date, town text); grant select on sales.orders_made to ${erpShop.reader}`)
    await erpShop.admin.query('insert into sales.orders_made select * from json_populate_recordset(null::sales.orders_made, $1)', [JSON.stringify(ROWS)])
  }, undefined, { entries: { ...ENTRIES, 'object/order': { title: 'Order', table: 'sales.orders_made', key: ['no'], ...HEAD, fields: FIELDS } } })
  await a.fields(a.editor, { region: ['North'] })
}, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

/** What makes the answer say more, which rows it goes through, and the columns of which it then says the values. */
const QUESTIONS: ReadonlyArray<readonly [query: string, saysOf: ReadonlyArray<keyof Row>, takes?: (row: Row) => boolean]> = [
  ['SELECT sum(net) AS n FROM order', ['kind', 'status']],
  ['SELECT region, sum(net) AS n FROM order GROUP BY region ORDER BY region', ['kind', 'status']],
  ['SELECT count(*) AS n FROM order', ['status']],
  ['SELECT sum(menge) AS n FROM order', ['meins', 'kind', 'status']],
  ['SELECT sum(menge * price) AS n FROM order', ['per', 'kind', 'status']],
  ['SELECT count(DISTINCT phone) AS n FROM order', ['phone', 'status']],
  ['SELECT count(*) AS n FROM order WHERE phone IS NOT NULL', ['phone', 'status']],
  ['SELECT max(ends_on) AS n FROM order', ['ends_on', 'status']],
  ["SELECT count(*) AS n FROM order WHERE ends_on > '2027-06-01'", ['status'], ({ ends_on }) => ends_on > '2027-06-01'],
  ['SELECT buyer, count(*) AS n FROM order GROUP BY buyer ORDER BY n DESC LIMIT 2', ['status']],
  ["SELECT count(*) AS n FROM order WHERE town = 'Hamburg'", ['town', 'status'], ({ town }) => town === 'Hamburg'],
  ["SELECT count(*) AS n FROM order WHERE town <> 'Hamburg'", ['town', 'status'], ({ town }) => town !== 'Hamburg'],
  ['SELECT count(DISTINCT town) AS n FROM order', ['status']],
  ['SELECT town, count(*) AS n FROM order GROUP BY town ORDER BY n DESC', ['status']],
]
const OWN_ROWS = { rows: { by: 'column', tables: [{ schema: 'sales', name: 'orders_made', sees: 'own', column: 'region', is: 'field', field: 'region' }] } } as const
/** `"KG" 12 and "ST" 12`. */
const valuesIn = (notes: readonly string[]): string[] => notes.flatMap((note) => [...note.matchAll(/"([^"]*)" (\d+)(?=, "| and "|\.|, and )/g)].map(([, value, many]) => `${value} ${many}`))
/** How many of these rows have each value of this column. Of a phone number and a day only what stands there for nothing is said, and of a town the other ways of writing the one that was asked for. */
const SAID: Partial<Record<keyof Row, RegExp>> = { phone: /^[a-z]/, ends_on: /^[29]999/, town: /^(?:HAMBURG|hamburg)$/ }
const countsOf = (rows: readonly Row[], column: keyof Row): string[] => [...Map.groupBy(rows, (one) => one[column])].filter(([value]) => SAID[column]?.test(value) ?? true).map(([value, all]) => `${value} ${all.length}`)
const held = (rows: readonly Row[], saysOf: ReadonlyArray<keyof Row>, takes: (row: Row) => boolean = () => true): string[] => saysOf.flatMap((column) => countsOf(column === 'town' ? rows : rows.filter(takes), column)).toSorted()

test('whoever gets only some rows hears the values and the numbers of these, and who reads along hears no more', async () => {
  const north = ROWS.filter(({ region }) => region === 'North')
  const only = [...new Set(ROWS.flatMap((one) => Object.values(one)))].filter((value) => !north.some((one) => Object.values(one).includes(value)))
  expect(only).toEqual(expect.arrayContaining(['CHF', 'refund', 'VD', 'L', 'unknown', '2999-12-31', '10000', 'Turmbau', 'hamburg', 'ULM']))
  await a.set(a.erp, OWN_ROWS as never)
  await a.fields(a.admin, { region: ['North', 'South'] })
  for (const [query, saysOf, takes] of QUESTIONS) {
    for (const [who, rows, more] of [['one of the North', north, {}], ['one of both', ROWS, { who: a.admin }], ['one of both, and one of the North reads it', north, { who: a.admin, readers: [a.admin.userId, a.editor.userId] }]] as const) {
      const { question, answer } = await a.ask(query, more)
      const notes = answer?.notes ?? []
      expect([who, query, question.message, valuesIn(notes).toSorted()]).toEqual([who, query, null, held(rows, saysOf, takes)])
      // the words of the map name the code of the South too, and they are no row of it
      const texts = [...notes, ...answer!.differs, ...answer!.facts].map((text) => text.replace(FIELDS.status.description, ''))
      if (rows === north) expect([who, query, only.filter((value) => texts.some((text) => text.includes(`"${value}"`)))]).toEqual([who, query, []])
      // the lines and how many there are when they are written alike, too
      if (rows === north) expect([who, query, answer!.rows.flat().filter((value) => value !== null && only.includes(value))]).toEqual([who, query, []])
      const alike = notes.flatMap((note) => /Written alike, there are (\d+)/.exec(note)?.[1] ?? [])
      expect([who, query, alike]).toEqual([who, query, query.includes('DISTINCT town') ? [String(new Set(rows.map(({ town }) => town.toLowerCase())).size)] : []])
      // each of them is a question of this person, in the record of the source
      const sent = await a.sent(question.id)
      expect([who, query, sent.length > 1, new Set(sent.map(({ state }) => state)), new Set(sent.map(({ userId }) => userId))]).toEqual([who, query, true, new Set(['ok']), new Set([('who' in more ? a.admin : a.editor).userId])])
    }
  }
  // what goes to nobody in particular has no answer, and so nothing beside it
  for (const [query] of QUESTIONS) { const { question, answer } = await a.ask(query, { isForOthers: true }); expect([query, answer, (await a.sent(question.id)).length]).toEqual([query, null, 1]) }
  await a.fields(a.admin, {})
}, 120_000)

test('no value of a hidden column is said, and nobody is written down as refused for a look that they never asked for', async () => {
  const hidden = ['phone', 'waehr', 'kind', 'status', 'meins', 'per'] as const
  const denied = async (): Promise<number> => Number((await a.sql`select count(*) as n from audit_events where action = 'data.asked' and outcome = 'denied'`)[0]!.n)
  for (const shown of ['nothing', 'whether', 'last_four'] as const) {
    await a.set(a.erp, { hidden: hidden.map((column) => ({ schema: 'sales', table: 'orders_made', column, shown })) })
    const before = await denied()
    // a person, and a program with a token that asks a number of the company
    for (const more of [{}, { isForOthers: true, isProgram: true }]) for (const [query, saysOf] of QUESTIONS.filter(([one]) => !one.includes('phone'))) {
      const { question, answer } = await a.ask(query, more)
      const says = saysOf.filter((column) => !hidden.some((one) => one === column))
      expect([shown, query, question.message, valuesIn(answer?.notes ?? []).toSorted()]).toEqual([shown, query, null, held(ROWS, says)])
      // that nobody looked is said all the same
      expect([shown, query, answer!.notes.some((note) => note.includes('"Status" of "Order"') && note.endsWith('every row counts.'))]).toEqual([shown, query, true])
      expect([shown, query, (await a.sent(question.id)).filter(({ state }) => state !== 'ok')]).toEqual([shown, query, []])
    }
    expect([shown, await denied() - before]).toEqual([shown, 0])
    // whoever asks for it themselves is refused, and that is written down
    const { question } = await a.ask('SELECT count(DISTINCT phone) AS n FROM order')
    expect([shown, question.state, await denied() - before]).toEqual([shown, 'refused', shown === 'nothing' ? 1 : 0])
  }
}, 120_000)
