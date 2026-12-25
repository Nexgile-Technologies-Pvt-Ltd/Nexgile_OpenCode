/** The whole worker at the end of docs/agents/worker-protocol.md is taken from the page and does its work. */
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLAYED_KEY, PlayedRuntime, type NewCall } from './played-runtime.ts'
import { started, until, type StartedWorker } from './worker-tests.ts'

const page = readFileSync(join(import.meta.dir, '../../../../../docs/agents/worker-protocol.md'), 'utf8')
const code = /```python\n([\s\S]*?)\n```/.exec(page)![1]!
const python = Bun.which('python3') ?? Bun.which('python')
if (!python) console.warn('protocol-page.test.ts: Python is not installed, so the worker of the page was not run.')

async function withWorker(work: (played: PlayedRuntime, worker: StartedWorker) => Promise<void>, program = code): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'worker-page-'))
  const played = await PlayedRuntime.start({ connection: 'prices', times: { givenMs: 1_000, silentMs: 13_000 } })
  writeFileSync(join(folder, 'worker.py'), program)
  const worker = started([python!, join(folder, 'worker.py')], { NEXGILE_RUNTIME: played.address, NEXGILE_ACCESS_KEY: PLAYED_KEY, NO_PROXY: '127.0.0.1' })
  try {
    await work(played, worker)
  } finally {
    worker.kill('SIGKILL')
    await worker.exited
    await played.close()
    rmSync(folder, { recursive: true, force: true })
  }
}
const tax = (amount: string, country: string): NewCall => ({ function: 'computeTax', version: '1.2', input: { amount, country } })

test('it has less than 50 lines', () => {
  expect(code.split('\n').filter((line) => line.trim() !== '').length).toBeLessThan(50)
})

test.concurrent.skipIf(!python)('it computes, says what is wrong, and goes on after an error, a lost answer, a Runtime that is away and a page of a proxy', async () => {
  await withWorker(async (played) => {
    const ask = (call: NewCall) => played.when(played.add(call).id)
    expect(await ask(tax('120.00', 'AT'))).toMatchObject({ state: 'done', output: { tax: '24.00' }, begun: 1 })
    expect(await ask(tax('120.00', 'XX'))).toMatchObject({ state: 'failed', error: { code: 'failed', message: 'There is no tax rate for XX.' } })
    played.mode = 'lostGive'
    expect(await ask(tax('1.00', 'DE'))).toMatchObject({ state: 'done', output: { tax: '0.19' }, begun: 1 })
    played.mode = 'busy'
    const call = played.add(tax('2.00', 'DE'))
    await Bun.sleep(2_500)
    played.mode = 'good'
    expect(await played.when(call.id)).toMatchObject({ state: 'done', output: { tax: '0.38' } })
    played.mode = 'page'
    const later = played.add(tax('3.00', 'DE'))
    await Bun.sleep(2_500)
    played.mode = 'good'
    expect(await played.when(later.id)).toMatchObject({ state: 'done', output: { tax: '0.57' } })
  })
}, 40_000)

test.concurrent.skipIf(!python)('it says that it is alive while a function takes long', async () => {
  const slow = code.replace('    rates =', '    time.sleep(22)\n    rates =')
  expect(slow).not.toBe(code)
  await withWorker(async (played) => {
    expect(await played.when(played.add(tax('1.00', 'AT')).id)).toMatchObject({ state: 'done', begun: 1, beats: 2 })
  }, slow)
}, 40_000)

test.concurrent.skipIf(!python)('it does not go where something in front of the Runtime sends it, so its key stays with the Runtime', async () => {
  await withWorker(async (played) => {
    await until(() => played.requests.length > 0)
    played.mode = 'moved'
    const call = played.add(tax('1.00', 'AT'))
    await until(() => played.requests.filter((one) => one.mode === 'moved').length > 1, 20_000)
    played.mode = 'good'
    expect(await played.when(call.id)).toMatchObject({ state: 'done', output: { tax: '0.20' }, begun: 1 })
    expect(played.requests.filter(({ path }) => !path.startsWith('/api/v1/worker/'))).toEqual([])
  })
}, 40_000)

test.concurrent.skipIf(!python)('it ends when its key is taken back', async () => {
  await withWorker(async (played, worker) => {
    await until(() => played.requests.length > 0)
    played.mode = 'revoked'
    // it hears of it with its next request
    played.add(tax('1.00', 'AT'))
    expect(await worker.exited).toBe(1)
    expect(worker.output()).toContain('This access key is not known here, or it has ended.')
  })
}, 40_000)
