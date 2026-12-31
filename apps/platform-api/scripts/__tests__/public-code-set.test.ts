/** The set of fingerprints in the object storage: laid there, read by each process, changed, taken away, and broken (SCN-7). */
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLogger } from '../../src/observability/logger.ts'
import type { ObjectStore } from '../../src/modules/storage/object-store.ts'
import { CURRENT_KEY, PublicCodeSets, setKey } from '../../src/security/public-code/set.ts'
import { SetMaker } from '../../../../scripts/public-code/build-set.ts'
import { putSet, removeSet, runSetCommand } from '../public-code-set.ts'

const code = (word: string) => Array.from({ length: 40 }, (_, i) => `export function ${word}${i}(a, b) {\n  if (a > ${i}) return b.${word}(a, ${i})\n  for (const x of b) a += x * ${i}\n  return a\n}`).join('\n')
function setWith(name: string, made: string): Uint8Array {
  const maker = new SetMaker()
  maker.add({ name, version: '1.0.0', from: 'npm', licence: 'MIT', url: '', files: [{ path: 'index.js', text: code(name) }] })
  return maker.bytes(made).bytes
}
/** An object storage in memory that writes down what was asked, and can be away. */
function storage() {
  const files = new Map<string, Uint8Array>()
  const asked: string[] = []
  const state = { isAway: false }
  const note = (what: string, key: string) => {
    if (state.isAway) throw new Error('The storage does not answer.')
    asked.push(`${what} ${key.replace(/[0-9a-f]{64}/, '<set>')}`)
  }
  const store = {
    async put(_: string, key: string, body: Uint8Array) { note('put', key); files.set(key, body) },
    async get(_: string, key: string) { note('get', key); const file = files.get(key); return file ? new Blob([file.slice()]).stream() : null },
    async deleteObject(_: string, key: string) { note('delete', key); files.delete(key) },
  } as unknown as ObjectStore
  return { store, files, asked, state }
}
const reader = (store: ObjectStore, clock: { now: number }) => new PublicCodeSets({ store, logger: createLogger({ env: 'test', version: 'test', level: 'error', format: 'json', write: () => {} }), now: () => clock.now })
const folder = mkdtempSync(join(tmpdir(), 'public-code-set-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('the set in the storage', () => {
  test('the file goes there before its name, the one before goes last; each process sees the new one within five minutes', async () => {
    const { store, asked, files } = storage()
    const clock = { now: 0 }
    const sets = reader(store, clock)
    expect(await sets.now()).toEqual({ set: null, about: null, problem: 'no_set' })
    const first = await putSet(store, setWith('first', '2026-11-01'))
    // nobody looks at the storage for each check
    expect((await sets.now()).problem).toBe('no_set')
    clock.now += 5 * 60_000
    expect((await sets.now()).about).toEqual(first)
    expect((await sets.now()).set!.projects.map((p) => p.name)).toEqual(['first'])
    asked.length = 0
    const second = await putSet(store, setWith('second', '2026-12-01'))
    expect(asked).toEqual([`get ${CURRENT_KEY}`, 'put models/public-code/<set>', `put ${CURRENT_KEY}`, 'delete models/public-code/<set>'])
    expect([...files.keys()].sort()).toEqual([setKey(second.sha256), CURRENT_KEY].sort())
    expect((await sets.now()).about).toEqual(first)
    clock.now += 5 * 60_000
    // three at once: one looks
    asked.length = 0
    expect((await Promise.all([sets.now(), sets.now(), sets.now()])).map((s) => s.about?.made)).toEqual(['2026-12-01', '2026-12-01', '2026-12-01'])
    expect(asked).toEqual([`get ${CURRENT_KEY}`, 'get models/public-code/<set>'])
    // the same one again keeps its file
    await putSet(store, setWith('second', '2026-12-01'))
    expect(files.size).toBe(2)
    expect(await removeSet(store)).toBe(true)
    expect([files.size, await removeSet(store)]).toEqual([0, false])
    clock.now += 5 * 60_000
    expect((await sets.now()).problem).toBe('no_set')
  })
  test('while the storage is away, what was loaded goes on; without anything the check says so, and looks again soon', async () => {
    const { store, state } = storage()
    const clock = { now: 0 }
    await putSet(store, setWith('kept', '2026-12-01'))
    const [sets, late] = [reader(store, clock), reader(store, clock)]
    await sets.now()
    state.isAway = true
    clock.now += 5 * 60_000
    expect((await sets.now()).about?.made).toBe('2026-12-01')
    expect(await late.now()).toEqual({ set: null, about: null, problem: 'set_unreadable' })
    state.isAway = false
    expect((await late.now()).problem).toBe('set_unreadable')
    clock.now += 30_000
    expect((await late.now()).about?.made).toBe('2026-12-01')
  })
  test('a set that is cut off, another one than its name says, or none at all is never taken for "nothing found"', async () => {
    const { store, files } = storage()
    const good = await putSet(store, setWith('good', '2026-12-01'))
    const bytes = files.get(setKey(good.sha256))!
    const pointer = files.get(CURRENT_KEY)!
    const now = async () => (await reader(store, { now: 0 }).now()).problem
    expect(await now()).toBeNull()
    for (const broken of [bytes.slice(0, -5), new Uint8Array([...bytes, 1]), bytes.map((b, i) => (i === bytes.length - 9 ? b ^ 1 : b)), new Uint8Array(0)]) {
      files.set(setKey(good.sha256), broken)
      expect([broken.length, await now()]).toEqual([broken.length, 'set_unreadable'])
    }
    files.delete(setKey(good.sha256))
    expect(await now()).toBe('set_unreadable')
    files.set(setKey(good.sha256), bytes)
    for (const text of ['', '{}', '{"sha256":"../../secrets"}', JSON.stringify({ ...good, bytes: 9e12 }), 'x'.repeat(20_000)]) {
      files.set(CURRENT_KEY, new TextEncoder().encode(text))
      expect([text.slice(0, 30), await now()]).toEqual([text.slice(0, 30), 'set_unreadable'])
    }
    // a newer kind of file, with the right name
    const newer = bytes.slice()
    new DataView(newer.buffer).setUint32(0, 7, true)
    const sha256 = createHash('sha256').update(newer).digest('hex')
    files.set(setKey(sha256), newer).set(CURRENT_KEY, new TextEncoder().encode(JSON.stringify({ ...good, sha256 })))
    expect(await now()).toBe('set_unreadable')
    files.set(CURRENT_KEY, pointer)
    expect(await now()).toBeNull()
  })
})

