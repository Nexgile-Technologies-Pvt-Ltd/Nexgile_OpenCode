/** packages/agent-spec/fixtures/v1/offer in TypeScript: a customer and an auditor answer, and neither of them has an account. */
import { action, agentPackage, date, deadline, decimal, email, file, integer, object, oneOf, optional, policy, read, role, testCase, text, workflow, type Role } from '@nexgile/adk'

const [SALES, FINANCE] = [role('sales-lead'), role('finance-lead')]
const LIVE = { state: 'approved', valid: { from: '2026-01-01', until: null } } as const
const from = (place: string, owner: Role = SALES) => ({ ...LIVE, owner, source: { kind: 'service', ref: 'sales', place } }) as const
const PDF = ['application/pdf'] as const

const offer = object('offer', {
  title: 'Offer',
  description: 'What we want to deliver to a customer, when, and for how much.',
  key: ['number'],
  fields: {
    number: text({ title: 'Number of the offer' }),
    contact: email({ title: 'Address of the contact' }),
    contact_name: text({ title: 'Name of the contact' }),
    language: text({ oneOf: ['en', 'de'], title: 'Language of the contact' }),
    first_count: integer({ title: 'Pumps in the first part' }),
    first_day: date({ title: 'Day of the first part' }),
    second_count: integer({ title: 'Pumps in the second part' }),
    second_day: date({ title: 'Day of the second part' }),
    total: decimal({ currency: 'EUR' }),
    state: oneOf('sent', 'accepted', 'declined'),
  },
  personal: ['contact', 'contact_name'],
  ...from('GET /offers/{number}'),
})
const report = object('report', {
  title: 'Report of a month',
  description: 'What was approved in one month, as a file and with its numbers.',
  key: ['month'],
  fields: { month: text({ title: 'Month' }), approvals: integer({ title: 'Approvals in this month' }), total: decimal({ currency: 'EUR' }), state: oneOf('draft', 'published') },
  ...from('GET /reports/{month}', FINANCE),
})

const NUMBER = text({ minLength: 1, maxLength: 40 })
const MONTH = text({ minLength: 7, maxLength: 7 })
const getOffer = read('get-offer', {
  title: 'Read an offer',
  object: offer,
  connection: 'sales',
  call: { method: 'GET', path: '/offers/{number}' },
  input: { number: NUMBER },
  output: {
    number: 'text', contact: email(), contact_name: optional('text'), language: optional(oneOf('en', 'de')), first_count: 'integer', first_day: 'date', second_count: 'integer', second_day: 'date',
    total: decimal({ currency: 'EUR' }), state: oneOf('sent', 'accepted', 'declined'),
  },
  ...from('GET /offers/{number}'),
})
const getReport = read('get-report', {
  title: 'Read the report of a month',
  object: report,
  connection: 'sales',
  call: { method: 'GET', path: '/reports/{month}' },
  input: { month: MONTH },
  output: { month: 'text', approvals: 'integer', total: decimal({ currency: 'EUR' }), state: oneOf('draft', 'published') },
  ...from('GET /reports/{month}', FINANCE),
})

