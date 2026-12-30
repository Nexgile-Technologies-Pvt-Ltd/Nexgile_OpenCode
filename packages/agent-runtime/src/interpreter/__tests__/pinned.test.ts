/**
 * A try with pinned answers (FLW-10), in memory: a step whose answer is pinned is not done, and everything else is as without it. What the gateway
 * does with the answer of a system stands in `../../gateway/__tests__/pinned.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { type AgentPackage, walkSteps } from '@nexgile/agent-spec/schema'
import { mayBePinned, problemOfPin } from '@nexgile/agent-spec/studio-link'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows } from '../../testing/index.ts'
import type { InterpreterServices, Pins } from '../index.ts'
import { flow, packageWith, workflowFile } from './made-up.ts'
import { madeUpWorkflow, outsideOf, reactOf, RUN, start as startOf } from './random-workflows.ts'

const LOOK = '- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }'
const paid = (amount: string) => ({ invoiceId: 'R-1', amount, status: 'paid' })

function worldOf(pkg: AgentPackage) {
  const gateway = new MemoryGateway({ reads: { 'get-invoice': { run: () => paid('120.00') } }, actions: { 'book-refund': { run: () => ({ refundId: 'b-1' }) } } })
  return { gateway, workflows: new MemoryWorkflows(pkg, { gateway }) }
}
async function tried(pkg: AgentPackage, pins: Partial<Pins>, input: JsonObject = { invoiceId: 'R-1' }) {
  const { gateway, workflows } = worldOf(pkg)
  const runId = await workflows.start('flow', input, { trial: { pins: { steps: {}, reads: {}, ...pins } } })
  const run = await workflows.play(runId)
  return { gateway, workflows, runId, run, asked: gateway.requests.map(({ requestKey }) => requestKey) }
}

describe('a step whose answer is pinned', () => {
  const OUTPUT = 'output: { total: "${steps.look.output.amount}", sum: "${steps.sum.output.sum}" }'
  const SUM = '- { id: sum, title: Sum, kind: data, results: { sum: "${steps.look.output.amount} + 1" } }'

  test('is not done: what comes after it goes on with that answer, and the record says first what is pinned', async () => {
    const { run, runId, asked, workflows } = await tried(flow(`${LOOK}\n${SUM}`, OUTPUT), { steps: { look: paid('55.00') } })
    expect(run).toMatchObject({ result: 'done', output: { total: '55.00', sum: '56.00' } })
    expect(asked).toEqual([])
    expect(workflows.record.of(runId).map((event) => [event.type, 'step' in event ? event.step : null])).toEqual([['run.started', null], ['answers.pinned', null], ['step.finished', 'look'], ['step.started', 'sum'], ['step.finished', 'sum'], ['run.finished', null]])
    expect(workflows.record.of(runId, 'answers.pinned')).toEqual([{ type: 'answers.pinned', v: 1, steps: ['look'], reads: [] }])
  })

  test('is left out all the same when its condition does not hold', async () => {
    const { workflows, run, runId } = await tried(flow(LOOK.replace('kind: read', 'when: "${input.invoiceId} == \'x\'", kind: read')), { steps: { look: paid('55.00') } })
    expect(run.result).toBe('done')
    expect(workflows.journal.stepsOf(runId)).toEqual({ look: 'skipped' })
  })

  test('is pinned in its own round alone', async () => {
    const pkg = flow(`- { id: all, title: All, kind: each, items: "\${input.list}", max: 5, at_once: 1, output: { total: "\${steps.look.output.amount}" }, steps: [{ id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }] }`, 'output: { all: "${steps.all.output}" }')
    const { run, asked } = await tried(pkg, { steps: { 'look/1': paid('55.00') } }, { list: ['a', 'b', 'c'] })
    expect([run.output, asked.toSorted()]).toEqual([{ all: [{ total: '55.00' }, { total: '120.00' }, { total: '120.00' }] }, ['look/2', 'look/3']])
    // the whole loop
    const whole = await tried(pkg, { steps: { all: [{ total: '1.00' }] } }, { list: ['a', 'b', 'c'] })
    expect([whole.run.output, whole.asked]).toEqual([{ all: [{ total: '1.00' }] }, []])
  })

  test('holds in the run that another step starts, and only in that one', async () => {
    const inner = (id: string) => `- { id: ${id}, title: Inside, kind: workflow, workflow: inside, with: { invoiceId: "\${input.invoiceId}" } }`
    const pkg = packageWith(workflowFile('flow', `${inner('one')}\n${inner('other')}`, 'output: { one: "${steps.one.output.total}", other: "${steps.other.output.total}" }'), workflowFile('inside', LOOK, 'output: { total: "${steps.look.output.amount}" }'))
    const { run, runId, asked, workflows } = await tried(pkg, { steps: { 'one>look': paid('55.00') }, reads: { 'list-invoices': [] } })
    expect([run.output, asked]).toEqual([{ one: '55.00', other: '120.00' }, ['look']])
    const said = [runId, `${runId}>one`, `${runId}>other`].map((id) => workflows.record.of(id, 'answers.pinned')[0])
    expect(said).toMatchObject([{ steps: ['one>look'], reads: ['list-invoices'] }, { steps: ['look'], reads: ['list-invoices'] }, { steps: [], reads: ['list-invoices'] }])
  })

  test('too large for a step, or refused by the checks of the content, it fails like any other answer', async () => {
    const { run } = await tried(flow(LOOK), { steps: { look: { ...paid('55.00'), description: 'x'.repeat(21_000_000) } } })
    expect(run).toMatchObject({ result: 'failed', problem: { details: { step: 'look' } } })
  })
})

test('each request to a system brings the pinned answers of the reads along, and a run that is no try has none', async () => {
  const pkg = flow(`${LOOK}\n- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: "\${input.invoiceId}", amount: "1.00" }, on_failure: stop }`)
  const reads = { 'get-invoice': paid('55.00') }
  expect((await tried(pkg, { reads })).gateway.requests.map(({ tool, pinned }) => [tool.id, pinned as Json])).toEqual([['get-invoice', reads], ['book-refund', reads]])
  const { workflows, gateway } = worldOf(pkg)
  await workflows.play(await workflows.start('flow', { invoiceId: 'R-1' }))
  expect(gateway.requests.map((request) => 'pinned' in request)).toEqual([false, false])
})

test('300 made-up workflows: with the answers that some of its steps have given pinned, each comes to the same end, and these steps are not done', async () => {
  let pinned = 0
  for (let seed = 0; seed < 300; seed++) {
    const made = madeUpWorkflow(60_000 + seed, { most: 14 })
    // both are tries: only then is nothing kept in a knowledge base, whatever the step would meet there
    const tries: InterpreterServices['tries'] = { isForTests: async () => true, takeKept: async () => {}, keepTold: async () => {}, stepsOf: async () => [] }
    const first = new MemoryWorkflows(made.pkg, { ...outsideOf(made), tries })
    const before = await first.play(await startOf(first, { trial: {} }), reactOf(made))
    const kinds = new Map<string, Parameters<typeof mayBePinned>[0]>()
    walkSteps(made.workflow, (step) => void kinds.set(step.id, step))
    const rows = [...first.journal.steps.values()].filter(({ runId, id, state }, at) => runId === RUN && state === 'done' && mayBePinned(kinds.get(id)!) && (seed + at) % 2 === 0)
    const steps = Object.fromEntries(rows.map(({ key, output }) => [key, output]))
    for (const [step, output] of Object.entries(steps)) expect([seed, step, problemOfPin(made.pkg, 'flow', { step, output })]).toEqual([seed, step, null])
    const again = new MemoryWorkflows(made.pkg, { ...outsideOf(made), tries })
    const { result, problem, output } = await again.play(await startOf(again, { trial: { pins: { steps, reads: {} } } }), reactOf(made))
    expect({ seed, result, problem, output }).toEqual({ seed, result: before.result, problem: before.problem, output: before.output })
    const begun = again.record.of(RUN, 'step.started').map(({ step }) => step)
    expect([seed, begun.filter((step) => step in steps)]).toEqual([seed, []])
    pinned += again.record.of(RUN, 'step.finished').filter(({ step }) => step in steps).length
  }
  expect(pinned).toBeGreaterThan(300)
}, 60_000)
