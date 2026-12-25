/**
 * Nothing is wrong here. The wrong programs next to this file are these statements with one mistake each, so what tsc says about
 * them comes from the mistake, and not from the way this folder is compiled.
 */
import { action, agent, link, money, object, role, rule, testCase, workflow } from '@nexgile/adk'
import { bookRefund, getInvoice, getRefund, invoice, refund, refundAllowed } from '../../../../examples/refund/src/index.ts'

const ENTRY = { state: 'approved', owner: role('finance-head'), valid: { from: '2027-01-01', until: null } } as const

export const rightWorkflow = workflow('right', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId })
  if (w.input !== undefined) w.end('large', { when: found.output.amount.above('500') })
  w.end('refunded', { when: found.output.status.is('refunded'), message: `The amount is ${found.output.amount}.` })
  w.rule('decide', refundAllowed, { amount: found.output.amount, status: found.output.status })
  w.action('book', bookRefund, { invoiceId: w.input.invoiceId, amount: found.output.amount })
  w.wait('rest', { for: '2d' })
  w.end('over', { state: 'failed' })
})

export const rightSchedule = workflow(
  'right-schedule',
  { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'at-night', kind: 'schedule', cron: '0 3 * * *', input: { invoiceId: 'all' } }], input: { invoiceId: 'text' }, deadline: '1d' },
  (w) => {
    w.end('done')
  },
)

export const rightObject = object('right', { key: ['invoiceId'], fields: { invoiceId: 'text', amount: 'decimal' }, ...ENTRY, source: { kind: 'service', ref: 'ledgerly' } })

export const rightLink = link('right', { from: { object: invoice, fields: ['customerId'] }, to: { object: invoice, fields: ['customerId'] }, many: 'both', when: { field: 'status', equals: 'paid' }, ...ENTRY, source: { kind: 'service', ref: 'ledgerly' } })

export const rightRule = rule('right', {
  input: { amount: 'decimal', paid: 'boolean' },
  output: { allowed: 'boolean' },
  table: { fits: 'first', rows: [{ id: 'paid', when: { paid: true, amount: { more: '1.00', atMost: '2.00' } }, then: { allowed: true } }], otherwise: { allowed: false } },
  ...ENTRY,
  source: { kind: 'person', ref: 'The head of finance' },
})

const ACTION = {
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'POST', path: '/refunds' },
  input: { invoiceId: 'text' },
  keySentAs: 'none',
  limit: { max: 'none', reason: 'It is a test.' },
  approval: { when: 'never', reason: 'It is a test.' },
  ...ENTRY,
  source: { kind: 'service', ref: 'ledgerly' },
} as const

export const rightAction = action('right', { ...ACTION, effect: 'final', key: ({ input }) => [input.invoiceId], check: { read: getRefund, expect: ({ output }) => output.status.is('booked') } })
export const rightUndo = action('right-undo', { ...ACTION, effect: 'reversible', undo: rightAction, key: ({ input }) => [input.invoiceId], check: { read: getRefund, expect: ({ output }) => output.status.is('none') } })

export const rightAgent = agent('right', {
  role: 'You read invoices.',
  instructions: 'Read the invoice.',
  model: 'main',
  mode: 'read',
  tools: [getInvoice],
  input: { invoiceId: 'text' },
  output: { amount: 'decimal' },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
  timeout: '5m',
})

export const rightTest = testCase('right', { workflow: refund, input: { invoiceId: 'INV-1', letter: 'I want my money back.' }, expect: { result: 'booked', actions: [{ action: bookRefund, times: 1 }] } })
