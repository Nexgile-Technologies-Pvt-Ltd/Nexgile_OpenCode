/** A file in parts (EAS-4, SHW-8), with bytes of its own: which parts go, how many at once, and which go again. */
import { describe, expect, test } from 'bun:test'
import { FileGone } from '../file-gone'
import { sendInParts, type PartsSent } from '../parts'
import { ORG, platformError, sha, storage, WS, type StorageOptions } from './storage'

const PART = 1000
const bytesOf = (size: number) => new Uint8Array(size).map((_, i) => (i * 7 + (i >> 8)) & 0xff)

async function begun(size: number, options: StorageOptions = {}) {
  const bytes = bytesOf(size)
  const store = storage({ partBytes: PART, checks: true, looks: 0, ...options })
  const made = (await store.platform.call('fileTransfers.create', { params: { orgId: ORG, workspaceId: WS }, body: { fileName: 'a', contentType: 'a/b', sizeBytes: size, sha256: sha(bytes) } }, { idempotencyKey: 'k' })) as { objectId: string }
  const told: PartsSent[] = []
  const again: number[] = []
  const patient = async <T>(question: (signal?: AbortSignal) => Promise<T>): Promise<T> => {
    for (;;) {
      try {
        return await question()
      } catch (error) {
        if ((error as { code?: string }).code !== 'network') throw error
        await Bun.sleep(0)
      }
    }
  }
  return {
    store, told, again,
    send: (file: Blob = new Blob([bytes]), over: Partial<Parameters<typeof sendInParts>[3]> = {}) => sendInParts(store.platform, { orgId: ORG, objectId: made.objectId }, Object.assign(file, { name: 'a' }) as never, {
      signal: new AbortController().signal, ask: patient, onProgress: (_sent, _total, state) => told.push(state), onAgain: (part) => again.push(part), ...over,
    }),
    async arrived() {
      await store.platform.call('objects.complete', { params: { orgId: ORG, objectId: made.objectId } })
      return ((await store.platform.call('objects.get', { params: { orgId: ORG, objectId: made.objectId } })) as { state: string }).state
    },
  }
}

describe('sendInParts', () => {
  test('every size around the edge of a part arrives as it is', async () => {
    for (const size of [1, PART - 1, PART, PART + 1, 3 * PART, 3 * PART + 7]) {
      for (const atOnce of [1, 3]) {
        const { send, arrived, told } = await begun(size)
        await send(undefined, { atOnce })
        expect([size, await arrived()]).toEqual([size, 'ready'])
        expect(told.at(-1)).toEqual({ sent: size, total: size, here: Math.ceil(size / PART), parts: Math.ceil(size / PART) })
      }
    }
  })

  test('only the parts that are missing go; what is there counts from the start', async () => {
    const { store, send, told, arrived } = await begun(5 * PART)
    const file = new Blob([bytesOf(5 * PART)])
    const stop = new AbortController()
    let parts = 0
    await send(file, { signal: stop.signal, onProgress: (_sent, _total, { here }) => { parts = here; if (here === 2) stop.abort() } }).catch(() => undefined)
    expect(parts).toBeGreaterThanOrEqual(2)
    const before = store.sent().length
    await send()
    expect(told[0]).toMatchObject({ sent: parts * PART, here: parts })
    expect(store.sent().slice(before)).toEqual([1, 2, 3, 4, 5].slice(parts))
    expect(await arrived()).toBe('ready')
  })

  test('so many at the same time and never more', async () => {
    let now = 0
    let most = 0
    const { send, store } = await begun(10 * PART, { fail: async ({ id }) => {
      if (id !== 'objects.part') return
      most = Math.max(most, ++now)
      await Bun.sleep(1)
      now--
    } })
    await send(undefined, { atOnce: 3 })
    expect(most).toBe(3)
    expect(store.sent()).toHaveLength(10)
  })

  test('the line breaks three times: only the parts that were on their way go again, and they are named', async () => {
    const { send, store, again, arrived } = await begun(10 * PART, { fail: ({ id }, times) => { if (id === 'objects.part' && [3, 7, 9].includes(times)) throw platformError(0, 'network') } })
    await send(undefined, { atOnce: 3 })
    expect(store.sent()).toHaveLength(13)
    expect(again).toHaveLength(3)
    expect(await arrived()).toBe('ready')
  })

  test('a part that arrived damaged, and one that the storage forgot, are begun again; not for ever', async () => {
    const { send, arrived } = await begun(3 * PART, { fail: ({ id }, times) => { if (id === 'objects.part' && times === 2) throw platformError(400, 'checksum_mismatch') } })
    await send()
    expect(await arrived()).toBe('ready')
    const always = await begun(3 * PART, { fail: ({ id }) => { if (id === 'objects.part') throw platformError(409, 'conflict') } })
    expect(await always.send().then(() => null, (error: { code: string }) => error.code)).toBe('conflict')
    expect(always.store.of('objects.parts')).toHaveLength(3)
  })

  test('one that is refused ends the others: nothing more is sent', async () => {
    const { send, store } = await begun(30 * PART, { fail: async ({ id }, times) => { if (id === 'objects.part' && times === 4) throw platformError(403, 'forbidden'); await Bun.sleep(1) } })
    expect(await send(undefined, { atOnce: 3 }).then(() => null, (error: { code: string }) => error.code)).toBe('forbidden')
    const sent = store.sent().length
    await Bun.sleep(10)
    expect(store.sent()).toHaveLength(sent)
    expect(sent).toBeLessThan(8)
  })

  test('a file that went away from the disk is said to be gone', async () => {
    const { send } = await begun(3 * PART)
    const gone = { size: 3 * PART, slice: () => ({ arrayBuffer: async () => { throw new DOMException('x', 'NotReadableError') } }) } as unknown as Blob
    expect(await send(gone).then(() => null, (error: unknown) => error)).toBeInstanceOf(FileGone)
  })

  test('one that goes away while a part is sent is gone too, and not a line that comes back', async () => {
    const whole = new Blob([bytesOf(3 * PART)])
    let isGone = false
    const read = (blob: Blob): Blob => Object.assign(blob, {
      arrayBuffer: () => (isGone ? Promise.reject(new DOMException('x', 'NotReadableError')) : new Response(blob).arrayBuffer()),
      slice: (from?: number, to?: number) => read(Blob.prototype.slice.call(blob, from, to)),
    })
    const { send, store, again } = await begun(3 * PART, { fail: ({ id }) => { if (id === 'objects.part' && isGone) throw platformError(0, 'network') } })
    const sending = send(read(whole), { onProgress: (_sent, _total, { here }) => { isGone ||= here === 1 } })
    expect(await sending.then(() => null, (error: unknown) => error)).toBeInstanceOf(FileGone)
    expect(store.sent().length).toBeLessThanOrEqual(2)
    expect(again).toEqual([])
  })
})
