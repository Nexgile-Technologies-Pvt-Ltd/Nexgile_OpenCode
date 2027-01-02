import { unpackPackage } from '@nexgile/agent-spec/release'
import { afterAll, describe, expect, test } from 'bun:test'
import { ApiError } from '../../../http/errors.ts'
import { createPackageReading, READ_AT_ONCE, type PackageReading } from '../index.ts'
import { createPackageProcesses, type PackageProcesses, type PoolOptions } from '../pool.ts'

const made: PackageReading[] = []
const reading = (...args: Parameters<typeof createPackageReading>) => {
  const one = createPackageReading(...args)
  made.push(one)
  return one
}
const pools: PackageProcesses[] = []
const processes = (options?: PoolOptions) => {
  const one = createPackageProcesses(options)
  pools.push(one)
  return () => one
}
afterAll(() => [...made, ...pools].forEach((one) => one.close()))

/** A workflow of about `size` characters. */
function workflow(size: number, title = 'before'): string {
  const parts = ['id: pay\nsteps:\n']
  for (let i = 0, length = 0; length < size; i++) length = parts.push(`  - id: step-${i}\n    title: ${i === 0 ? title : 'Read'}\n`) * 38
  return parts.join('')
}
/** A worker that does what a test says. */
const worker = (code: string) => () => new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
const never = () => { throw new Error('a small text needs no thread') }

