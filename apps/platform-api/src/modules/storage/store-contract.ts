/**
 * The contract every `ObjectStore` driver passes (PLT-17 step 3): put, get, head, delete with every version, prefix
 * delete, list, and signed PUT and GET with their limits. `__tests__/store-contract.test.ts` runs it for `memory` and
 * `fs`; `test/object-storage.integration.ts` for `s3` against the local stack's S3-compatible server (OPS-01).
 *
 * A driver whose signed URLs point at this service (`memory`, `fs`: the development route) passes `perform`, which
 * answers a signed request in-process; for `s3` the requests go to the storage service with `fetch`.
 */
import { describe, expect, test } from 'bun:test'
import { createHash, randomUUID } from 'node:crypto'
import type { ObjectStore } from './object-store.ts'

export interface ContractTarget {
  store: ObjectStore
  /** Answers a request to a signed URL (default: `fetch`). */
  perform?: (url: string, init?: RequestInit) => Promise<Response>
  /** True when the `objects` bucket keeps versions (every driver but a plain filesystem one). */
  versioned: boolean
}

/** The media type of a Content-Type, lower case, without parameters. */
export const mediaType = (value: string | null | undefined) => (value ?? '').split(';')[0]!.trim().toLowerCase()
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const text = (s: string) => new TextEncoder().encode(s)
const orgPrefix = () => `orgs/${randomUUID()}/`
const keyIn = (prefix: string, cls = 'contract') => `${prefix}${cls}/${randomUUID()}`

async function bytesOf(stream: ReadableStream<Uint8Array> | null): Promise<Uint8Array | null> {
  if (!stream) return null
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function chunked(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close()
      controller.enqueue(bytes.subarray(offset, offset + size))
      offset += size
    },
  })
}

