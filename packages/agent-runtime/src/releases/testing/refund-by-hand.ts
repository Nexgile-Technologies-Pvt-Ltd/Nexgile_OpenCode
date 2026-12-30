/**
 * The smallest work with a business system behind it, for a Runtime that has no model: somebody in finance enters a refund, a rule decides, above 500 euros another person approves it, and it is booked in
 * the made-up finance system Ledgerly. Everything but the workflow is that of packages/agent-runtime/examples/refund. For the tests of a Runtime that Nexgile runs (RDY-6).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REFUND = resolve(import.meta.dirname, '../../../examples/refund')
export const REFUND_BY_HAND = { name: 'refund-by-hand', title: 'Refund by hand' }

const HEAD = `format: nexgile.agents/v1
name: ${REFUND_BY_HAND.name}
version: "1.0.0"
title: ${REFUND_BY_HAND.title}
description: Somebody in finance enters a refund. A rule decides, a person approves large amounts, and the refund is booked.
owner: role:finance-head
`
const FLOW = `id: ${REFUND_BY_HAND.name}
title: ${REFUND_BY_HAND.title}
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers:
  - { id: by-hand, kind: manual }
input:
  type: object
  properties:
    invoiceId: { type: string, title: Invoice, minLength: 1, maxLength: 80 }
    customerId: { type: string, title: Customer, minLength: 1, maxLength: 80 }
    amount: { type: string, title: Amount, format: decimal, currency: EUR, minimum: "0.01" }
  required: [invoiceId, customerId, amount]
steps:
  - id: invoice
    title: Look at the invoice
    kind: read
    read: get-invoice
    with: { invoiceId: "\${input.invoiceId}" }
    retry: { attempts: 10, wait: 5s, errors: any_error }
  - id: decide
    title: Is the refund allowed?
    kind: rule
    rule: refund-allowed
    with:
      customerId: \${input.customerId}
      paidBy: \${steps.invoice.output.customerId}
      amount: \${input.amount}
      total: \${steps.invoice.output.total}
      refunded: \${steps.invoice.output.refunded}
      currency: \${steps.invoice.output.currency}
      status: \${steps.invoice.output.status}
  - id: allowed
    title: Allowed or not
    kind: choose
    branches:
      - id: yes-book
        title: The refund is allowed
        when: \${steps.decide.output.allowed}
        steps:
          - id: book
            title: Book the refund
            kind: action
            action: book-refund
            with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", reason: other }
            retry: { attempts: 6, wait: 2s, errors: before_effect }
            on_failure:
              steps: [{ id: not-booked, title: Not booked, kind: end, result: not-booked, message: "It was not booked, or nobody knows. Look into the finance system." }]
              then: stop
          - { id: booked, title: The refund is booked, kind: end, result: booked, message: It is booked. }
    otherwise:
      steps:
        - { id: refused, title: No refund, kind: end, result: refused, message: "\${steps.decide.output.reason}" }
deadline: 10d
`
const POLICY = `// The workflow looks at the invoice and books the refund. Nobody else does.
permit (principal == Workflow::"${REFUND_BY_HAND.name}", action == Action::"get-invoice", resource);
permit (principal == Workflow::"${REFUND_BY_HAND.name}", action == Action::"book-refund", resource);
`
const TEST = `id: small-refund
title: A small refund is booked without a person
workflow: ${REFUND_BY_HAND.name}
start:
  ledgerly:
    customers: [{ id: cus-1 }]
    invoices: [{ id: inv-1, customerId: cus-1, total: "120.00", description: Lamp }]
input: { invoiceId: inv-1, customerId: cus-1, amount: "120.00" }
expect:
  result: booked
  actions:
    - { action: book-refund, times: 1, with: { invoiceId: inv-1, amount: "120.00" } }
`

/** Its files by their paths, as the package `refund` has them but for what only its agent needs. */
export function refundByHand(): Map<string, string> {
  const shared = readdirSync(REFUND, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(REFUND, path)).isFile()).map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path === 'connections.yaml' || (path.startsWith('ontology/') && !path.includes('list-')))
  return new Map([
    ...shared.map((path) => [path, readFileSync(join(REFUND, path), 'utf8')] as const),
    ['agent-package.yaml', HEAD], [`workflows/${REFUND_BY_HAND.name}.yaml`, FLOW], [`policies/${REFUND_BY_HAND.name}.cedar`, POLICY], ['tests/small-refund.yaml', TEST],
  ])
}
