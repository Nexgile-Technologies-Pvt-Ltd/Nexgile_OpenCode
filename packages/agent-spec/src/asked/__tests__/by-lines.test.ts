/** "Turnover by class of machine" goes over the lines of the invoices, and every rule of "Turnover" holds there too. The refusal writes all of them, and what it writes is understood (#2481). */
import { expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import { askableOf, checkQuestion } from '../index.ts'

type Field = Parameters<typeof object>[3][string]
const key = { type: 'string', agents_may: ['show', 'group', 'join'] } as Field
const code = { type: 'string', agents_may: ['show', 'group'] } as Field
const cents = { type: 'integer', agents_may: ['show', 'add_up'] } as Field
const decimal = (more = {}) => ({ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'], ...more }) as Field
const day = { type: 'string', format: 'date', agents_may: ['show', 'group'] } as Field

const TURNOVER = '(-sum(bill.net_ct * bill.rate, bill.kind == "G") + sum(bill.net_ct * bill.rate, bill.kind != "G")) / 100'
interface Given { formula?: string; where?: string | undefined; day?: string | undefined; bill?: Record<string, Field>; line?: Record<string, Field>; links?: object; crm?: Record<string, Field>; isOfBill?: boolean; more?: object; numbers?: Record<string, object> }
function asked({ formula = TURNOVER, where = 'bill.cancelled == "N" and grp != "X" and not is_missing(grp)', day: byDay = 'bill.sent_on', bill = {}, line = {}, links = {}, crm = {}, isOfBill = false, more = {}, numbers = {} }: Given = {}) {
  const objects = {
    bill: { ...object('bill', 'erp', ['no'], { no: key, buyer: key, net_ct: cents, rate: decimal(), kind: code, cancelled: code, is_paid: { type: 'boolean', agents_may: ['show', 'group'] } as Field, sent_on: day, ...bill }), title: 'Bill' },
    buyer: { ...object('buyer', 'erp', ['id'], { id: key, grp: code }), title: 'Buyer' },
    account: { ...object('account', 'crm', ['id'], { id: key, region: code, ...crm }), title: 'Account' },
    line: { ...object('line', 'erp', ['no', 'pos'], { no: key, pos: key, product: key, amount_ct: cents, ...line }), title: 'Bill line' },
    product: { ...object('product', 'erp', ['id'], { id: key, class: code }), title: 'Product' },
    rate: object('rate', 'erp', ['month', 'currency'], { month: day, currency: key, euros: decimal() }, { rates: { currency: 'currency', since: 'month', rate: 'euros', into: 'EUR' } } as never),
  }
  const ways = { a: link('a', 'line', 'no', 'bill', 'no'), b: link('b', 'line', 'product', 'product', 'id'), c: link('c', 'bill', 'buyer', 'buyer', 'id'), ...links }
  const of = isOfBill ? { object: 'bill' } : { thing: 'customer' }
  const all = askableOf({ objects, links: ways, numbers: { turnover: { ...number('turnover', { ...of, formula, ...(where !== '' && { where }), ...(byDay !== '' && { day: byDay }) } as never), ...(!isOfBill && { object: undefined }), title: 'Turnover', ...more }, ...Object.fromEntries(Object.entries(numbers).map(([id, one]) => [id, number(id, one as never)])) },
    things: { customer: thing('customer', { erp: { object: 'buyer', key: 'id' }, crm: { object: 'account', key: 'id' } }) }, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], { things: ['customer'], connections: ['erp', 'crm'] } as never)
  const check = (query: string) => checkQuestion(query, all, { today: '2026-12-31', limit: 500 } as never)
  const found = check('SELECT product.class, turnover FROM product GROUP BY product.class')
  const message = found.ok ? 'ok' : found.problems[0]!.message
  return { message, query: /Write (SELECT .*): that is "Turnover" by its lines\./.exec(message)?.[1]?.replace(' AS turnover FROM', ' FROM') ?? null, check }
}
const FROM = 'FROM line JOIN bill ON line.no = bill.no JOIN product ON line.product = product.id'
const [FORMULA, RULES] = ["(-sum(line.amount_ct * bill.rate) FILTER (WHERE bill.kind = 'G') + sum(line.amount_ct * bill.rate) FILTER (WHERE bill.kind <> 'G')) / 100", "bill.cancelled = 'N' AND buyer.grp <> 'X' AND NOT is_missing(buyer.grp)"]

test('the whole question stands in the refusal, with every rule of the number, and it is understood', () => {
  const { message, query, check } = asked()
  expect(query).toBe(`SELECT product.class, ${FORMULA} ${FROM} JOIN buyer ON bill.buyer = buyer.id WHERE ${RULES} GROUP BY product.class`)
  expect(message).toEndWith(` by its lines. Its time stands in WHERE too, as in during(bill.sent_on, '2026').`)
  const again = check(query!.replace(' GROUP BY', " AND during(bill.sent_on, '2026') GROUP BY"))
  expect(again.ok ? 'ok' : again.problems).toBe('ok')
})
test('a rule of the customer, where the customer lies in two systems and the invoice leads to both of them as one', () => {
  const { query, check } = asked({ links: { c: link('c', 'bill', 'buyer', { thing: 'customer' }) }, crm: { grp: code } })
  expect(query).toBe(`SELECT product.class, ${FORMULA} ${FROM} JOIN customer ON bill.buyer = customer.id WHERE ${RULES.replaceAll('buyer.', 'customer.')} GROUP BY product.class`)
  expect(check(query!).ok).toBe(true)
})
test('a number without rules, without a day, or with other ones', () => {
  const plain = (more: Given) => asked({ isOfBill: true, formula: 'sum(net_ct)', where: '', day: '', ...more })
  expect(plain({}).message).toEndWith(`Write SELECT product.class, sum(line.amount_ct) AS turnover ${FROM} GROUP BY product.class: that is "Turnover" by its lines.`)
  for (const [where, said] of [
    ['kind == "it\'s"', "bill.kind = 'it''s'"], ['is_paid == true', 'bill.is_paid = TRUE'], ['not is_paid', 'NOT bill.is_paid'], ['(kind == "A" or kind == "B") and cancelled == "N"', "(bill.kind = 'A' OR bill.kind = 'B') AND bill.cancelled = 'N'"], ['net_ct > 500', 'bill.net_ct > 500'],
    ['one_of(kind, "A", "B")', "bill.kind IN ('A', 'B')"], ['not one_of(kind, "A", "B")', "NOT bill.kind IN ('A', 'B')"], ['days_between(sent_on, today()) > 30', 'days_between(bill.sent_on, today()) > 30'],
  ] as const) {
    const { query, check } = plain({ where })
    expect([where, query]).toEqual([where, `SELECT product.class, sum(line.amount_ct) ${FROM} WHERE ${said} GROUP BY product.class`])
    expect([where, check(query!).ok]).toEqual([where, true])
  }
})
test('where the lines are not surely parts of it, or a rule cannot be written, somebody has to look', () => {
  const open = (more: Given) => { const { message, query } = asked(more); return [query, message.endsWith('and into WHERE which rows "Turnover" leaves out.')] }
  const plain = (more: Given) => open({ isOfBill: true, formula: 'sum(net_ct)', where: '', day: '', ...more })
  expect(plain({})).toEqual([expect.any(String), false])
  for (const [why, more] of Object.entries({
    'one in cents and one in euros': { line: { amount_ct: decimal({ agents_may: ['show'] }), amount: decimal() } }, 'with the tax and without it': { bill: { net: decimal({ tax: 'excluded' }) }, formula: 'sum(net)', line: { amount_ct: { ...cents, agents_may: ['show'] } as Field, amount: decimal({ tax: 'included' }) } },
    'no amount': { formula: 'sum(rate)' }, 'two amounts': { bill: { tax_amount_ct: cents }, formula: 'sum(net_ct + tax_amount_ct)' }, 'a rule that a question writes in another way': { where: 'starts_with(kind, "G")' },
  } as Record<string, Given>)) expect([why, ...plain(more)]).toEqual([why, null, true])
  expect(open({ more: { looks_back: '90 days' } })).toEqual([null, true])
  // made of other numbers, each with rules of its own
  const half = { thing: 'customer', formula: 'sum(bill.net_ct) / 2' }
  for (const [formula, numbers] of [['half * 2', { half }], ['half + notes', { half, notes: { ...half, where: 'bill.kind == "G"' } }]] as const) expect([formula, ...open({ formula, numbers, where: '', day: '' })]).toEqual([formula, null, true])
  const francs = { bill: { net: decimal({ currency_field: 'currency' }), currency: code }, formula: 'sum(bill.net)', line: { amount_ct: { ...cents, agents_may: ['show'] } as Field, amount: decimal() } }
  expect(open({ ...francs, more: { rates: { object: 'rate' } } })).toEqual([null, true])
  // in euros alone it is the sum of its lines
  expect(open({ ...francs, where: 'bill.currency == "EUR"' })).toEqual([`SELECT product.class, sum(line.amount) ${FROM} WHERE bill.currency = 'EUR' GROUP BY product.class`, false])
  // the customer hangs on the invoice, and the link counts for some rows only
  expect(open({ links: { c: { ...link('c', 'bill', 'buyer', 'buyer', 'id'), when: { field: 'kind', equals: 'A' } } } })[0]).toBeNull()
})
test('a column of the answer that is called like the number puts its lines in order, and chooses them', () => {
  const { query, check } = asked()
  const named = query!.replace(' FROM line', ' AS turnover FROM line')
  for (const end of ['ORDER BY turnover DESC LIMIT 1', 'HAVING turnover > 5', 'HAVING turnover > 5 ORDER BY turnover']) {
    const [same, other] = [check(`${named} ${end}`), check(`${named.replace('turnover', 'earnings')} ${end.replaceAll('turnover', 'earnings')}`)]
    expect([end, same.ok || same.problems]).toEqual([end, true])
    expect(same.ok && same.question.order).toEqual((other.ok && other.question.order) as never)
    expect(same.ok && same.question.having).toEqual((other.ok && other.question.having) as never)
  }
  // without such a name in the answer it is the number, whose rows are not those of the sum beside it
  for (const other of [`${query} ORDER BY turnover`, `${named.replace('AS turnover', 'AS earnings')} ORDER BY turnover`]) {
    const found = check(other)
    expect([other, found.ok || found.problems[0]!.message]).toEqual([other, expect.stringContaining('"Turnover" has brought its own rows')])
  }
})
test('the time of a number over several tables is not asked of the number itself', () => {
  const at = (day: string, by = 'turnover') => { const found = asked({ day }).check(`SELECT buyer.grp, turnover FROM bill JOIN buyer ON bill.buyer = buyer.id WHERE during(${by}, '2026') GROUP BY buyer.grp`); return found.ok || found.problems[0]!.message }
  expect(at('bill.sent_on')).toBe(`"turnover" is a number of the company and no day. It goes by a day of its own: write during('2026'), and leave its name out.`)
  expect(at('')).toBe(`"turnover" is a number of the company and no day. Say which column holds the day: during(bill.sent_on, '2026').`)
})
test('two links between two tables stay a question back, also where nobody asks anything of the first one', () => {
  const found = asked({ links: { d: link('d', 'line', 'pos', 'product', 'id') } }).check('SELECT product.class, turnover FROM line JOIN product GROUP BY product.class')
  expect(found.ok || found.problems[0]!.message).toBe('There are several links between these tables. Say which one is meant with ON: product.id = line.product, or product.id = line.pos.')
})