describe('reading the files of a package', () => {
  test('a small save is read at once, without a thread', async () => {
    const one = reading({ createWorker: never })
    expect(await one.problems([{ path: 'agents/a.yaml', content: 'id: a\nid: b\n' }, { path: 'agents/b.yaml', content: 'id: b\n' }])).toEqual([{ file: 'agents/a.yaml', path: [], code: 'wrong_value', message: expect.stringContaining('twice'), line: 2, column: 1 }])
    const [base, theirs, mine] = ['a: 1\nb: 1\n', 'a: 2\nb: 1\n', 'a: 1\nb: 2\n'].map((text) => new Map([['agents/a.yaml', text]]))
    expect(await one.join(base!, theirs!, mine!)).toMatchObject({ kind: 'joined', files: new Map([['agents/a.yaml', 'a: 2\nb: 2\n']]) })
  })

  test('a large one is read on a thread, in parts, with the same answer, while other requests go on', async () => {
    const one = reading()
    const large = workflow(250_000)
    expect(large.length).toBeGreaterThan(READ_AT_ONCE)
    let longest = 0
    let last = performance.now()
    const clock = setInterval(() => {
      longest = Math.max(longest, performance.now() - last)
      last = performance.now()
    }, 2)
    const found = await one.problems([{ path: 'workflows/a.yaml', content: large }, { path: 'workflows/b.yaml', content: `${large}id: again\n` }, { path: 'agents/c.yaml', content: '- [' }])
    const before = new Map([['workflows/a.yaml', large]])
    const joined = await one.join(before, new Map([['workflows/a.yaml', large.replace('before', 'theirs')]]), new Map([['workflows/a.yaml', `${large}title: mine\n`]]))
    const conflict = await one.join(before, new Map([['workflows/a.yaml', large.replace('before', 'theirs')]]), new Map([['workflows/a.yaml', large.replace('before', 'mine')]]))
    clearInterval(clock)
    expect(found.map(({ file, line }) => [file, line])).toEqual([['workflows/b.yaml', large.split('\n').length], ['agents/c.yaml', 1]])
    expect(joined.kind === 'joined' && joined.files.get('workflows/a.yaml')).toBe(`${large.replace('before', 'theirs')}title: mine\n`)
    expect(conflict).toEqual({ kind: 'conflict', conflicts: [{ file: 'workflows/a.yaml', path: ['steps', 'step-0', 'title'], what: 'value', base: 'before', theirs: 'theirs', mine: 'mine' }] })
    // on the thread of the requests each of these three takes longer than that
    // (and much longer on the slow computers with Windows and macOS of GitHub; the service runs on Linux)
    expect(longest).toBeLessThan(process.platform === 'linux' ? 100 : 400)
  }, 30_000)

  test('the files of a version become the archive that a Runtime takes, at once or in a process, and never one that a Runtime cannot open', async () => {
    const files = (size: number) => [{ path: 'agent-package.yaml', content: 'id: refunds\ntitle: Refunds\nversion: 0.1.0\n' }, { path: 'workflows/pay.yaml', content: workflow(size) }]
    for (const [size, one] of [[100, reading({ createWorker: never })], [250_000, reading({ processes: processes() })]] as const) {
      const read = unpackPackage(await one.pack(files(size)))
      expect(read.ok && [...read.files].map(([path, bytes]) => ({ path, content: new TextDecoder().decode(bytes) }))).toEqual(files(size))
    }
    await expect(reading({ createWorker: never }).pack([{ path: '../outside.yaml', content: 'id: a\n' }])).rejects.toMatchObject({ code: 'unavailable', details: { reason: 'packing_unavailable' } })
  })

  test('two changes of very many files are joined in a process, with the same answer', async () => {
    const files = (more: string) => new Map(Array.from({ length: 12 }, (_, i) => [`workflows/w${i}.yaml`, `${workflow(100_000)}${more}`]))
    const joined = await reading({ createWorker: never, processes: processes() }).join(files(''), files('theirs: 1\n'), files('mine: 1\n'))
    expect(joined.kind === 'joined' ? [...joined.files.values()].map((text) => /theirs: 1/.test(text) && /mine: 1/.test(text)) : joined.conflicts.slice(0, 2)).toEqual(Array.from({ length: 12 }, () => true))
  }, 30_000)

  test('what takes too long is stopped: the file is refused, and a join is left to the person', async () => {
    const one = reading({ timeoutMs: 50, createWorker: worker('self.onmessage = () => { for (;;); }') })
    const large = workflow(100_000)
    expect(await one.problems([{ path: 'agents/a.yaml', content: 'id: a\n' }, { path: 'workflows/a.yaml', content: large }])).toEqual([
      { file: 'agents/a.yaml', path: [], code: 'too_large', message: expect.stringContaining('takes too long') },
      { file: 'workflows/a.yaml', path: [], code: 'too_large', message: expect.stringContaining('takes too long') },
    ])
    const files = (text: string) => new Map([['workflows/a.yaml', text]])
    expect(await one.join(files(large), files(`${large}a: 1\n`), files(`${large}b: 1\n`))).toEqual({ kind: 'conflict', conflicts: [{ file: 'workflows/a.yaml', path: [], what: 'file' }] })
  })

  test('a thread that breaks is 503, and the next save gets a new one', async () => {
    let started = 0
    const one = reading({ createWorker: () => (++started === 1 ? worker('self.onmessage = () => { throw new Error("broken") }')() : worker('self.onmessage = (e) => self.postMessage({ id: e.data.id, ok: true, result: [] })')()) })
    const files = [{ path: 'workflows/a.yaml', content: workflow(100_000) }]
    const error = await one.problems(files).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect([(error as ApiError).code, (error as ApiError).status, (error as ApiError).headers['Retry-After']]).toEqual(['unavailable', 503, '2'])
    expect(await one.problems(files)).toEqual([])
    expect(started).toBe(2)
  })

  test('two versions are compared in a process of their own: a save goes on, and what takes too long has no answer', async () => {
    const files = (title: string): Array<[string, string]> => [['workflows/a.yaml', workflow(100_000, title)]]
    const task = { before: files('before'), after: files('after'), histories: [], backwards: false }
    // a workflow that is no complete one cannot be compared, and the answer says so
    expect(await reading({ createWorker: never, processes: processes() }).compare(task)).toMatchObject({ changes: [], unreadable: [{ file: 'workflows/a.yaml', before: true, after: true }] })
    const endless = worker('self.onmessage = () => { for (;;); }')
    expect(await reading({ processes: processes({ timeoutMs: 50, createWorker: endless }) }).compare(task)).toBeNull()

    const waits = processes({ createWorker: worker('self.onmessage = () => {}') })
    const one = reading({ createWorker: worker('self.onmessage = (event) => self.postMessage({ id: event.data.id, ok: true, result: [] })'), processes: waits })
    const waiting = Array.from({ length: 8 }, () => one.compare(task))
    expect(await one.problems([{ path: 'workflows/a.yaml', content: workflow(100_000) }])).toEqual([])
    waits().close()
    expect((await Promise.allSettled(waiting)).map(({ status }) => status)).toEqual(waiting.map(() => 'rejected'))
  })
})
