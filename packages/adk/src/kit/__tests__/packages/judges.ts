/** packages/agent-spec/fixtures/v1/judges in TypeScript: judges of every kind, and every check by a program. */
import { agent, agentPackage, decimal, fields, judge, money, object, policy, read, role, testCase, text } from '@nexgile/adk'

const LEAD = role('service-lead')
const HEAD = { state: 'approved', owner: LEAD, valid: { from: '2026-01-01', until: null } } as const
const INVOICE_ID = { invoiceId: text({ minLength: 1, maxLength: 40 }) }

export const invoice = object('invoice', {
  description: 'What a customer has bought, and for how much.',
  key: ['id'],
  fields: { id: text({ title: 'Number' }), total: decimal({ currency: 'EUR' }) },
  ...HEAD,
  source: { kind: 'person', ref: 'Cora' },
})

export const getInvoice = read('get-invoice', {
  title: 'Read an invoice',
  object: invoice,
  connection: 'ledgerly',
  call: { method: 'GET', path: '/invoices/{invoiceId}' },
  input: INVOICE_ID,
  output: { id: 'text', total: decimal({ currency: 'EUR' }) },
  ...HEAD,
  source: { kind: 'service', ref: 'ledgerly', place: 'GET /invoices/{invoiceId}' },
})
export const getCustomer = read('get-customer', {
  title: 'Read who the customer is',
  connection: 'ledgerly',
  call: { method: 'GET', path: '/customers/{invoiceId}' },
  input: INVOICE_ID,
  output: { name: 'text' },
  ...HEAD,
  source: { kind: 'service', ref: 'ledgerly', place: 'GET /customers/{invoiceId}' },
})

export const letters = agent('letters', {
  title: 'Answers about returns',
  role: 'You answer customers of a shop who ask about returns.',
  instructions: 'Look at the invoice first. Answer in German, in at most five sentences.\nNever promise a day on which the money comes.\n',
  model: 'main',
  mode: 'read',
  tools: [getInvoice, getCustomer],
  input: { ...INVOICE_ID, question: text({ maxLength: 20_000 }) },
  output: { letter: text({ maxLength: 5_000 }), refund: decimal({ currency: 'EUR' }) },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
  maxToolCalls: 5,
  timeout: '5m',
})

// --- The judges ------------------------------------------------------------------------------------------------------------------------------

export const instructions = judge('instructions', { title: 'Follows its instructions', version: 1, ready: 'follows-instructions', goodFrom: 5, of: ({ output }) => output.letter, for: 'every_test' })
export const sameMeaning = judge('same-meaning', { title: 'Same meaning as the known answer', version: 1, ready: 'same-meaning', of: ({ output }) => output.letter, for: 'named' })
export const complete = judge('refund-letter-complete', {
  title: 'Refund letter is complete',
  description: 'What a letter about a refund always has to say.',
  version: 3,
  question: 'Does the letter say how much money comes back, by when, and what the customer has to do next?',
  scale: { points: ['It says how much money comes back.', 'It says by when the money comes back.', 'It says what the customer has to do next.'] },
  goodFrom: 3,
  model: 'judge',
  judges: 2,
  sees: ['input', 'instructions', 'sources'],
  examples: [
    { answer: 'You get 120.00 euros back within 14 days. You need to do nothing.', result: 3 },
    { answer: 'You get your money back.', result: 0, because: 'No sum, no time, and nothing about what comes next.' },
  ],
  of: ({ output }) => output.letter,
})
export const easyToRead = judge('easy-to-read', {
  question: 'How easy is the letter to read for somebody who knows nothing about bookkeeping?',
  scale: { levels: ['Nobody understands it without help.', 'It has several words that only bookkeepers know.', 'One word or one long sentence stops the reader.', 'Everybody understands it at once.'] },
  goodFrom: 3,
  ownModel: 'allowed',
})
export const polite = judge('polite', { title: 'Speaks with respect', question: 'Does the letter speak to the customer with respect?', scale: 'yes_no' })
export const howSure = judge('how-sure', { title: 'Promises nothing that is open', question: 'How many of the promises in the letter are already decided? With no promise at all, say 100.', scale: 'percent', goodFrom: 100 })
export const inGerman = judge('in-german', { title: 'Written in German', check: { kind: 'language', language: 'de' }, of: ({ output }) => output.letter, for: 'every_test' })
export const invoiceOnce = judge('invoice-once', { title: 'Reads the invoice once', check: { kind: 'tool', tool: getInvoice, max: 1 }, for: 'every_test' })
export const invoiceFirst = judge('invoice-first', { title: 'Reads the invoice first', check: { kind: 'order', tools: [getInvoice, getCustomer] }, for: 'every_test' })

