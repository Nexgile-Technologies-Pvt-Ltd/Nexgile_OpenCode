/** The records of a service that has no table: what its reads answered. */
import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { BusinessMap, EntryContent, MapEntry } from '../../entry/index.ts'
import { checkMap, recordsIn, withResults, type AnsweredRecords } from '../index.ts'
import type { Values } from '../past.ts'

const TODAY = '2026-12-25'
const source = { kind: 'service', ref: 'ledgerly', place: 'GET /invoices' } as const
const entry = (kind: MapEntry['kind'], content: object): MapEntry => ({ kind, content: { source, ...content } as EntryContent, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
const invoice = (more: object = {}) => entry('object', { id: 'invoice', title: 'Invoice', key: ['id'], fields: { id: { type: 'string' }, customer: { type: 'string' }, note: { type: 'string' }, paid: { type: 'boolean' }, changedAt: { type: 'string', format: 'date-time' } }, ...more })
const answers = (records: Values[], fields = ['id', 'customer', 'note'], read = 'get-invoice'): AnsweredRecords => ({ read, fields, records })
const look = async (all: AnsweredRecords[], object = invoice(), ...others: MapEntry[]) => {
  const map: BusinessMap = { entries: [object, ...others], removed: [] }
  const looks = await checkMap({ map, databases: new Map(), records: new Map([['invoice', all]]), today: TODAY })
  return { looks, map, object: looks.get('object/invoice'), says: looks.get('object/invoice')?.results.map(({ name, outcome, note }) => `${name}: ${outcome}${note === undefined ? '' : `. ${note}`}`) }
}
const some = (n: number, more: (index: number) => Values = () => ({})) => Array.from({ length: n }, (_, index) => ({ id: `i${index}`, customer: `c${index}`, note: 'x', ...more(index) }))

describe('where the records of an object are in an answer', () => {
  const object = (properties: Record<string, DataSchema>): DataSchema => ({ type: 'object', properties })
  const text: DataSchema = { type: 'string' }
  const record = object({ id: text, total: text })
  const list = { type: 'array', items: record } as DataSchema
  test('the answer itself, a list, or the one list in it', () => {
    const one = recordsIn(record, ['id'])!
    expect([one.fields, one.of({ id: 'a' }), one.of(null)]).toEqual([['id', 'total'], [{ id: 'a' }], []])
    expect(recordsIn(list, ['id'])!.of([{ id: 'a' }, null, 'b', { id: 'c' }])).toEqual([{ id: 'a' }, { id: 'c' }])
    const page = recordsIn(object({ items: list, next: text, names: { type: 'array', items: text } }), ['id'])!
    expect([page.fields, page.of({ items: [{ id: 'a' }] }), page.of({}), page.of(null)]).toEqual([['id', 'total'], [{ id: 'a' }], [], []])
  })
  test('nowhere: no key, a part of the key alone, two lists that could be meant, or a single value', () => {
    expect(recordsIn(record, [])).toBeNull()
    expect(recordsIn(record, ['id', 'line'])).toBeNull()
    expect(recordsIn(object({ open: list, paid: list }), ['id'])).toBeNull()
    expect(recordsIn({ type: 'array', items: text }, ['id'])).toBeNull()
    expect(recordsIn(text, ['id'])).toBeNull()
  })
})

describe('an object is held against its records', () => {
  test('and is tested when nothing speaks against it. What no read gives is not looked at', async () => {
    const { looks, map, says, object } = await look([answers(some(3))])
    expect(says).toEqual(['records: passed', 'key: passed. Only 3 rows were looked at.', 'fields: passed. Only 3 rows were looked at.'])
    expect(object!.object).toMatchObject({ rows: 3, all: false, empty: { id: 0, customer: 0, note: 0 } })
    expect((await withResults(map, looks, { kind: 'program', name: 'checks' }, '2026-12-25T00:00:00Z')).entries[0]!.state).toBe('tested')
  })
  test('one record twice in an answer is a mistake of the key, and in two answers it is the same record', async () => {
    expect((await look([answers(some(3)), answers(some(3), undefined, 'list-invoices')])).says![1]).toBe('key: passed. Only 3 rows were looked at.')
    const { says, object } = await look([answers([...some(3), { id: 'i0', customer: 'c9' }])])
    expect(says![1]).toStartWith('key: failed. ')
    expect(says![1]).toContain('2 of 4 rows')
    expect(object!.object!.rows).toBe(3)
    expect(says![1]).toContain('such as id "i0"')
  })
  test('a record without its key', async () => {
    expect((await look([answers([...some(2), { id: '', customer: 'c' }, { customer: 'd' }])])).says![1]).toContain('empty in 2 of 4 rows')
  })
  test('a list that gives less of a record says nothing about the fields that it leaves out', async () => {
    const short = answers(some(20).map(({ id }) => ({ id: id! })), ['id'], 'list-invoices')
    const { object } = await look([short, answers(some(2), undefined)])
    expect(object!.object).toMatchObject({ rows: 2, empty: { id: 0, customer: 0, note: 0 } })
    expect((await look([short])).object!.object).toMatchObject({ rows: 20, empty: { id: 0 } })
    // two reads that give as much, and each something else: the first one is looked at, and what the second leaves out is not empty
    const [left, right] = [answers(some(3, () => ({ note: '' })), ['id', 'customer']), answers([{ id: 'i7', note: 'x' }], ['id', 'note'], 'list-invoices')]
    expect((await look([left, right])).object!.object).toMatchObject({ rows: 3, empty: { id: 0, customer: 0 } })
  })
  test('what a read gives and the object does not know is not looked at', async () => {
    expect((await look([answers(some(3), ['id', 'colour'])])).object!.object!.empty).toEqual({ id: 0 })
  })
  test('empty values, two fields that say the same, and the newest record', async () => {
    const all = some(12, (index) => ({ note: `c${index}`, changedAt: `2024-0${1 + (index % 9)}-01T00:00:00Z` }))
    const { object, says } = await look([answers(all, ['id', 'customer', 'note', 'changedAt'])])
    expect(says![2]).toContain('"customer" and "note" say the same')
    expect(object!.object!.newest).toMatchObject({ day: '2024-09-01', in: 'changedAt' })
    expect(object!.results.find(({ name }) => name === 'age')!.note).toContain('2024-09-01')
    // a day in the future is a plan and not the time of a record
    const planned = await look([answers([...all, { id: 'z', customer: 'z', note: 'n', changedAt: '2030-01-01T00:00:00Z' }], ['id', 'customer', 'note', 'changedAt'])])
    expect(planned.object!.object!.newest!.day).toBe('2024-09-01')
    // where the system stands, it can be tomorrow already
    const ahead = await look([answers([...all, { id: 'z', customer: 'z', note: 'n', changedAt: '2026-12-26T01:00:00Z' }], ['id', 'customer', 'note', 'changedAt'])])
    expect(ahead.object!.object!.newest!.day).toBe('2026-12-26')
    // one value everywhere says nothing about two fields
    expect((await look([answers(some(12, () => ({ customer: 'x' })))])).says![2]).not.toContain('say the same')
    const empty = await look([answers(some(12, () => ({ note: ' ' })))])
    expect(empty.object!.object!.empty.note).toBe(1)
    expect(empty.says![2]).toContain('"note" is empty in all 12 rows')
  })
  test('without examples, neither the key of a record nor its day is said', async () => {
    const all = [...some(3, () => ({ changedAt: '2024-09-01T00:00:00Z' })), { id: 'i0', customer: 'c9', note: 'x', changedAt: '2024-09-01T00:00:00Z' }]
    const looks = await checkMap({ map: { entries: [invoice()], removed: [] }, databases: new Map(), records: new Map([['invoice', [answers(all, ['id', 'customer', 'note', 'changedAt'])]]]), today: TODAY, examples: false })
    const said = looks.get('object/invoice')!.results.map(({ note }) => note).join(' ')
    expect(said).toContain('2 of 4 rows')
    expect(said).toContain('The newest row is more than 2 years old ("changedAt").')
    expect(said).not.toMatch(/i0|2024/)
  })
  test('nothing at all: no read, an empty answer, or one without the key', async () => {
    for (const all of [[], [answers([])], [answers([{ customer: 'c' }], ['customer'])]]) expect((await look(all)).says).toEqual(['records: not_run. No read gave a record of it with its key.'])
    expect((await look([answers(some(1))], invoice({ key: undefined }))).says).toEqual(['records: not_run. No read gave a record of it with its key.'])
  })
  test('a way to another object is not known, because nobody has all records of the other side', async () => {
    const customer = entry('object', { id: 'customer', title: 'Customer', key: ['id'], fields: { id: { type: 'string' } } })
    const link = entry('link', { id: 'customer-of-invoice', title: 'Customer of the invoice', from: { object: 'invoice', fields: ['customer'] }, to: { object: 'customer', fields: ['id'] }, many: 'from' })
    const { looks } = await look([answers(some(3))], invoice(), customer, link)
    expect(looks.get('link/customer-of-invoice')?.results.map(({ outcome }) => outcome) ?? ['not_run']).toEqual(['not_run'])
  })
})
