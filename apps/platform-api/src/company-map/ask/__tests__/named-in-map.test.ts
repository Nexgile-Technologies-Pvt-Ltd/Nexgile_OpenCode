import { expect, test } from 'bun:test'
import { askedAbout, explainedInMap, namedInMap, notChosen, otherLanguage } from '../named-in-map.ts'

const TOLD = `## claim: Claim
One row for each claim_no.
- claim_no (text; show, join): Number of the claim
- state (text; show, group): State. "open", "closed".
Numbers of the company:
- open_claims (in claims): Open claims. Claims that Support has not closed yet. It is count_different(claim_no) of the rows with is_missing(closed_at), and it has no day of its own.
- turnover (in EUR): Turnover. Without tax, also revenue. It is sum(net_amount), by ordered_on.
- returns_paid_back_on_time (in %): Returns paid back on time. Of a hundred returns.`

test('finds what the map has under these words, in the singular and the plural, by its name and by its title', () => {
  for (const words of ['open claim', 'Open Claims', 'customers with an open claim', 'an open_claim']) expect([words, namedInMap(TOLD, words)]).toEqual([words, { name: 'open_claims', title: 'Open claims' }])
  expect(namedInMap(TOLD, 'turnover')).toEqual({ name: 'turnover', title: 'Turnover' })
})
test('says nothing of words that the map does not have, or has one of alone', () => {
  // "state" and "turnover" are in there, and neither says what the whole means
  for (const words of ['churn', 'good customer', 'claims that nobody answered', 'state of the nation', 'adjusted turnover', 'returns paid', 'late', '', '  ', '- ( : .']) expect([words, namedInMap(TOLD, words)]).toEqual([words, null])
  expect(namedInMap('', 'open claim')).toBeNull()
})

