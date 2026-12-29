/** A database that changed, seen from the entries that rest on it. */
import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { changesFor, databaseEvidence, findNeeded, partsOfRead, tableFor, tablesNeeded, type DatabaseNeed } from '../index.ts'
import { column, CUSTOMERS, databaseOf, INVOICES, lookAt, needsFor, table, told, withColumn } from './entries.ts'

const INVOICE = {
  table: 'public.invoices', key: ['id'], source: { kind: 'database', ref: 'erp', place: 'public.invoices' },
  fields: { id: { type: 'string' }, customer: { type: 'string', column: 'customer_id' }, total: { type: 'string', format: 'decimal' }, status: { type: 'string', enum: ['open', 'paid'] }, note: { type: 'string', nullable: true } },
}
const invoice = needsFor({ objects: { invoice: INVOICE } })
const both = [INVOICES, CUSTOMERS]
const with_ = (name: string, change: Parameters<typeof withColumn>[2]) => [withColumn(INVOICES, name, change), CUSTOMERS]

describe('no effect', () => {
  test('nothing changed', () => { expect(told(invoice, both, both)).toEqual([]) })
  test('a new column, a new table, more rows, another order of the columns, and a column that the entry does not use', () => {
    const bigger = { ...INVOICES, columns: [column('region', 'text', { comment: 'New' }), ...INVOICES.columns.toReversed()], rows: { count: 1_000_000, how: 'statistics' as const } }
    expect(told(invoice, both, [bigger, CUSTOMERS, table('public.regions', [column('id')])])).toEqual([])
    const [before, after] = [{ ...INVOICES, columns: [...INVOICES.columns, column('region')] }, { ...INVOICES, columns: [...INVOICES.columns, column('region', 'integer', { comment: 'x' })] }]
    expect(told(invoice, [before, CUSTOMERS], [after, CUSTOMERS])).toEqual([])
    expect(told(invoice, [before, CUSTOMERS], both)).toEqual([])
  })
  test('a column that can no longer be empty is good news', () => { expect(told(invoice, both, with_('note', { nullable: false }))).toEqual([]) })
  test('the possible values in another order', () => { expect(told(invoice, both, with_('status', { choices: ['paid', 'open'] }))).toEqual([]) })
  test('what the database holds now and did not hold before, and a comment with other line breaks', () => {
    expect(told(invoice, [{ ...INVOICES, primaryKey: null }], [INVOICES])).toEqual([])
    expect(told(invoice, with_('note', { comment: 'What was sold' }), with_('note', { comment: ' What  was\nsold ' }))).toEqual([])
  })
  test('an index that makes a second column different in each row', () => { expect(told(invoice, both, [{ ...INVOICES, uniqueKeys: [['customer_id']] }, CUSTOMERS])).toEqual([]) })
})

