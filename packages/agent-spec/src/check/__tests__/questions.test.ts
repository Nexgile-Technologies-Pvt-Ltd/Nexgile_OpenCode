/** What the tables that agents are asked about say together: names, words with two meanings, links, and mistakes in conditions and formulas. */
import { describe, expect, test } from 'bun:test'
import { copy, swap, write, type Change } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { changed, codes, found, good } from './helpers.ts'

const ORDER = 'ontology/objects/order.yaml'
const CUSTOMER = 'ontology/objects/customer.yaml'
const TURNOVER = 'ontology/numbers/turnover.yaml'
const formula = (text: string) => swap(TURNOVER, 'formula: sum(net_amount)', `formula: ${text}`)
const REGION = 'where: region == "DE"'

test('the example has no finding', () => {
  expect(checkPackage(good('sales'))).toEqual({ ok: true, findings: [], rest: 0, errors: 0, warnings: 0 })
})

describe('names', () => {
  test('a number names an object that is there', () => {
    const [one, ...others] = found('sales', swap(TURNOVER, 'object: order', 'object: ordr'))
    expect(others).toEqual([])
    expect(one).toMatchObject({ code: 'UNKNOWN_NAME', file: TURNOVER, path: ['object'], severity: 'error', message: 'There is no object "ordr" in this package. Did you mean "order"?' })
  })

  test('a table names a connection that is there, and that is a database', () => {
    expect(codes('sales', swap(ORDER, 'connection: warehouse', 'connection: warehose'))).toEqual([`UNKNOWN_NAME ${ORDER} questions.connection`])
    const [one, ...others] = found('sales', swap('connections.yaml', 'kind: sql', 'kind: http'))
    expect([one?.code, one?.message, others.length]).toEqual(['WRONG_CONNECTION', 'Agents are asked about tables of a database or of this package, and the connection "warehouse" is of the kind "http".', 2])
  })

  test('a formula and a condition name columns that are there', () => {
    expect(found('sales', formula('sum(net_amout)')).map(({ code, message, fix }) => [code, message, fix])).toEqual([['unknown_field', 'This table has no column "net_amout". Did you mean "net_amount"?', `At "formula" in ${TURNOVER}: write "net_amount".`]])
    expect(codes('sales', swap(ORDER, REGION, 'where: county == "DE"'))).toEqual([`unknown_field ${ORDER} questions.rows[0].where`])
    // the column has gone: each number and each role that names it says so
    const gone = found('sales', swap(ORDER, '  state: { type: string, enum: [open, shipped, cancelled], title: State, column: st, agents_may: [show, group] }\n', ''))
    expect(gone.map(({ code, file }) => `${code} ${file}`)).toEqual(['unknown_field ontology/numbers/orders-on-time.yaml', `unknown_field ${TURNOVER}`])
  })

  test('a mistake in the object is said once, and not for each number again', () => {
    expect(codes('sales', swap(ORDER, 'key: [order_no]', 'key: [order_nr]'))).toEqual([`wrong_value ${ORDER} key[0]`])
  })
})

describe('what cannot be worked out', () => {
  test('a formula that cannot be added up is an error with its line', () => {
    const [one, ...others] = found('sales', formula('sum(region)'), swap(TURNOVER, 'unit: EUR\n', ''))
    expect(others).toEqual([])
    expect(one).toMatchObject({ code: 'wrong_type', severity: 'error', file: TURNOVER, line: 5, message: '"region" is no number, so it cannot be added up.' })
    expect(checkPackage(changed('sales', formula('sum(region)'))).ok).toBeFalse()
  })

  test('a column marked "never" cannot get into a number', () => {
    const never = found('sales', swap(ORDER, 'column: net_amt, agents_may: [show, add_up]', 'column: net_amt, agents_may: never'))
    expect(never.map(({ code, file, message }) => [code, file, message.split(',')[0]])).toEqual([['not_allowed', TURNOVER, 'Agents may never use "net_amount"']])
  })

  test('the fix of every finding says what to write', () => {
    const wrong = ['sum(net_amount, region)', 'net_amount', 'sum(sum(pieces))', 'len(region)', 'sum(pieces) > 1', 'count(region)', 'sum(pieces', 'sum(order.pieces)', 'sum(${input.pieces})', 'sum(bank_account)', 'sum(net_amount) / 0', '']
    for (const text of wrong) {
      const all = found('sales', formula(JSON.stringify(text)), swap(TURNOVER, 'unit: EUR\n', ''))
      expect([text, all.length > 0]).toEqual([text, true])
      for (const { fix, message } of all) expect([text, `${message} ${fix}`]).toEqual([text, expect.not.stringMatching(/undefined|\[object|steps\.<id>/)])
    }
  })
})

describe('what nobody can ask', () => {
  test('no field says what agents may do', () => {
    const files = new Map(good('sales'))
    const text = new TextDecoder().decode(files.get(CUSTOMER)).replace(/,? ?agents_may: \[[^\]]*\]/g, '').replace(/^\s*agents_may: .*\n/gm, '').replace(/^\s*\n/gm, '')
    files.set(CUSTOMER, new TextEncoder().encode(text))
    const all = checkPackage(files).findings.filter(({ file }) => file === CUSTOMER)
    expect(all.map(({ code, path }) => `${code} ${path.join('.')}`)).toEqual(['TABLE_ANSWERS_NOTHING fields'])
  })
})

