/**
 * CLI-8, the runner's half (`src/all-work.ts`): when the platform is told what the chats and threads are, what is sent of them, and who may answer.
 * The platform is a stand-in for `PlatformApi` with the platform's own schemas. That both halves agree over a line that loses calls is
 * in `apps/platform-api/test/all-work.integration.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { RunnerAllWork, type AllWorkRunnerAnswer } from '@nexgile/platform-client/internal'
import { ALL_WORK_FEATURE, type WorkEntry } from '@nexgile/shared/all-work/types'
import { WorkTeller } from '../all-work.ts'
import { registerAllWorkHandlers } from '../all-work-handlers.ts'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'

/** One second of the module is one millisecond here. */
const SCALE = 1 / 1_000
const PERSON = '0b7f0d1e-6c4e-4c63-9d1a-2f5d1c8b9a10'
const NOW = Date.now()

let calls: RunnerAllWork[]
let answers: Array<() => unknown>
let entries: WorkEntry[]
let read: number
let given: unknown[][]
let isReady: boolean
let made: WorkTeller[]

const entry = (id: string, more: Partial<WorkEntry> = {}): WorkEntry => ({
  kind: 'chat', id, project: null, title: id, state: 'finished', isWaiting: false, isInTurn: false, ask: null, doing: null, result: 'Done', repository: null, folder: null, branch: null,
  costUsd: 0, pullRequest: null, isClosed: false, startedAt: new Date(NOW - 60_000).toISOString(), changedAt: new Date(NOW - 30_000).toISOString(), ...more,
})
const api = {
  call: async ({ method, route, token, body }: { method: string; route: string; token: string; body: unknown }) => {
    expect([method, route, token]).toEqual(['POST', 'work', 'nrs_now'])
    calls.push(RunnerAllWork.parse(body))
    return (answers.shift() ?? (() => ({ again: false })))()
  },
} as unknown as PlatformApi
const refuses = (status: number | null) => () => { throw new PlatformApiError('POST /work', status, null as never, 'no') }

function teller(): WorkTeller {
  const one = new WorkTeller({
    api, token: () => 'nrs_now', timeScale: SCALE,
    workspace: () => (isReady ? { id: 'ws', name: 'ws', root: '/w' } : null),
    work: () => ({ entries: async () => (read++, entries), answer: async (...args) => (given.push(args), 'taken') }),
  })
  made.push(one)
  return one
}
const until = async (done: () => boolean) => {
  for (let i = 0; i < 500 && !done(); i++) await Bun.sleep(2)
  expect(done()).toBe(true)
}
const said = ({ n, after, isFirst, isLast, entries: some, gone }: RunnerAllWork) => ({ n, after, isFirst, isLast, entries: some.map(({ id }) => id), gone: gone.map(({ id }) => id) })

beforeEach(() => {
  ;[calls, answers, entries, read, given, isReady, made] = [[], [], [entry('a')], 0, [], true, []]
  resetDisabledFeatures()
})
afterEach(() => {
  for (const one of made) one.stop()
  resetDisabledFeatures()
})

describe('what is told', () => {
  test('everything at the start in calls of 50, then only what changed, and nothing when nothing did', async () => {
    const one = teller()
    entries = Array.from({ length: 125 }, (_, i) => entry(`e${i}`))
    await one.tell()
    expect(calls.map(call => [call.n, call.after, call.isFirst, call.isLast, call.entries.length])).toEqual([[1, 0, true, false, 50], [2, 1, false, false, 50], [3, 2, false, true, 25]])
    expect(new Set(calls.map(({ list }) => list)).size).toBe(1)
    await one.tell()
    expect(calls.length).toBe(3)
    entries = [...entries.slice(1), entry('new')]
    entries[0] = entry('e1', { title: 'Another title' })
    await one.tell()
    expect(calls.slice(3).map(said)).toEqual([{ n: 4, after: 3, isFirst: false, isLast: false, entries: ['e1', 'new'], gone: ['e0'] }])
  })

  test('an empty workspace says that it has none', async () => {
    entries = []
    await teller().tell()
    expect(calls.map(said)).toEqual([{ n: 1, after: 0, isFirst: true, isLast: true, entries: [], gone: [] }])
  })

  test('a call without an answer is told again with what became of it, also what is gone meanwhile', async () => {
    const one = teller()
    entries = [entry('a'), entry('b'), entry('c')]
    answers = [refuses(null)]
    await one.tell()
    entries = [entry('a', { title: 'A2' }), entry('c')]
    await one.tell()
    expect(calls.map(said)).toEqual([
      { n: 1, after: 0, isFirst: true, isLast: true, entries: ['a', 'b', 'c'], gone: [] },
      { n: 2, after: 0, isFirst: true, isLast: true, entries: ['a', 'c'], gone: ['b'] },
    ])
    answers = [refuses(503)]
    entries = [entry('a', { title: 'A3' }), entry('c')]
    await one.tell()
    // It is as it was before the lost call: that is told too, since the platform may have the lost one
    entries = [entry('a', { title: 'A2' }), entry('c')]
    await one.tell()
    expect(calls.slice(2).map(said)).toEqual([{ n: 3, after: 2, isFirst: false, isLast: false, entries: ['a'], gone: [] }, { n: 4, after: 2, isFirst: false, isLast: false, entries: ['a'], gone: [] }])
    expect(calls[3]!.entries[0]!.title).toBe('A2')
  })

  test('the platform asks for the list again: all of it, as a new one', async () => {
    const one = teller()
    entries = [entry('a'), entry('b')]
    await one.tell()
    answers = [() => ({ again: true })]
    entries = [entry('a', { title: 'A2' }), entry('b')]
    await one.tell()
    expect(calls.map(({ entries: some }) => some.length)).toEqual([2, 1, 2])
    expect(said(calls[2]!)).toMatchObject({ n: 1, after: 0, isFirst: true, isLast: true })
    expect(calls[2]!.list).not.toBe(calls[0]!.list)
  })

  test('one that asks for it for ever is not asked for ever', async () => {
    answers = Array.from({ length: 50 }, () => () => ({ again: true }))
    await teller().tell()
    expect(calls.length).toBe(3)
  })

  test('an entry that the platform would not take keeps back none of the others, and old words stay here', async () => {
    entries = [entry('bad', { title: 'x'.repeat(500) }), entry('good'), entry('old', { changedAt: new Date(NOW - 31 * 86_400_000).toISOString() })]
    await teller().tell()
    expect(calls[0]!.entries.map(({ id, result }) => [id, result])).toEqual([['good', 'Done'], ['old', null]])
  })
})