describe('broken', () => {
  test('a column is renamed: the new name is a guess, when exactly one new column is of the same sort', () => {
    expect(told(invoice, both, with_('total', { name: 'gross_total' }))).toEqual(['broken: The column "total" of the table "public.invoices" is gone. Perhaps it is "gross_total" now: that is new, and also "decimal".'])
    expect(told(invoice, both, with_('customer_id', { name: 'client_id' }))).toEqual(['broken: The column "customer_id" of the table "public.invoices" is gone. Perhaps it is "client_id" now: that is new, and also "text".'])
  })
  test('without a guess when two new columns fit, when none does, and when nobody saw the table before', () => {
    const two = withColumn(INVOICES, 'total', null)
    const gone = ['broken: The column "total" of the table "public.invoices" is gone.']
    expect(told(invoice, both, [{ ...two, columns: [...two.columns, column('net', 'decimal'), column('gross', 'decimal')] }, CUSTOMERS])).toEqual(gone)
    expect(told(invoice, both, [{ ...two, columns: [...two.columns, column('gross', 'text')] }, CUSTOMERS])).toEqual(gone)
    expect(told(invoice, both, [two, CUSTOMERS])).toEqual(gone)
    expect(told(invoice, null, with_('total', { name: 'gross_total' }))).toEqual(gone)
  })
  test('a column is of another sort, also in a list', () => {
    expect(told(invoice, both, with_('customer_id', { kind: 'integer', type: 'integer' }))).toEqual(['broken: The column "customer_id" of the table "public.invoices" was "text" and is a whole number now.'])
    const [texts, numbers] = [with_('note', { kind: 'list', items: 'text', type: 'text[]' }), with_('note', { kind: 'list', items: 'integer', type: 'integer[]' })]
    const tags = needsFor({ objects: { invoice: { ...INVOICE, fields: { id: { type: 'string' }, note: { type: 'array', items: { type: 'string' } } } } } })
    expect(told(tags, texts, numbers)).toEqual(['broken: The column "note" of the table "public.invoices" was a list of text and is a list of whole number now.'])
  })
  test('a sort that can never hold the field of the entry is found at the first look, and is told once', () => {
    const wrong = ['broken: The entry has a decimal for the column "total" of the table "public.invoices", and there it is "date".']
    expect(told(invoice, null, with_('total', { kind: 'date', type: 'date' }))).toEqual(wrong)
    expect(told(invoice, both, with_('total', { kind: 'date', type: 'date' }))).toEqual(['broken: The column "total" of the table "public.invoices" was "decimal" and is "date" now.'])
  })
  test('the whole table is gone: one change and not one for each column, marked for a second look', () => {
    const now = lookAt(invoice, [CUSTOMERS])
    expect(now.missing).toEqual([{ place: 'public.invoices', what: 'the table "public.invoices"', isWhole: true }])
    expect(told(invoice, both, [CUSTOMERS])).toEqual(['broken: The table "public.invoices" is gone.'])
    expect(changesFor(null, now)).toMatchObject([{ isWhole: true }])
    expect(changesFor(null, lookAt(invoice, with_('total', null)))).toEqual([{ effect: 'broken', code: 'gone', place: 'public.invoices.total', text: 'The column "total" of the table "public.invoices" is gone.' }])
  })
  test('the column of the key is gone: one change, and nothing about the key', () => {
    expect(told(invoice, both, with_('id', null))).toEqual(['broken: The column "id" of the table "public.invoices" is gone.'])
  })
  test('a sort that never fits does not hide what else has changed in the same column', () => {
    const days = { kind: 'date', type: 'date' } as const
    expect(told(invoice, with_('total', days), with_('total', { ...days, comment: 'The day' }))).toEqual(['maybe: The description of the column "total" of the table "public.invoices" is another one. Now: "The day".', expect.stringContaining('broken: The entry has a decimal')])
  })
})

describe('maybe', () => {
  test.each([
    ['a comment', 'note', { comment: 'The internal note' }, 'The description of the column "note" of the table "public.invoices" is another one. Now: "The internal note". Before: "What was sold".'],
    ['a comment that is new', 'total', { comment: 'With tax' }, 'The description of the column "total" of the table "public.invoices" is another one. Now: "With tax".'],
    ['a comment that is gone', 'note', { comment: undefined }, 'The description of the column "note" of the table "public.invoices" is another one. It says nothing now. Before: "What was sold".'],
    ['the length', 'id', { type: 'character varying(20)', maxLength: 20 }, 'The column "id" of the table "public.invoices" has another type. Now: "character varying(20)". Before: "text".'],
    ['it can be empty', 'status', { nullable: true }, 'The column "status" of the table "public.invoices" can be empty now.'],
    ['a new possible value', 'status', { choices: ['open', 'paid', 'written_off'] }, 'The column "status" of the table "public.invoices" has other possible values. Now: "open", "paid", "written_off". Before: "open", "paid".'],
    ['the list of values is gone', 'status', { choices: undefined }, 'The column "status" of the table "public.invoices" has other possible values. Now there is no list of them. Before: "open", "paid".'],
  ] as const)('%s', (_, name, change, text) => {
    const clean = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined))
    const after = withColumn(INVOICES, name, { ...clean } as Parameters<typeof withColumn>[2])
    for (const one of after.columns) if (one.name === name) for (const [key, value] of Object.entries(change)) if (value === undefined) delete (one as unknown as Record<string, unknown>)[key]
    expect(told(invoice, both, [after, CUSTOMERS])).toEqual([`maybe: ${text}`])
  })
  test('the comment of the table', () => { expect(told(invoice, both, [{ ...INVOICES, comment: 'Old bills' }, CUSTOMERS])).toEqual(['maybe: The description of the table "public.invoices" is another one. Now: "Old bills". Before: "Bills to customers".']) })
  test('the key of the entry is no longer different in each row', () => {
    expect(told(invoice, both, [{ ...INVOICES, primaryKey: null }, CUSTOMERS])).toEqual(['maybe: Nothing holds any more that the column "id" of "public.invoices" is different in each row.'])
    expect(told(invoice, both, [{ ...INVOICES, primaryKey: null, uniqueKeys: [['id']] }, CUSTOMERS])).toEqual([])
    // it never was, and the owner has approved it so
    expect(told(invoice, [{ ...INVOICES, primaryKey: null }], [{ ...INVOICES, primaryKey: null }])).toEqual([])
  })
})