describe('words with two meanings', () => {
  const words = (...changes: readonly [Change, ...Change[]]) => found('sales', ...changes).filter(({ code }) => code === 'SAME_WORD').map(({ file, path, message }) => [file, path.join('.'), message])

  test('two tables of two schemas with one name', () => {
    const second = copy(CUSTOMER, 'ontology/objects/customer-2.yaml', ['id: customer', 'id: customer-2'], ['table: sales.customers', 'table: archive.customers'], ['  also: [clients]\n', ''])
    expect(words(second)).toEqual([[CUSTOMER, 'title', '"Customers" means the table "customer-2" and the table "customer". Whoever asks for "Customers" can get the wrong one.']])
    // in another database nobody mixes them up: one question goes to one of them
    expect(words(copy(CUSTOMER, 'ontology/objects/customer-2.yaml', ['id: customer', 'id: customer-2'], ['connection: warehouse', 'connection: shop']), swap('connections.yaml', 'connections:\n', 'connections:\n  shop: { kind: sql, access: itself }\n'))).toEqual([])
  })

  test('two columns, a number and a column, two words of values', () => {
    expect(words(swap(ORDER, 'also: [quantity]', 'also: [Market]'))).toEqual([[ORDER, 'fields.pieces.also.0', '"Market" means the column "region" and the column "pieces". Whoever asks for "Market" can get the wrong one.']])
    expect(words(swap(ORDER, 'title: Net amount', 'title: Turnover'))).toEqual([[ORDER, 'fields.net_amount.title', '"Turnover" means the number "turnover" and the column "net_amount". Whoever asks for "Turnover" can get the wrong one.']])
    expect(words(swap(ORDER, 'column: st, agents_may', 'column: st, value_words: [{ word: dach, values: [open] }], agents_may'))).toEqual([[ORDER, 'fields.state.value_words.0.word', '"dach" means values of "region" and values of "state". Whoever asks for "dach" can get the wrong one.']])
    expect(words(copy(TURNOVER, 'ontology/numbers/sales.yaml', ['id: turnover', 'id: sales'], ['title: Turnover', 'title: All sales'], ['also: [sales, revenue]', 'also: [REVENUE]']))).toEqual([[TURNOVER, 'also.1', '"revenue" means the number "sales" and the number "turnover". Whoever asks for "revenue" can get the wrong one.']])
  })

  test('a table and a number, and the number keeps the word', () => {
    expect(words(swap(CUSTOMER, 'also: [clients]', 'also: [clients, Sales]'))).toEqual([[CUSTOMER, 'questions.also.1', '"Sales" means the number "turnover" and the table "customer". Whoever asks for "Sales" can get the wrong one.']])
  })

  test('two titles of columns are said once, and a column that is never used has no word', () => {
    expect(codes('sales', swap(ORDER, 'title: Pieces', 'title: State'))).toEqual([`SAME_TITLE ${ORDER} fields.state.title`])
    expect(codes('sales', swap(ORDER, 'title: Bank account,', 'title: Bank account, also: [quantity],'))).toEqual([])
  })
})

describe('links', () => {
  const LINK = 'ontology/links/order-customer.yaml'
  test('a column that is marked "never" is a decision, and one without a word is none', () => {
    expect(codes('sales', swap(ORDER, 'column: cust_id, agents_may: [show, join]', 'column: cust_id, agents_may: never'))).toEqual([])
    expect(codes('sales', swap(ORDER, 'column: cust_id, agents_may: [show, join]', 'column: cust_id'))).toEqual([`LINK_NOT_JOINED ${LINK} from.fields[0]`])
    expect(codes('sales', swap(CUSTOMER, 'column: cust_id, agents_may: [show, join]', 'column: cust_id, agents_may: [show]'))).toEqual([`LINK_NOT_JOINED ${LINK} to.fields[0]`])
  })

  test('two databases are never joined in one question', () => {
    expect(codes('sales', swap(CUSTOMER, 'connection: warehouse', 'connection: shop'), swap(CUSTOMER, 'column: cust_id, agents_may: [show, join]', 'column: cust_id, agents_may: [show]'), swap('connections.yaml', 'connections:\n', 'connections:\n  shop: { kind: sql, access: itself }\n'))).toEqual([])
  })
})

