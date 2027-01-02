/** What goes to a database of documents and what comes from it, without a server. `mongodb.container.ts` asks a real one the same. */
import { describe, expect, test } from 'bun:test'
import { NotAllowed } from '@nexgile/agent-ontology/questions'
import { BSON, Decimal128, Double, Int32, Long, ObjectId, UUID } from 'mongodb'
import { randomFrom } from '../../../testing/random.ts'
import { askMongo } from '../documents/ask.ts'
import { docFrom } from '../documents/bson.ts'
import { fieldsIn, unnamedIn } from '../documents/fields.ts'
import { type Filter, filterOf, onlyCompares } from '../documents/filter.ts'
import { isBeside, rightsIn } from '../documents/mongodb.ts'
import { at, cellOf, Cells, type Doc, Exact, floatNumber, jsonOf, numbersThatBegin, pathOf } from '../documents/value.ts'
import type { Condition } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { ATTACKS } from './attacks.ts'

const OPTIONS = { zone: 'Europe/Berlin', letters: false }
const whereOf = (...conditions: Condition[]): Filter => filterOf(conditions, OPTIONS)
const exact = (text: string) => Decimal128.fromString(text)
const codeOf = (work: () => unknown): string => {
  try {
    work()
    return 'done'
  } catch (error) {
    if (!(error instanceof SqlFailure)) throw error
    return error.code
  }
}

describe('a question that is about to leave', () => {
  test('is looked at once more, whoever has made its steps, before the database hears of it', async () => {
    const asked: string[] = []
    const db = new Proxy({}, { get: (_, name) => { asked.push(String(name)); throw new Error('The database was asked') } }) as never
    for (const stages of [[{ $out: 'stolen' }], [{ $merge: { into: 'orders' } }], [{ $match: { $where: 'sleep(1)' } }], [{ $lookup: { from: 'payroll', localField: 'a', foreignField: 'b', as: 'c' } }], [{ $project: { a: { $function: { body: 'x', args: [], lang: 'js' } } } }]]) {
      const question = { collection: 'orders', stages, first: null, others: ['people'], names: ['a'], counted: [] }
      const outcome = await askMongo(db, { question, limit: 10, timeoutMs: 1_000, mostBytes: 1_000 }, new AbortController().signal).catch((error: unknown) => error)
      expect(outcome).toBeInstanceOf(NotAllowed)
    }
    expect(asked).toEqual([])
  })
})