describe('which column can hold which field', () => {
  const KINDS = ['text', 'integer', 'decimal', 'boolean', 'date', 'moment', 'time', 'uuid', 'json', 'binary', 'list', 'other'] as const
  test.each<[string, DataSchema, string]>([
    ['a text', { type: 'string' }, 'text integer decimal boolean date moment time uuid json binary other'],
    ['a decimal', { type: 'string', format: 'decimal' }, 'text integer decimal json other'],
    ['a whole number', { type: 'integer' }, 'text integer decimal json other'],
    ['true or false', { type: 'boolean' }, 'text integer boolean json other'],
    ['a list', { type: 'array', items: { type: 'string' } }, 'json list other'],
    ['a group', { type: 'object', properties: {} }, 'text json other'],
  ])('%s', (_, shape, fits) => {
    const need = needsFor({ objects: { x: { ...INVOICE, key: [], fields: { note: shape } } } })
    expect(KINDS.filter((kind) => lookAt(need, with_('note', { kind, type: kind })).wrong.length === 0).join(' ')).toBe(fits)
  })
  test('a sort that this program does not know is named as the database names it', () => {
    const [before, after] = [with_('note', { kind: 'other', type: 'inet' }), with_('note', { kind: 'other', type: 'tsvector' })]
    expect(told(invoice, before, after)).toEqual(['broken: The column "note" of the table "public.invoices" was "inet" and is "tsvector" now.'])
  })
})

