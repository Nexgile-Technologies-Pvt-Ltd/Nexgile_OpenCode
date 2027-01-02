/** Links that no name says: a few telling values, tables that belong to the same things, and a number that is no key where it lives. */
import { describe, expect, test } from 'bun:test'
import { EMPTY_MAP, type BusinessMap } from '../../entry/index.ts'
import { decideLinks, draftFromDatabase, emptyProgress, mayGiveExamples, placeDrafts, type DraftOptions, type LinkGuess } from '../index.ts'
import { Names } from '../names.ts'
import { objectDraft } from '../objects.ts'
import { memoryDatabase, rows, table, type MadeTable } from './memory-database.ts'

async function draft(tables: MadeTable[], more: Partial<DraftOptions> = {}) {
  const reader = memoryDatabase(tables)
  const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })), ...more })
  return { drafts, reader, ...(await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z')) }
}
const linksOf = (map: BusinessMap): string[] => map.entries.filter((one) => one.kind === 'link').map(({ content }) => {
  const { from, to, many } = content as unknown as { from: { object: string; fields: string[] }; to: { object: string; fields: string[] }; many: string }
  return `${from.object}.${from.fields.join('+')} → ${to.object}.${to.fields.join('+')} (${many})`
}).sort()
const linkAt = (map: BusinessMap, from: string) => map.entries.find((one) => one.kind === 'link' && (one.content.from as { fields: string[] }).fields.join('+') === from)

/** A warehouse has a code, or only a word. */
const stores = (names: string[]) => table('s.stores', { id: 'text' }, { primaryKey: ['id'], data: names.map((id) => ({ id })) })
const places = (names: string[]) => table('s.xq9', { id: 'integer', lgort: 'text' }, { primaryKey: ['id'], data: rows(24, (n) => ({ id: n, lgort: names[n % names.length] })) })

describe('a few values without a name', () => {
  test('are enough when they cannot be in two tables by accident', async () => {
    const codes = ['WH-01', 'WH-02', 'WH-03']
    const { map } = await draft([stores([...codes, 'WH-04']), places(codes)])
    expect(linksOf(map)).toEqual(['xq.lgort → store.id (from)'])
    expect(linkAt(map, 'lgort')!.open).toEqual([{ kind: 'guess', code: 'guessed_link', risk: 'high', text: 'The database does not declare this link. Does "lgort" hold the number of "Store"?', reason: 'No name speaks for it, only the values. All 3 different values that were looked at are there.', evidence: { sure: 0.5, keys: { found: 3, of: 3 } } }])
  })
  test.each([
    ['two codes', ['WH-01', 'WH-02'], ['WH-01', 'WH-02', 'WH-03']],
    ['four plain words', ['north', 'south', 'east', 'west'], ['north', 'south', 'east', 'west']],
    ['seven plain words', ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'], ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su']],
    ['four numbers', ['1000', '2000', '3000', '4000'], ['1000', '2000', '3000', '4000']],
    ['codes of which one is only a word', ['WH-01', 'WH-02', 'WH-03', 'north'], ['WH-01', 'WH-02', 'WH-03', 'north']],
    ['three codes of which one is not there', ['WH-01', 'WH-02', 'WH-09'], ['WH-01', 'WH-02', 'WH-03']],
  ])('%s are not', async (_, found, there) => {
    expect(linksOf((await draft([stores(there), places(found)])).map)).toEqual([])
  })
})

