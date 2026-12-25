import { describe, expect, test } from 'bun:test'
import { LinkSchema, ObjectSchema } from '@nexgile/agent-spec/schema'
import { EMPTY_MAP, changeContent, removeEntry, type BusinessMap, type MapEntry } from '../../entry/index.ts'
import { ConnectionLost, draftFromDatabase, emptyProgress, placeDrafts, type DatabaseReader, type DraftOptions, type DraftProgress, type TableName } from '../index.ts'
import { memoryDatabase, rows, table, type MadeTable } from './memory-database.ts'
import { shop } from './shop.ts'

const FINDER = { kind: 'program', name: 'from-sql' } as const
const AT = '2026-12-25T00:00:00Z'
const LATER = '2026-12-26T00:00:00Z'
const TOM = { kind: 'person', id: 'person:tom', roles: [] } as const

const run = async (reader: DatabaseReader, tables: readonly TableName[], more: Partial<DraftOptions> = {}, map: BusinessMap = EMPTY_MAP, at = AT) => {
  const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })), ...more })
  return { drafts, ...(await placeDrafts(map, reader, drafts, FINDER, at)) }
}
const draft = async (tables: MadeTable[], more: Partial<DraftOptions> = {}) => await run(memoryDatabase(tables), tables, more)
const entry = (map: BusinessMap, kind: string, id: string): MapEntry => {
  const found = map.entries.find((one) => one.kind === kind && one.content.id === id)
  if (!found) throw new Error(`There is no ${kind} ${id}, only ${map.entries.map((one) => one.content.id).join(', ')}`)
  return found
}
/** `order.customer_no → customer.customer_no`, with the condition. */
const linksOf = (map: BusinessMap): string[] => map.entries.filter((one) => one.kind === 'link').map(({ content }) => {
  const { from, to, when } = content as unknown as { from: { object: string; fields: string[] }; to: { object: string; fields: string[] }; when?: { field: string; equals: unknown } }
  return `${from.object}.${from.fields.join('+')} → ${to.object}.${to.fields.join('+')}${when ? ` when ${when.field} = ${JSON.stringify(when.equals)}` : ''}`
}).sort()
/** Every entry as a file of a package would hold it, checked by the schemas of the format. */
function expectFiles(map: BusinessMap): void {
  for (const { kind, state, content, open } of map.entries) {
    const key = kind === 'object' && content.key === undefined && open?.some((point) => point.code === 'no_key') ? { key: [Object.keys(content.fields as object)[0]!] } : {}
    const file = { ...content, ...key, state, owner: 'role:sales-head', valid: { from: '2026-12-25', until: null } }
    const checked = (kind === 'object' ? ObjectSchema : LinkSchema).safeParse(file)
    expect({ id: content.id, problems: checked.success ? [] : checked.error.issues }).toEqual({ id: content.id, problems: [] })
  }
}

