import { describe, expect, test } from 'bun:test'
import type { Expr } from '../../../expr/index.ts'
import { checkFormula } from '../../number.ts'
import { checkAcross, DEEPEST_NUMBER, MOST_PARTS, type AcrossNumber, type FieldAt } from '../index.ts'
import { company, link, number, object, thing } from './company.ts'

const said = (expr: Expr): string => {
  switch (expr.kind) {
    case 'literal': return expr.type === 'text' ? `"${expr.value}"` : String(expr.value)
    case 'reference': return expr.reference.root === 'row' ? expr.reference.path.join('.') : expr.reference.root
    case 'call': return `${expr.name}(${expr.args.map(said).join(', ')})`
    case 'not': return `not ${said(expr.of)}`
    case 'minus': return `-${said(expr.of)}`
    default: return `(${said(expr.left)} ${expr.op} ${said(expr.right)})`
  }
}
const at = (field: FieldAt | string | null): string | null => (field === null || typeof field === 'string' ? field : `${field.object}.${field.field}`)
const shown = ({ parts, values }: AcrossNumber) => ({
  parts: parts.map(({ name, object, once, calls, where, day, changed, with: rates }) => [name, once === undefined ? object : `${object}, each ${once} once`, calls.map(said).join('; '), where && said(where), at(day), ...(rates ? [`${changed.map(at).join('; ')} into ${rates.rates.into} on ${at(rates.day)}`] : [])]),
  values: values.map(({ name, formula }) => `${name} = ${said(formula)}`),
})
type Numbers = ReturnType<typeof number>[]
const mapWith = (...numbers: Numbers) => { const map = company(); for (const one of numbers) map.numbers[one.id] = one; return map }
const looked = (...numbers: Numbers) => checkAcross(numbers[0]!.id, mapWith(...numbers))
const wrong = (...numbers: Numbers) => { const { number: none, problems } = looked(...numbers); expect(none).toBeNull(); return problems.map(({ path, message }) => `${path.join('.')}: ${message}`) }
const right = (...numbers: Numbers) => { const { number: one, problems } = looked(...numbers); expect(problems).toEqual([]); return shown(one!) }
const over = (id: string, formula: string, more: Parameters<typeof number>[1] = {}) => number('mine', { thing: id, formula, ...more })

