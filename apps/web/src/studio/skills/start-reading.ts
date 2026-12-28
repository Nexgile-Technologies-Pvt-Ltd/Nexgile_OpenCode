/** The worker that unpacks a file with skills (LIB-2). A dialog starts its own, and closes it when it goes. */
import { FilesWorker, type WorkerLike } from '../code/files-worker'
import type { Question, SkillsInFile } from './reading'

/** The largest file that can be read takes less, also on a slow computer. */
const LIMIT_MS = 60_000
const NO_FILES: ReadonlyMap<string, Uint8Array> = new Map()

export interface SkillReader {
  /** Null: something newer was asked before this one began. */
  read(question: Question): Promise<SkillsInFile | null>
  close(): void
}

export function startReading(start = () => new Worker(new URL('./reading-worker.ts', import.meta.url), { type: 'module', name: 'studio-skills' }) as unknown as WorkerLike<Question, SkillsInFile>): SkillReader {
  const worker = new FilesWorker<Question, SkillsInFile>(start, LIMIT_MS)
  return { read: (question) => worker.run(NO_FILES, question) as Promise<SkillsInFile | null>, close: () => worker.close() }
}
