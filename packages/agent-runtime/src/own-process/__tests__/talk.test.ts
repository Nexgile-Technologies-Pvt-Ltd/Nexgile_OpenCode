/** A process with which this program talks while it works: one for each piece of work, some that have begun before, and every way in which one can end. */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ownProcess } from '../index.ts'
import { given } from './of-windows.ts'
import { type Talk, type TalkingProcess, talkingProcess, type TalkOptions } from '../talk.ts'

const MB = 1024 * 1024
const folder = mkdtempSync(join(tmpdir(), 'talk-'))
const begun: TalkingProcess[] = []
afterAll(() => {
  for (const one of begun) one.rest()
  // Windows keeps the folder of a process that is just ending
  rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

/** It says its number when it is ready. Then it does what each line tells it, and says how that went. */
const child = join(folder, 'child.ts')
writeFileSync(child, `const say = (line: string) => Bun.write(Bun.stdout, line + '\\n')
await say('ready ' + process.pid)
const all: Uint8Array[] = []
for await (const line of console) {
  const [what, much] = line.split(' ')
  if (what === 'pid') await say(String(process.pid))
  if (what === 'say') await say(line.slice(4))
  if (what === 'think') { await Bun.sleep(Number(much)); await say('done') }
  if (what === 'take') { while (all.length * 10 < Number(much)) { all.push(new Uint8Array(10_485_760).fill(1)); await Bun.sleep(1) } await Bun.sleep(5_000); await say('done') }
  if (what === 'long') await say('x'.repeat(Number(much)))
  if (what === 'end') process.exit(0)
  if (what === 'env') await say(JSON.stringify(process.env))
  if (what === 'args') await say(JSON.stringify(process.argv.slice(2)))
}
export {}
`)
const talking = (options: Partial<TalkOptions> = {}): TalkingProcess => {
  const made = talkingProcess({ child, atOnce: 2, ready: 1, mostMs: 20_000, mostMemory: 2_000 * MB, ...options })
  begun.push(made)
  return made
}
const line = (text: string): Uint8Array => new TextEncoder().encode(`${text}\n`)
const ask = async (talk: Talk, text: string): Promise<string> => {
  await talk.send(line(text))
  return talk.hear()
}
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/** Waits until it is so, for a few seconds. */
const until = async (what: () => boolean): Promise<boolean> => {
  for (let at = 0; at < 300 && !what(); at++) await Bun.sleep(10)
  return what()
}

describe('a process that somebody talks with', () => {
  test('hears and says several things, and is gone after it', async () => {
    const { talk } = talking()
    let pid = 0
    const answer = await talk(async (one) => {
      pid = Number(await ask(one, 'pid'))
      return [await ask(one, 'say Zürich 北京'), await ask(one, 'say two')]
    })
    expect(answer).toEqual({ ok: true, value: ['Zürich 北京', 'two'] })
    expect(await until(() => !isAlive(pid))).toBe(true)
  })

  test('each piece of work has one of its own, and the next one has begun already', async () => {
    const { talk } = talking({ atOnce: 4, ready: 2 })
    const pids = async (count: number) => Promise.all(Array.from({ length: count }, async () => { const said = await talk((one) => ask(one, 'pid')); return said.ok ? Number(said.value) : 0 }))
    const all = [...(await pids(1)), ...(await pids(6))]
    expect(all.every((pid) => pid > 0)).toBe(true)
    expect(new Set(all).size).toBe(7)
    // those that wait have said that they are ready, so a small piece of work does not wait for a program that starts
    await Bun.sleep(700)
    const from = performance.now()
    await talk((one) => ask(one, 'say here'))
    const ready = performance.now() - from
    const late = talking({ ready: 0 })
    const then = performance.now()
    await late.talk((one) => ask(one, 'say here'))
    expect(ready).toBeLessThan(performance.now() - then)
  })

  test('one that died while it waited is not taken', async () => {
    const told = join(folder, 'told')
    const tells = join(folder, 'tells.ts')
    writeFileSync(tells, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(told)}, process.pid + '\\n')\n${await Bun.file(child).text()}`)
    const { talk, warm } = talking({ child: tells })
    warm()
    await until(() => existsSync(told))
    const waiting = Number(readFileSync(told, 'utf8'))
    process.kill(waiting, 'SIGKILL')
    await until(() => !isAlive(waiting))
    await Bun.sleep(50)
    const answer = await talk((one) => ask(one, 'pid'))
    expect(answer.ok && Number(answer.value) !== waiting).toBe(true)
  })

  test('it knows nothing of this program: no variable and no argument', async () => {
    process.env.A_SECRET_OF_THE_SERVICE = 'not for the child'
    try {
      const { talk } = talking({ env: { MOST: '3' } })
      const answer = await talk(async (one) => [JSON.parse(await ask(one, 'env')), JSON.parse(await ask(one, 'args'))])
      const [env, args] = answer.ok ? answer.value : []
      expect(given(Object.keys(env)).sort()).toEqual(['BUN_RUNTIME_TRANSPILER_CACHE_PATH', 'MOST'])
      expect(args).toEqual([])
    } finally {
      delete process.env.A_SECRET_OF_THE_SERVICE
    }
  })

  test('the time stands still while it waits for somebody else, and runs while it works', async () => {
    const { talk } = talking({ mostMs: 1_500 })
    const slow = await talk(async (one) => {
      for (let at = 0; at < 3; at++) {
        await ask(one, 'say here')
        await Bun.sleep(700)
      }
      return ask(one, 'say end')
    })
    expect(slow).toEqual({ ok: true, value: 'end' })
    expect(await talk((one) => ask(one, 'think 10000'))).toEqual({ ok: false, why: 'too_long' })
    const waits = talking({ mostMs: 20_000, mostWithWaitingMs: 600 })
    const from = performance.now()
    expect(await waits.talk(async (one) => Promise.race([Bun.sleep(5_000), one.gone]))).toEqual({ ok: false, why: 'too_long' })
    expect(performance.now() - from).toBeLessThan(3_000)
  })

  test('the others wait for their place, and one that ends badly takes nobody with it', async () => {
    const { talk, now: counts } = talking({ atOnce: 2 })
    let [now, most] = [0, 0]
    let [atWork, waiting] = [0, 0]
    const all = await Promise.all(['think 200', 'end', 'think 100', 'end', 'think 100'].map((what) => talk(async (one) => {
      most = Math.max(most, ++now)
      const seen = counts()
      ;[atWork, waiting] = [Math.max(atWork, seen.atWork), Math.max(waiting, seen.waiting)]
      try {
        return await ask(one, what)
      } finally {
        now--
      }
    })))
    expect(all.map((one) => (one.ok ? one.value : one.why))).toEqual(['done', 'broken', 'done', 'broken', 'done'])
    expect(most).toBe(2)
    // what whoever runs it reads meanwhile, and after it
    expect([atWork, waiting, counts().atWork, counts().waiting]).toEqual([2, 3, 0, 0])
  })

  test('the error of who works with it comes out as it is, and the process is gone', async () => {
    const { talk } = talking()
    let pid = 0
    await expect(talk(async (one) => {
      pid = Number(await ask(one, 'pid'))
      throw new TypeError('the source is away')
    })).rejects.toThrow(new TypeError('the source is away'))
    expect(await until(() => !isAlive(pid))).toBe(true)
  })

  test('a signal ends it, before it begins, while it waits for its place and in the middle', async () => {
    const { talk } = talking({ atOnce: 1 })
    await expect(talk((one) => ask(one, 'pid'), { signal: AbortSignal.abort(new Error('too late')) })).rejects.toThrow('too late')
    const stop = new AbortController()
    let pid = 0
    const first = talk(async (one) => {
      pid = Number(await ask(one, 'pid'))
      return ask(one, 'think 10000')
    }, { signal: stop.signal })
    const second = talk((one) => ask(one, 'pid'), { signal: stop.signal })
    setTimeout(() => stop.abort(new Error('closed the page')), 400)
    expect((await Promise.allSettled([first, second])).map((one) => one.status === 'rejected' && (one.reason as Error).message)).toEqual(['closed the page', 'closed the page'])
    expect(await until(() => pid > 0 && !isAlive(pid))).toBe(true)
    expect((await talk((one) => ask(one, 'say next'))).ok).toBe(true)
  })

  test('who says too much in one line is ended', async () => {
    const { talk } = talking({ longestLine: 1_000 })
    expect(await talk((one) => ask(one, 'long 900'))).toEqual({ ok: true, value: 'x'.repeat(900) })
    expect(await talk((one) => ask(one, 'long 200000'))).toEqual({ ok: false, why: 'broken' })
  })

  test('a program that does not start is said to be broken', async () => {
    const bad = join(folder, 'bad.ts')
    writeFileSync(bad, 'process.exit(3)\n')
    expect(await talking({ child: bad }).talk((one) => one.hear())).toEqual({ ok: false, why: 'broken' })
  })

  test('those that wait for work are ended when nobody has any', async () => {
    const pids = join(folder, 'pids.ts')
    writeFileSync(pids, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(join(folder, 'pids'))}, process.pid + '\\n')\nawait Bun.write(Bun.stdout, 'ready\\n')\nfor await (const _ of console) await Bun.write(Bun.stdout, 'x\\n')\nexport {}\n`)
    const { talk, warm } = talking({ child: pids, ready: 2, readyMs: 500 })
    warm()
    await Bun.sleep(300)
    expect((await talk((one) => ask(one, 'x'))).ok).toBe(true)
    const all = async () => (await Bun.file(join(folder, 'pids')).text()).split('\n').filter(Boolean).map(Number)
    await Bun.sleep(400)
    expect(await all()).toHaveLength(3)
    const known = await all()
    expect(await until(() => known.every((pid) => !isAlive(pid)))).toBe(true)
  })
})