describe('a number over a thing', () => {
  test('is worked out at each of its tables, and put together afterwards', () => {
    const { number: one, problems } = checkAcross('claims-per-thousand', company())
    expect(problems).toEqual([])
    expect(shown(one!)).toEqual({
      parts: [['p0', 'letter', 'count_different(letter.claim_no)', null, 'letter.written_at'], ['p1', 'order', 'count()', '(order.state != "cancelled")', 'order.ordered_on']],
      values: ['claims = p0.0', 'orders = p1.0', 'claims_per_thousand = ((1000 * number.claims) / number.orders)'],
    })
    expect(one!.numbers).toEqual(['claims', 'orders'])
  })
  test('goes through the rows of the table that leads to everything else, so that no amount counts twice', () => {
    // the amount of an order, and the cost of each line
    expect(right(over('order', 'sum(shipping) - sum(order_line.pieces * article.cost)', { unit: 'EUR', where: 'state == "done"', day: 'ordered_on' })).parts).toEqual([
      ['p0', 'order', 'sum(order.shipping)', '(order.state == "done")', 'order.ordered_on'],
      ['p1', 'order-line', 'sum((order-line.pieces * article.cost))', '(order.state == "done")', 'order.ordered_on'],
    ])
    // the price of a list for each piece: it goes through the lines
    expect(right(over('product', 'sum(order_line.pieces * cost)', { unit: 'EUR' })).parts).toEqual([['p0', 'order-line', 'sum((order-line.pieces * article.cost))', null, null]])
  })
  test('counts a thing once that has several rows in its table', () => {
    expect(right(over('claim', 'count(reason == "broken")')).parts).toEqual([['p0', 'letter', 'count_different(letter.claim_no, (letter.reason == "broken"))', null, null]])
    expect(right(over('order', 'count()')).parts).toEqual([['p0', 'order', 'count()', null, null]])
  })
  test('goes through the one row that counts for a thing, where the map says which one that is', () => {
    const map = (...numbers: Numbers) => { const own = mapWith(...numbers); own.things.claim = thing('claim', { support: { object: 'letter', key: 'claim_no', first_by: 'written_at' } }); return own }
    const parts = (formula: string, more: Parameters<typeof number>[1] = {}) => { const { number: one, problems } = checkAcross('mine', map(over('claim', formula, more))); expect(problems).toEqual([]); return shown(one!).parts }
    // a letter without a number of a claim is no claim
    expect(parts('count()')).toEqual([['p0', 'letter, each claim once', 'count(not is_missing(letter.claim_no))', null, null]])
    expect(parts('average(stars) * count(reason == "late")', { where: 'not is_missing(stars)', day: 'written_at' })).toEqual([
      ['p0', 'letter, each claim once', 'average(letter.stars); count(((letter.reason == "late") and not is_missing(letter.claim_no)))', 'not is_missing(letter.stars)', 'letter.written_at'],
    ])
    // whoever goes over the letters themselves counts letters, and a number over an object does too
    expect(shown(checkAcross('mine', map(over('customer', 'count_different(letter.id)'))).number!).parts).toEqual([['p0', 'letter', 'count_different(letter.id)', null, null]])
    expect(shown(checkAcross('mine', map(over('customer', 'letters'), number('letters', { object: 'letter' }))).number!).parts).toEqual([['p0', 'letter', 'count()', null, null]])
  })
  test('counts a thing by a key of several fields too, where the map says which of its rows counts', () => {
    const map = mapWith(over('pair', 'count()'))
    map.things.pair = thing('pair', { erp: { object: 'letter', key: ['claim_no', 'client_ref'], first_by: 'written_at' } })
    const { number: one, problems } = checkAcross('mine', map)
    expect(problems).toEqual([])
    expect(shown(one!).parts).toEqual([['p0', 'letter, each pair once', 'count((not is_missing(letter.claim_no) and not is_missing(letter.client_ref)))', null, null]])
  })
  test('cannot count a thing whose key has several fields and several rows', () => {
    const map = mapWith(over('pair', 'count()'))
    map.things.pair = thing('pair', { erp: { object: 'letter', key: ['claim_no', 'client_ref'] } })
    expect(checkAcross('mine', map).problems.map(({ message }) => message)).toEqual(['One "Pairs" has several rows in "letter", and its key has 2 fields, so nobody can count how many there are. Count the different values of one field: count_different(claim_no).'])
  })
  test('takes fields of tables beside it with the name of the table, and the word of the thing counts', () => {
    expect(right(over('claim', 'count_different(account.region)')).parts).toEqual([['p0', 'letter', 'count_different(account.region)', null, null]])
    expect(right(over('order', 'count(customer.country == "DE")')).parts).toEqual([['p0', 'order', 'count((buyer.country == "DE"))', null, null]])
    // who bought from us says the CRM, and the country the ERP
    expect(right(over('customer', 'count(country == "DE" and region == "North")')).parts).toEqual([['p0', 'account', 'count(((buyer.country == "DE") and (account.region == "North")))', null, null]])
    expect(right(over('claim', 'max(stars, customer.country == "DE")')).parts).toEqual([['p0', 'letter', 'max(letter.stars, (buyer.country == "DE"))', null, null]])
    expect(wrong(over('order', 'weight'))).toEqual(['formula: "weight" has another value in each row. Say what to make of them, such as sum(weight) or count_different(weight).'])
  })
  test('never takes a field of another table for one of its own: a link that comes later would change what the name means', () => {
    expect(wrong(over('order', 'count(country == "DE")'))).toEqual(['formula: The thing "order" has no field "country". A table beside it has one: write customer.country.'])
    const map = mapWith(over('claim', 'count(postcode == "1")'))
    for (const id of ['account', 'order']) map.objects[id]!.fields.postcode = { type: 'string' }
    map.things.customer!.leads!.postcode = 'erp'
    expect(checkAcross('mine', map).problems.map(({ message }) => message)).toEqual(['The thing "claim" has no field "postcode". A table beside it has one: write customer.postcode or order.postcode.'])
    expect(wrong(over('order', 'sum(weigth)'))).toEqual(['formula: The thing "order" has no field "weigth". Did you mean "weight"?'])
    expect(wrong(over('customer', 'sum(order.weigth)'))).toEqual(['formula: The thing "order" has no field "weigth". Did you mean "order.weight"?'])
    expect(wrong(over('customer', 'sum(ordr.weight)'))).toEqual(['formula: There is no thing and no object "ordr" in the map. Did you mean "order.weight"?'])
  })
  test('says it when what it needs has several rows', () => {
    expect(wrong(over('customer', 'count(order.channel == "web")'))).toEqual(['formula: One row of "Buyers" can have several of "Orders", so it would count once for each of them.'])
    expect(wrong(over('order', 'sum(shipping)', { where: 'order_line.product_no == "20"' }))).toEqual(['formula: One row of "Orders" can have several of "Order lines", so it would count once for each of them. So "sum" cannot be worked out with fields of both.'])
    expect(wrong(over('order', 'sum(shipping)', { where: 'target.region == "North"' }))).toEqual(['formula: No link of the map leads from "Orders" to "Targets". Draw one. So "sum" cannot be worked out with fields of both.'])
  })
  test('counts the different customers with an order that was not cancelled, each of them once however many orders there are', () => {
    const parts = (formula: string, more: Parameters<typeof number>[1]) => right(over('customer', formula, more)).parts
    const sold = { where: 'order.state != "cancelled"' }
    expect(parts('count_different(buyer_no)', { ...sold, day: 'order.ordered_on' })).toEqual([['p0', 'order', 'count_different(buyer.buyer_no)', '(order.state != "cancelled")', 'order.ordered_on']])
    // the day alone says it too, and so does a line of an order
    expect(parts('count_different(buyer_no)', { where: 'not is_test', day: 'order.ordered_on' })).toEqual([['p0', 'order', 'count_different(buyer.buyer_no)', 'not account.is_test', 'order.ordered_on']])
    expect(parts('count_different(region)', { where: 'order.channel == "web" and order_line.pieces > 1' })).toEqual([['p0', 'order-line', 'count_different(account.region)', '((order.channel == "web") and (order-line.pieces > 1))', null]])
    expect(parts('max(credit)', { ...sold, unit: 'EUR' })).toEqual([['p0', 'order', 'max(buyer.credit)', '(order.state != "cancelled")', null]])
    // what is added up would count once for each order, and nothing leads to an order and a claim at once
    for (const formula of ['sum(credit)', 'average(credit)']) expect(wrong(over('customer', formula, { ...sold, unit: 'EUR' }))[0]).toStartWith('formula: One row of "Buyers" can have several of "Orders", so it would count once for each of them.')
    expect(wrong(over('customer', 'count_different(buyer_no)', { where: 'order.channel == "web" and target.region == "North"' }))[0]).toStartWith('formula: One row of "Buyers" can have several of "Orders"')
    // without a word about an order it goes over the customers, as it always did
    expect(parts('count_different(buyer_no)', { where: 'not is_test' })).toEqual([['p0', 'account', 'count_different(buyer.buyer_no)', 'not account.is_test', null]])
  })
  test('does not leave out without a word who has no order at all', () => {
    const more = (where: string, day?: string) => over('customer', 'count_different(buyer_no)', { where, ...(day && { day }) })
    const start = 'formula: In "Customers" one without any "Orders" fulfils this condition too, and over the rows of "Orders" it would not count. When only those with one count, write "not is_missing(order.order_no)" beside it, with "and".'
    const whole = `${start} Those without one are all of them less the ones that have one: count_different(buyer_no) - count_different(buyer_no, not is_missing(order.order_no)).`
    for (const where of ['is_missing(order.order_no)', 'not is_test and is_missing(order.order_no)', 'not (not is_missing(order.order_no))']) expect([where, wrong(more(where))]).toEqual([where, [whole]])
    for (const where of ['region == "North" or order.state == "open"', 'not (region != "North" and order.state != "open")']) expect([where, wrong(more(where))]).toEqual([where, [start]])
    expect(wrong(over('customer', 'count_different(buyer_no, is_missing(order.order_no))'))).toEqual([whole])
    // nobody without an order has a day of one, but then no order has no number either
    expect(wrong(more('is_missing(order.order_no)', 'order.ordered_on'))).toEqual([whole])
    // a region with somebody who has no order can have others who have one, so nothing is taken from anything
    expect(wrong(over('customer', 'count_different(region)', { where: 'is_missing(order.order_no)' }))).toEqual([start])
    expect(wrong(over('customer', 'max(credit)', { unit: 'EUR', where: 'is_test or order.state == "open"' }))).toEqual([start])
    // both ways that the sentence names are numbers
    const rows = (formula: string, where?: string, day?: string) => right(over('customer', formula, { ...(where && { where }), ...(day && { day }) })).parts.map(([, object]) => object)
    expect(rows('count_different(buyer_no)', '(region == "North" or order.state == "open") and not is_missing(order.order_no)')).toEqual(['order'])
    expect(rows('count_different(buyer_no) - count_different(buyer_no, not is_missing(order.order_no))')).toEqual(['account', 'order'])
    // an order that was not sent yet is an order, and whoever asks by the day of an order means those with one
    expect(rows('count_different(buyer_no)', 'is_missing(order.channel)')).toEqual(['order'])
    expect(rows('count_different(buyer_no)', 'region == "North" or order.state == "open"', 'order.ordered_on')).toEqual(['order'])
  })
  test('asks the one letter that counts for a claim when it counts customers by their claims', () => {
    const map = mapWith(over('customer', 'count_different(account_no)', { where: 'claim.reason == "late"', day: 'claim.written_at' }))
    map.things.claim = thing('claim', { support: { object: 'letter', key: 'claim_no', first_by: 'written_at' } })
    const { number: one, problems } = checkAcross('mine', map)
    expect(problems).toEqual([])
    expect(shown(one!).parts).toEqual([['p0', 'letter, each claim once', 'count_different(account.account_no)', '(letter.reason == "late")', 'letter.written_at']])
  })
  test('does not touch what agents may not use or are not asked about', () => {
    expect(wrong(over('customer', 'count_different(note)'))).toEqual(['formula: Agents may never use "note", so no number is made of it. Say in its table what they may do ("agents_may"), or take another column.'])
    const map = mapWith(over('order', 'sum(shipping)'))
    delete map.objects.order!.questions
    expect(checkAcross('mine', map).problems.map(({ message }) => message)).toEqual(['"shipping" lies in "order", and agents may not be asked about this table. Write "questions" into ontology/objects/order.yaml.'])
  })
  test('has a day that each row has', () => {
    expect(wrong(over('order', 'count()', { day: 'state' }))).toEqual(['day: "state" holds no day and no time. Name a field with "format: date" or "format: date-time".'])
    expect(wrong(over('customer', 'count()', { day: 'order.ordered_on' }))).toEqual(['day: "order.ordered_on" is no day of what is added up here. One row of "Buyers" can have several of "Orders", so it would count once for each of them.'])
    expect(wrong(over('order', 'count()', { known: { from: '2026-01-01', to: '2026-01-31', is: '4' } }))).toEqual(['day: The known answer is about some days, and nobody knows on which day a row counts. Name the field with "day".'])
    // the amount is the order's, and so is its day
    expect(right(over('customer', 'sum(order.shipping)', { unit: 'EUR', day: 'order.ordered_on' })).parts).toEqual([['p0', 'order', 'sum(order.shipping)', null, 'order.ordered_on']])
  })
})