describe('an address of a person', () => {
  const addresses = ['kim@example.test', 'robin@example.test', 'sam@example.test', 'lee@example.test']
  const counts = (column: string) => table('s.counts', { id: 'integer', [column]: 'text?' }, { primaryKey: ['id'], data: rows(24, (n) => ({ id: n, [column]: n === 1 ? null : addresses[n % 4] })) })
  test('is a link where the table of the people has no other number', async () => {
    const staff = table('s.staff', { email: 'text', name: 'text' }, { primaryKey: ['email'], data: addresses.map((email) => ({ email, name: email.split('@')[0] })) })
    expect(linksOf((await draft([staff, counts('counter')])).map)).toEqual(['count.counter → staff.email (from)'])
  })
  test('is none where the people have a number of their own', async () => {
    const people = table('s.people', { id: 'integer', email: 'text' }, { primaryKey: ['id'], uniqueKeys: [['email']], data: addresses.map((email, index) => ({ id: index + 1, email })) })
    expect(linksOf((await draft([people, counts('email')])).map)).toEqual([])
    expect(linksOf((await draft([people, counts('counter')])).map)).toEqual([])
    // the same type as the address, and it is the number all the same
    const asText = counts('people_id')
    const numbered = { ...asText, data: asText.data.map((row, index) => ({ ...row, people_id: String((index % 4) + 1) })) }
    expect(linksOf((await draft([people, numbered])).map)).toEqual(['count.people_id → people.id (from)'])
  })
})

