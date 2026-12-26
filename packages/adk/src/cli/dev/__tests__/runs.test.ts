/** What a run waits for, and whose line it is: a run that a step of another one started has the same case as that one, and there can be many of them at the same time. */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Person } from '../people.ts'
import { Runs, startRun, startWith, type Waiting } from '../runs.ts'

interface Made {
  id: string
  workflow: string
  parent: string | null
  events: Array<Record<string, unknown>>
  state?: string
  endedAt?: string
  waitsFor?: object[]
}

/** The Runtime as the lines need it: the newest run first, and all events of a run at once. */
const runtimeWith = (made: Made[]) =>
  ({
    call: (route: string, { params, query }: { params?: { run?: string }; query?: { after?: string } } = {}) => {
      const run = made.find(({ id }) => id === params?.run)
      if (route.endsWith('/runs')) return Promise.resolve({ runs: made.map(({ id, workflow, parent, endedAt = null }) => ({ id, caseKey: 'INV-1', package: 'reminders', workflow, startedBy: { kind: parent ? 'workflow' : 'person' }, state: 'running', endedAt })).reverse(), next: null })
      if (route.endsWith('/events')) return Promise.resolve({ events: run!.events.map((event, i) => ({ number: i + 1, at: String(event.at ?? ''), event })).slice(Number(query!.after)), people: {}, state: run!.state ?? 'done', more: false })
      return Promise.resolve({ parentRunId: run!.parent, waitsFor: run!.waitsFor ?? [] })
    },
  }) as unknown as Person

const began = (input: object) => ({ type: 'run.started', input })
const read = (name: string) => [{ type: 'action.asked', step: 'look', requestKey: `k-${name}`, tool: { kind: 'read', id: 'get-invoice' }, input: { id: name } }, { type: 'action.done', requestKey: `k-${name}`, output: { of: name } }]

test('the runs inside a run are told apart by their number in it, also those inside them, and so is what waits for a person', async () => {
  const made: Made[] = [
    { id: 'r1', workflow: 'round', parent: null, events: [began({}), { type: 'step.started', step: 'one', kind: 'workflow' }] },
    { id: 'r2', workflow: 'one-invoice', parent: 'r1', events: [began({ id: 'A' }), ...read('A'), { type: 'step.started', step: 'more', kind: 'workflow' }] },
    { id: 'r3', workflow: 'one-invoice', parent: 'r1', events: [began({ id: 'B' }), ...read('B'), { type: 'approval.asked', approvalId: 'a1', requestKey: 'k-B', role: 'role:lead', title: 'Give it away' }] },
    { id: 'r4', workflow: 'letter', parent: 'r2', events: [began({ id: 'A' })] },
    { id: 'r5', workflow: 'round', parent: null, events: [began({ again: true })] },
  ]
  const lines: string[] = []
  const waiting = new Map<string, Waiting>()
  const stop = new AbortController()
  const runs = new Runs(runtimeWith(made), (line) => lines.push(line), waiting, () => {})
  const following = runs.follow(stop.signal)
  while (!lines.some((line) => line.includes('again'))) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines.sort()).toEqual([
    'INV-1/1 look: done: {"of":"A"}',
    'INV-1/1 look: read get-invoice with {"id":"A"}',
    'INV-1/1/1: letter begins with {"id":"A"}',
    'INV-1/1: one-invoice begins with {"id":"A"}',
    'INV-1/2 look: done: {"of":"B"}',
    'INV-1/2 look: read get-invoice with {"id":"B"}',
    'INV-1/2 look: waits for a yes of lead: Give it away',
    'INV-1/2: one-invoice begins with {"id":"B"}',
    'INV-1: round begins with {"again":true}',
    'INV-1: round begins with {}',
  ])
  expect(waiting.get('a1')).toMatchObject({ place: 'INV-1/2 look', run: 'r3' })
})

