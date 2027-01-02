/**
 * Reads what people save in Studio on a thread of its own, so that a file of 1 MB, for which YAML takes a second, never keeps other requests
 * waiting, and a crafted one can be stopped (`index.ts`).
 *
 * Messages in: `{ id, task, … }`; out: `{ id, ok: true, result }` or `{ id, ok: false, error }` (the name of the error only: its text could
 * quote the file).
 */
import { isLight, readLight } from './light.ts'
import type { ReadingTask } from './tasks.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

self.onmessage = async (event: MessageEvent) => {
  const request = event.data as ReadingTask & { id: number }
  try {
    // the rest is loaded when somebody asks for it
    const result = isLight(request) ? readLight(request) : (await import('./tasks.ts')).runReading(request)
    self.postMessage({ id: request.id, ok: true, result })
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}
