/** How a function is described: what the types refuse (`tsc` reads this file too), and what is said to somebody without types. */
import { describe, expect, test } from 'bun:test'
import { decimal, fields, integer, list, oneOf, optional, text } from '../../kit/index.ts'
import { defineFunction, FunctionFailure, startWorker, type FieldsOf } from '../index.ts'
import { createLogger, hiding } from '../log.ts'
import { PLAYED_KEY } from './played-runtime.ts'

const add = { name: 'add', version: '1', kind: 'read', input: { a: 'integer' }, output: { sum: 'integer' }, run: ({ a }: { a: number }) => ({ sum: a }) } as const

/** Whether two types are the same, both ways. */
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const holds = <T extends true>(_: T): void => {}

describe('the types', () => {
  test('know each field of the input: what may be missing, what may be null, and one of some texts', () => {
    const shape = { id: 'text', count: integer(), amount: decimal({ currency: 'EUR' }), note: optional('text'), paidBy: text({ nullable: true }), state: oneOf('open', 'paid'), lines: list({ total: 'decimal' }), customer: fields({ name: 'text' }, { nullable: true }), on: 'date' } as const
    type Input = FieldsOf<typeof shape>
    holds<Same<Input['id'], string>>(true)
    holds<Same<Input['count'], number>>(true)
    holds<Same<Input['amount'], string>>(true)
    holds<Same<Input['note'], string | undefined>>(true)
    holds<Same<Input['paidBy'], string | null>>(true)
    holds<Same<Input['state'], 'open' | 'paid'>>(true)
    holds<Same<Input['lines'][number]['total'], string>>(true)
    holds<Same<Input['on'], string>>(true)
    const input: Input = { id: 'a', count: 1, amount: '1.00', paidBy: null, state: 'open', lines: [], customer: null, on: '2027-01-31' }
    // @ts-expect-error the customer may be null
    expect(() => input.customer.name).toThrow(TypeError)
    expect(input.customer?.name).toBeUndefined()
  })

  test('refuse an output that does not fit, and an amount that is a number', () => {
    // @ts-expect-error "total" is missing
    defineFunction({ ...add, output: { total: 'integer' }, run: () => ({ sum: 1 }) })
    // @ts-expect-error an amount is a text
    defineFunction({ ...add, output: { tax: 'decimal' }, run: () => ({ tax: 1.5 }) })
    // @ts-expect-error may be null, and the output says that it may not
    defineFunction({ ...add, input: { a: integer({ nullable: true }) }, run: ({ a }) => ({ sum: a }) })
    // @ts-expect-error there is no such option
    expect(() => decimal({ curency: 'EUR' })).toThrow('decimal() has no field "curency". Did you mean "currency"?')
    expect(defineFunction({ ...add, input: { a: integer({ nullable: true }) }, run: ({ a }) => ({ sum: a ?? 0 }) }).input.properties.a).toEqual({ type: 'integer', nullable: true })
  })
})

describe('a wrong description is refused at the start of the program, with what to write', () => {
  const wrong: Array<[string, object, string]> = [
    ['no name', { name: '' }, 'The name of a function is one line of 1 to 200 characters'],
    ['a version that is a number', { version: 1.1 }, "The version of a function is one line of 1 to 200 characters, in quotes: '1.2'."],
    ['no kind', { kind: undefined }, "add: say kind: 'read' when it changes nothing, or kind: 'action' when it changes something."],
    ['no code', { run: undefined }, 'add: "run" is the function that does the work.'],
    ['a field of a kind that does not exist', { output: { sum: 'number' } }, "add: output: sum: 'number' is no kind of field. Write 'integer' for a whole number, or 'decimal' for an amount."],
  ]
  for (const [name, change, says] of wrong) test(name, () => expect(() => defineFunction({ ...add, ...change } as never)).toThrow(says))

  test('the code of a failure', () => {
    expect(() => new FunctionFailure('No', { code: 'No such account' })).toThrow('The code of a failure is a short word')
    expect(new FunctionFailure('No')).toMatchObject({ code: 'failed', again: true, nothingHappened: false, message: 'No' })
  })
})

