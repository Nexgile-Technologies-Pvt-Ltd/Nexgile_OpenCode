/**
 * Work with whole packages in processes of their own (#1661): one that takes too much memory is ended alone, and the service neither grows
 * nor waits. How much a process has is known on Linux only.
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { addedByWindows } from '../../../__tests__/windows-environment.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner } from '../../../specs/checks/runner.ts'
import { createPackageProcesses, mostMemoryOf, type PackageTask } from '../pool.ts'
import { OwnProcess, type OwnProcessOptions } from '../process.ts'

const MB = 1024 * 1024
const folder = await mkdtemp(join(tmpdir(), 'nexgile-process-'))
const child = pathToFileURL(join(folder, 'child.ts'))
/** Does what each task says, and tells who it is. */
await writeFile(child, `
const kept = []
process.on('message', async ({ id, take = 0, wait = 0, end = false, tidy = false, name }) => {
  if (end) process.exit(3)
  for (let i = 0; i < take; i += 10) kept.push(new Uint8Array(10 * ${MB}).fill(1))
  if (wait) await Bun.sleep(wait)
  if (name === 'forget') kept.length = 0
  process.send({ id, ok: true, result: { pid: process.pid, env: Object.keys(process.env), folder: process.cwd() } })
  if (tidy) setTimeout(() => { kept.length = 0; Bun.gc(true) })
})
process.on('disconnect', () => process.exit())
`)

interface Task { id: number; take?: number; wait?: number; end?: boolean; tidy?: boolean; name?: string }
interface Said { pid: number; env: string[]; folder: string }
const closing: Array<() => void> = []
afterEach(() => closing.splice(0).forEach((close) => close()))
afterAll(() => rm(folder, { recursive: true, force: true }))
const runner = (options: Partial<OwnProcessOptions> = {}, { workers = 1, timeoutMs = 20_000 } = {}) => {
  const one = createThreadRunner<Task, Said>({ timeoutMs, maxQueued: 10, workers, createWorker: () => new OwnProcess({ child, mostMemory: () => 500 * MB, free: () => 10_000 * MB, ...options }) })
  closing.push(one.close)
  return one
}
const isAlive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
const isGone = async (pid: number, seconds = 2) => {
  for (let i = 0; i < seconds * 20 && isAlive(pid); i++) await Bun.sleep(50)
  return !isAlive(pid)
}

describe('a process that works like a thread', () => {
  test('does one task after the other, knows nothing of the service, and ends when nobody needs it for a while', async () => {
    const one = runner({ staysMs: 300 })
    const first = await one.run({})
    expect(first.pid).not.toBe(process.pid)
    expect(first.env.filter((name) => !['BUN_RUNTIME_TRANSPILER_CACHE_PATH', 'SystemRoot'].includes(name) && !(process.platform === 'win32' && name === 'PATH') && !addedByWindows(name))).toEqual([])
    expect((await one.run({})).pid).toBe(first.pid)
    expect(await isGone(first.pid)).toBe(true)
    // the next task starts another one
    const next = await one.run({})
    expect(next.pid).not.toBe(first.pid)
    one.close()
    expect(await isGone(next.pid)).toBe(true)
  })

  test('that ends in the middle of a task fails this one, and the next one gets another process', async () => {
    const one = runner()
    const error = await one.run({ end: true }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ChecksUnavailable)
    expect((await one.run({})).pid).toBeGreaterThan(0)
  })

  test('that takes too long is ended with its task, and not only forgotten', async () => {
    const one = runner({}, { timeoutMs: 700 })
    const { pid } = await one.run({})
    await expect(one.run({ wait: 60_000 })).rejects.toBeInstanceOf(ChecksStopped)
    expect(await isGone(pid)).toBe(true)
  })

  test('no more than two wait for the next task', async () => {
    const one = runner({}, { workers: 5 })
    const pids = (await Promise.all(Array.from({ length: 5 }, () => one.run({ wait: 100 })))).map(({ pid }) => pid)
    expect(new Set(pids).size).toBe(5)
    await Bun.sleep(300)
    expect(pids.filter(isAlive)).toHaveLength(2)
  })

  test('one that waits takes the next task, also when the place before it is empty', async () => {
    const one = runner({}, { workers: 3 })
    // the first one is over last, and two wait already
    const [first, ...others] = (await Promise.all([300, 50, 50].map((wait) => one.run({ wait })))).map(({ pid }) => pid)
    expect(await isGone(first!)).toBe(true)
    for (let i = 0; i < 4; i++) expect(others).toContain((await one.run({})).pid)
  })
})

