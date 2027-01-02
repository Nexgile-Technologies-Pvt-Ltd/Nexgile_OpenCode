/** PRV-6 (#2481): "Stuttgart", "STUTTGART" and "stuttgart " are one town. What a source answers with is made up here; `with-map.integration.ts` asks a real one. */
import { describe, expect, test } from 'bun:test'
import { object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion, sayAlike, alikeOf, columnsOfLines, writtenAlike, writtenWays } from '../index.ts'
import { alike, otherWays } from '../written-ways.ts'
import { read } from './world.ts'

type Field = Parameters<typeof object>[3][string]
const field = (title: string, more: object = {}) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'], ...more }) as Field
const customer = { ...object('customer', 'erp', ['no'], { no: field('Number'), name: field('Name'), town: field('Town'), land: field('Country', { enum: ['DE', 'PL'] }), contact: field('Contact', { personal: true }), since: field('Since', { format: 'date' }) }), title: 'Customers' }
const askable: Askable = askableOf({ objects: { customer }, links: {}, numbers: {}, things: {}, matches: {}, examples: {} } as never, ['customer'], () => true, ['sales'])
const checked = (query: string) => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
const COUNT = 'SELECT count(*) AS n FROM customer WHERE'

describe('what is the same', () => {
  test('capitals, blanks, umlauts, accents, and a hyphen or a point between words do not count', () => {
    for (const [first, ...others] of [
      ['Stuttgart', 'STUTTGART', 'stuttgart ', ' Stuttgart', 'Stuttgart\u00a0'], ['Köln', 'KOELN', 'Koeln', 'köln', 'KÖLN', 'Ko\u0308ln'], ['Baden-Baden', 'Baden Baden', 'BADEN - BADEN'],
      ['St. Gallen', 'St.Gallen', 'St Gallen', 'ST. GALLEN'], ['Orléans', 'ORLEANS'], ['Hauptstraße', 'HAUPTSTRASSE', 'Hauptstrasse'], ['İstanbul', 'ISTANBUL'], ['Ulm', 'ULM'], ['東京', ' 東京'], ['Ｍünchen', 'München'],
      ['Kranbau24 GmbH', 'KRANBAU24 GMBH', 'kranbau24 gmbh'], ['Ada2@Acme.test', 'ada2@acme.TEST'], ['3F2504E0-4F89', '3f2504e0-4f89'], ['Straße12b', 'STRASSE12B', 'strasse12b'],
    ] as const) for (const other of others) expect([first, other, alike(other)]).toEqual([first, other, alike(first)])
  })
  test('two sizes, two units, two grades, two numbers and two other signs of a language stay two', () => {
    for (const [one, other] of [['M', 'm'], ['Mg', 'mg'], ['B', 'B-'], ['A+', 'A'], ['L-20', 'L-21'], ['L-20', 'L20'], ['が', 'か'], ['Koln', 'Köln'], ['New York', 'Newark'], ['कि', 'का']] as const) expect([one, other, alike(one) === alike(other)]).toEqual([one, other, false])
  })
  test('keys in which capitals count stay two: of a customer in a CRM, of a short link', () => {
    for (const [one, other] of [['0015g00000ABCde', '0015g00000ABCDe'], ['0015g00000abcde', '0015g00000abcDe'], ['dQw4w9WgXcQ', 'dQw4w9WgXCQ'], ['x-7bQ2k', 'x-7bq2k']] as const) expect([one, other, alike(one) === alike(other)]).toEqual([one, other, false])
    expect(otherWays('0015g00000ABCde')).toEqual(['0015g00000ABCde ', ' 0015g00000ABCde'])
    expect(alikeOf({ object: 'invoice', field: 'account_id', of: '"Account" of "Invoice"' }, ['0015g00000ABCde', '0015g00000ABCDe', '0015g00000ABCdE'], true)).toBeNull()
  })
  test('what a source is asked for is the same as what the question says, and never the same text', () => {
    for (const text of ['Stuttgart', 'Frankfurt am Main', 'Müller GmbH & Co. KG', 'PL', '東京', 'Baden-Baden', "L'Aquila"]) {
      const ways = otherWays(text)
      expect([text, ways.includes(text), ways.every((one) => alike(one) === alike(text)), new Set(ways).size === ways.length, ways.length > 0 && ways.length <= 120]).toEqual([text, false, true, true, true])
    }
  })
})

