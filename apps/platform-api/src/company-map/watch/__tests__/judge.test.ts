/** What the changes of a source mean for the entries that rest on it, by the clock and without a database (CMP-8). */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import type { SourceTable } from '@nexgile/agent-ontology/evidence'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { readyToRead } from '../../../data-connections/statement/reads.ts'
import { ASK_FOR_MS, judge, type Judged, knownTables, placeKey, type SourceLook, type WatchedText } from '../judge.ts'
import { printsNow } from '../look.ts'
import type { KnownTable, Watched } from '../store.ts'

const DAY = 86_400_000
const START = Date.parse('2026-12-29T02:00:00Z')
/** From the moment in which a source was read to the look at it. */
const LATER = 20_000
type Columns = Record<string, string>
const INVOICES: Columns = { id: 'bigint', customer: 'varchar(20)', amount: 'numeric(12,2)', booked: 'date', paid: 'timestamp without time zone' }
const table = (name: string, columns: Columns, more: Partial<SourceTable> = {}): SourceTable => ({ schema: 'public', name, kind: 'table', columns: Object.entries(columns).map(([column, type]) => ({ name: column, type })), ...more })
const renamed = (columns: Columns, names: Record<string, string>): Columns => Object.fromEntries(Object.entries(columns).map(([name, type]) => [names[name] ?? name, type]))
const without = (columns: Columns, ...names: string[]): Columns => Object.fromEntries(Object.entries(columns).filter(([name]) => !names.includes(name)))

const INVOICE = {
  id: 'invoice', title: 'Invoice', table: 'public.invoices', key: ['number'], source: { kind: 'database', ref: 'erp' },
  fields: { number: { type: 'integer', column: 'id' }, customer: { type: 'string' }, amount: { type: 'string', format: 'decimal', currency: 'EUR' }, day: { type: 'string', format: 'date', column: 'booked' }, paid: { type: 'string', format: 'date-time' } },
} as unknown as EntryContent
const TURNOVER = { id: 'turnover', title: 'Turnover', description: 'All invoices.', object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'day' } as unknown as EntryContent
const text = (kind: CompanyMapKind, content: EntryContent, more: Partial<WatchedText> = {}): WatchedText => ({ key: { kind, id: content.id }, title: content.title ?? content.id, content, digest: `sha256:${content.id}`, state: 'approved', approvedAt: new Date(START - DAY), ...more })

beforeAll(readyToRead)

/** The looks at one source, one after the other, as they are kept between two of them. */
function world(texts: WatchedText[] = [text('object', INVOICE), text('number', TURNOVER)]) {
  let known: KnownTable[] | null = null
  let watched: Watched[] = []
  const prints = new Map<string, SourceTable>()
  const look = (tables: SourceTable[], at: number, { isCut, counts = new Map() }: { isCut?: boolean; counts?: SourceLook['counts'] } = {}): Judged[] => {
    const now = { engine: 'postgresql' as const, tables, ...(isCut && { isCut }) }
    const readAt = new Date(START + at)
    known = knownTables(known, now, readAt)
    const since = new Map(known.map(([schema, name, when]) => [placeKey({ schema, name }), when]))
    const seen: SourceLook = { counts, now, readAt, lookedAt: new Date(START + at + LATER), prints, since: (one: { schema: string; name: string }) => since.get(placeKey(one)) }
    const { judged } = judge(texts, watched, ['erp'], seen)
    watched = judged.map((one) => ({ ...one, tables: one.finding ? one.tables : printsNow({ needs: one.needs, look: seen }, prints) }))
    texts = texts.map((one) => (judged.some(({ key, stops }) => stops && key.kind === one.key.kind && key.id === one.key.id) ? { ...one, state: 'outdated' } : one))
    return judged
  }
  return {
    look,
    said: (...args: Parameters<typeof look>) => look(...args).map(({ key, finding, stops }) => `${key.kind} ${finding?.state ?? 'right'}${stops ? ' stops' : ''}`),
    set: (change: (one: WatchedText) => WatchedText) => { texts = texts.map(change) },
    answer: (change: (one: Watched) => Watched) => { watched = watched.map(change) },
  }
}
const right = ['number right', 'object right']
const asSaid = (said: string[]) => said.toSorted()

