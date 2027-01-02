/** Processes that share the memory of one container. What else ends one is tested with the readers of documents and of packages. */
import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as fs from 'node:fs'
import { getPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from '@nexgile/agent-spec/file-kinds'
import { takeAwayLeft } from '@nexgile/file-readers/folders'
import { NotNow } from '../../contracts/index.ts'
import { NO_ROOM_ON_DISK } from '../disk.ts'
import { behind, NoRoomOnDisk, ownProcess } from '../index.ts'
import { roomInContainer } from '../memory.ts'

const folder = mkdtempSync(join(tmpdir(), 'own-process-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const MB = 1024 * 1024
let count = 0

/** A process that writes its number into a file when it begins, takes so much memory, and answers when it may. */
function grows(name: string): { child: string; begun: () => number[] } {
  const begun = join(folder, `begun-${++count}`)
  writeFileSync(begun, '')
  const child = join(folder, `child-${count}.ts`)
  writeFileSync(child, `import { appendFileSync } from 'node:fs'
const [most, ms] = (await Bun.stdin.text()).split(' ').map(Number)
appendFileSync(${JSON.stringify(begun)}, process.pid + '\\n')
const all: Uint8Array[] = []
while (all.length * 10 < most!) { all.push(new Uint8Array(10_485_760).fill(1)); await Bun.sleep(1) }
await Bun.sleep(ms!)
console.log(${JSON.stringify(name)}, all.length)
export {}
`)
  return { child, begun: () => readFileSync(begun, 'utf8').split('\n').filter(Boolean).map(Number) }
}
/** How many of these processes are there. */
const alive = (pids: readonly number[]): number =>
  pids.filter((pid) => {
    try {
      return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'))
    } catch {
      return false
    }
  }).length
const work = (mb: number, ms = 0) => new TextEncoder().encode(`${mb} ${ms}`)

describe.skipIf(process.platform !== 'linux')('the memory of the container', () => {
  test('the largest one is ended when there is little left, the other one goes on, and the first is tried once more alone', async () => {
    const { child, begun } = grows('done')
    // only two of them together are too much, and not before both have what they want
    let isFull = false
    const room = async () => (isFull && alive(begun()) > 1 ? 100 * MB : 500 * MB)
    const { run } = ownProcess({ child, atOnce: 2, mostMs: 20_000, mostMemory: 1_000 * MB, room })
    const smaller = run(work(260, 3_000))
    const larger = run(work(400, 2_500))
    setTimeout(() => (isFull = true), 1_500)
    expect(await smaller).toEqual({ ok: true, said: 'done 26\n' })
    expect(begun()).toHaveLength(2)
    expect(await larger).toEqual({ ok: true, said: 'done 40\n' })
    expect(begun()).toHaveLength(3)
  }, 20_000)

  test('one that has no room alone either is said to have none, and the next one can work', async () => {
    const { child, begun } = grows('done')
    const { run } = ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB, room: async () => 100 * MB })
    expect(await run(work(300, 5_000))).toEqual({ ok: false, why: 'no_room' })
    expect(begun()).toHaveLength(2)
    expect(await run(work(20))).toEqual({ ok: true, said: 'done 2\n' })
  })

  test('several that have no room wait for each other', async () => {
    const { child, begun } = grows('done')
    let most = 0
    const { run } = ownProcess({
      child, atOnce: 3, mostMs: 20_000, mostMemory: 1_000 * MB,
      room: async () => {
        const now = alive(begun())
        if (begun().length > 3) most = Math.max(most, now)
        return now > 1 ? 100 * MB : 500 * MB
      },
    })
    expect(await Promise.all([1, 2, 3].map(() => run(work(250, 400))))).toEqual(Array(3).fill({ ok: true, said: 'done 25\n' }))
    expect([begun().length >= 5, most]).toEqual([true, 1])
  }, 20_000)

  test('it comes behind the Runtime when all processors have work, with all that it starts', async () => {
    const child = join(folder, 'second.ts')
    writeFileSync(child, `import { getPriority } from 'node:os'
await Bun.sleep(100)
const inside = Bun.spawnSync([process.execPath, '-e', "console.log(require('node:os').getPriority())"]).stdout.toString()
console.log(getPriority(), Number(inside))
export {}
`)
    expect(await ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB }).run(work(0))).toEqual({ ok: true, said: `${getPriority() + 5} ${getPriority() + 5}\n` })
  })

  test('one that the system has ended is tried once more, and the system ends it before the Runtime', async () => {
    const path = join(folder, 'ended')
    const child = join(folder, 'ended.ts')
    writeFileSync(path, '')
    writeFileSync(child, `import { appendFileSync, readFileSync } from 'node:fs'
await Bun.sleep(100)
appendFileSync(${JSON.stringify(path)}, readFileSync('/proc/self/oom_score_adj', 'utf8'))
if (readFileSync(${JSON.stringify(path)}, 'utf8').split('\\n').length < 3) process.kill(process.pid, 'SIGKILL')
console.log('done')
export {}
`)
    expect(await ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB }).run(work(0))).toEqual({ ok: true, said: 'done\n' })
    expect(readFileSync(path, 'utf8')).toBe('1000\n1000\n')
  })

  test('one that is canceled does not begin once more', async () => {
    const { child, begun } = grows('done')
    const canceled = new AbortController()
    const { run } = ownProcess({ child, atOnce: 2, mostMs: 20_000, mostMemory: 1_000 * MB, room: async () => 100 * MB })
    const other = run(work(20, 1_500))
    const large = run(work(300, 5_000), { signal: canceled.signal })
    large.catch(() => {})
    await Bun.sleep(1_000)
    canceled.abort(new Error('canceled'))
    await expect(large).rejects.toThrow('canceled')
    await other
    expect(begun()).toHaveLength(2)
  })
})

