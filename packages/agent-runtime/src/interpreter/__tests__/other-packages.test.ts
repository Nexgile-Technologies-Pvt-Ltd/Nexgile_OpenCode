/** A step that starts a flow of another package (FLW-5): its release, its rights and its limits, and what comes back of it. */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ContentChecks } from '../../contracts/index.ts'
import { digestOfOther, MemoryGateway, MemoryWorkflows, type MemoryWorkflowsOptions, SystemSays } from '../../testing/index.ts'
import { fixtureWith, flow, packageWith, workflowFile } from './made-up.ts'
import { ask, asksExpert, CUSTOMER, EXPERT, EXPERT_INPUT, experts, HELPER, note, saying } from './two-packages.ts'

const EXPECTS = `
    expects:
      input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }
      output: { type: object, properties: { name: { type: string } }, required: [name] }
      changes: true`
const call = (more = '', range = '^3.2') => `- id: check
  title: Check
  kind: workflow
  package: credit-check
  release: ${range}
  workflow: check${EXPECTS.replaceAll('\n  ', '\n')}
  with: { customerId: "\${input.invoiceId}" }${more}`

const CHECK = `id: check
title: Check
time_zone: Europe/Berlin
case: { key: "\${input.customerId}" }
open_to: [refund]
triggers: []
input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }
steps:
  - { id: look, title: Look, kind: read, read: get-customer, with: { customerId: "\${input.customerId}" } }
  - { id: note, title: Note, kind: action, action: write-note, with: { customerId: "\${input.customerId}", note: "seen" }, on_failure: stop }
output: { name: "\${steps.look.output.name}", note: "\${steps.look.output.note}" }
deadline: 5d
`
const creditCheck = (version = '3.2.0', change = (text: string) => text): AgentPackage =>
  fixtureWith('credit-check', { 'agent-package.yaml': (text) => (version === '3.2.0' ? `${text}\n` : text.replace('3.2.0', version)), 'workflows/check.yaml': change(CHECK) })
const offer = (more?: string, range?: string): AgentPackage => flow(call(more, range), 'output: { got: "${steps.check.output}" }')

const gateway = (more: Record<string, unknown> = {}) =>
  new MemoryGateway({ reads: { 'get-customer': { run: ({ customerId }) => ({ customerId: customerId!, name: 'Ada', note: 'pays late' }) } }, actions: { 'write-note': { key: ['customerId'], run: () => ({}) } }, ...more })
const rig = (pkg = offer(), options: MemoryWorkflowsOptions = {}) => new MemoryWorkflows(pkg, { gateway: gateway(), others: [creditCheck()], ...options })
const INPUT = { invoiceId: 'C-1' }
const INNER = 'run-flow>check'

