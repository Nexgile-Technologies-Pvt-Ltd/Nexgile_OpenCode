/** "Revenue by month, forklifts only" came as the whole turnover, as a checked number and without a word (#2481). */
import { expect, test } from 'bun:test'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { link, number, object, thing } from '../../../../../../packages/agent-spec/src/meanings/across/__tests__/company.ts'
import { ofThemAll, partLeftOut, partsAsked } from '../only-some.ts'

type Field = Parameters<typeof object>[3][string]
const code = { type: 'string', agents_may: ['show', 'group', 'join'] } as Field
const day = { type: 'string', format: 'date', agents_may: ['show', 'group'] } as Field
const net = { type: 'integer', agents_may: ['show', 'add_up'] } as Field
const objects = {
  bill: { ...object('bill', 'erp', ['no'], { no: code, buyer: code, net, kind: code, storno: code, sent_on: day }), title: 'Bill' },
  buyer: object('buyer', 'erp', ['id'], { id: code, grp: code, town: code, customer_since: day, seen_on: day, is_key: { type: 'boolean', agents_may: ['show', 'group'] } as Field }),
  line: object('line', 'erp', ['no', 'pos'], { no: code, pos: code, product: code, net }),
  product: object('product', 'erp', ['id'], { id: code, class: code }),
}
const askable = askableOf({ objects, links: { a: link('a', 'line', 'no', 'bill', 'no'), b: link('b', 'line', 'product', 'product', 'id'), c: link('c', 'bill', 'buyer', 'buyer', 'id') }, matches: {}, examples: {}, things: { customer: thing('customer', { erp: { object: 'buyer', key: 'id' } }) },
  numbers: { turnover: { ...number('turnover', { thing: 'customer', formula: 'sum(bill.net)', where: 'bill.storno == "N" and buyer.grp != "X"', day: 'bill.sent_on' }), object: undefined, title: 'Turnover', also: ['Revenue', 'Umsatz'] } },
} as never, Object.keys(objects), () => true, ['sales'], { things: ['customer'], connections: ['erp'] })
const ALL = "SELECT date_trunc('month') AS month, turnover FROM customer WHERE during('2026') GROUP BY 1"
function left(asking: string, query = ALL, unit: string | null = null) {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500, overLines: 1_000 })
  if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
  return partLeftOut(asking, query, found.question, askable, unit)
}

test.each([
  ['Revenue by month in 2026, forklifts only', 'forklifts only'],
  ['Only forklifts: revenue by month in 2026', 'Only forklifts'],
  ['How much revenue in December 2026 came from forklifts only?', 'forklifts only'],
  ['Monthly revenue 2026 for tower cranes', 'for tower cranes'],
  ['Only forklift revenue, by month in 2026', 'Only forklift revenue'],
  ['Revenue by month for used yellow diesel forklifts somewhere', 'for used yellow diesel forklifts'],
  ['Umsatz 2026 je Quartal, nur Mobilkrane', 'nur Mobilkrane'],
  ['Umsatz je Region 2026 nur mit Arbeitsbühnen', 'nur mit Arbeitsbühnen'],
  ['Umsatz 2026 ausschließlich mit den Staplern der Niederlassung', 'ausschließlich mit den Staplern'],
  ["Chiffre d'affaires 2026 uniquement pour les grues mobiles", 'uniquement pour les grues mobiles'],
  ['Ventas de 2026 solo de grúas móviles', 'solo de grúas móviles'],
  ['Fatturato 2026 soltanto per i carrelli', 'soltanto per i carrelli'],
  ['Faturamento de 2026 somente com guindastes', 'somente com guindastes'],
  ['2026年の売上、フォークリフトだけ', 'フォークリフトだけ'],
  ['2026年只看叉车的收入', '只看叉车'],
  ['2026년 지게차만 매출', '지게차만'],
  ['केवल फोर्कलिफ्ट का राजस्व 2026', 'केवल फोर्कलिफ्ट'],
  ['إيرادات 2026 للرافعات فقط', 'للرافعات فقط'],
])('%s', (asking, said) => { expect(left(asking)).toEqual({ said, isSure: true }) })

