/**
 * Reads what people save in Studio on a thread of its own, so that a file of 1 MB, for which YAML takes a second, never keeps other requests
 * waiting, and a crafted one can be stopped (`index.ts`).
 *
 * Messages in: `{ id, task, … }`; out: `{ id, ok: true, result }` or `{ id, ok: false, error }` (the name of the error only: its text could
 * quote the file).
 */
import { runReading, type ReadingTask } from './tasks.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

self.onmessage = (event: MessageEvent) => {
  const request = event.data as ReadingTask & { id: number }
  try {
    self.postMessage({ id: request.id, ok: true, result: runReading(request) })
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}