describe('a flow of another package', () => {
  test('runs on its own release, and only what the caller expects comes back', async () => {
    const workflows = rig()
    expect(await workflows.run('flow', INPUT)).toMatchObject({ result: 'done', output: { got: { name: 'Ada' } } })
    const inner = workflows.journal.runs.get(INNER)!
    expect(inner.start).toMatchObject({ workflow: 'check', level: 2, parentRunId: 'run-flow', startedBy: { kind: 'workflow', id: 'flow', package: 'refund' }, scope: { caseId: 'case-1', releaseDigest: digestOfOther(creditCheck()) } })
    expect(inner.result).toMatchObject({ output: { name: 'Ada', note: 'pays late' } })
    // every request of it comes with its own release
    expect((workflows.gateway as MemoryGateway).requests.map(({ scope: { releaseDigest }, tool }) => `${tool.id} ${releaseDigest}`)).toEqual(['get-customer sha256-made-up-credit-check-3.2.0', 'write-note sha256-made-up-credit-check-3.2.0'])
    // nothing of what it found stands in the record of the caller
    expect(JSON.stringify(workflows.record.of('run-flow'))).not.toContain('pays late')
  })

  test('the records of both name each other', async () => {
    const workflows = rig()
    await workflows.run('flow', INPUT)
    expect(workflows.record.of('run-flow', 'run.started')).toMatchObject([{ uses: [{ package: 'credit-check', range: '^3.2', version: '3.2.0', digest: digestOfOther(creditCheck()) }] }])
    const [inner] = workflows.record.of(INNER, 'run.started')
    expect(inner).toMatchObject({ startedBy: { kind: 'workflow', id: 'flow', package: 'refund' } })
    expect(inner).not.toHaveProperty('uses')
  })

  test('without an output in "expects" nothing comes back', async () => {
    const quiet = flow(call().replace(/\n {4}output: .*\n/, '\n'), 'output: { got: "${steps.check.output}" }')
    expect((await rig(quiet).run('flow', INPUT)).output).toEqual({})
  })

  test('a run without a call to another package asks nobody for releases', async () => {
    const workflows = rig(flow('- { id: it, title: It, kind: read, read: get-customer, with: { customerId: "C-1" } }'.replaceAll('get-customer', 'get-invoice').replace('customerId: "C-1"', 'invoiceId: "R-1"')), { gateway: new MemoryGateway({ reads: { 'get-invoice': { run: () => ({ invoiceId: 'R-1', amount: '1.00', status: 'paid' }) } } }) })
    await workflows.run('flow', INPUT)
    expect(workflows.record.of('run-flow', 'run.started')[0]).not.toHaveProperty('uses')
  })
})

describe('its release', () => {
  test('is chosen when the run begins, and stays when another one becomes active', async () => {
    const twice = flow(`${call()}\n- { id: rest, title: Rest, kind: wait, for: 1h, after: [check] }\n${call().replace('id: check', 'id: again').replace('kind:', 'after: [rest]\n  kind:')}`)
    const workflows = rig(twice, { others: [creditCheck('3.2.0')] })
    const run = await workflows.start('flow', INPUT)
    await workflows.play(run, async ({ others, journal }) => {
      if (journal.stepsOf(run).rest !== 'waiting' || others.size > 1) return false
      const [[digest, old]] = [...others] as [[string, AgentPackage]]
      others.clear()
      const next = creditCheck('3.3.0')
      others.set(digestOfOther(next), next).set(digest, old)
      return true
    })
    expect([...workflows.journal.runs.values()].map(({ start }) => start.scope.releaseDigest).filter((digest) => digest.includes('credit'))).toEqual(Array(2).fill('sha256-made-up-credit-check-3.2.0'))
  })

  test('one that is not there fails the step, and "on_failure" can answer', async () => {
    const without = rig(offer(), { others: [] })
    expect(await without.run('flow', INPUT)).toMatchObject({ result: 'failed', problem: { code: 'other_missing', message: 'No release of "credit-check" is active in this area.' } })
    expect(without.record.of('run-flow', 'run.started')).toMatchObject([{ uses: [{ package: 'credit-check', range: '^3.2', problem: 'No release of "credit-check" is active in this area.' }] }])
    expect(await rig(flow(call('\n  on_failure: continue')), { others: [creditCheck('4.0.0')] }).run('flow', INPUT)).toMatchObject({ result: 'done' })
  })

  test('one that gives something else than expected is not started', async () => {
    const differs = async (change: (text: string) => string) => (await rig(offer(), { others: [creditCheck('3.2.1', change)] }).run('flow', INPUT)).problem
    expect(await differs((text) => text.replace('[refund]', '[complaints]'))).toMatchObject({ code: 'other_differs', message: 'The owner of the workflow "check" of credit-check 3.2.1 does not let "refund" use it: "open_to" does not name it.' })
    expect(await differs((text) => text.replace('output: { name: "${steps.look.output.name}", ', 'output: { '))).toMatchObject({ code: 'other_differs' })
  })

  test('packages in a circle: the run ends before its first step', async () => {
    const back = creditCheck('3.2.0', (text) => text.replace('steps:\n', `steps:\n  - { id: back, title: Back, kind: workflow, package: refund, release: ^1, workflow: flow, expects: { input: { type: object, properties: {} }, changes: true }, with: {} }\n`))
    const refund = packageWith(workflowFile('flow', call(), 'open_to: [credit-check]'))
    const workflows = rig(refund, { others: [back, refund] })
    expect(await workflows.run('flow', INPUT)).toMatchObject({ result: 'failed', problem: { code: 'cannot_run', message: expect.stringContaining('use each other in a circle') } })
    expect(workflows.journal.steps.size).toBe(0)
  })
})

