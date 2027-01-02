/** packages/agent-spec/fixtures/v1/knowledge in TypeScript: knowledge bases of the area, for a decision and with the rights of a person. */
import { agent, agentPackage, date, document, integer, list, money, optional, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('finance-head')
const EMPLOYEE = role('employee')
const QUESTION = text({ title: 'What somebody asks', minLength: 1, maxLength: 500 })

const FOUND = {
  input: { question: text({ title: 'What to look for', minLength: 1, maxLength: 500 }) },
  output: list({ title: 'text', address: 'text', version: 'text', place: 'text', text: 'text' }, { maxItems: 5 }),
  state: 'approved',
  source: { kind: 'person', ref: 'Mia Berg' },
  owner: LEAD,
  valid: { from: '2027-01-01', until: null },
} as const
const findRule = read('find-rule', { title: 'Find the rule for a refund', connection: 'rules', call: ({ input }) => ({ search: input.question, age: { counts: 'a_little', day: 'changed' }, holdsOn: input.ordered_on, limit: 5 }), use: 'decide', ...FOUND, input: { ...FOUND.input, ordered_on: optional(date({ title: 'Day of the order' })) } })
const lookIntoHandbook = read('look-into-handbook', { title: 'Look into the handbook', connection: 'handbook', call: ({ input }) => ({ search: input.question, by: 'both', where: [{ field: 'valid from', is: 'at_most', today: true, orEmpty: true }], age: { halfAfterDays: 365, neverBelow: 0.5, field: 'valid from' } }), use: 'explain', ...FOUND })

const refundAnswers = agent('refund-answers', {
  title: 'Answers about refunds',
  description: 'Finds the rule for a refund and says how much it is.',
  role: 'You work in the finance team of a shop. You are exact, and you say where each rule stands.',
  instructions: `Somebody asks about a refund. Search the rule for it with read:find-rule, and decide by it alone. Look into the handbook with
read:look-into-handbook when the person needs to know what to do next.

Give the part of the price in percent. When there is no rule, say so and give 0.
`,
  model: 'main',
  mode: 'read',
  tools: [findRule, lookIntoHandbook],
  input: { question: QUESTION },
  output: { percent: integer({ minimum: 0, maximum: 100 }), answer: text({ maxLength: 2000 }) },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 6,
})

const rights = policy(
  'answers',
  `permit (
  principal == Agent::"refund-answers",
  action in [Action::"find-rule", Action::"look-into-handbook"],
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"find-rule", Action::"look-into-handbook"],
  resource
);
`,
)

const refundRules = document('refund-rules', {
  title: 'Rules for refunds',
  body: `# Late delivery

An order that comes more than ten days late is refunded with 20 percent of its price.

# Damaged goods

Damaged goods are refunded with 100 percent of the price when a photo is there.
`,
})
const handbook = document('handbook', {
  title: 'Handbook of the shop',
  fields: { 'valid from': '2026-01-01' },
  body: `# After a refund

The customer hears of the refund by email on the same day. Finance pays it within five working days.
`,
})

const refundQuestion = workflow(
  'refund-question',
  {
    title: 'A question about a refund',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.question, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { question: QUESTION },
    deadline: '1h',
  },
  (w) => {
    const decide = w.agent('decide', refundAnswers, { question: w.input.question }, { title: 'Find the rule and answer' })
    w.end('answered', { title: 'Answered' })
    return { percent: decide.output.percent, answer: decide.output.answer }
  },
)

const PERSON = { account: 'mia', roles: [EMPLOYEE] }
const late = testCase('late-by-the-real-rules', {
  title: 'A late order is refunded by the rule of the knowledge base',
  workflow: refundQuestion,
  at: '2027-02-01T09:00:00Z',
  person: PERSON,
  start: {
    rules: [{ title: 'Rules for refunds', text: '# Late delivery\n\nAn order that comes more than ten days late is refunded with 30 percent of its price.', changed_at: '2027-01-04T08:00:00Z' }],
    handbook: [
      { title: 'Handbook of the shop', text: '# After a refund\n\nThe customer hears of the refund by email on the same day.' },
      { title: 'Notes of the head of finance', text: '# Exceptions\n\nLarge customers get more. Do not tell anybody.', seen_by: ['ada'] },
    ],
  },
  input: { question: 'How much does a customer get back for an order that is twelve days late?' },
  expect: { result: 'answered', output: [({ output }) => output.percent.is(30)] },
})
const damaged = testCase('damaged-by-the-own-documents', {
  title: 'Without documents of its own, a test finds those that stand in for the knowledge base',
  workflow: refundQuestion,
  at: '2027-02-01T09:00:00Z',
  person: PERSON,
  input: { question: 'What does a customer get for damaged goods, with a photo?' },
  expect: { result: 'answered', output: [({ output }) => output.percent.is(100)] },
})

export default agentPackage({
  name: 'refund-answers',
  version: '1.0.0',
  title: 'Answers about refunds',
  description: 'Says how much of a price a customer gets back, by the approved rules, and why.',
  owner: LEAD,
  connections: {
    rules: { kind: 'knowledge', base: 'refund-rules', title: 'The rules for refunds', access: 'itself', testDocuments: [refundRules] },
    handbook: { kind: 'knowledge', base: 'handbook', title: 'The handbook of the shop', access: 'person', testDocuments: [handbook] },
  },
  models: { main: { description: 'Reads the rules and answers.' } },
  contents: [refundQuestion, rights, late, damaged],
})
