/** The exchange rate that stands in the row of each invoice: an amount with it is one in the other currency, and only one way round (#2215). */
import { describe, expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import { changedInRow, checkAcross, checkNumber, type MapForNumbers } from '../../meanings/index.ts'
import { ObjectSchema, type PackageNumber } from '../../schema/index.ts'
import type { Expr } from '../../expr/index.ts'
import { amountsWithoutRate, type Askable, askableOf, checkQuestion, tellTables } from '../index.ts'

const text = (more: object = {}) => ({ type: 'string', agents_may: ['show', 'group', 'join'], ...more })
const amount = (more: object = {}) => ({ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'], ...more })
const rate = (from: string, to: string, more: object = {}) => ({ type: 'string', format: 'decimal', agents_may: ['show'], rate: { from, to }, ...more })
const byId = <T extends { id: string }>(...all: T[]): Record<string, T> => Object.fromEntries(all.map((one) => [one.id, one]))
const MAP = {
  objects: byId(
    // the rate says what one unit of the currency is worth in euros
    object('invoice', 'erp', ['no'], {
      no: text(), day: text({ format: 'date' }), customer_no: text(), currency: text({ title: 'Currency' }), pieces: { type: 'integer', agents_may: ['show', 'add_up'] },
      net: amount({ title: 'Net', currency_field: 'currency' }), net_eur: amount({ title: 'Net in euros', currency: 'EUR' }), fee: amount({ title: 'Fee' }), chf: amount({ title: 'Fee in francs', currency: 'CHF' }), kurs: rate('currency', 'EUR', { title: 'Kurs' }),
    }),
    // the factor says how many units of the currency one euro is worth
    object('posting', 'nav', ['no'], { no: text(), invoice_no: text(), currency_code: text(), amount: amount({ currency_field: 'currency_code' }), lcy: amount({ currency: 'EUR' }), factor: rate('EUR', 'currency_code') }),
    // each company code has a currency of its own
    object('document', 'sap', ['no'], { no: text(), waers: text(), hwaer: text(), wrbtr: amount({ currency_field: 'waers' }), dmbtr: amount({ currency_field: 'hwaer' }), kursf: rate('waers', 'hwaer') }),
    object('customer-row', 'crm', ['customer_no'], { customer_no: text(), region: text() }),
  ),
  things: {}, numbers: {}, links: byId(link('invoice-customer', 'invoice', 'customer_no', 'customer-row', 'customer_no'), link('posting-invoice', 'posting', 'invoice_no', 'invoice', 'no')),
}
const askable: Askable = askableOf({ ...(MAP as unknown as MapForNumbers), examples: {} }, Object.keys(MAP.objects), () => true, ['sales'], { things: [], connections: ['crm', 'erp', 'nav', 'sap'] })
const check = (query: string) => checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
const asked = (query: string): string => {
  const found = check(query)
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question.columns.map(({ title, unit, currencyFrom }) => `${title}: ${unit ?? '-'}${currencyFrom === undefined ? '' : ` ${currencyFrom}`}`).join(' | ')
}
const refused = (query: string): string => { const found = check(query); if (found.ok) throw new Error(`Nobody refused it: ${query}`); return found.problems.map(({ code, message }) => `${code}: ${message}`).join(' ') }

const said = (expr: Expr): string => {
  switch (expr.kind) {
    case 'reference': return (expr.reference as { path: string[] }).path.join('/')
    case 'literal': return String(expr.value)
    case 'call': return `${expr.name}(${expr.args.map(said).join(', ')})`
    case 'not':
    case 'minus': return `${expr.kind} ${said(expr.of)}`
    default: return `(${said(expr.left)} ${expr.op} ${said(expr.right)})`
  }
}

describe('a question', () => {
  test('has an amount with the rate of its row in the other currency', () => {
    for (const [query, wanted] of [
      ['select sum(net * kurs) as net from invoice', 'net: EUR'],
      ['select sum(kurs * net) as net from invoice', 'net: EUR'],
      ['select customer_no, sum(net * kurs) as net from invoice group by customer_no', 'customer_no: - | net: EUR'],
      ['select no, net * kurs as net from invoice where net * kurs > 1000', 'no: - | net: EUR'],
      ['select sum(net * kurs) - sum(net_eur) as difference from invoice', 'difference: EUR'],
      ['select sum(net * kurs - net_eur) as difference from invoice', 'difference: EUR'],
      ['select sum(net * (kurs / 100)) as net from invoice', 'net: EUR'],
      ['select sum(pieces * net * kurs) as net from invoice', 'net: EUR'],
      ['select sum(pieces * kurs * net) as net from invoice', 'net: EUR'],
      ['select sum(net / (1 / kurs)) as net from invoice', 'net: EUR'],
      // nobody has said the currency of the fee, and with the rate it is one in euros
      ['select sum(fee * kurs) as fee from invoice', 'fee: EUR'],
      ['select currency, sum(net) as net, sum(net * kurs) as eur from invoice group by currency', 'Currency: - | net: - t0.currency | eur: EUR'],
      ["select sum(net) as net, sum(net * kurs) as eur from invoice where currency = 'USD'", 'net: USD | eur: EUR'],
      // the other way round it is divided
      ['select sum(amount / factor) as amount from posting', 'amount: EUR'],
      ["select sum(lcy * factor) as amount from posting where currency_code = 'USD'", 'amount: USD'],
      ["select sum(net_eur / kurs) as net from invoice where currency = 'USD'", 'net: USD'],
      ['select hwaer, sum(wrbtr * kursf) as amount from document group by hwaer', 'hwaer: - | amount: - t0.hwaer'],
      ["select sum(wrbtr * kursf) - sum(dmbtr) as amount from document where hwaer = 'CHF'", 'amount: CHF'],
      ["select avg(kurs) as kurs from invoice where currency = 'USD'", 'kurs: -'],
      ['select currency, avg(kurs) as kurs, max(kurs) as highest from invoice group by currency', 'Currency: - | kurs: - | highest: -'],
      // the average rate of one currency is one still
      ["select sum(net) * avg(kurs) as net from invoice where currency = 'USD'", 'net: EUR'],
    ] as const) expect([query, asked(query)]).toEqual([query, wanted])
  })

  test('with the rate the wrong way round is refused, with the right formula', () => {
    const KURS = 'wrong_currency: "kurs" says how much one unit of the currency that "currency" names is worth in EUR'
    expect(refused('select sum(net / kurs) as net from invoice')).toBe(`${KURS}, so an amount in that currency is taken times it, and not divided by it. Write net * kurs.`)
    expect(refused('select no from invoice where net / kurs > 5')).toContain('Write net * kurs.')
    expect(refused('select sum(net_eur * kurs) as net from invoice')).toBe(`${KURS}, and "net_eur" is in EUR already. Take "kurs" out. For the amount in the currency that "currency" names write net_eur / kurs.`)
    expect(refused('select sum(chf * kurs) as net from invoice')).toBe(`${KURS}, and "chf" is in CHF, which is neither of them. Take the rate that belongs to this amount.`)
    expect(refused('select sum(amount * factor) as amount from posting')).toBe('wrong_currency: "factor" says how much one unit of EUR is worth in the currency that "currency_code" names, and "amount" is in the currency that "currency_code" names already. Take "factor" out. For the amount in EUR write amount / factor.')
    expect(refused("select sum(net) / avg(kurs) as net from invoice where currency = 'USD'")).toContain('is taken times it, and not divided by it.')
  })

  test('that adds up two currencies hears which column has the rate', () => {
    expect(refused('select sum(net) as net from invoice')).toBe(`wrong_currency: These amounts are in the currency that "currency" names in each row, and two currencies are never added up. When all of them are meant, take net * kurs, with the rate of each row: it is in EUR. For one currency alone, write WHERE currency = 'EUR', or GROUP BY currency.`)
    expect(refused('select sum(amount) as amount from posting')).toContain('take amount / factor, with the rate of each row: it is in EUR.')
    expect(refused('select sum(wrbtr) as amount from document')).not.toContain('kursf')
  })

  test('takes the two currencies of the row with the rate, wherever something is worked out of it, and never where it is only shown', () => {
    const trees = (query: string): unknown[] => {
      const found = check(query)
      if (!found.ok) throw new Error(found.problems[0]!.message)
      const { columns, where, having, order, keys, chosen = [] } = found.question
      return [...keys.map((key) => (key.kind === 'number' ? said(key.expr) : 'field' in key ? key.field : key.kind)), ...columns.flatMap(({ from }) => ('formula' in from ? [said(from.formula)] : [])), ...[where, having, ...order.map(({ by }) => ('formula' in by ? by.formula : null)), ...chosen.map((one) => one.where)].flatMap((expr) => (expr ? [said(expr)] : []))]
    }
    expect(trees('select sum(net * kurs) as net from invoice')).toEqual(['sum((t0.net * rate_in_row(t0.kurs, t0.currency, EUR)))'])
    expect(trees('select no, kurs, net * kurs as eur from invoice where kurs > 2 and net * kurs > 100 order by net * kurs desc')).toEqual(['t0.no', 't0.kurs', '(t0.net * rate_in_row(t0.kurs, t0.currency, EUR))', '((t0.kurs > 2) and ((t0.net * rate_in_row(t0.kurs, t0.currency, EUR)) > 100))'])
    expect(trees("select avg(kurs) as kurs from invoice where currency = 'USD'")).toEqual(['average(rate_in_row(t0.kurs, t0.currency, EUR))', '(t0.currency == USD)'])
    expect(trees('select invoice_no, sum(amount / factor) as eur from posting group by invoice_no having sum(amount / factor) > 5')).toEqual(['t0.invoice_no', 'sum((t0.amount / rate_in_row(t0.factor, EUR, t0.currency_code)))', '(sum((t0.amount / rate_in_row(t0.factor, EUR, t0.currency_code))) > 5)'])
    expect(trees('select count(*) as customers from customer_row where customer_no in (select customer_no from invoice where net * kurs > 100)')).toContain('((t1.net * rate_in_row(t1.kurs, t1.currency, EUR)) > 100)')
    const number = checkNumber({ formula: 'sum(net * kurs) / count(net * kurs > 5)', where: 'net * kurs > 1 and kurs > 0' } as never, { fields: MAP.objects.invoice!.fields } as never)
    expect([said(number.formula!), said(number.where!), number.columns]).toEqual(['(sum((net * rate_in_row(kurs, currency, EUR))) / count(((net * rate_in_row(kurs, currency, EUR)) > 5)))', '(((net * rate_in_row(kurs, currency, EUR)) > 1) and (kurs > 0))', ['net', 'kurs', 'currency']])
  })

  test('takes them behind ON too, in the question and in what only chooses rows', () => {
    const only = (query: string): string[] => {
      const found = check(query)
      if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
      return [...found.question.tables, ...(found.question.chosen ?? []).flatMap(({ tables }) => tables)].flatMap(({ on }) => (on?.only ? [said(on.only)] : []))
    }
    expect(only('select count(*) as n from posting p join invoice i on i.no = p.invoice_no and i.net * i.kurs < 20')).toEqual(['((t1.net * rate_in_row(t1.kurs, t1.currency, EUR)) < 20)'])
    expect(only('select count(*) as n from posting p left join invoice i on i.no = p.invoice_no and p.amount / p.factor > 5')).toEqual(['((t0.amount / rate_in_row(t0.factor, EUR, t0.currency_code)) > 5)'])
    expect(only('select count(*) as n from customer_row c where exists (select 1 from invoice i join posting p on p.invoice_no = i.no and p.amount / p.factor > 5 where i.customer_no = c.customer_no)')).toEqual([expect.stringMatching(/^\(\(t\d\.amount \/ rate_in_row\(t\d\.factor, EUR, t\d\.currency_code\)\) > 5\)$/)])
    // alone it is what stands there
    expect(only('select count(*) as n from posting p join invoice i on i.no = p.invoice_no and i.kurs > 2')).toEqual(['(t1.kurs > 2)'])
  })
  test('over the lines of another query has the amount changed already', () => {
    const over = (query: string) => { const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500, overLines: 1000 }); return found.ok ? found.question.over !== undefined : found.problems[0]!.message }
    expect(over('select sum(n * k) as net from (select no, net as n, kurs as k from invoice) as x')).toContain('"k" is the exchange rate of its row')
    expect(over('select avg(n) as net from (select customer_no, sum(net * kurs) as n from invoice group by customer_no) as x')).toBe(true)
  })

  test('counts beside it how many amounts are left out because nobody entered their rate', () => {
    const beside = (query: string) => {
      const found = check(query)
      if (!found.ok) throw new Error(found.problems[0]!.message)
      return amountsWithoutRate(found.question, askable).map(({ asks, alone, note }) => [said(asks.where!), asks.tables.length, alone && said(alone.asks.where!), note([['2']]), alone && alone.note([['1']]), note([['0']])])
    }
    // behind ON the row is left out for want of its rate as well, and the condition would hide it
    const behindOn = check('select count(*) as n from posting p join invoice i on i.no = p.invoice_no and i.net * i.kurs < 20 and i.pieces > 3')
    if (!behindOn.ok) throw new Error(behindOn.problems[0]!.message)
    expect(amountsWithoutRate(behindOn.question, askable).map(({ asks, note }) => [said(asks.where!), asks.tables.map(({ on }) => on?.only && said(on.only)), note([['1']])])).toEqual([[
      '((not is_missing(t1.currency) and not (t1.currency == EUR)) and (is_missing(t1.kurs) or (t1.kurs == 0)))', [undefined, '(t1.pieces > 3)'], '1 row of "Invoices" in another currency has no exchange rate in "Kurs", so its amount is left out here.',
    ]])
    const KURS = '((not is_missing(t0.currency) and not (t0.currency == EUR)) and (is_missing(t0.kurs) or (t0.kurs == 0)))'
    const left = (many: string, has: string, its: string) => `${many} of "Invoices" in another currency ${has} no exchange rate in "Kurs", so ${its} left out here.`
    expect(beside('select sum(net * kurs) as net from invoice')).toEqual([[KURS, 1, null, left('2 rows', 'have', 'their amounts are'), null, null]])
    // only the rows that count, and what is asked of the amount itself is no reason to leave them out of this count
    expect(beside('select no, net * kurs as eur from invoice where net * kurs > 100')).toEqual([[KURS, 1, null, left('2 rows', 'have', 'their amounts are'), null, null]])
    expect(beside("select sum(case when pieces > 3 then net * kurs end) as net from invoice where day >= '2026-01-01'").map(([where]) => where)).toEqual([expect.stringContaining('2026-01-01')])
    // the factor of the other system, once, however often it is asked for
    expect(beside('select sum(amount / factor) as eur, max(amount / factor) as most from posting').map(([where]) => where)).toEqual(['((not is_missing(t0.currency_code) and not (EUR == t0.currency_code)) and (is_missing(t0.factor) or (t0.factor == 0)))'])
    // over two tables whoever cannot count the pairs counts the rows of the one
    expect(beside('select c.region, sum(i.net * i.kurs) as net from invoice i join customer_row c on c.customer_no = i.customer_no group by c.region')).toEqual([[KURS, 2, KURS, left('2 rows', 'have', 'their amounts are'), '1 row of "Invoices" in another currency has no exchange rate in "Kurs", and where it counts here, its amount is left out.', null]])
    for (const none of ['select sum(net_eur) as net from invoice', 'select no, kurs from invoice where kurs > 2', 'select count(*) as n from invoice']) expect([none, beside(none)]).toEqual([none, []])
  })

  test('puts no rates of two currencies together', () => {
    expect(refused('select avg(kurs) as kurs from invoice')).toBe(`wrong_currency: "kurs" is the rate of the currency that "currency" names in each row, and two currencies have no average in common. Write WHERE currency = 'USD', or GROUP BY currency. An amount is taken with the rate of its own row, inside of the sum: sum(amount * kurs).`)
    expect(refused('select max(factor) as factor from posting')).toContain('inside of the sum: sum(amount / factor).')
  })

  test('the model hears which way round each rate is', () => {
    const told = tellTables(askable, ['What is the net of all invoices?', 'posting document']).text
    expect(told).toContain('- kurs (exchange rate of its row: an amount in the currency that currency names * kurs is in EUR, and an amount in EUR / kurs is in the currency that currency names; show)')
    expect(told).toContain('- factor (exchange rate of its row: an amount in EUR * factor is in the currency that currency_code names, and an amount in the currency that currency_code names / factor is in EUR; show)')
  })
})

describe('a number', () => {
  const table = { fields: MAP.objects.invoice!.fields } as never
  const of = (formula: string, more: object = {}) => { const { problems, currency } = checkNumber({ formula, ...more } as never, table); return [currency, ...problems.map(({ code, path, message }) => `${code} ${path.join('.')}: ${message}`)] }
  test('over one table takes the rate of each row', () => {
    expect(of('sum(net * kurs)', { unit: 'EUR' })).toEqual(['EUR'])
    expect(of('sum(net * kurs) - sum(net_eur)', { unit: 'EUR' })).toEqual(['EUR'])
    expect(of('sum(fee * kurs)', { unit: 'EUR' })).toEqual(['EUR'])
    expect(of('sum(net) * average(kurs)', { where: 'currency == "USD"' })).toEqual(['EUR'])
    expect(of('sum(net * kurs)', { unit: 'USD' })[1]).toStartWith('wrong_currency unit: This number comes out in EUR')
    expect(of('sum(net / kurs)')[1]).toEndWith('Write net * kurs.')
    expect(of('sum(net_eur * kurs)')[1]).toContain('"net_eur" is in EUR already. Take "kurs" out.')
    expect(of('sum(net_eur)', { where: 'net / kurs > 5' })[1]).toStartWith('wrong_currency where: "kurs" says')
    expect(of('sum(net)')[1]).toBe('wrong_currency formula: The amounts in "net" are in the currency that "currency" names in each row, and two currencies cannot be added up. "kurs" holds the exchange rate of each row: write net * kurs, and it is in EUR. Or let only one currency count: currency == "EUR" in "where".')
    expect(of('average(kurs)')[1]).toStartWith('wrong_currency formula: "kurs" is the rate of the currency')
  })

  test('over things takes it too, wherever the rate stands', () => {
    const over = (formula: string, more: Partial<PackageNumber> = {}) => {
      const map = { ...MAP, things: byId(thing('customer', { crm: { object: 'customer-row', key: 'customer_no' } })), numbers: byId(number('euros', { title: 'Euros', thing: 'customer', formula, unit: 'EUR', ...more })) } as unknown as MapForNumbers
      return checkAcross('euros', map).problems.map(({ code, path, message }) => `${code} ${path.join('.')}: ${message}`)
    }
    expect(over('sum(invoice.net * invoice.kurs)')).toEqual([])
    expect(over('sum(posting.amount / posting.factor)')).toEqual([])
    expect(over('sum(invoice.net / invoice.kurs)')).toEqual(['wrong_currency formula: "invoice.kurs" says how much one unit of the currency that "invoice.currency" names is worth in EUR, so an amount in that currency is taken times it, and not divided by it. Write invoice.net * invoice.kurs.'])
    expect(over('sum(invoice.net)')[0]).toContain('write invoice.net * invoice.kurs')
    // the amount of a posting, with the rate of its invoice: another currency
    expect(over('sum(posting.amount * invoice.kurs)')[0]).toContain('which is neither of them')
  })

  test('the formula for an amount', () => {
    const fields = (id: 'invoice' | 'posting' | 'document') => MAP.objects[id]!.fields as never
    expect([changedInRow('net', fields('invoice')), changedInRow('amount', fields('posting')), changedInRow('net_eur', fields('invoice')), changedInRow('wrbtr', fields('document')), changedInRow('nobody', fields('invoice'))])
      .toEqual([{ formula: 'net * kurs', rate: 'kurs', currency: 'EUR' }, { formula: 'amount / factor', rate: 'factor', currency: 'EUR' }, null, null, null])
  })
})

describe('the map', () => {
  const made = (more: object) => ObjectSchema.safeParse({ ...object('x', 'erp', ['no'], { no: text() }), fields: { no: text(), cur: text(), day: text({ format: 'date' }), a: { type: 'string', format: 'decimal', ...more } } })
  const why = (more: object): string[] => (made(more).error?.issues ?? []).filter(({ path }) => path[1] === 'a').map(({ path, message }) => `${path.slice(2).join('.')}: ${message}`)
  test('a rate has two sides, each of them a currency or the field that holds it', () => {
    for (const [from, to] of [['cur', 'EUR'], ['EUR', 'cur'], ['USD', 'EUR']] as const) expect(why({ rate: { from, to } })).toEqual([])
    expect(why({ rate: { from: 'curr', to: 'EUR' } })).toEqual(['rate.from: There is no field "curr" in "fields", and a currency has three capital letters, such as EUR. Did you mean "cur"?'])
    expect(why({ rate: { from: 'day', to: 'EUR' } })).toEqual(['rate.from: "day" is no text. Name the field that holds the currency, such as USD, or write one.'])
    expect(why({ rate: { from: 'cur', to: 'a' } })).toEqual(['rate.to: "a" is the rate itself. Name the field that holds the currency, or write one such as EUR.'])
    expect(why({ rate: { from: 'cur', to: 'cur' } })).toEqual(['rate.to: Both sides are "cur", and a currency is always worth 1 of itself. Name the other one.'])
    expect(why({ rate: { from: 'cur', to: 'EUR' }, currency: 'EUR' })).toEqual(['rate: "a" says what a currency is worth, so it is no amount and is counted in nothing. Take "currency" out, or "rate".'])
    expect(why({ rate: { from: 'cur', to: 'EUR' }, agents_may: ['show', 'add_up'] })).toEqual([expect.stringContaining('a sum of rates says nothing')])
    expect(why({ format: 'date', rate: { from: 'cur', to: 'EUR' } })).toEqual(['rate: Only a number is a rate. Say "format: decimal" for "a", or take "rate" out.'])
    expect(why({ rate: { from: 'cur' } })).toHaveLength(1)
    // a form that nobody has filled in yet
    expect(why({ rate: { from: 'cur', to: '' } })).toEqual(['rate.to: Write a currency here, such as EUR, or the field of this object that names the currency of each row.'])
  })
})
