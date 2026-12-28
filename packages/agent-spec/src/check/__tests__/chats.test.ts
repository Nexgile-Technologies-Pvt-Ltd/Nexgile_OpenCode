/** Where the codes about conversations begin and end. The mistakes themselves are in `codes.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { swap } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const AGENT = 'agents/refunds.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'
const LEAD = 'agents/lead.yaml'
const TALKS = 'chat: { open_to: [role:employee], time_zone: Europe/Berlin, keep: 30d, max_turns: 50, budget: { money: { amount: "5.00", currency: USD } } }\n'
const MAY = (...tools: string[]) => swap('policies/finance.cedar', 'permit (principal == Agent::"payments"', `permit (principal in Role::"employee", action in [${tools.map((id) => `Action::"${id}"`).join(', ')}], resource);\npermit (principal == Agent::"payments"`)
const LEADS = MAY('find-payments', 'find-orders', 'find-letters', 'get-customer', 'write-note')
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
    const free = [swap('ontology/actions/write-note.yaml', 'limit: { count_of: actions, max: 100, per: day, for: area }', 'limit: { max: none, reason: A note costs nothing. }'), swap(LEAD, 'team:\n', `${TALKS}team:\n`), LEADS] as const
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
    const [finding, ...others] = found('credit', swap('agents/orders.yaml', 'input:\n', 'memory: { about: customerId, what: How the customer wants to get the goods., keep: 180d }\ninput:\n'), swap(LEAD, 'team:\n', `${TALKS}team:\n`), LEADS)
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'CHAT_WITHOUT_INPUT', file: LEAD, path: ['chat'] })
    expect(finding!.message).toContain('the memory of "orders" is about a field that it hands over')
  })
})

describe('a prompt in a conversation', () => {
  const CHAT = 'agents/answers.yaml'
  const talks = [swap(CHAT, 'budget:', `${TALKS}budget:`), swap('policies/handbook.cedar', 'principal == Agent::"answers"', 'principal')] as const
  test('its values are fixed texts, because nobody gives an input', () => {
    const [finding, ...others] = found('servers', ...talks)
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'CHAT_WITHOUT_INPUT', file: CHAT, path: ['prompts', 0, 'with', 'language'] })
    expect(codes('servers', ...talks, swap(CHAT, 'language: "${input.language}"', 'language: German'))).toEqual([])
  })
})

describe('the right of the person', () => {
  const CEDAR = 'policies/helpdesk.cedar'
  const EMPLOYEE = 'principal in Role::"employee"'
  const without = (to: string) => found('helpdesk', swap(CEDAR, EMPLOYEE, to)).map(({ code, path }) => `${code} ${path.join('.')}`)
  const MISSING = ['CHAT_WITHOUT_RIGHT chat.open_to']

  test('a policy that allows the tool only to the agent is not enough, and the finding names every tool', () => {
    const [finding, ...others] = found('helpdesk', swap(CEDAR, EMPLOYEE, 'principal in Role::"finance-lead"'))
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'CHAT_WITHOUT_RIGHT', severity: 'warning', file: AGENT, path: ['chat', 'open_to'] })
    expect(finding!.message).toContain('the role "employee" can talk with the agent "refunds", and no policy allows them the tools "get-invoice", "find-rules", "book-refund" and "book-large-refund"')
    expect(finding!.fix).toContain('permit (principal in Role::"employee", action in [Action::"get-invoice", Action::"find-rules", Action::"book-refund", Action::"book-large-refund"], resource);')
    const one = found('helpdesk', swap(CEDAR, `Action::"book-refund", Action::"book-large-refund"],\n  resource\n);\n\n`, `Action::"book-refund", Action::"book-large-refund"],\n  resource\n);\n\nforbid (principal is Person, action == Action::"find-rules", resource);\n`))
    expect(one.map(({ fix }) => fix)).toEqual(['Give the "forbid" in policies/helpdesk.cedar a condition, or take it out of the tools in agents/refunds.yaml.'])
  })
  test('every way to name them counts, and one of the roles is enough', () => {
    for (const to of ['principal', 'principal is Person', 'principal is Person in Role::"employee"']) expect(without(to)).toEqual([])
    for (const to of ['principal is Agent', 'principal is Person in Role::"finance-lead"', 'principal == Agent::"refunds"', 'principal == Person::"p-1"']) expect(without(to)).toEqual(MISSING)
    expect(found('helpdesk', swap(CEDAR, EMPLOYEE, 'principal in Role::"finance-lead"'), swap(AGENT, 'open_to: [role:employee]', 'open_to: [role:employee, role:finance-lead]'))).toEqual([])
  })
  test('what the agent hands to its helpers counts too', () => {
    const talks = swap(LEAD, 'team:\n', `${TALKS}team:\n`)
    expect(found('credit', talks, MAY('find-payments', 'find-orders', 'find-letters', 'get-customer')).map(({ code, message }) => [code, message.includes('allows them the tool "write-note".')])).toEqual([['CHAT_WITHOUT_RIGHT', true]])
    expect(codes('credit', talks, LEADS)).toEqual([])
  })
})
