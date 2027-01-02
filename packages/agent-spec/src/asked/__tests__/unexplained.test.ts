/** What a second made-up company showed (#2519): 1,214 customers where 1,188 are right, because nobody had explained what "X" means, and nothing beside the answer said so. */
import { describe, expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, OVER_TOO, UNEXPLAINED } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const code = (title: string, more: Field = {}): Field => text(title, { maxLength: 2, ...more })
const whole = (title: string, more: Field = {}): Field => ({ type: 'integer', title, agents_may: ['show', 'group', 'add_up'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })

const CUSTOMER = { kunnr: key('Customer number'), name: text('Name'), kdgrp: code('Customer group'), gesperrt: code('Blocked'), loekz: code('Deleted flag'), land: code('Country') }
const KEYS = { eqnr: key('Machine number'), typ: key('Type number') }
const MACHINE = { ...KEYS, bought: text('Bought on', { format: 'date' }), abgdat: whole('Outgoing date') }
const RENTAL = { vnr: key('Contract'), kunnr: key('Customer number'), eqnr: key('Machine number'), status: text('Status'), price: { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] }, begda: text('From', { format: 'date' }) }
interface Given { customer?: Record<string, Field>; machine?: Record<string, Field>; rental?: Record<string, Field>; numbers?: MapForNumbers['numbers']; things?: MapForNumbers['things']; ids?: string[]; links?: MapForNumbers['links'] }
const world = ({ customer, machine, rental, numbers = {}, things = {}, ids, links: more }: Given = {}): Askable => {
  const objects = {
    customer: object('customer', 'erp', ['kunnr'], { ...CUSTOMER, ...customer }), machine: object('machine', 'erp', ['eqnr'], machine ? { ...KEYS, ...machine } : MACHINE), rental: object('rental', 'erp', ['vnr'], { ...RENTAL, ...rental }),
  }
  const links = { a: link('a', 'rental', 'kunnr', 'customer', 'kunnr'), b: link('b', 'rental', 'eqnr', 'machine', 'eqnr'), ...more }
  // one source is asked without the things, as the numbers of an object are
  const across = Object.keys(numbers).length > 0 && Object.keys(things).length === 0 ? undefined : { things: Object.keys(things), connections: ['erp'] }
  return askableOf({ objects, links, numbers, things, matches: {}, examples: {} } as never, ids ?? Object.keys(objects), () => true, ['sales'], across)
}
const all = world()
const said = (query: string, askable = all): string[] => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question.notes.filter((note) => note.startsWith(UNEXPLAINED))
}
const note = (titles: string, of: string): string => `Nobody has explained ${titles} of "${of}", and every row counts here, whatever stands there.`
const CUSTOMERS = note('"Customer group", "Blocked" and "Deleted flag"', 'Customers')
/** Whether a column of this name, title and kind is named when machines are counted. */
const isNamed = (name: string, field: Field): boolean => said('select count(*) from machine', world({ machine: { [name]: field } })).length > 0