export function storeContract(name: string, target: () => Promise<ContractTarget> | ContractTarget): void {
  describe(`ObjectStore contract: ${name}`, () => {
    let t: ContractTarget
    const perform = (url: string, init?: RequestInit) => (t.perform ?? ((u, i) => fetch(u, i)))(url, init)
    const get = async () => (t ??= await target())

    test('put then head and get: size, type and bytes come back; put reports the SHA-256 it streamed', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const body = text('hello from the store contract')
      const put = await store.put('objects', key, body, { contentType: 'text/plain' })
      expect(put).toMatchObject({ sizeBytes: body.length, sha256: sha(body) })
      const head = await store.head('objects', key)
      expect(head?.sizeBytes).toBe(body.length)
      // A server may add parameters (Bun's writer stores text types with charset=utf-8): compare the media type.
      expect(mediaType(head?.contentType)).toBe('text/plain')
      expect(await bytesOf(await store.get('objects', key))).toEqual(body)
      await store.deleteObject('objects', key)
    })

    test('a streamed 3 MiB body in uneven chunks is stored whole, with its hash', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const body = new Uint8Array(3 * 1024 * 1024 + 7).map((_, i) => (i * 31) % 256)
      const put = await store.put('exports', key, chunked(body, 99_991), { contentType: 'application/octet-stream' })
      expect(put).toMatchObject({ sizeBytes: body.length, sha256: sha(body) })
      const back = await bytesOf(await store.get('exports', key))
      expect(back && sha(back)).toBe(sha(body))
      await store.deleteObject('exports', key)
    })

    test('a missing key: head and get give null; deleting it removes nothing', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      expect(await store.head('objects', key)).toBeNull()
      expect(await store.get('objects', key)).toBeNull()
      expect(await store.deleteObject('objects', key)).toEqual({ deletedVersions: 0 })
    })

    test('deleteObject removes every version, so nothing of the key is left; running it again removes nothing', async () => {
      const { store, versioned } = await get()
      const key = keyIn(orgPrefix())
      await store.put('objects', key, text('first'), { contentType: 'text/plain' })
      await store.put('objects', key, text('second'), { contentType: 'text/plain' })
      expect(await bytesOf(await store.get('objects', key))).toEqual(text('second'))
      const r = await store.deleteObject('objects', key)
      expect(r.deletedVersions).toBe(versioned ? 2 : 1)
      expect(await store.head('objects', key)).toBeNull()
      expect(await store.deleteObject('objects', key)).toEqual({ deletedVersions: 0 })
    })

    test('deletePrefix removes every key and version under the prefix and nothing outside it; a second run removes nothing', async () => {
      const { store, versioned } = await get()
      const prefix = orgPrefix()
      const other = orgPrefix()
      const keys = [keyIn(prefix, 'a'), keyIn(prefix, 'a'), keyIn(prefix, 'b')]
      for (const key of keys) await store.put('objects', key, text(key), { contentType: 'text/plain' })
      await store.put('objects', keys[0]!, text('again'), { contentType: 'text/plain' })
      const outside = keyIn(other)
      await store.put('objects', outside, text('keep me'), { contentType: 'text/plain' })
      expect((await store.list('objects', prefix)).sort()).toEqual([...keys].sort())
      const r = await store.deletePrefix('objects', prefix)
      expect(r).toEqual({ deletedObjects: 3, deletedVersions: versioned ? 4 : 3 })
      expect(await store.list('objects', prefix)).toEqual([])
      expect(await store.head('objects', outside)).not.toBeNull()
      expect(await store.deletePrefix('objects', prefix)).toEqual({ deletedObjects: 0, deletedVersions: 0 })
      await store.deleteObject('objects', outside)
    })

    test('deleteKeys removes every version of the keys it names (a folder of many and of few), and nothing else', async () => {
      const { store, versioned } = await get()
      const prefix = orgPrefix()
      // Ten keys of one folder (listed together), two of another (one by one), and neighbours that must stay.
      const many = Array.from({ length: 10 }, () => keyIn(prefix, 'many')).sort()
      const few = [keyIn(prefix, 'few'), keyIn(prefix, 'few')]
      const stay = [keyIn(prefix, 'many'), keyIn(prefix, 'few'), keyIn(orgPrefix(), 'many')]
      for (const key of [...many, ...few, ...stay]) await store.put('objects', key, text(key), { contentType: 'text/plain' })
      for (const key of [many[0]!, many[9]!, few[0]!]) await store.put('objects', key, text('v2'), { contentType: 'text/plain' })
      const r = await store.deleteKeys('objects', [...many, ...few, many[3]!])
      expect(r).toEqual({ deletedVersions: versioned ? 15 : 12 })
      for (const key of [...many, ...few]) expect(await store.head('objects', key)).toBeNull()
      for (const key of stay) expect(await store.head('objects', key)).not.toBeNull()
      expect(await store.deleteKeys('objects', many)).toEqual({ deletedVersions: 0 })
      expect(await store.deleteKeys('objects', [])).toEqual({ deletedVersions: 0 })
      await expect(store.deleteKeys('objects', ['../x'])).rejects.toThrow(TypeError)
      for (const key of stay) await store.deleteObject('objects', key)
    })

    test('keys and prefixes outside the layout are refused before anything is sent', async () => {
      const { store } = await get()
      for (const key of ['../orgs/x', 'orgs/../x', 'orgs/Ab C', '']) await expect(store.head('objects', key)).rejects.toThrow(TypeError)
      for (const prefix of ['orgs/', 'orgs', '', '../']) await expect(store.deletePrefix('objects', prefix)).rejects.toThrow(TypeError)
    })

    test('a signed PUT stores the declared bytes; more bytes or another content type are refused', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const body = text('signed upload body')
      const signed = await store.presignPut('objects', key, { expiresInSeconds: 60, contentType: 'text/plain', sizeBytes: body.length })
      expect(signed.headers).toEqual({ 'Content-Type': 'text/plain' })
      const longer = await perform(signed.url, { method: 'PUT', headers: signed.headers, body: text('signed upload body!') })
      expect(longer.status).toBeGreaterThanOrEqual(400)
      await longer.arrayBuffer()
      const otherType = await perform(signed.url, { method: 'PUT', headers: { 'Content-Type': 'text/html' }, body })
      expect(otherType.status).toBeGreaterThanOrEqual(400)
      await otherType.arrayBuffer()
      expect(await store.head('objects', key)).toBeNull()
      const ok = await perform(signed.url, { method: 'PUT', headers: signed.headers, body })
      expect(ok.status).toBe(200)
      await ok.arrayBuffer()
      expect(await store.head('objects', key)).toMatchObject({ sizeBytes: body.length })
      await store.deleteObject('objects', key)
    })

    test('a signed GET answers the bytes as an attachment with the name and type; after it expires it is refused', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const body = text('download me')
      await store.put('objects', key, body, { contentType: 'application/octet-stream' })
      const { url } = await store.presignGet('objects', key, { expiresInSeconds: 60, downloadName: 'résumé "final".txt', contentType: 'text/plain' })
      const res = await perform(url)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-disposition')).toBe(`attachment; filename="r_sum_ _final_.txt"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22.txt`)
      expect(res.headers.get('content-type')).toStartWith('text/plain')
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(body)
      const short = await store.presignGet('objects', key, { expiresInSeconds: 1, downloadName: 'x.txt', contentType: 'text/plain' })
      await Bun.sleep(2100)
      const late = await perform(short.url)
      expect(late.status).toBeGreaterThanOrEqual(400)
      await late.arrayBuffer()
      await store.deleteObject('objects', key)
    })
  })
}
