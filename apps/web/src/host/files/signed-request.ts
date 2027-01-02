/**
 * One request to a signed URL of the object storage, with `XMLHttpRequest` (upload progress; `fetch` has none for request bodies in Firefox
 * and WebKit): what a workspace's large files (`large-files.ts`) and the files of Specs have in common. It knows nothing of the runner, so a
 * page of Specs does not load the runner's protocol with it.
 */
import { sendsFile } from './on-their-way'

/** A picked file as an upload reads it: a browser `File`. */
export interface UploadFile {
  name: string
  size: number
  type?: string
  slice(start?: number, end?: number): Blob
}

/** What a PUT to a signed URL failed with: the HTTP status, 0 when no answer came. */
export class SignedPutError extends Error {
  constructor(readonly status: number) {
    super(status ? `Storage answered ${status}` : 'Storage did not answer')
    this.name = 'SignedPutError'
  }
}

export interface PutOptions {
  signal?: AbortSignal
  onProgress?: (sent: number, total: number) => void
  /** Whoever asks waits for the network itself and says so: a file without an answer is not sent again here. */
  isOnce?: boolean
}

/** A minimal `XMLHttpRequest` (a test passes its own). */
export interface XhrLike {
  open(method: string, url: string): void
  setRequestHeader(name: string, value: string): void
  send(body?: unknown): void
  abort(): void
  status: number
  response: unknown
  responseType: XMLHttpRequestResponseType
  upload: { onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null }
  onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null
  onload: (() => void) | null
  onerror: (() => void) | null
  onabort: (() => void) | null
  ontimeout: (() => void) | null
}

/** Headers a page may not set (the browser sets them itself). */
const BROWSER_HEADERS = new Set(['content-length', 'host', 'connection', 'accept-encoding', 'origin', 'referer', 'cookie'])

export function abortError(signal: AbortSignal | undefined): unknown {
  return signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

/** Runs one request with `XMLHttpRequest`, aborting it with the signal. */
function xhrRequest<T>(
  makeXhr: () => XhrLike,
  setup: (xhr: XhrLike) => void,
  body: unknown,
  signal: AbortSignal | undefined,
  answer: (xhr: XhrLike) => T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    const xhr = makeXhr()
    const onAbort = () => xhr.abort()
    const done = (fn: () => void) => {
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    setup(xhr)
    xhr.onload = () => done(() => (xhr.status >= 200 && xhr.status < 300 ? resolve(answer(xhr)) : reject(new SignedPutError(xhr.status))))
    xhr.onerror = () => done(() => reject(new SignedPutError(0)))
    xhr.ontimeout = () => done(() => reject(new SignedPutError(0)))
    xhr.onabort = () => done(() => reject(abortError(signal)))
    xhr.send(body)
  })
}

const browserXhr = (): XhrLike => new XMLHttpRequest() as unknown as XhrLike

/** How long after a PUT that got no answer the file is sent again. */
const PUT_AGAIN_AFTER_MS = [1_000, 3_000]
/** How long the file waits for the network of the machine to come back before it is sent again. */
const NETWORK_WAIT_MS = 30_000

/** Waits `ms`, and while the browser knows that there is no network, at most `NETWORK_WAIT_MS` more; ends at once with the signal. */
async function untilAgain(ms: number, signal?: AbortSignal): Promise<void> {
  await sleepFor(ms, signal)
  for (let waited = 0; waited < NETWORK_WAIT_MS && typeof navigator !== 'undefined' && navigator.onLine === false; waited += 500) await sleepFor(500, signal)
}

/**
 * PUTs a file to a signed URL with the signed headers, reporting upload progress. A laptop that goes from one network to another loses the
 * request that is under way, and a file on a slow line is under way for minutes: without an answer it is sent again, to the same address,
 * which takes the same bytes a second time. What storage refuses is told at once. The browser asks before the tab goes meanwhile.
 */
export async function xhrPut(url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions = {}, makeXhr: () => XhrLike = browserXhr, wait: typeof untilAgain = untilAgain): Promise<void> {
  const over = sendsFile()
  try {
    await putUntilThere(url, headers, file, options, makeXhr, wait)
  } finally {
    over()
  }
}

async function putUntilThere(url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions, makeXhr: () => XhrLike, wait: typeof untilAgain): Promise<void> {
  const { signal, onProgress } = options
  for (let tryNo = 0; ; tryNo++) {
    try {
      return await xhrRequest(makeXhr, xhr => {
        xhr.open('PUT', url)
        for (const [name, value] of Object.entries(headers)) {
          if (!BROWSER_HEADERS.has(name.toLowerCase())) xhr.setRequestHeader(name, value)
        }
        xhr.upload.onprogress = event => onProgress?.(event.loaded, event.lengthComputable ? event.total : file.size)
      }, file, signal, () => undefined)
    } catch (error) {
      const again = PUT_AGAIN_AFTER_MS[tryNo]
      if (options.isOnce || again === undefined || !(error instanceof SignedPutError) || error.status !== 0) throw error
      await wait(again, signal)
    }
  }
}

/** GETs a signed URL into memory (a preview), with no cookies. */
export function xhrGetBytes(url: string, options: { signal?: AbortSignal } = {}, makeXhr: () => XhrLike = browserXhr): Promise<Uint8Array> {
  return xhrRequest(makeXhr, xhr => {
    xhr.open('GET', url)
    xhr.responseType = 'arraybuffer'
  }, null, options.signal, xhr => new Uint8Array(xhr.response as ArrayBuffer))
}

/** Waits `ms`, ends at once with the signal. */
export function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError(signal))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