describe('how much a container can still take', () => {
  function container(files: Record<string, string>): string {
    const root = join(folder, `container-${++count}`)
    mkdirSync(join(root, 'memory'), { recursive: true })
    for (const [name, text] of Object.entries(files)) appendFileSync(join(root, name), text)
    return root
  }

  test.each([
    ['its limit without what it has, and files that are only kept in memory do not count', { 'memory.max': '1073741824\n', 'memory.current': '900000000\n', 'memory.stat': 'anon 600000000\nfile 300000000\ninactive_file 200000000\nactive_file 50000000\nslab 1\n' }, 1073741824 - 900000000 + 250000000],
    ['the same on an older system', { 'memory/memory.limit_in_bytes': '1073741824\n', 'memory/memory.usage_in_bytes': '900000000\n', 'memory/memory.stat': 'inactive_file 1\nactive_file 1\ntotal_inactive_file 200000000\ntotal_active_file 50000000\n' }, 1073741824 - 900000000 + 250000000],
    ['nobody knows without a limit', { 'memory.max': 'max\n', 'memory.current': '900000000\n', 'memory.stat': '' }, null],
    ['nobody knows without a limit on an older system', { 'memory/memory.limit_in_bytes': '9223372036854771712\n', 'memory/memory.usage_in_bytes': '900000000\n', 'memory/memory.stat': '' }, null],
    ['nobody knows where no file says it', {}, null],
    ['nor when a part is missing', { 'memory.max': '1073741824\n' }, null],
  ])('%s', async (_, files, room) => {
    expect(await roomInContainer(container(files as Record<string, string>))).toBe(room)
  })
})

