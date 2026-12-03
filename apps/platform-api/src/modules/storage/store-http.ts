/**
 * What the drivers that speak HTTP to their storage service share (`s3`, `gcs`, `azure-blob`): a GET body guarded
 * against a service that stops sending, a whole object read as ranges pinned to one version, a part gathered to its
 * declared length, and failure reasons that never carry a URL or a credential.
 */
import { ObjectStoreUnavailableError, PartLengthError, type BucketName } from './object-store.ts'

/**
 * A whole object is read as ranges of this size, the next one asked for while the reader takes the current one. Bun
 * 1.3.10 reads a response body off the socket as fast as it comes whatever its reader takes (`fetch` and `node:http`
 * alike: one GET of a 300 MB object, held after its first chunk, grew the process by 320 MB in a second), so a range
 * is the most a read holds: about two of them at a time.
 */
export const GET_RANGE_BYTES = 2 * 1024 * 1024

/** `Content-Range: bytes <first>-<last>/<size>` of a 206 answer. */
export function contentRangeOf(res: Response): { first: number; last: number; size: number } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range') ?? '')
  return m ? { first: Number(m[1]), last: Number(m[2]), size: Number(m[3]) } : null
}

/** A fetch failure's code (Bun: `ConnectionRefused`, `ECONNRESET` …), never its message or URL. */
export function fetchReasonOf(err: unknown): string {
  const e = err as { name?: string; code?: unknown }
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout'
  const code = typeof e?.code === 'string' ? e.code : (e?.name ?? 'error')
  return /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'error'
}

export function emptyStream(): ReadableStream<Uint8Array> {
  return new Response(new Uint8Array(0)).body as ReadableStream<Uint8Array>
}

/** The next chunk of `reader`, or `stream_idle` (`op` on `bucket`) when none comes for `idleMs`. */
export async function readWithin<R>(reader: { read(): Promise<R> }, op: string, bucket: BucketName, idleMs: number): Promise<R> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ObjectStoreUnavailableError(op, bucket, 'stream_idle')), idleMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A GET body handed on only as its reader asks (`highWaterMark: 0`; Bun still reads the socket ahead, hence ranges),
 * that fails with `stream_idle` when the storage service sends nothing for `idleMs`, and lets go of the connection
 * when the reader cancels.
 */
export function guardedBody(body: ReadableStream<Uint8Array>, bucket: BucketName, idleMs: number): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const chunk = await readWithin(reader, 'get', bucket, idleMs)
          if (chunk.done) controller.close()
          else controller.enqueue(chunk.value)
        } catch (err) {
          await reader.cancel().catch(() => undefined)
          controller.error(err instanceof ObjectStoreUnavailableError ? err : new ObjectStoreUnavailableError('get', bucket, fetchReasonOf(err)))
        }
      },
      cancel(reason) {
        return reader.cancel(reason).catch(() => undefined)
      },
    },
    { highWaterMark: 0 },
  )
}

/** A part's bytes in one array: exactly `sizeBytes`, or `PartLengthError` (a longer stream is cut off as it passes). */
export async function partBytes(body: ReadableStream<Uint8Array> | Uint8Array, sizeBytes: number): Promise<Uint8Array> {
  if (body instanceof Uint8Array) {
    if (body.byteLength !== sizeBytes) throw new PartLengthError(sizeBytes)
    return body
  }
  const bytes = new Uint8Array(sizeBytes)
  const reader = body.getReader()
  let seen = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (seen + value.byteLength > sizeBytes) {
      await reader.cancel().catch(() => undefined)
      throw new PartLengthError(sizeBytes)
    }
    bytes.set(value, seen)
    seen += value.byteLength
  }
  if (seen !== sizeBytes) throw new PartLengthError(sizeBytes)
  return bytes
}