describe.skipIf(process.platform !== 'linux')('its memory', () => {
  test('that takes more than its task may have is ended, says that asking again does not help, and the service has not grown', async () => {
    const one = runner({ mostMemory: (task) => ((task as Task).name === 'large' ? 700 : 300) * MB })
    const { pid } = await one.run({})
    const before = process.memoryUsage.rss()
    await expect(one.run({ take: 450, wait: 20_000 })).rejects.toBeInstanceOf(ChecksStopped)
    expect(await isGone(pid)).toBe(true)
    expect(process.memoryUsage.rss() - before).toBeLessThan(100 * MB)
    // a task that may have more
    expect((await one.run({ name: 'large', take: 450, wait: 500 })).pid).toBeGreaterThan(0)
  })

  test('that still has much after its answer does not stay', async () => {
    const one = runner({ mostMemory: () => 900 * MB })
    const { pid } = await one.run({ take: 450 })
    expect(await isGone(pid)).toBe(true)
    // far too much is not looked at a second time
    const { pid: next } = await one.run({ take: 750, tidy: true })
    await Bun.sleep(300)
    expect(isAlive(next)).toBe(false)
  })

  test('that tidies up after its answer stays for the next task, and ends when nobody needs it', async () => {
    const one = runner({ mostMemory: () => 900 * MB, staysMs: 1_500 })
    const { pid } = await one.run({ take: 450, tidy: true })
    await Bun.sleep(1_500)
    expect((await one.run({ take: 450, tidy: true })).pid).toBe(pid)
    // also when the next one comes before anybody has looked
    expect((await one.run({})).pid).toBe(pid)
    expect(await isGone(pid, 5)).toBe(true)
  })

  test('when the machine has nothing left, those that only wait go first, and then the largest one: it can be asked for again', async () => {
    let free = 10_000 * MB
    const one = runner({ mostMemory: () => 900 * MB, free: () => free }, { workers: 3 })
    const waits = await one.run({})
    const small = one.run({ wait: 3_000 })
    const large = one.run({ take: 450, wait: 60_000 }).catch((e: unknown) => e)
    const { pid: rests } = await one.run({ wait: 1_000 })
    expect([waits.pid, rests].filter(isAlive).length).toBeGreaterThan(0)
    free = 50 * MB
    expect(await isGone(rests)).toBe(true)
    expect(await large).toBeInstanceOf(ChecksUnavailable)
    free = 10_000 * MB
    expect((await small).pid).toBeGreaterThan(0)
  })

  test('one that is alone and has no room is told so', async () => {
    const one = runner({ mostMemory: () => 900 * MB, free: () => 50 * MB })
    await expect(one.run({ take: 450, wait: 20_000 })).rejects.toBeInstanceOf(ChecksStopped)
    // a small one always has room
    expect((await one.run({ wait: 300 })).pid).toBeGreaterThan(0)
  })
})

describe('the processes of Studio', () => {
  test('what reads more than one version of a package may have more memory than a check', () => {
    expect((['look', 'propose', 'compare', 'join'] as const).map((task) => mostMemoryOf({ task }))).toEqual([1024 * MB, 1024 * MB, 1536 * MB, 1536 * MB])
  })

  test('each part of Studio gets its answer from the same process', async () => {
    const processes = createPackageProcesses()
    closing.push(processes.close)
    const run = (task: PackageTask) => processes.run(task)
    expect(await run({ of: 'reading', task: 'values', files: [['agents/a.yaml', 'id: a\n']] })).toEqual([{ id: 'a' }])
    expect(await run({ of: 'releases', task: 'show', report: new Uint8Array(), now: 0 })).toBeNull()
    expect(await run({ of: 'tests', task: 'decision', files: [], tests: { kind: 'rule', id: 'none' }, decision: {} })).toMatchObject({ problem: expect.any(String) })
  }, 20_000)
})