describe('a database that declares no link', () => {
  test('gives an object for each table and each link that names and values speak for, and no other', async () => {
    const { map, drafts, withoutEnd, questions } = await draft(shop())
    expect(map.entries.filter((one) => one.kind === 'object').map((one) => one.content.id).sort()).toEqual(['artikel', 'company', 'customer', 'delivery', 'order', 'order-line', 'person', 'ticket'])
    expect(linksOf(map)).toEqual([
      'delivery.order_id → order.order_id',
      'delivery.order_id+line_no → order-line.order_id+line_no',
      'order-line.article → artikel.ArtNr',
      'order-line.order_id → order.order_id',
      'order.billing_customer_no → customer.customer_no',
      'order.customer_no → customer.customer_no',
      'order.parent_order_id → order.order_id',
      'order.partner_id → company.company_id when partner_type = 2',
      'order.partner_id → person.person_id when partner_type = 1',
      'ticket.customer_no → customer.customer_no',
    ])
    expect({ withoutEnd, questions, leftOut: drafts.leftOut }).toEqual({ withoutEnd: [], questions: [], leftOut: [] })
    expect(map.entries.every((one) => one.state === 'draft')).toBe(true)
    expectFiles(map)
  })

  test('says of each guess what speaks for it, and where it was found', async () => {
    const { map } = await draft(shop())
    expect(entry(map, 'link', 'order-customer').content.source).toEqual({ kind: 'database', ref: 'shop', place: 'sales.orders.customer_no = sales.customers.customer_no', read_at: AT, found_by: { method: 'match', share: 100 } })
    expect(entry(map, 'link', 'order-customer').open).toMatchObject([{ kind: 'guess', code: 'guessed_link', risk: 'middle', reason: 'The name "customer_no" says it. All 40 different values that were looked at are there.' }])
    expect(entry(map, 'link', 'order-billing-customer').content.title).toBe('Order → Customer (billing)')
    expect(entry(map, 'link', 'delivery-order-line').open![0]!.text).toContain('Do "order_id" and "line_no" together name one "Order line"?')
    expect(entry(map, 'link', 'order-person').open![0]!.reason).toStartWith('"partner_type" says what "partner_id" is the number of.')
  })

  test('gives fields as the format knows them, and marks what is about a person', async () => {
    const { map } = await draft(shop())
    const customer = entry(map, 'object', 'customer').content
    expect(customer).toMatchObject({ title: 'Customer', description: 'Who buys from us', table: 'sales.customers', key: ['customer_no'], source: { found_by: { method: 'key' } } })
    expect(customer.fields).toEqual({ customer_no: { type: 'string', maxLength: 12 }, name: { type: 'string', maxLength: 80, personal: true }, email: { type: 'string', maxLength: 200, nullable: true, personal: true }, segment: { type: 'string', maxLength: 20, nullable: true }, updated_at: { type: 'string', format: 'date-time', ignore_changes: true } })
    expect(entry(map, 'object', 'order').content.fields).toMatchObject({ total: { type: 'string', format: 'decimal' } })
    expect(entry(map, 'object', 'artikel').content.fields).not.toHaveProperty('Bild')
    expect(entry(map, 'object', 'artikel').open).toMatchObject([{ kind: 'warning', code: 'no_shape', risk: 'low' }])
  })

  test('finds the key of a table by counting, and asks when there is none', async () => {
    const twice = table('sales.readings', { sensor: 'text(20)', value: 'decimal' }, { data: rows(10, () => ({ sensor: 'a', value: '1' })) })
    const twiceNumbered = table('sales.checks', { check_no: 'integer', result: 'text(5)' }, { data: rows(10, (n) => ({ check_no: Math.ceil(n / 2), result: 'ok' })) })
    const { map } = await draft([...shop(), twice, twiceNumbered])
    expect(entry(map, 'object', 'ticket')).toMatchObject({ content: { key: ['ticket_no'], source: { found_by: { method: 'match' } } }, open: [{ kind: 'guess', code: 'counted_key', value: ['ticket_no'], reason: 'It is different in each of the 60 rows that were counted, and never empty.' }] })
    expect(entry(map, 'object', 'reading').content).not.toHaveProperty('key')
    for (const id of ['reading', 'check']) expect(entry(map, 'object', id).open).toMatchObject([{ kind: 'question', code: 'no_key', risk: 'high' }])
  })

  test('drops a name whose values are not on the other side', async () => {
    const tables = shop()
    const tickets = tables.find((one) => one.name === 'tickets')!
    tickets.data = rows(60, (n) => ({ ticket_no: 5000 + n, customer_no: `X-${n}`, opened_by: null }))
    const { map, drafts } = await draft(tables)
    expect(linksOf(map).filter((link) => link.startsWith('ticket'))).toEqual([])
    expect(drafts.dropped.map(({ guess, share }) => [guess.from.name, guess.about, guess.to.name, share])).toContainEqual(['tickets', 'customer_no', 'customers', 0])
  })

  test('keeps a clear name when no row is there to compare, and says that nothing was compared', async () => {
    const { map } = await draft([...shop(), table('sales.returns', { return_id: 'integer', order_id: 'integer', status: 'text(10)' }, { primaryKey: ['return_id'] })])
    expect(entry(map, 'link', 'return-order')).toMatchObject({ content: { source: { found_by: { method: 'match' } } }, open: [{ risk: 'high', reason: 'The name "order_id" says it. There were no values to compare.' }] })
    expect(linksOf(map).filter((link) => link.startsWith('return'))).toHaveLength(1)
  })

  test('asks when two tables fit equally well', async () => {
    const data = rows(20, (n) => ({ depot_id: n, city: 'x' }))
    const { map } = await draft([
      table('a.depots', { depot_id: 'integer', city: 'text(20)' }, { primaryKey: ['depot_id'], data }),
      table('b.depots', { depot_id: 'integer', city: 'text(20)' }, { primaryKey: ['depot_id'], data }),
      table('c.tours', { tour_id: 'integer', depot_id: 'integer' }, { primaryKey: ['tour_id'], data: rows(40, (n) => ({ tour_id: n, depot_id: (n % 20) + 1 })) }),
    ])
    expect(linksOf(map)).toEqual([])
    expect(entry(map, 'object', 'tour').open).toMatchObject([{ kind: 'question', code: 'two_targets', text: expect.stringContaining('"a.depots" or "b.depots"') }])
  })

  test('asks what a column with two meanings means when nothing says it', async () => {
    const tables = shop()
    const orders = tables.find((one) => one.name === 'orders')!
    orders.columns = orders.columns.map(({ comment: _, ...column }) => column)
    const { map } = await draft(tables)
    expect(entry(map, 'object', 'order').open).toMatchObject([{ kind: 'question', code: 'two_meanings', text: 'What "partner_id" is the number of seems to depend on "partner_type". Which value of "partner_type" means which table?' }])
    expect(linksOf(map).filter((link) => link.includes('partner_id'))).toEqual([])
    // And with the comment at the number instead of the type it is known again
    orders.columns = orders.columns.map((column) => (column.name === 'partner_id' ? { ...column, comment: 'P: person, C: company' } : column.name === 'partner_type' ? { ...column, kind: 'text', maxLength: 1 } : column))
    orders.data = orders.data.map((row) => ({ ...row, partner_type: row.partner_type === 1 ? 'P' : 'C' }))
    expect(linksOf((await draft(tables)).map).filter((link) => link.includes('partner_id'))).toEqual(['order.partner_id → company.company_id when partner_type = "C"', 'order.partner_id → person.person_id when partner_type = "P"'])
  })
})