const TABLES = [
  { name: 'customer', words: ['customer', 'Customer', 'buyer', 'Kunden'], parts: ['client', 'erp_customer'] },
  ...[['order', 'Orders'], ['order_line', 'Lines of orders'], ['claim', 'Claim'], ['client', 'Client'], ['erp_customer', 'Customer in the ERP']].map(([name, title]) => ({ name: name!, words: [name!.replaceAll('_', ' '), title!], parts: [] })),
]
const OF_ORDERS = 'SELECT turnover FROM order o WHERE EXISTS (SELECT 1 FROM claim c WHERE c.order_ref = o.order_no AND c.closed_at IS NULL)'
const OF_CUSTOMERS = 'SELECT turnover FROM customer c WHERE EXISTS (SELECT 1 FROM claim t WHERE t.client_id = c.id AND is_missing(t.closed_at))'
test('sees that the question chooses customers and the query orders', () => {
  for (const question of ['What did customers with an open claim buy last quarter?', 'Turnover of customers who have an open claim', 'What did a customer without a claim buy?', 'Umsatz mit Kunden, die eine offene Reklamation haben', 'Turnover of buyers with a claim']) {
    expect([question, notChosen(TABLES, question, OF_ORDERS)?.name]).toEqual([question, 'customer'])
    expect([question, notChosen(TABLES, question, OF_CUSTOMERS)]).toEqual([question, null])
  }
  expect(notChosen(TABLES, 'customers with a claim', 'SELECT turnover FROM order o JOIN claim c ON c.order_ref = o.order_no')).toEqual({ name: 'customer', words: 'customers' })
  // one of the tables that the thing brings together is the thing too, and the other way round
  expect(notChosen(TABLES, 'customers with a claim', 'SELECT turnover FROM order o JOIN erp_customer c ON c.no = o.customer_no')).toBeNull()
  expect(notChosen(TABLES, 'clients with a claim', OF_CUSTOMERS)).toBeNull()
  expect(notChosen(TABLES, 'clients with a claim', OF_ORDERS)?.name).toBe('client')
})
test('says nothing where orders are meant, where one table is asked, and of words that are no table', () => {
  expect(notChosen(TABLES, 'Turnover of orders with an open claim', OF_ORDERS)).toBeNull()
  expect(notChosen(TABLES, 'How many customers who ordered lately do we have?', 'SELECT active_customers FROM order')).toBeNull()
  for (const question of ['What did people with an open claim buy?', 'Turnover with an open claim', 'customers', '']) expect([question, notChosen(TABLES, question, OF_ORDERS)]).toEqual([question, null])
  expect(notChosen([], 'customers with a claim', OF_ORDERS)).toBeNull()
})
test('sees which word of the question the company has explained, and the query does not say', () => {
  const word = (term: string, more: object = {}) => ({ term, note: `What ${term} means.`, entry: `word/${term.toLowerCase().replaceAll(' ', '-')}`, ...more })
  const map = (...items: Array<ReturnType<typeof word>>) => ({ notes: { items }, names: TABLES, text: TOLD })
  const quiet = word('Quiet customer')
  for (const question of ['What are the open opportunities of quiet customers worth?', 'turnover of each Quiet Customer']) expect([question, explainedInMap(map(quiet), question, OF_ORDERS)]).toEqual([question, { term: 'Quiet customer', note: 'What Quiet customer means.' }])
  // the query says it, or only a half of it is in the question
  expect(explainedInMap(map(word('Key account')), 'turnover of key accounts', 'SELECT turnover FROM customer WHERE key_account')).toBeNull()
  const line = { ...map(word('Running contract')), text: '- contract_fees (in EUR): Fees of contracts. What the contracts that run now bring.\n- running_fees: Fees. Of each running contract.' }
  expect(explainedInMap(line, 'what do running contracts bring', 'SELECT running_fees FROM contract', ['running_fees'])).toBeNull()
  expect(explainedInMap(line, 'what do running contracts bring', 'SELECT contract_fees FROM contract', ['contract_fees'])?.term).toBe('Running contract')
  for (const question of ['Turnover of customers', 'a quiet week', '']) expect([question, explainedInMap(map(quiet), question, OF_ORDERS)]).toEqual([question, null])
  // one word alone, what a table or a number of the map is called, a note of somebody, and what is stopped or disputed
  for (const other of [word('Customer'), word('Customer in the ERP'), word('Open claims'), { ...quiet, entry: undefined as never }, word('Quiet customer', { stopped: 'outdated' }), word('Quiet customer', { isDisputed: true })]) {
    expect([other, explainedInMap(map(other), 'open claims of a quiet customer in the ERP', OF_ORDERS)]).toEqual([other, null])
  }
})
test('takes no time over a long question', () => {
  const from = performance.now()
  notChosen(TABLES, 'customers '.repeat(20_000), OF_ORDERS)
  namedInMap(TOLD, 'a_'.repeat(20_000))
  expect(performance.now() - from).toBeLessThan(500)
})
test('sees that a question is asked back in another language, and says nothing of what is too short to tell', () => {
  const [german, english] = ['Soll der Umsatz nur für Kunden gezählt werden, die eine offene Reklamation haben?', 'Turnover last quarter of customers with open claims']
  expect(otherLanguage(german, english)).toBe('English')
  expect(otherLanguage('Which of the two do you mean, and for which customers?', 'Wie viele Kunden haben wir und wie viele sind neu?')).toBe('German')
  for (const [said, question] of [[german, german], [english, english], [german, 'Turnover?'], ['Umsatz?', english], ['', ''], ['Which customers, those with an offene Reklamation?', english]] as const) expect([said, otherLanguage(said, question)]).toEqual([said, null])
})
test('finds the table that a question names, and none in a greeting', () => {
  expect(['How many open claims do we have from customers in Germany?', 'orders', 'How many lines of an order are open?', 'Umsatz mit Kunden'].map((question) => askedAbout(TABLES, question))).toEqual(['customer', 'order', 'order', 'customer'])
  for (const question of ['Hello', 'Write a poem about the sea', '', 'Reorder this list']) expect([question, askedAbout(TABLES, question)]).toEqual([question, null])
})
