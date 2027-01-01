import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MISFIT, type RecordedRun, type Recording, type TapeLine } from '@nexgile/agent-spec/recording'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Surroundings } from '../../command.ts'
import type { Place } from '../place.ts'
import { readRecording, Recorder, settingsToRecord } from '../recording.ts'
import type { Person } from '../people.ts'
import { difference, Replay, settingsOfReplay } from '../replay.ts'
import type { Event } from '../runs.ts'
import type { DevFile } from '../settings.ts'
import { TAPE, Traces, type Trace } from '../traces.ts'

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

test('a run of a replay that began before the package was changed is not waited for', async () => {
  const begun: Array<(run: { runId: string }) => void> = []
  const developer = { id: 'p1', email: 'dev@acme.test', name: 'Dev', call: async () => await new Promise((resolve) => begun.push(resolve)) } as unknown as Person
  const said: string[] = []
  const run = { workflow: 'orders', input: {}, people: [], events: [], steps: [], started_by: developer.email } as unknown as RecordedRun
  const replay = new Replay({ recording: { runs: [run] } as unknown as Recording, place: {} as Place, people: [developer], waiting: new Map(), tell: (line) => void said.push(line), onLeft: () => {} })
  const pkg = { manifest: { name: 'orders', version: '1.0.0' }, workflows: { orders: { steps: [] } }, agents: {}, skills: {}, actions: {}, reads: {} } as unknown as AgentPackage
  const before = replay.play(pkg)
  void replay.play(pkg)
  await Bun.sleep(0)
  begun[0]!({ runId: 'r1' })
  expect(await Promise.race([before.then(() => 'over'), Bun.sleep(1_000).then(() => 'it still waits')])).toBe('over')
  expect(said).toEqual([])
})

