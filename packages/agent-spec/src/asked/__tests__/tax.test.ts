/** An amount with the tax in it and one without it: both are euros, and nobody puts them together as if they were the same. */
import { describe, expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import { type AskedTable, checkAcross, checkNumber, type MapForNumbers, mixedTax, type TaxOf, type TaxSaid } from '../../meanings/index.ts'
import type { PackageNumber } from '../../schema/index.ts'
import { type Askable, askableOf, checkQuestion, tellTables } from '../index.ts'

const text = (more: object = {}) => ({ type: 'string', agents_may: ['show', 'group', 'join'], ...more })
const euros = (tax?: TaxSaid, more: object = {}) => ({ type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'], ...(tax && { tax }), ...more })
const byId = <T extends { id: string }>(...all: T[]): Record<string, T> => Object.fromEntries(all.map((one) => [one.id, one]))
/** A shop whose amounts are what people paid, the books without the tax, and the payments of which nobody has said anything. */
const MAP = {
  objects: byId(
    object('shop-order', 'shop', ['order_no'], {
      order_no: text(), buyer_no: text(), ordered_on: text({ format: 'date' }), gross_total: euros('included', { title: 'Shop order total' }), net_total: euros('excluded', { title: 'Shop order total before tax' }), tax_total: euros('alone', { title: 'Tax' }),
      shipping: euros(undefined, { title: 'Shipping' }), rate: { type: 'string', format: 'decimal', agents_may: ['show'] },
    }),
    object('invoice', 'erp', ['invoice_no'], { invoice_no: text(), buyer_no: text(), invoiced_on: text({ format: 'date' }), net_amount: euros('excluded', { title: 'Net amount' }) }),
    object('buyer', 'erp', ['buyer_no'], { buyer_no: text(), region: text() }),
    object('payment', 'erp', ['payment_no'], { payment_no: text(), buyer_no: text(), paid: euros('included', { title: 'Paid' }) }),
  ),
  things: byId(thing('customer', { erp: { object: 'buyer', key: 'buyer_no' } })),
  links: byId(link('invoice-buyer', 'invoice', 'buyer_no', 'buyer', 'buyer_no'), link('shop-buyer', 'shop-order', 'buyer_no', 'buyer', 'buyer_no'), link('payment-buyer', 'payment', 'buyer_no', 'buyer', 'buyer_no')),
  numbers: byId(
    number('shop-turnover', { title: 'Shop turnover', object: 'shop-order', formula: 'sum(gross_total)', day: 'ordered_on' }),
    number('shop-net', { title: 'Shop turnover before tax', object: 'shop-order', formula: 'sum(net_total)', day: 'ordered_on' }),
    number('dealer-turnover', { title: 'Dealer turnover', object: 'invoice', formula: 'sum(net_amount)', day: 'invoiced_on' }),
    number('all-turnover', { title: 'Turnover of all', thing: 'customer', formula: 'shop_net + dealer_turnover' }),
    number('plain-shop', { title: 'Shop', thing: 'customer', formula: 'sum(shop_order.gross_total)', unit: 'EUR' }),
  ),
}
type Made = typeof MAP
const askable = (map: Made = MAP, across = true): Askable =>
  askableOf({ ...(map as unknown as MapForNumbers), examples: {} }, Object.keys(map.objects), () => true, ['sales'], across ? { things: ['customer'], connections: ['shop', 'erp'] } : undefined)
const check = (query: string, over = askable()) => checkQuestion(query, over, { today: '2026-12-31', limit: 500 })
const notes = (query: string, over = askable()): string[] => { const found = check(query, over); if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`); return found.question.notes.filter((one) => /^With(out)? the tax|whether the tax/.test(one)) }
const refused = (query: string, over = askable()): string => { const found = check(query, over); if (found.ok) throw new Error(`Nobody refused it: ${query}`); return found.problems.map(({ code, message }) => `${code}: ${message}`).join('\n') }

describe('two amounts, and whether the tax is in them', () => {
  const of = (tax: TaxSaid | null, from = 'a'): TaxOf => ({ tax, of: from, called: tax ?? 'unsaid' })
  const made = (...args: Parameters<typeof mixedTax>): string => { const { tax, wrong, unsaid } = mixedTax(...args); return wrong !== undefined ? 'wrong' : `${tax === null ? '-' : (tax.tax ?? (tax.isMade ? 'made' : 'unsaid'))}${unsaid ? '?' : ''}` }

  test('every sign between every two kinds, in one row and in two', () => {
    const KINDS = ['included', 'excluded', 'alone', null] as const
    const table = (from: string) => Object.fromEntries((['+', '-', '/', 'compare'] as const).map((op) => [op, KINDS.map((a) => KINDS.map((b) => made(op, of(a), of(b, from))).join(' '))]))
    expect(table('a')).toEqual({
      '+': ['included wrong wrong unsaid?', 'wrong excluded included unsaid?', 'wrong included alone unsaid', 'unsaid? unsaid? unsaid unsaid'],
      '-': ['included alone excluded unsaid?', 'alone excluded wrong unsaid?', 'wrong wrong alone unsaid', 'unsaid? unsaid? unsaid unsaid'],
      '/': ['- - - -?', '- - - -?', '- - - -', '-? -? - -'],
      compare: ['- - - -?', '- - - -?', '- - - -', '-? -? - -'],
    })
    // of two different rows, what one has more than the other is no tax
    expect(table('b')).toEqual({
      '+': ['included wrong wrong unsaid?', 'wrong excluded included unsaid?', 'wrong included alone unsaid', 'unsaid? unsaid? unsaid unsaid'],
      '-': ['included wrong excluded unsaid?', 'wrong excluded wrong unsaid?', 'wrong wrong alone unsaid', 'unsaid? unsaid? unsaid unsaid'],
      '/': ['- wrong - -?', 'wrong - - -?', '- - - -', '-? -? - -'],
      compare: ['- wrong - -?', 'wrong - - -?', '- - - -', '-? -? - -'],
    })
  })
  test('beside a number that is no amount it stays what it is, and with a rate nobody knows what comes out', () => {
    expect([made('*', of('excluded'), null), made('/', of('excluded'), null), made('+', null, of('included')), made('-', of('included'), null), made('/', null, of('included')), made('compare', of('included'), null), made('+', null, null)]).toEqual(['excluded', 'excluded', 'included', 'included', '-', '-', '-'])
    expect([made('*', of('excluded'), null, true), made('/', of('included'), null, true), made('+', of('excluded'), null, true)]).toEqual(['made', 'made', 'excluded'])
    // and then nobody is told that it was not said: somebody has worked it out
    expect(made('+', { ...of(null), isMade: true }, of('included'))).toBe('made')
  })
})

describe('a number of the company', () => {
  const TABLE = MAP.objects['shop-order'] as AskedTable
  const of = (formula: string, more: Partial<PackageNumber> = {}) => { const { tax, problems } = checkNumber({ formula, ...more }, TABLE); return [tax, ...problems.map(({ path, severity, code, message }) => `${severity} ${path.join('.')} ${code}: ${message}`)] }

  test('has the tax in it when its columns have, and becomes the other kind with the tax itself', () => {
    expect([of('sum(gross_total)'), of('sum(net_total)'), of('sum(tax_total)'), of('sum(net_total) + sum(tax_total)'), of('sum(net_total + tax_total)'), of('sum(gross_total) - sum(tax_total)'), of('sum(gross_total - net_total)')]).toEqual([['included'], ['excluded'], ['alone'], ['included'], ['included'], ['excluded'], ['alone']])
    expect([of('average(net_total)'), of('0.5 * sum(net_total)'), of('sum(net_total) / count()'), of('count()'), of('sum(shipping)'), of('sum(tax_total) / sum(net_total)')]).toEqual([['excluded'], ['excluded'], ['excluded'], [null], [null], [null]])
  })
  test('that adds up both kinds, or the tax twice, is refused with a sentence that says which is which', () => {
    const both = 'They are never added up, taken from each other, divided or compared: what comes out is wrong by the tax.'
    expect(of('sum(gross_total) + sum(net_total)')).toEqual([null, `error formula wrong_tax: "Shop order total" has the tax in it, and "Shop order total before tax" is without the tax. ${both}`])
    expect(of('sum(gross_total) + sum(tax_total)')).toEqual([null, 'error formula wrong_tax: "Shop order total" has the tax in it already, so the tax would be in the sum twice.'])
    expect(of('sum(net_total) - sum(tax_total)')).toEqual([null, 'error formula wrong_tax: "Shop order total before tax" is without the tax, so there is none to take off.'])
  })
  test('with an amount of which nobody has said it warns, and its own file can say it', () => {
    expect(of('sum(gross_total) + sum(shipping)')).toEqual([null, 'warning formula wrong_tax: "Shop order total" has the tax in it, and nobody has said whether the tax is in "Shipping". So what is worked out of both can be wrong by the tax.'])
    expect(of('sum(shipping)', { tax: 'included' })).toEqual(['included'])
    expect(of('1.19 * sum(net_total)')).toEqual([null])
    expect(of('1.19 * sum(net_total)', { tax: 'included' })).toEqual(['included'])
    expect(of('sum(net_total)', { tax: 'included' })).toEqual(['included', 'error tax wrong_tax: What its formula gives is without the tax, and "tax" says "included". Write excluded, or repair the formula.'])
    expect(of('count()', { tax: 'included' })).toEqual(['included', 'error tax wrong_tax: This number is no amount of money, so there is no tax in it. Take "tax" out.'])
  })

  test('over several systems it is the same, in its own fields and in the numbers of which it is made', () => {
    const made = (more: Partial<PackageNumber>) => { const { number: one, problems } = checkAcross('made', { ...(MAP as unknown as MapForNumbers), numbers: { ...MAP.numbers, made: number('made', { thing: 'customer', ...more }) } }); return [one?.tax ?? null, ...problems.map(({ path, severity, code, message }) => `${severity} ${path.join('.')} ${code}: ${message}`)] }
    expect([made({ formula: 'shop_net + dealer_turnover' }), made({ formula: 'sum(shop_order.gross_total)' }), made({ formula: 'sum(shop_order.net_total) + sum(invoice.net_amount)' }), made({ formula: 'shop_turnover - shop_net' })]).toEqual([['excluded'], ['included'], ['excluded'], ['alone']])
    expect(made({ formula: 'shop_turnover + dealer_turnover' })[1]).toStartWith('error formula wrong_tax: "Shop turnover" has the tax in it, and "Dealer turnover" is without the tax.')
    expect(made({ formula: 'sum(shop_order.gross_total) / sum(invoice.net_amount)' })[1]).toStartWith('error formula wrong_tax: "Shop order total" has the tax in it, and "Net amount" is without the tax.')
    expect(made({ formula: 'shop_turnover', tax: 'excluded' })[1]).toStartWith('error tax wrong_tax: What its formula gives is with the tax in it, and "tax" says "excluded".')
  })
})

describe('a question', () => {
  test('says of each amount whether the tax is in it, and nothing where nobody has said it', () => {
    expect(notes('SELECT sum(gross_total), sum(shipping) FROM shop_order')).toEqual(['With the tax in it: "Shop order total".'])
    expect(notes('SELECT sum(net_amount) AS sold, max(net_amount) AS largest FROM invoice')).toEqual(['Without the tax: "sold" and "largest".'])
    expect(notes('SELECT shop_turnover, dealer_turnover')).toEqual(['Without the tax: "Dealer turnover".', 'With the tax in it: "Shop turnover".'])
    expect(notes('SELECT order_no, gross_total, net_total FROM shop_order ORDER BY ordered_on DESC LIMIT 20')).toEqual(['Without the tax: "Shop order total before tax".', 'With the tax in it: "Shop order total".'])
    expect(notes('SELECT count(*), sum(shipping) FROM shop_order')).toEqual([])
    expect(notes('SELECT all_turnover')).toEqual(['Without the tax: "Turnover of all".'])
    expect(notes('SELECT sum(net_total) + sum(tax_total) AS whole FROM shop_order')).toEqual(['With the tax in it: "whole".'])
  })
  test('never puts both kinds together, and hears what there is in place of them', () => {
    const both = 'They are never added up, taken from each other, divided or compared: what comes out is wrong by the tax.'
    expect(refused('SELECT sum(gross_total) + sum(net_total) FROM shop_order')).toStartWith(`wrong_tax: "Shop order total" has the tax in it, and "Shop order total before tax" is without the tax. ${both} Take two of one kind: `)
    const across = refused('SELECT shop_turnover + dealer_turnover')
    expect(across).toContain(`"Shop turnover" has the tax in it, and "Dealer turnover" is without the tax. ${both}`)
    for (const query of [
      'SELECT shop_turnover / dealer_turnover', 'SELECT shop_turnover - dealer_turnover', 'SELECT region, shop_turnover FROM customer GROUP BY region HAVING shop_turnover > dealer_turnover',
      'SELECT sum(gross_total + net_total) FROM shop_order',
    ]) expect([query, refused(query)]).toEqual([query, expect.stringContaining('wrong_tax')])
  })
  test('may take the two of one row from each other: that is the tax', () => {
    expect(notes('SELECT sum(gross_total) - sum(net_total) AS tax FROM shop_order')).toEqual([])
    expect(notes('SELECT count(*) FROM shop_order WHERE gross_total <> net_total')).toEqual([])
    expect(notes('SELECT sum(net_total) AS net FROM shop_order WHERE gross_total > net_total')).toEqual(['Without the tax: "net".'])
  })
  test('is told where something was put together with an amount of which nobody has said it', () => {
    expect(notes('SELECT sum(gross_total) + sum(shipping) AS whole FROM shop_order')).toEqual(['"Shop order total" has the tax in it, and nobody has said whether the tax is in "Shipping". So what is worked out of both can be wrong by the tax.'])
    expect(notes('SELECT sum(net_total) * 1.19 AS whole FROM shop_order')).toEqual([])
  })
  test('the model reads it beside each amount and each number', () => {
    const { text: all } = tellTables(askable(), ['What did we sell?'])
    for (const words of ['gross_total (amount in EUR, with the tax in it;', 'net_total (amount in EUR, without the tax;', 'tax_total (amount in EUR, the tax alone;', 'shipping (amount in EUR;', 'shop_turnover (in EUR, with the tax in it)', 'all_turnover (in EUR, without the tax)']) expect(all).toContain(words)
  })
  test('a map that says nothing of the tax stays as it was', () => {
    const plain = JSON.parse(JSON.stringify(MAP, (key, value: unknown) => (key === 'tax' ? undefined : value))) as Made
    expect(notes('SELECT shop_turnover + dealer_turnover', askable(plain))).toEqual([])
    expect(notes('SELECT sum(gross_total) + sum(net_total) FROM shop_order', askable(plain))).toEqual([])
  })
})

describe('what is worked out of the lines of an answer', () => {
  const lined = (query: string) => checkQuestion(query, askable(), { today: '2026-12-31', limit: 500, overLines: 500 })
  const said = (query: string): string[] => { const found = lined(query); if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`); return found.question.notes.filter((one) => /\btax\b/.test(one)) }
  const no = (query: string): string => { const found = lined(query); return found.ok ? 'asked' : found.problems.map(({ code, message }) => `${code}: ${message}`).join('\n') }
  const MONTHS = "select date_trunc('month', ordered_on) as month, shop_turnover as paid, shop_net as net, sum(tax_total) as vat, sum(shipping) as shipping from shop_order group by 1"

  test('the average of the months and a sum that grows are what their amounts are, and a share is no amount', () => {
    expect(said(`select avg(paid) as usual, median(net) as middle from (${MONTHS}) m`)).toEqual(['Without the tax: "middle".', 'With the tax in it: "usual".'])
    // the columns inside are no part of the answer, so nobody hears of them
    expect(said(`select count(*) as months from (${MONTHS}) m`)).toEqual([])
    expect(said("select date_trunc('month', ordered_on) as month, sum(shop_net) over (order by date_trunc('month', ordered_on)) as so_far from shop_order group by 1")).toEqual(['Without the tax: "so_far".'])
    expect(said("select date_trunc('month', ordered_on) as month, 100 * shop_net / sum(shop_net) over () as share from shop_order group by 1")).toEqual([])
    expect(said("select date_trunc('month', ordered_on) as month, shop_net, 100 * shop_net / sum(shop_net) over () as share from shop_order group by 1")).toEqual(['Without the tax: "Shop turnover before tax".'])
  })
  test('one with the tax is not divided by all of those without it, and the sentence says so', () => {
    expect(no("select date_trunc('month', ordered_on) as month, 100 * shop_turnover / sum(shop_net) over () as share from shop_order group by 1")).toStartWith('wrong_tax: "Shop turnover" has the tax in it, and "Shop turnover before tax" is without the tax.')
    expect(no(`select sum(paid) + sum(net) as both from (${MONTHS}) m`)).toStartWith('wrong_tax: "paid" has the tax in it, and "net" is without the tax.')
    expect(no(`select sum(net) - sum(vat) as less from (${MONTHS}) m`)).toStartWith('wrong_tax: "net" is without the tax, so there is none to take off.')
  })
  test('the price and its tax give what was paid, two amounts of the same rows differ by the tax, and of what nobody has said there is a word', () => {
    expect(said(`select sum(net) + sum(vat) as gross from (${MONTHS}) m`)).toEqual(['With the tax in it: "gross".'])
    expect(said(`select sum(paid) - sum(net) as difference from (${MONTHS}) m`)).toEqual([])
    expect(said(`select sum(paid) - sum(shipping) as goods from (${MONTHS}) m`)).toEqual(['"paid" has the tax in it, and nobody has said whether the tax is in "shipping". So what is worked out of both can be wrong by the tax.'])
  })
})
