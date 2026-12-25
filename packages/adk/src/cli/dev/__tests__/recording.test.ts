import { describe, expect, test } from 'bun:test'
import { MISFIT, type RecordedRun, type Recording } from '@nexgile/agent-spec/recording'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { settingsToRecord } from '../recording.ts'
import { difference, settingsOfReplay } from '../replay.ts'
import type { Event } from '../runs.ts'
import type { DevFile } from '../settings.ts'
import { Traces, type Trace } from '../traces.ts'

const step = (name: string, more: Partial<RecordedRun['steps'][number]> = {}) => ({ step: name, result: 'done', problem: null, output: null, ...more })
const file = (value: DevFile['value']): DevFile => ({ name: 'x', value, findings: [], state: '', findingFor: () => null })

describe('what a replay is compared with', () => {
  const then = { steps: [step('read', { output: { amount: '9' } }), step('left'), step('right'), step('book'), step('book')], result: 'done', output: { id: 1, more: null } }
  const now = (change: (run: typeof then) => void) => {
    const run = structuredClone(then)
    change(run)
    return difference(then, run)
  }

  test('steps beside each other may end in another order, and the fields of an output may come in another one', () => {
    expect(now(() => {})).toBeNull()
    expect(now((run) => void run.steps.splice(1, 2, step('right'), step('left')))).toBeNull()
    expect(now((run) => (run.output = { more: null, id: 1 }))).toBeNull()
  })

  test('the first step that is another one is named, with what is different', () => {
    expect(now((run) => (run.steps[3] = step('book', { result: 'failed', problem: 'refused' })))).toBe('First at the step book: it is failed now, and was done then.')
    expect(now((run) => (run.steps[0]!.output = { amount: '10' }))).toBe('First at the step read: it has another output now.')
    expect(now((run) => void run.steps.splice(4, 1))).toBe('First at the step book (2): it was done then, and did not run now.')
    expect(now((run) => void run.steps.push(step('tell')))).toBe('The step tell ran now, and did not then.')
    expect(now((run) => (run.result = 'overdue'))).toBe('It is overdue now, and was done then.')
    expect(now((run) => (run.output = { id: 2, more: null }))).toBe('It has another output now.')
    const failed = { ...then, steps: [step('book', { result: 'failed', problem: 'refused' })] }
    expect(difference(failed, { ...failed, steps: [step('book', { result: 'failed', problem: 'timeout' })] })).toBe('First at the step book: it failed for another reason now.')
  })
})