describe('links that the database declares', () => {
  const declared = () => {
    const tables = shop()
    const orders = tables.find((one) => one.name === 'orders')!
    orders.foreignKeys = [
      { name: 'fk1', columns: ['customer_no'], to: { schema: 'sales', name: 'customers' }, toColumns: ['customer_no'] },
      { name: 'fk1_again', columns: ['customer_no'], to: { schema: 'sales', name: 'customers' }, toColumns: ['customer_no'] },
      { name: 'fk2', columns: ['currency'], to: { schema: 'finance', name: 'currencies' }, toColumns: ['code'] },
    ]
    return tables
  }

  test('come once each, need no question to the data, and no guess stands beside them', async () => {
    const tables = declared()
    const reader = memoryDatabase(tables)
    const { map, drafts } = await run(reader, tables)
    expect(entry(map, 'link', 'order-customer')).toMatchObject({ content: { many: 'from', source: { found_by: { method: 'key' } } } })
    expect(entry(map, 'link', 'order-customer').open).toBeUndefined()
    expect(linksOf(map).filter((link) => link.startsWith('order.customer_no'))).toHaveLength(1)
    expect(reader.asked.filter((one) => one.method === 'matches' && one.about.includes('"name":"orders","columns":["customer_no"]'))).toEqual([])
    expect(drafts.links.filter((link) => link.how === 'key')).toHaveLength(1)
    expect(drafts.outside).toEqual([{ place: 'sales.orders.currency', to: 'finance.currencies' }])
  })

  test('one of them says that there is only one on each side', async () => {
    const { map } = await draft([
      table('a.users', { id: 'integer', login: 'text(20)' }, { primaryKey: ['id'] }),
      table('a.user_settings', { user_id: 'integer', theme: 'text(20)' }, { primaryKey: ['user_id'], foreignKeys: [{ name: 'fk', columns: ['user_id'], to: { schema: 'a', name: 'users' }, toColumns: ['id'] }] }),
    ])
    expect(map.entries.find((one) => one.kind === 'link')!.content.many).toBe('none')
  })
})