describe('tables that belong to the same things', () => {
  const warehouses = stores(['WH-01', 'WH-02', 'WH-03', 'WH-04'])
  const products = table('s.products', { sku: 'text' }, { primaryKey: ['sku'], data: rows(40, (n) => ({ sku: `SKU-${1000 + n}` })) })
  const pair = (n: number) => ({ store_id: `WH-0${(n % 4) + 1}`, sku: `SKU-${1000 + (n % 40) + 1}` })
  const keys = (from: string[]) => [{ name: 'a', columns: [from[0]!], to: { schema: 's', name: 'stores' }, toColumns: ['id'] }, { name: 'b', columns: [from[1]!], to: { schema: 's', name: 'products' }, toColumns: ['sku'] }]
  const levels = table('s.levels', { store_id: 'text', sku: 'text', free: 'integer' }, { primaryKey: ['store_id', 'sku'], foreignKeys: keys(['store_id', 'sku']), data: rows(40, (n) => ({ ...pair(n), free: n })) })
  /** A count by hand, under names of its own. */
  const counted = (data: Record<string, unknown>[], more: Partial<MadeTable> = {}) => table('s.hand', { nr: 'integer', lager: 'text', artikel: 'text' }, { primaryKey: ['nr'], data: data.map((row, index) => ({ nr: index + 1, lager: row.store_id, artikel: row.sku })), ...more })
  const both = 'hand.lager+artikel → level.store_id+sku (from)'

  test('are linked by both columns at once', async () => {
    const { map } = await draft([warehouses, products, levels, counted(rows(30, pair))])
    expect(linksOf(map)).toEqual(['hand.artikel → product.sku (from)', 'hand.lager → store.id (from)', both, 'level.sku → product.sku (from)', 'level.store_id → store.id (from)'])
    expect(linkAt(map, 'lager+artikel')!.open![0]).toMatchObject({ risk: 'middle', text: 'The database does not declare this link. Do "lager" and "artikel" together name one "Level"?', reason: 'They belong to the same tables as the key of the other table. All 30 different values that were looked at are there.' })
  })
  test.each([
    ['most pairs are not there, although each part is', rows(30, (n) => ({ ...pair(n), store_id: `WH-0${((n + (n % 2)) % 4) + 1}` })), {}],
    ['some pairs are not there', rows(30, (n) => (n % 8 === 0 ? { ...pair(n), store_id: pair(n + 1).store_id } : pair(n))), {}],
    ['there is only one of them for each pair, so both tables are about the same', rows(30, pair), { primaryKey: null, uniqueKeys: [['lager', 'artikel']] }],
    ['there are no rows', [], { foreignKeys: keys(['lager', 'artikel']) }],
  ])('and not when %s', async (_, data, more) => {
    expect(linksOf((await draft([warehouses, products, levels, counted(data as Record<string, unknown>[], more as Partial<MadeTable>)])).map).filter((link) => link.includes('+'))).toEqual([])
  })
  test('and not when there are only a few pairs of plain words', async () => {
    const words = (few: number) => { const some = rows(few, (n) => ({ store_id: ['north', 'south', 'east'][n % 3], sku: ['nuts', 'bolts', 'nails', 'glue'][n % 4] })); return [stores(['north', 'south', 'east']), { ...products, data: ['nuts', 'bolts', 'nails', 'glue'].map((sku) => ({ sku })) }, { ...levels, data: rows(12, (n) => some[n % few]!) }, counted(some, { foreignKeys: keys(['lager', 'artikel']) })] }
    expect(linksOf((await draft(words(9))).map)).not.toContain(both)
    expect(linksOf((await draft(words(10))).map)).toContain(both)
  })
  test('once, when the database declares the link of both columns', async () => {
    const all = [...keys(['lager', 'artikel']), { name: 'c', columns: ['lager', 'artikel'], to: { schema: 's', name: 'levels' }, toColumns: ['store_id', 'sku'] }]
    const { reader, map } = await draft([warehouses, products, levels, counted(rows(30, pair), { foreignKeys: all })])
    expect(linksOf(map).filter((link) => link === both)).toHaveLength(1)
    expect(reader.asked.filter((one) => one.method === 'matches')).toEqual([])
  })
  test('and not a table that joins a thing with itself, such as the way from one warehouse to another', async () => {
    const one = keys(['from_id', 'to_id'])[0]!
    const ways = table('s.ways', { from_id: 'text', to_id: 'text' }, { primaryKey: ['from_id', 'to_id'], foreignKeys: [one, { ...one, columns: ['to_id'] }], data: rows(12, (n) => ({ from_id: `WH-0${(n % 4) + 1}`, to_id: `WH-0${(n % 4) + 1}` })) })
    expect(linksOf((await draft([warehouses, ways, counted(rows(30, pair))])).map).filter((link) => link.includes('+'))).toEqual([])
  })
  test('and not when two columns point at the same thing, such as from one warehouse to another', async () => {
    const moves = table('s.moves', { nr: 'integer', from_store: 'text', to_store: 'text', sku: 'text' }, { primaryKey: ['nr'], data: rows(30, (n) => ({ nr: n, from_store: pair(n).store_id, to_store: pair(n + 1).store_id, sku: pair(n).sku })) })
    const links = ['level.sku → product.sku (from)', 'level.store_id → store.id (from)', 'move.from_store → store.id (from)', 'move.sku → product.sku (from)', 'move.to_store → store.id (from)']
    expect(linksOf((await draft([warehouses, products, levels, moves])).map)).toEqual(links)
    const [store, product] = keys(['from_store', 'sku'])
    expect(linksOf((await draft([warehouses, products, levels, { ...moves, foreignKeys: [store!, { ...store!, name: 'c', columns: ['to_store'] }, product!] }])).map)).toEqual(links)
  })
  test('and not when the name says that it is another one of them', async () => {
    const returns = table('s.returns', { nr: 'integer', billing_store: 'text', sku: 'text' }, { primaryKey: ['nr'], data: rows(30, (n) => ({ nr: n, billing_store: pair(n).store_id, sku: pair(n).sku })) })
    expect(linksOf((await draft([warehouses, products, levels, returns])).map).filter((link) => link.startsWith('return'))).toEqual(['return.billing_store → store.id (from)', 'return.sku → product.sku (from)'])
  })
})

