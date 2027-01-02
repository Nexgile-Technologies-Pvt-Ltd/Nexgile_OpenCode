import { describe, expect, test } from 'bun:test'
import type { MapForNumbers } from '../../meanings/index.ts'
import { link, object } from '../../meanings/across/__tests__/company.ts'
import type { ObjectField } from '../../schema/objects.ts'
import { type Askable, askableOf, checkQuestion, codesOf, COUNT_TOO, forgottenCodes, NOT_TAKEN_OFF, withValues } from '../index.ts'
import { read } from './world.ts'

type Field = Parameters<typeof object>[3][string]
const text = (title: string, description?: string, more: object = {}) => ({ type: 'string', title, ...(description !== undefined && { description }), agents_may: ['show', 'group'], ...more }) as Field
const key = (title: string) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'] }) as Field
const amount = (title: string) => ({ type: 'integer', title, agents_may: ['show', 'add_up'] }) as Field
const STATUS = 'AK: active, also when it ended already. BE: ended. ST: cancelled, the machine never went out. AN: an offer, no contract yet.'
const KIND = 'R: an invoice. G: a credit note, its amount is taken off.'
const world = ({ status = text('Status', STATUS), kind = text('Kind', KIND), numbers = {} }: { status?: Field; kind?: Field; numbers?: MapForNumbers['numbers'] } = {}): Askable => {
  const contract = { ...object('contract', 'erp', ['no'], { no: key('Contract number'), begins: text('Begins', undefined, { format: 'date' }), status }), title: 'Rental contract' }
  const objects = {
    contract, invoice: { ...object('invoice', 'erp', ['no'], { no: key('Invoice number'), kind, net_ct: amount('Net in cents') }), title: 'Invoice' },
    'invoice-line': { ...object('invoice-line', 'erp', ['invoice_no', 'line'], { invoice_no: key('Invoice number'), line: key('Line'), article: text('Article'), contract_no: key('Contract number'), amount_ct: amount('Amount in cents') }), title: 'Invoice line' },
  }
  const links = { a: link('a', 'invoice-line', 'invoice_no', 'invoice', 'no'), b: link('b', 'invoice-line', 'contract_no', 'contract', 'no') }
  return askableOf({ objects, links, numbers, things: {}, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'])
}
const all = world()
const found = (query: string, askable = all) => {
  const checked = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
  const codes = forgottenCodes(query, checked.question, askable)
  // each of them is a note of the answer
  expect(checked.question.notes.filter((note) => note.includes(COUNT_TOO) || note.includes(NOT_TAKEN_OFF))).toEqual(codes.map(({ note }) => note))
  return codes
}
const said = (query: string, askable = all): string[] => found(query, askable).map(({ note }) => note)
const CANCELLED = `The map says of "Status" of "Rental contract": "ST: cancelled, the machine never went out." ${COUNT_TOO}.`
const OFFERED = `The map says of "Status" of "Rental contract": "AN: an offer, no contract yet." ${COUNT_TOO}.`
const CREDITED = `The map says of "Kind" of "Invoice": "G: a credit note, its amount is taken off." ${NOT_TAKEN_OFF}.`

describe('what is written of each value', () => {
  const codes = (description: string, more: object = {}) => codesOf({ type: 'string', description, ...more } as ObjectField).map(({ value, says }) => `${value} -> ${says}`)
  test('is found by its sign', () => {
    expect(codes(STATUS)).toEqual(['AK -> active, also when it ended already', 'BE -> ended', 'ST -> cancelled, the machine never went out', 'AN -> an offer, no contract yet'])
    expect(codes('open: somebody is at it. void: entered by mistake, it does not count.')).toEqual(['open -> somebody is at it', 'void -> entered by mistake, it does not count'])
    expect(codes('Who it is: B is a company, I industry. X is one of our own branches and no customer.')).toEqual(['X -> one of our own branches and no customer'])
    expect(codes('0 = open; 1 = "closed"; 9 = gelöscht')).toEqual(['0 -> open', '1 -> "closed"', '9 -> gelöscht'])
    expect(codes('X：取消。N：有効')).toEqual(['X -> 取消', 'N -> 有効'])
    expect(codes('"in work" means somebody is at it. N: . J: done')).toEqual(['in work -> somebody is at it', 'J -> done'])
    // a sentence is no value, and neither is a word that the column cannot have
    expect(codes('The day on which it was sold. It is empty for those that we have.')).toEqual([])
    expect(codes('J: cancelled. Empty: it counts.', { enum: ['J', 'N'] })).toEqual(['J -> cancelled'])
    expect(codes('J: cancelled.', { value_words: [{ word: 'cancelled', values: ['J'] }, { word: 'void', values: ['J', 'V'] }] })).toEqual(['J -> cancelled, void', 'V -> void'])
    expect(codes('')).toEqual([])
  })
})

describe('a question that looks at some values of a column and forgets another one', () => {
  test('says what the map says of that one', () => {
    for (const where of ["status != 'AN'", "status <> 'AN' AND during(begins, '2026-Q4')", "NOT status = 'AN'", "status NOT IN ('AN', 'XX')", "(status != 'AN' OR status = 'BE')"]) expect([where, said(`SELECT count(*) FROM contract WHERE ${where}`)]).toEqual([where, [CANCELLED]])
    expect(said("SELECT count(*) FROM contract WHERE status != 'ST'")).toEqual([OFFERED])
    expect(said("SELECT count(*) FROM contract WHERE status != 'AK'")).toEqual([`The map says of "Status" of "Rental contract": "ST: cancelled, the machine never went out. AN: an offer, no contract yet." ${COUNT_TOO}.`])
    expect(said("SELECT count(*) FILTER (WHERE status != 'AN') FROM contract")).toEqual([CANCELLED])
    expect(said("SELECT sum(l.amount_ct) FROM invoice_line l JOIN contract c ON l.contract_no = c.no WHERE c.status != 'AN'")).toEqual([])
  })
  test('and nothing when it leaves that one out, names it, or has a line for each', () => {
    for (const query of [
      "SELECT count(*) FROM contract WHERE status NOT IN ('AN', 'ST')", "SELECT count(*) FROM contract WHERE status IN ('AK', 'BE')", "SELECT count(*) FROM contract WHERE status = 'AK'", "SELECT count(*) FROM contract WHERE status != 'AN' AND status != 'ST'",
      "SELECT 100 * count(*) FILTER (WHERE status = 'ST') / count(*) FILTER (WHERE status != 'AN') FROM contract", "SELECT count(*) FROM contract WHERE status = 'ST'", "SELECT status, count(*) FROM contract WHERE status != 'AN' GROUP BY status",
      'SELECT count(*) FROM contract WHERE status IS NULL', 'SELECT count(*) FROM contract', "SELECT count(*) FROM contract WHERE begins > '2026-01-01'",
    ]) expect([query, said(query)]).toEqual([query, []])
    // what begins with a letter is worked out nowhere here
    for (const like of ["status LIKE 'A%'", "status NOT LIKE 'A%'"]) expect([like, said(`SELECT count(*) FROM contract WHERE ${like}`)]).toEqual([like, []])
  })
  test('what depends on another column, or on no value at all can let such rows through', () => {
    const both = `The map says of "Status" of "Rental contract": "ST: cancelled, the machine never went out. AN: an offer, no contract yet." ${COUNT_TOO}.`
    for (const [where, says] of [["(status = 'AK' OR begins > '2026-01-01')", [both]], ["(status = 'AK' AND begins > '2026-01-01')", []], ["(status IS NULL OR status <> 'AN')", [CANCELLED]], ["status NOT IN ('AN', no)", []]] as const) expect([where, said(`SELECT count(*) FROM contract WHERE ${where}`)]).toEqual([where, [...says]])
  })
  test('"not cancelled" says of its rows that they count', () => {
    const forgets = (says: string) => said("SELECT count(*) FROM contract WHERE status != 'XX'", world({ status: text('Status', `N: ${says}. XX: nobody knows`) })).length
    for (const counts of ['not cancelled', 'it was never deleted', 'not yet been cancelled', 'it isn’t void', 'nicht storniert', 'kein Angebot', 'n’est pas annulé', 'no es cancelado', 'non è annullato', 'não foi cancelado', '未取消', 'キャンセルされていない', '취소되지 않음']) expect([counts, forgets(counts)]).toEqual([counts, 0])
    for (const not of ['it does not count', 'not cancelled but deleted', 'cancelled, not billed', 'zählt nicht', 'nicht mehr da', 'storniert, nicht berechnet', 'ne compte pas', 'no cuenta', 'non conta', 'não conta', '已取消', '取消された', '취소됨', 'no contract yet']) expect([not, forgets(not)]).toEqual([not, 1])
  })
  test('a number is compared as one', () => {
    const by = world({ status: { type: 'integer', title: 'Status', description: '1: open. 5: done. 9: cancelled.', agents_may: ['show', 'group'] } as Field })
    const nine = (where: string) => said(`SELECT count(*) FROM contract WHERE ${where}`, by).length
    expect([nine('status < 5'), nine('status <= 8'), nine('status > 1'), nine('status >= 5'), nine('5 < status'), nine('status != 1'), nine('status = 1')]).toEqual([0, 0, 1, 1, 1, 1, 0])
    expect(read(found('SELECT count(*) FROM contract WHERE status > 1', by)[0]!.values!.where!)).toContain('one_of(t0.status, 9)')
    // and a day as a day
    const since = world({ status: text('Cancelled on', '1900-01-01: it is not cancelled. 2099-01-01: cancelled, and nobody knows when.', { format: 'date' }) })
    expect([">= '2026-01-01'", "<= '2026-01-01'"].map((than) => said(`SELECT count(*) FROM contract WHERE status ${than}`, since).length)).toEqual([1, 0])
    const five = world({ kind: { type: 'integer', title: 'Kind', description: '1: an invoice. 5: a credit note.', agents_may: ['show', 'group'] } as Field })
    const off = (where: string) => said(`SELECT sum(net_ct) FROM invoice WHERE ${where}`, five).length
    expect([off('kind < 5'), off('kind <= 5'), off('kind > 5'), off('kind >= 5'), off('kind = 1')]).toEqual([1, 0, 1, 0, 1])
  })
  test('plain kinds say nothing, and neither does a column that nobody may see', () => {
    for (const status of [text('Status', 'web: from the shop in the web. shop: from one of our shops.'), text('Status'), text('Status', STATUS, { personal: true }), text('Status', STATUS, { agents_may: ['group'] }), key('Status')]) expect(said("SELECT count(*) FROM contract WHERE status != 'AN'", world({ status }))).toEqual([])
  })
})

test('a column over which tables are joined is read as well', () => {
  expect(said("SELECT count(*) FROM contract WHERE status != 'AN'", world({ status: text('Status', STATUS, { agents_may: ['show', 'group', 'join'] }) }))).toEqual([CANCELLED])
})

describe('what is taken off', () => {
  test('is missing in a sum of the invoices alone, of the invoices themselves and of their lines', () => {
    for (const query of [
      "SELECT sum(net_ct) FROM invoice WHERE kind = 'R'", "SELECT sum(net_ct) FROM invoice WHERE kind != 'G'", "SELECT sum(net_ct) FILTER (WHERE kind = 'R') AS total FROM invoice",
      "SELECT l.article, sum(l.amount_ct) FROM invoice_line l JOIN invoice i ON l.invoice_no = i.no WHERE i.kind = 'R' GROUP BY l.article",
    ]) expect([query, said(query)]).toEqual([query, [CREDITED]])
  })
  test('an amount is money by its currency too, and pieces are none', () => {
    const named = (title: string, more: object) => {
      const invoice = { ...object('invoice', 'erp', ['no'], { no: key('Invoice number'), kind: text('Kind', KIND), many: { type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'], ...more } as Field }), title: 'Invoice' }
      return said("SELECT sum(many) FROM invoice WHERE kind = 'R'", askableOf({ objects: { invoice }, links: {}, numbers: {}, things: {}, matches: {}, examples: {} } as never, ['invoice'], () => true, ['sales'])).length
    }
    expect([named('What it is', { currency: 'EUR' }), named('What it is', { currency_field: 'kind' }), named('Net price', {}), named('Pieces', {})]).toEqual([1, 1, 1, 0])
  })
  test('in every language of the map', () => {
    for (const says of ['eine Gutschrift', 'un avoir', 'nota di credito', '赤伝', '환불', '退款']) expect([says, said("SELECT sum(net_ct) FROM invoice WHERE kind = 'R'", world({ kind: text('Kind', `R: 1. G: ${says}`) })).length]).toEqual([says, 1])
  })
  test('and not where it is taken off, asked for alone, or only counted', () => {
    for (const query of [
      "SELECT sum(net_ct) FILTER (WHERE kind = 'R') - sum(net_ct) FILTER (WHERE kind = 'G') AS total FROM invoice", "SELECT sum(net_ct) FROM invoice WHERE kind = 'G'", "SELECT count(*) FROM invoice WHERE kind = 'R'", 'SELECT kind, sum(net_ct) FROM invoice GROUP BY kind',
    ]) expect([query, said(query)]).toEqual([query, []])
  })
})

test('how many there are is asked with the other conditions of the question', () => {
  const [cancelled] = found("SELECT count(*) FROM contract WHERE status != 'AN' AND during(begins, '2026-Q4')")
  const where = read(cancelled!.values!.where!)
  expect(where).toContain('"AN"'); expect(where).toContain('one_of'); expect(where).toContain('"ST"'); expect(where).toContain('begins')
  const [credited] = found("SELECT sum(net_ct) FROM invoice WHERE kind = 'R' AND no != '7'")
  expect(read(credited!.values!.where!)).not.toContain('"R"')
  expect([read(credited!.values!.where!).includes('"G"'), read(credited!.values!.where!).includes('"7"')]).toEqual([true, true])
  expect(withValues(cancelled!, [['ST', '40']])).toBe(CANCELLED.replace(/\.$/, ': "ST" 40.'))
  expect(withValues(cancelled!, [])).toBeNull()
  const closed = world({ status: text('Status', STATUS, { agents_may: ['show'] }) })
  expect(found("SELECT count(*) FROM contract WHERE status != 'AN'", closed).map(({ values }) => values)).toEqual([null])
})

test('a number of the company that says that all are meant, and one that looks at every value, are left alone', () => {
  const number = (more: object) => ({ id: 'contracts', title: 'Contracts', object: 'contract', formula: 'count()', unit: 'contracts', source: { kind: 'database', ref: 'erp', read_at: '2026-01-01T00:00:00Z' }, owner: 'role:x', valid: { from: '2026-01-01', until: null }, state: 'approved', ...more })
  const ofNumber = (more: object) => said('SELECT contracts FROM contract', world({ numbers: { contracts: number(more) } as never }))
  expect(ofNumber({ where: 'status != "AN"' })).toEqual([CANCELLED])
  expect(ofNumber({ where: 'status != "AN"', description: 'All contracts, whatever their status is, without offers.' })).toEqual([])
  expect(ofNumber({ where: 'status != "AN" and status != "ST"' })).toEqual([])
  // whoever approved it can have written the value first
  expect(ofNumber({ where: '"AN" != status' })).toEqual([CANCELLED])
  expect(ofNumber({ where: 'not one_of(status, "AN", no)' })).toEqual([])
  const nine = { type: 'integer', title: 'Status', description: '1: open. 9: cancelled.', agents_may: ['show', 'group'] } as Field
  expect(['5 < status', '5 > status'].map((where) => said('SELECT contracts FROM contract', world({ status: nine, numbers: { contracts: number({ where }) } as never })).length)).toEqual([1, 0])
  // most numbers leave the cancelled ones out, and a question that looks at the column hears nothing of that (usual.ts)
  const usual = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, number({ id, title: id, where: 'status != "ST"' })]))
  expect(said("SELECT count(*) FROM contract WHERE status != 'AN'", world({ numbers: usual as never }))).toEqual([CANCELLED])
})

test('three columns at most are named', () => {
  const fields = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [name, text(name.toUpperCase(), 'J: cancelled. N: it counts. X: nobody knows.')]))
  const sale = { ...object('sale', 'erp', ['no'], { no: key('Number'), ...fields }), title: 'Sale' }
  const many = askableOf({ objects: { sale }, links: {}, numbers: {}, things: {}, matches: {}, examples: {} } as never, ['sale'], () => true, ['sales'])
  expect(said("SELECT count(*) FROM sale WHERE a != 'X' AND b != 'X' AND c != 'X' AND d != 'X'", many)).toHaveLength(3)
})
