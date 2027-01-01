/**
 * support/alone.ts: a timing waits for the other worker's test to end, a test waits while a timing runs, a file left by
 * a worker that is gone holds nobody up, and the timing then waits for idle CPUs at most as long as it is told. What one
 * test has for itself is given on in turn. The
 * other worker is a child process using the same functions. The first three skip the CPU wait (`quietMs: 0`).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const RUN = `unit-${randomUUID()}`
process.env.NEXGILE_E2E_RUN_ID = RUN
const DIR = join(tmpdir(), `nexgile-web-e2e-${RUN}`)
const { alone, enterTest, leaveTest, otherTests, takeTurn } = await import('../alone.ts')
const ALONE_TS = join(import.meta.dir, '..', 'alone.ts')

/**
 * Another worker: says it is starting a test, enters it, says how long it waited and when it got in, holds the test
 * for `holdMs`, leaves.
 */
function otherWorker(holdMs: number): { starting: Promise<void>; entered: Promise<number>; enteredAt: Promise<number>; done: Promise<void> } {
  const script = `const { enterTest, leaveTest } = await import(${JSON.stringify(ALONE_TS)}); console.log('starting'); const waited = await enterTest(); console.log('entered ' + waited + ' at ' + Date.now()); await new Promise((r) => setTimeout(r, ${holdMs})); leaveTest()`
  const child = spawn(process.execPath, ['-e', script], { env: { ...process.env, NEXGILE_E2E_RUN_ID: RUN }, stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  const line = new Promise<[number, number]>((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      out += String(chunk)
      const m = /entered (\d+) at (\d+)/.exec(out)
      if (m) resolve([Number(m[1]), Number(m[2])])
    })
    child.on('exit', () => reject(new Error(`the other worker ended without entering: ${out}`)))
  })
  const starting = new Promise<void>((resolve) => child.stdout.on('data', () => { if (out.includes('starting')) resolve() }))
  const done = new Promise<void>((resolve) => child.on('exit', () => resolve()))
  const entered = line.then(([waited]) => waited)
  const enteredAt = line.then(([, at]) => at)
  entered.catch(() => {})
  enteredAt.catch(() => {})
  return { starting, entered, enteredAt, done }
}

