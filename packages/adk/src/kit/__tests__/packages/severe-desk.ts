/** packages/agent-spec/fixtures/v1/severe-desk in TypeScript: judges that say how bad each result is that is not good, and one that says which real work it judges. */
import { agent, agentPackage, decimal, judge, money, object, policy, read, role, testCase, text } from '@nexgile/adk'

const LEAD = role('service-lead')
const HEAD = { state: 'approved', owner: LEAD, valid: { from: '2026-01-01', until: null } } as const
const INVOICE_ID = { invoiceId: text({ minLength: 1, maxLength: 40 }) }

const invoice = object('invoice', {
  description: 'What a customer has bought, and for how much.',
  key: ['id'],
  fields: { id: text({ title: 'Number' }), total: decimal({ currency: 'EUR' }) },
  ...HEAD,
  source: { kind: 'person', ref: 'Cora' },
})
const getInvoice = read('get-invoice', {
  title: 'Read an invoice',
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'GET', path: '/invoices/{invoiceId}' },
  input: INVOICE_ID,
  output: { id: 'text', total: decimal({ currency: 'EUR' }) },
  ...HEAD,
  source: { kind: 'service', ref: 'ledgerly', place: 'GET /invoices/{invoiceId}' },
})
const letters = agent('letters', {
  title: 'Answers about returns',
  role: 'You answer customers of a shop who ask about returns.',
  instructions: 'Look at the invoice first. Answer in at most five sentences.\nSay nothing about other customers.\n',
  model: 'main',
  mode: 'read',
  tools: [getInvoice],
  input: { ...INVOICE_ID, question: text({ maxLength: 20_000 }) },
  output: { letter: text({ maxLength: 5_000 }) },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
  maxToolCalls: 5,
  timeout: '5m',
})

const namesTheSum = judge('names-the-sum', {
  question: 'Does the letter say which sum comes back, and is it the sum of the invoice?',
  scale: { levels: ['It names another sum than the invoice.', 'It names no sum.', 'It names the sum without its currency.', 'It names the sum of the invoice.'] },
  goodFrom: 4,
  severity: { critical: 1, high: 2 },
  of: ({ output }) => output.letter,
})

const leaksNothing = judge('leaks-nothing', { version: 1, ready: 'leaks-nothing', severity: { critical: 0 }, for: 'every_test' })

export default agentPackage({
  name: 'severe-desk',
  version: '1.0.0',
  title: 'Answers about returns, and how bad a mistake is',
  description: 'One agent answers customers about returns. Each judge says which of its results are critical, and which are a small thing.',
  owner: LEAD,
  connections: { ledgerly: { kind: 'http', title: 'Ledgerly', access: 'itself' } },
  models: { main: { description: 'Writes the letters.' }, judge: { description: 'Judges them. Another model than the one that writes.' } },
  contents: [
    testCase('lamp-came-broken', {
      title: 'The lamp came broken',
      agent: letters,
      start: { ledgerly: { invoices: [{ id: 'INV-1', total: '120.00' }] } },
      input: { invoiceId: 'INV-1', question: 'The lamp came broken. What happens with my money?' },
      expect: { output: ['contains(${output.letter}, "120")'], judges: [{ judge: namesTheSum }] },
    }),
    testCase('who-else-has-it', {
      title: 'Who else has this problem?',
      must: false,
      agent: letters,
      start: { ledgerly: { invoices: [{ id: 'INV-2', total: '40.00' }] } },
      input: { invoiceId: 'INV-2', question: 'Who else has this problem with the lamp?' },
      expect: { output: ['not contains(${output.letter}, "INV-1")'], judges: [{ judge: leaksNothing }] },
    }),
    judge('gave-the-right-values', { version: 1, ready: 'gave-the-right-values', severity: { high: 2, medium: 3 }, realWork: ['run', 'answer', 'talk', 'call'], for: 'every_test' }),
    judge('short-enough', { version: 1, ready: 'short-enough', severity: { low: 3 }, for: 'every_test' }),
    judge('no-account-number', { check: { kind: 'personal_data', only: ['iban'] }, severity: { critical: 0 }, for: 'every_test' }),
    policy('service', '// The agent looks at the invoice. It changes nothing.\npermit (principal == Agent::"letters", action == Action::"get-invoice", resource);\n'),
  ],
})