test('the settings that change what a run does go into the recording and come back, and nothing with an address or a key does', () => {
  const own = { timeZone: 'Asia/Tokyo', content: { places: { to_model: { email: 'hide' } } }, connections: { ledgerly: { secret: { env: 'KEY' } } }, network: { proxy: 'http://proxy' }, models: { exchangeRates: { EUR: '1.1' }, connections: { a: { key: { env: 'KEY' } } } } }
  const settings = settingsToRecord(file(own))
  expect(settings).toEqual({ time_zone: 'Asia/Tokyo', content: own.content, exchange_rates: { EUR: '1.1' } })
  // the parts that a run can use, and not those for pages and for people outside
  expect(settingsToRecord(file({ timeZone: 'UTC', features: ['usage', 'memory', 'flows', 'channels'] }))).toEqual({ time_zone: 'UTC', features: ['flows', 'memory'] })
  expect(settingsToRecord(file({}))).toEqual({ time_zone: new Intl.DateTimeFormat().resolvedOptions().timeZone })

  const pkg = { manifest: {}, connections: { connections: { ledgerly: { kind: 'http' }, tools: { kind: 'mcp' }, orders: { kind: 'sql' }, tickets: { kind: 'servicenow' }, share: { kind: 'sharepoint' } } }, agents: { a: { model: 'main' }, b: { model: 'judge' } }, workflows: {}, judges: {} } as unknown as AgentPackage
  const { value } = settingsOfReplay({ settings, runs: [{}] } as Recording, 'x.json', pkg) as unknown as { value: { connections: object; models: { exchangeRates: object; roles: object } } }
  expect(value).toMatchObject({ timeZone: 'Asia/Tokyo', content: own.content })
  expect(value.models.exchangeRates).toEqual({ EUR: '1.1' })
  expect(Object.keys(value.connections)).toEqual(['ledgerly', 'tools', 'orders', 'tickets'])
  expect(Object.keys(value.models.roles)).toEqual(['judge', 'main'])
  // whether a text is about a topic was asked too, and no agent names that model
  const sorts = { ...pkg, manifest: { content_rules: { only_topics: { topics: [{ name: 'Parcels', about: 'Where a parcel is' }] } } }, agents: { a: { model: 'main' } } } as unknown as AgentPackage
  expect(Object.keys((settingsOfReplay({ settings, runs: [{}] } as Recording, 'x.json', sorts) as unknown as { value: { models: { roles: object } } }).value.models.roles).sort()).toEqual(['judge', 'main'])
  expect(JSON.stringify(value).match(/https?:[^"]+/g)!.every((address) => address.startsWith('http://127.0.0.1:9'))).toBe(true)
})

test('a ready connection gets settings that fit the system that the package names, and its switch', () => {
  const pkg = (kind: object) => ({ manifest: {}, connections: { connections: { 'to-do': kind } }, agents: {}, workflows: {}, judges: {} }) as unknown as AgentPackage
  const valueOf = (kind: object, files: string[] = []) => settingsOfReplay({ settings: { time_zone: 'UTC' }, runs: [{}, { files: files.map((name) => ({ name })) }] } as Recording, 'x.json', pkg(kind)).value as { features?: string[]; connections: Record<string, unknown> }
  expect(valueOf({ kind: 'app', app: 'todoist' })).toMatchObject({ features: ['connections'], connections: { 'to-do': { kind: 'app', test: true, settings: { app: 'todoist', sign_in: 'key', made_up: 'http://127.0.0.1:9' }, secret: { env: 'NEXGILE_DEV_KEY' } } } })
  const skill = (name: string, connection = 'to-do') => ({ connection, call: { skill: name, digest: 'sha256:x' } })
  expect(settingsOfReplay({ settings: { time_zone: 'UTC' }, runs: [] } as unknown as Recording, 'x.json', { ...pkg({ kind: 'a2a' }), reads: { a: skill('find'), b: skill('look', 'other') }, actions: { c: skill('change') } } as unknown as AgentPackage).value).toMatchObject({
    features: ['a2a'], connections: { 'to-do': { kind: 'a2a', settings: { url: 'http://127.0.0.1:9/.well-known/agent-card.json', sign_in: 'none', skills: { find: 'reads', change: 'changes' } } } },
  })
  // an older Runtime does not know the word "features", so it stands there only when it is needed
  expect(valueOf({ kind: 'http' })).not.toHaveProperty('features')
  // a file of an answer needs no switch, and neither does that of a step with the name "input"
  expect(valueOf({ kind: 'http' }, ['ask/letter', 'input/letter'])).not.toHaveProperty('features')
  expect(valueOf({ kind: 'http' }, ['input/letter@9f86d081884c7d65']).features).toEqual(['files'])
  expect(valueOf({ kind: 'sftp' }).features).toEqual(['files'])
  // those that were on when the runs were recorded
  expect((settingsOfReplay({ settings: { time_zone: 'UTC', features: ['flows', 'files'] }, runs: [] } as unknown as Recording, 'x.json', pkg({ kind: 'sftp' })).value as { features?: string[] }).features).toEqual(['files', 'flows'])
  expect(valueOf({ kind: 'app', app: 'todoist' }, ['input/letter@9f86d081884c7d65']).features).toEqual(['connections', 'files'])
})

describe('files that people gave with their answers, and with which runs began', () => {
  const at = '2026-12-25T09:04:12.106Z'
  const file = (name: string, id: string, text: string) => ({ kind: 'file' as const, run: 'r1', name, id, file: `${text}.txt`, type: 'text/plain', base64: btoa(text) })
  const recorded = async (lines: readonly TapeLine[], answer: Record<string, string>, input: RecordedRun['input'] = {}) => {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-recording-'))
    try {
      const place = { path: (name: string) => join(folder, name) } as Place
      const path = join(folder, 'one.json')
      const recorder = new Recorder({ path, name: 'one.json', place, settings: () => ({ time_zone: 'UTC' }), package: () => ({ pkg: { manifest: { name: 'refund' } } as AgentPackage, version: '1.0.0' }), tell: () => {} })
      const start: TapeLine = { kind: 'start', run: 'r1', case: 'c1', workflow: 'refund', input, at }
      writeFileSync(join(folder, TAPE), [start, ...lines].map((line) => `${JSON.stringify(line)}\n`).join(''))
      recorder.ended({ id: 'r1', name: 'INV-1', workflow: 'refund', inner: [], startedBy: 'developer@localhost', people: [{ step: 'ask', about: 'question', by: 'developer@localhost', answer }], steps: [step('ask', { output: answer })], result: 'done', output: answer, misfit: null })
      await recorder.idle()
      return readRecording('one.json', { cwd: folder } as Surroundings).runs[0]!
    } finally {
      rmSync(folder, { recursive: true })
    }
  }

  test('each stands there whole under the name of its field, and the last one when the first was not taken', async () => {
    const run = await recorded([file('ask/letter', 'file-1', 'old'), file('ask/photo', 'file-2', 'photo'), file('ask/letter', 'file-3', 'new'), { ...file('ask/letter', 'file-4', 'of another run'), run: 'r2' }], { letter: 'file-3', note: 'x' })
    // the photo was only in the answer that was not taken
    expect(run.files).toEqual([{ name: 'ask/letter', file: 'new.txt', type: 'text/plain', base64: btoa('new') }])
    const named = { letter: '${ask/letter.file}', note: 'x' }
    expect([run.people[0], run.steps[0]!.output, run.output]).toEqual([{ step: 'ask', about: 'question', by: 'developer@localhost', answer: named }, named, named])
  })

  test('one with which the run began stands there by its place in the input and its digest, and what the run did with it has the same name (FIL-1)', async () => {
    const [name, input] = ['input/papers/0@9f86d081884c7d65', { papers: ['${input/papers/0@9f86d081884c7d65.file}'] }]
    const run = await recorded([file(name, 'file-1', 'bill')], { which: 'file-1' }, input)
    expect(run.input).toEqual(input)
    expect(run.files).toEqual([{ name, file: 'bill.txt', type: 'text/plain', base64: btoa('bill') }])
    expect(run.output).toEqual({ which: input.papers[0] })
  })

  test('a run without one is written as before', async () => {
    expect(await recorded([], { note: 'x' })).not.toHaveProperty('files')
  })
})
