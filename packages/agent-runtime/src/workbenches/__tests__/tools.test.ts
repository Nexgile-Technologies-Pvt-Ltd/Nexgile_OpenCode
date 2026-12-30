/** TOL-4: the tools of a workbench as steps of a run that waits, is stopped, dies and goes on. The desk here is made up; the real one has tests with real boxes. */
import { describe, expect, test } from 'bun:test'
import type { Workbench } from '@nexgile/agent-spec/schema'
import { type Kept, nothingKept, ProcessStopped, TestContext } from '../../agent-step/__tests__/support.ts'
import { approvalSignal, type JsonObject, LONGEST_BUSY_MS, questionSignal } from '../../contracts/index.ts'
import type { BenchCallOf, DidOnBench } from '../desk.ts'
import { WorkbenchGone, workbenchTools } from '../tools.ts'
import { benchSignal } from '../words.ts'

const OF = { image: 'node', keep: '14d', ask: { to: 'role:lead', deadline: '1d' } } as Workbench
const SCOPE = { areaId: 'finance', runId: 'run-1', caseId: 'case-1' } as never
const over = (text = 'Done.', more: object = {}): DidOnBench => ({ is: 'over', text, isError: false, receipt: null, files: [], ms: 5, ...more })

function rig(says: DidOnBench[], { kept = nothingKept(), until = null, stop = null }: { kept?: Kept; until?: Date | null; stop?: ConstructorParameters<typeof TestContext>[1] } = {}) {
  const calls: BenchCallOf[] = []
  const told: string[] = []
  const ctx = new TestContext(kept, stop)
  const tools = workbenchTools({
    ctx, scope: SCOPE, step: 'deliver', actor: { kind: 'agent', id: 'clerk' } as never, of: OF, git: null, begins: {} as never, until,
    desk: { act: (call) => (calls.push(call), Promise.resolve(says[Math.min(calls.length - 1, says.length - 1)]!)), sent: () => Promise.resolve({ text: '' }) },
    waits: () => (told.push('waits'), Promise.resolve()), works: () => (told.push('works'), Promise.resolve()),
  })
  const use = (name: string, given: JsonObject) => tools.find((one) => one.name === name)!.call('deliver/call-1', given)
  return { ctx, calls, told, use, tools }
}
const run = { command: 'npm test' }