describe.skipIf(process.platform !== 'linux')('one that starts programs of the system itself', () => {
  /** Says what it hears, starts a program that would go on for minutes, writes a file, and answers or waits. */
  const starter = (then: string): { child: string; begun: () => number[]; folder: () => string } => {
    const [begun, where] = [join(folder, `begun-${++count}`), join(folder, `where-${count}`)]
    writeFileSync(begun, '')
    const child = join(folder, `child-${count}.ts`)
    writeFileSync(child, `import { appendFileSync, writeFileSync } from 'node:fs'
const other = Bun.spawn(['sh', '-c', 'sleep 300 & echo $! >> ${begun}; wait'], { env: { PATH: process.env.PATH ?? '' }, stdout: 'ignore', stderr: 'ignore' })
appendFileSync(${JSON.stringify(begun)}, process.pid + '\\n' + other.pid + '\\n')
writeFileSync(${JSON.stringify(where)}, process.env.TMPDIR ?? '')
if (process.env.TMPDIR) writeFileSync(process.env.TMPDIR + '/left.txt', 'words of a file')
await Bun.sleep(300)
${then}
export {}
`)
    return { child, begun: () => readFileSync(begun, 'utf8').split('\n').filter(Boolean).map(Number), folder: () => readFileSync(where, 'utf8') }
  }

  test('gets the way to them and an empty folder, and nothing is left of either when it has answered', async () => {
    process.env.MADE_UP_SECRET = 'made-up-secret'
    const one = starter(`console.log(JSON.stringify(Object.keys(process.env))); process.exit(0)`)
    const { run } = ownProcess({ child: one.child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB })
    const answer = await run(work(0), { startsOthers: true })
    delete process.env.MADE_UP_SECRET
    expect(answer.ok && (JSON.parse(answer.said) as string[]).filter((name) => !/^(BUN_|SystemRoot)/.test(name)).sort()).toEqual(['PATH', 'TMPDIR'])
    expect(one.begun()).toHaveLength(3)
    await Bun.sleep(100)
    expect(alive(one.begun())).toBe(0)
    expect(one.folder()).toStartWith(tmpdir())
    expect(existsSync(one.folder())).toBe(false)
  }, 20_000)

  test('one whose work is stopped while its folder is made ends at once', async () => {
    const one = starter('await Bun.sleep(300_000)')
    const { run } = ownProcess({ child: one.child, atOnce: 1, mostMs: 15_000, mostMemory: 1_000 * MB })
    const stop = new AbortController()
    let asked = 0
    // the second question is the last one before the folder is made
    const signal = Object.assign(stop.signal, { throwIfAborted: () => {
      AbortSignal.prototype.throwIfAborted.call(stop.signal)
      if (++asked === 2) queueMicrotask(() => stop.abort(new Error('The run was canceled')))
    } })
    const began = Date.now()
    await expect(run(work(0), { startsOthers: true, signal })).rejects.toThrow('The run was canceled')
    expect(Date.now() - began).toBeLessThan(5_000)
  }, 20_000)

  test('all of them end with it when it takes too long, or when nobody waits any more', async () => {
    const [slow, given] = [starter('await Bun.sleep(300_000)'), starter('await Bun.sleep(300_000)')]
    const late = ownProcess({ child: slow.child, atOnce: 1, mostMs: 1_500, mostMemory: 1_000 * MB })
    expect((await late.run(work(0), { startsOthers: true })).ok).toBe(false)
    const stop = new AbortController()
    const { run } = ownProcess({ child: given.child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB })
    setTimeout(() => stop.abort(new Error('The run was canceled')), 1_500)
    await expect(run(work(0), { startsOthers: true, signal: stop.signal })).rejects.toThrow('The run was canceled')
    await Bun.sleep(200)
    for (const one of [slow, given]) {
      expect(one.begun()).toHaveLength(3)
      expect([alive(one.begun()), existsSync(one.folder())]).toEqual([0, false])
    }
  }, 20_000)

  test('what it has written stays when the Runtime itself is killed, and the next one that looks takes it away', async () => {
    const one = starter(`await Bun.write(process.env.TMPDIR + '/letter.pdf', 'the letter of a customer')\nawait Bun.sleep(300_000)`)
    const program = `
      import { ownProcess } from ${JSON.stringify(join(import.meta.dir, '../index.ts'))}
      await ownProcess({ child: ${JSON.stringify(one.child)}, atOnce: 1, mostMs: 20_000, mostMemory: 1e9 }).run(new Uint8Array(1), { startsOthers: true })
    `
    // a temporary folder of its own: others work in that of the machine meanwhile
    const temporary = mkdtempSync(join(folder, 'temporary-'))
    const runtime = Bun.spawn([process.execPath, '-e', program], { env: { ...process.env, TMPDIR: temporary }, stdout: 'ignore', stderr: 'inherit' })
    try {
      const letter = (): string => join(one.folder(), 'letter.pdf')
      for (const last = performance.now() + 15_000; (one.begun().length < 3 || !existsSync(letter())) && performance.now() < last; ) await Bun.sleep(20)
      runtime.kill('SIGKILL')
      await runtime.exited
      await Bun.sleep(200)
      expect(existsSync(letter())).toBe(true)
      expect(one.folder()).toStartWith(temporary)
      const stop = takeAwayLeft({ root: temporary, leftAfterMs: 100, everyMs: 100 })
      for (const last = performance.now() + 5_000; existsSync(one.folder()) && performance.now() < last; ) await Bun.sleep(20)
      stop()
      expect(existsSync(one.folder())).toBe(false)
    } finally {
      runtime.kill('SIGKILL')
      for (const pid of one.begun()) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          // it ended with the others
        }
      }
    }
  }, 30_000)

  test('the memory of all of them counts together', async () => {
    const [begun, child] = [join(folder, `begun-${++count}`), join(folder, `child-${count}.ts`)]
    writeFileSync(begun, '')
    const { child: large } = grows('large')
    writeFileSync(child, `const other = Bun.spawn(['bun', ${JSON.stringify(large)}], { env: { PATH: process.env.PATH ?? '' }, stdin: new TextEncoder().encode('600 20000'), stdout: 'ignore' })
await other.exited
console.log('done')
export {}
`)
    const { run } = ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 400 * MB })
    expect(await run(work(0), { startsOthers: true })).toMatchObject({ ok: false })
  }, 25_000)

  test('without the word for it, it hears nothing of the system', async () => {
    const one = starter(`console.log(JSON.stringify([process.env.PATH, process.env.TMPDIR])); process.exit(0)`)
    const { run } = ownProcess({ child: one.child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB })
    expect(await run(work(0))).toEqual({ ok: true, said: '[null,null]\n' })
    for (const pid of one.begun()) try { process.kill(pid, 'SIGKILL') } catch { /* it is gone */ }
  })
})