describe('numbers in numbers', () => {
  const chain = (length: number): Numbers => Array.from({ length }, (_, at) => number(at === 0 ? 'mine' : `step-${at}`, { thing: 'order', formula: at === length - 1 ? 'count()' : `step_${at + 1} + 1` }))
  test('go as deep as a person can follow, and no deeper', () => {
    expect(right(...chain(DEEPEST_NUMBER)).values).toHaveLength(DEEPEST_NUMBER)
    expect(wrong(...chain(DEEPEST_NUMBER + 1))).toEqual([`formula: This is a number of numbers, more than ${DEEPEST_NUMBER} deep, and nobody can follow it any more. Write the formula of "mine" with fewer steps.`])
  })
  test('never go round in a circle', () => {
    expect(wrong(over('order', '2 * mine'))).toEqual(['formula: The number "mine" is made of itself, so it can never be worked out. Write how it comes out of the rows of its tables, such as count().'])
    const circle = [over('order', 'second + 1'), number('second', { thing: 'order', formula: 'third + 1' }), number('third', { thing: 'order', formula: 'mine + 1' })]
    expect(wrong(...circle)).toEqual(['formula: These numbers go round in a circle, so none of them can be worked out: "mine" is made of "second" is made of "third" is made of "mine". Write one of them without the others.'])
  })
  test('are as good as the worst of them, and the mistake is said where it is', () => {
    expect(wrong(over('order', 'other + 1'), number('other', { thing: 'order', formula: 'sum(nothing)' }))).toEqual(['formula: The number "other" has a mistake of its own, so nothing can be made of it. Repair ontology/numbers/other.yaml first.'])
    expect(wrong(over('order', 'order + 1'))).toEqual(['formula: There is no number "order". Did you mean "orders"? A name outside of sum( ) and count( ) is another number of the map, with "_" in place of "-".'])
  })
  test('of one table stand in them too, with their own rows', () => {
    expect(right(over('customer', '100 * turnover_erp / target_all', { unit: '%' }),
      number('turnover-erp', { object: 'order', formula: 'sum(net_amount) / 1', where: 'currency == "EUR"', day: 'ordered_on' }), number('target-all', { object: 'target', formula: 'sum(euros)', day: 'month' }))).toEqual({
      parts: [['p0', 'order', 'sum(order.net_amount)', '(order.currency == "EUR")', 'order.ordered_on'], ['p1', 'target', 'sum(target.euros)', null, 'target.month']],
      values: ['turnover_erp = (p0.0 / 1)', 'target_all = p1.0', 'mine = ((100 * number.turnover_erp) / number.target_all)'],
    })
  })
  test('hold the rows of the number around them as well', () => {
    expect(right(over('customer', 'claims / orders', { where: 'not is_test' })).parts.map(([, , , where]) => where)).toEqual(['not account.is_test', '((order.state != "cancelled") and not account.is_test)'])
    expect(wrong(over('order', 'claims + orders', { where: 'article.group == "Lamps"' }))).toEqual(['claims', 'orders'].map((name) => `where: "where" of "mine" holds for each number in its formula, and "${name}" cannot be asked for it. One row of "Orders" can have several of "Order lines", so it would count once for each of them.`))
    // the same number twice with other rows around it is worked out two times
    expect(right(over('customer', 'orders + web', {}), number('web', { thing: 'customer', formula: 'orders', where: 'order.channel == "web"' })).values).toEqual(['orders = p0.0', 'orders.2 = p1.0', 'web = number.orders.2', 'mine = (number.orders + number.web)'])
  })
  test('ask each source once, as long as they are not too many', () => {
    const many = Array.from({ length: MOST_PARTS + 1 }, (_, at) => number(`n-${at}`, { thing: 'order', formula: `count(channel == "web") + ${at}` }))
    const all = (length: number) => many.slice(0, length).map(({ id }) => id.replaceAll('-', '_')).join(' + ')
    expect(right(over('order', all(MOST_PARTS)), ...many).parts).toHaveLength(MOST_PARTS)
    expect(wrong(over('order', all(MOST_PARTS + 1)), ...many)).toEqual([`formula: This number is made of more than ${MOST_PARTS} sums of different tables, and each of them is a question to a source. Make it of fewer.`])
  })
  test('of shares are not added up without a word', () => {
    const share = (id: string, channel: string) => number(id, { thing: 'order', formula: `100 * count(channel == "${channel}") / count()`, unit: '%' })
    const { problems } = looked(over('order', '(web + shop) / 2', { unit: '%' }), share('web', 'web'), share('shop', 'shop'))
    expect(problems.map(({ severity, message }) => [severity, message])).toEqual([['warning', '"web" and "shop" are shares of two different wholes, so their sum and their average say nothing. Write one number over both, such as 100 * (late + lost) / parcels.']])
  })
})

