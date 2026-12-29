/**
 * Sends a folder of code (RPO-17) to the platform, in parts: the file can be 2 GB, so no part of it is read before it
 * goes, a part that did not arrive is sent again alone, and three go at once. Then `specs.codeUploads.complete`: a job
 * reads the archive, and the newest version shows what became of it. Names are never logged.
 */
import { CODE_UPLOAD_PART_TYPE, isPlatformApiError, withoutBidiControls, type CodeImport, type PlatformClient } from '@nexgile/platform-client'
import { bytesOf } from '../../host/files/file-gone'
import { uploadPickProblem, type UploadPickReason, type UploadValues } from './model'

/** What a browser's `File` has of these. */
export interface CodeFile {
  name: string
  size: number
  slice(from: number, to: number): { arrayBuffer(): Promise<ArrayBuffer> }
}

export class UploadPickError extends Error {
  constructor(readonly reason: UploadPickReason) {
    super(`upload pick refused: ${reason}`)
    this.name = 'UploadPickError'
  }
}

export interface CodeUploadDeps {
  client: Pick<PlatformClient, 'call'>
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

export type CodeUploadTarget = { orgId: string; projectId: string } | { orgId: string; importId: string }

const AT_ONCE = 3
/** How long a part waits before it is sent again; after the last one the upload ends. */
export const PART_RETRIES_MS = [1_000, 3_000, 10_000, 30_000] as const

/** The network or the platform had a bad moment, or the part was damaged on its way: the same part may do now. */
function mayDoAgain(error: unknown): boolean {
  if (!isPlatformApiError(error)) return false
  return ['network', 'timeout', 'rate_limited', 'unavailable', 'internal', 'checksum_mismatch'].includes(error.code)
}

const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    if (signal?.aborted) stop()
    else signal?.addEventListener('abort', stop, { once: true })
  })

const hex = (bytes: ArrayBuffer): string => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')

/** Sends `file` as new code of the project, or as the next version of an upload; answers the import. */
export async function uploadCode(
  deps: CodeUploadDeps,
  to: CodeUploadTarget,
  file: CodeFile,
  values: UploadValues,
  options: { onProgress?: (percent: number) => void; onStarted?: (started: CodeImport) => void; signal?: AbortSignal } = {},
): Promise<CodeImport> {
  const fault = uploadPickProblem(file)
  if (fault) throw new UploadPickError(fault)
  const { client, sleep = pause } = deps
  const { orgId } = to
  const version = { named: values.named.trim(), dated: values.dated, fileName: withoutBidiControls(file.name).trim(), sizeBytes: file.size }
  // ends every part when one of them ends the upload
  const own = new AbortController()
  const stop = () => own.abort(options.signal?.reason)
  if (options.signal?.aborted) stop()
  else options.signal?.addEventListener('abort', stop, { once: true })
  const { signal } = own
  let started: CodeImport | null = null
  try {
    const answer =
      'importId' in to
        ? await client.call('specs.codeUploads.addVersion', { params: { orgId, importId: to.importId }, body: version }, { signal })
        : // not stopped on its way: the platform may have made it by then, and only its answer says what has to go again
          await client.call('specs.codeUploads.create', { params: { orgId, projectId: to.projectId }, body: { ...version, name: values.name.trim() } })
    started = answer.import
    signal.throwIfAborted()
    options.onStarted?.(started)
    options.onProgress?.(0)
    const params = { orgId, importId: started.id, number: answer.version.number }
    let sent = 0
    let next = 1
    const send = async (part: number) => {
      const from = (part - 1) * answer.partBytes
      const bytes = await bytesOf(file.slice(from, Math.min(file.size, from + answer.partBytes)))
      const sha256 = hex(await crypto.subtle.digest('SHA-256', bytes))
      for (let tries = 0; ; tries++) {
        try {
          await client.call('specs.codeUploads.part', { params: { ...params, part }, query: { sha256 } }, { rawBody: { contentType: CODE_UPLOAD_PART_TYPE, bytes }, signal })
          break
        } catch (error) {
          const wait = PART_RETRIES_MS[tries]
          if (signal.aborted || wait === undefined || !mayDoAgain(error)) throw error
          await sleep(Math.max(wait, (isPlatformApiError(error) ? (error.retryAfterSeconds ?? 0) : 0) * 1_000), signal)
        }
      }
      sent += bytes.byteLength
      options.onProgress?.(Math.min(100, Math.floor((sent / file.size) * 100)))
    }
    const lane = async () => {
      while (next <= answer.parts) await send(next++)
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, answer.parts) }, lane))
    await client.call('specs.codeUploads.complete', { params }, { signal })
    return started
  } catch (error) {
    own.abort(error)
    // stopped by the person: new code has nothing to show then (one that is left behind goes by itself in time)
    if (started && options.signal?.aborted && !('importId' in to)) await client.call('specs.codeImports.delete', { params: { orgId, importId: started.id } }).catch(() => undefined)
    throw error
  } finally {
    options.signal?.removeEventListener('abort', stop)
  }
}
