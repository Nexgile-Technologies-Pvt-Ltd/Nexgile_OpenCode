import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { checkPackage } from '../../check/index.ts'
import { readPackage, writePackage } from '../../files/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { Agent, AgentPackage, PackageTest, Read, Step, Workflow } from '../../schema/index.ts'
import { TEMPLATE_IDS, templateFiles, type TemplateId } from '../../templates/index.ts'
import { agentsAtWork, oneAgentOf, teamsOf } from '../index.ts'

const template = async (id: TemplateId): Promise<AgentPackage> => {
  const read = readPackage(await templateFiles(id))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const [flow, supervisor, handover] = await Promise.all([template('fixed-flow'), template('supervisor'), template('handover')])
function made(pkg: AgentPackage) {
  const one = oneAgentOf(pkg)
  if (!one.ok) throw new Error(one.message)
  return one
}
const filesFrom = (pkg: AgentPackage) => {
  const written = writePackage(pkg)
  if (!written.ok) throw new Error(JSON.stringify(written.problems))
  return written.files
}
const errorsOf = (pkg: AgentPackage) => checkPackage(filesFrom(pkg), { cedar }).findings.filter(({ severity }) => severity === 'error').map(({ code, file, message }) => `${code} ${file}: ${message}`)

/** The workflow `refund` of the fixed flow, changed. */
const withFlow = (change: Partial<Workflow>, more: Partial<AgentPackage> = {}): AgentPackage => ({ ...flow, ...more, workflows: { ...more.workflows, refund: { ...flow.workflows.refund!, ...change } } })
const agentOf = (pkg: AgentPackage, id = 'one-agent-refund'): Agent => made(pkg).package.agents[id]!
const before = (step: Step): Step[] => [step, ...flow.workflows.refund!.steps]

test('a judge that looks at a step of the team does not judge the one agent, and the others do', () => {
  const tests = Object.fromEntries(Object.values(flow.tests).map((one, index) => [one.id, index > 0 ? one : { ...one, expect: { ...one.expect, judges: [{ check: { kind: 'length', of: 'words', max: 9 }, of: '${steps.read-letter.output.reason}' }, { judge: 'short' }, { judge: 'whole' }] } } as PackageTest]))
  const judges: AgentPackage['judges'] = { short: { id: 'short', title: 'Short', check: { kind: 'length', of: 'words', max: 9 }, of: '${steps.read-letter.output.reason}' }, whole: { id: 'whole', title: 'Whole', check: { kind: 'language', language: 'en' } } }
  const pkg = { ...flow, tests, judges }
  const [first] = Object.values(tests)
  const one = made(pkg)
  expect(one.package.tests[first!.id]!.expect.judges).toEqual([{ judge: 'whole' }])
  expect(one.notes).toContain(`Nobody judges \${steps.read-letter.output.reason} of the one agent in "${first!.id}": it stands in a step of the team.`)
  // without one of the three that is left, the field is gone too
  const none = made({ ...pkg, tests: { ...tests, [first!.id]: { ...first!, expect: { ...first!.expect, judges: first!.expect.judges!.slice(0, 2) } } } })
  expect('judges' in none.package.tests[first!.id]!.expect).toBe(false)
})

describe('it can be run without a change by hand', () => {
  test.each([...TEMPLATE_IDS])('the one agent of the template %s passes the check, and is the same each time', async (id) => {
    const pkg = await template(id)
    const { package: one, leftOut } = made(pkg)
    expect(errorsOf(one)).toEqual([])
    expect(leftOut).toEqual([])
    expect(made(await template(id))).toEqual(made(pkg))
    // the same tests, with the same start, the same input and the same end
    expect(Object.keys(one.tests)).toEqual(Object.values(pkg.tests).filter(({ workflow }) => workflow !== undefined).map((one) => one.id))
    for (const [name, { answers: _, ...rest }] of Object.entries(one.tests)) {
      const { answers: __, ...same } = pkg.tests[name]!
      expect(rest).toEqual(same)
    }
    // what holds an action back is the same
    expect([one.actions, one.reads, one.objects]).toEqual([pkg.actions, pkg.reads, pkg.objects])
  })

  test.each(['refund', 'complaints', 'credit'])('and so does that of the package %s, or it says why there is none', (name) => {
    const one = oneAgentOf(fixture(name))
    if (one.ok) expect(errorsOf(one.package)).toEqual([])
    else expect([name, one.code, one.message.length > 20]).toEqual([name, 'not_possible', true])
  })

  test('nothing is changed in the package that was given', async () => {
    const pkg = await template('handover')
    made(pkg)
    expect(pkg).toEqual(await template('handover'))
  })
})

describe('a supervisor that works alone', () => {
  const { package: one } = made(supervisor)
  const lead = one.agents['case-lead']!

  test('has no team, all tools of its helpers, and the budget that held for all of them', () => {
    expect(lead.team).toBeUndefined()
    expect(lead.tools).toEqual(['read:get-customer', 'read:list-invoices', 'read:list-refunds'])
    expect([lead.mode, lead.budget, lead.input, lead.output]).toEqual(['read', supervisor.agents['case-lead']!.budget, supervisor.agents['case-lead']!.input, supervisor.agents['case-lead']!.output])
    expect([lead.max_model_calls, lead.max_tool_calls, lead.timeout]).toEqual([6 + 3 * 3, 6 + 3 * 2, '5m'])
  })
  test('knows how each of them would have worked', () => {
    for (const { instructions, role } of ['case-lead', 'customer-file', 'purchases', 'money-back'].map((id) => supervisor.agents[id]!)) {
      expect(lead.instructions).toContain(instructions.trim())
      if (role !== lead.role) expect(lead.instructions).toContain(role.trim())
    }
    expect(lead.instructions).toContain('You have no helpers')
  })
  test('and the workflow around it is the same', () => {
    expect([one.workflows, one.policies, one.rules]).toEqual([supervisor.workflows, supervisor.policies, supervisor.rules])
  })
})

describe('one agent for the whole case', () => {
  const { package: one } = made(handover)
  const agent = one.agents['one-agent-message']!

  test('has the tools of the agents and of the steps, and the budget of the case', () => {
    expect(agent.tools).toEqual(['read:list-invoices', 'read:get-invoice', 'read:list-refunds', 'rule:refund-allowed', 'action:book-refund'])
    expect([agent.mode, agent.budget]).toEqual(['act', { money: handover.workflows.message!.budget!.money }])
    // each agent once, and the read, the rule and the action of the workflow
    expect([agent.max_model_calls, agent.max_tool_calls]).toEqual([5 + 6 + 3, 3 + 4 + 3])
  })
  test('reads the steps, and how each agent works', () => {
    for (const { instructions, id } of ['front-desk', 'finance-clerk'].map((name) => handover.agents[name]!)) {
      expect(agent.instructions).toContain(`## ${id}: `)
      expect(agent.instructions).toContain(instructions.trim())
    }
    expect(agent.instructions).toContain('rule: refund-allowed')
    // how often a program tries again is nothing that a model has to know
    expect(agent.instructions).not.toMatch(/retry:|at_once:/)
  })
  test('says at which end it is, and the workflow ends there', () => {
    expect(agent.output.properties.result).toMatchObject({ enum: ['answered', 'refused', 'to-a-person', 'not-booked', 'booked', 'cannot-go-on'] })
    const [first, last] = one.workflows.message!.steps
    expect(first).toMatchObject({ id: 'one-agent', kind: 'agent', agent: 'one-agent-message' })
    expect(last!.kind === 'choose' && last!.branches.map(({ steps }) => steps[0])).toMatchObject([{ result: 'answered' }, { result: 'refused' }, { result: 'to-a-person' }, { result: 'not-booked' }, { result: 'booked' }, { result: 'cannot-go-on', state: 'failed' }])
  })
  test('may do what the workflow and its agents may do, and no more', () => {
    const text = one.policies['one-agent-message']!
    expect(text.match(/^permit .*$/gm)).toEqual([
      'permit (principal == Agent::"one-agent-message", action == Action::"list-invoices", resource);',
      'permit (principal == Agent::"one-agent-message", action in [Action::"get-invoice", Action::"list-refunds"], resource);',
      'permit (principal == Agent::"one-agent-message", action == Action::"get-invoice", resource);',
      'permit (principal == Agent::"one-agent-message", action == Action::"book-refund", resource);',
    ])
    const more = `permit (principal == Agent::"front-desk", action == Action::"book-refund", resource)
when { context.input.amount.lessThan(decimal("50.00")) };
permit (principal is Workflow, action == Action::"get-invoice", resource);
permit (principal == Agent::"nobody-here", action == Action::"book-refund", resource);
permit (principal in Role::"finance-lead", action == Action::"book-refund", resource);
forbid (principal, action == Action::"book-refund", resource) when { context.area == "sales" };`
    const added = made({ ...handover, policies: { ...handover.policies, more } }).package.policies
    // the condition stays, and what is allowed to others is not taken over
    expect(added['one-agent-message']!.replace(text.trimEnd(), '').trim()).toBe(`permit (principal == Agent::"one-agent-message", action == Action::"book-refund", resource)
when { context.input.amount.lessThan(decimal("50.00")) };`)
    // what is forbidden to everybody holds for it too
    expect(added.more).toBe(more)
  })
  test('is asked about its actions where the team was, so that people answer it', () => {
    expect(one.tests['above-the-limit']!.answers).toEqual([{ step: 'one-agent', by: 'role:finance-lead', answer: 'yes', after: '1h' }])
    expect(handover.tests['above-the-limit']!.answers![0]!.step).toBe('book')
  })
  test('does not take the name of an agent that is there', () => {
    const taken: AgentPackage = { ...handover, agents: { ...handover.agents, 'one-agent-message': { ...handover.agents['front-desk']!, id: 'one-agent-message' } } }
    expect(Object.keys(made(taken).package.agents)).toContain('one-agent-message-x')
  })
  test('has the work of each item, when the steps go through a list', async () => {
    const claims = agentOf(await template('side-by-side'), 'one-agent-claims')
    // 50 claims: 3 calls of a model each, and a read, a rule and an action for each of them
    expect([claims.max_model_calls, claims.max_tool_calls]).toEqual([300, 150])
  })
  test('without a budget for the case, it has that of all agents together, also for each round', () => {
    const { budget: _, ...withoutBudget } = flow.workflows.refund!
    expect(agentOf({ ...flow, workflows: { refund: withoutBudget } }).budget).toEqual({ money: { amount: '0.05', currency: 'EUR' } })
    const [read, ...rest] = withoutBudget.steps
    const twice: Workflow = { ...withoutBudget, steps: [{ id: 'three-times', title: 'Again', kind: 'repeat', until: 'false', max: 3, steps: [read!] }, ...rest] }
    expect(agentOf({ ...flow, workflows: { refund: twice } }).budget).toEqual({ money: { amount: '0.15', currency: 'EUR' } })
  })
  test('a case that can end without a result says so', () => {
    const [read, , look] = flow.workflows.refund!.steps
    const { on_failure: _, ...plain } = look as Extract<Step, { kind: 'read' }>
    expect(agentOf(withFlow({ steps: [read!, plain] })).output.properties.result).toMatchObject({ enum: ['no-end', 'cannot-go-on'] })
    const partly = withFlow({ steps: flow.workflows.refund!.steps.slice(0, 3) })
    expect(agentOf(partly).output.properties.result).toMatchObject({ enum: ['to-a-person', 'no-end', 'cannot-go-on'] })
  })
  test('a list that the workflow writes out fits into the output of the one agent, whichever item it is', () => {
    const written = withFlow({ output: { ways: ['card', 'cash'], lines: [{ no: 'a' }, { no: 'b', note: 'late' }] } })
    const { properties } = agentOf(written).output
    const output = properties.output as Extract<typeof properties.output, { type: 'object' }>
    expect(output.properties).toMatchObject({ ways: { type: 'array', items: { type: 'string', enum: ['card', 'cash'] } }, lines: { type: 'array', items: { type: 'object', properties: { no: { enum: ['a', 'b'] }, note: { enum: ['late'] } }, required: ['no'] } } })
  })
  test('another model did a part of the work: the comparison says it', () => {
    const cheap: AgentPackage = { ...handover, agents: { ...handover.agents, 'front-desk': { ...handover.agents['front-desk']!, model: 'small', budget: { money: { amount: '0.01', currency: 'EUR' } } } } }
    expect(made(cheap).notes).toEqual(['The one agent works with the model "main" alone. In the team, "small" did a part of the work.'])
    expect(made(handover).notes).toEqual([])
  })

  test('its models need the labels of every agent, and it answers as the agent with the most to spend', () => {
    const labelled: AgentPackage = { ...handover, agents: Object.fromEntries(Object.entries(handover.agents).map(([id, agent], index) => [id, { ...agent, model_labels: index === 0 ? ['eu'] : ['eu', `label-${index}`], temperature: index === 0 ? '0.2' : '1', budget: { money: { amount: index === 0 ? '9.00' : '0.01', currency: 'EUR' } } }])) }
    const one = Object.values(made(labelled).package.agents).at(-1)!
    expect(one.model_labels).toEqual(['eu', ...Object.keys(handover.agents).slice(1).map((_, index) => `label-${index + 1}`)])
    expect([one.temperature, one.top_p]).toEqual(['0.2', undefined])
    // and a supervisor that works alone needs those of its helpers
    const { 'case-lead': lead, purchases, ...rest } = supervisor.agents
    const alone = made({ ...supervisor, agents: { ...rest, 'case-lead': { ...lead!, model_labels: ['eu'], top_p: '0.9' }, purchases: { ...purchases!, model_labels: ['no-training', 'eu'], temperature: '1' } } }).package.agents['case-lead']!
    expect([alone.model_labels, alone.temperature, alone.top_p, alone.model]).toEqual([['eu', 'no-training'], undefined, '0.9', lead!.model])
    // nothing is written where nobody has said something
    for (const agent of Object.values(made(handover).package.agents)) for (const name of ['model_labels', 'temperature', 'top_p']) expect(agent).not.toHaveProperty(name)
    const many = (from: number) => Array.from({ length: 15 }, (_, index) => `label-${from + index}`)
    const tooMany: AgentPackage = { ...handover, agents: Object.fromEntries(Object.entries(handover.agents).map(([id, agent], index) => [id, { ...agent, model_labels: many(index * 15) }])) }
    expect(oneAgentOf(tooMany)).toMatchObject({ ok: false, leftOut: [{ code: 'too_long' }], message: expect.stringMatching(/^Together their models need \d+ labels, and one agent asks for at most 20\.$/) })
  })
})

test('one of the agents reads long lists in a short form, so the one agent does too, and nothing is said about its answer', () => {
  const [first, second] = Object.keys(handover.agents) as [string, string]
  const reads = (lists: Record<string, Agent['lists']>) => {
    const agents = Object.fromEntries(Object.entries(handover.agents).map(([id, agent]) => [id, { ...agent, ...(lists[id] && { lists: lists[id] }) }]))
    return Object.values(made({ ...handover, agents }).package.agents).at(-1)!
  }
  expect(reads({ [second]: { as: 'itself' } }).lists).toEqual({ as: 'itself' })
  expect(reads({ [first]: { tools: 'table', answer: 'table' }, [second]: { answer: 'json' } }).lists).toEqual({ tools: 'table' })
  for (const none of [{}, { [first]: { answer: 'table' as const } }]) expect(reads(none)).not.toHaveProperty('lists')
})

test('one of the agents calculates with code, so the one agent does too, with the largest limits', () => {
  const [first, second] = Object.keys(handover.agents) as [string, string]
  const calculates = (limits: Record<string, AgentPackage['agents'][string]['calculate']>) => {
    const agents = Object.fromEntries(Object.entries(handover.agents).map(([id, agent]) => [id, { ...agent, ...(limits[id] && { calculate: limits[id] }) }]))
    return Object.values(made({ ...handover, agents }).package.agents).at(-1)!
  }
  expect(calculates({ [first]: { seconds: 60 } }).calculate).toEqual({ seconds: 60 })
  expect(calculates({ [first]: { seconds: 60, memory_mb: 128 }, [second]: { seconds: 20, memory_mb: 512 } }).calculate).toEqual({ seconds: 60, memory_mb: 512 })
  // what one of them has without a limit of its own, all together have too
  expect(calculates({ [first]: { seconds: 60, memory_mb: 128 }, [second]: { seconds: 20 } }).calculate).toEqual({ seconds: 60 })
  expect(calculates({})).not.toHaveProperty('calculate')
})

test('one of the agents writes files, so the one agent does too, but not from the input of another agent', () => {
  const [first, second] = Object.keys(handover.agents) as [string, string]
  const writes = (files: Record<string, AgentPackage['agents'][string]['write_files']>) =>
    ({ ...handover, agents: Object.fromEntries(Object.entries(handover.agents).map(([id, agent]) => [id, { ...agent, ...(files[id] && { write_files: files[id] }) }])) })
  const written = (files: Parameters<typeof writes>[0]) => Object.values(made(writes(files)).package.agents).at(-1)!.write_files
  const letter = { template: 'claim.docx', name: 'Letter' }
  expect(written({ [first]: { kinds: ['docx'] }, [second]: { kinds: ['docx', 'csv'], templates: [letter], language: 'de' } })).toEqual({ kinds: ['docx', 'csv'], templates: [letter], language: 'de' })
  expect(written({})).toBeUndefined()
  expect(oneAgentOf(writes({ [second]: { templates: [{ ...letter, with: { order: '${input.order}' } }] } }))).toMatchObject({ ok: false, leftOut: [{ code: 'own_code' }], message: expect.stringContaining(`The agent "${second}" fills the template "claim.docx" from its own input`) })
  expect(oneAgentOf(writes({ [first]: { templates: [letter] }, [second]: { templates: [letter] } }))).toMatchObject({ ok: false, message: 'Several agents fill the template "claim.docx", each in its own way.' })
})

describe('a question to a person', () => {
  const ask: Step = {
    id: 'ask-desk', title: 'Ask the service team', kind: 'ask', to: 'role:service-lead', question: 'Who takes care of ${input.letterId}?', deadline: '24h', stand_in: 'role:service-head',
    form: [{ id: 'go_on', label: 'Go on?', kind: 'choice', required: true, options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] }],
  }
  const asked: PackageTest = { ...flow.tests['whole-invoice']!, id: 'asked', answers: [{ step: 'ask-desk', value: { go_on: 'yes' } }] }
  const { package: one } = made(withFlow({ steps: before(ask) }, { tests: { asked } }))

  test('is a tool that a person answers with the same form', () => {
    expect(one.agents['one-agent-refund']!.tools).toContain('rule:ask-desk')
    expect(one.rules['ask-desk']).toMatchObject({ decided_by: 'role:service-lead', output: { properties: { go_on: { enum: ['yes', 'no'] } } } })
    expect(one.agents['one-agent-refund']!.instructions).toContain('rule:ask-desk for the step "ask-desk"')
    expect(one.tests.asked!.answers).toEqual([{ step: 'one-agent', value: { go_on: 'yes' } }])
    expect(errorsOf(one)).toEqual([])
  })
  test('says nothing of the time that the program gives a person, and everything that a step gives on', () => {
    const order: Step = { id: 'order', title: 'Order it', kind: 'action', use: 'action:pay', with: { deadline: '${input.letterId}', parts: [{ timeout: 'long' }] }, timeout: '5m', retry: { attempts: 3 } } as never
    const { package: both } = made(withFlow({ steps: [...before({ ...ask, clock: 'working_days' } as Step), order] }, { tests: { asked } }))
    const said = both.agents['one-agent-refund']!.instructions
    expect(said).toContain('deadline: ${input.letterId}')
    expect(said).toContain('timeout: long')
    for (const words of ['working_days', '24h', 'service-head', '5m', 'attempts']) expect(said).not.toContain(words)
  })
  test('and does not take the name of a rule that is there', () => {
    const both = made(withFlow({ steps: before({ ...ask, id: 'refund-allowed' }) }, { tests: { asked } })).package
    expect(both.rules['refund-allowed']).toEqual(flow.rules['refund-allowed'])
    expect(both.rules['refund-allowed-x']).toMatchObject({ decided_by: 'role:service-lead' })
  })
})

