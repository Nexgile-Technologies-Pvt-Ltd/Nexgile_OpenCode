/** SAF-3: the process of the small model: what happens when it ends, hangs, grows, does not start, or is asked by many at once. */
import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { NotNow } from '../../../contracts/index.ts'
import { type MeaningFinder, type MeaningFinderOptions, MeaningsAway, processMeaningFinder } from '../finder.ts'

const PRETEND = join(import.meta.dir, 'pretend-worker.ts')
const open: MeaningFinder[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

function setUp(options: MeaningFinderOptions = {}, way = '') {
  const started: number[] = []
  const said: string[] = []
  const finder = processMeaningFinder({
    command: [process.execPath, PRETEND, way], freeBytes: () => 1e10, startAgainMs: 100, ...options,
    onStart: (pid) => started.push(pid),
    log: { warn: (event, fields) => said.push([event, ...Object.values(fields ?? {})].join(' ')) },
  })
  open.push(finder)
  return { finder, started, said }
}
const KLEIN = [{ kind: 'name' as const, start: 5, end: 10, sure: 0.9 }]
const isGone = (pid: number) => {
  try {
    process.kill(pid, 0)
    return false
  } catch {
    return true
  }
}
const whyOf = async (work: Promise<unknown>) => work.then(() => 'it answered', (error: unknown) => (error instanceof MeaningsAway ? error.why : (error as Error).message))

describe('asking', () => {
  test('one process answers all, each in its place, and starts with the first text', async () => {
    const { finder, started } = setUp()
    expect(started).toHaveLength(0)
    expect(await finder.find([])).toEqual([])
    expect(started).toHaveLength(0)
    const all = await Promise.all(Array.from({ length: 200 }, (_, i) => finder.find([`Frau Klein ${i}`, `nobody ${i}`])))
    expect(all).toEqual(Array.from({ length: 200 }, () => [KLEIN, []]))
    expect(started).toHaveLength(1)
  })

  test('a text that was asked before does not go to the process again', async () => {
    const { finder, started } = setUp()
    await finder.find(['Frau Klein'])
    process.kill(started[0]!, 'SIGKILL')
    await Bun.sleep(100)
    expect(await finder.find(['Frau Klein', 'Frau Klein'])).toEqual([KLEIN, KLEIN])
    expect(started).toHaveLength(1)
  })

  test('texts that are too long for one line go in several', async () => {
    const { finder } = setUp()
    const texts = Array.from({ length: 5 }, (_, i) => `Frau Klein ${i} ${'x'.repeat(400_000)}`)
    expect((await finder.find([...texts, 'z'.repeat(2_500_000)])).map((found) => found.length)).toEqual([1, 1, 1, 1, 1, 0])
  })

  test('whoever is stopped does not wait, and the others do', async () => {
    const { finder } = setUp()
    const stop = new AbortController()
    const [first, second] = [finder.find(['SLOW Klein'], stop.signal), finder.find(['Frau Klein'])]
    stop.abort(new Error('the run was canceled'))
    expect(await whyOf(first)).toBe('the run was canceled')
    expect(await second).toEqual([KLEIN])
    expect(await whyOf(finder.find(['x'], stop.signal))).toBe('the run was canceled')
  })

  test('a long text is no silence, because the process says that it is at work', async () => {
    const { finder, started } = setUp({ silentMs: 250 })
    expect(await finder.find(['SLOW Klein'])).toEqual([KLEIN])
    expect(started).toHaveLength(1)
  })
})

describe('trouble', () => {
  test('killed while many wait: a new process answers them all', async () => {
    const { finder, started, said } = setUp()
    await finder.whyNot()
    const all = Promise.all([finder.find(['SLOW Klein']), ...Array.from({ length: 20 }, (_, i) => finder.find([`Frau Klein ${i}`, 'nobody']))])
    await Bun.sleep(50)
    process.kill(started[0]!, 'SIGKILL')
    const found = await all
    expect(found[0]).toEqual([KLEIN])
    for (const one of found.slice(1)) expect(one).toEqual([KLEIN, []])
    expect(started).toHaveLength(2)
    expect(said).toEqual(['name_finder_ended 41'])
  })

  test('killed just before a long text is written to it: a new process answers, and nothing fails unheard', async () => {
    const { finder, started } = setUp()
    await finder.whyNot()
    process.kill(started[0]!, 'SIGKILL')
    // it is gone, and this program has not looked yet
    Bun.sleepSync(50)
    expect((await finder.find([`Frau Klein ${'x'.repeat(900_000)}`])).map((found) => found.length)).toEqual([1])
    await Bun.sleep(10)
    expect(started).toHaveLength(2)
  })

  test('a text that ends each process is refused, and never goes on as if nothing were in it', async () => {
    const { finder, started } = setUp()
    const others = Array.from({ length: 5 }, (_, i) => finder.find([`Frau Klein ${i}`]))
    const bad = whyOf(finder.find(['END']))
    expect(await bad).toContain('ended twice')
    expect(await Promise.all(others)).toEqual(Array.from({ length: 5 }, () => [KLEIN]))
    expect(started.length).toBeGreaterThanOrEqual(2)
    expect(started.length).toBeLessThanOrEqual(4)
    expect(await finder.find(['after Klein'])).toEqual([[{ kind: 'name', start: 6, end: 11, sure: 0.9 }]])
  })

  test('a process that hangs is ended, and the text that did it is refused', async () => {
    const { finder, said } = setUp({ silentMs: 150 })
    expect(await whyOf(finder.find(['HANG']))).toContain('ended twice')
    expect(said).toContain('name_finder_hangs')
    expect(await finder.find(['Frau Klein'])).toEqual([KLEIN])
  })

  // how much a process takes is read where the Runtime works: on Linux and on macOS
  test.skipIf(process.platform === 'win32')('a process that takes too much memory is ended', async () => {
    const { finder, said } = setUp({ maxBytes: 200 * 1024 * 1024, watchMs: 50 })
    expect(await whyOf(finder.find(['GROW']))).toContain('ended twice')
    expect(said.some((line) => line.startsWith('name_finder_too_large'))).toBe(true)
  })

  test('too little memory: nothing starts, it is said once, and it goes by itself when there is room again', async () => {
    let free = 50 * 1024 * 1024
    const { finder, started, said } = setUp({ freeBytes: () => free })
    expect(await whyOf(finder.find(['Frau Klein']))).toBe('too_little_memory')
    expect(await whyOf(finder.find(['Frau Klein']))).toBe('too_little_memory')
    expect(await finder.whyNot()).toBe('too_little_memory')
    expect(started).toHaveLength(0)
    expect(said).toEqual(['name_finder_away too_little_memory'])
    free = 1e10
    await Bun.sleep(150)
    expect(await finder.whyNot()).toBeNull()
    expect(await finder.find(['Frau Klein'])).toEqual([KLEIN])
  })

  for (const way of ['broken', 'noise', 'silent']) {
    test(`a process that is ${way} at its start`, async () => {
      const { finder } = setUp({ startMs: 700 }, way)
      expect(await whyOf(finder.find(['Frau Klein']))).toBe('does_not_start')
    })
  }

  test('a program that is not there', async () => {
    const { finder } = setUp({ command: ['/no/such/program'] })
    expect(await finder.whyNot()).toBe('does_not_start')
  })

  test('the engine takes it for something that passes, and no text stands in it', async () => {
    const { finder } = setUp({ freeBytes: () => 0 })
    const error = await finder.find(['Frau Klein']).catch((err: unknown) => err)
    expect(NotNow.is(error)).toBe(true)
    expect(String(error)).not.toContain('Klein')
  })
})

describe('the end', () => {
  test('nobody asked for a while: the process ends, and the next text starts one', async () => {
    const { finder, started } = setUp({ idleMs: 100 })
    await finder.find(['Frau Klein'])
    await Bun.sleep(300)
    expect(isGone(started[0]!)).toBe(true)
    expect(await finder.find(['Herr Klein'])).toEqual([KLEIN])
    expect(started).toHaveLength(2)
  })

  test('the program stops: whoever waits hears it, and no process is left', async () => {
    const { finder, started } = setUp()
    const waits = whyOf(finder.find(['SLOW']))
    await Bun.sleep(150)
    await finder.close()
    expect(await waits).toBe('closed')
    expect(isGone(started[0]!)).toBe(true)
    expect(await whyOf(finder.find(['Frau Klein']))).toBe('closed')
  })

  test('the program is killed: the real process sees it and ends', async () => {
    const program = Bun.spawn([process.execPath, '-e', `
      const { processMeaningFinder } = await import(${JSON.stringify(join(import.meta.dir, '../finder.ts'))})
      const finder = processMeaningFinder({ onStart: (pid) => console.log(pid) })
      await finder.find(['Sehr geehrte Frau Ziegenhals'])
      console.log('found')
      await Bun.sleep(60_000)`], { stdout: 'pipe', stderr: 'inherit' })
    let text = ''
    for await (const part of program.stdout as unknown as AsyncIterable<Uint8Array>) {
      text += new TextDecoder().decode(part)
      if (text.includes('found')) break
    }
    const pid = Number(text.split('\n')[0])
    expect(isGone(pid)).toBe(false)
    program.kill('SIGKILL')
    await program.exited
    for (let i = 0; i < 40 && !isGone(pid); i++) await Bun.sleep(50)
    expect(isGone(pid)).toBe(true)
  })
})
