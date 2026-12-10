/**
 * The contract every `ObjectStore` driver passes (PLT-17 step 3): put, get (whole or a range), head, delete with every
 * version, prefix delete, list, signed PUT and GET with their limits, and multipart writes (WEB-14). `__tests__/store-contract.test.ts` runs it for `memory` and
 * `fs`; `test/object-storage.integration.ts` for `s3` against the local stack's S3-compatible server (OPS-01);
 * `test/gcs-store.test.ts` and `test/gcs-store.integration.ts` for `gcs` against stand-ins and fake-gcs-server, and
 * `test/azure-blob-store.test.ts` and `test/azure-blob-store.integration.ts` for `azure-blob` against a stand-in and
 * Azurite (PLT-19).
 *
 * A driver whose signed URLs point at this service (`memory`, `fs`: the development route) passes `perform`, which
 * answers a signed request in-process; for `s3` the requests go to the storage service with `fetch`.
 */
import { describe, expect, test } from 'bun:test'
import { createHash, randomUUID } from 'node:crypto'
import { MULTIPART_MAX_PART_BYTES, MULTIPART_MIN_PART_BYTES, MultipartIncompleteError, type ObjectStore, PartLengthError } from './object-store.ts'

export interface ContractTarget {
  store: ObjectStore
  /** Answers a request to a signed URL (default: `fetch`). */
  perform?: (url: string, init?: RequestInit) => Promise<Response>
  /** True when the `objects` bucket keeps versions (every driver but a plain filesystem one). */
  versioned: boolean
  /**
   * False for an emulator that does not check signed URLs (fake-gcs-server takes any signature, expiry, content type
   * and length, and ignores `response-content-*`): the signed URL tests then check only that a URL works. The real
   * services run them whole (OPS-17's conformance runs). Default true.
   */
  verifiesSignatures?: boolean
  /**
   * False for a service whose signed PUT cannot bind the body's length and type (`azure-blob`: a SAS signs no request
   * header): the signed PUT test then checks only that the declared upload is stored; ObjectsService's `storage.verify`
   * rejects the others for every driver (`test/azure-blob-store.integration.ts`). Default true.
   */
  bindsUploadLimits?: boolean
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

