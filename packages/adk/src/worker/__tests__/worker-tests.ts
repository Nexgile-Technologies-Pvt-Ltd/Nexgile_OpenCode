/**
 * What every worker has to do, whatever language it is written in: each rule of docs/agents/worker-protocol.md, looked at from outside
 * against a program that plays the Runtime, or against the real one (apps/agent-runtime/src/__tests__/workers.shared.integration.ts). The worker offers the functions of `probe.ts` for the connection `probe`.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PlayedRuntime, type Mode, type NewCall, type RuntimeOfTests, type Times } from './played-runtime.ts'

export interface StartedWorker {
  pid: number
  kill(signal?: NodeJS.Signals): void
  /** Its exit code, or 128 and the number of the signal. */
  exited: Promise<number>
  /** Everything that it wrote. */
  output(): string
}
/** Starts the worker with these variables beside those of the machine. */
export type StartWorker = (env: Record<string, string>) => StartedWorker

/** Starts a program and keeps what it writes. */
export function started(command: string[], env: Record<string, string>): StartedWorker {
  const child = Bun.spawn(command, { env: { ...process.env, ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  let text = ''
  const collect = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    const decoder = new TextDecoder()
    for await (const part of stream) text += decoder.decode(part, { stream: true })
  }
  const all = Promise.all([collect(child.stdout), collect(child.stderr)])
  const exited = child.exited.then(async (code) => {
    await all
    return code
  })
  return { pid: child.pid, kill: (signal = 'SIGTERM') => child.kill(signal), exited, output: () => text }
}

const SECOND = 1_000

const played = (times: Partial<Times>): Promise<RuntimeOfTests> => PlayedRuntime.start({ times })

export interface WorkerTestOptions {
  hasWrongClock?: boolean
  runtime?: (times: Partial<Times>) => Promise<RuntimeOfTests>
}

export function workerTests(language: string, start: StartWorker, { hasWrongClock = true, runtime = played }: WorkerTestOptions = {}): void {
  const folder = mkdtempSync(join(tmpdir(), 'worker-'))
  let files = 0
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  const begin = async (env: Record<string, string> = {}, times: Partial<Times> = {}, mode: Mode = 'good') => {
    const played = await runtime(times)
    played.mode = mode
    const file = join(folder, `noted-${files++}`)
    writeFileSync(file, '')
    const workers: StartedWorker[] = []
    /** One more worker of the same kind, for the same Runtime. */
    const another = (): StartedWorker => {
      const worker = start({ NEXGILE_RUNTIME: played.address, NEXGILE_ACCESS_KEY: played.key, PROBE_FILE: file, ...env })
      workers.push(worker)
      return worker
    }
    const end = async (): Promise<void> => {
      for (const worker of workers) worker.kill('SIGKILL')
      await Promise.all(workers.map((worker) => worker.exited))
      await played.close()
    }
    return { played, worker: another(), another, noted: () => readFileSync(file, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean), ask: (call: NewCall) => played.when(played.add(call).id), end }
  }
  type One = Awaited<ReturnType<typeof begin>>
  /** A test with a worker of its own, beside the others. */
  const alone = (name: string, work: (one: One) => Promise<void>, { env, times, mode, seconds = 60 }: { env?: Record<string, string>; times?: Partial<Times>; mode?: Mode; seconds?: number } = {}): void => {
    test.concurrent(name, async () => {
      const one = await begin(env, times, mode)
      try {
        await work(one)
      } finally {
        await one.end()
      }
    }, seconds * SECOND)
  }

  describe(`a worker in ${language}`, () => {
    describe('its functions', () => {
      let one: Promise<One> | null = null
      const same = () => (one ??= begin())
      afterAll(async () => (await one)?.end())

      test('gives the result of a function, and says first that it begins', async () => {
        const { ask } = await same()
        expect(await ask({ function: 'add', input: { a: 2, b: 3 } })).toMatchObject({ state: 'done', output: { sum: 5 }, begun: 1, givenTo: [expect.any(String)] })
      })

      test('offers each function with its version and its kind, for its connection', async () => {
        const { played } = await same()
        const { path, body } = played.requests[0]!
        expect(path).toBe('/api/v1/worker/next')
        expect(body).toMatchObject({ connection: 'probe', waitSeconds: 25 })
        expect(body.functions.map((fn: any) => `${fn.name} ${fn.version} ${fn.kind}`).sort()).toEqual(['about 1 read', 'add 1 read', 'add 2 read', 'blocks 1 read', 'careless 1 read', 'copies 1 read', 'deaf 1 action', 'echo 1 read', 'fails 1 read', 'large 1 read', 'refuses 1 action', 'waits 1 read', 'wrong 1 read'])
      })

      test('runs the version that the call names', async () => {
        const { ask, played } = await same()
        expect(await ask({ function: 'add', version: '2', input: { a: 2, b: 3, c: 4 } })).toMatchObject({ state: 'done', output: { sum: 9 } })
        // the first version does not know "c", and nothing of it runs
        const wrong = played.add({ function: 'add', version: '1', input: { a: 2, b: 3, c: 4 } })
        if (played.looksAtShapes) {
          await Bun.sleep(1_000)
          return expect(wrong.givenTo).toEqual([])
        }
        expect(await played.when(wrong.id)).toMatchObject({ state: 'failed', error: { code: 'wrong_input', again: false, nothingHappened: true, message: expect.stringContaining('"c"') } })
      })

      test('loses no letter and no digit on the way', async () => {
        const { ask } = await same()
        const input = { text: 'Größe „5“ 漢字 🧾 \u0000 \\ "', amount: '123456789012345678.123456' }
        expect(await ask({ function: 'echo', input })).toMatchObject({ state: 'done', output: input })
      })

      test('gives the function the key against repeats and where the call comes from', async () => {
        const { ask } = await same()
        const call = await ask({ function: 'about' })
        expect(call).toMatchObject({ state: 'done', output: { key: call.key, attempt: 1, run: call.run, step: `step-${call.id}`, system: null } })
      })

      test('gives the function the address of the system that was made for a test', async () => {
        const { ask } = await same()
        const system = 'http://127.0.0.1:4151/_worlds/7f/ledgerly'
        expect(await ask({ function: 'about', system })).toMatchObject({ state: 'done', output: { system } })
      })

      test('an error of a function is told with its words, also when it is no error at all', async () => {
        const { ask } = await same()
        const fails = async (how: string) => (await ask({ function: 'fails', input: { how } })).error!
        expect(await fails('error')).toMatchObject({ code: 'failed', message: 'The table is gone' })
        expect((await fails('text')).message).toContain('only a text')
        expect((await fails('nothing')).message.length).toBeGreaterThan(10)
        const long = (await fails('long')).message
        expect(Array.from(long).length).toBeGreaterThan(1_000)
        expect(Array.from(long).length).toBeLessThanOrEqual(2_000)
      })

      test('an action that says that nothing has happened has failed, and one that says nothing is not known', async () => {
        const { ask } = await same()
        expect(await ask({ function: 'refuses', kind: 'action', input: { knows: true } })).toMatchObject({ state: 'failed', error: { code: 'no_such_account', again: false, nothingHappened: true } })
        const unknown = await ask({ function: 'refuses', kind: 'action', input: { knows: false } })
        expect(unknown.state).toBe('unknown')
        expect(unknown.error!.nothingHappened ?? false).toBe(false)
      })

      test('what a function gives is looked at before it leaves', async () => {
        const { ask } = await same()
        expect(await ask({ function: 'wrong' })).toMatchObject({ state: 'failed', error: { code: 'output', message: expect.stringContaining('sum') } })
      })

      test('a result of 100 MB is an error, and one of 9 MB goes through', async () => {
        const { ask } = await same()
        expect(await ask({ function: 'large', input: { bytes: 100_000_000 } })).toMatchObject({ state: 'failed', error: { code: 'too_large', message: expect.stringContaining('100') } })
        const call = await ask({ function: 'large', input: { bytes: 9_000_000 } })
        expect((call.output as { text: string }).text.length).toBe(9_000_000)
      }, 60 * SECOND)

      test('a result that a proxy finds too large is an error too', async () => {
        const { ask, played } = await same()
        played.mode = 'small'
        const call = await ask({ function: 'large', input: { bytes: 200_000 } })
        played.mode = 'good'
        expect(call).toMatchObject({ state: 'failed', error: { code: 'too_large' } })
      })

      test('a function sees its own secrets alone, and the log and the errors have none', async () => {
        const { ask, worker, played } = await same()
        const [first, second] = ['S3cret-"of"-the-first', 'S3cret of the second/+?']
        const calls = await Promise.all([ask({ function: 'careless', input: { fails: false }, secrets: { first } }), ask({ function: 'careless', input: { fails: false }, secrets: { second } }), ask({ function: 'careless', input: { fails: false } })])
        expect(calls.map((call) => call.output)).toEqual([{ names: 'first' }, { names: 'second' }, { names: '' }])
        const failed = await ask({ function: 'careless', input: { fails: true }, secrets: { first } })
        expect(failed.error!.message).toMatch(/^The library refused (?!.*S3cret)/)
        expect(worker.output()).toContain('the secrets are')
        expect(worker.output()).not.toContain('S3cret')
        expect(worker.output()).not.toContain(played.key)
      })

      test('opens a file of its input, and gives one back: no byte and no letter of its name is lost', async () => {
        const { ask, played } = await same()
        const bytes = new Uint8Array(3_000_000).map((_, at) => (at * 7) % 251)
        bytes.set(Buffer.from('%PDF-1.7\n'))
        const file = { name: 'Vertrag „5“ (漢字) 100% it\'s; a=b.pdf', type: 'application/pdf', bytes }
        const call = await ask({ function: 'copies', input: { letter: played.putFile(file) } })
        const { copy, ...about } = call.output as { copy: string }
        expect([call.state, about]).toEqual(['done', { name: file.name, type: file.type, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }])
        const back = await played.handedOver(copy)
        expect([back.name, back.type, Buffer.from(back.bytes).equals(bytes)]).toEqual([`Copy of ${file.name}`, file.type, true])
      }, 20 * SECOND)

      test('a file that its call does not have, and a name that nobody can give, are errors of the function', async () => {
        const { ask, played } = await same()
        const [letter, other] = ['a', 'b'].map((name) => played.putFile({ name: `${name}.txt`, type: 'text/plain', bytes: Buffer.from(name) }))
        expect(await ask({ function: 'copies', input: { letter: letter!, also: other! } })).toMatchObject({ state: 'done' })
        for (const also of [`file-${crypto.randomUUID()}`, 'letter', '../result']) expect((await ask({ function: 'copies', input: { letter: letter!, also: `${also}` } })).error).toMatchObject({ code: 'file_not_there', again: false })
        expect((await ask({ function: 'copies', input: { letter: letter!, as: ' ' } })).error).toMatchObject({ code: 'failed', message: expect.stringContaining('name of a file') })
      })

      test('a function whose time is over is told so, also when it does not listen, and the worker goes on', async () => {
        const { ask, noted } = await same()
        const began = performance.now()
        const [listens, deaf] = await Promise.all([ask({ function: 'waits', input: { seconds: 600 }, timeoutSeconds: 0.5 }), ask({ function: 'deaf', kind: 'action', input: { seconds: 600 }, timeoutSeconds: 0.5 })])
        expect(listens).toMatchObject({ state: 'failed', error: { code: 'timeout' } })
        expect(deaf).toMatchObject({ state: 'unknown', error: { code: 'timeout' } })
        expect(performance.now() - began).toBeLessThan(6 * SECOND)
        expect(noted()).toContain('waits was ended')
        expect(await ask({ function: 'add', input: { a: 1, b: 1 } })).toMatchObject({ state: 'done' })
      }, 20 * SECOND)
    })

    describe('its line to the Runtime', () => {
      alone('says every 10 seconds that it is alive', async ({ played, ask }) => {
        expect(await ask({ function: 'waits', input: { seconds: 22 } })).toMatchObject({ state: 'done', begun: 1, beats: 2 })
        expect(played.requests.filter(({ path }) => path.endsWith('/alive')).length).toBe(3)
      }, { times: { silentMs: 13 * SECOND }, seconds: 45 })

      alone('does not begin a call that it may not begin any more', async ({ played, noted }) => {
        await until(() => played.requests.length > 0)
        // the call is given, and then the Runtime is away until it has taken it back
        const call = played.add({ function: 'waits', input: { seconds: 0 } })
        played.mode = 'closed'
        await played.when(call.id, (one) => one.state === 'waiting' && one.givenTo.length === 1)
        played.mode = 'good'
        expect(await played.when(call.id)).toMatchObject({ state: 'done', begun: 1 })
        expect(noted()).toEqual(['waits began', 'waits ended'])
      }, { env: { PROBE_AT_ONCE: '1' }, times: { givenMs: 300 } })

      alone('a call whose way to the worker was cut is done once', async ({ played, noted }) => {
        await until(() => played.requests.length >= 2)
        played.mode = 'lostGive'
        expect(await played.when(played.add({ function: 'deaf', kind: 'action', input: { seconds: 0 } }).id)).toMatchObject({ state: 'done', begun: 1, givenTo: [expect.any(String), expect.any(String)] })
        expect(noted()).toEqual(['deaf began', 'deaf ended'])
      }, { times: { givenMs: SECOND } })

      alone('a result whose answer was lost is given again, and the function does not run again', async ({ played, noted }) => {
        const call = played.add({ function: 'deaf', kind: 'action', input: { seconds: 1 } })
        await played.when(call.id, (one) => one.state === 'begun')
        played.mode = 'lostTaken'
        expect(await played.when(call.id)).toMatchObject({ state: 'done' })
        await until(() => played.requests.filter(({ path }) => path.endsWith('/result')).length === 2)
        expect(noted()).toEqual(['deaf began', 'deaf ended'])
      })

      alone('a file that is cut on its way is asked for again, and one whose answer was lost is given again', async ({ played, ask }) => {
        const bytes = new Uint8Array(200_000).fill(65)
        const call = await ask({ function: 'copies', input: { letter: played.putFile({ name: 'letter.txt', type: 'text/plain', bytes }) } })
        expect(call).toMatchObject({ state: 'done', begun: 1, output: { size: bytes.length } })
        expect((await played.handedOver((call.output as { copy: string }).copy)).bytes.length).toBe(bytes.length)
        const ofFiles = played.requests.filter(({ path }) => /\/files(\/|\?|$)/.test(path))
        expect(ofFiles).toHaveLength(4)
      }, { mode: 'cutFiles' })

      for (const mode of ['busy', 'full', 'closed', 'page', 'moved'] as const) {
        alone(`goes on when the Runtime is there again (${mode}), and keeps the result until then`, async ({ played, worker, noted, ask }) => {
          const call = played.add({ function: 'deaf', kind: 'action', input: { seconds: 1 } })
          await played.when(call.id, (one) => one.state === 'begun')
          played.mode = mode
          await until(() => played.requests.some(({ path }) => path.endsWith('/result')))
          await Bun.sleep(1_500)
          expect(call.state).toBe('begun')
          played.mode = 'good'
          expect(await played.when(call.id)).toMatchObject({ state: 'done' })
          expect(noted()).toEqual(['deaf began', 'deaf ended'])
          expect(await ask({ function: 'add', input: { a: 1, b: 1 } })).toMatchObject({ state: 'done' })
          // no storm: with growing pauses there are few requests in these seconds
          expect(played.requests.filter((one) => one.mode === mode).length).toBeLessThan(12)
          // the key goes nowhere else
          expect(played.requests.filter(({ path }) => !path.startsWith('/api/v1/worker/'))).toEqual([])
          expect(worker.output()).toContain('answer')
        }, { seconds: 45 })
      }

      alone('ends the function when nobody wants its result any longer', async ({ played, noted }) => {
        const call = played.add({ function: 'waits', input: { seconds: 600 } })
        await played.when(call.id, (one) => one.state === 'begun')
        played.cancel(call.id)
        await until(() => noted().includes('waits was ended'), 20 * SECOND)
        await Bun.sleep(500)
        expect(played.requests.some(({ path }) => path.endsWith('/result'))).toBe(false)
      })

      alone('ends itself and its functions when its key is taken back, and says why', async ({ played, worker, noted }) => {
        const call = played.add({ function: 'waits', input: { seconds: 600 } })
        await until(() => noted().length === 1)
        await played.when(call.id, (one) => one.state === 'begun')
        played.mode = 'revoked'
        expect(await worker.exited).toBeGreaterThan(0)
        expect(noted()).toEqual(['waits began', 'waits was ended'])
        expect(worker.output()).toContain('This access key is not known here, or it has ended.')
        expect(worker.output()).not.toContain(played.key)
      }, { seconds: 60 })

      alone('says that an address knows nothing of workers, and does not ask for ever', async ({ played, worker }) => {
        expect(await worker.exited).toBeGreaterThan(0)
        expect(worker.output()).toContain(played.address)
      }, { mode: 'older' })

      if (process.platform !== 'win32') {
        alone('at SIGTERM it takes no new work, ends what runs, gives the result, and ends', async ({ played, worker, noted }) => {
          const call = played.add({ function: 'waits', input: { seconds: 2 } })
          await until(() => noted().length === 1)
          worker.kill('SIGTERM')
          await Bun.sleep(500)
          const late = played.add({ function: 'add', input: { a: 1, b: 1 } })
          await worker.exited
          expect(await played.when(call.id, undefined, 1_000)).toMatchObject({ state: 'done' })
          expect(late.begun).toBe(0)
        })

        alone('at SIGTERM, what does not end within 25 seconds: another worker begins the read at once, and nobody the action', async ({ played, worker, another, noted }) => {
          const read = played.add({ function: 'waits', input: { seconds: 600 }, timeoutSeconds: 600 })
          const action = played.add({ function: 'deaf', kind: 'action', input: { seconds: 600 }, timeoutSeconds: 600 })
          await until(() => noted().length === 2)
          worker.kill('SIGTERM')
          const asked = performance.now()
          another()
          // a worker that is silent counts as lost after 30 seconds more
          expect(await played.when(read.id, (call) => call.begun === 2 && call.state !== 'given')).toMatchObject({ state: 'begun' })
          expect((performance.now() - asked) / SECOND).toBeWithin(24, 35)
          expect(await played.when(action.id)).toMatchObject({ state: 'unknown', begun: 1, error: { code: 'stopped' } })
          await worker.exited
          expect(noted()).toEqual(expect.arrayContaining(['waits was ended']))
          expect(noted().filter((line) => line === 'deaf began')).toHaveLength(1)
          played.cancel(read.id)
        }, { seconds: 60 })

        // the real one takes it: this is one that is older than the worker
        if (runtime === played) {
          alone('at SIGTERM, with a Runtime that takes no call back: the read has failed, with the word of the first workers', async ({ played, worker, noted }) => {
            const read = played.add({ function: 'waits', input: { seconds: 600 }, timeoutSeconds: 600 })
            await until(() => noted().length === 1)
            worker.kill('SIGTERM')
            expect(await played.when(read.id)).toMatchObject({ state: 'failed', begun: 1, error: { code: 'stopped', message: 'The worker was stopped.' } })
            await worker.exited
          }, { seconds: 60, mode: 'noReturns' })
        }
      }

      if (hasWrongClock) {
        alone('works with a clock that is wrong by years', async ({ ask }) => {
          const [waits, late] = await Promise.all([ask({ function: 'waits', input: { seconds: 1 } }), ask({ function: 'waits', input: { seconds: 600 }, timeoutSeconds: 1 })])
          expect(waits).toMatchObject({ state: 'done' })
          expect(late).toMatchObject({ state: 'failed', error: { code: 'timeout' } })
        }, { env: { PROBE_CLOCK: 'wrong' } })
      }

      alone('a killed worker: another one does the read, and nobody does the action a second time', async ({ played, worker, another, noted }) => {
        const read = played.add({ function: 'waits', input: { seconds: 1 } })
        const action = played.add({ function: 'deaf', kind: 'action', input: { seconds: 1 } })
        await until(() => noted().length === 2)
        worker.kill('SIGKILL')
        await worker.exited
        another()
        expect(await played.when(read.id)).toMatchObject({ state: 'done', begun: 2 })
        expect(await played.when(action.id)).toMatchObject({ state: 'unknown', begun: 1 })
        expect(noted().filter((line) => line === 'deaf began').length).toBe(1)
      }, { times: { silentMs: 2 * SECOND } })

      alone('several calls run beside each other, and no more than it was told', async ({ played, ask }) => {
        await Promise.all(Array.from({ length: 6 }, () => ask({ function: 'waits', input: { seconds: 1 } })))
        // in the order in which its requests came: the first "alive" of a call, and its result
        const running = new Set<string>()
        let most = 0
        for (const { path } of played.requests) {
          const ticket = path.split('/').at(-2)!
          if (path.endsWith('/alive')) running.add(ticket)
          if (path.endsWith('/result')) running.delete(ticket)
          most = Math.max(most, running.size)
        }
        expect(most).toBe(3)
      }, { env: { PROBE_AT_ONCE: '3' } })
    })
  })
}

export async function until(holds: () => boolean, withinMs = 10_000): Promise<void> {
  const end = performance.now() + withinMs
  while (!holds()) {
    if (performance.now() > end) throw new Error('It did not happen in time')
    await Bun.sleep(20)
  }
}
