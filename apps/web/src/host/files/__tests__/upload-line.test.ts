/**
 * The files that somebody adds to a folder from the Explorer (SHW-8): from the first byte to the place in the workspace, over pauses, a line
 * that breaks, a page that is closed, and more tabs of one browser.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { FileUpload } from '@/host'
import { memoryKeeper, type UploadKeeper } from '../kept-uploads'
import { createPlaces } from '../send-file'
import { createUploadLine, type ChannelLike, type UploadLine, type UploadLineDeps } from '../upload-line'
import { MiB, ORG, platformError, RUNNER_WS, sha, storage, taking, WS, type StorageOptions } from './storage'

const PART = 1000
const SMALL = 500
const bytesOf = (size: number) => new Uint8Array(size).map((_, i) => (i * 13 + (i >> 8)) & 0xff)
const fileOf = (name: string, size: number) => new File([bytesOf(size)], name, { type: 'application/octet-stream', lastModified: 5 })

/** The locks of a browser: one holder, the others in line. */
class Locks {
  private line = new Map<string, Promise<unknown>>()
  request(name: string, run: () => Promise<unknown>): Promise<unknown> {
    const next = (this.line.get(name) ?? Promise.resolve()).catch(() => undefined).then(run)
    this.line.set(name, next)
    return next
  }
}

/** What the tabs of a browser share: the keeper with the copies of files, the locks, the channel. */
function browser(options: { storage?: StorageOptions; hasRoomForCopies?: boolean } = {}) {
  const store = storage({ partBytes: PART, checks: true, looks: 0, ...options.storage })
  const take = taking(store, '/work/data')
  const records = memoryKeeper({ userId: 'olivia', orgId: ORG, workspaceId: WS })
  const copies = new Map<string, Blob>()
  const keeper: UploadKeeper = {
    ...records,
    putFile: async (id, file) => {
      if (options.hasRoomForCopies === false || !(await records.get(id))) return false
      copies.set(id, file)
      return true
    },
    file: async (id) => copies.get(id) ?? null,
    forget: async (id) => { copies.delete(id); await records.forget(id) },
  }
  const locks = new Locks()
  const channels = new Set<ChannelLike>()
  const small: string[] = []
  const imports: unknown[] = []
  const told: string[] = []
  const lines: UploadLine[] = []
  let ids = 0
  const room = { freeBytes: 9.2 * 1024 * MiB as number | null, maxBytes: 1024 * MiB }
  const tab = (over: Partial<UploadLineDeps> = {}) => {
    const channel: ChannelLike = {
      onmessage: null,
      postMessage(message) { for (const other of channels) if (other !== channel) queueMicrotask(() => other.onmessage?.({ data: structuredClone(message) })) },
      close: () => { channels.delete(channel) },
    }
    channels.add(channel)
    const line = createUploadLine({
      platform: { call: async (id: string, input: unknown, opts: unknown) => (id === 'orgs.fileLimit.get' ? { mb: null, mostMb: 1024 } : store.platform.call(id as never, input as never, opts as never)) } as never,
      target: () => ({ orgId: ORG, workspaceId: WS }),
      runnerWorkspaceId: () => RUNNER_WS,
      invoke: async (name, _ws, request) => {
        if (name === RPC_CHANNELS.file.TRANSFER_ROOM) return { ...room }
        imports.push(request)
        const { transferId } = request as { transferId: string }
        return take(transferId, 'big.bin')
      },
      hash: async (file) => sha(new Uint8Array(await file.slice(0, file.size).arrayBuffer())),
      places: createPlaces(3),
      newKey: () => `key-${(ids += 1)}`,
      newId: () => `id-${(ids += 1)}`,
      onBackAgain: () => () => {},
      sleep: async (_ms, signal) => { await Bun.sleep(0); signal.throwIfAborted() },
      uploadSmall: async (_ws, { name, folder }) => { small.push(`${folder}/${name}`); return { path: `/work/${folder}/${name}` } },
      base64: (bytes) => Buffer.from(bytes).toString('base64'),
      smallBytes: () => SMALL,
      keeper,
      locks: locks as unknown as LockManager,
      channel,
      words: ({ reason }, { name }) => `${name}: ${reason}`,
      note: () => {},
      tell: (kind, { name }) => told.push(`${kind} ${name}`),
      setTimer: () => 0,
      ...over,
    })
    lines.push(line)
    return line
  }
  return { store, keeper, copies, tab, small, imports, told, room, lines }
}
const all: UploadLine[] = []
afterEach(() => { for (const line of all.splice(0)) line.stop() })
const open = (b: ReturnType<typeof browser>, over?: Partial<UploadLineDeps>) => {
  const line = b.tab(over)
  all.push(line)
  return line
}

