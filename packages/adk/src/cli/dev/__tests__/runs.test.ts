/** Whose line it is: a run that a step of another one started has the same case as that one, and there can be many of them at the same time. */
import { expect, test } from 'bun:test'
import type { Person } from '../people.ts'
import { Runs, type Waiting } from '../runs.ts'

interface Made {
  id: string
  workflow: string
  parent: string | null
  events: Array<Record<string, unknown>>
}

/** The Runtime as the lines need it: the newest run first, and all events of a run at once. */
const runtimeWith = (made: Made[]) =>
  ({
    call: (route: string, { params, query }: { params?: { run?: string }; query?: { after?: string } } = {}) => {
      const run = made.find(({ id }) => id === params?.run)
      if (route.endsWith('/runs')) return Promise.resolve({ runs: made.map(({ id, workflow, parent }) => ({ id, caseKey: 'INV-1', package: 'reminders', workflow, startedBy: { kind: parent ? 'workflow' : 'person' }, state: 'running', endedAt: null })).reverse(), next: null })
      if (route.endsWith('/events')) return Promise.resolve({ events: run!.events.map((event, i) => ({ number: i + 1, at: '', event })).slice(Number(query!.after)), people: {}, state: 'done', more: false })
      return Promise.resolve({ parentRunId: run!.parent })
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