test('1,000 numbers over 200 tables with 5,000 columns are checked in a moment', () => {
  const files = new Map([...good('sales')].filter(([file]) => !file.startsWith('ontology/')))
  const decode = (file: string) => new TextDecoder().decode(good('sales').get(file))
  const add = (file: string, text: string) => files.set(file, new TextEncoder().encode(text))
  for (let table = 0; table < 200; table++) {
    const columns = Array.from({ length: 25 }, (_, index) => `  c_${index}: { type: integer, title: Column ${index}, also: [c ${index}], agents_may: [show, add_up] }`).join('\n')
    add(`ontology/objects/t-${table}.yaml`, `id: t-${table}\ntitle: Table ${table}\ntable: a.t_${table}\nkey: [c_0]\nfields:\n${columns}\nquestions: { connection: warehouse, rows: [{ who: role:a, where: c_1 > 3 }] }\nstate: draft\nsource: { kind: database, ref: w }\nowner: role:a\nvalid: { from: 2027-01-01, until: null }\n`)
  }
  for (let number = 0; number < 1_000; number++) add(`ontology/numbers/n-${number}.yaml`, decode(TURNOVER).replace('id: turnover', `id: n-${number}`).replace('title: Turnover', `title: Number ${number}`).replace('object: order', `object: t-${number % 200}`).replace('sum(net_amount)', `sum(c_${number % 25})`).replace(/^(?:where|day|unit|also|known|approved): .*\n/gm, ''))
  const start = performance.now()
  const { findings, warnings, errors } = checkPackage(files)
  expect(errors, JSON.stringify(findings[0])).toBe(0)
  expect(warnings).toBe(1_000)
  expect(performance.now() - start).toBeLessThan(5_000)
})

test('what somebody writes into a table is never a key of a program', () => {
  const change = write('ontology/numbers/x.yaml', `id: x\ntitle: X\nobject: constructor\nformula: count(__proto__)\nday: toString\nstate: draft\nsource: { kind: person, ref: A }\nowner: role:a\nvalid: { from: 2027-01-01, until: null }\n`)
  expect(codes('sales', change)).toEqual(['wrong_value ontology/numbers/x.yaml object', 'wrong_value ontology/numbers/x.yaml day'])
  const formula = write('ontology/numbers/x.yaml', `id: x\ntitle: X\nobject: order\nformula: count(is_missing(__proto__)) + sum(toString)\nknown: { is: "1" }\nstate: draft\nsource: { kind: person, ref: A }\nowner: role:a\nvalid: { from: 2027-01-01, until: null }\n`)
  expect(codes('sales', formula)).toEqual(['unknown_field ontology/numbers/x.yaml formula', 'unknown_field ontology/numbers/x.yaml formula'])
})

describe('a read that lets an agent ask', () => {
  const ASK = 'ontology/reads/ask-figures.yaml'
  const TABLES = 'question: [order, order-line, customer, product, invoice, complaint]'
  const INVOICE = 'ontology/objects/invoice.yaml'
  const about = (...changes: [Change, ...Change[]]) => found('figures', ...changes).filter(({ code }) => code !== 'NUMBER_WITHOUT_ANSWER')

  test('names tables that are there', () => {
    expect(about(swap(ASK, TABLES, 'question: [ordr]'))).toMatchObject([{ code: 'UNKNOWN_NAME', file: ASK, path: ['call', 'question', 0], message: 'There is no object "ordr" in this package. Did you mean "order"?' }])
  })

  test('names tables that agents are asked about, in the database that it asks', () => {
    const closed = about(write('ontology/objects/day.yaml', DAY), swap(ASK, TABLES, 'question: [order, day]'))
    expect(closed.map(({ code, path, message, severity }) => [code, path.join('.'), message, severity])).toEqual([['TABLE_NOT_ASKED', 'call.question.1', 'Questions of the read "ask-figures" can be about "day", and agents are not asked about this object.', 'error']])
    const other = about(swap(INVOICE, 'connection: warehouse', 'connection: ledger'), swap('connections.yaml', '    access: itself\n', '    access: itself\n  ledger: { kind: sql, access: itself }\n'))
    expect(other.map(({ code, path, fix }) => [code, path.join('.'), fix])).toEqual([['WRONG_CONNECTION', 'call.question.4', expect.stringContaining('write a read of its own for the tables in "ledger"')]])
  })

  test('asks a database', () => {
    expect(about(swap('connections.yaml', 'kind: sql', 'kind: servicenow')).filter(({ file }) => file === ASK)).toMatchObject([{ code: 'WRONG_CONNECTION', path: ['call'] }])
  })

  test('has rules of the database only with the rights of the person', () => {
    const own = swap(ASK, '  limit: 1000', '  person: row_rules\n  limit: 1000')
    expect(about(own)).toMatchObject([{ code: 'wrong_value', path: ['call', 'person'], message: expect.stringContaining('works with an account of the agent, so there is no person') }])
    expect(about(own, swap('connections.yaml', 'access: itself', 'access: person'))).toEqual([])
    // the map says which rows a person sees, so nothing is missing without them
    expect(about(swap('connections.yaml', 'access: itself', 'access: person'))).toEqual([])
  })
})

const DAY = `id: day
title: Days
key: [day]
fields: { day: { type: string, format: date } }
state: approved
source: { kind: person, ref: Mia }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`
