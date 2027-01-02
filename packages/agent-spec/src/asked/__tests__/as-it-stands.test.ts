/** What a second made-up company showed (#2519): 800 of 12,000 invoices in Swiss francs, all of them whole cents, and credit notes like invoices. "What did we charge for transport?" added up all of it. */
import { describe, expect, test } from 'bun:test'
import { company, link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, asItStandsIn, checkQuestion, UNEXPLAINED } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })
const cents = (title: string, more: Field = {}): Field => ({ type: 'integer', title, agents_may: ['show', 'add_up'], ...more })
const decimal = (title: string, more: Field = {}): Field => ({ type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'], ...more })

const CURRENCY = { waehr: text('Currency', { maxLength: 3 }) }
const BILL = { renr: key('Invoice number'), kdnr: key('Customer number'), netto_ct: cents('Net amount'), kurs: decimal('Exchange rate') }
const LINE = { renr: key('Invoice number'), pos: { type: 'integer', title: 'Position', agents_may: ['show'] }, sku: key('Article'), betrag_ct: cents('Amount in cents'), menge: cents('Quantity') }
interface Given { bill?: Record<string, Field>; line?: Record<string, Field>; lineKey?: string[]; lineId?: string; links?: MapForNumbers['links']; numbers?: MapForNumbers['numbers']; things?: MapForNumbers['things'] }
const world = ({ bill = CURRENCY, line = {}, lineKey = ['renr', 'pos'], lineId = 'rech-p', links, numbers = {}, things = {} }: Given = {}): Askable => {
  const objects = {
    bill: object('bill', 'erp', ['renr'], { ...BILL, ...bill }), [lineId]: object(lineId, 'erp', lineKey, { ...LINE, ...line }),
    customer: object('customer', 'erp', ['kdnr'], { kdnr: key('Customer number'), name: text('Name'), limit_value: decimal('Credit value'), ...CURRENCY }), product: object('product', 'erp', ['sku'], { sku: key('Article'), price: decimal('Price'), ...CURRENCY }),
  }
  const ways = links ?? { a: link('a', 'bill', 'kdnr', 'customer', 'kdnr'), b: link('b', lineId, 'renr', 'bill', 'renr'), c: link('c', lineId, 'sku', 'product', 'sku') }
  const across = Object.keys(things).length === 0 ? undefined : { things: Object.keys(things), connections: ['erp'] }
  return askableOf({ objects, links: ways, numbers, things, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], across)
}
const asked = (query: string, askable: Askable) => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return { question: found.question, all: asItStandsIn(query, found.question, askable) }
}
const said = (query: string, askable = world()): string[] => asked(query, askable).all.map(({ note }) => note)
const note = (amount: string, of: string, where = of, currency = 'Currency'): string => `"${amount}" of "${of}" is added up as it stands, whatever currency "${currency}" of "${where}" names.`
const only = (currency: string, of: string): string => `Only amounts in ${currency} count here, and what "${of}" has in another currency is left out.`
const NET = note('Net amount', 'Bills')
const LINES = note('Amount in cents', 'Rech ps', 'Bills')

describe('an amount of which nobody says the currency, beside a column that does', () => {
  test('is said with the answer, in every way to add it up', () => {
    for (const query of [
      'select sum(netto_ct) from bill', 'select sum(netto_ct) / 100 from bill', 'select round(sum(netto_ct) / 100.0, 2) from bill', 'select avg(netto_ct) from bill', 'select sum(netto_ct) filter (where kdnr = \'1\') from bill',
      'select kdnr, sum(netto_ct) from bill group by kdnr', 'select kdnr from bill group by kdnr having sum(netto_ct) > 5', 'select c.name, sum(b.netto_ct) from bill b join customer c on b.kdnr = c.kdnr group by c.name',
    ]) expect([query, said(query)]).toEqual([query, [NET]])
    expect(asked('select sum(netto_ct) from bill', world()).all[0]!.saidIn).toEqual({ table: 'bill', column: 'waehr' })
    // it stands among what whoever reads the answer is told
    expect(asked('select sum(netto_ct) from bill', world()).question.notes).toContain(NET)
  })
  test('is not, when the query looks at the currency or takes the rate', () => {
    for (const query of [
      'select waehr, sum(netto_ct) from bill group by waehr', "select sum(netto_ct) from bill where waehr in ('EUR', 'CHF')", "select sum(netto_ct) from bill where waehr <> 'EUR'", 'select sum(netto_ct * kurs) / 100 from bill', 'select sum(netto_ct / kurs) from bill',
      "select sum(netto_ct) filter (where waehr = 'EUR') + 1.05 * sum(netto_ct) filter (where waehr = 'CHF') from bill",
    ]) expect([query, said(query)]).toEqual([query, []])
    // a rate by its title alone
    expect(said('select sum(netto_ct * f1) from bill', world({ bill: { ...CURRENCY, f1: decimal('Exchange rate') } }))).toEqual([])
    expect(said('select sum(netto_ct * f1) from bill', world({ bill: { ...CURRENCY, f1: decimal('Discount') } }))).toEqual([NET])
  })
  test('is said of the others, when the query takes one currency alone: turnover by class was 1.1 million too low, and nothing said so', () => {
    for (const query of [
      "select sum(netto_ct) from bill where waehr = 'EUR'", "select sum(netto_ct) filter (where waehr = 'EUR') from bill", "select avg(netto_ct) from bill where kdnr = '1' and 'EUR' = waehr", "select kdnr from bill where waehr = 'EUR' group by kdnr having sum(netto_ct) > 5",
      // the rate of an amount in euros is 1, and the others are left out all the same
      "select sum(netto_ct * kurs) / 100 from bill where waehr = 'EUR'",
      "select sum(netto_ct) filter (where waehr = 'EUR' and kdnr = '1') as one, sum(netto_ct) filter (where waehr = 'EUR' and kdnr = '2') as other from bill",
      "select kdnr from bill group by kdnr having sum(netto_ct) filter (where waehr = 'EUR') > 5",
    ]) expect([query, said(query)]).toEqual([query, [only('EUR', 'Bills')]])
    expect(asked("select sum(netto_ct) from bill where waehr = 'CHF'", world()).all).toEqual([{ note: only('CHF', 'Bills'), saidIn: { table: 'bill', column: 'waehr' } }])
    expect(asked("select sum(netto_ct) from bill where waehr = 'EUR'", world()).question.notes).toContain(only('EUR', 'Bills'))
    // what stands beside the sum is no sum of this amount
    expect(said("select sum(netto_ct) filter (where waehr = 'EUR') as billed, max(netto_ct) as largest from bill")).toEqual([only('EUR', 'Bills')])
    expect(said("select sum(netto_ct) filter (where waehr = 'EUR') as billed, sum(menge) as pieces from bill", world({ bill: { ...CURRENCY, menge: cents('Pieces') } }))).toEqual([only('EUR', 'Bills')])
    // there is no other one, or the currency is of somebody else
    expect(said("select sum(netto_ct) from bill where waehr = 'EUR'", world({ bill: { waehr: text('Currency', { enum: ['EUR'] }) } }))).toEqual([])
    expect(said("select sum(b.netto_ct) from bill b join customer c on b.kdnr = c.kdnr where c.waehr = 'EUR'")).toEqual([])
    expect(said("select sum(netto_ct) filter (where waehr = 'EUR') as euro, sum(netto_ct) as all_of_it from bill")).toEqual([])
    expect(said("select sum(netto_ct) as all_of_it, sum(menge) filter (where waehr = 'EUR') as pieces from bill", world({ bill: { ...CURRENCY, menge: cents('Pieces') } }))).toEqual([])
    // where the map names the currency of an amount, one sentence says it
    const typed = world({ bill: { ...CURRENCY, netto_ct: decimal('Net amount', { currency_field: 'waehr' }) } })
    expect(asked("select sum(netto_ct) from bill where waehr = 'EUR'", typed).question.notes.filter((one) => one.startsWith('Only amounts in'))).toEqual([only('EUR', 'Bills')])
  })
  test('is not, when nothing is added up, or no money', () => {
    for (const query of ['select count(*) from bill', 'select renr, netto_ct from bill', 'select max(netto_ct) from bill', 'select sum(menge) from rech_p', 'select count(distinct kdnr) from bill']) expect([query, said(query)]).toEqual([query, []])
  })
  test('depends on what the map says of both', () => {
    const query = 'select sum(netto_ct) from bill'
    expect(said(query, world({ bill: {} }))).toEqual([])
    expect(said(query, world({ bill: { waehr: text('Currency', { enum: ['EUR'] }) } }))).toEqual([])
    expect(said(query, world({ bill: { waehr: text('Currency', { enum: ['EUR', 'CHF'] }) } }))).toEqual([NET])
    expect(said(query, world({ bill: { w: text('Document currency') } }))).toEqual([note('Net amount', 'Bills', 'Bills', 'Document currency')])
    // since when, and no currency
    expect(said(query, world({ bill: { currency_since: text('Since', { format: 'date' }) } }))).toEqual([])
    expect(said(query, world({ bill: { ...CURRENCY, netto_ct: decimal('Net amount') } }))).toEqual([NET])
    expect(said(query, world({ bill: { ...CURRENCY, netto_ct: decimal('Net amount', { currency: 'EUR' }) } }))).toEqual([])
    expect(said(`${query} where waehr = 'EUR'`, world({ bill: { ...CURRENCY, netto_ct: decimal('Net amount', { currency_field: 'waehr' }) } }))).toEqual([])
    expect(said('select sum(x1) from bill', world({ bill: { ...CURRENCY, x1: cents('Net value') } }))).toEqual([note('Net value', 'Bills')])
    expect(said('select sum(x1) from bill', world({ bill: { ...CURRENCY, x1: cents('Pieces') } }))).toEqual([])
    // the name says it, or the title does
    expect(said(query, world({ bill: { ...CURRENCY, netto_ct: cents('In cents') } }))).toEqual([note('In cents', 'Bills')])
    // an amount is no rate of itself
    expect(said('select sum(fx_amount) from bill', world({ bill: { ...CURRENCY, fx_amount: cents('Amount') } }))).toEqual([note('Amount', 'Bills')])
    // whoever asks may not group by it, so nobody can look which ones there are
    expect(asked(query, world({ bill: { waehr: text('Currency', { agents_may: ['show'] }) } })).all).toEqual([{ note: NET, saidIn: null }])
  })
})

describe('the lines of an invoice', () => {
  const query = 'select sum(betrag_ct) from rech_p'
  test('have its currency', () => {
    expect(said(query)).toEqual([LINES])
    expect(asked(query, world()).all[0]!.saidIn).toEqual({ table: 'bill', column: 'waehr' })
    expect(said('select sum(p.betrag_ct) from rech_p p join bill b on p.renr = b.renr')).toEqual([LINES])
    expect(said("select sum(p.betrag_ct) from rech_p p join bill b on p.renr = b.renr where b.waehr = 'EUR'")).toEqual([only('EUR', 'Bills')])
    expect(said('select sum(p.betrag_ct * b.kurs) from rech_p p join bill b on p.renr = b.renr')).toEqual([])
    // the other way round it is the same link
    expect(said(query, world({ links: { b: link('b', 'bill', 'renr', 'rech-p', 'renr', 'to') } }))).toEqual([LINES])
    expect(said(query, world({ links: { b: link('b', 'rech-p', 'renr', 'bill', 'renr', 'both') } }))).toEqual([])
    // a currency of its own counts for itself
    expect(said(query, world({ line: CURRENCY }))).toEqual([note('Amount in cents', 'Rech ps')])
  })
  test('are known by their key, or by their name', () => {
    expect(said(query, world({ lineKey: ['pos'] }))).toEqual([])
    const own = { lineKey: ['pos'], lineId: 'bill-item' }
    expect(said('select sum(betrag_ct) from bill_item', world(own))).toEqual([note('Amount in cents', 'Bill items', 'Bills')])
    // each payment leads to an invoice, and is money of its own
    expect(said('select sum(betrag_ct) from payment', world({ ...own, lineId: 'payment' }))).toEqual([])
    expect(said('select sum(betrag_ct) from bill_payment', world({ ...own, lineId: 'bill-payment' }))).toEqual([])
    // what is sold in a line has a currency for its price, and that is none of the line
    const sold = { c: link('c', 'rech-p', 'sku', 'product', 'sku') }
    expect(said(query, world({ links: sold }))).toEqual([])
    expect(said('select sum(betrag_ct) from bill_item', world({ ...own, links: { c: link('c', 'bill-item', 'sku', 'product', 'sku') } }))).toEqual([])
    // one line for each invoice is no line of it
    expect(said(query, world({ lineKey: ['renr'] }))).toEqual([])
  })
  test('are added up also where the invoice says that it is a credit note', () => {
    const askable = world({ bill: { ...CURRENCY, art: text('Kind', { maxLength: 1 }), storno: text('Cancelled') } })
    const unclear = (asking: string) => asked(asking, askable).question.notes.filter((one) => one.startsWith(UNEXPLAINED))
    const both = 'Nobody has explained "Kind" and "Cancelled" of "Bills", and every row counts here, whatever stands there.'
    expect(unclear(query)).toEqual([both])
    expect(unclear('select sum(netto_ct) from bill')).toEqual([both])
    expect(unclear("select sum(p.betrag_ct) from rech_p p join bill b on p.renr = b.renr where b.art = 'R'")).toEqual(['Nobody has explained "Cancelled" of "Bills", and every row counts here, whatever stands there.'])
    // how many lines there are, and how many pieces, is no money
    for (const other of ['select count(*) from rech_p', 'select sum(menge) from rech_p']) expect([other, unclear(other)]).toEqual([other, []])
  })
})

describe('a number of the company', () => {
  test('says it of its own amounts, in one source and over a thing', () => {
    const turnover = (formula: string) => world({ numbers: { turnover: number('turnover', { title: 'Turnover', object: 'bill', formula, unit: 'EUR' }) } })
    expect(said('select turnover from bill', turnover('sum(netto_ct) / 100'))).toEqual([NET])
    expect(said('select turnover from bill', turnover('sum(netto_ct * kurs) / 100'))).toEqual([])
    const over = (formula: string) => world({ things: { buyer: thing('buyer', { erp: { object: 'customer', key: 'kdnr' } }) }, numbers: { turnover: number('turnover', { title: 'Turnover', thing: 'buyer', formula, unit: 'EUR' }) } })
    expect(said('select turnover from buyer', over('sum(bill.netto_ct) / 100'))).toEqual([NET])
    expect(said('select turnover from buyer', over('sum(bill.netto_ct * bill.kurs) / 100'))).toEqual([])
  })
  test('says nothing of amounts that the map itself changes into one currency', () => {
    const askable = askableOf({ ...company(), examples: {} }, Object.keys(company().objects), () => true, ['sales'], { things: Object.keys(company().things), connections: ['crm', 'erp', 'support', 'warehouse'] })
    const query = 'select turnover from customer'
    expect(asked(query, askable).question.across).toBeDefined()
    expect(said(query, askable)).toEqual([])
  })
  test('names the amounts that are added up, and not those of another table that are called the same', () => {
    const askable = world({ line: { netto_ct: decimal('Net amount', { currency: 'EUR' }) } })
    expect(said('select sum(p.netto_ct), count(distinct b.kdnr) from rech_p p join bill b on p.renr = b.renr', askable)).toEqual([])
  })
  test('names two amounts at most', () => {
    const askable = world({ bill: { ...CURRENCY, tax_ct: cents('Tax amount'), fee_ct: cents('Fee') } })
    expect(said('select sum(netto_ct), sum(netto_ct) / 100, sum(tax_ct), sum(fee_ct) from bill', askable)).toEqual([NET, note('Tax amount', 'Bills')])
  })
})