describe('when it is not possible, it says why', () => {
  const reads = (count: number): Record<string, Read> => Object.fromEntries(Array.from({ length: count }, (_, index) => [`look-${index}`, { ...supervisor.reads['list-invoices']!, id: `look-${index}` }]))
  /** A supervisor whose helpers have so many tools of their own. */
  const crowd = (count: number): AgentPackage => {
    const more = reads(count)
    const tools = Object.keys(more).map((id) => `read:${id}`)
    const half = Math.ceil(count / 2)
    const helper = (id: string, own: string[]): Agent => ({ ...supervisor.agents[id]!, tools: own })
    return { ...supervisor, reads: { ...supervisor.reads, ...more }, agents: { ...supervisor.agents, 'customer-file': helper('customer-file', tools.slice(0, half)), purchases: helper('purchases', tools.slice(half)), 'money-back': helper('money-back', []) } }
  }
  const whyNot = (pkg: AgentPackage) => {
    const one = oneAgentOf(pkg)
    return one.ok ? 'possible' : [one.code, ...one.leftOut.map(({ code }) => code), one.message]
  }

  test('more tools than one agent can have', () => {
    expect(whyNot(crowd(100))).toBe('possible')
    expect(whyNot(crowd(101))).toEqual(['not_possible', 'too_many_tools', 'Together they use 101 tools, and one agent has at most 100.'])
  })
  test('longer instructions than one agent can have', () => {
    const wordy: AgentPackage = { ...handover, agents: Object.fromEntries(Object.entries(handover.agents).map(([id, agent]) => [id, { ...agent, instructions: 'word '.repeat(2_400) }])) }
    expect(whyNot(wordy)).toEqual(['not_possible', 'too_long', expect.stringMatching(/^Together their instructions have 3\d{4} characters, and one agent takes at most 20000\.$/)])
  })
  test('steps for which an agent has no tool', () => {
    expect(whyNot(withFlow({ steps: before({ id: 'rest', title: 'Rest', kind: 'wait', for: '1h' }) }))).toEqual(['not_possible', 'waits', 'The step "rest" waits for a time or for an event, and an agent has no tool for that.'])
    expect(whyNot(withFlow({ steps: before({ id: 'own', title: 'Own', kind: 'code', connection: 'ledgerly', function: 'sum', version: '1', output: { type: 'integer' } }) }))).toEqual(['not_possible', 'own_code', 'The step "own" calls the function "sum" of the company, and an agent has no tool for that.'])
  })
  test('budgets in several currencies', () => {
    const { budget: _, ...withoutBudget } = handover.workflows.message!
    const mixed: AgentPackage = { ...handover, workflows: { message: withoutBudget }, agents: { ...handover.agents, 'front-desk': { ...handover.agents['front-desk']!, budget: { money: { amount: '0.10', currency: 'USD' } } } } }
    expect(whyNot(mixed)).toEqual(['not_possible', 'budgets_differ', 'Its agents have budgets in several currencies. Write a "budget" for the whole workflow.'])
  })
  test('one workflow of two: the tests of the other one are compared', () => {
    const second: Workflow = { ...flow.workflows.refund!, id: 'second', steps: before({ id: 'rest', title: 'Rest', kind: 'wait', for: '1h' }) }
    const both = made({ ...flow, workflows: { ...flow.workflows, second }, tests: { ...flow.tests, waits: { ...flow.tests['whole-invoice']!, id: 'waits', workflow: 'second' } } })
    expect(both.leftOut).toEqual([{ workflow: 'second', code: 'waits', message: expect.any(String) }])
    expect(Object.keys(both.package.tests)).toEqual(Object.keys(flow.tests))
    expect(both.package.workflows.second).toBe(second)
  })
})