describe('a number that looks at none of the codes that nobody explained', () => {
  test('names them, with their titles', () => {
    expect(said('select count(*) from customer')).toEqual([CUSTOMERS])
    expect(said('select land, count(*) from customer group by land having count(*) > 3')).toEqual([CUSTOMERS])
    expect(said('select land from customer group by land having count(*) > 3')).toEqual([CUSTOMERS])
    expect(said('select count(*) from machine')).toEqual([note('"Outgoing date"', 'Machines')])
    // three of them are enough to know where to look
    expect(said('select count(*) from customer', world({ customer: { storno: text('Cancelled') } }))).toEqual([CUSTOMERS])
    expect(said('select sum(price) from rental')).toEqual([note('"Status"', 'Rentals')])
    expect(said('select count(*) from machine', world({ machine: { ...MACHINE, zustand: code('State') } }))).toEqual([note('"Outgoing date" and "State"', 'Machines')])
  })
  test('leaves out what the question looks at, wherever it does', () => {
    const two = note('"Blocked" and "Deleted flag"', 'Customers')
    for (const query of [
      "select count(*) from customer where kdgrp <> 'X'", 'select kdgrp, count(*) from customer group by kdgrp', "select count(*) filter (where kdgrp = 'A') from customer", "select count(*) from customer c where c.kdgrp in ('A', 'B')",
      'select count(distinct kdgrp) from customer', 'select count(*) from customer where "kdgrp" is not null',
    ]) expect([query, said(query)]).toEqual([query, [two]])
    expect(said("select count(*) from customer where kdgrp <> 'X' and loekz <> 'X' and gesperrt = 'N'")).toEqual([])
    // a text that is only looked for names no column
    expect(said("select count(*) from customer where name = 'kdgrp'")).toEqual([CUSTOMERS])
  })
  test('is silent about rows that stand there one by one: whoever reads them sees what is in them', () => {
    expect(said('select name, land from customer')).toEqual([])
    expect(said('select vnr, price from rental order by price desc limit 5')).toEqual([])
  })
  test('speaks of the table that is counted, and not of one that only gives a name to it', () => {
    expect(said('select m.typ, count(*) from rental r join machine m on r.eqnr = m.eqnr group by m.typ')).toEqual([note('"Status"', 'Rentals')])
    expect(said('select m.typ, sum(r.price) from rental r join machine m on r.eqnr = m.eqnr group by m.typ')).toEqual([note('"Status"', 'Rentals')])
    expect(said('select count(distinct r.kunnr), count(distinct c.name) from rental r join customer c on r.kunnr = c.kunnr')).toEqual([note('"Status"', 'Rentals'), CUSTOMERS])
  })
  test('speaks of the rows that only choose others: whoever has an open rental has a cancelled one too', () => {
    const plain = { customer: { ...CUSTOMER, kdgrp: key('Group'), gesperrt: key('B'), loekz: key('D') } }
    const inside = (more = '') => `exists (select 1 from rental r where r.kunnr = c.kunnr${more})`
    for (const query of [`select count(*) from customer c where ${inside()}`, `select name from customer c where not ${inside()}`, `select count(*) from customer c where c.land = 'DE' and ${inside(" and r.begda > '2026-01-01'")}`]) {
      expect([query, said(query, world(plain))]).toEqual([query, [note('"Status"', 'Rentals')]])
    }
    expect(said(`select count(*) from customer c where ${inside(" and r.status <> 'ST'")}`, world(plain))).toEqual([])
    // what is counted comes first, and each table once
    expect(said(`select count(*) from customer c where ${inside()}`)).toEqual([CUSTOMERS, note('"Status"', 'Rentals')])
    expect(said(`select count(*) from customer c where ${inside()} and not ${inside(" and r.begda > '2026-01-01'")}`, world(plain))).toEqual([note('"Status"', 'Rentals')])
  })
  test('speaks of two tables at most', () => {
    const query = 'select count(distinct r.vnr), count(distinct c.name), count(distinct m.bought) from rental r join customer c on r.kunnr = c.kunnr join machine m on r.eqnr = m.eqnr'
    expect(said(query)).toEqual([note('"Status"', 'Rentals'), CUSTOMERS])
  })
})

describe('a number of the company', () => {
  const rentals = (more: object) => world({ numbers: { rentals: number('rentals', { title: 'Rentals', object: 'rental', ...more }) } })
  test('says nothing of what it decides itself', () => {
    expect(said('select rentals from rental', rentals({}))).toEqual([note('"Status"', 'Rentals')])
    expect(said('select rentals from rental', rentals({ where: 'status != "ST"' }))).toEqual([])
    expect(said('select rentals from rental', rentals({ formula: 'sum(price, status == "AK")', unit: 'EUR' }))).toEqual([])
    // a value is no column
    expect(said('select rentals from rental', rentals({ where: 'vnr != "status"' }))).toEqual([note('"Status"', 'Rentals')])
  })
  test('over a thing says it of the table that it counts', () => {
    const things = { machine: thing('machine', { erp: { object: 'machine', key: 'eqnr' } }) } as MapForNumbers['things']
    const over = world({ things, numbers: { machines: number('machines', { title: 'Machines', thing: 'machine' }) } })
    expect(said('select machines from machine', over)).toEqual([note('"Outgoing date"', 'Machines')])
    expect(said('select machines from machine where abgdat = 0', over)).toEqual([])
    // a number of other numbers looks at what they look at
    const ofOthers = (where: string) => world({ things, numbers: {
      machines: number('machines', { title: 'Machines', thing: 'machine', where }), pairs: number('pairs', { title: 'Pairs', thing: 'machine', formula: 'machines / 2' }),
    } })
    expect(said('select pairs from machine', ofOthers('abgdat == 0'))).toEqual([])
    expect(said('select pairs from machine', ofOthers('typ != "x"'))).toEqual([note('"Outgoing date"', 'Machines')])
    expect(said('select machines from machine', world({ things, numbers: { machines: number('machines', { title: 'Machines', thing: 'machine', formula: 'count(abgdat == 0)' }) } }))).toEqual([])
    // only the thing can be asked, and not the table below it
    const alone = world({ things: { lift: thing('lift', { erp: { object: 'machine', key: 'eqnr' } }) }, numbers: { lifts: number('lifts', { title: 'Lifts', thing: 'lift' }) }, ids: [] })
    expect(alone.tables.map(({ id }) => id)).toEqual(['lift'])
    expect(said('select lifts from lift', alone)).toEqual([note('"Outgoing date"', 'Machines')])
  })
})