describe('the number that people know, beside a key that nobody writes down', () => {
  const no = (n: number) => `SW-${100_000 + n}`
  const members = (numbers: (string | null)[], more: Partial<MadeTable> = {}) => ({ ...table('s.member', { member_id: 'integer', member_no: 'text?', town: 'text' }, { primaryKey: ['member_id'], data: numbers.map((member_no, n) => ({ member_id: n + 1, member_no, town: 'Ulm' })) }), ...more })
  const calls = table('s.calls', { call_id: 'integer', member_no: 'text', minutes: 'integer' }, { primaryKey: ['call_id'], data: rows(60, (n) => ({ call_id: n, member_no: no(n % 20), minutes: n })) })
  const all = Array.from({ length: 20 }, (_, n) => no(n))
  const counted = async (tables: MadeTable[]) => { const { map, reader } = await draft(tables); return { links: linksOf(map), counted: reader.asked.filter((one) => one.method === 'isKey').map(({ about }) => about) } }
  const ASKED = ['{"name":{"schema":"s","name":"member"},"names":["member_no"]}']

  test('is found by other tables, although nothing says that it is unique', async () => {
    expect(await counted([members(all), calls])).toEqual({ links: ['call.member_no → member.member_no (from)'], counted: ASKED })
    // somebody who only asked has no number yet
    expect(await counted([members([...all, null, null]), calls])).toEqual({ links: ['call.member_no → member.member_no (from)'], counted: ASKED })
  })
  test('is none when two rows have the same one, or none has one', async () => {
    expect(await counted([members([...all, no(3)]), calls])).toEqual({ links: [], counted: ASKED })
    expect(await counted([members([null, null]), calls])).toEqual({ links: [], counted: ASKED })
  })
  test('is counted only where another table holds it, and where the database does not say it', async () => {
    const byKey = table('s.visits', { visit_id: 'integer', member_id: 'integer' }, { primaryKey: ['visit_id'], data: rows(40, (n) => ({ visit_id: n, member_id: (n % 20) + 1 })) })
    expect(await counted([members(all), byKey])).toEqual({ links: ['visit.member_id → member.member_id (from)'], counted: [] })
    expect(await counted([members(all, { uniqueKeys: [['member_no']] }), calls])).toEqual({ links: ['call.member_no → member.member_no (from)'], counted: [] })
  })
  test('is counted once, also when the drafting goes on after a break', async () => {
    const progress = emptyProgress()
    const first = await draft([members(all), calls], { progress })
    const again = await draft([members(all), calls], { progress: JSON.parse(JSON.stringify(progress)) as typeof progress })
    expect(again.reader.asked).toEqual([])
    expect(again.map).toEqual(first.map)
  })
})

test('the type of a job beside the number of that job is the type of the job, and no question', async () => {
  const jobs = (more: Partial<MadeTable>) => ({ ...table('s.job', { job_no: 'integer', job_type: 'text', done: 'boolean' }, { data: rows(30, (n) => ({ job_no: n, job_type: ['meter', 'repair'][n % 2], done: true })) }), ...more })
  expect((await draft([jobs({ primaryKey: ['job_no'] })])).drafts.questions).toEqual([])
  // in a list of what was written about jobs, each number stands several times, and nobody knows what of
  const notes = table('s.note', { note_id: 'integer', job_no: 'integer', job_type: 'text' }, { primaryKey: ['note_id'], data: rows(30, (n) => ({ note_id: n, job_no: n % 7, job_type: ['meter', 'repair'][n % 2] })) })
  expect((await draft([notes])).drafts.questions).toMatchObject([{ code: 'two_meanings', place: 's.note.job_no' }])
})