describe('currencies', () => {
  test('are changed with the rate of the day before anything is added up', () => {
    const { number: one, problems } = checkAcross('turnover', company())
    expect(problems).toEqual([])
    expect(one!.currency).toBe('EUR')
    expect(shown(one!).parts).toEqual([['p0', 'order', 'sum(order.net_amount)', '(order.state != "cancelled")', 'order.ordered_on', 'order.currency into EUR on order.ordered_on']])
    expect(said(one!.parts[0]!.with!.where!)).toBe('(rate.kind == "M")')
    // what is in euros already is not changed, and another day can count
    expect(right(over('order', 'sum(net_amount) + sum(shipping)', { rates: { object: 'rate', day: 'sent_on' } })).parts).toEqual([['p0', 'order', 'sum(order.net_amount); sum(order.shipping)', null, null, 'order.currency;  into EUR on order.sent_on']])
  })
  test('are never added up without rates', () => {
    expect(wrong(over('order', 'sum(net_amount)', { unit: 'EUR' }))).toEqual(['formula: The amounts in "net_amount" are in the currency that "order.currency" names in each row, and two currencies cannot be added up. Let only one count: order.currency == "EUR" in "where", or name a table of rates with "rates", and each amount is changed before.'])
    expect(right(over('order', 'sum(net_amount)', { where: 'order.currency == "USD"', unit: 'USD' })).parts).toHaveLength(1)
    expect(wrong(over('order', 'sum(net_amount)', { where: 'currency == "USD"', unit: 'EUR' }))).toEqual(['unit: This number comes out in USD, and "unit" says "EUR". Write USD, or name a table of rates that changes into EUR.'])
    expect(wrong(over('order', 'sum(shipping) + sum(net_amount, currency == "USD")'))).toHaveLength(1)
  })
  test('of another table count, and a row has to lead there', () => {
    const lines = over('product', 'sum(order_line.net_amount)', { unit: 'EUR', day: 'order.ordered_on', rates: { object: 'rate' } })
    expect(right(lines).parts).toEqual([['p0', 'order-line', 'sum(order-line.net_amount)', null, 'order.ordered_on', 'order.currency into EUR on order.ordered_on']])
    const { rates: _, ...plain } = lines
    expect(wrong(plain as typeof lines)).toEqual(['formula: The amounts in "order_line.net_amount" are in the currency that "order.currency" names in each row, and two currencies cannot be added up. Let only one count: order.currency == "EUR" in "where", or name a table of rates with "rates", and each amount is changed before.'])
    expect(right({ ...plain, where: 'order.currency == "EUR"' } as typeof lines).parts).toHaveLength(1)
    // both stand in the same place: the one of the order and the one that its line names
    expect(right(over('order', 'sum(order_line.net_amount - order.net_amount)', { rates: { object: 'rate', day: 'ordered_on' } })).parts[0]![5]).toBe('order.currency into EUR on order.ordered_on')
    const map = mapWith({ ...lines, rates: { object: 'rate', day: 'order_line.sold_on' }, day: undefined } as never)
    map.objects['order-line'] = { ...map.objects['order-line']!, fields: { ...map.objects['order-line']!.fields, sold_on: { type: 'string', format: 'date', agents_may: ['group'] } } } as never
    expect(checkAcross('mine', map).number!.parts[0]!.changed).toMatchObject([{ object: 'order', field: 'currency' }])
    delete map.links['line-order']
    expect(checkAcross('mine', map).problems.map(({ message }) => message).join(' ')).toContain('The currency of these amounts stands in "order.currency", and nothing leads there from each of them.')
    for (const field of ['currency', 'pieces']) {
      const other = mapWith(lines)
      other.objects['order-line'] = { ...other.objects['order-line']!, fields: { ...other.objects['order-line']!.fields, net_amount: { type: 'string', format: 'decimal', currency_field: `nowhere.${field}`, agents_may: ['add_up'] } } } as never
      expect(checkAcross('mine', other).problems.map(({ message }) => message)).toEqual([`The amounts in "order_line.net_amount" are in the currency that "nowhere.${field}" names, and the map has no such field. So nobody can add them up.`])
    }
  })
  test('of a formula over one table cannot be changed', () => {
    const { errors } = checkFormula('sum(net_amount)', { fields: company().objects['order-line']!.fields })
    expect(errors.map(({ message }) => message)).toEqual(['The amounts in "net_amount" are in the currency that "order.currency" names, and that stands in another table. Make a number over a thing of it, with "thing" in place of "object", and name a table of rates with "rates".'])
  })
  test('of which the map says nothing are noticed by what the table holds', () => {
    expect(wrong(over('order', 'sum(weight)', { unit: 'EUR' }))).toEqual(['formula: "weight" has no currency in the map, and "currency" of the same table says EUR and USD, so this could add up two currencies and call them EUR. Write currency_field: currency for "weight" into ontology/objects/order.yaml.'])
    expect(right(over('order', 'sum(weight)', { unit: 'kg' })).parts).toHaveLength(1)
    expect(right(over('order', 'sum(weight)', { unit: 'EUR', where: 'currency == "EUR"' })).parts).toHaveLength(1)
  })
  test('need a table that says what it is, and a day', () => {
    expect(wrong(over('order', 'sum(net_amount)', { rates: { object: 'target' } }))).toEqual(['rates.object: "target" is no table of rates: its file does not say which field holds the rate. Write "rates" into ontology/objects/target.yaml, such as rates: { currency: currency, since: month, rate: rate, into: EUR }.'])
    expect(wrong(over('order', 'sum(net_amount)', { rates: { object: 'rate' } }))).toEqual(['rates: A rate holds for some days, and nobody says which day of an amount counts. Name its field with "day", here or for the whole number.'])
    expect(wrong(over('order', 'sum(net_amount)', { rates: { object: 'rate', day: 'channel' } }))).toEqual(['rates.day: "channel" holds no day and no time. Name a field with "format: date" or "format: date-time".'])
  })
  test('go with a number into the next one', () => {
    expect(right(over('customer', 'turnover / orders', { unit: 'EUR' })).values.at(-1)).toBe('mine = (number.turnover / number.orders)')
    expect(wrong(over('customer', 'turnover * turnover'))).toEqual(['formula: An amount cannot be multiplied by an amount.'])
    // whoever writes the number says what a plain sum is an amount of
    expect(right(over('order', 'plain + turnover', { unit: 'EUR' }), number('plain', { thing: 'order', formula: 'sum(weight)', unit: 'EUR', where: 'currency == "EUR"' })).parts).toHaveLength(2)
  })
})