const until = async (is: () => boolean, what: string) => {
  for (let i = 0; i < 2_000; i++) {
    if (is()) return
    await Bun.sleep(1)
  }
  throw new Error(`It never came to: ${what}`)
}
const only = (line: UploadLine): FileUpload => line.state().uploads[0]!
const isDone = (line: UploadLine) => until(() => only(line)?.step === 'done', 'done')

describe('adding files to a folder', () => {
  test('a small one in one message, a large one in parts; both end as done with their path', async () => {
    const b = browser()
    const line = open(b)
    const steps: string[] = []
    line.subscribe(() => { const step = line.state().uploads.find(({ name }) => name === 'big.bin')?.step; if (step && steps.at(-1) !== step) steps.push(step) })
    line.add('data', [fileOf('a.txt', SMALL), fileOf('big.bin', 5 * PART + 1)])
    await until(() => line.state().uploads.length === 2 && line.state().uploads.every(({ step }) => step === 'done'), 'both done')
    expect(b.small).toEqual(['data/a.txt'])
    expect(b.imports).toEqual([{ transferId: 'transfer-1', folder: 'data' }])
    expect(line.state().uploads.map(({ addedAs }) => addedAs)).toEqual(['/work/data/a.txt', '/work/data/big.bin'])
    expect(steps).toEqual(['waits', 'hashing', 'sending', 'checking', 'importing', 'done'])
    // Nothing of them stays in the browser
    expect([await b.keeper.list(), b.copies.size]).toEqual([[], 0])
  })

  test('an empty file and a file of exactly the largest message go in one message', async () => {
    const b = browser()
    const line = open(b)
    line.add('data', [fileOf('empty', 0), fileOf('edge', SMALL), fileOf('over', SMALL + 1)])
    await until(() => line.state().uploads.length === 3 && line.state().uploads.every(({ step }) => step === 'done'), 'all done')
    expect(b.small.sort()).toEqual(['data/edge', 'data/empty'])
    expect(b.store.uploads.size).toBe(1)
  })

  test('five large ones: three go at the same time, the others wait and say so', async () => {
    let now = 0
    let most = 0
    const b = browser({ storage: { fail: async ({ id }) => {
      if (id === 'fileTransfers.create') most = Math.max(most, ++now)
      if (id === 'objects.part') await Bun.sleep(1)
    } } })
    const line = open(b, { invoke: async (name, _ws, request) => {
      if (name === RPC_CHANNELS.file.TRANSFER_ROOM) return { ...b.room }
      now--
      return taking(b.store)((request as { transferId: string }).transferId)
    } })
    line.add('data', Array.from({ length: 5 }, (_, i) => fileOf(`${i}.bin`, 20 * PART + i)))
    await until(() => line.state().uploads.filter(({ step }) => step === 'sending').length === 3, 'three on their way')
    expect(line.state().uploads.filter(({ step }) => step === 'waits').map(({ name }) => name)).toEqual(['3.bin', '4.bin'])
    await until(() => line.state().uploads.length === 5 && line.state().uploads.every(({ step }) => step === 'done'), 'all done')
    expect(most).toBe(3)
  })

  test('the limit and the room on the disk are looked at before the first byte, also with what is on its way already', async () => {
    const b = browser()
    b.room.maxBytes = 5 * PART
    b.room.freeBytes = 8 * PART
    const line = open(b)
    line.add('data', [fileOf('exact.bin', 5 * PART), fileOf('one-more.bin', 5 * PART + 1), fileOf('no-room.bin', 4 * PART), fileOf('fits.bin', 3 * PART)])
    await until(() => line.state().uploads.length === 4 && line.state().uploads.every(({ step, problem }) => step === 'done' || problem), 'all looked at')
    const by = Object.fromEntries(line.state().uploads.map((upload) => [upload.name, upload.problem]))
    expect(by['one-more.bin']).toMatchObject({ reason: 'too_large', canRetry: false, limitBytes: 5 * PART, words: 'one-more.bin: too_large' })
    expect(by['no-room.bin']).toMatchObject({ reason: 'out_of_space', freeBytes: 3 * PART })
    expect([by['exact.bin'], by['fits.bin']]).toEqual([null, null])
    expect(b.store.uploads.size).toBe(2)
  })

  test('the smaller limit of the organisation counts, and is told as its own', async () => {
    const b = browser()
    const line = open(b, { platform: { call: async () => ({ mb: 100, mostMb: 1024 }) } as never })
    await line.refreshRoom()
    expect(line.state()).toMatchObject({ canAdd: true, room: { maxBytes: 100 * MiB, mostBytes: 1024 * MiB, isOrgLimit: true, freeBytes: b.room.freeBytes } })
  })

  test('a workspace of a version that puts no file into a folder offers nothing', async () => {
    const line = open(browser(), { invoke: async () => { throw Object.assign(new Error('x'), { code: 'CHANNEL_NOT_FOUND' }) } })
    await line.refreshRoom()
    expect(line.state()).toMatchObject({ canAdd: false, room: null })
  })
})

