/** On what of everything that a run has read an action rests, and what of that is different now. */
import { describe, expect, test } from 'bun:test'
import type { AskedObservation, Counts, Json, JsonObject } from '../../contracts/index.ts'
import { Eyes } from '../later.ts'
import { changesIn, type Seen, versionFor, whatCounts } from '../what-counts.ts'

const COUNTS: Counts = { object: 'invoice', key: ['invoiceId'], isKeyPersonal: false, fields: null, missing: [], except: [], isAboutIt: true }
let count = 0
function seen(answer: Json | undefined, { read = 'get-invoice', input = {}, forPerson = null, counts = [{}] }: { read?: string; input?: JsonObject; forPerson?: string | null; counts?: Partial<Counts>[] } = {}): Seen {
  const observation: AskedObservation = {
    observationId: `${read}#${++count}`, scope: { areaId: 'finance', runId: 'r', caseId: 'c', releaseDigest: 'd' }, tool: { kind: 'read', id: read }, input, forPerson, at: '2027-01-04T09:00:00.000Z', version: null, digest: '',
  }
  return { observation, counts: counts.map((change) => ({ ...COUNTS, ...change })), answer }
}
/** The changes as `<read> <record> <field>`, when each read gives what `now` says; what is not in it is as it was. */
function compare(all: Seen[], input: JsonObject, now: Record<string, Json | null> = {}, eyesOf: (all: Seen[]) => Eyes = () => new Eyes()): { asked: string[]; changed: string[] } {
  const rests = whatCounts(all, { object: 'invoice', input }, eyesOf(all))
  const readOf = ({ seen: { observation } }: (typeof rests)[number]) => observation.tool.id
  const changed = rests.flatMap((rest) => {
    const is = now[readOf(rest)]
    return changesIn(rest, is === null ? undefined : (is ?? rest.seen.answer)).map(({ record, field, isGone }) => [readOf(rest), record, field, isGone ? 'gone' : null].filter(Boolean).join(' '))
  })
  return { asked: rests.map(readOf), changed }
}
const invoice = (invoiceId: Json, more: JsonObject = {}): JsonObject => ({ invoiceId, amount: '100.00', status: 'open', ...more })