const until = async (what: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms
  while (!what() && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
  return what()
}

afterAll(() => rmSync(DIR, { recursive: true, force: true }))

describe('alone', () => {
  it("waits for the other worker's test to end before it measures", async () => {
    const other = otherWorker(1_500)
    expect(await other.entered).toBeLessThan(1_000)
    expect(await until(() => otherTests().length === 1)).toBe(true)
    await enterTest()
    let measuredWhile = -1
    const given: number[] = []
    const result = await alone(async () => {
      measuredWhile = otherTests().length
      return 'measured'
    }, { quietMs: 0, extend: (ms) => given.push(ms) })
    leaveTest()
    expect(result.value).toBe('measured')
    // the test's time grows while it waits, a quarter of a second at a time, and by no more than the wait
    expect(given.length).toBeGreaterThan(2)
    expect(given.reduce((sum, ms) => sum + ms, 0)).toBe(result.waitedMs)
    expect(measuredWhile).toBe(0)
    expect(result.othersRunning).toBe(0)
    expect(result.waitedMs).toBeGreaterThan(700)
    await other.done
  })

  it('a test of the other worker that starts while a timing runs waits until it ends', async () => {
    await enterTest()
    let other: ReturnType<typeof otherWorker> | null = null
    let timingEnded = 0
    await alone(async () => {
      other = otherWorker(0)
      // The timing runs on for 1 s once the other worker is starting its test. A fixed 1.2 s from the spawn was not
      // enough on the Intel Mac runner, where the worker took 0.6 s to start (waited 567 ms, Tests run 48886135542)
      await other.starting
      await new Promise((r) => setTimeout(r, 1_000))
      // Its file is there for a moment at each look, every quarter of a second (`enterTest`)
      expect(await until(() => otherTests().length === 0)).toBe(true)
      timingEnded = Date.now()
    }, { quietMs: 0 })
    leaveTest()
    expect(await other!.entered).toBeGreaterThan(700)
    expect(await other!.enteredAt).toBeGreaterThanOrEqual(timingEnded)
    await other!.done
  })

  it('a file left by a worker that is gone is removed, not waited for', async () => {
    mkdirSync(DIR, { recursive: true })
    // The pid of a process that has ended. A made-up one (4194999, above Linux's limit) can name a running process on
    // Windows, which ignores a pid's low two bits.
    const gone = spawnSync(process.execPath, ['-e', '0']).pid
    writeFileSync(join(DIR, `test-${gone}`), String(gone))
    writeFileSync(join(DIR, 'alone'), String(gone))
    // A test waits as long as the `alone` file's holder lives and a timing as long as another test runs (up to
    // ALONE_WAIT_MS), so getting in at all shows the files were not waited for. The times allow for a runner that
    // pauses: Windows took 2.8 s once (Tests run 48910232844) for what takes 5 ms.
    expect(await enterTest()).toBeLessThan(10_000)
    expect(existsSync(join(DIR, 'alone'))).toBe(false)
    const result = await alone(async () => 'ok', { quietMs: 0 })
    leaveTest()
    expect(result.value).toBe('ok')
    expect(result.othersRunning).toBe(0)
    expect(result.waitedMs).toBeLessThan(10_000)
    expect(result.busy).toBeNull()
    expect(existsSync(join(DIR, `test-${gone}`))).toBe(false)
    expect(otherTests()).toEqual([])
  }, 30_000)

  it('then waits for idle CPUs, at most `quietMs`, and says how busy they were', async () => {
    await enterTest()
    // never idle enough: it reads for the whole time, then measures anyway
    const busy = await alone(async () => 'ok', { quietMs: 1_500, quietBusy: -1 })
    // always idle enough: one reading of a second
    const idle = await alone(async () => 'ok', { quietMs: 10_000, quietBusy: 1 })
    leaveTest()
    expect(busy.value).toBe('ok')
    expect(busy.waitedMs).toBeGreaterThanOrEqual(1_500)
    expect(busy.busy).toBeGreaterThanOrEqual(0)
    expect(busy.busy).toBeLessThanOrEqual(1)
    expect(idle.waitedMs).toBeGreaterThanOrEqual(950)
    expect(idle.waitedMs).toBeLessThan(2_500)
  })
})

describe('takeTurn', () => {
  const taken = (name: string) => existsSync(join(DIR, `turn-${name}`))

  /** Another worker that has `name` for `holdMs`; says when it got it and when it gave it back. */
  function holder(name: string, holdMs: number, end: 'gives it back' | 'dies' = 'gives it back') {
    const script = `const { takeTurn } = await import(${JSON.stringify(ALONE_TS)}); const giveBack = await takeTurn(${JSON.stringify(name)}); console.log('has ' + Date.now()); await new Promise((r) => setTimeout(r, ${holdMs})); console.log('ends ' + Date.now()); ${end === 'dies' ? 'process.kill(process.pid, "SIGKILL")' : 'giveBack()'}`
    const child = spawn(process.execPath, ['-e', script], { env: { ...process.env, NEXGILE_E2E_RUN_ID: RUN }, stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    child.stdout.on('data', (chunk) => (out += String(chunk)))
    const done = new Promise<void>((resolve) => child.on('close', () => resolve()))
    const at = (word: 'has' | 'ends') => Number(new RegExp(`${word} (\\d+)`).exec(out)?.[1] ?? NaN)
    return { done, at }
  }

  it('one after the other has it, also three at once; another name does not wait', async () => {
    const first = holder('account', 1_200)
    expect(await until(() => taken('account'))).toBe(true)
    const t0 = Date.now()
    const other = await takeTurn('another account')
    expect(Date.now() - t0).toBeLessThan(200)
    other()
    expect(taken('anotheraccount')).toBe(false)
    const more = [holder('account', 300), holder('account', 300)]
    const giveBack = await takeTurn('account')
    const mine = [Date.now(), 0]
    await first.done
    await new Promise((r) => setTimeout(r, 300))
    mine[1] = Date.now()
    giveBack()
    await Promise.all(more.map((m) => m.done))
    const times = [first, ...more].map((h) => [h.at('has'), h.at('ends')]).concat([mine]).sort((a, b) => a[0]! - b[0]!)
    for (let i = 1; i < times.length; i++) expect(times[i]![0]!).toBeGreaterThanOrEqual(times[i - 1]![1]!)
    expect(taken('account')).toBe(false)
  }, 30_000)

  it('a worker that died with it holds nobody up', async () => {
    const gone = holder('account', 0, 'dies')
    await gone.done
    expect(taken('account')).toBe(true)
    const t0 = Date.now()
    const giveBack = await takeTurn('account')
    expect(Date.now() - t0).toBeLessThan(2_000)
    giveBack()
  }, 30_000)

  it('who waits for a turn holds up no timing', async () => {
    const giveBack = await takeTurn('account')
    const waits = holder('account', 0)
    await new Promise((r) => setTimeout(r, 600))
    expect((await alone(async () => otherTests().length, { quietMs: 0 })).othersRunning).toBe(0)
    giveBack()
    await waits.done
  }, 30_000)
})