describe.skipIf(process.platform === 'win32')('ended by somebody else', () => {
  const killed = (signal: NodeJS.Signals) => talking().talk(async (one) => {
    process.kill(Number(await ask(one, 'pid')), signal)
    return ask(one, 'think 5000')
  })
  test('the system had no memory left, or the service was told to stop', async () => {
    expect(await killed('SIGKILL')).toEqual({ ok: false, why: 'no_room' })
    expect(await killed('SIGTERM')).toEqual({ ok: false, why: 'stopped' })
  })
  test('while it waits for a source that says nothing', async () => {
    const answer = await talking().talk(async (one) => {
      process.kill(Number(await ask(one, 'pid')), 'SIGKILL')
      return Promise.race([new Promise<string>(() => {}), one.gone])
    })
    expect(answer).toEqual({ ok: false, why: 'no_room' })
  })
  test('while much is written to it, and nobody has heard yet that it is gone', async () => {
    const answer = await talking().talk(async (one) => {
      process.kill(Number(await ask(one, 'pid')), 'SIGKILL')
      // it is gone, and this program has not looked yet
      Bun.sleepSync(50)
      await one.send(new Uint8Array(MB))
      return one.hear()
    })
    expect(answer).toEqual({ ok: false, why: 'no_room' })
    // a write that failed and that nobody hears makes this test fail here, and ended a whole Runtime
    await Bun.sleep(10)
  })
})

