/** The worker that reads a file (FLW-8). A dialog starts its own, and closes it when it goes. */
import { FilesWorker, type WorkerLike } from '../code/files-worker'
import type { Answer, Judged, Opened, Question } from './reading'
import type { PackageFiles } from '@nexgile/agent-spec/files'

/** The largest package that the format allows takes less, also on a slow computer. */
const LIMIT_MS = 60_000

export interface Reader {
  open(before: PackageFiles, question: Omit<Extract<Question, { do: 'open' }>, 'do'>): Promise<Opened | null>
  judge(before: PackageFiles, after: PackageFiles): Promise<Judged | null>
  close(): void
}

/** Null as an answer: something newer was asked before this one began. */
export function startReading(start = () => new Worker(new URL('./reading-worker.ts', import.meta.url), { type: 'module', name: 'studio-take-in' }) as unknown as WorkerLike<Question, Answer>): Reader {
  const worker = new FilesWorker<Question, Answer>(start, LIMIT_MS)
  return {
    open: (before, question) => worker.run(before, { do: 'open', ...question }) as Promise<Opened | null>,
    judge: (before, after) => worker.run(before, { do: 'judge', after }) as Promise<Judged | null>,
    close: () => worker.close(),
  }
}
