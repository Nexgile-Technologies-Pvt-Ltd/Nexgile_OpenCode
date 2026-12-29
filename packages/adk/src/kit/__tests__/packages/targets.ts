/** packages/agent-spec/fixtures/v1/targets in TypeScript: tables that came as files, an agent that answers out of them, and a test with rows of its own. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agent, agentPackage, askTables, boolean, date, decimal, example, integer, link, number, object, policy, role, tableFile, testCase, text } from '@nexgile/adk'

const FOLDER = join(import.meta.dir, '../../../../../agent-spec/fixtures/v1/targets')
const textOf = (path: string): string => readFileSync(join(FOLDER, path), 'utf8')
const [GERMANY, FINANCE_LEAD, HEAD] = [role('sales-de'), role('finance-lead'), role('sales-head')] as const
const LIVE = { state: 'approved', owner: HEAD, valid: { from: '2026-01-01', until: null } } as const
const [group, join_, addUp, never] = [['show', 'group'], ['show', 'join'], ['show', 'add_up'], 'never'] as const

const target = object('target', {
  title: 'Sales targets',
  description: 'What the management has agreed with each country for a quarter, in turnover without tax.',
  table: tableFile('targets-2026', textOf('tables/targets-2026.csv')),
  key: ['country', 'quarter'],
  fields: {
    country: text({ title: 'Country' }),
    quarter: text({ title: 'Quarter', description: 'Such as 2026-Q1.' }),
    amount: decimal({ currency: 'EUR', nullable: true, title: 'Target amount' }),
    new_customers: integer({ nullable: true, title: 'New customers', description: 'How many new customers were agreed.' }),
    agreed_on: date({ title: 'Agreed on' }),
    is_final: boolean({ title: 'Is final', description: 'The management has signed it.' }),
  },
  columns: { country: 'Country', quarter: 'Quarter', amount: 'Target (EUR)', new_customers: 'New customers', agreed_on: 'Agreed on', is_final: 'Final' },
  questions: {
    connection: 'our-files',
    also: ['goals'],
    columns: {
      country: { agentsMay: ['show', 'group', 'join'], examples: ['DE', 'AT', 'CH'], valueWords: [{ word: 'Germany', values: ['DE'] }, { word: 'Austria', values: ['AT'] }, { word: 'Switzerland', values: ['CH'] }] },
      quarter: { agentsMay: group },
      amount: { agentsMay: addUp },
      new_customers: { agentsMay: addUp },
      agreed_on: { agentsMay: group },
      is_final: { agentsMay: group },
    },
    rows: [{ who: GERMANY, where: ({ row }) => row.country.is('DE') }, { who: FINANCE_LEAD, all: true }],
  },
  source: { kind: 'document', ref: 'Targets 2026.xlsx', place: 'sheet "Targets"' },
  ...LIVE,
})
// a table can be named by its id too: then the file stands in "contents"
const office = object('office', {
  title: 'Offices',
  description: 'The offices that look after a country.',
  table: 'offices',
  key: ['country'],
  fields: {
    country: text({ title: 'Country of the office' }),
    city: text({ title: 'City' }),
    people: integer({ title: 'People', description: 'How many people work there.' }),
    head: text({ title: 'Head of the office' }),
  },
  columns: { country: 'country', city: 'city', people: 'people', head: 'head' },
  personal: ['head'],
  questions: {
    connection: 'our-files',
    columns: { country: { agentsMay: join_ }, city: { agentsMay: group }, people: { agentsMay: addUp }, head: { agentsMay: never } },
    rows: [{ who: GERMANY, all: true }, { who: FINANCE_LEAD, all: true }],
  },
  source: { kind: 'document', ref: 'offices.csv' },
  ...LIVE,
})
const HEAD_SAYS = { ...LIVE, source: { kind: 'person', ref: 'sales-head' } } as const
const askTargets = askTables('ask-targets', {
  title: 'Ask about targets and offices',
  description: 'Works out figures of the sales targets, and lists targets and offices.',
  connection: 'our-files',
  about: [target, office],
  givenTables: true,
  limit: 1000,
  ...LIVE,
  source: { kind: 'person', ref: 'sales-head', place: 'What agents are asked about' },
})
const targets = agent('targets', {
  title: 'Sales targets',
  description: 'Answers questions about the sales targets and the offices that have to reach them.',
  role: 'You work for the sales team of a trading company. You answer with figures, and you never guess one.',
  instructions: `Answer questions about sales targets and offices. Every figure in your answer comes from read:ask-targets.
Begin with the answer in one sentence, with the figure, its unit and the time that it is about.
When the tables do not hold what is asked, say so in the language of the person, and what is missing.
`,
  model: 'main',
  mode: 'read',
  tools: [askTargets],
  output: { answer: text({ maxLength: 3000 }) },
  chat: { openTo: [GERMANY, FINANCE_LEAD], timeZone: 'Europe/Berlin', keep: '90d', maxTurns: 50, budget: { money: { amount: '2.00', currency: 'EUR' } } },
  budget: { money: { amount: '0.30', currency: 'EUR' } },
  maxModelCalls: 8,
  maxToolCalls: 6,
})
const ofEachCountry = testCase('target-of-each-country', {
  title: 'The target of each country, over the rows of the test',
  description: 'A question, and the rows that have to come back. The offices are those of the package.',
  agent: targets,
  person: { account: 'mia', roles: [FINANCE_LEAD] },
  start: {
    'our-files': {
      target: [
        { country: 'DE', quarter: '2026-Q1', amount: '100.50', agreed_on: '2025-12-04' },
        { country: 'DE', quarter: '2026-Q2', amount: 200, agreed_on: '2025-12-04' },
        { country: 'AT', quarter: '2026-Q1', amount: 50, agreed_on: '2025-12-04' },
      ],
    },
  },
  talk: [{ says: 'What is the target of each country? The highest one first, please.', answer: { rows: [['DE', '300.50'], ['AT', 50]], inOrder: true, sources: [askTargets] } }],
  expect: { state: 'done' },
})

export default agentPackage({
  name: 'targets',
  version: '1.0.0',
  title: 'Sales targets',
  description: 'Answers questions about the sales targets that the management has agreed, out of the file in which they stand.',
  owner: HEAD,
  connections: { 'our-files': { kind: 'tables', title: 'Tables from files', access: 'itself' } },
  models: { main: { description: 'Puts questions of people into queries, and says what came out.' } },
  contents: [
    targets, ofEachCountry, tableFile('offices', textOf('tables/offices.csv')), policy('targets', textOf('policies/targets.cedar')),
    link('target-office', { title: 'has to be reached by', from: { object: target, fields: ['country'] }, to: { object: office, fields: ['country'] }, many: 'from', ...HEAD_SAYS }),
    number('agreed-target', {
      title: 'Agreed target', description: 'The turnover that has to be reached.', object: target, formula: ({ row, sum }) => sum(row.amount), unit: 'EUR', day: 'agreed_on',
      known: { from: '2025-12-01', to: '2025-12-31', is: '2435000.50' }, ...LIVE, source: { kind: 'person', ref: 'The head of sales' },
    }),
    example('target-by-country', {
      title: 'Target by country', question: 'What is the target of each country for the first quarter?',
      query: "SELECT country, agreed_target FROM target WHERE quarter = '2026-Q1' GROUP BY country ORDER BY country", ...HEAD_SAYS,
    }),
  ],
})
