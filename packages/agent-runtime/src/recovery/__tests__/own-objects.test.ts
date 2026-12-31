/** An object store that is not the one of the database any more is away, and never empty (#1669). */
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { FolderObjects, isDown, type ObjectStore } from '../../store/index.ts'
import { isNotOurs, OwnObjects } from '../index.ts'

const MARK = 'installation/mark.json'
const bytes = (text: string) => new TextEncoder().encode(text)
const text = (found: Uint8Array | null) => found && new TextDecoder().decode(found)
const root = mkdtempSync(join(tmpdir(), 'own objects '))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let made = 0
let folder: string
let at: number
/** How often each object was asked for. */
let asked: string[]
let own: OwnObjects
beforeEach(async () => {
  folder = join(root, String(++made))
  at = 0
  asked = []
  const inner = new FolderObjects(folder)
  own = new OwnObjects({ kind: 'folder', put: (key, value) => inner.put(key, value), get: (key) => (asked.push(key), inner.get(key)), delete: (key) => inner.delete(key), deleteUnder: (prefix) => inner.deleteUnder(prefix), check: () => inner.check() }, () => at)
  await own.put(MARK, bytes('ours'))
  await own.put('finance/runs/r-1/a', bytes('a value'))
})
/** The disk is taken away: what is left is the empty folder on which it was mounted. */
const unmount = () => (renameSync(folder, `${folder} away`), mkdirSync(folder))
const mount = () => (rmSync(folder, { recursive: true }), renameSync(`${folder} away`, folder))
const problem = (work: Promise<unknown>) => work.then(() => 'none', (err: unknown) => ({ isNotOurs: isNotOurs(err), isDown: isDown(err) }))
const AWAY = { isNotOurs: true, isDown: true }

test('what is not there is lost only while the mark is there', async () => {
  own.isShownBy(MARK)
  expect(text(await own.get('finance/runs/r-1/a'))).toBe('a value')
  expect(await own.get('finance/runs/r-1/b')).toBeNull()
  unmount()
  expect(await problem(own.get('finance/runs/r-1/a'))).toEqual(AWAY)
  // whoever compares the marks hears that there is none
  expect(await own.get(MARK)).toBeNull()
  mount()
  expect(text(await own.get('finance/runs/r-1/a'))).toBe('a value')
  expect(await own.get('finance/runs/r-1/b')).toBeNull()
})

test('nothing is written into another store, and nothing counts as deleted there', async () => {
  own.isShownBy(MARK)
  at += 1_001
  unmount()
  expect(await problem(own.put('finance/runs/r-2/a', bytes('new')))).toEqual(AWAY)
  expect(await problem(own.deleteUnder('finance/runs/r-1/'))).toEqual(AWAY)
  expect(await readdir(folder)).toEqual([])
  expect(await problem(own.check())).toEqual(AWAY)
  mount()
  await own.check()
  await own.put('finance/runs/r-2/a', bytes('new'))
  expect(await own.deleteUnder('finance/runs/r-1/')).toBe(1)
  expect(await own.get('finance/runs/r-1/a')).toBeNull()
})

test('many values are written after one look, and a found value needs none', async () => {
  own.isShownBy(MARK)
  asked = []
  for (let n = 0; n < 50; n++) await own.put(`finance/runs/r-3/${n}`, bytes(String(n)))
  await own.get('finance/runs/r-3/7')
  expect(asked).toEqual(['finance/runs/r-3/7'])
  at += 1_001
  for (let n = 0; n < 50; n++) await own.put(`finance/runs/r-3/${n}`, bytes(String(n)))
  expect(asked).toEqual(['finance/runs/r-3/7', MARK])
})

test('a store that does not answer at the look is away as before, and is not another one', async () => {
  const gone = new Error('no answer')
  const shaky: ObjectStore = { kind: 's3', put: async () => {}, get: async (key) => { if (key === MARK) throw gone; return null }, delete: async () => {}, deleteUnder: async () => 0, check: async () => {} }
  const objects = new OwnObjects(shaky, () => at)
  objects.isShownBy(MARK)
  await expect(objects.get('finance/x')).rejects.toBe(gone)
  // a bucket does not go away while the program works: its mark is looked at with each beat
  at += 9_999
  await objects.put('finance/x', bytes('x'))
  at += 2
  await expect(objects.put('finance/x', bytes('x'))).rejects.toBe(gone)
})

test('the digest that somebody has counted already goes on to the store', async () => {
  const heard: Array<string | undefined> = []
  const store: ObjectStore = { kind: 's3', put: async (_key, _bytes, digest) => void heard.push(digest), get: async () => null, delete: async () => {}, deleteUnder: async () => 0, check: async () => {} }
  const objects = new OwnObjects(store, () => at)
  await objects.put('finance/x', bytes('x'), 'its digest')
  await objects.put('finance/x', bytes('x'))
  expect(heard).toEqual(['its digest', undefined])
})

test('as long as nobody has said which mark it is, as in development, an empty store is an empty store', async () => {
  unmount()
  expect(await own.get('finance/runs/r-1/a')).toBeNull()
  expect(await own.deleteUnder('finance/runs/r-1/')).toBe(0)
  await own.put('finance/runs/r-1/a', bytes('new'))
  await own.check()
})