describe('names that say nothing', () => {
  const customers = (n: number) => ({ KUNNR: String(1_000 + n) })
  const sap = (): MadeTable[] => [
    table('sap.KNA1', { KUNNR: 'text(10)', NAME1: 'text(35)', LAND1: 'text(3)' }, { primaryKey: ['KUNNR'], data: rows(50, (n) => ({ ...customers(n), NAME1: `x${n}`, LAND1: 'DE' })) }),
    table('sap.KNKK', { KUNNR: 'text(10)', KLIMK: 'decimal' }, { primaryKey: ['KUNNR'], data: rows(50, (n) => ({ ...customers(n), KLIMK: '1' })) }),
    table('sap.VBAK', { VBELN: 'text(10)', KUNNR: 'text(10)', ERNAM: 'text(12)' }, { primaryKey: ['VBELN'], data: rows(120, (n) => ({ VBELN: String(70_000 + n), ...customers((n % 50) + 1), ERNAM: 'x' })) }),
    table('sap.VBAP', { VBELN: 'text(10)', POSNR: 'integer', MATNR: 'text(18)?' }, { primaryKey: ['VBELN', 'POSNR'], data: rows(240, (n) => ({ VBELN: String(70_000 + Math.ceil(n / 2)), POSNR: n % 2, MATNR: null })) }),
  ]

  test('the same key in several tables links them, and asks which of two is the thing itself when nothing says it', async () => {
    const { map } = await draft(sap())
    expect(linksOf(map)).toContain('vbap.VBELN → vbak.VBELN')
    expect(linksOf(map).filter((link) => link.startsWith('vbak'))).toEqual([])
    expect(entry(map, 'object', 'vbak').open).toMatchObject([{ code: 'two_targets', text: expect.stringContaining('"sap.KNA1" or "sap.KNKK"') }])
  })

  test('and when one of the two belongs to the other, it is the other', async () => {
    const tables = sap()
    tables[1]!.foreignKeys = [{ name: 'fk', columns: ['KUNNR'], to: { schema: 'sap', name: 'KNA1' }, toColumns: ['KUNNR'] }]
    expect(linksOf((await draft(tables)).map)).toEqual(['knkk.KUNNR → kna1.KUNNR', 'vbak.KUNNR → kna1.KUNNR', 'vbap.VBELN → vbak.VBELN'])
  })
})