describe('links', () => {
  const CUSTOMER = { table: 'public.customers', key: ['id'], source: { kind: 'database', ref: 'erp', place: 'public.customers' }, fields: { id: { type: 'string' }, name: { type: 'string' } } }
  const LINK = { from: { object: 'invoice', fields: ['customer'] }, to: { object: 'customer', fields: ['id'] }, many: 'from', source: { kind: 'database', ref: 'erp', place: 'public.invoices.customer_id = public.customers.id' } }
  const map = { objects: { invoice: INVOICE, customer: CUSTOMER }, links: { 'invoice-customer': LINK } }
  const link = needsFor(map, 'invoice-customer')

  test('rests on both columns, and on what the database holds between them', () => {
    expect(told(link, both, both)).toEqual([])
    expect(told(link, both, with_('customer_id', null))).toEqual(['broken: The column "customer_id" of the table "public.invoices" is gone.'])
    expect(told(link, both, [INVOICES, withColumn(CUSTOMERS, 'id', { name: 'number' })])).toEqual(['broken: The column "id" of the table "public.customers" is gone. Perhaps it is "number" now: that is new, and also "text".'])
    expect(told(link, both, [{ ...INVOICES, foreignKeys: [] }, CUSTOMERS])).toEqual(['maybe: The database does not hold any more that the column "customer_id" of "public.invoices" and the column "id" of "public.customers" belong together.'])
    expect(told(link, both, [INVOICES])).toEqual(['broken: The table "public.customers" is gone.'])
    // a column of one of the two objects that the link does not use
    expect(told(link, both, with_('total', null))).toEqual([])
  })
  test('the database holds it only for the same columns of the same two tables', () => {
    const [key] = INVOICES.foreignKeys
    const holds = (more: Partial<NonNullable<typeof key>>) => told(link, both, [{ ...INVOICES, foreignKeys: [{ ...key!, ...more }] }, CUSTOMERS, table('old.customers', [column('id')])])
    expect(holds({ name: 'another' })).toEqual([])
    for (const more of [{ columns: ['note'] }, { toColumns: ['name'] }, { to: { schema: 'old', name: 'customers' } }, { columns: ['customer_id', 'note'], toColumns: ['id', 'name'] }]) expect(holds(more)).toEqual([expect.stringContaining('does not hold any more')])
    expect(told(link, [{ ...INVOICES, foreignKeys: [] }, CUSTOMERS], both)).toEqual([])
  })
  test('of a table with itself names a part that is gone once', () => {
    const own = needsFor({ ...map, links: { l: { ...LINK, from: { object: 'invoice', fields: ['id'] }, to: { object: 'invoice', fields: ['id'] } } } }, 'l')
    expect(told(own, both, [CUSTOMERS])).toHaveLength(1)
    expect(told(own, both, with_('id', null))).toHaveLength(1)
  })
  test('rests on the column of its condition too', () => {
    const typed = needsFor({ ...map, links: { l: { ...LINK, when: { field: 'status', equals: 'open' } } } }, 'l')
    expect(told(typed, both, with_('status', null))).toEqual(['broken: The column "status" of the table "public.invoices" is gone.'])
  })
  test('that a person has said is looked at where both of its objects lie', () => {
    const said = (objects: typeof map.objects) => needsFor({ objects, links: { l: { ...LINK, source: { kind: 'person', ref: 'Mia' } } } }, 'l')
    expect(said(map.objects).map(({ ref }) => ref)).toEqual(['erp'])
    expect(said({ ...map.objects, customer: { ...CUSTOMER, source: { ...CUSTOMER.source, ref: 'erp2' } } })).toEqual([])
  })
})