const acceptOffer = action('accept-offer', {
  title: 'Plan the delivery of an offer',
  object: offer,
  connection: 'sales',
  call: { method: 'POST', path: '/offers/{number}/acceptance' },
  input: { number: NUMBER, note: optional(text({ maxLength: 1000 })) },
  effect: 'final',
  undo: null,
  key: ({ input }) => [input.number],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getOffer, with: ({ input }) => ({ number: input.number }), expect: ({ output }) => output.state.is('accepted') },
  limit: { countOf: 'actions', max: 50, per: 'day', for: 'area' },
  approval: { when: 'never', reason: 'The customer has said yes in the step before.' },
  ...LIVE,
  owner: SALES,
  source: { kind: 'person', ref: 'role:sales-lead', quote: 'We plan a delivery as soon as the customer has said yes.' },
})
const publishReport = action('publish-report', {
  title: 'Publish the report of a month',
  object: report,
  connection: 'sales',
  call: { method: 'POST', path: '/reports/{month}/publication' },
  input: { month: MONTH, approvals: 'integer', total: decimal({ currency: 'EUR' }), report: file({ types: PDF }) },
  effect: 'final',
  undo: null,
  key: ({ input }) => [input.month],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getReport, with: ({ input }) => ({ month: input.month }), expect: ({ output }) => output.state.is('published') },
  limit: { countOf: 'actions', max: 2, per: 'day', for: 'area' },
  approval: {
    when: 'always',
    by: FINANCE,
    people: 2,
    deadline: '5d',
    standIn: role('finance-head'),
    mail: ({ input }) => ({
      texts: {
        en: {
          subject: `The report of ${input.month} waits for you until ${deadline.day}`,
          text: `the report of ${input.month} is ready, with ${input.approvals} approvals.\nPlease read it, and say whether it may be published.`,
          page: `This is the report of ${input.month}, with ${input.approvals} approvals and ${input.total}. With your yes and that of our finance lead it is published.`,
        },
        de: {
          subject: `Der Bericht für ${input.month} wartet bis ${deadline.day} auf Sie`,
          text: `der Bericht für ${input.month} ist fertig: ${input.approvals} Freigaben, zusammen ${input.total}.\nBitte lesen Sie ihn und sagen Sie, ob er veröffentlicht werden darf.`,
          page: `Das ist der Bericht für ${input.month}, mit ${input.approvals} Freigaben und ${input.total}. Mit Ihrem Ja und dem unserer Finanzleitung wird er veröffentlicht.`,
        },
      },
      allow: ['amount'],
    }),
    outside: ({ input }) => ({ people: [{ email: 'audit@auditor.test', name: 'Audit Office', language: 'de' }], files: [input.report] }),
  },
  ...LIVE,
  owner: FINANCE,
  source: { kind: 'person', ref: 'role:finance-lead', quote: 'The auditor and one of us look at every report.' },
})

const askTheCustomer = workflow('offer', {
  title: 'Ask the customer about a delivery in parts',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.number, keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { number: text({ title: 'Number of the offer', minLength: 1, maxLength: 40 }) },
  deadline: '10d',
}, (w) => {
  const found = w.read('offer', getOffer, { number: w.input.number }, { title: 'Look at the offer' }).output
  const parts = {
    en: `${found.first_count} pumps on ${found.first_day}, ${found.second_count} pumps on ${found.second_day}`,
    de: `${found.first_count} Pumpen am ${found.first_day}, ${found.second_count} Pumpen am ${found.second_day}`,
  }
  const customer = w.ask('ask-customer', {
    title: 'Is a delivery in two parts all right?',
    to: SALES,
    question: `Is it all right for the customer when offer ${found.number} comes in two parts?`,
    form: [
      { id: 'answer', label: 'Your answer', kind: 'choice', options: [{ value: 'yes', label: 'Yes, that is all right' }, { value: 'no', label: 'No' }], required: true },
      { id: 'note', label: 'What do you want to tell us?', kind: 'text', maxLength: 1000 },
    ],
    deadline: '48h',
    mail: {
      texts: {
        en: {
          subject: `Please look at our offer ${found.number} until ${deadline.day}`,
          text: `we want to deliver order ${found.number} in two parts: ${parts.en}.\nIs that all right for you?`,
          page: `We want to deliver order ${found.number} in two parts:\n${parts.en}.\nThe price stays ${found.total}. Is that all right for you?`,
        },
        de: {
          subject: `Bitte sehen Sie sich unser Angebot ${found.number} bis ${deadline.day} an`,
          text: `wir möchten den Auftrag ${found.number} in zwei Teilen liefern: ${parts.de}.\nIst das für Sie in Ordnung?`,
          page: `Wir möchten den Auftrag ${found.number} in zwei Teilen liefern:\n${parts.de}.\nDer Preis bleibt ${found.total}. Ist das für Sie in Ordnung?`,
          fields: { answer: { label: 'Ihre Antwort', options: { yes: 'Ja, das ist in Ordnung', no: 'Nein' } }, note: { label: 'Was möchten Sie uns sagen?', help: 'Zum Beispiel ein anderer Tag.' } },
        },
      },
    },
    outside: { people: [{ email: found.contact, name: found.contact_name, language: found.language }] },
  })
  w.choose('what-now', {
    title: 'What the customer said',
    branches: {
      accepted: {
        title: 'The customer agrees',
        when: customer.output.answer.is('yes'),
        steps: (b) => {
          b.action('plan', acceptOffer, { number: found.number, note: customer.output.note }, { title: 'Plan the delivery', onFailure: 'stop' })
          b.end('planned', { title: 'The delivery is planned' })
        },
      },
    },
    otherwise: (b) => b.end('declined', { title: 'The customer does not agree' }),
  })
})