test('what a run waits for is said once when it is no person, also of a run from before, and again for the next one', async () => {
  const wait = (about: string, id: string, more: object) => ({ about, id, role: null, people: [], name: null, key: null, since: '2027-01-01T09:00:00.000Z', until: '2027-01-08T09:00:00.000Z', ...more })
  const one: Made = {
    id: 'r1', workflow: 'chase', parent: null, state: 'waiting', events: [began({}), { type: 'step.started', step: 'money/1', kind: 'wait' }],
    waitsFor: [
      wait('event', 'money/1', { name: 'invoice-paid', key: 'INV-1' }), wait('event', 'other', { name: 'hidden-one' }), wait('time', 'rest', {}), wait('worker', 'call-1', { name: 'shop', key: 'get-order', until: null }),
      wait('approval', 'a1', { role: 'lead' }), wait('mood', 'b', {}),
    ],
  }
  const lines: string[] = []
  const runs = new Runs(runtimeWith([one]), (line) => lines.push(line), new Map(), () => {})
  await runs.begin()
  expect(lines).toEqual(['One run of before goes on: INV-1'])
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  while (lines.length < 5) await Bun.sleep(5)
  one.events.push({ type: 'step.started', step: 'money/2', kind: 'wait' })
  one.waitsFor = [wait('event', 'money/2', { name: 'invoice-paid', key: 'INV-1' }), wait('time', 'rest', {})]
  while (lines.length < 6) await Bun.sleep(5)
  one.events.push({ type: 'run.finished', result: 'done', output: null, costUsd: '0', error: null })
  while (lines.length < 7) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines.slice(1)).toEqual([
    'INV-1 money/1: waits for the event invoice-paid with the key INV-1, at the latest until 2027-01-08T09:00:00Z',
    'INV-1 other: waits for the event hidden-one, at the latest until 2027-01-08T09:00:00Z',
    'INV-1 rest: goes on by itself at 2027-01-08T09:00:00Z',
    'INV-1: waits for a worker of the connection shop that can do get-order',
    'INV-1 money/2: waits for the event invoice-paid with the key INV-1, at the latest until 2027-01-08T09:00:00Z',
    // it began before this command, which does not know how long it took
    'INV-1: done',
  ])
})

test('a run that goes on after its end is followed again, with what waits for a person then and the runs that it starts', async () => {
  const failed = { type: 'run.finished', result: 'failed', output: null, costUsd: '0', problem: { message: 'It is closed.' } }
  const inner = (id: string): Made => ({ id, workflow: 'note', parent: 'r1', state: 'done', endedAt: 'soon', events: [began({}), { type: 'run.finished', result: 'done', output: null, costUsd: '0', problem: null }] })
  const starts = { type: 'step.started', step: 'more', kind: 'workflow' }
  const one: Made = { id: 'r1', workflow: 'chase', parent: null, state: 'failed', endedAt: '10:00', events: [began({}), starts, { type: 'step.finished', step: 'look', result: 'failed', problem: { message: 'It is closed.' } }, failed] }
  const made = [one, inner('r2')]
  const [lines, heard, waiting] = [[] as string[], [] as string[], new Map<string, Waiting>()]
  let looks = 0
  const runs = new Runs(runtimeWith(made), (line) => lines.push(line.replace(/, after [\d.]+ s/, '')), waiting, () => looks++, (run, event) => heard.push(`${run.id} ${event.type}`))
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  const until = async (line: string) => {
    while (!lines.includes(line)) await Bun.sleep(5)
    return lines.splice(0)
  }
  expect(await until('INV-1: failed: It is closed.')).toEqual(['INV-1: chase begins with {}', 'INV-1/1: note begins with {}', 'INV-1/1: done', 'INV-1 look: failed: It is closed.', 'INV-1: failed: It is closed.'])

  // its row says at once that it is open, and the step fails with the same words
  Object.assign(one, { state: 'waiting', endedAt: undefined })
  const again = { type: 'step.retried', step: 'look', person: 'otto', reason: 'Open again.' }
  one.events.push(again, one.events[2]!, { type: 'question.asked', questionId: 'q1', step: 'what-now', role: 'role:lead', title: 'What now' })
  expect(await until('INV-1 what-now: waits for an answer of lead: What now')).toEqual(['INV-1 look: otto lets it run again', 'INV-1 look: failed: It is closed.', 'INV-1 what-now: waits for an answer of lead: What now'])
  expect(waiting.get('q1')).toMatchObject({ run: 'r1', step: 'what-now' })
  expect(looks).toBeGreaterThan(0)
  made.push(inner('r3'))
  one.events.push({ type: 'question.answered', questionId: 'q1', person: 'lea', result: 'answered', answer: { words: 'Wait.' } }, starts, failed)
  Object.assign(one, { state: 'failed', endedAt: '10:05' })
  expect((await until('INV-1: failed: It is closed.')).filter((line) => line.startsWith('INV-1/'))).toEqual(['INV-1/2: note begins with {}', 'INV-1/2: done'])
  expect(waiting.size).toBe(0)

  // over once more before anybody looked
  one.events.push(again, failed)
  one.endedAt = '10:06'
  expect(await until('INV-1: failed: It is closed.')).toEqual(['INV-1 look: otto lets it run again', 'INV-1: failed: It is closed.'])
  await Bun.sleep(600)
  stop.abort()
  await following
  expect(lines).toEqual([])
  expect(heard.filter((event) => event.startsWith('r1'))).toHaveLength(one.events.length)
})

