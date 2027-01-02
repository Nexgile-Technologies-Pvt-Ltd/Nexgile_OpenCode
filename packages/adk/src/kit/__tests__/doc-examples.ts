/**
 * Every example that a function of the kit shows in the editor, as code that compiles and builds. The lines between "// @example <file>
 * <name>" and "// @end" are the example in the comment of that function, word for word: a test compares them (examples.test.ts), and the
 * type check of this package compiles this file. To change an example, change it here and in the comment.
 *
 * The examples tell one story, so that they fit together: a customer writes a letter and wants money back.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { aboutFile, action, agent, agentPackage, all, any, askTables, bic, boolean, build, date, dateTime, daysBetween, decimal, DescriptionError, document, email, example, ExpressionError, facts, fieldNames, fields, fieldValues, file, fromPerson, gtin, iban, integer, isMissing, judge, judgeProgram, kept, largest, link, list, match, minutesBetween, money, not, number, object, oneOf, openapi, optional, otherAgent, otherWorkflow, person, policy, read, role, routingNumber, rule, script, simulatedUser, skill, smallest, sql, tableFile, template, testCase, text, thing, time, today, uri, vatId, wish, word, workflow, workingDaysBetween } from '@nexgile/adk'
import type { ActionEntry, Condition, DateExpr, DecimalExpr, ObjectExpr, Shape } from '@nexgile/adk'
// the package of this file, for the example of build()
import refundPackage from './doc-examples.ts'

const HEAD = { state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null } } as const

// --- The business map ------------------------------------------------------------------------------------------------------------------------

// @example map.ts object
export const invoice = object('invoice', {
  key: ['id'],
  fields: { id: 'text', customerId: 'text', total: decimal({ currencyField: 'currency' }), currency: oneOf('EUR', 'USD') },
  state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
})
// @end

export const customer = object('customer', {
  key: ['id'],
  fields: { id: 'text', country: 'text' },
  state: 'approved',
  source: { kind: 'service', ref: 'ledgerly' },
  // @example entry.ts person
  owner: person('mia@acme.test'),
  // @end
  valid: { from: '2026-01-01', until: null },
})

// @example map.ts link
export const invoiceCustomer = link('invoice-customer', {
  from: { object: invoice, fields: ['customerId'] }, to: { object: customer, fields: ['id'] }, many: 'from',
  state: 'draft', source: { kind: 'database', ref: 'finance', foundBy: { method: 'key' } }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
})
// @end

const account = object('account', { key: ['account_no'], fields: { account_no: 'text', account_name: 'text', town: 'text' }, state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null } })
const kna1 = object('kna1', { key: ['kunnr'], fields: { kunnr: 'text', name: 'text', country: 'text' }, state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null } })

// @example things.ts thing
export const oneCustomer = thing('customer', {
  in: {
    crm: { object: account, key: 'account_no', strip: 'C-', zeros: 'none', fields: { name: 'account_name' } }, // C-004711 becomes 4711
    erp: { object: kna1, key: 'kunnr', zeros: 'none' }, // 0000004711 becomes 4711
  },
  leading: 'crm', leads: { name: 'crm', country: 'erp' },
  state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null },
})
// @end

const caller = object('caller', { key: ['caller_no'], fields: { caller_no: 'text', name: 'text', town: 'text' }, state: 'draft', source: { kind: 'person', ref: 'The head of the support' }, owner: role('support-head'), valid: { from: '2027-01-01', until: null } })

// @example things.ts match
export const callersAndAccounts = match('callers-and-accounts', {
  title: 'Callers and accounts', from: { object: caller }, to: { object: account },
  compare: [{ as: 'name', from: ['name'], to: ['account_name'] }, { as: 'town', from: ['town'], to: ['town'] }],
  state: 'draft', source: { kind: 'person', ref: 'The head of the support' }, owner: role('support-head'), valid: { from: '2027-01-01', until: null },
})
// @end

// @example things.ts word
export const customerWord = word('customer', {
  title: 'Customer', description: 'A company that has ordered from us at least once.', also: ['client'], avoid: ['debtor'], language: 'en', standsFor: { thing: oneCustomer },
  state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null },
})
// @end

// @example map.ts link
export const invoiceOfCustomer = link('invoice-of-customer', {
  from: { object: invoice, fields: ['customerId'], keyRule: { zeros: 'none' } }, to: { thing: oneCustomer }, many: 'from',
  state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null },
})
// @end

const productGroup = object('product-group', { key: ['groupId'], fields: { groupId: 'text', title: 'text', parentId: 'text' }, state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null } })

// @example map.ts link
export const groupInGroup = link('group-in-group', {
  from: { object: productGroup, fields: ['parentId'] }, to: { object: productGroup, fields: ['groupId'] }, many: 'from', inside: true,
  state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null },
})
// @end

// @example map.ts object
export const order = object('order', {
  table: 'sales.orders', key: ['id'],
  fields: { id: 'text', day: 'date', region: 'text', netAmount: decimal({ currency: 'EUR' }), state: oneOf('open', 'shipped', 'cancelled') },
  questions: {
    connection: 'warehouse',
    columns: { day: { agentsMay: ['show', 'group'] }, region: { agentsMay: ['show', 'group'], also: ['country'] }, netAmount: { agentsMay: ['show', 'add_up'] } },
    rows: [{ who: role('sales-de'), where: ({ row }) => row.region.is('DE') }, { who: role('finance-lead'), all: true }],
  },
  state: 'approved', source: { kind: 'database', ref: 'warehouse' }, owner: role('sales-head'), valid: { from: '2026-01-01', until: null },
})
// @end

// @example map.ts number
export const turnover = number('turnover', {
  object: order, formula: ({ row, sum }) => sum(row.netAmount), where: ({ row }) => row.state.isNot('cancelled'),
  unit: 'EUR', day: 'day', also: ['sales', 'revenue'], known: { from: '2025-01-01', to: '2025-12-31', is: '4812330.10' },
  state: 'approved', source: { kind: 'person', ref: 'The head of finance' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
})
// @end

// @example map.ts example
export const byRegion = example('turnover-by-region', {
  question: 'Which countries brought us the most turnover last quarter?', also: ['Where did we sell the most in the last three months?'],
  query: "SELECT region, turnover FROM order WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC",
  state: 'approved', source: { kind: 'person', ref: 'Olivia Owner' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
})
// @end

// @example map.ts read
export const getInvoice = read('get-invoice', {
  object: invoice, connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{invoiceId}' },
  input: { invoiceId: 'text' }, output: { id: 'text', status: oneOf('open', 'paid'), total: 'decimal' },
  state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
})
// @end

// @example map.ts aboutFile
export const findLetter = read('find-letter', {
  object: invoice, connection: 'ledgerly', input: { letter: file({ title: 'Letter' }) }, output: { found: 'boolean' },
  call: ({ input }) => ({ method: 'GET', path: '/letters', query: { sha256: aboutFile(input.letter).sha256 } }),
  state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
})
// @end

// @example map.ts askTables
export const askSales = askTables('ask-sales', {
  title: 'Ask about sales', description: 'Works out figures about the orders of our customers.',
  connection: 'warehouse', about: [order], limit: 1000,
  state: 'approved', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2026-01-01', until: null },
})
// @end

export const listInvoices = read('list-invoices', { connection: 'ledgerly', call: { method: 'GET', path: '/invoices' }, input: { customerId: 'text' }, output: list({ id: 'text', total: 'decimal' }), ...HEAD })
export const getRefund = read('get-refund', { connection: 'ledgerly', call: { method: 'GET', path: '/refunds' }, input: { invoiceId: 'text' }, output: { status: oneOf('none', 'held', 'booked') }, ...HEAD })

// @example map.ts rule
export const refundAllowed = rule('refund-allowed', {
  input: { amount: 'decimal', status: oneOf('open', 'paid') }, output: { allowed: 'boolean' },
  expressions: { allowed: ({ input }) => input.status.is('paid').and(input.amount.atMost('5000')) },
  state: 'approved', source: { kind: 'document', ref: 'refund-policy.pdf' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
})
// @end

// @example map.ts action
export const bookRefund = action('book-refund', {
  object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/refunds' },
  input: { invoiceId: 'text', amount: decimal({ currency: 'EUR' }) }, output: { refundId: 'text' },
  effect: 'final',
  key: ({ run, input }) => [run.caseId, input.invoiceId], keySentAs: { header: 'Idempotency-Key' },
  check: { read: getRefund, expect: ({ output }) => output.status.is('booked') },
  limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' },
  approval: { when: ({ input }) => input.amount.above('500'), by: role('finance-lead'), deadline: '48h', standIn: role('finance-head') },
  state: 'approved', source: { kind: 'document', ref: 'refund-policy.pdf' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
})
// @end

const HOLD = { object: invoice, connection: 'ledgerly', input: { invoiceId: 'text', amount: decimal({ currency: 'EUR' }) }, key: ['${run.caseId}'], keySentAs: 'none', ...HEAD } as const

// the two actions name each other, so the type of one of them is written out
export const cancelRefund: ActionEntry<typeof HOLD.input> = action('cancel-refund', {
  ...HOLD,
  call: { method: 'DELETE', path: '/refunds/{invoiceId}' },
  effect: 'compensated',
  undo: () => holdRefund,
  check: { read: getRefund, expect: ({ output }) => output.status.is('none') },
  limit: { max: 'none', reason: 'It gives nothing away.' },
  // @example entry.ts role
  approval: { when: 'always', by: role('finance-lead'), deadline: '48h', standIn: role('finance-head') },
  // @end
})

export const holdRefund = action('hold-refund', {
  ...HOLD,
  call: { method: 'PUT', path: '/refunds/{invoiceId}' },
  effect: 'reversible',
  // @example entry.ts Ref
  undo: () => cancelRefund,
  // @end
  check: { read: getRefund, expect: ({ output }) => output.status.is('held') },
  // @example entry.ts money
  limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' },
  // @end
  approval: { when: 'never', reason: 'It can be taken back.' },
})

// --- Fields ----------------------------------------------------------------------------------------------------------------------------------

export const fieldExamples = [
  {
    // @example data.ts text
    input: { invoiceId: text({ minLength: 1, maxLength: 80 }), reason: text({ oneOf: ['broken', 'late'] }) },
    // @end
  },
  {
    // @example data.ts oneOf
    output: { status: oneOf('open', 'paid', 'cancelled') },
    // @end
  },
  {
    // @example data.ts decimal
    input: { amount: decimal({ currency: 'EUR', minimum: '0.01' }) },
    // @end
  },
  {
    // @example data.ts integer
    input: { count: integer({ minimum: 1, maximum: 100 }) },
    // @end
  },
  {
    // @example data.ts boolean
    output: { allowed: boolean({ title: 'May it be paid back?' }) },
    // @end
  },
  {
    // @example data.ts date
    input: { invoiceDate: date() },
    // @end
  },
  {
    // @example data.ts dateTime
    output: { paidAt: dateTime({ nullable: true }) },
    // @end
  },
  {
    // @example data.ts time
    output: { opensAt: time() },
    // @end
  },
  {
    // @example data.ts email
    input: { replyTo: email({ maxLength: 200 }) },
    // @end
  },
  {
    // @example data.ts uri
    output: { receipt: uri() },
    // @end
  },
  {
    // @example data.ts iban
    input: { account: iban({ title: 'Account of the supplier' }) },
    // @end
  },
  {
    // @example data.ts bic
    input: { bank: bic({ nullable: true }) },
    // @end
  },
  {
    // @example data.ts routingNumber
    input: { bank: routingNumber({ title: 'Routing number' }) },
    // @end
  },
  {
    // @example data.ts vatId
    input: { supplierVat: vatId({ title: 'VAT number of the supplier' }) },
    // @end
  },
  {
    // @example data.ts gtin
    input: { article: gtin({ title: 'Number under the bar code' }) },
    // @end
  },
  {
    // @example data.ts sql
    output: { query: sql({ database: 'postgres', maxLength: 4000 }) },
    // @end
  },
  {
    // @example data.ts openapi
    output: { contract: openapi({ maxLength: 100_000 }) },
    // @end
  },
  {
    // @example data.ts file
    input: { invoice: file({ title: 'Invoice', types: ['application/pdf', 'image/*'], maxBytes: 10_000_000 }) },
    // @end
  },
  {
    // @example data.ts fromPerson
    input: { deviceId: 'text', askedBy: fromPerson('email', { title: 'For' }) },
    // @end
  },
  {
    // @example data.ts list
    output: { invoices: list({ id: 'text', total: 'decimal' }, { maxItems: 50 }) },
    // @end
  },
  {
    // @example data.ts fields
    output: { customer: fields({ id: 'text', country: 'text' }, { nullable: true }) },
    // @end
  },
  {
    // @example data.ts optional
    input: { invoiceId: 'text', note: optional('text') },
    // @end
  },
]

// --- Conditions ------------------------------------------------------------------------------------------------------------------------------

const LETTER = { country: 'text', amount: 'decimal', open: 'decimal', invoiceDate: date(), due: date(), promised: date(), askedAt: dateTime(), answeredAt: dateTime(), customer: optional(fields({ country: 'text' })) } satisfies Shape
type About<Word extends string, Gives> = { [W in Word]: (values: { input: ObjectExpr<typeof LETTER> }) => Gives }

export const conditions: About<'when', Condition>[] = [
  {
    // @example expr.ts not
    when: ({ input }) => not(input.country.is('DE')),
    // @end
  },
  {
    // @example expr.ts all
    when: ({ input }) => all(input.amount.above('500'), input.country.is('DE')),
    // @end
  },
  {
    // @example expr.ts any
    when: ({ input }) => any(input.country.is('DE'), input.country.is('AT')),
    // @end
  },
  {
    // @example expr.ts isMissing
    when: ({ input }) => not(isMissing(input.customer)).and(input.customer.country.is('DE')),
    // @end
  },
  {
    // @example expr.ts today
    when: ({ input }) => input.due.below(today()),
    // @end
  },
  {
    // @example expr.ts daysBetween
    when: ({ input }) => daysBetween(input.invoiceDate, today()).atMost(30),
    // @end
  },
  {
    // @example expr.ts minutesBetween
    when: ({ input }) => minutesBetween(input.askedAt, input.answeredAt).atMost(90),
    // @end
  },
  {
    // @example expr.ts workingDaysBetween
    when: ({ input }) => workingDaysBetween(input.invoiceDate, input.due).atLeast(5),
    // @end
  },
  {
    // @example expr.ts fieldNames
    when: ({ input }) => fieldNames(input.customer).contains('country'),
    // @end
  },
  {
    // @example expr.ts fieldValues
    when: ({ input }) => fieldValues(input.customer).length().above(1),
    // @end
  },
]

export const sums: About<'sumOf', DecimalExpr>[] = [
  {
    // @example expr.ts smallest
    sumOf: ({ input }) => smallest(input.amount, input.open),
    // @end
  },
]

export const days: About<'until', DateExpr>[] = [
  {
    // @example expr.ts largest
    until: ({ input }) => largest(input.due, input.promised),
    // @end
  },
]

// --- A script ------------------------------------------------------------------------------------------------------------------------------

export const getDelivery = read('get-delivery', { connection: 'ledgerly', call: { method: 'GET', path: '/deliveries/{deliveryId}' }, input: { deliveryId: 'text' }, output: { due: 'date', came: 'date' }, ...HEAD })

// @example scripts.ts script
export const daysLate = script('days-late', {
  language: 'python',
  text: `from datetime import date

def run(input):
    late = date.fromisoformat(input["came"]) - date.fromisoformat(input["due"])
    return {"days": max(late.days, 0)}
`,
  input: { due: 'date', came: 'date' }, output: { days: 'integer' }, limits: { seconds: 2, memoryMb: 128 },
})
// @end

// --- The agent -------------------------------------------------------------------------------------------------------------------------------

// @example written-files.ts template
export const refundLetter = template('refund.docx', readFileSync(new URL('./templates/refund.docx', import.meta.url)))
export const orderFeed = template('order.xml', '<Order id="{{id}}"><Total>{{total}}</Total></Order>')
// @end

// @example skill.ts skill
export const refundLetters = skill('refund-letters', { description: 'How customers write about refunds.', body: '# Letters\n\nA customer may name the invoice …' })
// @end

// @example skill.ts skill
export const claimLetters = skill('claim-letters', {
  description: 'How we answer a claim.', body: '# Claims\n\nThe tone stands in references/tone.md.',
  files: { 'references/tone.md': '# Our tone\n\nSay sorry in the first sentence.\n' },
})
// @end

// @example agent.ts document
export const returns = document('returns', { title: 'Returns of the shop', source: 'returns.pdf', body: '# Returns\n\nA lamp can be returned within 30 days.' })
// @end

// @example agent.ts tableFile
export const targets = tableFile('targets-2026', 'country,amount\nDE,300.50\nAT,50\n')
// @end

const supplier = object('supplier', { key: ['id'], fields: { id: 'text' }, ...HEAD })
const part = object('part', { key: ['id'], fields: { id: 'text' }, ...HEAD })
const supplies = link('supplies', { from: { object: supplier, fields: ['id'] }, to: { object: part, fields: ['id'] }, many: 'both', ...HEAD })
const supplyContract = document('supply-contract', { title: 'Contract with Alder', body: '# Parts\n\nAlder GmbH supplies the valve V-7.' })
// @example agent.ts facts
export const supplyFacts = facts(supplyContract, {
  things: { alder: { kind: supplier, name: 'Alder GmbH' }, 'valve-7': { kind: part, name: 'Valve V-7' } },
  facts: [{ id: 'alder-valve', from: 'alder', link: supplies, to: 'valve-7', words: 'Alder GmbH supplies the valve V-7.', state: 'approved' }],
})
// @end

// @example agent.ts agent
export const reader = agent('letter-reader', {
  role: 'You work in the finance team of a shop.', instructions: 'Find out for which invoice the customer wants money back.',
  model: 'main', mode: 'read', tools: [listInvoices], knows: [invoice], skills: [refundLetters],
  input: { letter: 'text' }, output: { invoiceId: 'text', amount: 'decimal' },
  budget: { money: money('0.20', 'EUR') }, maxModelCalls: 8,
})
// @end

// @example agent.ts policy
export const refundPolicy = policy('refund', 'permit (principal == Workflow::"refund", action == Action::"book-refund", resource);')
// @end

// --- The workflow ----------------------------------------------------------------------------------------------------------------------------

// @example kept.ts kept
const lastLetter = kept('last-letter', { description: 'The number of the last letter that was done.', holds: 'integer', keep: '400d' })
const lettersOfCustomer = kept('letters-of-customer', { holds: 'integer', begin: 0, key: ({ input }) => input.customer, keep: '365d' })
// up to a million entries, of which only digests are kept
const seen = kept('seen', { entries: text({ maxLength: 200 }), keep: '90d' })
// @end
export const remembering = workflow('remembering', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.letterId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { letterId: 'text', customer: 'text', number: 'integer' }, kept: [lastLetter, lettersOfCustomer, seen], deadline: '1h' }, (w) => {
  // @example workflow.ts StepBuilder.remember
  const seenBefore = w.remember('seen-before', seen, { put: w.input.letterId })
  w.end('done-already', { when: seenBefore.output.wasThere })
  const now = w.remember('now', lastLetter, { look: true })
  // only when no other run has written it meanwhile
  w.remember('keep-last', lastLetter, { set: w.input.number, onlyIf: now.output.value })
  // @end
  w.end('kept', { message: `Letter ${lettersOfCustomer.value} of ${w.input.customer}.` })
})
export const keeping = workflow('keeping', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.ticket }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { ticket: 'integer', problem: 'text', solution: 'text', outdated: list('integer', { maxItems: 200 }) }, deadline: '10d' }, (w) => {
  // @example workflow.ts StepBuilder.keepInKnowledge
  const solved = w.keepInKnowledge('solved', {
    connection: 'solutions', key: `ticket-${w.input.ticket}`, name: `Solution of ticket ${w.input.ticket}`,
    text: `# What did not work\n\n${w.input.problem}\n\n# What helped\n\n${w.input.solution}`, hide: ['name', 'email'], deadline: '5d',
  })
  // solved.output.address leads a person to it
  // @end
  // @example workflow.ts StepBuilder.keepInKnowledge
  w.keepInKnowledge('old-ones', { connection: 'solutions', items: w.input.outdated, document: (ticket) => ({ key: `ticket-${ticket}` }), takeOut: true })
  // @end
  w.end('kept', { message: `It stands at ${solved.output.address}.` })
})
export const keys = workflow('keys', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.month }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { month: 'text', people: list({ number: 'text', iban: 'text' }), table: file(), salaries: file(), receipt: 'text', signature: 'text' }, deadline: '1d' }, (w) => {
  // @example workflow.ts StepBuilder.encrypt
  const rows = w.encrypt('lock', { value: w.input.people, fields: ['iban'], way: 'aes-256-gcm', key: 'salary-table', boundTo: `salaries ${w.input.month}` })
  w.encrypt('for-bank', { file: w.input.table, way: 'openpgp', key: 'bank-pgp', signWith: 'salary-pgp', fileName: `Bank ${w.input.month}.csv.pgp` })
  // @end
  // @example workflow.ts StepBuilder.decrypt
  const salaries = w.decrypt('open', { file: w.input.salaries, way: 'openpgp', key: 'salary-pgp', signedBy: 'provider-pgp', agentsMayRead: ['Personnel number'] })
  w.data('sums', (data) => ({ people: data.rows('people', salaries.output.file, { number: { heading: 'Personnel number' }, gross: { heading: 'Gross', type: 'decimal' } }) }))
  // @end
  // @example workflow.ts StepBuilder.sign
  const signed = w.sign('seal', { value: w.input.receipt, way: 'ed25519', key: 'our-signature', layout: { as: 'jws' } })
  w.data('told', () => ({ signature: signed.output.signature }))
  // @end
  // @example workflow.ts StepBuilder.checkSignature
  const right = w.checkSignature('is-right', { value: w.input.receipt, signature: w.input.signature, way: 'hmac-sha256', key: 'bank-signature', layout: { as: 'hex' } })
  w.end('refused', { when: right.output.valid.not(), state: 'failed', message: 'The signature of the bank is not right.' })
  // @end
  w.end('done')
  return { rows: rows.output.value }
})
// @example workflow.ts workflow
export const refund = workflow('refund', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.letterId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { letterId: 'text', letter: 'text' }, deadline: '10d' }, (w) => {
  const facts = w.agent('read-letter', reader, { letter: w.input.letter })
  const found = w.read('invoice', getInvoice, { invoiceId: facts.output.invoiceId })
  const verdict = w.rule('decide', refundAllowed, { amount: facts.output.amount, status: found.output.status })
  w.choose('allowed', verdict.output.allowed, {
    yes: (b) => { b.action('book', bookRefund, { invoiceId: facts.output.invoiceId, amount: facts.output.amount }, { onFailure: 'stop' }); b.end('booked') },
    no: (b) => b.end('refused'),
  })
  return { invoiceId: facts.output.invoiceId }
})
// @end

export const writer = agent('writer', { role: 'You answer the customers of a shop.', instructions: 'Answer the letter in at most eight sentences.', model: 'main', mode: 'read', tools: [], input: { letter: 'text' }, output: { text: 'text' }, budget: { money: money('0.20', 'EUR') }, maxModelCalls: 2 })
export const bookkeeper = agent('bookkeeper', { role: 'You know the invoices of the customers.', instructions: 'Say what is open.', model: 'main', mode: 'read', tools: [listInvoices, getInvoice], input: { customerId: 'text' }, output: { text: 'text' }, budget: { money: money('0.50', 'EUR') }, maxModelCalls: 8 })
export const buyer = agent('buyer', { role: 'You work in the purchasing team.', instructions: 'Never guess a price.', model: 'main', mode: 'act', tools: [], input: { supplier: 'text' }, output: { text: 'text' }, budget: { money: money('1.00', 'EUR') }, maxModelCalls: 60 })
export const clerk = agent('clerk', { role: 'You work in the data team.', instructions: 'Change no file by hand.', model: 'main', mode: 'act', tools: [], input: { delivery: file() }, output: { note: 'text' }, budget: { money: money('2.00', 'EUR') }, maxModelCalls: 80 })
export const repairer = agent('repairer', { role: 'You are a careful developer.', instructions: 'Prove with a test what you say.', model: 'main', mode: 'act', tools: [], input: {}, output: { note: 'text' }, budget: { money: money('3.00', 'EUR') }, maxModelCalls: 120 })
export const goodReply = judge('good-reply', { question: 'How good is the answer to this letter?', scale: { levels: ['Bad', 'It helps a little', 'It helps', 'Good', 'Very good', 'Nothing can be better'] }, goodFrom: 4 })

/** One step of each kind. It is no sensible process: it is here for the examples of the steps. */
export const steps = workflow('steps', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.letterId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { letterId: 'text', customerId: 'text', letter: 'text', file: file(), prices: file(), repository: 'text' }, deadline: '10d' }, (w) => {
  // @example workflow.ts StepBuilder.agent
  const facts = w.agent('read-letter', reader, { letter: w.input.letter }, { retry: { attempts: 2, wait: '10s', errors: 'any_error' } })
  // @end
  // @example workflow.ts StepBuilder.read
  const found = w.read('invoice', getInvoice, { invoiceId: facts.output.invoiceId })
  // @end
  // @example workflow.ts StepBuilder.rule
  const verdict = w.rule('decide', refundAllowed, { amount: facts.output.amount, status: found.output.status })
  // @end
  // @example workflow.ts StepBuilder.ask
  const answer = w.ask('ask-finance', { to: role('finance-lead'), question: `What happens with ${facts.output.invoiceId}?`, form: [{ id: 'note', label: 'What now?', kind: 'text', required: true }], deadline: '48h' })
  // @end
  // @example workflow.ts StepBuilder.choose
  const allowed = w.choose('allowed', verdict.output.allowed, {
    yes: (b) => b.action('book', bookRefund, { invoiceId: facts.output.invoiceId, amount: facts.output.amount }, { onFailure: 'stop' }),
    no: (b) => b.end('refused', { message: `You do not get the money back. ${answer.output.note}` }),
  })
  // what the branch gave back is there after the step: allowed.yes.output.refundId
  // @end
  // @example workflow.ts StepBuilder.choose
  w.choose('size', {
    branches: { large: { when: facts.output.amount.above('500'), steps: (b) => b.end('too-large') } },
    otherwise: (b) => b.end('small'),
  })
  // @end
  // @example workflow.ts StepBuilder.parallel
  const look = w.parallel('look', {
    branches: {
      invoice: (b) => b.read('look-invoice', getInvoice, { invoiceId: facts.output.invoiceId }),
      refund: (b) => b.read('look-refund', getRefund, { invoiceId: facts.output.invoiceId }),
    },
  })
  // what each branch gave back: look.branches.invoice.output.status
  // @end
  const every = w.read('every-invoice', listInvoices, { customerId: w.input.customerId })
  // @example workflow.ts StepBuilder.each
  w.each('refunds', every.output, { atOnce: 1, max: 50 }, (b, item) => {
    const done = b.action('book-each', bookRefund, { invoiceId: item.id, amount: item.total })
    return { refundId: done.output.refundId }
  })
  // @end
  // @example workflow.ts StepBuilder.repeat
  w.repeat('wait-for-payment', { max: 10 }, (b) => {
    const now = b.read('look-again', getInvoice, { invoiceId: facts.output.invoiceId })
    return { until: now.output.status.is('paid') }
  })
  // @end
  // @example workflow.ts StepBuilder.wait
  w.wait('cool-off', { for: '2d' })
  // @end
  // @example workflow.ts StepBuilder.data
  const open = w.data('open', (data) => {
    const large = data.result('large', every.output.where('total', '>', '100').sortedBy('total', 'down'))
    return { large, total: large.sum('total'), table: large.asCsv('id = Invoice, total = Amount', { separator: ';', language: 'de' }) }
  })
  // what it gave back is there after the step: open.output.total
  // @end
  w.data('half-of-them', (data) => {
    // @example workflow.ts ResultBuilder.result
    const large = data.result('large', every.output.where('total', '>', '100'))
    // @end
    // @example workflow.ts ResultBuilder.each
    const halves = data.each('halves', large, (invoice) => ({ half: invoice.total.dividedBy('2').rounded(2) }))
    // @end
    return { half: halves.sum('half') }
  }, { when: open.output.total.above('1000') })
  w.data('order', (data) => {
    // @example workflow.ts ResultBuilder.rows
    const lines = data.rows('lines', w.input.file, { part: { heading: 'Part number' }, pieces: { heading: 'Pieces', type: 'whole' } }, { sheet: 'Order' })
    const prices = data.rows('prices', w.input.prices, { part: {}, price: { type: 'decimal' } }, { where: { part: lines.pick('part') } })
    // @end
    return { lines, prices }
  })
  const delivery = w.read('delivery', getDelivery, { deliveryId: facts.output.invoiceId })
  // @example workflow.ts StepBuilder.script
  const late = w.script('days-late', daysLate, { due: delivery.output.due, came: delivery.output.came })
  // @end
  // @example workflow.ts StepBuilder.writeFile
  w.writeFile('data', { name: 'Refund', value: { id: facts.output.invoiceId, amount: facts.output.amount }, shape: { id: 'text', amount: 'decimal' } })
  // @end
  // @example workflow.ts StepBuilder.writeFile
  w.writeFile('table', { name: 'Invoices', rows: every.output, columns: [{ field: 'id', heading: 'Invoice' }, { field: 'total' }], as: 'csv', language: 'de' })
  // @end
  // @example workflow.ts StepBuilder.writeFile
  const letter = w.writeFile('letter', { name: `Refund ${facts.output.invoiceId}`, template: refundLetter, with: { invoice: facts.output.invoiceId, amount: facts.output.amount }, as: 'pdf', language: 'en' })
  // it gives letter.output.file, .name and .version, and beside a PDF .madeFrom, which is the file of Word
  w.writeFile('note', { name: 'Note', content: 'Invoice **{{invoice}}**: {{amount}} go back.', with: { invoice: facts.output.invoiceId, amount: facts.output.amount } })
  // @end
  // @example workflow.ts StepBuilder.classify
  const about = w.classify('about', w.input.letter, {
    classes: {
      refund: { title: 'Money back', description: 'The customer wants money back.', examples: ['The lamp came broken.'] },
      other: { title: 'Something else', description: 'Everything else.' },
    },
    model: 'small',
    budget: { money: money('0.02', 'EUR') },
  })
  w.end('not-sure', { when: about.output.score.below('0.8') })
  // @end
  // @example workflow.ts StepBuilder.rank
  const urgent = w.rank('urgent', every.output, { by: 'The invoice with the most money first.', max: 100, model: 'small', budget: { money: money('0.10', 'EUR') } })
  // urgent.output.best is the first one, and urgent.output.entries are all of them
  // @end
  // @example workflow.ts StepBuilder.improve
  const reply = w.improve('reply', writer, { letter: w.input.letter }, {
    score: { judges: [goodReply] }, goodFrom: '4.5', atOnce: 2, max: 6, budget: { money: money('0.60', 'EUR') },
  })
  w.end('needs-a-person', { when: reply.output.score.below('4.5') })
  // @end
  // @example workflow.ts StepBuilder.plan
  const overview = w.plan('overview', bookkeeper, { customerId: w.input.customerId }, {
    goal: 'One overview with a line for each open invoice.', tools: [listInvoices, getInvoice], atOnce: 8, max: 40,
    worker: { model: 'small', maxModelCalls: 8 }, budget: { money: money('2.00', 'EUR') },
  })
  w.end('not-whole', { when: overview.output.complete.not() })
  // @end
  // @example workflow.ts StepBuilder.computer
  const prices = w.computer('prices', buyer, { supplier: 'Nordwind Parts' }, {
    goal: 'Fetch the price of every article and write them into prices.csv.',
    browser: { connection: 'portal', sites: ['portal.example.com'], start: 'https://portal.example.com/prices', signIn: 'vault' },
    files: true, ask: { to: role('purchasing'), deadline: '4h' }, budget: { money: money('1.00', 'EUR') }, timeout: '15m',
  })
  w.end('no-prices', { when: prices.output.files.length().is(0) })
  // @end
  // @example workflow.ts StepBuilder.workbench
  const repaired = w.workbench('repaired', clerk, { delivery: w.input.file }, {
    goal: 'Unpack the delivery, repair the files that do not fit with a script, and hand out a table of them and the script.',
    workbench: { image: 'python', network: { connection: 'computers', packages: { pypi: ['pandas'] } }, keep: '14d', ask: { to: role('data-team'), deadline: '4h' } },
    budget: { money: money('2.00', 'EUR') }, timeout: '30m',
  })
  w.end('nothing-to-repair', { when: repaired.output.files.length().is(0) })
  // with Git repositories in its folder. What the agent makes goes out by actions that people approve
  w.workbench('repair', repairer, {}, {
    goal: 'Repair the mistake and open a pull request.',
    workbench: { image: 'node', repositories: [{ connection: 'code', repository: w.input.repository }], checks: { within: '2h', tries: 3 }, keep: '14d' },
    budget: { money: money('3.00', 'EUR') }, timeout: '3d',
  })
  // @end
  // @example workflow.ts StepBuilder.code
  const score = w.code('score', { connection: 'worker', function: 'riskScore', version: '3', with: { amount: facts.output.amount }, output: { score: 'integer' } })
  // @end
  // @example workflow.ts StepBuilder.workflow
  w.workflow('refund-it', refund, { letterId: w.input.letterId, letter: w.input.letter })
  // @end
  // @example workflow.ts StepBuilder.action
  w.action('book-now', bookRefund, { invoiceId: facts.output.invoiceId, amount: facts.output.amount }, { onFailure: 'stop' })
  // @end
  // @example workflow.ts StepBuilder.end
  w.end('risky', { when: score.output.score.above(80), state: 'failed', message: `The refund for ${facts.output.invoiceId} needs a person.` })
  // @end
  return { refundId: allowed.yes.output.refundId, status: look.branches.invoice.output.status, letter: letter.output.madeFrom, class: about.output.class, first: urgent.output.best, reply: reply.output.best.text }
})