describe('what an entry needs is there', () => {
  test('a first look finds everything right, and harmless changes after it too', () => {
    const w = world()
    for (const [at, columns] of [INVOICES, { ...INVOICES, note: 'text' }, Object.fromEntries(Object.entries(INVOICES).reverse()), { ...INVOICES, amount: 'numeric(20,4)', customer: 'varchar(200)' }].entries()) expect(asSaid(w.said([table('invoices', columns)], at * DAY))).toEqual(right)
  })
  test('a column that no entry names may go', () => {
    const w = world([text('object', { ...INVOICE, fields: { number: { type: 'integer', column: 'id' } } } as unknown as EntryContent)])
    w.look([table('invoices', INVOICES)], 0)
    expect(w.said([table('invoices', { id: 'bigint' })], DAY)).toEqual(['object right'])
  })
})

describe('something is gone', () => {
  test('a column: what needs it stops at once, with the new name that fits, and only that', () => {
    const w = world([text('object', INVOICE), text('number', TURNOVER), text('number', { ...TURNOVER, id: 'count', formula: 'count()' } as EntryContent)])
    w.look([table('invoices', INVOICES)], 0)
    const found = w.look([table('invoices', renamed(INVOICES, { amount: 'total' }))], DAY)
    const by = new Map(found.map((one) => [one.key.id, one]))
    expect([by.get('invoice')!.stops, by.get('turnover')!.stops, by.get('count')!.stops]).toEqual([true, true, false])
    expect(by.get('turnover')!.finding!.changes).toMatchObject([{ code: 'gone', column: 'amount', isLikely: true, fits: [{ column: 'total' }] }])
    expect(by.get('turnover')!.isNews).toBe(true)
    // the same list once more: nothing new, and nobody hears of it again
    const again = w.look([table('invoices', renamed(INVOICES, { amount: 'total' }))], 2 * DAY)
    expect(again.map(({ stops, finding }) => [stops, finding?.state ?? null])).toEqual(found.map(({ finding }) => [false, finding?.state ?? null]))
  })
  test('a whole table: a list that was read half an hour later decides, and until then it stays in use', () => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    expect(asSaid(w.said([table('orders', { id: 'bigint' })], DAY))).toEqual(['number waiting', 'object waiting'])
    expect(asSaid(w.said([table('orders', { id: 'bigint' })], DAY + 20 * 60_000))).toEqual(['number waiting', 'object waiting'])
    expect(asSaid(w.said([table('orders', { id: 'bigint' })], DAY + 31 * 60_000))).toEqual(['number stopped stops', 'object stopped stops'])
  })
  test('a whole table that is there again at the second look was never gone', () => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    w.look([], DAY)
    expect(asSaid(w.said([table('invoices', INVOICES)], DAY + 31 * 60_000))).toEqual(right)
  })
  test('a table that a cut list does not hold is not gone', () => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    expect(asSaid(w.said([table('orders', { id: 'bigint' })], DAY, { isCut: true }))).toEqual(right)
  })
  test('a table that was there before is not the new name of one that is gone', () => {
    const w = world()
    w.look([table('invoices', INVOICES), table('invoices_2025', INVOICES)], 0)
    expect(w.look([table('invoices_2025', INVOICES)], DAY)[0]!.finding!.changes[0]!.fits).toEqual([])
    const other = world()
    other.look([table('invoices', INVOICES)], 0)
    expect(other.look([table('bills', INVOICES)], DAY)[0]!.finding!.changes[0]).toMatchObject({ isLikely: true, fits: [{ table: { schema: 'public', name: 'bills' }, column: null }] })
  })
})

