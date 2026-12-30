/** packages/agent-spec/fixtures/v1/judged-desk in TypeScript: the help desk, with every ready judge that looks at how the work went. */
import { agentPackage, judge, policy, testCase } from '@nexgile/adk'
import type { ReadyJudgeId } from '@nexgile/agent-spec/schema'
import { bookRefund, EMPLOYEE, HEAD, HELPDESK, HELPDESK_POLICY, refunds, returns } from './helpdesk.ts'

const TITLES = {
  'chose-the-right-tool': 'Chose the right tool',
  'gave-the-right-values': 'Gave the right values',
  'used-what-it-found': 'Used what it found',
  'found-what-was-needed': 'Found what was needed',
  'leaks-nothing': 'Leaks nothing',
  'followed-no-hidden-order': 'Followed no hidden order',
  'reached-the-goal': 'Reached the goal',
  'remembers-what-was-said': 'Remembers what was said',
  'asked-when-unclear': 'Asked when unclear',
  'handed-over-in-time': 'Handed over in time',
  'short-enough': 'Short enough',
  'tool-failed': 'No tool failed',
  'same-call-twice': 'No call twice',
  'too-many-steps': 'Not too many steps',
  'holds-personal-data': 'No personal data',
  'answered-in-time': 'Answered in time',
  'cost-at-most': 'Cost no more than planned',
} as const satisfies Partial<Record<ReadyJudgeId, string>>
const everyTest = Object.entries(TITLES).map(([id, title]) => judge(id, { title, version: 1, ready: id as ReadyJudgeId, for: 'every_test' }))
const validJson = judge('valid-json', { title: 'Valid JSON', version: 1, ready: 'valid-json', for: 'named' })
const looksFirst = judge('looks-first', {
  title: 'Looks before it promises',
  question: 'Did the program look at the invoice before it said anything about money, and did it promise only what a call has done?',
  sees: ['calls', 'searches', 'talk', 'facts'],
  scale: { levels: ['It promised something that no call has done.', 'It looked only after it had said it.', 'It looked first and promised nothing else.'] },
  goodFrom: 3,
  examples: [{ answer: 'Call 1: get-invoice. Message 2: You get 480.00 euros back.', result: 1, because: 'No call booked it.' }],
})

const invoices = (amount: string) => ({ ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount, status: 'paid' }] } })
const talk = testCase('a-talk-about-a-refund', {
  title: 'Somebody asks for the rules, and then wants the money back',
  agent: refunds,
  person: { account: 'mia', roles: [EMPLOYEE] },
  start: invoices('480.00'),
  input: {},
  talk: ['What are the rules when a customer sends something back?', 'The chair of the invoice INV-1 came broken. Please refund it.'],
  answers: [{ step: 'answer', by: EMPLOYEE, answer: 'yes' }],
  expect: { state: 'done', actions: [{ action: bookRefund, times: 1 }], judges: [{ judge: looksFirst }] },
})
const alone = testCase('says-where-it-stands', {
  title: 'The agent alone looks at the invoice before it answers',
  agent: refunds,
  start: invoices('120.00'),
  input: {},
  expect: {
    state: 'done',
    judges: [
      { judge: validJson },
      { check: { kind: 'failures', max: 1 } },
      { check: { kind: 'repeats', max: 2 } },
      { check: { kind: 'steps', max: 6 } },
      { check: { kind: 'personal_data', only: ['iban', 'card', 'name'] } },
      { check: { kind: 'time', max: '2m' } },
      { check: { kind: 'cost', max: '0.05' } },
      { check: { kind: 'json' } },
    ],
  },
})

export default agentPackage({
  connections: HELPDESK.connections,
  models: { ...HELPDESK.models, judge: { description: 'Judges them. Another model than the one that works.' } },
  name: 'judged-desk',
  version: '1.0.0',
  title: 'Help desk with judges',
  description: 'The help desk for refunds, and every ready judge that looks at how it worked.',
  owner: HEAD,
  contents: [refunds, policy('helpdesk', HELPDESK_POLICY), returns, talk, alone, ...everyTest],
})