// --- The test and the package ----------------------------------------------------------------------------------------------------------------

// @example tests.ts testCase
export const largeRefund = testCase('large-refund', {
  title: 'Above 500 euros it is booked after a person has agreed', workflow: refund,
  start: { ledgerly: { invoices: [{ id: 'inv-1', customerId: 'cus-1', total: '900.00' }] } },
  input: { letterId: 'letter-1', letter: 'The sofa (inv-1) arrived broken.' },
  answers: [{ step: 'book', by: role('finance-lead'), answer: 'yes', after: '3h' }],
  expect: { result: 'booked', actions: [{ action: bookRefund, times: 1, with: { amount: '900.00' } }] },
})
// @end

// @example judges.ts judge
export const saysWhy = judge('says-why', {
  question: 'Does the letter say why the money comes back, or why it does not?',
  scale: { points: ['It says what is decided.', 'It names the reason.'] },
  of: ({ output }) => output.letter,
})
// @end

// @example judges.ts judgeProgram
const adds = judgeProgram('sums', {
  language: 'javascript',
  text: `export function judge(seen, { most }) {
  const pieces = seen.output.lines.reduce((sum, line) => sum + line.pieces, 0)
  return { mark: pieces <= most ? 'right' : 'wrong', reason: \`\${pieces} pieces\`, places: ['lines'] }
}
`,
})
export const notTooMany = judge('not-too-many', { code: { program: adds, values: { most: 100 } }, for: 'every_test' })
// @end