/** How a driver reads one range of an object, for `readWhole`. */
export interface RangedReader {
  bucket: BucketName
  idleMs: number
  rangeBytes: number
  /**
   * GET `length` bytes from `offset`. `pin` is undefined for the first range; every later range passes the first
   * answer's `pinOf`, so the service answers that version or refuses (S3: `If-Match` with its ETag; GCS: its generation).
   */
  ask(offset: number, length: number, pin: string | undefined): Promise<Response>
  /** What pins later ranges to the first answer's version, from an answer's headers. */
  pinOf(res: Response): string | undefined
  /** Statuses of a later range that mean the version changed under the read (S3: 412; GCS: 404, the generation is gone). */
  changedStatuses: readonly number[]
  /** The service's error code of a failed answer (never its URL). */
  errorCodeOf(res: Response): Promise<string>
}

/**
 * A whole object as consecutive ranges (`GET_RANGE_BYTES`), each asked for while the reader takes the one before.
 * Every range after the first is pinned to the first one's version, so an object written again meanwhile ends the read
 * with `changed` instead of mixing two versions; a range that comes short ends it with `short_read`. Null when the
 * object does not exist.
 */
export async function readWhole(r: RangedReader): Promise<ReadableStream<Uint8Array> | null> {
  const { bucket, idleMs } = r
  const ask = (offset: number, pin?: string) => {
    const p = r.ask(offset, r.rangeBytes, pin)
    p.catch(() => undefined) // awaited later, or dropped when the reader cancels first
    return p
  }
  const first = await ask(0)
  if (first.status === 404) {
    await first.body?.cancel().catch(() => undefined)
    return null
  }
  // An empty object has no byte 0.
  if (first.status === 416) {
    await first.body?.cancel().catch(() => undefined)
    return emptyStream()
  }
  if (first.status === 200) return first.body ? guardedBody(first.body, bucket, idleMs) : emptyStream()
  if (first.status !== 206) throw new ObjectStoreUnavailableError('get', bucket, await r.errorCodeOf(first))
  const firstRange = contentRangeOf(first)
  if (!firstRange || firstRange.first !== 0) {
    await first.body?.cancel().catch(() => undefined)
    throw new ObjectStoreUnavailableError('get', bucket, 'bad_range')
  }
  const pin = r.pinOf(first)
  const size = firstRange.size
  let reader = guardedBody(first.body ?? emptyStream(), bucket, idleMs).getReader()
  let expected = firstRange.last + 1 // bytes read once the current range is done
  let read = 0
  let next = expected < size ? ask(expected, pin) : null
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          for (;;) {
            const chunk = await reader.read()
            if (!chunk.done) {
              read += chunk.value.byteLength
              if (read > expected) throw new ObjectStoreUnavailableError('get', bucket, 'long_read')
              controller.enqueue(chunk.value)
              return
            }
            if (read !== expected) throw new ObjectStoreUnavailableError('get', bucket, 'short_read')
            if (!next) {
              controller.close()
              return
            }
            const res = await next
            next = null
            if (res.status !== 206) {
              const code = r.changedStatuses.includes(res.status) ? 'changed' : await r.errorCodeOf(res)
              await res.body?.cancel().catch(() => undefined)
              throw new ObjectStoreUnavailableError('get', bucket, code)
            }
            const range = contentRangeOf(res)
            if (!range || range.first !== expected || range.size !== size || (pin && r.pinOf(res) !== pin)) {
              await res.body?.cancel().catch(() => undefined)
              throw new ObjectStoreUnavailableError('get', bucket, 'changed')
            }
            reader = guardedBody(res.body ?? emptyStream(), bucket, idleMs).getReader()
            expected = range.last + 1
            if (expected < size) next = ask(expected, pin)
          }
        } catch (err) {
          await reader.cancel().catch(() => undefined)
          void next?.then((res) => res.body?.cancel()).catch(() => undefined)
          next = null
          controller.error(err instanceof ObjectStoreUnavailableError ? err : new ObjectStoreUnavailableError('get', bucket, fetchReasonOf(err)))
        }
      },
      async cancel(reason) {
        void next?.then((res) => res.body?.cancel()).catch(() => undefined)
        next = null
        await reader.cancel(reason).catch(() => undefined)
      },
    },
    { highWaterMark: 0 },
  )
}
