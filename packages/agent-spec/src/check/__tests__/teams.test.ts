/** Where the codes about teams begin and end. The mistakes themselves are in `codes.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { copy, swap, write } from '../examples/index.ts'
import { codes, found, good, text } from './helpers.ts'

const LEAD = 'agents/lead.yaml'
const CLERK = 'agents/clerk.yaml'
const FLOW = 'workflows/credit.yaml'
const POLICY = 'policies/finance.cedar'
const HANDED = '{ agent: clerk, hands_over: [customer] }'
const LEAD_POLICY = 'permit (principal == Agent::"lead", action in [Action::"find-payments", Action::"find-orders", Action::"find-letters", Action::"get-customer", Action::"write-note"], resource);\n'

describe('names in a team', () => {
  test('a helper, an object and a tool that are not there', () => {
    expect(codes('credit', swap(LEAD, '{ agent: orders }', '{ agent: oders }'))).toEqual([`UNKNOWN_NAME ${LEAD} team.helpers[1].agent`])
    expect(found('credit', swap(LEAD, '{ agent: orders }', '{ agent: oders }'))[0]!.message).toContain('Did you mean "orders"?')
    expect(codes('credit', swap(LEAD, HANDED, '{ agent: clerk, hands_over: [customer, custommer] }'))).toEqual([`UNKNOWN_NAME ${LEAD} team.helpers[3].hands_over[1]`])
    // so the helper lacks the right one
    expect(codes('credit', swap(LEAD, 'read:find-letters, read', 'read:find-leters, read'))).toEqual([`HELPER_WITHOUT_RIGHT ${LEAD} team.helpers[2].agent`, `UNKNOWN_NAME ${LEAD} team.tools[2]`])
  })
  test('a helper with a mistake of its own is not called missing', () => {
    expect(codes('credit', swap('agents/orders.yaml', 'max_model_calls: 6', 'max_model_calls: many'))).toEqual(['wrong_type agents/orders.yaml max_model_calls'])
  })
  test('an agent among its own helpers is said once, as a circle', () => {
    const [finding, ...others] = found('credit', swap(LEAD, '{ agent: orders }', '{ agent: lead }'), swap(LEAD, 'read:find-orders, ', ''))
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'HELPER_HAS_HELPERS', path: ['team', 'helpers', 1, 'agent'] })
    expect(finding!.message).toContain('among its own helpers')
  })
  test('the same one twice, and no helper at all', () => {
    expect(codes('credit', swap(LEAD, '{ agent: orders }', '{ agent: payments }'))).toEqual([`wrong_value ${LEAD} team.helpers[1].agent`])
    expect(codes('credit', write(LEAD, text(good('credit').get(LEAD)).replace(/ {2}helpers:\n(?: {4}- .*\n)+/, '  helpers: []\n')))).toEqual([`wrong_value ${LEAD} team.helpers`])
  })
})

describe('rights in a team', () => {
  test('what the agent has itself is enough for its helpers', () => {
    expect(codes('credit', swap(LEAD, '\ntools: []', '\ntools: [read:find-letters]'), swap(LEAD, 'read:find-letters, read:get', 'read:get'))).toEqual([])
    // in both lists is no mistake either
    expect(codes('credit', swap(LEAD, '\ntools: []', '\ntools: [read:find-letters]'))).toEqual([])
  })
  test('each missing tool is named, once for each helper', () => {
    const [clerk, ...others] = found('credit', swap(LEAD, ', read:get-customer, action:write-note]', ']'))
    expect(others).toEqual([])
    expect(clerk).toMatchObject({ code: 'HELPER_WITHOUT_RIGHT', path: ['team', 'helpers', 3, 'agent'] })
    expect(clerk!.message).toContain('"read:get-customer" and "action:write-note"')
  })
  test('an action that the helper cannot do, because it only reads, needs no right', () => {
    // that is the mistake of the helper
    expect(codes('credit', swap(CLERK, 'mode: act', 'mode: read'), swap(LEAD, ', action:write-note]', ']'), swap(LEAD, HANDED, '{ agent: clerk }'))).toEqual([`READER_WRITES ${CLERK} tools[1]`])
  })
  test('an agent that only reads cannot let a helper write', () => {
    const [finding, ...others] = found('credit', swap(LEAD, 'mode: act', 'mode: read'))
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'READER_WRITES', file: LEAD, path: ['team', 'tools', 4] })
    expect(finding!.message).toContain('lets its helpers do')
  })
  test('the policies have to allow the agent that asks, too', () => {
    expect(codes('credit', swap(POLICY, LEAD_POLICY, LEAD_POLICY.replace(', Action::"write-note"', '').replace('Action::"find-orders", ', '')))).toEqual([`READ_WITHOUT_RULE ${LEAD} team.tools[1]`, `WRITE_WITHOUT_RULE ${LEAD} team.tools[4]`])
    // said once when a tool stands in both lists
    expect(codes('credit', swap(LEAD, '\ntools: []', '\ntools: [read:find-orders]'), swap(POLICY, LEAD_POLICY, LEAD_POLICY.replace('Action::"find-orders", ', '')))).toEqual([`READ_WITHOUT_RULE ${LEAD} tools[0]`])
  })
})

describe('who may change what', () => {
  test('two helpers may have the right to one object, because they work one after the other', () => {
    const second = [copy(CLERK, 'agents/second.yaml', ['id: clerk', 'id: second'], ['title: Keeps', 'title: Also keeps']), swap(POLICY, 'permit (principal == Agent::"clerk"', 'permit (principal == Agent::"second", action in [Action::"get-customer", Action::"write-note"], resource);\npermit (principal == Agent::"clerk"')] as const
    expect(codes('credit', swap(LEAD, HANDED, `${HANDED}\n    - { agent: second, hands_over: [customer] }`), ...second)).toEqual([])
    // each of them needs it
    expect(codes('credit', swap(LEAD, HANDED, `${HANDED}\n    - { agent: second }`), ...second)).toEqual([`WRITE_WITHOUT_HANDOVER ${LEAD} team.helpers[4]`])
  })
  test('what a helper changes counts for the step of the agent that asks it', () => {
    const lead = (id: string) => `{ id: ${id}, title: Look, kind: agent, agent: lead, with: { customerId: x } }`
    const both = (more = '') => swap(FLOW, '  - id: assess\n', `  - id: both
    title: Both
    kind: parallel${more}
    branches:
      - { id: one, title: One, steps: [${lead('a')}] }
      - { id: two, title: Two, steps: [${lead('b')}] }

  - id: assess\n`)
    const [finding, ...others] = found('credit', both())
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'TWO_WRITERS', file: FLOW, path: ['steps', 0, 'branches', 1] })
    expect(finding!.message).toContain('The agent "clerk" is at work twice')
    expect(codes('credit', both('\n    at_once: 1'))).toEqual([])
  })
  test('what the workers of a plan may change counts for its step', () => {
    const plan = (id: string, more = '') => `{ id: ${id}, title: Notes, kind: plan, agent: clerk, goal: Write the notes., with: { customerId: x, note: Hello }, at_once: 2, max: 4, rounds: 2, budget: { money: { amount: "1.00", currency: USD } }${more} }`
    const both = (more?: string) => swap(FLOW, '  - id: assess\n', `  - id: both
    title: Both
    kind: parallel
    branches:
      - { id: one, title: One, steps: [${plan('a')}] }
      - { id: two, title: Two, steps: [${plan('b', more)}] }

  - id: assess\n`)
    const [finding, ...others] = found('credit', both())
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'TWO_WRITERS', file: FLOW, path: ['steps', 0, 'branches', 1] })
    // the step says that they only read
    expect(codes('credit', both(', tools: [read:get-customer]'))).toEqual([])

    // a final action of a worker, and another action behind it
    const final = [swap('ontology/actions/write-note.yaml', 'effect: reversible\nundo: remove-note', 'effect: final\nundo: null'), swap('ontology/actions/remove-note.yaml', 'effect: reversible\nundo: write-note', 'effect: final\nundo: null'), swap(POLICY, '// Each', 'permit (principal == Workflow::"credit", action == Action::"remove-note", resource);\n// Each')]
    const remove = (id: string) => `  - { id: ${id}, title: Again, kind: action, action: remove-note, with: { customerId: x }, on_failure: continue }\n`
    // the team of the step behind them writes a note too, so only the first of both is looked at
    const first = (steps: string) => codes('credit', swap(FLOW, '  - id: assess\n', `${steps}  - id: assess\n`), ...final).filter((code) => code.endsWith(' steps[0]'))
    expect(first(`  - ${plan('a')}\n${remove('b')}`)).toEqual([`FINAL_NOT_LAST ${FLOW} steps[0]`])
    expect(first(`  - ${plan('a', ', tools: [read:get-customer]')}\n${remove('b')}`)).toEqual([])
    // and one before the plan: whoever looks at the plan decides whether to go on
    expect(first(`${remove('b')}  - ${plan('a')}\n`)).toEqual([`FINAL_NOT_LAST ${FLOW} steps[0]`])
    expect(first(`${remove('b')}  - ${plan('a', ', approval: { to: role:finance-lead, deadline: 24h }')}\n`)).toEqual([])
  })
  test('a helper with a final action before another action needs a person in between', () => {
    const final = swap('ontology/actions/write-note.yaml', 'effect: reversible\nundo: remove-note', 'effect: final\nundo: null')
    const again = swap(FLOW, '  - id: who\n', '  - { id: again, title: Again, kind: action, action: remove-note, with: { customerId: x }, on_failure: continue }\n\n  - id: who\n')
    const allowed = swap(POLICY, '// Each', 'permit (principal == Workflow::"credit", action == Action::"remove-note", resource);\n// Each')
    const undo = swap('ontology/actions/remove-note.yaml', 'effect: reversible\nundo: write-note', 'effect: final\nundo: null')
    const [finding, ...others] = found('credit', final, again, allowed, undo)
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'FINAL_NOT_LAST', file: FLOW })
    expect(finding!.message).toContain('"write-note" of the agent "clerk"')
  })
})

test('with an action that nobody can read, nothing is said to be too much', () => {
  // it may be the one that changes the customer
  expect(codes('credit', swap('ontology/actions/write-note.yaml', 'object: customer', 'object: [customer]'))).toEqual(['wrong_type ontology/actions/write-note.yaml object'])
})

test('what a team has too much is a warning, and a package with one can be released', () => {
  const findings = found('credit', swap(LEAD, '{ agent: payments }', '{ agent: payments, hands_over: [customer] }'))
  expect(findings.map(({ code, severity }) => [code, severity])).toEqual([['TEAM_GIVES_TOO_MUCH', 'warning']])
  // while one helper cannot be read, nobody knows which tools are too many
  expect(codes('credit', swap('agents/orders.yaml', 'mode: read', 'mode: look'))).toEqual(['wrong_value agents/orders.yaml mode'])
})