describe('which records count', () => {
  test('of a list, those whose key the action names; and all of them when it names none', () => {
    const list = { open: [invoice('A-1'), invoice('A-2'), invoice('A-3')] }
    const now = { 'get-invoice': { open: [invoice('A-3', { amount: '7.00' }), invoice('A-2', { amount: '8.00' }), invoice('A-1')] } }
    expect(compare([seen(list)], { invoiceId: 'A-1' }, now).changed).toEqual([])
    expect(compare([seen(list)], { invoiceId: 'A-2' }, now).changed).toEqual(['get-invoice A-2 amount'])
    expect(compare([seen(list)], { invoices: ['A-3', 'A-2', 'A-1'] }, now).changed).toEqual(['get-invoice A-2 amount', 'get-invoice A-3 amount'])
    expect(compare([seen(list)], { reason: 'all of them' }, now).changed).toEqual(['get-invoice A-2 amount', 'get-invoice A-3 amount'])
  })

  test('another order of the list, and a record more in it, are no change; one that is missing is', () => {
    const before = [invoice('A-1'), invoice('A-2')]
    expect(compare([seen(before)], { ids: ['A-1', 'A-2'] }, { 'get-invoice': [invoice('A-9'), invoice('A-2'), invoice('A-1')] }).changed).toEqual([])
    expect(compare([seen(before)], { ids: ['A-1', 'A-2'] }, { 'get-invoice': [invoice('A-2')] }).changed).toEqual(['get-invoice A-1 gone'])
    expect(compare([seen(before)], { ids: ['A-1', 'A-2'] }, { 'get-invoice': [] }).changed).toEqual(['get-invoice A-1 gone', 'get-invoice A-2 gone'])
  })

  test('what another read showed about another invoice is not read again', () => {
    const all = [seen(invoice('A-1'), { read: 'one', input: { invoiceId: 'A-1' } }), seen(invoice('A-2'), { read: 'two', input: { invoiceId: 'A-2' } })]
    expect(compare(all, { invoiceId: 'A-2' }, { one: null }).asked).toEqual(['two'])
    // nobody can say which one it is about
    expect(compare(all, { reason: 'x' }).asked).toEqual(['one', 'two'])
  })

  test.each<[string, Json, JsonObject]>([
    ['a number and its text', 7, { invoiceId: '7' }],
    ['zeros in front', '0000012', { invoiceId: 12 }],
    ['small letters', 'INV-7', { invoiceId: 'inv-7' }],
    ['a space that nobody sees', 'INV-7', { invoiceId: ' INV-7\u200b' }],
    ['letters of full width', 'INV-7', { invoiceId: 'ＩＮＶ-７' }],
    ['another name of the field', 'INV-7', { number: 'INV-7' }],
    ['deep in the input', 'INV-7', { order: { lines: [{ of: 'INV-7' }] } }],
    ['Chinese', '发票-7', { invoiceId: '发票-7' }],
  ])('a key is known by its value: %s', (_, key, input) => {
    const now = { 'get-invoice': [invoice(key, { status: 'paid' }), invoice('other', { status: 'paid' })] }
    expect(compare([seen([invoice(key), invoice('other')])], input, now).changed).toEqual([`get-invoice ${key} status`])
  })

  test('a field with the name of the key comes before a value that is the same by accident', () => {
    const list = [invoice('1'), invoice('7')]
    expect(compare([seen(list)], { invoice_id: '7', lines: 1 }, { 'get-invoice': [invoice('1', { status: 'paid' }), invoice('7')] }).changed).toEqual([])
    // the key is only called "id", and the input says of what
    const byId = [{ id: '1', status: 'open' }, { id: '7', status: 'open' }]
    expect(compare([seen(byId, { counts: [{ key: ['id'] }] })], { invoiceId: '7', lines: 1 }, { 'get-invoice': [{ id: '1', status: 'paid' }, { id: '7', status: 'open' }] }).changed).toEqual([])
    // a value that is no key here: then all of them count
    expect(compare([seen(list)], { invoiceId: '9', lines: 1 }, { 'get-invoice': [invoice('1', { status: 'paid' }), invoice('7')] }).changed).toEqual(['get-invoice 1 status'])
  })

  test('a key of two fields: both have to be named, or all count', () => {
    const [counts, line] = [[{ key: ['order', 'line'] }], (order: string, at: number, open = true) => ({ order, line: at, open })]
    const list = [line('O-1', 1), line('O-1', 2), line('O-2', 1)]
    const now = { 'get-invoice': [line('O-1', 1), line('O-1', 2, false), line('O-2', 1, false)] }
    expect(compare([seen(list, { counts })], { order: 'O-1', line: 1 }, now).changed).toEqual([])
    expect(compare([seen(list, { counts })], { order: 'O-1', line: 2 }, now).changed).toEqual(['get-invoice O-1 / 2 open'])
    expect(compare([seen(list, { counts })], { order: 'O-1' }, now).changed).toEqual(['get-invoice O-1 / 2 open', 'get-invoice O-2 / 1 open'])
  })

  test('what has only a part of the key is no record, and what is in it is looked at', () => {
    const order = (open: boolean) => ({ order: 'O-1', at: open ? 'x' : 'y', lines: [{ order: 'O-1', line: 1, open: true }, { order: 'O-1', line: 2, open }] })
    const counts = [{ key: ['order', 'line'] }]
    expect(compare([seen(order(true), { counts })], { order: 'O-1', line: 1 }, { 'get-invoice': order(false) }).changed).toEqual([])
    expect(compare([seen(order(true), { counts })], { order: 'O-1', line: 2 }, { 'get-invoice': order(false) }).changed).toEqual(['get-invoice O-1 / 2 open'])
  })

  test('a record in a record is a part of the outer one', () => {
    const before = invoice('A-1', { related: [invoice('A-2')] })
    expect(compare([seen(before)], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1', { related: [invoice('A-2', { status: 'paid' })] }) }).changed).toEqual(['get-invoice A-1 related'])
  })

  test('a join gives the same key in several rows: their order does not count, and each value does', () => {
    const row = (line: number, text: string) => ({ invoiceId: 'A-1', line, text })
    const before = [row(1, 'a'), row(2, 'b')]
    expect(compare([seen(before)], { invoiceId: 'A-1' }, { 'get-invoice': [row(2, 'b'), row(1, 'a')] }).changed).toEqual([])
    expect(compare([seen(before)], { invoiceId: 'A-1' }, { 'get-invoice': [row(2, 'c'), row(1, 'a')] }).changed).toEqual(['get-invoice A-1 text'])
    expect(compare([seen(before)], { invoiceId: 'A-1' }, { 'get-invoice': [row(1, 'a')] }).changed).toEqual(['get-invoice A-1 line', 'get-invoice A-1 text'])
    // the same values in other rows
    expect(compare([seen(before)], { invoiceId: 'A-1' }, { 'get-invoice': [row(1, 'b'), row(2, 'a')] }).changed).toEqual(['get-invoice A-1'])
    expect(compare([seen(before, { counts: [{ fields: ['text'] }] })], { invoiceId: 'A-1' }, { 'get-invoice': [row(1, 'b'), row(2, 'a')] }).changed).toEqual([])
  })
})

describe('an answer without the key of its object', () => {
  const lines = (total: string) => ({ lines: [{ text: 'A chair', total }] })

  test('it counts when its question shares a value with the action, or has none', () => {
    const [mine, others, all] = [seen(lines('1'), { read: 'mine', input: { invoiceId: 'A-1' } }), seen(lines('1'), { read: 'others', input: { invoiceId: 'A-2' } }), seen(lines('1'), { read: 'all' })]
    expect(compare([mine, others, all], { invoiceId: 'A-1' }).asked).toEqual(['mine', 'all'])
    expect(compare([others], { invoiceId: 'A-1' }).asked).toEqual(['others'])
  })

  test('every field at the top is named, and a list or a text as a whole', () => {
    const at = { input: { invoiceId: 'A-1' } }
    const now = (answer: Json) => ({ 'get-invoice': answer })
    expect(compare([seen({ total: '1', open: true }, at)], { invoiceId: 'A-1' }, now({ total: '2', open: true, late: true })).changed).toEqual(['get-invoice total', 'get-invoice late'])
    expect(compare([seen([1, 2], at)], { invoiceId: 'A-1' }, now([2, 1])).changed).toEqual(['get-invoice'])
    expect(compare([seen('A', at)], { invoiceId: 'A-1' }, now('B')).changed).toEqual(['get-invoice'])
    expect(compare([seen(null, at)], { invoiceId: 'A-1' }, now({ total: '2' })).changed).toEqual(['get-invoice'])
  })
})

describe('which fields count', () => {
  test('all, without those that change all the time', () => {
    const now = { 'get-invoice': invoice('A-1', { seenAt: 'now', late: true }) }
    expect(compare([seen(invoice('A-1', { seenAt: 'then' }))], { invoiceId: 'A-1' }, now).changed).toEqual(['get-invoice A-1 seenAt', 'get-invoice A-1 late'])
    expect(compare([seen(invoice('A-1', { seenAt: 'then' }), { counts: [{ except: ['seenAt'] }] })], { invoiceId: 'A-1' }, now).changed).toEqual(['get-invoice A-1 late'])
    // in an answer without the key it is left out wherever it is
    const inside = (seenAt: string) => ({ parts: [{ seenAt, text: 'x' }] })
    expect(compare([seen(inside('then'), { counts: [{ except: ['seenAt'] }] })], {}, { 'get-invoice': inside('now') }).changed).toEqual([])
    // a field that is not of the object, with the same name inside of another one, still counts
    expect(compare([seen(invoice('A-1', inside('then')), { counts: [{ except: ['seenAt'] }] })], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1', inside('now')) }).changed).toEqual(['get-invoice A-1 parts'])
  })

  test('those that the package names, and no other', () => {
    const counts = [{ fields: ['status'] }]
    const now = { 'get-invoice': invoice('A-1', { amount: '7.00' }) }
    expect(compare([seen(invoice('A-1'), { counts })], { invoiceId: 'A-1' }, now).changed).toEqual([])
    expect(compare([seen(invoice('A-1'), { counts })], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1', { status: 'paid' }) }).changed).toEqual(['get-invoice A-1 status'])
    // it is not there, and then it is
    expect(compare([seen({ invoiceId: 'A-1' }, { counts })], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1') }).changed).toEqual(['get-invoice A-1 status'])
    // also in an answer without the key
    expect(compare([seen({ is: { status: 'open', at: '9:00' } }, { counts })], {}, { 'get-invoice': { is: { status: 'open', at: '9:01' } } }).changed).toEqual([])
    expect(compare([seen({ is: { status: 'open', at: '9:00' } }, { counts })], {}, { 'get-invoice': { is: { status: 'paid', at: '9:00' } } }).changed).toEqual(['get-invoice status'])
  })

  test('when no answer can have a field that the package names, everything counts', () => {
    const counts = [{ fields: ['openAmount', 'status'], missing: ['openAmount'] }]
    expect(compare([seen(invoice('A-1'), { counts })], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1', { amount: '7.00' }) }).changed).toEqual(['get-invoice A-1 amount'])
    expect(compare([seen(invoice('A-1', { seenAt: 'then' }), { counts: [{ ...counts[0], except: ['seenAt'] }] })], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1', { seenAt: 'now' }) }).changed).toEqual([])
    // an answer about another record does not help
    const full = seen(invoice('A-2', { openAmount: '1.00' }), { read: 'full', counts: [{ fields: ['openAmount', 'status'] }] })
    expect(compare([full, seen(invoice('A-1'), { counts })], { ids: ['A-1', 'A-2'] }, { 'get-invoice': invoice('A-1', { amount: '7.00' }) }).changed).toEqual(['get-invoice A-1 amount'])
    // an answer that has none of them is not read again when another one has them all
    const words = seen(invoice('A-1'), { read: 'words', counts: [{ fields: ['status'], missing: ['status'] }] })
    expect(compare([seen(invoice('A-1'), { counts: [{ fields: ['status'] }] }), words], { invoiceId: 'A-1' }).asked).toEqual(['get-invoice'])
    // another answer has it, about the same invoice or without a key
    const balance = seen({ openAmount: '5.00' }, { read: 'balance', input: { invoiceId: 'A-1' }, counts: [{ fields: ['openAmount', 'status'], missing: ['status'] }] })
    const now = { 'get-invoice': invoice('A-1', { amount: '7.00' }) }
    expect(compare([seen(invoice('A-1'), { counts }), balance], { invoiceId: 'A-1' }, now)).toEqual({ asked: ['get-invoice', 'balance'], changed: [] })
    expect(compare([seen(invoice('A-1'), { counts }), balance], { invoiceId: 'A-1' }, { ...now, balance: { openAmount: '6.00' } }).changed).toEqual(['balance openAmount'])
  })

  test('fields of two objects', () => {
    const customer = { object: 'customer', key: ['customerId'], fields: ['country'] }
    const all = [seen({ customerId: 'C-1', country: 'DE', name: 'Ada' }, { read: 'get-customer', counts: [customer] }), seen(invoice('A-1'), { counts: [{ fields: ['status'] }] })]
    expect(compare(all, { invoiceId: 'A-1' }, { 'get-customer': { customerId: 'C-1', country: 'FR', name: 'Ada' } })).toEqual({ asked: ['get-customer', 'get-invoice'], changed: ['get-customer C-1 country'] })
    // one answer with both
    const both = seen({ customer: { customerId: 'C-1', country: 'DE' }, invoice: invoice('A-1') }, { read: 'both', counts: [customer, { fields: ['status'] }] })
    expect(compare([both], { invoiceId: 'A-1' }, { both: { customer: { customerId: 'C-1', country: 'FR' }, invoice: invoice('A-1', { status: 'paid' }) } })).toEqual({ asked: ['both'], changed: ['both C-1 country', 'both A-1 status'] })
  })
})

describe('what was read several times', () => {
  const question = { input: { invoiceId: 'A-1' } }

  test('the same question counts as it was answered last, so after a refusal it is enough to read again', () => {
    const [then, now] = [seen(invoice('A-1'), question), seen(invoice('A-1', { status: 'paid' }), question)]
    expect(compare([then, now], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1', { status: 'paid' }) })).toEqual({ asked: ['get-invoice'], changed: [] })
    expect(compare([then, now], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1') }).changed).toEqual(['get-invoice A-1 status'])
    // a list that was read again, without the record: what the first one showed does not count any more
    const [first, again] = [seen([invoice('A-1'), invoice('A-2')], question), seen([invoice('A-2')], question)]
    expect(compare([first, again], { invoiceId: 'A-1' }, { 'get-invoice': [invoice('A-2')] }).changed).toEqual([])
    // for another person it is another question, and perhaps another answer
    const forAda = seen({ invoiceId: 'A-1', note: 'mine' }, { ...question, read: 'for-ada', forPerson: 'ada' })
    const both = compare([seen(invoice('A-1'), { ...question, read: 'for-ada' }), forAda], { invoiceId: 'A-1' }, { 'for-ada': { ...invoice('A-1', { status: 'paid' }), note: 'mine' } })
    expect(both).toEqual({ asked: ['for-ada', 'for-ada'], changed: ['for-ada A-1 status', 'for-ada A-1 amount', 'for-ada A-1 status'] })
    expect(compare([seen(invoice('A-1'), question), seen(invoice('A-1'), { ...question, forPerson: 'ada' })], { invoiceId: 'A-1' }).asked).toHaveLength(1)
  })

  test('a field counts from the last answer that shows it, and an older answer only for what the later ones do not show', () => {
    const list = seen([invoice('A-1', { daysLate: 3 }), invoice('A-2')], { read: 'list' })
    const one = seen(invoice('A-1', { status: 'paid' }), question)
    expect(compare([list, one], { invoiceId: 'A-1' }, { list: [invoice('A-1', { status: 'paid', daysLate: 3 })], 'get-invoice': invoice('A-1', { status: 'paid' }) })).toEqual({ asked: ['list', 'get-invoice'], changed: [] })
    expect(compare([list, one], { invoiceId: 'A-1' }, { list: [invoice('A-1', { status: 'paid', daysLate: 4 })] }).changed).toEqual(['list A-1 daysLate'])
    // the other way round the list shows everything
    expect(compare([one, list], { invoiceId: 'A-1' }).asked).toEqual(['list'])
    // with named fields the last answer is enough
    const named = [{ fields: ['status'] }]
    expect(compare([{ ...list, counts: [{ ...COUNTS, ...named[0] }] }, { ...one, counts: [{ ...COUNTS, ...named[0] }] }], { invoiceId: 'A-1' }).asked).toEqual(['get-invoice'])
    // what decides nothing makes nobody read again
    const without = [{ ...COUNTS, except: ['daysLate'] }]
    expect(compare([{ ...list, counts: without }, { ...one, counts: without }], { invoiceId: 'A-1' }).asked).toEqual(['get-invoice'])
  })
})

describe('what was read several times, by some who have not seen what the others have', () => {
  const question = { input: { invoiceId: 'A-1' } }
  /** Each was read by somebody else. */
  const nobody = (all: Seen[]) => new Eyes(Object.fromEntries(all.map(({ observation: { observationId } }) => [observationId, `who read ${observationId}`])))
  const [open, paid] = [invoice('A-1'), invoice('A-1', { status: 'paid' })]

  test('each of them has to hold: when they differ, no answer of now is right for both', () => {
    const both = () => [seen(open, question), seen(paid, question)]
    expect(compare(both(), { invoiceId: 'A-1' }, { 'get-invoice': paid }, nobody)).toEqual({ asked: ['get-invoice', 'get-invoice'], changed: ['get-invoice A-1 status'] })
    expect(compare(both(), { invoiceId: 'A-1' }, { 'get-invoice': open }, nobody).changed).toEqual(['get-invoice A-1 status'])
    expect(compare([seen(open, question), seen(open, question)], { invoiceId: 'A-1' }, { 'get-invoice': open }, nobody).changed).toEqual([])
    expect(compare(both(), { invoiceId: 'A-1' }, { 'get-invoice': paid }).changed).toEqual([])
  })

  test('an answer is replaced by any later one that was seen with it, not only by the next one', () => {
    const [first, other, last] = [seen(open, question), seen(open, question), seen(paid, question)]
    const pairs = () => new Eyes(Object.fromEntries([first, other, last].map((one) => [one.observation.observationId, one === other ? 'b' : 'a'])))
    expect(compare([first, other, last], { invoiceId: 'A-1' }, { 'get-invoice': paid }, pairs)).toEqual({ asked: ['get-invoice', 'get-invoice'], changed: ['get-invoice A-1 status'] })
    expect(compare([first, last], { invoiceId: 'A-1' }, { 'get-invoice': paid }, pairs)).toEqual({ asked: ['get-invoice'], changed: [] })
  })

  test('a field that another read shows too: with all fields, and with those that the package names', () => {
    const list = seen([open], { read: 'list' })
    const one = seen(paid, question)
    const now = { list: [paid], 'get-invoice': paid }
    expect(compare([list, one], { invoiceId: 'A-1' }, now)).toEqual({ asked: ['get-invoice'], changed: [] })
    expect(compare([list, one], { invoiceId: 'A-1' }, now, nobody)).toEqual({ asked: ['list', 'get-invoice'], changed: ['list A-1 status'] })
    const named = [list, one].map((each) => ({ ...each, counts: [{ ...COUNTS, fields: ['status'] }] }))
    expect(compare(named, { invoiceId: 'A-1' }, now)).toEqual({ asked: ['get-invoice'], changed: [] })
    expect(compare(named, { invoiceId: 'A-1' }, now, nobody)).toEqual({ asked: ['list', 'get-invoice'], changed: ['list A-1 status'] })
    // what no answer can have makes everything count, for each of them
    const missing = [list, one].map((each) => ({ ...each, counts: [{ ...COUNTS, fields: ['blocked'], missing: ['blocked'] }] }))
    expect(compare(missing, { invoiceId: 'A-1' }, now, nobody).changed).toEqual(['list A-1 status'])
  })

  test('an answer that only holds the key counts beside one about the object, when nobody has seen both', () => {
    const payment = seen({ paymentId: 'P-1', invoiceId: 'A-1', amount: '3.00' }, { read: 'last-payment', counts: [{ isAboutIt: false }] })
    const all = [payment, seen(open, question)]
    const now = { 'last-payment': { paymentId: 'P-2', invoiceId: 'A-1', amount: '3.00' } }
    expect(compare(all, { invoiceId: 'A-1' }, now)).toEqual({ asked: ['get-invoice'], changed: [] })
    expect(compare(all, { invoiceId: 'A-1' }, now, nobody)).toEqual({ asked: ['last-payment', 'get-invoice'], changed: ['last-payment A-1 paymentId'] })
    // and not when the action does not name its key
    expect(compare(all, { invoiceId: 'A-2' }, now, nobody).asked).toEqual(['get-invoice'])
  })
})

describe('a read that does not say what it is about', () => {
  const unsure = [{ isAboutIt: false }]

  test('counts when it holds the key that the action names, and never otherwise', () => {
    expect(compare([seen(invoice('A-1'), { counts: unsure })], { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1', { status: 'paid' }) }).changed).toEqual(['get-invoice A-1 status'])
    expect(compare([seen(invoice('A-1'), { counts: unsure })], { invoiceId: 'A-2' }).asked).toEqual([])
    expect(compare([seen({ rate: '1.1' }, { counts: unsure })], {}).asked).toEqual([])
    expect(compare([seen({ status: 'open' }, { input: { invoiceId: 'A-1' }, counts: unsure })], { invoiceId: 'A-1' }).asked).toEqual([])
  })

  test('does not hide what a read about the object showed', () => {
    const payment = { paymentId: 'P-1', invoiceId: 'A-1', amount: '3.00' }
    const all = [seen(invoice('A-1')), seen(payment, { read: 'last-payment', counts: unsure })]
    expect(compare(all, { invoiceId: 'A-1' }, { 'get-invoice': invoice('A-1', { amount: '7.00' }) })).toEqual({ asked: ['get-invoice'], changed: ['get-invoice A-1 amount'] })
  })
})

test('an answer that is not kept any more has only its digest: another one is a change of the whole', () => {
  const [rest] = whatCounts([seen(undefined, { input: { invoiceId: 'A-1' } })], { object: 'invoice', input: { invoiceId: 'A-1' } })
  expect(changesIn(rest!, invoice('A-1'))).toEqual([{ observationId: rest!.seen.observation.observationId, record: null, field: null, isGone: false }])
  expect(changesIn(rest!, undefined)).toMatchObject([{ record: null, field: null, isGone: true }])
})

test('a change brings the values, and never the key of a person as a name', () => {
  const [rest] = whatCounts([seen([{ mail: 'a@acme.test', phone: '1' }, { mail: 'b@acme.test', phone: '2' }], { counts: [{ key: ['mail'], isKeyPersonal: true }] })], { object: 'invoice', input: { mail: 'b@acme.test' } })
  const observationId = rest!.seen.observation.observationId
  expect(changesIn(rest!, [{ mail: 'b@acme.test', phone: '3' }])).toEqual([{ observationId, record: 'number 2 of 2', field: 'phone', isGone: false, before: '2', now: '3' }])
  for (const nothing of [[], undefined]) expect(changesIn(rest!, nothing)).toEqual([{ observationId, record: 'number 2 of 2', field: null, isGone: true }])
})

test('an answer that cannot be read any more names each record that counts, and an answer without records is gone as a whole', () => {
  const goneIn = (one: Seen, input: JsonObject = {}) => changesIn(whatCounts([one], { object: 'invoice', input })[0]!, undefined).map(({ record, field, isGone }) => [record, field, isGone])
  const two = [invoice('A-1'), invoice('A-2')]
  expect(goneIn(seen(two))).toEqual([['A-1', null, true], ['A-2', null, true]])
  expect(goneIn(seen(two), { invoiceId: 'A-2' })).toEqual([['A-2', null, true]])
  expect(goneIn(seen({ rate: '1.1' }))).toEqual([[null, null, true]])
})

test('the version of the answer holds only for one object that the action changes', () => {
  const versionOf = (all: Array<[Seen, string | null]>, input: JsonObject = { invoiceId: 'A-1' }) =>
    versionFor(whatCounts(all.map(([one]) => one), { object: 'invoice', input }).map((rest) => ({ ...rest, version: all.find(([one]) => one === rest.seen)![1] })), 'invoice').version
  expect(versionOf([[seen(invoice('A-1')), '"3"']])).toBe('"3"')
  expect(versionOf([[seen({ data: { invoice: invoice('A-1') } }), '"3"']])).toBe('"3"')
  expect(versionOf([[seen(invoice('A-1')), null]])).toBeNull()
  // of a list, also with one record
  expect(versionOf([[seen([invoice('A-1')]), '"3"']])).toBeNull()
  expect(versionOf([[seen({ open: [invoice('A-1')] }), '"3"']])).toBeNull()
  expect(versionOf([[seen(['x']), '"3"']])).toBeNull()
  // without the key: the answer is one thing
  expect(versionOf([[seen({ status: 'open' }, { input: { invoiceId: 'A-1' } }), '"3"']])).toBe('"3"')
  expect(versionOf([[seen(undefined, { input: { invoiceId: 'A-1' } }), '"3"']])).toBeNull()
  // of another object
  const customer = seen({ customerId: 'C-1', country: 'DE' }, { read: 'get-customer', counts: [{ object: 'customer', key: ['customerId'] }] })
  expect(versionOf([[customer, '"9"'], [seen(invoice('A-1')), '"3"']])).toBe('"3"')
  expect(versionOf([[customer, '"9"']])).toBeNull()
  // two answers that name two versions
  const [a, b] = [seen(invoice('A-1', { late: true }), { read: 'a' }), seen(invoice('A-1'), { read: 'b' })]
  expect(versionOf([[a, '"3"'], [b, '"4"']])).toBeNull()
  expect(versionOf([[a, '"3"'], [b, '"3"']])).toBe('"3"')
  expect(versionOf([[seen(invoice('A-1'), { read: 'c' }), '"3"'], [seen([invoice('A-1', { late: true })], { read: 'd' }), null]])).toBeNull()
})