describe('a part of a key', () => {
  const vat = (n: number) => `XX${1000 + n}`
  const prices = table('s.prices', { vat_number: 'text', line: 'integer', price: 'decimal' }, { primaryKey: ['vat_number', 'line'], data: rows(40, (n) => ({ vat_number: vat(n % 10), line: n, price: n })) })
  const suppliers = (numbers: (string | null)[], more: Record<string, string> = {}) => table('s.suppliers', { id: 'integer', vat_number: 'text?', ...more }, { primaryKey: ['id'], data: numbers.map((vat_number, index) => ({ id: index + 1, vat_number })) })
  const all = Array.from({ length: 10 }, (_, n) => vat(n))

  test('belongs to the only table that has a column of this name, when the numbers are different there', async () => {
    const { map, drafts } = await draft([prices, suppliers([...all, null])])
    expect(linksOf(map)).toEqual(['price.vat_number → supplier.vat_number (from)'])
    expect(drafts.questions).toEqual([])
    expect(linkAt(map, 'vat_number')!.open![0]).toMatchObject({ risk: 'middle', reason: '"vat_number" is a part of the key of its table, and only one other table has a column of this name. All 10 different values that were looked at are there.' })
  })
  test('is a link to several and a question when a number stands there twice', async () => {
    const { map, drafts, reader } = await draft([prices, suppliers([...all, all[0]!, null, null])])
    expect(linksOf(map)).toEqual(['price.vat_number → supplier.vat_number (both)'])
    expect(linkAt(map, 'vat_number')!.open![0]!.risk).toBe('high')
    expect(drafts.questions).toEqual([{ code: 'not_unique', table: { schema: 's', name: 'prices' }, place: 's.prices.vat_number', text: '"vat_number" fits "s.suppliers", but 11 rows there have only 10 different values of "vat_number". Which row counts when there are two?' }])
    expect(reader.asked.filter((one) => one.method === 'isKey')).toHaveLength(1)
  })
  test.each([
    ['the numbers are the same in many rows there', [prices, suppliers([...all, ...all])]],
    ['no row there has one', [prices, suppliers([null, null])]],
    ['two tables have such a column', [prices, suppliers(all), { ...suppliers(all), name: 'carriers' }]],
    ['some values are not there', [prices, suppliers(all.slice(0, 9))]],
    ['some values are not there and one is there twice', [prices, suppliers([...all.slice(0, 9), all[0]!])]],
    ['it is a part of the key there too', [prices, { ...suppliers(all), primaryKey: ['id', 'vat_number'] }]],
  ])('is no link when %s', async (_, tables) => {
    const { map, drafts } = await draft(tables)
    expect({ links: linksOf(map), questions: drafts.questions }).toEqual({ links: [], questions: [] })
  })
  test('that has its link, or whose namesake has one, is not looked for', async () => {
    // Whole numbers, because nobody looks for the values of a text whose number is not known
    const plainNumbers = (one: MadeTable): MadeTable => ({ ...one, columns: one.columns.map((column) => (column.name === 'vat_number' ? { ...column, kind: 'integer' } : column)), data: one.data.map((row) => ({ ...row, vat_number: Number(String(row.vat_number).slice(2)) })) })
    const owner = table('s.accounts', { ref: 'integer' }, { primaryKey: ['ref'], data: rows(10, (n) => ({ ref: 999 + n })) })
    const key = [{ name: 'k', columns: ['vat_number'], to: { schema: 's', name: 'accounts' }, toColumns: ['ref'] }]
    const ends = async (mine: MadeTable['foreignKeys'], theirs: MadeTable['foreignKeys']) => {
      const { map, reader } = await draft([owner, { ...plainNumbers(prices), foreignKeys: mine }, { ...plainNumbers(suppliers(all)), foreignKeys: theirs }])
      return { links: linksOf(map), counted: reader.asked.filter((one) => one.method === 'isKey').length }
    }
    expect(await ends([], [])).toEqual({ links: ['price.vat_number → supplier.vat_number (from)'], counted: 1 })
    expect(await ends(key, [])).toEqual({ links: ['price.vat_number → account.ref (from)'], counted: 0 })
    expect(await ends([], key)).toEqual({ links: ['supplier.vat_number → account.ref (from)'], counted: 0 })
  })
  test('is counted once, also when the drafting goes on after a break', async () => {
    const progress = emptyProgress()
    const tables = [prices, suppliers([...all, all[0]!])]
    const first = await draft(tables, { progress })
    const again = await draft(tables, { progress: JSON.parse(JSON.stringify(progress)) as typeof progress })
    expect(again.reader.asked).toEqual([])
    expect(again.map).toEqual(first.map)
  })
  test('with a name that says nothing, or that is about a person, is not looked for', async () => {
    const of = (name: string) => [table('s.prices', { [name]: 'text', line: 'integer' }, { primaryKey: [name, 'line'], data: rows(40, (n) => ({ [name]: `name ${n % 10}`, line: n })) }), table('s.suppliers', { id: 'integer', [name]: 'text' }, { primaryKey: ['id'], data: rows(10, (n) => ({ id: n, [name]: `name ${n - 1}` })) })]
    for (const name of ['name', 'code', 'phone', 'bank_account', 'quantity', 'fiscal_year']) expect(linksOf((await draft(of(name))).map)).toEqual([])
  })
})

