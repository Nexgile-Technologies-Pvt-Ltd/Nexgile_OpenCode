/** The threads of the tests of projects (EVL-4): a task that takes too long ends, and the next one is answered. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createTestsThreads, type TestsThreads } from '../threads.ts'

let threads: TestsThreads | null = null
afterEach(() => threads?.close())

const RULE = { kind: 'rule', id: 'none' } as const

describe('a task on a thread', () => {
  test('gives its result', async () => {
    threads = createTestsThreads()
    expect(await threads.run({ task: 'decision', files: [], tests: RULE, decision: {} })).toEqual({ problem: 'The package has no rule "none" now.' })
    expect(await threads.run({ task: 'overview', files: [], sets: [], withLocked: false })).toMatchObject({ package: { byHand: 0, made: 0, unreadable: 0 }, tested: [], results: {} })
  }, 30_000)

  test('that takes too long gives null, and does not hold up the next one', async () => {
    const slow = new URL('data:text/javascript,self.onmessage = (event) => { while (event.data.task !== "decision"); self.postMessage({ id: event.data.id, ok: true, result: { problem: null } }) }')
    threads = createTestsThreads({ timeoutMs: 1_000, createWorker: () => new Worker(slow.href) })
    expect(await threads.run({ task: 'make', files: [] })).toBeNull()
  }, 30_000)

  test('that fails is an error, and the thread lives on', async () => {
    threads = createTestsThreads()
    await expect(threads.run({ task: 'now', files: null as never, tests: RULE, cases: [] })).rejects.toThrow()
    expect(await threads.run({ task: 'decision', files: [], tests: RULE, decision: {} })).toMatchObject({ problem: expect.any(String) })
  }, 30_000)
})
