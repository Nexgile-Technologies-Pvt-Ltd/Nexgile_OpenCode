/** What a second made-up company showed (#2519): 1,214 customers where 1,188 are right, because nobody had explained what "X" means, and nothing beside the answer said so. */
import { describe, expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, LOOKS_PAST, looksPast, OVER_TOO, UNEXPLAINED, withValues } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const code = (title: string, more: Field = {}): Field => text(title, { maxLength: 2, ...more })
const whole = (title: string, more: Field = {}): Field => ({ type: 'integer', title, agents_may: ['show', 'group', 'add_up'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })

const CUSTOMER = { kunnr: key('Customer number'), name: text('Name'), kdgrp: code('Customer group'), gesperrt: code('Blocked'), loekz: code('Deleted flag'), land: code('Country') }
const KEYS = { eqnr: key('Machine number'), typ: key('Type number') }
const MACHINE = { ...KEYS, bought: text('Bought on', { format: 'date' }), abgdat: whole('Outgoing date') }
const RENTAL = { vnr: key('Contract'), kunnr: key('Customer number'), eqnr: key('Machine number'), status: text('Status'), price: { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] }, begda: text('From', { format: 'date' }) }
interface Given { customer?: Record<string, Field>; machine?: Record<string, Field>; rental?: Record<string, Field>; numbers?: MapForNumbers['numbers']; things?: MapForNumbers['things']; ids?: string[]; links?: MapForNumbers['links']; title?: string; also?: string[]; others?: Record<string, ReturnType<typeof object>> }
const called = (one: ReturnType<typeof object>, title = one.title, also?: string[]) => ({ ...one, title, questions: { ...one.questions!, ...(also && { also }) } })
const world = ({ customer, machine, rental, numbers = {}, things = {}, ids, links: more, title, also, others }: Given = {}): Askable => {
  const objects = {
    customer: object('customer', 'erp', ['kunnr'], { ...CUSTOMER, ...customer }), machine: object('machine', 'erp', ['eqnr'], machine ? { ...KEYS, ...machine } : MACHINE), rental: called(object('rental', 'erp', ['vnr'], { ...RENTAL, ...rental }), title, also), ...others,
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
    // nearly every table of customers has a town and a status
    for (const name of ['status', 'statut', 'zustand', 'stage']) expect([name, said('select count(*) from machine', world({ machine: { [name]: code('Cust. st.'), town: text('Town'), zip: text('Zip') } }))]).toEqual([name, [note('"Cust. st."', 'Machines')]])
    expect(said('select count(*) from machine', world({ machine: { state: code('Status'), town: text('Town') } }))).toEqual([note('"Status"', 'Machines')])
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

describe('a code that somebody explained, and nobody looked there', () => {
  const STATE = { status: text('Status', { description: 'AK: active. ST: cancelled, the machine never went out.' }) }
  const found = (query: string, given: Given = { rental: STATE }) => {
    const askable = world(given)
    const checked = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
    if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
    const all = looksPast(query, checked.question, askable)
    expect(checked.question.notes.filter((one) => one.includes(LOOKS_PAST))).toEqual(all.map(({ note: one }) => one))
    return all
  }
  const past = (query: string, given?: Given): string[] => found(query, given).map(({ note: one }) => one)
  const NOTE = `The map says of "Status" of "Rentals": "AK: active. ST: cancelled, the machine never went out." ${LOOKS_PAST}.`
  test('is said with the explanation when rows are counted or added up, whatever time is asked for', () => {
    for (const query of ['select count(*) from rental', "select count(*) from rental where during(begda, '2026')", 'select sum(price) from rental', 'select m.typ, count(*) from rental r join machine m on r.eqnr = m.eqnr group by m.typ', 'select count(*) from machine m where exists (select 1 from rental r where r.eqnr = m.eqnr)']) {
      expect([query, past(query)]).toEqual([query, [NOTE]])
    }
    // also beside an address: no state of an address is cancelled, and "SP: São Paulo" is one
    expect(past('select count(*) from rental', { rental: { ...STATE, town: text('Town') } })).toEqual([NOTE])
    expect(past('select count(*) from rental', { rental: { status: text('x', { agents_may: 'never' }), state: text('State', { description: 'ST: cancelled.' }), town: text('Town') } })).toEqual([`The map says of "State" of "Rentals": "ST: cancelled." ${LOOKS_PAST}.`])
    expect(past('select count(*) from rental', { rental: { status: text('x', { agents_may: 'never' }), state: text('State', { description: 'SP: São Paulo, RJ: Rio de Janeiro.' }), town: text('Town') } })).toEqual([])
    // somebody can also have given words to its values
    const words = { value_words: [{ word: 'active', values: ['AK', 'AL'] }, { word: 'cancelled', values: ['ST'] }] }
    expect(past('select count(*) from rental', { rental: { status: text('Status', words) } })).toEqual([NOTE.replace(/"AK.*out\."/, '"AK, AL: active; ST: cancelled."')])
    expect(past('select count(*) from rental', { rental: { status: text('Status', { ...words, description: 'How far it is.' }) } })).toEqual([NOTE.replace(/"AK.*out\."/, '"How far it is. AK, AL: active; ST: cancelled."')])
    // nobody has explained it: that is another sentence
    expect([past('select count(*) from rental', {}), said('select count(*) from rental', world({ rental: STATE }))]).toEqual([[], []])
  })
  test('and not of the contract to which a line of the invoice leads, when the line only says which machine it is for', () => {
    const amount = { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] }
    const given: Given = {
      rental: STATE,
      others: {
        invoice: object('invoice', 'erp', ['no'], { no: key('Number'), kunnr: key('Customer number'), net: amount, paid: text('State', { description: 'V: void' }) }), 'invoice-line': object('invoice-line', 'erp', ['no', 'pos'], { no: key('Number'), pos: whole('Position', { agents_may: ['show', 'join'] }), vnr: key('Contract') }),
        trip: object('trip', 'erp', ['trip'], { trip: key('Trip'), vnr: key('Contract'), state: text('State', { description: 'X: cancelled' }) }),
      },
      links: { c: link('c', 'invoice-line', 'no', 'invoice', 'no'), d: link('d', 'invoice-line', 'vnr', 'rental', 'vnr'), e: link('e', 'invoice', 'kunnr', 'customer', 'kunnr'), f: link('f', 'trip', 'vnr', 'rental', 'vnr') },
    }
    const byLine = (counts: string, more = ''): string => `select ${counts} from invoice i where i.paid <> 'V' and exists (select 1 from invoice_line l join rental r on l.vnr = r.vnr${more} join machine m on r.eqnr = m.eqnr where l.no = i.no and m.typ = 'A')`
    expect([past(byLine('sum(net)'), given), past(byLine('count(*)'), given)]).toEqual([[], []])
    // of a trip of this contract something was looked for, and a cancelled one is none
    expect(past(byLine('sum(net)', ' join trip t on t.vnr = r.vnr'), given)).toEqual([`The map says of "State" of "${given.others!.trip!.title}": "X: cancelled" ${LOOKS_PAST}.`])
    // whoever has a contract has none when it was cancelled, whatever is counted of them
    const ofCustomers = "from customer c where exists (select 1 from rental r join machine m on r.eqnr = m.eqnr where r.kunnr = c.kunnr and m.typ = 'A')"
    expect(past(`select count(*) ${ofCustomers}`, given)).toEqual([NOTE])
    expect(past("select sum(i.net) from invoice i join customer c on i.kunnr = c.kunnr where exists (select 1 from rental r where r.kunnr = c.kunnr) and i.paid <> 'V'", given)).toEqual([NOTE])
    expect(past(`select count(*) ${ofCustomers}`, { ...given, machine: { zustand: text('State', { description: 'X: scrapped' }) } })).toEqual([NOTE, `The map says of "State" of "Machines": "X: scrapped" ${LOOKS_PAST}.`])
    // a contract with an invoice: a void one is none
    expect(past("select count(*) from rental r where r.status = 'AK' and exists (select 1 from invoice_line l join invoice i on l.no = i.no where l.vnr = r.vnr)", given)).toEqual([`The map says of "State" of "${given.others!.invoice!.title}": "V: void" ${LOOKS_PAST}.`])
    // and the line of an invoice that is not counted leads to what is looked for
    expect(past("select count(*) from invoice_line l where exists (select 1 from rental r where r.vnr = l.vnr)", given)).toEqual([NOTE])
  })
  test('and not when the query looks there, only takes a name from there, or asks for the rows themselves', () => {
    for (const query of ["select count(*) from rental where status <> 'ST'", 'select status, count(*) from rental group by status', 'select vnr from rental', 'select count(*) from machine']) expect([query, past(query)]).toEqual([query, []])
  })
  test('and only of a column that can say which rows count, and that may be shown', () => {
    const of = (name: string, field: Field): boolean => past('select count(*) from customer', { customer: { kdgrp: text('Group', { agents_may: 'never' }), gesperrt: text('x', { agents_may: 'never' }), loekz: text('x', { agents_may: 'never' }), [name]: field } }).length > 0
    for (const field of [code('Group', { description: 'X: no customer.' }), text('Stage', { description: 'x: void' }), text('Deleted', { description: 'x' }), code('Sort', { enum: ['A', 'X'], description: 'X: a test' })]) expect([field, of('zz', field)]).toEqual([field, true])
    for (const field of [text('Remark', { description: 'X: no customer.' }), code('Country', { description: 'X: no country.' }), code('Group', { description: 'X: no customer.', personal: true }), code('Group', { description: 'X: no customer.', agents_may: 'never' }), { type: 'boolean', title: 'Test', description: 'These count nowhere.', agents_may: ['show', 'group'] }]) expect([field, of('zz', field)]).toEqual([field, false])
  })
  test('only when the explanation says of some rows that they are not what they look like', () => {
    const says = (description: string, of = code('Kind')): boolean => past('select count(*) from rental', { rental: { status: text('x', { agents_may: 'never' }), art: { ...of, description } as Field } }).length > 0
    for (const one of [
      'R: an invoice. G: a credit note, its amount is taken off.', 'J: cancelled, it does not count. N: it counts.', 'X is an own branch of the company.', 'AN: an offer, no contract yet.', 'T: a test order', 'Z: entered by mistake', 'P: not a rental', 'O: no longer in the house', 'I: internal', 'V: this one doesn’t count',
      'X: gelöscht', 'S: storniert', 'X: eine eigene Niederlassung', 'D: nicht mitgezählt', 'G: Gutschrift, wird abgezogen', 'A: Angebot', 'I: interner Auftrag', 'F: versehentlich angelegt', 'D: zählt nicht mit',
      'X : supprimé', 'A : annulée', 'D : devis', 'V : avoir', 'P : n’est plus dans la maison', 'N : ne compte pas', 'X: eliminado', 'A: anulada', 'P: presupuesto', 'N: nunca cuenta', 'N: no cuenta', 'X: annullato', 'N: non conta', 'B: bozza', 'X: excluído', 'N: não conta', 'O: orçamento',
      'X: 取消', 'X: 削除済み', 'N: 数えない', 'X: 취소됨', 'X: 고객이 아님', 'X: 已删除', 'X: 不计算',
    ]) expect([one, says(one)]).toEqual([one, true])
    for (const one of [
      '10: web, 20: shop, 30: phone', 'A: open. B: done.', 'N: new, P: packed, S: sent', '1: yes, 0: no', 'J: ja, N: nein', 'Y: yes N: no', 'S: small, M: medium', 'K: Kauf, M: Miete', 'E: Einzelhandel, G: Großhandel', 'O: oui, N: non', 'S: sí, N: no', 'S: sim, N: não', 'WA: washer, NO: Norway', 'J: the customer is blocked and rents nothing for now. It is still a customer. N: not blocked.', 'X: gesperrt', 'X : bloqué', 'W: Internet', 'I: international', 'C: credit card', 'NF: non food', '05: Mai', 'N: no tax', 'N : ne paie pas de taxe', 'E: eigene Abholung', 'The sort of the order, as the shop writes it.', 'C: counter, N: notebook',
      'F: facture', 'V: venta', 'V: vendita', 'W: ウェブ、S: 店舗', 'W: 웹, S: 매장', 'W: 网店, S: 门店', 'Y: 예, N: 아니요', 'Y: 是, N: 不是', 'Y: はい、N: いいえ',
    ]) expect([one, says(one)]).toEqual([one, false])
    // "no customer" is said against a row of the customers, and "no tax" against none
    const against = (title: string, description: string, also?: string[]): boolean => past('select count(*) from rental', { rental: { status: text('x', { agents_may: 'never' }), art: { ...code('Kind'), description } as Field }, title, also }).length > 0
    for (const [title, one, is] of [
      ['Customers', 'X: no customer', true], ['Customers', 'P: not a real customer', true], ['Customers', 'N: no tax', false], ['Rental contract', 'AN: no contract yet', true], ['Kundenstamm', 'X: kein Kunde, sondern wir', true], ['Kunden', 'X: kein echter Kunde', true], ['Kunden', 'S: keine Steuer', false],
      ['Clients', 'X: n’est pas un client', true], ['Clients', 'N: pas de taxe', false], ['Clientes', 'X: no es un cliente', true], ['Clientes', 'X: ningún cliente', true], ['Clienti', 'X: non è un cliente', true], ['Clientes', 'X: não é um cliente', true], ['Clientes', 'S: sem imposto', false], ['Customers', 'no, customer pays', false], ['Customers', 'C: a casino customer', false],
    ] as const) expect([title, one, against(title, one)]).toEqual([title, one, is])
    // also by the name of the table in the map, here "rental", and by its other names
    expect([against('Vorgang', 'X: no rental'), against('Vorgang', 'X: no lease'), against('Vorgang', 'X: no lease', ['Lease'])]).toEqual([true, false, true])
    // the name of the column says it, and the explanation only which code it is
    expect([says('X', text('Storniert')), says('X', text('Zustand')), says('X', text('State of cancellation'))]).toEqual([true, false, true])
  })
  test('of a table with many such columns three are named, and the name of a column can say it where its title does not', () => {
    const four = Object.fromEntries(['a1', 'a2', 'a3', 'a4'].map((name) => [name, code(`Mark ${name}`, { description: 'X: no rental.' })]))
    expect(past('select count(*) from rental', { rental: { status: text('x', { agents_may: 'never' }), ...four } }).map((one) => one.slice(17, 24))).toEqual(['Mark a1', 'Mark a2', 'Mark a3'])
    const hidden = { kdgrp: text('Group', { agents_may: 'never' }), gesperrt: text('x', { agents_may: 'never' }), loekz: text('x', { agents_may: 'never' }) }
    expect(past('select count(*) from customer', { customer: { ...hidden, is_void: text('Kz', { description: 'X' }) } })).toEqual([`The map says of "Kz" of "Customers": "X" ${LOOKS_PAST}.`])
    // what nobody has explained is said in the other sentence, and not in this one
    expect(past('select count(*) from customer', {})).toEqual([])
  })
  test('count(*) counts the rows of the table that has several for each row of the others', () => {
    const land = { ...KEYS, kunnr: key('Customer number') }
    const both = { rental: STATE, machine: land, links: { c: link('c', 'machine', 'kunnr', 'customer', 'kunnr') } }
    const rows = 'from customer c join machine m on m.kunnr = c.kunnr join rental r on r.eqnr = m.eqnr'
    expect(past(`select count(*) ${rows}`, both)).toEqual([NOTE])
    // the same link, written from the other side: a machine has many rentals, and a rental one machine
    const turned = { rental: STATE, links: { b: { ...link('b', 'machine', 'eqnr', 'rental', 'eqnr'), many: 'to' as const } } }
    for (const from of ['rental r join machine m on m.eqnr = r.eqnr', 'machine m join rental r on m.eqnr = r.eqnr']) expect([from, past(`select count(*) from ${from}`, turned)]).toEqual([from, [NOTE]])
    const state = { machine: { zustand: text('Zustand', { description: 'V: verschrottet' }) }, rental: { status: text('x', { agents_may: 'never' }) } }
    for (const from of ['rental r join machine m on m.eqnr = r.eqnr', 'machine m join rental r on m.eqnr = r.eqnr']) expect([from, past(`select count(*) from ${from}`, { ...state, links: turned.links })]).toEqual([from, []])
  })
  test('beside a number of the company as well, unless it says something of this column itself, or looks there', () => {
    const of = (more: object) => ({ rental: STATE, numbers: { rentals: number('rentals', { title: 'Rentals', object: 'rental', ...more }) } })
    const query = 'select rentals from rental'
    expect(found(query, of({})).map(({ note: one, values }) => [one, values?.where])).toEqual([[NOTE, null]])
    for (const more of [{ where: 'status != "ST"' }, { description: 'All contracts, whatever their status is.' }, { title: 'Rentals of every status' }, { description: 'The Status does not matter.' }]) expect([more, past(query, of(more))]).toEqual([more, []])
    // by the name of the column, which is another word than its title
    const named = { rental: { status: text('x', { agents_may: 'never' }), aufstat: STATE.status } }
    expect([{ description: 'Whatever its AUFSTAT says.' }, { description: 'Whatever its status is.' }, {}].map((more) => past(query, { ...named, numbers: of(more).numbers }))).toEqual([[], [], [NOTE]])
    for (const more of [{ description: 'Statuses of old.' }, { description: 'Contracts.' }]) expect([more, past(query, of(more))]).toEqual([more, [NOTE]])
    // the rows that are looked for beside a number have no conditions of their own
    const beside = { rental: STATE, things: { lift: thing('lift', { erp: { object: 'machine', key: 'eqnr' } }) }, numbers: { machines: number('machines', { title: 'Machines', object: 'machine' }) } }
    expect(past('select machines from machine where exists (select 1 from rental r where r.eqnr = machine.eqnr)', beside)).toEqual([NOTE])
  })
  test('and not when most numbers leave these rows out, which is said already', () => {
    const alike = Object.fromEntries(['a1', 'a2', 'a3'].map((id) => [id, number(id, { title: id, object: 'rental', where: 'status != "ST"' })]))
    expect(past('select count(*) from rental', { rental: STATE, numbers: alike })).toEqual([])
  })
  test('the source is asked for the same rows by that column, and its counts stand in the sentence', () => {
    const [one] = found("select count(*) as n from machine m join rental r on r.eqnr = m.eqnr where m.typ = 'A' and during(r.begda, '2026') order by 1 limit 7")
    const same = checkQuestion("select r.status as value, count(*) as n from machine m join rental r on r.eqnr = m.eqnr where m.typ = 'A' and during(r.begda, '2026') group by r.status order by count(*) desc limit 6", world({ rental: STATE }), { today: '2026-12-31', limit: 6 })
    const plain = (question: unknown): unknown => JSON.parse(JSON.stringify(question, (name, value) => (['from', 'to'].includes(name) && typeof value === 'number' ? undefined : name === 'periods' || name === 'notes' ? undefined : value)))
    expect(same.ok && plain(same.question)).toEqual(plain(one!.values))
    // only the rows that one of the columns takes
    const those = (query: string): unknown => plain(found(query)[0]!.values?.where)
    const where = (query: string): unknown => { const checked = checkQuestion(`select count(*) from rental where ${query}`, world({ rental: STATE }), { today: '2026-12-31', limit: 6 }); return checked.ok && plain(checked.question.where) }
    const [CHEAP, DEAR] = ['price < 10', 'price > 90']
    expect(those(`select count(*) filter (where ${CHEAP}) from rental`)).toEqual(where(CHEAP))
    expect(those(`select count(*) filter (where ${CHEAP}) as a, sum(price) filter (where ${DEAR}) as b from rental where vnr <> '5'`)).toEqual(where(`vnr <> '5' and (${CHEAP} or ${DEAR})`))
    expect(those(`select count(*) filter (where ${CHEAP}) as a, sum(price) as b, count(*) as c from rental`)).toBeNull()
    expect(those(`select count(*) filter (where ${CHEAP}) * 100 / count(*) as share from rental`)).toBeNull()
    expect(withValues(one!, [['BE', '700'], ['ST', '95'], [null, '3']])).toBe(`${NOTE.slice(0, -1)}: "BE" 700 and "ST" 95.`)
    expect(withValues(one!, [['BE', '7']])).toBe(`${NOTE.slice(0, -1)}: "BE" 7.`)
    expect(withValues(one!, Array.from({ length: 6 }, (_, at) => [`S${at}`, '1']))).toBe(`${NOTE.slice(0, -1)}: "S0" 1, "S1" 1, "S2" 1, "S3" 1 and "S4" 1.`)
    // nothing stands there in any of these rows
    for (const rows of [[], [[null, '12']], [['  ', '12']]]) expect([rows, withValues(one!, rows)]).toEqual([rows, null])
    // the rows that another table chooses are chosen here too, and a number of several sources is no question to one of them
    expect(found("select count(*) from rental r where exists (select 1 from machine m where m.eqnr = r.eqnr and m.typ = 'A')")[0]!.values!.chosen).toHaveLength(1)
    const lifts = { rental: STATE, things: { lift: thing('lift', { erp: { object: 'rental', key: 'vnr' } }) }, numbers: { lifts: number('lifts', { title: 'Lifts', thing: 'lift' }) } }
    expect(found('select lifts from lift', lifts).map(({ note, values }) => [note, values])).toEqual([[NOTE, null]])
    const two = { rental: STATE, things: { lift: thing('lift', { erp: { object: 'machine', key: 'eqnr' } }) }, numbers: { lifts: number('lifts', { title: 'Lifts', thing: 'lift' }), rentals: number('rentals', { title: 'Rentals', object: 'rental' }) } }
    expect(found('select rentals, lifts from rental r join lift l on l.eqnr = r.eqnr', two).map(({ note, values }) => [note, values])).toEqual([[NOTE, null]])
    // what is only looked for is counted by no such question, and what nobody may group by neither
    expect(found('select count(*) from machine m where exists (select 1 from rental r where r.eqnr = m.eqnr)')[0]!.values).toBeNull()
    expect(found('select count(*) from rental', { rental: { status: text('Status', { description: 'x: void', agents_may: ['show'] }) } })[0]!.values).toBeNull()
  })
  test('a long explanation is cut, and one over several lines is one line', () => {
    const [one] = past('select count(*) from rental', { rental: { status: text('Status', { description: `AK:\n  active. ${'x'.repeat(400)} ST: cancelled.` }) } })
    expect([one!.includes('"AK: active. xxx'), one!.includes('x…" Nothing'), one!.length < 420]).toEqual([true, true, true])
  })
})
