import { afterEach, beforeEach, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { getEventListeners } from 'node:events'
import { mkdtemp, readdir, readFile, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FolderObjects } from '@nexgile/agent-runtime/store'
import type { Log } from '../../../log.ts'
import { inFolder } from '../../export.ts'
import { BesideObjects, CopiedFiles, FileCopies } from '../files.ts'
import { type CopyPlace, FolderPlace } from '../place.ts'

const KEY = { id: 'c1', key: randomBytes(32).toString('base64') }
const SEED = randomBytes(32).toString('base64url')
const log = { info() {}, warn() {}, error() {} } as Log
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const words = (of: Uint8Array | null): string | null => of && new TextDecoder().decode(of)
let folder: string
let place: CopyPlace
let first: FolderObjects
const files = () => inFolder(join(folder, 'first'))
const copies = (more: object = {}) => new FileCopies({ place, key: KEY, seed: SEED, log, againMs: [5], ...more })
const then = (at: Date) => new CopiedFiles({ place, keys: [KEY], seed: SEED, at })
const list = async (prefix: string): Promise<string[]> => (await Array.fromAsync(place.list(prefix))).map(({ key }) => key)
const settled = async (one: FileCopies): Promise<void> => {
  while (one.waiting > 0) await Bun.sleep(2)
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'nexgile-files-test-'))
  place = new FolderPlace(join(folder, 'second'))
  first = new FolderObjects(join(folder, 'first'))
  await first.put('installation/mark.json', bytes('{}'))
})
afterEach(() => rm(folder, { recursive: true, force: true }))

test('a new file is copied by itself, and nobody who sees the copies learns its name or what is in it', async () => {
  const one = copies()
  const store = one.around(first)
  await store.put('service/files/f1/original', bytes('Refund for Ada Ådmin'))
  await store.put('service/runs/r1/abc', bytes('a value'))
  await store.put('installation/mark.json', bytes('{"beat":2}'))
  await settled(one)
  const names = await list('')
  expect(names).toHaveLength(2)
  for (const name of names) {
    expect(name).toMatch(/^files\/[0-9a-f]{40}\/[0-9a-f]{32}$/)
    expect((await readFile(join(folder, 'second', name))).includes('Ada')).toBe(false)
    expect((await readFile(join(folder, 'second', name))).includes('service')).toBe(false)
  }
  expect(words(await then(new Date()).get('service/files/f1/original'))).toBe('Refund for Ada Ådmin')
  expect(await then(new Date()).get('service/files/f2/original')).toBeNull()
  await one.stop(100)
})

test('the Runtime never waits for the second place: what could not be copied goes there later, and what a machine forgot is found by the next look', async () => {
  let isAway = true
  const away: CopyPlace = { put: (...of) => (isAway ? Promise.reject(new Error('away')) : place.put(...of)), get: place.get, stream: place.stream, list: (prefix) => place.list(prefix), write: (...of) => place.write(...of) }
  const one = copies({ place: away })
  await one.around(first).put('service/files/f1/original', bytes('one'))
  await Bun.sleep(20)
  expect(one.waiting).toBe(1)
  expect(one.problem).toBeInstanceOf(Error)
  // the machine ends now, and the next one looks at both places
  await one.stop(10)
  isAway = false
  const next = copies()
  expect(await next.compare(files(), new Date())).toMatchObject({ files: 1, copied: 1, gone: 0 })
  expect(await next.compare(files(), new Date())).toMatchObject({ files: 1, copied: 0, gone: 0 })
  expect(words(await then(new Date()).get('service/files/f1/original'))).toBe('one')
})

test('while the second place is away for days, the wait leaves nothing in the memory each time, and a stop ends it', async () => {
  const away: CopyPlace = { put: () => Promise.reject(new Error('away')), write: () => Promise.reject(new Error('away')), get: place.get, stream: place.stream, list: (prefix) => place.list(prefix) }
  const one = copies({ place: away, againMs: [1] })
  await one.around(first).put('service/files/f1/original', bytes('one'))
  await Bun.sleep(100)
  expect(getEventListeners(one['stopped'].signal, 'abort').length).toBeLessThan(3)
  const long = copies({ place: away, againMs: [60_000] })
  await long.around(first).put('service/files/f2/original', bytes('two'))
  await Bun.sleep(20)
  const from = performance.now()
  await Promise.all([one.stop(10), long.stop(10)])
  expect(performance.now() - from).toBeLessThan(1_000)
})

test('one that is deleted is marked as gone once, can still be read, and is not gone any more when it comes back', async () => {
  const one = copies()
  const store = one.around(first)
  await store.put('service/files/f1/original', bytes('one'))
  await store.put('service/files/f2/original', bytes('two'))
  await settled(one)
  await store.delete('service/files/f1/original')
  const at = new Date('2027-01-05T10:00:00Z')
  expect(await one.compare(files(), at)).toMatchObject({ files: 1, copied: 0, gone: 1 })
  expect(await one.compare(files(), new Date('2027-01-06T10:00:00Z'))).toMatchObject({ gone: 0 })
  const [gone] = await list('gone/')
  expect(words(await place.get(gone!))).toBe(at.toISOString())
  expect(words(await then(at).get('service/files/f1/original'))).toBe('one')
  await store.put('service/files/f1/original', bytes('one'))
  await one.compare(files(), new Date('2027-01-07T10:00:00Z'))
  expect((await place.get(gone!))!.byteLength).toBe(0)
})

