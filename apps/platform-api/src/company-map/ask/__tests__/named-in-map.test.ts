import { expect, test } from 'bun:test'
import { WHOM } from '@nexgile/agent-spec/asked'
import { askedAbout, beginsElsewhere, belongsToOne, callsNumber, countsOthers, countsOtherThan, countsRows, countsTheSame, explainedInMap, leftOut, namedInMap, notChosen, notLookedAt, numberAsked, numberInMap, numbersIn, onlyThrough, otherLanguage, otherNumber, saysWhoCounts } from '../named-in-map.ts'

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
test('finds them in a map whose titles are in another writing too', () => {
  const told = '- open_claims (in claims): 未解決のクレーム. 閉じていないもの.\n- active_customers: 활성 고객. 구매한 고객.\n- unpaid: Factures impayées. Ce qui reste dû.\n- sleeping: العملاء الخاملون. لم يطلبوا شيئا.'
  for (const [words, name] of [['未解決のクレーム', 'open_claims'], ['활성 고객은', 'active_customers'], ['facture impayée', 'unpaid'], ['クレーム', undefined], ['العميل الخامل', 'sleeping'], ['고객', undefined], ['factures', undefined]] as const) expect([words, namedInMap(told, words)?.name]).toEqual([words, name])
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
test('a question that calls a number of the company by its name finds it, and the longest name counts', () => {
  const told = `## contract: Contract
One row for each contract_no.
- monthly_fee (amount in EUR; show, add up): Monthly fee. What it brings.
Numbers of the company:
- fee_per_contract (in EUR): Fee per contract. The average monthly fee. Also called Beitrag je Vertrag, average fee. It is sum(monthly_fee) / count(not is_missing(contract_no)), by begins_on.
- contracts (in contracts): Contracts. All of them. It is count(), by begins_on.
- open_claims (in claims): Open claims. Not closed. It is count(), and it has no day of its own.

Numbers of the company that are made of several systems:
- open_claims_per_customer (in %): Open claims per customer. A share. It is count(claim.no) / count(customer.no).
What counts here: most numbers of the company take only the rows with is_open.`
  const name = (question: string, unit: string | null = null) => numberInMap(told, TABLES, question, unit)?.name ?? null
  for (const question of ['What is our fee per contract?', 'the fee per contracts in May', 'Wie hoch ist der Beitrag je Vertrag?', 'What was the average fee last year?']) expect([question, name(question, 'EUR')]).toEqual([question, 'fee_per_contract'])
  expect(numberInMap(told, TABLES, 'What is our fee per contract?', null)).toMatchObject({ title: 'Fee per contract', line: expect.stringMatching(/^fee_per_contract \(in EUR\): .*begins_on\.$/) })
  expect([name('How many open claims do we have?', 'claims'), name('How many open claims do we have per customer?', '%')]).toEqual(['open_claims', 'open_claims_per_customer'])
  // customers are asked for, and the number counts claims
  expect([name('How many customers have open claims?', 'customers'), name('How many customers have open claims?', null)]).toEqual([null, 'open_claims'])
  // its words stand there, and days are asked for, or money where the number counts contracts
  const days = 'How many days passed on average from the begin of the contract to the first fee?'
  expect([name(days, 'days'), name(days, 'Tage'), name('What do our open claims cost?', 'EUR'), name(days, null)]).toEqual([null, null, null, 'fee_per_contract'])
  // one word alone stands in nearly every question, a column is no number, and not every word is there
  for (const question of ['How many contracts do we have?', 'What is the monthly fee of contract 7?', 'What is the fee?', 'claims', '']) expect([question, name(question)]).toEqual([question, null])
  expect(numberInMap('', TABLES, 'fee per contract', null)).toBeNull()
})
test('a question calls a number by any of its names, also by one of a single word', () => {
  const told = '- overdue (in EUR): Overdue. What is not paid although its day is over. Also called overdue amount, late money. It is sum(amount) of the rows with due_on < today().\n- claims: Claims. All of them. It is count().'
  const called = (question: string, number = 'overdue') => callsNumber(told, number, question)
  for (const question of ['Who has more overdue than their limit allows?', 'How much late money do we have?', 'Overdue?']) expect([question, called(question)]).toEqual([question, true])
  for (const question of ['How many customers owe us more than their credit limit?', 'money', '']) expect([question, called(question)]).toEqual([question, false])
  expect([called('How many claims?', 'claims'), called('What do they owe?', 'nothing')]).toEqual([true, false])
})
test('knows the number of the company that a question calls, and takes no column for one', () => {
  for (const [question, number] of [['For which regions is the turnover above 1 million euros?', 'turnover'], ['Our turnover by country', 'turnover'], ['open claims', 'open_claims']] as const) expect([question, numberAsked(TOLD, question)]).toEqual([question, number])
  for (const question of ['In which state are we?', 'Write a poem', '']) expect([question, numberAsked(TOLD, question)]).toEqual([question, null])
})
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
test('sees what the question names and neither the query nor a number in it reads', () => {
  const led = TABLES.map((table) => ({ ...table, leadsTo: { order: ['customer'], order_line: ['order'], claim: ['client', 'order'] }[table.name] ?? [] }))
  const missing = (question: string, query: string, read: string[]) => [question, notLookedAt(led, question, query, read)]
  const NEW = "SELECT count(DISTINCT c.account_no) FROM customer c WHERE EXISTS (SELECT 1 FROM order o WHERE o.customer_no = c.customer_no AND during(o.ordered_on, '2026'))"
  for (const question of ['How many customers ordered in 2026 and sent a claim in the same year?', 'Customers with an order and without claims']) expect(missing(question, NEW, ['customer', 'erp_customer', 'order'])).toEqual([question, { name: 'claim', words: question.includes('claims') ? 'claims' : 'claim' }])
  expect(missing('Buyers without an order', 'SELECT count(*) FROM customer', ['client'])).toEqual(['Buyers without an order', { name: 'order', words: 'order' }])
  // it reads them; a number reads them; the thing and its tables are one; each claim has its client; the query has the word as a column
  for (const [question, query, read] of [
    ['How many customers with an order sent a claim?', NEW, ['customer', 'order', 'claim']], ['How many claims for each order?', 'SELECT claims_per_order FROM customer', ['order', 'claim']],
    ['How many clients ordered?', NEW, ['customer', 'order']], ['How many customers ordered?', 'SELECT count(DISTINCT no) FROM erp_customer', ['erp_customer', 'order']],
    ['Why did clients write to us?', 'SELECT reason, claims FROM claim GROUP BY reason', ['claim']], ['Turnover by order', 'SELECT order_no, turnover FROM lines', ['order_line']],
    ['How many people came?', NEW, ['customer', 'order']], ['', NEW, []],
  ] as Array<[string, string, string[]]>) expect(missing(question, query, read)).toEqual([question, null])
  expect(notLookedAt([], 'customers with a claim', NEW, [])).toBeNull()
})
test('sees that two things belong to the same customer, and that nothing says which one belongs to which', () => {
  const leads: Record<string, string[]> = { order: ['customer'], order_line: ['order'], claim: ['client', 'order'], ticket: ['client'] }
  const led = [...TABLES, { name: 'ticket', words: ['ticket', 'Tickets'], parts: [] }].map((table) => ({ ...table, leadsTo: leads[table.name] ?? [] }))
  const query = (inside: string) => `SELECT 100 * orders FILTER (WHERE EXISTS (SELECT 1 FROM ${inside} t WHERE t.client = customer.client)) / orders FROM customer`
  const through = (question: string, text = query('ticket'), read = ['customer', 'order', 'ticket'], tables: typeof led = led) => onlyThrough(tables, question, text, read)
  expect(through('Which share of the orders came out of a ticket?')).toEqual({ counted: 'order', looked: 'ticket', through: 'customer', by: null })
  expect(through('How many orders belong to a ticket?', 'SELECT orders FROM customer c WHERE c.client IN (SELECT t.client FROM ticket t)')).toEqual({ counted: 'order', looked: 'ticket', through: 'customer', by: null })
  // one more EXISTS asks that the customer has an order at all
  const twice = `${query('ticket')} WHERE EXISTS (SELECT 1 FROM order x WHERE x.client = customer.client AND during(x.ordered_on, '2026'))`
  expect(through('Which share of the orders came out of a ticket?', twice)).toEqual({ counted: 'order', looked: 'ticket', through: 'customer', by: null })
  expect(through('How many have an order and a ticket?', 'SELECT count(*) FROM customer c WHERE EXISTS (SELECT 1 FROM order x WHERE x.client = c.client) AND EXISTS (SELECT 1 FROM ticket t WHERE t.client = c.client)')).toBeNull()
  // the question says whom both belong to; a link leads from one to the other; nothing is looked for; one of them is not named
  expect(through('Orders of customers with a ticket')).toBeNull()
  expect(through('Which share of the orders came out of a claim?', query('claim'), ['customer', 'order', 'claim'])).toBeNull()
  expect(through('Which share of the orders came out of a ticket?', 'SELECT orders FROM customer')).toBeNull()
  for (const question of ['Turnover with a ticket', 'How many orders do we have?', '']) expect([question, through(question)]).toEqual([question, null])
  // a parcel and a claim lead to one order, and a query that holds them together by it is right. One that takes all of the customer is not
  const parcels = [...led, { name: 'parcel', words: ['parcel', 'Parcels'], parts: [], leadsTo: ['order', 'customer'] }]
  const byOrder = 'SELECT 100 * parcels FILTER (WHERE EXISTS (SELECT 1 FROM claim c JOIN order o ON o.order_no = c.order_no WHERE o.order_no = parcel.order_no)) / parcels FROM parcel'
  expect(through('For what share of the parcels did we get a claim?', byOrder, ['parcel', 'claim', 'order'], parcels)).toBeNull()
  expect(through('For what share of the parcels did we get a claim?', query('claim').replaceAll('orders', 'parcels'), ['customer', 'parcel', 'claim'], parcels)).toEqual({ counted: 'parcel', looked: 'claim', through: 'customer', by: 'order' })
  // nothing that both belong to
  expect(through('Which share of the orders came out of a ticket?', query('ticket'), ['order'], led.map((table) => ({ ...table, leadsTo: [] })))).toBeNull()
})
test('sees that each of the rows belongs to one of what stands inside of EXISTS, and JOIN counts the same', () => {
  const led = TABLES.map((table) => ({ ...table, ...(table.name === 'order' || table.name === 'claim' ? { leadsTo: ['customer'] } : {}) }))
  const exists = (from: string, of: string, not = ''): string => `SELECT count(*) FROM ${from} x WHERE x.state = 'won' AND ${not}EXISTS (SELECT 1 FROM ${of} y WHERE y.no = x.no AND y.left_on IS NOT NULL)`
  expect(belongsToOne(led, exists('order', 'customer'))).toEqual({ counted: 'order', one: 'customer' })
  // one customer has many orders, and who asks for those without a customer means just that
  for (const query of [exists('customer', 'order'), exists('order', 'customer', 'NOT '), exists('order', 'claim'), 'SELECT count(*) FROM order', exists('strange', 'customer'), '']) expect([query, belongsToOne(led, query)]).toEqual([query, null])
  expect(belongsToOne(TABLES, exists('order', 'customer'))).toBeNull()
  // a link that leads to one table of the thing leads to the thing
  const [thing] = led.filter(({ parts }) => parts.length > 0)
  expect(belongsToOne(led.map((table) => (table.name === 'order' ? { ...table, leadsTo: [thing!.parts[0]!] } : table)), exists('order', thing!.name))).toEqual({ counted: 'order', one: thing!.name })
})
test('sees that whoever a number of the company counts is left out, though the question names them', () => {
  const condition = "EXISTS (SELECT 1 FROM order counted WHERE counted.customer = customer.no AND during(counted.ordered_on, 'last 90 days to date'))"
  const text = `${TOLD}\n- active_customers (in customers): Active customers. They bought in 90 days. It counts over the 90 days up to the day that you ask for, by itself. ${WHOM} ${condition}. It can be split by customer.`
  const of = (question: string, query: string, told = text) => leftOut(told, question, query)
  const STARS = 'SELECT client FROM claim GROUP BY client HAVING avg(stars) < 3'
  expect(of('How many of our active customers gave us less than three stars?', STARS)).toEqual({ title: 'Active customers', name: 'active_customers', condition })
  // the number itself, its condition or the rows by which it knows them stand there, or the question is of everybody, or of a word that is half of it
  for (const query of ['SELECT active_customers FROM customer', `SELECT count(*) FROM customer WHERE ${condition}`, "SELECT count(DISTINCT customer) FROM order WHERE during('2026')"]) expect([query, of('How many active customers?', query)]).toEqual([query, null])
  for (const question of ['How many customers gave us less than three stars?', 'Which claims are active?', '']) expect([question, of(question, STARS)]).toEqual([question, null])
  // the one that says by hand whom it counts, as the line of the number tells it to, is not told to take the number
  const own = (query: string) => numberInMap(`Numbers of the company:\n${text.split('\n').at(-1)}`, TABLES, 'How many active customers gave us less than three stars?', 'customers', query)?.name ?? null
  expect([own(STARS), own(`SELECT customer.no FROM customer JOIN claim WHERE ${condition} GROUP BY customer.no HAVING avg(stars) < 3`)]).toEqual(['active_customers', null])
  // the short line of it is enough for the card, which has no other text of the map
  expect(of('How many of our active customers gave us less than three stars?', STARS, `- active_customers: Active customers. It counts over the 90 days up to the day that you ask for, by itself. ${WHOM} ${condition}.`)?.title).toBe('Active customers')
  // "Open claims" says itself what it counts, and nothing of whom
  expect(of('Open claims of active customers', STARS, TOLD)).toBeNull()
})

test('sees that what is looked for only says who counts at all, by the name in the question or as the line of the number writes it', () => {
  const condition = "EXISTS (SELECT 1 FROM order counted WHERE counted.customer = customer.no AND counted.state != 'X' AND during(counted.ordered_on, 'last 90 days to date'))"
  const text = `- active_customers: Active customers. It counts over the 90 days up to the day that you ask for, by itself. ${WHOM} ${condition}.`
  const query = (inside: string) => `SELECT c.no FROM customer c JOIN claim ON claim.customer = c.no WHERE EXISTS (SELECT 1 FROM order o WHERE o.customer = c.no AND ${inside}) GROUP BY c.no HAVING avg(stars) < 3`
  const own = query("during(o.ordered_on, 'last 90 days to date') AND o.state<>'X'")
  const of = (question: string, query: string, looked = 'order', told = text) => saysWhoCounts(told, question, query, ['sale', looked])
  for (const [question, asked] of [['How many active customers gave us less than three stars?', query("o.ordered_on >= '2026-10-03'")], ['Wie viele aktive Kunden gaben uns weniger als drei Sterne?', own]] as const) expect([question, of(question, asked)]).toEqual([question, true])
  // one of its conditions is missing, these are other rows, it says nothing of whom, or nothing but how the two are held together
  const asking = 'Claims of customers with an order of more than 1,000 euros'
  expect([of(asking, query("during(o.ordered_on, 'last 90 days to date') AND o.net > 1000")), of(asking, query('o.net > 1000')), of('How many active customers?', own, 'contract'), of('How many active customers?', own, 'order', TOLD)]).toEqual([false, false, false, false])
  expect(of(asking, query('o.net > 1000'), 'order', text.replace(" AND counted.state != 'X' AND during(counted.ordered_on, 'last 90 days to date')", ''))).toBe(false)
})
test('sees that claims are counted where the model says customers', () => {
  expect(countsOthers(TABLES, 'customers', 'claims')).toEqual({ said: 'customers', wanted: 'customer', counted: 'claims' })
  // the thing, and not one of its tables
  expect(countsOthers([...TABLES].reverse(), 'customers', 'orders')?.wanted).toBe('customer')
  for (const [said, counted] of [['customers', 'customers'], ['customers', 'clients'], ['client', 'Customers'], ['customers', null], [null, 'claims'], ['customers', 'EUR'], ['%', 'claims'], ['active customers', 'claims'], ['', ''], ['people', 'claims']] as const) expect([said, counted, countsOthers(TABLES, said, counted)]).toEqual([said, counted, null])
})
test('sees that the rows of the claims are counted and called customers', () => {
  const of = (query: string, unit: string | null = 'customers') => countsRows(TABLES, unit, query)
  for (const query of [
    "SELECT count(*) FROM claim c JOIN customer cu ON cu.id = c.client_id WHERE c.state = 'open' AND NOT EXISTS (SELECT 1 FROM order o WHERE o.customer_no = cu.no GROUP BY o.no)", 'select COUNT( 1 ) as how_many from "claim"', 'SELECT count(*) "n" FROM support.claim',
  ]) expect([query, of(query)]).toEqual([query, { said: 'customers', wanted: 'customer', counted: 'Claim' }])
  for (const [query, unit] of [
    // these are its rows, of the thing or of one of its tables
    ['SELECT count(*) FROM claim', 'claims'], ['SELECT count(*) FROM customer WHERE EXISTS (SELECT 1 FROM claim WHERE claim.client_id = customer.id)', 'customers'], ['SELECT count(*) FROM client', 'customers'],
    // each customer once, or other lines than rows
    ['SELECT count(DISTINCT client_id) FROM claim', 'customers'], ['SELECT count(*) FROM claim GROUP BY client_id', 'customers'], ['SELECT count(*) FROM (SELECT client_id FROM claim GROUP BY client_id)', 'customers'], ['SELECT open_claims FROM claim', 'customers'],
    // no table of the map is called so
    ['SELECT count(*) FROM claim', 'people'], ['SELECT count(*) FROM claim', 'active customers'], ['SELECT count(*) FROM claim', null], ['SELECT count(*) FROM parcel', 'customers'], ['', 'customers'],
  ] as const) expect([query, unit, of(query, unit)]).toEqual([query, unit, null])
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

test('a span of days that begins with something the query never reads', () => {
  const tables = [
    { name: 'visit', words: ['visit', 'Termin'], parts: [] }, { name: 'bill', words: ['bill', 'Rechnung'], parts: [], leadsTo: ['visit'] }, { name: 'patient', words: ['patient', 'Patient'], parts: ['card', 'file_of_patient'] },
    { name: 'card', words: ['card'], parts: [] }, { name: 'file_of_patient', words: ['file of the patient'], parts: [] },
  ]
  const begins = (question: string, unit: string | null, read: string[]) => [question, beginsElsewhere(tables, question, unit, read)]
  const from = 'How many days passed on average from the visit to the payment of the bill?'
  expect(begins(from, 'days', ['bill'])).toEqual([from, { name: 'visit', words: 'visit' }])
  for (const question of ['Days between a visit and its bill', 'How long after their visit do we write the bill?', 'Wie viele Tage liegen zwischen dem Termin und der Rechnung?', 'Tage vom Termin bis zur Rechnung']) expect([question, beginsElsewhere(tables, question, question.startsWith('W') ? 'Tage' : 'days', ['bill'])?.name]).toEqual([question, 'visit'])
  // the query reads it, by itself or as one of the tables of a thing
  expect(begins(from, 'days', ['bill', 'visit'])[1]).toBeNull()
  expect([begins('Days from the patient to the bill', 'days', ['bill', 'card'])[1], begins('Days from the card to the bill', 'days', ['bill', 'patient'])[1]]).toEqual([null, null])
  // no days are counted, nothing is meant that the map has, or it only names whose days these are
  for (const [question, unit] of [['Money from visits in May', 'EUR'], ['Bills after a visit', null], ['Days from May to June', 'days'], ['How many days does a patient wait for the bill of a visit?', 'days'], ['How many days until the visit?', 'days'], ['', 'days']] as const) expect(begins(question, unit, ['bill'])).toEqual([question, null])
})

test('the number that the question asks for, where the query has another one in its place', () => {
  const told = `${TOLD}
- turnover_of_products (in EUR): Turnover of products. Without tax.
- margin (in EUR): Margin. Turnover less the cost. Also called Deckungsbeitrag. It is sum(net_amount), by ordered_on.
- target (in EUR): Target. What we planned.
- target_reached (in %): Share of the target that we reached. Turnover out of the target.
- orders (in orders): Orders. All that count.`
  const of = (question: string, used: string[], query = `SELECT ${used.join(', ')} FROM order`) => otherNumber(told, TABLES, question, query, used)?.name ?? null
  for (const [question, used] of [['What was our margin by product group in the fourth quarter?', 'turnover_of_products'], ['Deckungsbeitrag nach Produktgruppe', 'turnover'], ['Margins by region', 'orders'], ['What is the target?', 'turnover']] as const) expect([question, of(question, [used])]).toEqual([question, question.includes('target') ? 'target' : 'margin'])
  // the one that is asked for, one that is made of it or has more of its name, and a question for both
  for (const [question, used] of [['What was our margin?', ['margin']], ['Turnover by product', ['turnover_of_products']], ['How far are we from the target?', ['target_reached']], ['Margin and turnover', ['turnover']], ['What did we sell?', ['turnover']]] as const) expect([question, of(question, [...used])]).toEqual([question, null])
  // "customers" and "orders" say what is counted, and are tables too
  expect(of('What did customers with many orders buy?', ['turnover'])).toBeNull()
  // the query looks at it all the same, or counts by itself
  expect(of('Turnover of the three regions with the highest margin', ['orders'], 'SELECT orders FROM order GROUP BY region ORDER BY margin DESC LIMIT 3')).toBeNull()
  expect(of('What was our margin?', [], 'SELECT sum(cost) FROM order')).toBeNull()
})

test('what stands right behind "how many" is counted, and a number of other things is not it', () => {
  for (const question of ['How many open claims do we have?', 'Number of claims in 2026', 'Wie viele claims haben wir?', 'How many of our customers claims are open?', 'Combien de claims avons-nous ?']) expect([question, countsOtherThan(TABLES, question, 'customers')?.said]).toEqual([question, 'claims'])
  for (const [question, unit] of [
    ['How many open claims do we have?', 'claims'], ['How many customers have an open claim?', 'customers'], ['How many customers with claims are there?', 'customers'], ['How many of them are open?', 'customers'], ['How many pieces did we sell?', 'customers'],
    // what they did is no thing that is counted (#2556)
    ['How many customers ordered for the first time in 2026?', 'customers'], ['How many different customers claimed something?', 'customers'], ['How many of our customers order every month?', 'customers'],
    ['How many open claims do we have?', null], ['How many open claims do we have?', 'EUR'], ['What is the share of claims?', 'customers'],
  ] as const) expect([question, countsOtherThan(TABLES, question, unit)]).toEqual([question, null])
})
test('the numbers of the company in a query, with what the map says of them', () => {
  const told = ['Numbers of the company, as they are:', '- turnover: Turnover. sum of the amounts.', '- turnover_north: Turnover of the North. Only there.'].join('\n')
  expect(numbersIn(told, 'SELECT turnover_north FROM order').map(({ name }) => name)).toEqual(['turnover_north'])
  expect(numbersIn(told, 'SELECT turnover / turnover_north FROM order')).toEqual([{ name: 'turnover', title: 'Turnover', line: '- turnover: Turnover. sum of the amounts.' }, { name: 'turnover_north', title: 'Turnover of the North', line: '- turnover_north: Turnover of the North. Only there.' }])
  expect(numbersIn(told, 'SELECT count(*) FROM order')).toEqual([])
  // the same number, or rows of the same table
  for (const [one, other, is] of [['SELECT turnover FROM order', 'SELECT region, turnover FROM customer GROUP BY region', true], ['SELECT count(*) FROM job', 'SELECT jobs FROM "job"', true], ['SELECT count(*) FROM customer', 'SELECT turnover FROM order', false], ['SELECT turnover_north FROM customer', 'SELECT turnover FROM order', false]] as const)
    expect([one, other, countsTheSame(told, [one, other])]).toEqual([one, other, is])
})
