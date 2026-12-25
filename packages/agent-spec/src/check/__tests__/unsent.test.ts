/** INPUT_NOT_SENT for each kind of call: what counts as sent, and when nothing is said. */
import { describe, expect, test } from 'bun:test'
import { filesWith, swap, write, type Change } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { codes, found, good, short, text } from './helpers.ts'

const BOOK = 'ontology/actions/book-refund.yaml'
const FIND = 'ontology/reads/find-invoices.yaml'
const NOTE = 'ontology/actions/write-note.yaml'
const read = (id: string) => `ontology/reads/${id}.yaml`
const action = (id: string) => `ontology/actions/${id}.yaml`

const messages = (base: 'refund' | 'complaints' | 'credit', ...changes: [Change, ...Change[]]) => found(base, ...changes).map(({ code, severity, message, fix }) => ({ code, severity, message, fix }))
/** In the package that has every kind of call. One of its actions asks for an amount for its limit alone, and does not send it. */
const inEverything = (...changes: Change[]) => {
  const { findings } = checkPackage(filesWith(good('everything'), { code: 'a package', name: 'of a test' }, changes))
  return findings.filter(({ code, file }) => code === 'INPUT_NOT_SENT' && file !== 'ontology/actions/close-order.yaml')
}

describe('an action', () => {
  const body = (sent: string) => swap(BOOK, 'path: /refunds }', `path: /refunds, body: ${sent} }`)

  test('says what decides by the field that is not sent', () => {
    expect(messages('refund', body('{ invoiceId: "${input.invoiceId}" }'))).toEqual([
      {
        code: 'INPUT_NOT_SENT',
        severity: 'warning',
        message: 'The call never sends "amount". The limit and the approval look at it, and the system can do something else than what is allowed.',
        fix: `Write "\${input.amount}" into "body" of "call" in ${BOOK}, or take "amount" out of "input".`,
      },
    ])
    const never = swap(BOOK, 'approval: { when: "decimal(${input.amount}) > 500", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }', 'approval: { when: never, reason: "A small sum." }')
    expect(messages('refund', body('{ invoiceId: "${input.invoiceId}" }'), never)[0]!.message).toBe('The call never sends "amount". The limit looks at it, and the system can do something else than what is allowed.')
    // a policy decides too: one about this action, or about all of them
    const policy = 'policies/refund.cedar'
    const forbid = (action: string) => write(policy, `${text(good('refund').get(policy))}\nforbid (principal, ${action}, resource) when { context.input.amount.greaterThan(decimal("9.00")) };\n`)
    for (const [action, by] of [['action == Action::"book-refund"', 'The limit and a policy look'], ['action', 'The limit and a policy look'], ['action == Action::"get-refund"', 'The limit looks']] as const) {
      const said = messages('refund', body('{ invoiceId: "${input.invoiceId}" }'), never, forbid(action)).filter(({ code }) => code === 'INPUT_NOT_SENT')
      expect([action, said.map(({ message }) => message)]).toEqual([action, [`The call never sends "amount". ${by} at it, and the system can do something else than what is allowed.`]])
    }
    const both = messages('refund', body('{ invoiceId: "${input.invoiceId}" }'), forbid('action'))
    expect(both.find(({ code }) => code === 'INPUT_NOT_SENT')!.message).toStartWith('The call never sends "amount". The limit, the approval and a policy look at it')
  })

  test('a field that is there for the key or for the check afterwards is not forgotten', () => {
    const more = (used: Change) => [body('{ invoiceId: "${input.invoiceId}", amount: "${input.amount}" }'), swap(BOOK, '    invoiceId: { type: string,', '    before: { type: string }\n    invoiceId: { type: string,'), used] as const
    const nothing = swap(BOOK, 'title: Book a refund', 'title: Book one refund')
    expect(messages('refund', ...more(nothing)).map(({ message }) => message)).toEqual(['The call never sends "before", so the system never hears of it.'])
    const start = (uses: Change) => found('refund', ...more(uses)).filter(({ code }) => code === 'INPUT_NOT_SENT')
    expect(start(swap(BOOK, 'key: ["${run.caseId}", "${input.invoiceId}"]', 'key: ["${input.before}"]'))).toEqual([])
    expect(start(swap(BOOK, 'expect: "${output.status} == \'booked\'"', 'expect: "${output.status} == ${input.before}"'))).toEqual([])
    expect(start(swap(BOOK, 'read: get-refund, expect', 'read: get-refund, with: { invoiceId: "${input.before}" }, expect'))).toEqual([])
    // but the check comes after the money is gone: what is allowed is looked at first
    const compared = swap(BOOK, 'expect: "${output.status} == \'booked\'"', 'expect: "${output.status} == \'booked\' and decimal(${input.amount}) > 0"')
    expect(codes('refund', body('{ invoiceId: "${input.invoiceId}" }'), compared)).toEqual([`INPUT_NOT_SENT ${BOOK} input.properties.amount`])
    // it compares the note with what stands there afterwards, so the first run shows that another one was sent
    expect(codes('credit', swap(NOTE, '"${input.note}" }', '"A note" }'))).toEqual([])
  })

  test('each field is said once, and one that is sent as a part of something else is sent', () => {
    const reason = swap(BOOK, '    invoiceId: { type: string,', '    reason: { type: string }\n    invoiceId: { type: string,')
    expect(codes('refund', body('{ why: letter }'), reason)).toEqual([`INPUT_NOT_SENT ${BOOK} input.properties.reason`, `INPUT_NOT_SENT ${BOOK} input.properties.amount`])
    for (const sent of ['{ lines: [{ of: "${input.invoiceId}" }], text: "Pays ${input.amount} back" }', '"${input.invoiceId}: ${input.amount}"', '{ all: ["${input.amount}", "${input.invoiceId}", "${input.amount}"] }']) {
      expect([sent, codes('refund', body(sent)).filter((code) => code.startsWith('INPUT_NOT_SENT'))]).toEqual([sent, []])
    }
  })

  test('in the path, behind "?" and in the body', () => {
    expect(codes('refund', swap(BOOK, 'path: /refunds }', 'path: "/invoices/{invoiceId}/refunds", body: { amount: "${input.amount}" } }'))).toEqual([])
    expect(codes('refund', swap(BOOK, 'path: /refunds }', 'path: "/invoices/{invoiceId}/refunds", query: { amount: "${input.amount}" } }'))).toEqual([])
    expect(codes('refund', swap(BOOK, 'path: /refunds }', 'path: "/invoices/{invoiceId}/refunds" }'))).toEqual([])
    // "query" alone: what is not there is not sent
    expect(messages('refund', swap(BOOK, 'path: /refunds }', 'path: "/invoices/{invoiceId}/refunds", query: { by: letter } }')).map(({ fix }) => fix)).toEqual([
      `Write "\${input.amount}" into "query" of "call" in ${BOOK}, or take "amount" out of "input".`,
    ])
  })

  test('a mistake in the call is said alone', () => {
    const all = codes('refund', body('{ invoiceId: "${input.invoiceId}", amount: "${input.amuont}" }'))
    expect(all).toEqual([`unknown_field ${BOOK} call.body.amount`])
    expect(codes('refund', swap(BOOK, 'path: /refunds }', 'path: "/invoices/{invoceId}/refunds", body: { amount: "${input.amount}" } }'))).toEqual([`unknown_reference ${BOOK} call.path`])
  })

  test('what looks at the answer sends nothing', () => {
    const changes = swap(BOOK, 'path: /refunds }', 'path: /refunds, body: { invoiceId: "${input.invoiceId}" }, is_error: "${output.refundId} == \'\'" }')
    expect(codes('refund', changes)).toEqual([`INPUT_NOT_SENT ${BOOK} input.properties.amount`])
  })
})