describe('a filter of MongoDB', () => {
  test('a value stands for everything that its writing can mean, because each document has sorts of its own', () => {
    expect(whereOf()).toEqual({})
    expect(whereOf({ column: 'name', is: 'equals', value: 'Ada' })).toEqual({ name: { $in: ['Ada'] } })
    expect(whereOf({ column: 'n', is: 'equals', value: 42 })).toEqual({ n: { $in: ['42', 42] } })
    // 0.1 with 64 bits is another number than 0.1 with 128
    expect(whereOf({ column: 'n', is: 'equals', value: '0.1' })).toEqual({ n: { $in: ['0.1', 0.1, exact('0.1')] } })
    expect(whereOf({ column: 'n', is: 'equals', value: '0.50' })).toEqual({ n: { $in: ['0.50', 0.5] } })
    // no number with 64 bits is written so
    expect(whereOf({ column: 'n', is: 'equals', value: '9007199254740993' })).toEqual({ n: { $in: ['9007199254740993', exact('9007199254740993')] } })
    expect(whereOf({ column: 'n', is: 'equals', value: '1234567890123456789012345678901234' })).toEqual({ n: { $in: ['1234567890123456789012345678901234', exact('1234567890123456789012345678901234')] } })
    // more digits than any number has, and a text of digits that is no number
    for (const text of ['12345678901234567890123456789012345', '0049', '1e3', '+7', '7.', '.5', ' 7', '']) expect(whereOf({ column: 'n', is: 'equals', value: text })).toEqual({ n: { $in: [text] } })
    expect(whereOf({ column: 'open', is: 'equals', value: true })).toEqual({ open: { $in: ['true', true] } })
    expect(whereOf({ column: '_id', is: 'equals', value: '6b32f2b1209c59ecf424e2b1' })).toEqual({ _id: { $in: ['6b32f2b1209c59ecf424e2b1', new ObjectId('6b32f2b1209c59ecf424e2b1')] } })
    const id = 'a2457e04-d7f1-4748-8ad5-5f8364e2d2d3'
    expect(whereOf({ column: 'key', is: 'one_of', values: [id, 'x'] })).toEqual({ key: { $in: [id, 'x', new UUID(id)] } })
    expect(whereOf({ column: 'key', is: 'one_of', values: [] })).toEqual({ key: { $in: [] } })
    expect(whereOf({ column: 'at', is: 'equals', value: '2027-07-01T12:00:00+02:00' })).toEqual({ at: { $in: ['2027-07-01T12:00:00+02:00', new Date('2027-07-01T10:00:00Z')] } })
    // a day begins at midnight of the place, and a time finer than thousandths is none that a document has
    expect(whereOf({ column: 'at', is: 'equals', value: '2027-07-01' })).toEqual({ at: { $in: ['2027-07-01', new Date('2027-06-30T22:00:00Z')] } })
    expect(whereOf({ column: 'at', is: 'equals', value: '2027-07-01T10:00:00.0000001Z' })).toEqual({ at: { $in: ['2027-07-01T10:00:00.0000001Z'] } })
  })

  test('before, after and empty', () => {
    expect(whereOf({ column: 'n', is: 'less', value: 5 })).toEqual({ $or: [{ n: { $lt: '5' } }, { n: { $lt: 5 } }] })
    expect(whereOf({ column: 'n', is: 'at_least', value: '0.1' })).toEqual({ $or: [{ n: { $gte: '0.1' } }, { n: { $gte: 0.1, $type: 'double' } }, { n: { $gte: exact('0.1'), $type: ['int', 'long', 'decimal'] } }] })
    expect(whereOf({ column: 'n', is: 'more', value: 'b' })).toEqual({ n: { $gt: 'b' } })
    // between two thousandths of a second
    const time = '2027-07-01T10:00:00.0000001Z'
    expect(whereOf({ column: 'at', is: 'at_least', value: time })).toEqual({ $or: [{ at: { $gte: time } }, { at: { $gte: new Date('2027-07-01T10:00:00.001Z') } }] })
    expect(whereOf({ column: 'at', is: 'at_most', value: time })).toEqual({ $or: [{ at: { $lte: time } }, { at: { $lte: new Date('2027-07-01T10:00:00Z') } }] })
    const isEmpty = { $or: [{ note: { $in: [null, ''], $not: { $type: 'array' } } }, { note: { $size: 0 } }] }
    expect(whereOf({ column: 'note', is: 'is_empty' })).toEqual(isEmpty)
    expect(whereOf({ column: 'note', is: 'is_not_empty' })).toEqual({ $nor: [isEmpty] })
    expect(whereOf({ column: 'a.b', is: 'not_equals', value: 'x' }, { column: 'c', is: 'equals', value: 'y' })).toEqual({ $and: [{ $nor: [{ 'a.b': { $in: ['x'] } }] }, { c: { $in: ['y'] } }] })
  })

  test('the beginning of a text, of a number and of a day', () => {
    expect(whereOf({ column: 'name', is: 'begins_with', value: 'a.*b$ (c' })).toEqual({ name: { $regex: '^a\\.\\*b\\$\\ \\(c' } })
    const { $or: all } = whereOf({ column: 'n', is: 'begins_with', value: '49' }) as { $or: { n: Record<string, unknown> }[] }
    expect(all.slice(0, 3)).toEqual([{ n: { $regex: '^49' } }, { n: { $gte: exact('49'), $lt: exact('50') } }, { n: { $gte: exact('490'), $lt: exact('500') } }])
    expect(whereOf({ column: 'at', is: 'begins_with', value: '2027-02' })).toEqual({ $or: [{ at: { $regex: '^2027\\-02' } }, { at: { $gte: new Date('2027-01-31T23:00:00Z'), $lt: new Date('2027-02-28T23:00:00Z') } }] })
    expect(whereOf({ column: 'at', is: 'begins_with', value: '2027-02-30' })).toEqual({ at: { $regex: '^2027\\-02\\-30' } })
    expect(codeOf(() => whereOf({ column: 'at', is: 'begins_with', value: 'x'.repeat(40_000) }))).toBe('bad_input')
  })

  test('a number begins with a text exactly when it is in one of the ranges', () => {
    const numbers = ['0', '0.5', '-0.5', '1', '4', '49', '49.99', '50', '490', '499.5', '500', '4900012', '-4', '-49', '-49.5', '-50', '-490', '9', '99', '100', '1234567890123456789012345678901234', '12345678901234567890']
    const of = (is: string, a: number, b: number) => ({ less: a < b, at_most: a <= b, more: a > b, at_least: a >= b })[is]
    for (const begin of ['-', '0', '-0', '1', '4', '49', '-4', '-49', '9', '-5', '12', '499', '05', '4.9', 'x']) {
      const found = numbers.filter((number) => numbersThatBegin(begin, 34).some((all) => all.every(([is, border]) => of(is, Number(number), Number(border)))))
      expect({ begin, found }).toEqual({ begin, found: /^-?(0|[1-9]\d*)$|^-$/.test(begin) ? numbers.filter((number) => number.startsWith(begin)) : [] })
    }
  })

  test('a collection that takes other letters for the same is asked letter by letter too', () => {
    const letters = { ...OPTIONS, letters: true }
    expect(filterOf([{ column: 'c', is: 'equals', value: 'a.b' }], letters)).toEqual({ c: { $in: ['a.b'], $regex: '^a\\.b\\z' } })
    expect(filterOf([{ column: 'c', is: 'one_of', values: ['a', 7] }], letters)).toEqual({ $or: [{ c: { $in: ['a'], $regex: '^a\\z' } }, { c: { $in: ['7'], $regex: '^7\\z' } }, { c: { $in: [7] } }] })
  })

  test('nothing but a comparison gets into it, however a name or a value is written', () => {
    const names = ['$where', '$expr', '$function', 'a.$where', '$where.a', 'a.$[]', 'a..b', '.a', 'a.', '', 'a\0', '$', 'a.$', '$$ROOT', '$or', '$comment', '$jsonSchema', '_bsontype', 'a._bsontype']
    for (const column of names) for (const is of ['equals', 'begins_with', 'less'] as const) expect({ column, code: codeOf(() => whereOf({ column, is, value: 'x' })) }).toEqual({ column, code: 'no_column' })
    // letters that only look like the sign are letters
    expect(whereOf({ column: '\uff04where', is: 'equals', value: '1' })).toEqual({ '\uff04where': { $in: ['1', 1] } })
    // what a text says is a text
    for (const value of ['{"$gt": ""}', '{"$where": "sleep(1000)"}', '$where', '[]', 'function(){return true}', ...ATTACKS]) {
      const filter = whereOf({ column: 'id', is: 'equals', value }) as { id: { $in: unknown[] } }
      expect(filter.id.$in[0]).toBe(value)
      expect(filter.id.$in.slice(1).every((one) => typeof one !== 'object' || one instanceof Decimal128)).toBe(true)
    }
  })

  test('the last look refuses every other sign, at every place', () => {
    const signs = ['$where', '$function', '$accumulator', '$expr', '$jsonSchema', '$text', '$comment', '$mod', '$exists', '$all', '$elemMatch', '$nin', '$near', '$geoWithin', '$rand', '$sampleRate', '$out', '$merge', '$set', '$lookup', '$WHERE', '$', '$in ', ' $where'.trim()]
    for (const sign of signs) {
      const places = [{ [sign]: 'x' }, { a: { [sign]: 'x' } }, { $and: [{ a: 1 }, { $or: [{ [sign]: 'x' }] }] }, { $nor: [{ a: { $not: { [sign]: 1 } } }] }, { [`a.${sign}`]: 1 }, { a: { $in: [{ [sign]: 1 }] } }]
      for (const filter of places) expect({ filter, code: codeOf(() => onlyCompares(filter)) }).toEqual({ filter, code: 'not_allowed' })
    }
    // a value that only says that it is one of the driver
    expect(codeOf(() => onlyCompares({ a: { _bsontype: 'Code', $where: 'x' } }))).toBe('not_allowed')
    expect(codeOf(() => onlyCompares({ a: { $in: [new ObjectId(), new UUID(), exact('1'), new Date(), 1, 'x', null, true] } }))).toBe('done')
  })

  test('with 20,000 made-up conditions there is no other key in what is sent', () => {
    const random = randomFrom(7)
    const parts = ['$', 'where', '$where', 'function', '$function', 'a', '.', '..', '$expr', '0', '"', '{', '}', ':', '\0', 'ä', ' ', '_bsontype', '__proto__', 'constructor']
    const text = () => Array.from({ length: random.below(4) }, () => random.pick(parts)).join('')
    const known = /^(\$(and|or|nor|not|in|eq|ne|lte?|gte?|regex|type|size)|\d+)$/
    let made = 0
    for (let turn = 0; turn < 20_000; turn++) {
      const value = random.pick([text(), random.below(1000) / 8, random.below(2) === 0, `{"${text()}": "${text()}"}`])
      const column = text()
      const condition = random.pick([
        { column, is: random.pick(['equals', 'not_equals', 'less', 'at_most', 'more', 'at_least', 'begins_with'] as const), value }, { column, is: 'one_of', values: [value, text()] }, { column, is: random.pick(['is_empty', 'is_not_empty'] as const) },
      ] as Condition[])
      let filter: Filter
      try {
        filter = filterOf([condition, { column: 'b', is: 'equals', value: 1 }], { zone: 'UTC', letters: random.below(2) === 0 })
      } catch (error) {
        expect(error).toBeInstanceOf(SqlFailure)
        continue
      }
      made++
      const keys: string[] = []
      const look = (one: unknown): void => {
        if (typeof one !== 'object' || one === null || one instanceof Date || one instanceof Decimal128) return
        for (const [key, inside] of Object.entries(one)) { keys.push(key); look(inside) }
      }
      look(BSON.deserialize(BSON.serialize(filter)))
      const others = keys.filter((key) => !known.test(key) && key !== 'b')
      if (others.some((key) => key !== column || column.split('.').some((part) => part === '' || part.startsWith('$')))) throw new Error(`${JSON.stringify(condition)} gives ${JSON.stringify(filter)}`)
    }
    expect(made).toBeGreaterThan(5_000)
  })
})