describe('Pause, Remove, Try again', () => {
  test('Pause holds it and Go on sends the rest, once', async () => {
    const b = browser({ storage: { fail: ({ id }, times) => { if (id === 'objects.part' && times === 5) line.pause(only(line).id) } } })
    const line: UploadLine = open(b)
    line.add('data', [fileOf('big.bin', 20 * PART)])
    await until(() => only(line)?.isPaused === true, 'paused')
    await Bun.sleep(20)
    const sent = b.store.sent().length
    await Bun.sleep(20)
    expect(b.store.sent()).toHaveLength(sent)
    expect(await b.keeper.list()).toMatchObject([{ isPaused: true }])
    line.goOn(only(line).id)
    await isDone(line)
    expect(new Set(b.store.sent()).size).toBe(20)
    expect(b.store.uploads.size).toBe(1)
  })

  test('Remove takes it off the list, here and on the platform, and leaves no copy', async () => {
    const b = browser({ storage: { fail: ({ id }, times) => { if (id === 'objects.part' && times === 5) line.remove(only(line).id) } } })
    const line: UploadLine = open(b)
    line.add('data', [fileOf('big.bin', 20 * PART)])
    await until(() => b.store.cancelled().length === 1, 'cancelled')
    await until(() => line.state().uploads.length === 0, 'gone from the list')
    expect(b.imports).toEqual([])
    expect([await b.keeper.list(), b.copies.size]).toEqual([[], 0])
  })

  test('a full disk: it says so, and Try again sends not one part a second time', async () => {
    let isFull = true
    const b = browser()
    const take = taking(b.store, '/work/data')
    const line = open(b, { invoke: async (name, _ws, request) => {
      if (name === RPC_CHANNELS.file.TRANSFER_ROOM) return { ...b.room }
      if (isFull) throw Object.assign(new Error('full'), { code: 'DISK_FULL' })
      return take((request as { transferId: string }).transferId)
    } })
    line.add('data', [fileOf('big.bin', 4 * PART)])
    await until(() => !!only(line)?.problem, 'a problem')
    expect(only(line).problem).toMatchObject({ reason: 'out_of_space', canRetry: true })
    isFull = false
    line.retry(only(line).id)
    await isDone(line)
    expect(b.store.sent().sort()).toEqual([1, 2, 3, 4])
  })

  test('somebody who may not add files any more: it says so, offers no Try again, and keeps nothing', async () => {
    const b = browser({ storage: { fail: ({ id }, times) => { if (id === 'objects.part' && times === 6) throw platformError(403, 'forbidden') } } })
    const line = open(b)
    line.add('data', [fileOf('big.bin', 20 * PART)])
    await until(() => !!only(line)?.problem, 'a problem')
    expect(only(line).problem).toMatchObject({ reason: 'forbidden', canRetry: false })
    await until(() => b.store.cancelled().length === 1, 'cancelled')
    expect([await b.keeper.list(), b.copies.size]).toEqual([[], 0])
    line.remove(only(line).id)
    await until(() => line.state().uploads.length === 0, 'gone from the list')
  })

  test('the line breaks: the card says so, and afterwards how long and which parts went again', async () => {
    let time = 0
    const seen: FileUpload[] = []
    /** The parts that were on their way when it broke: three at most, and fewer when one had just arrived. */
    const cut = new Set<number>()
    const b = browser({ storage: { fail: ({ id, input }, times) => {
      if (id === 'objects.part' && times >= 7 && times < 14) { time += 5_000; cut.add(input.params.part); throw platformError(0, 'network') }
    } } })
    const line = open(b, { now: () => time })
    line.subscribe(() => { const upload = only(line); if (upload) seen.push(upload) })
    line.add('data', [fileOf('big.bin', 10 * PART)])
    await isDone(line)
    expect(seen.some(({ isLineGone }) => isLineGone)).toBe(true)
    expect(cut.size).toBeWithin(1, 4)
    expect(seen.findLast(({ note }) => note)?.note?.again).toEqual([...cut].sort((a, b) => a - b))
    expect(seen.findLast(({ note }) => note)!.note!.seconds).toBeGreaterThanOrEqual(5)
  })
})

