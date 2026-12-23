/**
 * The thread that reads one uploaded archive (RPO-17, `read.ts`), then ends, so its memory goes with it (`thread.ts`).
 *
 * It has no storage and no database: it asks for the pieces of the file and hands over the packed files, one thing at a
 * time, and goes on when it has its answer. An error that is not about the archive has its name only: a message could
 * quote the file.
 */
import type { GitObjectType } from '../git-objects.ts'
import { ArchiveError, type ArchiveFailure } from './failure.ts'
import { readArchive, type ArchiveInput, type ArchiveResult, type PackedFiles } from './read.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown, transfer?: ArrayBufferLike[]): void }

export type ArchiveOrder = Omit<ArchiveInput, 'source' | 'keep'> & { size: number }

export type FromWorker =
  | { ask: 'read'; at: number; length: number }
  | { ask: 'keep'; files: PackedFiles }
  | { ask: 'done'; result: Omit<ArchiveResult, 'objects'> & { objects: Array<[sha: string, type: GitObjectType, size: number, at: number, length: number]>; contents: ArrayBuffer } }
  | { ask: 'refused'; code: ArchiveFailure; path: string | null }
  | { ask: 'failed'; error: string }

export type ToWorker = { order: ArchiveOrder } | { bytes: ArrayBuffer } | { kept: true }

let waiting: ((answer: ToWorker) => void) | null = null
const ask = (message: FromWorker, transfer: ArrayBuffer[] = []): Promise<ToWorker> =>
  new Promise((resolve) => {
    waiting = resolve
    self.postMessage(message, transfer)
  })

async function read(order: ArchiveOrder): Promise<void> {
  try {
    const { objects, ...rest } = await readArchive({
      ...order,
      source: { size: order.size, read: async (at, length) => new Uint8Array(((await ask({ ask: 'read', at, length })) as { bytes: ArrayBuffer }).bytes) },
      keep: async (files) => void (await ask({ ask: 'keep', files }, [files.bytes.buffer])),
    })
    const contents = new Uint8Array(objects.reduce((sum, o) => sum + o.data.byteLength, 0))
    let at = 0
    const places = objects.map((o): [string, GitObjectType, number, number, number] => {
      contents.set(o.data, at)
      at += o.data.byteLength
      return [o.sha, o.type, o.size, at - o.data.byteLength, o.data.byteLength]
    })
    self.postMessage({ ask: 'done', result: { ...rest, objects: places, contents: contents.buffer } } satisfies FromWorker, [contents.buffer])
  } catch (error) {
    self.postMessage((error instanceof ArchiveError ? { ask: 'refused', code: error.code, path: error.path } : { ask: 'failed', error: error instanceof Error ? error.name : 'Error' }) satisfies FromWorker)
  }
}

self.onmessage = (event: MessageEvent) => {
  const message = event.data as ToWorker
  if ('order' in message) void read(message.order)
  else waiting?.(message)
}