test('a part that the question names behind "for" alone is asked of the model, and told to the reader only in English, the language of most maps', () => {
  expect(left('Umsatz je Monat 2026 für Stapler')).toEqual({ said: 'für Stapler', isSure: false })
  expect(left('What was the revenue by month in 2026 for forklifts?')).toEqual({ said: 'for forklifts', isSure: true })
})
test.each([
  'Revenue by month in 2026', 'Only revenue, by month in 2026', 'Nur der Umsatz 2026', 'Revenue for each month', 'Umsatz für alle Kunden je Monat', 'Revenue only for 2026', 'Revenue only in March', 'Umsatz nur im März 2026', 'Revenue for the last 12 months',
  'Revenue for us by month', 'What did each of them buy for in 2026?', 'Revenue only for yesterday', 'Umsatz nur für gestern', 'Revenue for the second half of 2026', 'Revenue with percentages', 'For which months is there revenue?', 'Umsatz nur für dieses Jahr', 'Show me the revenue for the board meeting', 'Revenue for 2026 and 2025 only', 'Revenue only, please', 'Revenue for customers',
  'De combien de pour cent a varié le revenue ?', 'Only the three best months', 'With which three customers could we still win the most?', 'With what did we make the most revenue?', 'Mit welchen drei Kunden haben wir den meisten Umsatz?', 'Avec quels clients ?', 'With that which three buyers bought?',
])('%s: names no part of the rows', (asking) => { expect(left(asking)).toBeNull() })
test.each([
  ['Turnover of 2026 with customers who rented a tower crane', 'customers who rented a tower crane'], ['Umsatz 2026 mit Kunden, die einen Turmdrehkran gemietet haben', 'Kunden, die einen Turmdrehkran gemietet haben'],
  ['Revenue from customers who have a lift', 'customers who have a lift'], ['What did customers who have a lift pay us in 2026?', 'customers who have a lift pay us in 2026'], ['Umsatz der Kunden, die einen Lift haben, im Jahr 2026', 'Kunden, die einen Lift haben'], ['Umsatz mit Kunden, die Turmdrehkrane gemietet haben', 'Kunden, die Turmdrehkrane gemietet haben'],
  ["Chiffre d'affaires 2026 des clients qui ont loué une grue", 'clients qui ont loué une grue'], ['Ventas de 2026 a clientes que alquilaron una grúa', 'clientes que alquilaron una grúa'], ['Fatturato dei clienti che hanno noleggiato una gru', 'clienti che hanno noleggiato una gru'],
  ['Faturamento de empresas que alugaram um guindaste', 'empresas que alugaram um guindaste'],
])('%s: whoever is chosen by what they did is a part too', (asking, said) => {
  expect(left(asking)).toEqual({ said, isSure: true })
  expect(left(asking, "SELECT turnover FROM customer WHERE EXISTS (SELECT 1 FROM bill b WHERE b.buyer = customer.id AND b.kind = 'F')")).toBeNull()
})
test.each([
  'What is the town with the largest revenue in 2026?', 'The town with the lowest revenue in 2026', 'Revenue in 2026 for the biggest town', 'Die Stadt mit dem höchsten Umsatz 2026', 'La ville avec le plus grand revenue en 2026', 'La ciudad con la mayor revenue de 2026', 'La città con il maggior revenue del 2026',
])('%s: the order of the answer names the largest', (asking) => {
  const byTown = (rest: string) => `SELECT customer.town, turnover FROM customer WHERE during('2026') GROUP BY customer.town ${rest}`
  expect(left(asking, byTown('ORDER BY turnover DESC LIMIT 1'), 'Stadt ville ciudad città')).toBeNull()
  // in order by the name of the town, and in no order at all, it is still missing
  for (const rest of ['ORDER BY customer.town', '']) expect(left(asking, byTown(rest), 'Stadt ville ciudad città')?.said).toBeString()
})
test.each([
  'Umsatz mit Kunden, die 2026 Kunde geworden sind', "Chiffre d'affaires des clients qui sont devenus clients en 2026", 'Turnover from customers who signed up and joined in 2026',
])('%s: they are told by the day on which they came', (asking) => {
  const from = (where: string) => `SELECT turnover FROM customer WHERE ${where}`
  for (const where of ["during(customer.customer_since, '2026')", "customer.customer_since >= '2026-01-01' AND customer.customer_since <= '2026-12-31'", "customer.customer_since BETWEEN '2026-01-01' AND '2026-12-31'"]) expect([where, left(asking, from(where))]).toEqual([where, null])
  // the turnover of 2026 with everybody, and a day that is another one
  for (const where of ["during('2026')", "during(customer.seen_on, '2026')"]) expect([where, left(asking, from(where))?.isSure]).toEqual([where, true])
})
test('what else they did is still named', () => {
  const since = "SELECT turnover FROM customer WHERE during(customer.customer_since, '2026')"
  expect(left('Turnover with customers who joined in 2026 and rented a crane', since)).toEqual({ said: 'customers who joined in 2026 and rented a crane', isSure: true })
  expect(left('Umsatz für Stapler mit Kunden, die 2026 Kunde geworden sind', since)).toEqual({ said: 'für Stapler', isSure: false })
})
test('a part that stands beside them is still one', () => {
  expect(left('Umsatz für Stapler mit Kunden, die 2026 gekauft haben')).toEqual({ said: 'für Stapler', isSure: false })
  expect(left('Revenue for forklifts from customers who bought in 2026')).toEqual({ said: 'for forklifts', isSure: true })
})
test.each([
  'Turnover with customers who bought in 2026', 'Umsatz mit Kunden, die bei uns kaufen', 'Umsatz mit Kunden, die 2026 gekauft haben', 'How many customers who bought did we have?', 'Customers who bought the most often from our town', 'Die Kunden, die am meisten Kräne gemietet haben', 'Turnover of customers that have a town', 'Revenue from companies that buy',
])('%s: names nobody by what nothing in the query has', (asking) => { expect(left(asking, "SELECT customer.town, turnover FROM customer WHERE during('2026') GROUP BY customer.town")).toBeNull() })
test('the name of a source that the query reads is found, and that of another one is not', () => {
  for (const asking of ['What did we invoice to the customers that ERP knows?', 'Revenue from customers that the ERP knows', 'Umsatz mit Kunden, die das ERP kennt', 'Umsatz der Kunden, die im ERP stehen']) expect([asking, left(asking)]).toEqual([asking, null])
  expect(left('What did we invoice to the customers that Support knows?')).toEqual({ said: 'customers that Support knows', isSure: true })
  expect(left('Revenue from customers that the ERP knows and who rented a crane')).toEqual({ said: 'customers that the ERP knows and who rented a crane', isSure: true })
})
test('what the answer says that it counts is no part of it', () => {
  expect([left('Nur die Kunden, bitte'), left('Nur die Kunden, bitte', ALL, 'Kunden')]).toEqual([{ said: 'Nur die Kunden', isSure: true }, null])
})
test('a query that takes some part is asked nothing, in whatever words or codes', () => {
  const ASKS = 'Revenue in 2026, forklifts only'
  const from = (where: string, rest = '') => `SELECT turnover FROM customer JOIN bill ON bill.buyer = customer.id WHERE ${where} ${rest}`
  for (const query of [
    from("during('2026') AND bill.kind = 'F'"), from("bill.kind = 'F' AND during('2026')"), from("lower(bill.kind) = 'f'"), "SELECT round(turnover FILTER (WHERE bill.kind = 'F'), 0) AS t FROM customer JOIN bill ON bill.buyer = customer.id",
    "SELECT turnover FROM customer JOIN bill ON bill.buyer = customer.id AND bill.kind = 'F'",
    'SELECT customer.town, turnover FROM customer GROUP BY customer.town QUALIFY rank() OVER (ORDER BY turnover DESC) <= 3', 'SELECT max(t) FROM (SELECT customer.town, turnover AS t FROM customer GROUP BY customer.town)', from("bill.kind IN ('F', 'G')"), from("bill.kind LIKE 'F%'"), from('bill.kind IS NULL'), from("NOT (bill.kind = 'F')"), from('customer.is_key'), from("customer.grp = 'F'"), "SELECT turnover FILTER (WHERE bill.kind = 'F') AS t FROM customer JOIN bill ON bill.buyer = customer.id",
    "SELECT sum(line.net) FROM line JOIN product ON line.product = product.id WHERE product.class = '03'", "SELECT sum(bill.net) FROM bill WHERE EXISTS (SELECT 1 FROM line WHERE line.no = bill.no)", 'SELECT customer.town, turnover FROM customer GROUP BY customer.town HAVING turnover > 5',
    "SELECT sum(net) FROM bill WHERE net BETWEEN 5 AND 9", "SELECT CASE WHEN kind = 'F' THEN 'a' ELSE 'b' END AS c, sum(net) FROM bill GROUP BY 1", "SELECT 100 * count(*) FILTER (WHERE kind = 'F') / count(*) FROM bill",
  ]) expect([query, left(ASKS, query)]).toEqual([query, null])
})
test('its time, what the number says anyway and what was cancelled are no part', () => {
  const ASKS = 'Revenue in 2026, forklifts only'
  for (const query of [
    "SELECT turnover FROM customer JOIN bill ON bill.buyer = customer.id WHERE bill.sent_on >= '2026-01-01' AND bill.sent_on < '2027-01-01'", "SELECT turnover FROM customer JOIN bill ON bill.buyer = customer.id WHERE bill.sent_on BETWEEN '2026-01-01' AND '2026-12-31'",
    "SELECT turnover FROM customer WHERE during('2026') AND customer.grp <> 'X'", "SELECT sum(net) FROM bill WHERE storno = 'N' AND during(sent_on, '2026')", "SELECT turnover FILTER (WHERE during('2026')) AS t FROM customer", "SELECT customer.town, turnover FROM customer WHERE during('2026') GROUP BY customer.town ORDER BY turnover DESC LIMIT 3",
    "SELECT sum(net) FROM bill WHERE year(sent_on) = 2026", "SELECT sum(net) FROM bill WHERE sent_on >= DATE '2026-01-01'",
  ]) expect([query, left(ASKS, query)?.said]).toEqual([query, 'forklifts only'])
})
test('a word that stands in the query is found', () => {
  expect(left('Revenue only for bills', 'SELECT sum(net) FROM bill')).toBeNull()
  expect(partsAsked('Revenue with VAT, for forklifts, and only in the north')).toEqual([{ said: 'with VAT', words: ['vat'], isSure: true }, { said: 'for forklifts', words: ['forklifts'], isSure: true }, { said: 'only in the north', words: ['north'], isSure: true }])
})

