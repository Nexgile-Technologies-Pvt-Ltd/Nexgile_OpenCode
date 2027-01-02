/** 54 credit notes "and 11,414,244.52": the right amount was 114,142.45 EUR, and nothing said that the source keeps cents (#2539). */
import { describe, expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import type { ObjectField } from '../../schema/objects.ts'
import { type Askable, askableOf, calledMoney, CENTS, centsLimits, checkQuestion, IN_CENTS, isKeptInCents, speaksOfCents } from '../index.ts'

type Field = Parameters<typeof object>[3][string]
const key = (title: string) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'] }) as Field
const whole = (title?: string, more: object = {}) => ({ type: 'integer', ...(title !== undefined && { title }), agents_may: ['show', 'group', 'add_up'], ...more }) as Field
const world = (): Askable => {
  const objects = {
    customer: { ...object('customer', 'erp', ['no'], { no: key('Customer number'), region: { type: 'string', agents_may: ['show', 'group'] } as Field }), title: 'Customer' },
    bill: { ...object('bill', 'erp', ['no'], { no: key('Number'), customer_no: key('Customer number'), day: { type: 'string', format: 'date', agents_may: ['show', 'group'] } as Field, netto_ct: whole('Net in cents'), fee_ct: whole('Fee in cents'), pieces: whole('Pieces'), rate: { type: 'string', format: 'decimal', title: 'Exchange rate', agents_may: ['show'] } as Field, paid: { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] } as Field }), title: 'Bill' },
  }
  const of = (id: string, more: object) => number(id, { object: 'bill', day: 'day', ...more } as never)
  const numbers = {
    turnover: of('turnover', { formula: 'sum(netto_ct)', unit: 'EUR' }), plain: of('plain', { formula: 'sum(netto_ct)' }), euros: of('euros', { formula: 'sum(netto_ct) / 100', unit: 'EUR' }), rappen: of('rappen', { formula: 'sum(netto_ct)', unit: 'Rappen' }), bills: of('bills', { formula: 'count()', unit: 'bills' }),
    both: of('both', { formula: 'sum(netto_ct) + sum(fee_ct)', unit: 'EUR' }), rates: of('rates', { formula: 'average(rate)', unit: 'EUR' }), share: of('share', { formula: '100 * sum(pieces) / count()', unit: '%' }), square: of('square', { formula: 'sum(netto_ct * fee_ct)', unit: 'EUR' }),
    bought: number('bought', { thing: 'client', formula: 'sum(bill.netto_ct)', unit: 'EUR', day: 'bill.day' } as never), bought_euros: number('bought-euros', { thing: 'client', formula: 'bought / 100', unit: 'EUR' } as never), each: number('each', { thing: 'client', formula: 'bought / orders', unit: 'EUR' } as never), orders: number('orders', { thing: 'client', formula: 'count_different(bill.no)', day: 'bill.day' } as never),
  }
  const links = { a: link('a', 'bill', 'customer_no', 'customer', 'no') }
  return askableOf({ objects, links, numbers: Object.fromEntries(Object.values(numbers).map((one) => [one.id, one])), things: { client: thing('client', { erp: { object: 'customer', key: 'no' } }) }, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], { things: ['client'], connections: ['erp'] } as never)
}
const all = world()
const checked = (query: string, overLines?: number) => {
  const found = checkQuestion(query, all, { today: '2026-12-31', limit: 500, ...(overLines !== undefined && { overLines }) } as never)
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
const units = (query: string) => checked(query).columns.map(({ unit }) => unit)
const notes = (query: string, overLines?: number) => checked(query, overLines).notes.filter((note) => note.includes(IN_CENTS))

describe('a column that is kept in cents', () => {
  const is = (name: string, more: object = {}) => isKeptInCents(name, { type: 'integer', ...more } as ObjectField)
  test('says so by its name, its title or its description', () => {
    for (const name of ['NETTO_CT', 'amount_cents', 'priceCents', 'betrag_cent', 'total_cts', 'montant_centimes', 'importe_centavos']) expect([name, is(name)]).toEqual([name, true])
    for (const title of ['Net in cents', 'Tagessatz in Cent', 'Prix en centimes', 'Importe en céntimos', 'Importo in centesimi', 'Valor em centavos', 'Amount, ct', '金額（セント）', '금액(센트)']) expect([title, is('x', { title })]).toEqual([title, true])
    for (const description of ['What was billed, in cents.', 'Kept as whole cents.', 'In ganzen Cent, ohne Steuer.', 'In the smallest currency unit.', 'Amount in minor units', '金额，单位：分', 'en centimes']) expect([description, is('x', { description })]).toEqual([description, true])
    expect(is('NETTO_CT', { type: 'string', format: 'decimal' })).toBe(true)
  })
  test('and nothing else does', () => {
    for (const name of ['VISIT_CT', 'order_ct', 'ct', 'center', 'cost_center_id', 'accent', 'percent', 'netto']) expect([name, is(name)]).toEqual([name, false])
    for (const title of ['Per cent of the price', 'Price, pro Cent', 'Net amount']) expect([title, is('x', { title })]).toEqual([title, false])
    for (const description of ['Without the cents.', 'Rounded, so that no cents stand there', 'A hundred is one percent']) expect([description, is('x', { description })]).toEqual([description, false])
    // somebody has said in the map what it is, and a text or a day is no amount
    for (const more of [{ type: 'string', format: 'decimal', currency: 'EUR' }, { type: 'string' }, { type: 'string', format: 'date' }, { type: 'boolean' }, { unit: 'pcs' }, { unit_field: 'uom' }]) expect([more, is('NETTO_CT', more)]).toEqual([more, false])
  })
})

describe('the unit of what is made of it', () => {
  test('is cents until somebody divides by a hundred', () => {
    for (const formula of ['sum(netto_ct)', 'avg(netto_ct)', 'min(netto_ct)', 'max(netto_ct)', 'sum(netto_ct * rate)', 'sum(netto_ct * pieces)', 'sum(netto_ct) + sum(fee_ct)', 'sum(netto_ct) - sum(fee_ct)', '-sum(netto_ct)', 'sum(netto_ct) / count(*)', 'round(avg(netto_ct), 2)', 'sum(netto_ct) FILTER (WHERE pieces > 2)', '2 * sum(netto_ct)', 'sum(netto_ct) / 12', 'sum(netto_ct) / 250', 'sum(netto_ct) / (sum(pieces) / 100)', '5 + sum(netto_ct)', 'sum(netto_ct) + 5'])
      expect([formula, units(`SELECT ${formula} AS x FROM bill`), notes(`SELECT ${formula} AS x FROM bill`)]).toEqual([formula, [CENTS], ['"x" is an amount in cents.']])
  })
  test('and no longer afterwards', () => {
    for (const formula of ['sum(netto_ct) / 100', 'sum(netto_ct) / 100.0', 'sum(netto_ct / 100)', 'round(sum(netto_ct) / 100.0, 2)', 'sum(netto_ct) * 0.01', '0.01 * sum(netto_ct)', 'sum(netto_ct * rate) / 100', 'sum(netto_ct) / 100000', '100 * sum(fee_ct) / sum(netto_ct)', 'sum(netto_ct) / sum(fee_ct)', 'sum(pieces)', 'count(DISTINCT netto_ct)', 'count(*) / sum(netto_ct)', 'sum(netto_ct * fee_ct)', 'sum(pieces) / 100'])
      expect([formula, units(`SELECT ${formula} AS x FROM bill`), notes(`SELECT ${formula} AS x FROM bill`)]).toEqual([formula, [null], []])
    expect(units('SELECT sum(paid) AS x FROM bill')).toEqual(['EUR'])
  })
  test('in a list as well', () => {
    expect(units('SELECT no, netto_ct, netto_ct / 100 AS net, netto_ct * 2 AS twice, pieces, paid FROM bill')).toEqual([null, CENTS, null, CENTS, null, 'EUR'])
    expect(notes('SELECT no, netto_ct, netto_ct / 100 AS net FROM bill')).toEqual(['"Net in cents" is an amount in cents.'])
  })
})

describe('a number of the company over cents', () => {
  test('is in cents, whatever currency it names, and keeps a word of its own', () => {
    expect(units('SELECT turnover, plain, euros, rappen, bills FROM bill')).toEqual([CENTS, CENTS, 'EUR', 'Rappen', 'bills'])
    expect(units('SELECT round(turnover FILTER (WHERE pieces > 2), 1) AS a, sum(turnover FILTER (WHERE pieces > 2)) AS b FROM bill')).toEqual([CENTS, CENTS])
    expect(units('SELECT turnover / 100 AS a, turnover / bills AS b FROM bill')).toEqual([null, CENTS])
  })
  test('over several tables too', () => {
    expect(units('SELECT bought, bought_euros, each, orders')).toEqual([CENTS, 'EUR', CENTS, null])
    expect(units('SELECT region, bought FROM customer GROUP BY region')).toEqual([null, CENTS])
    expect(units('SELECT bought / 100 AS a, 100 * each / bought AS b')).toEqual(['EUR', null])
    expect(units('SELECT bill.netto_ct, bill.day, orders FROM bill GROUP BY bill.netto_ct, bill.day')).toEqual([CENTS, null, null])
  })
})

test('a number that calls cents EUR is found, for whoever answers for it', () => {
  const bill = { unit: 'EUR', table: 'Bill', field: 'Net in cents' }
  expect(['turnover', 'plain', 'euros', 'rappen', 'bills', 'bought', 'bought-euros', 'each', 'orders', 'nothing', 'both', 'rates', 'square'].map((id) => calledMoney(id, all))).toEqual([bill, null, null, null, null, bill, null, bill, null, null, bill, null, null])
})

test('what is worked out of the lines knows it too', () => {
  const over = (formula: string) => { const { over: made, notes: said } = checked(`SELECT ${formula} AS x FROM (SELECT customer_no, sum(netto_ct) AS net, count(*) AS n, sum(paid) AS paid FROM bill GROUP BY customer_no) t`, 1_000) ; return [(made!.one ?? made!.each!.columns).map(({ column }) => column.unit), said.filter((note) => note.includes(IN_CENTS))] }
  for (const [formula, unit] of [['avg(net)', CENTS], ['max(net)', CENTS], ['avg(net) / 100', null], ['avg(net / 100)', null], ['avg(net) * 0.01', null], ['0.01 * avg(net)', null], ['sum(net) / sum(n)', CENTS], ['sum(net) / 7', CENTS], ['sum(net) * 2', CENTS], ['avg(paid)', 'EUR'], ['sum(paid) / 100', 'EUR'], ['sum(paid) / sum(n)', 'EUR']] as const)
    expect([formula, ...over(formula)]).toEqual([formula, [unit], unit === CENTS ? ['"x" is an amount in cents.'] : []])
  expect(() => over('sum(net) + sum(paid)')).toThrow('One is in cents and the other one in EUR')
  expect(() => over('sum(net) / sum(paid)')).toThrow('One is in cents and the other one in EUR')
})

test('a unit that is no currency is kept in what is worked out of the lines, and two of them are not added up', () => {
  const unit = (formula: string) => checked(`SELECT ${formula} AS x FROM (SELECT customer_no, bills, rappen, turnover, share, sum(pieces) AS n FROM bill GROUP BY customer_no) t`, 1_000).over!.one!.map(({ column }) => column.unit)[0]
  for (const [formula, is] of [['avg(bills)', 'bills'], ['sum(bills) / 2', 'bills'], ['sum(bills) / sum(n)', 'bills'], ['sum(bills) * 2', 'bills'], ['2 * sum(bills)', 'bills'], ['sum(rappen) / sum(bills)', null], ['sum(turnover) / sum(bills)', CENTS], ['sum(bills) / sum(turnover)', null], ['sum(n) / sum(bills)', null], ['max(share)', '%'], ['max(share) / 2', null], ['max(share) / max(share)', null], ['sum(n) * max(share)', null], ['sum(bills) / 100', 'bills'], ['sum(bills) * 0.01', 'bills']] as const)
    expect([formula, unit(formula)]).toEqual([formula, is])
  expect(() => unit('sum(bills) + sum(turnover)')).toThrow('One is in bills and the other one in cents')
})

describe('a limit that is held against an amount in cents', () => {
  const limits = (query: string) => centsLimits(checked(query), all).map(({ title, cents }) => `${title} ${cents}`)
  test('is found wherever a query can choose by it', () => {
    const net = 'Net in cents 10000'
    for (const where of ['netto_ct > 10000', '10000 < netto_ct', 'netto_ct >= 10000 AND pieces > 3', 'NOT netto_ct = 10000', '-netto_ct < -10000', 'netto_ct * rate > 10000', 'netto_ct > 10000 OR netto_ct < -10000', 'netto_ct + fee_ct > 10000'])
      expect([where, limits(`SELECT count(*) AS n FROM bill WHERE ${where}`)]).toEqual([where, [net]])
    expect(limits('SELECT count(*) AS n FROM bill WHERE netto_ct BETWEEN 10000 AND 20000 AND fee_ct > 10000')).toEqual([net, 'Net in cents 20000', 'Fee in cents 10000'])
    expect(limits('SELECT count(*) FILTER (WHERE netto_ct > 10000) AS n FROM bill')).toEqual([net])
    expect(limits('SELECT customer_no, sum(netto_ct) AS x FROM bill GROUP BY customer_no HAVING sum(netto_ct) > 10000')).toEqual([net])
    expect(limits('SELECT customer_no, turnover FROM bill GROUP BY customer_no HAVING turnover > 10000')).toEqual([net])
    expect(limits('SELECT count(*) AS n FROM customer WHERE EXISTS (SELECT 1 FROM bill WHERE bill.customer_no = customer.no AND bill.netto_ct > 10000)')).toEqual([net])
    expect(limits('SELECT region, bought FROM customer GROUP BY region HAVING bought > 10000')).toEqual(['Boughts 10000'])
    expect(limits('SELECT region, bought FROM customer GROUP BY region HAVING 10000 < bought AND -20000 < bought')).toEqual(['Boughts 10000', 'Boughts 20000'])
  })
  test('and nothing else is', () => {
    for (const where of ['netto_ct / 100 > 10000', 'netto_ct * 0.01 > 10000', 'netto_ct > 0', 'netto_ct > fee_ct', 'pieces > 10000', 'paid > 10000', 'netto_ct IS NULL', 'netto_ct / fee_ct > 10000', 'netto_ct * fee_ct > 10000'])
      expect([where, limits(`SELECT count(*) AS n FROM bill WHERE ${where}`)]).toEqual([where, []])
    expect(limits('SELECT region, bought_euros FROM customer GROUP BY region HAVING bought_euros > 10000')).toEqual([])
    expect(limits('SELECT sum(netto_ct) AS x FROM bill')).toEqual([])
  })
  test('is meant like this by whoever speaks of cents', () => {
    for (const asking of ['above 500 cents', 'über 500 Cent', 'plus de 500 centimes', 'más de 500 céntimos', 'oltre 500 centesimi', 'mais de 500 centavos', '500セント以上', '500센트 이상', 'über 500 ct']) expect([asking, speaksOfCents(asking)]).toEqual([asking, true])
    for (const asking of ['above 500 euros', '5 per cent of the orders', 'center of costs', 'in the recent weeks', 'pour cent', 'Zentrum']) expect([asking, speaksOfCents(asking)]).toEqual([asking, false])
  })
})
