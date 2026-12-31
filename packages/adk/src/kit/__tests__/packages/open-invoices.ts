/** packages/agent-spec/fixtures/v1/open-invoices in TypeScript: an agent that reads a long list, and answers with one. */
import { agent, agentPackage, date, decimal, integer, isMissing, list, money, not, policy, read, role, rule, testCase, text, workflow } from '@nexgile/adk'

const HEAD = role('finance-head')
const LIVE = { state: 'approved', owner: HEAD, valid: { from: '2026-01-01', until: null } } as const
const DAY = { day: date() }

const listInvoices = read('list-invoices', {
  title: 'Read the open invoices',
  connection: 'ledgerly',
  call: { method: 'GET', path: '/invoices', query: { status: 'open' } },
  input: {},
  output: list({ invoiceId: 'text', supplier: 'text', due: date(), total: decimal({ currency: 'EUR' }) }, { maxItems: 500 }),
  ...LIVE,
  source: { kind: 'service', ref: 'ledgerly', place: 'GET /invoices' },
})
const earlyDays = rule('early-days', {
  title: 'How early an invoice is paid',
  description: 'Some suppliers give a discount for an early payment.',
  input: { supplier: 'text' },
  output: { days: integer() },
  table: {
    fits: 'one',
    rows: [
      { id: 'lamps', when: { supplier: 'Lamps and more' }, then: { days: 10 } },
      { id: 'paper', when: { supplier: 'Paper, pens and ink' }, then: { days: 5 } },
    ],
    otherwise: { days: 0 },
  },
  ...LIVE,
  source: { kind: 'document', ref: 'suppliers.pdf', place: 'page 3' },
})

const paymentPlanner = agent('payment-planner', {
  title: 'Says which invoices are paid today',
  role: 'You work in the finance team of a shop. You prepare the payments of a day, and you never pay anything.',
  instructions: `Find out which open invoices are paid today.

1. Read all open invoices with read:list-invoices.
2. Take those that are due today or were due before.
3. Take those too that are due within the days of the rule for their supplier, because an early payment has a discount.

Say of each one that you take why, in a few words.
`,
  model: 'main',
  mode: 'read',
  tools: [listInvoices],
  knows: [earlyDays],
  // the names of the fields stand once in a long list, and in the answer
  lists: { as: 'itself', input: 'json', tools: 'itself', knowledge: 'json', answer: 'table' },
  input: DAY,
  output: { payments: list({ invoiceId: 'text', total: decimal({ currency: 'EUR' }), why: text({ maxLength: 100 }) }, { maxItems: 200 }) },
  budget: { money: money('0.50', 'EUR') },
  maxModelCalls: 6,
})

export const paymentsOfToday = workflow(
  'payments-of-today',
  {
    title: 'The payments of today',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.day, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: DAY,
    deadline: '1d',
  },
  (w) => {
    const plan = w.agent('plan', paymentPlanner, { day: w.input.day }, { title: 'Which invoices are paid today' })
    // another program reads the same list in the short form
    const bank = w.data('list', () => ({ table: plan.output.payments.asShortTable() }), { title: 'The list for the bank program' })
    return { payments: plan.output.payments, table: bank.output.table }
  },
)

const SUPPLIERS = ['Lamps and more', 'Paper, pens and ink', 'North Freight']
const DUE = ['01', '04', '07', '10', '13', '16', '19', '22', '25', '01', '04', '07']
const twoWeeksInMarch = testCase('two-weeks-in-march', {
  title: 'What is due and what has a discount is paid',
  workflow: paymentsOfToday,
  start: {
    ledgerly: { invoices: DUE.map((day, at) => ({ invoiceId: `2026-${4401 + at}`, supplier: SUPPLIERS[at % 3]!, due: `2027-03-${day}`, total: ((at + 1) * 12.5).toFixed(2), status: 'open' })) },
  },
  input: { day: '2027-03-04' },
  expect: {
    output: [
      // four are due, and 2026-4404 has a discount until ten days before it is due
      ({ output }) => output.payments.pick('invoiceId').joined(' ').is('2026-4401 2026-4402 2026-4404 2026-4410 2026-4411'),
      ({ output }) => not(isMissing(output.table)).and(output.table.startsWith('[5]{invoiceId,total,why}:')),
    ],
  },
})

export default agentPackage({
  name: 'open-invoices',
  version: '1.0.0',
  title: 'Decide which invoices are paid today',
  description: 'An agent looks at all open invoices, and says which of them are paid today, and why.',
  owner: HEAD,
  connections: { ledgerly: { kind: 'http', title: 'Ledgerly, the finance system', access: 'itself' } },
  models: { main: { description: 'Reads long lists of invoices.' } },
  contents: [
    paymentsOfToday, twoWeeksInMarch,
    policy('invoices', `// The agent may look at the open invoices, and nobody may change one here.
permit (
  principal == Agent::"payment-planner",
  action == Action::"list-invoices",
  resource
);
`),
  ],
})
