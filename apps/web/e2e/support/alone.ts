/**
 * Timings taken with this machine to themselves. In CI three workers share a runner's four cores with the whole stack,
 * so a frame budget measured while the other worker drives a browser measures that test as much as the page (SPC-11's
 * roadmap kept 100 % of its frames alone and 65 to 85 % next to another test, on the same runner and the same code).
 *
 * A lock between the run's workers, in files under the temporary folder (one folder per run, `NEXGILE_E2E_RUN_ID`):
 * - every test holds a `test-<pid>` file while it runs (`enterTest`, `leaveTest`: the base `test`'s `machineShare`
 *   fixture), and before it starts waits while a timing runs alone;
 * - `alone(measure)` takes the `alone` file (one at a time), waits until no other worker's test runs and then until the
 *   machine's CPUs are mostly idle (the work tests leave behind: the stack's jobs, the test's own seeding), measures,
 *   then lets the others go on. The wait of a test takes nothing from its timeout, however long the timing is: the
 *   fixture has a limit of its own, which is none (a timing ends with its test, and its file goes with its process).
 * - `takeTurn(name)` is for something that the tests share and only one can have at a time, such as the GitHub account of a
 *   seeded person: it takes the `turn-<name>` file, and a test of another worker that names the same waits until it is given
 *   back (`test.use({ hasForItself: name })`, the same fixture, before `enterTest`: who waits for a turn holds up no timing).
 * A file whose process is gone is removed (a worker that crashed). With one worker (outside CI) nothing ever waits.
 */
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@playwright/test'

// Asked each time: whoever loads this file first, in a process with other tests, may do so before the run has its id
const dir = () => join(tmpdir(), `nexgile-web-e2e-${(process.env.NEXGILE_E2E_RUN_ID ?? 'local').replace(/[^\w-]/g, '')}`)
const aloneFile = () => join(dir(), 'alone')
const myFile = () => join(dir(), `test-${process.pid}`)
const POLL_MS = 250

/** How long a timing waits at most for the tests of the other workers to end (the longest tests take 10 minutes). */
export const ALONE_WAIT_MS = 10 * 60_000
/** How long it then waits at most for the CPUs to be idle, and how busy (all cores, over a second) counts as idle. */
export const QUIET_WAIT_MS = 60_000
export const QUIET_BUSY = 0.15

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The pid holding a file that one worker has at a time, or null; a holder that is gone loses it. */
function holderOf(file: string): number | null {
  let pid: number
  try {
    pid = Number(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!Number.isInteger(pid) || pid <= 0 || (pid !== process.pid && !alive(pid))) {
    rmSync(file, { force: true })
    return null
  }
  return pid
}
const aloneHolder = () => holderOf(aloneFile())

/** Takes a file that one worker has at a time; `whileWaiting` after each look that found it taken. */
async function take(file: string, whileWaiting: () => void = () => {}): Promise<void> {
  for (;;) {
    try {
      const fd = openSync(file, 'wx')
      writeSync(fd, String(process.pid))
      closeSync(fd)
      return
    } catch {
      holderOf(file)
      await sleep(POLL_MS)
      whileWaiting()
    }
  }
}

/** Waits until no test of another worker has `name`, and has it until the answer is called. */
export async function takeTurn(name: string): Promise<() => void> {
  mkdirSync(dir(), { recursive: true })
  const file = join(dir(), `turn-${name.replace(/[^\w-]/g, '')}`)
  await take(file)
  return () => rmSync(file, { force: true })
}

/** The share of the machine's CPU time (all cores) spent busy over the next `ms`. */
export async function busyShare(ms: number): Promise<number> {
  const sample = () => {
    let idle = 0
    let total = 0
    for (const { times } of cpus()) {
      idle += times.idle
      total += times.user + times.nice + times.sys + times.idle + times.irq
    }
    return { idle, total }
  }
  const a = sample()
  await sleep(ms)
  const b = sample()
  const total = b.total - a.total
  return total > 0 ? Math.max(0, 1 - (b.idle - a.idle) / total) : 0
}

/** The other workers with a test running now (their files; files of processes that are gone are removed). */
export function otherTests(): number[] {
  let names: string[]
  try {
    names = readdirSync(dir())
  } catch {
    return []
  }
  const pids: number[] = []
  for (const name of names) {
    const m = /^test-(\d+)$/.exec(name)
    if (!m) continue
    const pid = Number(m[1])
    if (pid === process.pid) continue
    if (alive(pid)) pids.push(pid)
    else rmSync(join(dir(), name), { force: true })
  }
  return pids
}

/** Before a test: waits while another worker times something alone. Returns the milliseconds waited. */
export async function enterTest(): Promise<number> {
  mkdirSync(dir(), { recursive: true })
  const t0 = Date.now()
  for (;;) {
    // the file first, the look second: a timing that takes the lock after this look still sees the file and waits
    writeFileSync(myFile(), String(process.pid))
    const holder = aloneHolder()
    if (holder === null || holder === process.pid) return Date.now() - t0
    rmSync(myFile(), { force: true })
    await sleep(POLL_MS)
  }
}

/** After a test. */
export function leaveTest(): void {
  rmSync(myFile(), { force: true })
}

/** Adds the wait to the running test's timeout (outside a Playwright test, as in this file's unit test, there is none). */
function extendTimeout(ms: number): void {
  let info: ReturnType<typeof test.info>
  try {
    info = test.info()
  } catch {
    return
  }
  info.setTimeout(info.timeout + ms)
}

export interface AloneResult<T> {
  value: T
  /** How long the timing waited for its turn and for the other worker's test to end. */
  waitedMs: number
  /** Other workers' tests still running when it started (0, unless one ran past `ALONE_WAIT_MS`). */
  othersRunning: number
  /** The CPUs' busy share in the second before it started (above `QUIET_BUSY` only after `QUIET_WAIT_MS`); null when not read. */
  busy: number | null
}

/**
 * Runs `measure` while no other worker's test runs, and while none starts. Call it inside a test, around the timed
 * part only (not the setup), so the other worker waits as little as possible.
 */
export async function alone<T>(
  measure: () => Promise<T>,
  opts: { waitMs?: number; quietMs?: number; quietBusy?: number; extend?: (ms: number) => void } = {},
): Promise<AloneResult<T>> {
  mkdirSync(dir(), { recursive: true })
  const t0 = Date.now()
  let given = t0
  /** The wait is added to the test's timeout as it goes: added at its end, a wait longer than the timeout would end the test first. */
  const giveBack = () => {
    const now = Date.now()
    if (now > given) (opts.extend ?? extendTimeout)(now - given)
    given = now
  }
  // this test's own file goes while it waits, or two timings would each wait for the other
  rmSync(myFile(), { force: true })
  try {
    await take(aloneFile(), giveBack)
    try {
      const until = Date.now() + (opts.waitMs ?? ALONE_WAIT_MS)
      while (otherTests().length > 0 && Date.now() < until) {
        await sleep(POLL_MS)
        giveBack()
      }
      const othersRunning = otherTests().length
      const quietUntil = Date.now() + (opts.quietMs ?? QUIET_WAIT_MS)
      let busy: number | null = null
      while (Date.now() < quietUntil) {
        busy = await busyShare(1_000)
        giveBack()
        if (busy <= (opts.quietBusy ?? QUIET_BUSY)) break
      }
      giveBack()
      const waitedMs = given - t0
      const value = await measure()
      return { value, waitedMs, othersRunning, busy }
    } finally {
      rmSync(aloneFile(), { force: true })
    }
  } finally {
    writeFileSync(myFile(), String(process.pid))
  }
}