describe('reads', () => {
  const READ = {
    connection: 'erp', input: { type: 'object', properties: { id: { type: 'string' } } },
    call: { table: 'invoices', columns: { number: 'id', total: 'total' }, where: [{ column: 'status', is: 'equals', value: 'open' }], order: [{ column: 'customer_id', direction: 'up' }], limit: 10 },
    output: { type: 'array', items: { type: 'object', properties: { number: { type: 'string' }, total: { type: 'string', format: 'decimal' } } } },
  }
  const read = needsFor({ reads: { open: READ } })

  test('rest on the columns that they give, compare and sort by', () => {
    expect(told(read, both, both)).toEqual([])
    for (const name of ['id', 'total', 'status', 'customer_id']) expect(told(read, both, with_(name, null))).toEqual([`broken: The column "${name}" of the table "public.invoices" is gone.`])
    expect(told(read, both, with_('note', null))).toEqual([])
  })
  test('that give a field from a column that can never hold it are found at the first look', () => {
    const wrong = ['broken: The entry has a decimal for the column "total" of the table "public.invoices", and there it is "date".']
    expect(told(read, null, with_('total', { kind: 'date', type: 'date' }))).toEqual(wrong)
    expect(told(needsFor({ reads: { one: { ...READ, output: READ.output.items } } }), null, with_('total', { kind: 'date', type: 'date' }))).toEqual(wrong)
  })
  test('that make something of a column that never comes out of it are told, and an object may say it, because a query can turn it into that', () => {
    const forms: Record<string, Record<string, unknown>> = { text: { type: 'string' }, date: { type: 'string', format: 'date' }, 'date-time': { type: 'string', format: 'date-time' }, 'true or false': { type: 'boolean' }, 'list of date': { type: 'array', items: { type: 'string', format: 'date' } } }
    const never = (kind: Parameters<typeof withColumn>[2]) => Object.entries(forms).flatMap(([name, form]) => {
      const table = with_('total', kind)
      const output = { type: 'array', items: { type: 'object', properties: { number: { type: 'string' }, total: form } } }
      const said = told(needsFor({ reads: { open: { ...READ, output } } }), null, table)
      // one value for each row comes from the first column
      const alone = told(needsFor({ reads: { open: { ...READ, call: { table: 'invoices', columns: { total: 'total' }, limit: 5 }, output: { type: 'array', items: form } } } }), null, table)
      expect(alone).toEqual(said)
      if (said.length > 0) expect(said).toEqual([expect.stringContaining(`broken: The entry has a ${name} for the column "total" of the table "public.invoices", and there it is `)])
      const byObject = told(needsFor({ objects: { invoice: { ...INVOICE, fields: { id: { type: 'string' }, total: form } } } }), null, table)
      return said.length === 0 ? [] : [byObject.length > 0 ? name : `${name}, by a read`]
    })
    expect(never({ kind: 'moment', type: 'timestamp with time zone' })).toEqual(['date, by a read', 'true or false', 'list of date'])
    // midnight is a day where there is no zone
    expect(never({ kind: 'moment', type: 'timestamp without time zone' })).toEqual(['true or false', 'list of date'])
    expect(never({ kind: 'boolean', type: 'boolean' })).toEqual(['text, by a read', 'date, by a read', 'date-time, by a read', 'list of date'])
    expect(never({ kind: 'integer', type: 'smallint' })).toEqual(['date, by a read', 'date-time, by a read', 'true or false, by a read', 'list of date'])
    expect(never({ kind: 'text', type: 'text' })).toEqual(['true or false, by a read', 'list of date'])
    expect(never({ kind: 'list', items: 'moment', type: 'timestamp without time zone[]' })).toEqual(['text', 'date', 'date-time', 'true or false', 'list of date, by a read'])
    expect(never({ kind: 'json', type: 'jsonb' })).toEqual([])
    expect(never({ kind: 'other', type: 'point' })).toEqual(['true or false, by a read', 'list of date, by a read'])
  })
  test('that give the rows of a person rest on the column with the person', () => {
    const own = needsFor({ reads: { own: { ...READ, call: { ...READ.call, person: { column: 'note' } } } } })
    expect(told(own, both, with_('note', null))).toEqual(['broken: The column "note" of the table "public.invoices" is gone.'])
  })
  test('with a query of a person: the database says what it no longer knows, and which columns come out', () => {
    const output = { type: 'object', properties: { total: { type: 'string', format: 'decimal' } } }
    const query = needsFor({ reads: { sum: { ...READ, call: { query: 'select sum(total) as total from invoices', limit: 1 }, output } } })
    expect(query as unknown).toEqual([{ kind: 'database', ref: 'erp', tables: [], query: { output } }])
    const need = query[0] as DatabaseNeed
    const look = (answer: Parameters<typeof databaseEvidence>[3]) => databaseEvidence(need, databaseOf(both), 'read/sum', answer)
    const before = look({ kind: 'columns', columns: [{ name: 'total', kind: 'decimal', type: 'decimal' }] })
    expect(before).toEqual({ ok: true, evidence: { facts: {
      query: { what: 'the query of "read/sum"', sort: 'query', names: { total: 'decimal' } },
      'query field total': { what: 'the column "total" that the query of "read/sum" gives', sort: 'decimal', says: { type: 'decimal' } },
    }, missing: [], wrong: [] } })
    expect(look({ kind: 'gone', message: 'The database has no such column: column "total" does not exist.', isTable: false })).toMatchObject({ evidence: { missing: [{ place: 'query', isWhole: false, instead: 'The database has no such column: column "total" does not exist.' }] } })
    expect(look({ kind: 'gone', message: 'x', isTable: true })).toMatchObject({ evidence: { missing: [{ isWhole: true }] } })
    expect(look({ kind: 'not_read', message: 'The database did not answer.' })).toEqual({ ok: false, why: 'The database did not answer.' })
  })
  test('an object without a database as its source lies where a read finds it', () => {
    const { source: _, ...object } = INVOICE
    const found = (table: string) => needsFor({ objects: { invoice: { ...object, table } }, reads: { open: { ...READ, object: 'invoice' } } }, 'invoice')
    expect(found('invoices')).toMatchObject([{ kind: 'database', ref: 'erp', tables: [{ table: 'invoices', key: ['id'] }] }])
    expect(found('bills')).toEqual([])
    // a read of the same table that gives something else says nothing about the object
    expect(needsFor({ objects: { invoice: { ...object, table: 'invoices' } }, reads: { open: { ...READ, object: 'bill' } } }, 'invoice')).toEqual([])
    // a source and a read that name the same database are one
    expect((needsFor({ objects: { invoice: { ...INVOICE, table: 'invoices' } }, reads: { open: { ...READ, object: 'invoice' } } }, 'invoice')[0] as DatabaseNeed).tables).toHaveLength(1)
  })
  test('an object that does not name its table lies where its source says, and its key is the columns of its fields', () => {
    const { table: _, ...object } = INVOICE
    expect(needsFor({ objects: { invoice: { ...object, key: ['id', 'customer'] } } })).toMatchObject([{ tables: [{ table: 'public.invoices', key: ['id', 'customer_id'] }] }])
  })
})