describe('a page that is closed', () => {
  test('the next page goes on where it was, with the copy of the file', async () => {
    const b = browser({ storage: { fail: async ({ id }, times) => { if (id === 'objects.part' && times === 6) first.stop() } } })
    const first: UploadLine = open(b)
    first.add('data', [fileOf('big.bin', 10 * PART)])
    await until(() => b.store.sent().length >= 6, 'half way')
    await Bun.sleep(5)
    const there = [...b.store.uploads.values()][0]!.parts.size
    expect(there).toBeGreaterThan(2)
    expect(there).toBeLessThan(10)
    // Closing gives nothing up
    expect(b.store.cancelled()).toEqual([])
    const before = b.store.sent().length
    const second = open(b)
    await second.begin()
    await isDone(second)
    expect(b.store.sent().slice(before)).toHaveLength(10 - there)
    expect(b.store.uploads.size).toBe(1)
    expect(only(second)).toMatchObject({ name: 'big.bin', folder: 'data', addedAs: '/work/data/big.bin' })
  })

  test('one that was paused stays paused', async () => {
    const b = browser({ storage: { fail: ({ id }, times) => { if (id === 'objects.part' && times === 3) first.pause(only(first).id) } } })
    const first: UploadLine = open(b)
    first.add('data', [fileOf('big.bin', 10 * PART)])
    await until(() => only(first)?.isPaused === true, 'paused')
    await Bun.sleep(5)
    first.stop()
    const second = open(b)
    await second.begin()
    await Bun.sleep(20)
    expect(only(second)).toMatchObject({ isPaused: true })
    const sent = b.store.sent().length
    second.goOn(only(second).id)
    await isDone(second)
    expect(b.store.sent().length).toBeGreaterThan(sent)
  })

  test('without room for a copy the person chooses the file again; another file is refused', async () => {
    const b = browser({ hasRoomForCopies: false, storage: { fail: ({ id }, times) => { if (id === 'objects.part' && times === 6) first.stop() } } })
    const first: UploadLine = open(b)
    const file = fileOf('big.bin', 10 * PART)
    first.add('data', [file])
    await until(() => b.store.sent().length >= 6, 'half way')
    const second = open(b)
    await second.begin()
    await until(() => only(second)?.needsFile === true, 'asks for the file')
    second.choose(only(second).id, fileOf('other.bin', 3))
    expect(only(second).problem).toMatchObject({ reason: 'other_file' })
    expect(only(second).needsFile).toBe(true)
    second.choose(only(second).id, fileOf('big.bin', 10 * PART))
    await isDone(second)
    expect(only(second).problem).toBeNull()
    expect(b.store.uploads.size).toBe(1)

    // The same name and size with other content is another file: it begins anew
    const third = browser({ hasRoomForCopies: false, storage: { fail: ({ id }, times) => { if (id === 'objects.part' && times === 6) fourth.stop() } } })
    const fourth: UploadLine = open(third)
    fourth.add('data', [file])
    await until(() => third.store.sent().length >= 6, 'half way')
    const fifth = open(third)
    await fifth.begin()
    await until(() => only(fifth)?.needsFile === true, 'asks for the file')
    fifth.choose(only(fifth).id, new File([new Uint8Array(10 * PART)], 'big.bin'))
    await isDone(fifth)
    expect(third.store.uploads.size).toBe(2)
  })

  test('an upload that the platform does not know any more begins anew', async () => {
    const b = browser({ storage: { fail: ({ id }, times) => { if (id === 'objects.part' && times === 6) first.stop() } } })
    const first: UploadLine = open(b)
    first.add('data', [fileOf('big.bin', 10 * PART)])
    await until(() => b.store.sent().length >= 6, 'half way')
    b.store.uploads.clear()
    const second = open(b)
    await second.begin()
    await isDone(second)
    expect([...b.store.uploads.values()][0]!.parts.size).toBe(10)
  })
})