test('a team, and a workflow with one agent beside it: only the team is compared', () => {
  const small: PackageTest = { ...flow.tests['whole-invoice']!, id: 'small' }
  const both: AgentPackage = { ...supervisor, agents: { ...supervisor.agents, ...flow.agents }, workflows: { ...supervisor.workflows, small: { ...flow.workflows.refund!, id: 'small' } }, tests: { ...supervisor.tests, small: { ...small, workflow: 'small' } } }
  const { package: one } = made(both)
  expect(Object.keys(one.tests)).toEqual(Object.keys(supervisor.tests))
  expect(one.workflows.small).toBe(both.workflows.small)
  // and when only the other one has tests, nobody knows anything about the team
  expect(oneAgentOf({ ...both, tests: { small: both.tests.small! } })).toMatchObject({ ok: false, message: expect.stringContaining('No test starts a workflow in which several agents work') })
})

describe('when there is nothing to compare', () => {
  test('one agent does all the work', () => {
    const [read] = flow.workflows.refund!.steps
    expect(oneAgentOf(withFlow({ steps: [read!] }))).toMatchObject({ ok: false, code: 'one_agent_already', message: 'One agent does all the work already.' })
    expect(oneAgentOf(fixture('smallest'))).toMatchObject({ ok: false, code: 'one_agent_already' })
  })
  test('no test starts the team', () => {
    expect(oneAgentOf({ ...supervisor, tests: {} })).toMatchObject({ ok: false, code: 'one_agent_already', message: 'No test starts a workflow in which several agents work, so there is nothing to compare.' })
    const alone: PackageTest = { id: 'alone', title: 'Alone', agent: 'purchases', input: { customerId: 'cus-1', complaint: '' }, expect: { output: ['len(${output.fits}) == 0'] } }
    expect(oneAgentOf({ ...supervisor, tests: { alone } })).toMatchObject({ ok: false, code: 'one_agent_already' })
  })
})