describe('a place that only a source names', () => {
  const rule = (place?: string) => needsFor({ rules: { limit: { source: { kind: 'database', ref: 'erp', ...(place === undefined ? {} : { place }) } } } })
  test('is a table, or a column of one', () => {
    expect(told(rule('public.invoices'), both, [CUSTOMERS])).toEqual(['broken: The table "public.invoices" is gone.'])
    expect(told(rule('public.invoices.status'), both, with_('status', null))).toEqual(['broken: The column "status" of the table "public.invoices" is gone.'])
    expect(told(rule('public.invoices.status'), both, with_('note', null))).toEqual([])
    expect(told(rule('public.invoices."status"'), both, with_('status', null))).toEqual(['broken: The column "status" of the table "public.invoices" is gone.'])
    expect(rule()).toEqual([])
    expect(rule('all invoices (since 2020)')).toEqual([])
  })
  test('can be both sides of a comparison', () => {
    expect(told(rule('public.invoices.customer_id = public.customers.id'), both, [withColumn(INVOICES, 'customer_id', null), withColumn(CUSTOMERS, 'id', null)])).toHaveLength(2)
  })
})

test('a table that the account may not read is no change: nothing is known about the entry', () => {
  const need = invoice[0] as DatabaseNeed
  const no = { ok: false, why: 'The account of the connection may not read the table "public.invoices".' } as const
  const now = databaseOf([{ ...INVOICES, readable: false }])
  expect(databaseEvidence(need, now, 'object/invoice')).toEqual(no)
  // some databases describe a table all the same
  expect(databaseEvidence(need, { ...now, described: databaseOf([INVOICES]).described }, 'object/invoice')).toEqual(no)
})

describe('the name of a table', () => {
  const tables = [table('public.orders', [column('id')]), table('old.orders', [column('id')]), table('sales.Kunden', [column('id')]), { ...table('x.y', [column('id')]), schema: 'Größen', name: 'KU.NNR' }]
  const place = (written: string, engine: 'postgresql' | 'sqlserver' = 'postgresql') => { const found = tableFor(written, tables, engine); return found && `${found.schema}|${found.name}` }
  test('with its schema, without it, in quotes, and with a point in it', () => {
    expect(place('old.orders')).toBe('old|orders')
    expect(place('orders')).toBe('public|orders')
    expect(place('Kunden')).toBe('sales|Kunden')
    expect(place('"Größen"."KU.NNR"')).toBe('Größen|KU.NNR')
    expect(place('Größen.KU.NNR')).toBe('Größen|KU.NNR')
    expect(place('shop.sales.Kunden')).toBe('sales|Kunden')
    expect(place('nothing')).toBeNull()
    expect(place('')).toBeNull()
  })
  test('capitals count for PostgreSQL and not for SQL Server', () => {
    expect(place('sales.kunden')).toBeNull()
    expect(place('SALES.kunden', 'sqlserver')).toBe('sales|Kunden')
    expect(place('[sales].[Kunden]', 'sqlserver')).toBe('sales|Kunden')
    expect(lookAt(needsFor({ objects: { k: { ...INVOICE, table: 'dbo.INVOICES', fields: { ID: { type: 'string' } }, key: ['ID'] } } }), [{ ...INVOICES, schema: 'dbo' }], null, 'sqlserver').missing).toEqual([])
  })
  test('that is in two schemas and in no usual one is not guessed', () => { expect(tableFor('t', [table('a.t', [column('id')]), table('b.t', [column('id')])], 'postgresql')).toBeNull() })
})

