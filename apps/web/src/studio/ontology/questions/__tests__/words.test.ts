/** What a table and a number say on the page as it was drawn (DAT-4): the example `sales`, and drafts in which anything can stand anywhere. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { rowsNote } from '@nexgile/agent-ontology/entry'
import { readPackage } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { StudioMapEntry } from '@nexgile/platform-client'
import { titlesOfColumns } from '../../entry-words'
import { aboutFind, columnsOf, isAsked, numberWords, placeOfTable, rolesOf, rowsWords, wordsTwice } from '../asked-words'
import { whatLacks } from '../NumberPage'
import { comparable } from '../form-parts'
import { filesToAdd } from '../project-files'
import { SALES, shown } from './made-up'

setupI18n()
const t = i18n.t.bind(i18n) as TFunction
beforeAll(async () => void (await i18n.changeLanguage('en')))
const ORDER = shown('object', 'order')

describe('a table', () => {
  test('says of each column what it is called, what it means and what agents may do', () => {
    const rows = columnsOf(t, ORDER, SALES)
    const of = (name: string) => rows.find((one) => one.name === name)!
    expect(of('region')).toMatchObject({ column: 'ctry_cd', title: 'Region', may: ['show', 'group'], isPersonal: false })
    expect(of('region').says.join(' ')).toMatch(/The country to which we deliver\..*DE.*DACH.*country/)
    expect(of('net_amount')).toMatchObject({ may: ['show', 'add_up'] })
    expect(of('net_amount').says).toContain('In EUR.')
    expect(of('sales_person')).toMatchObject({ may: 'never', isPersonal: true })
    expect(of('customer').links.map(({ id }) => id)).toEqual(['customer'])
    expect(rows.length).toBe(Object.keys(ORDER.content.fields as object).length)
  })
  test('a sign that nobody sees is written out in every sentence, not only in the first', () => {
    const one = shown('object', 'order', { content: { fields: { a: { type: 'string', description: 'x\u202Ey', currency: 'E\u202ER', also: ['w\u200Bz'] } } } })
    const { says } = columnsOf(t, one, null)[0]!
    expect(says).toHaveLength(3)
    expect(says.join('')).not.toMatch(/[\u202E\u200B]/)
  })
  test('what is open about one column stands there, and at no other', () => {
    const rows = columnsOf(t, { ...ORDER, open: [{ kind: 'question', code: 'means', field: 'fields.region', text: 'Which?' }, { kind: 'guess', code: 'means', field: 'fields.region.title', text: 'Guess' }, { kind: 'warning', code: 'x', field: 'fields.region_two', text: 'Other' }] as StudioMapEntry['open'] }, SALES)
    expect(rows.filter(({ open }) => open.length > 0).map(({ name, open }) => [name, open.length])).toEqual([['region', 2]])
  })
  test('a draft with anything in any place breaks nothing', () => {
    const wrong = { fields: { a: 1, b: { agents_may: 'x', title: 3, examples: 'DE', value_words: [null, 5, { word: 1 }], enum: {} }, c: null, d: { agents_may: ['show', 'fly', 'show'] } }, questions: { rows: [null, 'x', { who: 5 }, { who: 'role:a', where: 7 }, { who: 'role:b', where: 'region ==' }], connection: 4 }, table: ['x'] }
    const one = shown('object', 'order', { content: wrong })
    expect(columnsOf(t, one, null).map(({ may }) => may)).toEqual([null, null, null, ['show']])
    expect(rolesOf(t, wrong, new Map()).map(({ sees }) => sees)).toEqual(['unclear', 'unclear', 'unclear', 'unclear', 'some'])
    expect(placeOfTable(one)).toMatchObject({ table: null, connection: null })
    expect(isAsked(one)).toBeTrue()
    expect(isAsked(shown('object', 'order', { content: { questions: 'yes' } }))).toBeFalse()
  })
  test('who sees which rows is said with the names of the columns, and nobody else is forgotten', () => {
    expect(rolesOf(t, ORDER.content, titlesOfColumns(ORDER.content)).map(({ who, sees }) => [who, sees])).toEqual([['sales-de', 'some'], ['sales-person', 'some'], ['finance-lead', 'all']])
    expect(rolesOf(t, ORDER.content, titlesOfColumns(ORDER.content))[0]!.rows).toBe('Region is “DE”')
    expect(rolesOf(t, ORDER.content, titlesOfColumns(ORDER.content))[1]!.rows).toMatch(/Sales person is .*email/i)
  })
  test('how many rows it has comes from the last check', () => {
    const checked = (note: string) => placeOfTable({ content: ORDER.content, checks: { results: [{ name: 'table', state: 'passed', note }] } as unknown as StudioMapEntry['checks'] }).rows
    expect(checked(rowsNote(1_204_331, true))).toEqual({ rows: 1_204_331, isGuess: true })
    expect(rowsWords(t, { rows: 1_204_331, isGuess: true })).toBe('1.2 million rows')
    expect(rowsWords(t, { rows: 1, isGuess: false })).toBe('1 row')
    expect(rowsWords(t, { rows: 0, isGuess: true })).toBe('0 rows')
    expect(rowsWords(t, { rows: 3_120, isGuess: true })).toBe('about 3,120 rows')
  })
})

describe('a number', () => {
  const titles = new Map(SALES.tables.find(({ id }) => id === 'order')!.columns.flatMap(({ name, title }) => (title ? [[name, title] as const] : [])))
  const says = (over: Record<string, unknown>) => numberWords(t, { says: over, also: [], owner: null }, titles)
  test('says how it is worked out in the words of the table, and its known answer with every digit', () => {
    const turnover = SALES.numbers.find(({ id }) => id === 'turnover')!
    expect(numberWords(t, turnover, titles)).toMatchObject({ formula: 'sum(Net amount)', where: 'State is not “cancelled”', owner: 'finance-head', known: '2025 is EUR 4,812,330.10', day: 'Order day' })
    expect(numberWords(t, turnover, titles).also).toMatch(/sales.*revenue/)
  })
  test('a text in a formula is no name of a column', () => {
    expect(says({ formula: 'sum(net_amount, region == "region") / count()' }).formula).toBe('sum(Net amount, Region == "region") / count()')
  })
  test('a known answer of some days, of all time, and of some rows', () => {
    expect(says({ known: { from: '2026-01-01', to: '2026-01-31', is: 5 }, unit: 'orders' }).known).toBe('Jan 1, 2026 to Jan 31, 2026 is 5 orders')
    expect(says({ known: { is: '94.20' }, unit: '%' }).known).toBe('94.20 %')
    expect(says({ known: { is: '-1.5', where: 'region == "DE"' } }).known).toBe('-1.5, where Region is “DE”')
    expect(says({ known: 'x' }).known).toBeNull()
    expect(says({ known: { is: { a: 1 } } }).known).toBeString()
  })
})

describe('a new number', () => {
  const whole = { title: 'Customers in all', object: 'customer', formula: 'count()' }
  test('needs a name of its own, a table and a formula, and nothing else', () => {
    expect(whatLacks(whole, SALES.numbers)).toEqual([])
    expect(whatLacks({ title: '  ', formula: '' }, SALES.numbers)).toEqual(['title', 'object', 'formula'])
    expect(whatLacks({ ...whole, title: ' TURNOVER ' }, SALES.numbers)).toEqual(['sameTitle'])
    expect(whatLacks({ ...whole, formula: 'sum()' }, [])).toEqual(['formula'])
    expect(whatLacks({ ...whole, known: { is: ' ' } }, [])).toEqual(['knownIs'])
    expect(whatLacks({ ...whole, known: { is: '0' } }, [])).toEqual([])
  })
  test('compares only columns whose values a line can hold', () => {
    expect(comparable(ORDER.content.fields).map(({ name }) => name)).toEqual(['order_no', 'customer', 'product', 'region', 'pieces', 'state'])
    // personal data is only compared with the person who asks, never with a value that everybody could read here
    expect(comparable(ORDER.content.fields, { withPerson: true }).filter(({ isPersonal }) => isPersonal).map(({ name }) => name)).toEqual(['sales_person', 'bank_account'])
    expect(comparable(ORDER.content.fields).find(({ name }) => name === 'state')!.choices).toEqual(['open', 'shipped', 'cancelled'])
    expect(comparable(null)).toEqual([])
  })
})

describe('a find of a draft', () => {
  const orders = (id: string, table: string) => ({ kind: 'object', content: { id, title: 'Orders', table, fields: { id: {}, net_amount: {} } } })
  const link = (from: string) => ({ kind: 'link', content: { id: `${from}-customer`, from: { object: from, fields: ['shop', 'customer'] }, to: { object: 'customer', fields: ['shop', 'id'] } } })
  const finds = [orders('order', 'sales.orders'), orders('archive_order', 'archive.orders'), link('order'), link('archive_order')]
  const about = (find: { kind: string; content: Record<string, unknown> }) => aboutFind(t, find.kind, find.content, finds, new Map([['net_amount', 'Net amount']]))
  test('two tables with one name in two schemas can be told apart, and so can their links', () => {
    expect(finds.map(about)).toEqual(['sales.orders · 2 columns', 'archive.orders · 2 columns', 'sales.orders (shop, customer) → customer (shop, id)', 'archive.orders (shop, customer) → customer (shop, id)'])
  })
  test('a number says its formula, and a field that holds anything breaks nothing', () => {
    expect(about({ kind: 'number', content: { formula: 'sum(net_amount)' } })).toBe('sum(Net amount)')
    expect([{ kind: 'object', content: { table: 7, fields: 'none' } }, { kind: 'link', content: { from: null, to: [] } }, { kind: 'rule', content: {} }].map(about)).toEqual(['0 columns', ' () →  ()', null])
  })
})

describe('a word for two things', () => {
  const order = shown('object', 'order')
  const fields = order.content.fields as Record<string, Record<string, unknown>>
  const withAlso = (column: string, also: string[], more: object = {}) => ({ ...order, content: { ...order.content, fields: { ...fields, [column]: { ...fields[column], also, ...more } } } })
  test('of a column and a number of its table, whatever the capitals', () => {
    expect(wordsTwice(withAlso('net_amount', ['SALES', 'money']), SALES)).toEqual([{ word: 'SALES', here: 'Net amount', there: 'Turnover', isNumber: true }])
    // nobody can ask for a column that is never used
    expect(wordsTwice(withAlso('net_amount', ['sales'], { agents_may: 'never' }), SALES)).toEqual([])
    // a number of another table is asked with that table
    expect(wordsTwice(withAlso('net_amount', ['sales']), { ...SALES, numbers: SALES.numbers.map((one) => ({ ...one, object: 'customer' })) })).toEqual([])
  })
  test('of a table and a number, seen from both sides, and of two tables of one database', () => {
    const tables = SALES.tables.map((one) => (one.id === 'customer' ? { ...one, also: ['revenue', 'orders'] } : one))
    expect(wordsTwice(shown('number', 'turnover'), { ...SALES, tables })).toEqual([{ word: 'revenue', here: 'Turnover', there: 'Customers', isNumber: false }])
    expect(wordsTwice(order, { ...SALES, tables })).toEqual([{ word: 'Orders', here: 'Orders', there: 'Customers', isNumber: false }])
    expect(wordsTwice(order, { ...SALES, tables: tables.map((one) => (one.id === 'customer' ? { ...one, connection: 'shop' } : one)) })).toEqual([])
    expect(wordsTwice(order, SALES)).toEqual([])
  })
})

describe('what a project needs before it can name a table', () => {
  const WORDS = { connection: 'warehouse', title: 'Stock <b> Größe 📦', about: 'Questions about warehouse.', owner: 'role:sales-head' }
  const paths = (files: { path: string }[]) => files.map(({ path }) => path)
  test('an empty project gets a head and the connection, and both are right', () => {
    const files = filesToAdd(new Map(), WORDS)
    expect(paths(files)).toEqual(['agent-package.yaml', 'connections.yaml'])
    const map = new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)]))
    expect(readPackage(map).problems.filter(({ code }) => code !== 'missing')).toEqual([])
    expect(filesToAdd(map, WORDS)).toEqual([])
    // the first one stays as it is
    const second = filesToAdd(map, { ...WORDS, connection: 'shop' })
    expect([paths(second), second[0]!.content]).toEqual([['connections.yaml'], expect.stringMatching(/warehouse:[^]*shop:/) as never])
  })
  test('without anybody who is responsible the head waits, and a file that nobody can read stays as it is', () => {
    expect(paths(filesToAdd(new Map(), { ...WORDS, owner: undefined }))).toEqual(['connections.yaml'])
    expect(paths(filesToAdd(new Map([['connections.yaml', new TextEncoder().encode('connections: [')]]), WORDS))).toEqual(['agent-package.yaml'])
  })
})