describe('a tool of a workbench', () => {
  test('gives what the desk says, with the receipt under which the output is kept', async () => {
    const { use, calls } = rig([over('It ran.', { receipt: 'run-1/deliver/call-1' })])
    expect(await use('run', run)).toMatchObject({ kind: 'told', text: 'It ran.', isError: false, receipt: 'run-1/deliver/call-1', ms: 5 })
    expect(calls).toMatchObject([{ key: 'deliver/call-1', step: 'deliver', wanted: { do: 'run', command: 'npm test' } }])
  })

  test('asks for the same act again while the command runs, under the same key', async () => {
    const { use, calls } = rig([{ is: 'runs', ms: 1 }, { is: 'runs', ms: 1 }, over()])
    expect(await use('run', run)).toMatchObject({ text: 'Done.', ms: 7 })
    expect(new Set(calls.map(({ key }) => key))).toEqual(new Set(['deliver/call-1']))
  })

  test('after its process has died, does not run what was answered already', async () => {
    const kept = nothingKept()
    const first = rig([{ is: 'runs', ms: 1 }], { kept, stop: { after: 1, result: 'kept' } })
    expect(await first.use('run', run).catch((error: unknown) => error)).toBeInstanceOf(ProcessStopped)
    const second = rig([over()], { kept })
    expect(await second.use('run', run)).toMatchObject({ text: 'Done.', ms: 6 })
    expect([first.calls.length, second.calls.length]).toEqual([1, 1])
  })

  test('waits for the answer about a package, and hands on which question it was, not what was said', async () => {
    const kept = nothingKept()
    kept.signals.set(approvalSignal('approval-1'), [{ decision: 'approved' }])
    const { use, calls, told, ctx } = rig([{ is: 'asks', approvalId: 'approval-1', ms: 0 }, over('You may load it.')], { kept })
    expect(await use('ask_for_package', { from: 'npm', name: 'left-pad', why: 'For the test.' })).toMatchObject({ text: 'You may load it.' })
    expect(ctx.waits).toEqual([approvalSignal('approval-1')])
    expect(told).toEqual(['waits', 'works'])
    expect(calls[1]).toMatchObject({ approvalId: 'approval-1' })
    expect(JSON.stringify(calls[1])).not.toContain('approved')
  })

  test('goes on without a package when nobody decides before the time of the run is over', async () => {
    const { use, calls } = rig([{ is: 'asks', approvalId: 'approval-1', ms: 0 }], { until: new Date('2027-01-04T10:00:00Z') })
    expect(await use('ask_for_package', { from: 'npm', name: 'left-pad', why: 'For the test.' })).toMatchObject({ isError: true, text: expect.stringContaining('Go on without this package') })
    expect(calls.length).toBe(1)
  })

  test('waits while a person works on the workbench, and looks by itself when the word was lost', async () => {
    const { use, told, ctx } = rig([{ is: 'taken', ms: 0 }, { is: 'taken', ms: 0 }, over()])
    expect(await use('run', run)).toMatchObject({ text: 'Done.' })
    expect(ctx.waits).toEqual([benchSignal('deliver'), benchSignal('deliver')])
    expect(told).toEqual(['waits', 'works', 'waits', 'works'])
    expect(ctx.now().toISOString()).toBe('2027-01-04T09:10:00.000Z')
  })

  test('after a restore, waits for the operator, and asks the desk again', async () => {
    const kept = nothingKept()
    kept.signals.set(questionSignal('question-1'), [{ answered: true }])
    const { use, calls } = rig([{ is: 'operators', questionId: 'question-1', ms: 0 }, over()], { kept })
    expect(await use('run', run)).toMatchObject({ text: 'Done.' })
    expect(calls.length).toBe(2)
  })

  test('when every workbench is taken, waits long; when the service is away, not so long; and then the step fails with a code', async () => {
    const busy = rig([{ is: 'later', why: 'busy', message: 'All 8 boxes are taken.', ms: 0 }])
    const failed = await busy.use('run', run).catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(WorkbenchGone)
    expect(failed).toMatchObject({ code: 'no_workbench', says: expect.stringContaining('No workbench was free') })
    const waited = busy.ctx.sleeps.reduce((sum, ms) => sum + ms, 0)
    expect(waited).toBeGreaterThanOrEqual(LONGEST_BUSY_MS)

    const away = rig([{ is: 'later', why: 'away', message: 'Nobody answers.', ms: 0 }])
    expect(await away.use('run', run).catch((error: unknown) => error)).toMatchObject({ code: 'no_workbench', says: expect.stringContaining('does not answer') })
    expect(away.ctx.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(waited)
  })

  test('a workbench that cannot be there fails the step, and the model does not get to talk about it', async () => {
    expect(await rig([{ is: 'failed', code: 'data_deleted', message: 'The folder is gone.', ms: 0 }]).use('run', run).catch((error: unknown) => error)).toMatchObject({ name: 'WorkbenchGone', code: 'data_deleted' })
  })

  test('nothing waits longer than the run has time', async () => {
    const until = new Date('2027-01-04T09:00:30Z')
    for (const did of [{ is: 'taken', ms: 0 }, { is: 'later', why: 'busy', message: 'x', ms: 0 }] as DidOnBench[]) {
      const { use, ctx } = rig([did], { until })
      expect(await use('run', run)).toMatchObject({ isError: true, text: expect.stringContaining('The time of the run was over') })
      expect(ctx.now()).toEqual(until)
    }
  })
})

test('nobody can be asked: there is no tool for it, and every tool has a schema that lets nothing else in', () => {
  const { tools } = rig([over()])
  expect(tools.map(({ name }) => name)).toContain('ask_for_package')
  for (const { input } of tools) expect(input).toMatchObject({ type: 'object', additionalProperties: false })
})
