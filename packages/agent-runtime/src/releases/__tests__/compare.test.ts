/** The comparison of two releases in a process of its own: what it says, and what ends it. */
import { readPackage } from '@nexgile/agent-spec/files'
import { packPackage } from '@nexgile/agent-spec/release'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changesBetween } from '../changes.ts'
import { compareArchives, type Comparison, createArchiveComparison, keepComparisons, type ReleaseFile } from '../compare.ts'
import { refundFiles } from '../testing/index.ts'

const ACTION = 'ontology/actions/book-refund.yaml'
/** The example with other texts in its files. */
function files(...edits: Array<[path: string, from: string, to: string]>): Map<string, Uint8Array> {
  const all = new Map(refundFiles())
  for (const [path, from, to] of edits) {
    const text = new TextDecoder().decode(all.get(path))
    if (!text.includes(from)) throw new Error(`${path} has no "${from}"`)
    all.set(path, new TextEncoder().encode(text.replaceAll(from, to)))
  }
  return all
}
async function file(of: ReadonlyMap<string, Uint8Array>, isDraft = false): Promise<ReleaseFile> {
  const packed = await packPackage(of)
  if (!packed.ok) throw new Error(packed.problems[0]!.message)
  return { archive: packed.archive, isDraft }
}
const open = (of: ReadonlyMap<string, Uint8Array>) => {
  const read = readPackage(of)
  if (!read.ok) throw new Error(read.problems[0]!.message)
  return read.package
}