describe('when', () => {
  test('a second after something happened, however much of it; every thirty seconds in any case', async () => {
    const one = teller()
    one.start()
    await until(() => calls.length === 1)
    for (let i = 0; i < 50; i++) {
      entries = [entry('a', { title: `T${i}` })]
      one.hint()
    }
    await until(() => calls.length === 2)
    expect(calls[1]!.entries[0]!.title).toBe('T49')
    entries = [entry('a', { title: 'nobody said it' })]
    await until(() => calls.length === 3)
    expect(calls[2]!.entries[0]!.title).toBe('nobody said it')
  })

  test('after a failure later and later, also when things happen; then again', async () => {
    answers = [refuses(500), refuses(500), refuses(500)]
    const one = teller()
    one.start()
    await until(() => calls.length === 1)
    one.hint()
    await until(() => calls.length === 4)
    entries = [entry('a', { title: 'New' })]
    one.hint()
    await until(() => calls.length === 5)
    expect(calls.map(({ n, after }) => [n, after])).toEqual([[1, 0], [2, 0], [3, 0], [4, 0], [5, 4]])
  })

  test('not before the workspace is there', async () => {
    isReady = false
    const one = teller()
    await one.tell()
    expect([calls.length, read]).toEqual([0, 0])
    isReady = true
    await one.tell()
    expect(calls.length).toBe(1)
  })

  test('not while it is switched off, and the whole list when it is on again', async () => {
    const one = teller()
    one.start()
    await until(() => calls.length === 1)
    setDisabledFeatures([ALL_WORK_FEATURE])
    entries = [entry('a', { title: 'New' })]
    one.hint()
    await one.tell()
    await Bun.sleep(50)
    expect(calls.length).toBe(1)
    setDisabledFeatures([])
    await until(() => calls.length === 2)
    expect(calls[1]).toMatchObject({ n: 1, isFirst: true, isLast: true })
  })
})

describe('an answer', () => {
  const answer: AllWorkRunnerAnswer = { kind: 'chat', id: 'a', askId: 'r1', answer: { isAllowed: true }, name: 'Eddie Editor' }
  const handler = (one: WorkTeller | null) => {
    let run: ((ctx: unknown, args: unknown) => unknown) | undefined
    registerAllWorkHandlers({ handle: (channel: string, fn: unknown) => { expect(channel).toBe('allWork:answer'); run = fn as never } } as never, one)
    return async (args: unknown, principal: unknown = { kind: 'platform', actingFor: { sub: PERSON } }) => run!({ principal }, args)
  }

  test('reaches the one that asks, in the name of the person', async () => {
    const call = handler(teller())
    expect(await call(answer)).toEqual({ result: 'taken' })
    expect(await call({ ...answer, name: null })).toEqual({ result: 'taken' })
    expect(given.map(args => args.slice(1))).toEqual([
      ['chat', 'a', 'r1', { isAllowed: true }, { id: PERSON, name: 'Eddie Editor' }], ['chat', 'a', 'r1', { isAllowed: true }, { id: PERSON, name: PERSON }],
    ])
  })

  test('is not taken from nobody, from a call that is not the platform\'s, in another form, or while it is switched off', async () => {
    const call = handler(teller())
    for (const principal of [{ kind: 'platform' }, { kind: 'platform', actingFor: { sub: 'automation:x' } }, { kind: 'person', sub: PERSON }, undefined]) await expect(call(answer, principal ?? {})).rejects.toThrow('Only a person answers')
    for (const bad of [{ ...answer, answer: {} }, { ...answer, answer: { text: '' } }, { ...answer, path: '/etc' }, null]) await expect(call(bad)).rejects.toThrow()
    setDisabledFeatures([ALL_WORK_FEATURE])
    await expect(call(answer)).rejects.toThrow('switched off')
    await expect(handler(null)(answer)).rejects.toThrow('no list')
    expect(given).toEqual([])
  })
})
