/**
 * Runs `tasks.ts` on a thread of its own (`threads.ts`). Messages in: `{ id, task, … }`; out: `{ id, ok: true, result }` or
 * `{ id, ok: false, error }`, the name of the error only: its text could quote a case.
 */
import { runTestsTask, type TestsTask } from './tasks.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

self.onmessage = async (event: MessageEvent) => {
  const request = event.data as TestsTask & { id: number }
  try {
    self.postMessage({ id: request.id, ok: true, result: await runTestsTask(request) })
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}