describe('the values of a document', () => {
  const doc = docFrom({
    int: new Int32(5), long: Long.fromString('9007199254740993'), double: new Double(0.1), whole: new Double(42), decimal: exact('0.10'), huge: exact('1234567890123456789012345678901234'), day: new Date('2027-03-31T14:00:00.120Z'),
    customer: { city: 'Köln', '$ref': 'x' }, lines: [{ sku: 'A', net: exact('1.10') }, { sku: 'B' }, 'odd'], tags: [], nothing: null, nan: new Double(NaN),
  })

  test('keep every digit, and stand at their place', () => {
    const cell = (place: string) => cellOf(at(doc, pathOf(place)))
    expect(cell('int')).toEqual({ kind: 'integer', text: '5' })
    expect(cell('long')).toEqual({ kind: 'integer', text: '9007199254740993' })
    expect(cell('double')).toEqual({ kind: 'float', text: '0.1' })
    expect(cell('whole')).toEqual({ kind: 'integer', text: '42' })
    expect(cell('decimal')).toEqual({ kind: 'decimal', text: '0.10' })
    expect(cell('huge')).toEqual({ kind: 'integer', text: '1234567890123456789012345678901234' })
    expect(cell('customer.city')).toEqual({ kind: 'text', text: 'Köln' })
    expect(cell('lines')).toEqual({ kind: 'json', text: '[{"sku":"A","net":1.10},{"sku":"B"},"odd"]' })
    // of a list of documents, one for each of them, so that two such lists fit together
    expect(cell('lines.sku').text).toBe('["A","B",null]')
    expect(cell('lines.net').text).toBe('[1.10,null,null]')
    expect(cell('lines.0.sku').text).toBe('A')
    expect(cell('lines.nothing').text).toBeNull()
    expect(cell('nothing').text).toBeNull()
    expect(cell('int.deeper').text).toBeNull()
    expect(jsonOf(new Map<string, Doc | string>([['__proto__', 'x'], ['a"b', new Map()]]))).toBe('{"__proto__":"x","a\\"b":{}}')
  })

  test('a field that no document has is told, and so is a value that JSON has no word for', () => {
    const cells = new Cells([{ field: 'a', column: 'nothing here', path: ['nothing here'] }, { field: 'b', column: 'whole', path: ['whole'] }, { field: 'c', column: 'all', path: ['all'] }])
    cells.rowOf(new Map([['all', new Map([['x', floatNumber(NaN, 'double')], ['y', floatNumber(1, 'double')]])]]))
    expect(cells.notes(1, 'document')).toEqual(['This document has no field "nothing here", "whole".', 'Inside of "c" a value is a file, or no number or day that can be written. It is left out.'])
    cells.rowOf(new Map([['whole', new Exact('integer', '1', 'int')]]))
    expect(cells.notes(2, 'document')[0]).toBe('None of these 2 documents has the field "nothing here".')
    expect(cells.notes(0, 'document')).toHaveLength(1)
  })

  test('the fields of some documents, with the sort that holds for all of them', () => {
    const many = [
      docFrom({ _id: 1, name: 'Ada', n: new Int32(1), mixed: 'x', only: true, tags: ['a'], address: { city: 'Köln', geo: { lat: new Double(1.5) } }, 'with.point': 1, $odd: 1, late: null }),
      docFrom({ _id: 2, name: 'Ben', n: new Double(1.5), mixed: new Int32(7), tags: [], address: { city: null, zip: '50667' }, lines: [{ sku: 'A' }], rate: exact('0.12345678'), big: Long.fromString('12345678901234567') }),
    ]
    const found = Object.fromEntries(fieldsIn(many, new Map([['name', { isNeeded: true, comment: 'The whole name.', maxLength: 80 }], ['promised', { type: 'date' }]])).map(({ name, ...more }) => [name, more]))
    expect(found).toMatchObject({
      name: { kind: 'text', nullable: false, comment: 'The whole name.', maxLength: 80 }, n: { kind: 'decimal', type: 'double', nullable: true }, mixed: { kind: 'text', type: 'int or string' }, only: { kind: 'boolean' }, tags: { kind: 'list', items: 'text' },
      'address.city': { kind: 'text' }, 'address.geo.lat': { kind: 'decimal' }, 'address.zip': { kind: 'text' }, lines: { kind: 'json', type: 'array of object' }, rate: { kind: 'decimal', digits: 8 }, big: { kind: 'integer', big: true }, promised: { kind: 'moment' }, late: { kind: 'text', type: 'null' },
    })
    expect(Object.keys(found).filter((name) => name === 'address' || name.includes('$') || name.startsWith('with'))).toEqual([])
    // the draft names what no query can ask for, also inside of documents and lists, and only so many of them
    const odd = docFrom({ address: { 'a.b': 1, $x: { deeper: 1 } }, lines: [{ 'no.1': 1 }, [{ $y: 1 }]], fine: 1 })
    expect(unnamedIn([...many, odd, odd])).toEqual(['with.point', '$odd', 'address.a.b', 'address.$x', 'lines[].no.1', 'lines[][].$y'])
    expect(unnamedIn([docFrom(Object.fromEntries(Array.from({ length: 500 }, (_, no) => [`v.${no}`, 1])))])).toHaveLength(20)
    expect(unnamedIn([docFrom({ fine: { also: [1, { good: null }] } })])).toEqual([])
    // names that are values, such as days, are no fields
    const days = docFrom({ stock: Object.fromEntries(Array.from({ length: 61 }, (_, day) => [`d${day}`, new Int32(day)])) })
    expect(fieldsIn([days])).toMatchObject([{ name: 'stock', kind: 'json' }])
  })
})

