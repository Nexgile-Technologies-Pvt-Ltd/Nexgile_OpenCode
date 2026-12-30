/** TOL-4: the folder of a workbench outlives its box. The box here is a list in memory; the program of a real one has its own tests (`infra/tests/agent-workbench`). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BenchAnswer, BenchEntry, Benches } from '../../contracts/index.ts'
import { FolderObjects, type WorkbenchPart } from '../../store/index.ts'
import { BenchFolder, FolderGone, isFolderLost } from '../folder.ts'

const PLACE = { areaId: 'finance', runId: 'run-1', step: 'deliver' }
const KEY = new Uint8Array(32).fill(7)
const { signal } = new AbortController()
const [KB, MB] = [1024, 1024 * 1024]
let root: string
let objects: FolderObjects
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'bench-folder-'))
  objects = new FolderObjects(root)
})
afterAll(() => rm(root, { recursive: true, force: true }))

type Held = { entry: BenchEntry; bytes: Uint8Array }
/** What a box answers when somebody keeps its folder, or gives it one. */
class MadeUpBox implements Pick<Benches, 'ask'> {
  readonly holds = new Map<string, Held>()
  readonly asks: string[] = []
  private changed = new Set<string>()
  private gone = new Set<string>()
  private list: Held[] = []
  private number = 0
  fails: BenchAnswer | null = null

  file(path: string, bytes: Uint8Array | string, mode = 0o644): this {
    const body = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes
    return this.set({ path, kind: 'file', mode, size: body.length, time: 1_000 }, body)
  }
  set(entry: BenchEntry, bytes: Uint8Array = new Uint8Array()): this {
    this.holds.set(entry.path, { entry, bytes })
    this.changed.add(entry.path)
    this.gone.delete(entry.path)
    return this
  }
  delete(path: string): this {
    this.holds.delete(path)
    this.changed.delete(path)
    this.gone.add(path)
    return this
  }
  ask: Benches['ask'] = async (_box, _key, ask, body: Uint8Array = new Uint8Array()) => {
    this.asks.push(ask.do)
    if (this.fails) return this.fails
    const said = (head: object = {}, of: Uint8Array = new Uint8Array()) => ({ kind: 'said', is: 'done', head, body: of }) as unknown as BenchAnswer
    switch (ask.do) {
      case 'changes': {
        this.list = (ask.all ? [...this.holds.keys()] : [...this.changed]).map((path) => this.holds.get(path)!)
        return said({ number: ++this.number }, new TextEncoder().encode(JSON.stringify({ entries: this.list.map(({ entry }) => entry), gone: ask.all ? [] : [...this.gone] })))
      }
      case 'changed_bytes':
        return said({}, Buffer.concat(this.list.map(({ bytes }) => bytes)).subarray(ask.at, ask.at + ask.most))
      case 'kept':
        this.changed.clear()
        this.gone.clear()
        return said()
      case 'put_all': {
        let at = ask.list
        for (const { size = 0, ...one } of JSON.parse(new TextDecoder().decode(body.subarray(0, ask.list))) as Array<{ path: string; kind?: string; size?: number }>) {
          this.set({ kind: 'file', ...one, ...((one.kind ?? 'file') === 'file' && { size }) } as BenchEntry, body.slice(at, at + size))
          at += size
        }
        return said()
      }
      case 'put': {
        const before = ask.first ? new Uint8Array() : this.holds.get(ask.path)!.bytes
        this.file(ask.path, Buffer.concat([before, body]), ask.mode)
        return said()
      }
      default: throw new Error(`Nobody asks for ${ask.do}`)
    }
  }
  list_(): Array<[string, string, number]> {
    return [...this.holds.values()].map(({ entry, bytes }): [string, string, number] => [entry.path, entry.kind === 'link' ? entry.to : new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 12), 'mode' in entry ? entry.mode : 0]).sort(([a], [b]) => (a < b ? -1 : 1))
  }
}

/** Keeps what is new, as the desk does it. */
async function keeps(folder: BenchFolder, box: MadeUpBox, parts: WorkbenchPart[]): Promise<{ entries: number; bytes: number } | null> {
  const kept = await folder.keep(box, 'box-1', 'act-1', parts, signal)
  if (kept === null) return null
  if (kept.part.isWhole) {
    await folder.forgetParts(parts, kept.part)
    parts.length = 0
  }
  parts.push({ ...kept.part, number: (parts.at(-1)?.number ?? 0) + 1 })
  await box.ask('box-1', 'kept', { do: 'kept', number: kept.number })
  return { entries: kept.entries, bytes: kept.bytes }
}
const noise = (size: number, seed = 1) => {
  const bytes = new Uint8Array(size)
  for (let at = 0, one = seed; at < size; at++) bytes[at] = (one = (one * 1_103_515_245 + 12_345) & 0x7fffffff) >> 16
  return bytes
}