test('a run that stands too deep calls no other package', async () => {
  const workflows = rig()
  const { result, problem } = await workflows.play(await workflows.start('flow', INPUT, { level: 5 }))
  expect([result, problem]).toMatchObject(['failed', { code: 'too_deep' }])
  expect(workflows.journal.runs.size).toBe(1)
})

describe('what it does not pass on', () => {
  test('why it failed: the caller reads the code, and where the reason stands', async () => {
    const no = { 'get-customer': { run: () => { throw new SystemSays('refused', 'customer_locked', 'The customer Ada is locked because of a lawsuit.') } } }
    const { problem } = await rig(offer(), { gateway: gateway({ reads: no }) }).run('flow', INPUT)
    expect(problem).toMatchObject({ code: 'run_failed', message: `The run ${INNER} of "credit-check/check" ended as failed (customer_locked). Its own record says why.` })
  })

  test('its input is looked at with its own rules, its output with those of the caller', async () => {
    const asked: string[] = []
    const check: ContentChecks['check'] = async ({ place, release, about, value }) => {
      asked.push(`${place} ${release ?? about?.run}`)
      return { verdict: 'pass', value: value as never, found: [], marks: [], raisesApproval: false, gaps: [] }
    }
    await rig(offer(), { content: { check } }).run('flow', INPUT)
    expect(asked.filter((one) => one.startsWith('input'))).toEqual(Array(2).fill('input sha256-made-up-credit-check-3.2.0'))
    // the second one is the name under which people see the run in a list
    expect(asked.at(-1)).toBe('from_outside run-flow')
  })

  test('what its rules refuse never starts it, and the caller has it in its record', async () => {
    const check: ContentChecks['check'] = async ({ release, value }) =>
      release ? { verdict: 'refuse', value: value as never, found: [{ kind: 'iban', rule: 'refuse', count: 1, paths: ['/customerId'] }], marks: [], raisesApproval: false, gaps: [] } : { verdict: 'pass', value: value as never, found: [], marks: [], raisesApproval: false, gaps: [] }
    const workflows = rig(offer(), { content: { check } })
    expect(await workflows.run('flow', INPUT)).toMatchObject({ result: 'failed', problem: { code: 'content_refused' } })
    expect(workflows.journal.runs.has(INNER)).toBe(false)
    expect(workflows.record.of('run-flow', 'content.checked')).toMatchObject([{ step: 'check', place: 'input', verdict: 'refuse' }])
  })
})

const GOOD = { lead: [ask, { text: 'Fine.' }], expert: [note, { why: 'Pays in time.', secret: 'A lawsuit.' }] }
const ASKED = 'run-flow>assess/credit-check.expert/1'
const world = (scripts: Partial<typeof GOOD> | Record<string, unknown[]> = {}, options: MemoryWorkflowsOptions = {}, pkg = asksExpert()) => {
  const models = saying({ ...GOOD, ...scripts })
  const workflows = rig(pkg, { others: [experts()], models, ...options })
  const heard = () => models.requests.filter(({ instructions }) => instructions.includes('Work as lead.')).at(-1)!.messages.filter((message) => message.role === 'tool')
  return { workflows, models, heard, play: () => workflows.run('flow', INPUT) }
}