describe('an account of MongoDB', () => {
  const on = (collection: string, ...actions: string[]) => ({ resource: { db: 'shop', collection }, actions })
  test('may only look', () => {
    expect(rightsIn([on('', 'find', 'listCollections', 'listIndexes', 'collStats', 'dbStats', 'killCursors', 'changeStream', 'planCacheRead', 'dbHash')], 'shop')).toEqual({ canChange: null, warnings: [] })
    for (const action of ['insert', 'update', 'remove', 'createCollection', 'dropCollection', 'createIndex', 'anyAction', 'bypassDocumentValidation', 'grantRole', 'shutdown', 'killop', 'enableProfiler', 'renameCollectionSameDB', 'collMod', 'setUserWriteBlockMode', 'applyOps'])
      expect({ action, canChange: rightsIn([on('orders', 'find', action)], 'shop').canChange }).toEqual({ action, canChange: `${action} on shop.orders` })
    expect(rightsIn([{ resource: { cluster: true }, actions: ['shutdown'] }], 'shop').canChange).toBe('shutdown on the whole server')
    expect(rightsIn([{ resource: { anyResource: true }, actions: ['anyAction'] }], 'shop').canChange).toBe('anyAction on everything')
    // the one that is easiest to understand
    expect(rightsIn([on('', 'collMod', 'insert')], 'shop').canChange).toBe('insert on shop.*')
    expect(rightsIn([on('system.js', 'insert'), on('', 'insert')], 'shop').canChange).toBe('insert on shop.*')
  })
  test('a right that nobody here knows, and one for other databases, are told', () => {
    expect(rightsIn([on('', 'find', 'newThing')], 'shop')).toEqual({ canChange: null, warnings: [expect.stringContaining('newThing')] })
    expect(rightsIn([on('', 'find'), { resource: { db: '', collection: '' }, actions: ['find'] }], 'shop').warnings).toEqual([expect.stringContaining('other databases')])
  })
})

test('a set may name only machines beside the one of the settings', () => {
  for (const [host, own] of [['db1.acme.test', 'db1.acme.test'], ['DB2.acme.test', 'db1.acme.test'], ['db-2', 'db-1'], ['10.0.0.1', '10.0.0.1'], ['[::1]', '::1']] as const) expect({ host, own, is: isBeside(host, own) }).toEqual({ host, own, is: true })
  for (const [host, own] of [['evil.test', 'acme.test'], ['db.evil.test', 'db.acme.test'], ['db1.acme.test.evil.test', 'db1.acme.test'], ['10.0.0.2', '10.0.0.1'], ['169.254.169.254', 'db1.acme.test'], ['localhost', 'db1.acme.test'], ['::1', 'db-1']] as const) expect({ host, own, is: isBeside(host, own) }).toEqual({ host, own, is: false })
})