describe('who works on a case', () => {
  test('agents of steps, their helpers, and those of workflows that a step starts', () => {
    expect(agentsAtWork(supervisor, 'goodwill')).toEqual(['case-lead', 'customer-file', 'purchases', 'money-back'])
    expect(agentsAtWork(supervisor, 'nothing')).toEqual([])
    const outer: Workflow = { ...flow.workflows.refund!, id: 'outer', steps: [{ id: 'start', title: 'Start', kind: 'workflow', workflow: 'message', with: {} }] }
    expect(agentsAtWork({ ...handover, workflows: { ...handover.workflows, outer } }, 'outer')).toEqual(['front-desk', 'finance-clerk'])
    // a workflow that starts itself is looked at once
    const round: Workflow = { ...outer, id: 'round', steps: [{ id: 'start', title: 'Start', kind: 'workflow', workflow: 'round', with: {} }] }
    expect(teamsOf({ ...handover, workflows: { round } })).toEqual([])
  })
  test('one agent is a team when it works on many items at the same time, and not when it does something again', () => {
    const [read] = flow.workflows.refund!.steps
    const items: Step = { id: 'items', title: 'Items', kind: 'each', items: '${input.letters}', at_once: 2, max: 5, steps: [{ id: 'if', title: 'If', kind: 'choose', branches: [{ id: 'yes', title: 'Yes', when: 'true', steps: [read!] }] }] }
    expect(teamsOf(withFlow({ steps: [items] }))).toEqual(['refund'])
    expect(teamsOf(withFlow({ steps: [{ id: 'again', title: 'Again', kind: 'repeat', until: 'true', max: 2, steps: [read!] }] }))).toEqual([])
    expect(teamsOf(flow)).toEqual([])
  })
})
