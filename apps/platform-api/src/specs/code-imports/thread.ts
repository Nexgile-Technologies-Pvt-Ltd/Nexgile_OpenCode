/**
 * Runs `reading.ts` on a thread of its own, one upload at a time in this process: an export of 20,000 objects takes some
 * seconds and several times its size in memory, and a crafted file must be stoppable.
 */
import type { GitObject } from './git-objects.ts'
import { ReadingError, type ReadingInput, type ReadingResult } from './reading.ts'
import type { ReadingAnswer } from './worker.ts'

/** The longest one upload may be read. The largest that is allowed takes under a minute. */
export const READING_TIMEOUT_MS = 5 * 60_000

let last: Promise<unknown> = Promise.resolve()

/** `file` is handed over: it cannot be used afterwards. */
export function readUploadInThread(input: ReadingInput, options: { timeoutMs?: number; createWorker?: () => Worker } = {}): Promise<ReadingResult> {
  const mine = last.then(() => run(input, options))
  last = mine.catch(() => undefined)
  return mine
}

function run(input: ReadingInput, options: { timeoutMs?: number; createWorker?: () => Worker }): Promise<ReadingResult> {
  return new Promise<ReadingResult>((resolve, reject) => {
    const worker = (options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)))()
    const end = (then: () => void) => {
      clearTimeout(timer)
      worker.terminate()
      then()
    }
    const timer = setTimeout(() => end(() => reject(new ReadingError('too_slow'))), options.timeoutMs ?? READING_TIMEOUT_MS)
    worker.onmessage = (event: MessageEvent) => {
      const answer = event.data as ReadingAnswer
      if (!answer.ok) return end(() => reject(answer.code ? new ReadingError(answer.code) : new Error(`reading an export failed: ${answer.error ?? 'Error'}`)))
      const { objects, contents, ...rest } = answer.result
      end(() => resolve({ ...rest, objects: objects.map(([sha, type, size, at, length]): GitObject => ({ sha, type, size, data: new Uint8Array(contents, at, length) })) }))
    }
    worker.onerror = (event) => {
      event.preventDefault()
      end(() => reject(new Error('reading an export failed: the thread ended')))
    }
    const own = input.file.byteOffset === 0 && input.file.byteLength === input.file.buffer.byteLength ? input.file : input.file.slice()
    worker.postMessage({ ...input, file: own }, [own.buffer as ArrayBuffer])
  })
}