describe('something is another sort', () => {
  test.each([
    ['a number is a text', { amount: 'varchar(20)' }, ['number stopped stops', 'object stopped stops']],
    ['a day is a text', { booked: 'text' }, ['number stopped stops', 'object stopped stops']],
    ['a moment has a time zone now', { paid: 'timestamp with time zone' }, ['number right', 'object stopped stops']],
    ['a type of the company itself is asked about', { customer: 'customer_no' }, ['number right', 'object asked']],
  ])('%s', (_, other, said) => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    expect(asSaid(w.said([table('invoices', { ...INVOICES, ...other })], DAY))).toEqual(said)
  })
  test('what nobody answers for stops when the time is over, and not before', () => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    const now = [table('invoices', { ...INVOICES, customer: 'customer_no' })]
    w.look(now, DAY)
    expect(asSaid(w.said(now, DAY + ASK_FOR_MS - 60_000))).toEqual(['number right', 'object asked'])
    expect(asSaid(w.said(now, DAY + ASK_FOR_MS + 60_000))).toEqual(['number right', 'object stopped stops'])
  })
})

describe('after a change', () => {
  const changed = [table('invoices', renamed(INVOICES, { amount: 'total' }))]
  test('the source is as it was: a program does not put it back in use, and says once that a person can', () => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    w.look(changed, DAY)
    const back = w.look([table('invoices', INVOICES)], 2 * DAY)
    expect(back.map(({ finding, text: { state }, isNews }) => [finding!.state, state, isNews])).toEqual([['back', 'outdated', true], ['back', 'outdated', true]])
    // gone again before anybody pressed
    expect(asSaid(w.said(changed, 3 * DAY))).toEqual(['number stopped', 'object stopped'])
  })
  test('somebody approved it after the change was seen: it is right as it is', () => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    const other = [table('invoices', { ...INVOICES, paid: 'timestamp with time zone' })]
    expect(asSaid(w.said(other, DAY))).toEqual(['number right', 'object stopped stops'])
    w.set((one) => ({ ...one, state: 'approved', approvedAt: new Date(START + DAY + 60_000) }))
    expect(asSaid(w.said(other, 2 * DAY))).toEqual(right)
    // and the next change counts from there
    expect(asSaid(w.said([table('invoices', INVOICES)], 3 * DAY))).toEqual(['number right', 'object stopped stops'])
  })
  test('somebody approved it after the source had changed, and before anybody knew: it stops all the same', () => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    w.set((one) => ({ ...one, approvedAt: new Date(START + DAY + LATER / 2) }))
    const other = [table('invoices', { ...INVOICES, paid: 'timestamp with time zone' })]
    expect(asSaid(w.said(other, DAY))).toEqual(['number right', 'object stopped stops'])
    expect(asSaid(w.said(other, 2 * DAY))).toEqual(['number right', 'object stopped'])
  })
  test('somebody approved it although the column is gone: it stops again, with the same new name', () => {
    const w = world()
    w.look([table('invoices', INVOICES)], 0)
    w.look(changed, DAY)
    w.set((one) => ({ ...one, state: 'approved', approvedAt: new Date(START + DAY + 60_000) }))
    const found = w.look(changed, 2 * DAY)
    expect(found.map(({ stops, finding }) => [stops, finding!.changes[0]!.isLikely])).toEqual([[true, true], [true, true]])
  })
  test('an entry that a person stopped is left alone', () => {
    const w = world([text('object', INVOICE, { state: 'outdated' })])
    expect(w.look([table('invoices', {})], 0)).toEqual([])
  })
  test('the new name is confirmed: with it the entry is right, and another change still waits', () => {
    const w = world([text('object', INVOICE)])
    w.look([table('invoices', INVOICES)], 0)
    const two = [table('invoices', { ...without(renamed(INVOICES, { amount: 'total' }), 'customer') })]
    expect(w.look(two, DAY)[0]!.finding!.changes.map(({ column }) => column)).toEqual(['customer', 'amount'])
    w.answer((one) => ({ ...one, same: [{ from: { table: { schema: 'public', name: 'invoices' }, column: 'amount' }, to: { table: { schema: 'public', name: 'invoices' }, column: 'total' } } as never] }))
    const [left] = w.look(two, 2 * DAY)
    expect(left!.finding!.changes.map(({ column }) => column)).toEqual(['customer'])
    expect((left!.content as unknown as { fields: Record<string, { column?: string }> }).fields.amount).toMatchObject({ column: 'total' })
  })
})

