/** One package for each code of a mistake in an expression, a reference or a decision table. */
import { swap, write, type Change, type Example } from './example.ts'

const REFUND = 'workflows/refund.yaml'
const READER = 'agents/letter-reader.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'

/** Another approval for the action "book-refund". */
const approval = (when: string): Change => swap(BOOK, 'when: "decimal(${input.amount}) > 500"', `when: ${JSON.stringify(when)}`)
const AT_APPROVAL = { file: BOOK, path: 'approval.when' }

const CUSTOMER = 'ontology/reads/get-customer.yaml'
const NET = 'net_amount: { type: string, format: decimal, currency: EUR, title: Net amount, description: What the customer pays without tax., column: net_amt, agents_may: [show, add_up] }'
const customer = (columns: string) => `id: get-customer
title: Read a customer
connection: crm
call:
  table: sales.customers
  columns: ${columns}
  where: [{ column: CUSTOMER_NO, is: equals, value: "\${input.customerId}" }]
  limit: 1
input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }
output: { type: object, properties: { customerId: { type: string }, isBlocked: { type: boolean } }, required: [customerId] }
state: approved
owner: role:finance-head
source: { kind: service, ref: crm }
valid: { from: 2027-01-01, until: null }
`

/** Each of these steps hands on the result of the one before twice. */
const ROUNDS = 16
const round = (number: number, before = number === 1 ? 'input' : `steps.round-${number - 1}.output`) => `  - output: { last: "\${${before}}", all: "\${${before}}" }
    id: round-${number}
    title: Once more
    kind: repeat
    max: 3
    until: "true"
    steps: [{ id: pause-${number}, title: Wait a minute, kind: wait, for: 1m }]
`

const one = (code: string, name: string, change: Change, at: Example['at']): Example => ({ code, name, base: 'refund', changes: [change], at })

