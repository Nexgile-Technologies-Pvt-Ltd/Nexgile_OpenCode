/** The form of an object (CMP-4): what a table of a source brings along, what stays of what somebody wrote, and how sources are called. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { objectOfTable, type ObjectOfTable } from '@nexgile/agent-ontology/from-table'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MapSources, sourceCalls, sourceOf } from '../sources'
import { asked, ObjectFields, saidAbout, withClock, withColumn, withoutColumn, withTable, type ObjectFieldsProps } from '../write/ObjectFields'
import { EDDIE, madeUpMap, ORG, VICTOR } from './server'
import { SOURCES, TABLES } from './source-answers'

setupI18n()

const of = (source: string, name: string): ObjectOfTable => objectOfTable(TABLES[source]!.find((one) => one.name === name)!, { key: source, system: SOURCES.find(({ key }) => key === source)!.system })
const ORDERS = of('shop', 'tbl_orders')
const ACCOUNTS = of('crm', 'tbl_accounts')
const START = { title: '', valid: { from: '2027-01-01', until: null } }

describe('a table that somebody chose', () => {
  test('fills a new entry with its name, its key and its columns', () => {
    const made = withTable(START, ORDERS, null)
    expect(made).toMatchObject({ title: 'Order', description: 'Every order that a customer sent.', table: 'sales.tbl_orders', key: ['order_id'], valid: START.valid })
    expect(Object.keys(made.fields as object)).toEqual(['order_id', 'customer_id', 'ordered_at', 'net_amount', 'country', 'state'])
  })

  test('leaves the words of the person where they are', () => {
    const made = withTable({ ...START, title: 'Sale', description: 'What we sold in the shop.' }, ORDERS, null)
    expect(made).toMatchObject({ title: 'Sale', description: 'What we sold in the shop.', table: 'sales.tbl_orders' })
  })

  test('gives way to another one: only what it had put there by itself goes', () => {
    const first = withTable(START, ORDERS, null) as Record<string, Record<string, object>>
    const written = { ...first, fields: { ...first.fields, country: { ...first.fields!.country, title: 'Land', description: 'Where it goes' } } }
    const next = withTable(written, ACCOUNTS, ORDERS.content)
    expect(next).toMatchObject({ title: 'Account', table: 'public.tbl_accounts', key: ['account_no'], fields: { country: { title: 'Land', description: 'Where it goes' } } })
    expect(next.fields).not.toHaveProperty('net_amount')
    // nobody said anything about these, so the words of the new table count
    expect((next.fields as Record<string, unknown>).account_name).toEqual((ACCOUNTS.content.fields as Record<string, unknown>).account_name)
    expect(next.description).toBe('Companies that buy from us, and some that may buy one day.')
  })

  test('finds the words of the person again when they come back to it', () => {
    const first = withTable(START, ORDERS, null)
    const said = saidAbout({ ...first, fields: { ...(first.fields as object), country: { type: 'string', title: 'Land' } } }, ORDERS.content)
    expect([...said]).toEqual([['country', { type: 'string', title: 'Land' }]])
    expect(withTable(withTable(first, of('shop', 'customers'), ORDERS.content, said), ORDERS, of('shop', 'customers').content, said)).toMatchObject({ fields: { country: { title: 'Land' } } })
  })

  test('without a key and without a comment takes those of the last one away', () => {
    const next = withTable(withTable(START, ORDERS, null), of('shop', 'v_sales_by_day'), ORDERS.content)
    expect(next).not.toHaveProperty('key')
    expect(next).not.toHaveProperty('description')
  })

  test('keeps a column under the name that the entry gave it', () => {
    const entry = { title: 'Order', table: 'sales.old_orders', key: ['number'], fields: { number: { type: 'integer', column: 'order_id', title: 'Number' } } }
    expect(withTable(entry, ORDERS, null)).toMatchObject({ title: 'Order', table: 'sales.tbl_orders', fields: { order_id: { column: 'order_id', title: 'Number' } } })
  })

  test('can be asked at its source, by the clock of the person who writes, and nobody decides here who sees which rows', () => {
    const made = withClock(withTable(START, ORDERS, null), 'Europe/Berlin')
    expect(made.questions).toEqual({ connection: 'shop', rows: [], time_zone: 'Europe/Berlin' })
    // what people said about its questions stays, also with another table
    const known = { ...START, questions: { connection: 'old', rows: [{ who: 'role:sales', all: true }], also: ['sales'], time_zone: 'Asia/Kolkata' } }
    expect(withClock(withTable(known, ORDERS, null), 'Europe/Berlin').questions).toEqual({ ...known.questions, connection: 'shop' })
    // without a time there is no clock to choose
    expect(withClock(asked({ table: 'sales.days', fields: { day: { type: 'string', format: 'date' } } }, 'shop'), 'Europe/Berlin').questions).toEqual({ connection: 'shop', rows: [] })
  })
  test('closes what the source shows to nobody', () => {
    const account = objectOfTable({ ...TABLES.crm![0]!, columns: TABLES.crm![0]!.columns.map((one) => ({ ...one, isClosed: one.shown === 'nothing' })) }, { key: 'crm', system: 'postgresql' })
    expect((account.content.fields as Record<string, unknown>).internal_note).toMatchObject({ agents_may: 'never' })
  })
})

test('a column that is taken out leaves the key too', () => {
  const entry = { key: ['a', 'b'], fields: { a: {}, b: {}, c: {} } }
  expect(withoutColumn(entry, 'a')).toEqual({ key: ['b'], fields: { b: {}, c: {} } })
  expect(withoutColumn(withoutColumn(entry, 'a'), 'b')).toEqual({ fields: { c: {} } })
})

test('a column that is added gets a free name, and remembers where it lies', () => {
  expect(withColumn({ country: {} }, 'state', { type: 'string' })).toEqual({ country: {}, state: { type: 'string' } })
  expect(withColumn({ state: { column: 'order_state' } }, 'state', { type: 'string' })).toEqual({ state: { column: 'order_state' }, state_2: { type: 'string', column: 'state' } })
})

describe('the sources', () => {
  const { signal } = new AbortController()
  test('are read to the end, and searched for tables where they are', async () => {
    const map = madeUpMap()
    const calls = sourceCalls(map.clientOf(EDDIE), ORG)
    expect((await calls.list(signal)).map(({ name }) => name)).toEqual(['Customer system', 'Ledger', 'Web shop', 'Tills in the stores'])
    expect((await calls.tables('shop', '', signal)).length).toBe(20)
    expect((await calls.tables('shop', 'customer sent', signal)).map(({ name }) => name)).toEqual(['tbl_orders'])
    expect((await calls.table('shop', { schema: 'sales', name: 'customers' }, signal)).columns.map(({ name }) => name)).toContain('since')
    const [found] = await calls.tables('shop', 'customer sent', signal)
    expect((await calls.table('shop', found!, signal)).primaryKey).toEqual(['order_id'])
    await expect(calls.table('shop', { schema: 'sales', name: 'gone' }, signal)).rejects.toMatchObject({ status: 404 })
    await expect(sourceCalls(map.clientOf(VICTOR), ORG).list(signal)).rejects.toMatchObject({ status: 403 })
  })

  test('are known by the key of a source that was joined with them', () => {
    expect(sourceOf(SOURCES, 'old-shop')?.key).toBe('shop')
    expect(sourceOf(SOURCES, 'nowhere')).toBeNull()
    expect(sourceOf(null, 'shop')).toBeNull()
  })
})

describe('the form of an object', () => {
  const draw = (props: Partial<ObjectFieldsProps>): string => {
    const all: ObjectFieldsProps = { content: START, source: '', onSource: () => {}, keys: ['crm', 'shop'], disabled: false, aboutColumn: null, onChange: () => {}, ...props }
    return renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapSources client={madeUpMap().clientOf(EDDIE)} orgId={ORG}><ObjectFields {...all} /></MapSources></I18nextProvider>)
  }
  test('has a field to type the table in while nobody knows the sources, with the keys of the map to choose from', () => {
    const html = draw({})
    expect(html).toContain('data-write="source"')
    expect(html).toContain('<option value="crm"></option>')
    expect(html).toContain('data-write="table"')
    expect(html).not.toContain('role="combobox"')
  })

  test('shows the columns that the entry has, and lets each of them go', () => {
    const html = draw({ content: withTable(START, ORDERS, null), source: 'shop' })
    expect(html.match(/data-column-out=""/g)).toHaveLength(6)
    expect(html).toContain('data-key-field="0"')
  })

  test('says that nobody can ask about a table, and offers it', () => {
    const { questions: _questions, ...before } = withTable(START, ORDERS, null)
    expect(draw({ content: before, source: 'shop' })).toContain('data-let-ask')
    const html = draw({ content: withTable(START, ORDERS, null), source: 'shop' })
    expect(html).not.toContain('data-let-ask')
    expect(html).toContain('data-object-clock')
    // who sees which rows is said at the source. An entry that says it all the same can be changed here
    expect(html).not.toContain('data-add-role')
    expect(draw({ content: { ...before, questions: { connection: 'shop', rows: [{ who: 'role:sales', all: true }] } }, source: 'shop' })).toContain('data-add-role')
  })
  test('of an entry that is in the map already says nothing about its source', () => {
    expect(draw({ onSource: null, content: withTable(START, ORDERS, null), source: 'shop' })).not.toContain('data-write="source"')
  })
})