describe('the trace of a run', () => {
  const people: Record<string, string> = { p1: 'developer@localhost', p2: 'colleague@localhost' }
  const at = '2026-12-25T09:04:12.106Z'
  const outer = { id: 'r1', name: 'INV-1', workflow: 'refund', parent: null, at }
  const inner = { id: 'r2', name: 'INV-1/1', workflow: 'look-again', parent: 'r1', at }
  const inside = { id: 'r3', name: 'INV-1/1/1', workflow: 'tell', parent: 'r2', at }
  /** As the Runtime writes it down. */
  const nameOf = (id: string) => ({ r2: 'once/3/look-again', r3: 'once/3/look-again/more/tell' })[id]!
  const start = (kind: string, id = 'x'): Event => ({ type: 'run.started', startedBy: { kind, id } })

  test('has what its steps, its people and the runs inside it did, and is told when the outer one ends', () => {
    const ended: Trace[] = []
    const traces = new Traces((id) => people[id]!, nameOf, (trace) => ended.push(trace))
    traces.hear(outer, start('person', 'p1'), null)
    traces.hear(outer, { type: 'approval.decided', decisions: [{ person: 'p2', answer: 'yes', reason: null, wanted: null, at: 'x' }, { person: 'p1', answer: 'no', reason: 'late', wanted: { amount: '1' }, at: 'x' }] }, 'book')
    traces.hear(inner, start('workflow', 'refund'), null)
    traces.hear(inner, { type: 'question.answered', result: 'answered', person: 'p1', answer: { note: 'x' } }, 'sure')
    traces.hear(inner, { type: 'question.answered', result: 'over', person: null, answer: null }, 'sure')
    traces.hear(inner, { type: 'step.finished', result: 'failed', problem: { code: 'no_answer', message: `At once: ${MISFIT} At the step x.` }, output: null }, 'sure')
    traces.hear(inside, start('workflow', 'look-again'), null)
    traces.hear(inside, { type: 'step.finished', result: 'done', output: { note: 'x' } }, 'say/back-1')
    expect(traces.open()).toEqual(['INV-1'])
    traces.hear(inner, { type: 'run.finished', result: 'done', output: 1 }, null)
    expect(ended).toEqual([])
    traces.hear(outer, { type: 'run.finished', result: 'done', output: { id: 1 }, problem: null }, null)
    expect(ended).toEqual([{
      id: 'r1', name: 'INV-1', workflow: 'refund', inner: [{ name: 'once/3/look-again', id: 'r2', at }, { name: 'once/3/look-again/more/tell', id: 'r3', at }], startedBy: 'developer@localhost',
      people: [
        { step: 'book', about: 'approval', decisions: [{ by: 'colleague@localhost', answer: 'yes', reason: null, wanted: null }, { by: 'developer@localhost', answer: 'no', reason: 'late', wanted: { amount: '1' } }] },
        { step: 'once/3/look-again/sure', about: 'question', by: 'developer@localhost', answer: { note: 'x' } },
        { step: 'once/3/look-again/sure', about: 'question', by: null, answer: null },
      ],
      steps: [{ step: 'once/3/look-again/sure', result: 'failed', problem: 'no_answer', output: null }, { step: 'once/3/look-again/more/tell/say/back-1', result: 'done', problem: null, output: { note: 'x' } }], result: 'done', output: { id: 1 }, misfit: 'At the step x.',
    }])
    expect(traces.open()).toEqual([])
    expect([traces.traceOf('r2'), traces.traceOf('r3'), traces.nameOf('r2', 'a'), traces.nameOf('r1', 'a')]).toEqual([ended[0], ended[0], 'once/3/look-again/a', 'a'])
  })

  test('ends with the first end: what a person lets go again after it, nobody can play again', () => {
    const ended: string[] = []
    const traces = new Traces((id) => people[id]!, nameOf, ({ result }) => ended.push(result))
    traces.hear(outer, start('person', 'p1'), null)
    traces.hear(outer, { type: 'step.finished', result: 'failed', problem: { code: 'closed' } }, 'look')
    traces.hear(outer, { type: 'run.finished', result: 'failed', output: null }, null)
    const before = structuredClone(traces.traceOf('r1')!)
    traces.hear(outer, { type: 'step.retried', step: 'look', person: 'p1' }, 'look')
    traces.hear(inner, start('workflow', 'refund'), null)
    traces.hear(inner, { type: 'step.finished', result: 'done' }, 'sure')
    traces.hear(outer, { type: 'step.finished', result: 'done' }, 'look')
    traces.hear(outer, { type: 'run.finished', result: 'done', output: { id: 1 } }, null)
    expect(traces.traceOf('r1')).toEqual(before)
    expect(ended).toEqual(['failed'])
    expect(traces.open()).toEqual([])
  })

  test('knows no person for a run that the clock started', () => {
    const traces = new Traces((id) => people[id]!, nameOf, () => {})
    traces.hear(outer, start('schedule'), null)
    expect(traces.traceOf('r1')!.startedBy).toBeNull()
    // the events of a run that nobody saw begin are not kept
    traces.hear({ ...outer, id: 'r9' }, { type: 'step.finished', result: 'done' }, 'a')
    expect(traces.traceOf('r9')).toBeUndefined()
  })
})

test('the settings that change what a run does go into the recording and come back, and nothing with an address or a key does', () => {
  const own = { timeZone: 'Asia/Tokyo', content: { places: { to_model: { email: 'hide' } } }, connections: { ledgerly: { secret: { env: 'KEY' } } }, network: { proxy: 'http://proxy' }, models: { exchangeRates: { EUR: '1.1' }, connections: { a: { key: { env: 'KEY' } } } } }
  const settings = settingsToRecord(file(own))
  expect(settings).toEqual({ time_zone: 'Asia/Tokyo', content: own.content, exchange_rates: { EUR: '1.1' } })
  expect(settingsToRecord(file({}))).toEqual({ time_zone: new Intl.DateTimeFormat().resolvedOptions().timeZone })

  const pkg = { connections: { connections: { ledgerly: { kind: 'http' }, tools: { kind: 'mcp' }, orders: { kind: 'sql' }, share: { kind: 'sharepoint' } } }, agents: { a: { model: 'main' }, b: { model: 'judge' } } } as unknown as AgentPackage
  const { value } = settingsOfReplay({ settings } as Recording, 'x.json', pkg) as unknown as { value: { connections: object; models: { exchangeRates: object; roles: object } } }
  expect(value).toMatchObject({ timeZone: 'Asia/Tokyo', content: own.content })
  expect(value.models.exchangeRates).toEqual({ EUR: '1.1' })
  expect(Object.keys(value.connections)).toEqual(['ledgerly', 'tools', 'orders'])
  expect(Object.keys(value.models.roles)).toEqual(['judge', 'main'])
  expect(JSON.stringify(value).match(/https?:[^"]+/g)!.every((address) => address.startsWith('http://127.0.0.1:9'))).toBe(true)
})
