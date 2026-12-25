/** The threads of the releases (STU-8): a task that takes too long is refused with a reason, and the next one is answered. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createReleaseThreads, type ReleaseThreads } from '../threads.ts'

let threads: ReleaseThreads | null = null
afterEach(() => threads?.close())

const LOOK = { task: 'look', files: [], digest: '0'.repeat(64), report: null, locked: [], now: 0 } as const

describe('a task on a thread', () => {
  test('gives its result: a package without a file has no name, and no report proves anything about it', async () => {
    threads = createReleaseThreads()
    expect(await threads.run({ ...LOOK, files: [], locked: [] })).toMatchObject({ package: null, report: null, reasons: [] })
    expect(await threads.run({ ...LOOK, files: [], locked: [], report: new TextEncoder().encode('{}') })).toMatchObject({ report: null, reasons: [{ code: 'not_a_report' }] })
    expect(await threads.run({ task: 'show', report: new TextEncoder().encode('no report'), now: 0 })).toBeNull()
  }, 30_000)

  test('a file that is no package is not packed, and the answer says why', async () => {
    threads = createReleaseThreads()
    expect(await threads.run({ task: 'prepare', files: [['agent-package.yaml', 'name: [']], report: null, releasedBy: 'person:mia@acme.test', now: 0 })).toMatchObject({ ok: false, message: expect.stringContaining('agent-package.yaml') })
  }, 30_000)

  test('that takes too long is refused, and does not hold up the next one', async () => {
    const slow = new URL('data:text/javascript,self.onmessage = (event) => { while (event.data.task !== "show"); self.postMessage({ id: event.data.id, ok: true, result: null }) }')
    threads = createReleaseThreads({ timeoutMs: 1_000, createWorker: () => new Worker(slow.href) })
    await expect(threads.run({ ...LOOK, files: [], locked: [] })).rejects.toMatchObject({ code: 'validation_failed', details: { reason: 'too_long' } })
    expect(await threads.run({ task: 'show', report: new Uint8Array(), now: 0 })).toBeNull()
  }, 30_000)

  test('that fails is an error, and the thread lives on', async () => {
    threads = createReleaseThreads()
    await expect(threads.run({ ...LOOK, files: null as never, locked: [] })).rejects.toThrow()
    expect(await threads.run({ task: 'show', report: new Uint8Array(), now: 0 })).toBeNull()
  }, 30_000)
})