describe('a whole number under the name of a thing', () => {
  const orders = table('s.purchase_orders', { id: 'integer' }, { primaryKey: ['id'], data: rows(60, (n) => ({ id: n })) })
  const sheet = (column: string, comment?: string) => table('s.sheet', { nr: 'integer', [column]: 'integer' }, { primaryKey: ['nr'], data: rows(40, (n) => ({ nr: n, [column]: n })), ...(comment ? { comments: { [column]: comment } } : {}) })
  test('is a question, because it can also count the rows', async () => {
    const { map, drafts } = await draft([orders, sheet('order')])
    expect(linksOf(map)).toEqual([])
    expect(drafts.questions).toEqual([{ code: 'number_or_order', table: { schema: 's', name: 'sheet' }, place: 's.sheet.order', text: 'Is "order" the number of a "s.purchase_orders", or does it only count? Its values are there, but small whole numbers are in every table.' }])
    expect(map.entries.find((one) => one.content.id === 'sheet')!.open).toEqual([{ kind: 'question', code: 'number_or_order', risk: 'middle', text: drafts.questions[0]!.text }])
  })
  test('is a link when the name says that it is a number, or a comment names the table', async () => {
    expect(linksOf((await draft([orders, sheet('order_id')])).map)).toEqual(['sheet.order_id → purchase-order.id (from)'])
    expect(linksOf((await draft([orders, sheet('ref', 'the purchase order that it came with')])).map)).toEqual(['sheet.ref → purchase-order.id (from)'])
  })
  test('is a link when a model proposed it, because that read more than the name', () => {
    const tables = [orders, sheet('order')]
    const guess: LinkGuess = { from: { schema: 's', name: 'sheet', columns: ['order'] }, to: { schema: 's', name: 'purchase_orders', columns: ['id'] }, about: 'order', reason: 'part' }
    const matches = { values: 40, found: 40, all: true }
    expect(decideLinks(tables, [], [{ guess, matches }])).toMatchObject({ links: [], questions: [{ code: 'number_or_order' }] })
    expect(decideLinks(tables, [], [{ guess: { ...guess, how: 'model' }, matches }])).toMatchObject({ links: [{ how: 'model' }], questions: [] })
  })
})

test('a table of which the account sees only some rows says so', async () => {
  const moves = table('s.moves', { id: 'integer' }, { primaryKey: ['id'], someRowsOnly: true })
  const { drafts, map } = await draft([moves, table('s.stores', { id: 'text' }, { primaryKey: ['id'] })])
  expect(drafts.questions).toEqual([{ code: 'some_rows_only', table: { schema: 's', name: 'moves' }, place: 's.moves', text: '"s.moves" has rules for its rows, and the database shows this account only those that they let through. What was found here is about those. Does an agent need the others?' }])
  expect(map.entries.find((one) => one.content.id === 'move')!.open!.map((point) => point.code)).toEqual(['some_rows_only'])
})