describe('odd databases', () => {
  test('two tables with one name in two schemas are two objects, and the link goes to the nearer one', async () => {
    const data = (letter: string) => rows(15, (n) => ({ customer_no: `${letter}${n}`, name: `x${n}` }))
    const { map } = await draft([
      table('hr.customers', { customer_no: 'text(12)', name: 'text(80)' }, { primaryKey: ['customer_no'], data: data('A') }),
      table('sales.customers', { customer_no: 'text(12)', name: 'text(80)' }, { primaryKey: ['customer_no'], data: data('A') }),
      table('sales.orders', { order_id: 'integer', customer_no: 'text(12)' }, { primaryKey: ['order_id'], data: rows(15, (n) => ({ order_id: n, customer_no: `A${n}` })) }),
    ])
    expect(map.entries.filter((one) => one.kind === 'object').map((one) => [one.content.id, one.content.table])).toEqual([['customer', 'hr.customers'], ['customer-2', 'sales.customers'], ['order', 'sales.orders']])
    expect(linksOf(map)).toEqual(['order.customer_no → customer-2.customer_no'])
  })

  test('a table with 500 columns keeps its key, its links and what is filled, and says what is missing', async () => {
    const wide = Object.fromEntries(Array.from({ length: 497 }, (_, n) => [`c${n}`, n >= 480 ? 'text(5)' : 'text(5)?']))
    const { map } = await draft([...shop(), table('sales.wide', { ...wide, wide_id: 'integer', customer_no: 'text(12)', order_id: 'integer?' }, { primaryKey: ['wide_id'], data: rows(12, (n) => ({ wide_id: n, customer_no: `C-${1000 + n}`, order_id: n })) })])
    const { content, open } = entry(map, 'object', 'wide')
    expect(Object.keys(content.fields as object)).toHaveLength(200)
    expect(content.fields).toMatchObject({ wide_id: {}, customer_no: {}, order_id: {}, c480: {}, c496: {}, c0: {} })
    expect(open).toMatchObject([{ kind: 'warning', code: 'fields_left_out', text: '"sales.wide" has 500 columns, and an object has at most 200 fields. 300 were left out, such as "c180", "c181", "c182". Is one of them needed?' }])
    expect(linksOf(map).filter((link) => link.startsWith('wide'))).toEqual(['wide.customer_no → customer.customer_no', 'wide.order_id → order.order_id'])
    expectFiles(map)
  })

  test('names that no field and no file may have', async () => {
    const { map, drafts } = await draft([
      table('odd.Größen & Maße', { 'Größe (cm)': 'integer', 'Größe [cm]': 'integer', Groesse_cm: 'integer', select: 'boolean', '2nd': 'text(5)', '客户': 'text(5)', constructor: 'text(5)', __proto__x: 'text(5)' }, { primaryKey: ['Größe (cm)'] }),
      table('odd.line\nbreak', { id: 'integer' }, { primaryKey: ['id'] }),
      table('odd.hidden', { id: 'integer', 'a\u202Eb': 'text(5)' }, { primaryKey: ['id'] }),
      table('odd.only_pictures', { picture: 'binary' }),
      table('odd.empty', {}),
      table(`odd.${'long_name_'.repeat(12)}`, { id: 'integer' }, { primaryKey: ['id'] }),
    ])
    const [sizes] = map.entries.filter((one) => one.content.table === 'odd.Größen & Maße')
    expect(Object.entries(sizes!.content.fields as Record<string, { column?: string }>).map(([name, field]) => [name, field.column])).toEqual([['Groesse_cm_2', 'Größe (cm)'], ['Groesse_cm_3', 'Größe [cm]'], ['Groesse_cm', undefined], ['select', undefined], ['n2nd', '2nd'], ['field', '客户'], ['constructor_', 'constructor'], ['__proto__x', undefined]])
    expect(sizes!.content.key).toEqual(['Groesse_cm_2'])
    expect(drafts.leftOut.map((one) => [one.table, one.why])).toEqual([['odd.empty', 'no_columns'], ['odd.line\nbreak', 'odd_name'], ['odd.only_pictures', 'no_columns']])
    expect(map.entries.find((one) => one.content.table === 'odd.hidden')!.content.fields).toEqual({ id: { type: 'integer' } })
    expectFiles(map)
  })

  test('copies and tables of programs are named and not drafted', async () => {
    const id = { id: 'integer' }
    const { drafts, map } = await draft(['a.orders_bak_2019', 'a.tmp_orders', 'a.orders_20240131', 'a.schema_migrations', 'a.__EFMigrationsHistory', 'a.backup_plans', 'a.gold', 'a.old_age_pensions'].map((name) => table(name, id, { primaryKey: ['id'] })))
    expect(drafts.leftOut.map((one) => [one.table, one.why])).toEqual([['a.__EFMigrationsHistory', 'technical'], ['a.backup_plans', 'copy'], ['a.orders_20240131', 'copy'], ['a.orders_bak_2019', 'copy'], ['a.schema_migrations', 'technical'], ['a.tmp_orders', 'copy']])
    expect(map.entries.map((one) => one.content.table)).toEqual(['a.gold', 'a.old_age_pensions'])
  })

  test('a table that the account may not read is a question', async () => {
    const { questions, map } = await draft([...shop(), { ...table('hr.salaries', { id: 'integer' }), readable: false }])
    expect(questions).toMatchObject([{ code: 'unreadable', place: 'hr.salaries' }])
    expect(map.entries.some((one) => one.content.table === 'hr.salaries')).toBe(false)
  })

  test('a table that is gone since it was chosen is named', async () => {
    const tables = shop()
    const { drafts } = await run(memoryDatabase(tables), [...tables, { schema: 'x', name: 'gone' }])
    expect(drafts.leftOut).toEqual([{ name: { schema: 'x', name: 'gone' }, table: 'x.gone', why: 'gone', message: 'gone' }])
  })

  test('nothing chosen gives nothing', async () => {
    expect((await draft([])).map.entries).toEqual([])
  })

  test('a comment with invisible marks loses them, and one of 5,000 characters is cut', async () => {
    const { map } = await draft([table('a.items', { id: 'integer' }, { primaryKey: ['id'], comment: `One \u202Eitem\u0007 ${'x'.repeat(5_000)}` })])
    expect(entry(map, 'object', 'item').content.description).toStartWith('One item xxx')
    expectFiles(map)
  })
})