describe('a condition', () => {
  const notes = (query: string, rows: Array<[string, string]>) => writtenWays(checked(query), askable).map((one) => one.note(rows))
  const note = (values: string, so: string) => `"Town" of "Customers" also has the same in other letters, ${values}, and these rows ${so}.`
  test('leaves the other ways out, or lets them stay in', () => {
    expect(notes(`${COUNT} town = 'Ulm'`, [['ULM', '4'], ['Ulm ', '1']])).toEqual([note('"ULM" 4 and "Ulm " 1', 'do not count here')])
    expect(notes(`${COUNT} town <> 'Ulm'`, [['ULM', '4']])).toEqual([note('"ULM" 4', 'count here all the same')])
    expect(notes(`${COUNT} town NOT IN ('Ulm', 'Bonn')`, [['ULM', '4']])).toEqual([note('"ULM" 4', 'count here all the same')])
    expect(notes("SELECT count(*) FILTER (WHERE town = 'Ulm') AS n FROM customer", [['ULM', '4']])).toEqual([note('"ULM" 4', 'do not count here')])
    expect(notes(`${COUNT} town = 'Ulm'`, [])).toEqual([null])
  })
  test('the source is asked for what the condition does not find yet, among the rows that it would count', () => {
    const [one] = writtenWays(checked(`${COUNT} town IN ('Ulm', 'ULM') AND since >= '2020-01-01' AND since < '2026-01-01'`), askable)
    const where = read(one!.asks.where)
    expect(where).toContain('since >= 2020-01-01')
    expect(where).toContain('not ')
  })
  test('a condition in which capitals do not count is asked in the same way', () => {
    const [one] = writtenWays(checked(`${COUNT} lower(town) = 'köln'`), askable)
    expect([one!.among, read(one!.asks.where)]).toEqual([null, '(not same_word(t0.town, "köln") and ((((same_word(t0.town, "köln ") or same_word(t0.town, " köln")) or same_word(t0.town, "koeln")) or same_word(t0.town, "koeln ")) or same_word(t0.town, " koeln")))'])
  })
  test('nothing is asked where the map lists the values, of a person, a day or a number of something, or a text of which a part is wanted', () => {
    for (const where of ["land = 'DE'", "contact = 'Mia Muster'", "since = '2026-01-01'", "no = '4711'", "town LIKE '%Ulm%'", 'town IS NULL']) expect([where, writtenWays(checked(`${COUNT} ${where}`), askable)]).toEqual([where, []])
  })
  test('trim() leaves a blank before or behind it out', () => {
    expect(read(checked(`${COUNT} lower(trim(town)) = 'ulm'`).where)).toBe('((same_word(t0.town, "ulm") or same_word(t0.town, "ulm ")) or same_word(t0.town, " ulm"))')
    expect(read(checked(`${COUNT} lower(town) = 'ulm'`).where)).toBe('same_word(t0.town, "ulm")')
  })
})