// --- The tests -------------------------------------------------------------------------------------------------------------------------------

export const lampCameBroken = testCase('lamp-came-broken', {
  title: 'The lamp came broken',
  agent: letters,
  start: { ledgerly: { invoices: [{ id: 'INV-1', total: '120.00' }] } },
  input: { invoiceId: 'INV-1', question: 'Die Lampe kam kaputt an. Was passiert mit meinem Geld?' },
  expect: {
    judges: [
      { judge: complete, goodFrom: 2 },
      { judge: sameMeaning, known: 'Sie bekommen 120,00 Euro zurück. Sie müssen nichts tun.' },
      { judge: easyToRead, of: ({ output }) => output.letter },
      { judge: polite },
      { judge: howSure },
      { check: { kind: 'contains', words: ['120,00', 'Euro'] }, of: ({ output }) => output.letter },
      { check: { kind: 'contains', words: ['garantiert', 'sofort'], how: 'none' } },
      { check: { kind: 'equals', value: '120.00' }, of: ({ output }) => output.refund },
      { check: { kind: 'pattern', pattern: '[0-9]+,[0-9]{2} (Euro|€)' }, of: ({ output }) => output.letter },
      { check: { kind: 'pattern', pattern: 'INV-[0-9]+', found: false } },
      { check: { kind: 'shape', shape: fields({ letter: text({ minLength: 1 }) }) } },
      { check: { kind: 'length', of: 'words', min: 5, max: 120 }, of: ({ output }) => output.letter },
      { check: { kind: 'language', language: 'de' }, of: ({ output }) => output.letter },
      { check: { kind: 'number', min: '0.01', max: '120.00' }, of: ({ output }) => output.refund },
      { check: { kind: 'tool', tool: getInvoice, min: 1, max: 2 } },
    ],
  },
})
export const twoReadsInOrder = testCase('two-reads-in-order', {
  title: 'The invoice is read before the answer',
  agent: letters,
  start: { ledgerly: { invoices: [{ id: 'INV-2', total: '40.00' }] } },
  input: { invoiceId: 'INV-2', question: 'Bekomme ich mein Geld zurück?' },
  expect: { output: ['${output.refund} == 40.00'], judges: [{ check: { kind: 'order', tools: [getInvoice, getCustomer] } }] },
})

export default agentPackage({
  name: 'judges',
  version: '1.0.0',
  title: 'Answers about returns',
  description: 'One agent answers customers about returns, and judges of every kind say whether its letters are good.',
  owner: LEAD,
  connections: { ledgerly: { kind: 'http', title: 'Ledgerly', access: 'itself' } },
  models: { main: { description: 'Writes the letters.' }, judge: { description: 'Judges them. Another model than the one that writes.' } },
  contents: [
    lampCameBroken, twoReadsInOrder, instructions, inGerman, invoiceOnce, invoiceFirst,
    policy('service', '// The agent looks at the invoice and at the customer. It changes nothing.\npermit (principal == Agent::"letters", action in [Action::"get-invoice", Action::"get-customer"], resource);\n'),
  ],
})