test('a column in whose place the database shows something else is asked about, and no agent hears of it', async () => {
  const pay = table('s.pay', { id: 'integer', amount: 'decimal', grade: 'text', bonus: 'decimal' }, { primaryKey: ['id'], data: rows(30, (n) => ({ id: n, amount: 0, grade: 'x', bonus: n })) })
  for (const column of pay.columns) { if (column.name === 'amount') column.masked = 'shown'; if (column.name === 'grade') column.masked = 'everywhere'; if (column.name === 'bonus') column.masked = 'maybe' }
  const { drafts, map } = await draft([pay], { questions: true, exampleValues: true })
  expect(drafts.questions.map(({ code, place, text }) => [code, place, text])).toEqual([
    ['masked', 's.pay', 'The database does not show this account what stands in "amount" and "grade" of "s.pay": it gives something else in its place, such as 0 or "xxxx" (a mask). Does an agent need it? Then somebody has to give the account the right to see it.'],
    ['masked', 's.pay', 'The database has a mask for "bonus" of "s.pay", and does not say whether this account gets the real value. Look at a few rows with this account: is it the real one?'],
  ])
  const { fields } = objectDraft(memoryDatabase([pay]), new Names([pay]), pay, { key: null, linked: new Set(), at: '2026-12-25T00:00:00Z', ask: 'shop' }).content as unknown as { fields: Record<string, { agents_may?: unknown; examples?: unknown }> }
  expect(Object.fromEntries(Object.entries(fields).map(([name, { agents_may }]) => [name, agents_may]))).toEqual({ id: ['show'], amount: 'never', grade: 'never', bonus: ['show', 'add_up'] })
  expect(map.entries.find((one) => one.content.id === 'pay')!.open!.filter(({ code }) => code === 'masked').length).toBe(2)
  expect(pay.columns.filter((column) => mayGiveExamples(pay, column)).map(({ name }) => name)).toEqual(['id'])
})

test('a text is not compared with whole numbers because its name could be a short form of the table', async () => {
  const big = table('s.big', { id: 'integer' }, { primaryKey: ['id'], data: rows(30, (n) => ({ id: n })) })
  const articles = (column: string) => table('s.articles', { nr: 'text', [column]: 'text' }, { primaryKey: ['nr'], data: rows(30, (n) => ({ nr: `A-${n}`, [column]: String(n) })) })
  expect((await draft([big, articles('Bezeichnung')])).reader.asked.filter((one) => one.method === 'matches')).toEqual([])
  for (const name of ['big', 'big_no']) expect(linksOf((await draft([big, articles(name)])).map)).toEqual([`article.${name} → big.id (from)`])
  // Short, and it says that it is a number
  expect(linksOf((await draft([{ ...big, name: 'customers' }, articles('cust_no')])).map)).toEqual(['article.cust_no → customer.id (from)'])
})

describe('names in several languages', () => {
  const groups = ['LG-01', 'LG-02', 'LG-03']
  const products = (of = groups, more: Partial<MadeTable> = {}) => table('s.MARA', { MATNR: 'text', MATKL: 'text?' }, { primaryKey: ['MATNR'], data: rows(40, (n) => ({ MATNR: `M${1000 + n}`, MATKL: of[n % of.length] })), ...more })
  const texts = (language = 'SPRAS', more: Partial<MadeTable> = {}) => table('s.T023T', { [language]: 'text', MATKL: 'text', WGBEZ: 'text' }, { primaryKey: [language, 'MATKL'], data: ['D', 'E'].flatMap((each) => groups.map((group) => ({ [language]: each, MATKL: group, WGBEZ: `${group} in ${each}` }))), ...more })

  test.each(['SPRAS', 'language', 'lang_code', 'Sprache'])('are found by the number that is the other part of their key, and the link says that one language has to be chosen: %s', async (language) => {
    const { map, drafts } = await draft([products(), texts(language)])
    expect(linksOf(map)).toEqual(['mara.MATKL → t-023-t.MATKL (both)'])
    expect(linkAt(map, 'MATKL')!.content).toMatchObject({ description: 'There is one row for each language. Choose one of them.' })
    expect(linkAt(map, 'MATKL')!.open).toEqual([expect.objectContaining({ risk: 'middle', reason: 'The other table has one row for each language, and "MATKL" is the other part of its key. All 3 different values that were looked at are there.' })])
    expect(drafts.questions).toEqual([])
  })
  test.each<[string, MadeTable[]]>([
    ['some of the numbers have no name', [products([...groups, 'LG-99']), texts()]],
    ['the other part of the key is no language', [products(), texts('WERKS')]],
    ['the key has a third part', [products(), { ...texts(), primaryKey: ['SPRAS', 'MATKL', 'WGBEZ'] }]],
    ['a table has the number as its own key', [products(), texts(), table('s.T023', { MATKL: 'text', BKLAS: 'text' }, { primaryKey: ['MATKL'], data: groups.map((MATKL) => ({ MATKL, BKLAS: 'x' })) })]],
  ])('have no link of their own when %s', async (_, tables) => {
    const { map } = await draft(tables)
    expect(linksOf(map).filter((link) => link.startsWith('mara.') && link.includes('t-023-t'))).toEqual([])
  })
})

