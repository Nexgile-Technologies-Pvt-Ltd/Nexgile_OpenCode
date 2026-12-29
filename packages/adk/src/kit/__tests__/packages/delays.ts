/** packages/agent-spec/fixtures/v1/delays in TypeScript: decision tables in which several rows may fit. */
import { agentPackage, boolean, decimal, integer, list, oneOf, role, rule, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('dispatch-lead')
const entry = (sheet: number) => ({ state: 'approved', source: { kind: 'document', ref: 'delays.xlsx', place: `sheet ${sheet}` }, owner: LEAD, valid: { from: '2028-01-01', until: null } }) as const
const DELAY = { days_late: integer({ title: 'Days late', minimum: 0 }), orders: integer({ title: 'Orders that wait', minimum: 0 }), key_account: boolean({ title: 'Key account' }) }

const points = rule('delay-points', {
  title: 'How bad the delay is',
  description: 'Each thing that makes a delay worse gives points. All of them count together.',
  input: DELAY,
  output: { points: integer({ title: 'Points' }) },
  table: {
    fits: 'sum',
    rows: [
      { id: 'late', when: { days_late: { atLeast: 3 } }, then: { points: 10 } },
      { id: 'very-late', when: { days_late: { atLeast: 10 } }, then: { points: 30 }, note: 'With the points of the row above, 40.' },
      { id: 'many-orders', when: { orders: { atLeast: 5 } }, then: { points: 20 } },
      { id: 'key-account', when: { key_account: true }, then: { points: 25 } },
    ],
  },
  ...entry(1),
})
const level = rule('delay-level', {
  title: 'How fast somebody has to look at it',
  input: { points: integer({ title: 'Points', minimum: 0 }), key_account: DELAY.key_account },
  output: { level: text({ title: 'Level', oneOf: ['later', 'today', 'now'] }) },
  table: {
    fits: 'priority',
    order: { level: ['now', 'today', 'later'] },
    rows: [
      { id: 'many-points', when: { points: { atLeast: 60 } }, then: { level: 'now' } },
      { id: 'key-account', when: { key_account: true }, then: { level: 'today' } },
      { id: 'some-points', when: { points: { atLeast: 20 } }, then: { level: 'today' } },
      { id: 'everything-else', when: {}, then: { level: 'later' } },
    ],
  },
  ...entry(2),
})
const reasons = rule('delay-reasons', {
  title: 'Why it matters, the most important reason first',
  input: DELAY,
  output: { reasons: list({ weight: text({ title: 'Weight', oneOf: ['high', 'middle', 'low'] }), reason: text({ title: 'Reason' }) }, { title: 'Reasons' }) },
  table: {
    fits: 'list_by_priority',
    order: { weight: ['high', 'middle', 'low'] },
    rows: [
      { id: 'many-orders', when: { orders: { atLeast: 5 } }, then: { weight: 'middle', reason: '${input.orders} orders wait for it.' } },
      { id: 'late', when: { days_late: { atLeast: 1, less: 10 } }, then: { weight: 'low', reason: 'It is late.' } },
      { id: 'very-late', when: { days_late: { atLeast: 10 } }, then: { weight: 'high', reason: 'It is ten days late or more.' } },
      { id: 'key-account', when: { key_account: true }, then: { weight: 'high', reason: 'The customer is a key account.' } },
    ],
  },
  ...entry(3),
})
const people = rule('delay-people', {
  title: 'Who hears of a delay',
  input: DELAY,
  output: { people: list('text', { title: 'People' }) },
  version: 2,
  table: {
    fits: 'list_by_row',
    rows: [
      { id: 'dispatch', when: {}, then: { people: 'The dispatch' } },
      { id: 'sales', when: { key_account: true }, then: { people: 'The sales person of the customer' } },
      { id: 'planning', when: { orders: { atLeast: 5 } }, then: { people: 'The planning' } },
    ],
  },
  ...entry(4),
})
const credit = rule('delay-credit', {
  title: 'How much the customer gets back',
  input: DELAY,
  output: { credit: decimal({ title: 'Credit', currencyField: 'currency' }), currency: text({ title: 'Currency' }) },
  table: {
    fits: 'largest',
    rows: [
      { id: 'late', when: { days_late: { atLeast: 3 } }, then: { credit: '20.00', currency: 'EUR' } },
      { id: 'very-late', when: { days_late: { atLeast: 10 } }, then: { credit: '50.00', currency: 'EUR' } },
      { id: 'key-account', when: { days_late: { atLeast: 3 }, key_account: true }, then: { credit: '75.00', currency: 'EUR' } },
    ],
    otherwise: { credit: '0.00', currency: 'EUR' },
  },
  ...entry(5),
})
const signs = rule('delay-signs', {
  title: 'How many signs of a serious delay there are',
  input: DELAY,
  output: { signs: integer({ title: 'Signs', minimum: 0 }) },
  table: {
    fits: 'count',
    rows: [
      { id: 'very-late', when: { days_late: { atLeast: 10 } }, then: {} },
      { id: 'many-orders', when: { orders: { atLeast: 5 } }, then: {} },
      { id: 'key-account', when: { key_account: true }, then: {} },
    ],
  },
  ...entry(6),
})

const lateDelivery = workflow(
  'late-delivery',
  {
    title: 'A delivery is late',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.delivery, keep: '90d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { delivery: text({ title: 'Number of the delivery', minLength: 1, maxLength: 40 }), ...DELAY },
    deadline: '1d',
  },
  (w) => {
    const given = { days_late: w.input.days_late, orders: w.input.orders, key_account: w.input.key_account }
    const howBad = w.rule('points', points, given, { title: 'How bad is it?' })
    const howFast = w.rule('level', level, { points: howBad.output.points, key_account: w.input.key_account }, { title: 'How fast does somebody look at it?' })
    const why = w.rule('reasons', reasons, given, { title: 'Why does it matter?' })
    const who = w.rule('people', people, given, { title: 'Who hears of it?' })
    const back = w.rule('credit', credit, given, { title: 'How much does the customer get back?' })
    const count = w.rule('signs', signs, given, { title: 'How many signs are there?' })
    return {
      points: howBad.output.points, level: howFast.output.level, reasons: why.output.reasons, people: who.output.people,
      credit: back.output.credit, currency: back.output.currency, signs: count.output.signs,
    }
  },
)

export default agentPackage({
  name: 'delays',
  version: '1.0.0',
  title: 'What to do about a late delivery',
  description: 'A delivery is late. Tables say how bad that is, who hears of it, why, and how much the customer gets back.',
  owner: LEAD,
  contents: [
    lateDelivery,
    testCase('late-key-account', {
      title: 'Twelve days late, six orders wait, and it is a key account',
      workflow: lateDelivery,
      input: { delivery: 'D-1001', days_late: 12, orders: 6, key_account: true },
      expect: {
        state: 'done',
        output: [
          '${output.points} == 85', '${output.level} == "now"', 'len(${output.people}) == 3', '${output.currency} == "EUR" and decimal(${output.credit}) == 75.00',
          'join(pick(${output.reasons}, "weight"), " ") == "high high middle"', '${output.signs} == 3',
        ],
      },
    }),
    testCase('one-day', {
      title: 'One day late, and nobody else waits',
      workflow: lateDelivery,
      input: { delivery: 'D-1002', days_late: 1, orders: 0, key_account: false },
      expect: {
        state: 'done',
        output: [
          '${output.points} == 0', '${output.level} == "later"', 'join(pick(${output.reasons}, "reason"), " ") == "It is late."', '${output.currency} == "EUR" and decimal(${output.credit}) == 0.00',
          '${output.signs} == 0',
        ],
      },
    }),
    testCase('points-of-a-key-account', {
      title: 'All four rows fit, and their points are added up',
      rule: points,
      input: { days_late: 12, orders: 6, key_account: true },
      expect: { output: ['${output.points} == 85'] },
    }),
  ],
})
