/** The work of a release in a process of its own (STU-8): a task that takes too long is refused with a reason, and the next one is answered. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createPackageProcesses, type PackageProcesses, type PoolOptions } from '../../reading/pool.ts'
import { runRelease } from '../run.ts'

let processes: PackageProcesses | null = null
const start = (options?: PoolOptions) => (processes = createPackageProcesses(options))
afterEach(() => processes?.close())

const LOOK = { task: 'look', files: [], digest: '0'.repeat(64), report: null, locked: [], now: 0 } as const

describe('a task in a process', () => {
  test('gives its result: a package without a file has no name, and no report proves anything about it', async () => {
    const mine = start()
    expect(await runRelease({ ...LOOK, files: [], locked: [] }, mine)).toMatchObject({ package: null, report: null, reasons: [] })
    expect(await runRelease({ ...LOOK, files: [], locked: [], report: new TextEncoder().encode('{}') }, mine)).toMatchObject({ report: null, reasons: [{ code: 'not_a_report' }] })
    expect(await runRelease({ task: 'show', report: new TextEncoder().encode('no report'), now: 0 }, mine)).toBeNull()
  }, 30_000)

  test('a file that is no package is not packed, and the answer says why', async () => {
    expect(await runRelease({ task: 'prepare', files: [['agent-package.yaml', 'name: [']], report: null, releasedBy: 'person:mia@acme.test', now: 0 }, start())).toMatchObject({ ok: false, message: expect.stringContaining('agent-package.yaml') })
  }, 30_000)

  test('that takes too long is refused, and does not hold up the next one', async () => {
    const slow = new URL('data:text/javascript,self.onmessage = (event) => { while (event.data.task !== "show"); self.postMessage({ id: event.data.id, ok: true, result: null }) }')
    const mine = start({ timeoutMs: 1_000, createWorker: () => new Worker(slow.href) })
    await expect(runRelease({ ...LOOK, files: [], locked: [] }, mine)).rejects.toMatchObject({ code: 'validation_failed', details: { reason: 'too_long' } })
    expect(await runRelease({ task: 'show', report: new Uint8Array(), now: 0 }, mine)).toBeNull()
  }, 30_000)

  test('that fails is an error, and the process lives on', async () => {
    const mine = start()
    await expect(runRelease({ ...LOOK, files: null as never, locked: [] }, mine)).rejects.toMatchObject({ code: 'unavailable' })
    expect(await runRelease({ task: 'show', report: new Uint8Array(), now: 0 }, mine)).toBeNull()
  }, 30_000)
})
