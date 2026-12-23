/**
 * Runs `read.ts` on a thread of its own, one archive at a time in this process: 2 GB take some minutes of a core, and a
 * crafted file must be stoppable. Reading the uploaded file and storing what was made of it stay on this side.
 */
import type { GitObject } from '../git-objects.ts'
import { ArchiveError } from './failure.ts'
import type { ArchiveInput, ArchiveResult } from './read.ts'
import type { FromWorker, ToWorker } from './worker.ts'

/** The longest one archive may be read. */
export const ARCHIVE_TIMEOUT_MS = 30 * 60_000

let last: Promise<unknown> = Promise.resolve()

export function readArchiveInThread(input: ArchiveInput, options: { timeoutMs?: number; createWorker?: () => Worker } = {}): Promise<ArchiveResult> {
  const mine = last.then(() => run(input, options))
  last = mine.catch(() => undefined)
  return mine
}

function run({ source, keep, ...order }: ArchiveInput, options: { timeoutMs?: number; createWorker?: () => Worker }): Promise<ArchiveResult> {
  return new Promise<ArchiveResult>((resolve, reject) => {
    const worker = (options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)))()
    let over = false
    const end = (then: () => void) => {
      if (over) return
      over = true
      clearTimeout(timer)
      worker.terminate()
      then()
    }
    const timer = setTimeout(() => end(() => reject(new ArchiveError('too_slow'))), options.timeoutMs ?? ARCHIVE_TIMEOUT_MS)
    const send = (message: ToWorker, transfer: ArrayBuffer[] = []) => {
      if (!over) worker.postMessage(message, transfer)
    }
    const failed = (error: unknown) => end(() => reject(error instanceof Error ? error : new Error('reading an archive failed')))
    worker.onmessage = (event: MessageEvent) => {
      const message = event.data as FromWorker
      if (message.ask === 'read') {
        source.read(message.at, message.length).then((bytes) => {
          const own = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice()
          send({ bytes: own.buffer as ArrayBuffer }, [own.buffer as ArrayBuffer])
        }, failed)
      } else if (message.ask === 'keep') keep(message.files).then(() => send({ kept: true }), failed)
      else if (message.ask === 'refused') failed(new ArchiveError(message.code, message.path))
      else if (message.ask === 'failed') failed(new Error(`reading an archive failed: ${message.error}`))
      else {
        const { objects, contents, ...rest } = message.result
        end(() => resolve({ ...rest, objects: objects.map(([sha, type, size, at, length]): GitObject => ({ sha, type, size, data: new Uint8Array(contents, at, length) })) }))
      }
    }
    worker.onerror = (event) => {
      event.preventDefault()
      failed(new Error('reading an archive failed: the thread ended'))
    }
    send({ order: { ...order, size: source.size } })
  })
}