    test('a range reads its bytes; one past the end reads what is left, one from the end reads nothing', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const body = new Uint8Array(300_001).map((_, i) => (i * 7) % 251)
      await store.put('exports', key, body, { contentType: 'application/octet-stream' })
      const range = async (offset: number, length: number) => bytesOf(await store.get('exports', key, { range: { offset, length } }))
      expect(await range(0, 10)).toEqual(body.subarray(0, 10))
      expect(await range(123_456, 100_000)).toEqual(body.subarray(123_456, 223_456))
      expect(await range(300_000, 5)).toEqual(body.subarray(300_000))
      expect(await range(250_000, 1_000_000)).toEqual(body.subarray(250_000))
      expect(await range(300_001, 1)).toEqual(new Uint8Array(0))
      expect(await store.get('exports', keyIn(orgPrefix()), { range: { offset: 0, length: 1 } })).toBeNull()
      for (const bad of [{ offset: -1, length: 1 }, { offset: 0, length: 0 }, { offset: 0.5, length: 1 }]) await expect(store.get('exports', key, { range: bad })).rejects.toThrow(TypeError)
      await store.deleteObject('exports', key)
    })

    test('a multipart write: parts in any order, a part written again replaces it, nothing shows until it is joined', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const one = new Uint8Array(MULTIPART_MIN_PART_BYTES).map((_, i) => (i * 13) % 256)
      const two = new Uint8Array(MULTIPART_MIN_PART_BYTES).map((_, i) => (i * 17) % 256)
      const last = text('the end')
      const { uploadId } = await store.createMultipart('exports', key, { contentType: 'application/octet-stream' })
      await store.uploadPart('exports', key, uploadId, 3, last, last.length)
      await store.uploadPart('exports', key, uploadId, 1, two, two.length)
      // Written again, streamed in uneven pieces: the second copy is the one kept.
      await store.uploadPart('exports', key, uploadId, 1, chunked(one, 77_777), one.length)
      await store.uploadPart('exports', key, uploadId, 2, chunked(two, 1 << 20), two.length)
      expect(await store.head('exports', key)).toBeNull()
      const done = await store.completeMultipart('exports', key, uploadId, 3)
      expect(done.sizeBytes).toBe(one.length + two.length + last.length)
      const head = await store.head('exports', key)
      expect([head?.sizeBytes, mediaType(head?.contentType)]).toEqual([done.sizeBytes, 'application/octet-stream'])
      const whole = new Uint8Array(done.sizeBytes)
      whole.set(one)
      whole.set(two, one.length)
      whole.set(last, one.length + two.length)
      const back = await bytesOf(await store.get('exports', key))
      expect(back && sha(back)).toBe(sha(whole))
      // Joined, the upload is gone.
      await expect(store.completeMultipart('exports', key, uploadId, 3)).rejects.toThrow(MultipartIncompleteError)
      await store.deleteObject('exports', key)
    })

    test('a multipart write refuses a missing or small part, a part of another length, and an upload that was dropped', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const { uploadId } = await store.createMultipart('exports', key, { contentType: 'application/octet-stream' })
      const reason = async (p: Promise<unknown>) => p.then(() => 'none', (err) => (err instanceof MultipartIncompleteError ? err.reason : err instanceof PartLengthError ? 'part_length' : String(err)))
      await store.uploadPart('exports', key, uploadId, 2, text('tail'), 4)
      expect(await reason(store.completeMultipart('exports', key, uploadId, 2))).toBe('part_missing')
      await store.uploadPart('exports', key, uploadId, 1, text('too small to be a first part'), 28)
      expect(await reason(store.completeMultipart('exports', key, uploadId, 2))).toBe('part_too_small')
      // A body of another length than declared: an array at once, a stream at its end (longer or shorter).
      expect(await reason(store.uploadPart('exports', key, uploadId, 3, text('abc'), 4))).toBe('part_length')
      expect(await reason(store.uploadPart('exports', key, uploadId, 3, chunked(text('abcdef'), 2), 4))).toBe('part_length')
      expect(await reason(store.uploadPart('exports', key, uploadId, 3, chunked(text('ab'), 1), 4))).toBe('part_length')
      // An upload id is a driver token and a part number is 1 to 10,000.
      await expect(store.uploadPart('exports', key, '../x', 1, text('a'), 1)).rejects.toThrow(TypeError)
      await expect(store.uploadPart('exports', key, uploadId, 0, text('a'), 1)).rejects.toThrow(TypeError)
      await expect(store.uploadPart('exports', key, uploadId, 10_001, text('a'), 1)).rejects.toThrow(TypeError)
      await expect(store.uploadPart('exports', key, uploadId, 3, text('a'), MULTIPART_MAX_PART_BYTES + 1)).rejects.toThrow(TypeError)
      await expect(store.uploadPart('exports', key, uploadId, 3, text('a'), -1)).rejects.toThrow(TypeError)
      await store.abortMultipart('exports', key, uploadId)
      await store.abortMultipart('exports', key, uploadId)
      expect(await reason(store.uploadPart('exports', key, uploadId, 1, text('a'), 1))).toBe('upload_gone')
      expect(await reason(store.completeMultipart('exports', key, uploadId, 1))).toBe('upload_gone')
      expect(await store.head('exports', key)).toBeNull()
    })

    test('an empty multipart write (one empty part) stores an empty object', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const { uploadId } = await store.createMultipart('exports', key, { contentType: 'text/plain' })
      await store.uploadPart('exports', key, uploadId, 1, new Uint8Array(0), 0)
      expect((await store.completeMultipart('exports', key, uploadId, 1)).sizeBytes).toBe(0)
      expect(await store.head('exports', key)).toMatchObject({ sizeBytes: 0 })
      expect(await bytesOf(await store.get('exports', key))).toEqual(new Uint8Array(0))
      await store.deleteObject('exports', key)
    })

    test('a signed PUT stores the declared bytes; more bytes or another content type are refused', async () => {
      const { store } = await get()
      const key = keyIn(orgPrefix())
      const body = text('signed upload body')
      const signed = await store.presignPut('objects', key, { expiresInSeconds: 60, contentType: 'text/plain', sizeBytes: body.length })
      // The browser sends exactly these headers: the type, and whatever else the service needs (`gcs`: the length,
      // x-goog-content-length-range; `azure-blob`: x-ms-blob-type), never a credential.
      expect(signed.headers).toMatchObject({ 'Content-Type': 'text/plain' })
      for (const name of Object.keys(signed.headers)) expect(name).toMatch(/^(Content-Type|x-goog-content-length-range|x-ms-blob-type)$/)
      if (t.verifiesSignatures !== false && t.bindsUploadLimits !== false) {
        const longer = await perform(signed.url, { method: 'PUT', headers: signed.headers, body: text('signed upload body!') })
        expect(longer.status).toBeGreaterThanOrEqual(400)
        await longer.arrayBuffer()
        const otherType = await perform(signed.url, { method: 'PUT', headers: { ...signed.headers, 'Content-Type': 'text/html' }, body })
        expect(otherType.status).toBeGreaterThanOrEqual(400)
        await otherType.arrayBuffer()
      }
      expect(await store.head('objects', key)).toBeNull()
      const ok = await perform(signed.url, { method: 'PUT', headers: signed.headers, body })
      // 200 (S3, GCS, the development route) or 201 (Azure's Put Blob)
      expect([200, 201]).toContain(ok.status)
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
      if (t.verifiesSignatures !== false) {
        expect(res.headers.get('content-disposition')).toBe(`attachment; filename="r_sum_ _final_.txt"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22.txt`)
        expect(res.headers.get('content-type')).toStartWith('text/plain')
      }
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(body)
      if (t.verifiesSignatures === false) {
        await store.deleteObject('objects', key)
        return
      }
      const short = await store.presignGet('objects', key, { expiresInSeconds: 1, downloadName: 'x.txt', contentType: 'text/plain' })
      await Bun.sleep(2100)
      const late = await perform(short.url)
      expect(late.status).toBeGreaterThanOrEqual(400)
      await late.arrayBuffer()
      await store.deleteObject('objects', key)
    })
  })
}