describe('a column is named', () => {
  test('when it is a short code, whatever it is called', () => {
    for (const field of [code('Art'), text('Art', { maxLength: 1 }), text('Art', { maxLength: 3 }), text('Art', { enum: ['R', 'G'] })]) expect([field, isNamed('art', field)]).toEqual([field, true])
    for (const field of [text('Art', { maxLength: 4 }), text('Art'), text('Art', { enum: ['R'] }), text('Art', { enum: ['invoice', 'credit note'] }), text('Art', { enum: ['R', 'credit note'] })]) expect([field, isNamed('art', field)]).toEqual([field, false])
  })
  test('when it says how far something is, or that it does not count', () => {
    for (const name of ['status', 'order_state', 'orderState', 'STATUS_2', 'zustand', 'is_deleted', 'loekz', 'cancelled', 'canceled', 'storno', 'gesperrt', 'inactive', 'kennzeichen', 'geloescht', 'gelöscht', 'flag', 'estado', 'supprimé', 'anulada']) {
      expect([name, isNamed(name.replaceAll(/[^\w]/g, '_'), text(name))]).toEqual([name, true])
      expect([name, isNamed('zz', text(`The ${name.replaceAll('_', ' ')}`))]).toEqual([name, true])
    }
    // the words stand in others
    for (const name of ['statement', 'estate', 'contest', 'validity', 'latest', 'flagship', 'blockchain', 'remark']) expect([name, isNamed(name, text(name))]).toEqual([name, false])
  })
  test('when it is the day on which something left, and not any other day', () => {
    for (const name of ['deleted_on', 'left_on', 'abgdat', 'disposal_date', 'terminated_at', 'austritt', 'retired_on']) for (const field of [whole(name), text(name, { format: 'date' }), text(name, { format: 'date-time' })]) expect([name, field['format'], isNamed(name, field)]).toEqual([name, field['format'], true])
    expect(isNamed('sent', text('Left our house on', { format: 'date' }))).toBe(false)
    expect(isNamed('sent', text('Left on', { format: 'date' }))).toBe(true)
    for (const name of ['created_on', 'end_date', 'closed_on', 'paid_on', 'due_on', 'sent_on']) for (const field of [whole(name), text(name, { format: 'date' })]) expect([name, isNamed(name, field)]).toEqual([name, false])
    expect(isNamed('active', whole('Active'))).toBe(false)
  })
  test('and not when it has been explained, or its values say it themselves', () => {
    expect(isNamed('status', text('Status', { description: 'AN is offered, ST is cancelled.' }))).toBe(false)
    expect(isNamed('status', text('Status', { enum: ['open', 'cancelled'] }))).toBe(false)
    expect(isNamed('status', text('Status', { enum: ['AN', 'AK', 'ST'] }))).toBe(true)
    expect(isNamed('status', text('Status', { enum: ['AN', 'AK', 'ST'], value_words: [{ word: 'cancelled', values: ['ST'] }] }))).toBe(false)
    expect(isNamed('is_test', { type: 'boolean', title: 'Test', agents_may: ['show', 'group'] })).toBe(false)
  })
  test('and not when everybody knows its codes', () => {
    for (const name of ['land', 'country_code', 'currency', 'waers', 'language', 'uom', 'region', 'anrede']) expect([name, isNamed(name, code(name))]).toEqual([name, false])
    // the state where somebody lives, and the one in which an order is
    expect(isNamed('state', code('State'))).toBe(true)
    expect(said('select count(*) from machine', world({ machine: { state: code('State'), zip: text('Zip') } }))).toEqual([])
    expect(said('select count(*) from machine', world({ machine: { state: code('State'), 'ort': text('Site') } }))).toEqual([])
  })
  test('and not when it leads to another table, is the key, is about a person, or may not be seen', () => {
    expect(isNamed('art', code('Art', { agents_may: ['show', 'group', 'join'] }))).toBe(false)
    expect(isNamed('art', code('Art', { agents_may: 'never' }))).toBe(false)
    expect(isNamed('art', code('Art', { agents_may: ['group'] }))).toBe(false)
    expect(isNamed('art', code('Art', { personal: true }))).toBe(false)
    expect(said('select count(*) from rental', world({ rental: { vnr: code('Contract'), status: text('State', { description: 'AN is offered.' }) } }))).toEqual([])
    // it says to what a row leads, and not whether it counts
    const ofTwo = { c: { ...link('c', 'machine', 'typ', 'customer', 'kunnr'), when: { field: 'art', equals: 'K' } } } as MapForNumbers['links']
    expect(said('select count(*) from machine', world({ machine: { art: code('Art') }, links: ofTwo }))).toEqual([])
    expect(isNamed('internal_price', { type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] })).toBe(false)
  })
})

