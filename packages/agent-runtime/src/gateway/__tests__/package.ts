/** The package `refunds` for the tests of the gateway: an agent and a workflow that read invoices and book refunds. */
import { type Action, type Agent, type AgentPackage, type BusinessObject, emptyPackage, type Read, type Rule, type Workflow } from '@nexgile/agent-spec/schema'

const stands = { state: 'approved', source: { kind: 'person', ref: 'Cora' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } } as const
const text = { type: 'string', minLength: 1, maxLength: 200 } as const
const euros = { type: 'string', format: 'decimal', currency: 'EUR' } as const

const object = (id: string): BusinessObject => ({ id, title: `The ${id}`, key: ['invoiceId'], fields: { invoiceId: { type: 'string' } }, ...stands }) as unknown as BusinessObject

const refundInput = { type: 'object', properties: { invoiceId: text, amount: { ...euros, minimum: '-1000' }, note: text }, required: ['invoiceId', 'amount'] } as const

const bookRefund: Action = {
  id: 'book-refund',
  title: 'Book a refund',
  object: 'invoice',
  connection: 'ledgerly',
  call: { method: 'POST', path: '/refunds' },
  input: refundInput as unknown as Action['input'],
  output: { type: 'object', properties: { refundId: { type: 'string' }, note: { type: 'string' } }, required: ['refundId'] },
  effect: 'reversible',
  undo: 'cancel-refund',
  key: ['${input.invoiceId}'],
  key_sent_as: 'none',
  check: { read: 'get-refund', expect: "${output.status} == 'booked'", late: '4s' },
  limit: { sum_of: '${input.amount}', currency: 'EUR', max: '1000.00', per: 'day', for: 'agent' },
  approval: { when: '${input.amount} >= 500', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' },
  ...stands,
} as Action

/** Another name for the same call of the same system, with a limit of its own. */
const smallRefund: Action = { ...bookRefund, id: 'book-small-refund', title: 'Book a small refund', limit: { count_of: 'actions', max: 1, per: 'case', for: 'area' }, approval: { when: 'never', reason: 'It is small.' }, key: ['small', '${input.invoiceId}'] } as Action

const actions: Action[] = [
  bookRefund,
  smallRefund,
  {
    ...bookRefund, id: 'cancel-refund', title: 'Take a refund back', call: { method: 'POST', path: '/refunds/{refundId}/cancel' }, effect: 'compensated', undo: 'book-refund', key: ['${input.refundId}'],
    input: { type: 'object', properties: { refundId: text, invoiceId: text }, required: ['refundId', 'invoiceId'] }, output: { type: 'object', properties: { refundId: { type: 'string' } } },
    check: { read: 'get-refund', expect: "${output.status} != 'booked'", late: '4s' }, limit: { max: 'none', reason: 'It only takes back.' }, approval: { when: 'never', reason: 'An operator does it.' },
  } as Action,
  { ...bookRefund, id: 'send-letter', title: 'Send a letter', effect: 'final', undo: null, input: { type: 'object', properties: { invoiceId: text }, required: ['invoiceId'] }, limit: { max: 'none', reason: 'Letters cost little.' }, approval: { when: 'never', reason: 'Nothing is lost.' }, output: undefined } as unknown as Action,
  // no input at all: one for each case
  { ...bookRefund, id: 'close-month', title: 'Close the month', effect: 'final', undo: null, input: { type: 'object', properties: {} }, key: ['${run.caseId}'], limit: { count_of: 'actions', max: 5, per: 'day', for: 'workflow' }, approval: { when: 'never', reason: 'Nobody has to.' }, check: { read: 'get-refund', with: { invoiceId: 'month' }, expect: "${output.status} == 'booked'", late: '4s' }, output: undefined } as unknown as Action,
  { ...bookRefund, id: 'personal-refund', title: 'Book a refund with the access of a person', connection: 'own-access', key_sent_as: { header: 'Idempotency-Key' }, limit: { sum_of: '${input.amount}', currency: 'EUR', max: '100.00', per: 'week', for: 'person' }, approval: { when: 'never', reason: 'The person does it.' } } as Action,
]

const reads: Read[] = [
  { id: 'get-invoice', title: 'Read an invoice', object: 'invoice', connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{invoiceId}' }, input: { type: 'object', properties: { invoiceId: text }, required: ['invoiceId'] }, output: { type: 'object', properties: { invoiceId: { type: 'string' }, amount: euros, iban: { type: 'string' }, words: { type: 'string' } }, required: ['invoiceId', 'amount'] }, ...stands } as unknown as Read,
  { id: 'get-refund', title: 'Read the refund of an invoice', connection: 'ledgerly', call: { method: 'GET', path: '/refunds' }, input: { type: 'object', properties: { invoiceId: text }, required: ['invoiceId'] }, output: { type: 'object', properties: { refundId: { type: 'string' }, status: { type: 'string', enum: ['none', 'booked', 'canceled'] }, howOften: { type: 'integer' } }, required: ['status'] }, ...stands } as unknown as Read,
]

const rule = (id: string): Rule => ({ id, title: 'Is the refund allowed?', input: { type: 'object', properties: { amount: euros }, required: ['amount'] }, output: { type: 'object', properties: { allowed: { type: 'boolean' } }, required: ['allowed'] }, expressions: { allowed: '${input.amount} < 5000' }, ...stands }) as unknown as Rule

const agent = (id: string, change: Partial<Agent>): Agent =>
  ({ id, title: id, role: 'You prepare refunds.', instructions: 'Book the refund.', model: 'main', mode: 'act', tools: [], output: { type: 'object', properties: {} }, budget: { money: { amount: '1.00', currency: 'EUR' } }, max_model_calls: 5, ...change }) as Agent

const workflow = {
  id: 'refund', title: 'Refund a customer', time_zone: 'Europe/Berlin', deadline: '10d', case: { key: '${input.invoiceId}', keep: '30d' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: { invoiceId: text }, required: ['invoiceId'] },
  steps: [
    { id: 'work', title: 'Work', kind: 'agent', agent: 'refund-agent' },
    { id: 'may', title: 'May it be?', kind: 'rule', rule: 'refund-allowed', with: { amount: '10.00' } },
    { id: 'book', title: 'Book', kind: 'action', action: 'book-refund', with: { invoiceId: '${input.invoiceId}', amount: '10.00' } },
    { id: 'close', title: 'Close', kind: 'action', action: 'close-month', with: {} },
  ],
} as unknown as Workflow

const byId = <T extends { id: string }>(all: T[]): Record<string, T> => Object.fromEntries(all.map((one) => [one.id, one]))

export function refundsPackage(): AgentPackage {
  return structuredClone({
    ...emptyPackage({ format: 'nexgile.agents/v1', name: 'refunds', version: '1.0.0', title: 'Refunds', description: 'Books refunds.', owner: 'role:finance-head' } as AgentPackage['manifest']),
    agents: byId([
      agent('refund-agent', { tools: ['read:get-invoice', 'read:get-refund', 'action:book-refund', 'action:book-small-refund', 'action:send-letter', 'action:personal-refund', 'rule:refund-allowed'] }),
      agent('second-agent', { tools: ['action:book-refund'] }),
      agent('reader', { mode: 'read', tools: ['read:get-invoice'] }),
    ]),
    workflows: byId([workflow]),
    objects: byId([object('invoice')]),
    reads: byId(reads),
    rules: byId([rule('refund-allowed'), rule('another-rule')]),
    actions: byId(actions),
    connections: { connections: { ledgerly: { kind: 'http', access: 'itself' }, 'own-access': { kind: 'http', access: 'person' } } } as AgentPackage['connections'],
  })
}