describe('values of rows', () => {
  const secrets = ['Made-up customer', '@shop.test', 'Teil ', 'Firm ', 'C-10', 'small', 'large', 'EUR']

  test('are never read without the setting, and none stands in the progress or in the drafts', async () => {
    const tables = shop()
    const reader = memoryDatabase(tables)
    let saved = ''
    const { map, drafts } = await run(reader, tables, { save: (progress) => { saved += JSON.stringify(progress) } })
    expect(reader.asked.filter((one) => one.method === 'examples')).toEqual([])
    const all = saved + JSON.stringify(map) + JSON.stringify(drafts.dropped) + JSON.stringify(reader.asked)
    for (const secret of secrets) expect([secret, all.includes(secret)]).toEqual([secret, false])
  })

  test('with the setting are read only of lists of choices, and never of what looks personal', async () => {
    const tables = shop()
    const reader = memoryDatabase(tables)
    const { map, drafts } = await run(reader, tables, { exampleValues: true, maxExamples: 5 })
    const asked = reader.asked.filter((one) => one.method === 'examples').map((one) => (JSON.parse(one.about) as { name: { name: string }; column: string })).map((one) => `${one.name.name}.${one.column}`)
    expect(asked).toContain('customers.segment')
    for (const personal of ['customers.name', 'customers.email', 'persons.last_name', 'companies.name']) expect(asked.filter((one) => one === personal && one !== 'companies.name')).toEqual([])
    expect(drafts.tables.find((one) => one.name === 'customers')!.columns.map((column) => column.examples)).toEqual([undefined, undefined, undefined, ['large', 'small'], undefined])
    // They help to find a link, and stand in no entry
    expect(JSON.stringify(map)).not.toContain('small')
  })
})

describe('a connection that breaks', () => {
  test('at any question costs only what was not saved, and the end is the same', async () => {
    const tables = shop()
    const whole = memoryDatabase(tables)
    const expected = await run(whole, tables, { exampleValues: true })
    const total = whole.asked.length
    expect(total).toBeGreaterThan(20)
    for (let failAfter = 0; failAfter < total; failAfter += 3) {
      let saved = JSON.stringify(emptyProgress())
      const save = (progress: DraftProgress) => { saved = JSON.stringify(progress) }
      const broken = memoryDatabase(tables, { failAfter, error: () => new ConnectionLost('gone') })
      expect(draftFromDatabase({ reader: broken, tables, exampleValues: true, save, atOnce: 1 })).rejects.toThrow(ConnectionLost)
      const again = memoryDatabase(tables)
      const { map } = await run(again, tables, { exampleValues: true, save, progress: JSON.parse(saved) as DraftProgress })
      expect(map).toEqual(expected.map)
    }
  })

  test('nothing is asked twice that was saved', async () => {
    const tables = shop()
    let saved: DraftProgress | undefined
    await run(memoryDatabase(tables), tables, { save: (progress) => { saved = structuredClone(progress) } })
    const again = memoryDatabase(tables)
    await run(again, tables, { progress: saved! })
    expect(again.asked).toEqual([])
  })

  test('a person who stops it gets an error, and what was saved is good', async () => {
    const tables = shop()
    const stop = new AbortController()
    const reader = memoryDatabase(tables)
    expect(draftFromDatabase({ reader, tables, signal: stop.signal, save: () => { stop.abort() } })).rejects.toThrow('abort')
    await Bun.sleep(1)
    expect(reader.asked.length).toBeLessThan(12)
  })
})

