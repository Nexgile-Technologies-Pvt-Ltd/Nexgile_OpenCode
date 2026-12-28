/** Where the codes about conversations begin and end. The mistakes themselves are in `codes.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { swap } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const AGENT = 'agents/refunds.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'
const LEAD = 'agents/lead.yaml'
const TALKS = 'chat: { open_to: [role:employee], time_zone: Europe/Berlin, keep: 30d, max_turns: 50, budget: { money: { amount: "5.00", currency: USD } } }\n'
const LIMIT = '{ sum_of: "${input.amount}", currency: EUR, max: "2000.00", per: day, for: agent }'
const APPROVAL = 'approval: { when: always, by: role:employee, deadline: 24h, stand_in: role:finance-lead, own: { reason: Whoever asks for a small refund answers for it. } }'
const NO_LIMIT = swap(BOOK, LIMIT, '{ max: none, reason: Nobody has said how much. }')
const NO_APPROVAL = swap(BOOK, APPROVAL, 'approval: { when: never, reason: Small refunds are booked at once. }')
/** Acting beside documents has a warning of its own. */
const NO_DOCUMENTS = [swap(AGENT, ', read:find-rules', '')] as const
const chats = (list: string[]) => list.filter((one) => one.startsWith('CHAT_'))

describe('an action in a conversation', () => {
  test('a limit or an approval is enough, and one of both is needed', () => {
    expect(chats(codes('helpdesk', NO_LIMIT))).toEqual([])
    expect(chats(codes('helpdesk', NO_APPROVAL, ...NO_DOCUMENTS))).toEqual([])
    expect(chats(codes('helpdesk', NO_LIMIT, NO_APPROVAL, ...NO_DOCUMENTS))).toEqual([`CHAT_ACTS_FREELY ${AGENT} tools[1]`])
  })
  test('each action is named once, whoever of the team has it', () => {
    const free = [swap('ontology/actions/write-note.yaml', 'limit: { count_of: actions, max: 100, per: day, for: area }', 'limit: { max: none, reason: A note costs nothing. }'), swap(LEAD, 'team:\n', `${TALKS}team:\n`)] as const
    expect(codes('credit', ...free)).toEqual([`CHAT_ACTS_FREELY ${LEAD} team.helpers[3].agent`])
    expect(found('credit', ...free)[0]!.message).toContain('its helper "clerk" can use the action "write-note"')
  })
  test('without a conversation it is no mistake of this group', () => {
    expect(chats(codes('credit', swap('ontology/actions/write-note.yaml', 'limit: { count_of: actions, max: 100, per: day, for: area }', 'limit: { max: none, reason: A note costs nothing. }')))).toEqual([])
  })
})

describe('a memory in a conversation', () => {
  test('one that all share is possible, one of each customer is not', () => {
    const memory = (about: string) => swap(AGENT, 'output:\n', `memory: { ${about}what: How people want to get money back., keep: 180d }\ninput: { type: object, properties: { customer: { type: string } }, required: [customer] }\noutput:\n`)
    expect(chats(codes('helpdesk', memory('')))).toEqual([])
    expect(chats(codes('helpdesk', memory('about: customer, ')))).toEqual([`CHAT_WITHOUT_INPUT ${AGENT} chat`])
  })
  test('that of a helper counts too', () => {
    const [finding, ...others] = found('credit', swap('agents/orders.yaml', 'input:\n', 'memory: { about: customerId, what: How the customer wants to get the goods., keep: 180d }\ninput:\n'), swap(LEAD, 'team:\n', `${TALKS}team:\n`))
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'CHAT_WITHOUT_INPUT', file: LEAD, path: ['chat'] })
    expect(finding!.message).toContain('the memory of "orders" is about a field that it hands over')
  })
})