describe('a try', () => {
  const PINS = { steps: { 'check>look': { name: 'Pinned', note: 'pinned' } }, reads: { 'get-customer': { name: 'Pinned' } } }
  test('is one in the other package too, with nothing of what somebody pins for their own steps, and with its own model', async () => {
    const workflows = rig()
    const result = await workflows.play(await workflows.start('flow', INPUT, { trial: { model: 'small', pins: PINS } }))
    expect(result).toMatchObject({ result: 'done', output: { got: { name: 'Ada' } } })
    expect(workflows.journal.runs.get(INNER)!.start.trial).toEqual({})
    expect((workflows.gateway as MemoryGateway).requests.map(({ pinned }) => pinned)).toEqual([undefined, undefined])
    const real = rig()
    await real.run('flow', INPUT)
    expect(real.journal.runs.get(INNER)!.start.trial).toBeUndefined()
  })
})

describe('an agent of another package', () => {
  test('answers in a run of its own, and only what the caller expects comes back', async () => {
    const { workflows, models, heard, play } = world()
    expect(await play()).toMatchObject({ result: 'done', output: { got: { text: 'Fine.' } } })
    expect(workflows.journal.runs.get(ASKED)!.start).toMatchObject({ workflow: 'ask:expert', level: 2, parentRunId: 'run-flow', startedBy: { kind: 'workflow', id: 'flow', package: 'refund', agent: 'lead' }, scope: { releaseDigest: digestOfOther(experts()) } })
    expect(heard()).toMatchObject([{ name: 'expert', isError: false, text: expect.stringContaining('Pays in time.') }])
    expect(JSON.stringify([heard(), workflows.record.of('run-flow')])).not.toContain('lawsuit')
    // its tools are asked for by its own run, with its own release, and nobody above it is asked for a right of theirs
    const { requests } = workflows.gateway as MemoryGateway
    expect(requests.map(({ scope: { runId, releaseDigest }, tool, agentId, calledBy }) => [runId, releaseDigest, tool.id, agentId, calledBy])).toEqual(['get-customer', 'write-note'].map((tool) => [ASKED, digestOfOther(experts()), tool, 'expert', undefined]) as never)
    expect(models.requests.find(({ instructions }) => instructions.includes('Work as lead.'))!.tools).toMatchObject([{ name: 'expert' }])
    // the record of the one that asks has the call as that of a helper
    expect(workflows.record.of('run-flow', 'helper.asked')).toMatchObject([{ step: 'assess/credit-check.expert/1', helper: 'credit-check/expert', input: CUSTOMER, handsOver: [] }])
    expect(workflows.record.of('run-flow', 'step.finished').find(({ step }) => step === 'assess/credit-check.expert/1')).toMatchObject({ result: 'done', output: { why: 'Pays in time.' } })
  })

  test('goes on after a stop of the program at any step, and is asked once', async () => {
    let steps = 0
    for (; ; steps++) {
      let notes = 0
      const { workflows } = world({}, { gateway: gateway({ actions: { 'write-note': { key: ['customerId'], run: () => (notes++, {}) } } }) })
      const first = workflows.engine.stopAt(steps + 1, 'after')
      const { result, output } = await workflows.run('flow', INPUT)
      expect({ steps, result, output, runs: workflows.journal.runs.size, notes }).toEqual({ steps, result: 'done', output: { got: { text: 'Fine.' } }, runs: 2, notes: 1 })
      if (workflows.engine === first) break
    }
    expect(steps).toBeGreaterThan(20)
  }, 60_000)

  test('that fails is an answer: the one that asks hears where the reason stands, and that something may have happened', async () => {
    const { heard, play } = world({ expert: [note, { fails: 'filtered' }] })
    expect((await play()).result).toBe('done')
    expect(heard()).toMatchObject([{ isError: true }])
    expect(heard()[0]!.text).toContain('The helper failed (run_failed) and gave no answer. It may have changed something before that, and that stays done.')
    expect(heard()[0]!.text).toContain(`The run ${ASKED} of "credit-check/expert" ended as failed (filtered). Its own record says why.`)
  })

  test('is not there: the agent hears it, and its own work goes on', async () => {
    const { heard, play, workflows } = world({}, { others: [] })
    expect((await play()).result).toBe('done')
    const [{ isError, text }] = heard() as unknown as [{ isError: boolean; text: string }]
    expect(isError).toBe(true)
    expect(text).toContain('No release of "credit-check" is active in this area.')
    expect(text).toContain('It has changed nothing.')
    expect(workflows.journal.runs.size).toBe(1)
  })

  test('with an action of which nobody knows whether it happened ends the step of the agent that asked', async () => {
    const { play, models } = world({}, { gateway: gateway({ actions: { 'write-note': { key: ['customerId'], run: () => { throw new SystemSays('not_known', 'timeout') } } } }) })
    expect(await play()).toMatchObject({ result: 'failed', problem: { code: 'action_unknown', message: `An action of "credit-check/expert" was started, and its result is not known. A person has to look at the run ${ASKED} before the work goes on.` } })
    expect(models.requests.filter(({ instructions }) => instructions.includes('Work as lead.'))).toHaveLength(1)
  })

  test('takes from the budget of the step that asks, and keeps its own', async () => {
    const small = packageWith(workflowFile('flow', '- { id: assess, title: Assess, kind: agent, agent: lead, with: { customerId: "${input.invoiceId}" } }', 'budget: { money: { amount: "1.00", currency: USD } }'), ['agents/lead.yaml', EXPERT('lead', `mode: act\ntools: []\nteam: { helpers: [${HELPER}] }\n${EXPERT_INPUT}\noutput: { type: object, properties: { text: { type: string } }, required: [text] }`)])
    const { workflows, play } = world({}, {}, small)
    await play()
    const { start } = workflows.journal.runs.get(ASKED)!
    expect(start.budgets).toMatchObject([{ runId: 'run-flow', key: 'case@0', owner: 'The case, by the workflow "flow",', costUsd: '1.00' }, { runId: 'run-flow', key: 'assess', owner: 'The agent "lead" with its helpers', costUsd: '0.50' }])
  })

  test('is not done twice when the step begins once more: the action has the key of the same work', async () => {
    const pkg = asksExpert('', ', retry: { attempts: 2, wait: 1s, errors: any_error }')
    const { play, workflows } = world({ lead: [ask, { fails: 'bad_request' }, ask, { text: 'Fine.' }], expert: [note, { why: 'One.' }, note, { why: 'Two.' }] }, {}, pkg)
    expect((await play()).result).toBe('done')
    const again = workflows.journal.runs.get('run-flow>assess/attempt-2/credit-check.expert/1')!
    expect(again.start.repeats).toMatchObject({ runId: ASKED, origin: ASKED })
  })

  test('may have done something: the step of the one that asks is not begun anew after that, unless its file says so', async () => {
    const tries = { attempts: 3, wait: '1s' }
    const retried = async (expert: unknown[], retry: string) => {
      const { play, models } = world({ lead: [ask, { fails: 'unavailable' }, ask, { text: 'Fine.' }], expert: [...expert, note, { why: 'Two.' }] }, {}, asksExpert('', `, retry: { attempts: ${tries.attempts}, wait: ${tries.wait}${retry} }`))
      const { result } = await play()
      return [result, models.requests.filter(({ instructions }) => instructions.includes('Work as lead.')).length]
    }
    expect(await retried([note, { why: 'One.' }], '')).toEqual(['failed', 2])
    // it has failed, and may have done something before that
    expect(await retried([note, { fails: 'filtered' }], '')).toEqual(['failed', 2])
    expect(await retried([note, { why: 'One.' }], ', errors: any_error')).toEqual(['done', 4])
  })

  test('a try or a stop of the agent that asks is known to it, and nobody asks an agent that is too deep', async () => {
    const { workflows } = world()
    const deep = await workflows.play(await workflows.start('flow', INPUT, { level: 5 }))
    expect(deep.result).toBe('done')
    expect(workflows.record.of('run-flow', 'step.finished').find(({ step }) => step.startsWith('assess/'))).toMatchObject({ result: 'failed', problem: { code: 'too_deep' } })
  })
})