describe('a wrong worker is refused before anything is sent, and no message has the key', () => {
  const good = { address: 'http://127.0.0.1:1', key: PLAYED_KEY, connection: 'prices', functions: [defineFunction(add)] }
  const wrong: Array<[string, object, string]> = [
    ['no address', { address: 'tools.example.com' }, 'The address is no address. Write it as https://tools.example.com/agents.'],
    ['an address without encryption', { address: 'http://tools.example.com' }, 'The address begins with http://, and others in the network could read the access key.'],
    ['a login in the address', { address: `https://ada:${PLAYED_KEY}@tools.example.com` }, 'The address has more than an address in it.'],
    ['something else as the key', { key: `${PLAYED_KEY}x` }, '"key" has no access key in it.'],
    ['no key', { key: undefined }, '"key" has no access key in it.'],
    ['no functions', { functions: [] }, '"functions" has 1 to 200 functions.'],
    ['the same function twice', { functions: [defineFunction(add), defineFunction(add)] }, 'Two functions have the same name and the same version.'],
    ['no connection', { connection: '' }, '"connection" is the name'],
    ['places', { atOnce: 0 }, '"atOnce" is a whole number from 1 to 100.'],
    ['a name', { name: 'x'.repeat(101) }, '"name" has 1 to 100 characters.'],
  ]
  for (const [name, change, says] of wrong) {
    test(name, () => {
      const lines: string[] = []
      let error: Error | null = null
      try {
        startWorker({ ...good, log: (line: string) => lines.push(line), ...change } as never)
      } catch (thrown) {
        error = thrown as Error
      }
      expect(error?.message).toStartWith(says)
      expect(error!.message + lines.join()).not.toContain(PLAYED_KEY)
    })
  }

  test('the signals of the process are only taken when the worker begins', () => {
    const before = process.listenerCount('SIGTERM')
    expect(() => startWorker({ ...good, key: 'x' })).toThrow()
    expect(process.listenerCount('SIGTERM')).toBe(before)
  })

  test('a worker that is stopped while the Runtime is away ends at once and without an error', async () => {
    const lines: string[] = []
    const before = process.listenerCount('SIGTERM')
    const worker = startWorker({ ...good, log: (line) => lines.push(line) })
    await Bun.sleep(300)
    const began = performance.now()
    await worker.stop()
    await worker.ended
    expect(performance.now() - began).toBeLessThan(500)
    expect(lines.map((line) => (JSON.parse(line) as { message: string }).message)).toEqual(['The worker begins.', 'The Runtime does not answer. The worker asks again until it does.', 'The worker has ended.'])
    expect(process.listenerCount('SIGTERM')).toBe(before)
  })
})

describe('the log', () => {
  const written = (secrets: Record<string, string>, write: (log: ReturnType<typeof createLogger>) => void): any[] => {
    const lines: string[] = []
    write(createLogger({ worker: 'w' }, { write: (line) => lines.push(line), hide: hiding(secrets) }))
    return lines.map((line) => JSON.parse(line) as unknown)
  }

  test('is one JSON object in each line, with everything that can be written', () => {
    const circle: Record<string, unknown> = {}
    circle.self = circle
    const lines = written({}, (log) => {
      log.info('two\nlines', { big: 10n, error: new TypeError('why') })
      log.warn('a circle', circle)
      log.error('nothing more')
    })
    expect(lines).toMatchObject([{ level: 'info', message: 'two\nlines', worker: 'w', big: '10', error: { name: 'TypeError', message: 'why' } }, { level: 'warn', message: 'a circle', details: 'cannot be written' }, { level: 'error', message: 'nothing more' }])
  })

  test('has no secret, however it is written, and a secret that is the beginning of another leaves no rest', () => {
    const secrets = { short: 'pass', long: 'password-1', odd: 'a"b\\c\nd', address: 'p@ss/w ord' }
    const [line] = written(secrets, (log) => log.info('password-1 and pass', { odd: secrets.odd, url: `https://x.test/?key=${encodeURIComponent(secrets.address)}`, inside: { 'password-1': 1 } }))
    expect(line).toMatchObject({ message: '[hidden] and [hidden]', odd: '[hidden]', url: 'https://x.test/?key=[hidden]', inside: { '[hidden]': 1 } })
  })

  test('a secret of three letters stays, because taking it out would make every line unreadable', () => {
    expect(written({ pin: 'the' }, (log) => log.info('the end'))[0].message).toBe('the end')
  })
})