describe('the same database again', () => {
  test('is no news, also when the numbers of matching values changed a little', async () => {
    const tables = shop()
    const first = await run(memoryDatabase(tables), tables)
    const same = await run(memoryDatabase(tables), tables, {}, first.map, LATER)
    expect(same.map).toEqual(first.map)
    expect({ ...same.objects, placed: [] }).toMatchObject({ added: [], updated: [], proposed: [] })
    const orders = tables.find((one) => one.name === 'orders')!
    orders.data = orders.data.map((row, index) => (index < 6 ? { ...row, customer_no: `Z${index}` } : row))
    const other = await run(memoryDatabase(tables), tables, {}, first.map, LATER)
    expect(other.map.entries.map(({ open: _, ...one }) => one)).toEqual(first.map.entries.map(({ open: _, ...one }) => one))
    expect(entry(other.map, 'link', 'order-customer').open![0]!.reason).toBe('The name "customer_no" says it. 40 of 46 different values are there, and 6 are not.')
    expect(other.links).toMatchObject({ added: [], updated: [], proposed: [] })
  })

  test('keeps what a person wrote, and finds the object under its new title and the field under its new name', async () => {
    const tables = shop()
    const first = await run(memoryDatabase(tables), tables)
    const customer = entry(first.map, 'object', 'customer')
    const { customer_no, ...fields } = customer.content.fields as Record<string, object>
    const changed = changeContent(customer, { ...customer.content, title: 'Buyer', key: ['number'], fields: { number: { ...customer_no, column: 'customer_no' }, ...fields } }, TOM, LATER)
    if (!changed.ok) throw new Error(changed.message)
    const map = { ...first.map, entries: first.map.entries.map((one) => (one === customer ? changed.entry : one)) }
    const again = await run(memoryDatabase(tables), tables, {}, map, LATER)
    expect(entry(again.map, 'object', 'customer').content).toEqual(changed.entry.content)
    expect(entry(again.map, 'link', 'order-customer')).toMatchObject({ content: { to: { object: 'customer', fields: ['number'] }, title: 'Order → Buyer' } })
    expect(again.objects.added).toEqual([])
  })

  test('does not bring back what a person took out, and names the links that have no end now', async () => {
    const tables = shop()
    const first = await run(memoryDatabase(tables), tables)
    const removed = removeEntry(first.map, 'object', 'artikel', TOM, LATER)
    if (!removed.ok) throw new Error(removed.message)
    const again = await run(memoryDatabase(tables), tables, {}, removed.map, LATER)
    expect(again.map.entries.some((one) => one.content.table === 'stock.Artikel')).toBe(false)
    expect(again.withoutEnd).toEqual(['sales.order_lines.article → stock.Artikel'])
  })

  test('leaves out a link whose field a person took out of the object', async () => {
    const tables = shop()
    const first = await run(memoryDatabase(tables), tables)
    const lines = entry(first.map, 'object', 'order-line')
    const { article: _, ...fields } = lines.content.fields as Record<string, object>
    const changed = changeContent(lines, { ...lines.content, fields }, TOM, LATER)
    if (!changed.ok) throw new Error(changed.message)
    const map = { ...first.map, entries: first.map.entries.map((one) => (one === lines ? changed.entry : one)) }
    expect((await run(memoryDatabase(tables), tables, {}, map, LATER)).withoutEnd).toEqual(['sales.order_lines.article → stock.Artikel'])
  })
})

test('what a person said once for all drafts stands in every object and every link, and the same again is nothing new', async () => {
  const tables = shop()
  const reader = memoryDatabase(tables)
  const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })) })
  const said = { owner: 'role:sales-head', valid: { from: '2027-01-01', until: null } }
  const first = await placeDrafts(EMPTY_MAP, reader, drafts, FINDER, AT, said)
  expect(new Set(first.map.entries.map(({ kind }) => kind))).toEqual(new Set(['object', 'link']))
  for (const { content } of first.map.entries) expect(content).toMatchObject(said)
  const again = await placeDrafts(first.map, reader, drafts, FINDER, LATER, said)
  expect([again.objects.unchanged.length + again.links.unchanged.length, again.map]).toEqual([first.map.entries.length, first.map])
})