describe('the command', () => {
  const run = async (store: ObjectStore, ...argv: string[]) => {
    const said: string[] = []
    const code = await runSetCommand(argv, () => Promise.resolve(store), { out: (l) => said.push(l), err: (l) => said.push(`! ${l}`) })
    return [code, said.join('\n')] as const
  }
  test('lays a set there, shows it, takes it away; a wrong file changes nothing', async () => {
    const { store, files } = storage()
    const [good, wrong] = [join(folder, 'good.set'), join(folder, 'wrong.set')]
    await Bun.write(good, setWith('good', '2026-12-01'))
    await Bun.write(wrong, 'no set at all')
    expect(await run(store, 'show')).toEqual([0, 'There is no set.'])
    expect(await run(store, 'put', good)).toEqual([0, expect.stringMatching(/^New code is compared with 1 open projects?, 1 files?, 0\.\d MB, made on 2026-12-01\.$/)])
    const before = [...files.keys()]
    for (const file of [wrong, join(folder, 'missing.set'), '']) expect((await run(store, 'put', file))[0]).toBe(1)
    expect([...files.keys()]).toEqual(before)
    expect((await run(store, 'show'))[1]).toContain('made on 2026-12-01')
    expect(await run(store, 'remove')).toEqual([0, 'The set is gone.'])
    expect(await run(store, 'remove')).toEqual([0, 'There was no set.'])
  })
  test('says how it is used, before it touches a storage', async () => {
    const never = () => Promise.reject(new Error('asked for the storage'))
    for (const argv of [[], ['help'], ['put'], ['show', 'more'], ['put', 'a', 'b'], ['remove', '--all']]) {
      const said: string[] = []
      expect([argv, await runSetCommand(argv, never, { out: (l) => said.push(l), err: (l) => said.push(l) }), said.join('').startsWith('Usage')]).toEqual([argv, 2, true])
    }
    const said: string[] = []
    expect([await runSetCommand(['show'], never, { out: () => {}, err: (l) => said.push(l) }), said]).toEqual([1, ['asked for the storage']])
  })
})