const monthReport = workflow('month-report', {
  title: 'Publish the report of a month',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.month, keep: '1825d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { month: text({ title: 'Month', minLength: 7, maxLength: 7 }), report: file({ title: 'The report', types: PDF }) },
  deadline: '30d',
}, (w) => {
  const { month } = w.input
  const numbers = w.read('report', getReport, { month }, { title: 'Look at the numbers' }).output
  w.ask('ready', {
    title: 'Is the report ready for the auditor?',
    to: FINANCE,
    question: `The report of ${month} names ${numbers.approvals} approvals. Is it ready for the auditor?`,
    form: [{ id: 'sure', label: 'Is it ready?', kind: 'choice', options: [{ value: 'ready', label: 'I have compared it with the approvals' }], required: true }],
    deadline: '5d',
    mail: {
      texts: { en: { subject: `Please compare the report of ${month} until ${deadline.day}`, text: `The report names ${numbers.approvals} approvals with ${numbers.total}. Is it ready for the auditor?` } },
      allow: ['amount'],
    },
  })
  w.action('publish', publishReport, { month, approvals: numbers.approvals, total: numbers.total, report: w.input.report }, { title: 'Publish the report', onFailure: 'stop' })
})

const rights = policy(
  'offer',
  `// The workflow "offer" looks at an offer, and plans it when the customer has said yes.
permit (
  principal == Workflow::"offer",
  action in [Action::"get-offer", Action::"accept-offer"],
  resource
);

// The workflow "month-report" reads the numbers of a month and publishes its report.
permit (
  principal == Workflow::"month-report",
  action in [Action::"get-report", Action::"publish-report"],
  resource
);
`,
)

const start = { sales: { offers: [{ number: '4711', contact: 'j.weber@partner.test', contact_name: 'Jonas Weber', language: 'de', first_count: 10, first_day: '2027-01-05', second_count: 2, second_day: '2027-01-19', total: '8400.00', state: 'sent' }] } }
const input = { number: '4711' }
const NOTE = 'The second part may come later.'
const saysYes = testCase('customer-says-yes', {
  title: 'The customer says yes, and the delivery is planned once',
  workflow: askTheCustomer,
  start,
  input,
  answers: [{ step: 'ask-customer', by: 'outside', value: { answer: 'yes', note: NOTE } }],
  expect: {
    result: 'planned',
    systems: [{ read: getOffer, with: { number: '4711' }, expect: ({ output }) => output.state.is('accepted') }],
    actions: [{ action: acceptOffer, times: 1, with: { number: '4711', note: NOTE } }],
  },
})
const saysNo = testCase('customer-says-no', {
  title: 'After a no nothing is planned',
  workflow: askTheCustomer,
  start,
  input,
  answers: [{ step: 'ask-customer', by: 'outside', value: { answer: 'no' } }],
  expect: { result: 'declined', actions: [{ action: acceptOffer, times: 0 }] },
})
const byPhone = testCase('sales-answers-for-the-customer', {
  title: 'After a call with the customer, the sales lead answers in their place',
  workflow: askTheCustomer,
  start,
  input,
  answers: [{ step: 'ask-customer', by: SALES, value: { answer: 'yes', note: 'Said on the phone.' } }],
  expect: { result: 'planned', actions: [{ action: acceptOffer, times: 1 }] },
})
const auditor = testCase('auditor-says-no', {
  title: 'A no of the auditor is enough',
  workflow: monthReport,
  start: { sales: { reports: [{ month: '2026-12', approvals: 41, total: '18200.00', state: 'draft' }] } },
  input: { month: '2026-12', report: { name: 'report.pdf', text: 'The approvals of December.' } },
  answers: [{ step: 'ready', by: FINANCE, value: { sure: 'ready' } }, { step: 'publish', by: 'outside', answer: 'no', reason: 'Two approvals have no reason.' }],
  expect: { state: 'failed', actions: [{ action: publishReport, times: 0 }] },
})

export default agentPackage({
  name: 'offer',
  version: '1.0.0',
  title: 'Offer for a large order',
  description: 'A large order is delivered in parts. The customer says by email whether that is all right. At the end of the month an auditor looks at the report.',
  owner: SALES,
  connections: { sales: { kind: 'http', title: 'The sales system', access: 'itself' } },
  contents: [askTheCustomer, monthReport, rights, saysYes, saysNo, byPhone, auditor],
})