describe.skipIf(process.platform !== 'linux')('the memory', () => {
  test('of one that takes more than it may', async () => {
    const { talk } = talking({ mostMemory: 300 * MB })
    expect(await talk((one) => ask(one, 'take 600'))).toEqual({ ok: false, why: 'too_much' })
    expect((await talk((one) => ask(one, 'say next'))).ok).toBe(true)
  })

  test('of the container: first those go that only wait, then the largest one, whoever began it', async () => {
    let left = 500 * MB
    const room = async () => left
    const pids = join(folder, 'waiting.ts')
    writeFileSync(pids, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(join(folder, 'waiting'))}, process.pid + '\\n')\n${await Bun.file(child).text()}`)
    const { talk } = talking({ child: pids, ready: 1, room })
    const small = talk((one) => ask(one, 'think 2500'))
    const large = talk((one) => ask(one, 'take 300'))
    await Bun.sleep(1_200)
    const all = (await Bun.file(join(folder, 'waiting')).text()).split('\n').filter(Boolean).map(Number)
    expect(all).toHaveLength(3)
    left = 100 * MB
    // the third one had nothing to do
    expect(await until(() => !isAlive(all[2]!))).toBe(true)
    expect(await large).toEqual({ ok: false, why: 'no_room' })
    left = 500 * MB
    expect(await small).toEqual({ ok: true, value: 'done' })
  })

  test('one of `ownProcess` and one of this kind count together', async () => {
    const own = join(folder, 'own.ts')
    writeFileSync(own, `await Bun.stdin.text()\nconst all: Uint8Array[] = []\nwhile (all.length < 40) { all.push(new Uint8Array(10_485_760).fill(1)); await Bun.sleep(1) }\nawait Bun.sleep(1500)\nconsole.log(all.length)\nexport {}\n`)
    let left = 500 * MB
    const room = async () => left
    const { talk } = talking({ room })
    const other = ownProcess({ child: own, atOnce: 1, mostMs: 20_000, mostMemory: 1_000 * MB, room })
    const small = talk((one) => ask(one, 'think 2500'))
    const large = other.run(new Uint8Array(0))
    setTimeout(() => (left = 100 * MB), 1_200)
    setTimeout(() => (left = 500 * MB), 1_700)
    expect(await small).toEqual({ ok: true, value: 'done' })
    // it is tried once more, alone
    expect(await large).toEqual({ ok: true, said: '40\n' })
  }, 20_000)
})