describe('where a name leads, when the database itself says it', () => {
  const deals = table('sales.deals', [column('id')])
  const now = databaseOf([deals, table('archive.deals', [column('id')]), table('aside.lone', [column('id')])], 'sqlserver')
  const needOf = (tables: DatabaseNeed['tables']): DatabaseNeed => ({ kind: 'database', ref: 'erp', tables, query: null })
  /** The database finds "deals" in "sales", says that three parts are another database, and knows nothing else. */
  const ask = async (...tables: DatabaseNeed['tables']) => {
    const asked: string[][] = []
    const find = async (names: ReadonlyArray<readonly string[]>) => names.map((parts) => { asked.push([...parts]); return parts.length === 3 ? 'elsewhere' as const : parts.at(-1) === 'deals' ? { schema: 'sales', name: 'deals', readable: true } : null })
    const need = needOf(tables)
    const known = { ...now, found: await findNeeded({ find }, [need]) }
    const result = databaseEvidence(need, known, 'It')
    return { asked, needed: tablesNeeded([need], known).map(({ schema, name }) => `${schema}.${name}`), said: result.ok ? result.evidence.missing.map(({ what, instead }) => [what, ...(instead ? [instead] : [])].join('. ')) : result.why }
  }
  const NOT_HERE = (name: string) => `"${name}" lies in another database, or belongs to the database itself. Nobody looks there whether it is still as it was.`

  test('a name in two schemas leads where the database looks first, for a read and for an object', async () => {
    expect(databaseEvidence(needOf([{ table: 'deals', columns: [] }]), now, 'It')).toMatchObject({ evidence: { missing: [{ place: 'deals' }] } })
    for (const isRead of [true, undefined]) expect(await ask({ table: 'deals', columns: [{ name: 'id' }], ...(isRead && { isRead }) })).toEqual({ asked: [['deals']], needed: ['sales.deals'], said: [] })
  })
  test('a read finds only what the database finds; an object, a link and a source mean the table in another schema too', async () => {
    expect(await ask({ table: 'lone', columns: [], isRead: true })).toEqual({ asked: [['lone']], needed: [], said: ['the table "lone". There is a table "aside.lone", which this name does not lead to. Write it so.'] })
    expect(await ask({ table: '[aside].[lone]', columns: [], isRead: true })).toMatchObject({ asked: [['[aside]', '[lone]']], needed: [] })
    expect(await ask({ table: 'lone', columns: [] })).toMatchObject({ needed: ['aside.lone'], said: [] })
    expect(await ask({ table: 'lone', columns: [], isPlace: true })).toMatchObject({ needed: ['aside.lone'], said: [] })
    expect(await ask({ table: 'deals', columns: [{ name: 'id' }], link: { columns: ['id'], to: 'lone', toColumns: ['id'] } })).toMatchObject({ asked: [['deals'], ['lone']], said: [] })
  })
  test('of another database nobody tells anything, and a place with a column is not taken for one', async () => {
    expect(await ask({ table: 'crm.dbo.persons', columns: [], isRead: true })).toMatchObject({ needed: [], said: NOT_HERE('crm.dbo.persons') })
    expect(await ask({ table: 'crm.dbo.persons', columns: [] })).toMatchObject({ said: NOT_HERE('crm.dbo.persons') })
    expect(await ask({ table: 'aside.lone.id', columns: [], isPlace: true })).toMatchObject({ needed: ['aside.lone'], said: [] })
    expect(await ask({ table: 'aside.gone.id', columns: [], isPlace: true })).toMatchObject({ needed: [], said: ['the table "aside.gone.id"'] })
  })
  test('a view that is there and cannot be read says why', () => {
    const need = needOf([{ table: 'sales.deals', columns: [] }])
    expect(databaseEvidence(need, { ...now, described: new Map(), notRead: new Map([['sales.deals', 'It divides by zero.']]) }, 'It')).toEqual({ ok: false, why: 'Nobody can say what "sales.deals" is like. It divides by zero.' })
    // the last one: another name (a synonym) for a table that the account may not read
    for (const described of [new Map(), new Map([['sales.deals', { ...deals, columns: [], readable: false }]])]) expect(databaseEvidence(need, { ...now, described }, 'It')).toEqual({ ok: false, why: 'The account of the connection may not read the table "sales.deals".' })
  })
  test('the call of a read writes a name in one way only', () => {
    expect(['deals', 'sales.deals', 'crm.sales.deals', '"Größen.x".KUNNR', '"a""b"', '[Lager 2].Artikel'].map(partsOfRead)).toEqual([['deals'], ['sales', 'deals'], ['crm', 'sales', 'deals'], ['Größen.x', 'KUNNR'], ['a"b'], ['[Lager 2]', 'Artikel']])
    for (const none of ['', '.deals', 'sales.', 'sales..deals', 'a.b.c.d', '"open', 'a"b']) expect(partsOfRead(none)).toBeNull()
  })
})