describe('a file of which the process asks for the places that it needs', () => {
  /** Reads these places one after the other, and says how long they are and what they are together. */
  const asks = join(folder, 'asks.ts')
  writeFileSync(asks, `import { givenFile } from ${JSON.stringify(join(import.meta.dir, '../asked.ts'))}
const file = await givenFile()
const hash = new Bun.CryptoHasher('sha256')
let length = 0
console.log('size', file.length)
for (const [from, to] of JSON.parse(process.argv[2]!)) {
  const bytes = file.subarray(from, to)
  length += bytes.length
  hash.update(bytes)
}
console.log(length, hash.digest('hex'), 'why? because')
`)
  const file = new Uint8Array(5 * MB + 12_345).map((_, at) => (at * 31 + (at >> 12)) & 0xff)
  const readable = (asked: Array<[number, number]> = [], whenRead: () => void = () => {}): Readable => ({
    size: file.length,
    async read(from, to) {
      asked.push([from, to])
      whenRead()
      return file.subarray(from, to)
    },
  })
  const run = (given: Uint8Array | Readable, places: Array<[number, number?]>) =>
    ownProcess({ child: asks, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB }).run(given, { args: [JSON.stringify(places)] })
  const places: Array<[number, number?]> = [[0, 10], [file.length - 22], [MB - 5, MB + 5], [100, 3 * MB + 7], [0], [7, 7], [file.length, file.length + 5], [3 * MB, 3 * MB + 1]]

  test('they are the same as those of a file that lies there as a whole', async () => {
    const asked: Array<[number, number]> = []
    const whole = await run(file, places)
    expect(whole).toMatchObject({ ok: true })
    expect(await run(readable(asked), places)).toEqual(whole)
    expect(asked.every(([from, to]) => to - from <= MB && to <= file.length)).toBe(true)
  }, 20_000)

  test('of a large file only those places are fetched, and one that was just read is not fetched again', async () => {
    const asked: Array<[number, number]> = []
    await run(readable(asked), [[file.length - 100], [10, 20], [30, 40], [file.length - 50]])
    expect(asked).toEqual([[5 * MB, file.length], [0, MB]])
  }, 20_000)

  test('of large ones fewer are at work than of all, and a small one waits for none of them, also when some that waited are not wanted any more', async () => {
    const log = join(folder, 'large.log')
    writeFileSync(log, '')
    const child = join(folder, 'large.ts')
    writeFileSync(child, `import { appendFileSync } from 'node:fs'
const [name, ms] = process.argv.slice(2)
appendFileSync(${JSON.stringify(log)}, '+' + name + '\\n')
await Bun.sleep(Number(ms))
appendFileSync(${JSON.stringify(log)}, '-' + name + '\\n')
console.log(name)
export {}
`)
    const { run: begin } = ownProcess({ child, atOnce: 3, largeOnes: { from: 5 * MB, atOnce: 2 }, mostMs: 20_000, mostMemory: 1_000 * MB })
    const goes = (name: string, given: Uint8Array | Readable, ms: number, signal?: AbortSignal) => begin(given, { args: [name, String(ms)], ...(signal && { signal }) })
    const stop = new AbortController()
    const large = ['L1', 'L2', 'L3', 'L4'].map((name, at) => goes(name, at % 2 === 0 ? readable() : file, 700))
    const notWanted = goes('L5', readable(), 700, stop.signal).catch((error: Error) => error.message)
    const last = goes('L6', readable(), 100)
    const small = [goes('s1', new Uint8Array(10), 50), goes('s2', { size: 5 * MB - 1, read: async (from, to) => new Uint8Array(to - from) }, 50)]
    stop.abort(new Error('not any more'))
    expect(await notWanted).toBe('not any more')
    expect(await Promise.all([...large, last, ...small])).toEqual(['L1', 'L2', 'L3', 'L4', 'L6', 's1', 's2'].map((said) => ({ ok: true, said: `${said}\n` })))
    const lines = readFileSync(log, 'utf8').split('\n').filter(Boolean)
    const most = (of: RegExp): number => Math.max(...lines.map((_, at) => lines.slice(0, at + 1).filter((line) => of.test(line)).reduce((open, line) => open + (line[0] === '+' ? 1 : -1), 0)))
    expect([most(/L/), most(/./)]).toEqual([2, 3])
    // both small ones are done before the third large one begins
    expect(lines.indexOf('-s2')).toBeLessThan(lines.indexOf('+L3'))
    expect(lines.some((line) => line.includes('L5'))).toBe(false)
  }, 20_000)

  test('when they cannot be read, the work ends with that, and the place is free again', async () => {
    const lost = ownProcess({ child: asks, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB })
    const args = [JSON.stringify([[0]])]
    let left = 2
    await expect(lost.run(readable([], () => { if (left-- === 0) throw new Error('the store is away') }), { args })).rejects.toThrow('the store is away')
    await expect(lost.run({ size: 100, read: async () => new Uint8Array(3) }, { args })).rejects.toThrow('other bytes than it said')
    expect((await lost.run(file, { args })).ok).toBe(true)
  }, 20_000)

  test('a process that asks for what is no place of the file gets nothing', async () => {
    for (const question of ['?0 101', '?5 5', '?-1 5', '?0 1 2', '?0', '?9999999999999999999999999999999999999999999999999999 1', `?0 ${2 * MB}`]) {
      const child = join(folder, `asks-${++count}.ts`)
      writeFileSync(child, `console.log(${JSON.stringify(question)})\nawait Bun.sleep(30_000)\n`)
      const asked: Array<[number, number]> = []
      const size = question.endsWith(String(2 * MB)) ? 4 * MB : 100
      const answer = await ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB }).run({ size, read: async (from, to) => (asked.push([from, to]), new Uint8Array(to - from)) })
      expect([question, answer, asked]).toEqual([question, { ok: false, why: 'broken' }, []])
    }
  }, 60_000)

  test('one that ends before it has read it is said to be broken, and one that takes too long is ended', async () => {
    const [gone, deaf] = [join(folder, 'gone.ts'), join(folder, 'deaf.ts')]
    writeFileSync(gone, 'console.log("?0 100")\nprocess.exit(3)\n')
    writeFileSync(deaf, 'await new Promise((resolve) => setTimeout(resolve, 60_000))\n')
    expect(await ownProcess({ child: gone, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB }).run(readable())).toEqual({ ok: false, why: 'broken' })
    expect(await ownProcess({ child: deaf, atOnce: 1, mostMs: 1_000, mostMemory: 1_000 * MB }).run(readable())).toEqual({ ok: false, why: 'too_much' })
    const stop = new AbortController()
    setTimeout(() => stop.abort(new Error('stopped')), 300)
    await expect(ownProcess({ child: deaf, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB }).run(readable(), { signal: stop.signal })).rejects.toThrow('stopped')
  }, 20_000)

  test('one that dies while a large piece is fetched for it, and nobody has heard yet that it is gone', async () => {
    const [child, pid] = [join(folder, 'dies.ts'), join(folder, 'dies.pid')]
    writeFileSync(child, `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(pid)}, String(process.pid))\nconsole.log('?0 ${MB}')\nawait Bun.sleep(60_000)\nexport {}\n`)
    const answer = await ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB }).run({
      size: 4 * MB,
      async read(from, to) {
        process.kill(Number(readFileSync(pid, 'utf8')), 'SIGKILL')
        // it is gone, and this program has not looked yet
        Bun.sleepSync(50)
        return new Uint8Array(to - from)
      },
    })
    expect(answer).toMatchObject({ ok: false })
    // a write that failed and that nobody hears makes this test fail here, and ends a whole Runtime
    await Bun.sleep(10)
  }, 20_000)

  test('something can stand before the file', async () => {
    const both = new Uint8Array(Buffer.concat([new Uint8Array([1, 2, 3]), file]))
    for (const given of [file, readable()]) {
      const one = behind(new Uint8Array([1, 2, 3]), given)
      expect(one.size).toBe(both.length)
      for (const [from, to] of [[0, 2], [0, 3], [1, 9], [3, 5], [7, MB]] as const) expect(await one.read(from, to)).toEqual(both.subarray(from, to))
    }
  })
})