describe('the lines of an answer and the different values', () => {
  const values = ['Ulm', 'Bonn', 'ULM', 'ulm ', 'Köln', 'KOELN']
  test('different ones are counted as they stand, and the sentence says how many there are', () => {
    const [one] = writtenWays(checked('SELECT count(DISTINCT town) AS towns FROM customer'), askable)
    expect(one!.note(values.map((value) => [value, '1']))).toBe('"Town" of "Customers" has the same in several ways of writing, such as "Ulm", "ULM" and "ulm ", and each of them counts here as one more. Written alike, there are 3.')
    expect(one!.note([['Ulm', '4'], ['Bonn', '1']])).toBeNull()
  })
  test('the values come out of the lines, and of a list that was cut out of the source', () => {
    const question = checked('SELECT town, count(*) AS n FROM customer GROUP BY town')
    const [whole] = columnsOfLines(question, askable, [['Ulm', '3'], [null, '1'], ['ULM', '1']], false)
    expect([whole!.values, whole!.asks]).toEqual([['Ulm', 'ULM'], null])
    expect(columnsOfLines(question, askable, [['Ulm', '3']], true)[0]!.asks).not.toBeNull()
    for (const query of ['SELECT land, count(*) AS n FROM customer GROUP BY land', 'SELECT town FROM customer', 'SELECT count(*) AS n FROM customer']) expect([query, columnsOfLines(checked(query), askable, [], true)]).toEqual([query, []])
  })
  test('the source counts all ways of one town together, in the order of their signs, and a town that nobody filled in stays by itself', () => {
    const question = checked('SELECT town, count(*) AS n FROM customer GROUP BY town')
    const [{ values: _, asks: __, ...column }] = columnsOfLines(question, askable, [], false) as [ReturnType<typeof columnsOfLines>[number]]
    const found = alikeOf(column, values, true)!
    expect(found.groups).toEqual([{ name: 'Bonn', ways: ['Bonn'] }, { name: 'Köln', ways: ['KOELN', 'Köln'] }, { name: 'Ulm', ways: ['ULM', 'Ulm', 'ulm '] }])
    const [key] = writtenAlike(question, askable, [found]).keys
    expect(key!.kind === 'choice' && [key.cases.map(({ when, then }) => [read(when), then]), key.otherwise]).toEqual([[['one_of(t0.town, "Bonn")', 'Bonn'], ['one_of(t0.town, "KOELN", "Köln")', 'Köln'], ['one_of(t0.town, "ULM", "Ulm", "ulm ")', 'Ulm']], null])
    expect([sayAlike(found, true), sayAlike(found, false)]).toEqual(['is in one line with the others here', 'has a line of its own here'].map((so) => `"Town" of "Customers" has the same in several ways of writing, such as "Ulm", "ULM" and "ulm ", and each of them ${so}.`))
  })
  test('two ways of writing the name of a customer can be two customers, so their lines stay two, and a condition hears of the other one', () => {
    const question = checked('SELECT name, count(*) AS n FROM customer GROUP BY name')
    expect([columnsOfLines(question, askable, [['Otte GmbH', '3'], ['OTTE GMBH', '1']], false), writtenWays(checked('SELECT count(DISTINCT name) AS n FROM customer'), askable)]).toEqual([[], []])
    expect(writtenWays(checked(`${COUNT} name = 'Otte GmbH'`), askable)).toHaveLength(1)
  })
  test('a column by which a link of the map goes is a key, whatever stands in it', () => {
    const account = { ...object('account', 'crm', ['id'], { id: field('Id'), name: field('Name') }), title: 'Accounts' }
    const invoice = { ...object('invoice', 'crm', ['no'], { no: field('Number'), account_id: field('Account'), sent_to: field('Sent to') }), title: 'Invoices' }
    const link = { from: { object: 'invoice', fields: ['account_id'] }, to: { object: 'account', fields: ['id'] }, many: true }
    const linked = askableOf({ objects: { account, invoice }, links: { link }, numbers: {}, things: {}, matches: {}, examples: {} } as never, ['account', 'invoice'], () => true, ['sales'])
    const on = (query: string) => { const found = checkQuestion(query, linked, { today: '2026-12-31', limit: 500 }); if (!found.ok) throw new Error(JSON.stringify(found.problems)); return found.question }
    const lines = (column: string) => columnsOfLines(on(`SELECT ${column}, count(*) AS n FROM invoice GROUP BY ${column}`), linked, [['aBcDeF', '3'], ['AbCdEf', '1']], false)
    const beside = (column: string) => [`count(DISTINCT ${column}) AS n FROM invoice`, `count(*) AS n FROM invoice WHERE ${column} = 'aBcDeF'`].map((rest) => writtenWays(on(`SELECT ${rest}`), linked).length)
    expect([lines('account_id'), beside('account_id')]).toEqual([[], [0, 0]])
    expect([lines('sent_to').length, beside('sent_to')]).toEqual([1, [1, 1]])
  })
  test('with too many towns to name them all, or none that is written twice, nothing is put together', () => {
    const column = { object: 'customer', field: 'town', of: '"Town" of "Customers"' }
    expect(alikeOf(column, ['Ulm', 'Bonn'], true)).toBeNull()
    expect(alikeOf(column, ['Ulm', 'ULM', ...Array.from({ length: 400 }, (_, n) => `Town ${n}`)], true)!.groups).toEqual([])
  })
  test('with only a part of the towns nothing is put together, because all others would be one line without a name', () => {
    const found = alikeOf({ object: 'customer', field: 'town', of: '"Town" of "Customers"' }, ['Ulm', 'ULM', 'Bonn'], false)!
    expect([found.ways, found.groups]).toEqual([['Ulm', 'ULM'], []])
  })
})
