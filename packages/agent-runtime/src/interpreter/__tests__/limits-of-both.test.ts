/**
 * Two packages, and each kind of limit in both directions (FLW-5): whoever calls cannot get past a limit of the called package, and the called
 * package cannot get past one of whoever calls. The limits of an amount for a day stand in `security/others.integration.ts`, the budgets of an area
 * in `budgets/__tests__/across.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Stop, Stops } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions } from '../../testing/index.ts'
import { fixtureWith, flow } from './made-up.ts'
import { ask, asksExpert, EXPERT, EXPERT_INPUT, experts, note, saying } from './two-packages.ts'

const INPUT = { invoiceId: 'C-1' }
const INNER = 'run-flow>check'
const EXPECTS = 'expects: { input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }, changes: true }'
const CALL = `- { id: check, title: Check, kind: workflow, package: credit-check, release: ^3.2, workflow: check, ${EXPECTS}, with: { customerId: "\${input.invoiceId}" } }`
const ASK = '- { id: ask, title: Ask, kind: ask, to: "role:finance-lead", question: "May they?", form: [{ id: may, label: May, kind: text }], deadline: 1d }'
const EXPERT_AT_WORK = '- { id: work, title: Work, kind: agent, agent: expert, with: { customerId: "${input.customerId}" } }'
const check = (steps: string, more = 'deadline: 5d'): string => `id: check
title: Check
time_zone: Europe/Berlin
case: { key: "\${input.customerId}" }
open_to: [refund]
triggers: []
${EXPERT_INPUT}
steps:
${steps.replace(/^/gm, '  ')}
${more}
`
const called = (steps: string, more?: string, files: Parameters<typeof fixtureWith>[1] = {}): AgentPackage =>
  fixtureWith('credit-check', { 'agent-package.yaml': (text) => `${text}\n`, 'workflows/check.yaml': check(steps, more), ...files })
const expert = (more = '') => ({ 'agents/expert.yaml': `${EXPERT('expert', `mode: act\ntools: [read:get-customer, action:write-note]\n${EXPERT_INPUT}\noutput: { type: object, properties: { why: { type: string } }, required: [why] }`)}${more}` })

const written: string[] = []
const gateway = (more: ConstructorParameters<typeof MemoryGateway>[0] = {}) => {
  written.length = 0
  return new MemoryGateway({
    reads: { 'get-customer': { run: ({ customerId }) => ({ customerId: customerId!, name: 'Ada', note: 'pays late' }) } },
    actions: { 'write-note': { key: ['customerId'], run: ({ note: text }) => (written.push(String(text)), {}) } }, ...more,
  })
}
const rig = (pkg: AgentPackage, other: AgentPackage, options: MemoryWorkflowsOptions = {}) => new MemoryWorkflows(pkg, { gateway: gateway(options.stops && { stops: options.stops }), others: [other], ...options })
const problemsOf = (workflows: MemoryWorkflows, runId: string) => workflows.record.of(runId, 'step.finished').flatMap(({ step, problem }) => (problem ? [[step, problem.code, problem.message]] : []))

describe('time', () => {
  test('the deadline of the caller ends the called flow too: its question is gone, and nothing of it goes on', async () => {
    const workflows = rig(flow(CALL, 'deadline: 2h'), called(ASK))
    expect(await workflows.run('flow', INPUT)).toMatchObject({ result: 'overdue' })
    expect(workflows.resultOf(INNER).result).toBe('canceled')
    expect(workflows.questions.open).toEqual([])
  })

  test('the deadline of the called flow ends it, however much time the caller has, and the caller can answer it', async () => {
    const workflows = rig(flow(CALL.replace(/ }$/, ', on_failure: { steps: [{ id: late, title: Late, kind: end, result: by-hand }], then: stop } }'), 'deadline: 9d'), called(ASK, 'deadline: 2h'))
    const begun = workflows.clock.now().getTime()
    expect(await workflows.run('flow', INPUT)).toMatchObject({ result: 'done' })
    expect(workflows.resultOf(INNER).result).toBe('overdue')
    expect(problemsOf(workflows, 'run-flow')).toEqual([['check', 'run_overdue', expect.stringContaining('credit-check/check')]])
    expect(workflows.clock.now().getTime() - begun).toBeLessThan(3 * 3_600_000)
  })
})

describe('the money and the calls of models', () => {
  const prices = { prices: { input: '10', output: '20' } }
  const WORK = [note, { why: 'Pays in time.' }]
  const cost = async (caller: AgentPackage, other: AgentPackage, scripts = { lead: [], expert: WORK } as Parameters<typeof saying>[0]) => {
    const models = saying(scripts, prices)
    const workflows = rig(caller, other, { models })
    return { result: await workflows.run('flow', INPUT), workflows, models }
  }
  const budget = (amount: string) => `budget: { money: { amount: "${amount}", currency: USD } }`

  test('what one case of the caller may cost holds in the called flow, and the other way round', async () => {
    const other = called(EXPERT_AT_WORK, 'deadline: 5d', expert())
    expect((await cost(flow(CALL, budget('5.00')), other)).result.result).toBe('done')
    // the caller has less than one call can cost
    const poor = await cost(flow(CALL, budget('0.02')), other)
    expect(problemsOf(poor.workflows, INNER)).toEqual([['work', 'budget_reached', expect.stringContaining('The case, by the workflow "flow", may cost 0.02 US dollars.')]])
    expect(poor.models.requests).toEqual([])
    expect(written).toEqual([])
    // the called flow has less, and the caller hears nothing of its amounts
    const own = await cost(flow(CALL, budget('5.00')), called(EXPERT_AT_WORK, `deadline: 5d\n${budget('0.02')}`, expert()))
    expect(problemsOf(own.workflows, INNER)).toEqual([['work', 'budget_reached', expect.stringContaining('may cost 0.02 US dollars.')]])
    expect(own.result).toMatchObject({ result: 'failed', problem: { code: 'run_failed' } })
    expect(own.result.problem!.message).not.toContain('0.02')
  })

  test('an agent that is asked by one of another package has the budget of its own package, and no more', async () => {
    const script = () => ({ lead: [ask, { text: 'Fine.' }], expert: WORK })
    const fine = await cost(asksExpert(), experts(), script())
    expect(fine.result.result).toBe('done')
    // the other package gives its agent next to nothing
    const small = await cost(asksExpert(), experts('3.2.0', (text) => text.replace('amount: "0.50"', 'amount: "0.02"')), script())
    expect(small.models.requests.filter(({ instructions }) => instructions.includes('Work as expert.'))).toEqual([])
    expect(small.result.result).toBe('done')
    expect(written).toEqual([])
  })
})

describe('a stop by a person', () => {
  const stopOf = (covers: 'agent' | 'workflow', id: string): Stop => ({ stopId: 's-1', covers, id, form: 'pause', allowsReserve: false, reason: 'Look first.', by: 'lea', at: '2027-01-04T08:00:00.000Z' })
  test('of an agent of the called package holds its work, and the caller waits', async () => {
    let held = 0
    let isStopped = true
    const stops: Stops = { covering: async ({ agentId }) => (isStopped && agentId === 'expert' ? stopOf('agent', 'expert') : null) }
    const workflows = rig(flow(CALL), called(EXPERT_AT_WORK, 'deadline: 5d', expert()), { stops, models: saying({ lead: [], expert: [note, { why: 'Yes.' }] }) })
    const result = await workflows.run('flow', INPUT, async () => {
      held++
      expect(written).toEqual([])
      isStopped = held < 2
      return false
    })
    expect(held).toBeGreaterThan(0)
    expect(result.result).toBe('done')
    expect(written).toEqual(['seen'])
  })
})