/** An update of the machine, or Ctrl+C in a terminal, says "stop" to every process of the Runtime at the same moment, not to the Runtime alone. */
describe.skipIf(process.platform === 'win32')('one that somebody else tells to stop', () => {
  /** Tells itself what it is told, so many times, each time in a process of its own, and answers after that. */
  function told(signal: NodeJS.Signals, times: number): { child: string; begun: () => number } {
    const begun = join(folder, `begun-${++count}`)
    writeFileSync(begun, '')
    const child = join(folder, `child-${count}.ts`)
    writeFileSync(child, `import { appendFileSync, readFileSync } from 'node:fs'
appendFileSync(${JSON.stringify(begun)}, 'x')
const text = await Bun.stdin.text()
if (readFileSync(${JSON.stringify(begun)}, 'utf8').length <= ${times}) {
  process.kill(process.pid, ${JSON.stringify(signal)})
  await Bun.sleep(60_000)
}
console.log(text)
`)
    return { child, begun: () => readFileSync(begun, 'utf8').length }
  }
  const page = new TextEncoder().encode('a page')

  test('says nothing about the bytes, so the work is done once more', async () => {
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
      const { child, begun } = told(signal, 1)
      const { run } = ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB })
      expect(await run(page)).toEqual({ ok: true, said: 'a page\n' })
      expect(begun()).toBe(2)
    }
  }, 20_000)

  test('when the Runtime is told it too, the work ends with it, and nobody hears that the bytes are broken', async () => {
    const { child, begun } = told('SIGTERM', 9)
    const stop = new AbortController()
    const { run } = ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB })
    const reading = run(page, { signal: stop.signal })
    while (begun() === 0) await Bun.sleep(5)
    stop.abort(new Error('The program stops'))
    await expect(reading).rejects.toThrow('The program stops')
    expect(begun()).toBeLessThan(3)
    // told again and again: that is a failure, and still nothing about the bytes
    await expect(run(page)).rejects.toThrow('was told to stop')
  }, 20_000)
})

describe('one that starts programs of the system itself, on a disk without room', () => {
  const child = join(folder, 'full.ts')
  writeFileSync(child, `process.exit(${NO_ROOM_ON_DISK})\n`)
  const one = ownProcess({ child, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB })

  test('says that it is not the time for it, and nothing about the bytes', async () => {
    const error = await one.run(work(0), { startsOthers: true }).catch((err: unknown) => err)
    expect([error instanceof NoRoomOnDisk, NotNow.is(error)]).toEqual([true, true])
    // its place is free again
    expect(await one.run(work(0))).toEqual({ ok: false, why: 'broken' })
  })

  test('does not even begin when there is no room for its folder', async () => {
    const make = spyOn(fs, 'mkdtempSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
    })
    try {
      await expect(one.run(work(0), { startsOthers: true })).rejects.toBeInstanceOf(NoRoomOnDisk)
      expect(make).toHaveBeenCalledTimes(1)
    } finally {
      make.mockRestore()
    }
  })
})
