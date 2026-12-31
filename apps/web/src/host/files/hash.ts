/**
 * SHA-256 of a picked file without the file in memory (WEB-14 step 6): the file is read in 8 MiB
 * slices (`blob.slice(...).arrayBuffer()`) into an incremental hash (`sha256.ts`, which says why
 * not `@noble/hashes`), in a worker so a file of 1 GB never stalls the page. `crypto.subtle.digest`
 * would need the whole file as one buffer.
 *
 * The platform's create route takes the hash, the signed PUT is bound to it, and PLT-17's
 * `storage.verify` and the runner's import check it again, so a changed byte on the way is refused.
 */
import { bytesOf, FileGone } from './file-gone'
import { createSha256 } from './sha256'

/** How much of the file one step reads. */
export const HASH_SLICE_BYTES = 8 * 1024 * 1024

export interface HashOptions {
  signal?: AbortSignal
  /** Bytes hashed so far and the file's size, after each slice */
  onProgress?: (done: number, total: number) => void
  /** Tests pass a smaller slice */
  sliceBytes?: number
}

function aborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

/** What is hashed: a Blob (a browser `File`), read through `slice`. */
export type HashSource = Pick<Blob, 'size' | 'slice'>

/** Lower-case hex SHA-256 of a Blob (a `File`), read one slice at a time (the next while one is hashed). Throws `FileGone` when it cannot be read any more. */
export async function hashBlob(blob: HashSource, options: HashOptions = {}): Promise<string> {
  const step = options.sliceBytes ?? HASH_SLICE_BYTES
  const hasher = createSha256()
  const read = (offset: number) => {
    const reading = bytesOf(blob.slice(offset, Math.min(offset + step, blob.size)))
    // A read left behind by an abort fails on its own: that is not an error of the page
    reading.catch(() => {})
    return reading
  }
  let next = blob.size > 0 ? read(0) : null
  for (let offset = 0; offset < blob.size; offset += step) {
    aborted(options.signal)
    const bytes = await next!
    const end = Math.min(offset + step, blob.size)
    next = end < blob.size ? read(end) : null
    hasher.update(bytes)
    options.onProgress?.(end, blob.size)
  }
  aborted(options.signal)
  return hasher.hex()
}

/** What the page sends the worker. */
export interface HashRequest {
  file: Blob
}

/** What the worker answers: progress, then the hash or why it failed. */
export type HashReply =
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; sha256: string }
  | { type: 'error'; message: string; gone?: boolean }

/** A worker as `hashInWorker` uses it (a test passes its own). */
export interface HashWorker {
  onmessage: ((event: { data: HashReply }) => void) | null
  onerror: ((event: unknown) => void) | null
  postMessage(message: HashRequest): void
  terminate(): void
}

/** The hash worker of the build (`hash-worker.ts`), or null where a page has no workers. */
export function browserHashWorker(): HashWorker | null {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./hash-worker.ts', import.meta.url), { type: 'module', name: 'file-hash' }) as unknown as HashWorker
}

/**
 * The file's SHA-256, worked out in a worker (one per file, ended when done or aborted). Without a
 * worker (or when it cannot start) the page hashes the file itself, slice by slice. A worker also
 * cannot start when the network goes for the moment in which its script is loaded: nothing is wrong
 * with the file then, and nobody is told that it cannot be read.
 */
export function hashInWorker(file: HashSource, options: HashOptions & { worker?: () => HashWorker | null } = {}): Promise<string> {
  const { signal, onProgress } = options
  let worker: HashWorker | null
  try {
    worker = (options.worker ?? browserHashWorker)()
  } catch {
    worker = null
  }
  if (!worker) return hashBlob(file, options)
  const running = worker
  return new Promise<string>((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      running.terminate()
      fn()
    }
    const onAbort = () => finish(() => reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError')))
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    running.onmessage = event => {
      const reply = event.data
      if (reply.type === 'progress') {
        if (!settled) onProgress?.(reply.done, reply.total)
        return
      }
      if (reply.type === 'done') finish(() => resolve(reply.sha256))
      else finish(() => reject(reply.gone ? new FileGone() : new Error(reply.message || 'The file could not be read')))
    }
    // What is wrong with the file comes as a message (above); this is the worker itself
    running.onerror = () => finish(() => void hashBlob(file, options).then(resolve, reject))
    // A `File` is sent as a handle; the worker reads it
    running.postMessage({ file: file as Blob })
  })
}