describe('a query that a person wrote by hand', () => {
  const byHand = (query: string, fields: Record<string, object> = { total: { type: 'string', format: 'decimal' } }) => text('read', {
    id: 'open', title: 'Open invoices', object: 'invoice', connection: 'erp', call: { query, limit: 100 }, input: { type: 'object', properties: { country: { type: 'string' } } }, output: { type: 'array', items: { type: 'object', properties: fields } }, source: { kind: 'person', ref: 'anna' },
  } as unknown as EntryContent)
  const QUERY = 'select sum(i.amount) as total from public.invoices i join customers on customers.id = i.customer where country = :country and i.booked < current_date'
  const BUYERS: Columns = { id: 'varchar(20)', country: 'varchar(3)', city: 'text' }
  const both = (invoices: Columns = INVOICES, buyers: Columns = BUYERS) => [table('invoices', invoices), table('customers', buyers)]
  const gone = (found: Judged[]) => found.flatMap(({ finding }) => finding?.changes.map(({ table: { name }, column, code, fits, isLikely }) => [`${name}.${column}`, code, ...(isLikely ? [fits[0]!.column] : [])]) ?? [])

  test('each column that it reads is missed when it goes, with its new name, and no other one', () => {
    for (const [tables, what] of [
      [both(renamed(INVOICES, { amount: 'sum_net' })), ['invoices.amount', 'gone', 'sum_net']],
      [both(without(INVOICES, 'booked')), ['invoices.booked', 'gone']],
      // it stands there without its table
      [both(INVOICES, renamed(BUYERS, { country: 'land' })), ['customers.country', 'gone', 'land']],
      [both({ ...INVOICES, country: 'varchar(3)' }, without(BUYERS, 'country')), ['customers.country', 'gone']],
      [both({ ...INVOICES, amount: 'text' }), ['invoices.amount', 'other_sort']],
    ] as const) {
      const w = world([byHand(QUERY)])
      expect(w.said(both(), 0)).toEqual(['read right'])
      const found = w.look(tables, DAY)
      expect(gone(found), String(what)).toEqual([[...what]])
      expect(found[0]!.stops).toBe(true)
    }
    const w = world([byHand(QUERY)])
    w.look(both(), 0)
    expect(w.said(both(without(INVOICES, 'paid'), without({ ...BUYERS, street: 'text' }, 'city')), DAY)).toEqual(['read right'])
  })
  test('a table that it reads is gone: the same as for an object', () => {
    const w = world([byHand(QUERY)])
    w.look(both(), 0)
    const left = [table('invoices', INVOICES)]
    expect(w.said(left, DAY)).toEqual(['read waiting'])
    expect(w.said(left, DAY + 31 * 60_000)).toEqual(['read stopped stops'])
  })
  test('of everything in a table it needs what the read makes of a row', () => {
    const w = world([byHand('select * from invoices', { id: { type: 'integer' }, customer: { type: 'string' } })])
    w.look(both(), 0)
    expect(w.said(both(without(INVOICES, 'amount')), DAY)).toEqual(['read right'])
    expect(gone(w.look(both(without(INVOICES, 'customer')), 2 * DAY))).toEqual([['invoices.customer', 'gone']])
  })
  test('what the source never had says nothing: a word of the language, a table of another database, a statement that nobody can read', () => {
    for (const query of ['select localtime, amount from invoices', 'select x.total from warehouse.public.totals x join invoices on true', 'select relname from pg_catalog.pg_class', 'select amount from invoices where where amount']) {
      const w = world([byHand(query)])
      for (const at of [0, DAY, 2 * DAY]) expect(w.said(both(), at), query).toEqual(['read right'])
    }
  })
  test('nobody but a person changes it: a new name that is confirmed leaves it as it is, and with the name in the query it is right', () => {
    const w = world([byHand(QUERY)])
    w.look(both(), 0)
    const now = both(renamed(INVOICES, { amount: 'sum_net' }))
    w.look(now, DAY)
    w.answer((one) => ({ ...one, same: [{ from: { table: { schema: 'public', name: 'invoices' }, column: 'amount' }, to: { table: { schema: 'public', name: 'invoices' }, column: 'sum_net' } } as never] }))
    const [still] = w.look(now, 2 * DAY)
    expect([still!.finding!.state, (still!.content as unknown as { call: { query: string } }).call.query]).toEqual(['stopped', QUERY])
    w.set((one) => ({ ...byHand(QUERY.replace('i.amount', 'i.sum_net')), state: 'approved', digest: 'sha256:new', approvedAt: new Date(START + 2 * DAY + 60_000), key: one.key }))
    expect(w.said(now, 3 * DAY)).toEqual(['read right'])
  })
})