const helpdesk = agent('helpdesk', {
  role: 'You answer questions of customers.', instructions: 'Look the invoice up, and say what stands there.', model: 'main', mode: 'read', tools: [getInvoice],
  output: { answer: 'text' }, budget: { money: money('0.10', 'USD') }, maxModelCalls: 5,
  chat: { openTo: [role('customer-service')], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 30, budget: { money: money('1.00', 'USD') } },
})

// @example simulated.ts simulatedUser
export const cautious = simulatedUser('cautious', {
  who: 'Keeps the books of a small shop and has been cheated once.',
  writes: 'Short, polite sentences. Asks what happens before agreeing.',
  neverSays: ['The number of their bank account.'],
})
// @end

// @example simulated.ts wish
export const isItPaid = wish('is-it-paid', {
  with: { agent: helpdesk },
  wants: 'To know whether the invoice is paid.',
  knows: ['The invoice is INV-7.'],
  start: { ledgerly: { invoices: [{ invoiceId: 'INV-7', status: 'paid' }] } },
})
// @end

// @example others.ts otherWorkflow
const checkCustomer = otherWorkflow('credit-check', 'check-customer', {
  release: '^3.2', input: { customerId: 'text', amount: decimal({ currency: 'EUR' }) }, output: { onAccount: 'boolean' }, changes: true,
})
// @end
// @example others.ts otherAgent
const creditExpert = otherAgent('credit-check', 'credit-expert', {
  release: '^3.2', input: { customerId: 'text', question: 'text' }, output: { why: 'text' },
})
// @end
export const offerWriter = agent('offer-writer', {
  role: 'You write offers.', instructions: 'Ask the credit expert why somebody has to pay first.', model: 'main', mode: 'read', tools: [], team: { helpers: [creditExpert] },
  input: { customerId: 'text' }, output: { text: 'text' }, budget: { money: money('0.20', 'EUR') }, maxModelCalls: 4,
})
export const offering = workflow('offering', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.customerId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { customerId: 'text', total: decimal({ currency: 'EUR' }) }, deadline: '9d' }, (w) => {
  // @example workflow.ts StepBuilder.workflow
  const check = w.workflow('check-customer', checkCustomer, { customerId: w.input.customerId, amount: w.input.total }, { onFailure: 'stop' })
  // what this package expects back, and nothing else
  w.end('pays-first', { when: check.output.onAccount.is(false) })
  // @end
  w.agent('write', offerWriter, { customerId: w.input.customerId })
})