describe('the day of an end that the map explains, and nobody looked at', () => {
  const END = { abgdat: text('Disposal date', { format: 'date', description: 'The day on which the machine was sold.' }) }
  const over = (query: string, machine: Record<string, Field> = { ...MACHINE, ...END }, more: Given = {}): string[] => {
    const askable = world({ ...more, machine })
    const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
    if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
    return found.question.notes.filter((note) => note.endsWith(OVER_TOO))
  }
  const NOTE = ['"Disposal date" of "Machines" says which ones are gone or over, and they count here too.']
  test('is named when everything is counted that there ever was', () => {
    for (const query of ['select count(*) from machine', 'select typ, count(*) from machine group by typ', "select count(*) from machine where typ = 'A'"]) expect([query, over(query), said(query, world({ machine: { ...MACHINE, ...END } }))]).toEqual([query, NOTE, []])
    expect(over('select count(*) from machine where abgdat = 0', { ...MACHINE, abgdat: whole('Outgoing date', { description: '0: still there.' }) })).toEqual([])
    expect(over('select count(*) from machine', { ...MACHINE, abgdat: whole('Outgoing date', { description: '0: still there.' }) })).toEqual(['"Outgoing date" of "Machines" says which ones are gone or over, and they count here too.'])
  })
  test('and not when the query looks there, or names a time: of those bought in 2025 some are gone by now, and they count', () => {
    for (const query of ['select count(*) from machine where abgdat is null', 'select count(*) from machine where bought is null', 'select count(distinct m.typ) from rental r join machine m on r.eqnr = m.eqnr where r.begda <= today()', "select count(*) from machine where bought < '2026-01-01'", "select count(*) from machine where during(bought, '2025')", 'select count(*) from machine where days_between(bought, today()) < 30', 'select eqnr from machine',
      'select count(*) from machine m where exists (select 1 from rental r where r.eqnr = m.eqnr)',
      "select count(distinct m.typ) from rental r join machine m on r.eqnr = m.eqnr where r.begda <= '2026-12-31'", 'select r.vnr from rental r join machine m on r.eqnr = m.eqnr group by r.vnr having max(r.price) > count(distinct m.typ)',
    ]) expect([query, over(query)]).toEqual([query, []])
  })
  test('and not of a table that only gives a name to what is counted', () => {
    expect(over('select m.typ, count(*) from rental r join machine m on r.eqnr = m.eqnr group by m.typ')).toEqual([])
  })
  test('and not when nobody has explained it, which is said already, or it is no end', () => {
    expect(over('select count(*) from machine', { ...MACHINE, abgdat: text('Disposal date', { format: 'date' }) })).toEqual([])
    for (const field of Array.of<Record<string, Field>>({ bought: text('Bought on', { format: 'date', description: 'x' }) }, { abgdat: text('Disposal date', { format: 'date', description: 'x', agents_may: 'never' }) }, { abgdat: text('Disposal', { description: 'x' }) }, { abgdat: text('Disposal date', { format: 'date', description: 'x', personal: true }) })) {
      expect([field, over('select count(*) from machine', field)]).toEqual([field, []])
    }
  })
  test('and not when a number of the company decides it', () => {
    const numbers = { stock: number('stock', { title: 'In stock', object: 'machine', where: 'is_missing(abgdat)' }), machines: number('machines', { title: 'Machines', object: 'machine' }) }
    expect(over('select stock from machine', { ...MACHINE, ...END }, { numbers })).toEqual([])
    expect(over('select machines from machine', { ...MACHINE, ...END }, { numbers })).toEqual(NOTE)
  })
})