describe('a number beside the key of a warehouse', () => {
  const day = (n: number) => `2026-${String((n % 12) + 1).padStart(2, '0')}-01`
  // three versions of each of fifteen carriers, and both numbers are whole ones from 1 on
  const versions = (more: Record<string, string> = { valid_from: 'date', valid_to: 'date?', is_current: 'boolean' }, name = 's.carriers') => table(name, { carrier_key: 'integer', carrier_no: 'integer', region: 'text', ...more }, {
    primaryKey: ['carrier_key'], data: rows(45, (n) => ({ carrier_key: n + 1, carrier_no: (n % 15) + 1, region: ['north', 'south'][n % 2], valid_from: day(n), valid_to: n < 30 ? day(n + 1) : null, is_current: n >= 30 })),
  })
  const bills = table('s.freight_bills', { bill_no: 'integer', carrier_no: 'integer', amount: 'decimal' }, { primaryKey: ['bill_no'], data: rows(60, (n) => ({ bill_no: n, carrier_no: (n % 15) + 1, amount: n })) })

  test('leads to the same number, of which there are several versions, and not to the key', async () => {
    const { map } = await draft([versions(), bills])
    expect(linksOf(map)).toEqual(['freight-bill.carrier_no → carrier.carrier_no (both)'])
    expect(linkAt(map, 'carrier_no')).toMatchObject({
      content: { description: 'There is one row for each version. Choose the one of today, or the one of a day.' },
      open: [{ code: 'guessed_link', risk: 'middle', reason: expect.stringContaining('The other table has a row for each version, and "carrier_no" is the number of what they are versions of.') }],
    })
  })
  test('leads to none where nobody knows why the number stands there more than once, rather than to the key', async () => {
    expect(linksOf((await draft([versions({}), bills])).map)).toEqual([])
  })
  test('leads to the number where each carrier stands there once, and to the key where that is the name of the column', async () => {
    const once = table('s.carriers', { carrier_key: 'integer', carrier_no: 'integer', region: 'text' }, { primaryKey: ['carrier_key'], data: rows(15, (n) => ({ carrier_key: n + 1, carrier_no: 15 - n, region: 'north' })) })
    expect(linksOf((await draft([once, bills])).map)).toEqual(['freight-bill.carrier_no → carrier.carrier_no (from)'])
    const trips = table('s.trips', { trip_no: 'integer', carrier_key: 'integer' }, { primaryKey: ['trip_no'], data: rows(60, (n) => ({ trip_no: n, carrier_key: (n % 45) + 1 })) })
    expect(linksOf((await draft([versions(), trips])).map)).toEqual(['trip.carrier_key → carrier.carrier_key (from)'])
  })
  test('is no link between two tables that both hold versions of it', async () => {
    expect(linksOf((await draft([versions(), versions(undefined, 's.carriers_archive')])).map).filter((one) => one.includes('carrier_no'))).toEqual([])
  })
})
