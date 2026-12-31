/** The files of the code index on the service's own disk (WIS-1): what comes from the storage, room, and what is found there after a start. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApiError } from '../../../../http/errors.ts'
import { LocalFiles, type WantedFile } from '../local-files.ts'

const GB = 1024 ** 3
let folder: string
let dropped: string[]
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'local-files-'))
  dropped = []
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const wanted = (n: number, bytes = 100): WantedFile => ({ orgId: 'org', id: `0000000${n}-0000-7000-8000-000000000000`, bytes })
const files = (fetch: (file: WantedFile) => Promise<ReadableStream<Uint8Array>>, over: { maxBytes?: number; freeBytes?: () => Promise<number> } = {}) =>
  new LocalFiles({ folder, maxBytes: 1_000, fetch, onDrop: (ids) => dropped.push(...ids), freeBytes: async () => 100 * GB, ...over })
const stream = (bytes: number) => new Response(new Uint8Array(bytes).fill(7)).body!
const whole = async (file: WantedFile) => stream(file.bytes)

describe('what comes from the storage', () => {
  test('is fetched once for all who ask at the same time, and lies there whole', async () => {
    let asked = 0
    const local = files(async (file) => (asked++, stream(file.bytes)))
    expect(await Promise.all([local.load(wanted(1)), local.load(wanted(1)), local.load(wanted(1))])).toEqual([null, null, null])
    expect(await local.load(wanted(1))).toBeNull()
    expect(asked).toBe(1)
    expect(readFileSync(local.pathOf(wanted(1).id)).length).toBe(100)
    expect(local.size).toEqual({ files: 1, bytes: 100 })
  })

  test('is only a part of the file, is gone, or does not come: said as what it is, and nothing of it stays', async () => {
    const broken = async () => new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(new Uint8Array(40)), c.error(new Error('the connection was cut'))) })
    for (const [fetch, problem] of [
      [async () => stream(60), 'lost'], [async () => { throw new ApiError('not_found') }, 'lost'], [async () => { throw new Error('away') }, 'storage'], [broken, 'storage'],
      [async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }) }, 'no_room'],
    ] as const) {
      const local = files(fetch)
      expect(await local.load(wanted(1))).toBe(problem)
      expect(local.has(wanted(1))).toBe(false)
      expect(local.size).toEqual({ files: 0, bytes: 0 })
      expect(readdirSync(folder)).toEqual([])
    }
  })
})

describe('room', () => {
  test('the one that nobody asked for longest goes, never one that is read now', async () => {
    const local = files(whole, { maxBytes: 250 })
    for (const n of [1, 2]) await local.load(wanted(n))
    let isRead = () => {}
    const reads = local.using(wanted(1).id, () => new Promise<void>((resolve) => (isRead = resolve)))
    // 1 is being read, so 2 goes although it was used later
    expect(await local.load(wanted(3))).toBeNull()
    expect(dropped).toEqual([wanted(2).id])
    expect(await local.load(wanted(4, 200))).toBe('no_room')
    expect(dropped).toEqual([wanted(2).id, wanted(3).id])
    isRead()
    await reads
    expect(await local.load(wanted(4, 200))).toBeNull()
    expect(local.ids).toEqual([wanted(4).id])
    expect(await local.load(wanted(5, 251))).toBe('too_large')
    expect(local.ids).toEqual([wanted(4).id])
  })

  test('a disk that others have filled: half a gigabyte stays free for them', async () => {
    let free = 512 * 1024 ** 2 + 99
    const local = files(whole, { freeBytes: async () => free })
    expect(await local.load(wanted(1))).toBe('no_room')
    free++
    expect(await local.load(wanted(1))).toBeNull()
  })
})

test('a service that starts again finds what lies there, and leaves what is not its own', async () => {
  await files(whole).load(wanted(1))
  writeFileSync(join(folder, 'notes.txt'), 'mine')
  const again = files(async () => { throw new Error('nobody asks') })
  expect(again.has(wanted(1))).toBe(true)
  // The same id with another length is not the file that is wanted
  expect(again.has(wanted(1, 99))).toBe(false)
  expect(again.size).toEqual({ files: 1, bytes: 100 })
  again.forget(wanted(1).id)
  expect(readdirSync(folder)).toEqual(['notes.txt'])
  expect(await again.using(wanted(1).id, async () => 'read')).toBeNull()
})