describe('more tabs of one browser', () => {
  test('one sends, the other shows it and may pause it; when the first closes the other goes on; nothing is sent twice', async () => {
    let hold: PromiseWithResolvers<void> | null = Promise.withResolvers<void>()
    const b = browser({ storage: { fail: async ({ id }, times) => { if (id === 'objects.part' && times > 6 && hold) await hold.promise } } })
    const first = open(b)
    const second = open(b)
    await second.begin()
    first.add('data', [fileOf('big.bin', 20 * PART)])
    await until(() => only(second)?.step === 'sending', 'the other tab shows it')
    expect(only(second)).toMatchObject({ isInOtherTab: true, name: 'big.bin' })
    second.pause(only(second).id)
    await until(() => only(first).isPaused && only(second).isPaused, 'paused in both')
    second.goOn(only(second).id)
    await until(() => !only(first).isPaused && !only(second).isPaused, 'going on in both')
    first.stop()
    hold.resolve()
    hold = null
    await isDone(second)
    expect(only(second).isInOtherTab).toBe(false)
    expect(b.store.uploads.size).toBe(1)
    expect([...b.store.uploads.values()][0]!.parts.size).toBe(20)
    expect(b.imports).toHaveLength(1)
  })

  test('a tab that opens later sees it; Remove there ends it here', async () => {
    let hold: PromiseWithResolvers<void> | null = Promise.withResolvers<void>()
    const b = browser({ storage: { fail: async ({ id, opts }, times) => {
      if (id === 'objects.part' && times > 4 && hold) await Promise.race([hold.promise, new Promise((_, reject) => (opts.signal as AbortSignal).addEventListener('abort', () => reject((opts.signal as AbortSignal).reason)))])
    } } })
    const first = open(b)
    first.add('data', [fileOf('big.bin', 20 * PART)])
    await until(() => b.store.sent().length > 4, 'on its way')
    const later = open(b)
    await later.begin()
    await until(() => only(later)?.step === 'sending', 'the later tab shows how far it is')
    later.remove(only(later).id)
    await until(() => first.state().uploads.length === 0 && later.state().uploads.length === 0, 'gone in both')
    expect(b.store.cancelled()).toEqual(['transfer-1'])
    hold.resolve()
    hold = null
    await Bun.sleep(10)
    expect([await b.keeper.list(), later.state().uploads]).toEqual([[], []])
    expect(b.imports).toEqual([])
  })
})