test('a run that was over before is told from the moment in which it goes on', async () => {
  const again = (at: string) => ({ type: 'step.retried', step: 'look', person: 'otto', reason: 'Open again.', at })
  const failed = { type: 'run.finished', result: 'failed', output: null, costUsd: '0', problem: null }
  const old: Made = { id: 'r1', workflow: 'chase', parent: null, state: 'failed', endedAt: '10:00', events: [began({}), again('2020-01-01T10:00:00.000Z'), failed] }
  const lines: string[] = []
  const runs = new Runs(runtimeWith([old]), (line) => lines.push(line.replace(/, after [\d.]+ s/, '')), new Map(), () => {})
  await runs.begin()
  const stop = new AbortController()
  const following = runs.follow(stop.signal)
  await Bun.sleep(300)
  expect(lines).toEqual([])
  old.events.push(again(new Date().toISOString()), failed)
  old.endedAt = '10:05'
  while (lines.length < 2) await Bun.sleep(5)
  stop.abort()
  await following
  expect(lines).toEqual(['INV-1 look: otto lets it run again', 'INV-1: failed'])
})

test('a run is started in the name of the person when its workflow needs somebody, and else not', async () => {
  const sent: object[] = []
  const person = { call: (_: string, { body }: { body: object }) => (sent.push(body), Promise.resolve({ runId: 'r1' })) } as unknown as Person
  const pkg = (access: 'person' | 'itself') => ({
    manifest: { name: 'orders' }, agents: {}, actions: {}, reads: { look: { id: 'look', title: 'Look', connection: 'desk' } },
    connections: { connections: { desk: { kind: 'http', title: 'Desk', access } } }, workflows: { returns: { id: 'returns', title: 'Returns', steps: [{ id: 'look', title: 'Look', kind: 'read', read: 'look' }] } },
  }) as unknown as AgentPackage
  expect(await startRun(person, pkg('itself'), 'returns', { order: 'A' })).toBe('r1')
  await startRun(person, pkg('person'), 'returns', { order: 'A' })
  expect(sent).toEqual([{ input: { order: 'A' }, package: 'orders', trial: true }, { input: { order: 'A' }, package: 'orders', trial: true, inMyName: true }])
})

test('a test that gives a file in its input starts nothing here, and one that has the file in an answer does', async () => {
  const sent: unknown[] = []
  const person = { call: (_: string, { body }: { body?: { input: unknown } } = {}) => (sent.push(body!.input), Promise.resolve({ runId: 'r1' })) } as unknown as Person
  const file = { name: 'letter.pdf', text: 'Hello.' }
  const pkg = {
    manifest: { name: 'post' }, connections: {}, actions: {},
    workflows: { post: { id: 'post', input: { type: 'object', properties: { letter: { type: 'string', format: 'file' }, order: { type: 'string' } } }, steps: [] } },
    tests: { given: { workflow: 'post', input: { order: 'A', letter: file } }, asked: { workflow: 'post', input: { order: 'A' }, answers: [{ step: 'ask', value: { letter: file } }] } },
  } as unknown as AgentPackage
  expect(await startWith(person, pkg, 'given').catch((err: Error) => err.message)).toBe('The test given gives a file in its input, at input.letter. Only "nexgile-agents test" can do that: nobody can bring a file along when a run begins. A step can ask for it.')
  await startWith(person, pkg, 'asked')
  expect(sent).toEqual([{ order: 'A' }])
})