test('whoever asks with the deleted ones wants all of them, and whoever asks for them alone wants a part', () => {
  for (const question of ['How many bills are there, with the deleted ones?', 'Revenue by month with cancelled bills', 'Umsatz nach Monat, mit den stornierten', 'Chiffre par mois, avec les annulées', 'Ventas por mes, con los cancelados', 'Revenue in 2026 with test customers']) expect([question, partsAsked(question)]).toEqual([question, []])
  for (const [question, said] of [['Revenue by month, only the deleted ones', 'only the deleted ones'], ['Umsatz nur mit stornierten', 'nur mit stornierten'], ['Revenue with forklifts', 'with forklifts']] as const) expect([question, partsAsked(question).map((one) => one.said)[0]]).toEqual([question, said])
})
test('a refusal that writes the number by its lines is none for everything of somebody', () => {
  const found = checkQuestion("SELECT product.class, turnover FROM product WHERE during('2026') GROUP BY product.class", askable, { today: '2026-12-31', limit: 500 })
  if (found.ok) throw new Error('This cannot be counted')
  const { message } = found.problems[0]!
  expect(message).toContain(' Or add up the amounts of line ')
  const [why] = message.split(' Or add up')
  for (const asking of ['Turnover by quarter with customers who rented a crane', 'Umsatz je Quartal mit Kunden, die einen Kran gemietet haben']) {
    const told = ofThemAll(asking, message)
    expect([told.startsWith(`${why} The question says "`), told.includes('by its lines'), told.endsWith('with its tables and its conditions inside.')]).toEqual([true, false, true])
  }
  for (const asking of ['Turnover by quarter with cranes', 'Turnover with cranes of customers who bought in our town', 'Turnover by class with customers who bought the most', 'Turnover by class of machine']) expect([asking, ofThemAll(asking, message)]).toEqual([asking, message])
  expect(ofThemAll('Turnover with customers who rented a crane', 'There is no column "class" in bill.')).toBe('There is no column "class" in bill.')
})