// @example package.ts agentPackage
export default agentPackage({
  name: 'refund', version: '1.0.0', title: 'Refund a customer', description: 'A customer asks for money back in a letter.',
  owner: role('finance-head'),
  connections: { ledgerly: { kind: 'http', access: 'itself' } }, models: { main: {} },
  contents: [refund, largeRefund, refundPolicy],
})
// @end

/** The same package with everything of this file in it, so that a test can build every example. */
export const everyExample = agentPackage({
  name: 'every-example',
  version: '1.0.0',
  title: 'Every example',
  description: 'Every example of the kit in one package.',
  owner: role('finance-head'),
  connections: { ledgerly: { kind: 'http', access: 'itself' }, warehouse: { kind: 'sql', access: 'itself' }, crm: { kind: 'sql', access: 'itself' }, erp: { kind: 'sql', access: 'itself' }, worker: { kind: 'worker', access: 'itself' }, solutions: { kind: 'knowledge', base: 'solutions', access: 'itself' } },
  models: { main: {} },
  contents: [turnover, byRegion, askSales, findLetter, refund, steps, invoiceCustomer, oneCustomer, callersAndAccounts, customerWord, invoiceOfCustomer, groupInGroup, returns, holdRefund, largeRefund, saysWhy, refundPolicy, claimLetters, offering, keeping],
})

/** Writes the package into a folder. */
export function writeTo(folder: string): void {
  // @example build.ts build
  const built = build(refundPackage)
  if (built.ok) for (const [path, bytes] of built.files) writeFileSync(join(folder, path), bytes)
  else for (const { message, source } of built.problems) console.error(`${source?.file}:${source?.line}: ${message}`)
  // @end
}

/** What the kit throws. `build()` gives most mistakes back as a list, so a project seldom sees these two. */
export function thrown(notAPackage: never): void {
  // @example entry.ts DescriptionError
  try {
    build(notAPackage)
  } catch (error) {
    // "build() takes what agentPackage() gave. …"
    if (error instanceof DescriptionError) console.error(error.message)
  }
  // @end
  // @example expr.ts ExpressionError
  try {
    not(true as never)
  } catch (error) {
    // true of JavaScript is no condition of the case: "!", "&&" or a comparison sign gave it
    if (error instanceof ExpressionError) console.error(error.message)
  }
  // @end
}
