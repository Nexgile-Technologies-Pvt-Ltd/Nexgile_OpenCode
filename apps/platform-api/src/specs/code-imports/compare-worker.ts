/**
 * The thread that compares routines (DBR-1.2, `comparison.ts`): it finds the routines in the files of the project's
 * repositories and lays them beside the database's. The files are other people's code and may be large.
 *
 * Messages in: `{ id, task, … }`; out: `{ id, ok: true, result }` or `{ id, ok: false, error }` with an error's name only.
 */
import { compareRoutines, repositoryRoutines, type DatabaseRoutine, type RepositoryRoutine, type RoutineComparison } from '@nexgile/shared/db-export'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

export interface ComparedFile {
  repository: number
  path: string
  routines: RepositoryRoutine[]
}

export type CompareTask =
  | { task: 'routines'; text: string; schemas: string[] }
  | { task: 'compare'; database: DatabaseRoutine[]; files: ComparedFile[] }

export type CompareRequest = CompareTask & { id: number }
export type CompareResult = RepositoryRoutine[] | RoutineComparison

self.onmessage = (event: MessageEvent) => {
  const request = event.data as CompareRequest
  try {
    self.postMessage({ id: request.id, ok: true, result: request.task === 'routines' ? repositoryRoutines(request.text, request.schemas) : compareRoutines(request.database, request.files) })
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}
