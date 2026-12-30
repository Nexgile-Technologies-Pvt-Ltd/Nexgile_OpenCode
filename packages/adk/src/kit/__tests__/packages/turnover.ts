/** packages/agent-spec/fixtures/v1/turnover in TypeScript: an agent that puts a chart beside the chat. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agent, agentPackage, decimal, list, money, object, policy, read, role, testCase, text } from '@nexgile/adk'

const FOLDER = join(import.meta.dir, '../../../../../agent-spec/fixtures/v1/turnover')
const HEAD = role('finance-head')
const LIVE = { state: 'approved', source: { kind: 'service', ref: 'ledgerly', place: 'GET /turnover' }, owner: HEAD, valid: { from: '2026-01-01', until: null } } as const

const sold = object('turnover', {
  title: 'Turnover',
  description: 'What was sold of one product in one month, before taxes.',
  key: ['month', 'product'],
  fields: { month: text({ title: 'Month' }), product: text({ title: 'Product' }), amount: decimal({ currency: 'EUR' }) },
  ...LIVE,
})

export const listTurnover = read('list-turnover', {
  title: 'List the turnover',
  object: sold,
  connection: 'ledgerly',
  call: ({ input }) => ({ method: 'GET', path: '/turnover', query: { from: input.first, to: input.last } }),
  input: { first: text({ title: 'The first month', minLength: 7, maxLength: 7 }), last: text({ title: 'The last month', minLength: 7, maxLength: 7 }) },
  output: list({ month: 'text', product: 'text', amount: decimal({ currency: 'EUR' }) }, { maxItems: 5000 }),
  ...LIVE,
})

export const turnover = agent('turnover', {
  title: 'Turnover',
  description: 'Shows what the shop has sold, by month and by product.',
  role: 'You work in the finance team of a shop. You are friendly and exact.',
  instructions: `Answer questions about the turnover. Look it up with read:list-turnover before you answer, for the whole time that is
asked for.

When numbers for several months or products are asked for, show them beside the chat: a chart for how something
develops, a table for looking things up, a document for a report. Say in one or two sentences what is to be seen.
`,
  model: 'main',
  mode: 'read',
  tools: [listTurnover],
  knows: [sold],
  output: { answer: text({ maxLength: 5000 }) },
  chat: {
    openTo: [role('employee')], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 100, budget: { money: money('2.00', 'EUR') },
    examples: ['Make me a chart of the turnover by month.'], sheets: ['page', 'chart', 'table', 'document', 'diagram', 'picture', 'code'],
  },
  budget: { money: money('0.40', 'EUR') },
  maxModelCalls: 12,
})

const byMonth = testCase('a-chart-by-month', {
  title: 'A chart by month, and one more month',
  agent: turnover,
  person: { account: 'mia', roles: [role('employee')] },
  start: {
    ledgerly: {
      turnover: [
        { month: '2026-01', product: 'Lamps', amount: '42100.00' },
        { month: '2026-02', product: 'Lamps', amount: '48300.00' },
        { month: '2026-01', product: 'Bulbs', amount: '31050.00' },
        { month: '2026-02', product: 'Bulbs', amount: '33200.00' },
      ],
    },
  },
  talk: ['Make me a chart of the turnover from January to February 2026, by product.', 'Make the bars of the lamps blue.'],
  expect: { state: 'done', judge: ['Does the agent say that a chart stands beside the chat?'] },
})

export default agentPackage({
  name: 'turnover',
  version: '1.0.0',
  title: 'Turnover beside the chat',
  description: 'Shows the turnover of a shop as a chart, a table or a report beside the chat. The numbers come out of the finance system, and no model writes one down.',
  owner: HEAD,
  connections: { ledgerly: { kind: 'http', title: 'Ledgerly, the finance system', access: 'itself' } },
  models: { main: { description: 'Talks with people, and says what is to be shown.' } },
  contents: [turnover, byMonth, policy('turnover', readFileSync(join(FOLDER, 'policies/turnover.cedar'), 'utf8'))],
})