test('a read gives the same for each value of a field that it does not send', () => {
  expect(messages('complaints', swap(FIND, '"/customers/{customerId}/invoices" }', '/invoices, query: { sort: number } }'))).toEqual([
    {
      code: 'INPUT_NOT_SENT',
      severity: 'warning',
      message: 'The call never sends "customerId", so the answer is the same for each value of it.',
      fix: `Write "\${input.customerId}" into "query" of "call" in ${FIND}, or take "customerId" out of "input".`,
    },
  ])
  // without "query", the field stands behind "?". And a part of the path is sent
  for (const call of ['/invoices }', '"/customers/{customerId}/invoices", query: { sort: number } }']) expect([call, codes('complaints', swap(FIND, '"/customers/{customerId}/invoices" }', call))]).toEqual([call, []])
  // a name that is only spelled wrong is said alone
  expect(codes('complaints', swap(FIND, '"/customers/{customerId}/invoices" }', '"/customers/{custmerId}/invoices", query: { sort: number } }'))).toEqual([`unknown_reference ${FIND} call.path`])
})

test('a table, a query, a search and a record', () => {
  for (const [file, how] of [
    [read('by-table'), 'Compare a column with "${input.day}" in "where" of "call"'],
    [read('by-query'), 'Write ":day" into "query" of "call"'],
    [read('by-search'), 'Write "${input.day}" into "search" of "call"'],
    [action('open-order'), 'Write "${input.day}" into "values" of "call"'],
  ] as const) {
    const from = 'input: { type: object, properties: {'
    const all = inEverything(swap(file, from, `${from} day: { type: string },`))
    expect(all.map((finding) => [short(finding), finding.fix])).toEqual([[`INPUT_NOT_SENT ${file} input.properties.day`, `${how} in ${file}, or take "day" out of "input".`]])
  }
  // nothing is compared with it any more
  expect(inEverything(swap(read('by-table'), '    - { column: ORDER_NO, is: equals, value: "${input.orderId}" }\n', '')).map(short)).toEqual([`INPUT_NOT_SENT ${read('by-table')} input.properties.orderId`])
})

test('a call that sends the whole input is never warned of', () => {
  expect(inEverything()).toEqual([])
  // a tool of an MCP server and a function of a worker get all of it
  for (const file of [action('by-tool'), action('by-function')]) expect([file, text(good('everything').get(file)).includes('properties: { amount:')]).toEqual([file, true])
})