test('when the first place is another one, nothing counts as gone', async () => {
  const one = copies()
  await one.around(first).put('service/files/f1/original', bytes('one'))
  await settled(one)
  await rm(join(folder, 'first'), { recursive: true })
  expect(await one.compare(files(), new Date())).toMatchObject({ files: 0, gone: 0 })
  expect(await list('gone/')).toEqual([])
})

test('back to a moment: files that were deleted since come back, those that were gone before do not, and a new bucket gets all of them', async () => {
  const one = copies()
  const store = one.around(first)
  for (const n of [1, 2, 3]) await store.put(`service/files/f${n}/original`, bytes(`file ${n}`))
  await settled(one)
  await store.delete('service/files/f1/original')
  await one.compare(files(), new Date(Date.now() + 1_000))
  const moment = new Date(Date.now() + 60_000)
  await store.delete('service/files/f2/original')
  await one.compare(files(), new Date(Date.now() + 120_000))
  expect(await then(moment).bringBack(files(), (path, of) => first.put(path, of))).toBe(1)
  expect((await readdir(join(folder, 'first', 'service/files'))).sort()).toEqual(expect.arrayContaining(['f2', 'f3']))
  expect(await first.get('service/files/f1/original')).toBeNull()
  const other = new FolderObjects(join(folder, 'other'))
  expect(await then(moment).bringBack(inFolder(join(folder, 'other')), (path, of) => other.put(path, of))).toBe(2)
  expect(words(await other.get('service/files/f3/original'))).toBe('file 3')
})

test('of a file that was written again, each version is there, and a moment has the one of its time', async () => {
  const one = copies()
  const store = one.around(first)
  await store.put('service/notes/n1', bytes('old'))
  await settled(one)
  const [old] = await list('files/')
  // it was copied an hour ago
  const hourAgo = new Date(Date.now() - 60 * 60_000)
  await utimes(join(folder, 'second', old!), hourAgo, hourAgo)
  await store.put('service/notes/n1', bytes('new'))
  await settled(one)
  expect(await list('files/')).toHaveLength(2)
  expect(words(await then(new Date(Date.now() - 30 * 60_000)).get('service/notes/n1'))).toBe('old')
  expect(words(await then(new Date()).get('service/notes/n1'))).toBe('new')
  // one that was written while the machine had no time for its copy
  await first.put('service/notes/n1', bytes('newest'))
  await Bun.sleep(5)
  expect(await copies().compare(files(), new Date())).toMatchObject({ copied: 1 })
  expect(words(await then(new Date()).get('service/notes/n1'))).toBe('newest')
  expect(await copies().compare(files(), new Date())).toMatchObject({ copied: 0 })
})

test('of a file that was written twice within a moment, the second one is copied too when the machine stopped between the two copies', async () => {
  const one = copies()
  const store = one.around(first)
  await store.put('service/notes/n1', bytes('one'))
  await settled(one)
  await first.put('service/notes/n1', bytes('two'))
  // the copy of the first one came to its end a second after the second one was written
  const [copy] = await list('files/')
  const later = new Date(Date.now() + 1_000)
  await utimes(join(folder, 'second', copy!), later, later)
  expect(await copies().compare(files(), new Date())).toMatchObject({ files: 1, copied: 1 })
  expect(await copies().compare(files(), new Date())).toMatchObject({ files: 1, copied: 0 })
  expect(await list('files/')).toHaveLength(2)
  // one that is there since three days is not read again
  const old = new Date(Date.now() - 3 * 86_400_000)
  await utimes(join(folder, 'first', 'service/notes/n1'), old, old)
  let asked = 0
  const counted: ReturnType<typeof files> = { ...files(), list: async function* () { for await (const file of files().list()) yield { ...file, read: () => (asked++, file.read()) } } }
  expect(await copies().compare(counted, new Date())).toMatchObject({ files: 1, copied: 0 })
  expect(asked).toBe(0)
})

test('a copy beside the Runtime reads its files, and changes nothing there', async () => {
  const one = copies()
  await one.around(first).put('service/files/f1/original', bytes('one'))
  await one.around(first).put('service/files/f2/original', bytes('two'))
  await settled(one)
  await first.delete('service/files/f2/original')
  const before = await Array.fromAsync(files().list(), ({ path }) => path)
  const beside = new BesideObjects(new FolderObjects(join(folder, 'own')), [first, then(new Date())])
  expect(words(await beside.get('service/files/f1/original'))).toBe('one')
  // deleted in the Runtime since, and there in the copies
  expect(words(await beside.get('service/files/f2/original'))).toBe('two')
  // the mark of the Runtime is not its own
  expect(await beside.get('installation/mark.json')).toBeNull()
  await beside.put('service/files/f3/original', bytes('three'))
  await beside.delete('service/files/f1/original')
  await beside.deleteUnder('service/files/f2/')
  for (const [n, text] of [[1, null], [2, null], [3, 'three']] as const) expect(words(await beside.get(`service/files/f${n}/original`))).toBe(text)
  await beside.put('service/files/f1/original', bytes('mine'))
  expect(words(await beside.get('service/files/f1/original'))).toBe('mine')
  expect(await Array.fromAsync(files().list(), ({ path }) => path)).toEqual(before)
  expect(words(await first.get('service/files/f1/original'))).toBe('one')
})
