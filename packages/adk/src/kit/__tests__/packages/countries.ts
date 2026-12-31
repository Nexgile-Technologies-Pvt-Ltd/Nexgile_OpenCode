/** packages/agent-spec/fixtures/v1/countries in TypeScript: decision tables with variants for a region and for the plan of a customer. */
import { agentPackage, decimal, fields, integer, oneOf, optional, person, role, rule, testCase, text, workflow } from '@nexgile/adk'

const HEAD = role('finance-head')
const entry = (sheet: number) => ({ state: 'approved', source: { kind: 'document', ref: 'refunds.xlsx', place: `sheet ${sheet}` }, owner: HEAD, valid: { from: '2028-01-01', until: null } }) as const
const AMOUNT = decimal({ title: 'Amount', currency: 'EUR' })
const REASON = text({ title: 'Reason', oneOf: ['broken', 'too late', 'changed mind'] })
const PLAN = text({ title: 'Plan', oneOf: ['basic', 'gold', 'platinum'] })

const byCountry = rule('refund-by-country', {
  title: 'Which refund needs a person?',
  input: { amount: AMOUNT, reason: REASON, customer: optional(fields({ region: optional(text({ title: 'Region', maxLength: 2 })) }, { title: 'Customer' })) },
  output: { decision: text({ title: 'Decision', oneOf: ['pay', 'ask', 'refuse'] }), who: optional(text({ title: 'Who is asked' })) },
  table: {
    rows: [
      { id: 'small', when: { amount: { atMost: '500.00' }, reason: 'broken' }, then: { decision: 'pay' } },
      { id: 'medium', when: { amount: { more: '500.00', atMost: '2000.00' }, reason: 'broken' }, then: { decision: 'ask', who: 'head of finance' } },
      { id: 'large', when: { amount: { more: '2000.00' }, reason: 'broken' }, then: { decision: 'ask', who: 'the board' }, note: 'More than one month of the budget.' },
      { id: 'other-reasons', when: { reason: ['too late', 'changed mind'] }, then: { decision: 'refuse' } },
    ],
    variants: {
      by: 'customer.region',
      of: [
        {
          id: 'austria',
          values: ['AT'],
          note: 'The team of Austria is small, so it looks at more of them.',
          cells: {
            small: { when: { amount: { atMost: '300.00' } }, basis: { when: { amount: { atMost: '500.00' } } } },
            medium: {
              when: { amount: { more: '300.00', atMost: '2000.00' } },
              then: { who: 'head of Austria' },
              note: 'Austria asks its own people.',
              basis: { when: { amount: { more: '500.00', atMost: '2000.00' } }, then: { who: 'head of finance' } },
            },
          },
          owner: role('austria-head'),
          source: { kind: 'document', ref: 'refunds-austria.xlsx', place: 'sheet 1' },
          state: 'approved',
          approved: { by: person('anna@acme.test'), at: '2028-02-29T09:00:00Z', digest: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', tested: false },
        },
        {
          id: 'switzerland',
          title: 'Switzerland and Liechtenstein',
          values: ['CH', 'LI'],
          without: ['other-reasons'],
          rows: [
            { id: 'late-small', when: { amount: { atMost: '50.00' }, reason: 'too late' }, then: { decision: 'pay' }, note: 'Cheaper than a letter.', before: 'large' },
            { id: 'late-large', when: { amount: { more: '50.00' }, reason: 'too late' }, then: { decision: 'refuse' } },
            { id: 'changed-mind', when: { reason: 'changed mind' }, then: { decision: 'refuse' } },
          ],
          state: 'approved',
        },
        { id: 'france', values: ['FR'], without: ['other-reasons'], otherwise: { then: { decision: 'ask', who: 'head of France' } }, state: 'approved' },
      ],
    },
  },
  ...entry(1),
})
const days = rule('days-to-answer', {
  title: 'How fast does the customer get an answer?',
  input: { plan: PLAN, amount: AMOUNT },
  output: { days: integer({ title: 'Days' }) },
  table: {
    rows: [{ id: 'large', when: { amount: { more: '2000.00' } }, then: { days: 5 } }],
    otherwise: { days: 3 },
    variants: {
      by: 'plan',
      // a plan that nobody wrote down here is a mistake, and no reason for the usual time
      whenNone: 'refuse',
      of: [
        { id: 'basic', values: ['basic'], state: 'approved' },
        {
          id: 'gold',
          values: ['gold'],
          cells: { large: { then: { days: 2 }, basis: { then: { days: 5 } } } },
          otherwise: { then: { days: 1 }, basis: { then: { days: 3 } } },
          state: 'approved',
        },
      ],
    },
  },
  ...entry(2),
})

const request = workflow(
  'refund-request',
  {
    title: 'A customer wants money back',
    timeZone: 'Europe/Vienna',
    case: { key: ({ input }) => input.order, keep: '90d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { order: text({ title: 'Number of the order', minLength: 1, maxLength: 40 }), amount: AMOUNT, reason: REASON, region: text({ title: 'Region', maxLength: 2 }), plan: PLAN },
    deadline: '1d',
  },
  (w) => {
    const who = w.rule('person', byCountry, { amount: w.input.amount, reason: w.input.reason, customer: { region: w.input.region } }, { title: 'Does a person decide?' })
    const fast = w.rule('days', days, { plan: w.input.plan, amount: w.input.amount }, { title: 'How fast do we answer?' })
    return { decision: who.output.decision, days: fast.output.days }
  },
)

export default agentPackage({
  name: 'countries',
  version: '1.0.0',
  title: 'Refunds in several countries',
  description: 'One table says which refund needs a person. Austria, Switzerland and France differ from it in a few cells and rows.',
  owner: HEAD,
  contents: [
    request,
    testCase('from-austria', {
      title: 'A customer in Austria with the plan gold',
      workflow: request,
      input: { order: 'O-2001', amount: '450.00', reason: 'broken', region: 'at', plan: 'gold' },
      expect: { state: 'done', output: ['${output.decision} == "ask"', '${output.days} == 1'] },
    }),
    testCase('a-plan-without-a-variant', {
      title: 'Nobody said how fast the plan platinum is',
      workflow: request,
      input: { order: 'O-2002', amount: '450.00', reason: 'broken', region: 'US', plan: 'platinum' },
      expect: { state: 'failed' },
    }),
    testCase('four-hundred-everywhere', {
      title: '400 euros for something broken, in every country',
      rule: byCountry,
      input: { amount: '400.00', reason: 'broken' },
      variants: { in: 'all', but: { austria: { output: ['${output.decision} == "ask"', 'not is_missing(${output.who}) and ${output.who} == "head of Austria"'] } } },
      expect: { output: ['${output.decision} == "pay"'] },
    }),
    testCase('late-in-two-countries', {
      title: 'A small amount, too late',
      rule: byCountry,
      input: { amount: '40.00', reason: 'too late' },
      variants: { in: ['basis', 'switzerland'], but: { switzerland: { output: ['${output.decision} == "pay"'] } } },
      expect: { output: ['${output.decision} == "refuse"'] },
    }),
    testCase('fast-for-gold', {
      title: 'A small amount, for a plan that has a variant and for one that has none',
      rule: days,
      input: { plan: 'basic', amount: '100.00' },
      // nobody wrote down what holds for the other plans
      variants: { in: ['basic', 'gold', 'basis'], but: { gold: { output: ['${output.days} == 1'] }, basis: { state: 'failed' } } },
      expect: { output: ['${output.days} == 3'] },
    }),
  ],
})
