/**
 * The worker that `worker-tests.ts` looks at, with the library of this kit. A kit in another language writes the same one with its own.
 * `NEXGILE_RUNTIME` and `NEXGILE_ACCESS_KEY` say where, `PROBE_CLOCK=wrong` makes its clock wrong by years.
 */
import { appendFileSync } from 'node:fs'
import { decimal, integer, optional, text } from '../../kit/index.ts'
import { defineFunction, FunctionFailure, startWorker } from '../index.ts'

if (process.env.PROBE_CLOCK === 'wrong') {
  const Right = Date
  const wrongBy = 3 * 365 * 86_400_000
  globalThis.Date = class extends Right {
    constructor(...args: []) {
      super(...((args.length === 0 ? [Right.now() + wrongBy] : args) as []))
    }
    static override now = () => Right.now() + wrongBy
  } as DateConstructor
}

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason as Error)
    })
  })

/** Everything that somebody can see from outside: which of them ran, and how it ended. */
const note = (line: string) => {
  if (process.env.PROBE_FILE) appendFileSync(process.env.PROBE_FILE, `${line}\n`)
}

const functions = [
  defineFunction({ name: 'add', version: '1', kind: 'read', input: { a: 'integer', b: 'integer' }, output: { sum: 'integer' }, run: ({ a, b }) => ({ sum: a + b }) }),
  // the same name with a version that takes more
  defineFunction({ name: 'add', version: '2', kind: 'read', input: { a: 'integer', b: 'integer', c: optional('integer') }, output: { sum: 'integer' }, run: ({ a, b, c = 0 }) => ({ sum: a + b + c }) }),
  defineFunction({ name: 'echo', version: '1', kind: 'read', input: { text: 'text', amount: 'decimal' }, output: { text: 'text', amount: decimal() }, run: ({ text: same, amount }) => ({ text: same, amount }) }),
  defineFunction({ name: 'about', version: '1', kind: 'read', input: {}, output: { key: 'text', attempt: 'integer', run: 'text', step: 'text', system: text({ nullable: true }) }, run: (_, { key, attempt, run, step, system }) => ({ key, attempt, run, step, system }) }),
  // names the secrets that it sees, and writes them into its log and into an error, as a careless function does
  defineFunction({
    name: 'careless', version: '1', kind: 'read', input: { fails: 'boolean' }, output: { names: 'text' },
    run: ({ fails }, { secrets, log }) => {
      log.info(`the secrets are ${Object.values(secrets).join(' ')}`, { secrets })
      if (fails) throw new Error(`The library refused ${Object.values(secrets)[0]}`)
      return { names: Object.keys(secrets).sort().join(' ') }
    },
  }),
  defineFunction({
    name: 'fails', version: '1', kind: 'read', input: { how: text() }, output: {},
    run: ({ how }) => {
      if (how === 'text') throw 'only a text'
      if (how === 'nothing') throw undefined
      if (how === 'long') throw new Error('ä'.repeat(5_000))
      throw new Error('The table is gone')
    },
  }),
  defineFunction({
    name: 'refuses', version: '1', kind: 'action', input: { knows: 'boolean' }, output: {},
    run: ({ knows }) => {
      throw knows ? new FunctionFailure('There is no such account.', { code: 'no_such_account', again: false, nothingHappened: true }) : new Error('The line was cut')
    },
  }),
  defineFunction({ name: 'wrong', version: '1', kind: 'read', input: {}, output: { sum: 'integer' }, run: () => ({ sum: 'three' }) as never }),
  defineFunction({ name: 'large', version: '1', kind: 'read', input: { bytes: integer() }, output: { text: 'text' }, run: ({ bytes }) => ({ text: 'x'.repeat(bytes) }) }),
  // opens the file that it gets, or the one that `also` says, and gives it back under another name
  defineFunction({
    name: 'copies', version: '1', kind: 'read', input: { letter: 'file', also: optional('text'), as: optional('text') }, output: { copy: 'file', name: 'text', type: 'text', size: 'integer', sha256: 'text' },
    run: async ({ letter, also = letter, as }, { files }) => {
      const { bytes, ...about } = await files.read(also)
      return { copy: await files.give({ name: as ?? `Copy of ${about.name}`, type: about.type, bytes }), ...about }
    },
  }),
  // ends when its signal says so
  defineFunction({
    name: 'waits', version: '1', kind: 'read', input: { seconds: 'integer' }, output: {},
    run: async ({ seconds }, { signal }) => {
      note('waits began')
      await pause(seconds * 1_000, signal).catch((error: unknown) => {
        note('waits was ended')
        throw error
      })
      note('waits ended')
      return {}
    },
  }),
  // does not listen to its signal
  defineFunction({
    name: 'deaf', version: '1', kind: 'action', input: { seconds: 'integer' }, output: {},
    run: async ({ seconds }) => {
      note('deaf began')
      await pause(seconds * 1_000)
      note('deaf ended')
      return {}
    },
  }),
  // lets nothing else run
  defineFunction({
    name: 'blocks', version: '1', kind: 'read', input: { seconds: 'integer' }, output: {},
    run: ({ seconds }) => {
      note('blocks began')
      const until = performance.now() + seconds * 1_000
      while (performance.now() < until);
      return {}
    },
  }),
]

const worker = startWorker({
  address: process.env.NEXGILE_RUNTIME!, key: process.env.NEXGILE_ACCESS_KEY!, connection: process.env.PROBE_CONNECTION ?? 'probe', functions,
  atOnce: Number(process.env.PROBE_AT_ONCE ?? 2), ...(process.env.PROBE_BLOCKED_SECONDS && { blockedSeconds: Number(process.env.PROBE_BLOCKED_SECONDS) }),
})
await worker.ended