describe('a number over a thing, which names no table itself (ACR-7)', () => {
  const object = (id: string, source: string, table: string, key: string, fields: Record<string, object>): EntryContent =>
    ({ id, title: id, table, key: [key], source: { kind: 'database', ref: source }, questions: { connection: source, rows: [{ who: 'role:sales', all: true }] }, fields: { [key]: { type: 'string', agents_may: ['show', 'join'] }, ...fields } }) as unknown as EntryContent
  const ORDERS: Columns = { id: 'varchar(20)', buyer: 'varchar(20)', total: 'numeric(12,2)' }
  const order = object('order', 'erp', 'public.orders', 'id', { buyer: { type: 'string', agents_may: ['show', 'join'] }, total: { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] } })
  const thing = { id: 'order', title: 'Order', in: { erp: { object: 'order', key: 'id' } } } as unknown as EntryContent
  const claim = object('claim', 'support', 'public.claims', 'no', { about: { type: 'string', agents_may: ['show', 'join'] } })
  const claims = { id: 'claim', title: 'Claim', in: { support: { object: 'claim', key: 'no' } } } as unknown as EntryContent
  const number = (id: string, over: string, formula: string) => ({ id, title: id, thing: over, formula }) as unknown as EntryContent
  const around = [{ kind: 'object' as const, content: claim }, { kind: 'thing' as const, content: claims }, { kind: 'number' as const, content: number('claims', 'claim', 'count_different(about)') }]
  /** What a look at the ERP says of its entries, when the numbers over the claims lie in the support desk. */
  const said = (columns: Columns, texts: WatchedText[], more: typeof around) => {
    const look = (now: Columns, watched: Watched[], prints: Map<string, SourceTable>, at: number) => {
      const seen: SourceLook = { counts: new Map(), now: { engine: 'postgresql', tables: [table('orders', now)] }, readAt: new Date(START + at), lookedAt: new Date(START + at + LATER), prints, since: () => 0 }
      return { seen, ...judge(texts, watched, ['erp'], seen, more) }
    }
    const prints = new Map<string, SourceTable>()
    const first = look(ORDERS, [], prints, 0)
    const watched = first.judged.map((one) => ({ ...one, tables: printsNow({ needs: one.needs, look: first.seen }, prints) }))
    return look(columns, watched, prints, DAY).judged.map(({ key, finding, stops }) => `${key.kind} ${key.id} ${finding?.state ?? 'right'}${stops ? ' stops' : ''}`).toSorted()
  }
  const texts = [text('object', order), text('thing', thing), text('number', number('turnover', 'order', 'sum(total)')), text('number', number('claims-per-order', 'order', 'claims / count()'))]

  test('it stops when a column of a table goes that it adds up in, and the others go on', () => {
    expect(said(ORDERS, texts, around)).toEqual(['number claims-per-order right', 'number turnover right', 'object order right'])
    expect(said(without(ORDERS, 'total'), texts, around)).toEqual(['number claims-per-order right', 'number turnover stopped stops', 'object order stopped stops'])
  })
  test('nothing is said of what lies in the other source, and without its entries the look goes on with the rest', () => {
    expect(said(without(ORDERS, 'total'), texts, [])).toEqual(['number turnover stopped stops', 'object order stopped stops'])
    expect(said(without(ORDERS, 'total'), texts.filter(({ key }) => key.kind !== 'thing'), around)).toEqual(['object order stopped stops'])
  })
})