const folder = mkdtempSync(join(tmpdir(), 'compare-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
let count = 0
/** A process that does something else. */
function child(code: string): string {
  const path = join(folder, `child-${++count}.ts`)
  writeFileSync(path, `${code}\nexport {}\n`)
  return path
}

describe('two releases, compared beside the Runtime', () => {
  const [old, now] = [files(), files([ACTION, '"5000.00"', '"8000.00"'], ['agents/letter-reader.yaml', 'timeout: 5m', 'timeout: 6m'])]

  test('it says what is different, in both directions', async () => {
    const [before, after] = [await file(old), await file(now)]
    const there = await compareArchives(before, after)
    expect(there).toEqual(JSON.parse(JSON.stringify(changesBetween(open(old), open(now)))))
    expect(there).toMatchObject({ total: { riskier: 2 }, changes: [{ key: 'agent.timeout', risk: 'riskier', before: '5m', after: '6m' }, { key: 'action.limit', risk: 'riskier', before: { max: '5000.00' }, after: { max: '8000.00' } }] })
    expect(await compareArchives(after, before)).toMatchObject({ total: { safer: 2 }, changes: [{ risk: 'safer', before: '6m', after: '5m' }, { risk: 'safer', before: { max: '8000.00' }, after: { max: '5000.00' } }] })
    expect(await compareArchives(before, before)).toEqual({ total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, changes: [] })
  })

  test('a draft is compared as it is tried: with what nobody has approved yet, and with each agent, read and action alone', async () => {
    const own = files([ACTION, 'state: approved', 'state: draft'])
    const [draft, release] = [await file(own, true), await file(files())]
    const said = await compareArchives(release, draft)
    // the agent, the two reads and the action each have a workflow of their own, in which somebody tries them alone
    expect(typeof said === 'object' && said.changes.map(({ key, kind, part }) => `${part} ${key} ${kind}`)).toEqual(Array.from({ length: 4 }, () => 'workflows workflow added'))
    // the same file as a release
    const strict = await compareArchives(release, { ...draft, isDraft: false })
    expect(typeof strict === 'object' && strict.changes.map(({ key }) => key)).toEqual(['entry.state'])
  })

  test('a file that is no package, on either side', async () => {
    const [good, bad] = [await file(old), { archive: new TextEncoder().encode('no archive'), isDraft: false }]
    expect([await compareArchives(good, bad), await compareArchives(bad, good)]).toEqual(['unreadable', 'unreadable'])
  })
})

describe('a comparison that does not end', () => {
  const nothing: ReleaseFile = { archive: new Uint8Array(3), isDraft: false }

  test('is ended after its time, and the Runtime goes on meanwhile', async () => {
    let ticks = 0
    const timer = setInterval(() => ticks++, 10)
    expect(await createArchiveComparison({ child: child('for (;;);'), mostMs: 600 })(nothing, nothing)).toBe('too_large')
    clearInterval(timer)
    expect(ticks).toBeGreaterThan(20)
  })

  test('is ended when it takes too much memory, or ends by itself', async () => {
    const hungry = child('const all = []; for (;;) { all.push(new Uint8Array(8_000_000).fill(1)); await Bun.sleep(5) }')
    if (process.platform === 'linux') expect(await createArchiveComparison({ child: hungry, mostMemory: 200 * 1024 * 1024, mostMs: 20_000 })(nothing, nothing)).toBe('too_large')
    expect(await createArchiveComparison({ child: child('process.exit(3)') })(nothing, nothing)).toBe('too_large')
  })

  test('ends when the person has left the page, and the next one gets its turn', async () => {
    const compare = createArchiveComparison({ child: child("if (process.argv[2] === '3') for (;;);\nconsole.log('null')") })
    const gone = new AbortController()
    const first = compare(nothing, nothing, gone.signal)
    const second = compare({ ...nothing, archive: new Uint8Array(4) }, nothing)
    setTimeout(() => gone.abort(new Error('gone')), 200)
    expect(await first.catch((error: Error) => error.message)).toBe('gone')
    expect(await second).toBe('unreadable')
  })
})

describe('the same comparison for everybody who asks', () => {
  const nothing: ReleaseFile = { archive: new Uint8Array(3), isDraft: false }
  const same: Comparison = { total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, changes: [] }
  /** Comparisons that end when the test says so. */
  function held(most?: number) {
    const begun: Array<{ end(said: Comparison): void; fail(why: Error): void; signal: AbortSignal }> = []
    const compare = keepComparisons((_, __, signal) => {
      const { promise, resolve, reject } = Promise.withResolvers<Comparison>()
      signal!.addEventListener('abort', () => reject(signal!.reason))
      begun.push({ end: resolve, fail: reject, signal: signal! })
      return promise
    }, most)
    return { begun, ask: (key: string, signal?: AbortSignal) => compare(key, nothing, nothing, signal) }
  }

  test('is made once: for those who ask while it is made, and for those who ask later', async () => {
    const { begun, ask } = held()
    const all = [ask('a b'), ask('a b'), ask('b a')]
    expect(begun).toHaveLength(2)
    begun[0]!.end(same)
    begun[1]!.end('unreadable')
    expect(await Promise.all(all)).toEqual([same, same, 'unreadable'])
    expect([await ask('a b'), await ask('b a')]).toEqual([same, 'unreadable'])
    expect(begun).toHaveLength(2)
  })

  test('goes on when one of them leaves, and ends when the last one has left', async () => {
    const { begun, ask } = held()
    const [one, two] = [new AbortController(), new AbortController()]
    const asked = [ask('a b', one.signal), ask('a b', two.signal)].map((answer) => answer.catch((error: Error) => error.message))
    one.abort(new Error('the first has left'))
    expect(await asked[0]!).toBe('the first has left')
    expect(begun[0]!.signal.aborted).toBe(false)
    two.abort(new Error('the second too'))
    expect(await asked[1]!).toBe('the second too')
    expect(begun[0]!.signal.aborted).toBe(true)
    // whoever comes then does not wait for the one that was ended
    const next = ask('a b')
    begun[1]!.end(same)
    expect(await next).toEqual(same)
    await expect(ask('a b', one.signal)).rejects.toThrow('the first has left')
  })

  test('is tried anew when it took too long or went wrong', async () => {
    const { begun, ask } = held()
    const first = ask('a b')
    begun[0]!.end('too_large')
    expect(await first).toBe('too_large')
    const second = ask('a b').catch((error: Error) => error.message)
    begun[1]!.fail(new Error('no process'))
    expect(await second).toBe('no process')
    const third = ask('a b')
    begun[2]!.end(same)
    expect(await third).toEqual(same)
  })

  test('only the last ones are kept, and those that somebody asks for stay', async () => {
    const { begun, ask } = held(2)
    const make = async (key: string) => {
      const answer = ask(key)
      begun.at(-1)!.end(same)
      await answer
    }
    await make('a')
    await make('b')
    await ask('a')
    await make('c')
    await ask('a')
    await ask('c')
    expect(begun).toHaveLength(3)
    await make('b')
    expect(begun).toHaveLength(4)
  })
})
