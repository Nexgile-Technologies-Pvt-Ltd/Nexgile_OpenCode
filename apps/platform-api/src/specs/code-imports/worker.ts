/**
 * The thread that reads an uploaded export (DBR-1.2, `reading.ts`): one upload, then it ends, so its memory goes with it
 * (`thread.ts`).
 *
 * In: a `ReadingInput`. Out: `{ ok: true, result }`, where the objects' packed contents are one buffer that is handed over
 * and not copied, or `{ ok: false, code }` for a file that cannot be imported, or `{ ok: false, error }` with an error's
 * name only: a message could quote the file.
 */
import { readUpload, ReadingError, type ReadingFailure, type ReadingInput, type ReadingResult } from './reading.ts'
import type { GitObjectType } from './git-objects.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown, transfer?: ArrayBuffer[]): void }

export type SentResult = Omit<ReadingResult, 'objects'> & {
  /** Each object with where its content starts in `contents` and how long it is there. */
  objects: Array<[sha: string, type: GitObjectType, size: number, at: number, length: number]>
  contents: ArrayBuffer
}

export type ReadingAnswer = { ok: true; result: SentResult } | { ok: false; code?: ReadingFailure; error?: string }

self.onmessage = (event: MessageEvent) => {
  try {
    const { objects, ...rest } = readUpload(event.data as ReadingInput)
    const contents = new Uint8Array(objects.reduce((sum, o) => sum + o.data.byteLength, 0))
    let at = 0
    const places: SentResult['objects'] = []
    for (const o of objects) {
      contents.set(o.data, at)
      places.push([o.sha, o.type, o.size, at, o.data.byteLength])
      at += o.data.byteLength
    }
    self.postMessage({ ok: true, result: { ...rest, objects: places, contents: contents.buffer } }, [contents.buffer])
  } catch (error) {
    self.postMessage(error instanceof ReadingError ? { ok: false, code: error.code } : { ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}