describe('a database of documents, that lists no fields: what is known of them comes from the documents that were looked at', () => {
  const TICKETS = table('shop.tickets', [column('_id'), column('title'), column('ship_to.city'), column('positions', 'json', { type: 'array of objects' }), column('tags', 'list', { items: 'text' })])
  const ticket = needsFor({ objects: { ticket: { table: 'shop.tickets', key: ['id'], source: { kind: 'database', ref: 'erp', place: 'shop.tickets' }, fields: { id: { type: 'string', column: '_id' }, title: { type: 'string' }, ship_to: { type: 'object' }, sku: { type: 'array', items: { type: 'string' }, column: 'positions.sku' }, city: { type: 'string', column: 'ship_to.city' } } } } })
  const told_ = (before: readonly ReturnType<typeof table>[] | null, after: readonly ReturnType<typeof table>[]) => told(ticket, before, after, 'mongodb')

  test('what holds a field that is listed, and what lies inside of a list, are there', () => {
    expect(told_(null, [TICKETS])).toEqual([])
    expect(told_([TICKETS], [TICKETS])).toEqual([])
    expect(told(ticket, null, [TICKETS])).toEqual(['broken: The column "ship_to" of the table "shop.tickets" is gone.', 'broken: The column "positions.sku" of the table "shop.tickets" is gone.'])
  })
  test('a field that is in none of them, or of another sort, is a question to the owner and stops nothing', () => {
    expect(told_([TICKETS], [withColumn(TICKETS, 'title', null)])).toEqual(['maybe: The field "title" of the table "shop.tickets" is in none of the documents that were looked at.'])
    expect(told_([TICKETS], [withColumn(TICKETS, 'ship_to.city', null)])).toEqual([expect.stringMatching(/^maybe: The field "ship_to" /), expect.stringMatching(/^maybe: The field "ship_to\.city" /)])
    expect(told_([TICKETS], [withColumn(TICKETS, 'positions', { kind: 'text', type: 'string' })])).toEqual([expect.stringMatching(/^maybe: The field "positions\.sku" /)])
    expect(told_([TICKETS], [withColumn(TICKETS, 'title', { kind: 'integer', type: 'int' })])).toEqual(['maybe: The field "title" of the table "shop.tickets" was "text" and is a whole number now.'])
  })
  test('only a collection that is not there stops the entry', () => { expect(told_([TICKETS], [])).toEqual(['broken: The table "shop.tickets" is gone.']) })
})