describe('the folder of a workbench', () => {
  test('is kept in parts, only what is new each time, and lies in another box as it was: files, empty ones, folders, rights and links', async () => {
    const [box, folder, parts] = [new MadeUpBox(), new BenchFolder(objects, PLACE, KEY), [] as WorkbenchPart[]]
    box.set({ path: 'src', kind: 'folder', mode: 0o755 }).file('src/a.sh', '#!/bin/sh\n', 0o755).file('empty', '').file('old.txt', 'goes away').set({ path: 'link', kind: 'link', to: 'src/a.sh' })
    expect(await keeps(folder, box, parts)).toEqual({ entries: 5, bytes: 19 })
    expect(await keeps(folder, box, parts)).toBeNull()
    box.file('src/a.sh', '#!/bin/sh\necho two\n', 0o700).delete('old.txt').file('Größe – 你好.txt', 'ü')
    expect(await keeps(folder, box, parts)).toEqual({ entries: 5, bytes: 21 })
    expect(parts.map(({ number, bytes }) => [number, bytes])).toEqual([[1, 19], [2, 21]])

    const other = new MadeUpBox()
    expect(await new BenchFolder(objects, PLACE, KEY).restore(other, 'box-2', 'begin', parts, signal)).toBe(5)
    expect(other.list_()).toEqual(box.list_())
    // what lies there now is not new
    expect(await keeps(folder, other, parts)).toBeNull()
  })

  test('takes files that are larger than one ask and larger than one object, beside many small ones', async () => {
    const [box, folder, parts] = [new MadeUpBox(), new BenchFolder(objects, { ...PLACE, runId: 'run-2' }, KEY), [] as WorkbenchPart[]]
    box.file('big', noise(19 * MB)).file('middle', noise(700 * KB, 3)).file('at the edge', noise(450_000, 5))
    for (let nth = 0; nth < 300; nth++) box.file(`small/${nth}`, noise(nth * 17, nth))
    await keeps(folder, box, parts)
    expect(parts[0]!.pieces.length).toBe(3)
    const other = new MadeUpBox()
    await folder.restore(other, 'box-2', 'begin', parts, signal)
    expect(other.list_()).toEqual(box.list_())
    const found = (await folder.entries(parts)).get('big')!
    const read: Uint8Array[] = []
    for await (const piece of folder.bytesOf(parts, found as never)) read.push(piece)
    expect(Buffer.concat(read).equals(noise(19 * MB))).toBe(true)
  })

  test('becomes one whole part after forty, and the objects that no part names are gone', async () => {
    const at = { ...PLACE, runId: 'run-3' }
    const [box, folder, parts] = [new MadeUpBox(), new BenchFolder(objects, at, KEY), [] as WorkbenchPart[]]
    for (let nth = 0; nth < 41; nth++) {
      box.file('changing', `version ${nth}`).file(`stays/${nth}`, `${nth}`)
      await keeps(folder, box, parts)
    }
    expect(parts.map(({ isWhole }) => isWhole)).toEqual([true])
    const other = new MadeUpBox()
    await folder.restore(other, 'box-2', 'begin', parts, signal)
    expect(other.list_()).toEqual(box.list_())
    expect((await objectsOf('run-3')).length).toBe(2)
  })

  test('nobody can read it, move it or change it beside the program', async () => {
    const [box, folder, parts] = [new MadeUpBox().file('a', 'a word that nobody finds'), new BenchFolder(objects, { ...PLACE, runId: 'run-4' }, KEY), [] as WorkbenchPart[]]
    await keeps(folder, box, parts)
    const files = await objectsOf('run-4')
    for (const file of files) expect((await readFile(file)).includes('nobody finds')).toBe(false)
    // another run has the same bytes: neither name nor content helps there
    await expect(new BenchFolder(objects, { ...PLACE, runId: 'run-5' }, KEY).entries(parts)).rejects.toBeInstanceOf(FolderGone)
    await expect(new BenchFolder(objects, { ...PLACE, runId: 'run-4' }, new Uint8Array(32)).entries(parts)).rejects.toBeInstanceOf(FolderGone)
    for (const file of files) await writeFile(file, Buffer.from(await readFile(file)).fill(1, 20, 21))
    await expect(folder.entries(parts)).rejects.toBeInstanceOf(FolderGone)
  })

  test('is deleted with everything that it holds, and only this one', async () => {
    const [mine, others] = [{ ...PLACE, runId: 'run-6' }, { ...PLACE, runId: 'run-6', step: 'another' }]
    const [parts, theirs] = [[] as WorkbenchPart[], [] as WorkbenchPart[]]
    await keeps(new BenchFolder(objects, mine, KEY), new MadeUpBox().file('a', '1'), parts)
    await keeps(new BenchFolder(objects, others, KEY), new MadeUpBox().file('a', '1'), theirs)
    await BenchFolder.forget(objects, mine)
    await expect(new BenchFolder(objects, mine, KEY).entries(parts)).rejects.toBeInstanceOf(FolderGone)
    expect((await new BenchFolder(objects, others, KEY).entries(theirs)).size).toBe(1)
  })

  test('says that the box is lost when the box does not answer or says no, and keeps nothing then', async () => {
    const folder = new BenchFolder(objects, { ...PLACE, runId: 'run-7' }, KEY)
    for (const fails of [{ kind: 'gone', why: 'There is no such box.' }, { kind: 'said', is: 'no', head: {}, body: new Uint8Array(), why: 'Its folder is full.' }]) {
      const box = new MadeUpBox().file('a', '1')
      box.fails = fails as unknown as BenchAnswer
      const error: unknown = await folder.keep(box, 'box-1', 'act-1', [], signal).catch((thrown: unknown) => thrown)
      expect(isFolderLost(error)).toBe(true)
    }
    expect(await objectsOf('run-7')).toEqual([])
  })
})

/** The files of the object store that belong to a run. */
async function objectsOf(run: string): Promise<string[]> {
  const all = await readdir(root, { recursive: true, withFileTypes: true })
  return all.filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).filter((path) => path.includes(run))
}
