/** The tests of projects in a process of their own (EVL-4): a task that takes too long ends, and the next one is answered. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createPackageProcesses, type PackageProcesses, type PoolOptions } from '../../reading/pool.ts'
import { runTests } from '../run.ts'

let processes: PackageProcesses | null = null
const start = (options?: PoolOptions) => (processes = createPackageProcesses(options))
afterEach(() => processes?.close())

const RULE = { kind: 'rule', id: 'none' } as const

describe('a task in a process', () => {
  test('gives its result', async () => {
    const mine = start()
    expect(await runTests({ task: 'decision', files: [], tests: RULE, decision: {} }, mine)).toEqual({ problem: 'The package has no rule "none" now.' })
    expect(await runTests({ task: 'overview', files: [], sets: [], withLocked: false }, mine)).toMatchObject({ package: { byHand: 0, made: 0, unreadable: 0 }, tested: [], results: {} })
  }, 30_000)

  test('that takes too long gives null, and does not hold up the next one', async () => {
    const slow = new URL('data:text/javascript,self.onmessage = (event) => { while (event.data.task !== "decision"); self.postMessage({ id: event.data.id, ok: true, result: { problem: null } }) }')
    const mine = start({ timeoutMs: 1_000, createWorker: () => new Worker(slow.href) })
    expect(await runTests({ task: 'make', files: [] }, mine)).toBeNull()
    expect(await runTests({ task: 'decision', files: [], tests: RULE, decision: {} }, mine)).toEqual({ problem: null })
  }, 30_000)

  test('that fails is an error, and the process lives on', async () => {
    const mine = start()
    await expect(runTests({ task: 'now', files: null as never, tests: RULE, cases: [] }, mine)).rejects.toMatchObject({ code: 'unavailable' })
    expect(await runTests({ task: 'decision', files: [], tests: RULE, decision: {} }, mine)).toMatchObject({ problem: expect.any(String) })
  }, 30_000)
})