describe('two ways', () => {
  test('to the same table are no way until somebody says which', () => {
    const map = mapWith(over('claim', 'count(buyer.country == "DE")'))
    map.links['letter-customer']!.to = { thing: 'customer' }
    map.objects.letter = object('letter', 'support', ['id'], { id: { type: 'integer' }, claim_no: { type: 'integer' }, one: { type: 'string', agents_may: ['join'] }, other: { type: 'string', agents_may: ['join'] } })
    map.links = { one: link('one', 'letter', 'one', { thing: 'customer' }), other: link('other', 'letter', 'other', { thing: 'customer' }) }
    expect(checkAcross('mine', map).problems.map(({ message }) => message)).toEqual(['There are two ways from "Letters" to "Buyers", and nobody has said which one is meant. Draw a link that leads there directly.'])
  })
  test('an object can be a part of two things, and each name goes over the thing that has it', () => {
    const map = mapWith(over('customer', 'sum(credit)', { unit: 'EUR', where: 'region == "north"' }))
    // whoever works in a partner's shop is known by the same two systems
    map.things.partner = thing('partner', map.things.customer!.in, { leading: 'erp' })
    const { number: one, problems } = checkAcross('mine', map)
    expect(problems).toEqual([])
    expect(one!.parts[0]!.ways.get('account')!.map(({ to }) => to)).toEqual(['thing/customer', 'object/account'])
    map.numbers.mine = over('partner', 'sum(credit)', { unit: 'EUR', where: 'region == "north"' })
    expect(checkAcross('mine', map).number!.parts[0]!.ways.get('account')!.map(({ to }) => to)).toEqual(['thing/partner', 'object/account'])
    // one row is the customer or the partner, and not both at once
    map.numbers.mine = over('customer', 'sum(credit)', { unit: 'EUR', where: 'region == "north" and partner.region == "north"' })
    expect(checkAcross('mine', map).problems.map(({ message }) => message)).toEqual(['"region" and "partner.region" lie in the same table, one as a field of "customer" and the other of "partner", and a row of it is either the one or the other. Make two numbers of it.'])
    // and a number in the formula with the other one in its condition has its own way
    map.numbers.credit = number('credit', { thing: 'partner', formula: 'sum(credit)', unit: 'EUR', where: 'region == "south"' })
    map.numbers.mine = over('customer', 'credit', { unit: 'EUR' })
    expect(checkAcross('mine', map).problems).toEqual([])
    map.numbers.mine = over('customer', 'credit', { unit: 'EUR', where: 'region == "north"' })
    expect(checkAcross('mine', map).number).toBeNull()
  })
})