export const EXPRESSION_EXAMPLES: readonly Example[] = [
  one('too_deep', 'fifty-one-brackets', approval(`${'('.repeat(60)}\${input.amount} > 500${')'.repeat(60)}`), AT_APPROVAL),
  one('unexpected', 'one-equals-sign', approval('${input.amount} = 500'), AT_APPROVAL),
  one('unfinished', 'a-bracket-is-open', approval('decimal(${input.amount} > 500'), AT_APPROVAL),
  one('bad_number', 'a-comma-in-a-number', approval('decimal(${input.amount}) > 1.2.3'), AT_APPROVAL),
  one('bad_text', 'a-text-over-the-limit', approval("${input.invoiceId} == '\\q'"), AT_APPROVAL),
  one('bad_date', 'no-such-day', approval('today() > 2027-02-30'), AT_APPROVAL),
  one('bad_reference', 'a-reference-without-its-field', approval('decimal(${amount}) > 500'), AT_APPROVAL),
  one('other_notation', 'two-braces-and-no-dollar', swap(REFUND, 'letter: ${input.letter}', 'letter: "{{input.letter}}"'), { file: REFUND, path: 'steps[0].with.letter' }),
  one('mixed_and_or', 'which-comes-first', approval("${input.amount} > 500 or ${input.amount} > 100 and ${input.invoiceId} == 'INV-1'"), AT_APPROVAL),
  one('chained_comparison', 'between-two-numbers', approval('100 < ${input.amount} < 500'), AT_APPROVAL),
  one('unknown_reference', 'a-step-that-is-not-there', swap(REFUND, 'status: ${steps.invoice.output.status}', 'status: ${steps.bill.output.status}'), { file: REFUND, path: 'steps[2].with.status' }),
  one('unknown_field', 'a-field-with-another-name-in-a-reference', swap(REFUND, 'status: ${steps.invoice.output.status}', 'status: ${steps.invoice.output.state}'), { file: REFUND, path: 'steps[2].with.status' }),
  one('unknown_function', 'a-function-of-another-program', approval('abs(${input.amount}) > 500'), AT_APPROVAL),
  one('wrong_type', 'a-text-is-no-condition', approval('${input.invoiceId}'), AT_APPROVAL),
  one('wrong_arguments', 'nothing-between-the-brackets', approval('decimal() > 500'), AT_APPROVAL),
  one('wrong_currency', 'the-limit-counts-another-currency', swap(BOOK, 'limit: { sum_of: "${input.amount}", currency: EUR,', 'limit: { sum_of: "${input.amount}", currency: USD,'), { file: BOOK, path: 'limit.sum_of' }),
  { code: 'wrong_tax', name: 'what-people-paid-and-the-price-without-the-tax', base: 'sales', changes: [swap('ontology/objects/order.yaml', NET, `${NET.replace('agents_may', 'tax: excluded, agents_may')}\n  paid: { type: string, format: decimal, currency: EUR, title: Paid, tax: included, agents_may: [show, add_up] }`), swap('ontology/numbers/turnover.yaml', 'formula: sum(net_amount)', 'formula: sum(paid) + sum(net_amount)')], repair: [swap('ontology/numbers/turnover.yaml', 'formula: sum(paid) + sum(net_amount)', 'formula: sum(net_amount)')], at: { file: 'ontology/numbers/turnover.yaml', path: 'formula' } },
  { code: 'wrong_unit', name: 'the-weight-and-the-number-of-pieces', base: 'sales', changes: [swap('ontology/objects/order.yaml', NET, `${NET}\n  weight: { type: string, format: decimal, unit: kg, title: Weight, agents_may: [show, add_up] }\n  parcels: { type: integer, unit: pcs, title: Parcels, agents_may: [show, add_up] }`), swap('ontology/numbers/turnover.yaml', 'formula: sum(net_amount)', 'formula: sum(weight) + sum(parcels)'), swap('ontology/numbers/turnover.yaml', 'unit: EUR\n', '')], repair: [swap('ontology/numbers/turnover.yaml', 'formula: sum(weight) + sum(parcels)', 'formula: sum(weight)')], at: { file: 'ontology/numbers/turnover.yaml', path: 'formula' } },
  { code: 'made_twice', name: 'cents-that-the-map-has-made-euros-of', base: 'sales', changes: [swap('ontology/objects/order.yaml', NET, NET.replace('column: net_amt', 'column: net_ct, kept_in: hundredths')), swap('ontology/numbers/turnover.yaml', 'formula: sum(net_amount)', 'formula: sum(net_amount) / 100')], repair: [swap('ontology/numbers/turnover.yaml', 'formula: sum(net_amount) / 100', 'formula: sum(net_amount)')], at: { file: 'ontology/numbers/turnover.yaml', path: 'formula' } },
  one('never_equal', 'a-value-that-is-not-possible', swap(BOOK, `expect: "\${output.status} == 'booked'"`, `expect: "\${output.status} == 'done'"`), { file: BOOK, path: 'check.expect' }),
  { code: 'not_allowed', name: 'a-price-has-no-sum', base: 'sales', changes: [swap('ontology/numbers/turnover.yaml', 'formula: sum(net_amount)', 'formula: sum(pieces) * 5'), swap('ontology/numbers/turnover.yaml', 'unit: EUR\n', ''), swap('ontology/objects/order.yaml', 'also: [quantity], agents_may: [show, add_up]', 'also: [quantity], agents_may: [show]')], repair: [swap('ontology/objects/order.yaml', 'also: [quantity], agents_may: [show]', 'also: [quantity], agents_may: [show, add_up]')], at: { file: 'ontology/numbers/turnover.yaml', path: 'formula' } },
  one('bad_pattern', 'a-pattern-with-an-open-bracket', approval("matches(${input.invoiceId}, 'INV-(')"), AT_APPROVAL),
  one('may_be_missing', 'the-invoice-may-be-missing', swap(REFUND, `    read: get-invoice
    with:
      invoiceId: \${input.invoiceId}
`, `    read: get-invoice
    with:
      invoiceId: \${input.invoiceId}
    on_failure: continue
`), { file: REFUND, path: 'steps[2].with.status' }),
  one('like_thousands', 'five-and-not-five-thousand', approval('decimal(${input.amount}) > 5.000'), AT_APPROVAL),
  one('odd_blank', 'a-blank-of-word', approval("decimal(${input.amount}) > 500 or ${input.invoiceId} == 'INV\u00a07'"), AT_APPROVAL),
  one('may_be_too_long', 'a-long-letter', swap(READER, 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, maxLength: 5000 }'), { file: REFUND, path: 'steps[0].with.letter' }),
  {
    code: 'never_filled', name: 'a-column-is-missing', base: 'refund', at: { file: CUSTOMER, path: 'call.columns' },
    changes: [
      swap('connections.yaml', 'connections:\n', 'connections:\n  crm: { kind: sql, title: The customers, access: itself }\n'),
      write(CUSTOMER, customer('{ customerId: CUSTOMER_NO }')),
    ],
    repair: [write(CUSTOMER, customer('{ customerId: CUSTOMER_NO, isBlocked: BLOCKED }'))],
  },
  {
    code: 'too_many_values', name: 'the-result-before-twice', base: 'refund', at: { file: REFUND, path: `steps[${ROUNDS - 1}].output` },
    changes: [
      swap(REFUND, 'steps:\n  - id: read-letter\n', `steps:\n${round(ROUNDS)}  - id: read-letter\n`),
      swap(REFUND, `steps:\n${round(ROUNDS)}`, `steps:\n${Array.from({ length: ROUNDS }, (_, index) => round(index + 1)).join('')}`),
    ],
  },
  one('missing', 'a-value-that-is-needed', swap(REFUND, `      amount: \${steps.read-letter.output.amount}
      status: \${steps.invoice.output.status}
`, `      status: \${steps.invoice.output.status}
`), { file: REFUND, path: 'steps[2].with' }),
  one('wrong_value', 'an-amount-below-the-smallest', swap(REFUND, `              invoiceId: \${input.invoiceId}
              amount: \${steps.read-letter.output.amount}
`, `              invoiceId: \${input.invoiceId}
              amount: "0.00"
`), { file: REFUND, path: 'steps[3].branches[0].steps[0].with.amount' }),
  one('division_by_zero', 'nothing-to-divide-by', approval('decimal(${input.amount}) / 0 > 500'), AT_APPROVAL),
]
